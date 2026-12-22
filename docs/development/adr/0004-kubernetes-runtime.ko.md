# ADR-0004 · 선택형 Kubernetes 런타임

[#641](https://github.com/smallmiro/minecraft-server-manager/issues/641)에서 채택한 설계다. 구현과 배포판별 지원 검증은 따로 추적한다. [ADR-0001](0001-container-runtime-ports.md), [ADR-0002](0002-world-server-assignment.md), [ADR-0003](0003-server-spec.md)의 결정을 확장한다.

## 배치와 권한

`MCCTL_RUNTIME`을 생략하면 `docker-compose`를 사용한다. 조합 지점에서 `kubernetes`를 명시적으로 선택하고 알 수 없는 값이나 불완전한 설정은 로컬 저장소를 열기 전에 거절한다. 운영자가 클러스터, 컨텍스트, 서로 다른 네임스페이스 이름 세 개, StorageClass, 용량, 외부 관리용 HTTPS API와 콘솔 URL, 게임 호스트명, 고정 라우터 주소를 준비한다. Longhorn 설치와 MetalLB 주소 풀 설정은 별도로 진행한다. 앱마다 별도 계정을 사용한다.

| 위치 | 역할 | 영속 데이터 |
| --- | --- | --- |
| 관리자 PC | CLI는 외부 `MCCTL_API_URL`에 `MCCTL_API_KEY`를 `X-API-Key` 헤더로 보낸다. 브라우저는 콘솔에 접속한다. | 관리 작업에 클러스터 SQLite와 kubeconfig가 필요 없다. |
| `mc-console` | 콘솔 BFF는 내부 API(예: `http://mcctl-api.mc-control:5001`)를 호출한다. Kubernetes 리소스에는 접근하지 않는다. | 전용 RWO PVC의 `mcctl.db`에 계정·세션·서버별 권한을 저장한다. 초기화 시 마운트한 Secret을 읽어 빈 저장소에 최초 관리자를 만든다. 실패 시 기동을 중단하며 업그레이드 때 기존 인증 정보를 덮어쓰지 않는다. |
| `mc-control` | 단일 쓰기 주체인 API와 라우터를 별도 Deployment로 배치한다. playit 에이전트는 선택 사항이다. | API만 `mcctl-state`(RWO)를 마운트한다. 업그레이드 중에도 쓰기 주체가 하나가 되도록 Recreate를 사용한다. |
| `mc-servers` | 내부 Service, StatefulSet, Secret, Job과 서버 데이터 | 설정과 차원 데이터를 포함한 서버 데이터 디렉터리를 월드별 고정 RWO PVC에 둔다. |

DNS, RoleBinding, `KUBE_NAMESPACE`에 실제 네임스페이스 이름을 넣는다. MetalLB를 거치는 LAN, Tailscale, 선택형 playit은 모두 라우터 Service의 TCP 25565로 연결한다. RCON은 내부에서만 사용한다. 라우터는 Service와 StatefulSet을 감시하고 `spec.serviceName`으로 호스트명 주석이 있는 Service와 연결한다. 변경 권한은 scale 하위 리소스에만 부여한다. [라우터 1.57.4](https://github.com/itzg/mc-router/blob/v1.57.4/server/k8s.go)가 먼저 시도하는 전체 패치를 거부하고 UpdateScale로 재시도하는지 검증한다. API에는 서버 네임스페이스의 관리 리소스, Pod, 로그, Job에 대한 별도 Role을 부여한다. 두 계정 모두 클러스터 전체 워크로드 조회 권한이 필요 없다. 해당 네임스페이스에는 신뢰할 수 있는 워크로드만 배치한다.

## 포트와 전환 대상

- CLI의 `commands/lifecycle.ts`, `logs.ts`, `rcon.ts`, `lib/prompts/server-select.ts`와 공유 `docker/index.ts`는 상태, 존재 여부, 목록, 헬스, 로그 또는 통계를 동기로 조회한다. 호스트 전용 경로는 Compose에서 유지한다. 외부 관리 요청은 인증된 HTTP로 보내고 API 유스케이스는 주입된 런타임 포트의 비동기 메서드를 쓴다. 서버, 설정, 플레이어, 스냅샷 핸들러의 직접 Docker 호출을 교체한 후 해당 기능을 활성화한다.
- 현재 CLI DI 컨테이너가 감사 로그, 백업 일정, 스냅샷 저장소를 연다. Kubernetes에서는 API 컨테이너가 이 저장소와 플레이어 세션을 담당한다. CLI console init/user와 콘솔의 `lib/db.ts`가 참조하던 호스트 경로를 분리하고 클러스터 인증 정보는 콘솔만 소유한다. 원격 호출 실패 시 클라이언트가 PM2, Docker, 서버 파일, SQLite로 우회하지 않는다.
- Kubernetes 호출은 어댑터에 둔다. 지정한 네임스페이스 안에서 이름과 소유권 라벨을 확인한다. 목표 복제본이 0이면 정지, 1인데 Pod 준비 전이면 시작 중, 준비되면 실행 중이다. 부재를 확인했을 때만 404를 반환한다. 관리 요청 인증 실패는 401/403이다. Kubernetes 접근 거부, 통신 실패, 시간 초과는 민감 정보를 제거한 별도 원인을 담은 `RuntimeUnavailableError`(503)로 처리한다. 연결 종료 시 로그 읽기를 취소한다. RCON에는 내부 Service와 Secret 참조를 사용한다.
- API가 지원 기능을 알리고 미지원 작업을 거절한다. 두 클라이언트에는 호스트 기능을 사용할 수 없는 이유를 표시한다. 두 런타임의 공통 계약, Compose 렌더링과 레거시 가져오기, 수명 주기, 로그 취소, 감사 로그·일정 쓰기, 콘솔 로그인, 백업과 월드 보존을 회귀 검증한다.

## 소유권과 재시도

ServerSpec 저장소가 원본 문서와 리비전을 관리한다. 클러스터 문서는 네임스페이스 내 ConfigMap에 저장하고 resourceVersion으로 동시 변경을 감지한다. 인증 정보는 Secret 참조로 유지한다. 서버 ID에서 DNS 규칙을 따르는 고정 이름을 만들고 관리 리소스에 소유자와 서버 식별 라벨을 붙인다. 이름 충돌과 오래된 리비전은 거절한다(409). 저장된 리비전으로 PVC, Secret, Service, StatefulSet을 멱등하게 적용한다. 재시도 시 기존 인증 정보와 실제 복제본 수를 보존한다. PVC에 워크로드 소유자 참조를 달지 않아 정지·삭제 후에도 보존한다.

API가 월드와 서버의 일대일 배정을 강제한다. 이전, 복원, 오프라인 백업 전에 영속 작업 잠금을 획득하고 경합하는 시작 요청과 중복 Job을 거절한다. 경로를 해제하고 정지된 워크로드를 삭제한 다음 Pod 종료를 확인하고 PVC를 사용한다. 이전 라우터 요청이 뒤늦게 와도 스케일을 변경할 수 없어야 한다. 임시 복사본을 검증하고 롤백할 원본을 보존한다. 실패한 작업은 ID로 재개한다. Job 종료와 데이터 일관성을 확인한 후에만 잠금을 풀고 워크로드와 경로를 복구한다. RWO만으로는 같은 노드의 동시 쓰기를 막을 수 없다.

## 개발 검증

네임스페이스 관리와 사용자 가장 권한이 있는 일회용 컨텍스트에서 저장소 루트 기준으로 `python3 e2e/kubernetes/smoke.py --context dev --storage-class local-path`를 실행한다. 고유 네임스페이스 세 개를 만들고 종료 시 삭제를 요청한다. 교차 네임스페이스 권한, 테스트 백엔드로의 프로토콜 로그인, 0에서 기동 후 정지, PVC 보존을 검사한다. 게임 포트를 외부에 공개하지 않는다. 콘솔과 API는 계정 및 저장소 계약으로 표현한다. 전체 브라우저·CLI 경로, arm64 이미지, Longhorn 재연결, 두 배포판과 외부 게임 경로는 [#1058](https://github.com/smallmiro/minecraft-server-manager/issues/1058)에서 검증한다.
