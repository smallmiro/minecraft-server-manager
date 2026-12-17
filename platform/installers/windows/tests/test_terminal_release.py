"""Offline release candidate, byte parity and upload recovery tests."""
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile
import unittest
import zipfile

from terminal_release import (
    PACKAGE, build, check_smoke_digests, draft_marker, filenames, publish_assets,
    publish_npm, release_assets, smoke_guest, verify, workspace_version,
)


class TerminalReleaseTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.version = "3.2.1"
        self.tag = f"v{self.version}"
        self.npm_name, self.zip_name = filenames(self.version)
        self.source = self.folder / "installer"
        self.payload = dict.fromkeys([
            "install.ps1", "inspect.ps1", "start.ps1", "network.ps1", "uninstall.ps1",
            "startup.ps1", "tailscale.ps1", "lib/Tailscale.ps1", "mcctl-boot.ps1", "mcctl-LICENSE.txt",
            "lib/Engine.ps1", "wsl/rootfs.json",
            "locales/installer.en.json", "locales/installer.ko.json", "locales/installer.ja.json",
        ], b"fixture\n")
        self.payload["wsl/provision.sh"] = b"#!/bin/bash\n"
        self.metadata = {
            "name": PACKAGE, "version": self.version, "os": ["win32"],
            "bin": {"mcctl-wsl": "src/index.mjs"},
        }
        self.pack()
        self.remote = {}
        self.uploads = []

    def pack(self, extra=None):
        files = {
            "package/package.json": json.dumps(self.metadata).encode(),
            "package/src/index.mjs": b"#!/usr/bin/env node\n",
        }
        for name, data in self.payload.items():
            files[f"package/installer/{name}"] = data
            source = self.source / name
            source.parent.mkdir(parents=True, exist_ok=True)
            source.write_bytes(data)
        files.update(extra or {})
        with tarfile.open(self.folder / self.npm_name, "w:gz") as archive:
            for name, data in files.items():
                member = tarfile.TarInfo(name)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))

    def upload(self, name):
        self.uploads.append(name)
        self.remote[name] = (self.folder / name).read_bytes()

    def test_build_preserves_exact_node_free_payload_and_is_reproducible(self):
        build(self.folder, self.version, self.source)
        zip_path = self.folder / self.zip_name
        original = zip_path.read_bytes()
        with zipfile.ZipFile(zip_path) as archive:
            self.assertEqual(set(archive.namelist()), {*self.payload, "version.txt"})
            self.assertEqual(archive.read("version.txt"), self.version.encode())
            for name, data in self.payload.items():
                self.assertEqual(archive.read(name), data)
        digest = hashlib.sha256(original).hexdigest()
        self.assertEqual((self.folder / "SHA256SUMS").read_bytes(), f"{digest}  {self.zip_name}\n".encode())
        build(self.folder, self.version, self.source)
        self.assertEqual(zip_path.read_bytes(), original)
        verify(self.folder, self.version)

    def test_bundled_version_file_is_used_verbatim_and_must_match(self):
        self.payload["version.txt"] = self.version.encode("ascii")
        self.pack()
        build(self.folder, self.version, self.source)
        with zipfile.ZipFile(self.folder / self.zip_name) as archive:
            self.assertEqual(archive.read("version.txt"), self.payload["version.txt"])
        self.payload["version.txt"] = b"3.2.2"
        self.pack()
        with self.assertRaisesRegex(ValueError, "bundled version"):
            build(self.folder, self.version, self.source)

    def test_both_tailscale_runtime_scripts_are_required(self):
        for name in ("tailscale.ps1", "lib/Tailscale.ps1"):
            with self.subTest(name=name):
                data = self.payload.pop(name)
                self.pack()
                with self.assertRaisesRegex(ValueError, "Missing or empty runtime assets: " + name):
                    build(self.folder, self.version, self.source)
                self.payload[name] = data

    def test_startup_script_is_a_required_terminal_runtime_asset(self):
        for name in ("startup.ps1", "mcctl-boot.ps1"):
            with self.subTest(name=name):
                data = self.payload.pop(name, b"fixture\n")
                self.pack()
                with self.assertRaisesRegex(ValueError, "Missing or empty runtime assets: " + re.escape(name)):
                    build(self.folder, self.version, self.source)
                self.payload[name] = data

    def test_missing_changed_extra_metadata_and_unsafe_files_are_rejected(self):
        cases = [
            {"package/installer/../private.txt": b"outside"},
            {"package/private.env": b"unexpected"},
            {"package/installer/wsl/provision.sh": b"#!/bin/bash\r\n"},
            {"package/installer/release.exe": b"GUI"},
            {"package/installer/lib/Unexpected.cs": b"unexpected source"},
            {"package/installer/install.ps1": b"changed after staging"},
        ]
        for extra in cases:
            with self.subTest(extra=extra):
                self.pack(extra)
                with self.assertRaises(ValueError):
                    build(self.folder, self.version, self.source)
                self.assertFalse((self.folder / self.zip_name).exists())
        for key, value in (("version", "9.9.9"), ("os", ["linux"]), ("bin", {})):
            original = self.metadata[key]
            self.metadata[key] = value
            self.pack()
            with self.assertRaises(ValueError):
                build(self.folder, self.version, self.source)
            self.metadata[key] = original
        del self.payload["inspect.ps1"]
        self.pack()
        with self.assertRaises(ValueError):
            build(self.folder, self.version, self.source)

    def test_workspace_version_matches_all_manifests_and_numeric_release_ref(self):
        for name in ("package.json", "platform/services/cli/package.json",
                     "platform/services/windows-installer/package.json"):
            manifest = self.folder / name
            manifest.parent.mkdir(exist_ok=True, parents=True)
            manifest.write_text(json.dumps({"version": self.version}), encoding="utf-8")
        self.assertEqual(workspace_version(self.folder, f"refs/tags/{self.tag}"), self.version)
        self.assertEqual(workspace_version(self.folder, "refs/heads/develop"), self.version)
        with self.assertRaises(ValueError):
            workspace_version(self.folder, "refs/tags/v3.2.2")
        with self.assertRaises(ValueError):
            workspace_version(self.folder, f"refs/tags/{self.tag}-rc.1")
        manifest.write_text(json.dumps({"version": "9.9.9"}), encoding="utf-8")
        with self.assertRaises(ValueError):
            workspace_version(self.folder, f"refs/tags/{self.tag}")

    def test_upload_resumes_from_partial_release_without_overwriting_old_assets(self):
        build(self.folder, self.version, self.source)
        original = (self.folder / self.zip_name).read_bytes()
        self.remote.update({self.zip_name: original, "mcctl-setup-3.2.1.exe": b"legacy"})
        for _ in range(2):
            publish_assets(self.folder, self.version, self.remote.get, self.upload)
        self.assertEqual(self.uploads, ["SHA256SUMS"])
        self.assertEqual(self.remote["mcctl-setup-3.2.1.exe"], b"legacy")

    def test_conflicting_or_damaged_assets_never_begin_upload(self):
        build(self.folder, self.version, self.source)
        self.remote["SHA256SUMS"] = b"from the old GUI release"
        with self.assertRaisesRegex(ValueError, "Conflicting release asset SHA256SUMS"):
            publish_assets(self.folder, self.version, self.remote.get, self.upload)
        self.remote.clear()
        (self.folder / self.zip_name).write_bytes(b"modified")
        with self.assertRaises(ValueError):
            publish_assets(self.folder, self.version, self.remote.get, self.upload)
        self.assertEqual(self.uploads, [])

    def test_tarball_entry_change_is_rejected_even_when_the_zip_still_matches(self):
        build(self.folder, self.version, self.source)
        npm_sha = hashlib.sha256((self.folder / self.npm_name).read_bytes()).hexdigest()
        zip_sha = hashlib.sha256((self.folder / self.zip_name).read_bytes()).hexdigest()
        check_smoke_digests(self.folder, self.version, npm_sha, zip_sha)
        self.pack({"package/src/index.mjs": b"#!/usr/bin/env node\n// changed after smoke\n"})
        verify(self.folder, self.version)
        with self.assertRaisesRegex(ValueError, "differs from the Windows smoke"):
            check_smoke_digests(self.folder, self.version, npm_sha, zip_sha)
        with self.assertRaisesRegex(ValueError, "Missing or invalid"):
            check_smoke_digests(self.folder, self.version, "", zip_sha)

    def test_managed_draft_resumes_partial_upload_and_announces_only_complete_assets(self):
        build(self.folder, self.version, self.source)
        release = {"isDraft": True, "body": "Keep these notes.\n" + draft_marker(self.version)}
        announced = []
        announce = lambda: announced.append(True)
        self.remote[self.zip_name] = (self.folder / self.zip_name).read_bytes()
        with self.assertRaisesRegex(ValueError, "Missing release assets"):
            release_assets(self.folder, self.version, release, self.remote.get, announce=announce)
        self.assertEqual(announced, [])
        release_assets(self.folder, self.version, release, self.remote.get, upload=self.upload)
        self.assertEqual(self.uploads, ["SHA256SUMS"])
        release_assets(self.folder, self.version, release, self.remote.get, announce=announce)
        self.assertEqual(announced, [True])
        release["isDraft"] = False
        release_assets(self.folder, self.version, release, self.remote.get, announce=announce)
        self.assertEqual(announced, [True])
        self.assertTrue(release["body"].startswith("Keep these notes."))

    def test_published_and_unmanaged_releases_cannot_receive_partial_windows_assets(self):
        build(self.folder, self.version, self.source)
        for release, reason in (
            ({"isDraft": False, "body": "Old GUI notes"}, "Missing release assets"),
            ({"isDraft": True, "body": "Operator draft"}, "workflow draft"),
        ):
            with self.assertRaisesRegex(ValueError, reason):
                release_assets(self.folder, self.version, release, self.remote.get, upload=self.upload)
        self.remote["SHA256SUMS"] = b"previous GUI checksum"
        with self.assertRaisesRegex(ValueError, "Conflicting release asset"):
            release_assets(self.folder, self.version, {"isDraft": False}, self.remote.get, upload=self.upload)
        self.assertEqual(self.uploads, [])

    def test_guest_gate_checks_exact_tarball_and_requires_generated_compose(self):
        package = b"guest tarball fixture"
        integrity = "sha512-" + base64.b64encode(hashlib.sha512(package).digest()).decode()
        commands = []

        def run(args, *, cwd, env, **kwargs):
            commands.append(args)
            if args[:2] == ["npm", "pack"]:
                (cwd / f"minecraft-docker-mcctl-{self.version}.tgz").write_bytes(package)
                self.assertIn(f"@minecraft-docker/mcctl@{self.version}", args)
            elif args[1] == "init":
                self.assertIn("--skip-docker", args)
                self.assertIn("--no-playit", args)
                self.assertIn("--no-telemetry", args)
                self.assertEqual(kwargs["stdin"], subprocess.DEVNULL)
                root = Path(env["MCCTL_ROOT"])
                self.assertTrue(root.is_relative_to(cwd))
                (root / "servers").mkdir(parents=True)
                (root / "docker-compose.yml").write_text("include: [servers/compose.yml]", encoding="utf-8")
                if make_compose:
                    (root / "servers/compose.yml").write_text("services: {}", encoding="utf-8")
            return subprocess.CompletedProcess(args, 0)

        make_compose = False
        with self.assertRaisesRegex(ValueError, "servers/compose.yml"):
            smoke_guest(self.version, integrity, run=run, docker="docker")
        self.assertTrue(any("--tarball" in args for args in commands))
        self.assertFalse(any("config" in args for args in commands))
        make_compose = True
        smoke_guest(self.version, integrity, run=run, docker="docker")
        self.assertEqual(commands[-1], ["docker", "compose", "config", "-q"])
        with self.assertRaisesRegex(ValueError, "guest CLI tarball integrity"):
            smoke_guest(self.version, "sha512-conflicting", run=run, docker="docker")

    def test_registry_lag_has_a_limit_and_never_retries_an_untrusted_guest(self):
        from terminal_release import matching_guest
        delays = []
        guest = {"version": self.version, "gitHead": "abc"}
        records = iter([None, None, guest])
        self.assertEqual(matching_guest(self.version, lambda *_: next(records), "abc", wait=delays.append), guest)
        self.assertEqual(len(delays), 2)
        with self.assertRaisesRegex(ValueError, "different commit"):
            matching_guest(self.version, lambda *_: guest, "wrong", wait=delays.append)
        self.assertEqual(len(delays), 2)
        with self.assertRaisesRegex(ValueError, "@minecraft-docker/mcctl@3.2.1"):
            matching_guest(self.version, lambda *_: None, "abc", wait=delays.append)
        self.assertLessEqual(sum(delays), 300)

    def test_only_registry_misses_for_this_release_are_retried(self):
        from terminal_release import run_guest_npm
        delays = []
        failures = [
            "npm error code E404\nnpm error 404 GET https://registry.npmjs.org/@minecraft-docker/mcctl/-/mcctl-3.2.1.tgz",
            "npm error code ETARGET\nnpm error notarget No matching version found for @minecraft-docker/mod-source-modrinth@^3.2.1.",
        ]

        def run():
            if failures:
                raise subprocess.CalledProcessError(1, ["npm"], stderr=failures.pop(0))
            return "installed"

        self.assertEqual(run_guest_npm(self.version, run, delays.append), "installed")
        self.assertEqual(len(delays), 2)
        for error in ("EACCES", "E404 missing other", "ETARGET @minecraft-docker/shared@3.2.10",
                      "ETARGET unrelated@3.2.1", "EINTEGRITY @minecraft-docker/mcctl@3.2.1"):
            failures.append("npm error code " + error)
            with self.assertRaises(subprocess.CalledProcessError):
                run_guest_npm(self.version, run, delays.append)
        self.assertEqual(len(delays), 2)

    def test_launcher_checks_metadata_and_download_after_a_single_publish(self):
        build(self.folder, self.version, self.source)
        uploads, delays = [], []
        from terminal_release import npm_integrity
        tarball = self.folder / self.npm_name
        record = {"dist": {"integrity": npm_integrity(tarball), "attestations": {"provenance": True}}}
        records = iter([None, None, record, record])
        data = iter([None, tarball.read_bytes(), b"changed"])

        def download(package, version):
            return next(records) if package == PACKAGE else {"version": version, "gitHead": "abc"}

        def publish():
            publish_npm(self.folder, self.version, download, uploads.append, source_commit="abc",
                        wait=delays.append, fetch_tarball=lambda version: next(data))

        publish()
        self.assertEqual(len(delays), 2)
        with self.assertRaisesRegex(ValueError, "integrity"):
            publish()
        self.assertEqual(uploads, [tarball])
        self.assertEqual(len(delays), 2)

    def test_stale_metadata_after_publication_reconciles_only_a_duplicate_error(self):
        from terminal_release import npm_integrity
        build(self.folder, self.version, self.source)
        tarball = self.folder / self.npm_name
        record = {"dist": {"integrity": npm_integrity(tarball), "attestations": {"provenance": True}}}
        records = iter([None, None, record, None])
        errors = iter(["npm error 403 You cannot publish over the previously published versions: 3.2.1.",
                       "npm error 403 Forbidden - not authorized"])

        def download(package, version):
            return next(records) if package == PACKAGE else {"version": version, "gitHead": "abc"}

        def upload(path):
            raise subprocess.CalledProcessError(1, ["npm", "publish"], stderr=next(errors))

        def retry():
            publish_npm(self.folder, self.version, download, upload, source_commit="abc",
                        wait=lambda _: None, fetch_tarball=lambda _: tarball.read_bytes())

        retry()
        with self.assertRaises(subprocess.CalledProcessError):
            retry()

    def test_npm_requires_guest_and_matching_published_integrity_and_provenance(self):
        build(self.folder, self.version, self.source)
        guest = "@minecraft-docker/mcctl"
        source_commit = "a" * 40
        registry = {}
        reads = []
        published = []

        def download(package, version):
            reads.append((package, version))
            return registry.get(package)

        def upload(path):
            published.append(path.name)
            self.assertEqual(path.name, self.npm_name)
            registry[PACKAGE] = {
                "dist": {
                    "integrity": "sha512-" + base64.b64encode(hashlib.sha512(path.read_bytes()).digest()).decode(),
                    "attestations": {"provenance": {"predicateType": "https://slsa.dev/provenance/v1"}},
                },
            }

        with self.assertRaisesRegex(ValueError, "guest CLI"):
            publish_npm(self.folder, self.version, download, upload, source_commit=source_commit,
                        fetch_tarball=lambda _: (self.folder / self.npm_name).read_bytes())
        self.assertEqual(published, [])
        registry[guest] = {"version": self.version, "gitHead": "b" * 40}
        with self.assertRaisesRegex(ValueError, "different commit"):
            publish_npm(self.folder, self.version, download, upload, source_commit=source_commit,
                        fetch_tarball=lambda _: (self.folder / self.npm_name).read_bytes())
        self.assertEqual(published, [])
        registry[guest]["gitHead"] = source_commit
        publish_npm(self.folder, self.version, download, upload, source_commit=source_commit,
                        fetch_tarball=lambda _: (self.folder / self.npm_name).read_bytes())
        publish_npm(self.folder, self.version, download, upload, source_commit=source_commit,
                        fetch_tarball=lambda _: (self.folder / self.npm_name).read_bytes())
        self.assertEqual(published, [self.npm_name])
        self.assertTrue(all(version == self.version for _, version in reads))

        prior = registry[PACKAGE]["dist"].pop("attestations")
        with self.assertRaisesRegex(ValueError, "provenance"):
            publish_npm(self.folder, self.version, download, upload, source_commit=source_commit,
                        fetch_tarball=lambda _: (self.folder / self.npm_name).read_bytes())
        registry[PACKAGE]["dist"]["attestations"] = prior
        registry[PACKAGE]["dist"]["integrity"] = "sha512-conflicting"
        with self.assertRaisesRegex(ValueError, "integrity"):
            publish_npm(self.folder, self.version, download, upload, source_commit=source_commit,
                        fetch_tarball=lambda _: (self.folder / self.npm_name).read_bytes())
        self.assertEqual(published, [self.npm_name])


if __name__ == "__main__":
    unittest.main()
