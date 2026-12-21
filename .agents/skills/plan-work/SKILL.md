---
name: plan-work
description: Prepare a read-only implementation plan for a Minecraft Server Manager change, GitHub issue, issue list, or milestone. Use for dependency ordering, module ownership, design decisions, or a dry run before implementation.
---

# Plan repository work

Use the current request, `--issue <N>`, `--issues <N1,N2,...>`, or `--milestone <N>`. Read issue bodies, labels, milestones, and dependencies with `gh issue view` and `gh issue list` in `smallmiro/minecraft-server-manager`. For a milestone number, resolve it to its title first using `gh api repos/smallmiro/minecraft-server-manager/milestones/<N>`.

- Inspect the relevant code and existing tests. For bugs, trace the root cause. For new behavior, identify the entry points, contracts, and design decisions.
- List affected files, proposed changes, acceptance criteria, and the tests that would verify each behavior. Identify the branch strategy from the rules in [AGENTS.md](../../../AGENTS.md).
- Order issues by explicit dependencies, required interfaces, and overlaps in the files that would change. Map work to the roles in the [execution skill](../work/SKILL.md#module-owners). Mark tasks that can run independently in separate worktrees.
- For UI design, use the [frontend design skill](../frontend-design/SKILL.md) before assigning implementation.
- Present the plan and any unresolved decisions. This mode reads GitHub and the workspace without creating issues, editing files, switching branches, or opening PRs. An approved plan can be passed to `$work`.
