# 기존 Kubernetes 클러스터

기본 런타임은 Docker Compose입니다. 이 미리보기 패키지는 운영자가 설치한 k3s 또는 MicroK8s를 사용합니다. 노드 구성, CNI, DNS, 스토리지와 로드 밸런서는 운영자가 관리합니다. 검증한 버전과 제약은 [실증 기록](https://github.com/smallmiro/minecraft-server-manager/issues/1058)에서 확인하세요.

## 설치 준비

- 먼저 폐기 가능한 컨텍스트를 선택합니다. Helm 3.18 이상 또는 4, kubectl, PyYAML이 설치된 Python 3, Docker Buildx를 준비합니다. 앱 네임스페이스 세 개를 분리합니다. API가 Job과 StatefulSet을 통해 Pod를 만들 수 있으므로 게임 네임스페이스에는 신뢰한 워크로드만 배포합니다.
- 각 노드에 iSCSI, 마운트 전파, NFS 클라이언트를 준비하고 [Longhorn](https://longhorn.io/docs/latest/deploy/install/)을 설치합니다. 서로 다른 노드에 복제본을 두고 임시 RWO 볼륨을 연결해 봅니다. 월드와 임시 복사본을 저장할 공간을 확보합니다. MicroK8s는 CSI 설치 전에 snap의 kubelet 루트 경로를 확인합니다.
- [MetalLB](https://metallb.io/configuration/)를 쓸 때는 k3s ServiceLB 등 다른 로드 밸런서가 같은 Service를 관리하지 않도록 설정합니다. DHCP 범위 밖에 IPAddressPool을 잡고 L2Advertisement를 연결합니다. LAN에서 도달할 수 있는 고정 IP를 예약하고 게임 호스트명 두 개를 이 주소로 연결합니다.
- 저장소 루트에서 `PREFIX=registry.example.org/mcctl TAG=lab1 bash deploy/kubernetes/images/build.sh`를 실행합니다. 두 이미지를 노드가 읽을 수 있는 레지스트리에 올리거나 모든 노드에 직접 가져옵니다. arm64에서는 `PLATFORM=linux/arm64`를 지정합니다. 운영 시에는 게임 버전에 맞는 Java 이미지를 포함해 이미지 다이제스트를 고정합니다.

## 설치

저장소 밖에 접근이 제한된 디렉터리를 만들고 `KEYDIR`에 경로를 지정합니다. API 키와 인증용 비밀값은 각각 32바이트 이상의 난수로 생성합니다. 파일 끝에 줄바꿈을 넣지 않습니다. 관리자 이메일과 영문 대소문자와 숫자가 포함된 8~128자 비밀번호를 준비합니다. API 키 사본 두 개는 같아야 하며 인증용 비밀값은 업그레이드 후에도 유지합니다.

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

다음 내용을 `deploy/kubernetes/site.yaml`로 저장한 뒤 예시 주소와 이미지 이름을 교체합니다. Helm 값에 비밀값을 넣지 마세요. 기본 관리 Service는 ClusterIP로 구성하므로 사설 연결이 필요합니다. 외부 HTTPS로 공개하려면 `management.ingress`를 true로 지정하고 두 HTTPS 주소, DNS, Ingress 컨트롤러, 네임스페이스별 TLS Secret을 준비합니다.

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

사전 점검은 컨텍스트, 네임스페이스, 스토리지, Secret 필드와 API 서버 승인 여부를 확인합니다. RBAC 검사에는 서비스 계정 가장 권한이 필요합니다. 세 Deployment가 Ready인지 확인합니다. 관리자 PC에서 아래 명령을 각각 다른 터미널에서 실행합니다.

```bash
kubectl --context "$CTX" -n "$NS_CONTROL" port-forward svc/mcctl-api 5001:5001
kubectl --context "$CTX" -n "$NS_CONSOLE" port-forward svc/mcctl-console 5000:5000
```

브라우저로 `http://127.0.0.1:5000/login`에 접속합니다. BFF는 클러스터 내부에서 `http://mcctl-api.mc-control:5001`로 요청합니다. 외부 CLI는 별도 접속 주소와 키를 사용합니다.

```bash
export MCCTL_RUNTIME=kubernetes MCCTL_API_URL=http://127.0.0.1:5001
export MCCTL_API_KEY="$(cat "$KEYDIR/api-key")"
mcctl audit list --json
```

## 게임 접속

LAN, Tailscale, playit은 모두 `mc-router:25565`로 연결합니다. 기본 호스트명은 서버 이름과 `router.domain`으로 구성합니다. 추가 도메인은 서버 호스트명 API에 등록합니다. 두 이름이 같은 진입점을 가리키도록 설정하고 Minecraft 핸드셰이크의 호스트명을 보존합니다. RCON은 내부에서만 사용합니다.

- 기본 설치에서는 두 에이전트가 꺼져 있습니다. 접속 정책과 온라인 계정 인증을 확인한 뒤 켜세요. playit 테스트에는 화이트리스트를 적용합니다.
- Tailscale은 제어 네임스페이스의 `mcctl-tailscale` Secret에 `auth-key` 필드로 **기기 등록용 인증 키**를 저장합니다. `tailscale.enabled: true`와 고유한 `tailscale.hostname`을 지정합니다. 사용자 공간 에이전트는 Compose와 같은 TCP Serve 매핑을 사용합니다. tailnet 정책에서 허용한 클라이언트가 TCP 25565로 접근할 수 있게 하고 두 사설 게임 이름을 노드 IP에 연결합니다. 첫 로그인 후 `tailscale.register: false`로 다시 적용하고 등록 Secret을 제거합니다. 노드 인증 상태 PVC를 보호하고 같은 인증 상태로 에이전트 두 개를 실행하지 마세요.
- playit은 제어 네임스페이스의 `mcctl-playit` Secret에 `key` 필드로 에이전트 키를 저장합니다. `playit.enabled`를 켜고 에이전트의 Minecraft Java 터널을 `127.0.0.1:25565`로 설정합니다. 같은 Pod의 전달 컨테이너가 라우터로 연결합니다. 할당된 도메인을 대상 서버에 추가하고 외부에서 상태 조회와 로그인 요청을 확인합니다.

## 업그레이드와 복구

이미지 다이제스트를 바꾸고 같은 설정으로 설치 명령을 다시 실행합니다. 컨텍스트와 릴리스 이름, 네임스페이스는 유지합니다. Recreate 전략으로 SQLite를 쓰는 프로세스를 하나로 제한합니다. 최초 로그인 후 관리자 초기화 Secret을 제거할 수 있습니다. 이때 기존 콘솔 DB를 사용하는 다음 설치부터 `--initialized`를 추가합니다. 로그인, 권한, 서버 상태와 PVC UID를 확인합니다. 준비가 지연되면 Pod 이벤트와 초기화 로그를 봅니다. LoadBalancer가 대기 중이면 주소 풀을 확인합니다. 볼륨 연결이 멈추면 CSI 이벤트를 먼저 확인합니다.

`helm history mcctl -n "$NS_CONTROL" --kube-context "$CTX"`에서 이력을 보고 DB 호환성을 확인한 뒤 호환되는 리비전으로 롤백합니다. 제거 전 게임 서버를 정지하고 에이전트 연결을 해제한 뒤 `helm uninstall mcctl -n "$NS_CONTROL" --kube-context "$CTX"`를 실행합니다. 차트는 관리 및 인증 PVC를 보존합니다. API가 만든 게임 리소스는 서버 네임스페이스에 남습니다. 재설치를 위해 네임스페이스와 Secret, PVC를 유지합니다. 네임스페이스를 삭제하면 PVC도 삭제되므로 제거 전에 데이터를 따로 백업하세요.

## 월드 이전

1. Compose 서버에서 저장을 완료하고 정지한 뒤 별도 오프라인 복사본을 만듭니다. 롤백할 수 있도록 원본은 유지합니다. 같은 월드를 두 환경에서 동시에 서비스하지 마세요.
2. 비공개 디렉터리에 배정할 서버별 `servers/<name>/config.env`를 준비합니다. LEVEL, WORLD_NAME, EXTRA_ARGS의 universe 설정만 남깁니다. 전역에서 universe를 지정한 경우에만 `servers/global.env`를 포함합니다. `worlds/<level>` 또는 `servers/<name>/data/<level>` 아래에 level.dat, 리전, DIM-1, DIM1을 복사하고 별도 네더·엔드 폴더도 포함합니다. 대상 월드를 가리키는 기존 링크는 보존합니다. `servers/<name>/data/server.properties`에는 게임 설정만 남깁니다. 인증 정보, 운영자 파일, 실행 가능한 플러그인과 개인 백업은 제외합니다.
3. 운영자가 복사본을 가진 PC에서 준비 명령을 실행합니다. tar와 kubectl이 필요하며 새 PVC와 임시 Pod 만들기, Pod 명령 실행과 삭제 권한이 있어야 합니다. 준비한 servers와 worlds 디렉터리 전체를 전송합니다. 전송용 Pod가 종료되면 해당 PVC를 읽기 전용 이전 입력으로 등록합니다. 외부 CLI는 인증된 API만 사용합니다. 원본과 대상 PVC가 데이터를 수용할 수 있는지 확인합니다.

```bash
cd deploy/kubernetes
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
