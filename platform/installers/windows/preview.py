"""Publish only complete, matching unsigned CI assets. No clobber or note editing."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile


def numeric_tag(tag):
    return re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag) is not None


def publish(folder, tag, download, upload):
    if not numeric_tag(tag):
        raise ValueError("Expected a numeric release tag")
    exe = f"mcctl-setup-{tag[1:]}.exe"
    binary = (folder / exe).read_bytes()
    sums = (folder / "SHA256SUMS").read_bytes()
    if not binary or sums != f"{hashlib.sha256(binary).hexdigest()}  {exe}\n".encode():
        raise ValueError("Invalid local preview checksum")
    files = {"SHA256SUMS": sums, exe: binary}
    missing = []
    for name, expected in files.items():
        existing = download(name)
        if existing is None:
            missing.append(name)
        elif existing != expected:
            raise ValueError(f"Conflicting release asset {name}. Recover the original CI artifact.")
    for name in missing:
        upload(name)
        if download(name) != files[name]:
            raise ValueError(f"Could not verify published {name}")


def main():
    tag = os.environ["GITHUB_REF_NAME"]
    repo = os.environ["GITHUB_REPOSITORY"]

    def gh(action, *args):
        return subprocess.check_output(["gh", "release", action, tag, "--repo", repo, *args])

    def download(name):
        assets = json.loads(gh("view", "--json", "assets"))["assets"]
        if not any(asset["name"] == name for asset in assets):
            return None
        with tempfile.TemporaryDirectory() as tmp:
            gh("download", "--pattern", name, "--dir", tmp)
            return (Path(tmp) / name).read_bytes()

    def upload(name):
        label = "#Windows unsigned preview (SmartScreen may warn) - " + name if name.endswith(".exe") else ""
        gh("upload", name + label)

    publish(Path.cwd(), tag, download, upload)


if __name__ == "__main__":
    main()
