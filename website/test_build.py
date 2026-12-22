"""Tests for build.py. Run: python3 -m unittest website/test_build.py"""
import html, json, os, pathlib, re, shutil, subprocess, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build

SRC = '''<!doctype html>
<html lang="en">
<head>
<title>T</title>
<meta name="description" content="D">
<link rel="canonical" href="https://mcctl.mirolab.dev/">
<meta property="og:url" content="https://mcctl.mirolab.dev/">
<meta property="og:title" content="Minecraft Server Manager">
<meta property="og:description" content="OD">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400&family=Noto+Sans+KR:wght@400;500&family=Noto+Sans+JP:wght@400&display=swap">
<script type="application/ld+json">{"@graph":[{"@type":"WebSite"},{"@type":"FAQPage"},{"@type":"SoftwareApplication"}]}</script>
</head>
<body>
<p><span class="en">E<b>1</b></span><span class="ko">K<span>x</span></span><span class="ja">J<br>j</span></p>
<!-- c --> &amp; &#169;
<div class="en ko">both<div>n</div></div><span class="x ko en">y</span>
<img class="ko" src="a.png"><svg class="ja"><use href="#a"/></svg><br class="ko"/>
<a href="/" data-set-lang="en" aria-current="page">en</a><a href="/ko/" data-set-lang="ko">ko</a><a href="/ja/" data-set-lang="ja">ja</a>
</body>
</html>
'''

class T(unittest.TestCase):
    def page(self, lang):
        return build.render(SRC, lang)

    def test_strip(self):
        en, ko, ja = (self.page(l) for l in ("en", "ko", "ja"))
        self.assertIn('<span class="en">E<b>1</b></span>', en)
        self.assertNotIn("K<span", en)
        self.assertNotIn("J<br>", en)
        self.assertIn('<span class="ko">K<span>x</span></span>', ko)
        self.assertNotIn("E<b>", ko)
        self.assertEqual(ja.count('<img'), 0)
        self.assertNotIn('<svg class="ja"', en)
        self.assertIn('<svg class="ja"><use href="#a"/></svg>', ja)
        self.assertNotIn('<br class="ko"/>', en)
        self.assertIn("both", en); self.assertIn("both", ko); self.assertNotIn("both", ja)
        self.assertNotIn(">y<", ja)
        for p in (en, ko, ja):
            self.assertIn("<!-- c --> &amp; &#169;", p)

    def test_identity_for_unmatched(self):
        # no lang-class elements removed => only head substitutions differ
        plain = "<!doctype html>\n<html lang=\"en\"><head></head><body><br/><p>x &amp; y</p></body></html>"
        self.assertEqual(build.strip_langs(plain, "ko"), plain)

    def test_head(self):
        ko = self.page("ko")
        self.assertIn('<html lang="ko">', ko)
        self.assertIn("<title>%s</title>" % build.META["ko"]["title"], ko)
        self.assertIn('href="https://mcctl.mirolab.dev/ko/"', ko)
        self.assertIn('<meta property="og:url" content="https://mcctl.mirolab.dev/ko/">', ko)
        self.assertIn('content="%s"' % build.META["ko"]["description"], ko)
        self.assertIn('data-set-lang="ko" aria-current="page"', ko)
        self.assertNotIn('data-set-lang="en" aria-current="page"', ko)
        en = self.page("en")
        self.assertIn("<title>T</title>", en)
        self.assertIn('data-set-lang="en" aria-current="page"', en)

    def test_hreflang(self):
        for l in ("en", "ko", "ja"):
            p = self.page(l)
            for h, u in (("en", ""), ("ko", "ko/"), ("ja", "ja/"), ("x-default", "")):
                self.assertIn('<link rel="alternate" hreflang="%s" href="https://mcctl.mirolab.dev/%s">' % (h, u), p)

    def test_fonts(self):
        self.assertNotIn("Noto+Sans", self.page("en"))
        self.assertIn("Noto+Sans+KR", self.page("ko")); self.assertNotIn("Noto+Sans+JP", self.page("ko"))
        self.assertIn("Noto+Sans+JP", self.page("ja")); self.assertNotIn("Noto+Sans+KR", self.page("ja"))
        self.assertIn("family=Inter:wght@400&display=swap", self.page("en"))

    def test_jsonld(self):
        def types(p):
            m = re.search(r'<script type="application/ld\+json">(.*?)</script>', p, re.S)
            return [n["@type"] for n in json.loads(m.group(1))["@graph"]]
        self.assertIn("FAQPage", types(self.page("en")))
        for l in ("ko", "ja"):
            self.assertEqual(types(self.page(l)), ["WebSite", "SoftwareApplication"])

class RealSite(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.out = tempfile.mkdtemp()
        build.build(cls.out)

    def read(self, rel):
        with open(os.path.join(self.out, rel), encoding="utf-8") as f:
            return f.read()

    def test_first_server_clipboard_starts_router_without_console(self):
        for directory in build.PATHS.values():
            page = self.read(directory + "index.html")
            section = page.split('<section id="start">')[1].split('</section>')[0]
            command = html.unescape(re.search(r'data-copy="([^"]+)"', section)[1])
            self.assertEqual(command.splitlines(), [
                "npm install -g @minecraft-docker/mcctl",
                "mcctl init",
                "mcctl router start",
                "mcctl create myserver -t PAPER -v 1.21.1",
            ])
            displayed = re.search(r'<pre>(.*?)</pre>', section, re.S)[1]
            self.assertEqual(re.sub(r'<span[^>]*>\$</span> ', '', displayed), command)

    def test_install_paths_and_windows_release(self):
        for lang, directory in build.PATHS.items():
            page = self.read(directory + "index.html")
            docs = "https://minecraft-server-manager.readthedocs.io/en/latest/"
            links = re.findall(r'href="([^"]+)"', page)
            self.assertIn(docs + directory + "getting-started/windows/", links)
            native = "ko/" if lang == "ko" else ""
            self.assertIn(docs + native + "getting-started/installation/", links)
            commands = [html.unescape(c) for c in re.findall(r'data-copy="([^"]+)"', page)]
            windows = [cmd for cmd in commands if "mcctl-wsl@" in cmd]
            self.assertEqual(len(windows), 1)
            match = re.fullmatch(r'npx\.cmd --yes "@minecraft-docker/mcctl-wsl@(\d+\.\d+\.\d+)" install', windows[0])
            self.assertIsNotNone(match)
            self.assertIn("https://github.com/smallmiro/minecraft-server-manager/releases/tag/v" + match[1], links)
            displayed = re.findall(r"<code>([^<>]+)</code>", page)
            self.assertIn(windows[0], [html.unescape(c) for c in displayed])
            graph = json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', page, re.S)[1])["@graph"]
            app = next(node for node in graph if node["@type"] == "SoftwareApplication")
            self.assertIn("Windows 11", app["operatingSystem"])

    def test_pages(self):
        for lang, rel in (("en", "index.html"), ("ko", "ko/index.html"), ("ja", "ja/index.html")):
            p = self.read(rel)
            others = {"en", "ko", "ja"} - {lang}
            for m in re.finditer(r'class="([^"]*)"', p):
                c = set(m.group(1).split())
                self.assertFalse(c & others and lang not in c, m.group(0))
            self.assertIn('<html lang="%s">' % lang, p)
            for m in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', p, re.S):
                json.loads(m.group(1))
            self.assertEqual(p.count('hreflang="x-default"'), 1)
            self.assertNotRegex(p, r'(?:src|href)="assets/|url\("assets/')
            # JS must not select elements the build stripped for this language
            self.assertNotRegex(p, r"querySelector(?:All)?\(['\"][^'\"]*\.(?:%s)\b" % "|".join(others))
            for a in re.findall(r'(?:src|href)="(/assets/[^"?#]+)"|url\("(/assets/[^"]+)"\)', p):
                f = a[0] or a[1]
                self.assertTrue(os.path.exists(os.path.join(self.out, f.lstrip("/"))), f)

    def test_signing_and_privacy(self):
        for rel in ("index.html", "ko/index.html", "ja/index.html"):
            page = self.read(rel)
            self.assertIn("blob/main/CODE_SIGNING_POLICY.md", page)
            self.assertIn("https://mcctl.mirolab.dev/privacy.html", page)
        privacy = self.read("privacy.html")
        for detail in ("Google Analytics", "DO_NOT_TRACK=1", "telemetry", "Windows", "installation ID"):
            self.assertIn(detail, privacy)
        self.assertNotIn("googletagmanager.com", privacy)

    def test_copy_excludes(self):
        for n in ("build.py", "wrangler.jsonc", "redirect.js", "test_build.py", "mirolab-layout.json", "_site"):
            self.assertFalse(os.path.exists(os.path.join(self.out, n)), n)

    def test_standalone_and_embedded_navigation(self):
        for lang, directory in build.PATHS.items():
            page = self.read(directory + "index.html")
            self.assertEqual(page.count('<header class="ml-header">'), 1)
            self.assertEqual(page.count('<footer class="ml-footer">'), 1)
            self.assertIn('href="https://www.mirolab.dev/roadmo/' + directory + '"', page)
            self.assertIn('data-set-lang="' + lang + '"', page)
            self.assertIn('href="#commands"', page)
            self.assertIn('/blob/main/LICENSE', page)
            self.assertIn('id="ml-content"', page)
            header = page.split('<header class="ml-header">', 1)[1].split("</header>", 1)[0]
            footer = page.split('<footer class="ml-footer">', 1)[1].split("</footer>", 1)[0]
            self.assertIn('href="#commands"', header)
            self.assertEqual(header.count('class="ml-flag"'), 3)
            self.assertIn("/blob/main/LICENSE", footer)
        with tempfile.TemporaryDirectory() as folder:
            build.build(folder, embedded=True)
            with open(os.path.join(folder, "index.html"), encoding="utf-8") as f:
                embedded = f.read()
            self.assertNotIn('<header class="ml-header">', embedded)
            self.assertIn('<div class="top ml-project-nav">', embedded)

    def test_definition_matches_across_search_and_ai_sources(self):
        def plain(text):
            return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>|`", "", text))).strip()
        with open(os.path.join(self.out, "index.html"), encoding="utf-8") as f:
            page = f.read()
        with open(os.path.join(self.out, "llms.txt"), encoding="utf-8") as f:
            guide = plain(f.read())
        graph = json.loads(re.search(r'application/ld\+json">(.*?)</script>', page, re.S)[1])["@graph"]
        faq = next(node for node in graph if node["@type"] == "FAQPage")["mainEntity"]
        answers = {q["name"]: q["acceptedAnswer"]["text"] for q in faq}
        body = plain(page.partition("</head>")[2])
        for name in ("What is Minecraft Server Manager (mcctl)?", "Can I run it on Kubernetes?",
                     "Can friends outside my home network join without port forwarding?"):
            self.assertIn(plain(answers[name]), body)
            self.assertIn(plain(answers[name]), guide)

    def test_mcctl_keyword(self):
        for rel in ("index.html", "ko/index.html", "ja/index.html"):
            p = self.read(rel)
            self.assertRegex(p, r"<title>mcctl ", rel)
            self.assertRegex(p, r'<meta name="description" content="[^"]*mcctl', rel)
            self.assertIn('<meta property="og:title" content="mcctl — Minecraft Server Manager">', p, rel)

    def test_figure_has_no_role(self):
        # a captioned <figure> allows no ARIA role but figure (Lighthouse aria-allowed-role)
        for rel in ("index.html", "ko/index.html", "ja/index.html"):
            self.assertNotRegex(self.read(rel), r"<figure\b[^>]*\srole=", rel)

@unittest.skipUnless(shutil.which("node"), "node is not installed")
class Redirect(unittest.TestCase):
    """mcctl.mirolab.dev answers 301 to the same path under www.mirolab.dev/mcctl (#931)."""

    def test_keeps_path_and_query(self):
        worker = pathlib.Path(build.HERE, "redirect.js").as_uri()
        js = ("const { default: w } = await import(process.argv[1]);"
              "for (const u of process.argv.slice(2)) { const r = await w.fetch(new Request(u));"
              " console.log(r.status, r.headers.get('location')); }")
        out = subprocess.run(["node", "--input-type=module", "-e", js, worker,
                              "https://mcctl.mirolab.dev/", "https://mcctl.mirolab.dev/ko/?utm_source=x",
                              "https://mcctl.mirolab.dev/llms.txt"],
                             capture_output=True, text=True, check=True).stdout.splitlines()
        self.assertEqual(out, ["301 https://www.mirolab.dev/mcctl/",
                               "301 https://www.mirolab.dev/mcctl/ko/?utm_source=x",
                               "301 https://www.mirolab.dev/mcctl/llms.txt"])

if __name__ == "__main__":
    unittest.main()
