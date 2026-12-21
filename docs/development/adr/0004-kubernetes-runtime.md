# ADR-0004 Optional Kubernetes runtime

**Decision for [#641](https://github.com/smallmiro/minecraft-server-manager/issues/641) · [#1050](https://github.com/smallmiro/minecraft-server-manager/issues/1050)**

This record sets the contract for implementation. The development fixture exercises routing, authorization and storage. Distribution support depends on the separate hardware tests in [#1058](https://github.com/smallmiro/minecraft-server-manager/issues/1058).

## Request and data boundaries

Docker Compose remains the default. The composition roots select Kubernetes explicitly with `MCCTL_RUNTIME=kubernetes`. Reject unknown modes, missing credentials or invalid addresses and namespaces before any local write. An unavailable API must never cause a switch to local SQLite, Docker or PM2.

Operators prepare the cluster, nodes, Longhorn and LAN address pool. Deployment inputs include the kubeconfig context, three distinct namespace names, image references, RWO StorageClass and sizes, Secret references, external API and console origins, game hostnames and router address. Use the same package for k3s and MicroK8s. The names below are examples.

| Location | Requests | State and credentials |
|---|---|---|
| Administrator PC | CLI → external `MCCTL_API_URL` over authenticated HTTPS. Browser → external console origin. | CLI uses `MCCTL_API_KEY`. Keep credentials out of command output, URLs and browser code. Neither client needs a cluster filesystem. |
| `mc-console` | The console Deployment serves the browser. Its BFF calls `MCCTL_API_URL=http://mcctl-api.mc-control:5001` using the configured control namespace. | An independent RWO claim holds the console SQLite database for accounts, sessions and per-server permissions. Seed the first admin from a Secret on empty storage only. Reuse state and the auth secret across Pod replacement and upgrades. Fail initialization visibly without logging credentials. |
| `mc-control` | Separate Deployments and Services for mcctl-api and mc-router. Optional playit-agent targets `mc-router:25565`. | Only one API writer mounts `mcctl-state` (RWO) for management SQLite, operations and server definitions. Avoid overlapping writers on rollout. |
| `mc-servers` | Internal Service, StatefulSet, Secret and data PVC per assigned server. Jobs run alongside their target PVC. | Keep RCON private. The API reads `RCON_PASSWORD` from the server Secret. The console and external CLI use only management endpoints. |

LAN via a MetalLB fixed IP, Tailscale TCP ingress and optional playit.gg must all preserve the Minecraft login hostname and reach the same router Service on TCP 25565. Distinguish configured access paths from administrative capabilities. An absent optional agent is a normal configuration.

## Ports and migration inventory

Continue [ADR-0001](0001-container-runtime-ports.md) at the API composition root. Use cases call injected ports. Adapters alone use Kubernetes I/O. Scope every read, write, log stream and Job to `MCCTL_SERVER_NAMESPACE`, independent of the API Pod's namespace. Validate ownership before mutation.

| Existing path under `platform/services/` | Kubernetes decision |
|---|---|
| `cli/src/commands/lifecycle.ts` and `lib/prompts/server-select.ts` call synchronous `getStatus` and `list`. `commands/logs.ts` checks `exists`, `commands/rcon.ts` checks `getStatus`. | Delegate to the authenticated API before local selection or inspection. Retain the standalone Compose CLI. |
| `shared/src/docker/index.ts` wraps those methods plus synchronous health, logs, stats and uptime. Compose exposes Docker health, container IDs, router labels, CLI stdout/stderr and the paused state. | Use asynchronous `IContainerRuntimePort` status, state listing and cancellable Pod logs. Use `IServerConsolePort` for RCON via the internal Service. Leave unavailable metrics empty. Keep Compose project operations in `ShellExecutor`. |
| `cli/src/infrastructure/di/container.ts` and `mcctl-api/src/plugins/container.ts` open audit, player, backup schedule and configuration snapshot databases. | API owns writes, including schedules. A failed request terminates with an error. Never open the corresponding CLI repository. |
| CLI `commands/console/{init,user}.ts` opens a local console DB. Console `src/lib/db.ts` and `platform-env.ts` resolve SQLite and host settings. | Bootstrap inside the console namespace. Use persistent console storage and deployment settings. Reject unsupported local user commands. |
| CLI `config.env` and Compose files, API `src/routes/servers/files.ts`, host paths for maps, backups and world statistics | Use ServerSpec and Jobs for supported actions. Gate host file editing, local ops files, statistics, avahi/sudo and PM2. |

Expose runtime identity, feature availability and reasons through the API. The CLI and BFF must honor the same contract and the API must enforce it. Enable lifecycle, logs, RCON, spec changes, assignment, backup/restore and BlueMap individually as their adapters and tests land. Host-only actions stay disabled in Kubernetes.

### Observation and lifecycle

| Observation | Contract |
|---|---|
| No owned workload on a successful read | `not_found`. A missing Pod alone is insufficient. |
| Replicas 0 | `exited`, health `none`. Wait for terminating Pods before volume work. |
| Replicas 1, Pod pending or unready | Starting, distinct from a healthy running server. |
| Pod Ready or failed | `running` / `healthy` or `dead` / `unhealthy` respectively. |
| Denied Kubernetes access, transport failure or timeout | `RuntimeUnavailableError` (HTTP 503), including `RuntimeQueryTimeoutError` for deadlines. Preserve a sanitized cause. Distinguish management authentication failure (401/403) and write conflicts (409). |

Start and stop request one and zero replicas. Restart a running Pod by replacing it under its controller. A configuration refresh preserves stopped state and honors `ifNotRunning`. Guard updates with the observed `resourceVersion`. Failed actions keep the port's `success: false` result. Never interpret a failed query as permission to create or delete.

## Ownership, retries and exclusive jobs

1. Persist [ServerSpec](0003-server-spec.md) on the API volume. Check `expectedRevision` against the loaded revision before writing. Serialize conflicting writes. Retain enough desired state to retry a partial create, update or delete. Resume only when ownership and revision match.
2. Derive `mc-<name>` from a validated server name for the StatefulSet, Service and Secret. Set `io.mcctl.role=server` and `io.mcctl.server=<name>` on managed resources including the Pod. Set `spec.serviceName` to that Service, name the game port `minecraft` and annotate the Service with `mc-router.itzg.me/externalServerName`. On reapply omit replica changes to preserve router decisions.
3. Enforce [one server per world](0002-world-server-assignment.md) through `IWorldAssignmentPort`. Compose retains shared `universe` storage. Kubernetes uses `world.storage=data` and a standalone RWO claim mounted at `/data` with `MCCTL_STORAGE_CLASS`. Use stable world identity (e.g. `mc-world-<digest>`, `io.mcctl.role=world` and world metadata) independent of server name. Preserve the claim on scale-down, deletion and reassignment. Never attach an ambiguous claim, infer ownership by server name alone or cascade-delete it with the workload.
4. RWO permits multiple Pods on the same node. Persist a lock for the server and world before migration, restore or exclusive work. Block API starts and competing Jobs. Fence router wakeups by withdrawing the scale target, e.g. remove the owned StatefulSet while retaining ServerSpec and the PVC. Wait for all consumers to exit. A route annotation alone cannot fence an in-flight scale request.
5. Run a bounded, idempotent Job from a staged copy. Verify output before committing assignment or publishing artifacts. Preserve the source and restore point on failure. On interruption reconcile the existing Job and lock before retrying. Restore the controller and routing only after the volume is safe. Preserve the intended run state, then release the lock.

## Development checks

Run from the repository root with Python 3 and kubectl against a disposable cluster with a default RWO StorageClass and permission to create namespaces, impersonate test accounts and port-forward.

```bash
python3 e2e/k8s/smoke.py --context kind-mc641
```

The script creates three randomly suffixed namespaces and requests their deletion on exit. It exercises separate control ServiceAccounts with [RoleBindings in the server namespace](https://kubernetes.io/docs/concepts/security/service-accounts/#cross-namespace-access-using-a-serviceaccount). The API manages workloads, Secrets, Jobs and claims without PVC deletion. The console has no server role.

[mc-router 1.57.4](https://github.com/itzg/mc-router/blob/v1.57.4/server/k8s.go) watches Services and StatefulSets with `IN_KUBE_CLUSTER=true` and `KUBE_NAMESPACE` set to the server namespace. The router gets only list/watch plus get/update on `statefulsets/scale`. Expect a warning about a denied full patch before its UpdateScale fallback. Two login packets for `demo.test` each cause 0 → 1 → 0. A Python TCP backend increments the same PVC marker across Pods. Deleting the StatefulSet leaves the claim bound. Console and API storage and addresses are fixture inputs only.

Keep shared runtime contract tests, Compose rendering/import and world retention, standalone CLI E2E and API/console regression tests. Add Kubernetes tests for denied access, timeouts, namespace isolation, retries, conflicting revisions and concurrent wakeups. Test bootstrap, upgrades, actual Jobs and CLI/browser paths against the deployment package. Reserve k3s then MicroK8s with Longhorn, arm64 images, game ingress, node loss, reconnection and world recovery evidence for #1058.
