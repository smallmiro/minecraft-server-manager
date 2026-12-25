# Advanced Features

This section covers advanced configuration and features for the Docker Minecraft Server platform.

## Overview

The platform provides several advanced features for production deployments and complex setups:

- **Networking** - nip.io magic DNS, mDNS, mc-router configuration
- **External Access** - playit.gg tunneling for internet-wide access without port forwarding
- **Backup** - Automatic GitHub backup for world data
- **Upgrade Runbook** - Release-independent procedure to upgrade every component, with post-upgrade verification
- **RCON** - Remote console protocol for server administration
- **World Management** - Assigning worlds to servers (one world, one server)
- **Auto-scaling** - Automatic server start/stop based on player activity

## Feature Guides

<div class="grid cards" markdown>

-   :material-network:{ .lg .middle } **Networking**

    ---

    Configure hostname routing with nip.io, mDNS, and mc-router

    [:octicons-arrow-right-24: Networking Guide](networking.md)

-   :material-earth:{ .lg .middle } **External Access (playit.gg)**

    ---

    Allow external players to join without port forwarding via playit.gg tunneling

    [:octicons-arrow-right-24: External Access Guide](external-access.md)

-   :material-backup-restore:{ .lg .middle } **Backup**

    ---

    Set up automatic GitHub backup for world data

    [:octicons-arrow-right-24: Backup Guide](backup.md)

-   :material-update:{ .lg .middle } **Upgrade Runbook**

    ---

    Upgrade CLI, API, Console, router, servers and maps in order, then verify

    [:octicons-arrow-right-24: Upgrade Runbook](upgrade-runbook.md)

-   :material-robot-outline:{ .lg .middle } **AI Remote Management (MCP)**

    ---

    Let an AI client such as Claude Code watch and operate your servers

    [:octicons-arrow-right-24: AI Remote Management Guide](ai-remote-management.md)

-   :material-console:{ .lg .middle } **RCON**

    ---

    Remote console protocol for server administration

    [:octicons-arrow-right-24: RCON Specification](rcon.md)

</div>

## Architecture Deep Dive

### Platform Components

```mermaid
flowchart TB
    subgraph host["Host Machine"]
        subgraph router["mc-router (Port 25565)"]
            R["Always running<br/>Docker labels routing"]
        end

        subgraph network["minecraft-net (Docker network)"]
            S1["Server 1<br/>(Paper)"]
            S2["Server 2<br/>(Forge)"]
            SN["Server N<br/>(Fabric)"]
        end

        subgraph volumes["Volumes"]
            V1["servers/&lt;name&gt;/data"]
            V2["worlds/"]
            V3["shared/"]
        end

        router --> S1
        router --> S2
        router --> SN
        S1 --> volumes
        S2 --> volumes
        SN --> volumes
    end
```

### Request Flow

1. **Client connects** to `myserver.192.168.1.100.nip.io:25565`
2. **nip.io resolves** hostname to `192.168.1.100`
3. **mc-router receives** connection on port 25565
4. **mc-router routes** based on hostname to `mc-myserver` container
5. **If server stopped**, mc-router starts it (auto-scale-up)
6. **Server accepts** connection after startup

### Auto-scaling Behavior

```mermaid
flowchart TB
    A[Player connects] --> B[mc-router]
    B --> C{Server stopped?}
    C -->|No| D[Route to server]
    C -->|Yes| E[Start server]
    E --> F[Wait DOCKER_TIMEOUT]
    F --> D
    D --> G[Player connected]
```

### World Assignment

A world is assigned to a server by the server's `LEVEL` in `servers/<name>/config.env` (legacy `WORLD_NAME` is read when `LEVEL` is unset; unset means itzg's default `world`). One world is used by one server, which prevents data corruption from simultaneous access. A world and its `<world>_nether` / `<world>_the_end` folders count as one world.

```mermaid
sequenceDiagram
    participant A as Server A
    participant W as World
    participant B as Server B

    A->>W: assign world (LEVEL=survival)
    Note over W: Used by A
    B->>W: try assign
    W--xB: DENIED
    A->>W: release (A stopped)
    Note over W: Free, A uses its own world
    B->>W: assign world (B stopped)
    Note over W: Used by B
```

**Manage world assignments with mcctl:**

```bash
# List all worlds with the servers they are assigned to
mcctl world list

# Assign a world to a stopped server (sets its LEVEL)
mcctl world assign survival myserver

# Switch the server using the world back to its own default world
mcctl world release survival
```

- There is no lock file. `worlds/.locks` is no longer read, written or created; an existing directory is harmless and `rm -rf worlds/.locks` is safe.
- Assign and release need a stopped server. Nothing is stopped automatically.
- A server that keeps its world inside `servers/<name>/data` cannot get another world until `mcctl migrate worlds` moves it to `worlds/`.
- Deleting a server frees its world for reuse. `mcctl world delete` refuses a world a server uses, even with `--force`.
- If a server's `config.env` cannot be read or its `LEVEL` cannot be interpreted safely, every assignment change and world delete/reset is refused until it is fixed. Duplicate assignments from older installs are reported by `mcctl world list`, not fixed.

See [World Assignment Rules](../cli/commands.md#world-assignment-rules) for the full rules.

## Performance Tuning

### JVM Optimization

Use Aikar's flags for optimal performance:

```bash
mcctl config myserver USE_AIKAR_FLAGS true
mcctl stop myserver && mcctl start myserver
```

For large servers, adjust G1GC parameters (edit config.env directly):

```bash
# In config.env
JVM_OPTS="-XX:+UseG1GC -XX:MaxGCPauseMillis=100 -XX:G1NewSizePercent=40"
```

### Network Optimization

For high-player-count servers:

```bash
mcctl config myserver NETWORK_COMPRESSION_THRESHOLD 256
mcctl config myserver VIEW_DISTANCE 8
mcctl config myserver SIMULATION_DISTANCE 6
```

### Container Resources

For Docker resource limits, edit the server's docker-compose.yml directly:

```yaml
services:
  mc-myserver:
    deploy:
      resources:
        limits:
          cpus: '4'
          memory: 8G
        reservations:
          cpus: '2'
          memory: 4G
```

Then restart:

```bash
mcctl stop myserver && mcctl start myserver
```

!!! warning "Hand-edited compose files"
    `servers/<name>/docker-compose.yml` is generated from `servers/<name>/server.yaml`. After a hand edit like this, a later change that rewrites the file (for example an image retag by `mcctl update`, `mcctl playit domain`, hostname edits or `mcctl init --reconfigure`) fails with `compose_edited`. `mcctl migrate spec <name> --force` renders the file again and drops your edit, keeping a copy in `docker-compose.yml.bak`. See [server.yaml hand edits](../configuration/server-yaml.md#hand-edits).

## Security Considerations

### RCON Password

`mcctl init` writes a random 24-character `RCON_PASSWORD` to `.env`. Installs created before 2.32.0 may still have `changeme`; replace it:

```bash
RCON_PASSWORD=your-very-secure-password-here
```

Servers get it through `servers/global.env` when their container is created, so recreate each server's container:

```bash
mcctl stop myserver && mcctl start myserver                          # a running server
cd ~/minecraft-servers && docker compose up --no-start --no-deps mc-otherserver   # a stopped server, left stopped
```

`mcctl down && mcctl up` also applies it, but `mcctl up` starts every server.

### Whitelist

Enable whitelist for private servers:

```bash
mcctl whitelist myserver on
mcctl whitelist myserver add Steve
mcctl whitelist myserver add Alex
mcctl whitelist myserver status
```

### Online Mode

Keep online mode enabled unless you specifically need offline:

```bash
mcctl config myserver ONLINE_MODE true
```

## Monitoring

### Server Status

```bash
# Basic status
mcctl status

# Detailed status with resources
mcctl status --detail

# Real-time monitoring
mcctl status --watch

# JSON output for scripting
mcctl status --json
```

### Server Logs

```bash
# View recent logs
mcctl logs myserver

# Follow logs in real-time
mcctl logs myserver -f

# View last N lines
mcctl logs myserver -n 100
```

### Resource Usage

```bash
# Check specific server
mcctl status myserver

# Output includes:
#   Resources: 3.1 GB / 8.0 GB (38.8%) | CPU: 15.2%
#   Players:   2/20 - Steve, Alex
```

### Online Players

```bash
# Single server
mcctl player online myserver

# All servers
mcctl player online --all
```

## Troubleshooting

### Quick Diagnostics

```bash
# Check overall status
mcctl status --detail

# Check router health
mcctl status router

# Check specific server logs
mcctl logs myserver -n 100

# Test RCON connection
mcctl console myserver
```

### Common Issues

| Issue | Diagnosis | Solution |
|-------|-----------|----------|
| Server won't start | `mcctl logs myserver` | Check Java version, memory |
| Can't connect | `mcctl status router` | Verify mc-router is running |
| Slow performance | `mcctl status --detail` | Check memory, enable Aikar flags |
| World corruption | `mcctl world list` | Check world assignments |

See the [Troubleshooting Guide](../troubleshooting/index.md) for more details.

## Next Steps

- **[Networking Guide](networking.md)** - Configure hostname routing
- **[Backup Guide](backup.md)** - Set up automatic backups
- **[Upgrade Runbook](upgrade-runbook.md)** - Upgrade every component and verify
- **[AI Remote Management (MCP)](ai-remote-management.md)** - Let an AI client manage your servers
- **[RCON Specification](rcon.md)** - Remote console protocol details
