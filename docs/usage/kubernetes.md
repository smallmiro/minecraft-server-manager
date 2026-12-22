# Run mcctl on k3s

!!! info "Requires mcctl 3.6.0 or later"
    The Kubernetes runtime is available from mcctl **3.6.0**. Earlier versions manage Docker Compose only. It is field-tested on k3s and MicroK8s. This guide uses k3s. Docker Compose remains the default.

On Kubernetes the management API runs in the cluster, and every `mcctl` command goes through it. mc-router runs as a Deployment, each Minecraft server is a StatefulSet that scales between zero and one replica, and each world stays on a Longhorn volume. See [Kubernetes prerequisites](../getting-started/kubernetes-prerequisites.md) for the architecture and node sizing.

## 1. Set up a k3s cluster {#k3s-cluster-setup}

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

**Administrator PC.** Use a Linux or WSL Bash shell with kubectl, Helm 3.18+ or 4, Python 3 with PyYAML, Node.js 22 and curl. The kubeconfig on the server is readable only by root, so copy it through a temporary file. On the server node:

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

## 2. Install and connect mcctl {#k3s-install-mcctl}

From mcctl 3.6.2, each release publishes the API and console images for amd64 and arm64 and the Helm chart on GitHub Container Registry, so nothing needs to be cloned or built. Install the CLI from npm and download the three installer scripts for the same version. The chart pins the images to its own version, so keep the CLI and the chart on one version.

```bash
export MCCTL_VERSION=3.6.2 MCCTL_DIR="$HOME/mcctl-k8s" CHART=oci://ghcr.io/smallmiro/charts/mcctl
npm install -g "@minecraft-docker/mcctl@$MCCTL_VERSION"
mcctl --version
install -d "$MCCTL_DIR" && cd "$MCCTL_DIR"
for f in install.py check_access.py stage.py; do
  curl -fsSLO "https://raw.githubusercontent.com/smallmiro/minecraft-server-manager/v$MCCTL_VERSION/deploy/kubernetes/$f"
done
```

The nodes pull `ghcr.io/smallmiro/mcctl/api` and `ghcr.io/smallmiro/mcctl/console` without credentials. For a private registry or an offline cluster, build the images from the release tag with `deploy/kubernetes/images/build.sh`, push them to your registry and set `images.api` and `images.console` in `site.yaml`. mcctl 3.6.0 and 3.6.1 published no images or chart. For those versions, check out the release tag, build the images and run `install.py` from `deploy/kubernetes`.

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
cd "$MCCTL_DIR"
cat > site.yaml <<'EOF'
namespaces: {control: mc-control, console: mc-console, servers: mc-servers}
storage: {className: longhorn, worldSize: 10Gi}
router: {address: 192.0.2.12, domain: games.example.org, idleAfter: 10m}
management: {ingress: false, apiUrl: http://127.0.0.1:5001, consoleUrl: http://127.0.0.1:5000}
EOF
python3 -B install.py --context "$CTX" --chart "$CHART" --version "$MCCTL_VERSION" -f site.yaml
python3 -B install.py --context "$CTX" --chart "$CHART" --version "$MCCTL_VERSION" -f site.yaml --apply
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

## 3. Start and stop servers on k3s {#k3s-start-stop}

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

For a single Docker host, see [Start & Stop](server-management.md).
