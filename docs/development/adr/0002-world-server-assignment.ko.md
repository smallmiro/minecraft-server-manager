# ADR-0002: `LEVEL`에서 도출하는 월드–서버 할당

| | |
|---|---|
| **상태** | 승인됨 (2026-10-23), #670에서 구현 |
| **이슈** | [#670](https://github.com/smallmiro/minecraft-server-manager/issues/670) (Hardening A4, 결정 D-2), 마일스톤 M3 (#644), 에픽 #640, #715 S4(`lock.sh` 제거) 포함 |
| **변경 사항** | [ADR-0001](0001-container-runtime-ports.md): `IWorldAssignmentPort` 확정 |
| **관련 항목** | #652 / PR #741 (삭제 시 월드 유지), #655 (A5, 서버 내부 월드 마이그레이션), #656 (env 파서 통합), #669 (A7), #732 (S3, 백업 어댑터, 엄격한 런타임 조회), #734 (S5, `mcctl.sh` 제거), #736 (S9, v3.0.0) |

## 배경

- D-2 규칙 R1–R7(#670 참고)은 강제되지 않았습니다. `lock.sh`는 `world assign`에서만 `worlds/.locks/<world>.lock`을 작성했습니다. 어떤 시작 경로도 이를 읽지 않았고, `create`와 `delete`는 이를 작성하거나 해제하지 않았으며, 잠금은 24시간 후 만료되었고, 만료된 잠금은 해제할 수 없었으며(`set -e` + 종료 코드 2), `WorldRepository.getLockStatus`는 읽을 수 없는 잠금을 "잠기지 않음"으로 처리했습니다.
- 실제로 중요한 할당은 `servers/<n>/config.env`에 있는 각 서버의 `LEVEL`입니다. 이 값이 컨테이너가 여는 월드 디렉터리를 결정합니다.
- `WorldManagementUseCase`는 `ShellAdapter.serverStatus`를 통해 서버 상태를 읽었는데, `mcctl.sh status`가 그 인수를 무시하므로 검사가 항상 실패했고 서버 실행 중에도 `LEVEL`이 변경되었습니다.
- 월드 삭제, API 월드 초기화, 설정 스냅샷 복원, `mcctl migrate`는 어떤 서버가 월드를 사용하는지 확인하지 않았습니다.

## 결정

1. **`LEVEL`이 유일한 기준 정보입니다(R5).** 서버의 월드는 `resolveWorldName(env)`입니다(`LEVEL`, 그다음 레거시 `WORLD_NAME`, 둘 다 없으면 itzg의 `world`). 다른 기록은 없습니다. 서버의 `config.env`를 삭제하면 해당 월드가 해제됩니다(R3).
2. **`IWorldAssignmentPort`는 포트로 유지됩니다**(#715: 새 포트 없음, 메서드 추가는 허용). v2 계약은 유지됩니다: `getAssignment`(사용 중단)와 `listAssignments`(`WorldAssignment[]`, `internal`은 선택). #670은 `snapshot`(미확정 서버 포함), `preview`, `release`(#715에서 요청한 할당 해제 메서드)를 추가합니다. 호출자는 `snapshot`을 `holdersOf`와 함께 사용합니다.
3. **규칙은 순수 도메인 함수입니다**(`shared/src/domain/services/worldAssignment.ts`). 따라서 향후 어댑터(k8s, `IServerSpecRepository`)도 이를 재사용합니다. 어댑터는 `config.env`를 읽고 쓰기만 하며, 쓰기 직전에 새 스냅샷으로 `checkAssign`을 실행합니다.
4. **Fail-closed(R7).** `config.env`를 읽을 수 없거나, 확인된 월드가 `EXISTING_WORLD_NAME_PATTERN`을 통과하지 못하거나, 월드 또는 `EXTRA_ARGS` 값이 Compose에 의해 보간되거나, `--universe`가 지원되지 않는 위치를 가리키면 서버는 *미확정* 상태입니다. 미확정 서버가 하나라도 있으면 모든 할당 변경과 모든 월드 삭제/초기화가 거부됩니다. 목록 조회는 계속 동작하며 경고를 표시합니다.
5. **월드는 중지된 서버에서만 변경됩니다.** 할당, 해제, `world new --server`, `config LEVEL|WORLD_NAME`, PATCH `level`, 스냅샷 복원, 마이그레이션은 런타임 상태가 `running`, `paused`, `restarting`, `created`이면 거부됩니다. 서버를 자동으로 중지하지 않으며, `force`로도 이를 우회할 수 없습니다.
6. **`world release` = 기본 월드로 되돌림.** 월드를 점유한 서버는 자신의 기본 월드 `<server>`(`create-server.sh`가 작성하는 `LEVEL`)로 전환됩니다. `--force`는 허용되지만 무시됩니다.
7. **`worlds/.locks`는 무시됩니다**: mcctl은 이를 읽거나, 쓰거나, 생성하거나, 삭제하지 않습니다. `mcctl init`도 더 이상 생성하지 않습니다. 사용자가 삭제해도 됩니다.
8. **중복은 보고만 하고 수정하지 않습니다**: `mcctl world list`, `GET /api/worlds`(`assignmentWarnings`), 콘솔 월드 페이지에서 보고합니다. 시작 경로는 변경되지 않습니다.
9. **`lock.sh`와 `lock.bats`는 삭제됩니다.** #734에서 `mcctl.sh`가 삭제되기 전까지 `mcctl.sh world`는 제거 안내 메시지를 출력했습니다.
10. **`world delete --force`는 더 이상 서버가 사용 중인 월드를 삭제하지 않습니다**. `--force`는 확인 프롬프트만 건너뜁니다.
11. **CLI/API 동시 변경**: 검사 후 쓰기 사이의 경쟁 상태는 허용합니다(사람이 수행하며 밀리초 단위 구간). 결과는 `findDuplicates`가 보고합니다. 뮤텍스 파일은 사용하지 않습니다.

## 할당 모델

| 경우 | 규칙 |
|------|------|
| 일반 서버 | `resolveWorldName(env)`를 점유합니다. `LEVEL`이 설정되지 않으면 `world`를 점유합니다. |
| 월드 폴더 | 월드 이름 하나는 `<w>`, `<w>_nether`, `<w>_the_end` 세 폴더를 포함합니다(월드 삭제 시 세 폴더 모두 제거). 점유 서버는 자신의 `LEVEL`과 `LEVEL_nether`/`LEVEL_the_end`를 포함하며, 두 이름이 폴더를 공유하면 충돌합니다. `holdersOf`, 삭제, 초기화, `listWorlds().servers`, 중복 보고는 모두 이 규칙 하나를 사용하므로, 사용 중인 `w`의 `w_nether` 삭제, `LEVEL=w_nether`가 사용 중일 때 `w` 삭제, 레거시 `LEVEL=w_nether`의 `w_nether_nether` 삭제는 거부됩니다. `assign`은 `_nether` 또는 `_the_end`로 끝나는 이름을 거부합니다(`invalid_world`). |
| 레거시 이름 | `WORLD_NAME`은 지금처럼 읽히며 포트가 쓰지 않습니다. 기존 값은 `EXISTING_WORLD_NAME_PATTERN`(`/`, `\`, `.`/`..`, 따옴표, 제어 문자 불가)으로 검사하므로 `My World`나 `world.old` 같은 이름도 계속 동작합니다. 새 `LEVEL`은 `WORLD_NAME_PATTERN`과 일치해야 합니다. |
| 보간 | Compose는 따옴표가 없거나 큰따옴표로 묶인 env_file 값은 보간하지만 작은따옴표로 묶인 값은 보간하지 않습니다. `LEVEL=${MC_WORLD:-x}` 또는 `LEVEL="$W"`는 미확정이며, `LEVEL='cash$world'`는 문자 그대로의 이름입니다. |
| 서버 내부 월드 (D-1) | 실제 적용되는 `EXTRA_ARGS`는 템플릿의 `env_file` 순서를 따릅니다: 서버의 `config.env`가 우선하며(빈 값이라도), 없으면 `servers/global.env`입니다(값 없는 `EXTRA_ARGS` 줄은 플랫폼 `.env` 값을 가져오며, 이 값도 같은 보간 검사를 받습니다). `--universe /worlds`(끝의 슬래시나 `=` 유무와 무관)는 `worlds/`를 의미하고, `--universe`가 없거나 `/data` 또는 `.`이면 월드가 `servers/<n>/data/<LEVEL>`에 있음을 의미하며(`internal: true`), 그 밖의 위치는 미확정입니다. 내부 서버는 자신의 이름을 **예약**하며, #655에서 마이그레이션될 때까지 `assign`/`release`는 이를 거부하고(`internal_world`), `worlds/<w>`의 삭제/초기화는 이를 무시합니다. |
| 서버 디렉터리 | `ServerRepository.listNames`와 같은 필터: `_`로 시작하지 않고 `config.env`를 포함하는 디렉터리입니다. |

## 포트와 어댑터

```ts
// shared/src/domain/services/worldAssignment.ts  (pure, no I/O)
interface WorldAssignment { world: string; server: string; internal?: boolean } // absent = false (v2 shape)
interface WorldAssignmentSnapshot { assignments: WorldAssignment[]; undetermined: string[] }
type WorldAssignmentErrorCode = 'invalid_world' | 'server_not_found' | 'conflict' | 'undetermined'
  | 'internal_world' | 'not_assigned' | 'default_world' | 'server_running';
class WorldAssignmentError extends Error { code; servers: string[] }

holdersOf(s, world, { includeInternal = true }): string[]
checkAssign(s, world, server, { newServer = false }): WorldAssignmentError | null
planRelease(s, world): { server; fallback } | WorldAssignmentError
checkRemoval(s, world): WorldAssignmentError | null      // world delete
checkReset(s, server): WorldAssignmentError | null       // API world reset
checkProposed(s, server): WorldAssignmentError | null    // snapshot restore, migrate
findDuplicates(s): { world; servers }[]                  // groups of servers sharing a folder
formatAssignmentWarnings({ duplicates, undetermined }): string[]

// shared/src/application/ports/outbound/IWorldAssignmentPort.ts
interface IWorldAssignmentPort {
  /** @deprecated v2: holder of the world's folders or null; rejects undetermined instead of null. */
  getAssignment(world: string): Promise<string | null>;
  listAssignments(): Promise<WorldAssignment[]>;              // v2 shape: readable servers only
  snapshot(): Promise<WorldAssignmentSnapshot>;               // + undetermined; rejects only when servers/ cannot be listed
  preview(server: string, configEnv: string): Promise<WorldAssignmentSnapshot>; // writes nothing
  previewPlatformEnv(dotenv: string): Promise<WorldAssignmentSnapshot>;          // platform .env replaced; writes nothing
  assign(world: string, server: string): Promise<void>;       // checkAssign on a fresh snapshot; no-op if held
  release(world: string): Promise<{ server: string; fallback: string }>;
}
```

- `checkAssign` 순서: `invalid_world`, `undetermined`, `server_not_found`, `internal_world`, `conflict`(내부 서버를 포함한 다른 점유 서버). `newServer`(생성)는 두 서버 검사를 건너뜁니다.
- `planRelease` 순서: `undetermined`, `not_assigned`, `conflict`(중복), `internal_world`, `default_world`, 그다음 `checkAssign(fallback, holder)`. 유스케이스는 `worlds/<holder>`가 이미 존재하는지 보고하며(`fallbackExists`), 존재하지도 않고 할당되지도 않은 월드의 해제는 "찾을 수 없음"입니다.
- `checkReset` 순서: `undetermined`, `server_not_found`, `internal_world`, `conflict`(같은 월드 계열을 점유한 다른 비내부 서버).
- **어댑터**: `ConfigEnvWorldAssignmentAdapter(paths)`는 `parseEnvDocument`로 읽고, `applyEnvChanges` + `writeFileAtomic`으로 `LEVEL`을 쓰며 파일 모드를 유지합니다. 다른 줄은 바이트 단위로 동일하게 유지됩니다. `server_running`은 어댑터가 아니라 유스케이스에서 발생시킵니다.
- **필요한 모든 곳에서 같은 파서 사용**: API 초기화 라우트는 `planWorldReset`이 반환한 월드를 삭제하고, `listWorlds().servers`도 같은 스냅샷에서 가져오므로, 따옴표나 주석이 붙은 `LEVEL`도 검사와 작업에서 동일하게 읽힙니다. API `ConfigService`의 표시용 파서는 #656까지 유지됩니다.

### 호환성 (v2.x, #715)

- 생성자에는 선택적 후행 매개변수만 추가됩니다: `WorldManagementUseCase(…, assignments?, runtime?)`, `CreateServerUseCase(…, modSource?, assignments?)`, `ConfigSnapshotUseCaseImpl(…, collector, assignments?, runtime?)`, `WorldRepository(paths?, assignments?)`(기본값: config.env 어댑터). 할당 포트가 없으면 모든 할당 변경, 월드 삭제, 서버 생성, `config.env` 복원이 거부되며(`undetermined`), 런타임 포트가 없으면 월드 변경이 거부됩니다.
- `IWorldManagementUseCase.assignWorldByName`에 선택적 `{ requireExisting }`(기본값 `true`)이 추가됩니다. 결과에는 `errorCode`가 추가되고, `WorldReleaseResult`에는 `fallbackWorld`와 `fallbackExists`가 추가됩니다. `WorldManagementUseCase`에는 `planWorldReset`과 `getAssignmentReport`가 추가됩니다.
- `isLocked`/`lockedBy`는 이제 "할당됨"을 의미합니다(`WorldRepository`가 호출마다 스냅샷 하나로 `World.lockTo()`를 채웁니다). `findAllWithServerStatus`는 컨테이너가 없으면 `available`이 아니라 `stopped`로 매핑합니다.
- 사용 중단, #736에서 제거 예정: `IWorldAssignmentPort.getAssignment`, `IShellPort`/`ShellAdapter`의 `worldAssign`, `worldRelease`, `worldList`(대체 항목을 알려 주는 실패 결과를 반환하며 스크립트를 실행하지 않음), `serverStatus`, `WorldRepository.getLockStatus`(파생 값, `pid`는 undefined), `WorldLockData`, `Paths.locks`, `Paths.lockFile`.

### 컴포지션 루트

| 루트 | 연결 |
|------|--------|
| CLI `Container` | `worldAssignmentPort`와 `containerRuntime` getter를 `WorldRepository`, `WorldManagementUseCase`, `CreateServerUseCase`, `ConfigSnapshotUseCaseImpl`에 전달합니다. |
| API | 아직 컨테이너 플러그인이 없습니다(D2). `lib/world-use-case.ts`(`createWorldUseCase`, `worldFailure`)가 어댑터와 `DockerComposeRuntimeAdapter`를 생성하고, 서버 생성 라우트는 `checkAssign`용 어댑터를 생성하며, `services/config-snapshot-service.ts`는 두 포트를 모두 전달합니다. D2에서 이들을 해당 플러그인으로 옮깁니다. |

## 적용 지점 (R1, R6, R7)

| 진입점 | 검사 |
|-------|-------|
| `mcctl create [--world W]`, 대화형 생성 | `create-server.sh` 실행 전 `checkAssign(snapshot, W ?? <name>, <name>, { newServer: true })`. 비어 있는 `worlds/<name>`을 사용하는 것은 계속 허용됩니다. |
| API `POST /api/servers` | 같은 검사(`listWorlds()` 블록과 그 `ShellAdapter`를 대체). |
| `mcctl world assign`, API `POST /api/worlds/:name/assign` | `assignWorldByName`: `checkAssign` → 런타임 검사 → `assignments.assign`. 월드가 `worlds/`에 존재해야 합니다. |
| `mcctl config <srv> LEVEL\|WORLD_NAME <v>` | 실제 적용되는 월드(`LEVEL`, 없으면 `WORLD_NAME`)가 바뀔 때만: `assignWorldByName(newWorld, srv, { requireExisting: false })`. `LEVEL`이 설정된 상태에서의 `WORLD_NAME`은 아무것도 바꾸지 않으며 이전처럼 기록됩니다. |
| `mcctl config <srv> EXTRA_ARGS <v>` | `checkConfigChange`(`checkConfigEnvChange`): 제안된 `config.env`가 서버의 월드나 위치(`--universe`)를 바꾸면 `checkProposed`와 서버 중지가 필요합니다. API PATCH config에는 `EXTRA_ARGS` 필드가 없습니다. |
| `level`이 변경된 API PATCH `/api/servers/:name/config` | 다른 필드를 쓰기 전에 `assignWorldByName(level, name, { requireExisting: false })`를 실행하고, 이후 `level`은 설정 업데이트에서 제외됩니다. 다른 필드로는 `LEVEL` 줄을 주입할 수 없습니다(#726). |
| `mcctl world new --server`, `serverName`이 포함된 API `POST /api/worlds` | 디렉터리를 생성하기 **전에** 런타임 검사와 `checkAssign`을 수행한 뒤 `assignments.assign`을 실행하며, `start`는 `runtime.start`를 사용합니다. `SEED`는 같은 `config.env` 쓰기에서 `LEVEL`과 함께 기록됩니다: `assignments.assign(world, server, { seed })`(#734). config.env에 담을 수 없는 시드는 디렉터리 생성 전에 거부됩니다. |
| `mcctl world release`, API `POST /api/worlds/:name/release` | `planRelease` → 점유 서버의 런타임 검사 → `assignments.release`. |
| `mcctl world delete`, API `DELETE /api/worlds/:name` | `checkRemoval`: 비내부 서버가 해당 폴더 중 하나를 사용 중이거나 미확정 항목이 있으면 거부됩니다. `--force`/`?force`로 더 이상 우회할 수 없습니다. |
| API `POST /api/servers/:name/world/reset` | `planWorldReset`(`checkReset`)을 수행하고, 라우트는 반환된 월드를 삭제합니다. |
| 설정 스냅샷 복원 (CLI, API `POST …/config-snapshots/:id/restore`) | `config.env`: `checkConfigEnvChange`(`preview` + `checkProposed`, 할당이 바뀌면 `force` 값과 관계없이 런타임 검사). `docker-compose.yml`(js-yaml로 파싱): `environment`에서 `LEVEL`, `WORLD_NAME`, `EXTRA_ARGS`를 설정하거나, `/worlds` 또는 `/data` 매핑이나 `env_file` 목록(또는 순서)이 현재 파일과 다르거나, 파싱할 수 없으면 거부됩니다. API는 409로 응답합니다. |
| `EXTRA_ARGS`를 변경하거나 제거하는 API `PUT /api/platform-settings` | 플랫폼 값은 이를 상속하는 서버(`servers/global.env`에 값 없는 키만 있고 자체 값이 없는 서버)에 적용됩니다. `previewPlatformEnv` + `checkSnapshotChange`: 할당이 바뀌는 모든 서버는 `checkProposed`를 통과하고 중지되어 있어야 하며, 그렇지 않으면 `servers`와 함께 409를 반환합니다. 보간된 값은 상속 서버를 미확정 상태로 만들므로 거부됩니다. |
| `mcctl migrate worlds` | 월드 데이터를 옮기기 전에 새 `config.env`를 먼저 생성하고 `preview` + `checkProposed`로 검사합니다. |

- **런타임 검사**: `checkServerStopped(runtime, server)`는 `runtime.getStatus('mc-<server>')`를 호출합니다(D1 명명 규칙, D4에서 `ServerName`으로 전환). **알려진 제한 사항**: D1에서는 `not_found`가 "런타임에 연결할 수 없음"도 의미하므로 이 경우 검사를 통과하며, Docker를 조회할 수 없을 때 실행 중인 서버가 변경될 수 있습니다. 예외가 발생하면 `undetermined`로 매핑됩니다. 후속 작업: #732의 엄격한 런타임 조회가 병합되면 이 호출을 교체합니다(A7, #669).
- **결과와 HTTP**: 결과에는 `errorCode`가 포함되며, API 라우트는 `worldFailure`를 사용합니다: `invalid_world` → 400, `server_not_found` 또는 존재하지 않는 월드 → 404, 그 밖의 모든 코드 → 409. 메시지에는 차단 중인 서버와 다음 단계가 표시됩니다.
- `mcctl start`, API 시작, `startAll`, mc-router 자동 시작은 **제한하지 않습니다**: 설정에서 R1을 강제하면 두 서버는 기존 중복을 통해서만 월드를 공유할 수 있으며, 이는 보고됩니다.

## `worlds/.locks`와 백업

- 어떤 것도 `.locks`를 읽거나 쓰지 않으며, `WorldRepository.delete`도 더 이상 잠금 파일을 삭제하지 않습니다. 기존 파일은 무해하며(`listNames`는 점으로 시작하는 디렉터리를 건너뜀), `rm -rf worlds/.locks`도 안전합니다. 다운그레이드도 무해합니다. 이전 잠금 코드는 아무것도 강제하지 않았기 때문입니다.
- 백업(#732): `.locks`를 제외 목록에 유지하여 백업, 복원, 생성, 삭제 어느 것도 되지 않도록 합니다. `worlds/`를 복원해도 `servers/*/config.env`는 건드리지 않으므로 복원 후에도 할당이 유지됩니다.

## 보고와 콘솔

- `mcctl world list`는 `assigned: a, b`(또는 `unassigned`)를 표시하고 중복 월드와 미확정 서버마다 경고를 하나씩 출력합니다(`formatAssignmentWarnings`, `--json` 출력은 변경 없음, 경고는 stderr로 출력). `mcctl status`는 변경되지 않습니다(#655).
- `GET /api/worlds`에 `assignmentWarnings: string[]`(같은 문구)이 추가됩니다. `POST /api/worlds/:name/release`는 `fallbackWorld`와 `fallbackExists`를 반환합니다.
- 콘솔: 월드 페이지는 `assignmentWarnings`를 하나의 경고 `Alert`로 표시하고, `WorldCard`는 할당된 월드에 "Assigned" 레이블을 붙이며 중복 월드에는 "Assigned to N servers"를 표시합니다. `AssignWorldDialog`는 실행 중인 서버를 비활성화합니다. BFF는 API 응답 전체를 전달합니다.

## 테스트

- `lock.bats`는 다음과 같이 대체되었습니다: "다른 서버는 점유된 잠금을 가져갈 수 없음" → R1 `conflict` 테스트(어댑터, 유스케이스, API, CLI), 잠금 해제/강제 → `release` 테스트, 만료된 잠금 → `undetermined` 테스트(TTL 없음).
- 도메인(`worldAssignment.test.ts`), 임시 디렉터리 기반 어댑터(`ConfigEnvWorldAssignmentAdapter.test.ts`: global.env/.env 상속, `--universe` 위치, 보간, EISDIR), 모의 포트를 사용한 유스케이스, API 라우트(`worlds-assignment.test.ts`, `server-config.test.ts`, `servers-world-validation.test.ts`, `config-snapshots.test.ts`), CLI 명령(`world-assignment.test.ts`), 콘솔 컴포넌트.

## 결과

- **+** 기준 정보가 하나뿐입니다. TTL도, 만료된 잠금도, 백업하거나 k8s 볼륨으로 마이그레이션할 잠금 파일도 없습니다.
- **+** 규칙이 순수 함수이므로 ServerSpec 또는 k8s 어댑터(D5, #641)는 읽기와 쓰기만 다시 구현하면 됩니다.
- **−** 손상되었거나 보간된 `config.env`가 하나라도 있으면 수정될 때까지 모든 할당 변경이 차단됩니다(의도된 동작, R7).
- **−** 프로세스 간 경쟁 상태는 방지하지 않고 허용합니다. #732/#669 전까지는 Docker를 조회할 수 없을 때 런타임 검사가 통과됩니다.
- **−** 기존 중복은 사용자가 해결할 때까지 계속 실행됩니다.
