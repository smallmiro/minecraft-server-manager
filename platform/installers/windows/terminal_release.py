"""Build and publish the exact Windows terminal installer assets."""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen
import zipfile

PACKAGE = "@minecraft-docker/mcctl-wsl"
GUEST_PACKAGE = "@minecraft-docker/mcctl"
CHECKSUM = "SHA256SUMS"
ROOT = Path(__file__).resolve().parents[3]
PACKAGE_PATH = Path("platform/services/windows-installer")
REQUIRED_PAYLOAD = {
    "install.ps1", "inspect.ps1", "start.ps1", "network.ps1", "uninstall.ps1",
    "mcctl-boot.ps1", "mcctl-LICENSE.txt", "lib/Engine.ps1", "wsl/provision.sh",
    "wsl/rootfs.json", "locales/installer.en.json", "locales/installer.ko.json",
    "locales/installer.ja.json",
}


def numeric_version(version):
    if not re.fullmatch(r"(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){2}", version):
        raise ValueError("Expected a numeric X.Y.Z release version")
    return version


def workspace_version(root, ref):
    versions = [
        numeric_version(json.loads((root / name).read_bytes())["version"])
        for name in ("package.json", "platform/services/cli/package.json", PACKAGE_PATH / "package.json")
    ]
    version = versions[0]
    if len(set(versions)) != 1:
        raise ValueError("The project, guest CLI and Windows launcher versions must match")
    if ref.startswith("refs/tags/") and ref != f"refs/tags/v{version}":
        raise ValueError("The release tag must match the project and package versions")
    return version


def filenames(version):
    numeric_version(version)
    return f"minecraft-docker-mcctl-wsl-{version}.tgz", f"mcctl-wsl-{version}.zip"


def read_payload(tarball, version):
    files = {}
    with tarfile.open(tarball, "r:gz") as archive:
        for member in archive:
            file = PurePosixPath(member.name)
            if (file.as_posix() != member.name.rstrip("/") or not file.parts or file.parts[0] != "package"
                    or ".." in file.parts or not re.fullmatch(r"[A-Za-z0-9_./-]+", member.name)):
                raise ValueError(f"Unsafe package entry {member.name!r}")
            if member.isdir():
                continue
            if not member.isfile() or member.name in files:
                raise ValueError(f"Invalid or duplicate package file {member.name!r}")
            files[member.name] = archive.extractfile(member).read()

    manifest = json.loads(files.pop("package/package.json", b"{}"))
    if (manifest.get("name") != PACKAGE or manifest.get("version") != version
            or manifest.get("os") != ["win32"] or manifest.get("bin") != {"mcctl-wsl": "src/index.mjs"}
            or not files.get("package/src/index.mjs")):
        raise ValueError("Unexpected Windows npm package identity, platform, version or entry point")

    payload = {}
    for name, data in files.items():
        if re.fullmatch(r"package/(src/[A-Za-z0-9_-]+\.mjs|README\.md|LICENSE)", name):
            continue
        if not re.fullmatch(r"package/installer/([A-Za-z0-9_-]+\.(ps1|txt)|"
                            r"(lib|steps)/[A-Za-z0-9_-]+\.ps1|locales/installer\.[a-z]+\.json|"
                            r"wsl/(provision\.sh|rootfs\.json))", name):
            raise ValueError(f"Unexpected npm package file {name}")
        relative = name.removeprefix("package/installer/")
        if relative == "version.txt" and data != version.encode("ascii"):
            raise ValueError("The bundled version.txt must match the npm and release versions exactly")
        payload[relative] = data
    missing = REQUIRED_PAYLOAD - payload.keys()
    if missing or any(not asset for asset in payload.values()):
        raise ValueError("Missing or empty runtime assets: " + ", ".join(sorted(missing)))
    if b"\r" in payload["wsl/provision.sh"]:
        raise ValueError("The WSL shell provisioner must keep LF line endings")
    return payload


def zip_bytes(payload, version):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_STORED) as archive:
        entries = dict(payload)
        entries.setdefault("version.txt", version.encode("ascii"))
        for name, data in sorted(entries.items()):
            entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 0
            entry.external_attr = 0x20
            archive.writestr(entry, data)
    return output.getvalue()


def expected_assets(folder, version):
    tar_name, zip_name = filenames(version)
    payload = read_payload(folder / tar_name, version)
    archive = zip_bytes(payload, version)
    checksum = f"{hashlib.sha256(archive).hexdigest()}  {zip_name}\n".encode("ascii")
    return payload, {CHECKSUM: checksum, zip_name: archive}


def build(folder, version, staging):
    payload, assets = expected_assets(folder, version)
    staged = {path.relative_to(staging).as_posix(): path.read_bytes()
              for path in staging.rglob("*") if path.is_file()}
    if staged != payload:
        raise ValueError("The npm tarball does not match the staged PowerShell installer payload")
    for name, data in assets.items():
        (folder / name).write_bytes(data)


def verify(folder, version):
    _, assets = expected_assets(folder, version)
    for name, expected in assets.items():
        if (folder / name).read_bytes() != expected:
            raise ValueError(f"Unexpected bytes in {name}. Recover the original verified Windows artifact.")
    return assets


def publish_assets(folder, version, download, upload):
    assets = verify(folder, version)
    missing = []
    for name, expected in assets.items():
        existing = download(name)
        if existing is None:
            missing.append(name)
        elif existing != expected:
            raise ValueError(f"Conflicting release asset {name}. Recover the original verified Windows artifact.")
    for name in missing:
        upload(name)
        if download(name) != assets[name]:
            raise ValueError(f"Could not verify published {name}")


def publish_npm(folder, version, download, upload, *, source_commit, wait=None):
    verify(folder, version)
    guest = download(GUEST_PACKAGE, version)
    if not guest or guest.get("version") != version:
        raise ValueError(f"Publish the matching guest CLI {GUEST_PACKAGE}@{version} first")
    if guest.get("gitHead") != source_commit:
        raise ValueError(f"The guest CLI {GUEST_PACKAGE}@{version} was published from a different commit. "
                         "Use a new numeric version from the current release tag.")
    tarball = folder / filenames(version)[0]
    integrity = "sha512-" + base64.b64encode(hashlib.sha512(tarball.read_bytes()).digest()).decode("ascii")
    record = download(PACKAGE, version)
    if record is None:
        upload(tarball)
        record = download(PACKAGE, version)
        for _ in range(6 if wait else 0):
            if record is not None:
                break
            wait(5)
            record = download(PACKAGE, version)
    if record is None:
        raise ValueError(f"Published {PACKAGE}@{version} is not visible yet")
    dist = record.get("dist", {})
    if dist.get("integrity") != integrity:
        raise ValueError(f"Registry integrity mismatch for {PACKAGE}@{version}. Recover the original tarball.")
    if not dist.get("attestations", {}).get("provenance"):
        raise ValueError(f"Registry provenance is missing for {PACKAGE}@{version}")
    print(f"Verified npm integrity and provenance for {PACKAGE}@{version}")


def npm_fetch(package, version):
    url = f"https://registry.npmjs.org/{quote(package, safe='@')}/{version}"
    try:
        with urlopen(url, timeout=30) as response:
            return json.load(response)
    except HTTPError as error:
        if error.code != 404:
            raise
        return None


def npm_upload(tarball):
    if not os.environ.get("NODE_AUTH_TOKEN"):
        raise ValueError("The release workflow needs an npm token authorized to publish the Windows package")
    subprocess.run(["npm", "publish", str(tarball.resolve()), "--access", "public",
                    "--provenance", "--ignore-scripts"], check=True)


def github_assets(folder, version):
    repo = os.environ["GITHUB_REPOSITORY"]
    tag = os.environ["GITHUB_REF_NAME"]
    if tag != f"v{version}":
        raise ValueError("The release target must match the verified asset version")

    def gh(action, *args):
        return subprocess.check_output(["gh", "release", action, tag, "--repo", repo, *args])

    def download(name):
        remote = json.loads(gh("view", "--json", "assets"))["assets"]
        if not any(asset["name"] == name for asset in remote):
            return None
        with tempfile.TemporaryDirectory() as temp:
            gh("download", "--pattern", name, "--dir", temp)
            return (Path(temp) / name).read_bytes()

    def upload(name):
        label = "#Windows WSL terminal preview (unsigned PowerShell)" if name.endswith(".zip") else ""
        gh("upload", str((folder / name).resolve()) + label)

    publish_assets(folder, version, download, upload)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("version", "build", "verify", "publish-npm", "publish-assets"))
    parser.add_argument("--ref", default=os.environ.get("GITHUB_REF", ""))
    parser.add_argument("--directory", type=Path, default=Path.cwd())
    args = parser.parse_args()
    try:
        version = workspace_version(ROOT, args.ref)
        if args.action == "version":
            print(version)
        elif args.action == "build":
            build(args.directory, version, ROOT / PACKAGE_PATH / "installer")
        elif args.action == "verify":
            verify(args.directory, version)
        elif args.action == "publish-npm":
            commit = subprocess.check_output(["git", "-C", str(ROOT), "rev-parse", "HEAD"], text=True).strip()
            publish_npm(args.directory, version, npm_fetch, npm_upload, source_commit=commit, wait=time.sleep)
        else:
            github_assets(args.directory, version)
    except (OSError, ValueError, tarfile.TarError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
