"""Minimal development resources. No production accounts, data or external listeners."""

ROUTER = "itzg/mc-router:1.57.4"


def resources(console, control, servers, storage_class):
    items = []

    def add(kind, namespace, name, version="v1", **fields):
        metadata = {"name": name, "namespace": namespace}
        items.append(dict(apiVersion=version, kind=kind, metadata=metadata, **fields))
        return metadata

    def grant(name, rules):
        version = "rbac.authorization.k8s.io/v1"
        add("ServiceAccount", control, name)
        add("Role", servers, name, version, rules=[
            dict(apiGroups=[group], resources=names.split(), verbs=verbs.split())
            for group, names, verbs in rules
        ])
        add("RoleBinding", servers, name, version,
            roleRef=dict(apiGroup="rbac.authorization.k8s.io", kind="Role", name=name),
            subjects=[dict(kind="ServiceAccount", name=name, namespace=control)])

    def claim(namespace, name):
        add("PersistentVolumeClaim", namespace, name, spec=dict(
            accessModes=["ReadWriteOnce"], storageClassName=storage_class,
            resources={"requests": {"storage": "1Gi"}}))

    def workload(namespace, name, kind, container, claim_name=None):
        labels = {"app": name}
        pod = dict(containers=[container], automountServiceAccountToken=name == "router")
        if claim_name:
            pod["volumes"] = [dict(name="data", persistentVolumeClaim=dict(claimName=claim_name))]
            container["volumeMounts"] = [dict(name="data", mountPath="/data")]
        spec = dict(selector=dict(matchLabels=labels),
                    template=dict(metadata=dict(labels=labels), spec=pod))
        if kind == "StatefulSet":
            spec.update(serviceName=name, replicas=0)
        else:
            pod["serviceAccountName"] = name
        add(kind, namespace, name, "apps/v1", spec=spec)
        return add("Service", namespace, name, spec=dict(
            selector=labels, ports=[dict(name="minecraft", port=25565)]))

    add("ServiceAccount", console, "console", automountServiceAccountToken=False)
    claim(console, "console-auth")
    claim(control, "mcctl-state")
    add("ConfigMap", console, "addresses", data={"internalApi": f"http://mcctl-api.{control}:5001"})
    grant("router", [
        ("", "services", "list watch"),
        ("apps", "statefulsets", "list watch"),
        ("apps", "statefulsets/scale", "get update"),
    ])
    grant("api", [
        ("", "pods", "get list watch"),
        ("", "pods/log", "get"),
        ("", "services secrets configmaps", "get create patch delete"),
        ("", "persistentvolumeclaims", "get list create patch"),
        ("apps", "statefulsets", "get list create patch delete"),
        ("batch", "jobs", "get list create delete"),
    ])
    env = dict(IN_KUBE_CLUSTER="true", KUBE_NAMESPACE=servers, AUTO_SCALE_UP="true",
               AUTO_SCALE_DOWN="true", AUTO_SCALE_DOWN_AFTER="15s")
    workload(control, "router", "Deployment", dict(
        name="router", image=ROUTER, env=[dict(name=k, value=v) for k, v in env.items()],
        readinessProbe=dict(tcpSocket=dict(port=25565), periodSeconds=2)))
    claim(servers, "smoke")
    metadata = workload(servers, "smoke", "StatefulSet", dict(
        name="backend", image="python:3.12-alpine",
        command=["python", "-u", "-c", """
import socket
from pathlib import Path
Path('/data/marker').touch()
with socket.create_server(('', 25565)) as listener:
    while True:
        client, _ = listener.accept()
        with client:
            if client.recv(4096):
                client.sendall(b'backend-ready\\n')
"""]), "smoke")
    metadata["annotations"] = {"mc-router.itzg.me/externalServerName": "smoke.example.test",
                               "mc-router.itzg.me/autoScaleWaitTimeout": "90s"}
    return items
