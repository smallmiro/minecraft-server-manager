# ADR-0004 선택형 Kubernetes 런타임

**결정 대상 [#641](https://github.com/smallmiro/minecraft-server-manager/issues/641) · [#1050](https://github.com/smallmiro/minecraft-server-manager/issues/1050)**

이 문서는 구현 계약을 정합니다. 개발용 픽스처는 라우팅, 권한, 저장소를 검증합니다. 각 배포판의 지원 여부는 [#1058](https://github.com/smallmiro/minecraft-server-manager/issues/1058)의 별도 장비 실증을 거쳐 결정합니다.

## 요청 경로와 데이터 경계

기본 런타임은 Docker Compose입니다. 의존성 조립 단계에서 `MCCTL_RUNTIME=kubernetes`로 Kubernetes를 명시적으로 선택합니다. 모드나 주소·네임스페이스가 잘못되거나 인증 정보가 없으면 로컬에 쓰기 전에 거부합니다. API에 연결할 수 없을 때 로컬 SQLite, Docker, PM2로 전환하지 않습니다.

운영자가 클러스터, 노드, Longhorn, LAN 주소 풀을 준비합니다. 배포 입력은 kubeconfig 컨텍스트, 서로 다른 네임스페이스 이름 3개, 이미지, RWO StorageClass와 용량, Secret 참조, 외부 API와 콘솔 주소, 게임 호스트명과 라우터 주소입니다. k3s와 MicroK8s에 같은 패키지를 사용합니다. 아래 이름은 예시입니다.

| 위치 | 요청 | 상태와 인증 정보 |
|---|---|---|
| 관리자 PC | CLI → 인증된 HTTPS로 외부 `MCCTL_API_URL`에 요청합니다. 브라우저 → 외부 콘솔 주소로 접속합니다. | CLI는 `MCCTL_API_KEY`를 사용합니다. 인증 정보가 명령 출력, URL, 브라우저 코드에 노출되지 않도록 합니다. 두 클라이언트 모두 클러스터 파일시스템이 필요 없습니다. |
| `mc-console` | 콘솔 Deployment가 브라우저 요청을 처리합니다. BFF는 설정된 제어 네임스페이스를 반영한 `MCCTL_API_URL=http://mcctl-api.mc-control:5001`을 호출합니다. | 독립적인 RWO PVC에 계정, 세션, 서버별 권한을 위한 콘솔 SQLite를 둡니다. 빈 저장소에서만 Secret으로 최초 관리자를 만듭니다. Pod 교체와 업그레이드 시 인증 상태와 인증용 Secret을 유지합니다. 초기화 실패를 알리되 인증 정보를 기록하지 않습니다. |
| `mc-control` | mcctl-api와 mc-router를 별도의 Deployment와 Service로 배포합니다. 선택형 playit-agent는 `mc-router:25565`로 전달합니다. | 단일 API 인스턴스만 관리 SQLite, 작업, 서버 정의를 위한 `mcctl-state`(RWO)를 마운트합니다. 롤아웃 중에도 쓰기 주체가 겹치지 않게 합니다. |
| `mc-servers` | 배정된 서버별 내부 Service, StatefulSet, Secret, 데이터 PVC를 둡니다. Job은 대상 PVC와 같은 네임스페이스에서 실행합니다. | RCON은 내부에서만 사용합니다. API가 서버 Secret에서 `RCON_PASSWORD`를 읽습니다. 콘솔과 외부 CLI는 관리 엔드포인트만 사용합니다. |

MetalLB 고정 IP를 통한 LAN, Tailscale TCP 인그레스, 선택형 playit.gg는 모두 Minecraft 로그인 호스트명을 유지하고 같은 라우터 Service의 TCP 25565로 연결합니다. 설정한 접속 경로와 관리 기능의 지원 여부를 구분합니다. 선택형 에이전트가 없어도 정상입니다.

## 포트와 이전 대상

API 의존성 조립에 [ADR-0001](0001-container-runtime-ports.md)을 적용합니다. 유스케이스는 주입받은 포트를 호출하고 Kubernetes I/O는 어댑터에서 담당합니다. API Pod의 네임스페이스와 무관하게 모든 읽기·쓰기, 로그 스트림, Job을 `MCCTL_SERVER_NAMESPACE`에 한정합니다. 변경 전에 소유권을 확인합니다.

| 기존 `platform/services/` 아래 경로 | Kubernetes 결정 |
|---|---|
| `cli/src/commands/lifecycle.ts`와 `lib/prompts/server-select.ts`는 동기 `getStatus`, `list`를 호출합니다. `commands/logs.ts`는 `exists`, `commands/rcon.ts`는 `getStatus`를 확인합니다. | 로컬 선택·조회 전에 인증된 API로 위임합니다. 독립 실행 Compose CLI를 유지합니다. |
| `shared/src/docker/index.ts`가 위 메서드와 동기 상태 검사, 로그, 통계, 가동 시간을 감쌉니다. Compose는 Docker 건강 상태, 컨테이너 ID, 라우터 라벨, CLI stdout/stderr, 일시 정지 상태를 제공합니다. | `IContainerRuntimePort`의 비동기 상태 조회와 목록, 취소 가능한 Pod 로그를 사용합니다. `IServerConsolePort`가 내부 Service를 통해 RCON을 호출합니다. 제공하지 않는 지표는 비워 둡니다. Compose 프로젝트 조작은 `ShellExecutor`에 둡니다. |
| `cli/src/infrastructure/di/container.ts`와 `mcctl-api/src/plugins/container.ts`가 감사, 플레이어, 백업 일정, 설정 스냅샷 DB를 엽니다. | 일정을 포함한 쓰기는 API가 담당합니다. 요청 실패 시 오류로 종료하고 CLI에서 해당 저장소를 열지 않습니다. |
| CLI `commands/console/{init,user}.ts`가 로컬 콘솔 DB를 엽니다. 콘솔 `src/lib/db.ts`와 `platform-env.ts`가 SQLite와 호스트 설정을 읽습니다. | 콘솔 네임스페이스 안에서 초기화합니다. 영속 콘솔 저장소와 배포 설정을 사용합니다. 미지원 로컬 사용자 명령은 거부합니다. |
| CLI `config.env`와 Compose 파일, API `src/routes/servers/files.ts`, 지도·백업·월드 통계의 호스트 경로 | 지원하는 작업에는 ServerSpec과 Job을 사용합니다. 호스트 파일 편집, 로컬 ops 파일, 통계, avahi/sudo, PM2 접근을 제한합니다. |

API가 런타임 식별자, 기능별 지원 여부와 사유를 제공합니다. CLI와 BFF는 같은 계약을 따르고 API도 직접 이를 강제합니다. 수명 조작, 로그, RCON, 정의 변경, 배정, 백업·복원, BlueMap은 각각 어댑터와 테스트를 갖춘 뒤 활성화합니다. Kubernetes에서는 호스트 전용 동작을 비활성화합니다.

### 관측 상태와 수명 조작

| 관측 결과 | 계약 |
|---|---|
| 조회 성공, 소유한 워크로드 없음 | `not_found`입니다. Pod가 없다는 사실만으로 판정하지 않습니다. |
| 복제본 0개 | `exited`, 건강 상태 `none`입니다. 종료 중인 Pod가 사라진 뒤 볼륨 작업을 합니다. |
| 복제본 1개, Pod가 대기 중이거나 준비되지 않음 | 시작 중입니다. 정상 실행과 구분합니다. |
| Pod Ready 또는 실패 | 각각 `running` / `healthy`, `dead` / `unhealthy`입니다. |
| Kubernetes 접근 거부, 통신 실패 또는 시간 초과 | `RuntimeUnavailableError`(HTTP 503)이며 시간 초과는 `RuntimeQueryTimeoutError`로 구분합니다. 민감 정보를 제거한 원인을 유지합니다. 관리 인증 실패(401/403), 쓰기 충돌(409)과 구분합니다. |

시작·정지는 복제본 1개와 0개를 요청합니다. 실행 중인 Pod를 컨트롤러 아래에서 교체해 재시작합니다. 설정 갱신 시 정지 상태를 보존하고 `ifNotRunning`을 따릅니다. 관측한 `resourceVersion`으로 갱신 충돌을 방지합니다. 동작 실패 시 포트의 `success: false`를 유지합니다. 조회에 실패하면 생성·삭제를 진행하지 않습니다.

## 소유권, 재시도와 배타적 작업

1. API 볼륨에 [ServerSpec](0003-server-spec.md)을 저장합니다. 쓰기 전에 `expectedRevision`과 읽어 온 리비전을 대조합니다. 충돌하는 쓰기를 직렬화합니다. 생성·수정·삭제 중 일부만 성공해도 재시도할 수 있게 목표 상태를 보존합니다. 소유권과 리비전이 일치할 때만 재개합니다.
2. 검증한 서버 이름에서 StatefulSet, Service, Secret의 이름 `mc-<name>`을 만듭니다. Pod를 포함한 관리 리소스에 `io.mcctl.role=server`와 `io.mcctl.server=<name>`을 설정합니다. `spec.serviceName`을 해당 Service 이름으로 설정하고 게임 포트에 `minecraft`라는 이름을 붙입니다. Service에 `mc-router.itzg.me/externalServerName` 어노테이션을 지정합니다. 재적용 시 복제본 수를 변경하지 않아 라우터가 결정한 상태를 보존합니다.
3. `IWorldAssignmentPort`로 [한 월드에 서버 하나](0002-world-server-assignment.md)를 보장합니다. Compose는 공유 `universe` 저장소를 유지합니다. Kubernetes는 `world.storage=data`와 `MCCTL_STORAGE_CLASS`를 사용하고 독립적인 RWO PVC를 `/data`에 마운트합니다. 서버 이름과 독립적인 고정 월드 식별자를 사용합니다(예: `mc-world-<digest>`, `io.mcctl.role=world`와 월드 메타데이터). 스케일 축소, 삭제, 재배정 시 PVC를 유지합니다. 소유권이 모호한 PVC를 연결하지 않고 서버 이름만으로 소유권을 추정하거나 워크로드와 함께 삭제하지 않습니다.
4. 같은 노드의 여러 Pod가 RWO 볼륨을 사용할 수 있습니다. 이전, 복원, 배타적 작업 전에 서버·월드 잠금을 영속화합니다. API 시작과 경쟁 Job을 차단합니다. ServerSpec과 PVC를 보존한 채 소유한 StatefulSet을 제거하는 등 라우터의 스케일 대상을 없애 자동 시작을 차단합니다. 모든 사용자가 볼륨을 해제할 때까지 기다립니다. 라우팅 어노테이션 변경만으로 이미 전송된 스케일 요청을 차단할 수 없습니다.
5. 준비된 복사본을 사용해 실행 시간이 제한된 멱등 Job을 실행합니다. 산출물을 검증한 뒤 배정이나 공개를 확정합니다. 실패하면 원본과 복구 지점을 보존합니다. 중단 시 기존 Job과 잠금을 확인하고 재시도합니다. 볼륨이 안전해진 뒤에만 컨트롤러와 라우팅을 복구합니다. 의도한 실행 상태를 유지한 뒤 잠금을 해제합니다.

## 개발 검증

기본 RWO StorageClass가 있는 일회용 클러스터를 사용합니다. Python 3, kubectl, 네임스페이스 생성·테스트 계정 가장·포트 전달 권한이 필요합니다. 저장소 루트에서 실행합니다.

```bash
python3 e2e/k8s/smoke.py --context kind-mc641
```

스크립트는 임의 접미사가 붙은 네임스페이스 3개를 만들고 종료 시 삭제를 요청합니다. [서버 네임스페이스의 RoleBinding](https://kubernetes.io/docs/concepts/security/service-accounts/#cross-namespace-access-using-a-serviceaccount)으로 제어용 ServiceAccount를 각각 검증합니다. API는 워크로드, Secret, Job, PVC를 관리하되 PVC 삭제 권한은 없습니다. 콘솔에는 서버 역할을 부여하지 않습니다.

[mc-router 1.57.4](https://github.com/itzg/mc-router/blob/v1.57.4/server/k8s.go)는 `IN_KUBE_CLUSTER=true`, `KUBE_NAMESPACE`를 서버 네임스페이스로 설정해 Service와 StatefulSet을 감시합니다. 라우터에는 list/watch와 `statefulsets/scale`의 get/update만 부여합니다. 전체 패치 거부 경고 후 UpdateScale을 사용하는 것이 정상입니다. `demo.test` 로그인 패킷을 두 번 보내면 매번 0 → 1 → 0으로 변경됩니다. Python TCP 백엔드는 Pod가 바뀌어도 같은 PVC의 카운터를 증가시킵니다. StatefulSet을 삭제해도 PVC 바인딩이 유지됩니다. 콘솔·API 저장소와 주소는 픽스처의 입력값으로만 사용합니다.

공통 런타임 계약, Compose 렌더링·가져오기와 월드 보존, 독립 실행 CLI E2E, API·콘솔 회귀 테스트를 유지합니다. Kubernetes 권한 거부, 시간 초과, 네임스페이스 격리, 재시도, 리비전 충돌, 동시 자동 시작을 검증합니다. 배포 패키지에서 최초 초기화, 업그레이드, 실제 Job, CLI·브라우저 경로를 테스트합니다. Longhorn을 사용하는 k3s와 MicroK8s 순차 검증, arm64 이미지, 게임 접속, 노드 장애, 재접속과 월드 복구 증빙은 #1058에서 진행합니다.
