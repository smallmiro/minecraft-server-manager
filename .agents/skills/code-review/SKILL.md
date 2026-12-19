---
name: code-review
description: "Review a minecraft-server-manager pull request for introduced bugs and repository rule violations."
---

# Code review

This is the Codex counterpart of the project's `/code-review:code-review` step. In a checkout of `smallmiro/minecraft-server-manager`, read the `AGENTS.md` files and workflow rules that apply to the changes.

Accept an explicit PR number or URL, or resolve the current branch's PR. Read its title, description, state, base, and exact diff. Before a PR exists, review the diff between the intended base and the working branch. Validate findings against the relevant callers or tests. Report introduced, actionable issues with severity, file and line, and impact. State when no actionable issues are found. Keep this skill read-only unless the user explicitly requests `--comment` and authorizes posting to that PR. When posting, use the available GitHub review tool or `gh pr comment`, avoid duplicates, and link to the affected lines.
