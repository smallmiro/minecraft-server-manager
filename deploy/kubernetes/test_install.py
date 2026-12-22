import unittest
from unittest import mock

import install


class Preflight(unittest.TestCase):
    def test_management_origins(self):
        install.origins("http://127.0.0.1:5001", "http://localhost:5000", False)
        install.origins("https://api.example.org", "https://console.example.org", True)
        for url in ["http://192.0.2.1:5001", "https://u:p@host", "https://api.example.org/a",
                    "http://localhost:70000", "https://console.example.org"]:
            with self.assertRaises(ValueError):
                install.origins(url, "https://console.example.org", True)
        with self.assertRaises(ValueError):
            install.origins("http://192.0.2.3", "http://localhost:5000", False)

    def test_secret_contract(self):
        secrets = install.credentials(install.defaults(), initialized=False)
        self.assertIn(("mc-console", "mcctl-admin"), secrets)
        self.assertNotIn(("mc-control", "mcctl-playit"), secrets)
        values = install.defaults()
        values["playit"]["enabled"] = True
        values["tailscale"]["enabled"] = True
        secrets = install.credentials(values, initialized=True)
        self.assertNotIn(("mc-console", "mcctl-admin"), secrets)
        self.assertIn(("mc-control", "mcctl-tailscale"), secrets)
        self.assertIn(("mc-control", "mcctl-playit"), secrets)

    def test_published_chart_defaults(self):
        oci = "oci://ghcr.io/smallmiro/charts/mcctl"
        with mock.patch("install.subprocess.check_output", return_value="images: {api: a}\n") as helm:
            self.assertEqual(install.defaults(oci, "3.6.2"), {"images": {"api": "a"}})
        helm.assert_called_once_with(["helm", "show", "values", oci, "--version", "3.6.2"], text=True)
        with self.assertRaises(ValueError):
            install.defaults(oci, None)
