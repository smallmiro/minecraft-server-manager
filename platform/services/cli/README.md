# @minecraft-docker/mcctl

CLI tool for managing Docker Minecraft servers with mc-router.

## What's new in 3.7.0

**Manage your servers with an AI client.** `mcctl mcp` lets Claude Code and other MCP clients look at, diagnose and change servers on another computer through mcctl-api. In Claude Code, run `/plugin marketplace add smallmiro/minecraft-server-manager` and `/plugin install mcctl@mcctl`. Tools that delete, reset or restore data are off by default; console commands are not. See the [AI remote management guide](https://minecraft-server-manager.readthedocs.io/en/latest/advanced/ai-remote-management/).

For a new Windows installation, open a regular Windows PowerShell window. The Windows launcher installs this CLI inside Ubuntu and sets up Docker.

```powershell
npx.cmd --yes "@minecraft-docker/mcctl-wsl@3.7.0" install
```

On a dedicated host, these optional commands start the WSL 2 server and its configured LAN services before Windows sign-in and check the scheduled tasks. Use `startup disable` to turn it off.

```powershell
npx.cmd --yes "@minecraft-docker/mcctl-wsl@3.7.0" startup enable
npx.cmd --yes "@minecraft-docker/mcctl-wsl@3.7.0" startup status
```

See the [Windows guide](https://minecraft-server-manager.readthedocs.io/en/latest/getting-started/windows/) for the Node-free PowerShell ZIP, LAN settings and recovery. [Release notes and checksums](https://github.com/smallmiro/minecraft-server-manager/releases/tag/v3.7.0)

## Features

- **Multi-server management** with hostname-based routing
- **Auto-scaling**: Servers start on connect, stop when idle
- **Interactive mode**: Guided prompts for all operations
- **World management**: Assign and release worlds between servers
- **Backup system**: GitHub-based world backup and restore
- **Kubernetes runtime** for k3s and MicroK8s ([k3s guide](https://minecraft-server-manager.readthedocs.io/en/latest/usage/kubernetes/))
- [Tailscale remote access (preview)](https://minecraft-server-manager.readthedocs.io/en/latest/advanced/networking/#tailscale-sidecar-recommended) lets devices on your tailnet open the HTTPS dashboard and join your servers. Run `mcctl tailscale setup` to opt in.

## Installation

For Linux and macOS, install the CLI directly. On Windows, use the WSL launcher above.

```bash
npm install -g @minecraft-docker/mcctl
```

## Quick Start

```bash
# Initialize platform in ~/minecraft-servers
mcctl init

# Create a new server (interactive)
mcctl create

# Create with arguments
mcctl create myserver -t PAPER -v 1.21.1

# Check server status
mcctl status

# Start/stop servers
mcctl start myserver
mcctl stop myserver

# View logs
mcctl logs myserver
```

## Commands

| Command | Description |
|---------|-------------|
| `mcctl init` | Initialize the platform |
| `mcctl create [name]` | Create a new server |
| `mcctl delete [name]` | Delete a server |
| `mcctl status` | Show all server status |
| `mcctl start <name>` | Start a server |
| `mcctl stop <name>` | Stop a server |
| `mcctl logs <name>` | View server logs |
| `mcctl world list` | List all worlds |
| `mcctl world assign` | Assign world to server |
| `mcctl world release` | Release world from server |
| `mcctl backup push` | Backup worlds to GitHub |
| `mcctl backup restore` | Restore worlds from backup |
| `mcctl update` | Update mcctl CLI to latest version |
| `mcctl update --all` | Update CLI and all installed services |

## External management API

Docker Compose remains the default. Set `MCCTL_RUNTIME=kubernetes` on the administrator's machine to route `mcctl audit`, `mcctl backup schedule` and `mcctl config-snapshot` (including schedules) through the management API. These commands require no local platform initialization in this mode.

- Set `MCCTL_API_URL` to the externally reachable HTTPS base URL, such as `https://management.example.org`. Omit the final `/api`. Loopback HTTP is accepted for local testing and port forwarding.
- Supply `MCCTL_API_KEY` through your secret manager. The API uses `AUTH_MODE=api-key` or `combined` with the corresponding `AUTH_API_KEY`. Treat the key as an administrator credential.
- Set `MCCTL_RUNTIME=kubernetes` on the API too. It records authenticated CLI actions as `cli:remote`. Audit deletion requires a valid management key and explicit server opt-in with `AUTH_CLI_AUDIT_PURGE=true`. This applies to every client in Kubernetes mode.
- A configuration, authentication or connection error stops the request. The CLI never retries these operations against local SQLite.

## Server Types

| Type | Description |
|------|-------------|
| `PAPER` | Paper server (default, recommended) |
| `VANILLA` | Official Minecraft server |
| `FORGE` | Forge mod server |
| `NEOFORGE` | NeoForge mod server (1.20.1+) |
| `FABRIC` | Fabric mod server |
| `MODRINTH` | Modrinth modpack server |

## Requirements

- Node.js >= 18.0.0
- Docker & Docker Compose
- Linux or macOS

## Changelog

### v3.7.0 (2026-12-25)

- `mcctl mcp`: MCP server for managing servers from an AI client, with a Claude Code plugin; tools that delete, reset or restore data need `--allow-destructive` (#1115–#1118).
- The audit log masks passwords and records AI changes as `mcp:remote`, console commands, backups and restores (#1114, #1116, #1124).
- Safer file changes, config restores, world resets and backup restores in mcctl-api (#1126).

### v3.6.2 (2026-12-22)

- Each release publishes the Kubernetes API and console images (amd64, arm64) and the Helm chart on GitHub Container Registry; `install.py` takes `--chart oci://…` and `--version`, and the docs install without cloning (#1100).

### v3.6.1 (2026-12-22)

- The Kubernetes runtime is no longer labeled preview. The docs list a new k3s guide under Guides → Kubernetes, and the landing page introduces it (#1090, #1092, #1097). Documentation only.

### v3.6.0 (2026-12-22)

- Kubernetes runtime for k3s and MicroK8s: Helm chart, cluster API, console and mc-router (#1050–#1058, #1061).
- `MCCTL_RUNTIME=kubernetes` sends CLI commands to the cluster API; `mcctl capabilities` shows what is supported (#1051, #1055).
- World migration, assignments, backups, restores and BlueMap renders as Kubernetes Jobs (#1056, #1057).

### v3.5.0 (2026-12-21)

- Audit log records player joins and leaves with session length (#1036).
- `mcctl tailscale setup --login browser` and console sign-in by browser link, auth key or Tailscale OAuth App (#1039).
- Console update notifications and a Software updates page in Settings (#1040).
- Live backups copy worlds only after the server confirms the save (#970).

### v3.4.1 (2026-12-17)

- Windows repair recognizes the existing console when an older CLI prints an update notice (#1019).
- Windows setup identifies failed administrator steps and shows the process exit code without exposing private output (#1020).
- Release verification waits for newly published npm packages and checks the Windows launcher download (#1018).

### v3.4.0 (2026-12-17)

- Windows setup supports optional startup of the managed WSL environment and configured LAN services before sign-in (#994).
- Windows startup reports failed or unverified scheduled runs and offers manual recovery (#999).

### v3.3.2 (2026-12-17)

- Windows setup offers a cancellable restart when WSL needs one and resumes at the next sign-in (#1001).
- The npm installer keeps its Clack indicator responsive while downloading Ubuntu. Windows setup also improves npm failure messages and aligns standalone recovery output (#892, #1002, #1003).
- Commands that emit JSON omit upgrade notices from the machine-readable output (#994).

### v3.3.1 (2026-12-16)

- **Windows 11 terminal preview:** set up `minecraft-os` in WSL 2 with the versioned Windows npm launcher or a Node-free PowerShell ZIP.
- **Fresh installs:** the package ships the server Compose include template needed by `mcctl init` (#955).
- **World tools:** the web console supports rendering and analysis with the loopback API configured by Windows setup (#1007).

### v3.2.1 (2026-12-09)
- **fix(console)**: console calls no longer fail for users with a non-ASCII display name (#915)
- **fix(upgrade)**: `mcctl upgrade` adds the router `io.mcctl.role` label so Tailscale PROXY no longer stays pending; then run `mcctl tailscale start` (#941)
- **fix(tailscale)**: `mcctl tailscale status` shows PROXY as on only when it is really active (#942)
- **fix(cli)**: `mcctl create` / `delete` no longer ask for a sudo password without a terminal (#943)

### v3.2.0 (2026-12-07)
- **feat(tailscale, preview)**: `mcctl tailscale setup|start|stop|status` runs a Tailscale sidecar; console over HTTPS inside your tailnet, tailnet players through mc-router, real player IPs on Paper/Purpur/Folia (`mcctl config <server> --proxy-protocol on`); Remote Access card on the console Routing page (#895-#904)
- **security**: console SSE proxy hardening and admin-only checks on state-changing API routes; update to 3.2.0, especially before exposing the console on a tailnet
- **feat(cli)**: unattended `mcctl init` and `mcctl console init` (#888)
- **chore**: template mc-router 1.47.1 -> 1.57.2 (run `mcctl update`, then `mcctl upgrade`); `mcctl console service enable`, fail-closed Docker queries, safer `mcctl migrate worlds`, audit log cleanup on by default (see CHANGELOG)
- **known issue**: console calls fail for users with a non-ASCII display name (#915)

### v3.1.1 (2026-11-23)
- **fix(console)**: creating a server from the console failed on npm installs because `@minecraft-docker/shared` did not ship the bundled server templates (#882); affects v3.0.0 through v3.1.0

### v3.1.0 (2026-10-25)
- **security(api)**: IP allow-list checks of mcctl-api (including the default `internal` mode) could be bypassed by a remote client (#833); update and bind an existing `internal` install to loopback (upgrade runbook 4-3)
- **feat(console)**: optional sudo password in the server delete dialog (#761)
- **fix(cli)**: argument parsing (#824), `mcctl update`/`init` on CLI-only hosts (#825), Java image per version and Game Mode written to `MODE` (#826), `mcctl world delete` asks first, `--force`/`-y` without a terminal (#823)

### v3.0.2 (2026-10-24)
- **fix(cli)**: `mcctl update` and `upgrade-v3.sh` skip stopped servers already on the current image and report `up to date` (#810)

### v3.0.1 (2026-10-24)
- **fix(scripts)**: `upgrade-v3.sh` restarts with `--console --force`, checks `kill_timeout`, offers to recreate stopped servers and prints a correct rollback (#794)
- **fix(cli)**: `mcctl console service` no longer crashes without a terminal (#795); `mcctl update` offers to recreate stopped servers, default No (#796)
- **feat(console)**: Routing Table grouped by server (#799)

### v3.0.0 (2026-10-24)
- **BREAKING**: all Bash scripts are removed (#715); everything runs through `mcctl`. `@minecraft-docker/shared` drops the script-based exports. Upgrade a v2.x host with `curl -fsSL https://raw.githubusercontent.com/smallmiro/minecraft-server-manager/main/scripts/upgrade-v3.sh | bash -s -- --dry-run`, then without `--dry-run` ([runbook](https://minecraft-server-manager.readthedocs.io/en/latest/advanced/upgrade-runbook/#v300-upgrade-script))
- **feat(cli)**: `server.yaml` (ServerSpec) and `mcctl migrate spec`; `mcctl delete` keeps the world unless `--delete-world`; backups, create and delete run in TypeScript (#675, #652, #732)
- **feat(console)**: dashboard and server detail on Bento, hostname routing table, live router log and status stream, router restart, server list summary with total player count (#763-#771, #781)
- **fix(security)**: line breaks in `config.env` values could add arbitrary keys or run commands (#726); shell and path injection in Docker helpers and world routes (#720)

## Community

- **[Q&A / Support](https://github.com/smallmiro/minecraft-server-manager/discussions/categories/q-a)** - Ask questions and get help from the community
- **[Ideas / Feature Requests](https://github.com/smallmiro/minecraft-server-manager/discussions/categories/ideas)** - Share your ideas and vote on feature requests

## AI Assistant

Get help using mcctl with our AI-powered assistant:

- **[AI Assistant chatbot](https://notebooklm.google.com/notebook/e91b656e-0d95-45b4-a961-fb1610b13962)** - Interactive Q&A about mcctl commands, configuration, and troubleshooting

You can also use the [LLM Knowledge Base](https://minecraft-server-manager.readthedocs.io/en/latest/documentforllmagent/) with ChatGPT, Claude, or other AI assistants:

1. Download the knowledge base document
2. Upload to your preferred AI assistant
3. Ask questions about mcctl usage

## Documentation

- [Website](https://www.mirolab.dev/mcctl/)
- [Full Documentation](https://minecraft-server-manager.readthedocs.io/)
- [REST API Reference](https://minecraft-server-manager.readthedocs.io/en/latest/api/)
- [GitHub Repository](https://github.com/smallmiro/minecraft-server-manager)

## License

Apache-2.0
