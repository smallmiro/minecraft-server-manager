# Git Workflow

This project follows the Git-Flow branching strategy with Semantic Versioning. Every change starts from a GitHub issue and lands on `develop` through a pull request.

## Branches

```text
main      ← released source, promoted by reviewed PR from the release tag
  │
develop   ← integration branch for changes before release
  │
  ├── feature/<issue>-<description>   new features, improvements, refactoring
  ├── bugfix/<issue>-<description>    non-urgent bug fixes
  ├── release/<version>               release preparation (maintainers)
  └── hotfix/<version>                urgent production fixes (maintainers)
```

| Type | Pattern | Example | When |
|------|---------|---------|------|
| Feature | `feature/<issue>-<description>` | `feature/12-add-backup` | New features, improvements, refactoring |
| Bugfix | `bugfix/<issue>-<description>` | `bugfix/15-fix-lock` | Regular, non-urgent bugs |
| Release | `release/<version>` | `release/2.30.0` | Preparing a release |
| Hotfix | `hotfix/<version>` | `hotfix/2.30.1` | Production incidents, urgent bugs, risk of data loss |

Never commit directly to `develop` or `main`.

## Standard Workflow

1. Create the GitHub issue in the original repository (`smallmiro/minecraft-server-manager`) with Summary, Root Cause or Requirements, Solution / Implementation Plan, Files to Modify, and Acceptance Criteria as checkboxes.
2. Share the issue for approval. After approval, create a branch from an up-to-date `develop`, with the issue number in its name. If you work from a fork, push the branch there.
3. Implement with TDD and commit with the issue reference (`#<issue>`). Check off acceptance criteria as you go.
4. Open one PR per issue against `develop` of the original repository, with `Closes #<issue>` in the body.
5. Address review comments with new commits on the same branch.
6. After merge, delete the branch locally and on your fork.

Setup commands for the fork and the `upstream` remote are in the [Development Guide](index.md#fork-and-set-up).

## Commit Messages

```text
<type>: <description> (#<issue-number>)

<body>
```

A scope is optional, for example `feat(cli): add mod search (#123)`. When an agent writes a change, add a `Co-Authored-By` trailer identifying that agent.

| Type | Description | Example |
|------|-------------|---------|
| `feat` | New feature | `feat: add world backup command (#12)` |
| `fix` | Bug fix | `fix: resolve lock file race condition (#15)` |
| `docs` | Documentation | `docs: update CLI reference (#20)` |
| `refactor` | Refactoring with no behavior change | `refactor: extract validation logic (#25)` |
| `test` | Tests | `test: add world locking tests (#30)` |
| `chore` | Maintenance, releases | `chore(release): bump version to v2.30.0` |

Avoid vague messages such as "fix", "update", or "changes".

## TDD

Every feature, bug fix, and improvement follows **Red → Green → Refactor**:

1. **Red**: write a failing test that defines the expected behavior.
2. **Green**: write the minimum code that makes it pass.
3. **Refactor**: clean up while the tests stay green.

PRs without tests are not accepted, except for documentation-only changes and configuration changes with no logic. Where tests live is listed in the [Development Guide](index.md#build-and-test).

## Tidy First

Never mix structural and behavioral changes in the same commit.

| Change type | Examples |
|-------------|----------|
| Structural | Rename, extract function, move file |
| Behavioral | New feature, bug fix, logic change |

```bash
# Good: two separate commits
git commit -m "refactor: extract validate_world function (#7)"
git commit -m "feat: add world existence check (#7)"

# Bad: mixed in one commit
git commit -m "feat: add validation with new helper function (#7)"
```

## Task Checkpoint (`task.md`)

Use the git-ignored `task.md` in your working checkout to record the issue and local progress.

```markdown
## Working On
- [ ] Implementing lock.sh (#5)

## Context
- Branch: feature/5-world-locking

## Notes
- lock file format: <server>:<timestamp>:<pid>
```

Record requirements and acceptance criteria in the GitHub issue.

## Coding Agent Workflows

Both clients follow the issue approval and Git-Flow rules in the root `AGENTS.md`. Start a session from the repository root and enter these examples in the chat input. GitHub reads and PR creation use an authenticated `gh` CLI.

| Task | Claude Code | Codex |
|---|---|---|
| Plan an issue | `/plan-work --issue 42` | `$plan-work --issue 42` |
| Plan a milestone | `/plan-work --milestone 7` | `$plan-work --milestone 7` |
| Preview execution | `/work --milestone 7 --dry-run` | `$work --milestone 7 --dry-run` |
| Implement an approved issue | `/work --issue 42` | `$work --issue 42` |
| Open a contributor PR | `/work --issue 42 --contributor` | `$work --issue 42 --contributor` |
| Write or review documentation | `/write-docs review cli/commands` | `$write-docs review cli/commands` |
| Sync docs, refresh the reference, or rebuild the knowledge base | `/sync-docs`, `/update-docs`, `/build-kb` | `$sync-docs`, `$update-docs`, `$build-kb` |
| Deploy the landing page | `/deploy-website` | `$deploy-website` |

Claude Code v2.1.277 or later supports reading `AGENTS.md` directly. If a parent or local Claude instruction file takes precedence, select `claude-md-and-agents-md` under Project instructions in `/config`. Run `/memory` in a new session to verify the file loaded. [Claude Code project instruction documentation](https://code.claude.com/docs/en/memory#agents-md)

Claude Code loads `.claude/skills/` and `.claude/agents/`. Running `/work --issue 42` for a shared issue authorizes work through merge, with a Stop hook checking completion. Contributor mode ends at a reviewed PR. See the [Claude Code collaboration guide](agent-collaboration.md).

Codex loads `.agents/skills/` and `.codex/agents/`. The `$work` skill checks tests, review, and the PR's GitHub state. Request `$work --issue 42 --merge` to authorize work through merge. To delegate, ask Codex to use a named role for a specific task, such as `Have cli-agent map the CLI test coverage`. If the skills are missing from the picker, open a new session at the repository root.

[Codex skills documentation](https://learn.chatgpt.com/docs/build-skills) · [Codex subagents documentation](https://learn.chatgpt.com/docs/agent-configuration/subagents)

## Semantic Versioning

The project follows [Semantic Versioning 2.0.0](https://semver.org/). All six npm packages (`@minecraft-docker/shared`, `mod-source-modrinth`, `mcctl`, `mcctl-api`, `mcctl-console`, `mcctl-wsl`) and the root `package.json` share one version.

| Part | Increment when | Example |
|------|----------------|---------|
| **MAJOR** | Incompatible or breaking changes | `1.9.0` → `2.0.0` |
| **MINOR** | New backward-compatible features | `2.29.1` → `2.30.0` |
| **PATCH** | Backward-compatible bug fixes | `2.29.0` → `2.29.1` |

Incrementing MAJOR resets MINOR and PATCH to 0; incrementing MINOR resets PATCH to 0.

## Release Process

Releases are run by maintainers, usually through the `release-manager` agent.

1. **Branch**: create `release/<version>` from `develop`.
2. **Prepare**: in one `chore(release): bump version to v<version>` commit, bump the version in the root and all six package `package.json` files, add the version to `CHANGELOG.md`, copy it to `platform/services/cli/CHANGELOG.md`, update the Changelog section of `platform/services/cli/README.md` (shown on the npm page), and update `README.md` and `docs/documentforllmagent.md` as needed.

    Update the opening “What's new” section in `platform/services/cli/README.md` as well as its changelog. Match the heading, Windows launcher examples and release link to the new package version. From `platform/services/cli`, run `npm pack --ignore-scripts` and inspect `package/README.md` in the tarball before tagging. After publication, verify the version and first heading on the [public npm page](https://www.npmjs.com/package/@minecraft-docker/mcctl).

    Before the bump commit, merge any open Dependabot docker PRs, then run `node scripts/pin-images.mjs <version>`. It reads the registry only, updates the digest and platforms of every image in `image-pins.json`, and prints a table for the release notes. It exits with code 1 when an image has no `linux/arm64` or `linux/amd64`, or when the `platform/docker/bluemap/Dockerfile` `FROM` line has no digest or a digest behind the registry; hold the release then. Include the updated `image-pins.json` in the bump commit and paste the table into the release notes.
3. **Merge and tag**: merge the release branch into `develop`, then create and push an annotated tag.

    ```bash
    git tag -a v2.30.0 -m "Release v2.30.0"
    git push origin v2.30.0
    ```

4. **CI**: the `v*` tag triggers `.github/workflows/release.yml`, which builds the workspace, publishes the five guest packages and the Windows launcher to npm, creates the GitHub Release, and deploys the MkDocs site to GitHub Pages.
5. **Verify**: check that `npm view <package> version` returns the new version for all six packages. CI generates the release notes from the commit list, so apply curated notes only after CI finishes (`gh release edit v<version> --notes-file ...`).

### Promote the release to Read the Docs

The [default documentation site](https://minecraft-server-manager.readthedocs.io/) opens
`latest`, built from `main`. The `stable` build follows release tags. The GitHub
Pages job updates `gh-pages` independently.

1. After a numeric release is public, verify the tag commit against the successful
   release run. Start the promotion from that commit even if `develop` has advanced.
   For example, for v3.4.0 run the following commands from a clean checkout.

    ```bash
    git fetch origin main --tags
    git rev-parse 'v3.4.0^{commit}'
    git switch -c release/3.4.0-main v3.4.0
    git merge --no-ff --no-commit origin/main
    git diff --cached HEAD
    ```

2. Review differences from the tag. Preserve approved documentation corrections
   already on `main`. Resolve duplicate navigation entries and translations.
   Stop if application code would differ from the tag. Run `mkdocs build --strict`
   and check all three Windows guides. Commit the reviewed merge if one is pending.
3. Push the promotion branch and open a PR targeting `main`. Require CI,
   including CLI JSON tests. Use a merge commit to retain the release history.
   Bring main-only guide fixes back to `develop` by reviewed PR.
4. Check the [Read the Docs builds](https://app.readthedocs.org/projects/minecraft-server-manager/builds/).
   Match the successful `latest` build to the resulting `main` commit and
   `stable` to the release commit. Follow the default site link in a fresh
   browser. For both versions check `getting-started/windows/`,
   `ko/getting-started/windows/` and `ja/getting-started/windows/` under
   `/en/<version>/`. Confirm the npm command, ZIP checksum instructions and
   startup commands. Record both build links and commit IDs in the release PR.
5. For a stale build, check the version mapping and webhook, then rebuild the
   expected commit. Correct content through a reviewed PR and repeat the checks.
   Keep the released tag and published npm packages unchanged.

### Dependency Updates

`.github/dependabot.yml` runs Dependabot weekly. It groups npm minor and patch bumps into one PR (major bumps stay separate), and covers the BlueMap base image digest and the `mc-router` image in the CLI templates. It ignores `itzg/minecraft-server` and major `eclipse-temurin` bumps. A `mc-router` version PR must also update `image-pins.json`, or CI fails.

### CI Workflows

| Workflow | Trigger | Purpose |
|----------|---------|---------|
| `ci.yml` | Every PR to `develop`/`main`, push to `develop`, called by `release.yml` | Build, lint, typecheck and test all packages; script tests on Linux and macOS; compose validation |
| `e2e.yml` | Daily at 03:00 KST, manual dispatch | Management Console E2E (Playwright) |
| `release.yml` | Push of a `v*` tag | Runs `ci.yml` first, then npm publish, GitHub Release, docs deploy |
| `deploy-website.yml` | Push to `main` touching `website/redirect.js` or `website/wrangler.jsonc`, manual dispatch | Deploy the Cloudflare Worker that redirects mcctl.mirolab.dev to www.mirolab.dev/mcctl |

The landing page itself is published by [smallmiro/www](https://github.com/smallmiro/www) at https://www.mirolab.dev/mcctl/. It builds `website/` from `main` every hour at minute 17, or when its **Publish MiroLab Pages** workflow is run.

## Code Quality

- Remove duplication by extracting shared logic.
- Use names that describe intent.
- Keep each function to one responsibility.
- Keep commits small and atomic so they are easy to review and revert.
