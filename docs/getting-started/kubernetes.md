# Existing Kubernetes cluster

Docker Compose remains the default. This preview targets an existing k3s or MicroK8s cluster. The operator maintains its nodes, CNI, DNS, storage and load balancer. Check [field validation](https://github.com/smallmiro/minecraft-server-manager/issues/1058) for the tested versions and limits.

## Before installation

- Select a disposable context first. Use Helm 3.18+ or 4, kubectl, Python 3 with PyYAML and Docker Buildx. Reserve three distinct application namespaces. Keep untrusted workloads out of the game namespace because the API can create Pods via Jobs and StatefulSets.
- Prepare [Longhorn](https://longhorn.io/docs/latest/deploy/install/) with iSCSI, mount propagation and NFS clients on every eligible node. Confirm healthy replicas on different nodes and test a disposable RWO claim. Plan capacity for worlds and temporary copies. Check the snap kubelet root on MicroK8s before installing the CSI driver.
- Disable competing LoadBalancer implementations such as k3s ServiceLB when using [MetalLB](https://metallb.io/configuration/). Supply an IPAddressPool outside DHCP and an L2Advertisement for the pool. Verify reachability from the client LAN. Reserve a fixed IP and map both game hostnames to it.
- From the repository root, run `PREFIX=registry.example.org/mcctl TAG=lab1 bash deploy/kubernetes/images/build.sh`. Push both tags to a registry the nodes can read or import the images on every node. Select `PLATFORM=linux/arm64` for arm64. Pin immutable image digests in production, including the Minecraft Java image appropriate to the game version.

## Install

Prepare a private directory outside the repository and set `KEYDIR` to its path. Write a random API key and a separate random auth secret (at least 32 bytes each) as single-line files without a trailing newline. Supply the administrator email and a strong password with 8–128 characters including uppercase, lowercase and a digit. Keep the two API key copies identical. Keep the auth secret stable across upgrades.

```bash
export CTX=lab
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

Save the following in `deploy/kubernetes/site.yaml`. Replace the documentation addresses and image references. Keep secrets out of Helm values. The default ClusterIP management services require a private connection. For external HTTPS, set `management.ingress` to true, configure two HTTPS origins, DNS, an Ingress controller and the corresponding TLS secrets in each namespace.

```yaml
namespaces: {control: mc-control, console: mc-console, servers: mc-servers}
storage: {className: longhorn, worldSize: 10Gi}
images:
  console: registry.example.org/mcctl/console:lab1
  api: registry.example.org/mcctl/api:lab1
router: {address: 192.0.2.12, domain: games.example.org}
management:
  ingress: false
  apiUrl: http://127.0.0.1:5001
  consoleUrl: http://127.0.0.1:5000
```

```bash
cd deploy/kubernetes
python3 -B install.py --context "$CTX" -f site.yaml
python3 -B install.py --context "$CTX" -f site.yaml --apply
python3 -B check_access.py --context "$CTX" --control "$NS_CONTROL" \
  --console "$NS_CONSOLE" --servers "$NS_SERVERS"
kubectl --context "$CTX" -n "$NS_CONTROL" get deploy,svc,pvc
kubectl --context "$CTX" -n "$NS_CONSOLE" get deploy,svc,pvc
```

Preflight checks the context, namespaces, storage, required secret fields and server-side admission. The RBAC test requires impersonation. Confirm all three Deployments are Ready. Run each port forward in a separate terminal on the administrator PC.

```bash
kubectl --context "$CTX" -n "$NS_CONTROL" port-forward svc/mcctl-api 5001:5001
kubectl --context "$CTX" -n "$NS_CONSOLE" port-forward svc/mcctl-console 5000:5000
```

Open `http://127.0.0.1:5000/login`. The BFF uses `http://mcctl-api.mc-control:5001` internally. The external CLI uses its own origin and key.

```bash
export MCCTL_RUNTIME=kubernetes MCCTL_API_URL=http://127.0.0.1:5001
export MCCTL_API_KEY="$(cat "$KEYDIR/api-key")"
mcctl audit list --json
```

## Game connections

LAN, Tailscale and playit end at `mc-router:25565`. Each server has a DNS name under `router.domain`. Register additional hostnames with the server hostname API. Route both names through the same entry point while preserving the original Minecraft handshake. Keep RCON internal.

- Both agents are off by default. Only enable them after checking access controls and online authentication. Test playit with a whitelist.
- For Tailscale, create Secret `mcctl-tailscale` in the control namespace with key `auth-key` containing a Tailscale **device auth key**. Set `tailscale.enabled: true` and a unique `tailscale.hostname`. The userspace agent uses the same TCP Serve mapping as the Compose sidecar. Allow TCP 25565 from the chosen client in the tailnet policy and point two private game names at the node IP. After login, set `tailscale.register: false`, reapply and remove the enrollment Secret. Protect the identity PVC. Never run two agents with that identity.
- For playit, create Secret `mcctl-playit` in the control namespace with key `key` containing an agent secret. Enable `playit.enabled` and configure a Minecraft Java tunnel to `127.0.0.1:25565` in that agent. Its companion forwards loopback to the router. Add the allocated domain to the intended server. Verify the actual status and login handshake from outside.

## Upgrade and recover

Rerun the same install command and values after changing the image digests. Keep the context, release name and namespaces stable. Recreate strategy keeps a single SQLite writer. After the first successful login, the bootstrap Secret can be removed. Use `--initialized` on subsequent runs with the existing console database. Verify login, permissions, server status and the original PVC UIDs. Inspect Pod events and bootstrap logs if readiness fails. A pending LoadBalancer needs a matching pool. Inspect CSI events for stuck attachments before retrying.

Use `helm history mcctl -n "$NS_CONTROL" --kube-context "$CTX"` and roll back to a compatible revision after checking database compatibility. Stop the game servers and disconnect optional agents before `helm uninstall mcctl -n "$NS_CONTROL" --kube-context "$CTX"`. The chart retains state and identity claims. Game resources are created by the API and remain in the server namespace. Keep all three namespaces, Secrets and retained PVCs for reinstall. Deleting a namespace destroys its claims. Back up the data separately before removal.
