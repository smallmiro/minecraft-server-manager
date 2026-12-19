# CLAUDE.md

@AGENTS.md

## Claude Code

Start Claude Code from the repository root. The import supplies the shared project rules, including the issue approval and Git-Flow workflow.

- Claude Code loads project subagents from `.claude/agents/` and skills from `.claude/skills/`. Invoke skills with `/name`.
- Use `/plan-work --issue <N>` for a read-only plan. Use `/work --issue <N> --dry-run` to preview the workflow. After the issue is shared, run `/work --issue <N>` to authorize implementation through merge. Use `--contributor` for work from a fork.
- `/work` registers its Stop hook through the skill frontmatter. The hook reads the state for the current Claude session. Use `/hooks` if the hook does not run.
- `/work` can use the `code-review` plugin when installed. For UI design, use `frontend-design` when available. The main session can handle either task using the repository guidelines.

## Delegation

The main session receives the request, identifies the affected modules, and routes work as described in the [work skill](.claude/skills/work/SKILL.md#agent-routing). Use `orchestrator-agent` to coordinate work across three or more modules. For concurrent edits, assign each agent disjoint files and a separate worktree.

Agent definitions set the Claude model aliases `sonnet` and `opus`. Follow the routing table in the work skill when a T2 task calls for `opus` with high effort.

See the [Claude Code collaboration guide](docs/development/agent-collaboration.md) and [orchestrator workflow](docs/orchestrator-workflow.md) for the roles, skill options, and Stop hook behavior.
