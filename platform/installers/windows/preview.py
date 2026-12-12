"""Publish only complete, matching unsigned CI assets. No clobber or note editing."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


def numeric_tag(tag):
    return re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag) is not None


def release_files(folder, tag):
    if not numeric_tag(tag):
        raise ValueError("Expected a numeric release tag")
    exe = f"mcctl-setup-{tag[1:]}.exe"
    binary = (folder / exe).read_bytes()
    sums = (folder / "SHA256SUMS").read_bytes()
    digest = hashlib.sha256(binary).hexdigest()
    if not binary or sums != f"{digest}  {exe}\n".encode():
        raise ValueError("Invalid local preview checksum")
    # Keep the whole invocation in one block for Windows PowerShell's stdin
    # reader. The final blank line submits the complete block.
    source = Path(__file__).parent / "bootstrap" / "Launcher.ps1"
    body = source.read_text(encoding="ascii").strip()
    ps = (
        "& {\n" + body + "\n"
        f"try {{ Invoke-McctlLauncher '{tag[1:]}' '{digest}' }}\n"
        "catch { Write-Error $_; exit 1 }\n"
        "}\n\n"
    )
    shell = (
        "#!/bin/sh\n"
        "set -eu\n"
        "case \"$(uname -s)\" in\n"
        "  MINGW*|MSYS*) ;;\n"
        "  *) echo 'Use Git Bash on Windows or the PowerShell command.' >&2; exit 1 ;;\n"
        "esac\n"
        "launch() {\n"
        "  powershell.exe -NoProfile -NonInteractive -STA -Command - <<'MCCTL_POWERSHELL'\n"
        + ps + "MCCTL_POWERSHELL\n}\nlaunch\n"
    )
    return {"SHA256SUMS": sums, exe: binary, "install.ps1": ps.encode("ascii"),
            "install.sh": shell.encode("ascii")}


def prepare(folder, tag):
    files = release_files(folder, tag)
    # Never overwrite the checkout's headless install.ps1.
    output = folder / "release-assets"
    output.mkdir(exist_ok=True)
    for name, data in files.items():
        (output / name).write_bytes(data)
    return output


def publish(folder, tag, download, upload):
    files = release_files(folder, tag)
    for name in ("install.ps1", "install.sh"):
        if (folder / name).read_bytes() != files[name]:
            raise ValueError(f"Unexpected launcher {name}")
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
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
        prepare(Path.cwd(), sys.argv[2])
    elif len(sys.argv) == 1:
        main()
    else:
        raise SystemExit("Usage: preview.py [--prepare vX.Y.Z]")
