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

[![mc-router routes players to Paper or Vanilla. The CLI and the optional PM2 services manage Docker containers on the host.](../assets/images/compose-runtime.png)](../assets/images/compose-runtime.png)

**Docker Compose on a single host** · [Open the full-size diagram](../assets/images/compose-runtime.png)

**Game traffic.** Both hostnames point to the same host. On TCP 25565, `mc-router` matches the hostname in the Minecraft handshake to the `mc-router.host` Docker label. It forwards the connection to the selected container on `minecraft-net`. With auto-scaling enabled, a connection can wake the server. The router stops it after the configured idle period.

| Address entered by the player | Container | Game server |
|---|---|---|
| `myserver.192.168.1.100.nip.io:25565` | `mc-myserver` | Paper 1.21.1 |
| `creative.192.168.1.100.nip.io:25565` | `mc-creative` | Vanilla 1.20.4 |

**Management.** The host's `mcctl` CLI controls Docker Compose directly. With the optional web console, the browser connects to `mcctl-console` on port 5000. The console calls `mcctl-api` on port 5001. PM2 runs both services on the host.

**Storage.** Each server mounts its own `servers/<name>/data` at `/data`. By default, all servers mount the same `worlds/` directory at `/worlds`. Each server uses the folder `worlds/<LEVEL>` selected by its `LEVEL` setting. Stopping the container leaves these files on the host.

## k3s and MicroK8s clusters {#kubernetes-clusters}

Choose either **k3s** or **MicroK8s** for the cluster. In both examples, players connect to the virtual IP (VIP) that MetalLB assigns to the `mc-router` Service on TCP 25565. The router uses the hostname to select the game server. The CLI and web console both call `mcctl-api` to manage servers.

=== "Single node"

    [![Node A runs the control plane, router, management services and Minecraft Pod with one Longhorn replica.](../assets/images/kubernetes-single-node.png)](../assets/images/kubernetes-single-node.png)

    [Open the full-size diagram](../assets/images/kubernetes-single-node.png)

    Use one machine to test the installation. Node A runs the control plane and all workloads. With one Longhorn replica of the world volume on that machine, a node outage takes both the game and its data offline.

=== "Multi-node (2 nodes)"

    [![The router on node A forwards traffic to one Minecraft Pod on node B. Each node stores a replica of the same world volume.](../assets/images/kubernetes-multi-node.png)](../assets/images/kubernetes-multi-node.png)

    [Open the full-size diagram](../assets/images/kubernetes-multi-node.png)

    In this example, node A runs the control plane, router and management services. Node B runs one Minecraft Pod managed by a StatefulSet. Longhorn stores one replica of the same world volume on each node. Only one game server runs.

    **Recovery after a worker failure.** Check actual Pod and replica placement. To restart the game on node A, the control plane must remain available, node A must have capacity to schedule the Pod, and the volume must be able to reattach. Two nodes alone do not guarantee high availability.

For the source preview, check the [Kubernetes prerequisites](kubernetes-prerequisites.md), then [install and manage mcctl on your cluster](kubernetes.md).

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
