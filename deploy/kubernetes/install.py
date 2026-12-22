"""Validate and install the chart on an explicitly selected existing cluster."""
import argparse
import ipaddress
from pathlib import Path
import subprocess
from urllib.parse import urlsplit

import yaml


CHART = Path(__file__).resolve().parent / "chart"


def defaults(chart=CHART, version=None):
    if Path(chart).is_dir():
        return yaml.safe_load((Path(chart) / "values.yaml").read_text())
    if not version:
        raise ValueError("Pass --version with a published chart")
    return yaml.safe_load(subprocess.check_output(["helm", "show", "values", chart, "--version", version], text=True))


def merge(base, overrides):
    for key, value in overrides.items():
        if key not in base:
            raise ValueError(f"Unknown chart option {key}")
        if isinstance(base[key], dict):
            if not isinstance(value, dict):
                raise ValueError(f"Expected a mapping for {key}")
            merge(base[key], value)
        elif type(base[key]) is not type(value):
            raise ValueError(f"Unexpected type for {key}")
        else:
            base[key] = value


def origins(api, console, ingress):
    if api == console:
        raise ValueError("Use separate API and console origins")
    for value in (api, console):
        url = urlsplit(value)
        loopback = url.hostname in ("127.0.0.1", "localhost", "::1")
        if not url.hostname or url.username is not None or url.path or url.query or url.fragment or url.port == 0:
            raise ValueError("Use an origin without credentials, path, query or fragment")
        if url.scheme != "https" and not (url.scheme == "http" and loopback and not ingress):
            raise ValueError("Use HTTPS outside loopback")


def credentials(v, initialized):
    ns, secrets = v["namespaces"], v["secrets"]
    ctl, web = ns["control"], ns["console"]
    result = {(ctl, secrets["api"]): ["api-key"], (web, secrets["console"]): ["api-key", "auth-secret"]}
    if not initialized:
        result[web, secrets["admin"]] = ["email", "password"]
    if v["playit"]["enabled"]:
        result[ctl, secrets["playit"]] = ["key"]
    if v["tailscale"]["enabled"] and v["tailscale"]["register"]:
        result[ctl, secrets["tailscale"]] = ["auth-key"]
    if v["management"]["ingress"]:
        result[ctl, v["management"]["apiTLS"]] = ["tls.key", "tls.crt"]
        result[web, v["management"]["consoleTLS"]] = ["tls.key", "tls.crt"]
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--context", required=True)
    parser.add_argument("--chart", default=str(CHART), help="Chart directory or oci:// reference")
    parser.add_argument("--version", help="Chart version, required with an oci:// reference")
    parser.add_argument("-f", "--values", required=True, type=Path)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--initialized", action="store_true", help="Existing console DB, bootstrap secret removed")
    args = parser.parse_args()
    v = defaults(args.chart, args.version)
    merge(v, yaml.safe_load(args.values.read_text()) or {})
    n, m = v["namespaces"], v["management"]
    origins(m["apiUrl"], m["consoleUrl"], m["ingress"])
    ipaddress.ip_address(v["router"]["address"])

    def kubectl(*cmd, stdin=None):
        return subprocess.run(["kubectl", "--context", args.context, *cmd], input=stdin,
                              capture_output=True, text=True, check=True).stdout.strip()

    chart = [args.chart, *(["--version", args.version] if args.version else [])]
    release = ["mcctl", *chart, "--namespace", n["control"], "--values", str(args.values)]
    manifests = subprocess.check_output(["helm", "template", *release], text=True)
    print("Checking", args.context, n, v["storage"]["className"], v["router"]["address"])
    kubectl("get", "storageclass", v["storage"]["className"], "-o", "name")
    for ns in n.values():
        kubectl("get", "namespace", ns, "-o", "name")
    if args.initialized:
        kubectl("-n", n["console"], "get", "pvc", "mcctl-auth", "-o", "name")
    if v["tailscale"]["enabled"] and not v["tailscale"]["register"]:
        kubectl("-n", n["control"], "get", "pvc", "tailscale-state", "-o", "name")
    for (ns, name), keys in credentials(v, args.initialized).items():
        fields = kubectl("-n", ns, "get", "secret", name, "-o",
                         'go-template={{range $k,$v := .data}}{{if $v}}{{$k}} {{end}}{{end}}')
        for key in keys:
            if key not in fields.split():
                raise ValueError(f"Missing key {key} in {ns}/{name}")
    # Server-side dry run exercises admission, RBAC and immutable fields.
    kubectl("apply", "--dry-run=server", "-f", "-", stdin=manifests)
    print("Preflight passed. External API", m["apiUrl"], "Console", m["consoleUrl"])
    if args.apply:
        subprocess.run(["helm", "upgrade", "--install", *release, "--kube-context", args.context,
                        "--wait", "--timeout", "10m"], check=True)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.stderr or str(error)) from None
    except ValueError as error:
        raise SystemExit(str(error)) from None
