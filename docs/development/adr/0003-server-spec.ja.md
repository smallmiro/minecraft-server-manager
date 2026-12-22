# ADR-0003: ServerSpec、単一のサーバー定義

| | |
|---|---|
| **ステータス** | system-architect によるレビュー後、変更付きで承認（2026-10-23）。PR 1（#754）、PR 2（#754）、PR 3（`feature/675-provision`）で実装済み |
| **Issue** | [#675](https://github.com/smallmiro/minecraft-server-manager/issues/675)（Hardening D5、マイルストーン M4 #645）、#715 S8（`create-server.sh` の置き換え）を含む |
| **変更点** | [ADR-0001](0001-container-runtime-ports.md): `IServerSpecRepository` に `load`/`write` を追加（v2 のメソッドは維持）、`IHostnameRegistrarPort.register`/`unregister` |
| **前提** | [ADR-0002](0002-world-server-assignment.md)（#670、`LEVEL` が割り当てである。PR #750 でマージ済み）、PR #749（#656: env コーデック、`atomicWriteFile`、API の作成/削除キュー）、#651（単一テンプレート）、#649（名前）、#654（ランタイムポート）、#751（avahi の sudoers の形式） |
| **関連** | #735（S7 削除）、#657（作成時のクリーンアップ）、#658（進捗）、#736（S9、v3.0.0）、#641（k8s）、#655（ワールドの移行）、#737、#726 |

## コンテキスト

- 1 つのサーバーが 7 か所で定義されています: `config.env`、サーバーの `docker-compose.yml`（イメージタグ、ルーターラベル）、`servers/compose.yml` の include リスト、`.env`（`HOST_IPS`）、`.mcctl.json`、`/etc/avahi/hosts`、そしてロックファイル（ADR-0002 以降は廃止）です。
- これらに書き込むコードパスは 10 以上あり（[書き込みパス](#6-write-paths)の表を参照）、そのうち 4 つは正規表現で compose YAML を編集しています（B4）。
- `create-server.sh`（789 行）は `cp` + `sed` でサーバーを構築し、失敗時に `servers/<n>` を残したままにし（#657）、API が解析できない形式で進捗を出力します（#658）。
- k8s アダプター（#641）には、マニフェストを生成するためのランタイム非依存の定義が 1 つ必要です（計画 §12、条件 3）。

## 決定事項の概要

1. **`servers/<n>/server.yaml` が定義です。** `config.env`、サーバーの `docker-compose.yml`、include エントリーはここから**生成**されます。プラットフォームのファイル（`.env`、メインの compose、`.mcctl.json`）は spec に含めません。
2. **小さな型付きコア + `env` のパススルー。** 型付きフィールドは、mcctl が判断に使うもの、またはレンダラーが変換する必要があるもの（type、version、memory、image、world、routing）に限ります。その他の `config.env` のキーはすべて `env` にそのまま格納されるため、インポートで情報が失われることはありません。
3. **v2.x では読み取り側は変更しません。** 生成ファイルは保存のたびに書き直されるため、既存の読み取り側（`ServerRepository`、status、API の設定）は引き続き `config.env`/compose を読み取ります。変わるのは書き込み側だけです。
4. **手動編集は失われず、取り込まれます。** ヘッダーのハッシュで手動編集を検出します。`config.env` の編集と、spec が管理する compose フィールド（`image`、`mc-router.*` ラベル）の編集は、次回の書き込み前に spec に取り込まれます。それ以外の compose の差分は保護され、黙って上書きされることはありません。
5. **新しいポートは追加せず、エクスポートも壊しません**（#715、v2.x のルール）。`IServerSpecRepository` と `ServerSpec` は v2 の形を維持します。完全な型は新しい `ServerSpecDocument` であり、新しい動作は追加されたメソッド（`load`、`write`）によって提供されます。これは #670 が `IWorldAssignmentPort` で行ったのと同じ方法です。レンダリングはリポジトリアダプターのインフラストラクチャ上の詳細です。`IHostnameRegistrarPort` には `register` が追加され、`unregister` は #735 の削除機能とともに追加されました。
6. **ロックファイルは使いません。** 作成時は `mkdir` でディレクトリを確保し、更新時は楽観的リビジョン（`server.yaml` の sha256）を使用します。#749 のプロセス内 API キューはそのまま残します。
7. **インポートは遅延実行または明示的に行い、一括では行いません。** `server.yaml` のないサーバーは、最初の書き込み時にメモリ上でインポートされます。`mcctl migrate spec` を実行すると要求に応じてインポートされます。`mcctl upgrade` は、まだインポートされていないサーバーを報告するだけです。一度もインポートされないサーバーも、これまでどおり動作します。
8. **`CreateServerUseCase` 内では、プロビジョニングが `create-server.sh` に置き換わります。** 進捗イベントは API の SSE がすでに想定している名前で発行され、リトライが成功するよう、すべてを元に戻すか何もしないかのクリーンアップを行います。

### 解決済みの質問（2026-10-23）

| # | 質問 | 決定 |
|---|----------|----------|
| 1 | 作成に成功した後で起動に失敗した場合 | サーバーは作成済みのままです。CLI は原因を表示して終了コード 1 で終了します。API は `server.status: 'created'` と `warning` を含む成功応答を返し（SSE `completed`）、コンソールが「already exists」となるリトライを提示しないようにします。 |
| 2 | 手動編集された compose | spec が管理するフィールドは取り込み、それ以外は保護します。`--force` を指定すると `.bak` を作成した後に上書きします。オーバーライドファイルは後から追加できます。 |
| 3 | `global.env`/`.env` から継承された `EXTRA_ARGS` | インポート時に有効な値を `config.env` に固定し、そのことを報告します。 |
| 4 | `mcctl upgrade` での一括インポート | 行いません。`upgrade` は報告のみを行い、インポートは遅延実行または `mcctl migrate spec` で行います。 |
| 5 | 作成用のテンプレート | 同梱のテンプレートのみを使用します（#651）。API は `<root>/servers/_template` を読み込まなくなります。 |
| 6 | 計画 §9.2 からの逸脱 | 承認済み（§1 を参照）。 |
| 7 | `.mcctl.json` の `avahiEnabled: false` | スクリプトと同様に無視します。 |
| 8 | `unregister` 用の sudoers の形式 | `sudo -n sed -i <expr> /etc/avahi/hosts`。#751 で復元された README の形式です（ADR-0001）。 |

## 1. スキーマ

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

**検証**（`validateServerSpecDocument`、純粋関数）。*作成*時は厳密な値オブジェクトを使用し、*インポート*時は現在動作しているものを受け入れ、厳密なルールで拒否される内容を報告します（C1 #7: 未知の `TYPE` やスナップショットの `VERSION` によってサーバーが消えてはなりません）。

| フィールド | 作成 | インポート / インポートした spec の保存 |
|-------|--------|-----------------------------------|
| `name` | `ServerName`（DNS-1123、予約語、#649）。ディレクトリ名と一致 | `EXISTING_SERVER_NAME_PATTERN` |
| `world.level` | `WORLD_NAME_PATTERN`、`*_nether`/`*_the_end` は不可（ADR-0002） | `EXISTING_WORLD_NAME_PATTERN` |
| `type`、`version`、`memory` | `ServerType`、`MC_VERSION_INPUT_PATTERN`（リリース、`LATEST`、スナップショット、プレリリース。API の作成ルール）、`Memory` | env の値のルール |
| `routing.*Hostnames`、`playitDomain` | ホスト名のルール（`HostnameService` からドメインへ移動） | 同上 |
| `env` のキー / 値 | `ENV_KEY_RE` / `assertEnvFileValue`（#726）、および `config.env` のライターが書き込める値（PR 3 のレビュー） | `ENV_KEY_RE` / `assertEnvFileValue` |

- **管理対象のキー**は `env` に含めることができません: `TYPE`、`VERSION`、`MEMORY`、`LEVEL`、`PLAYIT_DOMAIN`。`env.EXTRA_ARGS` は使用できますが、`--universe` を含めてはなりません（それは `world.storage` で指定します）。
- **厳密なファイル**: 未知のトップレベルキーや文字列以外のスカラー値は、そのパスとともに拒否されます（YAML では `version: 1.21` は浮動小数点数になるため、エラーメッセージで引用符で囲むよう案内されます）。mcctl 自身は `js-yaml` の `dump` で書き込むため、必要に応じて引用符が付けられます。
- **エラーは対処方法が分かる内容になっています**: すべての `ServerSpecError` には、サーバー、ファイル、フィールド、および次に行うべき手順（`quote the value`、`run mcctl migrate spec <n> --force`、`upgrade mcctl`）が示されます。v2 の `{ name }` だけを `save` で保存しようとすると、不足しているフィールドを列挙した `invalid_spec` で失敗します。
- **`specVersion`**: 任意フィールドの追加ではバージョンを上げません。互換性を壊す変更ではバージョンを上げ、リポジトリは読み込み時に古いファイルをメモリ上でアップグレードします（次回の保存時に書き込まれます）。より新しいバージョンは拒否されます（`unsupported_spec_version`）。
- **`server.yaml` の手動編集**は許可されています。編集内容は、そのサーバーに対する mcctl の次回の書き込み時、または `mcctl migrate spec <n>` の実行時に反映されます。`mcctl start` ではレンダリングされません。
- **シークレット**: バージョン 1 には `secretRefs` はありません（サーバーごとのシークレットは存在せず、RCON やトークンは `.env` に保持され、`global.env` を通じて渡されます）。ユーザーが `config.env` に記述したシークレット（例: `CF_API_KEY`）は `env` に格納されます。`server.yaml` には `config.env` と同じファイルモードが設定され、`config.env` と同様に設定スナップショットの対象となり、API から返されることはありません。#641 で `secretRefs` が任意フィールドとして追加されます。
- **計画 §9.2 からの逸脱**（承認済み）: `world.source`、`modpack`、`whitelist` は通常の `env` キーです（`SEED`/`WORLD`、`MODRINTH_*`/`CF_*`、`ENABLE_WHITELIST`/`WHITELIST`）。`image` は `imageTag` に置き換わります（カスタムイメージでも情報は失われません）。`stopGraceSec` と `resources` は A2/C3 を待ちます。楽観的リビジョンがサーバーごとのロックに置き換わります。

## 2. リポジトリ、ストレージ、並行性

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

- **ファイル**: `servers/<n>/server.yaml`。キーの順序は固定で、`atomicWriteFile`（#749）で書き込まれます。
- **作成**: `mkdir servers/<n>`（再帰なし）で確保します。`EEXIST` → `already_exists`。CLI と API のプロセス間でも機能します。
- **更新**: `load` は `revision` = 読み込んだバイト列の sha256 を返します。`write` は開始時と、待機するすべてのチェック（ホストアドレス、インポート、ワールドのスナップショット）の後、最初の書き込みの直前にもう一度これを比較します。計画の基になった生成ファイルも同じ時点で読み直されます。一致しない場合は `conflict` となり、何も書き込まれません。`updateServerSpec(repo, name, mutate)`（アプリケーションのヘルパー）は、新たに `load` して 1 回だけリトライします。`ponytail:` 残る競合の余地は `atomicWriteFile` の一時ファイルの書き込みと fsync の間（数ミリ秒）だけです。更新の消失が実際に観測された場合にのみ、サーバーごとのロックを追加します。
- **ワールドのガード（R1、R7）**: レンダリングされた `LEVEL` またはストレージが現在の `config.env` と異なる場合、`write` はレンダリングされた `config.env` を含むスナップショットに対して ADR-0002 の純粋関数 `checkProposed` を実行します。割り当てアダプター自体がこのリポジトリを通じて書き込むため、ポートではなく、`IWorldAssignmentPort.preview` と同じスナップショットリーダーを直接使用します。ストレージの変更は `allowStorageChange` が設定されていない限り拒否されます（`storage_change`）。これを設定するのは `mcctl migrate worlds` だけです。同じ書き込みでは、停止していないサーバーも拒否されます（アダプターの構築時に渡されたランタイムを使った `checkServerStopped`。ランタイムがない場合や状態が読み取れない場合は判定不能）。これにより、`mcctl migrate spec` でレンダリングされる `world.level` の手動編集によって ADR-0002 の決定 5 が回避されることはありません。ユースケースは独自の停止チェックを維持します。
- **書き込み順序**: まず `server.yaml`、次に生成ファイルです。その間でクラッシュすると、生成ファイルのハッシュは有効でも `spec=` が古いままになります（§3）。これは次回の書き込みまたは `mcctl migrate spec` で再レンダリングされ、中断された書き込みが完了します。

## 3. レンダリング

**境界**（インフラストラクチャであり、ポートではありません）:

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

`FileServerSpecRepository`（`IServerSpecRepository` のアダプター）はコンストラクターでレンダラーを受け取ります。アプリケーションコードがレンダラーを呼び出すことはないため、ポートではありません。`DockerComposeRenderer` は現時点で実装されています。`KubernetesManifestRenderer`（`world.storage` からの StatefulSet、Service、PVC）は #641 まではこのインターフェースのみです。#641 では、レンダラーに加えて、k8s のリポジトリアダプターで spec の保存とマニフェストの適用に必要なものが追加されます。ADR-0001 の `apply(spec)` は不要です。削除（#735）では、ワールドを移動する前に生成された include エントリー `<n>/docker-compose.yml` を `removeIncludeEntry` で削除し（エントリーが残っていなければ `include:` 自体も削除）、そのサーバー用に手書きされたエントリーがあれば拒否し、その後 `servers/<n>` を削除します。[ADR-0001 S7](0001-container-runtime-ports.md#script-removal-s7-delete-serversh-735) を参照してください。

**Docker の出力**

| ファイル | 方法 | ガード |
|------|-----|---------|
| `config.env` | `applyEnvChanges(current ?? bundled _template/config.env, diff, { raw: true })`: 値が異なるキーを設定し、spec にないキーを削除します。変更されない行（コメント、引用符付きの値）はバイト単位で同一のまま保持されます。 | あり |
| `docker-compose.yml` | 同梱の `_template/docker-compose.yml` を `js-yaml` で読み込み、サービスキーと `container_name` → `mc-<n>`、`image`、ルーターラベルを設定して `dump` します。 | あり |
| `servers/compose.yml` | `js-yaml` で読み込み、`<n>/docker-compose.yml` と一致するエントリーがなければ追加し、他のエントリーはすべて維持して（長い形式の `- path:` も含む）、固定ヘッダーを付けて dump します。CLI と API のプロセスが同じファイルにサーバーを追加するため、読み込み・マージ・書き込みの全体を `servers/.compose.yml.lock` の下で実行します（`acquireFileLock`。バックアップのロックと共通で、リンクベース、このホスト上で終了したことが確実な保持者のロックは引き継ぎ、約 10 秒待機した後 `locked`）。ロック内ではファイルを新たに読み込み、書き込み、読み戻して、元のすべてのエントリーと新しいエントリーが含まれているかを確認し、一致しない場合は 1 回リトライします。読み込みに失敗したファイルは決して上書きされず、何も書き込まれる前にエラーで停止します。 | なし（マージ） |
| `data/`、`logs/`、`servers/global.env` | `mkdir -p`。`global.env` がなければテンプレートからコピーします（スクリプトと同様）。 | — |

- **env への投影**: `TYPE`、`VERSION`（ない場合は省略、`''` の場合は `VERSION=`）、`MEMORY`、`LEVEL`、`PLAYIT_DOMAIN`、`EXTRA_ARGS`、その後に `env` の順です。`EXTRA_ARGS` は、`universe` の場合は `--universe /worlds/` に `env.EXTRA_ARGS` を加えたもの、`data` の場合は `env.EXTRA_ARGS ?? ''` です（空の値でも `global.env` を上書きします。ADR-0002）。
- **ルーターのホスト**: `<n>.local`、各 `hostIps` に対する `<n>.<ip>.nip.io`、`playitDomain`、`customHostnames`（重複を除去し、この順序）。この 1 つのジェネレーターが、`build_hostnames`、`init.ts` の `buildHostnames`/`mergeHostnames`、および `HostnameService` のシステム部分を置き換えます（B4）。
- **ホスト IP**（`resolveHostIps`、共有インフラストラクチャ、スクリプトと同じ順序）: `.env` の `HOST_IPS`、なければ `HOST_IP`（カンマ区切りのリスト）を env コーデックで読み込みます。それもなければ `ip route get 1` の `src` アドレス、さらになければ `hostname -I` の最初のアドレス、さらになければ（macOS）`os.networkInterfaces()` の最初の内部以外の IPv4 アドレスを使用します。`docker0`、`br-*`、`veth*` 上のアドレスはすべての調査でスキップされます。Avahi には最初のアドレスが渡されます。
- **ヘッダー**（ガード対象ファイルの 1 行目）:
  `# Generated by mcctl from server.yaml; edits are detected (ADR-0003). mcctl:sha256=<64 hex> spec=<12 hex>`
  `sha256` はファイルの残りの部分のハッシュです。`spec` は、レンダリングの元になった `server.yaml` のリビジョンのプレフィックスです。その他の状態ファイルはありません。
- **冪等性**: 2 回レンダリングしても同じバイト列になります。spec が変わらなければ書き込みは行われません（mtime の無駄な更新や、不要なコンテナーの再作成は発生しません）。
- **役割分担**（PR 2）: レンダラーはファイルの本文を返し、本文の読み込みは `ctx.read` を通じて行います。ヘッダーの追加と検証はリポジトリが行うため、レンダラーがヘッダーを扱うことはありません。すべてのチェック（リビジョン、ストレージ、編集の検出、読み取れない `servers/compose.yml`）は最初の書き込みの前に実行されます。途中で失敗した書き込みは、エラーを投げる前に、すでに変更したすべてのファイルを元に戻します（新規ファイルは削除されます）。ただし、そのファイルが自身の書き込んだ内容のままである場合に限ります。その間に別のライターが変更したファイル（例: include のロック待機中）はそのまま残され、名前が示されます。定義である `server.yaml` は、すべての生成ファイルが元に戻せた場合にのみ元に戻されます。そうでない場合は新しい spec が保持されるため、残る状態は、すべて以前の内容か、新しい spec と一部の新しい生成ファイルかのいずれかとなり、`mcctl migrate spec` で新しい spec を再度レンダリングできます。元に戻せなかったファイルはエラーに含まれます（`unrestoredFiles(error)`）。その場合 `mcctl migrate worlds` は、`mcctl migrate spec` がレンダリングする spec（`load()`）が示す場所にワールドを配置し（新しい spec の場合: `worlds/` に残す、以前の spec の場合: 元に戻す、それ以外: そのまま残し、確認すべき内容を示す）、次回の起動前に `mcctl migrate spec` を実行するよう案内します。その spec と `server.yaml` でストレージが一致しない場合（`mcctl migrate spec` はこれを拒否します）は、`server.yaml` を削除して `mcctl migrate worlds` を再実行するよう案内します（PR 3 のレビュー）。`FileServerSpecRepository.loadFile(name)`（アダプターのみ、ポートには含まれません）は、取り込みを行わずに `server.yaml` を読み込みます。`mcctl migrate spec --force` はこれを使用して `server.yaml` から再レンダリングします。`server.yaml` が存在する場合、compose の `environment` エントリーは spec の管理対象ではなく、spec 外の編集として扱われます（インポートでは引き続き移動されます。§4）。

**編集の検出**（`load` 時）:

| `config.env` | 意味 | 処理 |
|--------------|---------|--------|
| ハッシュ正常、`spec=` が最新 | 同期済み | — |
| ハッシュ正常、`spec=` が古い | `server.yaml` が手動編集された、または書き込みが中断された | 次回の書き込みでレンダリング |
| ハッシュ不正またはヘッダーなし、`spec=` が最新またはなし | `config.env` が編集された（または一度もレンダリングされていない） | spec に取り込む（インポートのステップ 1 と同様） |
| ハッシュ不正、`spec=` が古い | 両方が編集された | `edit_conflict`。`mcctl migrate spec <n> --force` で `config.env.bak` を書き出した後、`server.yaml` から再レンダリング |

| `docker-compose.yml` | 処理 |
|----------------------|--------|
| ハッシュ正常 | 自由に上書き（新しい mcctl のテンプレート変更も反映） |
| ハッシュ不正またはヘッダーなし | 1. spec が管理するフィールド（`image`、`mc-router.*` ラベル）を spec に取り込む（インポートのステップ 4 と同様）。2. 既知のレガシーな形式を正規化する（env_file の `../../.env` #685、読み込み中 MOTD ラベルの欠落）。3. 残りを `render(spec)` と意味的に比較する。一致 → 上書き。相違 → 保護: レンダリングされた compose を変更する書き込みは、相違する YAML パスとともに `compose_edited` で失敗し、その他の書き込みではファイルに手を加えません。`--force` を指定すると `docker-compose.yml.bak` を作成した後に上書きします。 |

## 4. 既存インストールのインポート

`importDockerServer(name, ctx)`（インフラストラクチャ、レンダラーと同じ場所）:

1. **`config.env`** は `parseEnvDocument` で読み込みます: `TYPE`、`VERSION`、`MEMORY`、`PLAYIT_DOMAIN` → 型付きフィールド。空の `VERSION`、`MEMORY`、`PLAYIT_DOMAIN` は `''` のまま保持されるため、レンダリングされた `KEY=` が引き続き `global.env` を上書きします（PR 3 レビュー）。`world.level` = `resolveWorldName(env)`（`LEVEL`、なければレガシーの `WORLD_NAME`、なければ `world`。`WORLD_NAME` は `env` に残ります）。その他のキーはすべてファイル内の順序で `env` に入ります（未知のキーも保持されます）。
2. **ストレージ**は*実効的な* `EXTRA_ARGS` から判定し、ADR-0002 の解決ルールを再利用します（config.env は空でも優先され、なければ `global.env`、その値のないキーは `.env` の値を取ります）: `--universe /worlds[/]` → `universe`、`--universe` なし・`/data`・`.` → `data`。`--universe` トークンは取り除かれ、残りは `env.EXTRA_ARGS` に入ります（固定され、`global.env` 由来の場合は報告されます）。ディレクトリは照合のみ行います（`worlds/<level>` が存在せず `servers/<n>/data/<level>` が存在する場合は警告）。
3. **フェイルクローズ**（R7 方式）: 補間された管理対象の値（クォートなし、またはダブルクォートの `${...}`）やその他の `--universe` の場所は `undetermined` となります。そのサーバーのインポートは拒否されますが、サーバーは稼働し続け、ファイルが修正されるまで書き込みは理由を示して失敗します。
4. **Compose**: サービスは `mc-<n>` が 1 つであることを想定します。`image` とルーターのラベル → `routing`。ホスト名はシステム（`<n>.local`、`<n>.<IPv4>.nip.io`、playit ドメイン）またはカスタムに分類されます。`EULA` 以外の `environment` エントリは `env` に移されます。Compose では `environment` が `env_file` より優先されるため、キーが衝突した場合は compose の値が優先され、衝突が報告されます。spec が所有するフィールドまたは移動された `environment` エントリ内の `${...}` → `undetermined`、それ以外 → 保護対象。`$$` は Compose におけるリテラルの `$` であり、`$` として読み取られます。レンダラーは compose に書き込むすべての `$` を `$$` として書き込み、`config.env` のライターは `$` を含む値をシングルクォートで囲み、`\` で終わる値は拒否します（Compose は `\'` をエスケープされたクォートとして読み取るため。PR 3 レビュー）。§3 の意味的比較は、移動・吸収された項目を除いた compose に対して実行されます。
5. **レポート**はサーバーごとに出力されます（`imported` | `refused`。保護された compose は警告）。警告には以下が含まれます: 固定された `EXTRA_ARGS`、`environment` の衝突、現在の `HOST_IPS` から再導出された古い nip.io ホスト、厳格な作成ルールでは拒否される値。

**実行タイミング**

- **遅延**: `server.yaml` がない場合、`load` はメモリ上でインポートし、最初の書き込み時に保存します。読み取りでは書き込みは行いません。
- **`mcctl migrate spec [<name>|--all] [--dry-run] [--force]`**: インポートまたは吸収し、レンダリングしてレポートを出力します。冪等です。`migrate worlds` と同じコマンドファミリーです。
- **`mcctl upgrade`**: まだ `server.yaml` がないサーバー（および `migrate spec --dry-run` の検出結果）を表示します。何も書き込みません。
- **インポートされない場合（v2.x）**: 読み取り側が引き続きファイルを読むため、現在とまったく同じように動作します。手動でコピーしたサーバーディレクトリは、最初の書き込み時に取り込まれます。

## 5. プロビジョニング（`create-server.sh` を置き換え）

`CreateServerUseCase` には、省略可能な末尾のコンストラクター引数 `provision?: ServerProvisionDeps`（`{ specRepo, hostnames?, runtime?, hostIps? }`。#670 の `assignments?` の後。1 つのオブジェクトにまとめることで、#665 と並ぶコンストラクターの変更を小さく抑えます）と `executeWithConfig(config, options?: CreateServerRunOptions)`（`{ onProgress?, onLog? }`）が追加されます。これがない場合、スクリプトは削除されているため、そのパスと `ShellAdapter.createServer` は ENOENT ではなく明確なエラーで失敗します: `create-server.sh was removed in #675; pass specRepo / use ServerSpec provision`。`execute`（対話型）と `executeWithConfig` はどちらも同じフローを使用し、API ルートはスクリプトを起動する代わりにユースケースを呼び出します。

| # | `create-server.sh` | TS プロビジョニング | 進捗 |
|---|--------------------|--------------|----------|
| 0 | フラグの解析、名前の検証、ワールドの排他性、env の値、モッドパックのスラッグ | `buildCreateSpec(input)`（純粋関数。リポジトリは `create` 時に、同梱テンプレートのその他の `config.env` キーをドキュメントの値の下に追加するため、ユースケースにテンプレートは不要です）+ 検証（`parseCreateServerConfig`、純粋関数: 値オブジェクトが拒否する入力や、`config.env` に保持できないシードなど作成ルールが拒否する spec は `invalid_spec` になります。API は SSE ストリームを開く前にこれを実行するため、JSON と SSE はどちらも 400 を返します）。#670 の `checkAssign(..., { newServer: true })`（割り当てのスナップショットを読み取ります）。これが通るまで書き込みは行いません。 | `initializing`（API） |
| 1–4 | `cp -RL _template`、compose と `config.env` の `sed`、include の追加、`docker compose config --quiet`、失敗時に `.bak` を復元 | 1 回の呼び出し `specRepo.write(doc, { create: true })`: `mkdir` による確保、`server.yaml`、レンダリング、include エントリ（読み戻し、§3）。`docker compose config` は廃止します。ファイルは `js-yaml` で生成され、壊れたプロジェクトは `start` が報告します。 | `creating` |
| 5 | avahi `<n>.local` → 最初の IP、ベストエフォート | `hostnames.register('<n>.local', hostIps[0])`。スキップは警告になります | `configuring` |
| 6 | `--no-start` でなければ `docker compose up -d mc-<n>`、`sleep 2`、`ps` | `autoStart === false` でなければ `runtime.start('mc-<n>')`。sleep はありません | `starting` |

- **イベント**: `onProgress(stage, message)` は、API の `server-create` SSE イベントとコンソールの `CreateServerStatus` ですでに定義されているステータス（`creating`、`configuring`、`starting`）を使用します。`onLog(line)` は `server-create-log` になります。API は最初に `initializing` を送信し、`completed`/`error` は stderr のテキストからではなく結果から送信します（#658: `error-test` という名前のサーバーは成功します）。クライアントが切断するとイベントは停止しますが、プロビジョニングは停止しません（現在はスクリプトが途中で強制終了されます）。
- **起動の失敗**（決定 1）: CLI は原因と `mcctl start <n>` を表示して終了コード 1 で終了します。API は `201`/SSE `completed` を `server.status: 'created'` と `warning` 付きで返します。PR 3 では、コンソールの `CreateServerStatus` の処理がその警告をどのように表示するか（警告ダイアログ）を確認します。JSON の `POST /api/servers`（`follow` なし）は、ファイルの書き込み後、コンテナーの起動を最大 `createTimeoutMs`（120 秒）待機します。それを過ぎると、起動はバックグラウンドで継続中であるという警告付きで同じ応答を返し、作成/削除キューは応答とともに次に進みます。SSE と CLI では 30 分の起動制限が維持されます。
- **クリーンアップ（#657）**: `write({ create: true })` はオールオアナッシングです。確保後に失敗した場合は、追加した include エントリと作成したディレクトリを削除してから例外を再送出するため、同じ作成をすぐに再試行できます。`worlds/` には一切触れません（itzg が初回起動時にワールドを作成します）。ホスト名の登録は現在と同じくベストエフォートです。作成中にプロセスが強制終了されると `servers/<n>` が残る場合がありますが、`mcctl delete <n>` で削除できます（`ponytail:` マーカーファイルなし）。
- **Avahi アダプター**は、`README.md` の sudoers 行で許可されたコマンドを、シェルを介さず argv として実行します: `sudo -n tee -a /etc/avahi/hosts`（stdin に `<ip> <host>`）、続いて `sudo -n systemctl restart avahi-daemon`。sudo のパスワードは環境変数ではなくアダプターのオプションです。CLI は `--sudo-password`、`MCCTL_SUDO_PASSWORD`、または `promptSudoPasswordIfNeeded` で尋ねた値を渡し（プロンプトを出すのは sudo ではなく mcctl です）、API はリクエストの `sudoPassword` を渡します。パスワードがある場合は、まず `sudo -S -p '' -v` が stdin からそれを読み取り、コマンド自体がパスワードを目にすることはありません（#682）。パスワードがない場合、`sudo -n` は NOPASSWD またはキャッシュされた認証情報に依存し、失敗は警告になります。完全一致チェック（#660）、IPv4 チェック、`getStatus` による avahi の有無の確認を行います。

**オプションの互換性**（CLI と API が現在渡しているすべてのフラグ）

| スクリプト | CLI / API | ServerSpec |
|--------|-----------|------------|
| `<name>` | name | `name` |
| `-t`（デフォルト `PAPER`）、位置引数の `PAPER` | `--type` / `type` | `type`。位置引数形式は廃止（呼び出し元なし） |
| `-v` | `--version` / `version` | `version`。バージョンなしのモッドパックタイプ → `VERSION` なし（`LATEST` が指定された場合は書き込まれます）、それ以外はテンプレートのデフォルト |
| `-m` | `--memory` / `memory` | `memory`（まだオープンであれば #737 をクローズ） |
| `-s`、`-u`（`-w` とは排他） | `--seed`、`--world-url` / `seed`、`worldUrl` | `env.SEED`、`env.WORLD` |
| `-w` | `--world` / `worldName` | `world.level`。ワールドが存在しない場合: 警告（CLI）、400（API）、現在と同じ |
| `--modpack` | 同じ / `modpack` | `MODRINTH`: `env.MODRINTH_MODPACK`、`AUTO_CURSEFORGE`: `env.CF_SLUG` |
| `--modpack-version` | 同じ / `modpackVersion` | `env.MODRINTH_VERSION` / `env.CF_VERSION` |
| `--mod-loader` | 同じ / `modLoader` | `env.MODRINTH_LOADER` / `env.CF_LOADER` |
| `--exclude-files` | 同じ / `excludeFiles` | `env.MODRINTH_EXCLUDE_FILES` / `env.CF_EXCLUDE_MODS` |
| `--whitelist P`、`--enable-whitelist`、`--no-whitelist`（優先） | CLI のみ | `env.ENABLE_WHITELIST=TRUE`（+ `WHITELIST`）。テンプレートのホワイトリスト行は削除 |
| `--playit-domain D` | CLI のみ | `routing.playitDomain`。**意図的な相違**: スクリプトはホスト IP が見つかった場合にのみ `D` をルーターのホストに追加していましたが、TS では常に追加します。 |
| `--start` | — | 何もしない（デフォルト） |
| `--no-start` | `--no-start` / `autoStart: false` | `start` をスキップ |
| `MCCTL_SUDO_PASSWORD` | `--sudo-password` / `sudoPassword` | avahi アダプターのオプション |
| デフォルト `MOTD=Welcome to <n>!…`、`LEVEL=<n>` | — | `env.MOTD`、`world.level` |

**bats → vitest**: `get_host_ip` ×4 → `resolveHostIps`。`register_avahi_hostname` ×5 → `PATH` 上に偽の `sudo`/`avahi-daemon` を置いた avahi アダプター（`docker-shell-injection.test.ts` と同様）。作成によるディレクトリ/config/include の書き込み、シード/modpack-version の拒否、テキストのシード → 一時ルート上でのプロビジョニングテスト（「失敗後の再試行が成功する」を追加）。「compose config が失敗すると中止する」→「`servers/compose.yml` の読み込みに失敗すると中止し、何も書き込まない」。シンボリックリンクの `_template` →「レンダラーは `templatesDir` に決して書き込まない」。ホワイトリスト ×3 → 同梱テンプレートと `ENABLE_WHITELIST=TRUE` を含むレガシーテンプレートによるレンダリングテスト。`sudo-password.bats` は #735 まで残り、#735 でそのケースが avahi アダプターのテストに移され、`delete-server.sh` とともに削除されました。

## 6. 書き込みパス {#6-write-paths}

すべて PR 3 で対応します。すべてのライターは `updateServerSpec(repo, name, mutate)` を経由します。`setEnvKey(doc, key, value)` は管理対象のキーを型付きフィールドにマッピングするため、汎用的な config ライターにキーの一覧は不要です。

| 現在のライター | 書き込み対象 | PR 3 |
|--------------|--------|------|
| CLI `config`、`whitelist`、`op`（`ShellExecutor.writeConfigValue`） | 任意の `config.env` キー | `setEnvKey`（`LEVEL`/`WORLD_NAME` は #670 の割り当てパスを維持） |
| API PATCH config（`ConfigService`）、`PlayerFileService.writeConfigEnv`、`ModConfigService`、CLI `mod` | `config.env` のキー | `setEnvKey` |
| `setServerPlayitDomain`（CLI と API の playit） | `PLAYIT_DOMAIN` + ホストラベル | `routing.playitDomain`。本体は委譲し、`@deprecated` |
| API `HostnameService.update` | ホストラベル（正規表現） | `routing.customHostnames` |
| CLI `init --reconfigure`（新しい `HOST_IP`） | すべてのホストラベル（正規表現） | すべてのサーバーを再レンダリング、spec の変更なし |
| CLI `update` | イメージタグ、読み込み中 MOTD のラベル | `doc.image`。ラベルはテンプレートから取得 |
| CLI upgrade `server-env-migration` | `env_file` の参照先変更 | **#736 まで維持**: インポートされていないサーバーには引き続き必要です（決定 4） |
| `ConfigEnvWorldAssignmentAdapter.assign/release`（#670） | `LEVEL` | リポジトリ経由の `world.level` |
| `WorldManagementUseCase` → `shell.setServerConfig`（`SEED`、`LEVEL`）。#734 以降は `assign(world, server, { seed })` | `config.env` | `world.level` と同じ書き込みでの `env.SEED`（上の行） |
| `mcctl migrate worlds`（#655） | `EXTRA_ARGS`、`LEVEL` | `allowStorageChange` 付きの `world.storage = 'universe'` |
| config スナップショットの復元 | `config.env`、compose | スナップショットに `server.yaml` がある場合はそれを復元してレンダリング（`KNOWN_CONFIG_FILES` に追加）。古いスナップショット: ファイルを書き込んでから吸収 |
| `create-server.sh` / `delete-server.sh` | すべて | プロビジョニング（§5） / `repo.delete` による #735 |

対象外: プラットフォームのファイル（メインの compose とその playit サービス、`.env`、`ecosystem.config.js`、`.mcctl.json`）。

**#670 と単一の信頼できる情報源を共有します。** ライターが変更するのは `server.yaml` のみで、`config.env` の `LEVEL` はその投影です。ADR-0002 のアダプターは引き続き `config.env` を*読み取り*ますが、これは正しい動作です。まだ吸収されていない手動編集も含め、コンテナーが実際に使用する内容そのものだからです。*書き込み*はリポジトリを経由するため、`assign`/`release` が `config.env` に直接書き込むことはありません。`worldAssignment.ts` の純粋なルールは変更されず、`world.storage === 'data'` は ADR-0002 の `internal: true` に相当します。

## 7. 段階

| PR | 内容 | 動作の変更 |
|----|---------|------------------|
| 1 スキーマ + インポート | `ServerSpecDocument`、検証。`server.yaml` のみを対象とする `IServerSpecRepository.load`/`write`（リビジョンチェック、レンダリングはまだなし）と v2 の `list`/`get`/`save`。#670 の割り当てアダプターと同じ `effectiveExtraArgs.ts` のルールでワールドストレージを読み取るインポーター。`mcctl migrate spec`（ドライラン、または `server.yaml` のみ書き込み） | なし: 書き込むのは `migrate spec` のみで、`server.yaml` を読み取るものはまだありません |
| 2 レンダラー + 書き込み | `ServerSpecRenderer`、`DockerComposeRenderer`、ヘッダーと編集検出、`write` によるレンダリング（`.bak` 付きの `force`、ストレージガード、停止チェック付きの R1/R7 ワールドガード、include の読み戻し）、`mcctl migrate spec` によるレンダリング | 書き込むのは `migrate spec` のみ |
| 3 書き込みパス（#715 S8） | 互換性の基準として、現在の `create-server.sh` の各オプションの組み合わせに対するゴールデン出力（削除前に bats ハーネスで取得）。`buildCreateSpec`。`write({ create: true })`（確保、ロールバック、`data/`、`logs/`、`global.env`）。`mcctl upgrade` のレポート。`IHostnameRegistrarPort.register` + avahi アダプター。プロビジョニング。CLI と API の作成（SSE イベント、起動失敗時の警告、コンソールの確認）。§6 のすべてのライター。`create-server.sh` とその 3 つの bats ファイルの削除。`IShellPort.createServer`、`ShellAdapter.createServer`、`Server.toCliArgs`、`WorldOptions.toCliArgs`、`setServerPlayitDomain`、`replaceRouterHosts`、`IServerSpecRepository.get` への `@deprecated` の付与。シェルの作成パスは明確な "removed in #675" エラーで失敗。リポジトリアダプター以外のコードが `config.env` やサーバーの compose に書き込むと失敗するテスト（許可リスト: `server-env-migration`）。ドキュメント EN/KO。`test:scripts` と `verify:package` が通ること。3a（作成）と 3b（その他のライター）に分割する場合があります。 | あり |

\#675 の 8 つの受け入れ基準はすべて PR 3 で満たされるため、**#675 は PR 3 の後にクローズします**。以前のステージ 4（「旧形式のサポート終了」）は、書き込みガードのテストとドキュメントとして PR 3 に統合されています。PR 3 以降、`server-env-migration` を除き、旧方式で書き込むコードパスはありません。`server.yaml` のないサーバーは、遅延インポートによって引き続きサポートされます（手動でコピーしたサーバーもこの方法で取り込まれます）。**#736（v3.0.0）に延期**: 上記の `@deprecated` エクスポート、`IShellPort`/`ShellAdapter`、`server-env-migration` の削除。v3.0.0 で ServerSpec の動作は変更されません。

順序: PR 1–2 は #749（#656）のマージ後、PR 3 は #670（PR #750 でマージ済み）の後、#735 は PR 3 の後に続きます。PR 1 の `migrate spec` で `server.yaml` が書き込まれ、その後 v2 のライターによって `config.env` が変更されたサーバーにはヘッダーがないため、PR 2 は次回の読み込み時にその `config.env` の変更を吸収します（§3）。

**PR 3 の注記**（実装時点）:

- v2 のラベル読み取り処理（`parseRouterHosts`、`HostnameService`）が `mc-router.host: "..."` に一致させるため、レンダリングされるサーバーの compose ではすべての文字列をクォートします。
- §6 のすべてのライターは `updateServerSpec`/`setEnvKeys` を経由しますが、例外があります: `setServerPlayitDomain`（非推奨の v2 エクスポートで、mcctl からはもう呼び出されません）、`server-env-migration`（#736 まで）、および整合性のあるセットを書き込む config スナップショットの復元です。スナップショットと `mcctl server-backup` には `server.yaml` が含まれるようになり、それを含まない #675 以前のセットは次回の読み込み時に吸収されます。書き込みガードのテストには、各例外がその理由とともに記載されています。
- `ConfigEnvWorldAssignmentAdapter` はコンストラクターでリポジトリを受け取ります。ランタイムを持つリポジトリがない場合、`LEVEL` の変更は拒否されます（R7）。新しいワールドの `SEED` は同じ書き込みで処理されます: `WorldManagementUseCase` がそれを `assign` に渡します（#734）。
- CLI と API は、テストで差し替え可能な小さなファクトリー（`serverSpecRepositories`、`serverProvision`）を通じてリポジトリを構築します。docker、sudo、実際のプラットフォームルートを使用するテストはありません。
- プロビジョニングでは、30 分の `docker compose up` タイムアウト（`DockerComposeRuntimeAdapter` の `startTimeoutMs`）でサーバーを起動します。初回起動ではイメージの取得が発生する可能性があり、スクリプトにはタイムアウトがありませんでした。
- バージョンなしのモッドパックタイプでは `VERSION` を書き込みません（以前の CLI は `LATEST` を渡していました）。明示的な `LATEST` は書き込まれます。API が受け付けるスナップショット版やプレリリース版は、指定されたとおりに書き込まれます。

## 8. テスト（TDD、各 PR でまず失敗するテストを作成）

- **v2 互換性**: v2 のコントラクトに対して書かれた型テストが引き続きコンパイルできること（`const s: ServerSpec = { name: 'a' }`、v2 の型での `repo.list()`、`repo.get(n)`、`repo.save(s)`、`repo.delete(n)`）、およびパッケージのルートが引き続き `ServerSpec` と `IServerSpecRepository` をエクスポートしていること。`save({ name })` は不足しているフィールドを示して `invalid_spec` で失敗すること。
- **ドメイン**: 検証テーブル（作成ルールとインポートルール、`env` 内の管理対象キー、`env.EXTRA_ARGS` 内の `--universe`、文字列以外のスカラー、`specVersion`）、互換性テーブルの各行に対する `buildCreateSpec`、ホストジェネレーター。
- **インポート**（一時ルート上）: テンプレートから作成されたサーバー、レガシーテンプレートのバリエーション、クォート/コメント/重複したキー、`WORLD_NAME`、`global.env`/`.env` の継承とすべての `--universe` 形式（ADR-0002 と共通のフィクスチャー）、補間 → 拒否、衝突レポート付きの compose `environment` → `env`、compose 内の `${...}`、手動編集された compose のイメージ/ラベルの吸収、その他の compose の編集の保護、レポートのテキスト。
- **レンダリング**: バイト単位での冪等性、spec が変更されなければ書き込みなし、コメントの保持、ヘッダーのハッシュ、両方の編集検出テーブル、完全一致の名前による include の追加/削除（長い形式のエントリは保持）、読み戻しの再試行、読み込めない `servers/compose.yml` には手を加えないこと、`atomicWriteFile` が失敗しても古いファイルが残ること。
- **リポジトリ**: リビジョンの競合 + 1 回の再試行、既存のディレクトリに対する作成時の確保、レンダリング/include の失敗時のロールバックとその後の再試行の成功、ワールドガード（`checkProposed` による `conflict`、オプションなしでの `storage_change`）。
- **ホスト IP**: `.env` の優先順位とトリミング。偽のバイナリを使った `ip route get 1` → `hostname -I` → インターフェースの順序。`docker0`/`br-*` はスキップ。
- **プロビジョニングと API**: ゴールデンによる互換性（パースした `config.env` と compose が、ヘッダー、明示的な `LEVEL`、`EXTRA_ARGS`、playit ホストを除き PR 3 のフィクスチャーと等しいこと）、イベントの順序、`--no-start`、SSE の `creating → configuring → starting → completed`、起動失敗 → `completed` + `status: 'created'` + `warning`、原因付きの `error`、`error` を含む名前、avahi の argv が sudoers 行と完全に一致すること、パスワードは `-S -v` のみに渡され、子プロセスの環境には決して含まれないこと。
- **削除されたスクリプト**: `specRepo` なしで構築された `CreateServerUseCase` と `ShellAdapter.createServer` が、ENOENT ではなく "create-server.sh was removed in #675" のメッセージで拒否すること。
- **ライター**: §6 の各行につき spec を経由するテストを 1 つ。#670 の割り当てテストが、リポジトリを経由した書き込みでも引き続き通ること。

## 結果

- **+** サーバーごとに定義が 1 つになります。compose ファイルは出力となるため、k8s の作業（#641）では呼び出し箇所を編集する代わりにレンダラーを追加します。
- **+** ホストの生成、env の書き込み、YAML の編集はそれぞれ実装が 1 つになります。正規表現で YAML を編集することはありません。
- **+** 作成処理は自身で後片付けを行い、実際の進捗を報告し、bash なしで動作します。
- **+** `IServerSpecRepository`/`ServerSpec` の v2 の利用側は引き続きコンパイルできます。
- **−** レンダリングされた compose ファイル（ヘッダーで説明）と `servers/compose.yml` ではコメントが失われます。
- **−** spec が所有するフィールド以外の compose の編集があると、ユーザーが元に戻すか強制的に再レンダリングするまで、そのサーバーに対する compose を変更する書き込みがブロックされます。
- **−** 2 つの派生状態（ヘッダーのハッシュ、リビジョン）を正しく保つ必要があります。編集検出テーブルがテストのコントラクトとなります。
- **−** v3.0.0 までは、リポジトリが `load`/`write` と並行して v2 の `get`/`save` を保持します。
