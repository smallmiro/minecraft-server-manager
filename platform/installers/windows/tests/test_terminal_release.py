"""Offline release candidate, byte parity and upload recovery tests."""
import base64
import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
import zipfile

from terminal_release import (
    PACKAGE, build, filenames, publish_assets, publish_npm, verify, workspace_version,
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
            "mcctl-boot.ps1", "mcctl-LICENSE.txt", "lib/Engine.ps1", "wsl/rootfs.json",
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

    def test_missing_changed_extra_metadata_and_unsafe_files_are_rejected(self):
        cases = [
            {"package/installer/../private.txt": b"outside"},
            {"package/private.env": b"unexpected"},
            {"package/installer/wsl/provision.sh": b"#!/bin/bash\r\n"},
            {"package/installer/release.exe": b"GUI"},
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
            publish_npm(self.folder, self.version, download, upload, source_commit=source_commit)
        self.assertEqual(published, [])
        registry[guest] = {"version": self.version, "gitHead": "b" * 40}
        with self.assertRaisesRegex(ValueError, "different commit"):
            publish_npm(self.folder, self.version, download, upload, source_commit=source_commit)
        self.assertEqual(published, [])
        registry[guest]["gitHead"] = source_commit
        publish_npm(self.folder, self.version, download, upload, source_commit=source_commit)
        publish_npm(self.folder, self.version, download, upload, source_commit=source_commit)
        self.assertEqual(published, [self.npm_name])
        self.assertTrue(all(version == self.version for _, version in reads))

        prior = registry[PACKAGE]["dist"].pop("attestations")
        with self.assertRaisesRegex(ValueError, "provenance"):
            publish_npm(self.folder, self.version, download, upload, source_commit=source_commit)
        registry[PACKAGE]["dist"]["attestations"] = prior
        registry[PACKAGE]["dist"]["integrity"] = "sha512-conflicting"
        with self.assertRaisesRegex(ValueError, "integrity"):
            publish_npm(self.folder, self.version, download, upload, source_commit=source_commit)
        self.assertEqual(published, [self.npm_name])


if __name__ == "__main__":
    unittest.main()
