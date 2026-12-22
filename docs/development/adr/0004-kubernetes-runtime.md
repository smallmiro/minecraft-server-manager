# ADR-0004 · Optional Kubernetes runtime

Accepted design for [#641](https://github.com/smallmiro/minecraft-server-manager/issues/641). Implementation and platform qualification are tracked separately. This extends [ADR-0001](0001-container-runtime-ports.md), [ADR-0002](0002-world-server-assignment.md) and [ADR-0003](0003-server-spec.md).

## Boundaries

An unset `MCCTL_RUNTIME` selects `docker-compose`. The composition root accepts an explicit `kubernetes` and rejects unknown values or incomplete configuration before opening local state. The operator supplies a prepared cluster, context, three distinct namespace names, StorageClass, claim sizes, external HTTPS management and console URLs, game hostnames and a stable router address. Install Longhorn and configure the MetalLB address pool separately. Each application has a separate identity.

| Location | Responsibility | Persistent state |
| --- | --- | --- |
| Administrator PC | CLI calls the external `MCCTL_API_URL` with `MCCTL_API_KEY` in `X-API-Key`. The browser uses the console URL. | No cluster SQLite or kubeconfig needed for management |
| `mc-console` | Console BFF uses the internal API, e.g. `http://mcctl-api.mc-control:5001`. No access to Kubernetes resources. | Separate RWO claim for `mcctl.db` with accounts, sessions and server grants. A one-shot initializer reads a mounted Secret and creates the first admin on an empty store. Fail closed on initialization errors. Never reset existing credentials on upgrade. |
| `mc-control` | Single API writer and independent router Deployments. Optional playit agent. | API alone mounts `mcctl-state` (RWO). Use Recreate for single-writer upgrades. |
| `mc-servers` | Internal Services, StatefulSets, Secrets, Jobs and server data | Stable per-world RWO claim containing the server data directory, including settings and dimensions |

Use actual namespace inputs in DNS, RoleBindings and `KUBE_NAMESPACE`. LAN via MetalLB, Tailscale and optional playit all terminate at the router Service on TCP 25565. Keep RCON internal. The router watches Services and StatefulSets, correlates `spec.serviceName` with the annotated Service and reads and updates only the scale subresource. [Router 1.57.4](https://github.com/itzg/mc-router/blob/v1.57.4/server/k8s.go) first attempts a full patch. Deliberately deny it and test the UpdateScale fallback. The API uses a separate Role in the server namespace for managed resources, Pods, logs and Jobs. Neither identity needs cluster-wide discovery of workloads. Keep untrusted workloads out of that namespace.

## Port and migration inventory

- CLI `commands/lifecycle.ts`, `logs.ts`, `rcon.ts`, `lib/prompts/server-select.ts` and the shared `docker/index.ts` helpers use synchronous status, existence, list, health, logs or stats. Keep host-only paths in Compose. Route external management through authenticated HTTP. Use asynchronous operations on the injected runtime port in API use cases. Replace direct Docker helpers in API server, config, player and snapshot handlers before enabling those capabilities.
- The CLI DI container opens audit, backup schedule and snapshot repositories today. In Kubernetes mode the API container owns those and player sessions. CLI console init/user and console `lib/db.ts` currently resolve host paths. Only the console owns cluster authentication data. No client falls back to PM2, Docker, server files or SQLite after a failed remote call.
- Only adapters talk to Kubernetes. Resolve name and ownership labels in the configured namespace. Map desired replicas zero to stopped, one without a ready Pod to starting, one ready to running. A confirmed missing object is absent (404). Authentication failure at the management boundary is 401/403. Kubernetes denial, transport failure or timeout raises `RuntimeUnavailableError` (503) with a distinct sanitized cause. Cancel upstream log reads on disconnect. Use the internal Service and a Secret reference for RCON.
- Publish capabilities through the API. Enforce unsupported operations server-side and explain disabled host features in both clients. Test both runtime contracts, Compose rendering and legacy import, lifecycle, log cancellation, audit and schedule writes, console login, backup and world preservation.

## Ownership and retries

The ServerSpec repository holds the canonical document and an opaque revision. Store the cluster document in a namespaced ConfigMap, use resourceVersion for compare-and-swap and keep credentials in Secret references. Derive stable DNS-safe names from server IDs and label every managed object with owner and server identity. Reject collisions and stale revisions (409). Reconcile claim, Secret, Service and StatefulSet idempotently from the saved revision. Retry incomplete writes without rotating credentials or overwriting the live replica count. Retain claims across scale-down and deletion, without workload owner references.

Enforce unique world and server assignment in the API writer. Acquire a durable operation lock before migration, restore or offline backup. Reject conflicting starts and duplicate Jobs. Withdraw routing and fence scaling by removing the stopped workload and waiting for Pod termination before touching the claim. A stale router update must fail. Stage and verify copies, preserve originals for rollback, and resume a failed operation by ID. Unlock and reconcile the workload and route only after the Job has stopped and the data is consistent. RWO alone does not serialize writers on one node.

## Development check

On a disposable context with namespace and impersonation privileges run `python3 e2e/kubernetes/smoke.py --context dev --storage-class local-path` from the repository root. The fixture creates three unique namespaces and requests their deletion on exit. It checks cross-namespace RBAC, a protocol login to a test backend, scale from zero and back, and claim retention. It uses no external game listener. The console and API are represented by identities and storage contracts. Full browser, CLI, arm64 images, Longhorn reattachment, both distributions and external game paths require [#1058](https://github.com/smallmiro/minecraft-server-manager/issues/1058).
