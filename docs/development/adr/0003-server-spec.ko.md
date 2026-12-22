# ADR-0003: 단일 서버 정의인 ServerSpec

| | |
|---|---|
| **상태** | system-architect 검토 후 변경 사항을 반영하여 승인됨 (2026-10-23), PR 1 (#754), PR 2 (#754), PR 3 (`feature/675-provision`)에서 구현 |
| **이슈** | [#675](https://github.com/smallmiro/minecraft-server-manager/issues/675) (Hardening D5, 마일스톤 M4 #645), #715 S8(`create-server.sh` 대체) 포함 |
| **변경 사항** | [ADR-0001](0001-container-runtime-ports.md): `IServerSpecRepository`에 `load`/`write` 추가(v2 메서드 유지), `IHostnameRegistrarPort.register`/`unregister` |
| **기반** | [ADR-0002](0002-world-server-assignment.md) (#670, `LEVEL`이 할당임, PR #750에서 병합), PR #749 (#656: env 코덱, `atomicWriteFile`, API 생성/삭제 큐), #651 (단일 템플릿), #649 (이름), #654 (런타임 포트), #751 (avahi sudoers 구조) |
| **관련 항목** | #735 (S7 삭제), #657 (생성 정리), #658 (진행 상황), #736 (S9, v3.0.0), #641 (k8s), #655 (월드 마이그레이션), #737, #726 |

## 배경

- 서버 하나가 일곱 곳에서 정의됩니다: `config.env`, 서버 `docker-compose.yml`(이미지 태그, 라우터 레이블), `servers/compose.yml` include 목록, `.env`(`HOST_IPS`), `.mcctl.json`, `/etc/avahi/hosts`, 잠금 파일(ADR-0002 이후 제거됨).
- 이를 쓰는 코드 경로가 열 개가 넘으며([쓰기 경로](#6-write-paths)의 표 참고), 그중 네 곳은 정규식으로 compose YAML을 편집합니다(B4).
- `create-server.sh`(789줄)는 `cp` + `sed`로 서버를 구성하고, 실패 시 `servers/<n>`을 남기며(#657), API가 파싱할 수 없는 진행 상황을 출력합니다(#658).
- k8s 어댑터(#641)에는 매니페스트를 렌더링할 런타임 중립적인 단일 정의가 필요합니다(계획 §12, 조건 3).

## 결정 요약

1. **`servers/<n>/server.yaml`이 정의입니다.** `config.env`, 서버 `docker-compose.yml`, include 항목은 이 파일에서 **생성**됩니다. 플랫폼 파일(`.env`, 메인 compose, `.mcctl.json`)은 스펙에 포함되지 않습니다.
2. **작은 타입 지정 코어 + `env` 패스스루.** 타입 지정 필드는 mcctl이 판단하거나 렌더러가 변환해야 하는 항목(유형, 버전, 메모리, 이미지, 월드, 라우팅)에만 사용합니다. 그 밖의 모든 `config.env` 키는 `env`에 그대로 보존되므로 가져오기 시 손실이 없습니다.
3. **v2.x에서는 읽는 쪽이 바뀌지 않습니다.** 생성된 파일은 저장할 때마다 다시 작성되므로 기존 읽기 코드(`ServerRepository`, 상태, API 설정)는 계속 `config.env`/compose를 읽습니다. 쓰는 쪽만 옮겨집니다.
4. **수동 편집은 유실되지 않고 흡수됩니다.** 헤더 해시로 수동 편집을 감지합니다. `config.env` 편집과 스펙이 소유한 compose 필드(`image`, `mc-router.*` 레이블) 편집은 다음 쓰기 전에 스펙에 흡수됩니다. 그 밖의 compose 차이는 보호되며, 절대 조용히 덮어쓰지 않습니다.
5. **새 포트 없음, 깨지는 export 없음**(#715, v2.x 규칙). `IServerSpecRepository`와 `ServerSpec`은 v2 형태를 유지합니다. 전체 타입은 새로운 `ServerSpecDocument`이며, 새 동작은 #670이 `IWorldAssignmentPort`에 했던 것처럼 추가된 메서드(`load`, `write`)로 제공됩니다. 렌더링은 리포지토리 어댑터의 인프라 세부 사항입니다. `IHostnameRegistrarPort`에는 `register`가 추가되며, `unregister`는 #735에서 삭제 기능과 함께 추가되었습니다.
6. **잠금 파일 없음.** 생성 시 `mkdir`로 디렉터리를 확보하고, 업데이트는 낙관적 리비전(`server.yaml`의 sha256)을 사용합니다. #749의 프로세스 내 API 큐는 유지됩니다.
7. **가져오기는 지연 또는 명시적으로만 하며, 일괄로 하지 않습니다.** `server.yaml`이 없는 서버는 처음 쓸 때 메모리에서 가져오며, `mcctl migrate spec`은 요청 시 가져옵니다. `mcctl upgrade`는 아직 가져오지 않은 서버를 보고만 합니다. 가져오지 않은 서버도 지금처럼 계속 동작합니다.
8. **Provision이 `CreateServerUseCase` 내부에서 `create-server.sh`를 대체합니다.** 진행 이벤트는 API SSE가 이미 기대하는 이름을 사용하며, 재시도가 가능하도록 전부 아니면 전무 방식으로 정리합니다.

### 해결된 질문 (2026-10-23)

| # | 질문 | 결정 |
|---|----------|----------|
| 1 | 생성은 성공했지만 시작에 실패한 경우 | 서버는 생성된 상태로 유지됩니다. CLI는 원인을 출력하고 1로 종료합니다. API는 `server.status: 'created'`와 `warning`(SSE `completed`)을 포함해 성공으로 응답하므로, 콘솔은 "already exists"에 걸릴 재시도를 제안하지 않습니다. |
| 2 | 수동으로 편집한 compose | spec이 소유한 필드는 흡수하고 나머지는 보호하며, `--force`는 `.bak`을 만든 뒤 덮어씁니다. override 파일은 나중에 추가할 수 있습니다. |
| 3 | `global.env`/`.env`에서 상속된 `EXTRA_ARGS` | 가져오기 시 실제 적용 값을 `config.env`에 고정하고 이를 보고합니다. |
| 4 | `mcctl upgrade`에서 일괄 가져오기 | 하지 않습니다. `upgrade`는 보고만 하며, 가져오기는 지연 방식으로 또는 `mcctl migrate spec`을 통해 수행합니다. |
| 5 | 생성 시 사용할 템플릿 | 번들 템플릿만 사용합니다(#651). API는 더 이상 `<root>/servers/_template`을 읽지 않습니다. |
| 6 | 계획 §9.2와의 차이 | 수용했습니다(§1 참조). |
| 7 | `.mcctl.json` `avahiEnabled: false` | 스크립트와 마찬가지로 무시합니다. |
| 8 | `unregister`용 sudoers 형식 | `sudo -n sed -i <expr> /etc/avahi/hosts`, 즉 #751에서 복원한 README 형식입니다(ADR-0001). |

## 1. 스키마

```ts
// shared/src/domain/server-spec/ServerSpecDocument.ts (pure, no I/O)
// ServerSpec ({ name: string }) stays the v2 export; the document extends it.
export interface ServerSpecDocument extends ServerSpec {
  specVersion: 1;
  name: string;                      // directory name, mc-<name> container
  type: string;                      // TYPE
  version?: string;                  // VERSION; absent = itzg/modpack decides
  memory?: string;                   // MEMORY
  image: string;                     // compose image, e.g. itzg/minecraft-server:java25
  world: {
    level: string;                   // LEVEL (ADR-0002 resolveWorldName)
    storage: 'universe' | 'data';    // worlds/<level> | servers/<n>/data/<level> (D-1)
  };
  routing: {
    customHostnames: string[];       // user-added mc-router hostnames
    playitDomain?: string;           // PLAYIT_DOMAIN and a router hostname
    autoScale: { up: boolean; down: boolean };
    asleepMotd?: string;             // mc-router.auto-scale-asleep-motd
    loadingMotd?: string;            // mc-router.auto-scale-loading-motd
  };
  env: Record<string, string>;       // every other config.env key, file order kept
}
```

```yaml
specVersion: 1
name: survival
type: PAPER
version: "1.21.1"
memory: 4G
image: itzg/minecraft-server:java25
world: { level: survival, storage: universe }
routing:
  customHostnames: [mc.example.com]
  playitDomain: aa.example.com
  autoScale: { up: true, down: true }
  asleepMotd: "§e§lServer is sleeping§r\n§7Connect to wake up!"
  loadingMotd: "§a§lServer is starting...§r\n§7Please wait!"
env:
  GAMEMODE: survival
  ENABLE_RCON: "true"
  MOTD: Welcome to survival! Your adventure begins here.
  SEED: "12345"
  MODRINTH_PROJECTS: fabric-api,lithium
```

**검증**(`validateServerSpecDocument`, 순수 함수). *생성*은 엄격한 값 객체를 사용하고, *가져오기*는 현재 동작하는 값을 받아들이되 엄격한 규칙이 거부하는 항목을 보고합니다(C1 #7: 알 수 없는 `TYPE`이나 스냅샷 `VERSION` 때문에 서버가 사라져서는 안 됩니다).

| 필드 | 생성 | 가져오기 / 가져온 spec의 저장 |
|-------|--------|-----------------------------------|
| `name` | `ServerName`(DNS-1123, 예약어, #649). 디렉터리 이름과 같아야 함 | `EXISTING_SERVER_NAME_PATTERN` |
| `world.level` | `WORLD_NAME_PATTERN`, `*_nether`/`*_the_end`는 불가(ADR-0002) | `EXISTING_WORLD_NAME_PATTERN` |
| `type`, `version`, `memory` | `ServerType`, `MC_VERSION_INPUT_PATTERN`(정식 릴리즈, `LATEST`, 스냅샷 및 프리릴리즈, API 생성 규칙), `Memory` | env 값 규칙 |
| `routing.*Hostnames`, `playitDomain` | 호스트 이름 규칙(`HostnameService`에서 도메인 계층으로 이동) | 동일 |
| `env` 키 / 값 | `ENV_KEY_RE` / `assertEnvFileValue`(#726), 그리고 `config.env` 작성기가 기록할 수 있는 값(PR 3 리뷰) | `ENV_KEY_RE` / `assertEnvFileValue` |

- **관리 키**는 `env`에 넣을 수 없습니다: `TYPE`, `VERSION`, `MEMORY`, `LEVEL`, `PLAYIT_DOMAIN`. `env.EXTRA_ARGS`는 허용되지만 `--universe`를 포함해서는 안 됩니다(이는 `world.storage`가 담당합니다).
- **엄격한 파일**: 알 수 없는 최상위 키와 문자열이 아닌 스칼라 값은 경로와 함께 거부됩니다(`version: 1.21`은 YAML에서 float이므로, 오류 메시지가 따옴표로 감싸라고 안내합니다). mcctl 자체는 `js-yaml` `dump`로 기록하며, 필요한 경우 자동으로 따옴표를 붙입니다.
- **조치 가능한 오류**: 모든 `ServerSpecError`는 서버, 파일, 필드와 함께 다음 단계(`quote the value`, `run mcctl migrate spec <n> --force`, `upgrade mcctl`)를 알려 줍니다. 필드가 빠진 v2 `{ name }`만으로 `save`를 호출하면 누락된 필드를 나열한 `invalid_spec` 오류로 실패합니다.
- **`specVersion`**: 선택 필드는 버전을 올리지 않고 추가합니다. 호환되지 않는 변경은 버전을 올리며, 저장소는 읽을 때 이전 파일을 메모리에서 업그레이드합니다(다음 저장 시 기록됨). 더 높은 버전은 거부됩니다(`unsupported_spec_version`).
- **`server.yaml` 수동 편집**은 허용됩니다. 편집 내용은 해당 서버에 대한 다음 mcctl 쓰기나 `mcctl migrate spec <n>` 실행 시 반영되며, `mcctl start`는 렌더링하지 않습니다.
- **시크릿**: 버전 1에는 `secretRefs`가 없습니다(서버별 시크릿이 존재하지 않으며, RCON과 토큰은 `.env`에 두고 `global.env`를 통해 전달합니다). 사용자가 `config.env`에 넣은 시크릿(예: `CF_API_KEY`)은 `env`로 들어갑니다. `server.yaml`은 `config.env`와 같은 파일 모드를 가지며, `config.env`처럼 설정 스냅샷에 포함되고, API로는 절대 반환되지 않습니다. #641에서 `secretRefs`를 선택 필드로 추가합니다.
- **계획 §9.2와의 차이**(수용됨): `world.source`, `modpack`, `whitelist`는 일반 `env` 키(`SEED`/`WORLD`, `MODRINTH_*`/`CF_*`, `ENABLE_WHITELIST`/`WHITELIST`)로 처리합니다. `image`가 `imageTag`를 대체합니다(커스텀 이미지도 손실 없음). `stopGraceSec`과 `resources`는 A2/C3까지 보류합니다. 서버별 잠금 대신 낙관적 리비전을 사용합니다.

## 2. 저장소, 스토리지 및 동시성

```ts
// IServerSpecRepository: v2 methods unchanged, #675 adds load/write (full text in ADR-0001)
list(): Promise<ServerSpec[]>;                       // { name } per server dir with server.yaml or config.env
/** @deprecated Use load(). Removed in v3.0.0 (#736). */
get(name: string): Promise<ServerSpec | null>;       // the document, typed as the v2 ServerSpec
save(spec: ServerSpec): Promise<void>;               // = write(spec) after validating it is a document
delete(name: string, options?: DeleteServerSpecOptions): Promise<ServerSpecDeleteResult>; // #735
load(name: string): Promise<LoadedServerSpec | null>;               // { document, revision, warnings }
write(doc: ServerSpecDocument, options?: WriteServerSpecOptions): Promise<void>; // { expectedRevision?, create?, force?, allowStorageChange? }
```

- **파일**: `servers/<n>/server.yaml`, 키 순서 고정, `atomicWriteFile`로 기록(#749).
- **생성**: `mkdir servers/<n>`(재귀 아님)이 선점 수단입니다. `EEXIST` → `already_exists`. CLI와 API 프로세스 간에도 동작합니다.
- **업데이트**: `load`는 읽은 바이트의 sha256을 `revision`으로 반환합니다. `write`는 시작 시점과, 모든 비동기 검사(호스트 주소, 가져오기, 월드 스냅샷)가 끝난 뒤 첫 쓰기 직전에 다시 이 값을 비교합니다. 이때 계획의 기준이 된 생성 파일도 같은 시점에 다시 읽습니다. 불일치하면 `conflict`이며 아무것도 기록하지 않습니다. `updateServerSpec(repo, name, mutate)`(애플리케이션 헬퍼)는 새로 `load`하여 한 번 재시도합니다. `ponytail:` 남은 경합 구간은 `atomicWriteFile`의 임시 파일 쓰기와 fsync(수 밀리초)뿐이며, 업데이트 유실이 실제로 관찰될 때만 서버별 잠금을 추가합니다.
- **월드 보호(R1, R7)**: 렌더링된 `LEVEL`이나 스토리지가 현재 `config.env`와 다르면, `write`는 렌더링된 `config.env`를 반영한 스냅샷에 대해 ADR-0002의 순수 함수 `checkProposed`를 실행합니다. 할당 어댑터 자체가 이 저장소를 통해 기록하므로, 포트가 아니라 `IWorldAssignmentPort.preview`와 같은 스냅샷 리더를 직접 사용합니다. 스토리지 변경은 `allowStorageChange`가 설정되지 않으면 거부되며(`storage_change`), 이 옵션은 `mcctl migrate worlds`만 설정합니다. 같은 쓰기는 정지되지 않은 서버도 거부하므로(어댑터 생성 시 지정한 런타임으로 `checkServerStopped` 수행, 런타임이 없거나 상태를 읽을 수 없으면 판정 불가), `world.level`을 수동 편집한 뒤 `mcctl migrate spec`으로 렌더링해도 ADR-0002 결정 5를 우회할 수 없습니다. 유스케이스는 자체 정지 검사를 유지합니다.
- **쓰기 순서**: `server.yaml`을 먼저 쓰고, 그다음 생성 파일을 씁니다. 그 사이에 크래시가 나면 생성 파일은 해시는 유효하지만 `spec=`이 이전 값으로 남으며(§3), 다음 쓰기나 `mcctl migrate spec`이 이를 다시 렌더링하여 중단된 쓰기를 완료합니다.

## 3. 렌더링

**경계 지점**(인프라 계층, 포트 아님):

```ts
// shared/src/infrastructure/adapters/server-spec/ServerSpecRenderer.ts
export interface RenderContext {
  root: string; templatesDir: string; hostIps: string[];
  read(path: string): string | undefined;   // current file content
}
export interface RenderedFile { path: string; content: string; guarded: boolean }
export interface ServerSpecRenderer {
  render(doc: ServerSpecDocument, ctx: RenderContext): RenderedFile[];
}
```

`FileServerSpecRepository`(`IServerSpecRepository` 어댑터)는 생성자에서 렌더러를 받습니다. 애플리케이션 코드는 렌더러를 호출하지 않으므로 렌더러는 포트가 아닙니다. 현재는 `DockerComposeRenderer`가 구현되어 있습니다. `KubernetesManifestRenderer`(`world.storage` 기반 StatefulSet, Service, PVC)는 #641 전까지 인터페이스로만 존재하며, #641에서 렌더러와 함께 k8s 저장소 어댑터에 spec 저장 및 매니페스트 적용에 필요한 기능을 추가합니다. ADR-0001의 `apply(spec)`은 필요하지 않습니다. 삭제(#735)는 월드를 옮기기 전에 `removeIncludeEntry`로 생성된 include 항목 `<n>/docker-compose.yml`을 제거하고(남은 항목이 없으면 `include:` 자체도 제거), 해당 서버에 대해 수동으로 작성한 항목이 있으면 거부하며, 이후 `servers/<n>`을 삭제합니다. [ADR-0001 S7](0001-container-runtime-ports.md#script-removal-s7-delete-serversh-735)을 참조하십시오.

**Docker 출력물**

| 파일 | 방법 | 보호 여부 |
|------|-----|---------|
| `config.env` | `applyEnvChanges(current ?? bundled _template/config.env, diff, { raw: true })`: 값이 다른 키는 설정하고, spec에 없는 키는 제거합니다. 변경하지 않은 줄(주석, 따옴표로 감싼 값)은 바이트 단위로 동일하게 유지됩니다. | 예 |
| `docker-compose.yml` | 번들 `_template/docker-compose.yml`을 `js-yaml`로 로드하고, 서비스 키와 `container_name` → `mc-<n>`, `image`, 라우터 레이블을 설정한 뒤 `dump`합니다. | 예 |
| `servers/compose.yml` | `js-yaml`로 로드하고, 동일한 항목이 없으면 `<n>/docker-compose.yml`을 추가하며, 다른 모든 항목(긴 형식 `- path:` 포함)은 유지한 채 고정 헤더와 함께 dump합니다. CLI와 API 프로세스가 같은 파일에 서버를 추가하므로, 읽기-병합-쓰기 전체를 `servers/.compose.yml.lock`(`acquireFileLock`, 백업 잠금과 공유: 링크 기반, 이 호스트에서 종료가 확인된 보유자의 잠금은 인계, 약 10 s 대기 후 `locked`) 아래에서 실행합니다. 잠금 내부에서 파일을 새로 읽고, 기록하고, 다시 읽어 기존 항목과 새 항목이 모두 있는지 확인하며, 불일치하면 한 번 재시도합니다. 로드에 실패한 파일은 절대 덮어쓰지 않으며, 아무것도 기록하기 전에 오류로 중단합니다. | 아니요(병합) |
| `data/`, `logs/`, `servers/global.env` | `mkdir -p`. `global.env`가 없으면 템플릿에서 복사합니다(스크립트와 동일). | — |

- **Env 투영**: `TYPE`, `VERSION`(없으면 생략, `''`이면 `VERSION=`), `MEMORY`, `LEVEL`, `PLAYIT_DOMAIN`, `EXTRA_ARGS`, 그다음 `env` 순서입니다. `universe`일 때 `EXTRA_ARGS` = `--universe /worlds/` 뒤에 `env.EXTRA_ARGS`, `data`일 때는 `env.EXTRA_ARGS ?? ''`입니다(빈 값도 `global.env`를 재정의함, ADR-0002).
- **라우터 호스트**: `<n>.local`, 각 `hostIps`에 대한 `<n>.<ip>.nip.io`, `playitDomain`, `customHostnames`(중복 제거, 이 순서대로). 이 생성기 하나가 `build_hostnames`, `init.ts` `buildHostnames`/`mergeHostnames`, 그리고 `HostnameService`의 시스템 부분(B4)을 대체합니다.
- **호스트 IP**(`resolveHostIps`, 공유 인프라, 스크립트와 같은 순서): `.env`의 `HOST_IPS`, 없으면 `HOST_IP`(쉼표 목록)를 env 코덱으로 읽습니다. 그다음은 `ip route get 1`의 `src` 주소, 그다음은 `hostname -I`의 첫 주소, 그다음(macOS)은 `os.networkInterfaces()`의 첫 번째 비내부 IPv4입니다. 모든 탐지 단계에서 `docker0`, `br-*`, `veth*`의 주소는 건너뜁니다. Avahi에는 첫 번째 주소가 사용됩니다.
- **헤더**(보호 대상 파일의 첫 줄):
  `# Generated by mcctl from server.yaml; edits are detected (ADR-0003). mcctl:sha256=<64 hex> spec=<12 hex>`
  `sha256`은 파일의 나머지 부분에 대한 해시이고, `spec`은 렌더링의 기준이 된 `server.yaml` 리비전의 접두사입니다. 다른 상태 파일은 없습니다.
- **멱등성**: 두 번 렌더링해도 같은 바이트가 나오며, spec이 바뀌지 않았으면 아무것도 기록하지 않습니다(불필요한 mtime 변경이나 컨테이너 재생성 없음).
- **역할 분담**(PR 2): 렌더러는 파일 본문을 반환하고 `ctx.read`로 본문을 읽습니다. 헤더 추가와 검사는 저장소가 담당하므로 렌더러는 헤더를 보지 않습니다. 모든 검사(리비전, 스토리지, 편집 감지, 읽을 수 없는 `servers/compose.yml`)는 첫 쓰기 전에 실행됩니다. 쓰기가 도중에 실패하면 오류를 던지기 전에 이미 변경한 모든 파일을 되돌리지만(새 파일은 삭제), 파일에 자신이 기록한 내용이 그대로 있을 때만 그렇게 합니다. 그 사이 다른 작성자가 변경한 파일(예: include 잠금 대기 중)은 그대로 두고 이름을 알립니다. 정의 파일인 `server.yaml`은 모든 생성 파일이 복원된 경우에만 되돌리며, 그렇지 않으면 새 spec을 유지합니다. 따라서 남는 상태는 모두 이전 내용이거나, 새 spec과 일부 새 생성 파일이며, `mcctl migrate spec`이 새 spec을 다시 렌더링합니다. 되돌리지 못한 파일은 오류에 포함됩니다(`unrestoredFiles(error)`). 이 경우 `mcctl migrate worlds`는 `mcctl migrate spec`이 렌더링할 spec(`load()`)이 지정하는 위치에 월드를 배치하고(새 spec: `worlds/`에 유지, 이전 spec: 원래 위치로 이동, 그 외: 그대로 두고 확인할 사항 안내), 다음 시작 전에 `mcctl migrate spec`을 실행하라고 안내합니다. 해당 spec과 `server.yaml`의 스토리지가 서로 다르면(`mcctl migrate spec`이 거부하는 경우) `server.yaml`을 삭제하고 `mcctl migrate worlds`를 다시 실행하라고 안내합니다(PR 3 리뷰). `FileServerSpecRepository.loadFile(name)`(포트가 아닌 어댑터 전용)은 흡수 없이 `server.yaml`을 읽으며, `mcctl migrate spec --force`가 이를 사용해 `server.yaml`에서 다시 렌더링합니다. `server.yaml`이 있으면 compose `environment` 항목은 spec 소유가 아니며 spec 외부의 편집으로 간주됩니다(가져오기는 여전히 이를 이동함, §4).

**편집 감지**(`load` 시):

| `config.env` | 의미 | 조치 |
|--------------|---------|--------|
| 해시 정상, `spec=` 최신 | 동기화됨 | — |
| 해시 정상, `spec=` 이전 값 | `server.yaml` 수동 편집 또는 중단된 쓰기 | 다음 쓰기에서 렌더링 |
| 해시 불일치 또는 헤더 없음, `spec=` 최신 또는 없음 | `config.env` 편집됨(또는 렌더링된 적 없음) | spec으로 흡수(가져오기 1단계와 동일) |
| 해시 불일치, `spec=` 이전 값 | 양쪽 모두 편집됨 | `edit_conflict`. `mcctl migrate spec <n> --force`는 `config.env.bak`을 기록한 뒤 `server.yaml`에서 다시 렌더링 |

| `docker-compose.yml` | 조치 |
|----------------------|--------|
| 해시 정상 | 자유롭게 덮어씀(새 mcctl의 템플릿 변경 사항도 반영) |
| 해시 불일치 또는 헤더 없음 | 1. spec 소유 필드(`image`, `mc-router.*` 레이블)를 가져오기 4단계처럼 spec으로 흡수합니다. 2. 알려진 레거시 변형(env_file `../../.env` #685, 누락된 loading-MOTD 레이블)을 정규화합니다. 3. 나머지를 `render(spec)`과 의미적으로 비교합니다. 같으면 → 덮어씁니다. 다르면 → 보호: 렌더링된 compose를 변경하는 쓰기는 `compose_edited`와 차이가 나는 YAML 경로를 반환하며 실패하고, 그 외의 쓰기는 파일을 건드리지 않으며, `--force`는 `docker-compose.yml.bak`을 만든 뒤 덮어씁니다. |

## 4. 기존 설치본 가져오기

`importDockerServer(name, ctx)`(인프라 계층, 렌더러 옆에 위치):

1. **`config.env`**는 `parseEnvDocument`로 읽습니다: `TYPE`, `VERSION`, `MEMORY`, `PLAYIT_DOMAIN` → 타입 지정 필드. 빈 `VERSION`, `MEMORY`, `PLAYIT_DOMAIN`은 `''`로 유지되므로, 렌더링된 `KEY=`가 계속 `global.env`를 재정의합니다(PR 3 리뷰). `world.level` = `resolveWorldName(env)`(`LEVEL`, 없으면 레거시 `WORLD_NAME`, 없으면 `world`. `WORLD_NAME`은 `env`에 남음). 그 밖의 모든 키 → 파일 순서대로 `env`(알 수 없는 키도 보존).
2. **스토리지**는 *실제 적용되는* `EXTRA_ARGS`에서 결정하며, ADR-0002의 해석 방식을 재사용합니다(config.env는 비어 있어도 우선, 없으면 `global.env`, 그 안의 값 없는 키는 `.env` 값을 사용): `--universe /worlds[/]` → `universe`, `--universe`가 없거나 `/data` 또는 `.` → `data`. `--universe` 토큰은 제거되고 나머지는 `env.EXTRA_ARGS`로 들어갑니다(`global.env`에서 온 경우 고정 후 보고). 디렉터리는 교차 확인만 합니다(`worlds/<level>`은 없지만 `servers/<n>/data/<level>`이 있으면 경고).
3. **실패 시 차단**(R7 방식): 보간된 관리 값(따옴표 없거나 큰따옴표로 감싼 `${...}`)이나 다른 `--universe` 위치는 `undetermined`입니다. 해당 서버의 가져오기는 거부되고, 서버는 계속 실행되며, 파일이 수정될 때까지 해당 서버에 대한 쓰기는 사유와 함께 실패합니다.
4. **Compose**: `mc-<n>` 서비스 하나를 기대합니다. `image`와 라우터 레이블 → `routing`. 호스트 이름은 시스템(`<n>.local`, `<n>.<IPv4>.nip.io`, playit 도메인)과 사용자 지정으로 분류됩니다. `EULA` 이외의 `environment` 항목은 `env`로 이동합니다. Compose에서는 `environment`가 `env_file`보다 우선하므로 키가 충돌하면 compose 값이 적용되고 충돌을 보고합니다. spec 소유 필드나 이동된 `environment` 항목에 `${...}`가 있으면 → `undetermined`, 그 외 위치에 있으면 → 보호. `$$`는 Compose의 리터럴 `$`이므로 `$`로 읽습니다. 렌더러는 compose에 넣는 모든 `$`를 `$$`로 기록하고, `config.env` 작성기는 `$`가 포함된 값을 작은따옴표로 감싸며, `\`로 끝나는 값은 거부합니다(Compose는 `\'`를 이스케이프된 따옴표로 읽음, PR 3 리뷰). §3의 의미적 비교는 이동 및 흡수된 항목을 제거한 compose를 대상으로 실행합니다.
5. 서버별 **보고서**(`imported` | `refused`, 보호된 compose는 경고)에는 다음 경고가 포함됩니다: 고정된 `EXTRA_ARGS`, `environment` 충돌, 현재 `HOST_IPS`에서 다시 도출된 오래된 nip.io 호스트, 엄격한 생성 규칙이 거부할 값.

**실행 시점**

- **지연 실행**: `server.yaml`이 없으면 `load`가 메모리에서 가져오기를 수행하고, 첫 쓰기에서 이를 저장합니다. 읽기는 절대 기록하지 않습니다.
- **`mcctl migrate spec [<name>|--all] [--dry-run] [--force]`**: 가져오기 또는 흡수, 렌더링을 수행하고 보고서를 출력합니다. 멱등적입니다. `migrate worlds`와 같은 명령 계열입니다.
- **`mcctl upgrade`**: 아직 `server.yaml`이 없는 서버(및 `migrate spec --dry-run` 결과)를 출력하며, 아무것도 기록하지 않습니다.
- **가져오지 않은 경우(v2.x)**: 읽는 쪽이 여전히 파일을 읽으므로 지금과 똑같이 동작합니다. 수동으로 복사해 넣은 서버 디렉터리는 첫 쓰기 시 편입됩니다.

## 5. 프로비저닝(`create-server.sh` 대체)

`CreateServerUseCase`에는 선택적 후행 생성자 매개변수 `provision?: ServerProvisionDeps`(`{ specRepo, hostnames?, runtime?, hostIps? }`, #670의 `assignments?` 다음. 하나의 객체로 묶어 #665와 함께 생성자 변경을 최소화)와 `executeWithConfig(config, options?: CreateServerRunOptions)`(`{ onProgress?, onLog? }`)가 추가됩니다. 이 매개변수가 없으면 스크립트가 삭제되었으므로, 해당 경로와 `ShellAdapter.createServer`는 ENOENT 대신 명확한 오류로 실패합니다: `create-server.sh was removed in #675; pass specRepo / use ServerSpec provision`. `execute`(대화형)와 `executeWithConfig` 모두 같은 흐름을 사용하며, API 라우트는 스크립트를 실행하는 대신 유스케이스를 호출합니다.

| # | `create-server.sh` | TS 프로비저닝 | 진행 상태 |
|---|--------------------|--------------|----------|
| 0 | 플래그 파싱, 이름 검증, 월드 배타성, env 값, 모드팩 slug | `buildCreateSpec(input)`(순수 함수. `create` 시 저장소가 번들 템플릿의 나머지 `config.env` 키를 문서 값 아래에 추가하므로 유스케이스에는 템플릿이 필요 없음) + 검증(`parseCreateServerConfig`, 순수 함수: 값 객체가 거부하는 입력이나, `config.env`에 담을 수 없는 시드처럼 생성 규칙이 거부하는 spec은 `invalid_spec`. API는 SSE 스트림을 열기 전에 이를 실행하므로 JSON과 SSE 모두 400으로 응답); #670 `checkAssign(..., { newServer: true })`(할당 스냅샷을 읽음). 이 단계를 통과하기 전에는 아무것도 기록하지 않습니다. | `initializing`(API) |
| 1–4 | `cp -RL _template`, compose와 `config.env`에 `sed` 적용, include 추가, `docker compose config --quiet`, 실패 시 `.bak` 복원 | 단일 호출 `specRepo.write(doc, { create: true })`: `mkdir` 선점, `server.yaml`, 렌더링, include 항목(다시 읽어 확인, §3). `docker compose config`는 제거됩니다. 파일은 `js-yaml`로 생성되며, 손상된 프로젝트는 `start`가 보고합니다. | `creating` |
| 5 | avahi `<n>.local` → 첫 번째 IP, 최선 노력 | `hostnames.register('<n>.local', hostIps[0])`. 건너뛰면 경고 | `configuring` |
| 6 | `--no-start`가 아니면 `docker compose up -d mc-<n>`, `sleep 2`, `ps` | `autoStart === false`가 아니면 `runtime.start('mc-<n>')`. sleep 없음 | `starting` |

- **이벤트**: `onProgress(stage, message)`는 API `server-create` SSE 이벤트와 콘솔 `CreateServerStatus`에 이미 정의된 상태(`creating`, `configuring`, `starting`)를 사용하며, `onLog(line)`은 `server-create-log`가 됩니다. API는 먼저 `initializing`을 보내고, `completed`/`error`는 stderr 텍스트가 아닌 결과를 기준으로 보냅니다(#658: `error-test`라는 이름의 서버도 성공함). 클라이언트 연결이 끊기면 이벤트 전송만 중단되고 프로비저닝은 계속됩니다(현재는 스크립트가 도중에 종료됨).
- **시작 실패**(결정 1): CLI는 원인과 `mcctl start <n>`을 출력하며 종료 코드 1로 끝나고, API는 `server.status: 'created'`와 `warning`을 포함해 `201`/SSE `completed`로 응답합니다. PR 3에서 콘솔의 `CreateServerStatus` 처리가 이 경고를 어떻게 표시하는지(경고 대화 상자) 확인합니다. JSON `POST /api/servers`(`follow` 없음)는 파일 기록 후 최대 `createTimeoutMs`(120 s) 동안 컨테이너 시작을 기다립니다. 이 시간이 지나면 시작이 백그라운드에서 계속된다는 경고와 함께 같은 응답을 반환하고, 생성/삭제 큐는 응답과 함께 다음 작업으로 넘어갑니다. SSE와 CLI는 30분 시작 제한을 유지합니다.
- **정리(#657)**: `write({ create: true })`는 전부 성공하거나 전부 취소됩니다. 선점 이후 실패하면 추가한 include 항목과 생성한 디렉터리를 제거한 뒤 오류를 다시 던지므로, 같은 생성을 즉시 재시도할 수 있습니다. `worlds/`는 절대 건드리지 않습니다(월드는 itzg가 첫 시작 시 생성). 호스트 이름 등록은 지금처럼 최선 노력 방식입니다. 생성 도중 프로세스가 종료되면 `servers/<n>`이 남을 수 있으며, `mcctl delete <n>`으로 제거합니다(`ponytail:` 마커 파일 없음).
- **Avahi 어댑터**는 `README.md`의 sudoers 줄이 허용하는 명령을 셸 없이 argv로 실행합니다: `sudo -n tee -a /etc/avahi/hosts`(stdin `<ip> <host>`), 이어서 `sudo -n systemctl restart avahi-daemon`. sudo 비밀번호는 환경 변수가 아니라 어댑터 옵션입니다. CLI는 `--sudo-password`, `MCCTL_SUDO_PASSWORD`, 또는 `promptSudoPasswordIfNeeded`로 입력받은 값을 전달하고(프롬프트는 sudo가 아니라 mcctl이 표시), API는 요청의 `sudoPassword`를 전달합니다. 비밀번호가 있으면 `sudo -S -p '' -v`가 먼저 stdin으로 이를 읽으므로 명령은 비밀번호를 보지 못합니다(#682). 비밀번호가 없으면 `sudo -n`은 NOPASSWD 또는 캐시된 자격 증명에 의존하며, 실패하면 경고로 처리됩니다. 정확히 일치하는지 검사(#660), IPv4 검사, `getStatus`를 통한 avahi 존재 여부 확인을 수행합니다.

**옵션 대응**(현재 CLI와 API가 전달하는 모든 플래그)

| 스크립트 | CLI / API | ServerSpec |
|--------|-----------|------------|
| `<name>` | name | `name` |
| `-t`(기본값 `PAPER`); 위치 인수 `PAPER`만 단독 사용 | `--type` / `type` | `type`. 위치 인수 형식은 제거(호출하는 곳 없음) |
| `-v` | `--version` / `version` | `version`. 버전 없는 모드팩 타입 → `VERSION` 없음(`LATEST`가 지정되면 기록), 그 외에는 템플릿 기본값 |
| `-m` | `--memory` / `memory` | `memory`(아직 열려 있다면 #737 종료) |
| `-s`, `-u`(`-w`와 배타적) | `--seed`, `--world-url` / `seed`, `worldUrl` | `env.SEED`, `env.WORLD` |
| `-w` | `--world` / `worldName` | `world.level`. 월드가 없으면 지금처럼 경고(CLI), 400(API) |
| `--modpack` | 동일 / `modpack` | `MODRINTH`: `env.MODRINTH_MODPACK`, `AUTO_CURSEFORGE`: `env.CF_SLUG` |
| `--modpack-version` | 동일 / `modpackVersion` | `env.MODRINTH_VERSION` / `env.CF_VERSION` |
| `--mod-loader` | 동일 / `modLoader` | `env.MODRINTH_LOADER` / `env.CF_LOADER` |
| `--exclude-files` | 동일 / `excludeFiles` | `env.MODRINTH_EXCLUDE_FILES` / `env.CF_EXCLUDE_MODS` |
| `--whitelist P`, `--enable-whitelist`, `--no-whitelist`(우선) | CLI 전용 | `env.ENABLE_WHITELIST=TRUE`(+ `WHITELIST`). 템플릿의 화이트리스트 줄은 제거 |
| `--playit-domain D` | CLI 전용 | `routing.playitDomain`. **의도된 차이**: 스크립트는 호스트 IP를 찾은 경우에만 라우터 호스트에 `D`를 추가했지만, TS는 항상 추가합니다. |
| `--start` | — | 동작 없음(기본값) |
| `--no-start` | `--no-start` / `autoStart: false` | `start` 건너뜀 |
| `MCCTL_SUDO_PASSWORD` | `--sudo-password` / `sudoPassword` | avahi 어댑터 옵션 |
| 기본값 `MOTD=Welcome to <n>!…`, `LEVEL=<n>` | — | `env.MOTD`, `world.level` |

**bats → vitest**: `get_host_ip` ×4 → `resolveHostIps`; `register_avahi_hostname` ×5 → `PATH`에 가짜 `sudo`/`avahi-daemon`을 둔 avahi 어댑터(`docker-shell-injection.test.ts`와 동일한 방식); create의 디렉터리/config/include 작성, 시드/모드팩 버전 거부, 텍스트 시드 → 임시 루트에서의 provision 테스트(및 "실패 후 재시도가 성공함"); "aborts when compose config fails" → "aborts and writes nothing when `servers/compose.yml` fails to load"; 심볼릭 링크된 `_template` → "the renderer never writes `templatesDir`"; whitelist ×3 → 번들 템플릿 및 `ENABLE_WHITELIST=TRUE`가 있는 레거시 템플릿을 사용한 render 테스트. `sudo-password.bats`는 #735까지 유지되었으며, #735에서 해당 케이스를 avahi 어댑터 테스트로 옮기고 `delete-server.sh`와 함께 삭제했습니다.

## 6. 쓰기 경로 {#6-write-paths}

모두 PR 3에서 다룹니다. 모든 writer는 `updateServerSpec(repo, name, mutate)`를 거칩니다. `setEnvKey(doc, key, value)`가 관리 키를 타입이 지정된 필드에 매핑하므로, 범용 config writer에는 키 목록이 필요하지 않습니다.

| 현재 writer | 쓰는 대상 | PR 3 |
|--------------|--------|------|
| CLI `config`, `whitelist`, `op` (`ShellExecutor.writeConfigValue`) | 모든 `config.env` 키 | `setEnvKey` (`LEVEL`/`WORLD_NAME`은 #670의 assign 경로 유지) |
| API PATCH config (`ConfigService`), `PlayerFileService.writeConfigEnv`, `ModConfigService`; CLI `mod` | `config.env` 키 | `setEnvKey` |
| `setServerPlayitDomain` (CLI 및 API playit) | `PLAYIT_DOMAIN` + 호스트 레이블 | `routing.playitDomain`; 본문은 위임, `@deprecated` |
| API `HostnameService.update` | 호스트 레이블(정규식) | `routing.customHostnames` |
| CLI `init --reconfigure` (새 `HOST_IP`) | 모든 호스트 레이블(정규식) | 모든 서버를 다시 렌더링, spec 변경 없음 |
| CLI `update` | 이미지 태그, 로딩 MOTD 레이블 | `doc.image`; 레이블은 템플릿에서 가져옴 |
| CLI upgrade `server-env-migration` | `env_file` 재지정 | **#736까지 유지**: 한 번도 import되지 않은 서버에는 여전히 필요함(결정 4) |
| `ConfigEnvWorldAssignmentAdapter.assign/release` (#670) | `LEVEL` | 저장소를 통한 `world.level` |
| `WorldManagementUseCase` → `shell.setServerConfig` (`SEED`, `LEVEL`); #734 이후 `assign(world, server, { seed })` | `config.env` | `world.level`과 같은 쓰기에서 `env.SEED`(위 행) |
| `mcctl migrate worlds` (#655) | `EXTRA_ARGS`, `LEVEL` | `allowStorageChange`와 함께 `world.storage = 'universe'` |
| config 스냅샷 복원 | `config.env`, compose | 스냅샷에 `server.yaml`이 있으면 이를 복원하고 렌더링(`KNOWN_CONFIG_FILES`에 추가); 이전 스냅샷: 파일을 쓴 뒤 흡수 |
| `create-server.sh` / `delete-server.sh` | 전체 | provision(§5) / `repo.delete`를 통한 #735 |

범위 외: 플랫폼 파일(메인 compose 및 그 playit 서비스, `.env`, `ecosystem.config.js`, `.mcctl.json`).

**#670과 단일 진실 공급원을 공유합니다.** writer가 변경하는 것은 `server.yaml`뿐이며, `config.env`의 `LEVEL`은 그 투영입니다. ADR-0002의 어댑터는 계속 `config.env`를 *읽으며*, 이는 올바른 동작입니다. 아직 흡수되지 않은 수동 편집을 포함해 컨테이너가 실제로 사용하는 내용이기 때문입니다. *쓰기*는 저장소를 거치므로 `assign`/`release`는 `config.env`에 직접 쓰지 않습니다. `worldAssignment.ts`의 순수 규칙은 변경되지 않으며, `world.storage === 'data'`는 ADR-0002의 `internal: true`에 해당합니다.

## 7. 단계

| PR | 내용 | 동작 변경 |
|----|---------|------------------|
| 1 스키마 + import | `ServerSpecDocument`, 검증; `server.yaml`만 대상으로 하는 `IServerSpecRepository.load`/`write`(리비전 검사, 아직 렌더링 없음) 및 v2 `list`/`get`/`save`; #670 할당 어댑터와 동일한 `effectiveExtraArgs.ts` 규칙으로 월드 저장소를 읽는 importer; `mcctl migrate spec`(dry run 또는 `server.yaml`만 쓰기) | 없음: `migrate spec`만 쓰며, 아직 `server.yaml`을 읽는 곳이 없음 |
| 2 렌더러 + 쓰기 | `ServerSpecRenderer`, `DockerComposeRenderer`, 헤더 및 편집 감지, `write`가 렌더링(`.bak`을 남기는 `force`, 저장소 가드, 중지 여부 확인을 포함한 R1/R7 월드 가드, include 재확인), `mcctl migrate spec`이 렌더링 | `migrate spec`만 씀 |
| 3 쓰기 경로 (#715 S8) | 패리티 기준으로 삼을, 옵션 조합별 현재 `create-server.sh`의 골든 출력(삭제 전에 bats 하네스에서 캡처); `buildCreateSpec`; `write({ create: true })`(점유, 롤백, `data/`, `logs/`, `global.env`); `mcctl upgrade` 보고서; `IHostnameRegistrarPort.register` + avahi 어댑터; provision; CLI 및 API create(SSE 이벤트, 시작 실패 경고, 콘솔 확인); §6의 모든 writer; `create-server.sh`와 그 bats 파일 3개 삭제; `IShellPort.createServer`, `ShellAdapter.createServer`, `Server.toCliArgs`, `WorldOptions.toCliArgs`, `setServerPlayitDomain`, `replaceRouterHosts`, `IServerSpecRepository.get`에 `@deprecated` 지정; 셸 create 경로는 명확한 "removed in #675" 오류로 실패; 저장소 어댑터 외부의 코드가 `config.env` 또는 서버 compose를 쓰면 실패하는 테스트(허용 목록: `server-env-migration`); 문서 EN/KO; `test:scripts` 및 `verify:package` 통과. 3a(create)와 3b(기타 writer)로 나눌 수 있음. | 있음 |

\#675의 인수 조건 8개는 모두 PR 3에서 충족되므로 **#675는 PR 3 이후 종료됩니다**. 이전의 4단계("구 형식 지원 종료")는 쓰기 가드 테스트와 문서 형태로 PR 3에 통합되었습니다. PR 3부터는 `server-env-migration`을 제외한 어떤 코드 경로도 이전 방식으로 쓰지 않습니다. `server.yaml`이 없는 서버는 지연 import를 통해 계속 지원됩니다(수동으로 복사한 서버를 받아들이는 방식이기도 합니다). **#736(v3.0.0)으로 연기**: 위의 `@deprecated` export, `IShellPort`/`ShellAdapter`, `server-env-migration` 제거. v3.0.0에서 ServerSpec 동작은 변경되지 않습니다.

순서: PR 1–2는 #749(#656) 병합 후, PR 3은 #670(PR #750에서 병합) 후, #735는 PR 3 뒤에 진행합니다. PR 1의 `migrate spec`으로 `server.yaml`이 작성된 뒤 v2 writer가 `config.env`를 변경한 서버에는 헤더가 없으므로, PR 2가 다음 로드 시 `config.env` 변경을 흡수합니다(§3).

**PR 3 참고 사항**(구현 기준):

- v2 레이블 리더(`parseRouterHosts`, `HostnameService`)가 `mc-router.host: "..."`와 일치시키므로, 렌더링된 서버 compose는 모든 문자열을 따옴표로 감쌉니다.
- §6의 모든 writer는 `updateServerSpec`/`setEnvKeys`를 거칩니다. 예외는 `setServerPlayitDomain`(사용 중단된 v2 export, mcctl에서 더 이상 호출하지 않음), `server-env-migration`(#736까지), 그리고 일관된 파일 세트를 쓰는 config 스냅샷 복원입니다. 스냅샷과 `mcctl server-backup`은 이제 `server.yaml`을 포함하며, 이것이 없는 #675 이전 세트는 다음 로드 시 흡수됩니다. 쓰기 가드 테스트는 각 예외와 그 이유를 나열합니다.
- `ConfigEnvWorldAssignmentAdapter`는 생성자에서 저장소를 받습니다. 런타임이 있는 저장소가 없으면 `LEVEL` 변경이 거부됩니다(R7). 새 월드의 `SEED`는 같은 쓰기에 포함됩니다. `WorldManagementUseCase`가 이를 `assign`에 전달합니다(#734).
- CLI와 API는 테스트에서 교체할 수 있는 작은 팩토리(`serverSpecRepositories`, `serverProvision`)를 통해 저장소를 생성합니다. 어떤 테스트도 docker, sudo 또는 실제 플랫폼 루트를 실행하지 않습니다.
- 프로비저닝은 30분의 `docker compose up` 타임아웃(`DockerComposeRuntimeAdapter` `startTimeoutMs`)으로 서버를 시작합니다. 첫 시작 시 이미지를 pull할 수 있으며, 스크립트에는 타임아웃이 없었습니다.
- 버전이 없는 모드팩 타입은 `VERSION`을 쓰지 않습니다(이전에는 CLI가 `LATEST`를 전달했습니다). 명시적인 `LATEST`는 그대로 씁니다. API가 허용하는 스냅샷 및 프리릴리즈 버전은 주어진 그대로 씁니다.

## 8. 테스트 (TDD, 각 PR에서 실패하는 테스트 먼저)

- **v2 호환성**: v2 계약에 맞춰 작성한 타입 테스트가 여전히 컴파일되며(`const s: ServerSpec = { name: 'a' }`; v2 타입으로 `repo.list()`, `repo.get(n)`, `repo.save(s)`, `repo.delete(n)`), 패키지 루트는 여전히 `ServerSpec`과 `IServerSpecRepository`를 export합니다. `save({ name })`는 누락된 필드를 명시한 `invalid_spec`으로 실패합니다.
- **도메인**: 검증 테이블(create와 import 규칙 비교, `env`의 관리 키, `env.EXTRA_ARGS`의 `--universe`, 문자열이 아닌 스칼라, `specVersion`), 패리티 테이블의 모든 행에 대한 `buildCreateSpec`, 호스트 생성기.
- 임시 루트에서의 **Import**: 템플릿으로 생성한 서버, 레거시 템플릿 변형, 따옴표/주석/중복 키, `WORLD_NAME`, `global.env`/`.env` 상속 및 모든 `--universe` 형식(ADR-0002와 공유하는 픽스처), 보간 → 거부, compose `environment` → 충돌 보고가 포함된 `env`, compose의 `${...}`, 수동 편집된 compose 이미지/레이블 흡수, 기타 compose 편집 보호; 보고서 문구.
- **렌더링**: 바이트 단위 멱등성, spec이 변경되지 않으면 쓰기 없음, 주석 보존, 헤더 해시, 두 편집 감지 테이블, 긴 형식 항목을 유지한 채 정확한 이름으로 include 추가/제거, 재확인 재시도, 로드할 수 없는 `servers/compose.yml`은 건드리지 않음, `atomicWriteFile` 실패 시 기존 파일 유지.
- **저장소**: 리비전 충돌 + 1회 재시도, 기존 디렉터리에 대한 create 점유, 렌더링/include 실패 시 롤백 후 재시도 성공, 월드 가드(`checkProposed`의 `conflict`, 옵션 없는 `storage_change`).
- **호스트 IP**: `.env` 우선순위 및 공백 제거; 가짜 바이너리를 사용한 `ip route get 1` → `hostname -I` → 인터페이스 순서; `docker0`/`br-*` 건너뜀.
- **Provision 및 API**: 골든 패리티(파싱한 `config.env`와 compose가 헤더, 명시적 `LEVEL`, `EXTRA_ARGS`, playit 호스트를 제외하고 PR 3 픽스처와 동일); 이벤트 순서; `--no-start`; SSE `creating → configuring → starting → completed`, 시작 실패 → `completed` + `status: 'created'` + `warning`, 원인을 포함한 `error`, `error`가 포함된 이름; avahi argv가 sudoers 줄과 정확히 일치, 비밀번호는 `-S -v`에만 전달되고 자식 프로세스 환경에는 절대 포함되지 않음.
- **제거된 스크립트**: `specRepo` 없이 생성한 `CreateServerUseCase`와 `ShellAdapter.createServer`는 ENOENT가 아닌 "create-server.sh was removed in #675" 메시지로 거부됩니다.
- **Writer**: §6의 각 행마다 spec을 거치는 테스트 하나; #670의 할당 테스트는 저장소 기반 쓰기로도 계속 통과합니다.

## 결과

- **+** 서버마다 정의가 하나입니다. compose 파일은 출력물이 되므로, k8s 작업(#641)은 호출 지점을 수정하는 대신 렌더러를 추가합니다.
- **+** 호스트 생성, env 쓰기, YAML 편집이 각각 하나의 구현만 가집니다. 정규식으로 YAML을 편집하지 않습니다.
- **+** create가 스스로 정리하고, 실제 진행 상황을 보고하며, bash 없이도 동작합니다.
- **+** `IServerSpecRepository`/`ServerSpec`의 v2 사용자는 계속 컴파일됩니다.
- **−** 렌더링된 compose 파일(헤더에서 설명)과 `servers/compose.yml`에서 주석이 사라집니다.
- **−** spec이 소유한 필드 밖의 compose 편집은 사용자가 되돌리거나 강제로 다시 렌더링할 때까지 해당 서버의 compose 변경 쓰기를 차단합니다.
- **−** 두 가지 파생 상태(헤더 해시, 리비전)가 항상 정확해야 하며, 편집 감지 테이블이 테스트 계약입니다.
- **−** v3.0.0까지 저장소는 `load`/`write`와 함께 v2 `get`/`save`를 유지합니다.
