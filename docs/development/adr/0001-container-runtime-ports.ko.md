# ADR-0001: 컨테이너 런타임 포트와 Docker 어댑터

| | |
|---|---|
| **상태** | 제안됨 (2026-10-23) |
| **이슈** | [#654](https://github.com/smallmiro/minecraft-server-manager/issues/654) (Hardening D1), 마일스톤 M2 (#643), 에픽 #640 |
| **이 ADR을 변경하는 후속 작업** | #665 (D4, [포트 경계 정리](#port-boundary-cleanup-665-d4)), #669 (A7), C2, #675 (D5), #641 (k8s 어댑터), #732 (S3, [백업 포트](#backup-port-732-s3)), #670 (A4: `IWorldAssignmentPort` 최종안, [ADR-0002](0002-world-server-assignment.md)), #735 (S7, [서버 삭제](#script-removal-s7-delete-serversh-735)) |
| **사용처** | #667 (D2, API), #668 (D3, CLI), #666 (E3, 계약 테스트), #715 (스크립트 제거) |

## 배경

- `platform/services/shared/src/docker/index.ts`는 **48개의 자유 함수**를 export합니다. CLI와 mcctl-api가 이를 직접 import하므로 두 번째 런타임을 끼워 넣을 접점이 없습니다.
- CLI와 mcctl-api는 약 20곳에서 직접 `docker`를 실행하기도 합니다(`cli/src/lib/shell.ts`, `cli/src/lib/rcon.ts`, `mcctl-api/src/lib/rcon.ts`, `mcctl-api/src/routes/servers.ts` 등; [직접 호출 지점](#direct-call-sites) 참조).
- 기존 포트(`IShellPort`, `IRconPort`, `IServerRepository`)는 상태, 로그, exec, 수명 주기, 통계를 전혀 다루지 않습니다.
- k8s 어댑터(#641)는 나중에 호출 지점을 다시 수정하는 방식이 아니라 *추가*하는 방식으로 작성해야 합니다.

이 이슈는 **구조 변경만(Tidy First)** 다룹니다. 런타임 동작, argv, 반환값, 타이밍은 그대로 유지됩니다.

## 결정 요약

1. **D1의 런타임 포트 6개**: `IContainerRuntimePort`, `IServerConsolePort`, `IRouterStatusPort`, `IPlayitAgentPort`, `IHostnameRegistrarPort`, `IRuntimeEnvironmentPort`.
2. **메서드 규칙**: 현재 호출 지점이 옮겨 갈 메서드만 포트에 넣습니다. 즉, `docker/index.ts`의 함수이거나 D2/D3에서 마이그레이션할 CLI 또는 API의 직접 `docker` 호출이어야 합니다. 향후 k8s나 #715 작업에만 필요한 메서드는 연기합니다. D1은 D2와 D3가 shared를 수정하지 않고 병렬로 작업할 수 있도록 포트 표면을 고정합니다(SYNC-3).
3. **`IServerSpecRepository`와 `IWorldAssignmentPort`는 타입 전용 파일로 예약됩니다.** 이슈에서 이들을 "interface only"로 요구하므로, D1은 초안 시그니처로 이를 생성하고 잠정적이라고 표시합니다. D1에서는 구현도 호출자도 없습니다. 이들의 형태는 아직 확정되지 않은 설계(ServerSpec 스키마, §9.2; A4 할당 모델)에 따라 달라지므로 D5와 A4에서 다시 작성할 수 있습니다. [예약된 포트](#reserved-ports)를 참조하십시오. 현재는 둘 다 확정되었습니다. `IWorldAssignmentPort`는 [ADR-0002](0002-world-server-assignment.md)(#670)에서, `IServerSpecRepository`는 [ADR-0003](0003-server-spec.md)(#675)에서 확정되었습니다.
4. **두 번째 어댑터가 생길 때까지 계약은 잠정적입니다.** #641에서 k8s 어댑터를 추가하기 전까지 D4, A7, C2, D5에서 시그니처를 변경할 수 있습니다. 모든 호출 지점은 TypeScript 컴파일러가 찾아냅니다. 변경할 때마다 이 ADR을 갱신합니다.
5. **현재 동기 코드는 동기로 유지합니다.** `execSync`/`spawnSync`/`execFileSync` 기반 메서드는 동기로 유지합니다. 현재 비동기인 메서드는 비동기로 유지합니다. C2에서 포트 전체를 `Promise`로 전환합니다.
6. **오류 모델은 변경되지 않습니다**: 현재와 똑같이 센티널(`'not_found'`, `'unknown'`, `''`, `null`, `false`, `'-'`)과 예외를 던지지 않는 결과 객체를 사용합니다. A7에서 `RuntimeUnavailableError`를 추가할 때까지 "판단 불가"와 "부재"는 구분되지 않습니다.
7. **D1에서 워크로드 이름은 Docker 컨테이너 이름입니다**(`mc-<server>`, `mc-router`, `playit-agent`). 그래야만 facade 래퍼가 변환 없이 위임할 수 있고, #720 argv 테스트(`docker-shell-injection.test.ts`)가 변경 없이 계속 통과합니다. D4에서 `mc-` 규칙을 어댑터로 옮기고 매개변수를 `ServerName`으로 바꿉니다. #665에서 완료: 매개변수가 `ServerName | string`으로 확장되었습니다([포트 경계 정리](#port-boundary-cleanup-665-d4) 참조).
8. **포트당 어댑터 클래스 하나.** Docker 클래스는 하나의 모듈 `infrastructure/adapters/DockerComposeRuntimeAdapter.ts`에 있으며 private `docker inspect` 헬퍼를 공유합니다. Avahi는 별도 파일을 가집니다. 하나의 클래스로 모든 포트를 구현할 수는 없습니다. `start()`/`stop()`(playit)이 `start(name)`/`stop(name)`(런타임)과 충돌하고, `getHealth()`(라우터)가 `getHealth(name)`과 충돌하기 때문입니다.
9. **`docker/index.ts`는 레거시 facade가 됩니다.** 48개 export를 모두 같은 시그니처로 유지합니다. 프로세스를 실행하는 말단 함수는 private 어댑터 인스턴스에 한 줄로 위임합니다. 복합 함수는 그대로 두고, 프로세스 헬퍼는 `infrastructure/process.ts`로 옮깁니다. facade는 더 이상 `child_process`를 import하지 않습니다.
10. **싱글턴을 export하지 않습니다.** 컴포지션 루트(D3의 CLI `Container`, D2의 API `container` 플러그인)가 `new`로 어댑터를 생성합니다. private 기본 인스턴스는 facade만 보유합니다.
11. **Lint**: `no-restricted-imports` + `no-restricted-syntax`로 shared, cli, mcctl-api에서 `src/infrastructure/**` 외부의 `child_process`를 금지합니다. 규칙은 **warn**으로 시작하며, 각 패키지의 위반이 0이 되면(D2/D3 이후) 패키지별로 **error**가 됩니다.

## 포트 정의

파일: `platform/services/shared/src/application/ports/outbound/<Port>.ts`. `outbound/index.ts`에서 export하고 `ports/index.ts`에 나열하므로, D2/D3는 패키지 루트에서 import합니다(디렉터리의 나머지와 마찬가지로 파일당 포트 하나). `ContainerStatus` 같은 타입은 `src/types/index.ts`에서 가져옵니다.

```ts
// IContainerRuntimePort.ts
import type { ContainerStatus, HealthStatus, ContainerStats } from '../../../types/index.js';
import type { ServerName } from '../../../domain/value-objects/ServerName.js';

/** Lifecycle result. Never rejects; failure is `success: false`. */
export interface RuntimeActionResult {
  success: boolean;
  stdout?: string;
  stderr?: string;
  error?: string;
}

/**
 * Per-workload runtime operations.
 * `name` is the server (#665): the adapter maps a ServerName to its workload (Docker: `mc-<server>`).
 * A string is the workload name itself (D1 form; @deprecated for servers; not narrowed in v3.0.0, see #667 and #641).
 * D1 contract: "absent" and "runtime unreachable" are NOT distinguished (A7 changes this).
 */
export interface IContainerRuntimePort {
  /** 'not_found' when absent or when the runtime cannot be queried. */
  getStatus(name: ServerName | string): ContainerStatus;
  /** Added by #665: getStatus as an awaited child process, for request paths. */
  getStatusAsync(name: ServerName | string): Promise<ContainerStatus>;
  /** Added by #764: getStats as an awaited child process (null on failure or timeout), for request paths. */
  getStatsAsync(name: ServerName | string): Promise<ContainerStats | null>;
  /** 'none' without a healthcheck, 'unknown' on failure. */
  getHealth(name: ServerName | string): HealthStatus;
  exists(name: ServerName | string): boolean;
  /** Server workloads (mc-* except mc-router), sorted. [] on failure. */
  /** `strict: true` (added by #732): a failed query throws instead of returning []. */
  list(options?: { running?: boolean; strict?: boolean }): string[];
  /** Last `lines` lines (default 50). '' on failure. */
  getLogs(name: ServerName | string, lines?: number): string;
  getStats(name: ServerName | string): ContainerStats | null;
  getUptime(name: ServerName | string): { uptime: string; seconds: number } | null;

  /** Create the workload if missing, then run it. */
  start(name: ServerName | string): Promise<RuntimeActionResult>;
  stop(name: ServerName | string): Promise<RuntimeActionResult>;
  restart(name: ServerName | string): Promise<RuntimeActionResult>;
  /** #735: stop and remove the workload. Absent = success; a runtime that cannot be queried = failure. Server data is not the runtime's. */
  remove(name: ServerName | string): Promise<RuntimeActionResult>;

  /** Timestamped lines since `since`, at most `tail` lines. Rejects on failure. */
  readLogs(name: ServerName | string, options: { since: string; tail: number }): Promise<string[]>;
  /** New output only by default; `options.tail` emits the last N lines first, then follows; `options.follow: false` prints the last `tail` lines (stdout and stderr) and resolves at exit; `options.onExit(code, error?)` reports docker's exit code or a spawn error once, while the promise still always resolves so the v2.x contract holds (#731). */
  followLogs(name: ServerName | string, onChunk: (chunk: string) => void, signal: AbortSignal, options?: { tail?: number; follow?: boolean; onExit?: (code: number | null, error?: Error) => void }): Promise<void>;
}
```

```ts
// IServerConsolePort.ts
import type { PlayerListResult } from '../../../types/index.js';

export interface ConsoleCommandResult { exitCode: number; stdout: string; stderr: string; }
export interface ConsoleEndpoint { host: string; port: number; password: string; }

export interface IServerConsolePort {
  /** `list` via RCON. null when offline or unparseable. */
  listPlayers(name: ServerName | string): Promise<PlayerListResult | null>;
  /** Runs one RCON command. Never rejects (spawn error → exitCode 1, stderr = message).
   *  `signal` (added by #732) is passed to spawn; abort kills the child. */
  command(name: ServerName | string, args: string[], options?: { signal?: AbortSignal }): Promise<ConsoleCommandResult>;
  /** Address and credentials for a direct RCON TCP session (`mcctl rcon`). null when unknown. */
  getEndpoint(name: ServerName | string): Promise<ConsoleEndpoint | null>;
}
```

```ts
// IRouterStatusPort.ts
import type { HealthStatus } from '../../../types/index.js';

export interface IRouterStatusPort {
  /** 'unknown' if the router is not running; else management API probe result. */
  getHealth(): HealthStatus;
  /** Comma-separated router hostnames of a server workload, '-' when none. */
  getHostnames(name: ServerName | string): string;
}

// IPlayitAgentPort.ts
export interface IPlayitAgentPort {
  start(): Promise<{ success: boolean; error?: string }>;
  stop(): Promise<boolean>;
}

// IHostnameRegistrarPort.ts
export type HostnameRegistrarStatus = 'running' | 'installed (not running)' | 'not installed';
/** Added by #675 (ADR-0003). 'skipped' = no/invalid IPv4, registrar missing, or sudo failed. */
export interface HostnameChangeResult { status: 'changed' | 'unchanged' | 'skipped'; reason?: string; }
export interface IHostnameRegistrarPort {
  getStatus(): HostnameRegistrarStatus;
  /** #675: add `<ip> <hostname>` (exact-match check, #660). Never rejects. */
  register(hostname: string, ip: string): Promise<HostnameChangeResult>;
  /**
   * #735: remove the lines that list exactly `hostname` before any comment; 'unchanged' when none does. Never rejects.
   * Command (README sudoers shape, #751): argv, no shell:
   *   sudo -n sed -i '/^[^#]*[[:space:]]<host>\([[:space:]]\|#\|$\)/d' /etc/avahi/hosts
   * <host> is a validated hostname with `[ ] \ . * ^ $ /` escaped; the field-boundary
   * anchors make the match exact. With a password, `sudo -S -p '' -v` runs first.
   */
  unregister(hostname: string): Promise<HostnameChangeResult>;
}

// IRuntimeEnvironmentPort.ts
export interface ToolVersion { installed: boolean; version?: string; }
export interface IRuntimeEnvironmentPort {
  /** Runtime daemon/cluster reachable. */
  isAvailable(): boolean;
  getEngineVersion(): ToolVersion;
  /** Version without a leading 'v'. */
  getComposeVersion(): ToolVersion;
}
```

`IRconPort`(`getEntityPosition`)는 별도 포트로 유지됩니다. D4(#665)는 첫 번째 매개변수만 `ServerName | string`으로 확장했습니다. `RconCliAdapter`를 `IServerConsolePort.command` 위에 다시 구현하거나 두 포트를 병합하는 작업은 #736으로 넘깁니다(argv가 바뀌기 때문입니다: `--` 없는 `docker exec`).

### IServerSpecRepository (#675) {#iserverspecrepository-675}

[ADR-0003](0003-server-spec.md)에서 확정되었습니다(스키마는 §1). **v2 계약은 유지됩니다**(릴리즈 규칙, #715/#736). `ServerSpec`은 `{ name: string }`으로 유지되며 예약된 메서드 4개도 시그니처를 유지합니다. 전체 타입은 새로운 `ServerSpecDocument extends ServerSpec`이며, 새 동작은 #670이 `IWorldAssignmentPort`에서 했던 것처럼 추가된 메서드 2개로 제공됩니다. 새 포트는 없습니다. `write`가 인프라 내부의 `ServerSpecRenderer`를 통해 생성 파일을 렌더링하므로 `IContainerRuntimePort`에 `apply(spec)`이 필요하지 않습니다.

```ts
// IServerSpecRepository.ts
export interface ServerSpec { name: string }   // v2 export, unchanged
// ServerSpecDocument (domain/server-spec) extends ServerSpec; re-exported here.
export interface LoadedServerSpec {
  document: ServerSpecDocument;
  revision: string | null;   // sha256 of server.yaml; null = imported in memory, no server.yaml yet
  warnings: string[];        // absorbed edits, protected compose, import notes
}
export interface WriteServerSpecOptions {
  expectedRevision?: string | null; // from load(); mismatch → ServerSpecError 'conflict'
  create?: boolean;                 // claim servers/<n> with mkdir, add the include entry, roll back on failure
  force?: boolean;                  // overwrite hand-edited generated files after writing a .bak
  allowStorageChange?: boolean;     // only `mcctl migrate worlds`
}
export interface IServerSpecRepository {
  // v2 (D1) signatures, unchanged
  /** One `{ name }` per server directory with server.yaml or config.env. */
  list(): Promise<ServerSpec[]>;
  /** The document, typed as the v2 ServerSpec. @deprecated Use load(). Deleted in v3.0.0 (#736): `get` → `load(name)`. */
  get(name: string): Promise<ServerSpec | null>;
  /** write(spec) after checking that `spec` is a full document; a bare { name } → 'invalid_spec' listing the missing fields. */
  save(spec: ServerSpec): Promise<void>;
  /** #735: see [Script Removal S7](#script-removal-s7-delete-serversh-735). `delete(name)` (v2) still compiles. */
  delete(name: string, options?: { deleteWorld?: boolean; dryRun?: boolean }): Promise<ServerSpecDeleteResult>;
  // added by #675
  /** Imports in memory when server.yaml is missing; absorbs hand edits. No writes. */
  load(name: string): Promise<LoadedServerSpec | null>;
  write(doc: ServerSpecDocument, options?: WriteServerSpecOptions): Promise<void>;
}
// Errors: ServerSpecError (domain) with code 'invalid_spec' | 'not_found' | 'already_exists' | 'conflict'
//   | 'edit_conflict' | 'compose_edited' | 'undetermined' | 'storage_change' | 'locked' | 'unsupported_spec_version';
//   the world guard rethrows ADR-0002's WorldAssignmentError. API: invalid_spec → 400, not_found → 404, others → 409.
```

### 예약된 포트 {#reserved-ports}

D1에서 hardening 계획 §9.1의 초안대로 타입 전용 파일로 생성되었으며, 각각 "provisional" JSDoc이 붙어 있습니다. 이들은 비동기이며(새 코드이므로 유지해야 할 동기 호출자가 없음) 인프라에서 아무것도 import하지 않습니다.

| 포트 | 담당 | D1 시그니처 | 잠정적인 이유 |
|------|-------|--------------|-----------------|
| `IServerSpecRepository` | D5 (#675) | `list(): Promise<ServerSpec[]>`, `get(name): Promise<ServerSpec \| null>` (v3.0.0, #736에서 삭제: `load(name)` 사용), `save(spec): Promise<void>`, `delete(name): Promise<void>`; `ServerSpec`은 자리 표시자 `{ name: string }` | **[ADR-0003](0003-server-spec.md)에서 확정**, 위의 [IServerSpecRepository (#675)](#iserverspecrepository-675) 참조. |
| `IWorldAssignmentPort` | A4 (#670) | `getAssignment(world): Promise<string \| null>` (v3.0.0, #736에서 삭제: `snapshot()` + `holdersOf` 사용), `listAssignments(): Promise<WorldAssignment[]>` (`{ world, server }`), `assign(world, server): Promise<void>` (R1 위반 시 거부) | **대체됨, 최종안은 아래 참조.** |

**`IWorldAssignmentPort` 최종안 (#670, [ADR-0002](0002-world-server-assignment.md))**. 할당은 각 서버의 `config.env`에 있는 `LEVEL`에서 도출되며, 별도의 기록은 없습니다. 포트로 유지되며(#715: 새 포트 없음), 규칙은 어댑터가 재사용하는 순수 도메인 함수(`shared/src/domain/services/worldAssignment.ts`)에 있습니다.

```ts
interface WorldAssignment { world: string; server: string; internal?: boolean } // internal: world in servers/<n>/data (D-1); optional keeps the v2 shape
interface WorldAssignmentSnapshot { assignments: WorldAssignment[]; undetermined: string[] }

export interface IWorldAssignmentPort {
  /** @deprecated (v2) The holder of the world's folders, or null. Use snapshot() + holdersOf. Deleted in v3.0.0 (#736): `getAssignment` → `snapshot()` + `holdersOf`. */
  getAssignment(world: string): Promise<string | null>;
  /** v2 shape: the readable assignments. */
  listAssignments(): Promise<WorldAssignment[]>;
  /** Rejects only when servers/ cannot be listed. An unreadable config or invalid LEVEL goes to `undetermined`. */
  snapshot(): Promise<WorldAssignmentSnapshot>;
  /** The snapshot with one server's config.env replaced (snapshot restore, migrate). Writes nothing. */
  preview(server: string, configEnv: string): Promise<WorldAssignmentSnapshot>;
  /** The snapshot with the platform .env replaced (platform settings EXTRA_ARGS). Writes nothing. */
  previewPlatformEnv(dotenv: string): Promise<WorldAssignmentSnapshot>;
  /** Writes LEVEL=<world>. Rejects WorldAssignmentError (conflict, undetermined, internal_world, ...); fail-closed (R7). */
  assign(world: string, server: string): Promise<void>;
  /** Unassign (#715): the holder's LEVEL falls back to its own default world `<server>`. Rejects WorldAssignmentError. */
  release(world: string): Promise<{ server: string; fallback: string }>;
}
```

v2 멤버인 `getAssignment`(여기서 사용 중단; v3.0.0, #736에서 `snapshot()` + `holdersOf`로 대체되어 삭제)와 `listAssignments`(`WorldAssignment[]`)는 형태를 유지합니다(#715, #736). `snapshot`, `preview`, `release`가 추가되었습니다. 어댑터: `ConfigEnvWorldAssignmentAdapter`(`infrastructure/adapters/ConfigEnvWorldAssignmentAdapter.ts`). CLI `Container`가 생성하며, D2 전까지는 API 라우트에서도 생성합니다.

## 어댑터와 레거시 Facade

```
application/ports/outbound/I*Port.ts           (interfaces only, no imports from infrastructure)
        ▲ implements
infrastructure/process.ts                       execCommand, execCommandAsync, execScript, execScriptInteractive (moved verbatim)
infrastructure/adapters/DockerComposeRuntimeAdapter.ts
   ├─ DockerComposeRuntimeAdapter     → IContainerRuntimePort
   ├─ DockerServerConsoleAdapter      → IServerConsolePort
   ├─ DockerRouterStatusAdapter       → IRouterStatusPort
   ├─ DockerPlayitAgentAdapter        → IPlayitAgentPort
   └─ DockerRuntimeEnvironmentAdapter → IRuntimeEnvironmentPort
infrastructure/adapters/AvahiHostnameRegistrarAdapter.ts → IHostnameRegistrarPort (host OS, not Docker)
        ▲ imported by file path (never via a barrel)
docker/index.ts                                 legacy facade: 48 exports, leaf wrappers + verbatim composites
```

- **Avahi를 분리하는 이유**: avahi는 Docker 서비스가 아니라 호스트 OS 서비스입니다. 런타임 선택과 호스트 이름 등록기 선택은 서로 독립적입니다(Linux에서는 Docker + avahi, macOS에서는 Docker + 없음, k8s + 없음).
- **생성자 옵션**(현재 코드에 필요한 경우에만):
  - `DockerComposeRuntimeAdapter({ root?: string; env?: () => NodeJS.ProcessEnv })`. `root`의 기본값은 현재처럼 호출마다 평가되는 `resolveMcctlRoot()`입니다. `env`는 `start`/`stop`/`restart`에만 적용됩니다. D2에서 API는 `() => childProcessEnv()`를 전달합니다.
  - `DockerPlayitAgentAdapter({ root?: string })`. playit 명령은 현재처럼 `process.env`를 계속 상속합니다.
- **레거시 추가 항목**: 포트에 대응하는 것이 없는 export가 세 개 있습니다. 이들은 모든 포트 밖의 어댑터 `@deprecated` 메서드로 남으며, 호출자가 없어지면(D3/D4) 삭제됩니다.
  - `startContainer`(`docker start`)는 프로덕션 호출자가 없습니다.
  - `stopContainer`(동기 `docker stop`)는 API 삭제 라우트라는 호출자가 하나 있었지만, #735 이후 라우트가 `remove()`를 통해 디프로비저닝하므로 호출자가 없습니다.
  - `checkDockerCompose`는 호출자가 없습니다.
- **구성**: 클래스를 `infrastructure/adapters/index.ts`에서(따라서 패키지 루트에서도) export합니다. 인스턴스는 export하지 않습니다. facade는 모듈 로드 시 자체 private 인스턴스를 생성합니다. 생성자에는 부수 효과가 없으므로 import 시점의 동작은 변경되지 않습니다.

### 의존성 규칙(순환 방지)

1. 어댑터 모듈과 `infrastructure/process.ts`는 `node:*`, `../../types`, `../../utils`(`resolveMcctlRoot`), `../process.js` 및 포트 타입만 import합니다. **`docker/index.ts`는 절대 import하지 않습니다.**
2. `docker/index.ts`는 어댑터를 **파일 경로로 직접** 가져옵니다. `infrastructure/index.js`나 `infrastructure/adapters/index.js`를 거치지 않습니다. 이 진입점은 파사드를 가져오는 `ServerRepository`를 로드합니다. 이 경로를 거치면 순환 참조가 생겨 모듈을 로드하는 동안 `new`에서 일시적 사각지대(TDZ) 오류가 발생합니다.
3. D1에서 `ServerRepository`와 `WorldRepository`는 계속 파사드에서 `execCommandAsync`/`getContainerStatus`를 import합니다. `world-name-resolution.test.ts`는 파사드의 `execCommandAsync`를 모킹합니다. D4에서 이를 주입된 `IContainerRuntimePort`로 전환합니다. #665에서 완료됨: 두 클래스 모두 선택적 `IContainerRuntimePort`(기본값 `new DockerComposeRuntimeAdapter()`, 파일 경로로 import)를 받으며 더 이상 파사드를 import하지 않습니다.
4. 복합 함수는 파사드에 남아 래퍼를 호출합니다. 이 함수들에는 프로세스 코드가 없습니다. 그 안의 Docker 리터럴(`'mc-router'`, `'playit-agent'`, `--in-docker (auto-discovery)`, `:25565`)은 복합 함수가 쿼리 서비스가 될 때까지 유지됩니다([미해결 질문](#open-questions) 참조).

## 라이프사이클 의미와 argv 규칙

| 메서드 | Docker 구현 | 현재 대응 항목 |
|--------|----------------------|-----------------|
| `start(name)` | `docker compose up -d <name>`, cwd = root, env + `COMPOSE_FILE=docker-compose.yml`, 타임아웃 60 s | `mcctl.sh start`(`:426`), API `executeServerAction('start')` |
| `stop(name)` | `docker stop -- <name>`, env, 타임아웃 없음 | `mcctl.sh stop`(`:464`), `stopContainer`, CLI `migrate.ts:557`, API 삭제 라우트 |
| `restart(name)` | `docker compose restart <name>`, cwd = root, env + `COMPOSE_FILE`, 타임아웃 60 s | API `executeServerAction('restart')`(유일한 호출자) |
| `remove(name)` (#735) | `docker ps -a --format {{.Names}}`(정확한 이름, 실패는 "없음"이 아니라 실패로 처리); compose 프로젝트에 있으면(`docker compose ps <name>`에 나열됨): `docker compose stop <name>` 후 `docker compose rm -f <name>`(cwd = root, `COMPOSE_FILE`, 각각 타임아웃 60 s); 그렇지 않으면 `docker rm -f -- <name>`. stop이 실패하면 `rm` 전에 반환합니다 | `delete-server.sh` 1단계(#735에서 제거됨) |

- `start`는 "없으면 생성"을 의미합니다. `docker start`는 컨테이너가 한 번도 생성되지 않은 서버(UI의 `not_created`)를 시작할 수 없습니다. k8s에서 `start`는 k8s `IServerSpecRepository` 어댑터가 스펙을 작성하고 매니페스트를 적용한 뒤 1로 스케일하는 작업입니다(ADR-0003, #641).
- `stop`은 다수를 따릅니다(4개 경로 중 3개가 `docker stop` 사용). API actions 라우트는 현재 `docker compose stop`을 사용하므로 D2에서의 전환은 동작 변경이며 별도 커밋이 필요합니다(미해결 질문 참조).
- **argv 규칙**: 워크로드 이름을 받는 모든 Docker 명령은 #720과 같이 이름 앞에 `--`를 붙입니다. 리프 함수는 이미 이렇게 합니다. 새 메서드(`stop`, `readLogs`, `followLogs`, `command`, `getEndpoint`)에 이를 추가합니다. 이 호출에 도달하는 이름은 이미 검증되었으므로 유일한 효과는 심층 방어입니다. Compose 명령(`start`, `restart`)은 API의 현재 argv를 유지합니다.
- 타임아웃은 현재 그대로 유지합니다(`listPlayers` 5 s, `readLogs` 10 s 및 10 MiB 버퍼, compose 60 s, 라우터 프로브 3 s, 나머지는 없음). C2에서 이를 일관되게 설정합니다.

## 오류 모델과 Sync/Async (D1)

| 메서드 | Sync | 실패 시 | 출처 |
|--------|------|-----------|--------|
| `getStatus` | sync | `'not_found'` | `getContainerStatus` |
| `getHealth` | sync | `'unknown'` | `getContainerHealth` |
| `exists` | sync | `false` | `containerExists` |
| `list` | sync | `[]` | `getMcContainers`, `getRunningMcContainers` |
| `getLogs` | sync | `''` | `getContainerLogs` |
| `getStats` / `getUptime` | sync | `null` | `getContainerStats` / `getContainerUptime` |
| `start` / `stop` / `restart` | async | `{ success: false, error }`, reject하지 않음 | API `executeServerAction` |
| `readLogs` | async | **reject함** | API `player-session-collector.ts` |
| `followLogs` | async | 종료 또는 spawn 오류 시 resolve | API `servers.ts:581`(누락된 `error` 핸들러 추가; `signal`이 `spawn`에 전달되어 abort 시 자식 프로세스를 종료하며, abort 이후의 청크는 버려짐) |
| `listPlayers` | async(#764부터 논블로킹: `execFile`을 await하며 타임아웃은 동일하게 5 s) | `null` | `getOnlinePlayers` |
| `command` | async | `{ exitCode: 1, stderr }`, reject하지 않음 | API `lib/rcon.ts` `execRcon` |
| `getEndpoint` | async | `null` | CLI `commands/rcon.ts`(복사본은 `execFile`을 사용하고 spawn 오류 시 `null`을 반환; 원본에는 `error` 핸들러가 없음) |
| 라우터 `getHealth` | sync | `'unknown'` / `'unhealthy'` | `getRouterHealthViaApi` |
| 라우터 `getHostnames` | sync | `'-'` | `getContainerHostname` |
| playit `start` / `stop` | async | `{ success: false, error }` / `false` | `startPlayitAgent` / `stopPlayitAgent` |
| registrar `getStatus` | sync | `'not installed'` | `getAvahiStatus` |
| environment 메서드 | sync | `false` / `{ installed: false }` | `checkDocker`, `getDockerVersion`, `getDockerComposeVersion` |

D1이 기존 오류 모델을 유지하는 이유: 이를 바꾸는 것은 동작 변경이며, 그 변경은 A7(#669)이 담당합니다. A7에서는 런타임을 조회할 수 없을 때 `getStatus`가 `RuntimeUnavailableError`를 throw하도록 하고, "없음"에는 `'not_found'`를 유지합니다. D1이 동기 방식을 유지하는 이유: 모든 호출자를 바꾸지 않고는 동기 파사드 래퍼가 비동기 포트에 위임하게 만들 수 없습니다. C2에서 포트와 호출자를 함께 전환합니다.

## 매핑: `docker/index.ts` (48개 export)

호출자는 프로덕션 import입니다(`src/`, 테스트 제외). "facade"는 `docker/index.ts` 내의 다른 함수인 호출자를 의미합니다.

**리프 함수 → 어댑터(파사드가 위임, 20개)**

| Export | 호출자 | 대상 |
|--------|---------|--------|
| `getContainerStatus` | api: `routes/players`, `routes/servers`, `routes/servers/config`, `services/config-snapshot-service`; shared: `WorldRepository`; facade | `IContainerRuntimePort.getStatus` |
| `getContainerHealth` | api: `routes/servers`; facade | `.getHealth` |
| `containerExists` | cli: `status`; api: `routes/players`, `routes/servers`; facade | `.exists` |
| `getMcContainers` | cli: `status`; facade | `.list()` |
| `getRunningMcContainers` | cli: `msg`, `player-online` | `.list({ running: true })` |
| `getContainerLogs` | api: `routes/servers` | `.getLogs` |
| `getContainerStats`, `getContainerUptime` | facade | `.getStats`, `.getUptime` |
| `startContainer` | 없음 | `DockerComposeRuntimeAdapter.startContainer`(deprecated 추가 메서드) |
| `stopContainer` | api: `routes/servers`(삭제) | `DockerComposeRuntimeAdapter.stopContainer`(deprecated 추가 메서드) |
| `getOnlinePlayers` | api: `routes/servers`; facade | `IServerConsolePort.listPlayers` |
| `getRouterHealthViaApi` | facade | `IRouterStatusPort.getHealth` |
| `getContainerHostname` | facade | `IRouterStatusPort.getHostnames` |
| `startPlayitAgent`, `stopPlayitAgent` | cli: `playit`; api: `routes/playit` | `IPlayitAgentPort.start` / `.stop` |
| `getAvahiStatus` | api: `routes/router`; shared: `PrerequisiteChecker` | `IHostnameRegistrarPort.getStatus` |
| `checkDocker` | cli: `status` | `IRuntimeEnvironmentPort.isAvailable` |
| `getDockerVersion`, `getDockerComposeVersion` | shared: `PrerequisiteChecker` | `.getEngineVersion`, `.getComposeVersion` |
| `checkDockerCompose` | 없음 | `DockerRuntimeEnvironmentAdapter.isComposeAvailable`(deprecated 추가 메서드) |

**프로세스 헬퍼 → `infrastructure/process.ts`(파사드가 재export, 4개)**: `execCommand`(파사드 전용), `execCommandAsync`(shared `ServerRepository`, playit), `execScript` 및 `execScriptInteractive`(cli `lib/shell`, shared `ShellAdapter`). 이들은 범용 프로세스 실행기이며 런타임 포트가 아닙니다. #715에서 스크립트 실행기를 제거합니다.

**복합 함수 → 파사드에 그대로 유지(12개)**: `getServerInfo`, `getRouterInfo`, `getPlatformStatus`(cli `status`), `getDetailedServerInfo`, `getDetailedServerInfoWithPlayers`(cli `status`), `getRouterDetailInfo`(cli `status`, api `routes/router`), `getServerInfoFromConfig`(api `routes/playit`, `routes/servers`), `getAllServers`(api `routes/players`, `routes/playit`, `routes/servers`), `serverExists`(api 파일 7개), `getDetailedServerInfoFromConfig`, `getServerDetailedInfo`(api `routes/servers`), `getPlayitAgentStatus`(cli `playit`, api `routes/playit`, `routes/router`). 이 함수들은 런타임 상태와 설정 파일을 결합합니다. 대상은 포트를 받는 애플리케이션 쿼리 서비스입니다(미해결 질문 참조).

**순수 함수 또는 설정 파일 함수 → 포트 없음(12개)**: `parseRconPlayerList`(어댑터는 파사드를 import할 수 없으므로 `listPlayers` 옆의 `DockerComposeRuntimeAdapter.ts`에 위치하며, 파사드가 재export함), `formatBytes`, `parseRouterHosts`, `replaceRouterHosts`, `resolvePlayitDomain`(순수 함수); `getWorldsDir`, `getServersDir`, `getWorldDirectorySize`(계획 §9.1: `WorldRepository`로 이동, async); `getConfiguredServers`, `readServerConfigEnv`, `getServerPlayitDomain`, `setServerPlayitDomain`(설정 파일; 쓰기 작업은 #675에서 `IServerSpecRepository` 뒤로 이동, ADR-0003 §6; env 파싱은 A6에서 통합).

## 직접 호출 지점 {#direct-call-sites}

`src/infrastructure/**` 외부에서 `child_process`를 import하는 프로덕션 코드(D1 이전 lint 검출 23건)와 shared의 파사드 경유 호출입니다. D1은 이 중 어느 것도 마이그레이션하지 않으며, "담당" 열에 누가 처리하는지 표시합니다.

| # | 위치 | 현재 명령 | 대상 | 담당 | 마이그레이션 참고 사항 |
|---|----------|-----------------|--------|-------|------------------------|
| 1 | api `lib/rcon.ts:33` | `docker exec <c> rcon-cli <cmd>` | `console.command(name, [cmd])` | D2, 완료(#875) | 호출자는 `output = stdout \|\| stderr`를 유지; `--` 추가 |
| 2 | api `lib/rcon.ts:71` | `docker inspect -f {{.State.Running}}` | `runtime.getStatus(name) === 'running'` | D2 | 일시 중지된 컨테이너는 `Running=true`이지만 상태는 `paused` |
| 3 | api `routes/servers.ts:581` | `docker logs -f --tail 0` (SSE) | `runtime.followLogs` + `AbortController` | D2 | spawn 오류가 더 이상 처리되지 않은 채로 남지 않음 |
| 4 | api `routes/servers.ts:666` | `docker exec <c> rcon-cli <cmd>` | `console.command` | D2, 완료(#875) | 호출자는 `stdout.trim()`을 유지 |
| 5 | api `services/player-session-collector.ts:30` | `docker logs --timestamps --since --tail` | `runtime.readLogs`(기존 `LogFetcher`에 맞음) | D2, 완료(#875) | 동일한 argv에 `--` 추가 |
| 6 | api `utils/docker-compose.ts:85` | `docker compose up -d / stop / restart` | `runtime.start` / `.stop` / `.restart` | D2, 완료(#875) | `stop`이 compose stop에서 `docker stop`으로 변경됨(미해결 질문 2) |
| 7 | api `routes/servers.ts:1111` | 파사드 `stopContainer`(sync) | `runtime.stop` | D2 | await 방식으로 변경 |
| 8 | api `routes/servers.ts:61,858`(생성 및 삭제 라우트), `routes/backup.ts`, `services/backup-scheduler.ts` | `create-server.sh`, `delete-server.sh`, `backup.sh`, `git` | 런타임 포트 아님; `mcctl-api/src/infrastructure/` 아래로 이동 | D2; 백업 경로: #732 | 규칙을 error로 바꾸기 전에 필요함. #732에서 백업 관련 항목을 제거하고([Backup Port](#backup-port-732-s3) 참조), #675와 #735에서 생성 및 삭제를 제거함(스크립트 없는 TypeScript 유스케이스) |
| 9 | cli `lib/rcon.ts:16` | `docker inspect -f {{.State.Running}}` | `running`/`paused`/`restarting`에 대한 `runtime.getStatusAsync` | D3, 완료(#668) | `isContainerRunning`은 `{{.State.Running}}`의 의미를 유지(paused와 restarting도 실행 중으로 간주); 서버는 `serverOfContainer`에서 가져옴 |
| 10 | cli `lib/rcon.ts:43` | `docker exec <c> rcon-cli ...` | `console.command` | D3, 완료(#668) | `execRconWithOutput`은 `output = stdout \|\| stderr`를 유지; `--` 추가 |
| 11 | cli `lib/shell.ts:265` | 상속된 stdio를 사용하는 `docker exec` | `console.command` 후 출력 | D3, 완료(#668) | `mcctl exec`; 출력이 스트리밍 대신 버퍼링되며(stdout, 그다음 stderr) 종료 전에 모두 기록됨. 시그널로 종료된 `docker exec`는 이제 1로 종료됨(이전에는 0). `ShellExecutor.execRcon`은 제거됨 |
| 12 | cli `commands/rcon.ts:24,39` | `docker inspect` 2회(IP, env) | `console.getEndpoint` | 완료(#734) | |
| 13 | cli `lib/prompts/server-select.ts:109` | `docker ps -a ... {{.Status}}` | `runtime.list()` + 서버별 `getStatus` | D3, 완료(#668) | paused는 여전히 실행 중으로 간주("Up (Paused)"); 선택지는 이제 이름순으로 정렬되며, `mc-router` 자체만 제외됨(이전에는 `router2`라는 서버가 숨겨졌음) |
| 14 | cli `commands/migrate.ts:557` | `docker stop <c>` | `runtime.stop`(`!success`이면 throw) | D3, 완료(#668) | |
| 15 | cli `lib/shell.ts:145,167,298,321,348`, `commands/init.ts:344,349,679`, `commands/upgrade.ts:365` | `docker pull`, 일반 `docker compose`, `down`, `startAll`/`stopAll` 파이프라인, 네트워크 생성, 라우터 재시작/재생성 | 런타임 포트 아님: compose 프로젝트 / 플랫폼 설치 작업; `cli/src/infrastructure/` 아래로 이동 | D3, 완료(#668) | 변경 없이 `infrastructure/ShellExecutor.ts`(`lib/shell.ts`가 재export)와 `infrastructure/compose-project.ts`로 이동. k8s 플랫폼 라이프사이클은 Helm 담당(#641). C1에서 라우터 서비스 이름을 수정 |
| 16 | cli `commands/console/init.ts`, `console/service.ts`, `update.ts`, `lib/pm2-utils.ts`, `lib/banner.ts` | `npm`, `pm2`, `git` | 런타임 포트 아님; `cli/src/infrastructure/` 아래로 이동 | D3, 완료(#668) | `infrastructure/npm.ts`, `infrastructure/pm2-cli.ts`. `banner.ts`의 `getGitHash`는 삭제됨: 해당 `require()`가 ESM 빌드에서 실행된 적이 없음 |
| 17 | shared `ServerRepository.ts:115` | 파사드 `execCommandAsync('docker', ['inspect', ...])` | `runtime.getStatus` | D4 | 완료(#665) |
| 18 | shared `WorldRepository.ts:299` | 파사드 `getContainerStatus` | `runtime.getStatus` | D4 | 완료(#665) |
| 19 | shared `prerequisite/PrerequisiteChecker.ts:1` | `which pm2`, `pm2 --version` | 런타임 포트 아님; 프로브를 `infrastructure/` 아래로 이동 | D4, 완료(#875) | D1 이후 shared에 남은 유일한 검출 항목; 이제 `infrastructure/process.ts`의 `execCommand` 사용 |
| — | shared `RconCliAdapter`, `BlueMapCliRenderer`, `ShellAdapter` | `docker exec`, 스크립트 | 이미 인프라 어댑터임 | D4 / #715 | lint 규칙에서 허용됨 |

## Lint 규칙

설정 파일: `platform/services/{shared,cli,mcctl-api}/.eslintrc.json`(ESLint 8.57, eslintrc 형식). `mcctl-console`은 `next lint`를 사용하고 `src/`에 `child_process`가 없으므로 범위에서 제외됩니다.

```jsonc
{
  "rules": {
    // ...existing rules
    "no-restricted-imports": ["warn", { "paths": [
      { "name": "child_process", "message": "child_process is allowed only under src/infrastructure/ (ADR-0001). Use a runtime port." },
      { "name": "node:child_process", "message": "child_process is allowed only under src/infrastructure/ (ADR-0001). Use a runtime port." }
    ]}],
    // no-restricted-imports does not see import() or require() in ESLint 8
    "no-restricted-syntax": ["warn",
      { "selector": "ImportExpression[source.value=/^(node:)?child_process$/]", "message": "..." },
      { "selector": "CallExpression[callee.name='require'][arguments.0.value=/^(node:)?child_process$/]", "message": "..." }
    ]
  },
  "overrides": [
    { "files": ["src/infrastructure/**/*.ts"], "rules": { "no-restricted-imports": "off", "no-restricted-syntax": "off" } }
  ]
}
```

- `pnpm lint`는 `--max-warnings` 없이 `eslint src --ext .ts`를 실행하며, CI(`ci.yml`)는 `pnpm lint`를 실행합니다. 따라서 경고로는 CI가 실패하지 않습니다. 테스트는 lint 대상이 아니므로(`src`만 해당) `child_process`를 모킹하는 테스트는 영향을 받지 않습니다.
- **2026-10-23에 측정**했으며 정확히 이 설정을 사용했습니다(드라이 런): shared **2**(`docker/index.ts`, `prerequisite/PrerequisiteChecker.ts`), cli **12**, mcctl-api **9**(파일 6개, `routes/servers.ts`의 동적 `import()` 3개 포함). 합계 23. D1 이후: shared **1**, 합계 **22**. override가 `RconCliAdapter`와 `BlueMapCliRenderer`를 올바르게 예외 처리합니다.
- **error로 전환**: 패키지별로, 해당 패키지의 검출 건수를 0으로 만드는 이슈에서 전환합니다(cli: D3, mcctl-api: D2, shared: D4). 위의 8, 15, 16, 19행은 런타임 작업은 아니지만 여전히 error 전환을 막습니다.
- **cli는 #668부터 error입니다**(검출 0건). 포트 메서드는 추가되지 않았습니다: CLI는 `getStatusAsync`, `getStatus`, `list`, `stop`, `console.command`를 그대로 사용합니다.
- **mcctl-api와 shared는 #875부터 error입니다**(각각 검출 0건). 따라서 이제 모든 패키지에서 새 검출 항목이 생기면 `pnpm lint`가 실패합니다. 포트 메서드는 추가되지 않았습니다. mcctl-api: RCON(`lib/rcon.ts`, `POST /api/servers/:name/exec`, 콘솔 및 플레이어 라우트)은 `ApiContainer.serverConsole()`에서 `IServerConsolePort.command`를 호출하고 `AbortSignal.timeout`으로 중단합니다(기존 30 s 제한과 타임아웃 메시지는 유지); 세션 수집기는 `runtime.readLogs`로 로그를 읽습니다; start/stop/restart는 `runtime.start`/`.stop`/`.restart`를 호출하며, `utils/docker-compose.ts`는 제거되었습니다. shared: `PrerequisiteChecker`는 `infrastructure/process.ts`의 `execCommand`를 통해 `which pm2`와 `pm2 --version`을 실행합니다.

## #715(스크립트 제거)와의 정합성 {#alignment-with-715-script-removal}

\#715는 새 포트를 추가하지 않고 M2 포트를 사용한다고 명시합니다. 커버리지 확인:

| 스크립트 | 기능 | D1 포트로 커버됨 | 보류(사유) |
|--------|--------------|---------------------|-------------------|
| `logs.sh`(#731에서 제거됨) | tail, follow, `--since`, `--timestamps` | `getLogs`, `followLogs({ tail, follow })`, `readLogs` | `--file`/`--json` 형식 지정은 CLI 표현 계층이며 포트가 아닙니다. avahi `journalctl` 보기는 제거되었으므로 `journalctl -u avahi-daemon`을 직접 실행하십시오. `followLogs`에 선택적 `tail`(기본값 0)과 `follow`(기본값 true)가 추가되어 기존 호출자는 변경되지 않습니다. "마지막 N줄 출력 후 follow"는 하나의 스트림이며, `follow: false`는 stdout과 stderr에서 마지막 N줄을 출력하고, `onExit`를 통해 호출자는 실패한 `docker logs`를 0이 아닌 종료 코드로 바꿀 수 있습니다 |
| `mcctl.sh` | start/stop/status, `docker exec -i rcon-cli` 콘솔 | `start`, `stop`, `getStatus`; 콘솔은 `getEndpoint` + 기존 TCP 클라이언트(`rcon-client`) 사용 | TTY 패스스루를 지원하는 대화형 `attach()`; 대신 TCP 사용 |
| `delete-server.sh`(#735에서 제거됨) | 중지, 컨테이너 제거, compose include 제거, avahi 등록 해제, 월드 유지(D-2) | `stop` | `remove(name)`(`purgeData` 없음: 데이터는 파일임), `IHostnameRegistrarPort.unregister`, `IServerSpecRepository.delete(name, { deleteWorld, dryRun })`; [Script Removal S7](#script-removal-s7-delete-serversh-735) 참조 |
| `lock.sh` | 월드 잠금 | — | `LEVEL`에서 파생되는 `IWorldAssignmentPort.assign`/`release`로 대체됨; `lock.sh`는 #670에서 제거됨([ADR-0002](0002-world-server-assignment.md)) |
| `player.sh` | Mojang API 조회 | — | #730에서 제거됨(`mcctl player info`가 대신함) |
| `backup.sh` | 월드의 git 백업 | `console.command`를 통한 플러시: `save-off`, `save-all flush`, `save-on` | git 저장소는 런타임이 아니라 `IWorldBackupPort` 담당([Backup Port](#backup-port-732-s3)) |
| `render-map.sh`(#733에서 제거됨) | `docker image build`, `docker run --rm` BlueMap | — | Docker `IMapRenderer` 어댑터인 `BlueMapCliRenderer`로 이동(k8s: Job) |
| `create-server.sh` | compose 생성, include, avahi 등록, `compose up` | `start` | `IServerSpecRepository.write(doc, { create: true })`(compose 및 include 렌더링), `IHostnameRegistrarPort.register`(#675, ADR-0003 §5); `apply(spec)` 없음 |
| `init.sh` | 네트워크, 플랫폼 설정 | — | #729에서 제거됨; `mcctl init`은 TS이며 플랫폼 설치는 런타임 포트가 아님 |

이 표의 어떤 항목도 D1에서 메서드를 필요로 하지 않았습니다. #715(2026-10-23)는 보류된 메서드를 새 포트가 아닌 기존 포트에 추가합니다: `IHostnameRegistrarPort.register`/`unregister` 및 `IServerSpecRepository.save`/`delete`(D1 시그니처 유지; #675에서 `load`/`write` 추가, 위 참조), `IContainerRuntimePort.remove`(#735), `IWorldAssignmentPort.release`(ADR-0002).

## #654 구현 계획 (core-agent)

규칙: 동작 변경 없음; `refactor`/`test`/`chore` 커밋만 허용; 테스트 우선(#720처럼 red 커밋도 괜찮음); shared 외부의 호출 지점은 절대 수정하지 않음; 먼저 `source ~/.nvm/nvm.sh && nvm use 22`를 실행합니다. 기준선: shared **파일 60개 / 테스트 988개 통과**(2026-10-23).

1. `refactor(shared): add runtime port interfaces (#654)`: 포트 파일 6개와 `outbound/index.ts` export. 확인: `pnpm --filter @minecraft-docker/shared typecheck`.
2. `refactor(shared): move process helpers to infrastructure/process (#654)`: `execCommand`, `execCommandAsync`, `execScript`, `execScriptInteractive`를 그대로 이동하고 파사드가 이를 재export합니다. 확인: shared 테스트, 특히 `world-name-resolution.test.ts`(파사드 모킹이 여전히 `ServerRepository`에 적용되어야 함).
3. `test(shared): characterize Docker runtime adapters (#654)`(red), 그다음 `refactor(shared): move docker leaf functions into runtime adapters (#654)`(green). 리프 함수 본문 19개를 **이동하여** Docker 클래스 5개를 만들고(20번째인 `getAvahiStatus`는 5단계에서 이동), 파사드의 리프 함수를 한 줄짜리 위임으로 만듭니다. 5단계 이후 파사드에는 `child_process` import가 없습니다. 클래스를 `infrastructure/adapters/index.ts`에서 export합니다. 테스트: `vi.mock('node:child_process')`를 사용하고, 각 메서드에 대해 정확한 `(file, argv, options)`와 성공 매핑 및 실패 센티널을 모두 검증합니다. `docker-shell-injection.test.ts`는 변경하지 않습니다: `PATH`에 있는 가짜 `docker`가 래퍼 → 어댑터 argv를 엔드 투 엔드로 증명합니다.
4. `test(shared): ...`(red), 그다음 `refactor(shared): add lifecycle, log and console methods to Docker adapters (#654)`(green): 직접 호출 지점 표의 호출 지점에서 `start`/`stop`/`restart`, `readLogs`, `followLogs`, `command`, `getEndpoint`를 **복사**합니다. 원본은 D2/D3까지 유지됩니다. `followLogs`는 가짜 자식 프로세스(`EventEmitter` + `PassThrough`)로 테스트합니다: 종료 시 resolve, spawn 오류 시 resolve, abort 이후 청크가 전달되지 않음, `signal`이 `spawn`에 도달함을 확인합니다. 테스트 하나는 실제 자식 프로세스를 실행하여 abort가 이를 종료시킴을 증명합니다.
5. `test`(red), 이어서 `refactor(shared): add AvahiHostnameRegistrarAdapter (#654)`(green): `getAvahiStatus`를 옮기고 세 개의 `execSync` 프로브를 모킹합니다.
6. `chore(lint): warn on child_process outside infrastructure (#654)`: 세 개의 `.eslintrc.json` 파일입니다. 확인: `pnpm lint`가 경고 수 shared 1, cli 12, mcctl-api 9로 종료 코드 0을 반환해야 합니다.
7. 저장소 루트에서의 최종 게이트: `pnpm build && pnpm lint && pnpm typecheck && pnpm test`. cli/api 테스트는 `vi.mock('@minecraft-docker/shared', ...)`를 사용하며, 모든 export 이름과 시그니처가 유지되므로 변경 없이 통과해야 합니다.

리뷰 체크리스트: `git grep -n "docker/index" src/infrastructure/adapters/DockerComposeRuntimeAdapter.ts src/infrastructure/process.ts`의 결과가 비어 있어야 합니다. `docker/index.ts`는 어댑터를 파일 경로로 import합니다. 48개의 export 모두 이름과 시그니처를 유지합니다(`src/index.ts`에 대한 `git diff`에 삭제가 없음). `--max-warnings`는 추가하지 않습니다.

## 결과

- **+** D2, D3, D4, A7, E3는 확정된 인터페이스를 기준으로 시작할 수 있으며, k8s 어댑터는 추가 작업이 됩니다.
- **+** 리뷰가 기계적입니다. 리프 본문은 변경 없이 이동하며, #720의 argv 테스트가 이동을 보호합니다.
- **−** 포트 시그니처가 앞으로 세 번 더 변경됩니다(D4: `ServerName`, A7: unavailable 오류, C2: async). 이 비용은 감수하기로 했으며, 호출 지점은 컴파일러가 알려 줍니다.
- **−** D2/D3가 반영될 때까지 새 어댑터 메서드(4단계)와 API/CLI 원본 사이에 약 150줄이 중복됩니다.
- **−** 파사드 composite가 조회 서비스로 바뀔 때까지 그 안에 Docker 명명 방식이 남습니다.

## 미해결 질문 {#open-questions}

1. **예약된 포트**(2026-10-23 해결): 스케치한 시그니처와 D5가 대체할 임시 `ServerSpec`을 담은 타입 전용 파일 두 개로 생성했습니다(결정 3). `IWorldAssignmentPort`는 #670(ADR-0002)에서 확정되었습니다.
2. **API stop 의미**: `executeServerAction('stop')`(`docker compose stop`)을 `runtime.stop`(`docker stop`)으로 옮기는 것은 작은 동작 변경입니다. 두 방식은 compose 프로젝트에 속하지 않은 컨테이너에서만 다릅니다. 옵션 A(권장): D2에서 별도의 라벨이 붙은 커밋으로 수용합니다. 옵션 B: `stop`을 compose 기반으로 만들고 대신 `mcctl.sh`와 동일하게 동작해야 하는 호출자를 변경합니다. **#875에서 해결(옵션 A)**: API 라우트는 CLI와 마찬가지로 `runtime.stop`(`docker stop`)을 호출합니다. 이전의 120초 클라이언트 타임아웃 대신, compose가 `stop_grace_period`로 설정하는 컨테이너의 `StopTimeout`이 중지 시간을 제한합니다.
3. **composite의 소유자**: D2, D4, #667 중 어디에도 12개의 파사드 composite가 명시되어 있지 않습니다. D2의 인수 조건인 "가짜 컨테이너를 사용한 라우트 테스트"를 위해서는 이들이 주입 가능해야 합니다. 권장 사항: D4(shared, core-agent)에 "composite를 포트로 구성된 애플리케이션 조회 서비스로 전환"을 추가하고, D2의 라우트 마이그레이션 전에 반영합니다. **#665에서는 이를 수행하지 않았습니다**: 인수 조건 중 이를 필요로 하는 항목이 없기 때문입니다. D2(#667)를 위해 미해결 상태로 남습니다.
4. **시그니처 변경 순서**: D2, D3, D4는 병렬로 진행되지만(P3), D4는 포트 매개변수를 `ServerName`으로 변경합니다. 옵션 A(권장): D4의 시그니처 변경을 먼저 반영한 뒤 D2/D3를 진행합니다. 옵션 B: 병렬로 진행하고 병합 시 컴파일러가 알려 주는 대로 수정합니다. **#665에서 해결**: 매개변수를 교체하지 않고 확장했으므로, D2/D3는 어느 쪽이든 컴파일되며 각자의 속도로 호출 지점을 `ServerName`으로 옮길 수 있습니다.
5. **오류 전환 범위**: 8, 15, 16, 19행(script, git, npm, pm2 실행기)은 런타임 작업이 아닙니다. 이들이 D2/D3/D4에 속하는지 확인해야 하며, 그렇지 않으면 해당 패키지에서는 규칙이 경고로 유지됩니다. **script 부분은 #736(v3.0.0)에서 종료되었습니다**: 모든 script 실행기(`execScript`, `execScriptInteractive`, `ShellAdapter`, `IShellPort`)가 제거되었으므로 위 표에 script 행은 남아 있지 않습니다. git, npm, pm2 실행기는 script 작업이 아니며, CLI의 실행기는 #668에서 `src/infrastructure/` 아래로 이동했습니다.

## 포트 경계 정리 (#665, D4) {#port-boundary-cleanup-665-d4}

구조적 변경만 수행합니다(Tidy First). 아래에 명시한 경우를 제외하면 Docker argv, 반환값, 오류 센티널은 변경되지 않으며, shared의 export나 시그니처는 제거되지 않습니다(#715: v2.x에서는 deprecated만 표시, #736: v3.0.0에서 삭제).

### 명명 규칙을 infrastructure로 이동

`infrastructure/adapters/workloadNames.ts`는 런타임 명명 규칙을 담고 있으며 패키지 루트에서 export됩니다:

| 함수 | 결과 |
|----------|--------|
| `containerNameOf(server: ServerName \| string)` | `mc-<server>` |
| `serverHostnameOf(server: ServerName \| string)` | `<server>.local` |
| `workloadNameOf(name: ServerName \| string)` | ServerName → 해당 컨테이너, 문자열 → 그대로(컨테이너 이름) |

이 모듈에는 런타임 import가 없으므로 `@minecraft-docker/shared/naming`은 브라우저에서 안전하게 사용할 수 있습니다. `ServerName.containerName`/`hostname`과 `Server.containerName`/`hostname`은 이 모듈에 위임하는 `@deprecated` getter로 남아 있었으며(#665 시점 상태), 이것이 domain → infrastructure 방향의 유일한 import였습니다. 이 getter들은 v3.0.0(#736)에서 삭제되었으므로 `containerNameOf` / `serverHostnameOf`를 사용합니다. 예약된 이름 메시지(`conflicts with the mc-router container`)도 같은 방식으로 생성되므로 문구는 변경되지 않습니다.

### 포트 시그니처 변경

| 포트 | 변경 전(D1) | 변경 후(#665) |
|------|-------------|--------------|
| `IContainerRuntimePort` | `getStatus`, `getHealth`, `exists`, `getLogs`, `getStats`, `getUptime`, `start`, `stop`, `restart`, `readLogs`, `followLogs`가 `name: string`을 받음 | `name: ServerName \| string`. `list()`는 변경되지 않으며 여전히 컨테이너 이름을 반환합니다. `getStatusAsync(name): Promise<ContainerStatus>`가 추가되었고(아래 저장소 항목 참조), #764에서 `getStatsAsync(name): Promise<ContainerStats \| null>`가 추가되었습니다 |
| `IServerConsolePort` | `listPlayers`, `command`, `getEndpoint`가 `name: string`을 받음 | `name: ServerName \| string` |
| `IRouterStatusPort` | `getHostnames(name: string)` | `getHostnames(name: ServerName \| string)` |
| `IRconPort` | `getEntityPosition(container: string, player)` | `getEntityPosition(server: ServerName \| string, player)` |
| `IShellPort` | `exec(script, args)`, `execInteractive(script, args)` | 변경 없음, `@deprecated`(포트 메서드는 스크립트 이름을 받아서는 안 됨) |
| `IPlatformSettingsPort`(신규) | — | `load(): McctlConfig \| null` |

- **의미**: ServerName은 서버를 나타내며 워크로드는 어댑터가 선택합니다(`workloadNameOf`). 문자열은 D1과 마찬가지로 워크로드 이름 자체입니다. 서버에 대한 문자열 형식은 deprecated이며, router와 playit 에이전트는 k8s 어댑터(#641)가 전용 메서드를 제공할 때까지 컨테이너 이름을 유지합니다.
- **오버로드가 아닌 유니온을 사용하는 이유**: 메서드 매개변수는 양변성(bivariant)이므로 `(name: string)`으로 선언된 v2 구현도 `(name: ServerName | string)`을 만족합니다. `(name: ServerName)` + `(name: string)` 오버로드 쌍은 이를 거부합니다. `tests/runtimePorts-v2-compat.test.ts`는 v2 `IRconPort` 구현과 v2 호출자를 컴파일하여 이를 보장합니다.
- **릴리즈된 포트와 릴리즈되지 않은 포트**(#753 리뷰): 확장된 포트 중 v2.33.0(npm)에 포함되어 배포된 것은 `IRconPort`뿐입니다. `IContainerRuntimePort`, `IServerConsolePort`, `IRouterStatusPort`, `IHostnameRegistrarPort`는 v2.33.0 이후 #654에서 추가되었으므로 릴리즈된 구현이 없으며, 여기에 ServerName을 전달하는 것은 호환성을 깨는 변경이 아닙니다. shared는 실제로 그렇게 전달하며(`checkServerStopped`, `WorldManagementUseCase`의 생성 후 시작, `DeleteServerUseCase`의 온라인 플레이어, `ServerRepository.getStatus`), cli와 mcctl-api의 테스트용 가짜 구현은 `workloadNameOf(name)`으로 이를 매핑합니다.
- **`IRconPort`는 v2 런타임 계약을 유지합니다**: 호출자(`WorldInfoUseCase.getLivePlayerLocations`, API가 값을 공급하는 `PlayerManagementUseCase`의 `options.container`)는 계속 컨테이너 이름 문자열 `mc-<server>`를 전달하므로, v2 구현은 이전과 정확히 같은 값을 받습니다. 두 형식을 모두 받는 것은 `RconCliAdapter`뿐입니다. `tests/rconPort-v2-contract.test.ts`는 호출을 기록하는 v2 구현으로 이를 고정합니다. infrastructure나 API에서 이름을 계산하는 새 코드는 `containerNameOf`를 사용합니다.

### 저장소가 런타임 포트를 받음

`new ServerRepository(paths?, runtime?)` 및 `new WorldRepository(paths?, assignments?, runtime?)`. 기본값은 파사드가 위임하던 인스턴스인 `new DockerComposeRuntimeAdapter()`이며, CLI `Container`는 자신의 runtime을 전달합니다. 두 저장소 모두 더 이상 파사드를 import하지 않습니다.

- `ServerRepository.getStatus`는 `runtime.getStatusAsync(ServerName.fromExisting(name))`를 await하며 기존 매핑을 유지합니다(조회 실패 센티널인 `not_found`는 `STOPPED`). 동기식 `getStatus`(`spawnSync`, 타임아웃 없음)가 `findAll()`에서 서버마다 한 번씩 API 이벤트 루프를 차단했기 때문에 `IContainerRuntimePort`에 `getStatusAsync`가 추가되었습니다(#753 리뷰). Docker 어댑터는 #665 이전의 조회를 `execCommandAsync`로 실행합니다(`docker inspect -f {{.State.Status}} -- <container>`. 0이 아닌 종료 코드는 `not_found`이며 상태 값은 소문자로 변환됩니다). argv의 유일한 변경은 #720 규칙에 따른 `--`입니다. 모든 호출자에 걸친 C2의 변경인 `getStatus`의 async 전환보다 새 메서드를 추가하는 편이 더 간단했습니다. `fromExisting`이 거부하는 이름은 `STOPPED` 대신 `UNKNOWN`을 반환합니다. `findByName`은 그런 이름을 먼저 거부하므로 이 경우에 도달하지 않습니다.
- `WorldRepository.findAllWithServerStatus`는 `mc-`로 시작하는 holder를 컨테이너 이름으로 취급하는 #670 이전 분기를 포함해, 이전에 사용하던 컨테이너 이름 문자열을 그대로 전달합니다. 이를 바꾸면 동작 변경이 되므로 포트가 좁혀질 때까지(#667, #641) 유지되며, v3.0.0에서는 좁히지 않습니다.

### 플랫폼 설정 포트 (`CreateServerUseCase`)

`CreateServerUseCase`는 `Config`를 생성하고 `.mcctl.json`에서 `playitEnabled`를 읽는 용도로만 `Paths`를 사용했습니다. 네 번째 생성자 매개변수는 `IPlatformSettingsPort | Paths`로 확장되었습니다. CLI는 `new Config(paths)`를 주입하며, `Config`가 구조적으로 포트를 만족하므로 어댑터 클래스는 없습니다. `Paths`를 전달하거나 아무것도 전달하지 않으면 여전히 해당 경로 아래의 `.mcctl.json`을 읽습니다(deprecated된 v2 형식). #675가 이 변경 위로 rebase할 수 있도록 변경 범위를 생성자로 한정했습니다.

**새 포트를 추가한 이유**: #715는 이슈에서 요구하지 않는 한 포트를 추가하지 않으며, #665가 이 포트를 명시합니다. 기존 포트 중 플랫폼 설정을 읽는 것은 없습니다. `IServerRepository`는 서버별 `config.env`를 읽고, `IPlayitAgentPort`는 에이전트 컨테이너를 제어하며, `IServerSpecRepository`는 D5 서버 모델입니다. 이 포트에는 현재 호출자가 필요로 하는 메서드 하나만 있습니다.

### 여전히 문자열 형식을 사용하는 호출자

| 호출자 | 이유 | 담당 |
|--------|-----|-------|
| `docker/index.ts` 파사드 래퍼 | D1과 동일한 argv(결정 9) | #736 |
| `WorldRepository.findAllWithServerStatus` | #670 이전의 정확한 컨테이너 이름 | #736 |
| `GitWorldBackupAdapter` | `list()`가 컨테이너 이름을 반환하고, 그 이름이 다시 `console.command`로 전달됨 | #736 또는 서버 이름을 반환하는 `list()` |
| `PlayerManagementUseCase`(`options.container`), `WorldInfoUseCase.getLivePlayerLocations(container)` | API가 `mc-<name>`을 생성하며, 공개 시그니처는 변경되지 않음 | D2(#667) |
| router에 대한 `mcctl logs` | `mc-router`는 서버가 아님 | #641 |
| CLI `lib/rcon.ts` 헬퍼, `mcctl exec`, 플레이어 서버 프롬프트, `migrate worlds` | #668 이후 포트를 호출합니다. 컨테이너 이름 API를 유지하며 `serverOfContainer`로 변환하는데, 이 함수는 `ServerName`을 전달하고 유효한 서버 컨테이너가 아닌 이름에 대해서만 문자열로 대체합니다 | #736 |

### #665에서 수행하지 않은 작업

- composite 조회 서비스(미해결 질문 3): 인수 조건에 필요하지 않습니다.
- `PrerequisiteChecker`(직접 호출 지점 19행)와 shared의 lint 오류 전환.
- `ServerStatusUseCase`(전체가 deprecated)와 `CreateServerUseCase`의 "Connect via" 메시지는 여전히 deprecated getter를 읽습니다(#665 시점 상태). #675에서 생성 경로를 다시 작성했고, 두 getter 모두 v3.0.0(#736)에서 삭제되었습니다.

### #665에서 deprecated 처리 (v3.0.0, #736에서 제거)

위 포트들의 서버 매개변수에 대한 문자열(컨테이너 이름) 형식은 v3.0.0에서 **제거되지 않으며**, #667과 #641까지 유지됩니다.

`ServerName.containerName`, `ServerName.hostname`, `Server.containerName`, `Server.hostname`, `IShellPort.exec`, `IShellPort.execInteractive`, `ShellAdapter.exec`, `ShellAdapter.execInteractive`, 그리고 `CreateServerUseCase`의 네 번째 매개변수에 `Paths`를 전달하거나 아무것도 전달하지 않는 방식.

## 백업 포트 (#732, S3) {#backup-port-732-s3}

상태: 제안됨(2026-10-23). system-architect 리뷰(APPROVE WITH CHANGES)와 Codex 리뷰(R1–R14, S1–S5) 이후 수정했으며, `a5d246a`에 대한 아키텍트 재리뷰(S1–S5) 이후 단순화했습니다. #653, #664, #727을 흡수합니다. 다음 사항은 이슈에서 확정했으며 이 섹션에서 다시 논의하지 않습니다:

- `IShellPort.backup*`은 하나의 백업 포트로 분리하며, 새 기능 포트는 추가하지 않습니다.
- RCON은 플러시에만 사용합니다.
- git은 `execFile` argv 배열로 실행하고, 복사에는 `fs.cp`를 사용하며, 설정은 env 코덱으로 읽습니다.
- 토큰은 어떤 argv에도 나타나지 않습니다.
- 이슈 #734가 완료되기 전까지 `mcctl.sh`는 `mcctl backup`을 호출합니다.

**지원 범위**: 단일 로컬 호스트입니다. `worlds/`, `servers/<n>/data/`, `backups/`는 하나의 파일 시스템에 있어야 합니다. 일반 파일과 디렉터리만 지원합니다. 그 외의 항목은 첫 변경이 일어나기 전에 거부됩니다.

### B1. 포트, 어댑터, 구성

파일 `application/ports/outbound/IWorldBackupPort.ts`. 모든 메서드는 async이며 **절대 reject하지 않습니다**. `status`를 포함한 모든 실패는 결과로 반환되며(S5), 예상치 못한 예외는 `git_failed`/`io_failed`로 매핑됩니다.

```ts
import type { BackupRetentionPolicy } from '../../../domain/index.js';

export type WorldBackupErrorCode =
  | 'not_configured' | 'locked' | 'recovery_required'   // B2, B5 step 6
  | 'runtime_unavailable' | 'servers_running' | 'flush_failed'
  | 'missing_worlds'      // B4 step 3: a world in HEAD is missing from the source (server dir still present)
  | 'unsupported_layout'  // symlink, path escape, cross-device, invalid LEVEL
  | 'restore_conflict'    // the commit's world dir for a server ≠ its current LEVEL
  | 'commit_not_found' | 'empty_source'
  | 'auth_failed' | 'repo_not_found' | 'git_too_old' | 'timeout' | 'lease_conflict'
  | 'git_failed' | 'io_failed';
export interface WorldBackupError { code: WorldBackupErrorCode; message: string; paths?: string[]; servers?: string[]; holder?: BackupLockHolder }
export type WorldBackupResult<T> = { ok: true; value: T } | { ok: false; error: WorldBackupError };
export interface BackupLockHolder { pid: number; hostname: string; bootTime: number; nonce: string; op: 'push' | 'restore' | 'prune'; startedAt: string }
export interface LockOptions { lockWaitMs?: number }   // default 0 = fail fast

export interface WorldBackupStatus {
  configured: boolean;           // token AND repo non-empty (#13)
  repository?: string; branch: string; autoOnStop: boolean;
  lastBackup?: { commit: string; date: Date };   // local cache tip (may be unpushed after a failed push)
}
export interface WorldBackupCommit { hash: string; date: Date; author: string; message: string }  // full hash
export interface PushOutcome { changed: boolean; commit?: string; flushed: string[]; skipped: string[]; warnings: string[] }

export interface IWorldBackupPort {
  status(): Promise<WorldBackupResult<WorldBackupStatus>>;
  history(limit?: number): Promise<WorldBackupResult<WorldBackupCommit[]>>;   // newest first, default 20; [] without a cache
  push(options?: { message?: string; allowMissing?: boolean } & LockOptions): Promise<WorldBackupResult<PushOutcome>>;
  restore(commit: string, options?: LockOptions): Promise<WorldBackupResult<{ commit: string; previousDir: string; skipped: string[] }>>;
  prune(policy: BackupRetentionPolicy, options?: LockOptions): Promise<WorldBackupResult<{ removed: number; warnings: string[] }>>;
  testConnection(credentials: { token: string; repository: string }): Promise<WorldBackupResult<void>>;  // no .env, no lock
}
```

| 항목 | 결정 |
|------|----------|
| 어댑터 | `infrastructure/adapters/GitWorldBackupAdapter.ts`, `new GitWorldBackupAdapter({ root, runtime: IContainerRuntimePort, environment: IRuntimeEnvironmentPort, console: IServerConsolePort, remoteBase? = 'https://github.com/' })`. 비공개 헬퍼(export하지 않음): `infrastructure/backup/lock.ts`, `git.ts`(실행기와 env), `restore-slots.ts`(교체와 슬롯), `support.ts`. 어댑터는 domain 타입(`BackupRetentionPolicy`, 월드 이름 검증기)을 import할 수 있습니다 |
| 정책 위치(B-Q1) | 잠금, 플러시, 실행 중 여부 확인은 어댑터에 둡니다. 모든 호출자가 어댑터를 거치며, 주입된 포트 덕분에 가짜 구현으로 테스트할 수 있습니다. 추후 분리는 약속하지 않습니다(S1) |
| 설정 | **매 호출마다** `parseEnvDocument`로 `<root>/.env`를 읽으며, 파일에 없는 키는 `process.env`로 대체합니다. `backup init` 이후 API가 더 이상 오래된 `process.env`를 읽지 않습니다 |
| 이름 | 포트는 컨테이너 이름(`mc-<server>`, D1)을 받습니다. 결과는 서버 이름으로 보고합니다. 하나의 비공개 `serverNameOf()`/`containerNameOf()` 쌍이 변환을 수행하며, D4에서 이를 이동합니다 |
| CLI 루트 | `Container.worldBackupPort`(Docker 어댑터로 구성), `backupUseCase = new BackupUseCase(promptPort, worldBackupPort)` |
| API 루트 | `routes/backup.ts`와 `routes/backup-schedule.ts`가 각각 인스턴스 하나를 생성합니다(runtime `env: () => childProcessEnv()`). `BackupSchedulerService`는 `mcctlRoot` 대신 포트를 받으며 git 및 보존 코드가 제거됩니다. D2 `container` 플러그인이 생기면 이들은 그곳으로 이동합니다. 잠금이 파일 기반이므로 인스턴스가 두 개여도 문제없습니다 |
| `BackupUseCase`(K1) | 매개변수 2는 `'backupPush' in x` 가드와 함께 `IWorldBackupPort \| IShellPort`로 확장됩니다. `IShellPort`는 현재 코드 경로를 변경 없이 유지하며, 새 파싱은 없습니다. #736에서 타입을 좁힙니다. 프롬프트는 use case에 남으며, 포트는 프롬프트를 표시하지 않습니다 |
| Deprecated | `IShellPort.backupPush/Status/History/Restore`와 동일한 `ShellAdapter` 메서드에 `@deprecated`를 표시합니다. 위임하지 않습니다. `backup.sh`를 삭제하는 PR에서 이 메서드들은 명확한 실패(`code: 1`, `stderr: 'backup.sh was removed; use IWorldBackupPort (GitWorldBackupAdapter)'`)를 반환합니다. 릴리즈 정책은 export 제거와 시그니처 변경을 금지할 뿐, 동작 변경은 금지하지 않습니다 |
| `IServerConsolePort` | `command(name, args, options?: { signal?: AbortSignal })`. 선택적 signal은 `spawn`에 전달되어, 중단 시 로컬 `docker exec` 자식 프로세스를 종료합니다(R9). docker CLI를 종료해도 컨테이너 내부의 `rcon-cli`가 반드시 중지되는 것은 아닙니다. 하위 호환됩니다 |

### B2. 잠금 (push, restore, prune; 네 호출자 모두)

| 단계 | 규칙 |
|------|------|
| 경로 | `mkdir -p backups` 이후 `<root>/backups/.backup.lock`. 캐시 트리와 `worlds/.locks` 바깥에 있습니다 |
| 획득 | 보유자 JSON(무작위 `nonce`와 `bootTime = Date.now() − os.uptime()·1000` 포함)을 `.backup.lock.<nonce>.tmp`에 쓴 뒤 `link(tmp, lock)`을 수행하고 tmp를 unlink합니다. `link`는 원자적으로 `EEXIST`와 함께 실패하며, 잠금 파일이 부분적으로 기록되는 일은 없습니다 |
| 오래된 잠금 | `hostname`이 일치하고, `bootTime`이 60초 넘게 차이 나거나(호스트가 재부팅됨) `process.kill(pid, 0)`이 `ESRCH`를 던지는 경우에**만** 해당합니다. `EPERM`은 살아 있는 것으로 간주합니다. 시간은 절대 사용하지 않습니다(R3). 다른 호스트, 살아 있는 pid, 파싱할 수 없는 내용 → `holder`와 함께 `locked`. 수동 해결 방법("보유자 프로세스를 확인한 후 파일 삭제")은 문서에 있습니다 |
| 인계 | `rename(lock, lock.<myNonce>.stale)` 후 이름이 바뀐 파일을 읽습니다. 그 nonce가 오래된 보유자의 nonce와 같으면 unlink한 뒤 획득합니다. 그렇지 않으면 다른 경쟁자가 이미 인계한 것이므로 `link`로 `lock`에 되돌려 놓고 `locked`를 보고합니다 |
| 해제 | 잠금이 자신의 nonce를 갖고 있고 unlink가 성공하면 완료입니다. 그렇지 않으면(자신의 것이 아니거나 unlink가 인계와의 경합에서 진 경우) 늦게 온 경쟁자가 잠금을 옆으로 옮겼다가 되돌려 놓을 수 있습니다. 자신의 nonce를 가진 `.stale` 사본을 삭제하고(그러면 되돌려 놓는 `link`가 실패함), 잠금을 다시 읽어 이미 되돌려 놓아졌다면 unlink합니다. 폴링이나 타이밍 창은 없습니다(PR #745 리뷰) |
| 대기 | 대화형 CLI, API 수동 push 및 restore: `lockWaitMs: 0`(API → 보유자 정보와 함께 409). `push --auto`(중지 시 자동 실행)와 스케줄러(push 및 prune): 10분, 1초마다 폴링 |
| 읽기 | `status`/`history`는 잠금을 걸지 않습니다. 최초 clone 중에는 "no cache"로 표시됩니다 |

`ponytail:` 경쟁자가 둘일 때는 인계가 안전합니다. 하나의 오래된 잠금에 경쟁자가 셋이면, 세 번째 프로세스가 잠금을 획득한 뒤 되돌려 놓는 `link`가 `EEXIST`로 실패할 수 있으며, 이 경우 쓰기 작업자가 둘이 됩니다. 업그레이드 경로: 실제로 이런 일이 발생하면 OS 권고 잠금(네이티브 바인딩을 통한 flock)을 사용합니다.

### B3. Git 환경과 토큰

- 모든 git 자식 프로세스의 env는 하나의 헬퍼가 생성합니다. `process.env`에서 시작하여 저장소 로컬 변수(`git rev-parse --local-env-vars`가 출력하는 목록: `GIT_DIR`, `GIT_INDEX_FILE`, `GIT_WORK_TREE`, …)와 모든 `GIT_CONFIG_*`를 제거합니다. 프록시나 CA 변수 같은 사용자 설정은 유지합니다. 그런 다음 `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, `LC_ALL=C`와 README 초기 커밋을 포함한 **모든** 커밋에 대한 백업 신원(`GIT_AUTHOR_*`/`GIT_COMMITTER_*` = `Minecraft Backup <minecraft-backup@localhost>`)을 추가합니다. 모든 git 자식 프로세스는 `GIT_CONFIG_KEY_0=commit.gpgSign` / `false`를 받으므로, 사용자의 전역 서명 설정이 백업 커밋을 방해할 수 없습니다.
- 네트워크 명령(`ls-remote`, `clone`, `fetch`, `push`)은 세 개의 항목을 추가로 받습니다(`GIT_CONFIG_COUNT=4`):
  - `http.<remoteBase>.extraHeader=`(빈 값은 다중 값 목록을 초기화함, R14)
  - `http.<remoteBase>.extraHeader=Authorization: Basic <base64("x-access-token:"+token)>`
  - `credential.helper=`(빈 값)
- 매 실행 시 원격 정규화: `git config --unset-all remote.origin.pushurl`(종료 코드 5는 무시) 후 `git remote set-url origin <remoteBase><repo>.git`. 이 과정에서 `backup.sh`가 남긴 토큰 URL도 제거됩니다.
- Git ≥ 2.31이 필요합니다(B-Q3). 버전은 한 번만 확인하며, 이전 버전의 git → `git_too_old`.
- `repository`는 `^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`와 일치해야 합니다. `branch`는 `git check-ref-format --branch <b>`를 통과해야 합니다.
- 오류에는 git의 stderr만 포함되며, env는 절대 포함되지 않습니다.
- **타임아웃**(고정 15분을 대체):

  | 명령 | 제한 |
  |----------|-------|
  | 네트워크 | `GIT_HTTP_LOW_SPEED_LIMIT=1000`, `GIT_HTTP_LOW_SPEED_TIME=300`(5분 동안 1 KB/s 미만이면 중단) |
  | 모든 git 자식 프로세스 | 실제 경과 시간 기준 4시간 상한 |
  | `testConnection`용 `ls-remote` | 60초 |

### B4. Push

저장소 구조(이전 저장소는 `worlds/`만 포함하며 계속 호환됩니다):

```
README.md                    worlds/<world>/…  (mirror of <root>/worlds, without .locks)
servers/<n>/<LEVEL>/…        plus <LEVEL>_nether, <LEVEL>_the_end when present
```

`servers/<n>/data/<LEVEL>/level.dat`이 일반 파일이면 해당 서버에 내부 월드가 있는 것입니다. `LEVEL`은 `config.env`(env 코덱)에서 가져오며 월드 이름 검증기를 통과해야 합니다: `/`, `..`, 빈 값은 허용되지 않습니다. `servers/<n>`, `data`, `data/<LEVEL>`은 심볼릭 링크여서는 안 됩니다. 이 검사에 실패한 서버는 `skipped`로 보고되며 조용히 누락되지 않습니다. `_template`은 건너뜁니다.

1. **사전 조건**: 설정(`not_configured`), 잠금, `INCOMPLETE` 복원 슬롯 없음(`recovery_required`), git 버전 및 브랜치 확인.
2. **캐시** `<root>/backups/worlds`:
   - **`.git` 없음**: `ls-remote --heads origin refs/heads/<b>`를 실행합니다. 종료 코드 ≠ 0 → `auth_failed`/`repo_not_found`/`git_failed`. 네트워크 실패는 절대 "브랜치 없음"으로 취급하지 않습니다(R10).
     - 브랜치 있음: `clone --depth 50 --branch <b>`(현재와 동일). 전체 이력(`--unshallow`)은 prune과 커밋이 누락된 restore에서만 가져옵니다(R5).
     - 브랜치 없음: `init` + `checkout -b <b>` + README 커밋.
   - **`.git` 있음**: `fetch origin +refs/heads/<b>:refs/remotes/origin/<b>`(명시적 refspec이므로 브랜치가 변경되어도 동작함, R10).
     - (a) `origin/<b>`가 로컬 `<b>`의 조상인 경우(실패한 push로 커밋이 남음): 로컬을 유지하며, 이번 push에서 fast-forward로 전송합니다(R11).
     - (b) 그 외에 `local^{tree} == origin^{tree}`인 경우(prune push 후 `update-ref` 전에 비정상 종료): 경고 없이 `checkout -f -B <b> origin/<b>`를 수행합니다.
     - (c) 그 밖의 분기: 경고를 추가한 뒤 `checkout -f -B <b> origin/<b>`를 수행합니다.
3. **누락 월드 보호(R7)**, 캐시를 변경하기 전에 수행:
   - `tracked` = `HEAD`의 월드 디렉터리(`worlds/*`, `servers/*/*`), `source` = 위의 스캔 결과.
   - `tracked − source`가 하나라도 있으면 → `paths`와 함께 `missing_worlds`를 반환하고 아무것도 변경하지 않습니다. 단, `allowMissing: true`인 경우는 예외입니다. `servers/<n>/` 디렉터리 전체가 사라진 서버는 의도적인 삭제로 간주하여 제외합니다. `servers/`가 없거나 `worlds/`가 비어 있는 경우에는 여전히 차단합니다.
   - 동의는 CLI `--allow-missing`과 API 본문의 `allowMissing`으로 전달됩니다. 스케줄러와 정지 시 자동 백업은 이 값을 절대 전달하지 않습니다. 스케줄러의 실패 메시지에는 해결 방법(`mcctl backup push --allow-missing`)이 명시됩니다.
   - 소스가 비어 있고 `HEAD`도 비어 있으면 → `empty_source`.
4. **런타임 게이트 (K3)**: `environment.isAvailable()`이 false이면 → `runtime_unavailable`. 그다음 `running = runtime.list({ running: true, strict: true })`를 실행하며, `docker ps`가 실패하면 예외가 발생하여 → `runtime_unavailable`. `strict`가 없으면 D1은 실패 시 `[]`("실행 중인 것 없음")를 반환합니다. `worlds/` 또는 `servers/`가 심볼릭 링크이면 → `unsupported_layout`.
5. **플러시 및 복사**:
   - `save-off`를 보내기 **전에** 각 서버를 정리 목록에 추가합니다.
   - `save-off`를 보낸 다음 `save-all flush`를 보내며, 각각 `signal: AbortSignal.timeout(60_000)`을 사용합니다. 종료 코드가 0이 아니거나 중단되면 → `flush_failed`이며, 아무것도 복사하지 않습니다.
   - 복사: `fs.rm` + `fs.cp(src, dst, { recursive: true, filter })`. `.locks`는 절대 복사하지 않으며, 심볼릭 링크가 있으면 → `unsupported_layout`이고 커밋하지 않습니다. `worlds/`는 RCON 실행 전에 심볼릭 링크를 검사하고, 내부 월드는 복사 필터에서 검사합니다.
   - **`finally`**: 정리 목록의 각 서버에 `save-on`을 개별적으로 보냅니다. 푸시가 성공하면 실패 건은 서버 이름과 함께 `warnings`에 기록됩니다. 플러시, 복사 또는 이후의 git 단계(commit, push)가 실패하면 save-on 실패 내용이 오류 메시지에 추가되고 해당 서버가 `servers`에 추가됩니다.
6. **커밋 및 푸시**:
   - `add -A`. `diff --cached --quiet`가 0으로 종료되면 → `{ changed: false }`이며, 이는 성공입니다(#8).
   - 그렇지 않으면 `commit -m <message>`(기본값 `Backup: YYYY-MM-DD HH:MM:SS`)를 실행한 다음, 강제 없이 `push origin <b>:refs/heads/<b>`를 실행합니다.
   - 푸시가 실패해도 로컬 커밋은 유지되며, 다음 실행의 2단계에서 이를 복구 ref로 저장합니다.

`ponytail:` rm + cp는 모든 파일을 다시 쓰므로 git은 실행할 때마다 전체 트리를 다시 해시합니다. 동작은 올바르지만 매우 큰 월드에서는 느립니다. 크기/mtime 기반 단축(`core.checkStat=minimal`)은 변경 사항을 놓칠 수 있어 채택하지 않았습니다(S2).

### B5. 복원

1. **사전 조건**: 잠금(`lockWaitMs: 0`); `INCOMPLETE` 슬롯이 없어야 함(`recovery_required`); 남아 있는 `backups/.restore-*` 스테이징 디렉터리를 삭제한 다음 `worktree prune` 실행; 캐시가 없으면 → B4 2단계 실행(설정 필요).
2. **커밋**: `commit`은 `^[0-9a-f]{4,40}$`와 일치해야 합니다. `fetch`. `rev-parse --verify <c>^{commit}`으로 전체 OID를 얻으며, 이후의 모든 명령은 이 값을 사용합니다. 커밋이 없고 캐시가 shallow 상태이면 `fetch --unshallow`를 실행한 후 재시도합니다. 그 외에는 → `commit_not_found`.
3. **런타임 게이트**: `isAvailable()`이 false이거나 strict 목록 조회가 실패하면 → `runtime_unavailable`. 실행 중인 서버가 하나라도 있으면 → `servers_running`. 월드 → 서버 매핑은 #670 이전까지 신뢰할 수 없으므로, 영향을 받는 월드를 사용하는 서버뿐 아니라 모든 서버를 검사합니다.
4. **스테이징 및 계획**, 운영 데이터는 건드리지 않습니다:
   - `worktree add --detach backups/.restore-<ts> <oid>`. 이렇게 하면 커밋의 정확한 트리를 얻을 수 있으며(#3), 캐시의 HEAD, 인덱스, 작업 트리는 그대로 유지됩니다.
   - 검증:
     - 복원 가능한 페이로드가 하나 이상 있어야 합니다: 비어 있지 않은 `worlds/` 또는 `servers/<n>/<dir>/level.dat` → 그렇지 않으면 `empty_source`(R8).
     - 스테이징에 심볼릭 링크가 있으면 → `unsupported_layout`. 커밋에 포함된 `.locks` 항목은 무시합니다.
     - 서버 n에 대한 커밋의 메인 월드 디렉터리 ≠ 현재 유효한 `LEVEL`이면 → `restore_conflict`(R8).
     - `worlds/`, 대상 `data/` 디렉터리, `backups/`가 서로 다른 장치에 있으면 → `unsupported_layout`. 복사 방식의 대체 경로는 없습니다(S2).
   - 대상:
     - `worlds/`(`.locks`를 제외한 모든 항목), 커밋에 `worlds/`가 있는 경우에만 해당합니다. 내부 월드만 담긴 이전 스냅샷은 운영 중인 `worlds/`를 건드리지 않습니다.
     - 커밋의 각 `servers/<n>/`에 대해: 커밋에 있는 각 디렉터리 이름의 `data/<dir>`, 그리고 현재의 `<LEVEL>{,_nether,_the_end}`.
     - 커밋에 없는 서버는 건드리지 않습니다. `servers/<n>/`가 사라졌거나 경로가 심볼릭 링크인 서버는 `skipped`로 처리됩니다.
   - 첫 번째 rename 전에: `worlds/`와 `servers/`는 링크가 아니어야 하며, 모든 운영 대상과 관리 대상 상위 디렉터리(`worlds/`, `servers/<n>/`, `servers/<n>/data/`)를 `lstat`으로 검사합니다. 링크이거나 `backups/`와 다른 장치에 있으면 → `unsupported_layout`.
5. 첫 번째 이동 직전에 **런타임 게이트를 다시 확인합니다**(strict)(K3, R1).
6. **교체**:
   - 슬롯 `backups/restore-previous/<ISO-ts>/`를 생성합니다. 첫 번째 이동 전에 계획된 대상 목록을 해당 슬롯의 `INCOMPLETE` 파일에 한 번 기록하며, 이것이 수동 복구 기록이 됩니다.
   - 각 대상에 대해 (a) 운영 → 슬롯으로 `rename`(존재하는 경우)한 다음, (b) 스테이징 → 운영으로 `rename`합니다. 완료된 단계는 메모리에 보관합니다.
   - `.locks`는 절대 이동하지 않습니다.
7. **실패 시 메모리에 기록된 단계를 역순으로 롤백합니다**:
   - 각 (b): 운영 → `slot/.new/…`로 이동합니다. 새 데이터는 삭제하지 않고 따로 보관합니다.
   - 각 (a): 슬롯 → 운영으로 이동합니다.
   - 전체 롤백 → 슬롯 전체를 삭제하고(슬롯에는 커밋의 보관용 사본만 있으며, 이는 git에 여전히 남아 있음) 원래 오류를 반환합니다. 따라서 롤백된 슬롯은 순환 보관 개수에 포함되지 않습니다. 부분 롤백 → `INCOMPLETE`를 유지하고 슬롯 경로와 함께 `io_failed`를 반환합니다. 이후 모든 푸시나 복원은 운영자가 `INCOMPLETE`의 대상 목록에 따라 수동으로 복구할 때까지 `recovery_required`를 반환합니다(문서화되어 있으며, S3에는 `--recover` 명령이 없습니다).
8. **성공 시**: `INCOMPLETE`를 제거한 다음 순환 정리합니다. 완료된 최신 슬롯 3개를 유지하고 그보다 오래된 완료 슬롯은 삭제합니다. `INCOMPLETE` 슬롯은 절대 삭제하지 않으며, 교체가 성공하기 전에는 아무것도 삭제하지 않습니다(K2).
9. **`finally`**: `worktree remove --force`를 실행한 다음 잠금을 해제합니다. 정리 오류가 주 오류를 가리는 일은 없습니다. 정리 오류는 주 오류의 메시지에 추가되며, 코드와 슬롯 경로는 유지됩니다(`withCleanup`).

포트는 절대 프롬프트를 표시하지 않습니다(#4). `mcctl backup restore <commit>`은 `--force`가 없으면 확인을 요청하며, 대화형 `BackupUseCase.restore()`는 변경되지 않습니다. 기존 `worlds.bak.<ts>` 디렉터리는 그대로 두며, 제거 방법은 문서에서 안내합니다(B-Q5).

**알려진 제한 사항 (R1, B-Q7)**: mc-router 자동 스케일링이나 CLI 또는 API를 통한 시작으로 인해 5단계와 마지막 rename 사이에 서버가 실행될 수 있습니다. S3는 mc-router를 중지하거나 시작 경로를 잠그지 않습니다. 문서에는 다음과 같이 안내합니다: "복원하기 전에 mc-router를 중지하거나 자동 스케일링을 비활성화하십시오".

### B6. 기록, 상태, diff, 연결 테스트

- `history`: `git log -n <limit> --format=%H%x00%aI%x00%an%x00%s%x1e`. 메시지에 포함된 `|`와 `"`도 안전하게 처리됩니다. 전체 해시를 반환하며, API 라우트는 7자리 `hash` 필드를 유지합니다(#12).
- `status`: env 코덱과 `git log -1 --format=%H%x00%aI`. `configured`는 종료 코드가 아니라 키에서 결정됩니다(#13). `.env`를 읽을 수 없거나 git 오류가 발생하면 `configured: false`가 아니라 `{ ok: false }`입니다(S5).
- `diff`: **포팅하지 않습니다. 이는 명시적인 범위 변경입니다(S4).** 사용자 진입점이 없습니다: `mcctl backup`에는 `init|status|push|history|restore`만 있으며(`cli/src/index.ts`의 `diff`는 `config-snapshot diff`입니다), API와 콘솔에는 diff 라우트가 없고, 문서에서도 언급하지 않습니다. 저장소의 `mcctl.sh`/`backup.sh`를 직접 실행해야만 접근할 수 있습니다.
- `testConnection`(#10): B3 env로 `ls-remote --heads <remoteBase><repo>.git`을 실행합니다. 종료 코드 0 → ok. stderr에 `Repository not found`/`404` → `repo_not_found`; `Authentication failed`/`401`/`403` → `auth_failed`.

### B7. 보존 정책 재작성 (#9)

`prune(policy)`가 `truncateHistory`/`applyRetentionPolicy`를 대체합니다. 스케줄러는 푸시 후에 이를 실행합니다. prune 실패는 감사 로그에 기록되며(lease 충돌은 별도로 기록), 실행 자체를 실패시키지는 않습니다.

1. **사전 조건**: 잠금 및 설정. 원격을 정규화하고 `fetch`(B4 refspec)만 수행하며, 체크아웃은 하지 않습니다. 변경되지 않은 로컬 `<b>` ≠ `origin/<b>`이면 경고와 함께 건너뛰고 어떤 ref도 건드리지 않습니다(다음 푸시에서 조정, B4 2단계). 캐시가 없는 경우에만 B4 2단계 전체를 실행합니다.
2. **전체 기록**: `rev-parse --is-shallow-repository`가 true이면 `fetch --unshallow`를 실행하며, 이것이 실패하면 → prune하지 않습니다(R5). `oldTip = origin/<b>`로 고정합니다.
3. **유지 집합**: `rev-list --first-parent oldTip`를 체인 순서대로 순회합니다.
   - **팁은 항상 유지합니다**(R6, K5).
   - 이전 커밋은 최신 `maxCount` 이내이면서, 별도로 작성자 날짜가 ≥ `now − maxAgeDays × 86 400 000 ms`인 경우 유지합니다. 이로써 `--reverse -1`이 최신 커밋을 반환하던 문제가 해결됩니다.
   - 제거할 것이 없으면 → `{ removed: 0 }`.
4. 원래 체인 순서대로 **재구성**합니다: `commit-tree <c>^{tree} [-p <prev>] -m <full message>`를 원래의 author/committer 이름, 이메일, `%aI`/`%cI` 날짜를 env에 설정하여 실행합니다. 푸시 전 불변 조건: `newTip^{tree} == oldTip^{tree}`(R6). ref, 인덱스, 작업 트리는 변경되지 않습니다.
5. **게시**:
   - `push --force-with-lease=refs/heads/<b>:<oldTip> origin <newTip>:refs/heads/<b>`.
   - 성공 시: `update-ref refs/heads/<b> <newTip> <oldTip>`를 실행한 다음 상태 파일을 삭제합니다. 트리가 동일하므로 인덱스는 유효한 상태로 유지됩니다.
6. **불확실한 결과 (R12)**: 푸시 오류나 타임아웃이 발생하면 `ls-remote origin refs/heads/<b>`를 실행합니다.
   - `= newTip` → `update-ref` 후 성공.
   - `= oldTip` → 실패, 아무것도 변경되지 않음.
   - 그 외 → `lease_conflict`.
   - 원격은 항상 완전한 이전 기록 또는 새 기록이며, 부분적인 상태가 되지 않습니다. 보상용 강제 푸시는 없습니다. 푸시와 `update-ref` 사이에 크래시가 발생하면 다음 푸시에서 해결됩니다(B4 2단계, 경우 b: 트리 동일).

### B8. 버그 → 설계 → 검증 테스트

"repo"는 실제 git, 로컬 bare 원격(`remoteBase = file://…`), 임시 `<root>`를 의미합니다. 테스트는 다섯 개 묶음(Codex)으로 분류됩니다: **R** 복원 장애 주입, **L** 실제 프로세스 잠금, **H** 실제 git 기록, **U** 불확실한 원격 결과, **I** 통합 및 전환.

| # | 버그 | 해결 위치 | 검증 테스트 (먼저 실패 확인) |
|---|-----|----------|--------------------------|
| 1 | 플러시 없이 복사 | B4.4–5 | 가짜 런타임/콘솔: `save-off`×n → `flush`×n → 복사 → `save-on`×n; 플러시가 중단되거나(자식 프로세스 종료) 복사에서 예외가 발생해도 `save-on`을 전송; `isAvailable()` false → `runtime_unavailable`, 복사 없음 |
| 2 | 실행 중인 서버 위에 복원; `.locks` 손실 | B5.3, B5.5, B5.6 | repo: 실행 중 → 거부; 첫 확인 이후 시작된 서버는 재확인에서 감지; `.locks`가 바이트 단위로 동일; 커밋의 `.locks`는 무시 |
| 3 | 커밋이 섞인 복원 | B5.4 | repo: A {x}, B {x, y}; A 복원 → `y` 없음, `x` = A의 바이트 |
| 4 | 복원이 stdin에서 대기 | B5, B3 | 모든 git env에 `GIT_TERMINAL_PROMPT=0`; API 복원이 완료됨 |
| 5 | 잠금 없음 | B2 | **L**: 자식 프로세스 2개 중 하나가 잠금 보유 → `locked`; 종료된 pid → 인수; `EPERM`, 다른 호스트, 살아 있는 pid의 오래된 `startedAt` → `locked`; 오래된 잠금 하나를 두고 두 경쟁자(배리어) → 정확히 하나만 획득; 대기 후 성공 |
| 6 | 내부 월드 누락 | B4 레이아웃, B5.4 | repo: `servers/a/data/w` + `w_nether` 백업 및 복원; 내부 월드만 있는 커밋도 복원 가능; 이전 `worlds/` 전용 커밋은 이를 건드리지 않음; LEVEL 변경 → `restore_conflict`; 심볼릭 링크된 `data` → `skipped` |
| 7 | npm 설치: 동기화 없이 커밋 | B1 | **I**: `scripts/`가 없는 root → 푸시가 월드 콘텐츠를 커밋; API와 스케줄러에 `backup.sh` 스크립트 조회 없음 |
| 8 | "변경 없음" = 실패 | B4.6 | repo: 두 번째 푸시 → `changed: false`; 라우트 200; 스케줄러 성공; 변경 없는 푸시 이후 prune 정상 동작 |
| 9 | 안전하지 않은 보존 정책 재작성 | B7 | **H**: 60개 이상의 커밋을 shallow로 클론(shallow 여부 검증), 기간 기준만, 개수 > 50, 조합 → 유지된 트리 일치; 작성자 날짜가 오래된 팁도 유지; 트리 불변 조건 충족. **U**: lease 충돌, hook 거부, 원격 적용 후 타임아웃 → 새 기록으로 수렴; `update-ref` 전 크래시 → 다음 실행에서 해결 |
| 10 | 연결 테스트 실패; argv에 토큰 노출 | B6, B3 | `PATH`의 가짜 `git`이 argv/env 기록: argv에 토큰 없음, 헤더는 env에 있음, 상속된 `GIT_DIR`/`GIT_CONFIG_*` 제거, 프록시 변수 유지; 종료 코드/stderr 매핑; `BackupUseCase` 초기화 성공 |
| 11 | `backup.sh` URL에 토큰 포함 | B3 | clone/fetch/push 전 과정에서 실제 git을 감싼 `PATH` 래퍼: 어떤 argv에도 토큰 없음; `.git/config`에 토큰 없음, 오래된 `extraHeader` 영향 없음, `pushurl` 없음 |
| 12 | 기록이 항상 비어 있음 | B6 | repo: `\|`와 `"`가 포함된 메시지 → 정확한 항목, 최신순; `BackupUseCase`가 이를 매핑(PR2) |
| 13 | 상태 레이블/`configured` | B6 | 키가 없는 `.env` → `configured: false`; 키가 있으면 → 실제 값; 읽을 수 없는 `.env` → `{ ok: false }` |

묶음 **R**은 리뷰 사례도 다룹니다: N번째 rename 실패 → 원본 바이트 복구 가능; 부분 롤백 → `INCOMPLETE`가 다음 푸시와 복원을 차단; 순환 정리 시 슬롯 3개 유지; 푸시 R7(월드 하나 누락 → `missing_worlds`, 원격 변경 없음); 삭제된 `servers/<n>/`는 `missing_worlds`가 아님; R11(푸시 실패 → 다음 푸시가 보관된 커밋을 fast-forward로 전송); `update-ref` 전 크래시 → 경우 (b).

### B9. 테스트 계획 및 PR 분할

- 동작은 실제 git과 bare 원격으로 테스트합니다. `PATH`의 가짜 `git`은 argv와 env를 관찰해야 하는 경우에만 사용합니다. 유지할 동작을 먼저 특성화합니다: 캐시 경로, 기본 브랜치, README 초기화, 메시지 형식, ID 정보, `.locks` 제외.
- **PR1 (core)**: 포트, 어댑터, 헬퍼, `IServerConsolePort` signal 옵션(Docker 어댑터 포함), 묶음 L/H/U/R 및 B8의 어댑터 행. 추가만 하며 호출 지점은 변경하지 않습니다.
- **PR2 (cli + backend)**:
  - 확장된 `BackupUseCase`; CLI `Container`; `mcctl backup push --auto`가 10분 대기를 갖는 비대화형으로 변경(현재는 `--auto`가 무시됨); `--allow-missing`; 복원 확인.
  - API 라우트(코드 → 400/404/409/500, 7자리 해시 유지) 및 스케줄러.
  - `mcctl.sh`: `ShellAdapter`가 두 변수(`process.execPath`, `process.argv[1]`)를 내보낸 경우 정지 시 자동 백업과 `cmd_backup` 모두 `"${MCCTL_NODE:-node}" "$MCCTL_CLI" backup …`을 호출하고, 그렇지 않으면 `PATH`의 `mcctl`을, 그것도 없으면 경고를 출력합니다. PR2 이후에는 `mcctl.sh`에서 잠금 없이 동작하는 `backup.sh` 쓰기 경로에 접근할 수 없습니다(S3).
- **PR3**: `backup.sh`와 사용하지 않는 CLI `lib/shell.ts backup()`을 삭제합니다. 사용 중단된 `ShellAdapter.backup*`는 명확한 실패를 반환합니다. `env-file.ts` 주석과 EN/KO 문서(복원 사전 조건, 수동 잠금 제거, `INCOMPLETE` 슬롯의 수동 복구)를 수정합니다. `test:scripts`와 `verify:package`가 통과해야 합니다. **PR2와 PR3는 같은 릴리즈에 포함됩니다.**

### B10. 결정 사항 및 미결 질문

| | 결정 (2026-10-23) |
|---|---|
| B-Q1 | 정책은 어댑터에, 단일 포트 (S1) |
| B-Q2 | `IWorldBackupPort \| IShellPort`로 확장; #736에서 축소 (K1) |
| B-Q3 | git ≥ 2.31 |
| B-Q4 | `diff` 포팅하지 않음; 명시적 범위 변경, 진입점 없음 (S4) |
| B-Q5 | `worlds.bak.*` 유지; 제거 방법 문서화 |
| B-Q6 | 플러시가 하나라도 실패하면 푸시 실패 |
| B-Q7 | 문서 + `isAvailable` + 교체 전 재확인; 경쟁 상태는 알려진 제한 사항 |
| B-Q8 | 크래시 후 `save-off`가 남아 있는 상태: 수용하고 문서화 |
| B-Q9 | API/콘솔 정지는 자동 백업하지 않음; #734에서 담당 |

채택하지 않은 사항: RCON에 대한 `Promise.race`(`AbortSignal`이 실제로 자식 프로세스를 종료함, R9); `core.checkStat=minimal`(변경 사항을 놓칠 수 있음)과 `verbatimSymlinks`(심볼릭 링크는 거부됨); prune 후 `reflog expire`(로컬 디스크는 승인 기준이 아니며, 자동 gc가 처리함); mc-router 중지 또는 시작 경로 잠금(S3 범위 밖, R1).

재검토에서 확정된 사항: 옵션 이름은 CLI `--allow-missing` / API `allowMissing`; S3에서 `INCOMPLETE` 복구는 수동; 두 가지 알려진 제한 사항(복원 중 자동 시작, 세 개의 잠금 경쟁자)은 수용합니다.

## 스크립트 제거 S5: `mcctl.sh` (#734)

`mcctl.sh`는 삭제되었습니다. 새 포트는 없으며, 기존 포트에 선택적 매개변수 하나가 추가되었습니다.

| 경로 | 이전 | 이후 |
|------|--------|-------|
| CLI `start`/`stop <server>` | `ShellExecutor.mcctl` → `mcctl.sh` | `ServerName`을 사용하는 `IContainerRuntimePort.start`/`stop`(`commands/lifecycle.ts`). 종료 코드 유지: 2 = 이미 실행 중(start) / 실행 중 아님(stop), 1 = `servers/<name>/docker-compose.yml`이 없거나 런타임을 조회할 수 없음(`check_docker`를 대체하여 `list({ strict: true })`로 `not_found` 확인) |
| CLI `console <server>` | `docker exec -i mc-<name> rcon-cli` | `mcctl rcon` 세션: `getStatus` + `IServerConsolePort.getEndpoint` + TCP를 통한 `rcon-client`([#715와의 정렬](#alignment-with-715-script-removal)의 `mcctl.sh` 행). 각 줄은 순서대로 실행되며, EOF 시 마지막 응답 후 종료합니다. 클라이언트의 `end`는 세션을 종료(0)하고, `error`는 1로 종료합니다 |
| 정지 시 자동 백업 | `mcctl.sh stop` → `mcctl backup push --auto` | `autoBackupOnStop(backup, server)`(공용): `status()` → `configured && autoOnStop` → `push({ lockWaitMs: 600000 })`, `allowMissing`은 절대 사용하지 않으며 절대 reject하지 않습니다. CLI `stop <server>`는 이를 대기합니다(실패 시 경고, 종료 코드 0). API 정지 라우트는 이를 백그라운드에서 실행하고 결과를 로그에 기록하며, `onClose` 훅이 실행 중인 작업을 대기합니다(최대 `AUTO_BACKUP_CLOSE_WAIT_MS`, 2분; 90초가 지나면 `push`의 `signal`로 중단하며, 어댑터는 다음 save-off 또는 복사할 파일 전에 멈추고 `save-on`을 보낸 뒤 `aborted`로 실패합니다. 생성된 PM2 설정은 mcctl-api에 `kill_timeout` `API_PM2_KILL_TIMEOUT_MS`, 130초를 부여합니다). 이를 통해 어댑터의 `save-on` 복구가 종료 과정에서 끊기지 않습니다(B-Q9 종료). 시작, 재시작, `stop --all` 및 서버 삭제(S7)는 백업하지 않습니다 |
| `createWorld` SEED | `IShellPort.setServerConfig` → `mcctl.sh config` | `IWorldAssignmentPort.assign(world, server, { seed })`: `LEVEL`과 함께 한 번에 기록(#675 이후 ServerSpec을 통해, ADR-0003 §6). `LEVEL`이 변경되지 않아도 `SEED`는 기록됩니다. `WorldManagementUseCase`의 `shell` 매개변수는 사용되지 않습니다(`@deprecated`) |
| 정지 여부 확인 | `checkServerStopped`가 `not_found`를 통과시킴 | `not_found`는 `list({ strict: true })`가 성공한 경우에만 통과하므로, 접근할 수 없는 런타임은 `undetermined`입니다(fail-closed) |
| 삭제 전 정지 | `IShellPort.stopServer` | `DeleteServerUseCase(..., runtime?)`: 주어진 경우(CLI) `runtime.stop`을 실행한 다음 `delete-server.sh`를 실행합니다. #735 이후로는 별도의 정지 단계가 없습니다: `deprovision`이 `runtime.remove`로 컨테이너를 정지하고 제거합니다([S7](#script-removal-s7-delete-serversh-735)) |
| API | `lib/world-use-case.ts`의 `new ShellAdapter({ paths })` | 없음: API는 더 이상 월드 작업을 위해 `<root>/scripts`를 확인하지 않습니다 |

`IShellPort`/`ShellAdapter`의 `startServer`, `stopServer`, `serverStatus`, `setServerConfig`, `logs`, `console`, `status`는 v2 시그니처를 유지하며, 스크립트를 실행하지 않고 `mcctl.sh was removed (#734); use …`를 반환합니다(#736에서 제거됨). API 정지 라우트는 #875에서 미결 질문 2가 해결될 때까지 `executeServerAction`(`docker compose stop`)을 유지했습니다.

## 스크립트 제거 S7: `delete-server.sh` (#735) {#script-removal-s7-delete-serversh-735}

`mcctl delete`와 `DELETE /api/servers/:name`은 TypeScript로 삭제를 수행합니다. 새 포트는 없으며, 기존 포트 세 개에 메서드가 추가됩니다(모두 v2.33.0에 포함되지 않았으므로 호환성을 깨뜨리는 변경이 아닙니다).

| 단계 | `delete-server.sh` | TypeScript (`DeleteServerUseCase.deprovision(name, { deleteWorld })`) |
|------|--------------------|------------------------------------------------------------------------|
| 월드 계획 | 모든 작업 전에 `plan_worlds`, `worlds_outside_server` | `specRepo.delete(name, { deleteWorld, dryRun: true })`: 동일한 규칙(아래 참조). 안전하지 않은 계획은 컨테이너를 건드리기 전에 거부됩니다 |
| 컨테이너 정지 및 제거 | `docker ps -a`, `compose stop` + `compose rm -f` 또는 `docker rm -f` | `IContainerRuntimePort.remove(name)`. 실패하면 "Nothing was deleted"와 함께 거부됩니다 |
| 다시 계획하고(서버가 중지되는 동안 쓰기를 할 수 있음), include 항목을 제거하고, 월드를 이동한 다음 `servers/<n>`을 삭제합니다 | 2단계와 4단계, 이동 전에 include 처리 | `specRepo.delete(name, { deleteWorld })`: 계획을 세우고, `servers/.compose.yml.lock` 잠금(#675 `acquireFileLock`) 아래에서 include 항목을 제거하고, 이동(`rename`; `EXDEV`가 발생하면 `mv`와 마찬가지로 비재귀 `mkdir`로 `worlds/<w>`를 선점하고, 복사한 뒤, 원본을 제거)한 다음 `servers/<n>`을 삭제합니다. 삭제는 mcctl이 작성하는 항목만 처리합니다. 해당 서버의 항목(`servers/<n>/` 내부 경로, `./alpha/x`는 정규화되며 `alphabet/x`는 해당하지 않음)은 `<n>/docker-compose.yml`이라는 하나의 문자열이어야 합니다. 서버에 대해 직접 작성한 항목(긴 형식, 경로 그룹, 다른 파일, 사용자 지정 compose 파일, 두 번 나오는 항목)은 삭제 잠금 직후, 컨테이너를 건드리기 전에 `conflict`로 거부되며, 드라이 런도 마찬가지입니다. 다른 서버의 항목은 절대 변경되지 않습니다. 스크립트와 마찬가지로 항목을 먼저 처리합니다. `mcctl start`와 `POST /api/servers/:name/start`는 삭제 큐를 거치지 않으므로, 월드를 복사하는 동안 `docker compose up -d mc-<n>`이 서버를 다시 생성해서는 안 됩니다. 이동과 `rm`은 잠금 밖에서 수행되므로, 복사가 오래 걸려도 다른 쓰기 작업이 `locked`로 실패하지 않습니다. 이동이 실패하면 잠금을 다시 획득하여 항목을 되돌립니다(파일이 변경되지 않았으면 교체된 텍스트를, 그렇지 않으면 해당 서버를 가리키는 항목이 없을 때 문자열 항목을 추가하며, `servers/<n>/docker-compose.yml`이 없으면 건너뜁니다). 이것마저 실패하면 오류 메시지에 수동으로 되돌리는 방법이 추가됩니다. 삭제 전체는 드라이 런을 포함하여 `servers/.<n>.delete.lock`(`acquireFileLock`, 대기 없음)을 보유하므로, 어떤 프로세스(CLI 또는 API)에서든 같은 서버를 두 번째로 삭제하면 `locked`로 실패합니다. 실패 시에는 컨테이너가 이미 제거되었다는 사실과 이미 이동된 월드를 알려 줍니다. `rm`으로 제거할 수 없는 파일은 `sudo rm -rf` 안내와 함께 경고로 처리됩니다(삭제는 성공하며 호스트 이름 단계가 실행됩니다) |
| 호스트 이름 | 3단계, 디렉터리 처리 전 | 파일 처리 후 `IHostnameRegistrarPort.unregister('<name>.local')`, 최선 노력 방식(건너뛰면 경고) |
| compose 프로젝트 검증 | include 편집 후 `docker compose config` 실행, 실패 시 백업 복원 | 제거됨: include 편집은 키 하나에 대한 YAML 편집(`removeIncludeEntry`)이므로 파일이 유효한 상태로 유지됩니다 |

- **월드 계획** (`infrastructure/adapters/server-spec/serverWorldPlan.ts`, #652): `data/<LEVEL>`, `_nether`, `_the_end`(심볼릭 링크가 아닌 실제 폴더)는 `worlds/`로 이동합니다. 다음 경우에는 아무것도 변경하지 않고 거부합니다: `worlds/<w>`가 이미 있는 경우(`conflict`), `data/<LEVEL>` 없이 차원 폴더만 있는 경우, `servers/<n>` 또는 `data/`가 심볼릭 링크인 경우, 서버에 다른 월드 폴더(`level.dat`, `level.dat_old`, `region/`, `*.mca`)가 있는 경우, 대상이 서버 내부에 있는 심볼릭 링크인 경우(모두 `undetermined`). `deleteWorld`를 지정하면 이러한 거부를 무시합니다. `worlds/`가 서버 내부로 해석되는 경우에는 `deleteWorld`를 지정해도 거부됩니다. **`LEVEL`은 ADR-0002 스냅숏 리더가 읽습니다**(Compose 의미 체계: 따옴표, 인라인 주석, 마지막 정의 적용). 스크립트의 "일반 `LEVEL=` 줄 하나" 규칙을 따르지 않습니다. 리더가 판단할 수 없는 서버(유효하지 않거나 보간된 `LEVEL`, 지원되지 않는 `--universe`)는 `deleteWorld`가 없으면 중단됩니다. 월드 폴더 검사 덕분에 `LEVEL`을 잘못 읽더라도 데이터가 손실되지 않습니다. 다른 월드가 발견되면 삭제가 중지됩니다.
- **할당 해제**: 호출할 것이 없습니다. 할당은 서버의 `LEVEL`(ADR-0002 R3, R5)이므로 `servers/<n>/config.env`와 함께 사라집니다. `IWorldAssignmentPort.release`(`<server>`로 대체)는 유지되는 서버를 위한 것입니다.
- **삭제 전 백업 없음.** `remove`는 중지 시 자동 백업(S5) 없이 컨테이너를 중지하므로, 삭제 시 `BACKUP_AUTO_ON_STOP`이 실행되지 않습니다. 월드는 `worlds/`에 보존되며(#652), `--delete-world`는 월드를 삭제하겠다는 명시적인 요청입니다.
- **`unregister` 명령 형태** (README sudoers, #751): `sudo -n sed -i '/^[^#]*[[:space:]]<host>\([[:space:]]\|#\|$\)/d' /etc/avahi/hosts`를 실행한 다음 `sudo -n systemctl restart avahi-daemon`을 실행하며, 셸 없이 argv로 전달합니다. `<host>`는 `[ ] \ . * ^ $ /`를 이스케이프 처리한 검증된 호스트 이름입니다(제거된 `avahi_remove_host`의 표현식). 비밀번호(CLI `--sudo-password` / `MCCTL_SUDO_PASSWORD` / 프롬프트, API 요청 본문 `sudoPassword`)는 먼저 stdin을 통해 `sudo -S -p '' -v`에 전달되며, `sed`나 환경 변수에는 절대 전달되지 않습니다(#682). 빈 비밀번호는 비밀번호가 없는 것으로 처리합니다. hosts 파일이 없거나 정확히 일치하는 항목이 없으면 `unchanged`입니다.
- **API**: `DELETE /api/servers/:name`은 선택적 JSON 본문 `{ "sudoPassword": "..." }`를 받습니다(생성 시와 마찬가지로 쓰기 전용이며, URL은 로그에 기록되므로 쿼리 매개변수를 사용하지 않습니다). #735 이전에는 이 라우트가 비밀번호 없이 스크립트를 실행했으므로, sudo에 비밀번호가 필요하지 않은 경우가 아니면 avahi 항목이 남아 있었습니다. 호스트 이름이 제거되지 않은 경우 200 응답 본문에 선택적 `warning`이 추가됩니다. `force`는 더 이상 아무것도 변경하지 않습니다(`remove`가 컨테이너를 중지합니다). 생성/삭제 큐(#656)는 변경되지 않았습니다.
- **사용 중단** (#736에서 제거됨): `IShellPort.deleteServer`, `ShellAdapter.deleteServer`("delete-server.sh was removed in #735; …" 메시지와 함께 거부하며 아무것도 실행하지 않음). `runtime?`이 없는 `DeleteServerUseCase`(#734)와 새로 추가된 선택적 후행 매개변수 `deprovision?`(`{ specRepo, hostnames? }`)도 같은 메시지와 함께 거부합니다.
- **제거된 스크립트와 테스트**: `delete-server.sh`, `delete-server.bats`, `sudo-password.bats`(해당 케이스는 avahi 어댑터의 vitest 테스트로 옮겨짐), `tests/fake-bin/docker`, 그리고 `delete-server.sh`, `mcctl.sh`(S5) 또는 그 테스트에서만 사용하던 모든 `lib/common.sh` 및 `tests/helpers.bash` 헬퍼. `lib/common.sh`에는 `naming-rules.bats`가 테스트하는 이름 검증 함수가 남아 있으며, `platform/scripts/`의 최상위에는 `*.sh` 파일이 더 이상 없습니다.
