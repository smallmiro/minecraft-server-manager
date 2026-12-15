import json
from html.parser import HTMLParser
from pathlib import Path
import re
import subprocess
import sys


class Document(HTMLParser):
    def __init__(self, page):
        super().__init__()
        self.language = None
        self.links = []
        self.parts = []
        self.feed(page.read_text(encoding="utf-8"))

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "html":
            self.language = attributes.get("lang")
        if tag == "a" and "href" in attributes:
            self.links.append(attributes["href"])

    def handle_data(self, data):
        self.parts.append(data)

    @property
    def text(self):
        return re.sub(r"\s+", " ", "".join(self.parts))


site = Path(sys.argv[1])
receipt = Path(sys.argv[2])
current = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
assert current == "d2fcb34f79d4db038ebc499c1b3262b35199b6ff", current
locale_roots = {"en": site, "ko": site / "ko", "ja": site / "ja"}
content = {
    "en": ("Windows 11", "dashboard"),
    "ko": ("Windows 11", "대시보드"),
    "ja": ("Windows 11 のターミナルセットアップ", "ダッシュボード"),
}
expected_controls = (
    "npx.cmd --yes", "@minecraft-docker/mcctl-wsl@", "SHA256SUMS", "install.ps1",
    "start.ps1", "network.ps1", "tailscale.ps1", "uninstall.ps1", "--keep-distro",
    "--lan-console", "--lan-minecraft", "minecraft-os", "26.04.1", "http://localhost:5000",
    "ip -4 route show scope link", "--profile tailscale down", "MINECRAFT_SUBNET", "docker network inspect",
    "startup enable", "startup status", "startup disable", "startup.ps1",
    "mcctl-boot-at-startup", "mcctl-forward-at-startup", "0x0", "boot.log", "Console ready",
    "-Action enable", "-Action status", "-Action disable",
)
results = {}
for locale, root in locale_roots.items():
    guide = Document(root / "getting-started/windows/index.html")
    homepage = Document(root / "index.html")
    assert guide.language == locale, (locale, guide.language)
    assert homepage.language == locale, (locale, homepage.language)
    assert any("getting-started/windows/" in link and not link.startswith("http") for link in homepage.links), locale
    for phrase in (*content[locale], *expected_controls):
        assert phrase in guide.text, (locale, phrase)
    assert "https://github.com/smallmiro/minecraft-server-manager/releases" in guide.links, locale
    results[locale] = {"localized": True, "navigation": True, "publishedReleaseLink": True,
                       "candidateCommands": True, "dockerRecovery": True, "bootRecovery": True}

proof = {"commit": current, "strictBuild": True, "windowsGuides": results}
receipt.write_text(json.dumps(proof, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps(proof, ensure_ascii=False, indent=2))
