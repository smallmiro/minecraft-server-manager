"""Run against a disposable cluster with a default RWO StorageClass."""
import argparse
import json
from pathlib import Path
import re
import secrets
import socket
import subprocess
import time


def check_access(k, namespace, identity, verb, resource, expected):
    kind, _, subresource = resource.partition("/")
    extra = ["--subresource=" + subresource] if subresource else []
    result = k("auth", "can-i", verb, kind, "-n", namespace, *extra,
               "--as=system:serviceaccount:" + identity, check=False)
    if result != expected:
        raise RuntimeError(f"{identity} {verb} {resource} in {namespace}: {result!r}, expected {expected}")


def login(port, expected):
    # Protocol 47 handshake (next state 2) + Login Start. All lengths fit one VarInt byte.
    host = b"demo.test"
    handshake = b"\x00\x2f" + bytes([len(host)]) + host + b"\x63\xdd\x02"
    packet = bytes([len(handshake)]) + handshake + b"\x07\x00\x05Steve"
    with socket.create_connection(("127.0.0.1", port), timeout=100) as client:
        client.sendall(packet)
        reply = client.recv(1)
        if reply != expected:
            raise RuntimeError(f"Expected backend PVC marker {expected!r}, got {reply!r}")


def smoke(context):
    suffix = secrets.token_hex(4)
    console, control, servers = [f"mc-{role}-{suffix}" for role in ("console", "control", "servers")]
    template = Path(__file__).with_name("smoke.yaml").read_text()
    args = ["kubectl", "--context", context]

    def k(*cmd, check=True, data=None):
        return subprocess.run(args + list(cmd), input=data, text=True, stdout=subprocess.PIPE,
                              check=check, timeout=150).stdout.strip()

    created = []
    forward = None
    try:
        for ns in (console, control, servers):
            k("create", "namespace", ns)
            created.append(ns)
        k("create", "-f", "-", data=template.replace("SUFFIX", suffix))
        router = control + ":mc-router"
        api = control + ":mcctl-api"
        check_access(k, servers, router, "update", "statefulsets/scale", "yes")
        check_access(k, control, router, "list", "services", "no")
        check_access(k, servers, router, "patch", "statefulsets", "no")
        check_access(k, servers, router, "get", "secrets", "no")
        check_access(k, servers, api, "patch", "statefulsets", "yes")
        check_access(k, servers, api, "create", "jobs", "yes")
        check_access(k, servers, api, "delete", "persistentvolumeclaims", "no")
        check_access(k, console, api, "get", "secrets", "no")
        check_access(k, servers, console + ":default", "create", "jobs", "no")
        print("Namespace and RBAC checks passed", flush=True)

        def wait(kind, condition):
            k("-n", servers, "wait", kind, "--for=" + condition, "--timeout=120s")

        def replicas():
            sts = k("-n", servers, "get", "sts/mc-demo", "-o", "json")
            return json.loads(sts)["spec"]["replicas"]

        if replicas() != 0:
            raise RuntimeError("Expected zero replicas initially")
        k("-n", control, "rollout", "status", "deployment/mc-router", "--timeout=120s")
        forward = subprocess.Popen(args + ["-n", control, "port-forward", "--address=127.0.0.1",
                                           "svc/mc-router", ":25565", "--pod-running-timeout=30s"],
                                   stdout=subprocess.PIPE, text=True)
        line = forward.stdout.readline()
        match = re.search(r"127\.0\.0\.1:(\d+)", line)
        if not match:
            raise RuntimeError(f"Missing forwarded port: {line}")
        for _ in range(30):
            if "demo.test" in k("-n", control, "logs", "deployment/mc-router"):
                break
            time.sleep(1)
        else:
            raise RuntimeError("Router did not discover demo.test")
        for marker in (b"1", b"2"):
            login(int(match.group(1)), marker)
            if replicas() != 1:
                raise RuntimeError("Expected one replica during login")
            wait("sts/mc-demo", "jsonpath={.spec.replicas}=0")
            wait("pod/mc-demo-0", "delete")
            wait("pvc/mc-world-example", "jsonpath={.status.phase}=Bound")
            print(f"mc-router 0 -> 1 -> 0, marker {marker.decode()} on PVC", flush=True)
        k("-n", servers, "delete", "sts/mc-demo")
        wait("pvc/mc-world-example", "jsonpath={.status.phase}=Bound")
        print("PVC retained after deletion")
    except Exception:
        if control in created:
            print(k("-n", control, "logs", "deployment/mc-router", check=False))
        if servers in created:
            print(k("-n", servers, "get", "events", check=False))
        raise
    finally:
        if forward:
            forward.terminate()
            forward.wait(timeout=10)
        if created:
            k("delete", "namespace", *created, "--wait=false")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--context", required=True)
    smoke(parser.parse_args().context)
