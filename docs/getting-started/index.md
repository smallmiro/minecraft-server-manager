# Getting Started

Welcome to Docker Minecraft Server Management Platform. This guide will help you set up and manage multiple Minecraft servers using Docker.

**Already running k3s or MicroK8s?** Review the [Kubernetes prerequisites and architecture](kubernetes-prerequisites.md), then [install and manage mcctl on your cluster](kubernetes.md).

## What is mcctl?

**mcctl** is a command-line tool for managing Docker-based Minecraft servers. It provides:

- **Easy server creation** - Create Paper, Forge, Fabric, or Vanilla servers with a single command
- **Multi-server routing** - Run multiple servers on a single machine with hostname-based routing
- **Auto-scaling** - Servers automatically start when players connect and stop when idle
- **World management** - Assign worlds to servers (one world, one server) and release them
- **GitHub backup** - Automatic backup of world data to a private GitHub repository

## Architecture Overview

![Players connect to mc-router on port 25565. It selects Paper or Vanilla, each with its own world data. Administrators manage the servers with mcctl.](../assets/images/compose-architecture.png)

**Players and routing.** In the default Docker Compose setup, players enter a hostname in Minecraft Java. Both addresses below reach `mc-router` on TCP 25565. It starts the requested server on demand and can stop it after a period of inactivity.

| Address entered by the player | Container | Game server |
|---|---|---|
| `myserver.192.168.1.100.nip.io:25565` | `mc-myserver` | Paper 1.21.1 |
| `creative.192.168.1.100.nip.io:25565` | `mc-creative` | Vanilla 1.20.4 |

**Servers and storage.** Each container uses a separate world. Stopping a server leaves its data on the host. The dotted arrow shows how administrators use the `mcctl` CLI or the web console to manage the containers. Players connect through the router.

## Key Features

### Hostname-based Routing with nip.io

Connect to any server using magic DNS - no client configuration required:

```
myserver.192.168.1.100.nip.io:25565
```

nip.io automatically resolves the hostname to your server's IP address.

### Interactive CLI

mcctl provides both interactive and CLI modes:

=== "Interactive Mode"
    ```bash
    mcctl create
    # Prompts for server name, type, version, etc.
    ```

=== "CLI Mode"
    ```bash
    mcctl create myserver -t PAPER -v 1.21.1
    ```

### Zero-downtime Server Management

- Servers start automatically when players connect
- Servers stop after configurable idle timeout
- Only mc-router runs when all servers are idle

### Complete Server Lifecycle

```bash
# Start mc-router (once, after mcctl init)
mcctl router start

# Create a server
mcctl create myserver -t PAPER -v 1.21.1

# Configure the server
mcctl config myserver DIFFICULTY hard
mcctl config myserver MAX_PLAYERS 50
mcctl config myserver USE_AIKAR_FLAGS true

# Manage players
mcctl op myserver add Steve
mcctl whitelist myserver add Steve

# Monitor and control
mcctl status myserver
mcctl logs myserver -f
mcctl console myserver

# Backup and restore
mcctl backup push -m "Before upgrade"
mcctl backup restore
```

## Quick Links

<div class="grid cards" markdown>

-   :material-download:{ .lg .middle } **Installation**

    ---

    Install mcctl via npm and set up prerequisites

    [:octicons-arrow-right-24: Installation Guide](installation.md)

-   :material-rocket-launch:{ .lg .middle } **Quick Start**

    ---

    Create your first server in 5 minutes

    [:octicons-arrow-right-24: Quick Start](quickstart.md)

-   :material-console:{ .lg .middle } **CLI Reference**

    ---

    Complete command reference

    [:octicons-arrow-right-24: CLI Commands](../cli/commands.md)

-   :material-cog:{ .lg .middle } **Configuration**

    ---

    Environment variables and server settings

    [:octicons-arrow-right-24: Configuration](../configuration/index.md)

</div>

## System Requirements

| Requirement | Minimum | Recommended |
|-------------|---------|-------------|
| OS | Linux, macOS, Windows 11 22H2+ | Linux (Ubuntu 22.04+) |
| Node.js | 18.0.0+ | 20.0.0+ |
| Docker | 24.0+ | Latest |
| Docker Compose | v2.20+ | Latest |
| RAM | 4GB + `MEMORY` of each running server (default 4G) | 8GB+ |
| Storage | 10GB | 50GB+ SSD |

!!! note "Windows Support"
    For Windows 11, follow the [WSL 2 terminal preview guide](windows.md).

## Next Steps

1. **[Install mcctl](installation.md)** - Set up the CLI tool
2. **[Create your first server](quickstart.md)** - Get a server running in minutes
3. **[Configure networking](../advanced/networking.md)** - Set up nip.io and mDNS
