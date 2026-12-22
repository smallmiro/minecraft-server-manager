# Server Start & Stop Guide

This guide consolidates all methods for starting, stopping, and restarting Minecraft servers managed by mcctl.

## Overview

There are several ways to manage server lifecycle:

| Method | Scope | Best For |
|--------|-------|----------|
| [mcctl CLI](#mcctl-cli-commands) | Individual server or all servers | Day-to-day management |
| [Docker Compose](#docker-compose-direct) | Full infrastructure or individual containers | Advanced users |
| [Web Console](#web-console) | Individual servers via browser | Visual management |
| [PM2](#pm2-service-management) | Management Console services | Console lifecycle |
| [Auto-Scale](#auto-scale-mc-router) | Automatic start/stop based on player activity | Hands-off operation |
| [Kubernetes (k3s)](#kubernetes-k3s) | Servers on a k3s cluster (mcctl 3.6.0 or later) | Multi-node home labs |

---

## mcctl CLI Commands

### Start All Infrastructure

Start mc-router and all Minecraft servers:

```bash
mcctl up
```

This is equivalent to `docker compose up -d`. It starts the entire platform including mc-router and all registered servers.

### Stop All Infrastructure

Stop all servers and mc-router:

```bash
mcctl down
```

This stops all mc-* containers and runs `docker compose down`, which removes the containers. The `minecraft-net` network is kept.

### Start Individual Server

```bash
# Start a specific server
mcctl start myserver

# Start all Minecraft servers (not mc-router)
mcctl start --all
```

| Option | Short | Description |
|--------|-------|-------------|
| `--all` | `-a` | Start all Minecraft servers (not router) |

### Stop Individual Server

```bash
# Stop a specific server
mcctl stop myserver

# Stop all Minecraft servers (not mc-router)
mcctl stop --all
```

| Option | Short | Description |
|--------|-------|-------------|
| `--all` | `-a` | Stop all Minecraft servers (not router) |

### Restart a Server

To restart a server (e.g., after configuration changes):

```bash
mcctl stop myserver && mcctl start myserver
```

If the server is not running, `mcctl stop` exits with code 2 and `&&` skips the start; run `mcctl start myserver` on its own. With `BACKUP_AUTO_ON_STOP=true`, every `mcctl stop` also backs up the worlds.

!!! tip "When to Restart"
    You need to restart a server after:

    - Changing `config.env` settings
    - Modifying `server.properties`
    - Adding or removing mods/plugins
    - Changing memory allocation

### Manage mc-router Independently

```bash
mcctl router start     # Start mc-router only
mcctl router stop      # Stop mc-router only
mcctl router restart   # Restart mc-router
```

mc-router must be running for players to connect to any server via hostname routing.

---

## Docker Compose (Direct)

For advanced users who prefer direct Docker Compose commands. All commands should be run from the platform root directory (default: `~/minecraft-servers`).

### Start Everything

```bash
cd ~/minecraft-servers
docker compose up -d
```

### Stop Everything

```bash
cd ~/minecraft-servers
docker compose down
```

### Start/Stop Individual Containers

```bash
# Start a specific server container
docker compose up -d mc-myserver

# Stop a specific server container
docker compose stop mc-myserver

# Restart a specific container
docker compose restart mc-myserver
```

### View Container Status

```bash
docker compose ps
```

!!! note "Prefer mcctl CLI"
    While direct Docker Compose commands work, `mcctl` commands handle additional tasks like mDNS registration and compose file management. Use Docker Compose directly only when needed for troubleshooting or advanced scenarios.

---

## Web Console

The Management Console provides a browser-based interface for server management at `http://localhost:5000`.

### Prerequisites

Management Console must be installed and running:

```bash
mcctl console init       # First-time setup
mcctl console service start --console   # Start mcctl-api and the console
```

### Server Controls via Web UI

From the **Dashboard**, each server row shows quick action buttons:

| Button | Action | Available When |
|--------|--------|----------------|
| Start | Start the server | Server is stopped |
| Console | Open the server console page | Server is running |
| Stop | Graceful shutdown (asks first) | Server is running |
| Restart | Stop then start (asks first) | Server is running |

### Server Detail Page

Click on a server card to access detailed controls:

1. **Start/Stop/Restart** buttons in the server controls section
2. **Console Panel** - Execute RCON commands including `stop` to stop the server
3. **Real-time Status** - SSE-based live status updates (no polling)

### REST API

For programmatic control, use the API endpoints:

```bash
# Start a server
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/start

# Stop a server
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/stop

# Restart a server
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/restart
```

See the [API Reference](../api/index.md) for authentication details.

---

## PM2 Service Management

PM2 manages the Management Console services (mcctl-api and mcctl-console), not the Minecraft servers themselves.

### Console Service Commands

```bash
# Start Management Console services
mcctl console service start

# Stop Management Console services
mcctl console service stop

# Restart Management Console services
mcctl console service restart

# Check service status
mcctl console service status
```

When both mcctl-api and the console are installed, `start`, `stop` and `restart` without `--api` or `--console` ask which services to act on, and fail without a terminal. In scripts, pass `--console` (mcctl-api and the console; for `stop`, the console only) or `--api` (mcctl-api only; for `stop`, both services).

### Direct PM2 Commands

```bash
# View all managed processes
pm2 list

# View logs
pm2 logs mcctl-api
pm2 logs mcctl-console

# Restart services
pm2 restart mcctl-api
pm2 restart mcctl-console
```

!!! warning "PM2 vs Minecraft Servers"
    PM2 manages the **Management Console** (API + Web UI), not the Minecraft servers. Minecraft servers are managed by Docker containers.

---

## Auto-Scale (mc-router)

mc-router supports automatic server start/stop based on player activity. This is the recommended approach for resource optimization.

### How It Works

1. **Auto-Scale Up**: When a player connects to a sleeping server's hostname, mc-router automatically starts the Docker container
2. **Auto-Scale Down**: When a server has no players for the configured idle timeout, mc-router stops the container

```
Player connects → mc-router detects → Docker container starts → Player joins
                                                                    ↓
                                                          No players for 10m
                                                                    ↓
                                                    mc-router stops container
```

### Configuration

The auto-scale settings are in the `environment:` of the `router` service in `<root>/docker-compose.yml`:

```yaml
  router:
    environment:
      AUTO_SCALE_UP: "true"            # Start a stopped server when a player connects
      AUTO_SCALE_DOWN: "true"          # Stop idle servers
      AUTO_SCALE_DOWN_AFTER: "10m"     # Idle timeout before stopping (1m, 5m, 10m, 30m, 1h)
      DOCKER_TIMEOUT: "120s"           # Container start timeout (Go time.Duration: 120s, 2m)
      AUTO_SCALE_ASLEEP_MOTD: "§e§lServer is sleeping§r\n§7Connect to wake up!"   # MOTD of a stopped server
```

Apply a change with `mcctl router start` (`docker compose up -d router` recreates the container). `mcctl router restart` keeps the old values. `mcctl upgrade` only changes the router image tag and adds missing keys (`group_add`, `logging`, the `io.mcctl.role` label, the PROXY environment entries), never changing existing values, so these edits survive an upgrade.

!!! note "New images and stopped servers"
    mc-router starts the existing container of a sleeping server, so after `mcctl update` pulls a new image, a stopped server keeps waking up on its old image until its container is recreated. `mcctl update` offers to do this (see [`mcctl update`](../cli/commands.md#mcctl-update)); by hand, run `docker compose up --no-start --no-deps mc-<server>` from the platform directory.

### Player Experience

When auto-scale is enabled:

- **Sleeping server**: Player sees the custom MOTD and is asked to retry
- **Starting server**: Player waits briefly while the container starts (typically 30-120 seconds)
- **Running server**: Normal gameplay, no difference from a manually started server

!!! tip "Auto-Start on Connect"
    With auto-scale enabled, you don't need to manually start servers. Just let players connect and the server starts automatically.

---

## Kubernetes (k3s) {#kubernetes-k3s}

!!! info "Requires mcctl 3.6.0 or later"
    The Kubernetes runtime is available from mcctl **3.6.0**. Earlier versions manage Docker Compose only. The runtime is a preview, field-tested on k3s and MicroK8s. This section uses k3s. Docker Compose remains the default.

On Kubernetes the management API runs in the cluster, and every `mcctl` command goes through it. mc-router runs as a Deployment, each Minecraft server is a StatefulSet that scales between zero and one replica, and each world stays on a Longhorn volume. See [Kubernetes prerequisites](../getting-started/kubernetes-prerequisites.md) for the architecture and node sizing.

### 1. Set up a k3s cluster {#k3s-cluster-setup}

The field test used k3s v1.37.4+k3s1, Longhorn 1.13.1 with two replicas and MetalLB 0.16.2 in L2 mode on Ubuntu 24.04 amd64 nodes. One node is enough to try mcctl. A worker outage test needs at least two nodes.

**Every node.** Give each node a unique hostname, then install the iSCSI and NFS clients that Longhorn needs:

```bash
sudo apt-get update
sudo apt-get install -y open-iscsi nfs-common
sudo systemctl enable --now iscsid
```

**First node (server).** Install k3s without its built-in ServiceLB, because MetalLB provides the game address. Add `--tls-san <dns-name>` if the administrator PC reaches this node by a DNS name. The last command prints the join token.

```bash
curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION=v1.37.4+k3s1 sh -s - server --disable=servicelb
sudo k3s kubectl get nodes
sudo cat /var/lib/rancher/k3s/server/node-token
```

**Other nodes (agents).** Join with the server address and the token:

```bash
curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION=v1.37.4+k3s1 \
  K3S_URL=https://192.0.2.10:6443 K3S_TOKEN='<node-token>' sh -
```

Run `sudo k3s kubectl get nodes -o wide` on the server and wait until every node is `Ready`.

**Administrator PC.** Use a Linux or WSL Bash shell with kubectl, Helm 3.18+ or 4, Python 3 with PyYAML, Node.js 22 and Docker Buildx. The kubeconfig on the server is readable only by root, so copy it through a temporary file. On the server node:

```bash
sudo install -m 600 -o "$USER" /etc/rancher/k3s/k3s.yaml ~/k3s.yaml
```

On the administrator PC, replace `user@192.0.2.10` with your account and server address:

```bash
mkdir -p ~/.kube
scp user@192.0.2.10:k3s.yaml ~/.kube/k3s.yaml && ssh user@192.0.2.10 rm k3s.yaml
chmod 600 ~/.kube/k3s.yaml
sed -i 's/127.0.0.1/192.0.2.10/' ~/.kube/k3s.yaml
export KUBECONFIG=~/.kube/k3s.yaml
kubectl config rename-context default k3s
export CTX=k3s
kubectl --context "$CTX" get nodes -o wide
```

k3s renews the certificates in its own kubeconfig. Copy the file again if kubectl reports an expired certificate.

**Storage and game address.** Install Longhorn and MetalLB from the administrator PC. Set the Longhorn replica count to the number of storage nodes, up to three (`1` on a single node). Give MetalLB a free range outside DHCP and reserve one address from it for mc-router.

```bash
helm repo add longhorn https://charts.longhorn.io
helm repo add metallb https://metallb.github.io/metallb
helm repo update
helm install longhorn longhorn/longhorn --kube-context "$CTX" \
  --namespace longhorn-system --create-namespace --version 1.13.1 \
  --set persistence.defaultClassReplicaCount=2
helm install metallb metallb/metallb --kube-context "$CTX" \
  --namespace metallb-system --create-namespace --version 0.16.2
kubectl --context "$CTX" -n metallb-system rollout status deploy/metallb-controller
kubectl --context "$CTX" apply -f - <<'EOF'
apiVersion: metallb.io/v1beta1
kind: IPAddressPool
metadata: {name: lan, namespace: metallb-system}
spec:
  addresses: [192.0.2.12-192.0.2.15]
---
apiVersion: metallb.io/v1beta1
kind: L2Advertisement
metadata: {name: lan, namespace: metallb-system}
spec:
  ipAddressPools: [lan]
EOF
```

Point a wildcard DNS record such as `*.games.example.org`, or one record per server, at the reserved address (`192.0.2.12` here) and allow TCP 25565 from your players. Then run the checks in [Check the administrator PC](../getting-started/kubernetes-prerequisites.md#3-check-the-administrator-pc). Continue when every node is Ready, Longhorn can schedule replicas and the MetalLB pool and advertisement match.

### 2. Install and connect mcctl {#k3s-install-mcctl}

Use the same mcctl version for the CLI and the images. Build the API and console images from the release tag, push them to a registry the nodes can read and install the CLI from npm:

```bash
git clone --branch v3.6.0 --depth 1 https://github.com/smallmiro/minecraft-server-manager.git mcctl-k8s
cd mcctl-k8s
export MCCTL_SRC="$PWD" PREFIX=registry.example.org/mcctl TAG=3.6.0
bash deploy/kubernetes/images/build.sh
docker push "$PREFIX/api:$TAG"
docker push "$PREFIX/console:$TAG"
npm install -g @minecraft-docker/mcctl@3.6.0
mcctl --version
```

For arm64 nodes run `export PLATFORM=linux/arm64` before the build. Without a registry, skip the pushes: run `docker save -o mcctl-images.tar "$PREFIX/api:$TAG" "$PREFIX/console:$TAG"`, copy the file to every node and run `sudo k3s ctr images import mcctl-images.tar` there.

Create the credentials and namespaces. The files must be single lines without a trailing newline. The console password needs 8–128 characters with uppercase, lowercase and a digit. Keep the auth secret stable across upgrades.

```bash
export KEYDIR="$HOME/.config/mcctl-k3s"
install -d -m 700 "$KEYDIR"
openssl rand -hex 32 | tr -d '\n' > "$KEYDIR/api-key"
openssl rand -hex 32 | tr -d '\n' > "$KEYDIR/auth-secret"
printf '%s' 'admin@example.org' > "$KEYDIR/email"
read -rsp 'Console admin password: ' PW && printf '%s' "$PW" > "$KEYDIR/password"; unset PW; echo
chmod 600 "$KEYDIR"/*
export NS_CONTROL=mc-control NS_CONSOLE=mc-console NS_SERVERS=mc-servers
for ns in "$NS_CONTROL" "$NS_CONSOLE" "$NS_SERVERS"; do
  kubectl --context "$CTX" create namespace "$ns"
done
kubectl --context "$CTX" -n "$NS_CONTROL" create secret generic mcctl-api \
  --from-file=api-key="$KEYDIR/api-key"
kubectl --context "$CTX" -n "$NS_CONSOLE" create secret generic mcctl-console \
  --from-file=api-key="$KEYDIR/api-key" --from-file=auth-secret="$KEYDIR/auth-secret"
kubectl --context "$CTX" -n "$NS_CONSOLE" create secret generic mcctl-admin \
  --from-file=email="$KEYDIR/email" --from-file=password="$KEYDIR/password"
```

Write the site values and install the chart. `router.address` is the reserved MetalLB address and `router.domain` is the DNS zone you pointed at it. The first `install.py` run is a preflight; `--apply` installs. `check_access.py` should end with `Namespace RBAC checks passed`.

```bash
cd "$MCCTL_SRC/deploy/kubernetes"
cat > site.yaml <<'EOF'
namespaces: {control: mc-control, console: mc-console, servers: mc-servers}
storage: {className: longhorn, worldSize: 10Gi}
images:
  api: registry.example.org/mcctl/api:3.6.0
  console: registry.example.org/mcctl/console:3.6.0
router: {address: 192.0.2.12, domain: games.example.org, idleAfter: 10m}
management: {ingress: false, apiUrl: http://127.0.0.1:5001, consoleUrl: http://127.0.0.1:5000}
EOF
python3 -B install.py --context "$CTX" -f site.yaml
python3 -B install.py --context "$CTX" -f site.yaml --apply
python3 -B check_access.py --context "$CTX" --control "$NS_CONTROL" \
  --console "$NS_CONSOLE" --servers "$NS_SERVERS"
```

The management services are private (ClusterIP). Run each port forward in its own terminal, after setting `KUBECONFIG` and `CTX` there:

```bash
kubectl --context "$CTX" -n mc-control port-forward svc/mcctl-api 5001:5001
```

```bash
kubectl --context "$CTX" -n mc-console port-forward svc/mcctl-console 5000:5000
```

Back in the first shell, point mcctl at the cluster:

```bash
export MCCTL_RUNTIME=kubernetes
export MCCTL_API_URL=http://127.0.0.1:5001
export MCCTL_API_KEY="$(cat "$KEYDIR/api-key")"
mcctl capabilities
```

`mcctl capabilities` prints `Runtime: kubernetes`, the supported features, the game domain and the router address. Sign in to the console at `http://127.0.0.1:5000/login` with the administrator email and password.

| Variable | Value |
|----------|-------|
| `MCCTL_RUNTIME` | `kubernetes` sends every command to the management API. Unset it, or set `docker-compose`, to manage a local Compose installation again. |
| `MCCTL_API_URL` | API origin. HTTPS, or plain HTTP only on loopback such as a port forward. No credentials, query or fragment. |
| `MCCTL_API_KEY` | The `api-key` value of Secret `mcctl-api`. |

Set these three variables in every shell that runs `mcctl` against the cluster. For external HTTPS access instead of port forwards, see [Deploy and verify permissions](../getting-started/kubernetes.md#3-deploy-and-verify-permissions).

### 3. Start and stop servers on k3s {#k3s-start-stop}

Review and accept the Minecraft EULA first. The commands are the same as on Compose, but each one acts on a single server through the API:

```bash
mcctl create survival --type VANILLA --version 1.21.1 --memory 2G --no-start
mcctl start survival
mcctl status survival
mcctl logs survival --lines 50
mcctl exec survival list
mcctl restart survival
mcctl stop survival
```

`mcctl stop` scales the `mc-survival` StatefulSet to zero and keeps its world claim `Bound`. Players connect to `survival.games.example.org:25565`. mc-router starts the server on connect and scales it back to zero after `router.idleAfter` (default `10m`) without players. To change it, edit `site.yaml` and rerun `install.py --apply`. Keep it longer than the time a failed node takes to recover. The web console starts, stops and restarts servers in the same way.

| On Docker Compose | On k3s |
|-------------------|--------|
| `mcctl up` / `mcctl down` | Not available. The chart keeps mc-router, the API and the console running. To shut the cluster down, follow [Upgrade and recover](../getting-started/kubernetes.md#upgrade-and-recover). |
| `mcctl start --all` / `mcctl stop --all` | Not available. Name one server per command. |
| `mcctl router restart` | `kubectl --context "$CTX" -n mc-control rollout restart deploy/mc-router` |
| `mcctl console service restart` | `kubectl --context "$CTX" -n mc-console rollout restart deploy/mcctl-console` (the API is `deploy/mcctl-api` in `mc-control`) |
| `mcctl console init` / `mcctl console user` | Not available. The admin Secret creates the first account; manage users in the web console. |

Unsupported commands fail with `Unsupported Kubernetes operation` instead of falling back to the local host. Run `mcctl capabilities` to see what the cluster supports. World migration, backups, maps, tunnels and upgrades are covered in [Install and manage mcctl on Kubernetes](../getting-started/kubernetes.md).

---

## Quick Reference

### Common Scenarios

=== "Start Everything"

    ```bash
    mcctl up
    ```

=== "Stop Everything"

    ```bash
    mcctl down
    ```

=== "Restart One Server"

    ```bash
    mcctl stop myserver && mcctl start myserver
    ```

=== "Start All Servers Only"

    ```bash
    mcctl start --all
    ```

=== "Stop All Servers Only"

    ```bash
    mcctl stop --all
    ```

### Command Summary

| Task | Command |
|------|---------|
| Start all (router + servers) | `mcctl up` |
| Stop all | `mcctl down` |
| Start one server | `mcctl start <name>` |
| Stop one server | `mcctl stop <name>` |
| Start all servers (not router) | `mcctl start --all` |
| Stop all servers (not router) | `mcctl stop --all` |
| Start mc-router only | `mcctl router start` |
| Stop mc-router only | `mcctl router stop` |
| Restart mc-router | `mcctl router restart` |
| Start console services | `mcctl console service start` |
| Stop console services | `mcctl console service stop` |

On Kubernetes, see [Start and stop servers on k3s](#k3s-start-stop) for the commands that differ.

### Infrastructure vs Servers

Understanding the difference between infrastructure and server commands:

| Scope | Start | Stop | What It Affects |
|-------|-------|------|-----------------|
| **Full Infrastructure** | `mcctl up` | `mcctl down` | mc-router + all servers |
| **All Servers** | `mcctl start --all` | `mcctl stop --all` | All Minecraft servers (not router) |
| **Single Server** | `mcctl start <name>` | `mcctl stop <name>` | One Minecraft server |
| **Router Only** | `mcctl router start` | `mcctl router stop` | mc-router only |
| **Console Services** | `mcctl console service start` | `mcctl console service stop` | API + Web UI (PM2) |

## See Also

- [CLI Commands Reference](../cli/commands.md) - Full command reference
- [Networking Guide](../advanced/networking.md) - Hostname routing and DNS
- [Web Console Guide](../console/web-console.md) - Web UI details
- [API Reference](../api/index.md) - REST API endpoints
- [Install and manage mcctl on Kubernetes](../getting-started/kubernetes.md) - Migration, backups and upgrades on k3s or MicroK8s
