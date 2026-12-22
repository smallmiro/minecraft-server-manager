"""Probe effective RBAC after install. Requires permission to impersonate the three SAs."""
import argparse
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ["context", "console", "control", "servers"]:
        parser.add_argument("--" + key, required=True)
    args = parser.parse_args()

    def check(name, verb, resource, allow, namespace=args.servers):
        identity = args.console if name == "mcctl-console" else args.control
        resource, _, sub = resource.partition("/")
        extra = ["--subresource", sub] if sub else []
        result = subprocess.run(["kubectl", "--context", args.context, "auth", "can-i",
                                 verb, resource, *extra, "-n", namespace, "--as",
                                 f"system:serviceaccount:{identity}:{name}"], capture_output=True, text=True)
        expected = "yes" if allow else "no"
        if result.stdout.strip() != expected or result.returncode != (0 if allow else 1):
            raise SystemExit(f"Unexpected access for {name} {verb} {resource} in {namespace}: "
                             + result.stdout + result.stderr)

    check("mc-router", "watch", "services", True)
    check("mc-router", "update", "statefulsets.apps/scale", True)
    check("mc-router", "patch", "statefulsets.apps", False)
    check("mc-router", "get", "secrets", False)
    check("mcctl-api", "create", "jobs.batch", True)
    check("mcctl-api", "create", "statefulsets.apps", True)
    check("mcctl-api", "get", "pods/log", True)
    check("mcctl-api", "delete", "persistentvolumeclaims", False)
    check("mcctl-api", "get", "secrets", False, args.console)
    for name in ["mc-router", "mcctl-api", "mcctl-console"]:
        check(name, "create", "jobs.batch", False, "default")
    check("mcctl-console", "patch", "statefulsets.apps", False)
    check("mcctl-console", "get", "secrets", False)
    print("Namespace RBAC checks passed")


if __name__ == "__main__":
    main()
