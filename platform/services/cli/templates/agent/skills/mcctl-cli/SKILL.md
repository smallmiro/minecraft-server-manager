---
name: mcctl-cli
description: Use mcctl shell commands for this installation when the MCP tools cannot do the job or are not connected - set up or upgrade mcctl, the web console and its services, mc-router, playit.gg, Tailscale, backup schedules, migrations.
---

<!-- mcctl:managed - mcctl upgrade overwrites this file. Delete this line to keep your own version. -->

# mcctl commands

`mcctl --help` lists every command and option of the installed version; check it before using one that is not listed here. Prefer the MCP tools (skill `mcctl-ops`) where they can do the job: commands run in a shell are not in the API audit log.

| Task | Command |
|---|---|
| Status | `mcctl status --detail`, `mcctl status <server>`, `mcctl status router` |
| Logs | `mcctl logs <server> -n 200`, `mcctl logs router` |
| Console command | `mcctl exec <server> <command...>` |
| Lifecycle | `mcctl start <server>`, `mcctl stop <server>`, `mcctl up`, `mcctl down` |
| Router | `mcctl router start\|stop\|restart` |
| Create | `mcctl create <name> -t <type> -v <version>` |
| Settings | `mcctl config <server> [key] [value]` |
| Worlds | `mcctl world list`, `mcctl world assign <world> <server>` |
| Server config backup | `mcctl server-backup <server>`, `mcctl server-restore <server> [id]` |
| World backup | `mcctl backup status`, `mcctl backup push`, `mcctl backup schedule list` |
| Snapshots | `mcctl config-snapshot list\|create\|diff\|restore` |
| Console services | `mcctl console service status\|start\|restart\|logs` |
| API settings | `mcctl console api status` |
| External access | `mcctl playit status`, `mcctl tailscale status` |
| Update | `mcctl update`, `mcctl update --check`, `mcctl upgrade --dry-run` |

## Rules

- Do not use interactive forms (`mcctl rcon`, follow mode `-f`, commands without their arguments): they wait for input or never end.
- Passwords and keys (`mcctl console init`, `playit setup`, `tailscale setup`, `backup init`): let the user run these in their own terminal. Do not ask for the value in the chat.
- Get approval before `delete`, `world delete`, `world new` over an existing world, `server-restore`, `backup restore`, `config-snapshot restore`, `console remove`, `down`, and before using `--force`, `--yes` or `-y`.
- Back up first: `mcctl config-snapshot create <server>` for settings, `mcctl backup push` for worlds.
