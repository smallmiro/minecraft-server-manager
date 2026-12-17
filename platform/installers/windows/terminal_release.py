"""Build and publish the exact Windows terminal installer assets."""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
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
    "startup.ps1", "tailscale.ps1", "lib/Tailscale.ps1",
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


def check_smoke_digests(folder, version, npm_sha256, zip_sha256):
    for name, expected in zip(filenames(version), (npm_sha256, zip_sha256)):
        if not re.fullmatch(r"[0-9a-f]{64}", expected):
            raise ValueError(f"Missing or invalid Windows smoke SHA-256 for {name}")
        if hashlib.sha256((folder / name).read_bytes()).hexdigest() != expected:
            raise ValueError(f"{name} differs from the Windows smoke artifact.")


def publish_assets(folder, version, download, upload=None):
    assets = verify(folder, version)
    missing = []
    for name, expected in assets.items():
        existing = download(name)
        if existing is None:
            missing.append(name)
        elif existing != expected:
            raise ValueError(f"Conflicting release asset {name}. Recover the original verified Windows artifact.")
    if missing and upload is None:
        raise ValueError("Missing release assets: " + ", ".join(missing)
                         + ". Use a verified workflow draft to stage assets before publication.")
    for name in missing:
        upload(name)
        if download(name) != assets[name]:
            raise ValueError(f"Could not verify published {name}")


def draft_marker(version):
    return f"<!-- mcctl-windows-terminal-release:v{numeric_version(version)} -->"


def release_assets(folder, version, release, download, *, upload=None, announce=None):
    draft = release.get("isDraft") is True
    if draft and draft_marker(version) not in (release.get("body") or ""):
        raise ValueError("The existing release is not a Windows terminal workflow draft.")
    publish_assets(folder, version, download, upload if draft else None)
    if draft and announce:
        announce()


# npm metadata, dependency indexes and tarballs propagate independently.
REGISTRY_DELAYS = (5, 10, 15, 30, 30, 30, 30, 30)


def visible(read, description, wait):
    result = read()
    for seconds in REGISTRY_DELAYS if wait else ():
        if result is not None:
            break
        print(f"Waiting {seconds}s for {description}", flush=True)
        wait(seconds)
        result = read()
    if result is None:
        raise ValueError(f"{description} is not visible yet. Retry the release job.")
    return result


def matching_guest(version, download, source_commit, *, wait=None):
    guest = visible(lambda: download(GUEST_PACKAGE, version), f"guest CLI {GUEST_PACKAGE}@{version}", wait)
    if not guest or guest.get("version") != version:
        raise ValueError(f"Publish the matching guest CLI {GUEST_PACKAGE}@{version} first")
    if guest.get("gitHead") != source_commit:
        raise ValueError(f"The guest CLI {GUEST_PACKAGE}@{version} was published from a different commit. "
                         "Use a new numeric version from the current release tag.")
    return guest


def npm_integrity(tarball):
    return "sha512-" + base64.b64encode(hashlib.sha512(tarball.read_bytes()).digest()).decode("ascii")


def run_guest_npm(version, execute, wait):
    # Only retry the just-published workspace packages for this exact release.
    package = r"@minecraft-docker/(mcctl|shared|mod-source-modrinth)"
    target = rf"{package}(?:@[\^~]?|/-/\1-){re.escape(version)}(?:\.tgz)?(?=[\s'\x60]|\.?(?:\r?\n|$))"
    for attempt in range(len(REGISTRY_DELAYS) + 1):
        try:
            return execute()
        except subprocess.CalledProcessError as error:
            detail = error.stderr or ""
            match = re.search(target, detail)
            if not match or not re.search(r"(?m)^npm (?:ERR!|error) code (?:ETARGET|E404)\s", detail):
                raise
            name = f"@minecraft-docker/{match[1]}@{version}"
            if not wait or attempt == len(REGISTRY_DELAYS):
                raise ValueError(f"npm cannot resolve {name}. Retry the release job.") from error
            print(f"Waiting for npm to resolve {name}", flush=True)
            wait(REGISTRY_DELAYS[attempt])


def smoke_guest(version, integrity, *, run=subprocess.run, docker=None, wait=None):
    numeric_version(version)
    with tempfile.TemporaryDirectory(prefix="mcctl-guest-release-") as scratch:
        directory = Path(scratch)
        instance = directory / "instance"
        install = directory / "install"
        env = {**os.environ, "MCCTL_ROOT": str(instance), "npm_config_cache": str(directory / "cache"),
               "NPM_CONFIG_USERCONFIG": str(directory / "npmrc")}
        env.pop("NODE_AUTH_TOKEN", None)
        env.pop("NPM_TOKEN", None)
        registry = "--registry=https://registry.npmjs.org"

        def execute(args, *, cwd=directory, check=True):
            options = dict(cwd=cwd, check=check, env=env, stdin=subprocess.DEVNULL, timeout=300)
            if args[0] == "npm":
                return run_guest_npm(version, lambda: run(
                    [*args, "--prefer-online", "--fetch-retries=0"], **options, stderr=subprocess.PIPE, text=True), wait)
            return run(args, **options)

        execute(["npm", "pack", f"{GUEST_PACKAGE}@{version}", registry, "--ignore-scripts", "--loglevel=warn",
                 "--pack-destination", str(directory)])
        tarball = directory / f"minecraft-docker-mcctl-{version}.tgz"
        if not integrity or npm_integrity(tarball) != integrity:
            raise ValueError(f"The guest CLI tarball integrity does not match npm for {GUEST_PACKAGE}@{version}")
        verifier = ROOT / "platform/services/cli/tools/verify-package.mjs"
        execute(["node", str(verifier), "--tarball", str(tarball)])
        execute(["npm", "install", "--prefix", str(install), registry, "--no-package-lock",
                 "--omit=dev", "--no-audit", "--no-fund", str(tarball)])
        executable = install / "node_modules/.bin/mcctl"
        execute([str(executable), "init", "--skip-validation", "--skip-docker", "--host-ip", "192.0.2.10",
                 "--no-playit", "--no-tailscale", "--no-telemetry"])
        for relative in ("docker-compose.yml", "servers/compose.yml"):
            file = instance / relative
            if not file.is_file() or not file.read_bytes().strip():
                raise ValueError(f"Unattended mcctl init did not create a usable {relative}")
        docker = docker or shutil.which("docker")
        if docker and execute([docker, "compose", "version"], check=False).returncode == 0:
            execute([docker, "compose", "config", "-q"], cwd=instance)
        else:
            print("Docker Compose is unavailable. Verified the generated Compose files after mcctl init.")


def verify_published_npm(version, record, integrity):
    if record is None:
        raise ValueError(f"Published {PACKAGE}@{version} is not visible yet")
    dist = record.get("dist", {})
    if dist.get("integrity") != integrity:
        raise ValueError(f"Registry integrity mismatch for {PACKAGE}@{version}. Recover the original tarball.")
    if not dist.get("attestations", {}).get("provenance"):
        raise ValueError(f"Registry provenance is missing for {PACKAGE}@{version}")
    print(f"Verified npm integrity and provenance for {PACKAGE}@{version}")


def npm_tarball(version):
    url = f"https://registry.npmjs.org/{PACKAGE}/-/mcctl-wsl-{numeric_version(version)}.tgz"
    try:
        with urlopen(url, timeout=30) as response:
            return response.read()
    except HTTPError as error:
        if error.code != 404:
            raise
        return None


def check_launcher(version, integrity, download, fetch_tarball, wait, record=None):
    label = f"{PACKAGE}@{version}"
    if record is None:
        record = visible(lambda: download(PACKAGE, version), label, wait)
    verify_published_npm(version, record, integrity)
    data = visible(lambda: fetch_tarball(version), f"{label} tarball", wait)
    if "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode("ascii") != integrity:
        raise ValueError(f"Downloaded tarball integrity mismatch for {label}")


def publish_npm(folder, version, download, upload, *, source_commit, wait=None, fetch_tarball=npm_tarball):
    verify(folder, version)
    matching_guest(version, download, source_commit, wait=wait)
    tarball = folder / filenames(version)[0]
    integrity = npm_integrity(tarball)
    record = download(PACKAGE, version)
    if record is None:
        try:
            upload(tarball)
        except subprocess.CalledProcessError as error:
            # The write endpoint may already know this immutable version even
            # when the read endpoint still returns 404 on a job rerun.
            if not re.search(r"cannot publish over (?:the )?previously published versions?\b|\bEPUBLISHCONFLICT\b",
                             error.stderr or "", re.IGNORECASE):
                raise
            print(f"Checking previously published {PACKAGE}@{version}", flush=True)
    check_launcher(version, integrity, download, fetch_tarball, wait, record)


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
                    "--provenance", "--ignore-scripts"], check=True, stderr=subprocess.PIPE, text=True)


def github_assets(folder, version, *, announce=False):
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

    release = json.loads(gh("view", "--json", "isDraft,body"))
    if announce:
        check_launcher(version, npm_integrity(folder / filenames(version)[0]), npm_fetch, npm_tarball, time.sleep)
        release_assets(folder, version, release, download, announce=lambda: gh("edit", "--draft=false"))
    else:
        release_assets(folder, version, release, download, upload=upload)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("version", "build", "verify", "verify-guest",
                                           "publish-npm", "publish-assets", "announce"))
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
        else:
            check_smoke_digests(args.directory, version, os.environ.get("MCCTL_WINDOWS_NPM_SHA256", ""),
                                os.environ.get("MCCTL_WINDOWS_ZIP_SHA256", ""))
            if args.action in ("verify-guest", "publish-npm"):
                commit = subprocess.check_output(["git", "-C", str(ROOT), "rev-parse", "HEAD"], text=True).strip()
                if args.action == "verify-guest":
                    guest = matching_guest(version, npm_fetch, commit, wait=time.sleep)
                    smoke_guest(version, guest.get("dist", {}).get("integrity"), wait=time.sleep)
                else:
                    publish_npm(args.directory, version, npm_fetch, npm_upload, source_commit=commit, wait=time.sleep)
            else:
                github_assets(args.directory, version, announce=args.action == "announce")
    except (OSError, ValueError, tarfile.TarError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
