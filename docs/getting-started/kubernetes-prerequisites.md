# Kubernetes prerequisites for k3s and MicroK8s

Use this path if you want to run Minecraft Java servers on an existing Kubernetes (K8s) cluster. You can start with either **k3s** or **MicroK8s**. For a single Docker host, follow [Quick Start](quickstart.md) or [Windows setup](windows.md).

!!! note "Requires mcctl 3.6.0 or later (preview)"
    The Kubernetes runtime ships with mcctl **3.6.0**. Build the API and console images from the release tag that matches your CLI, such as [`v3.6.0`](https://github.com/smallmiro/minecraft-server-manager/tree/v3.6.0). For step-by-step k3s commands, see [Kubernetes (k3s)](../usage/server-management.md#kubernetes-k3s). The Windows installer sets up Docker Compose. Cluster installation and node enrollment are operator tasks.

## How requests reach a world

![The browser reaches mcctl-api through mcctl-console. Players reach the game server through mc-router.](../assets/images/kubernetes-architecture.png)

**Management.** The browser opens the console in `mc-console`. The console calls the API in `mc-control`. The administrator's CLI calls that same API directly. The dashed arrow represents the API managing the game workload through Kubernetes.

**Play.** Players connect to `mc-router` in `mc-control` on TCP 25565. The hostname selects a server in `mc-servers`. Its Pod can stop when idle and start on demand. The world stays on a Longhorn volume. Backup, restore and map Jobs run in that same namespace.

## 1. Choose a distribution

A single node can test installation. For a worker outage test, keep the control plane and router available, use separate nodes for the two storage replicas and leave enough capacity to run the game on the surviving node. Two machines do not guarantee control-plane availability.

| | k3s | MicroK8s |
|---|---|---|
| Start here | [Host requirements](https://docs.k3s.io/installation/requirements) and [install and join nodes](https://docs.k3s.io/quick-start) | [Install the snap](https://canonical.com/microk8s/docs/getting-started) and [join nodes](https://canonical.com/microk8s/docs/clustering) |
| On the control node | Check `sudo k3s kubectl get nodes`. When using MetalLB, [disable ServiceLB](https://docs.k3s.io/networking/networking-services) on all k3s servers with `--disable=servicelb`. | Check `sudo microk8s status --wait-ready` and `sudo microk8s kubectl get nodes`. Verify DNS and RBAC. Enable missing add-ons with `sudo microk8s enable dns` and `sudo microk8s enable rbac`. |
| Storage setup | Verify mount propagation and iSCSI on every eligible node. | Check the kubelet root before installing Longhorn. The tested snap used `csi.kubeletRootDir=/var/snap/microk8s/common/var/lib/kubelet`. |

Changing authorization or replacing a load balancer affects other workloads. Check existing access and Services first. In the MicroK8s test, `AlwaysAllow` let the router modify a whole StatefulSet. [Enable RBAC](https://canonical.com/microk8s/docs/services-and-ports) and wait for the cluster to recover before installing mcctl.

**Sizing example.** Each of the two [test nodes](https://github.com/smallmiro/minecraft-server-manager/issues/1058) used Ubuntu 24.04 amd64, 4 vCPUs, 8 GiB RAM and a 70 GiB virtual disk. Size your own nodes for concurrent games, storage replicas and temporary restore copies. Other Kubernetes distributions have not been verified.

## 2. Prepare storage and the game address

- Install [Longhorn](https://longhorn.io/docs/1.13.1/deploy/install/) with working iSCSI and NFS clients on every eligible node. On Ubuntu check `open-iscsi`, `nfs-common` and the `iscsid` service. Confirm a disposable read-write-once (RWO) volume mounts and a read-write-many (RWX) volume can be shared across nodes.
- The chart requests 2 GiB for API state, 1 GiB for console authentication, 10 GiB per world and a shared 20 GiB for archives and maps by default. Check actual replica placement and available disk space. Keep untrusted workloads out of `mc-servers` because the API can create Jobs and StatefulSets there.
- Configure [MetalLB in L2 mode](https://metallb.io/configuration/) with an `IPAddressPool` outside DHCP and an `L2Advertisement` for that pool. Reserve one free address from it. Point `survival.games.example.org` and `creative.games.example.org` at that address using your own domain. Allow TCP 25565 from the intended clients. Keep RCON private.

## 3. Check the administrator PC

Use a Linux or WSL Bash shell with a kubeconfig for the target cluster. You need kubectl, Helm 3.18+ or 4, Python 3 with PyYAML, Git, Node.js 22, pnpm 9 and Docker Buildx for the images. You need permission to install namespaced resources and impersonate the service accounts during verification.

```bash
kubectl config get-contexts
export CTX=lab  # Replace with the target context.
kubectl --context "$CTX" get nodes -o wide
kubectl --context "$CTX" -n kube-system get pods
kubectl --context "$CTX" get storageclass longhorn
kubectl --context "$CTX" -n longhorn-system get nodes.longhorn.io
kubectl --context "$CTX" -n metallb-system get ipaddresspools,l2advertisements
helm version --short
python3 -c 'import yaml'
docker buildx version
```

Proceed when nodes are Ready, the network and DNS Pods are healthy, Longhorn can schedule replicas, and the address pool and advertisement match. The examples use the default infrastructure namespaces. Adjust them for your cluster.

[Next — Install and manage mcctl on Kubernetes](kubernetes.md)
