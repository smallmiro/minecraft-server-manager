# Install and manage mcctl on Kubernetes

Start with the [k3s and MicroK8s prerequisites and architecture](kubernetes-prerequisites.md). This walkthrough deploys mcctl from the administrator PC, creates a server named `survival` and manages it from the CLI and web console. Docker Compose remains the default runtime.

## 1. Build the CLI and images together

Run these commands in Bash on the administrator PC. Use mcctl 3.6.0 or later and check out the matching release tag. `v3.6.0` contains the [field-tested](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7917312151) application code. The `mcctl` function in this shell selects the CLI you just built. Keep this terminal open for the rest of the guide.

```bash
git clone https://github.com/smallmiro/minecraft-server-manager.git mcctl-preview
cd mcctl-preview
git switch --detach v3.6.0
pnpm install --frozen-lockfile
pnpm --filter '@minecraft-docker/mcctl...' build
export MCCTL_SRC="$PWD"
mcctl() { node "$MCCTL_SRC/platform/services/cli/dist/index.js" "$@"; }
mcctl --version
```

This checkout reports `3.6.0`. The CLI from npm (`npm install -g @minecraft-docker/mcctl@3.6.0`) works the same way when its version matches the images.

Sign in to a registry the nodes can read and replace the example prefix. The default target is `linux/amd64`. For arm64, run `export PLATFORM=linux/arm64` before building. Skip both pushes if you import the local images directly on every node.

```bash
export PREFIX=registry.example.org/mcctl TAG=lab1
bash deploy/kubernetes/images/build.sh
docker push "$PREFIX/api:$TAG"
docker push "$PREFIX/console:$TAG"
```

## 2. Prepare namespaces and credentials

Prepare a private directory outside the repository and set `KEYDIR` to its path. Write a random API key and a separate random auth secret (at least 32 bytes each) as single-line files without a trailing newline. Name the files `api-key`, `auth-secret`, `email` and `password`. Supply the administrator email and a strong password with 8–128 characters including uppercase, lowercase and a digit. Keep the two API key copies identical. Keep the auth secret stable across upgrades.

```bash
export KEYDIR="$HOME/.config/mcctl-lab"  # Directory containing the four files
export CTX=lab  # Replace with the target context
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

## 3. Deploy and verify permissions

Use a new tag for each build or pin the image digests. Set `router.address` to the reserved MetalLB address.

Save the following in `deploy/kubernetes/site.yaml`. Replace the example domain with the domain you configured in DNS. Keep secrets out of Helm values. The default ClusterIP management services require a private connection. For external HTTPS, set `management.ingress` to true, configure two HTTPS origins, DNS, an Ingress controller and the corresponding TLS secrets in each namespace.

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
cd "$MCCTL_SRC/deploy/kubernetes"
python3 -B install.py --context "$CTX" -f site.yaml
python3 -B install.py --context "$CTX" -f site.yaml --apply
python3 -B check_access.py --context "$CTX" --control "$NS_CONTROL" \
  --console "$NS_CONSOLE" --servers "$NS_SERVERS"
kubectl --context "$CTX" -n "$NS_CONTROL" get deploy,svc,pvc
kubectl --context "$CTX" -n "$NS_CONSOLE" get deploy,svc,pvc
kubectl --context "$CTX" -n "$NS_SERVERS" get deploy,svc,pvc
```

Preflight checks the context, namespaces, storage, required secret fields and server-side admission. The RBAC test requires impersonation. Confirm the console, API, router and map service are Ready.

## 4. Sign in and connect the CLI

Look for `Namespace RBAC checks passed`. Resolve any unexpected access before connecting clients. Run each port forward in a separate terminal on the administrator PC. Set `CTX` and the namespace variables from step 2 in each new shell.

```bash
kubectl --context "$CTX" -n "$NS_CONTROL" port-forward svc/mcctl-api 5001:5001
```

```bash
kubectl --context "$CTX" -n "$NS_CONSOLE" port-forward svc/mcctl-console 5000:5000
```

Open `http://127.0.0.1:5000/login`. The BFF uses `http://mcctl-api.mc-control:5001` internally. The external CLI uses its own origin and key.

```bash
# Return to the original shell where you built the CLI
export MCCTL_RUNTIME=kubernetes MCCTL_API_URL=http://127.0.0.1:5001
export MCCTL_API_KEY="$(cat "$KEYDIR/api-key")"
mcctl audit list --json
```

## 5. Manage your first server

Sign in to the console with the administrator account. Run the example only after reviewing and accepting the Minecraft EULA. This creates a fresh world. To bring an existing world, follow the migration section below instead.

```bash
mcctl create survival --type VANILLA --version 1.21.1 --memory 2G --no-start
mcctl start survival
mcctl status
kubectl --context "$CTX" -n "$NS_SERVERS" wait --for=jsonpath='{.status.readyReplicas}'=1 statefulset/mc-survival --timeout=5m
mcctl logs survival --lines 20
mcctl exec survival list
mcctl stop survival
kubectl --context "$CTX" -n "$NS_SERVERS" get sts,pods,pvc
```

Open `survival` in the console's server list and check its status and logs. The `exec` command lists players through RCON. After stopping, expect zero desired replicas for `mc-survival` and a `Bound` world claim. Connect in Minecraft Java using your configured hostname, such as `survival.games.example.org:25565`. Only that server should start. The console can also start and stop it, display logs and run RCON commands.

## Game connections

LAN, Tailscale and playit end at `mc-router:25565`. Each server has a DNS name under `router.domain`. Register additional hostnames with the server hostname API. Route both names through the same entry point while preserving the original Minecraft handshake. Keep RCON internal.

- Both agents are off by default. Only enable them after checking access controls and online authentication. Test playit with a whitelist.
- For Tailscale, create Secret `mcctl-tailscale` in the control namespace with key `auth-key` containing a Tailscale **device auth key**. Set `tailscale.enabled: true` and a unique `tailscale.hostname`. The userspace agent uses the same TCP Serve mapping as the Compose sidecar. Allow TCP 25565 from the chosen client in the tailnet policy and point two private game names at the node IP. After login, set `tailscale.register: false`, reapply and remove the enrollment Secret. Protect the identity PVC. Never run two agents with that identity.
- For playit, create Secret `mcctl-playit` in the control namespace with key `key` containing an agent secret. Enable `playit.enabled` and configure a Minecraft Java tunnel to `127.0.0.1:25565` in that agent. Its companion forwards loopback to the router. Add the allocated domain to the intended server. Verify the actual status and login handshake from outside.

## Upgrade and recover

Rerun the same install command and values after changing the image digests. Keep the context, release name and namespaces stable. Recreate strategy keeps a single SQLite writer. After the first successful login, the bootstrap Secret can be removed. Use `--initialized` on subsequent runs with the existing console database. Verify login, permissions, server status and the original PVC UIDs. Inspect Pod events and bootstrap logs if readiness fails. A pending LoadBalancer needs a matching pool. Inspect CSI events for stuck attachments before retrying.

Use `helm history mcctl -n "$NS_CONTROL" --kube-context "$CTX"` and roll back to a compatible revision after checking database compatibility. Stop the game servers and disconnect optional agents before `helm uninstall mcctl -n "$NS_CONTROL" --kube-context "$CTX"`. The chart retains state and identity claims. Game resources are created by the API and remain in the server namespace. Keep all three namespaces, Secrets and retained PVCs for reinstall. Deleting a namespace destroys its claims. Back up the data separately before removal.

Before powering off the cluster, disable the tunnel agents and block new connections at the router to prevent automatic starts. Pause scheduled Jobs, stop the games and wait for active Jobs to finish. Uninstall the release as above, or scale the API, console, router, agent and map Deployments to zero for a temporary shutdown. Verify that no Pod still uses the claims. Restore the previous settings after startup. Check `kubectl --context "$CTX" -n longhorn-system get volumes.longhorn.io,sharemanagers.longhorn.io`. Match the volume names to the PVs bound to your claims. Wait for the archive share to stop and the volumes to detach. Helm can finish before the RWX share releases its disk. If a disk stays attached, keep the storage nodes online and investigate the remaining mounts.

### Interrupted server deletion

A management API 503 can leave a deletion partially complete. Block new starts and check the API, datastore and CSI events. Compare the world claim UID with the one recorded before deletion. If the cluster has recovered, the original `mc-<server>` ConfigMap still has `data.phase=deleting`, no Pod mounts the claim and the UID matches, repeat the same `mcctl delete` for that server. If the ConfigMap is gone, verify deletion and the retained claim before recreating the server. Stop and investigate any ownership or UID mismatch. Never remove the PVC to clear this error. See [the MicroK8s test](https://github.com/smallmiro/minecraft-server-manager/issues/1072).

## Migrate a world

1. Stop the Compose server, flush saves and take a separate offline copy. Keep the original available for rollback. Do not allow two installations to serve the same world at once.
2. Prepare a private directory with `servers/<name>/config.env` for each source assignment. Retain only LEVEL, WORLD_NAME and the universe setting from EXTRA_ARGS. Include `servers/global.env` only when the universe is configured there. Under `worlds/<level>` or `servers/<name>/data/<level>`, include level.dat, the region files, DIM-1, DIM1 and any sibling Nether or End folders. Preserve legacy links to the selected world. Include only gameplay settings in `servers/<name>/data/server.properties`. Exclude credentials, operator files, executable plugins and private backups.
3. An operator runs the staging command on the machine holding the copy. It requires tar and kubectl with permission to create a fresh PVC and a temporary Pod, exec into that Pod and delete it. Staging uploads the entire prepared servers and worlds directories. It publishes the claim as a read-only migration source after the transfer Pod exits. The external CLI uses only the authenticated API. Size the source and destination claims for the data.

```bash
cd "$MCCTL_SRC/deploy/kubernetes"
python3 stage.py --context "$CTX" --servers "$NS_SERVERS" \
  --claim compose-copy --size 10Gi /private/offline-copy
mcctl migrate cluster valley --source-server alpine --source-claim compose-copy --id import1
# Review location, assignments, conflicts, file count, bytes and downtime before copying.
mcctl migrate cluster valley --source-server alpine --source-claim compose-copy --id import1 --apply --yes
mcctl world list
mcctl create alpine --type VANILLA --version 1.21.1 --world valley --no-start
mcctl start alpine
```

Choose a fresh ID for each import. A disconnected client can repeat the same command. Verify the report, then assign the claim to a compatible server. Existing data is never overwritten. Use `mcctl world assign valley alpine` with a stopped server to switch assignments. A release returns the server to the world named after it. A server deletion retains its world. Settings owned by the container, including RCON credentials, are regenerated.

Check the saved location, dimensions and settings before switching DNS. If verification fails, stop the new server, revert the route and restart the original Compose installation. Keep the failed claim isolated. Inspect Job events and retry the same request with `--retry` after correcting an infrastructure failure. For changed input, use a new copy and operation ID. If a failed copy still owns the target name, keep the lock. Check its UID against the operation ConfigMap, verify no server, Pod or active Job references the claim, and snapshot the failed claim. An administrator can then retire only that unassigned failed target before inspecting the new input. Release creates the default claim if the server initially used another world. Never clear a lock or remove a volume while a Pod could be writing.

## Back up, restore and render a map

Chart 0.2 requires a working Longhorn RWX claim in the server namespace. Test the NFS client on each node and size `storage.archiveSize` (default 20Gi) for snapshots and maps. The retained `mcctl-archives` PVC stores verified snapshots per world. Keep a separate off-cluster copy for disaster recovery. Git push and automatic retention pruning apply only to Compose. Monitor capacity and manage archive retention manually.

Use a unique lowercase Job ID (up to 40 DNS label characters). Review server downtime first. The API blocks router scaling by removing the StatefulSet, waits for the game Pod to exit, and starts a Job with just that world and the archive claim. A running server requires `--stop`. After success the game is stopped and can start on demand.

```bash
mcctl backup push --world valley --id save1 --stop
mcctl backup history
mcctl world map valley --id atlas1
mcctl world jobs
mcctl backup restore save1 --world valley --id restore1 --yes
mcctl start alpine
```

Verify the saved location and dimensions. Use the console's Worlds page as an administrator to review operations, open the rendered BlueMap or confirm a restore. Rendering uses Java 25, BlueMap 5.22 and an initial Minecraft resource download. The read-only map service exposes only published web files through the API. The console does not mount game or archive volumes.

`mcctl backup schedule add --cron "0 3 * * *" --name nightly` schedules a daily run in the API container's timezone. Scheduled and console-wide pushes stop servers and process all initialized worlds. Check `mcctl backup schedule list` and the individual Job results. Plan for downtime and a separate archive per world. Empty claims are skipped.

On interruption, check `mcctl world jobs` and repeat the original command with the same ID. Add `--retry` only for a failed operation after correcting its cause. Jobs have a two-hour deadline and no automatic retries. The API records outcomes before cleaning up completed Jobs. A client timeout does not cancel a running Job. Restore verifies the snapshot before replacement and retains the previous files under `/data/.mcctl-restore-<id>/previous`. Reserve room for staging and recovery. If a restore cannot establish a safe rollback, keep the world offline and locked. Snapshot the claim, inspect events and retry with the original ID and backup. Preserve the recovery directory until verification succeeds.

### Storage checks after a restore

Check the free space on the data volume before and after each restore. After staging, the worker requires 10% free, with a 128 MiB minimum capped at 25% for small volumes. Recovery points accumulate on this volume. After verifying the new world, stop it, prevent router restarts and confirm no Pod or Job is using the claim. Take an independent snapshot, match the Job ID to a successful restore in the journal and verify its `complete` directory. An administrator may then move that completed recovery directory to offline storage. Preserve incomplete journals and the most recent recovery point. A later backup or render reclaims abandoned staging directories with a matching operation marker for that world and artifact type.

## Tested configurations

The [field test](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7917312151) used commit `cf0a5ff4` (the application code released as v3.6.0), Helm 4.3.3, Longhorn 1.13.1 with two replicas, MetalLB 0.16.2 in L2 mode, mc-router 1.57.4 and Minecraft Java 1.21.1. Each of two WSL 2 distributions on one Windows host ran a QEMU/KVM guest with its own Ubuntu 24.04 amd64 kernel and disk. TAP interfaces connected both guests to a private Linux bridge. Stopping the worker meant terminating only its QEMU process. The test covered loss of one game worker while the control plane and router stayed available. It did not cover loss of the physical host. Game probes checked the MOTD and the online authentication request without signing in to a player account.

| Distribution | Settings and namespaces | Evidence |
|---|---|---|
| k3s v1.37.4+k3s1 | ServiceLB disabled, `k3s-ctl`, `k3s-web`, `k3s-games` | [Results](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7917963974) |
| MicroK8s v1.35.6 | RBAC enabled, Calico, `micro-ctl`, `micro-web`, `micro-games` | [Results](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7919653044) |

After confirming that the worker was powered off, the operator applied the [out-of-service taint](https://kubernetes.io/docs/concepts/cluster-administration/node-shutdown/#non-graceful-node-shutdown) and removed it after recovery. Start with the chart default of `10m` for `router.idleAfter` and increase it if the measured recovery window approaches that limit. With an 80-second test interval, the first replacement Pod on k3s was already terminating when it answered. Check that the Pod has no deletion timestamp and the StatefulSet has one desired and one ready replica.

## Repeat the field test

Run this checklist once per distribution using a disposable cluster. Keep the same application commit and image digests. Use separate copies of the source data. A single-node smoke test cannot establish failover.

1. Record the Git SHA, image digests, cluster context, namespaces, node versions, architecture, storage classes, Longhorn replica health, MetalLB pool and router version. Check the offline copy against its SHA-256 manifest. Verify that an independent backup is available before testing.
2. Install with both tunnel agents disabled. Run the access checks above. Create one server from the external CLI and another in the browser. On each path start and stop a server, read its logs and execute `list`. Confirm browser requests go to the console origin. Grant access to a server, replace the console Pod, reapply the package, then upgrade a setting. Sign in again and verify the same grant and management PVC UIDs.
3. Follow the migration procedure and record the target PVC UID. Use a recognizable test block in a loaded chunk. Run `save-all flush`, back up, change the block, restore, render and open the map. Delete the test server, recreate it with the retained world, and verify the PVC UID and original block.
4. With both games at zero replicas, connect to one hostname and verify its unique MOTD, login handshake and replica count. Leave the other at zero. Disconnect, wait for idle scale-down and repeat with the second hostname. Test both names over the MetalLB LAN VIP. Enable Tailscale as described above and repeat from a distinct peer. Enable and check playit separately. Disable both agents before the outage drill. Distinguish reaching online authentication from joining with a player account.
5. For a multi-node test, verify the control plane stays available and the game runs on a different worker. Check that replicas are healthy on separate nodes. Save a new marker and setting. Record the time, stop only the isolated worker and observe the events below. Confirm power-off independently. A `NotReady` status alone is insufficient. Only then, if manual recovery is needed, apply `node.kubernetes.io/out-of-service=nodeshutdown:NoExecute` to the failed node following the linked procedure. Never force a detach while the old writer can run. Record any manual recovery actions separately from automatic failover.
6. Confirm the game runs on the surviving node, reconnect through the **same** address and check the marker, setting and claim UID. Bring the worker back, remove the test taint once the node is healthy and verify replication recovers. If any check fails, keep the target offline, preserve logs and recovery points, and use the rollback steps above. Disable temporary tunnels and retire the test identity.

```bash
kubectl --context "$CTX" get nodes -o wide
kubectl --context "$CTX" -n "$NS_SERVERS" get sts,pods,pvc -o wide
kubectl --context "$CTX" -n longhorn-system get volumes.longhorn.io
kubectl --context "$CTX" -n "$NS_SERVERS" get events --sort-by=.lastTimestamp
```

For each run record the versions, command or action, expected and observed result, UTC timestamps for failure, detection, volume attachment, readiness and reconnection, and a link to any follow-up issue. Redact credentials, addresses and player information before sharing results in [#1058](https://github.com/smallmiro/minecraft-server-manager/issues/1058).
