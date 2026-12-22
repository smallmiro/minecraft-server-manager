#!/usr/bin/env python3
"""Build per-language landing pages (en, ko, ja) from index.html into _site/.

Usage: python3 website/build.py   (stdlib only)
"""
import html
import argparse
import json
import os
import re
import shutil
import sys
from urllib.request import Request, urlopen
from html.parser import HTMLParser

HERE = os.path.dirname(os.path.abspath(__file__))
# Keep this origin: smallmiro/www builds this folder and rewrites it to https://www.mirolab.dev/mcctl/
# (its sitemap tests expect it), and the old domain itself redirects there (redirect.js).
BASE = "https://mcctl.mirolab.dev/"
LANGS = ("en", "ko", "ja")
PATHS = {"en": "", "ko": "ko/", "ja": "ja/"}
IGNORE = (".wrangler", "_site", "build.py", "test_build.py", "wrangler.jsonc", "redirect.js", "__pycache__", "node_modules")
LAYOUT_FILE = "mirolab-layout.json"
LAYOUT_URL = "https://www.mirolab.dev/assets/mcctl-layout.json"

# en: values already in index.html (None = leave untouched)
META = {
    "en": {},
    "ko": {
        "title": "mcctl — 셀프 호스팅 마인크래프트 서버 관리 도구 (Docker·Kubernetes)",
        "description": "mcctl은 마인크래프트 자바 서버를 직접 호스팅하고 CLI와 웹 콘솔로 관리하는 Docker Compose 기반 오픈소스 도구입니다. 중소 규모는 k3s·MicroK8s, 대규모는 Kubernetes에서 관리하고 Tailscale을 자체 지원합니다.",
        "og_description": "Docker Compose나 Kubernetes에서 마인크래프트 서버를 직접 호스팅하고 CLI와 웹 콘솔로 관리하세요.",
    },
    "ja": {
        "title": "mcctl — セルフホスト型 Minecraft サーバー管理ツール (Docker・Kubernetes)",
        "description": "mcctl は、Minecraft Java サーバーをセルフホストし、CLI と Web コンソールで管理する Docker Compose ベースのオープンソースツールです。中小規模は k3s・MicroK8s、大規模は Kubernetes で管理でき、Tailscale を標準でサポートします。",
        "og_description": "Docker Compose や Kubernetes で Minecraft サーバーをセルフホストし、CLI と Web コンソールで管理。",
    },
}

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}


class _Stripper(HTMLParser):
    """Re-emits the input verbatim, dropping elements that belong only to other languages."""

    def __init__(self, lang):
        super().__init__(convert_charrefs=False)
        self.lang, self.out, self.skip = lang, [], []  # skip: stack of open tag names

    def _drop(self, attrs):
        if self.lang is None:
            return False
        classes = set((dict(attrs).get("class") or "").split())
        return bool(classes & (set(LANGS) - {self.lang})) and self.lang not in classes

    def _emit(self, s):
        if not self.skip:
            self.out.append(s)

    def handle_starttag(self, tag, attrs):
        if self.skip:
            if tag not in VOID:
                self.skip.append(tag)
        elif self._drop(attrs):
            if tag not in VOID:
                self.skip.append(tag)
        else:
            self.out.append(self.get_starttag_text())

    def handle_startendtag(self, tag, attrs):
        if not self.skip and not self._drop(attrs):
            self.out.append(self.get_starttag_text())

    def handle_endtag(self, tag):
        if self.skip:
            if tag in self.skip:
                while self.skip.pop() != tag:
                    pass
        else:
            self.out.append("</%s>" % tag)

    def handle_data(self, d): self._emit(d)
    def handle_entityref(self, n): self._emit("&%s;" % n)
    def handle_charref(self, n): self._emit("&#%s;" % n)
    def handle_comment(self, d): self._emit("<!--%s-->" % d)
    def handle_decl(self, d): self._emit("<!%s>" % d)
    def handle_pi(self, d): self._emit("<?%s>" % d)
    def unknown_decl(self, d): self._emit("<![%s]>" % d)


def strip_langs(text, lang):
    p = _Stripper(lang)
    p.feed(text)
    p.close()
    return "".join(p.out)


def _sub1(pattern, repl, text, flags=0):
    new, n = re.subn(pattern, lambda m: repl, text, count=1, flags=flags)
    assert n == 1, "pattern not found: " + pattern
    return new


def _meta(text, attr, name, value):
    return re.sub(r'(<meta %s="%s" content=")[^"]*(")' % (attr, re.escape(name)),
                  lambda m: m.group(1) + html.escape(value) + m.group(2), text, count=1)


def render(src, lang):
    t = strip_langs(src, lang)
    m = META[lang]
    t = _sub1(r'<html lang="[^"]*">', '<html lang="%s">' % lang, t)
    if "title" in m:
        t = _sub1(r"<title>.*?</title>", "<title>%s</title>" % html.escape(m["title"]), t, re.S)
    if "description" in m:
        t = _meta(t, "name", "description", m["description"])
    if "og_description" in m:
        t = _meta(t, "property", "og:description", m["og_description"])
    if "title" in m:
        t = _meta(t, "property", "og:title", "mcctl — Minecraft Server Manager")
    url = BASE + PATHS[lang]
    t = _sub1(r'<meta property="og:url" content="[^"]*">', '<meta property="og:url" content="%s">' % url, t)
    alts = "".join('\n<link rel="alternate" hreflang="%s" href="%s">' % (h, BASE + PATHS.get(h, ""))
                   for h in LANGS + ("x-default",))
    t = _sub1(r'<link rel="canonical" href="[^"]*">', '<link rel="canonical" href="%s">%s' % (url, alts), t)
    # fonts: keep only the Noto Sans family this language needs
    for fam in ("KR", "JP"):
        if lang != {"KR": "ko", "JP": "ja"}[fam]:
            t = re.sub(r"&family=Noto\+Sans\+%s[^&\"]*" % fam, "", t)
    # language switcher: mark the current page
    t = re.sub(r'(<a [^>]*data-set-lang="\w+")( aria-current="page")?',
               lambda mm: mm.group(1) + (' aria-current="page"' if mm.group(1).endswith('"%s"' % lang) else ""), t)
    if lang != "en":
        t = re.sub(r'(<script type="application/ld\+json">)(.*?)(</script>)',
                   lambda mm: mm.group(1) + _drop_faq(mm.group(2)) + mm.group(3), t, flags=re.S)
    return t


def _drop_faq(raw):
    data = json.loads(raw)
    data["@graph"] = [n for n in data["@graph"] if n.get("@type") != "FAQPage"]
    return "\n" + json.dumps(data, ensure_ascii=False, indent=2) + "\n"


def load_layout(online=False):
    if online:
        try:
            request = Request(LAYOUT_URL, headers={
                "User-Agent": "MiroLab-website-build/1.0 (+https://github.com/smallmiro/minecraft-server-manager)",
                "Accept": "application/json",
            })
            with urlopen(request, timeout=5) as response:
                layout = json.load(response)
            if layout["version"] != 1 or not all(lang in layout["pages"] for lang in LANGS):
                raise ValueError("unsupported layout format")
            return layout
        except (OSError, ValueError, KeyError, TypeError) as error:
            print("Using the bundled MiroLab layout: %s" % error, file=sys.stderr)
    with open(os.path.join(HERE, LAYOUT_FILE), encoding="utf-8") as f:
        return json.load(f)


def compose_project_layout(page):
    """Move each translated product block into its slot when the shared layout supplies one."""
    for name in ("mcctl-nav", "mcctl-credits"):
        slot = f"<!-- {name} -->"
        if slot not in page:
            continue
        start, end = f"<!-- {name}:start -->", f"<!-- {name}:end -->"
        if any(page.count(marker) != 1 for marker in (slot, start, end)):
            raise ValueError(f"Expected one {name} slot and one source block")
        before, _, content = page.partition(start)
        block, _, after = content.partition(end)
        page = (before + after).replace(slot, block.strip(), 1)
    return page


def build(out=None, *, embedded=False, layout=None):
    out = out or os.path.join(HERE, "_site")
    shutil.rmtree(out, ignore_errors=True)
    shutil.copytree(HERE, out, ignore=shutil.ignore_patterns(*IGNORE, LAYOUT_FILE))
    if not embedded:
        layout = layout or load_layout()
        for ext in ("css", "js"):
            with open(os.path.join(out, "assets", "mirolab-layout." + ext), "w", encoding="utf-8") as f:
                f.write(layout[ext])
    with open(os.path.join(HERE, "index.html"), encoding="utf-8") as f:
        src = f.read()
    manifest = os.path.join(HERE, "..", "package.json")
    if os.path.isfile(manifest):
        with open(manifest, encoding="utf-8") as f:
            version = html.escape(json.load(f)["version"])
        src = src.replace('data-version hidden></span>', f'data-version>v{version}</span>')
    for lang in LANGS:
        d = os.path.join(out, PATHS[lang])
        os.makedirs(d, exist_ok=True)
        page = render(src, lang)
        fragments = {} if embedded else layout["pages"][lang]
        assets = "" if embedded else ('<link rel="stylesheet" href="/assets/mirolab-layout.css">\n'
                                      '<script defer src="/assets/mirolab-layout.js"></script>')
        page = page.replace("<!-- mirolab-head -->", assets)
        for name in ("header", "footer"):
            page = page.replace("<!-- mirolab-" + name + " -->", fragments.get(name, ""))
        if not embedded:
            page = compose_project_layout(page)
            page = page.replace("<main>", '<main id="ml-content" tabindex="-1">', 1)
        with open(os.path.join(d, "index.html"), "w", encoding="utf-8", newline="") as f:
            f.write(page)
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="use the bundled MiroLab layout")
    args = parser.parse_args()
    print("built", build(layout=load_layout(online=not args.offline)))
