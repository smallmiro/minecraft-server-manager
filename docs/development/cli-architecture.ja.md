# CLI アーキテクチャ

このドキュメントでは、`@minecraft-docker/mcctl` CLI の構成と拡張方法について説明します。CLI は **Clean Architecture** のレイヤー構成による **Hexagonal Architecture**（Ports & Adapters）に従っていますが、ドメインモデル、ポート、ユースケース、およびほとんどのアダプターは CLI パッケージではなく共有パッケージにあります。

オプションの Kubernetes ランタイムとリモート管理の境界については、[ADR-0004](adr/0004-kubernetes-runtime.md) を参照してください。

## パッケージ構成

ここで重要なパッケージは 3 つです。

| パッケージ | パス | 内容 |
|---------|------|----------|
| `@minecraft-docker/mcctl` | `platform/services/cli/` | エントリーポイント、コマンドハンドラー、DI コンテナー、CLI 専用アダプター |
| `@minecraft-docker/shared` | `platform/services/shared/` | ドメイン、ポート、ユースケース、ほとんどのアダプター。CLI **と** `mcctl-api` で使用 |
| `@minecraft-docker/mod-source-modrinth` | `platform/services/mod-source-modrinth/` | `IModSourcePort` の Modrinth 実装 |

### CLI（`platform/services/cli/src/`）

| パス | 役割 |
|------|------|
| `index.ts` | エントリーポイント。独自の `parseArgs()` と 1 つの大きな `switch (command)` |
| `commands/` | コマンドハンドラー（`create.ts`、`world.ts`、`mod.ts`、...）。サブディレクトリ `config-snapshot/` と `console/` にはグループ化されたコマンドを格納 |
| `lib/` | ヘルパー: `shell.ts`（`ShellExecutor` を再エクスポート）、`rcon.ts`、`console-db.ts`、`pm2-utils.ts`、`prompts/` |
| `infrastructure/adapters/` | CLI 専用アダプター: `ClackPromptAdapter`、`OpsJsonAdapter`、`Pm2ServiceManagerAdapter` |
| `infrastructure/ShellExecutor.ts` | Compose プロジェクトの操作（pull、up/down、全体の start/stop、router）と `config.env` へのアクセスのみ。ランタイムポートではありません（ADR-0001、15 行目） |
| `infrastructure/di/container.ts` | 依存性注入コンテナー |
| `domain/index.ts`、`application/index.ts` | `@minecraft-docker/shared` を再エクスポートするのみ |

### Shared（`platform/services/shared/src/`）

| パス | 役割 |
|------|------|
| `domain/value-objects/`、`domain/entities/`、`domain/mod/` | ドメインモデル |
| `application/ports/inbound/` | ユースケースのインターフェース（`ICreateServerUseCase`、`IConfigSnapshotUseCase`、...） |
| `application/ports/outbound/` | インフラストラクチャのインターフェース（`IContainerRuntimePort`、`IServerConsolePort`、`IWorldBackupPort`、`IWorldAssignmentPort`、`IServerSpecRepository`、`IServerRepository`、`IPromptPort`、`IDocProvider`、`IModSourcePort`、...） |
| `application/use-cases/` | ユースケースの実装 |
| `infrastructure/adapters/` | `DockerComposeRuntimeAdapter`, `GitWorldBackupAdapter`, `ConfigEnvWorldAssignmentAdapter`, `AvahiHostnameRegistrarAdapter`, `ServerRepository`, `WorldRepository`, `DocsAdapter`, `ApiPromptAdapter`, `Sqlite*Repository`, `RconCliAdapter`, ... |
| `infrastructure/config/`, `infrastructure/factories/` | `Pm2EcosystemConfig`, `ModSourceFactory` |
| `docker/`、`prerequisite/`、`types/`、`utils/` | Docker ヘルパー、前提条件チェック、共有の型とユーティリティ |

## アーキテクチャ図

```mermaid
flowchart TB
    subgraph CLI["cli package"]
        IDX["index.ts<br/>parseArgs + switch"] --> CMD["commands/*.ts"]
        CMD --> DI["Container<br/>getContainer()"]
        CMD -.compose commands.-> SH["infrastructure/ShellExecutor.ts<br/>(compose project only)"]
        CLIAD["ClackPromptAdapter<br/>OpsJsonAdapter<br/>Pm2ServiceManagerAdapter"]
    end
    subgraph SHARED["shared package"]
        UC["Use cases<br/>(application/use-cases)"] --> PORTS["Ports<br/>(inbound / outbound)"]
        ADP["Adapters<br/>DockerComposeRuntimeAdapter,<br/>GitWorldBackupAdapter, ServerRepository,<br/>Sqlite*, ..."] -.implements.-> PORTS
        UC --> DOM["Domain<br/>entities, value objects"]
    end
    API["mcctl-api"] --> UC
    DI --> UC
    DI --> ADP
    DI --> CLIAD
```

## 2 種類のコマンド

コードを読む際や追加する際は、両方のスタイルに注意してください。

- **ユースケースコマンド**はビジネスロジックを含みます。ハンドラーはコンテナーを取得し、`shared` のユースケースを呼び出し、結果を整形します。例: `create`、`delete`、`config-snapshot`、`backup-schedule`、`world`、`mod`。
- **シンコマンド**は処理をそのまま受け渡します。ランタイムポートを呼び出す（`start`、`stop`、`logs`）、`IServerConsolePort.getEndpoint` から TCP RCON セッションを開く（`rcon`、`console <server>`）、`ShellExecutor` 経由で docker compose を実行する（`up`、`down`、`--all`、`router`。Compose プロジェクトのみ）、または `docker exec <container> rcon-cli` 経由で RCON を実行する（`lib/rcon.ts`、`exec`）のいずれかです。`console init/service/user/api/remove` サブコマンドは別扱いです。後述を参照してください。

新しいビジネスロジックは `commands/` 配下のファイルではなく、共有のユースケースに置きます。コマンドファイルは、オプションの解析、ユースケースの呼び出し、出力の表示のみを行うべきです。

## ドメイン層

`platform/services/shared/src/domain/` にあります。

**値オブジェクト**（イミュータブルで、静的な `create()` で検証されます）:

| クラス | ルール |
|-------|------|
| `ServerName` | 2～32 文字、小文字、先頭は英字、ハイフンは使用可能ですが連続は不可。`value` を公開し、コンテナー名とホスト名は `containerNameOf` / `serverHostnameOf` から取得します |
| `ServerType` | `ServerTypeEnum` をラップ: PAPER, VANILLA, FORGE, NEOFORGE, FABRIC, SPIGOT, BUKKIT, PURPUR, QUILT, LEAF, FOLIA, PUFFERFISH, MODRINTH, AUTO_CURSEFORGE |
| `McVersion` | Minecraft のバージョン |
| `Memory` | `4G` や `2048M` などの JVM メモリ |
| `WorldOptions`、`ModpackOptions` | ワールドと Modpack の設定 |

その他の値オブジェクトは、cron 式、スナップショットの差分、ロール、プレイヤーデータなどを扱います。`domain/value-objects/` を参照してください。

**エンティティ**には `Server`、`World`、`ConfigSnapshot`、`BackupSchedule`、`Player`、`PlayerSession`、`User`、`AuditLog` があります。`domain/entities/` を参照してください。

## ポートとユースケース

**インバウンドポート**（`application/ports/inbound/`）はユースケースのインターフェースです。古い対話型のユースケースは、2 つのエントリーポイントを公開しています。

| インターフェース | メソッド |
|-----------|---------|
| `ICreateServerUseCase` | `execute()`（プロンプトあり） / `executeWithConfig(config)` |
| `IDeleteServerUseCase` | `execute()`（プロンプトあり） / `executeWithName(name, { force, yes, deleteWorld })` |

新しいユースケース（設定スナップショット、バックアップスケジュール、プレイヤー管理、...）は単純な CRUD 形式のメソッドを持ち、対話モードはありません。

```typescript
// shared/src/application/ports/inbound/IConfigSnapshotUseCase.ts
export interface IConfigSnapshotUseCase {
  create(serverName: string, description?: string, scheduleId?: string): Promise<ConfigSnapshot>;
  list(serverName?: string, limit?: number, offset?: number): Promise<ConfigSnapshot[]>;
  findById(id: string): Promise<ConfigSnapshot | null>;
  diff(snapshotId1: string, snapshotId2: string): Promise<SnapshotDiff>;
  restore(snapshotId: string, force?: boolean): Promise<void>;
  count(serverName?: string): Promise<number>;
  delete(id: string): Promise<void>;
}
```

**アウトバウンドポート**（`application/ports/outbound/`）には、`IPromptPort`、`IContainerRuntimePort`、`IServerConsolePort`、`IWorldBackupPort`、`IWorldAssignmentPort`、`IServerSpecRepository`、`IServerRepository`、`IWorldRepository`、`IDocProvider`、`IAuditLogPort`、`IRconPort`、`IModSourcePort`、`IServiceManagerPort`、およびスナップショット/バックアップのリポジトリがあります。`IPromptPort` と `IDocProvider` はアウトバウンドポートである点に注意してください。

## コンテナーランタイムポート

Minecraft サーバーのコンテナーを起動、停止、検査、再作成する処理はすべて `IContainerRuntimePort`（`shared/src/application/ports/outbound/`）を経由します。アダプター以外のコードが `docker` を直接呼び出すことはありません。決定記録は [ADR-0001](adr/0001-container-runtime-ports.md) です。

- **アダプター。** `DockerComposeRuntimeAdapter`（`shared/src/infrastructure/adapters/`）が `docker` と `docker compose` を使って実装しています。2 つ目のランタイムには 2 つ目のアダプターが必要ですが、コマンドとルートは変更されません。
- **名前。** メソッドは `ServerName` を受け取り、アダプターがそれをワークロード（`mc-<name>`）に対応付けます。単なる文字列はワークロード名そのものです（`mc-router`、`playit-agent`）。
- **2 種類のクエリ。** 同期クエリ（`getStatus`、`list`、...）は CLI 用で、Docker に問い合わせできない場合は `not_found` または `[]` を返します。mcctl-api のリクエスト処理では非同期クエリ（`getStatusAsync`、`listAsync`、`listStates`、...）を使用します。これらはイベントループをブロックせず、タイムアウト（`RUNTIME_QUERY_TIMEOUT_MS`、10 秒）後に強制終了されます。
- **フェイルクローズ。** ランタイムに問い合わせできない場合（応答がない、クエリが失敗する、またはタイムアウトする場合）、`getStatusAsync`、`listStates`、および `strict: true` を指定した `list`/`listAsync` は、「存在しない」を返す代わりに `RuntimeUnavailableError`（タイムアウトはサブクラスの `RuntimeQueryTimeoutError`）で reject します。ワールドのリセット、スナップショットの復元、`mcctl migrate`、`mcctl down` など状態を変更する呼び出し元は、これを受けて停止します。mcctl-api は `Retry-After: 5` を付けて `503` を返します（`sendRuntimeUnavailable`、およびエラーを外に送出するルート向けのエラーハンドラー）。「判別できない」を「停止中」として報告してはいけません。
- **ラベルによる検出。** サーバーコンテナーは名前ではなくラベル `io.mcctl.role=server` と `io.mcctl.server=<name>` によって検出されます（ルーターは `io.mcctl.role=router`、playit-agent は `playit`）。ラベル導入前に作成されたコンテナーは、名前とサービスが `mc-` で始まり、かつ `mc-router` ではない場合に、Compose プロジェクト（シェルの `COMPOSE_PROJECT_NAME`、なければルートの `.env` 内の値、それもなければルートディレクトリ名。Compose ファイルの `name:` キーは読み取られません）を通じて検出されます。`mcctl upgrade` は既存のサーバーにラベルを追加し、ラベルはコンテナーの再作成時に適用されます。
- **再作成。** `recreate()` は、変更したラベル（`mc-router.host` のホスト名）が適用されるよう、保存された Compose 定義からコンテナーを再構築します。実行中だったサーバーは再び実行され、それ以外は起動せずに作成されます（`POST /api/servers/:name/hostnames/apply`）。
- **コントラクトテスト。** `@minecraft-docker/shared/testing` の `runtimeContract(label, makeRuntime)` は、ポートの振る舞いをテストとして表したものです。対象はステータスとタイムアウト、フェイルクローズのクエリ、ラベルによる検出、`recreate()` です。`FakeContainerRuntime` と `DockerComposeRuntimeAdapter` に対して実行され（`shared/tests/runtime-contract.test.ts`）、新しいアダプターも同じテストスイートに合格する必要があります。ユニットテストがホストの Docker に到達することはありません。各パッケージの vitest セットアップが、コンテナーを持たないデーモンとして振る舞うテスト用の `docker` を `PATH` の先頭に配置します（`installTestDocker()`）。

## アダプター

| ポート | アダプター | パッケージ |
|------|---------|---------|
| `IPromptPort` | `ClackPromptAdapter`（@clack/prompts） | cli |
| `IPromptPort` | `ApiPromptAdapter`（非対話型、`mcctl-api` で使用） | shared |
| `IContainerRuntimePort` | `DockerComposeRuntimeAdapter` | shared |
| `IServerConsolePort` | `DockerServerConsoleAdapter`（RCON） | shared |
| `IWorldBackupPort` | `GitWorldBackupAdapter` | shared |
| `IWorldAssignmentPort` | `ConfigEnvWorldAssignmentAdapter` | shared |
| `IServerRepository` | `ServerRepository`（ファイルシステム、`Paths` 経由） | shared |
| `IWorldRepository` | `WorldRepository` | shared |
| `IDocProvider` | `DocsAdapter` | shared |
| `IAuditLogPort`、バックアップ/スナップショットのリポジトリ | `Sqlite*Repository`（better-sqlite3） | shared |
| `IServiceManagerPort` | `Pm2ServiceManagerAdapter` | cli |
| `IModSourcePort` | `ModrinthAdapter` | mod-source-modrinth |

## 依存性注入

`cli/src/infrastructure/di/container.ts` は `class Container` を定義しており、遅延生成されるシングルトンを型付きのゲッターとして公開しています。文字列キーによる `resolve()` はありません。

```typescript
const container = getContainer(options.root);   // ContainerOptions | rootDir string
const useCase = container.configSnapshotUseCase; // created on first access
```

利用可能なゲッターには、`promptPort`、`runtimePort`、`containerRuntime`、`serverConsolePort`、`worldBackupPort`、`worldAssignmentPort`、`serverSpecRepository`、`serverRepository`、`worldRepository`、`docProvider`、`auditLogPort`、`modSourcePort`、`createServerUseCase`、`deleteServerUseCase`、`worldManagementUseCase`、`backupUseCase`、`backupScheduleUseCase`、`configSnapshotUseCase`、`configSnapshotScheduleUseCase` があります。

関連するヘルパー:

- `getContainer(options?)` はプロセス全体で共有される `Container` を返します。
- `Container.create(options?)` は新しいインスタンスを構築します。
- `Container.createWithAdapters(...)` はカスタムアダプターを注入します（テスト用）。
- `resetContainer()` はグローバルインスタンスを破棄します（テスト用）。

## mcctl-api のコンポジションルート

mcctl-api は、アダプターとユースケースを 1 か所、つまり Fastify プラグイン `mcctl-api/src/plugins/container.ts`（CLI の `Container` に相当）で構築します。ルートはアダプターを生成せず、デコレートされたインスタンスから読み取ります。

```typescript
// in a route handler
const runtime = fastify.container.containerRuntime();
```

生成コストの低いメンバーは、呼び出しごとにインスタンスを作るファクトリーです。SQLite のハンドルを保持するメンバーは初回利用時に生成され、アプリの終了まで存続します。ハンドルは最初のクエリ時に開くため、データベースを開けなくても影響はそれを使う機能に限られます。`buildApp()` はルートより先にコンテナを登録します。これにより、ルート側の終了処理が完了した後にコンテナの `onClose` が実行され、データベースが閉じられます。

テストでは、モジュールをモックする代わりにメンバーをフェイクに置き換えます。

```typescript
const app = await buildApp({ container: { containerRuntime: () => fakeRuntime } });
```

`BuildAppOptions.container` は `Partial<ApiContainer>` です。指定しなかったメンバーには本番用のアダプターが使われます。

## 新しいコマンドの追加

コマンドは `cli/src/index.ts` に手動で登録します。CLI はこの用途に commander を使用しません（commander は `console user` と `console api` でのみ使用されます）。

1. 終了コードを返す `<name>Command(options): Promise<number>` をエクスポートする `cli/src/commands/<name>.ts` を作成します。
2. `cli/src/commands/index.ts` から再エクスポートします。
3. `cli/src/index.ts` でインポートします。
4. `switch (command)` ブロックに `case '<name>':` を追加します。
5. サブコマンドがある場合は、`parseArgs()` 内で `result.subCommand` を設定するリストにコマンド名を追加します。値を取らないフラグは `booleanOnlyFlags` に追加します。
6. `printUsage()` にヘルプテキストを追加します。

コマンドにビジネスロジックが必要な場合は、まず shared に追加します。

1. `application/ports/inbound/` 配下にポートインターフェースを追加します（新しい I/O が必要な場合は、アウトバウンドポートやアダプターも追加します）。
2. `application/use-cases/` で実装します。
3. 両方を `shared/src/index.ts` からエクスポートします。
4. `cli/src/infrastructure/di/container.ts` にゲッターを追加します。

### 実例: `config-snapshot`

| 構成要素 | ファイル |
|-------|------|
| ユースケース | `shared/src/application/use-cases/ConfigSnapshotUseCase.ts` |
| ハンドラー | `cli/src/commands/config-snapshot/{list,create,show,diff,restore,delete}.ts` と `schedule/` |
| コンテナーのゲッター | `container.ts` 内の `configSnapshotUseCase` |
| テスト | `cli/tests/commands/config-snapshot.test.ts` |

ハンドラーは小さく、コンテナーを構築し、ユースケースを呼び出し、出力するだけです。

```typescript
// cli/src/commands/config-snapshot/list.ts
export async function configSnapshotListCommand(
  options: ConfigSnapshotListOptions
): Promise<number> {
  const container = getContainer(options.root);
  const useCase = container.configSnapshotUseCase;
  const limit = options.limit ?? 20;

  try {
    const snapshots = await useCase.list(options.serverName, limit, options.offset);
    if (options.json) {
      console.log(JSON.stringify(snapshots.map((s) => s.toJSON()), null, 2));
      return 0;
    }
    // ... format and print
    return 0;
  } catch (error) {
    // log error
    return 1;
  }
}
```

`cli/src/index.ts` でのディスパッチ:

```typescript
case 'config-snapshot': {
  const csAction = subCommand;
  if (csAction === 'schedule') {
    const scheduleAction = positional[0];
    switch (scheduleAction) {
      case 'list':
        exitCode = await configSnapshotScheduleListCommand({
          root: rootDir,
          serverName: flags['server'] as string | undefined,
          json: flags['json'] === true,
        });
        break;
      // add, remove, enable, disable ...
    }
    break;
  }
  // list, create, show, diff, restore, delete ...
}
```

## プロンプト

`IPromptPort` は、汎用プロンプト（`text`、`confirm`、`password`）、ドメインプロンプト（`promptServerName`、`promptServerType`、`promptMcVersion`、`promptMemory`、`promptWorldOptions`、`promptServerSelection`、...）、出力ヘルパー（`intro`、`outro`、`success`、`error`、`warn`、`info`、`note`）、`spinner()`、およびキャンセル用ヘルパーを提供します。

```typescript
const name = await this.prompt.promptServerName();   // returns a ServerName
if (this.prompt.isCancel(value)) {
  this.prompt.handleCancel();                         // never returns
}
const spin = this.prompt.spinner();
```

プロンプトを追加するには:

- ユースケースで使用するドメインプロンプト: `IPromptPort` に `promptXxx()` メソッドを追加し、`ClackPromptAdapter` **と** `ApiPromptAdapter` に実装し、`MockPromptAdapter` にも追加します。
- コマンドから直接使用する単独のプロンプト（サーバー選択、プレイヤー選択、...）: `cli/src/lib/prompts/` 配下にファイルを追加し、その `index.ts` からエクスポートします。

## Mod ソース

`IModSourcePort` は、`sourceName`、`displayName`、`search()`、`getProject()`、`getVersions()`、`isAvailable()`、`getEnvKey()`、`formatForEnv()` に加えて、2 つのオプションメソッド `getProjects?()` と `getModpackClientOnlyMods?()` を持ちます。

主要なモデルフィールド（`shared/src/domain/mod/`）:

- `ModProject`: `slug`, `title`, `description`, `downloads`, `iconUrl`, `projectType`, `serverSide`, `clientSide`, `categories`, `author`, `license`, `sourceId`, `sourceName`.
- `ModVersion`: バージョンの識別情報に加えて、`versionType`、`downloads`、`datePublished`、オプションの `changelog`。

`ModSourceFactory`（`shared/src/infrastructure/factories/ModSourceFactory.ts`）は静的なレジストリです: `register`（重複時に例外をスロー）、`get`（不明な場合に例外をスロー）、`getOrNull`、`isSupported`、`getSupportedSources`、`getAllAdapters`、`getDefaultSource`、`clear`。

`ModrinthAdapter` はコンストラクターで `ModrinthApiClient` と `ModrinthMapper` を受け取り（デフォルト値あり）、インポート時にインスタンスを登録します（`modrinthAdapter` としてもエクスポートされます）。CLI コマンド `cli/src/commands/mod.ts` は `ModSourceFactory.getOrNull(source)` でソースを解決しますが、コンテナーは `modSourcePort` 用に `new ModrinthAdapter()` を生成します。

ソースを追加するには、`IModSourcePort` を実装するパッケージを作成し、その `index.ts` から `ModSourceFactory.register()` を呼び出し、有効にしたい場所でそのパッケージをインポートします。

## CLI と他のパッケージとの関係

- CLI は HTTP 経由で `mcctl-api` を呼び出し**ません**。両者は同じ共有ユースケースを利用します。
- `mcctl console ...` は、`Pm2ServiceManagerAdapter` と `shared/src/infrastructure/config/Pm2EcosystemConfig.ts` を通じて、`mcctl-api` と `mcctl-console` を PM2 プロセスとして管理します。
- `mcctl console user` はコンソールの SQLite データベースに直接書き込みます（`cli/src/lib/console-db.ts`）。
- SQLite ストア（better-sqlite3）は、プラットフォームのルートからの相対パスで `data/audit.db`、`backups/meta/backup-schedules.db`、`backups/meta/config-snapshots.db` です。
- bash スクリプトはありません。すべてのコマンドは TypeScript で実装されています (#715)。`mcctl` は docker、git、avahi をポートとアダプター経由で実行します。
- 一部のサブシステムは `mcctl-api` でのみ使用されます。BlueMap レンダリング、ワールド解析、プレイヤーセッション、RCON アダプター (`RconCliAdapter`) です。

## テスト

CLI は **vitest** を使用します。`platform/services/cli/tests/` 配下の構成は次のとおりです。

| ディレクトリ | 用途 |
|-----------|---------|
| `unit/` | ドメイン、lib、インフラストラクチャ、コマンドのユニットテスト |
| `integration/` | モックで組み立てたユースケース |
| `commands/` | モック化したコンテナを使うコマンドハンドラー |
| `e2e/` | `cli-*.test.ts` が `tests/e2e/helpers.ts` (`runCli`) 経由で `node dist/index.js` を起動します |
| `mocks/` | `MockPromptAdapter`, `MockServerRepository`, `MockWorldRepository`, `MockWorldAssignmentPort`, `createMockContainerRuntime` |

共有パッケージのテストは `platform/services/shared/tests/*.test.ts` にフラットなファイルとして配置されています。

```bash
pnpm --filter @minecraft-docker/mcctl test              # all
pnpm --filter @minecraft-docker/mcctl test:unit
pnpm --filter @minecraft-docker/mcctl test:integration
pnpm --filter @minecraft-docker/mcctl test:e2e          # needs a build (dist/)
```

古いテストは `node:assert` を使用し、新しいテストは vitest の `expect` と `vi.mock()` を使用しています。新しいテストでは `expect` を使用してください。

ユースケースの統合テスト (モックとフェイクのポートでユースケースを直接構築します。`cli/tests/integration/BackupUseCase-port.test.ts` を参照してください):

```typescript
const prompt = new MockPromptAdapter({ /* scripted answers */ });
const port: IWorldBackupPort = fakeBackupPort();   // a fake that records calls
const useCase = new BackupUseCase(prompt, port);
```

モック化したコンテナを使うコマンドテスト (`cli/tests/commands/config-snapshot.test.ts` を参照してください):

```typescript
vi.mock('../../src/infrastructure/di/container.js');
vi.mocked(getContainer).mockReturnValue({
  configSnapshotUseCase: mockUseCase,
} as never);
```

実際の `Container` が必要な場合は、`Container.createWithAdapters(prompt, serverRepo, worldRepo)` でモックからコンテナを構築します。テスト間では `resetContainer()` でグローバルコンテナをリセットしてください。

## 関連項目

- [開発インデックス](index.md)
- [エージェント連携](agent-collaboration.md)
- [Git ワークフロー](git-workflow.md)
- [CLI コマンドリファレンス](../cli/commands.md)
