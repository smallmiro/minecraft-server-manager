# Minecraft Docker Server Manager

**mcctl** is an open-source Docker Minecraft server manager. It runs multiple Minecraft Java Edition servers behind one port with mc-router, starts a server when a player connects and stops it when idle, and manages everything from a CLI and a web console. For an overview, visit the [official mcctl website](https://www.mirolab.dev/mcctl/). New to Docker? Start with the [Docker Minecraft server guide](https://www.mirolab.dev/docker-minecraft-server/).

## Features

- **Multi-Server Management**: Run multiple Minecraft servers on a single host
- **Hostname-Based Routing**: Connect via `server.local:25565` using mc-router
- **nip.io Magic DNS**: No client configuration needed with `server.<ip>.nip.io`
- **Auto-Scaling**: Servers start on connect, stop after idle timeout
- **Interactive CLI**: Beautiful terminal UI with @clack/prompts
- **Modpack Support**: Create servers from Modrinth modpacks with dynamic loader detection
- **World Management**: Assign worlds to servers (one world, one server) and release them
- **Player Management**: Operators, whitelist, bans, and kicks via CLI
- **GitHub Backup**: Automatic world backup to private repositories
- **Web Console and REST API**: Manage servers, worlds, players and backups in a browser (`mcctl console init`)
- **External Access**: Let players join from the internet through playit.gg, without port forwarding
- **Remote Access (Tailscale, preview)**: Open the console over HTTPS and let tailnet players connect, with nothing exposed to the internet
## What's new in v3.2.0

- **Tailscale remote access (preview)**: `mcctl tailscale setup` runs an optional Tailscale sidecar. Devices in your tailnet can open the web console over HTTPS and join your servers; Paper, Purpur and Folia servers see real player IPs. End-to-end testing on a real tailnet is still in progress, so please report problems in [GitHub Discussions](https://github.com/smallmiro/minecraft-server-manager/discussions). Read the [Tailscale guide](advanced/networking.md#tailscale-sidecar-recommended).
- **Upgrade notes**: run `mcctl update`, then `mcctl upgrade` (the template mc-router image moves to 1.57.2). Tailscale is opt-in, so nothing changes until you set it up. See the [upgrade runbook](advanced/upgrade-runbook.md#tailscale-sidecar) and the [CHANGELOG](https://github.com/smallmiro/minecraft-server-manager/blob/main/CHANGELOG.md).
- **Security**: console SSE proxy hardening and admin-only checks on state-changing API routes. Update to 3.2.0, especially before exposing the console on a tailnet.

## System Requirements

| Component | Minimum Version | Notes |
|-----------|-----------------|-------|
| Node.js | >= 18.0.0 | 20 LTS recommended |
| Docker Engine | >= 24.0.0 | |
| Docker Compose | >= 2.20.0 | `include` feature required |

## Quick Start

On Windows 11, follow the [WSL 2 setup and usage guide](getting-started/windows.md) to install mcctl, open the dashboard, and connect to your first Minecraft world.

```bash
# Install CLI globally
npm install -g @minecraft-docker/mcctl

# Initialize platform
mcctl init

# Start mc-router once (it restarts with Docker until you stop it)
mcctl router start

# Create a server (interactive mode)
mcctl create

# Or with arguments
mcctl create myserver -t PAPER -v 1.21.1

# Start/stop servers
mcctl start myserver
mcctl stop myserver

# View status
mcctl status
```

## Common Commands

| Command | Description |
|---------|-------------|
| `mcctl router start` | Start mc-router (hostname routing on port 25565) |
| `mcctl create` | Create a new server (interactive) |
| `mcctl start <name>` | Start a server |
| `mcctl stop <name>` | Stop a server |
| `mcctl status` | Show all server status |
| `mcctl logs <name>` | View server logs |
| `mcctl console <name>` | Connect to RCON console |
| `mcctl config <name>` | View/edit server configuration |

## Architecture

![Players connect to mc-router on port 25565. It selects Paper or Vanilla, each with its own world data. Administrators manage the servers with mcctl.](assets/images/compose-architecture.png)

With Docker Compose, `server1.local` and `server2.local` can share port 25565. The router uses the hostname to select a game server. The CLI and web console let you manage the servers independently of player connections. [See how the layers work](getting-started/index.md).

## Documentation

- [Installation](getting-started/installation.md) - Set up the platform
- [Quick Start](getting-started/quickstart.md) - Create your first server
- [CLI Commands](cli/commands.md) - Full command reference
- [Configuration](configuration/index.md) - Server configuration with mcctl
- [Management Console](console/index.md) - Web console and REST API
- [External Access](advanced/external-access.md) - Internet access with playit.gg

## Need Help?

Have questions about usage or configuration? Ask our **[AI Assistant](https://notebooklm.google.com/notebook/e91b656e-0d95-45b4-a961-fb1610b13962)** - it's trained on this documentation and can answer your questions interactively.

## Links

- [Troubleshooting](troubleshooting/index.md) - Common issues and solutions
- [GitHub Repository](https://github.com/smallmiro/minecraft-server-manager)
- [itzg/minecraft-server Documentation](https://docker-minecraft-server.readthedocs.io/)
