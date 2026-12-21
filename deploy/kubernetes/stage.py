"""Operator-only helper. Upload a sanitized offline platform copy to a NEW staging claim."""
import argparse
import json
from pathlib import Path
import subprocess
import uuid


def manifests(namespace, name, storage_class, size):
    def metadata(item):
        return dict(namespace=namespace, name=item, labels={"io.mcctl.role": "migration-staging"})

    claim = dict(apiVersion="v1", kind="PersistentVolumeClaim", metadata=metadata(name), spec=dict(
        storageClassName=storage_class, accessModes=["ReadWriteOnce"], resources={"requests": {"storage": size}}))
    pod = dict(apiVersion="v1", kind="Pod", metadata=metadata("stage-" + uuid.uuid4().hex), spec=dict(
        restartPolicy="Never", automountServiceAccountToken=False, activeDeadlineSeconds=3600,
        securityContext=dict(runAsUser=1000, runAsGroup=1000, fsGroup=1000, runAsNonRoot=True),
        containers=[dict(name="staging", image="alpine:3.22", command=["sleep", "3600"],
                         securityContext=dict(allowPrivilegeEscalation=False, capabilities={"drop": ["ALL"]}),
                         volumeMounts=[dict(name="data", mountPath="/input")])],
        volumes=[dict(name="data", persistentVolumeClaim=dict(claimName=name))]))
    return claim, pod


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ["context", "servers", "claim", "size"]:
        parser.add_argument("--" + option, required=True)
    parser.add_argument("--storage-class", default="longhorn")
    parser.add_argument("copy", type=Path)
    args = parser.parse_args()
    roots = [d for d in ["servers", "worlds"] if (args.copy / d).is_dir()]
    if "servers" not in roots or any((args.copy / d).is_symlink() for d in roots):
        parser.error("Expected offline copy with servers/ and optional worlds/ directories")
    cmd = ["kubectl", "--context", args.context, "-n", args.servers]
    claim, pod = manifests(args.servers, args.claim, args.storage_class, args.size)
    name = pod["metadata"]["name"]
    for item in [claim, pod]:
        subprocess.run(cmd + ["create", "-f", "-"], input=json.dumps(item).encode(), check=True)
    try:
        subprocess.run(cmd + ["wait", "--for=condition=Ready", "pod/" + name, "--timeout=5m"], check=True)
        with subprocess.Popen(["tar", "-C", args.copy, "-cf", "-", *roots], stdout=subprocess.PIPE) as archive:
            subprocess.run(cmd + ["exec", "-i", name, "--", "tar", "-C", "/input", "-xf", "-"],
                           stdin=archive.stdout, check=True)
            if archive.wait():
                raise SystemExit("Source changed during staging. Prepare a fresh offline copy.")
    finally:
        subprocess.run(cmd + ["delete", "pod", name, "--wait=true", "--timeout=3m"], check=True)
    subprocess.run(cmd + ["label", "pvc", args.claim, "io.mcctl.role=migration-source", "--overwrite"], check=True)


if __name__ == "__main__":
    main()
