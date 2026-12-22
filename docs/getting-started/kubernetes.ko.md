# Kubernetes 클러스터에 mcctl 설치 및 관리

[k3s·MicroK8s 사전 준비와 구조도](kubernetes-prerequisites.md)를 먼저 확인하세요. 이 예제에서는 관리자 PC에서 클러스터에 mcctl을 배포하고 `survival` 서버를 만든 뒤 CLI와 웹 콘솔로 관리합니다. 기본 런타임은 Docker Compose입니다.

## 1. 같은 소스에서 CLI와 이미지 빌드

아래 명령은 관리자 PC의 Bash에서 실행합니다. mcctl 3.6.0 이상을 사용하고 같은 릴리스 태그를 체크아웃합니다. `v3.6.0`에는 [실증한](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7917312151) 애플리케이션 코드가 그대로 들어 있습니다. 이 셸에서 `mcctl`은 방금 빌드한 CLI를 가리킵니다. 설치 후에도 이 터미널을 열어 두세요.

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

이 체크아웃의 버전 출력은 `3.6.0`입니다. 이미지와 버전이 같다면 npm으로 설치한 CLI(`npm install -g @minecraft-docker/mcctl@3.6.0`)도 똑같이 사용할 수 있습니다.

노드에서 읽을 수 있는 레지스트리에 로그인하고 예시 주소를 변경하세요. 기본 대상은 `linux/amd64`입니다. arm64용 이미지는 빌드 전에 `export PLATFORM=linux/arm64`를 실행하세요. 로컬 이미지를 모든 노드에 직접 가져오는 경우에는 두 push 명령을 생략합니다.

```bash
export PREFIX=registry.example.org/mcctl TAG=lab1
bash deploy/kubernetes/images/build.sh
docker push "$PREFIX/api:$TAG"
docker push "$PREFIX/console:$TAG"
```

## 2. 네임스페이스와 인증 정보 준비

저장소 밖에 접근이 제한된 디렉터리를 만들고 `KEYDIR`에 경로를 지정합니다. API 키와 인증용 비밀값은 각각 32바이트 이상의 난수로 생성합니다. 파일 끝에 줄바꿈을 넣지 않습니다. 파일 이름은 `api-key`, `auth-secret`, `email`, `password`입니다. 관리자 이메일과 영문 대소문자와 숫자가 포함된 8~128자 비밀번호를 준비합니다. API 키 사본 두 개는 같아야 하며 인증용 비밀값은 업그레이드 후에도 유지합니다.

```bash
export KEYDIR="$HOME/.config/mcctl-lab"  # 미리 준비한 파일 네 개의 경로
export CTX=lab  # 실제 컨텍스트 이름으로 변경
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

## 3. 배포 설정과 권한 검사

아래 두 이미지에는 빌드할 때마다 새 태그를 쓰거나 다이제스트를 고정하세요. `router.address`에는 예약한 MetalLB 주소를 지정합니다.

다음 내용을 `deploy/kubernetes/site.yaml`로 저장한 뒤 예시 도메인을 DNS에서 준비한 도메인으로 바꿉니다. Helm 값에 비밀값을 넣지 마세요. 기본 관리 Service는 ClusterIP로 구성하므로 사설 연결이 필요합니다. 외부 HTTPS로 공개하려면 `management.ingress`를 true로 지정하고 두 HTTPS 주소, DNS, Ingress 컨트롤러, 네임스페이스별 TLS Secret을 준비합니다.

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

사전 점검은 컨텍스트, 네임스페이스, 스토리지, Secret 필드와 API 서버 승인 여부를 확인합니다. RBAC 검사에는 서비스 계정 가장 권한이 필요합니다. 콘솔·API·라우터·지도 서비스가 Ready인지 확인합니다.

## 4. 콘솔 로그인과 CLI 연결

권한 검사에서 `Namespace RBAC checks passed`가 출력돼야 합니다. 실패하면 접속을 열기 전에 RBAC를 다시 확인하세요. 다음 두 명령은 관리자 PC에서 터미널을 하나씩 열어 실행합니다. 새 터미널마다 위에서 지정한 `CTX`와 네임스페이스 환경 변수를 다시 설정하세요.

```bash
kubectl --context "$CTX" -n "$NS_CONTROL" port-forward svc/mcctl-api 5001:5001
```

```bash
kubectl --context "$CTX" -n "$NS_CONSOLE" port-forward svc/mcctl-console 5000:5000
```

브라우저로 `http://127.0.0.1:5000/login`에 접속합니다. BFF는 클러스터 내부에서 `http://mcctl-api.mc-control:5001`로 요청합니다. 외부 CLI는 별도 접속 주소와 키를 사용합니다.

```bash
# CLI를 빌드한 첫 번째 터미널에서 실행
export MCCTL_RUNTIME=kubernetes MCCTL_API_URL=http://127.0.0.1:5001
export MCCTL_API_KEY="$(cat "$KEYDIR/api-key")"
mcctl audit list --json
```

## 5. 첫 서버 만들기

관리자 계정으로 콘솔에 로그인한 뒤 CLI로 서버를 만듭니다. Minecraft EULA를 검토하고 동의한 경우에만 실행하세요. 새 월드가 필요한 경우 아래처럼 시작하고, 기존 월드를 옮길 경우에는 아래 월드 이전 절차를 따르세요.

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

콘솔의 서버 목록에서 `survival`을 열어 상태와 로그를 확인합니다. `exec` 명령은 RCON으로 현재 플레이어 목록을 조회합니다. 정지 후 `mc-survival`의 목표 복제본은 0이 되고 월드 PVC는 `Bound`로 남습니다. Minecraft Java에서 설정한 호스트명(예시 `survival.games.example.org:25565`)으로 접속하면 해당 서버만 다시 시작됩니다. 콘솔에서도 같은 서버를 시작·정지하고 로그와 RCON 응답을 확인할 수 있습니다.

## 게임 접속

LAN, Tailscale, playit은 모두 `mc-router:25565`로 연결합니다. 기본 호스트명은 서버 이름과 `router.domain`으로 구성합니다. 추가 도메인은 서버 호스트명 API에 등록합니다. 두 이름이 같은 진입점을 가리키도록 설정하고 Minecraft 핸드셰이크의 호스트명을 보존합니다. RCON은 내부에서만 사용합니다.

- 기본 설치에서는 두 에이전트가 꺼져 있습니다. 접속 정책과 온라인 계정 인증을 확인한 뒤 켜세요. playit 테스트에는 화이트리스트를 적용합니다.
- Tailscale은 제어 네임스페이스의 `mcctl-tailscale` Secret에 `auth-key` 필드로 **기기 등록용 인증 키**를 저장합니다. `tailscale.enabled: true`와 고유한 `tailscale.hostname`을 지정합니다. 사용자 공간 에이전트는 Compose와 같은 TCP Serve 매핑을 사용합니다. tailnet 정책에서 허용한 클라이언트가 TCP 25565로 접근할 수 있게 하고 두 사설 게임 이름을 노드 IP에 연결합니다. 첫 로그인 후 `tailscale.register: false`로 다시 적용하고 등록 Secret을 제거합니다. 노드 인증 상태 PVC를 보호하고 같은 인증 상태로 에이전트 두 개를 실행하지 마세요.
- playit은 제어 네임스페이스의 `mcctl-playit` Secret에 `key` 필드로 에이전트 키를 저장합니다. `playit.enabled`를 켜고 에이전트의 Minecraft Java 터널을 `127.0.0.1:25565`로 설정합니다. 같은 Pod의 전달 컨테이너가 라우터로 연결합니다. 할당된 도메인을 대상 서버에 추가하고 외부에서 상태 조회와 로그인 요청을 확인합니다.

## 업그레이드와 복구

이미지 다이제스트를 바꾸고 같은 설정으로 설치 명령을 다시 실행합니다. 컨텍스트와 릴리스 이름, 네임스페이스는 유지합니다. Recreate 전략으로 SQLite를 쓰는 프로세스를 하나로 제한합니다. 최초 로그인 후 관리자 초기화 Secret을 제거할 수 있습니다. 이때 기존 콘솔 DB를 사용하는 다음 설치부터 `--initialized`를 추가합니다. 로그인, 권한, 서버 상태와 PVC UID를 확인합니다. 준비가 지연되면 Pod 이벤트와 초기화 로그를 봅니다. LoadBalancer가 대기 중이면 주소 풀을 확인합니다. 볼륨 연결이 멈추면 CSI 이벤트를 먼저 확인합니다.

`helm history mcctl -n "$NS_CONTROL" --kube-context "$CTX"`에서 이력을 보고 DB 호환성을 확인한 뒤 호환되는 리비전으로 롤백합니다. 제거 전 게임 서버를 정지하고 에이전트 연결을 해제한 뒤 `helm uninstall mcctl -n "$NS_CONTROL" --kube-context "$CTX"`를 실행합니다. 차트는 관리 및 인증 PVC를 보존합니다. API가 만든 게임 리소스는 서버 네임스페이스에 남습니다. 재설치를 위해 네임스페이스와 Secret, PVC를 유지합니다. 네임스페이스를 삭제하면 PVC도 삭제되므로 제거 전에 데이터를 따로 백업하세요.

클러스터 전체를 끄기 전에 터널 에이전트를 끄고 라우터의 신규 접속을 차단해 자동 시작을 막습니다. 예약 작업을 먼저 일시 중지하고 게임 서버를 정지한 뒤 진행 중인 Job이 끝날 때까지 기다립니다. 위 절차로 릴리스를 제거하거나, 일시 종료라면 API·콘솔·라우터·에이전트·지도 Deployment의 복제본을 0으로 조정합니다. PVC를 사용하는 Pod가 없는지 확인하고 재기동 후에는 원래 설정을 복구합니다. `kubectl --context "$CTX" -n longhorn-system get volumes.longhorn.io,sharemanagers.longhorn.io`로 볼륨 이름을 PVC에 연결된 PV와 대조합니다. 보관용 공유 서비스가 정지하고 볼륨이 분리됐는지 확인합니다. Helm이 끝난 뒤에도 RWX 공유 서비스가 디스크를 사용 중일 수 있습니다. 분리되지 않은 디스크가 있으면 스토리지 노드를 켜 둔 채 남아 있는 마운트를 조사하세요.

### 서버 삭제 중단 시 복구

관리 API가 503을 반환하면 삭제가 일부만 진행됐을 수 있습니다. 새 기동을 막고 API와 데이터 저장소의 상태, CSI 이벤트를 확인합니다. 월드 PVC의 UID를 삭제 전 기록과 대조합니다. 클러스터가 복구되고 기존 `mc-<server>` ConfigMap에 `data.phase=deleting`이 남아 있으며 PVC를 마운트한 Pod가 없고 UID가 일치할 때만 같은 서버에 `mcctl delete`를 다시 실행합니다. ConfigMap이 이미 사라졌다면 삭제 결과와 보존된 PVC를 확인한 뒤 서버를 다시 만듭니다. 소유권이나 UID가 다르면 중단하고 조사합니다. 이 오류를 해결하려고 PVC를 지우지 마세요. [MicroK8s 시험 기록](https://github.com/smallmiro/minecraft-server-manager/issues/1072)을 참고하세요.

## 월드 이전

1. Compose 서버에서 저장을 완료하고 정지한 뒤 별도 오프라인 복사본을 만듭니다. 롤백할 수 있도록 원본은 유지합니다. 같은 월드를 두 환경에서 동시에 서비스하지 마세요.
2. 비공개 디렉터리에 배정할 서버별 `servers/<name>/config.env`를 준비합니다. LEVEL, WORLD_NAME, EXTRA_ARGS의 universe 설정만 남깁니다. 전역에서 universe를 지정한 경우에만 `servers/global.env`를 포함합니다. `worlds/<level>` 또는 `servers/<name>/data/<level>` 아래에 level.dat, 리전, DIM-1, DIM1을 복사하고 별도 네더·엔드 폴더도 포함합니다. 대상 월드를 가리키는 기존 링크는 보존합니다. `servers/<name>/data/server.properties`에는 게임 설정만 남깁니다. 인증 정보, 운영자 파일, 실행 가능한 플러그인과 개인 백업은 제외합니다.
3. 운영자가 복사본을 가진 PC에서 준비 명령을 실행합니다. tar와 kubectl이 필요하며 새 PVC와 임시 Pod 만들기, Pod 명령 실행과 삭제 권한이 있어야 합니다. 준비한 servers와 worlds 디렉터리 전체를 전송합니다. 전송용 Pod가 종료되면 해당 PVC를 읽기 전용 이전 입력으로 등록합니다. 외부 CLI는 인증된 API만 사용합니다. 원본과 대상 PVC가 데이터를 수용할 수 있는지 확인합니다.

```bash
cd "$MCCTL_SRC/deploy/kubernetes"
python3 stage.py --context "$CTX" --servers "$NS_SERVERS" \
  --claim compose-copy --size 10Gi /private/offline-copy
mcctl migrate cluster valley --source-server alpine --source-claim compose-copy --id import1
# 복사 전 위치, 배정, 충돌, 파일 수, 바이트 및 중단 시점을 검토합니다.
mcctl migrate cluster valley --source-server alpine --source-claim compose-copy --id import1 --apply --yes
mcctl world list
mcctl create alpine --type VANILLA --version 1.21.1 --world valley --no-start
mcctl start alpine
```

이전 작업마다 새 ID를 사용합니다. 접속이 끊어지면 같은 명령으로 진행 상태를 다시 확인합니다. 검증 결과를 확인하고 호환되는 서버에 배정합니다. 이미 데이터가 있으면 덮어쓰지 않습니다. 정지한 서버의 배정은 `mcctl world assign valley alpine`으로 변경합니다. 배정을 해제하면 서버 이름과 같은 월드로 돌아갑니다. 서버를 삭제해도 월드는 남습니다. RCON 인증 정보 등 컨테이너가 관리하는 설정은 새로 생성됩니다.

DNS를 전환하기 전에 저장한 위치와 차원, 설정을 확인합니다. 검증에 실패하면 새 서버를 정지하고 경로를 원래대로 되돌린 뒤 기존 Compose 환경을 시작합니다. 실패한 볼륨은 격리합니다. Job 이벤트를 보고 인프라 오류를 해결한 뒤 기존 명령에 `--retry`를 붙여 재시도합니다. 입력이 바뀌면 새 복사본과 작업 ID를 준비합니다. 이전 실패로 같은 이름이 잠겼다면 잠금을 유지합니다. 대상 UID를 작업 ConfigMap과 대조하고 서버·Pod·실행 중인 Job이 사용하지 않는지 확인한 뒤 스냅샷을 만듭니다. 관리자는 해당 미배정 실패 볼륨만 정리한 뒤 새 입력을 점검할 수 있습니다. 처음부터 다른 월드로 만든 서버에서 배정을 해제하면 기본 PVC가 없을 때 새로 만듭니다. Pod가 쓰는 중일 수 있으면 잠금을 풀거나 볼륨을 삭제하지 마세요.

## 백업·복원과 지도 렌더링

차트 0.2는 서버 네임스페이스에 Longhorn RWX 볼륨이 필요합니다. 노드마다 NFS 클라이언트를 시험하고 스냅샷과 지도 용량에 맞춰 `storage.archiveSize`를 지정하세요. 기본값은 20Gi입니다. `mcctl-archives` PVC는 월드별로 검증한 스냅샷을 보관하며 설치를 제거해도 남습니다. 재해 복구용 복사본은 클러스터 밖에도 보관하세요. Git 푸시와 보존 정책에 따른 자동 정리는 Compose에서만 지원합니다. 보관 용량과 정리 시점은 운영자가 관리합니다.

작업마다 소문자 DNS 레이블 규칙에 맞는 고유 ID를 40자 이내로 정합니다. 작업 전 서버 중단 시간을 확인하세요. API는 StatefulSet을 제거해 라우터 자동 시작을 막고, 게임 Pod가 종료되면 대상 월드와 보관 볼륨만 사용하는 Job을 만듭니다. 실행 중인 서버에는 `--stop`이 필요합니다. 성공 후 서버는 정지 상태로 돌아가며 접속 시 다시 시작할 수 있습니다.

```bash
mcctl backup push --world valley --id save1 --stop
mcctl backup history
mcctl world map valley --id atlas1
mcctl world jobs
mcctl backup restore save1 --world valley --id restore1 --yes
mcctl start alpine
```

저장한 위치와 차원을 확인합니다. 관리자는 콘솔 월드 화면에서 작업 결과와 BlueMap을 확인하고 복원을 승인할 수 있습니다. 렌더링에는 Java 25와 BlueMap 5.22가 쓰이며 처음에 Minecraft 리소스를 내려받습니다. 읽기 전용 지도 서비스는 게시된 웹 파일만 API로 제공합니다. 콘솔은 게임·보관 볼륨을 마운트하지 않습니다.

`mcctl backup schedule add --cron "0 3 * * *" --name nightly`는 API 컨테이너 시간대 기준으로 매일 3시에 실행합니다. 예약 백업과 콘솔 전체 백업은 서버를 정지하고 초기화된 모든 월드를 각각 백업합니다. 빈 볼륨은 건너뜁니다. 중단 시간을 확보하고 `mcctl backup schedule list`와 개별 작업 결과를 확인하세요.

연결이 끊기면 `mcctl world jobs`에서 상태를 확인하고 같은 ID로 명령을 반복합니다. 실패 원인을 해결한 뒤에만 `--retry`를 붙입니다. Job 제한 시간은 2시간이며 자동 재시도는 하지 않습니다. API는 결과를 기록한 뒤 완료한 Job을 정리합니다. 클라이언트 제한 시간이 지나도 작업은 계속됩니다. 복원은 스냅샷을 검증하고 기존 파일을 `/data/.mcctl-restore-<id>/previous`에 보존합니다. 준비와 복구에 필요한 공간을 확보하세요. 복원 실패 후 원상 복구를 확인할 수 없으면 잠금과 정지 상태를 유지합니다. PVC 스냅샷을 만들고 이벤트를 점검한 뒤 기존 ID와 백업으로 재시도합니다. 검증이 끝날 때까지 복구 디렉터리를 보존하세요.

### 복원 후 저장 공간 점검

복원 전후에 데이터 볼륨의 여유 공간을 확인하세요. 준비 파일을 복사한 뒤 10% 이상이 남아야 합니다. 최솟값은 128MiB이며 작은 볼륨에서는 전체의 25%를 넘지 않게 조정합니다. 복구 지점은 이 볼륨에 누적됩니다. 새 월드를 검증한 후 서버를 정지하고 라우터 자동 시작을 막은 뒤 볼륨을 사용하는 Pod·Job이 없는지 확인합니다. 별도 스냅샷을 만들고 이력에서 복원 성공 ID를 대조한 뒤 해당 디렉터리 안에 `complete`가 있는지 확인합니다. 관리자는 확인한 복구 디렉터리를 오프라인 저장소로 옮길 수 있습니다. 미완료 기록과 최근 복구 지점은 보존하세요. 백업과 지도 작업은 같은 월드와 산출물 종류에서 작업 표식이 일치하는 중단된 임시 디렉터리를 다음 실행 때 정리합니다.

## 검증한 구성

[실증](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7917312151)에는 커밋 `cf0a5ff4`(v3.6.0으로 릴리스된 애플리케이션 코드), Helm 4.3.3, Longhorn 1.13.1(복제본 2개), MetalLB 0.16.2(L2), mc-router 1.57.4, Minecraft Java 1.21.1을 사용했습니다. Windows 한 대의 WSL 2 배포판 두 곳에서 독립된 Ubuntu 24.04 amd64 커널과 디스크를 갖춘 QEMU/KVM 게스트를 한 대씩 실행했습니다. TAP 인터페이스로 두 게스트를 전용 Linux 브리지에 연결하고 워커의 QEMU 프로세스만 강제 종료했습니다. 제어 노드와 라우터를 유지한 채 게임 워커 한 대의 장애를 검증했습니다. 물리 호스트 전체 장애는 시험하지 않았습니다. 게임 접속은 MOTD와 온라인 인증 요청까지 확인했고 플레이어 계정으로 로그인하지 않았습니다.

| 배포판 | 설정과 네임스페이스 | 증빙 |
|---|---|---|
| k3s v1.37.4+k3s1 | ServiceLB 비활성화, `k3s-ctl`, `k3s-web`, `k3s-games` | [결과](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7917963974) |
| MicroK8s v1.35.6 | RBAC 활성화, Calico, `micro-ctl`, `micro-web`, `micro-games` | [결과](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7919653044) |

워커의 전원 차단을 확인한 뒤 운영자가 [out-of-service 테인트](https://kubernetes.io/docs/concepts/cluster-administration/node-shutdown/#non-graceful-node-shutdown)를 적용했고 복구 후 해제했습니다. `router.idleAfter`는 차트 기본값 `10m`로 시작하고 복구 시간이 이 값에 가까워지면 늘리세요. k3s에서 시험용으로 80초를 설정했을 때는 첫 대체 Pod가 응답하는 시점에 이미 종료 절차가 진행 중이었습니다. Pod에 삭제 시각이 없고 StatefulSet의 목표 복제본과 준비된 복제본이 모두 1인지 확인하세요.

## 실증 재현 절차

배포판별로 격리된 클러스터에서 같은 애플리케이션 커밋과 이미지 다이제스트를 사용합니다. 원본 데이터는 각각 따로 복사합니다. 단일 노드 시험만으로는 장애 전환을 입증할 수 없습니다.

1. Git SHA, 이미지 다이제스트, 컨텍스트, 네임스페이스, 노드 버전·아키텍처, 스토리지 클래스, Longhorn 복제본 상태, MetalLB 주소 풀, 라우터 버전을 기록합니다. 오프라인 복사본을 SHA-256 목록과 대조하고 별도 백업을 확인합니다.
2. 터널 두 개를 끄고 설치한 뒤 위의 권한 검사를 실행합니다. 외부 CLI와 브라우저에서 서버를 하나씩 만듭니다. 각 경로로 서버 시작·정지, 로그 조회, `list` 명령을 확인합니다. 브라우저의 관리 요청이 콘솔 주소로 가는지 확인합니다. 서버 권한을 부여하고 콘솔 Pod를 교체한 뒤 패키지를 재적용하고 설정을 변경해 업그레이드합니다. 다시 로그인해 권한과 관리 PVC UID를 대조합니다.
3. 월드를 이전하고 대상 PVC UID를 기록합니다. 로드된 청크에 구분하기 쉬운 블록을 놓고 `save-all flush`를 실행합니다. 백업 후 블록을 바꾸고 복원합니다. 지도를 생성해 열어 보고 서버를 삭제합니다. 보존된 월드로 서버를 다시 만들어 UID와 원래 블록을 확인합니다.
4. 두 서버 모두 복제본이 0인 상태에서 한 호스트로 접속해 고유 MOTD, 로그인 패킷과 복제본 수를 확인합니다. 나머지 서버는 0이어야 합니다. 접속을 종료하고 유휴 시간 후 0으로 돌아오면 다른 호스트도 시험합니다. MetalLB의 LAN 가상 IP(VIP)로 두 이름을 시험합니다. 위 절차로 Tailscale을 켜고 별도 피어에서 반복합니다. playit도 켜서 따로 확인합니다. 장애 시험 전에 두 에이전트를 끕니다. 온라인 인증 도달과 실제 게임 계정 입장은 구분해 기록합니다.
5. 멀티 노드 시험에서는 제어 노드가 계속 작동하도록 다른 워커에 게임을 배치합니다. 서로 다른 노드의 복제본이 정상인지 확인한 뒤 새 표식과 설정을 저장합니다. 시각을 기록하고 격리한 워커만 정지한 뒤 아래 명령으로 상태를 관찰합니다. `NotReady`만으로는 전원 차단 여부를 알 수 없습니다. 전원이 꺼진 것을 별도로 확인한 뒤 수동 복구가 필요할 때만 위 링크의 절차에 따라 장애 노드에 `node.kubernetes.io/out-of-service=nodeshutdown:NoExecute`를 적용합니다. 기존 노드가 쓸 수 있는 상태에서는 강제로 분리하지 마세요. 수동 조치와 자동 장애 전환을 구분해 기록합니다.
6. 정상 노드에서 게임이 기동하면 **기존 주소**로 다시 접속해 표식·설정과 PVC UID를 확인합니다. 워커가 정상으로 돌아오면 시험용 테인트를 해제하고 복제본이 복구되는지 확인합니다. 실패하면 대상 서버를 정지한 채 로그와 복구 지점을 보존하고 위 롤백 절차를 따릅니다. 임시 터널은 끄고 시험용 기기 등록을 해제합니다.

```bash
kubectl --context "$CTX" get nodes -o wide
kubectl --context "$CTX" -n "$NS_SERVERS" get sts,pods,pvc -o wide
kubectl --context "$CTX" -n longhorn-system get volumes.longhorn.io
kubectl --context "$CTX" -n "$NS_SERVERS" get events --sort-by=.lastTimestamp
```

실행별 버전, 명령이나 조작, 예상 결과와 실제 결과, 장애 발생·감지·볼륨 연결·기동·재접속 시각(UTC), 후속 이슈 링크를 기록합니다. [#1058](https://github.com/smallmiro/minecraft-server-manager/issues/1058)에 공유하기 전에 자격 증명, 주소, 플레이어 정보를 가립니다.
