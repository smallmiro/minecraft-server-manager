"""Run only against a disposable development cluster. Requires Python 3.10+ and kubectl."""
import argparse
import json
import secrets
import sys
import socket
import subprocess
import time
from contextlib import ExitStack

from fixture import resources


def wait_for(check, description, timeout=120):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if check():
            print(description, flush=True)
            return
        time.sleep(1)
    raise TimeoutError(description)


def login(port):
    # Java protocol 47 handshake (next state 2) and Login Start.
    host = b"smoke.example.test"
    handshake = bytes([0, 47, len(host)]) + host + bytes([99, 221, 2])
    with socket.create_connection(("127.0.0.1", port), timeout=100) as client:
        client.sendall(bytes([len(handshake)]) + handshake + b"\x07\x00\x05Probe")
        with client.makefile("rb") as response:
            if response.readline(64) != b"backend-ready\n":
                raise RuntimeError("Login did not reach the expected backend")


def smoke(context, storage_class):
    def kubectl(*args, data=None, check=True):
        return subprocess.run(["kubectl", "--context", context, "--request-timeout=30s", *args],
                              text=True, input=data, capture_output=True, check=check)

    suffix = secrets.token_hex(4)
    console, control, servers = [f"mc-{name}-{suffix}" for name in ("console", "control", "servers")]

    def allowed(namespace, account, verb, resource, expected, target=servers):
        user = f"system:serviceaccount:{namespace}:{account}"
        resource, _, sub = resource.partition("/")
        extra = ["--subresource", sub] if sub else []
        result = kubectl("auth", "can-i", verb, resource, *extra, "-n", target, "--as", user, check=False)
        assert result.stdout.strip() == ("yes" if expected else "no"), (user, verb, resource, result)

    def state():
        return json.loads(kubectl("-n", servers, "get", "sts", "smoke", "-o", "json").stdout)

    with ExitStack() as cleanup:
        for name in (console, control, servers):
            kubectl("create", "namespace", name)
            cleanup.callback(kubectl, "delete", "namespace", name, "--wait=false")
        items = resources(console, control, servers, storage_class)
        router = next(item for item in items if item["kind"] == "Deployment")
        items.remove(router)
        kubectl("create", "-f", "-", data=json.dumps({"apiVersion": "v1", "kind": "List", "items": items}))
        allowed(control, "router", "list", "services", True)
        allowed(control, "router", "update", "statefulsets.apps/scale", True)
        allowed(control, "router", "patch", "statefulsets.apps", False)
        allowed(control, "router", "get", "secrets", False)
        allowed(control, "router", "list", "services", False, control)
        allowed(control, "api", "create", "jobs.batch", True)
        allowed(control, "api", "create", "jobs.batch", False, console)
        allowed(console, "console", "patch", "statefulsets.apps", False)
        print("namespace and RBAC checks passed", flush=True)
        # Provision storage and pull the backend image before measuring a cold login.
        def scale(count):
            kubectl("-n", servers, "scale", "sts/smoke", f"--replicas={count}")

        def stopped():
            return state()["spec"]["replicas"] == 0 and not kubectl(
                "-n", servers, "get", "pods", "-o", "name").stdout

        scale(1)
        wait_for(lambda: state()["status"].get("readyReplicas") == 1, "storage and image ready", 600)
        scale(0)
        wait_for(stopped, "starting at zero replicas")
        claim = kubectl("-n", servers, "get", "pvc/smoke", "-o=jsonpath={.metadata.uid}").stdout
        # Delay the router so its idle timer cannot interrupt initial volume provisioning.
        kubectl("create", "-f", "-", data=json.dumps(router))
        wait_for(lambda: kubectl("-n", control, "get", "deploy/router",
                                 "-o=jsonpath={.status.readyReplicas}").stdout == "1", "router ready")
        with subprocess.Popen(["kubectl", "--context", context, "-n", control,
                               "port-forward", "svc/router", ":25565", "--address=127.0.0.1",
                               "--pod-running-timeout=20s"], stdout=subprocess.PIPE, text=True) as proxy:
            try:
                port = int(proxy.stdout.readline().split(" -> ")[0].split(":")[-1])
                time.sleep(2)
                login(port)
                assert state()["spec"]["replicas"] == 1
                print("login reached backend at one replica", flush=True)
                wait_for(stopped, "idle scale-down completed")
                assert claim and kubectl("-n", servers, "get", "pvc/smoke",
                                         "-o=jsonpath={.metadata.uid}").stdout == claim
                assert kubectl("-n", servers, "get", "pvc/smoke",
                               "-o=jsonpath={.status.phase}").stdout == "Bound"
                print("PVC retained", flush=True)
            finally:
                proxy.terminate()


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Run without -O so all checks are active")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--context", required=True)
    parser.add_argument("--storage-class", required=True)
    options = parser.parse_args()
    try:
        smoke(options.context, options.storage_class)
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.stderr) from error
