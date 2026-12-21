---
name: work
description: Implement an approved Minecraft Server Manager GitHub issue or milestone, from branch and TDD through verification, review, and pull request. Use for issue execution, milestone work, contributor mode, or read-only workflow previews.
---

# Execute repository work

Follow the shared issue, approval, TDD, and Git-Flow rules in [AGENTS.md](../../../AGENTS.md). Keep the main session responsible for integration and GitHub actions.

## Select the work

- `--issue <N>` loads an existing issue. `--milestone <N>` resolves the milestone number with `gh api repos/smallmiro/minecraft-server-manager/milestones/<N>` and lists its open issues with `gh issue list --repo smallmiro/minecraft-server-manager --milestone "<title>" --state open` using pagination or a sufficient limit. Process dependencies before their dependents. Record blocked issues in `task.md` and continue with independent issues.
- With no selector, use the conversation to identify the work. Reuse its existing issue. For new work, analyze and create the issue as authorized, share it, and get approval before implementation. If the issue is already approved in the conversation, proceed with that scope.
- With `--dry-run`, use the [planning skill](../plan-work/SKILL.md) and show the issue order, base branches, planned verification, and completion target. Read-only commands are sufficient. Leave GitHub, branches and `task.md` untouched.
- Use `--contributor` when requested or when `gh repo view smallmiro/minecraft-server-manager --json viewerPermission` reports no write access. Use `--parallel` for independent milestone issues when parallel execution is available. Use `--merge` when the user authorizes merging. Contributor mode ends with a reviewed PR. Use `--skip-review` only for an explicitly authorized emergency skip and record it in the PR.

## Execute an approved issue

1. Read the issue and confirm its dependencies, approval, and acceptance criteria. For larger changes, plan first with `$plan-work`.
2. Fetch the upstream repository's `develop` and branch from that ref using the issue's branch strategy. Reuse an existing matching feature branch or worktree when possible. Keep unrelated changes in their current checkout. Record the issue and checkpoints in `task.md` in the working checkout. For contributor work, use the original repository as the upstream base and push the feature branch to the fork.
3. Implement the required behavior with TDD and record test results and checkpoints. When the user requests delegation and custom agents are available, assign the relevant role below, branch or worktree, affected files, and expected verification. Use separate worktrees for concurrent edits. Review and integrate their diffs in dependency order. The main session can execute each step directly.
4. Check the affected test suites and inspect the complete diff. For a new or changed CLI interface, run the relevant CLI E2E test under `platform/services/cli/tests/e2e/`. For REST or console changes that affect external behavior, run the relevant Playwright tests against a disposable instance. Review the diff and tests using the [code review skill](../code-review/SKILL.md) and the client's review capability when available. Fix review findings and repeat the affected checks.
5. Commit the verified changes with the issue reference. Check off verified issue items if authorized and able to edit the issue. If issue editing is unavailable, include the completed items in the PR body. Push the feature branch and open or reuse the PR against upstream `develop` (or the target required by the issue's branch strategy). Link the issue with `Closes #<N>` and record the test results. In contributor mode, select the fork branch explicitly.
6. If merging is authorized, wait for the required checks and approvals, address review feedback, and use a merge commit. Confirm the merged PR and linked issue state on GitHub. Revisit milestone dependencies after merge. An open PR for a dependency does not by itself unblock follow-up work that requires the merged code.

## Verify completion

Before reporting completion, check `git status --short --untracked-files=no`, the branch's verification results, and the actual PR via `gh pr view <PR> --repo smallmiro/minecraft-server-manager --json url,state,baseRefName,headRefName,reviewDecision,statusCheckRollup`. Confirm the review outcome and authorized target state. For an authorized merge, also check that the issue is closed. For a milestone, report the PR and remaining dependencies for each issue, and check for open issues when the goal is to close the milestone. If a check cannot run or GitHub is unavailable, report that condition with any work still pending.

## Module owners

| Path or responsibility | Codex agent |
|---|---|
| `platform/services/shared/` and `platform/services/mod-source-*/` | `core-agent` |
| `platform/services/cli/`, including templates | `cli-agent` |
| `platform/services/mcctl-api/` | `backend-agent` |
| `platform/services/mcctl-console/` | `frontend-agent` |
| Remaining `platform/`, `e2e/`, `.github/workflows/`, and agent hooks | `devops-agent` |
| `docs/`, `README*`, `CHANGELOG.md` | `technical-writer` |
| Planning across three or more modules | `orchestrator-agent` |
| Release preparation and verification | `release-manager` |
