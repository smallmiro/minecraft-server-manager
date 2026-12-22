# 서버 시작 및 중지 가이드

mcctl로 관리하는 Minecraft 서버의 시작, 중지, 재시작 방법을 종합적으로 정리한 가이드입니다.

## 개요

서버 수명주기를 관리하는 여러 가지 방법이 있습니다:

| 방법 | 범위 | 적합한 용도 |
|------|------|-------------|
| [mcctl CLI](#mcctl-cli-명령어) | 개별 서버 또는 전체 서버 | 일상적인 관리 |
| [Docker Compose](#docker-compose-직접-사용) | 전체 인프라 또는 개별 컨테이너 | 고급 사용자 |
| [Web Console](#web-console) | 브라우저를 통한 개별 서버 관리 | 시각적 관리 |
| [PM2](#pm2-서비스-관리) | Management Console 서비스 | 콘솔 수명주기 |
| [Auto-Scale](#auto-scale-mc-router) | 플레이어 활동에 따른 자동 시작/중지 | 자동 운영 |
| [Kubernetes (k3s)](#kubernetes-k3s) | k3s 클러스터의 서버 (mcctl 3.6.0 이상) | 멀티 노드 홈랩 |

---

## mcctl CLI 명령어

### 전체 인프라 시작

mc-router와 모든 Minecraft 서버를 시작합니다:

```bash
mcctl up
```

`docker compose up -d`와 동일합니다. mc-router와 등록된 모든 서버를 포함한 전체 플랫폼을 시작합니다.

### 전체 인프라 중지

모든 서버와 mc-router를 중지합니다:

```bash
mcctl down
```

모든 mc-* 컨테이너를 중지하고 `docker compose down`을 실행하며, 이때 컨테이너가 제거됩니다. `minecraft-net` 네트워크는 남습니다.

### 개별 서버 시작

```bash
# 특정 서버 시작
mcctl start myserver

# 모든 Minecraft 서버 시작 (mc-router 제외)
mcctl start --all
```

| 옵션 | 단축 | 설명 |
|------|------|------|
| `--all` | `-a` | 모든 Minecraft 서버 시작 (라우터 제외) |

### 개별 서버 중지

```bash
# 특정 서버 중지
mcctl stop myserver

# 모든 Minecraft 서버 중지 (mc-router 제외)
mcctl stop --all
```

| 옵션 | 단축 | 설명 |
|------|------|------|
| `--all` | `-a` | 모든 Minecraft 서버 중지 (라우터 제외) |

### 서버 재시작

서버를 재시작하려면 (예: 설정 변경 후):

```bash
mcctl stop myserver && mcctl start myserver
```

서버가 실행 중이 아니면 `mcctl stop`이 종료 코드 2로 끝나 `&&` 뒤의 시작이 실행되지 않습니다. 이때는 `mcctl start myserver`만 실행합니다. `BACKUP_AUTO_ON_STOP=true`이면 `mcctl stop`을 실행할 때마다 월드도 백업합니다.

!!! tip "재시작이 필요한 경우"
    다음 변경 후에는 서버를 재시작해야 합니다:

    - `config.env` 설정 변경
    - `server.properties` 수정
    - 모드/플러그인 추가 또는 제거
    - 메모리 할당량 변경

### mc-router 독립 관리

```bash
mcctl router start     # mc-router만 시작
mcctl router stop      # mc-router만 중지
mcctl router restart   # mc-router 재시작
```

플레이어가 호스트네임 라우팅으로 서버에 접속하려면 mc-router가 실행 중이어야 합니다.

---

## Docker Compose 직접 사용

Docker Compose 명령어를 직접 사용하려는 고급 사용자를 위한 방법입니다. 모든 명령어는 플랫폼 루트 디렉토리(기본값: `~/minecraft-servers`)에서 실행해야 합니다.

### 전체 시작

```bash
cd ~/minecraft-servers
docker compose up -d
```

### 전체 중지

```bash
cd ~/minecraft-servers
docker compose down
```

### 개별 컨테이너 시작/중지

```bash
# 특정 서버 컨테이너 시작
docker compose up -d mc-myserver

# 특정 서버 컨테이너 중지
docker compose stop mc-myserver

# 특정 컨테이너 재시작
docker compose restart mc-myserver
```

### 컨테이너 상태 확인

```bash
docker compose ps
```

!!! note "mcctl CLI 사용 권장"
    Docker Compose 명령어도 동작하지만, `mcctl` 명령어는 mDNS 등록이나 compose 파일 관리 등 추가 작업도 처리합니다. Docker Compose 직접 사용은 문제 해결이나 고급 시나리오에서만 권장합니다.

---

## Web Console

Management Console은 `http://localhost:5000`에서 브라우저 기반 서버 관리 인터페이스를 제공합니다.

### 사전 요구사항

Management Console이 설치되고 실행 중이어야 합니다:

```bash
mcctl console init       # 최초 설정
mcctl console service start --console   # mcctl-api와 콘솔 시작
```

### Web UI를 통한 서버 제어

**대시보드**에서 각 서버 행의 빠른 액션 버튼을 사용합니다:

| 버튼 | 동작 | 사용 가능 시점 |
|------|------|----------------|
| 시작 (Start) | 서버 시작 | 서버가 중지된 상태 |
| 콘솔 (Console) | 서버 콘솔 페이지 열기 | 서버가 실행 중 |
| 중지 (Stop) | 정상 종료 (먼저 확인) | 서버가 실행 중 |
| 재시작 (Restart) | 중지 후 시작 (먼저 확인) | 서버가 실행 중 |

### 서버 상세 페이지

서버 카드를 클릭하면 상세 제어에 접근할 수 있습니다:

1. 서버 제어 섹션의 **시작/중지/재시작** 버튼
2. **콘솔 패널** - `stop`을 포함한 RCON 명령어 실행
3. **실시간 상태** - SSE 기반 실시간 상태 업데이트 (폴링 없음)

### REST API

프로그래밍 방식 제어를 위한 API 엔드포인트:

```bash
# 서버 시작
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/start

# 서버 중지
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/stop

# 서버 재시작
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/restart
```

인증 세부사항은 [API 참조](../api/index.ko.md)를 확인하세요.

---

## PM2 서비스 관리

PM2는 Minecraft 서버가 아닌 Management Console 서비스(mcctl-api, mcctl-console)를 관리합니다.

### 콘솔 서비스 명령어

```bash
# Management Console 서비스 시작
mcctl console service start

# Management Console 서비스 중지
mcctl console service stop

# Management Console 서비스 재시작
mcctl console service restart

# 서비스 상태 확인
mcctl console service status
```

mcctl-api와 콘솔이 모두 설치되어 있으면 `--api`나 `--console` 없이 실행한 `start`, `stop`, `restart`는 대상 서비스를 묻고, 터미널이 없으면 실패합니다. 스크립트에서는 `--console`(mcctl-api와 콘솔, `stop`은 콘솔만) 또는 `--api`(mcctl-api만, `stop`은 두 서비스 모두)를 줍니다.

### PM2 직접 명령어

```bash
# 관리 중인 모든 프로세스 확인
pm2 list

# 로그 확인
pm2 logs mcctl-api
pm2 logs mcctl-console

# 서비스 재시작
pm2 restart mcctl-api
pm2 restart mcctl-console
```

!!! warning "PM2와 Minecraft 서버의 차이"
    PM2는 **Management Console** (API + Web UI)을 관리하며, Minecraft 서버를 관리하지 않습니다. Minecraft 서버는 Docker 컨테이너로 관리됩니다.

---

## Auto-Scale (mc-router)

mc-router는 플레이어 활동에 따라 서버를 자동으로 시작/중지하는 기능을 지원합니다. 리소스 최적화를 위한 권장 방법입니다.

### 동작 원리

1. **Auto-Scale Up**: 플레이어가 대기 중인 서버의 호스트네임에 접속하면, mc-router가 자동으로 Docker 컨테이너를 시작합니다
2. **Auto-Scale Down**: 설정된 유휴 시간 동안 플레이어가 없으면, mc-router가 컨테이너를 중지합니다

```
플레이어 접속 → mc-router 감지 → Docker 컨테이너 시작 → 플레이어 입장
                                                            ↓
                                                    10분간 플레이어 없음
                                                            ↓
                                                mc-router 컨테이너 중지
```

### 설정

오토스케일 설정은 `<root>/docker-compose.yml`에 있는 `router` 서비스의 `environment:`에 있습니다:

```yaml
  router:
    environment:
      AUTO_SCALE_UP: "true"            # 플레이어가 접속하면 중지된 서버 시작
      AUTO_SCALE_DOWN: "true"          # 유휴 서버 중지
      AUTO_SCALE_DOWN_AFTER: "10m"     # 중지까지의 유휴 시간 (1m, 5m, 10m, 30m, 1h)
      DOCKER_TIMEOUT: "120s"           # 컨테이너 시작 타임아웃 (Go time.Duration: 120s, 2m)
      AUTO_SCALE_ASLEEP_MOTD: "§e§lServer is sleeping§r\n§7Connect to wake up!"   # 중지된 서버의 MOTD
```

변경 사항은 `mcctl router start`로 적용합니다(`docker compose up -d router`가 컨테이너를 다시 만듭니다). `mcctl router restart`는 이전 값을 그대로 유지합니다. `mcctl upgrade`는 router의 이미지 태그만 바꾸고 없는 키(`group_add`, `logging`, `io.mcctl.role` 레이블, PROXY 환경 변수)만 추가하며 기존 값은 바꾸지 않으므로 이 편집 내용은 업그레이드 후에도 남습니다.

!!! note "새 이미지와 중지된 서버"
    mc-router는 대기 중인 서버의 기존 컨테이너를 시작하므로, `mcctl update`가 새 이미지를 pull한 뒤에도 중지된 서버는 컨테이너를 다시 만들 때까지 이전 이미지로 깨어납니다. `mcctl update`가 이 작업을 제안하며([`mcctl update`](../cli/commands.ko.md#mcctl-update) 참조), 직접 하려면 플랫폼 디렉토리에서 `docker compose up --no-start --no-deps mc-<server>`를 실행합니다.

### 플레이어 경험

Auto-Scale이 활성화된 경우:

- **대기 중인 서버**: 플레이어에게 커스텀 MOTD가 표시되고 재시도를 요청합니다
- **시작 중인 서버**: 컨테이너가 시작되는 동안 잠시 대기합니다 (보통 30~120초)
- **실행 중인 서버**: 수동으로 시작한 서버와 동일한 정상 게임플레이

!!! tip "접속 시 자동 시작"
    Auto-Scale이 활성화되면 수동으로 서버를 시작할 필요가 없습니다. 플레이어가 접속하면 서버가 자동으로 시작됩니다.

---

## Kubernetes (k3s) {#kubernetes-k3s}

!!! info "mcctl 3.6.0 이상 필요"
    Kubernetes 런타임은 mcctl **3.6.0**부터 사용할 수 있습니다. 이전 버전은 Docker Compose만 관리합니다. 이 런타임은 미리보기이며 k3s와 MicroK8s에서 실증했습니다. 이 절에서는 k3s를 사용합니다. 기본 런타임은 Docker Compose입니다.

Kubernetes에서는 관리 API가 클러스터 안에서 실행되고 모든 `mcctl` 명령이 이 API를 거칩니다. mc-router는 Deployment로 실행되고, 각 Minecraft 서버는 복제본이 0과 1 사이에서 조정되는 StatefulSet이며, 각 월드는 Longhorn 볼륨에 남습니다. 구조와 노드 사양은 [k3s와 MicroK8s 설치 전 준비](../getting-started/kubernetes-prerequisites.ko.md)를 참고하세요.

### 1. k3s 클러스터 구성 {#k3s-cluster-setup}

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

**관리자 PC.** kubectl, Helm 3.18 이상 또는 4, PyYAML을 설치한 Python 3, Node.js 22, Docker Buildx를 갖춘 Linux 또는 WSL Bash 셸을 사용합니다. 서버의 kubeconfig는 root만 읽을 수 있으므로 임시 파일을 거쳐 복사합니다. 서버 노드에서 실행합니다.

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

### 2. mcctl 설치와 연결 {#k3s-install-mcctl}

CLI와 이미지에는 같은 mcctl 버전을 사용합니다. 릴리스 태그에서 API와 콘솔 이미지를 빌드해 노드가 읽을 수 있는 레지스트리에 푸시하고, CLI는 npm에서 설치합니다.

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

arm64 노드라면 빌드 전에 `export PLATFORM=linux/arm64`를 실행합니다. 레지스트리가 없으면 푸시를 건너뛰고 `docker save -o mcctl-images.tar "$PREFIX/api:$TAG" "$PREFIX/console:$TAG"`를 실행한 뒤, 파일을 모든 노드에 복사해 각 노드에서 `sudo k3s ctr images import mcctl-images.tar`를 실행합니다.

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

### 3. k3s에서 서버 시작과 중지 {#k3s-start-stop}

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

---

## 빠른 참조

### 일반적인 시나리오

=== "전체 시작"

    ```bash
    mcctl up
    ```

=== "전체 중지"

    ```bash
    mcctl down
    ```

=== "서버 하나 재시작"

    ```bash
    mcctl stop myserver && mcctl start myserver
    ```

=== "모든 서버만 시작"

    ```bash
    mcctl start --all
    ```

=== "모든 서버만 중지"

    ```bash
    mcctl stop --all
    ```

### 명령어 요약

| 작업 | 명령어 |
|------|--------|
| 전체 시작 (라우터 + 서버) | `mcctl up` |
| 전체 중지 | `mcctl down` |
| 서버 하나 시작 | `mcctl start <name>` |
| 서버 하나 중지 | `mcctl stop <name>` |
| 모든 서버 시작 (라우터 제외) | `mcctl start --all` |
| 모든 서버 중지 (라우터 제외) | `mcctl stop --all` |
| mc-router만 시작 | `mcctl router start` |
| mc-router만 중지 | `mcctl router stop` |
| mc-router 재시작 | `mcctl router restart` |
| 콘솔 서비스 시작 | `mcctl console service start` |
| 콘솔 서비스 중지 | `mcctl console service stop` |

Kubernetes에서 달라지는 명령은 [k3s에서 서버 시작과 중지](#k3s-start-stop)를 참고하세요.

### 인프라 vs 서버

인프라 명령어와 서버 명령어의 차이:

| 범위 | 시작 | 중지 | 영향 범위 |
|------|------|------|-----------|
| **전체 인프라** | `mcctl up` | `mcctl down` | mc-router + 모든 서버 |
| **모든 서버** | `mcctl start --all` | `mcctl stop --all` | 모든 Minecraft 서버 (라우터 제외) |
| **개별 서버** | `mcctl start <name>` | `mcctl stop <name>` | Minecraft 서버 하나 |
| **라우터만** | `mcctl router start` | `mcctl router stop` | mc-router만 |
| **콘솔 서비스** | `mcctl console service start` | `mcctl console service stop` | API + Web UI (PM2) |

## 관련 문서

- [CLI 명령어 참조](../cli/commands.ko.md) - 전체 명령어 참조
- [네트워킹 가이드](../advanced/networking.ko.md) - 호스트네임 라우팅과 DNS
- [Web Console 가이드](../console/web-console.ko.md) - Web UI 상세 정보
- [API 참조](../api/index.ko.md) - REST API 엔드포인트
- [Kubernetes 클러스터에 mcctl 설치 및 관리](../getting-started/kubernetes.ko.md) - k3s 또는 MicroK8s에서의 이전, 백업, 업그레이드
