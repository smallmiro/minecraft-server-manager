"""Release safety checks. Run from the installer directory with unittest discover."""
import pathlib
import tempfile
import unittest

from preview import publish, numeric_tag


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name)
        self.tag = "v3.2.1"
        self.exe = "mcctl-setup-3.2.1.exe"
        self.sums = "SHA256SUMS"
        (self.root / self.exe).write_bytes(b"abc")
        (self.root / self.sums).write_text(
            f"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  {self.exe}\n"
        )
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
        self.assertEqual(self.calls, [self.sums, self.exe])

    def test_resume_verified_partial_upload(self):
        self.remote[self.exe] = b"abc"
        self.run_release()
        self.assertEqual(self.calls, [self.sums])

    def test_no_changes_on_conflicts(self):
        for name in (self.sums, self.exe):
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
