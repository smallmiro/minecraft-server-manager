---
description: "Deploys the landing page after a website/ change: merge, fast-forward main, publish through smallmiro/www, and verify www.mirolab.dev/mcctl (웹사이트 배포, 랜딩 페이지 배포)."
model: sonnet
---

# Deploy the Landing Page

`website/` is the source of the landing page. Two GitHub Pages repositories publish it, and both pull this repository's `main` as the `_sources/minecraft-server-manager` submodule:

| Repository | Public URL |
|---|---|
| [smallmiro/www](https://github.com/smallmiro/www) | https://www.mirolab.dev/mcctl/ (production) |
| [smallmiro/smallmiro.github.io](https://github.com/smallmiro/smallmiro.github.io) | https://smallmiro.github.io/mcctl/ |

Their `scripts/build_site.py` runs `website/build.py`, makes root paths (`/assets/…`, `/ko/`) relative, rewrites `https://mcctl.mirolab.dev/` in `<head>`, `sitemap.xml` and `robots.txt` to `<site>/mcctl/`, runs the tests and deploys. The old domain https://mcctl.mirolab.dev/ is a Cloudflare Worker (`website/redirect.js`) that answers 301 to the same path and query under https://www.mirolab.dev/mcctl.

## Rules

- Keep `https://mcctl.mirolab.dev/` as the base URL inside `website/`. The www sitemap tests expect it, and changing it breaks the www build.
- Link with root paths. Paths inside JavaScript strings are not rewritten.
- Change mcctl content here, never in the www repositories. Their own homepage and build follow their `develop` → `main` flow (`.agents/skills/deploy-pages/SKILL.md` there).

## Steps

1. **Test**: `python3 -m unittest website/test_build.py` and `python3 website/build.py`. For visual changes, serve `website/_site`, then take desktop and mobile screenshots in EN, KO and JA.
2. **Check against the www build** when `build.py`, `sitemap.xml`, `robots.txt` or a URL in `<head>` changes. Clone smallmiro/www into the scratchpad and run `git submodule update --init`. Copy `website/` over `_sources/minecraft-server-manager/website/` (rsync without `_site`, `.wrangler`, `__pycache__`), then run `python3 -B scripts/build_site.py && python3 -B -m unittest discover -s tests`.
3. **Merge and fast-forward `main`**: merge the PR into `develop`. Check `git merge-base --is-ancestor origin/main <sha>`, then run `git push origin "<sha>:refs/heads/main"`. This also rebuilds Read the Docs.
4. **Publish**: run `gh workflow run pages.yml -R smallmiro/www --ref main` and the same for `smallmiro/smallmiro.github.io`, or wait for the hourly check at minute 17. Find the run with `gh run list -R <repo> --workflow pages.yml --limit 1` and watch it with `gh run watch <id> -R <repo> --exit-status`. "Deployment request failed … due to in progress deployment" means two runs overlapped. Run it again after the first one finishes.
5. **Verify** for each public URL:
   - `<site>/mcctl/source.json` shows a `website_tree` equal to `git rev-parse <sha>:website`.
   - `/mcctl/`, `/mcctl/ko/` and `/mcctl/ja/` show the change.
   - The canonical link starts with `<site>/mcctl/`.
6. **Redirect Worker**: only needed when `website/redirect.js` or `website/wrangler.jsonc` changed. `deploy-website.yml` redeploys the Worker on the `main` push. Then check that `curl -sI "https://mcctl.mirolab.dev/ko/?a=1"` answers 301 with `location: https://www.mirolab.dev/mcctl/ko/?a=1`.

Report the PR, the `main` revision, both Pages runs and the verified URLs.
