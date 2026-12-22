# ADR-0001: コンテナーランタイムのポートと Docker アダプター

| | |
|---|---|
| **ステータス** | 提案中（2026-10-23） |
| **Issue** | [#654](https://github.com/smallmiro/minecraft-server-manager/issues/654)（Hardening D1）、マイルストーン M2（#643）、エピック #640 |
| **この ADR を変更するフォローアップ** | #665（D4、[ポート境界の整理](#port-boundary-cleanup-665-d4)）、#669（A7）、C2、#675（D5）、#641（k8s アダプター）、#732（S3、[バックアップポート](#backup-port-732-s3)）、#670（A4: `IWorldAssignmentPort` の最終版、[ADR-0002](0002-world-server-assignment.md)）、#735（S7、[サーバーの削除](#script-removal-s7-delete-serversh-735)） |
| **利用側** | #667（D2、API）、#668（D3、CLI）、#666（E3、コントラクトテスト）、#715（スクリプトの削除） |

## コンテキスト

- `platform/services/shared/src/docker/index.ts` は **48 個のフリー関数**をエクスポートしています。CLI と mcctl-api はそれらを直接インポートしているため、2 つ目のランタイムを差し込む継ぎ目がありません。
- CLI と mcctl-api も約 20 か所で `docker` を直接実行しています（`cli/src/lib/shell.ts`、`cli/src/lib/rcon.ts`、`mcctl-api/src/lib/rcon.ts`、`mcctl-api/src/routes/servers.ts` など。[Direct call sites](#direct-call-sites) を参照してください）。
- 既存のポート（`IShellPort`、`IRconPort`、`IServerRepository`）は、ステータス、ログ、exec、ライフサイクル、統計情報のいずれもカバーしていません。
- k8s アダプター（#641）は、呼び出し箇所を再度編集するのではなく、後から*追加*できるようにする必要があります。

この Issue は**構造上の変更のみ（Tidy First）**です。実行時の動作、argv、戻り値、タイミングは現状のまま維持します。

## 決定事項の概要

1. **D1 で 6 つのランタイムポートを定義します**: `IContainerRuntimePort`、`IServerConsolePort`、`IRouterStatusPort`、`IPlayitAgentPort`、`IHostnameRegistrarPort`、`IRuntimeEnvironmentPort`。
2. **メソッドの規則**: メソッドをポートに含めるのは、現在の呼び出し箇所がそのメソッドに移行する場合に限ります。対象は `docker/index.ts` 内の関数、または D2/D3 で移行する CLI や API 内の直接の `docker` 呼び出しです。将来の k8s や #715 の作業でのみ必要なメソッドは先送りします。D1 でポートの外部仕様を確定させることで、D2 と D3 は shared を編集せずに並行して作業できます（SYNC-3）。
3. **`IServerSpecRepository` と `IWorldAssignmentPort` は型のみのファイルとして予約します。** Issue では「インターフェースのみ」と求められているため、D1 ではスケッチどおりのシグネチャで作成し、暫定版として明記します。D1 では実装も呼び出し元もありません。形はまだ未確定の設計（ServerSpec スキーマ、§9.2、A4 の割り当てモデル）に依存するため、D5 と A4 で書き直される可能性があります。[Reserved ports](#reserved-ports) を参照してください。現在はどちらも確定済みです。`IWorldAssignmentPort` は [ADR-0002](0002-world-server-assignment.md)（#670）で、`IServerSpecRepository` は [ADR-0003](0003-server-spec.md)（#675）で確定しました。
4. **2 つ目のアダプターが存在するまで、コントラクトは暫定版です。** #641 で k8s アダプターが追加されるまでは、D4、A7、C2、D5 でシグネチャが変更される可能性があります。すべての呼び出し箇所は TypeScript コンパイラが検出します。変更のたびにこの ADR を更新します。
5. **現在同期的なコードは同期のままにします。** `execSync`/`spawnSync`/`execFileSync` を使うメソッドは同期のまま維持します。現在非同期のメソッドは非同期のまま維持します。C2 でポート全体を `Promise` に変換します。
6. **エラーモデルは変更しません**: センチネル値（`'not_found'`、`'unknown'`、`''`、`null`、`false`、`'-'`）と、例外を投げない結果オブジェクトを、現在とまったく同じように使用します。「判定できない」と「存在しない」は、A7 で `RuntimeUnavailableError` が追加されるまで区別されないままです。
7. **D1 ではワークロード名は Docker コンテナー名です**（`mc-<server>`、`mc-router`、`playit-agent`）。こうすることで初めて、ファサードのラッパーが変換なしで委譲でき、#720 の argv テスト（`docker-shell-injection.test.ts`）も変更なしで成功し続けます。D4 で `mc-` の規則をアダプターに移し、パラメーターを `ServerName` に変更します。#665 で対応済みです。パラメーターは `ServerName | string` に拡張されました（[Port Boundary Cleanup](#port-boundary-cleanup-665-d4) を参照してください）。
8. **ポートごとに 1 つのアダプタークラスを用意します。** Docker 用のクラスは 1 つのモジュール `infrastructure/adapters/DockerComposeRuntimeAdapter.ts` にまとめ、private な `docker inspect` ヘルパーを共有します。Avahi は独自のファイルにします。1 つのクラスですべてのポートを実装することはできません。`start()`/`stop()`（playit）が `start(name)`/`stop(name)`（ランタイム）と衝突し、`getHealth()`（ルーター）が `getHealth(name)` と衝突するためです。
9. **`docker/index.ts` はレガシーファサードになります。** 48 個のエクスポートをすべて同じシグネチャのまま維持します。プロセスを実行するリーフ関数は、private なアダプターインスタンスに 1 行で委譲します。複合関数はそのまま残し、プロセスヘルパーは `infrastructure/process.ts` に移動します。ファサードは `child_process` をインポートしなくなります。
10. **シングルトンはエクスポートしません。** コンポジションルート（D3 の CLI `Container`、D2 の API `container` プラグイン）が `new` でアダプターを生成します。private なデフォルトインスタンスを保持するのはファサードだけです。
11. **Lint**: `no-restricted-imports` と `no-restricted-syntax` により、shared、cli、mcctl-api において `src/infrastructure/**` 以外での `child_process` の使用を禁止します。このルールは最初は **warn** とし、各パッケージで違反がゼロになった時点（D2/D3 の後）でパッケージごとに **error** にします。

## ポートの定義

ファイル: `platform/services/shared/src/application/ports/outbound/<Port>.ts`。`outbound/index.ts` からエクスポートし、`ports/index.ts` にも記載するため、D2/D3 はパッケージのルートからインポートできます（ディレクトリ内の他のファイルと同様に、1 ファイルにつき 1 ポートです）。`ContainerStatus` などの型は `src/types/index.ts` から取得します。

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

`IRconPort`（`getEntityPosition`）は別のポートのまま維持します。D4（#665）では最初のパラメーターを `ServerName | string` に拡張しただけです。`RconCliAdapter` を `IServerConsolePort.command` の上に再実装することや、2 つのポートを統合することは #736 に委ねます（argv が変わるためです: `docker exec` に `--` が付かない）。

### IServerSpecRepository (#675)

[ADR-0003](0003-server-spec.md) で確定しました（スキーマはその §1）。**v2 のコントラクトは維持します**（リリース規則、#715/#736）。`ServerSpec` は `{ name: string }` のままで、予約済みの 4 つのメソッドもシグネチャを維持します。完全な型は新しい `ServerSpecDocument extends ServerSpec` で、新しい動作は追加された 2 つのメソッドで提供します。これは #670 が `IWorldAssignmentPort` で行ったのと同じ方法です。新しいポートは追加しません。`write` はインフラストラクチャ内部の `ServerSpecRenderer` を通じて生成ファイルを書き出すため、`IContainerRuntimePort` に `apply(spec)` は不要です。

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

### 予約済みポート {#reserved-ports}

D1 で型のみのファイルとして作成し、ハードニング計画 §9.1 のスケッチを使用して、それぞれに「provisional」の JSDoc を付けます。これらは非同期であり（新しいコードで、維持すべき同期的な呼び出し元がないため）、インフラストラクチャからは何もインポートしません。

| ポート | 担当 | D1 のシグネチャ | 暫定版である理由 |
|------|-------|--------------|-----------------|
| `IServerSpecRepository` | D5 (#675) | `list(): Promise<ServerSpec[]>`、`get(name): Promise<ServerSpec \| null>`（v3.0.0 で削除、#736: `load(name)` を使用）、`save(spec): Promise<void>`、`delete(name): Promise<void>`。`ServerSpec` はプレースホルダーの `{ name: string }` | **[ADR-0003](0003-server-spec.md) で確定済み**。上記の [IServerSpecRepository (#675)](#iserverspecrepository-675) を参照してください。 |
| `IWorldAssignmentPort` | A4 (#670) | `getAssignment(world): Promise<string \| null>`（v3.0.0 で削除、#736: `snapshot()` + `holdersOf` を使用）、`listAssignments(): Promise<WorldAssignment[]>`（`{ world, server }`）、`assign(world, server): Promise<void>`（R1 違反時は reject） | **置き換え済み。最終版は以下を参照してください。** |

**`IWorldAssignmentPort` の最終版（#670、[ADR-0002](0002-world-server-assignment.md)）**。割り当ては各サーバーの `config.env` 内の `LEVEL` から導出され、別途の記録はありません。ポートのまま維持し（#715: 新しいポートは追加しない）、規則はアダプターが再利用する純粋なドメイン関数（`shared/src/domain/services/worldAssignment.ts`）に置きます。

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

v2 のメンバーである `getAssignment`（ここで非推奨。v3.0.0、#736 で削除され、`snapshot()` + `holdersOf` に置き換え）と `listAssignments`（`WorldAssignment[]`）は形を維持します（#715、#736）。`snapshot`、`preview`、`release` が追加されました。アダプター: `ConfigEnvWorldAssignmentAdapter`（`infrastructure/adapters/ConfigEnvWorldAssignmentAdapter.ts`）。CLI の `Container` が生成し、D2 までは API のルートも生成します。

## アダプターとレガシーファサード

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

- **Avahi を分離する理由**: avahi は Docker のサービスではなく、ホスト OS のサービスです。ランタイムの選択とホスト名登録の選択は互いに独立しています（Linux では Docker + avahi、macOS では Docker + なし、k8s + なし）。
- **コンストラクターのオプション**（現在のコードで必要な箇所のみ）:
  - `DockerComposeRuntimeAdapter({ root?: string; env?: () => NodeJS.ProcessEnv })`。`root` のデフォルトは、現在と同様に呼び出しごとに評価される `resolveMcctlRoot()` です。`env` は `start`/`stop`/`restart` にのみ適用されます。D2 では API が `() => childProcessEnv()` を渡します。
  - `DockerPlayitAgentAdapter({ root?: string })`。playit のコマンドは現在と同様に `process.env` を引き継ぎます。
- **レガシーの追加メソッド**: 3 つのエクスポートには対応するポートがありません。これらはどのポートにも属さない `@deprecated` メソッドとしてアダプターに残し、呼び出し元がなくなった時点（D3/D4）で削除します。
  - `startContainer`（`docker start`）には本番環境の呼び出し元がありません。
  - `stopContainer`（同期的な `docker stop`）の呼び出し元は API の削除ルート 1 つでしたが、#735 以降このルートは `remove()` を使ってプロビジョニングを解除するため、呼び出し元はなくなりました。
  - `checkDockerCompose` には呼び出し元がありません。
- **コンポジション**: クラスを `infrastructure/adapters/index.ts` から（したがってパッケージのルートからも）エクスポートします。インスタンスはエクスポートしません。ファサードはモジュールの読み込み時に独自の private なインスタンスを生成します。コンストラクターには副作用がないため、インポート時の動作は変わりません。

### 依存関係の規則（循環の防止）

1. アダプターモジュールと `infrastructure/process.ts` がインポートするのは、`node:*`、`../../types`、`../../utils`（`resolveMcctlRoot`）、`../process.js`、およびポートの型のみです。**`docker/index.ts` は決してインポートしません。**
2. `docker/index.ts` はアダプターを**ファイルパスで**インポートし、`infrastructure/index.js` や `infrastructure/adapters/index.js` 経由では決してインポートしません。バレルは `ServerRepository` を読み込み、それがファサードをインポートするため、循環が発生し、読み込み時の `new` で TDZ エラーになります。
3. D1 では、`ServerRepository` と `WorldRepository` は引き続きファサードから `execCommandAsync`/`getContainerStatus` をインポートします。`world-name-resolution.test.ts` はファサードの `execCommandAsync` をモックしています。D4 でこれらを注入された `IContainerRuntimePort` に切り替えます。#665 で対応済みです。どちらもオプションの `IContainerRuntimePort`（デフォルトはファイルパスでインポートした `new DockerComposeRuntimeAdapter()`）を受け取り、ファサードをインポートしなくなりました。
4. 複合関数はファサードに残り、ラッパーを呼び出します。プロセス関連のコードは含みません。その中の Docker のリテラル（`'mc-router'`、`'playit-agent'`、`--in-docker (auto-discovery)`、`:25565`）は、複合関数がクエリサービスになるまで残ります（[Open questions](#open-questions) を参照してください）。

## ライフサイクルのセマンティクスと argv の規則

| メソッド | Docker での実装 | 対応する現在の処理 |
|--------|----------------------|-----------------|
| `start(name)` | `docker compose up -d <name>`、cwd = root、env + `COMPOSE_FILE=docker-compose.yml`、タイムアウト 60 秒 | `mcctl.sh start`（`:426`）、API の `executeServerAction('start')` |
| `stop(name)` | `docker stop -- <name>`、env、タイムアウトなし | `mcctl.sh stop`（`:464`）、`stopContainer`、CLI の `migrate.ts:557`、API の削除ルート |
| `restart(name)` | `docker compose restart <name>`、cwd = root、env + `COMPOSE_FILE`、タイムアウト 60 秒 | API の `executeServerAction('restart')`（唯一の呼び出し元） |
| `remove(name)` (#735) | `docker ps -a --format {{.Names}}`（名前の完全一致。失敗は「存在しない」ではなく失敗として扱う）。compose プロジェクト内にある場合（`docker compose ps <name>` に表示される場合）: `docker compose stop <name>` の後に `docker compose rm -f <name>`（cwd = root、`COMPOSE_FILE`、それぞれタイムアウト 60 秒）。それ以外の場合: `docker rm -f -- <name>`。停止に失敗した場合は `rm` の前に戻ります | `delete-server.sh` のステップ 1（#735 で削除） |

- `start` は「存在しなければ作成する」という意味です。`docker start` では、コンテナーが一度も作成されていないサーバー（UI 上の `not_created`）を起動できません。k8s では、k8s 用の `IServerSpecRepository` アダプターが spec を書き込み、マニフェストを適用した後に、`start` はレプリカ数を 1 にスケールする操作になります（ADR-0003、#641）。
- `stop` は多数派に合わせます（4 つの経路のうち 3 つが `docker stop` を使用）。API のアクションルートは現在 `docker compose stop` を使用しているため、D2 での移行は動作の変更となり、独立したコミットが必要です（未解決の課題を参照してください）。
- **argv の規則**: ワークロード名を受け取るすべての Docker コマンドでは、#720 と同様に名前の前に `--` を置きます。リーフ関数はすでにこれに対応しています。新しいメソッド（`stop`、`readLogs`、`followLogs`、`command`、`getEndpoint`）でも追加します。これらの呼び出しに渡る名前はすでに検証済みのため、効果は多層防御のみです。compose コマンド（`start`、`restart`）は API の現在の argv を維持します。
- タイムアウトは現在のまま維持します（`listPlayers` は 5 秒、`readLogs` は 10 秒で 10 MiB のバッファー、compose は 60 秒、ルーターのプローブは 3 秒、それ以外はなし）。C2 で統一的に設定します。

## エラーモデルと同期/非同期（D1）

| メソッド | 同期 | 失敗時 | 元の関数 |
|--------|------|-----------|--------|
| `getStatus` | 同期 | `'not_found'` | `getContainerStatus` |
| `getHealth` | 同期 | `'unknown'` | `getContainerHealth` |
| `exists` | 同期 | `false` | `containerExists` |
| `list` | 同期 | `[]` | `getMcContainers`、`getRunningMcContainers` |
| `getLogs` | 同期 | `''` | `getContainerLogs` |
| `getStats` / `getUptime` | 同期 | `null` | `getContainerStats` / `getContainerUptime` |
| `start` / `stop` / `restart` | 非同期 | `{ success: false, error }`、reject しない | API の `executeServerAction` |
| `readLogs` | 非同期 | **reject する** | API の `player-session-collector.ts` |
| `followLogs` | 非同期 | 終了時またはプロセス起動エラー時に resolve | API の `servers.ts:581`（欠けていた `error` ハンドラーを追加。`signal` は `spawn` に渡され、中断時に子プロセスを終了させます。中断後のチャンクは破棄されます） |
| `listPlayers` | 非同期（#764 以降はノンブロッキング: `execFile` を await し、タイムアウトは同じ 5 秒） | `null` | `getOnlinePlayers` |
| `command` | 非同期 | `{ exitCode: 1, stderr }`、reject しない | API の `lib/rcon.ts` の `execRcon` |
| `getEndpoint` | 非同期 | `null` | CLI の `commands/rcon.ts`（コピー側は `execFile` を使用し、プロセス起動エラー時に `null` を返します。元のコードには `error` ハンドラーがありません） |
| ルーターの `getHealth` | 同期 | `'unknown'` / `'unhealthy'` | `getRouterHealthViaApi` |
| ルーターの `getHostnames` | 同期 | `'-'` | `getContainerHostname` |
| playit の `start` / `stop` | 非同期 | `{ success: false, error }` / `false` | `startPlayitAgent` / `stopPlayitAgent` |
| レジストラーの `getStatus` | 同期 | `'not installed'` | `getAvahiStatus` |
| 環境関連のメソッド | 同期 | `false` / `{ installed: false }` | `checkDocker`、`getDockerVersion`、`getDockerComposeVersion` |

D1 がレガシーのエラーモデルを維持する理由: エラーモデルの変更は動作の変更であり、その変更は A7（#669）が担当します。A7 では、ランタイムに問い合わせできない場合に `getStatus` が `RuntimeUnavailableError` を投げるようにし、「存在しない」場合には `'not_found'` を維持します。D1 が同期のままである理由: 同期的なファサードのラッパーを非同期のポートに委譲させるには、すべての呼び出し元を変更する必要があります。C2 でポートとその呼び出し元をまとめて変換します。

## 対応表: `docker/index.ts`（48 個のエクスポート）

呼び出し元は本番コードでのインポートです（`src/`、テストは除外）。「facade」は `docker/index.ts` 内の他の関数からの呼び出しを意味します。

**リーフ関数 → アダプター（ファサードが委譲、20 個）**

| エクスポート | 呼び出し元 | 移行先 |
|--------|---------|--------|
| `getContainerStatus` | api: `routes/players`、`routes/servers`、`routes/servers/config`、`services/config-snapshot-service`、shared: `WorldRepository`、facade | `IContainerRuntimePort.getStatus` |
| `getContainerHealth` | api: `routes/servers`、facade | `.getHealth` |
| `containerExists` | cli: `status`、api: `routes/players`、`routes/servers`、facade | `.exists` |
| `getMcContainers` | cli: `status`、facade | `.list()` |
| `getRunningMcContainers` | cli: `msg`、`player-online` | `.list({ running: true })` |
| `getContainerLogs` | api: `routes/servers` | `.getLogs` |
| `getContainerStats`、`getContainerUptime` | facade | `.getStats`、`.getUptime` |
| `startContainer` | なし | `DockerComposeRuntimeAdapter.startContainer`（非推奨の追加メソッド） |
| `stopContainer` | api: `routes/servers`（削除） | `DockerComposeRuntimeAdapter.stopContainer`（非推奨の追加メソッド） |
| `getOnlinePlayers` | api: `routes/servers`、facade | `IServerConsolePort.listPlayers` |
| `getRouterHealthViaApi` | facade | `IRouterStatusPort.getHealth` |
| `getContainerHostname` | facade | `IRouterStatusPort.getHostnames` |
| `startPlayitAgent`、`stopPlayitAgent` | cli: `playit`、api: `routes/playit` | `IPlayitAgentPort.start` / `.stop` |
| `getAvahiStatus` | api: `routes/router`、shared: `PrerequisiteChecker` | `IHostnameRegistrarPort.getStatus` |
| `checkDocker` | cli: `status` | `IRuntimeEnvironmentPort.isAvailable` |
| `getDockerVersion`、`getDockerComposeVersion` | shared: `PrerequisiteChecker` | `.getEngineVersion`、`.getComposeVersion` |
| `checkDockerCompose` | なし | `DockerRuntimeEnvironmentAdapter.isComposeAvailable`（非推奨の追加メソッド） |

**プロセスヘルパー → `infrastructure/process.ts`（ファサードが再エクスポート、4 個）**: `execCommand`（ファサードのみ）、`execCommandAsync`（shared の `ServerRepository`、playit）、`execScript` と `execScriptInteractive`（cli の `lib/shell`、shared の `ShellAdapter`）。これらは汎用的なプロセス実行関数であり、ランタイムポートではありません。スクリプト実行関数は #715 で削除されます。

**複合関数 → ファサードにそのまま残す（12 個）**: `getServerInfo`、`getRouterInfo`、`getPlatformStatus`（cli の `status`）、`getDetailedServerInfo`、`getDetailedServerInfoWithPlayers`（cli の `status`）、`getRouterDetailInfo`（cli の `status`、api の `routes/router`）、`getServerInfoFromConfig`（api の `routes/playit`、`routes/servers`）、`getAllServers`（api の `routes/players`、`routes/playit`、`routes/servers`）、`serverExists`（api の 7 ファイル）、`getDetailedServerInfoFromConfig`、`getServerDetailedInfo`（api の `routes/servers`）、`getPlayitAgentStatus`（cli の `playit`、api の `routes/playit`、`routes/router`）。これらはランタイムの状態と設定ファイルを組み合わせます。移行先は、ポートを受け取るアプリケーションのクエリサービスです（未解決の課題を参照してください）。

**純粋関数または設定ファイル関連の関数 → ポートなし（12 個）**: `parseRconPlayerList`（アダプターはファサードをインポートできないため、`listPlayers` と同じ `DockerComposeRuntimeAdapter.ts` に置き、ファサードが再エクスポートします）、`formatBytes`、`parseRouterHosts`、`replaceRouterHosts`、`resolvePlayitDomain`（純粋関数）。`getWorldsDir`、`getServersDir`、`getWorldDirectorySize`（計画 §9.1: `WorldRepository` に移動し、非同期化）。`getConfiguredServers`、`readServerConfigEnv`、`getServerPlayitDomain`、`setServerPlayitDomain`（設定ファイル。書き込み処理は #675 で `IServerSpecRepository` の背後に移動（ADR-0003 §6）。env の解析は A6 で統一されます）。

## 直接の呼び出し箇所 {#direct-call-sites}

`src/infrastructure/**` 以外で `child_process` をインポートしている本番コード（D1 以前の lint 検出数は 23 件）と、shared 内のファサード経由の呼び出しです。D1 ではいずれも移行しません。「担当」列に移行の担当を示します。

| # | 場所 | 現在のコマンド | 移行先 | 担当 | 移行時の注意 |
|---|----------|-----------------|--------|-------|------------------------|
| 1 | api の `lib/rcon.ts:33` | `docker exec <c> rcon-cli <cmd>` | `console.command(name, [cmd])` | D2、対応済み（#875） | 呼び出し元は `output = stdout \|\| stderr` を維持。`--` を追加 |
| 2 | api の `lib/rcon.ts:71` | `docker inspect -f {{.State.Running}}` | `runtime.getStatus(name) === 'running'` | D2 | 一時停止中のコンテナーは `Running=true` だがステータスは `paused` |
| 3 | api の `routes/servers.ts:581` | `docker logs -f --tail 0`（SSE） | `runtime.followLogs` + `AbortController` | D2 | プロセス起動エラーが未処理のまま残らなくなる |
| 4 | api の `routes/servers.ts:666` | `docker exec <c> rcon-cli <cmd>` | `console.command` | D2、対応済み（#875） | 呼び出し元は `stdout.trim()` を維持 |
| 5 | api の `services/player-session-collector.ts:30` | `docker logs --timestamps --since --tail` | `runtime.readLogs`（既存の `LogFetcher` に適合） | D2、対応済み（#875） | 同じ argv に `--` を追加 |
| 6 | api の `utils/docker-compose.ts:85` | `docker compose up -d / stop / restart` | `runtime.start` / `.stop` / `.restart` | D2、対応済み（#875） | `stop` は compose stop から `docker stop` に変わる（未解決の課題 2） |
| 7 | api の `routes/servers.ts:1111` | ファサードの `stopContainer`（同期） | `runtime.stop` | D2 | await されるようになる |
| 8 | api の `routes/servers.ts:61,858`（作成ルートと削除ルート）、`routes/backup.ts`、`services/backup-scheduler.ts` | `create-server.sh`、`delete-server.sh`、`backup.sh`、`git` | ランタイムポートではない。`mcctl-api/src/infrastructure/` 配下に移動 | D2、バックアップ関連: #732 | ルールを error にする前に必要。バックアップ関連は #732 で削除（[Backup Port](#backup-port-732-s3) を参照）。作成と削除は #675 と #735 で削除済み（スクリプトを使わない TypeScript のユースケース） |
| 9 | cli の `lib/rcon.ts:16` | `docker inspect -f {{.State.Running}}` | `running`/`paused`/`restarting` に対する `runtime.getStatusAsync` | D3、対応済み（#668） | `isContainerRunning` は `{{.State.Running}}` の意味を維持（一時停止中と再起動中も実行中とみなす）。サーバーは `serverOfContainer` から取得 |
| 10 | cli の `lib/rcon.ts:43` | `docker exec <c> rcon-cli ...` | `console.command` | D3、対応済み（#668） | `execRconWithOutput` は `output = stdout \|\| stderr` を維持。`--` を追加 |
| 11 | cli の `lib/shell.ts:265` | 標準入出力を引き継ぐ `docker exec` | `console.command` の後に出力 | D3、対応済み（#668） | `mcctl exec`。出力はストリーミングではなくバッファリングされ（stdout、次に stderr）、終了前にすべて書き出される。シグナルで強制終了された `docker exec` は終了コード 1 で終了するようになった（以前は 0）。`ShellExecutor.execRcon` は削除された |
| 12 | cli の `commands/rcon.ts:24,39` | 2 回の `docker inspect`（IP、env） | `console.getEndpoint` | 対応済み（#734） | |
| 13 | cli の `lib/prompts/server-select.ts:109` | `docker ps -a ... {{.Status}}` | `runtime.list()` + サーバーごとの `getStatus` | D3、対応済み（#668） | 一時停止中も引き続き実行中とみなす（"Up (Paused)"）。選択肢は名前順にソートされるようになり、除外されるのは `mc-router` 自体のみになった（以前は `router2` という名前のサーバーが非表示になっていた） |
| 14 | cli `commands/migrate.ts:557` | `docker stop <c>` | `runtime.stop`（`!success` の場合は throw） | D3、完了 (#668) | |
| 15 | cli `lib/shell.ts:145,167,298,321,348`、`commands/init.ts:344,349,679`、`commands/upgrade.ts:365` | `docker pull`、汎用の `docker compose`、`down`、`startAll`/`stopAll` パイプライン、ネットワーク作成、ルーターの再起動/再作成 | ランタイムポートではありません：compose プロジェクト／プラットフォームインストールの操作です。`cli/src/infrastructure/` 配下に移動します | D3、完了 (#668) | 変更なしで `infrastructure/ShellExecutor.ts`（`lib/shell.ts` が再エクスポート）と `infrastructure/compose-project.ts` に移動しました。k8s のプラットフォームライフサイクルは Helm の担当です (#641)。C1 でルーターのサービス名を修正します |
| 16 | cli `commands/console/init.ts`、`console/service.ts`、`update.ts`、`lib/pm2-utils.ts`、`lib/banner.ts` | `npm`、`pm2`、`git` | ランタイムポートではありません。`cli/src/infrastructure/` 配下に移動します | D3、完了 (#668) | `infrastructure/npm.ts`、`infrastructure/pm2-cli.ts`。`banner.ts` の `getGitHash` は削除しました：その `require()` は ESM ビルドで一度も実行されていませんでした |
| 17 | shared `ServerRepository.ts:115` | ファサードの `execCommandAsync('docker', ['inspect', ...])` | `runtime.getStatus` | D4 | 完了 (#665) |
| 18 | shared `WorldRepository.ts:299` | ファサードの `getContainerStatus` | `runtime.getStatus` | D4 | 完了 (#665) |
| 19 | shared `prerequisite/PrerequisiteChecker.ts:1` | `which pm2`、`pm2 --version` | ランタイムポートではありません。プローブを `infrastructure/` 配下に移動します | D4、完了 (#875) | D1 後に shared で残っていた唯一の検出項目です。現在は `infrastructure/process.ts` の `execCommand` を使用します |
| — | shared `RconCliAdapter`、`BlueMapCliRenderer`、`ShellAdapter` | `docker exec`、スクリプト | すでにインフラストラクチャアダプターです | D4 / #715 | lint ルールで許可されています |

## Lint ルール

設定ファイル：`platform/services/{shared,cli,mcctl-api}/.eslintrc.json`（ESLint 8.57、eslintrc 形式）。`mcctl-console` は `next lint` を使用し、`src/` に `child_process` がないため対象外です。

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

- `pnpm lint` は `--max-warnings` なしで `eslint src --ext .ts` を実行し、CI（`ci.yml`）は `pnpm lint` を実行します。そのため、警告では CI は失敗しません。テストは lint 対象外（`src` のみ）なので、`child_process` をモックするテストは影響を受けません。
- **2026-10-23 に計測**（この設定そのままでドライラン）：shared **2**（`docker/index.ts`、`prerequisite/PrerequisiteChecker.ts`）、cli **12**、mcctl-api **9**（6 ファイル、`routes/servers.ts` の動的 `import()` 3 件を含む）。合計 23。D1 後：shared **1**、合計 **22**。オーバーライドにより `RconCliAdapter` と `BlueMapCliRenderer` は正しく除外されています。
- **エラーへの切り替え**：パッケージごとに、そのパッケージの検出数をゼロにする issue で行います（cli：D3、mcctl-api：D2、shared：D4）。上記の行 8、15、16、19 はランタイムの作業ではありませんが、エラー化を妨げます。
- **cli は #668 以降エラー**です（検出 0 件）。ポートメソッドは追加していません：CLI は `getStatusAsync`、`getStatus`、`list`、`stop`、`console.command` をそのまま使用します。
- **mcctl-api と shared は #875 以降エラー**です（それぞれ検出 0 件）。これにより、すべてのパッケージで新たな検出があると `pnpm lint` が失敗します。ポートメソッドは追加していません。mcctl-api：RCON（`lib/rcon.ts`、`POST /api/servers/:name/exec`、コンソールおよびプレイヤーのルート）は `ApiContainer.serverConsole()` から `IServerConsolePort.command` を呼び出し、`AbortSignal.timeout` で中断します（従来の 30 秒の制限とタイムアウトメッセージは維持）。セッションコレクターは `runtime.readLogs` でログを読み取ります。start/stop/restart は `runtime.start`/`.stop`/`.restart` を呼び出し、`utils/docker-compose.ts` は削除されました。shared：`PrerequisiteChecker` は `infrastructure/process.ts` の `execCommand` を通じて `which pm2` と `pm2 --version` を実行します。

## #715（スクリプト削除）との整合 {#alignment-with-715-script-removal}

\#715 では新しいポートを追加せず、M2 のポートを使用するとしています。カバレッジの確認：

| スクリプト | 処理内容 | D1 ポートでの対応 | 見送り（理由） |
|--------|--------------|---------------------|-------------------|
| `logs.sh`（#731 で削除） | tail、follow、`--since`、`--timestamps` | `getLogs`、`followLogs({ tail, follow })`、`readLogs` | `--file`/`--json` の整形は CLI の表示の問題であり、ポートではありません。avahi の `journalctl` ビューは廃止しました。`journalctl -u avahi-daemon` を直接実行してください。`followLogs` にはオプションの `tail`（デフォルト 0）と `follow`（デフォルト true）が追加されたため、既存の呼び出し元は変更不要です。「最後の N 行を表示してから追従」は 1 つのストリームで、`follow: false` は stdout と stderr の最後の N 行を出力します。また、`onExit` により呼び出し元は失敗した `docker logs` を非ゼロの終了コードに変換できます |
| `mcctl.sh` | start/stop/status、`docker exec -i rcon-cli` コンソール | `start`、`stop`、`getStatus`。コンソールは `getEndpoint` と既存の TCP クライアント（`rcon-client`）で対応 | TTY パススルー付きの対話型 `attach()`。代わりに TCP を使用します |
| `delete-server.sh`（#735 で削除） | 停止、コンテナ削除、compose include の削除、avahi の登録解除、ワールドは保持（D-2） | `stop` | `remove(name)`（`purgeData` なし：データはファイルです）、`IHostnameRegistrarPort.unregister`、`IServerSpecRepository.delete(name, { deleteWorld, dryRun })`。[Script Removal S7](#script-removal-s7-delete-serversh-735) を参照してください |
| `lock.sh` | ワールドのロック | — | `LEVEL` から導出される `IWorldAssignmentPort.assign`/`release` に置き換えました。`lock.sh` は #670 で削除されました（[ADR-0002](0002-world-server-assignment.md)） |
| `player.sh` | Mojang API の照会 | — | #730 で削除しました（`mcctl player info` で対応） |
| `backup.sh` | ワールドの git バックアップ | `console.command` によるフラッシュ：`save-off`、`save-all flush`、`save-on` | git ストレージは `IWorldBackupPort` であり、ランタイムではありません（[Backup Port](#backup-port-732-s3)） |
| `render-map.sh`（#733 で削除） | `docker image build`、`docker run --rm` BlueMap | — | Docker の `IMapRenderer` アダプターである `BlueMapCliRenderer` に移動しました（k8s：Job） |
| `create-server.sh` | compose の生成、include、avahi の登録、`compose up` | `start` | `IServerSpecRepository.write(doc, { create: true })`（compose と include を生成）、`IHostnameRegistrarPort.register`（#675、ADR-0003 §5）。`apply(spec)` はありません |
| `init.sh` | ネットワーク、プラットフォームのセットアップ | — | #729 で削除しました。`mcctl init` は TS であり、プラットフォームのインストールはランタイムポートではありません |

この表の中で D1 においてメソッドを必要としたものはありません。#715（2026-10-23）では、見送ったメソッドを新しいポートではなく既存のポートに追加します：`IHostnameRegistrarPort.register`/`unregister` と `IServerSpecRepository.save`/`delete`（D1 のシグネチャのまま維持。#675 で `load`/`write` を追加、上記参照）、`IContainerRuntimePort.remove`（#735）、`IWorldAssignmentPort.release`（ADR-0002）。

## #654 の実装計画（core-agent）

ルール：動作は変更しません。コミットは `refactor`/`test`/`chore` のみです。テストを先に書きます（#720 と同様に red のコミットも可）。shared 以外の呼び出し箇所には一切触れません。最初に `source ~/.nvm/nvm.sh && nvm use 22` を実行してください。ベースライン：shared **60 ファイル / 988 テスト成功**（2026-10-23）。

1. `refactor(shared): add runtime port interfaces (#654)`：6 つのポートファイルと `outbound/index.ts` のエクスポート。確認：`pnpm --filter @minecraft-docker/shared typecheck`。
2. `refactor(shared): move process helpers to infrastructure/process (#654)`：`execCommand`、`execCommandAsync`、`execScript`、`execScriptInteractive` をそのまま移動し、ファサードから再エクスポートします。確認：shared のテスト、特に `world-name-resolution.test.ts`（そのファサードのモックが引き続き `ServerRepository` に適用される必要があります）。
3. `test(shared): characterize Docker runtime adapters (#654)`（red）、続いて `refactor(shared): move docker leaf functions into runtime adapters (#654)`（green）。19 個のリーフ関数の本体を**移動**して 5 つの Docker クラスを作成し（20 個目の `getAvahiStatus` はステップ 5 で移動）、ファサードのリーフを 1 行の委譲にします。ステップ 5 の後、ファサードには `child_process` のインポートがなくなります。クラスは `infrastructure/adapters/index.ts` からエクスポートします。テスト：`vi.mock('node:child_process')` を使用し、各メソッドについて正確な `(file, argv, options)` と、成功時のマッピングおよび失敗時のセンチネルの両方をアサートします。`docker-shell-injection.test.ts` は変更しません：`PATH` 上の偽の `docker` により、ラッパー → アダプターの argv をエンドツーエンドで検証します。
4. `test(shared): ...`（red）、続いて `refactor(shared): add lifecycle, log and console methods to Docker adapters (#654)`（green）：`start`/`stop`/`restart`、`readLogs`、`followLogs`、`command`、`getEndpoint` を、直接呼び出し箇所の表にある呼び出し箇所から**コピー**します。元のコードは D2/D3 まで残します。`followLogs` は偽の子プロセス（`EventEmitter` + `PassThrough`）でテストします：close で resolve すること、spawn エラーで resolve すること、abort 後にチャンクが転送されないこと、`signal` が `spawn` に渡ること。1 つのテストでは実際の子プロセスを実行し、abort でプロセスが終了することを確認します。
5. `test`（red）、続いて `refactor(shared): add AvahiHostnameRegistrarAdapter (#654)`（green）：`getAvahiStatus` を移動し、3 つの `execSync` プローブをモックします。
6. `chore(lint): warn on child_process outside infrastructure (#654)`：3 つの `.eslintrc.json` ファイル。確認：`pnpm lint` が警告 shared 1、cli 12、mcctl-api 9 で終了コード 0 を返すこと。
7. リポジトリのルートでの最終ゲート：`pnpm build && pnpm lint && pnpm typecheck && pnpm test`。cli/api のテストは `vi.mock('@minecraft-docker/shared', ...)` を使用しており、すべてのエクスポート名とシグネチャを維持するため、変更なしで成功する必要があります。

レビューチェックリスト：`git grep -n "docker/index" src/infrastructure/adapters/DockerComposeRuntimeAdapter.ts src/infrastructure/process.ts` の結果が空であること。`docker/index.ts` がアダプターをファイルパスでインポートしていること。48 個のエクスポートすべてが名前とシグネチャを維持していること（`src/index.ts` の `git diff` に削除がないこと）。`--max-warnings` が追加されていないこと。

## 結果

- **+** D2、D3、D4、A7、E3 を固定されたインターフェースに対して開始でき、k8s アダプターは追加のみで済みます。
- **+** レビューは機械的です：リーフ関数の本体は変更なしで移動し、#720 の argv テストが移動を保護します。
- **−** ポートのシグネチャはあと 3 回変更されます（D4：`ServerName`、A7：利用不可エラー、C2：非同期化）。このコストは許容します。呼び出し箇所はコンパイラが列挙します。
- **−** D2/D3 が完了するまで、新しいアダプターメソッド（ステップ 4）と API/CLI の元のコードの間で約 150 行が重複します。
- **−** ファサードのコンポジットがクエリサービスになるまで、Docker の命名がそこに残ります。

## 未解決の課題 {#open-questions}

1. **予約済みポート**（2026-10-23 に解決）：スケッチしたシグネチャと、D5 で置き換える予定のプレースホルダー `ServerSpec` を持つ 2 つの型専用ファイルとして作成しました（決定 3）。`IWorldAssignmentPort` は #670 で確定しました（ADR-0002）。
2. **API の停止のセマンティクス**：`executeServerAction('stop')`（`docker compose stop`）を `runtime.stop`（`docker stop`）に移すことは、小さな動作変更です。両者の違いは compose プロジェクトに含まれないコンテナの場合のみです。オプション A（推奨）：D2 で、ラベル付きの個別コミットとして受け入れる。オプション B：`stop` を compose ベースにし、代わりに `mcctl.sh` 互換の呼び出し元を変更する。**#875 で解決（オプション A）**：API ルートは CLI と同様に `runtime.stop`（`docker stop`）を呼び出します。従来の 120 秒のクライアントタイムアウトに代わり、compose が `stop_grace_period` から設定するコンテナの `StopTimeout` が停止時間の上限となります。
3. **コンポジットの担当**：D2、D4、#667 のいずれも 12 個のファサードのコンポジットに言及していません。D2 の受け入れ基準「偽のコンテナを使ったルートのテスト」には、これらが注入可能である必要があります。推奨：D4（shared、core-agent）に「コンポジットをポートから構築されるアプリケーションのクエリサービスにする」を追加し、D2 のルート移行の前に完了させる。**#665 ではこれを行っていません**：その受け入れ基準のいずれもこれを必要としないためです。D2（#667）に向けて未解決のままです。
4. **シグネチャ変更の順序**：D2、D3、D4 は並行して進めます（P3）が、D4 はポートのパラメーターを `ServerName` に変更します。オプション A（推奨）：D4 のシグネチャ変更を先に完了させ、その後 D2/D3 を進める。オプション B：並行して進め、マージ時にコンパイラ主導で修正する。**#665 で解決**：パラメーターは置き換えではなく拡張されたため、D2/D3 はどちらの順序でもコンパイルでき、それぞれのペースで呼び出し箇所を `ServerName` に移行できます。
5. **エラー化の範囲**：行 8、15、16、19（スクリプト、git、npm、pm2 の実行部）はランタイムの作業ではありません。これらが D2/D3/D4 に属することを確認してください。そうでない場合、そのパッケージのルールは警告のままとなります。**スクリプトの部分は #736 で完了しました**（v3.0.0）：すべてのスクリプト実行部（`execScript`、`execScriptInteractive`、`ShellAdapter`、`IShellPort`）が削除されたため、上記の表にスクリプトの行は残っていません。git、npm、pm2 の実行部はスクリプトの作業ではありません。CLI のものは #668 で `src/infrastructure/` 配下に移動しました。

## ポート境界の整理（#665、D4） {#port-boundary-cleanup-665-d4}

構造の変更のみです（Tidy First）。以下に記載した箇所を除き、Docker の argv、戻り値、エラーセンチネルは変更されず、shared のエクスポートやシグネチャは削除されません（#715：v2.x では非推奨化のみ、#736 で v3.0.0 にて削除）。

### 命名ルールのインフラストラクチャへの移動

`infrastructure/adapters/workloadNames.ts` はランタイムの命名ルールを保持し、パッケージのルートからエクスポートされます：

| 関数 | 結果 |
|----------|--------|
| `containerNameOf(server: ServerName \| string)` | `mc-<server>` |
| `serverHostnameOf(server: ServerName \| string)` | `<server>.local` |
| `workloadNameOf(name: ServerName \| string)` | ServerName → そのコンテナ。文字列 → そのまま（コンテナ名） |

このモジュールにはランタイムのインポートがないため、`@minecraft-docker/shared/naming` はブラウザーセーフのままです。`ServerName.containerName`/`hostname` と `Server.containerName`/`hostname` は、ここに委譲する `@deprecated` ゲッターとして残っていました（#665 時点の状態）。これがドメイン → インフラストラクチャの唯一のインポートでした。これらのゲッターは v3.0.0（#736）で削除されました。`containerNameOf` / `serverHostnameOf` を使用してください。予約名のメッセージ（`conflicts with the mc-router container`）も同じ方法で構築されるため、文言は変わりません。

### ポートのシグネチャ変更

| ポート | 変更前（D1） | 変更後（#665） |
|------|-------------|--------------|
| `IContainerRuntimePort` | `getStatus`、`getHealth`、`exists`、`getLogs`、`getStats`、`getUptime`、`start`、`stop`、`restart`、`readLogs`、`followLogs` は `name: string` を受け取る | `name: ServerName \| string`。`list()` は変更なしで、引き続きコンテナ名を返します。`getStatusAsync(name): Promise<ContainerStatus>`（下記のリポジトリを参照）を追加し、#764 で `getStatsAsync(name): Promise<ContainerStats \| null>` を追加しました |
| `IServerConsolePort` | `listPlayers`、`command`、`getEndpoint` は `name: string` を受け取る | `name: ServerName \| string` |
| `IRouterStatusPort` | `getHostnames(name: string)` | `getHostnames(name: ServerName \| string)` |
| `IRconPort` | `getEntityPosition(container: string, player)` | `getEntityPosition(server: ServerName \| string, player)` |
| `IShellPort` | `exec(script, args)`、`execInteractive(script, args)` | 変更なし、`@deprecated`（ポートメソッドはスクリプト名を受け取ってはなりません） |
| `IPlatformSettingsPort`（新規） | — | `load(): McctlConfig \| null` |

- **意味**：ServerName はサーバーそのものを表し、アダプターがワークロードを選択します（`workloadNameOf`）。文字列は D1 と同様にワークロード名そのものです。サーバーに対する文字列形式は非推奨です。ルーターと playit エージェントは、k8s アダプター（#641）が専用のメソッドを用意するまでコンテナ名を維持します。
- **オーバーロードではなくユニオンにした理由**：メソッドのパラメーターは双変であるため、`(name: string)` で宣言された v2 の実装も `(name: ServerName | string)` を満たします。`(name: ServerName)` + `(name: string)` のオーバーロードの組では、これが拒否されます。`tests/runtimePorts-v2-compat.test.ts` は v2 の `IRconPort` 実装と v2 の呼び出し元をコンパイルして、これを保証します。
- **リリース済みと未リリースのポート**（#753 のレビュー）：拡張されたポートのうち、v2.33.0（npm）で公開されたのは `IRconPort` のみです。`IContainerRuntimePort`、`IServerConsolePort`、`IRouterStatusPort`、`IHostnameRegistrarPort` は v2.33.0 の後に #654 で追加されたため、リリース済みの実装は存在せず、これらに ServerName を渡しても破壊的変更にはなりません。shared はそのように渡しています（`checkServerStopped`、`WorldManagementUseCase` の作成後の起動、`DeleteServerUseCase` のオンラインプレイヤー、`ServerRepository.getStatus`）。cli と mcctl-api のテスト用フェイクは `workloadNameOf(name)` で変換します。
- **`IRconPort` は v2 のランタイム契約を維持します**：その呼び出し元（`WorldInfoUseCase.getLivePlayerLocations`、API から渡される `PlayerManagementUseCase` の `options.container`）は引き続きコンテナ名の文字列 `mc-<server>` を渡すため、v2 の実装は以前とまったく同じものを受け取ります。両方の形式を受け付けるのは `RconCliAdapter` のみです。`tests/rconPort-v2-contract.test.ts` は記録用の v2 実装でこれを固定しています。インフラストラクチャや API で名前を算出する新しいコードは `containerNameOf` を使用します。

### リポジトリがランタイムポートを受け取る

`new ServerRepository(paths?, runtime?)` と `new WorldRepository(paths?, assignments?, runtime?)`。デフォルトは `new DockerComposeRuntimeAdapter()` で、ファサードが委譲していたインスタンスです。CLI の `Container` は自身のランタイムを渡します。どちらのリポジトリもファサードをインポートしなくなりました。

- `ServerRepository.getStatus` は `runtime.getStatusAsync(ServerName.fromExisting(name))` を await し、従来のマッピングを維持します（照会失敗のセンチネルである `not_found` は `STOPPED`）。同期の `getStatus`（`spawnSync`、タイムアウトなし）は `findAll()` でサーバーごとに 1 回 API のイベントループをブロックしていたため、`getStatusAsync` を `IContainerRuntimePort` に追加しました（#753 のレビュー）。Docker アダプターは #665 以前の照会を `execCommandAsync` で実行します（`docker inspect -f {{.State.Status}} -- <container>`。非ゼロの終了は `not_found`、状態は小文字化）。argv の唯一の変更は #720 のルールによる `--` です。`getStatus` を非同期にするよりも新しいメソッドの方が簡単でした。それはすべての呼び出し元にわたる C2 の変更だからです。`fromExisting` が拒否する名前は `STOPPED` ではなく `UNKNOWN` を返します。`findByName` はそのような名前を先に拒否するため、ここには到達しません。
- `WorldRepository.findAllWithServerStatus` は、以前と同じコンテナ名の文字列を渡します。これには、`mc-` で始まる保持者をコンテナ名として扱う #670 以前の分岐も含まれます。これを変更すると動作変更になるため、ポートが絞り込まれるまで（#667、#641）そのままにします。v3.0.0 では絞り込みません。

### プラットフォーム設定ポート（`CreateServerUseCase`）

`CreateServerUseCase` は、`Config` を構築して `.mcctl.json` から `playitEnabled` を読み取るためだけに `Paths` を使用していました。その 4 番目のコンストラクターパラメーターは `IPlatformSettingsPort | Paths` に拡張されています。CLI は `new Config(paths)` を注入します。`Config` は構造的にポートを満たすため、アダプタークラスはありません。`Paths` を渡す場合、または何も渡さない場合は、引き続きそのパス配下の `.mcctl.json` を読み取ります（非推奨の v2 形式）。#675 がこの上にリベースできるよう、変更はコンストラクターに限定しています。

**新しいポートを設けた理由**：#715 は issue が求めない限りポートを追加しませんが、#665 がこのポートを指定しています。プラットフォーム設定を読み取る既存のポートはありません：`IServerRepository` はサーバーごとの `config.env` を読み取り、`IPlayitAgentPort` はエージェントのコンテナを操作し、`IServerSpecRepository` は D5 のサーバーモデルです。このポートのメソッドは、現在の呼び出し元が必要とする 1 つだけです。

### 文字列形式のままの呼び出し元

| 呼び出し元 | 理由 | 担当 |
|--------|-----|-------|
| `docker/index.ts` のファサードのラッパー | D1 と同じ argv（決定 9） | #736 |
| `WorldRepository.findAllWithServerStatus` | #670 以前のコンテナ名そのまま | #736 |
| `GitWorldBackupAdapter` | `list()` がコンテナ名を返し、それが `console.command` に戻される | #736 または `list()` がサーバー名を返すようにする |
| `PlayerManagementUseCase`（`options.container`）、`WorldInfoUseCase.getLivePlayerLocations(container)` | API が `mc-<name>` を構築する。公開シグネチャは変更なし | D2 (#667) |
| ルーター用の `mcctl logs` | `mc-router` はサーバーではない | #641 |
| CLI の `lib/rcon.ts` ヘルパー、`mcctl exec`、プレイヤーのサーバー選択プロンプト、`migrate worlds` | #668 以降はポート呼び出し。コンテナ名の API を維持し、`serverOfContainer` で変換する。これは `ServerName` を渡し、有効なサーバーコンテナではない名前の場合にのみ文字列にフォールバックする | #736 |

### #665 で行っていないこと

- コンポジットのクエリサービス（未解決の課題 3）：受け入れ基準に不要なため。
- `PrerequisiteChecker`（直接呼び出し箇所の行 19）と shared の lint のエラー化。
- `ServerStatusUseCase`（全体が非推奨）と `CreateServerUseCase` の「Connect via」メッセージは、引き続き非推奨のゲッターを読み取っています（#665 時点の状態）。#675 で作成処理が書き直され、両ゲッターは v3.0.0（#736）で削除されました。

### #665 で非推奨化（v3.0.0、#736 で削除）

上記ポートのサーバーパラメーターの文字列（コンテナ名）形式は、v3.0.0 では**削除されません**。#667 と #641 まで残ります。

`ServerName.containerName`、`ServerName.hostname`、`Server.containerName`、`Server.hostname`、`IShellPort.exec`、`IShellPort.execInteractive`、`ShellAdapter.exec`、`ShellAdapter.execInteractive`、および `CreateServerUseCase` の 4 番目のパラメーターに `Paths` を渡す（または何も渡さない）こと。

## バックアップポート（#732、S3） {#backup-port-732-s3}

ステータス：提案中（2026-10-23）。system-architect のレビュー（APPROVE WITH CHANGES）と Codex のレビュー（R1–R14、S1–S5）を受けて改訂し、その後 `a5d246a` に対するアーキテクトの再レビュー（S1–S5）を受けて簡素化しました。#653、#664、#727 を統合しています。以下の点は issue で確定済みであり、本セクションでは再検討しません：

- `IShellPort.backup*` は 1 つのバックアップポートに分割します。新しい機能ポートは設けません。
- RCON はフラッシュにのみ使用します。
- git は `execFile` の argv 配列で実行し、コピーには `fs.cp` を使用し、設定は env コーデックを通じて読み取ります。
- トークンはどの argv にも現れません。
- `mcctl.sh` は #734 まで `mcctl backup` を呼び出します。

**サポート範囲**: 単一のローカルホストです。`worlds/`、`servers/<n>/data/`、`backups/` は同一のファイルシステム上に置く必要があります。通常のファイルとディレクトリのみが対象です。それ以外のものは、最初の変更を行う前に拒否されます。

### B1. ポート、アダプター、構成

ファイル `application/ports/outbound/IWorldBackupPort.ts`。すべてのメソッドは非同期で、**reject することはありません**。`status` を含め、すべての失敗は結果として返されます (S5)。予期しない例外は `git_failed`/`io_failed` にマッピングされます。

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

| 項目 | 決定事項 |
|------|----------|
| アダプター | `infrastructure/adapters/GitWorldBackupAdapter.ts`、`new GitWorldBackupAdapter({ root, runtime: IContainerRuntimePort, environment: IRuntimeEnvironmentPort, console: IServerConsolePort, remoteBase? = 'https://github.com/' })`。非公開ヘルパー (エクスポートされません): `infrastructure/backup/lock.ts`、`git.ts` (ランナーと環境変数)、`restore-slots.ts` (スワップとスロット)、`support.ts`。アダプターはドメイン型 (`BackupRetentionPolicy`、ワールド名バリデーター) をインポートできます |
| ポリシーの配置 (B-Q1) | ロック、フラッシュ、稼働チェックはアダプター内に置きます。すべての呼び出し元はアダプターを経由し、注入されたポートによりフェイクを使ったテストが可能です。将来の分割は約束しません (S1) |
| 設定 | **呼び出しのたびに** `parseEnvDocument` で `<root>/.env` を読み込み、ファイルにないキーは `process.env` にフォールバックします。`backup init` の後に API が古い `process.env` を読むことはなくなりました |
| 名前 | ポートはコンテナ名 (`mc-<server>`、D1) を受け取ります。結果ではサーバー名を報告します。変換は非公開の `serverNameOf()`/`containerNameOf()` の 1 組が担い、D4 でこれを移動します |
| CLI ルート | `Container.worldBackupPort` (Docker アダプターから構築)。`backupUseCase = new BackupUseCase(promptPort, worldBackupPort)` |
| API ルート | `routes/backup.ts` と `routes/backup-schedule.ts` がそれぞれインスタンスを 1 つ構築します (ランタイムは `env: () => childProcessEnv()`)。`BackupSchedulerService` は `mcctlRoot` の代わりにポートを受け取り、git と保持期間のコードを持たなくなります。これらは D2 の `container` プラグインが用意されたらそこへ移動します。ロックはファイルなので、インスタンスが 2 つあっても問題ありません |
| `BackupUseCase` (K1) | 第 2 引数を `IWorldBackupPort \| IShellPort` に拡張し、ガードには `'backupPush' in x` を使います。`IShellPort` の場合は現在のコードパスがそのまま使われ、新たな解析処理はありません。#736 で型を絞り込みます。プロンプトはユースケース側に残り、ポートがプロンプトを表示することはありません |
| 非推奨 | `IShellPort.backupPush/Status/History/Restore` と、`ShellAdapter` の同名メソッドに `@deprecated` を付けます。委譲は行いません。`backup.sh` を削除する PR では、これらは明確な失敗 (`code: 1`、`stderr: 'backup.sh was removed; use IWorldBackupPort (GitWorldBackupAdapter)'`) を返します。リリースポリシーで禁止されているのはエクスポートの削除とシグネチャの変更であり、動作の変更ではありません |
| `IServerConsolePort` | `command(name, args, options?: { signal?: AbortSignal })`。省略可能な signal は `spawn` に渡され、中断時にローカルの `docker exec` 子プロセスを終了させます (R9)。docker CLI を終了させても、コンテナ内の `rcon-cli` が停止するとは限りません。後方互換性があります |

### B2. ロック (push、restore、prune。4 つの呼び出し元すべて)

| 手順 | ルール |
|------|------|
| パス | `mkdir -p backups` の後の `<root>/backups/.backup.lock`。キャッシュツリーの外であり、`worlds/.locks` の外でもあります |
| 取得 | 保持者の JSON (ランダムな `nonce` と `bootTime = Date.now() − os.uptime()·1000` を含む) を `.backup.lock.<nonce>.tmp` に書き込み、`link(tmp, lock)` を実行してから tmp を unlink します。`link` はアトミックに `EEXIST` で失敗するため、ロックファイルが中途半端に書き込まれることはありません |
| 古いロック | 古いと判定するのは、`hostname` が一致し、かつ `bootTime` が 60 秒を超えて異なる (ホストが再起動した) か、`process.kill(pid, 0)` が `ESRCH` を投げた場合**のみ**です。`EPERM` は生存とみなします。時刻は使用しません (R3)。別のホスト、生存中の pid、または解析できない内容の場合は → `holder` 付きの `locked` です。手動での対処方法 (「保持者のプロセスを確認してからファイルを削除する」) はドキュメントに記載しています |
| 引き継ぎ | `rename(lock, lock.<myNonce>.stale)` を実行し、リネームしたファイルを読み込みます。その nonce が古い保持者のものと一致すれば、unlink してロックを取得します。一致しなければ別の競合プロセスがすでに引き継いでいるため、`link` で `lock` に戻して `locked` を報告します |
| 解放 | ロックが自分の nonce を保持しており unlink が成功すれば完了です。そうでない場合 (自分のものではない、または unlink が引き継ぎに負けた場合) は、遅れてきた競合プロセスがロックを退避させており、後で戻す可能性があります。自分の nonce を保持する `.stale` の退避コピーを削除し (これにより戻し側の `link` は失敗します)、その後ロックを再度読み込み、すでに戻されていれば unlink します。ポーリングやタイミングの猶予は使いません (PR #745 レビュー) |
| 待機 | 対話型 CLI、API の手動 push と restore: `lockWaitMs: 0` (API → 保持者情報付きの 409)。`push --auto` (停止時の自動実行) とスケジューラー (push と prune): 10 分、1 秒ごとにポーリング |
| 読み取り | `status`/`history` はロックしません。初回クローン中は「キャッシュなし」として扱われます |

`ponytail:` 引き継ぎは競合プロセスが 2 つであれば安全です。1 つの古いロックに 3 つのプロセスが競合した場合、3 つ目のプロセスがロックを取得した後に戻し側の `link` が `EEXIST` で失敗し、書き込みプロセスが 2 つ存在する状態になり得ます。改善策: これが実際に発生した場合は、OS のアドバイザリロック (ネイティブバインディング経由の flock) を導入します。

### B3. Git 環境とトークン

- すべての git 子プロセスの環境変数は 1 つのヘルパーで構築します。`process.env` を起点とし、リポジトリローカルの変数 (`git rev-parse --local-env-vars` が出力する一覧: `GIT_DIR`、`GIT_INDEX_FILE`、`GIT_WORK_TREE`、…) とすべての `GIT_CONFIG_*` を除去します。プロキシや CA 関連の変数などのユーザー設定は保持します。そのうえで `GIT_TERMINAL_PROMPT=0`、`GCM_INTERACTIVE=never`、`LC_ALL=C` と、README の初期コミットを含む**すべての**コミット用のバックアップ ID (`GIT_AUTHOR_*`/`GIT_COMMITTER_*` = `Minecraft Backup <minecraft-backup@localhost>`) を追加します。すべての git 子プロセスに `GIT_CONFIG_KEY_0=commit.gpgSign` / `false` を設定するため、ユーザーのグローバルな署名設定によってバックアップのコミットが失敗することはありません。
- ネットワークコマンド (`ls-remote`、`clone`、`fetch`、`push`) には、さらに 3 つのエントリを追加します (`GIT_CONFIG_COUNT=4`):
  - `http.<remoteBase>.extraHeader=` (空の値で複数値リストをリセットします。R14)
  - `http.<remoteBase>.extraHeader=Authorization: Basic <base64("x-access-token:"+token)>`
  - `credential.helper=` (空)
- 実行ごとのリモートの正規化: `git config --unset-all remote.origin.pushurl` (終了コード 5 は無視) の後、`git remote set-url origin <remoteBase><repo>.git` を実行します。これにより、`backup.sh` が残したトークン入りの URL も消去されます。
- Git ≥ 2.31 が必要です (B-Q3)。バージョンは一度だけ確認し、古い git の場合は → `git_too_old` です。
- `repository` は `^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$` に一致する必要があります。`branch` は `git check-ref-format --branch <b>` を通過する必要があります。
- エラーには git の stderr のみを含め、環境変数は決して含めません。
- **タイムアウト** (固定の 15 分を置き換えます):

  | コマンド | 上限 |
  |----------|-------|
  | ネットワーク | `GIT_HTTP_LOW_SPEED_LIMIT=1000`、`GIT_HTTP_LOW_SPEED_TIME=300` (1 KB/s 未満が 5 分続くと中断) |
  | すべての git 子プロセス | 実時間で 4 時間の上限 |
  | `testConnection` 用の `ls-remote` | 60 秒 |

### B4. Push

リポジトリのレイアウト (古いリポジトリは `worlds/` のみを保持しており、互換性は維持されます):

```
README.md                    worlds/<world>/…  (mirror of <root>/worlds, without .locks)
servers/<n>/<LEVEL>/…        plus <LEVEL>_nether, <LEVEL>_the_end when present
```

`servers/<n>/data/<LEVEL>/level.dat` が通常のファイルである場合、そのサーバーには内部ワールドがあります。`LEVEL` は `config.env` (env コーデック) から取得し、ワールド名バリデーターを通過する必要があります: `/`、`..`、空の値は不可です。`servers/<n>`、`data`、`data/<LEVEL>` はシンボリックリンクであってはなりません。これらのチェックに失敗したサーバーは `skipped` で報告され、黙って除外されることはありません。`_template` はスキップされます。

1. **前提条件**: 設定 (`not_configured`)、ロック、`INCOMPLETE` のリストアスロットがないこと (`recovery_required`)、git のバージョンとブランチのチェック。
2. **キャッシュ** `<root>/backups/worlds`:
   - **`.git` がない場合**: `ls-remote --heads origin refs/heads/<b>` を実行します。終了コード ≠ 0 → `auth_failed`/`repo_not_found`/`git_failed`。ネットワーク障害を「ブランチなし」として扱うことはありません (R10)。
     - ブランチがある場合: `clone --depth 50 --branch <b>` (現行どおり)。完全な履歴の取得 (`--unshallow`) は、prune と、コミットが見つからない restore の場合のみ行います (R5)。
     - ブランチがない場合: `init` + `checkout -b <b>` + README コミット。
   - **`.git` がある場合**: `fetch origin +refs/heads/<b>:refs/remotes/origin/<b>` (明示的な refspec を使うため、ブランチが変更されても動作します。R10)。
     - (a) `origin/<b>` がローカルの `<b>` の祖先である場合 (失敗した push がコミットを残している): ローカルを維持し、今回の push で早送りとして送信します (R11)。
     - (b) それ以外で、`local^{tree} == origin^{tree}` の場合 (prune の push 後、`update-ref` の前にクラッシュした): 警告なしで `checkout -f -B <b> origin/<b>` を実行します。
     - (c) その他の分岐: 警告を追加してから `checkout -f -B <b> origin/<b>` を実行します。
3. **欠落ワールドのガード (R7)**。キャッシュを変更する前に行います:
   - `tracked` = `HEAD` 内のワールドディレクトリ (`worlds/*`、`servers/*/*`)、`source` = 上記のスキャン結果。
   - `tracked − source` が 1 つでもあれば → `paths` 付きの `missing_worlds` となり、何も変更しません (`allowMissing: true` の場合を除く)。`servers/<n>/` ディレクトリごと存在しないサーバーは意図的な削除とみなして除外します。`servers/` がない場合や `worlds/` が空の場合は引き続きブロックします。
   - 同意は CLI の `--allow-missing` と API ボディの `allowMissing` で指定します。スケジューラーと停止時の自動実行がこれを渡すことはありません。スケジューラーの失敗メッセージには対処方法 (`mcctl backup push --allow-missing`) を記載します。
   - ソースが空で `HEAD` も空の場合 → `empty_source`。
4. **ランタイムゲート (K3)**: `environment.isAvailable()` が false → `runtime_unavailable`。続いて `running = runtime.list({ running: true, strict: true })` を実行します。`docker ps` が失敗すると例外が投げられ → `runtime_unavailable`。`strict` を指定しない場合、D1 は失敗時に `[]` (「稼働中なし」) を返します。`worlds/` または `servers/` がシンボリックリンクの場合 → `unsupported_layout`。
5. **フラッシュとコピー**:
   - `save-off` を送信する**前に**、各サーバーをクリーンアップリストに追加します。
   - `save-off`、続いて `save-all flush` を、それぞれ `signal: AbortSignal.timeout(60_000)` 付きで送信します。終了コードが 0 以外、または中断された場合 → `flush_failed` となり、何もコピーしません。
   - コピー: `fs.rm` + `fs.cp(src, dst, { recursive: true, filter })`。`.locks` は決してコピーせず、シンボリックリンクがあれば → `unsupported_layout` となりコミットしません。`worlds/` は RCON を送る前にシンボリックリンクの有無をスキャンし、内部ワールドはコピーフィルターでチェックします。
   - **`finally`**: クリーンアップリスト内の各サーバーに、個別に `save-on` を送信します。push が成功した場合、失敗はサーバー名とともに `warnings` に記録されます。フラッシュ、コピー、またはその後の git の手順 (commit、push) が失敗した場合は、save-on の失敗をエラーメッセージに追記し、該当サーバーを `servers` に追加します。
6. **コミットと push**:
   - `add -A`。`diff --cached --quiet` が 0 で終了した場合 → `{ changed: false }` となり、これは成功です (#8)。
   - それ以外の場合は `commit -m <message>` (デフォルトは `Backup: YYYY-MM-DD HH:MM:SS`) を実行し、続いて強制なしで `push origin <b>:refs/heads/<b>` を実行します。
   - push に失敗してもローカルのコミットは保持され、次回実行時の手順 2 でリカバリー用の ref として保存されます。

`ponytail:` rm + cp はすべてのファイルを書き直すため、git は実行のたびにツリー全体を再ハッシュします。これは正しい動作ですが、非常に大きなワールドでは低速です。サイズ/mtime による省略 (`core.checkStat=minimal`) は、変更を見逃す可能性があるため採用しませんでした (S2)。

### B5. リストア

1. **前提条件**: ロック (`lockWaitMs: 0`)、`INCOMPLETE` スロットがないこと (`recovery_required`)、残っている `backups/.restore-*` ステージングディレクトリを削除してから `worktree prune` を実行、キャッシュがない場合 → B4 の手順 2 を実行 (設定が必要)。
2. **コミット**: `commit` は `^[0-9a-f]{4,40}$` に一致する必要があります。`fetch` を実行します。`rev-parse --verify <c>^{commit}` で完全な OID を取得し、以降のすべてのコマンドでこれを使用します。コミットが見つからず、キャッシュが shallow の場合は、`fetch --unshallow` を実行して再試行します。それ以外の場合は → `commit_not_found`。
3. **ランタイムゲート**: `isAvailable()` が false、または strict なリスト取得が失敗した場合 → `runtime_unavailable`。稼働中のサーバーが 1 つでもあれば → `servers_running`。ワールド → サーバーの対応関係は #670 まで信頼できないため、影響を受けるワールドを使うサーバーだけでなく、すべてのサーバーを確認します。
4. **ステージングと計画**。稼働中のデータには触れません:
   - `worktree add --detach backups/.restore-<ts> <oid>`。これによりコミットの正確なツリーが得られ (#3)、キャッシュの HEAD、インデックス、作業ツリーはそのまま維持されます。
   - 検証:
     - 復元可能なペイロードが少なくとも 1 つ必要です: 空でない `worlds/`、または `servers/<n>/<dir>/level.dat` → どちらもなければ `empty_source` (R8)。
     - ステージング内にシンボリックリンクがあれば → `unsupported_layout`。コミット内の `.locks` エントリは無視します。
     - サーバー n について、コミット内のメインワールドディレクトリ ≠ 現在の有効な `LEVEL` の場合 → `restore_conflict` (R8)。
     - `worlds/`、対象の `data/` ディレクトリ、`backups/` が異なるデバイス上にある場合 → `unsupported_layout`。コピーによるフォールバックはありません (S2)。
   - 対象:
     - `worlds/` (`.locks` を除くすべてのエントリ)。コミットに `worlds/` がある場合のみ対象です。内部ワールドのみの古いスナップショットでは、稼働中の `worlds/` はそのまま維持されます。
     - コミット内の各 `servers/<n>/` について: コミット内の各ディレクトリ名に対応する `data/<dir>` と、稼働中の `<LEVEL>{,_nether,_the_end}`。
     - コミットに含まれないサーバーには触れません。`servers/<n>/` が存在しない、またはパスがシンボリックリンクであるサーバーは `skipped` になります。
   - 最初のリネームの前に: `worlds/` と `servers/` がリンクでないことを確認し、稼働中のすべての対象と管理対象の親ディレクトリ (`worlds/`、`servers/<n>/`、`servers/<n>/data/`) を `lstat` でチェックします。リンク、または `backups/` と異なるデバイスの場合は → `unsupported_layout`。
5. 最初の移動の直前に**ランタイムゲートを再チェック**します (strict。K3、R1)。
6. **スワップ**:
   - スロット `backups/restore-previous/<ISO-ts>/` を作成します。最初の移動の前に、計画した対象の一覧をスロットの `INCOMPLETE` ファイルに一度だけ書き込みます。これが手動リカバリー用の記録になります。
   - 各対象について、(a) 稼働中 → スロットへ `rename` (存在する場合)、続いて (b) ステージング → 稼働中へ `rename` します。完了した手順はメモリ上に保持します。
   - `.locks` は決して移動しません。
7. **失敗時は、メモリ上の手順を逆順にロールバックします**:
   - 各 (b): 稼働中 → `slot/.new/…` へ移動します。新しいデータは削除せず、退避させます。
   - 各 (a): スロット → 稼働中へ移動します。
   - 完全にロールバックできた場合 → スロット全体を削除し (スロットには退避したコミットのコピーしか含まれず、それは git に残っています)、元のエラーを返します。したがって、ロールバックされたスロットがローテーションの対象として数えられることはありません。部分的なロールバックの場合 → `INCOMPLETE` を残し、スロットのパス付きで `io_failed` を返します。以降の push や restore はすべて、人が `INCOMPLETE` 内の対象一覧に従ってリカバリーするまで `recovery_required` を返します (ドキュメントに記載。S3 には `--recover` コマンドはありません)。
8. **成功時**: `INCOMPLETE` を削除してからローテーションします。完了済みのスロットは新しいものから 3 つを保持し、それより古い完了済みスロットは削除します。`INCOMPLETE` スロットは決して削除せず、スワップが成功するまでは何も削除しません (K2)。
9. **`finally`**: `worktree remove --force` を実行してからロックを解放します。クリーンアップのエラーが主エラーを隠すことはありません。クリーンアップのエラーは主エラーのメッセージに追記され、コードとスロットのパスは維持されます (`withCleanup`)。

ポートがプロンプトを表示することはありません (#4)。`mcctl backup restore <commit>` は `--force` がない限り確認を求め、対話型の `BackupUseCase.restore()` は変更しません。旧来の `worlds.bak.<ts>` ディレクトリはそのまま残し、削除方法はドキュメントで説明します (B-Q5)。

**既知の制限 (R1、B-Q7)**: mc-router のオートスケール、または CLI や API からの起動により、手順 5 から最後のリネームまでの間にサーバーが起動する可能性があります。S3 では mc-router を停止したり、起動経路をロックしたりはしません。ドキュメントには「リストアの前に mc-router を停止するか、オートスケールを無効にしてください」と記載しています。

### B6. 履歴、ステータス、差分、接続テスト

- `history`: `git log -n <limit> --format=%H%x00%aI%x00%an%x00%s%x1e`。メッセージ内の `|` と `"` も安全に扱えます。完全なハッシュを返します。API ルートは 7 文字の `hash` フィールドを維持します (#12)。
- `status`: env コーデックと `git log -1 --format=%H%x00%aI`。`configured` は終了コードではなくキーから判定します (#13)。`.env` が読み取れない場合や git エラーの場合は、`configured: false` ではなく `{ ok: false }` になります (S5)。
- `diff`: **移植しません。これは明示的なスコープ変更です (S4)。** ユーザー向けの入口がありません: `mcctl backup` には `init|status|push|history|restore` しかなく (`cli/src/index.ts` の `diff` は `config-snapshot diff` です)、API とコンソールには diff のルートがなく、ドキュメントにも記載がありません。リポジトリの `mcctl.sh`/`backup.sh` を直接実行した場合にのみ利用できます。
- `testConnection` (#10): B3 の環境変数で `ls-remote --heads <remoteBase><repo>.git` を実行します。終了コード 0 → ok。stderr が `Repository not found`/`404` → `repo_not_found`、`Authentication failed`/`401`/`403` → `auth_failed`。

### B7. 保持期間による履歴の書き換え (#9)

`prune(policy)` は `truncateHistory`/`applyRetentionPolicy` を置き換えます。スケジューラーは push の後にこれを実行します。prune の失敗は監査ログに記録され (lease の競合は別途記録)、実行全体を失敗にはしません。

1. **前提条件**: ロックと設定。リモートを正規化し、`fetch` (B4 の refspec) のみを行い、checkout はしません。手を加えていないローカルの `<b>` ≠ `origin/<b>` の場合は、警告を出してスキップし、ref には一切触れません (次回の push で整合します。B4 の手順 2)。キャッシュがない場合のみ、B4 の手順 2 をすべて実行します。
2. **完全な履歴**: `rev-parse --is-shallow-repository` が true なら `fetch --unshallow` を実行します。それが失敗した場合 → prune しません (R5)。`oldTip = origin/<b>` を固定します。
3. **保持セット**: `rev-list --first-parent oldTip` をチェーン順にたどります。
   - **先端は常に保持します** (R6、K5)。
   - それより古いコミットは、最新の `maxCount` 件以内であり、かつ別条件として author の日付が `now − maxAgeDays × 86 400 000 ms` 以上である場合に保持します。これにより、`--reverse -1` が最新のコミットを返してしまう問題が修正されます。
   - 削除対象がない場合 → `{ removed: 0 }`。
4. **再構築** を元のチェーン順で行います: `commit-tree <c>^{tree} [-p <prev>] -m <full message>`。環境変数には元の author/committer の名前、メールアドレス、`%aI`/`%cI` の日付を設定します。push 前の不変条件: `newTip^{tree} == oldTip^{tree}` (R6)。ref、インデックス、作業ツリーは変更しません。
5. **公開**:
   - `push --force-with-lease=refs/heads/<b>:<oldTip> origin <newTip>:refs/heads/<b>`.
   - 成功時: `update-ref refs/heads/<b> <newTip> <oldTip>` を実行してから、状態ファイルを削除します。ツリーが同一であるため、インデックスは有効なままです。
6. **結果が不確定な場合 (R12)**: push のエラーやタイムアウトが発生したら、`ls-remote origin refs/heads/<b>` を実行します。
   - `= newTip` → `update-ref` を実行し、成功とします。
   - `= oldTip` → 失敗。何も変更されていません。
   - それ以外 → `lease_conflict`。
   - リモートは常に完全な旧履歴または新履歴のいずれかであり、中途半端な状態にはなりません。補償のための強制 push は行いません。push と `update-ref` の間のクラッシュは、次回の push で解消されます (B4 の手順 2、ケース b: ツリーが同一)。

### B8. バグ → 設計 → 検証テスト

「repo」は、実際の git、ローカルの bare リモート (`remoteBase = file://…`)、一時的な `<root>` を使うことを意味します。テストは 5 つのバンドルにまとめています (Codex): **R** リストアの障害注入、**L** 実プロセスによるロック、**H** 実際の git 履歴、**U** 不確定なリモートの結果、**I** 統合と移行。

| # | バグ | 修正箇所 | 検証テスト (最初に失敗させる) |
|---|-----|----------|--------------------------|
| 1 | フラッシュせずにコピー | B4.4–5 | フェイクのランタイム/コンソール: `save-off`×n → `flush`×n → コピー → `save-on`×n。フラッシュが中断された場合 (子プロセスが終了) やコピーが例外を投げた場合でも `save-on` が送信される。`isAvailable()` が false → `runtime_unavailable`、コピーなし |
| 2 | 稼働中のサーバーに対してリストア、`.locks` の消失 | B5.3、B5.5、B5.6 | repo: 稼働中 → 拒否。最初のチェック後に起動したサーバーは再チェックで検出される。`.locks` がバイト単位で同一。コミット内の `.locks` は無視される |
| 3 | 異なるコミットが混在するリストア | B5.4 | repo: A {x}、B {x, y}。A をリストア → `y` は存在せず、`x` = A のバイト列 |
| 4 | リストアが stdin を待つ | B5、B3 | すべての git 環境変数に `GIT_TERMINAL_PROMPT=0` がある。API のリストアが完了する |
| 5 | ロックがない | B2 | **L**: 2 つの子プロセスのうち一方が保持 → `locked`。終了した pid → 引き継ぎ。`EPERM`、別のホスト、生存中の pid で古い `startedAt` → `locked`。1 つの古いロックに 2 つの競合プロセス (バリア) → ちょうど 1 つが勝つ。待機後に成功 |
| 6 | 内部ワールドが欠落 | B4 のレイアウト、B5.4 | repo: `servers/a/data/w` + `w_nether` がバックアップおよびリストアされる。内部ワールドのみのコミットをリストアできる。`worlds/` のみの古いコミットではそれらに触れない。LEVEL の変更 → `restore_conflict`。シンボリックリンクの `data` → `skipped` |
| 7 | npm install: 同期なしでコミット | B1 | **I**: `scripts/` のないルート → push でワールドの内容がコミットされる。API とスケジューラーが `backup.sh` スクリプトを探さない |
| 8 | 「変更なし」= 失敗 | B4.6 | repo: 2 回目の push → `changed: false`。ルートは 200。スケジューラーは成功。変更なしの push 後の prune が動作する |
| 9 | 安全でない保持期間の書き換え | B7 | **H**: 60 件以上のコミットを shallow でクローン (shallow であることを検証)、期間のみ、件数 > 50、組み合わせ → 保持されたツリーが一致する。author の日付が古い先端が保持される。ツリーの不変条件が成り立つ。**U**: lease の競合、フックによる拒否、リモート適用後のタイムアウト → 新しい状態に収束する。`update-ref` 前のクラッシュ → 次回実行で修正される |
| 10 | 接続テストの失敗、argv 内のトークン | B6、B3 | `PATH` 上のフェイク `git` が argv/env を記録: argv にトークンがない、ヘッダーは env にある、継承された `GIT_DIR`/`GIT_CONFIG_*` が除去される、プロキシ変数は保持される。終了コード/stderr のマッピング。`BackupUseCase` の init が成功する |
| 11 | `backup.sh` の URL 内のトークン | B3 | 実際の git をラップする `PATH` ラッパーで clone/fetch/push を実行: どの argv にもトークンがない。`.git/config` にトークンがなく、古い `extraHeader` の影響がなく、`pushurl` もない |
| 12 | 履歴が常に空 | B6 | repo: `\|` と `"` を含むメッセージ → 正確なエントリが新しい順に返る。`BackupUseCase` がそれらをマッピングする (PR2) |
| 13 | ステータスラベル/`configured` | B6 | キーのない `.env` → `configured: false`、キーあり → 実際の値、読み取れない `.env` → `{ ok: false }` |

バンドル **R** はレビューで挙がったケースもカバーします。N 番目のリネームが失敗 → 元のバイト列を復元可能、部分的なロールバック → `INCOMPLETE` が次の push と restore をブロック、ローテーションは 3 スロットを保持、push R7（ワールドが 1 つ欠けている → `missing_worlds`、リモートは変更なし）、削除された `servers/<n>/` は `missing_worlds` ではない、R11（push の失敗 → 次の push で保持済みのコミットを fast-forward として送信）、`update-ref` 前のクラッシュ → ケース (b)。

### B9. テスト計画と PR の分割

- 動作は実際の git と bare リモートでテストします。偽の `git` を `PATH` に置くのは、argv と環境変数を観測する必要がある箇所に限ります。まず維持する動作を特性テストで固定します: キャッシュパス、デフォルトブランチ、README の初期化、メッセージ形式、ID 情報、`.locks` の除外。
- **PR1 (core)**: ポート、アダプター、ヘルパー、`IServerConsolePort` の signal オプション（Docker アダプターを含む）、バンドル L/H/U/R、B8 のアダプター行。追加のみで、呼び出し側の変更はありません。
- **PR2 (cli + backend)**:
  - 拡張した `BackupUseCase`、CLI の `Container`、`mcctl backup push --auto` を 10 分の待機付きで非対話型にします（現在 `--auto` は無視されています）、`--allow-missing`、restore の確認。
  - API ルート（コード → 400/404/409/500、7 文字のハッシュは維持）とスケジューラー。
  - `mcctl.sh`: `ShellAdapter` がこの 2 つの変数（`process.execPath`、`process.argv[1]`）をエクスポートした場合、停止時の自動バックアップと `cmd_backup` の両方が `"${MCCTL_NODE:-node}" "$MCCTL_CLI" backup …` を呼び出します。それ以外の場合は `PATH` 上の `mcctl`、それもなければ警告を出します。PR2 以降、`mcctl.sh` からロックなしの `backup.sh` 書き込み処理に到達することはありません (S3)。
- **PR3**: `backup.sh` と未使用の CLI `lib/shell.ts backup()` を削除します。非推奨の `ShellAdapter.backup*` は明確な失敗を返します。`env-file.ts` のコメントと EN/KO ドキュメント（restore の前提条件、ロックの手動削除、`INCOMPLETE` スロットからの手動復旧）を修正します。`test:scripts` と `verify:package` が成功すること。**PR2 と PR3 は同じリリースで出荷します。**

### B10. 決定事項と未解決の課題

| | 決定 (2026-10-23) |
|---|---|
| B-Q1 | ポリシーはアダプター内に置き、ポートは 1 つ (S1) |
| B-Q2 | `IWorldBackupPort \| IShellPort` に拡張し、#736 で絞り込む (K1) |
| B-Q3 | git ≥ 2.31 |
| B-Q4 | `diff` は移植しない。明示的なスコープ変更で、エントリーポイントなし (S4) |
| B-Q5 | `worlds.bak.*` は保持し、削除方法をドキュメント化 |
| B-Q6 | フラッシュが 1 つでも失敗したら push を失敗とする |
| B-Q7 | ドキュメント + `isAvailable` + 入れ替え前の再チェック。競合状態は既知の制限 |
| B-Q8 | クラッシュ後に `save-off` のまま残る問題: 許容し、ドキュメント化する |
| B-Q9 | API/コンソールからの停止では自動バックアップしない。#734 で対応 |

採用しなかったもの: RCON に対する `Promise.race`（`AbortSignal` なら子プロセスを実際に終了できるため、R9）、`core.checkStat=minimal`（変更を見逃す可能性がある）と `verbatimSymlinks`（シンボリックリンクは拒否されるため）、prune 後の `reflog expire`（ローカルディスクは受け入れ基準ではなく、自動 gc が処理するため）、mc-router の停止や起動経路のロック（S3 の範囲外、R1）。

再レビューで確定した事項: オプション名は CLI が `--allow-missing`、API が `allowMissing`。S3 では `INCOMPLETE` からの復旧は手動。2 つの既知の制限（restore 中の自動起動、3 つのロック競合者）は許容します。

## スクリプト削除 S5: `mcctl.sh` (#734)

`mcctl.sh` は削除されました。新しいポートはなく、既存のポートにオプションのパラメーターが 1 つ追加されています。

| 経路 | 変更前 | 変更後 |
|------|--------|-------|
| CLI `start`/`stop <server>` | `ShellExecutor.mcctl` → `mcctl.sh` | `ServerName` を指定した `IContainerRuntimePort.start`/`stop`（`commands/lifecycle.ts`）。終了コードは維持: 2 = すでに起動中 (start) / 起動していない (stop)、1 = `servers/<name>/docker-compose.yml` がない、またはランタイムに問い合わせできない（`not_found` は `list({ strict: true })` で確認し、`check_docker` を置き換え） |
| CLI `console <server>` | `docker exec -i mc-<name> rcon-cli` | `mcctl rcon` セッション: `getStatus` + `IServerConsolePort.getEndpoint` + TCP 経由の `rcon-client`（[#715 との整合](#alignment-with-715-script-removal) の `mcctl.sh` 行）。各行は順番に実行され、EOF を受けると最後の応答後に閉じます。クライアントの `end` でセッションが終了し (0)、`error` では 1 で終了します |
| 停止時の自動バックアップ | `mcctl.sh stop` → `mcctl backup push --auto` | `autoBackupOnStop(backup, server)`（共通）: `status()` → `configured && autoOnStop` → `push({ lockWaitMs: 600000 })`。`allowMissing` は使わず、reject することもありません。CLI の `stop <server>` はこれを待機します（失敗時は警告、終了コード 0）。API の停止ルートはバックグラウンドで実行して結果をログに記録し、`onClose` フックが実行中のものを待機します（最大 `AUTO_BACKUP_CLOSE_WAIT_MS`、2 分。90 秒経過すると `push` の `signal` で中断し、アダプターは次の save-off またはファイルのコピーの前に停止して `save-on` を送信し、`aborted` で失敗します。生成される PM2 設定では mcctl-api に `kill_timeout` として `API_PM2_KILL_TIMEOUT_MS`、130 秒を設定します）。これにより、アダプターによる `save-on` の復旧がシャットダウンで中断されません（B-Q9 はクローズ）。起動、再起動、`stop --all`、サーバー削除 (S7) ではバックアップしません |
| `createWorld` の SEED | `IShellPort.setServerConfig` → `mcctl.sh config` | `IWorldAssignmentPort.assign(world, server, { seed })`: `LEVEL` と合わせて 1 回で書き込みます（#675 以降は ServerSpec 経由、ADR-0003 §6）。`LEVEL` が変わらない場合でも `SEED` は書き込まれます。`WorldManagementUseCase` の `shell` パラメーターは未使用です (`@deprecated`) |
| 停止確認 | `checkServerStopped` は `not_found` を通過させていた | `not_found` は `list({ strict: true })` が成功した場合にのみ通過するため、到達できないランタイムは `undetermined` となります（フェイルクローズ） |
| 削除前の停止 | `IShellPort.stopServer` | `DeleteServerUseCase(..., runtime?)`: 指定されていれば `runtime.stop`（CLI）、その後 `delete-server.sh`。#735 以降は個別の停止はなく、`deprovision` が `runtime.remove` でコンテナを停止・削除します（[S7](#script-removal-s7-delete-serversh-735)） |
| API | `lib/world-use-case.ts` 内の `new ShellAdapter({ paths })` | なし: API はワールド操作のために `<root>/scripts` を解決しなくなりました |

`IShellPort`/`ShellAdapter` の `startServer`、`stopServer`、`serverStatus`、`setServerConfig`、`logs`、`console`、`status` は v2 のシグネチャを維持し、スクリプトを実行せずに `mcctl.sh was removed (#734); use …` を返します（#736 で削除）。API の停止ルートは、#875 で未解決の課題 2 が解決されるまで `executeServerAction`（`docker compose stop`）を維持していました。

## スクリプト削除 S7: `delete-server.sh` (#735) {#script-removal-s7-delete-serversh-735}

`mcctl delete` と `DELETE /api/servers/:name` は TypeScript で削除を行います。新しいポートはなく、既存の 3 つのポートにメソッドが追加されます（いずれも v2.33.0 では出荷されていないため、破壊的変更ではありません）。

| ステップ | `delete-server.sh` | TypeScript (`DeleteServerUseCase.deprovision(name, { deleteWorld })`) |
|------|--------------------|------------------------------------------------------------------------|
| ワールドの計画 | 最初に `plan_worlds`、`worlds_outside_server` | `specRepo.delete(name, { deleteWorld, dryRun: true })`: 同じルール（下記参照）。安全でない計画は、コンテナに触れる前に reject されます |
| コンテナの停止と削除 | `docker ps -a`、`compose stop` + `compose rm -f`、または `docker rm -f` | `IContainerRuntimePort.remove(name)`。失敗すると "Nothing was deleted" で reject されます |
| 再計画（停止中にサーバーが書き込む可能性があるため）、include エントリーの削除、ワールドの移動、`servers/<n>` の削除 | ステップ 2 と 4、移動の前に include | `specRepo.delete(name, { deleteWorld })`: 計画し、`servers/.compose.yml.lock` のロック（#675 `acquireFileLock`）下で include エントリーを削除し、移動し（`rename`。`EXDEV` の場合は `mv` と同様に、非再帰の `mkdir` で `worlds/<w>` を確保し、コピーしてから元を削除）、その後 `servers/<n>` を削除します。削除処理が扱うのは mcctl が書き込むエントリーのみです。サーバーのエントリー（`servers/<n>/` 内のパス。`./alpha/x` は正規化されますが、`alphabet/x` は対象外）は、`<n>/docker-compose.yml` という 1 つの文字列でなければなりません。サーバーに対する手書きのエントリー（ロング形式、パスグループ、別ファイル、カスタム compose ファイル、2 回記載されたエントリー）は、ドライランを含め、削除ロックの直後、コンテナに触れる前に `conflict` で拒否されます。他のサーバーのエントリーは変更されません。スクリプトと同様にエントリーを最初に削除します。`mcctl start` と `POST /api/servers/:name/start` は削除キューを経由しないため、ワールドのコピー中に `docker compose up -d mc-<n>` がサーバーを再作成してはならないからです。移動と `rm` はロックの外で行うため、長いコピーによって他の書き込み処理が `locked` で失敗することはありません。移動に失敗した場合は再びロックを取得してエントリーを元に戻します（ファイルが変更されていなければ置き換えたテキストを、そうでなければ同名のエントリーがない限り文字列エントリーを追加。`servers/<n>/docker-compose.yml` がなければスキップ）。これも失敗した場合、エラーに手動での戻し方が追記されます。削除処理全体は、ドライランを含め `servers/.<n>.delete.lock`（`acquireFileLock`、待機なし）を保持するため、任意のプロセス（CLI または API）からの同じサーバーの 2 回目の削除は `locked` で失敗します。失敗時には、コンテナはすでに削除済みであることと、どのワールドがすでに移動済みかが示されます。`rm` で削除できないファイルは `sudo rm -rf` のヒント付きの警告となります（削除は成功し、ホスト名のステップも実行されます） |
| ホスト名 | ステップ 3、ディレクトリの前 | ファイルの後に `IHostnameRegistrarPort.unregister('<name>.local')`、ベストエフォート（スキップは警告） |
| compose プロジェクトの検証 | include 編集後に `docker compose config`、失敗時はバックアップを復元 | 廃止: include の編集は 1 つのキーの YAML 編集（`removeIncludeEntry`）であり、ファイルの妥当性は保たれます |

- **ワールドの計画**（`infrastructure/adapters/server-spec/serverWorldPlan.ts`、#652）: `data/<LEVEL>`、`_nether`、`_the_end`（シンボリックリンクではない実フォルダー）は `worlds/` に移動します。何も変更せずに拒否されるケース: `worlds/<w>` が存在する (`conflict`)、`data/<LEVEL>` のないディメンションフォルダー、シンボリックリンクである `servers/<n>` または `data/`、サーバー内のその他のワールドフォルダー（`level.dat`、`level.dat_old`、`region/`、`*.mca`）、ターゲットがサーバー内にあるシンボリックリンク（いずれも `undetermined`）。`deleteWorld` はこれらを上書きします。`worlds/` がサーバー内に解決される場合は、`deleteWorld` でも拒否されます。**`LEVEL` は ADR-0002 のスナップショットリーダーで読み取ります**（Compose のセマンティクス: クォート、インラインコメント、最後の定義）。スクリプトの「プレーンな `LEVEL=` 行が 1 つ」というルールではありません。リーダーが判定できないサーバー（無効または変数展開を含む `LEVEL`、サポートされていない `--universe`）は、`deleteWorld` がない限り中止されます。ワールドフォルダーのスキャンにより、`LEVEL` を誤読してもデータは失われません。もう一方のワールドが検出され、削除が停止します。
- **割り当ての解除**: 呼び出すものはありません。割り当てはサーバーの `LEVEL`（ADR-0002 R3、R5）であるため、`servers/<n>/config.env` とともに消えます。`IWorldAssignmentPort.release`（`<server>` にフォールバック）は残るサーバー向けです。
- **削除前のバックアップはありません。** `remove` は停止時の自動バックアップ (S5) なしでコンテナを停止するため、削除処理は `BACKUP_AUTO_ON_STOP` を実行しません。ワールドは `worlds/` に保持され (#652)、`--delete-world` はそれを破棄する明示的な指定です。
- **`unregister` のコマンド形式**（README の sudoers、#751）: `sudo -n sed -i '/^[^#]*[[:space:]]<host>\([[:space:]]\|#\|$\)/d' /etc/avahi/hosts`、続いて `sudo -n systemctl restart avahi-daemon`。シェルを介さない argv で実行します。`<host>` は検証済みのホスト名で、`[ ] \ . * ^ $ /` をエスケープしたものです（削除された `avahi_remove_host` の式）。パスワード（CLI の `--sudo-password` / `MCCTL_SUDO_PASSWORD` / プロンプト、API のリクエストボディの `sudoPassword`）は、まず標準入力で `sudo -S -p '' -v` に渡され、`sed` や環境変数に渡されることはありません (#682)。空のパスワードはパスワードなしとして扱います。hosts ファイルがない場合や完全一致するエントリーがない場合は `unchanged` です。
- **API**: `DELETE /api/servers/:name` は省略可能な JSON ボディ `{ "sudoPassword": "..." }` を受け付けます（create と同様に書き込み専用。URL はログに記録されるため、クエリパラメーターにはしていません）。#735 より前は、ルートがこれを渡さずにスクリプトを実行していたため、sudo にパスワードが不要な場合を除き avahi のエントリーが残っていました。ホスト名が削除されなかった場合、200 のボディにオプションの `warning` が追加されます。`force` は何も変更しなくなりました（`remove` がコンテナを停止するため）。create/delete キュー (#656) は変更ありません。
- **非推奨**（#736 で削除）: `IShellPort.deleteServer`、`ShellAdapter.deleteServer`（"delete-server.sh was removed in #735; …" で reject し、何も実行しません）。`runtime?` なしの `DeleteServerUseCase` (#734) と、その新しい省略可能な末尾パラメーター `deprovision?`（`{ specRepo, hostnames? }`）は同じメッセージで reject します。
- **削除されたスクリプトとテスト**: `delete-server.sh`、`delete-server.bats`、`sudo-password.bats`（そのケースは avahi アダプターの vitest テストに移行）、`tests/fake-bin/docker`、および `delete-server.sh`、`mcctl.sh` (S5) またはそれらのテストのみが使用していた `lib/common.sh` と `tests/helpers.bash` のすべてのヘルパー。`lib/common.sh` には `naming-rules.bats` がテストする命名バリデーターが残ります。`platform/scripts/` の最上位には `*.sh` が残っていません。
