# k3s에서 mcctl 실행하기

!!! info "mcctl 3.6.0 이상 필요"
    Kubernetes 런타임은 mcctl **3.6.0**부터 사용할 수 있습니다. 이전 버전은 Docker Compose만 관리합니다. k3s와 MicroK8s에서 실증했습니다. 이 가이드에서는 k3s를 사용합니다. 기본 런타임은 Docker Compose입니다.

Kubernetes에서는 관리 API가 클러스터 안에서 실행되고 모든 `mcctl` 명령이 이 API를 거칩니다. mc-router는 Deployment로 실행되고, 각 Minecraft 서버는 복제본이 0과 1 사이에서 조정되는 StatefulSet이며, 각 월드는 Longhorn 볼륨에 남습니다. 구조와 노드 사양은 [k3s와 MicroK8s 설치 전 준비](../getting-started/kubernetes-prerequisites.ko.md)를 참고하세요.

## 1. k3s 클러스터 구성 {#k3s-cluster-setup}

실증에는 Ubuntu 24.04 amd64 노드에서 k3s v1.37.4+k3s1, Longhorn 1.13.1(복제본 2개), MetalLB 0.16.2(L2 모드)를 사용했습니다. mcctl을 시험해 보는 데는 노드 한 대면 충분합니다. 워커 장애 시험에는 노드가 두 대 이상 필요합니다.

**모든 노드.** 노드마다 고유한 호스트명을 지정한 뒤 Longhorn에 필요한 iSCSI와 NFS 클라이언트를 설치합니다.

```bash
sudo apt-get update
sudo apt-get install -y open-iscsi nfs-common
sudo systemctl enable --now iscsid
```

**첫 번째 노드(서버).** 게임 주소는 MetalLB가 제공하므로 내장 ServiceLB를 빼고 k3s를 설치합니다. 관리자 PC가 DNS 이름으로 이 노드에 접속한다면 `--tls-san <dns-name>`을 추가하세요. 마지막 명령은 조인 토큰을 출력합니다.

```bash
curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION=v1.37.4+k3s1 sh -s - server --disable=servicelb
sudo k3s kubectl get nodes
sudo cat /var/lib/rancher/k3s/server/node-token
```

**나머지 노드(에이전트).** 서버 주소와 토큰으로 클러스터에 참여시킵니다.

```bash
curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION=v1.37.4+k3s1 \
  K3S_URL=https://192.0.2.10:6443 K3S_TOKEN='<node-token>' sh -
```

서버에서 `sudo k3s kubectl get nodes -o wide`를 실행해 모든 노드가 `Ready`가 될 때까지 기다립니다.

**관리자 PC.** kubectl, Helm 3.18 이상 또는 4, PyYAML을 설치한 Python 3, Node.js 22, curl을 갖춘 Linux 또는 WSL Bash 셸을 사용합니다. 서버의 kubeconfig는 root만 읽을 수 있으므로 임시 파일을 거쳐 복사합니다. 서버 노드에서 실행합니다.

```bash
sudo install -m 600 -o "$USER" /etc/rancher/k3s/k3s.yaml ~/k3s.yaml
```

관리자 PC에서는 `user@192.0.2.10`을 사용하는 계정과 서버 주소로 바꿔 실행합니다.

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

k3s는 자체 kubeconfig의 인증서를 갱신합니다. kubectl에서 인증서가 만료됐다고 나오면 파일을 다시 복사하세요.

**스토리지와 게임 주소.** 관리자 PC에서 Longhorn과 MetalLB를 설치합니다. Longhorn 복제본 수는 스토리지 노드 수에 맞추되 최대 3개로 지정합니다(단일 노드는 `1`). MetalLB에는 DHCP 범위 밖의 빈 주소 범위를 주고 그중 하나를 mc-router용으로 예약합니다.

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

`*.games.example.org` 같은 와일드카드 DNS 레코드나 서버별 레코드가 예약한 주소(여기서는 `192.0.2.12`)를 가리키게 하고 플레이어의 TCP 25565 접속을 허용합니다. 그런 다음 [관리자 PC 점검](../getting-started/kubernetes-prerequisites.ko.md#3-관리자-pc-점검)의 검사를 실행합니다. 모든 노드가 Ready이고, Longhorn이 복제본을 배치할 수 있고, MetalLB 주소 풀과 광고 설정이 일치하면 다음 단계로 진행합니다.

## 2. mcctl 설치와 연결 {#k3s-install-mcctl}

mcctl 3.6.2부터는 릴리스마다 API·콘솔 이미지(amd64, arm64)와 Helm 차트를 GitHub Container Registry에 발행하므로 레포를 받거나 빌드할 필요가 없습니다. CLI는 npm에서 설치하고, 같은 버전의 설치 스크립트 세 개를 내려받습니다. 차트는 자기 버전의 이미지를 고정하므로 CLI와 차트의 버전을 맞추세요.

```bash
export MCCTL_VERSION=3.6.2 MCCTL_DIR="$HOME/mcctl-k8s" CHART=oci://ghcr.io/smallmiro/charts/mcctl
npm install -g "@minecraft-docker/mcctl@$MCCTL_VERSION"
mcctl --version
install -d "$MCCTL_DIR" && cd "$MCCTL_DIR"
for f in install.py check_access.py stage.py; do
  curl -fsSLO "https://raw.githubusercontent.com/smallmiro/minecraft-server-manager/v$MCCTL_VERSION/deploy/kubernetes/$f"
done
```

노드는 인증 없이 `ghcr.io/smallmiro/mcctl/api`와 `ghcr.io/smallmiro/mcctl/console`을 받습니다. 사설 레지스트리나 오프라인 클러스터라면 릴리스 태그에서 `deploy/kubernetes/images/build.sh`로 이미지를 빌드해 레지스트리에 푸시하고 `site.yaml`에 `images.api`와 `images.console`을 지정하세요. mcctl 3.6.0과 3.6.1은 이미지와 차트를 발행하지 않았습니다. 이 버전은 릴리스 태그를 받아 이미지를 빌드하고 `deploy/kubernetes`에서 `install.py`를 실행해야 합니다.

인증 정보와 네임스페이스를 만듭니다. 각 파일은 끝에 줄바꿈이 없는 한 줄이어야 합니다. 콘솔 비밀번호는 8~128자이며 대문자, 소문자, 숫자를 포함해야 합니다. auth secret은 업그레이드해도 바꾸지 말고 유지하세요.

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

사이트 값을 작성하고 차트를 설치합니다. `router.address`는 예약한 MetalLB 주소이고 `router.domain`은 그 주소를 가리키게 한 DNS 영역입니다. 첫 번째 `install.py` 실행은 사전 점검이며 `--apply`를 붙이면 설치합니다. `check_access.py`는 `Namespace RBAC checks passed`를 출력하며 끝나야 합니다.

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

관리 서비스는 비공개(ClusterIP)입니다. 터미널을 따로 열어 `KUBECONFIG`와 `CTX`를 설정한 뒤 포트 포워딩을 하나씩 실행합니다.

```bash
kubectl --context "$CTX" -n mc-control port-forward svc/mcctl-api 5001:5001
```

```bash
kubectl --context "$CTX" -n mc-console port-forward svc/mcctl-console 5000:5000
```

처음 셸로 돌아와 mcctl이 클러스터를 가리키게 합니다.

```bash
export MCCTL_RUNTIME=kubernetes
export MCCTL_API_URL=http://127.0.0.1:5001
export MCCTL_API_KEY="$(cat "$KEYDIR/api-key")"
mcctl capabilities
```

`mcctl capabilities`는 `Runtime: kubernetes`, 지원 기능, 게임 도메인, 라우터 주소를 출력합니다. `http://127.0.0.1:5000/login`에서 관리자 이메일과 비밀번호로 콘솔에 로그인합니다.

| 변수 | 값 |
|------|----|
| `MCCTL_RUNTIME` | `kubernetes`이면 모든 명령을 관리 API로 보냅니다. 로컬 Compose 설치를 다시 관리하려면 설정을 해제하거나 `docker-compose`로 지정합니다. |
| `MCCTL_API_URL` | API origin입니다. HTTPS를 사용하며, 평문 HTTP는 포트 포워딩 같은 루프백에서만 허용합니다. 인증 정보, 쿼리, 프래그먼트는 넣을 수 없습니다. |
| `MCCTL_API_KEY` | Secret `mcctl-api`의 `api-key` 값입니다. |

클러스터를 대상으로 `mcctl`을 실행하는 셸마다 이 세 변수를 설정하세요. 포트 포워딩 대신 외부 HTTPS로 접속하려면 [배포 설정과 권한 검사](../getting-started/kubernetes.ko.md#3-배포-설정과-권한-검사)를 참고하세요.

## 3. k3s에서 서버 시작과 중지 {#k3s-start-stop}

먼저 Minecraft EULA를 확인하고 동의하세요. 명령은 Compose와 같지만 각 명령은 API를 통해 서버 하나에만 적용됩니다.

```bash
mcctl create survival --type VANILLA --version 1.21.1 --memory 2G --no-start
mcctl start survival
mcctl status survival
mcctl logs survival --lines 50
mcctl exec survival list
mcctl restart survival
mcctl stop survival
```

`mcctl stop`은 `mc-survival` StatefulSet의 복제본을 0으로 줄이고 월드 PVC는 `Bound` 상태로 유지합니다. 플레이어는 `survival.games.example.org:25565`로 접속합니다. mc-router는 접속이 들어오면 서버를 시작하고, 플레이어 없이 `router.idleAfter`(기본값 `10m`)가 지나면 다시 0으로 줄입니다. 값을 바꾸려면 `site.yaml`을 수정하고 `install.py --apply`를 다시 실행합니다. 장애가 난 노드가 복구되는 데 걸리는 시간보다 길게 설정하세요. 웹 콘솔에서도 같은 방식으로 서버를 시작, 중지, 재시작합니다.

| Docker Compose | k3s |
|----------------|-----|
| `mcctl up` / `mcctl down` | 지원하지 않습니다. 차트가 mc-router, API, 콘솔을 계속 실행합니다. 클러스터를 종료하려면 [업그레이드와 복구](../getting-started/kubernetes.ko.md#업그레이드와-복구)를 따르세요. |
| `mcctl start --all` / `mcctl stop --all` | 지원하지 않습니다. 명령마다 서버 하나를 지정합니다. |
| `mcctl router restart` | `kubectl --context "$CTX" -n mc-control rollout restart deploy/mc-router` |
| `mcctl console service restart` | `kubectl --context "$CTX" -n mc-console rollout restart deploy/mcctl-console` (API는 `mc-control`의 `deploy/mcctl-api`) |
| `mcctl console init` / `mcctl console user` | 지원하지 않습니다. 첫 계정은 관리자 Secret으로 만들고 사용자는 웹 콘솔에서 관리합니다. |

지원하지 않는 명령은 로컬 호스트로 대신 실행하지 않고 `Unsupported Kubernetes operation` 오류로 실패합니다. 클러스터가 지원하는 기능은 `mcctl capabilities`로 확인합니다. 월드 이전, 백업, 지도, 터널, 업그레이드는 [Kubernetes 클러스터에 mcctl 설치 및 관리](../getting-started/kubernetes.ko.md)에서 다룹니다.

Docker 호스트 한 대에서 운영한다면 [시작과 중지](server-management.ko.md)를 참고하세요.
