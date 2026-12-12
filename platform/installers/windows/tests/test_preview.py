"""Release safety checks. Run from the installer directory with unittest discover."""
import os
import pathlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from preview import publish, numeric_tag, prepare


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name)
        self.tag = "v3.2.1"
        self.exe = "mcctl-setup-3.2.1.exe"
        self.sums = "SHA256SUMS"
        (self.root / self.exe).write_bytes(b"abc")
        (self.root / self.sums).write_bytes(
            f"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  {self.exe}\n".encode()
        )
        self.root = prepare(self.root, self.tag)
        self.remote = {}
        self.calls = []

    def upload(self, name):
        self.calls.append(name)
        self.remote[name] = (self.root / name).read_bytes()

    def run_release(self):
        publish(self.root, self.tag, self.remote.get, self.upload)

    def test_only_numeric_release_tags(self):
        self.assertTrue(numeric_tag(self.tag))
        for tag in ("v3.2.1-rc1", "v3.2.1+build.1", "v3x2x1", "3.2.1", "v3.2.1\n"):
            self.assertFalse(numeric_tag(tag))

    def test_publish_checksum_first_and_skip_matching_retries(self):
        self.run_release()
        self.run_release()
        self.assertEqual(self.calls, [self.sums, self.exe, "install.ps1", "install.sh"])

    def test_both_launchers_are_pinned_to_the_same_build(self):
        self.run_release()
        ps = self.remote["install.ps1"]
        shell = self.remote["install.sh"]
        self.assertIn(b"3.2.1", ps)
        self.assertIn(self.remote[self.sums][:64], ps)
        self.assertIn(ps, shell)
        self.assertNotIn(b"\r", shell)
        self.assertNotIn(b"/latest/", ps)
        self.assertTrue(ps.endswith(b"\n\n"))

    def test_missing_or_modified_launcher_aborts_before_writing(self):
        (self.root / "install.sh").write_bytes(b"changed")
        with self.assertRaises(ValueError):
            self.run_release()
        (self.root / "install.ps1").unlink()
        with self.assertRaises(FileNotFoundError):
            self.run_release()
        self.assertEqual(self.calls, [])

    @unittest.skipUnless(os.name == "nt", "Windows PowerShell and Git Bash")
    def test_both_windows_stdin_commands_handoff_once_without_a_checkout(self):
        powershell = ["powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-Command", "-"]
        git_sh = pathlib.Path(os.environ["ProgramFiles"]) / "Git/bin/sh.exe"
        # Exercise the generated wrappers but never contact GitHub or start an installer.
        stub = 'function Invoke-McctlLauncher($v, $sha) { Write-Output "$v $sha" }'
        with patch.object(pathlib.Path, "read_text", return_value=stub):
            output = prepare(self.root.parent, self.tag)
        for name, command in (("install.ps1", powershell), ("install.sh", [git_sh])):
            with self.subTest(name=name):
                result = subprocess.run(
                    command, input=(output / name).read_bytes(), cwd=self.root,
                    capture_output=True, timeout=30,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.strip(), b"3.2.1 " + (self.root / self.sums).read_bytes()[:64])

    def test_resume_verified_partial_upload(self):
        self.remote[self.exe] = b"abc"
        self.run_release()
        self.assertEqual(self.calls, [self.sums, "install.ps1", "install.sh"])
        del self.remote["install.sh"]
        self.calls.clear()
        self.run_release()
        self.assertEqual(self.calls, ["install.sh"])

    def test_no_changes_on_conflicts(self):
        for name in (self.sums, self.exe, "install.ps1", "install.sh"):
            self.remote = {name: b"other build"}
            with self.assertRaises(ValueError):
                self.run_release()
            self.assertEqual(self.calls, [])

    def test_local_checksum_and_final_download_are_verified(self):
        with self.assertRaises(ValueError):
            publish(self.root, self.tag, self.remote.get, lambda name: None)
        (self.root / self.exe).write_bytes(b"changed")
        with self.assertRaises(ValueError):
            self.run_release()
        self.assertEqual(self.calls, [])
