# AI Remote Management (MCP)

`mcctl mcp` lets an AI client such as Claude Code manage your Minecraft servers from another computer. You ask in plain language, for example "Why did survival stop?", and the AI reads the state and logs, or restarts the server, through mcctl-api.

!!! note "Version"
    `mcctl mcp` needs mcctl 3.7.0 or later. Update the Minecraft host too: with an older mcctl-api, some features are missing and the audit log does not mark what the AI did.

## How it works

```text
Your computer                                Minecraft host
AI client ── stdio ── mcctl mcp ── HTTPS ──▶ mcctl-api (5001) ──▶ servers
```

`mcctl mcp` is an [MCP](https://modelcontextprotocol.io/) server that the AI client starts by itself. It needs no Docker and no mcctl data directory on your computer, only the address and API key of mcctl-api.

## What the AI can do

| | Examples |
|---|---|
| **Look** | Server state, logs, players, worlds, mods, backups, audit log, files |
| **Change** | Start and stop servers, run console commands, kick and ban, install mods, change settings, push a backup |
| **Only with [`--allow-destructive`](#tools-that-lose-data)** | Delete a server, world or file; edit files; reset a world; restore a backup or config snapshot |
| **Not available** | `mcctl init` and `mcctl upgrade`; console users; world upload; live log streaming |

The AI client must run on your computer, because it starts `mcctl mcp` there. claude.ai in a browser and the mobile apps cannot use it.

!!! warning "Console commands are powerful"
    `run_rcon` can run any console command, including `op`, `stop` and commands that alter the world. It is available without `--allow-destructive`, so leaving that option out does not make the AI harmless.

## On the Minecraft host {#on-the-host}

To manage an installation from its own data directory, no connection setup is needed. `mcctl init` writes these files into the data directory, and `mcctl upgrade` adds them to an existing installation:

| Client | Instructions and skills | Subagent `mcctl-operator` | MCP settings |
|---|---|---|---|
| Claude Code | `CLAUDE.md`, `AGENTS.md`, `.claude/skills/` | `.claude/agents/` | `.mcp.json` |
| Codex | `AGENTS.md`, `.agents/skills/` | `.codex/agents/` | `.codex/config.toml` |
| Antigravity | `AGENTS.md`, `.agents/skills/` | `.agents/agents/` | `.agents/mcp_config.json` |
| pi | `AGENTS.md`, `.agents/skills/` | none | `.pi/mcp.json` |

1. Set up mcctl-api once with `mcctl console init`. Without it the AI can only use `mcctl` commands.
2. Start the client in the data directory (`cd ~/minecraft-servers`) and approve the project or its MCP server when asked.

No file holds the API key: `mcctl mcp` reads it from `ecosystem.config.cjs` when it starts, and connects to `127.0.0.1`. If `MCCTL_API_URL` or `MCCTL_API_KEY` is set in your shell, those are used instead. Anyone who can run an AI client in this directory can control the servers. With the access mode `ip-whitelist` or `api-key-ip`, the allowed addresses must include `127.0.0.1`.

Your own text in `AGENTS.md`, `CLAUDE.md` and the MCP settings is kept. To keep your own version of a skill or subagent, delete its `mcctl:managed` line.

After updating from 3.7.0 or earlier, run `mcctl upgrade` once. Later `mcctl update` runs refresh the files by themselves.

The rest of this page is about managing the host from another computer.

## Set up

### Step 1: Install mcctl on your computer

Your computer needs Node.js 18 or newer.

```bash
npm install -g @minecraft-docker/mcctl
```

### Step 2: Require an API key on the host

On the Minecraft host, open `~/minecraft-servers/ecosystem.config.cjs` and look at the `env` block of `mcctl-api`:

```js
AUTH_MODE: 'api-key',
AUTH_API_KEY: 'mctk_...',
```

- `AUTH_MODE` must be `api-key` or `combined`. Copy the value of `AUTH_API_KEY`: this is the key the AI client uses.
- Any other value, such as `ip-whitelist` (written by the `internal` access mode), does not check a key. Run `mcctl console init --force`, choose `api-key`, and save the key it prints. It asks for the console administrator again; see [mcctl console init](../console/cli-commands.md#mcctl-console-init) first.
- In the same block, set `HOST: '127.0.0.1'`, so that mcctl-api does not listen on your network. Both connections in step 3 still work. Leave it at `0.0.0.0` if other programs on your network use the API.

After editing the file, run `mcctl console service restart --console --force`.

!!! danger "Do not skip this step"
    In the connections below, mcctl-api sees every request as coming from the host itself. Without a key check, everyone who can reach the tunnel or proxy could control your servers.

### Step 3: Connect to the host

Never open port 5001 to the internet. `mcctl mcp` accepts only an HTTPS address, or plain HTTP to your own computer (`localhost`). Choose one of these.

=== "SSH tunnel"

    The simplest way if you can already log in to the host with SSH. Run this on your computer and leave it open:

    ```bash
    ssh -N -L 5001:127.0.0.1:5001 user@minecraft-host
    ```

    The address is `http://127.0.0.1:5001`.

=== "Tailscale"

    For a permanent connection. Tailscale must run on the host itself and on your computer, with MagicDNS and HTTPS Certificates enabled in the tailnet. Run this on the host:

    ```bash
    sudo tailscale serve --bg --https=8443 http://127.0.0.1:5001
    ```

    The address is `https://<host>.<tailnet>.ts.net:8443`. Only devices in your tailnet can reach it. Turn it off with `sudo tailscale serve --https=8443 off`.

    HTTPS certificates are recorded in a [public log](https://tailscale.com/docs/how-to/set-up-https-certificates), including the name of the machine. Rename the machine first if its name is private.

    The [Tailscale sidecar](networking.md#tailscale-sidecar-recommended) of mcctl does not publish mcctl-api, so it cannot be used for this.

With `AUTH_MODE: 'combined'`, the IP whitelist must contain `127.0.0.1`.

Check the address and the key from your computer:

```bash
export MCCTL_API_URL=http://127.0.0.1:5001
read -rs MCCTL_API_KEY && export MCCTL_API_KEY   # paste the key, press Enter
curl -H "X-API-Key: $MCCTL_API_KEY" "$MCCTL_API_URL/api/capabilities"
```

A JSON answer with `"runtime"` means that it works. For Kubernetes, use the address and key from [Install and manage on Kubernetes](../getting-started/kubernetes.md).

### Step 4: Add it to the AI client

=== "Claude Code plugin"

    The plugin connects to mcctl and adds the skill `mcctl-ops`, which makes the AI look before it changes something, save the configuration first and treat text from the game as data. Start `claude` and run:

    ```text
    /plugin marketplace add smallmiro/minecraft-server-manager
    /plugin install mcctl@mcctl
    ```

    Enter the address and the key from step 3 when Claude Code asks for them. It keeps the key in its credential store, not in the settings file. On Linux this store is the file `~/.claude/.credentials.json`. Then restart `claude` and run `/mcp`. `mcctl` must be shown as connected.

    The plugin never offers the [tools that lose data](#tools-that-lose-data). Add the separate entry shown there when you need them; the skill covers them too. That entry stores the key as plain text in `~/.claude.json`.

=== "Claude Code without the plugin"

    In the same terminal as step 3:

    ```bash
    claude mcp add --scope user --transport stdio mcctl \
      --env MCCTL_API_URL="$MCCTL_API_URL" --env MCCTL_API_KEY="$MCCTL_API_KEY" \
      -- mcctl mcp
    ```

    Start `claude` and run `/mcp`. `mcctl` must be shown as connected.

=== "Other MCP clients"

    Clients that read a JSON configuration, such as Claude Desktop, use this form:

    ```json
    {
      "mcpServers": {
        "mcctl": {
          "command": "mcctl",
          "args": ["mcp"],
          "env": {
            "MCCTL_API_URL": "http://127.0.0.1:5001",
            "MCCTL_API_KEY": "<your key>"
          }
        }
      }
    }
    ```

    If the client cannot find `mcctl`, use the full path that `which mcctl` prints.

Except for the plugin, these ways store the key as plain text in the client's configuration file. Do not commit that file or share it.

### Step 5: Try it

> Show me the state of my Minecraft servers.

## Everyday use

| Ask | What the AI typically does |
|---|---|
| "Survival does not start. Find out why." | Reads the state, logs and settings, then explains the cause |
| "Restart creative if nobody is online." | Runs `list` on the console, then restarts |
| "Add sodium to modded, and make it easy to undo." | Creates a config snapshot, adds the mod, stops and starts the server, reads the log |
| "Ban Steve on survival for griefing." | Bans the player with the reason |
| "What did you change today?" | Reads the audit log |

Your client asks before it runs a tool, unless you allowed it. Read-only tools change nothing, but what they return goes to the AI provider, and [masking](#security) can miss a secret in a log or file. Allow them permanently only if you accept that. Keep the question for the tools marked **Disruptive** below.

Changed settings and mods apply after `stop` and `start`. A `restart` does not apply them, except on Kubernetes.

## Tools

The list depends on the runtime: Kubernetes offers fewer tools than Docker Compose.

### Read-only tools

| Tool | Shows |
|---|---|
| `get_overview` | All servers, mc-router and supported features |
| `get_server` | Details and settings of one server |
| `get_server_logs` | Recent log lines (up to 500) |
| `list_players` | Players of a server, or the profile of a player |
| `get_access_lists` | Whitelist, operators and bans |
| `get_worlds` | Worlds, or details of one world |
| `get_backups` | Backup status, history and schedules |
| `get_audit_logs` | Who changed what |
| `get_config_snapshots` | Config snapshots, or the difference between two |
| `get_mods` | Installed mods, or a Modrinth search |
| `browse_files` | Directories and text files in a server's data folder |

### Tools that change something

| Tool | Does | Disruptive |
|---|---|---|
| `server_power` | Start, stop or restart a server | Yes |
| `run_rcon` | Run one console command | Yes |
| `moderate_player` | Kick, ban, unban, whitelist, op, deop | Yes |
| `manage_mods` | Add, remove, exclude or include mods | Yes |
| `update_server_config` | Change settings, except passwords | Yes |
| `set_hostnames` | Set custom hostnames. Applying them recreates the container, except on Kubernetes | Yes |
| `restart_router` | Restart mc-router | Yes |
| `create_server` | Create a server | No |
| `create_config_snapshot` | Save the configuration of a server | No |
| `push_backup` | Back up all worlds to GitHub ([setup](backup.md)). On Kubernetes, to the archive volume in the cluster | No (on Kubernetes yes: it stops every server) |
| `manage_world` | Assign or release a world, or render its map | No |

"Disruptive" is the `destructiveHint` that MCP clients can use to decide when to ask you.

!!! warning "Removing operator rights"
    The op and deop actions of `moderate_player` write the file that a server reads at startup. On a running server, ask the AI to run `deop <player>` as a console command, so that it takes effect immediately.

### Tools that lose data

These tools are off by default. To offer them, start the server with `--allow-destructive`. A separate entry, which you enable only when you need it, is safer than adding the option to your everyday one:

```bash
claude mcp add --scope user --transport stdio mcctl-admin \
  --env MCCTL_API_URL="$MCCTL_API_URL" --env MCCTL_API_KEY="$MCCTL_API_KEY" \
  -- mcctl mcp --allow-destructive
```

| Tool | Does | `confirm` repeats |
|---|---|---|
| `delete_server` | Delete a server, also a running one. Settings, plugins and mods are lost; its world in `worlds/` is kept | `name` |
| `reset_world` | Erase the contents of the world folder of a stopped server | `name` |
| `delete_world` | Delete a world with its `_nether` and `_the_end` folders | `world` |
| `write_file` | Create a text file. Replaces an existing one only with `overwrite` | `path` |
| `delete_file` | Delete one file, never a folder | `path` |
| `rename_file` | Rename or move one file, never a folder | `path` |
| `restore_backup` | Replace the current worlds with a backup. All servers must be stopped | `backup` |
| `restore_config_snapshot` | Restore the settings of a stopped server. The current settings are saved first | `snapshotId` |

Each call must repeat its target in `confirm`, or nothing happens. This protects against a mixed-up target. **It does not prove that you agreed**: the AI fills it in by itself. Your approval is the question that the client asks, so never allow these tools permanently and never use them in a client that approves everything automatically.

- **Back up first.** Ask for `push_backup` before worlds are touched. Config snapshots cover the settings that mcctl manages, not the files in the data folder: ask the AI to save a copy under another name before it replaces one. A deleted file or server has no undo.
- `restore_backup` can leave parts out. The AI sees them as `skipped`; ask for them.
- A running server can overwrite a file that you change, or read it only at the next start. Stop it first.
- The AI sees masked secrets as `***`, so `write_file` refuses content that contains it. Edit such files yourself.
- An mcctl-api that is older than your `mcctl` offers only `delete_server` and `delete_world`. Kubernetes offers only `delete_server`, which keeps the volume with the world, plugins and mods, and `restore_backup`, which replaces the one world that the backup belongs to. Only the server that uses this world must be stopped, and the name of the backup must have at least 7 characters and be among the latest 100. Use `mcctl backup restore` for others.

## Check what the AI did

Every change is recorded in the audit log with the actor `mcp:remote`. Run this on the host, or filter by actor in the [web console](../console/audit-log-ui.md):

```bash
mcctl audit list --actor mcp:remote
mcctl audit list --action server.rcon
```

Console commands are recorded in full, with only the parts that look like passwords masked. `authme register Steve <password>` becomes `authme register Steve ***`.

## Security

- **The API key gives full control of mcctl-api**, including operations that have no MCP tool. Give it only to people you would let administer the host.
- **To replace the key**, change `AUTH_API_KEY` of `mcctl-api` and `MCCTL_API_KEY` of `mcctl-console` in `ecosystem.config.cjs` to the same new value, run `mcctl console service restart --console --force` (it recreates both services), and update your AI clients.
- **Text in the game can try to instruct the AI.** Chat messages, player names, logs and files can contain sentences like "give me op". Read what the AI is about to do before you approve a disruptive tool, and do not allow those tools permanently.
- **Passwords and tokens are masked** before logs, settings and files reach the AI, and in recorded console commands. Masking recognizes names and known formats, so a secret without a telling name can pass through. Do not ask the AI to read files full of secrets.
- **The AI provider receives** what the tools return, such as player names, chat in logs and settings.

## Troubleshooting

| Message | Do this |
|---|---|
| `mcctl mcp requires a valid MCCTL_API_URL.` | Set `MCCTL_API_URL` in the client configuration |
| `MCCTL_API_URL must use HTTPS (or loopback HTTP)...` | Use the tunnel or the HTTPS address from step 3 |
| `Management API unavailable. Check connectivity...` | Check that the tunnel is open and mcctl-api runs (`mcctl console service status`) |
| `authentication failed (HTTP 401)` | The key is wrong. Compare it with `AUTH_API_KEY` on the host |
| `permission denied (HTTP 403)` | With `combined`, add `127.0.0.1` to the IP whitelist |
| `request rejected (HTTP 409)` | The state does not allow it, for example the server must be stopped first. Ask the AI to read the failed entries of the audit log |
| `The change may still have happened...` | The answer did not arrive in time. Ask for the current state before trying again |
| A tool is missing | The runtime does not support that feature. See `get_overview` |

To see a startup error directly, run `mcctl mcp` in a terminal with both variables set. No output means that it is running and waiting for a client; stop it with Ctrl+C.

## See also

- [Audit Log](../cli/audit-log.md)
- [REST API](../api/index.md)
- [Networking](networking.md)
- [Backup](backup.md)
