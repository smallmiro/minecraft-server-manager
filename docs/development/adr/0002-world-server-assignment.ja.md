# ADR-0002: `LEVEL` から導出するワールドとサーバーの割り当て

| | |
|---|---|
| **ステータス** | 承認済み（2026-10-23）、#670 で実装 |
| **Issue** | [#670](https://github.com/smallmiro/minecraft-server-manager/issues/670)（Hardening A4、決定 D-2）、マイルストーン M3（#644）、エピック #640。#715 S4（`lock.sh` の削除）を含みます |
| **変更** | [ADR-0001](0001-container-runtime-ports.md): `IWorldAssignmentPort` を確定 |
| **関連** | #652 / PR #741（削除時にワールドを保持）、#655（A5、サーバー内部ワールドの移行）、#656（env パーサーの統一）、#669（A7）、#732（S3、バックアップアダプター、厳密なランタイム参照）、#734（S5、`mcctl.sh` の削除）、#736（S9、v3.0.0） |

## コンテキスト

- D-2 のルール R1–R7（#670 を参照）は強制されていませんでした。`lock.sh` は `world assign` からのみ `worlds/.locks/<world>.lock` を書き込んでいました。起動処理のどこもこれを読み取らず、`create` と `delete` は書き込みも解除も行わず、ロックは 24 時間後に古くなり、古いロックは解除できず（`set -e` + exit 2）、`WorldRepository.getLockStatus` は読み取れないロックを「unlocked」として扱っていました。
- 実際に重要な割り当ては、`servers/<n>/config.env` にある各サーバーの `LEVEL` です。これによって、コンテナが開くワールドディレクトリが決まります。
- `WorldManagementUseCase` は `ShellAdapter.serverStatus` を通じてサーバーの状態を読み取っていましたが、その引数を `mcctl.sh status` が無視するため、チェックは常に失敗し、サーバーの実行中に `LEVEL` が変更されていました。
- ワールドの削除、API によるワールドのリセット、設定スナップショットの復元、`mcctl migrate` は、どのサーバーがワールドを使用しているかを確認していませんでした。

## 決定事項

1. **`LEVEL` を唯一の信頼できる情報源とする（R5）。** サーバーのワールドは `resolveWorldName(env)`（`LEVEL`、次にレガシーの `WORLD_NAME`、それ以外は itzg の `world`）です。その他の記録は存在しません。サーバーの `config.env` を削除すると、そのワールドは解放されます（R3）。
2. **`IWorldAssignmentPort` はポートのまま維持する**（#715: 新しいポートは追加せず、メソッドの追加は可）。v2 の契約は維持されます: `getAssignment`（非推奨）と `listAssignments`（`WorldAssignment[]`、`internal` は任意）。#670 では `snapshot`（未確定のサーバーを含む）、`preview`、`release`（#715 が求めていた割り当て解除メソッド）を追加します。呼び出し側は `snapshot` と `holdersOf` を組み合わせて使用します。
3. **ルールは純粋なドメイン関数とする**（`shared/src/domain/services/worldAssignment.ts`）。これにより、将来のアダプター（k8s、`IServerSpecRepository`）でも再利用できます。アダプターは `config.env` の読み書きのみを行い、書き込みの直前に最新のスナップショットに対して `checkAssign` を実行します。
4. **フェイルクローズ（R7）。** `config.env` を読み取れない、解決されたワールドが `EXISTING_WORLD_NAME_PATTERN` に一致しない、ワールドまたは `EXTRA_ARGS` の値が Compose によって変数展開される、または `--universe` がサポート外の場所を指している場合、そのサーバーは*未確定*となります。未確定のサーバーが 1 つでもある間は、すべての割り当て変更とすべてのワールドの削除/リセットが拒否されます。一覧表示は引き続き機能し、警告が表示されます。
5. **ワールドの変更は停止中のサーバーでのみ行う。** assign、release、`world new --server`、`config LEVEL|WORLD_NAME`、PATCH `level`、スナップショットの復元、migrate は、ランタイムの状態が `running`、`paused`、`restarting`、`created` の場合は拒否されます。サーバーが自動的に停止されることはなく、`force` でもこの制約は回避されません。
6. **`world release` = デフォルトワールドへのフォールバック。** ワールドを保持しているサーバーは、自身のデフォルトワールド `<server>`（`create-server.sh` が書き込む `LEVEL`）に切り替わります。`--force` は受け付けられますが無視されます。
7. **`worlds/.locks` は無視する**: mcctl はこれを読み取り、書き込み、作成、削除のいずれも行いません。`mcctl init` はこれを作成しなくなります。ユーザーが削除しても問題ありません。
8. **重複は報告のみ行い、修正はしない**: `mcctl world list`、`GET /api/worlds`（`assignmentWarnings`）、コンソールのワールドページで報告されます。起動処理は変更されません。
9. **`lock.sh` と `lock.bats` を削除する。** `mcctl.sh world` は、#734 で `mcctl.sh` が削除されるまで削除メッセージを表示していました。
10. **`world delete --force` はサーバーが使用中のワールドを削除しなくなる**。`--force` は確認プロンプトを省略するだけです。
11. **CLI/API による同時変更**: チェックと書き込みの間の競合状態は許容します（人間による操作で、ミリ秒単位の時間幅のため）。結果は `findDuplicates` が報告します。ミューテックスファイルは使用しません。

## 割り当てモデル

| ケース | ルール |
|------|------|
| 通常のサーバー | `resolveWorldName(env)` を保持します。`LEVEL` が未設定の場合は `world` を保持します。 |
| ワールドフォルダー | 1 つのワールド名は `<w>`、`<w>_nether`、`<w>_the_end` の 3 つのフォルダーを対象とします（ワールドを削除すると 3 つすべてが削除されます）。保持側はその `LEVEL` と `LEVEL_nether`/`LEVEL_the_end` を対象とし、2 つの名前がフォルダーを共有する場合は競合となります。`holdersOf`、削除、リセット、`listWorlds().servers`、重複レポートはすべてこの 1 つのルールを使用するため、使用中の `w` の `w_nether` の削除、`LEVEL=w_nether` が使用中の場合の `w` の削除、レガシーの `LEVEL=w_nether` の `w_nether_nether` の削除はいずれも拒否されます。`assign` は `_nether` または `_the_end` で終わる名前を拒否します（`invalid_world`）。 |
| レガシー名 | `WORLD_NAME` は従来どおり読み取られ、ポートによって書き込まれることはありません。既存の値は `EXISTING_WORLD_NAME_PATTERN`（`/`、`\`、`.`/`..`、引用符、制御文字を含まない）でチェックされるため、`My World` や `world.old` などの名前は引き続き使用できます。新しい `LEVEL` は `WORLD_NAME_PATTERN` に一致する必要があります。 |
| 変数展開 | Compose は、引用符なしおよびダブルクォートで囲まれた env_file の値を変数展開しますが、シングルクォートで囲まれた値は展開しません。`LEVEL=${MC_WORLD:-x}` や `LEVEL="$W"` は未確定となり、`LEVEL='cash$world'` はリテラルの名前として扱われます。 |
| サーバー内部ワールド（D-1） | 有効な `EXTRA_ARGS` は、テンプレートの `env_file` の順序に従います。サーバーの `config.env` が優先され（空の値であっても）、それ以外の場合は `servers/global.env` が使用されます（値のない `EXTRA_ARGS` 行はプラットフォームの `.env` の値を取り、同じ変数展開チェックが適用されます）。`--universe /worlds`（末尾のスラッシュや `=` の有無を問わず）は `worlds/` を意味します。`--universe` がない場合、`/data` または `.` の場合は、ワールドが `servers/<n>/data/<LEVEL>` に存在することを意味します（`internal: true`）。それ以外の場所は未確定となります。内部ワールドを持つサーバーはその名前を**予約**し、#655 で移行されるまで `assign`/`release` はそのサーバーを拒否します（`internal_world`）。また、`worlds/<w>` の削除/リセットではそのサーバーは無視されます。 |
| サーバーディレクトリ | `ServerRepository.listNames` と同じフィルターです: `_` で始まらず、`config.env` を含むディレクトリが対象です。 |

## ポートとアダプター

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

- `checkAssign` の順序: `invalid_world`、`undetermined`、`server_not_found`、`internal_world`、`conflict`（内部ワールドを含む別の保持側）。`newServer`（create）は 2 つのサーバーチェックを省略します。
- `planRelease` の順序: `undetermined`、`not_assigned`、`conflict`（重複）、`internal_world`、`default_world`、その後 `checkAssign(fallback, holder)`。ユースケースは `worlds/<holder>` が既に存在するかどうか（`fallbackExists`）を報告します。存在もせず割り当てもされていないワールドの解放は「not found」となります。
- `checkReset` の順序: `undetermined`、`server_not_found`、`internal_world`、`conflict`（そのファミリーの、内部ワールドでない別の保持側）。
- **アダプター**: `ConfigEnvWorldAssignmentAdapter(paths)` は `parseEnvDocument` で読み取り、`applyEnvChanges` + `writeFileAtomic` で `LEVEL` を書き込み、ファイルモードを維持します。その他の行はバイト単位で同一に保たれます。`server_running` はアダプターではなくユースケースが発生させます。
- **重要な箇所ではすべて同じパーサーを使用する**: API のリセットルートは `planWorldReset` が返すワールドを消去し、`listWorlds().servers` も同じスナップショットから取得されるため、引用符付きやコメント付きの `LEVEL` もチェックと実際の処理で同じように読み取られます。API の `ConfigService` の表示用パーサーは #656 まで残ります。

### 互換性（v2.x、#715）

- コンストラクターには、末尾に省略可能なパラメーターのみが追加されます: `WorldManagementUseCase(…, assignments?, runtime?)`、`CreateServerUseCase(…, modSource?, assignments?)`、`ConfigSnapshotUseCaseImpl(…, collector, assignments?, runtime?)`、`WorldRepository(paths?, assignments?)`（デフォルト: config.env アダプター）。割り当てポートがない場合、すべての割り当て変更、ワールドの削除、サーバーの作成、`config.env` の復元が拒否されます（`undetermined`）。ランタイムポートがない場合、ワールドの変更が拒否されます。
- `IWorldManagementUseCase.assignWorldByName` に省略可能な `{ requireExisting }`（デフォルト `true`）が追加されます。結果には `errorCode` が追加され、`WorldReleaseResult` には `fallbackWorld` と `fallbackExists` が追加されます。`WorldManagementUseCase` には `planWorldReset` と `getAssignmentReport` が追加されます。
- `isLocked`/`lockedBy` は「割り当て済み」を意味するようになりました（`WorldRepository` は呼び出しごとに 1 つのスナップショットから `World.lockTo()` を設定します）。`findAllWithServerStatus` は、存在しないコンテナを `available` ではなく `stopped` にマッピングします。
- 非推奨（#736 で削除予定）: `IWorldAssignmentPort.getAssignment`、`IShellPort`/`ShellAdapter` の `worldAssign`、`worldRelease`、`worldList`（代替手段を示す失敗結果を返し、スクリプトは実行しません）、`serverStatus`、`WorldRepository.getLockStatus`（導出値、`pid` は undefined）、`WorldLockData`、`Paths.locks`、`Paths.lockFile`。

### コンポジションルート

| ルート | 配線 |
|------|--------|
| CLI `Container` | `worldAssignmentPort` と `containerRuntime` のゲッターを、`WorldRepository`、`WorldManagementUseCase`、`CreateServerUseCase`、`ConfigSnapshotUseCaseImpl` に渡します。 |
| API | コンテナプラグインはまだありません（D2）。`lib/world-use-case.ts`（`createWorldUseCase`、`worldFailure`）がアダプターと `DockerComposeRuntimeAdapter` を構築し、サーバー作成ルートは `checkAssign` 用にアダプターを構築し、`services/config-snapshot-service.ts` は両方のポートを渡します。D2 でこれらはプラグインに移されます。 |

## 強制ポイント（R1、R6、R7）

| エントリー | チェック |
|-------|-------|
| `mcctl create [--world W]`、対話式の作成 | `create-server.sh` の前に `checkAssign(snapshot, W ?? <name>, <name>, { newServer: true })` を実行します。空いている `worlds/<name>` の採用は引き続き許可されます。 |
| API `POST /api/servers` | 同じチェックです（`listWorlds()` ブロックとその `ShellAdapter` を置き換えます）。 |
| `mcctl world assign`、API `POST /api/worlds/:name/assign` | `assignWorldByName`: `checkAssign` → ランタイムチェック → `assignments.assign`。ワールドが `worlds/` に存在している必要があります。 |
| `mcctl config <srv> LEVEL\|WORLD_NAME <v>` | 有効なワールド（`LEVEL`、それ以外は `WORLD_NAME`）が変わる場合のみ: `assignWorldByName(newWorld, srv, { requireExisting: false })`。`LEVEL` が設定されている状態での `WORLD_NAME` は何も変更せず、従来どおり書き込まれます。 |
| `mcctl config <srv> EXTRA_ARGS <v>` | `checkConfigChange`（`checkConfigEnvChange`）: 変更後の `config.env` によってサーバーのワールドまたは場所（`--universe`）が変わる場合、`checkProposed` とサーバーの停止が必要です。API の PATCH config には `EXTRA_ARGS` フィールドはありません。 |
| `level` が変更された API PATCH `/api/servers/:name/config` | 他のフィールドが書き込まれる前に `assignWorldByName(level, name, { requireExisting: false })` を実行し、その後 `level` は設定の更新から除外されます。他のフィールドから `LEVEL` 行を挿入することはできません（#726）。 |
| `mcctl world new --server`、`serverName` を指定した API `POST /api/worlds` | ディレクトリを作成する**前に**ランタイムチェックと `checkAssign` を実行し、その後 `assignments.assign` を実行します。`start` は `runtime.start` を使用します。`SEED` は `LEVEL` と同じ `config.env` の書き込みで書き込まれます: `assignments.assign(world, server, { seed })`（#734）。config.env に保持できないシードは、ディレクトリの作成前に拒否されます。 |
| `mcctl world release`、API `POST /api/worlds/:name/release` | `planRelease` → 保持側のランタイムチェック → `assignments.release`。 |
| `mcctl world delete`、API `DELETE /api/worlds/:name` | `checkRemoval`: 内部ワールドでないサーバーがそのフォルダーのいずれかを使用している間、または未確定のものがある間は拒否されます。`--force`/`?force` でもこの制約は回避されなくなりました。 |
| API `POST /api/servers/:name/world/reset` | `planWorldReset`（`checkReset`）を実行し、ルートは返されたワールドを消去します。 |
| 設定スナップショットの復元（CLI、API `POST …/config-snapshots/:id/restore`） | `config.env`: `checkConfigEnvChange`（`preview` + `checkProposed`、および割り当てが変わる場合は `force` の指定にかかわらずランタイムチェック）。`docker-compose.yml`（js-yaml で解析）: `environment` で `LEVEL`、`WORLD_NAME` または `EXTRA_ARGS` を設定している場合、`/worlds` や `/data` のマッピング、`env_file` のリスト（またはその順序）が現在のファイルと異なる場合、または解析できない場合は拒否されます。API は 409 を返します。 |
| `EXTRA_ARGS` を変更または削除する API `PUT /api/platform-settings` | プラットフォームの値は、それを継承するサーバー（`servers/global.env` にキーのみがあり、独自の値を持たないサーバー）に反映されます。`previewPlatformEnv` + `checkSnapshotChange`: 割り当てが変わるすべてのサーバーは `checkProposed` を通過し、停止している必要があります。そうでない場合は `servers` を含む 409 を返します。補間された値では継承するサーバーが判定不能（undetermined）となるため、拒否されます。 |
| `mcctl migrate worlds` | ワールドデータを移動する前に、新しい `config.env` を先に作成し、`preview` + `checkProposed` で検査します。 |

- **ランタイムチェック**: `checkServerStopped(runtime, server)` は `runtime.getStatus('mc-<server>')` を呼び出します（D1 の命名規則。D4 で `ServerName` に切り替わります）。**既知の制限**: D1 では `not_found` が「ランタイムに到達できない」ことも意味するため、その場合はチェックを通過し、Docker に問い合わせできないときに稼働中のサーバーが変更される可能性があります。例外が発生した場合は `undetermined` にマッピングされます。今後の対応: #732 の厳密なランタイム参照がマージされたら、この呼び出しを置き換えます（A7、#669）。
- **結果と HTTP**: 結果には `errorCode` が含まれます。API ルートは `worldFailure` を使用します: `invalid_world` → 400、`server_not_found` またはワールドが存在しない場合 → 404、それ以外のコード → 409。メッセージには、ブロックしているサーバーと次に行うべき手順が示されます。
- `mcctl start`、API による起動、`startAll`、mc-router の自動起動は**ゲートされません**: 設定で R1 が強制されるようになると、2 つのサーバーが同じワールドを共有できるのは既存の重複がある場合のみであり、その場合は報告されます。

## `worlds/.locks` とバックアップ

- `.locks` を読み書きする処理はなく、`WorldRepository.delete` もロックファイルを削除しなくなりました。既存のファイルは無害であり（`listNames` はドットディレクトリをスキップします）、`rm -rf worlds/.locks` を実行しても安全です。ダウングレードも無害です。旧ロックコードは何も強制していなかったためです。
- バックアップ（#732）: `.locks` は除外リストに残しておいてください。これにより、バックアップ、復元、作成、削除のいずれの対象にもなりません。`worlds/` を復元しても `servers/*/config.env` には影響しないため、割り当ては復元後も保持されます。

## レポートとコンソール

- `mcctl world list` は `assigned: a, b`（または `unassigned`）を表示し、重複したワールドごと、および判定不能なサーバーごとに警告を 1 件ずつ出力します（`formatAssignmentWarnings`。`--json` の出力は変更なし、警告は stderr に出力）。`mcctl status` は変更されていません（#655）。
- `GET /api/worlds` に `assignmentWarnings: string[]`（同じテキスト）が追加されます。`POST /api/worlds/:name/release` は `fallbackWorld` と `fallbackExists` を返します。
- コンソール: ワールドページは `assignmentWarnings` を 1 つの警告 `Alert` に表示します。`WorldCard` は割り当て済みのワールドに「Assigned」ラベルを付け、重複している場合は「Assigned to N servers」と表示します。`AssignWorldDialog` では稼働中のサーバーが選択できなくなります。BFF は API レスポンス全体をそのまま転送します。

## テスト

- `lock.bats` は置き換えられました: 「別のサーバーは保持中のロックを取得できない」→ R1 の `conflict` テスト（アダプター、ユースケース、API、CLI）、unlock/force → `release` テスト、古いロック → `undetermined` テスト（TTL なし）。
- ドメイン（`worldAssignment.test.ts`）、一時ディレクトリ上のアダプター（`ConfigEnvWorldAssignmentAdapter.test.ts`: global.env/.env の継承、`--universe` の配置場所、補間、EISDIR）、モックポートを使ったユースケース、API ルート（`worlds-assignment.test.ts`、`server-config.test.ts`、`servers-world-validation.test.ts`、`config-snapshots.test.ts`）、CLI コマンド（`world-assignment.test.ts`）、コンソールコンポーネント。

## 結果

- **+** 信頼できる情報源が 1 つになります。TTL も古いロックもなく、バックアップや k8s ボリュームへの移行が必要なロックファイルもありません。
- **+** ルールは純粋関数であるため、ServerSpec や k8s アダプター（D5、#641）は読み取りと書き込みだけを再実装すれば済みます。
- **−** 壊れた、または補間を含む `config.env` が 1 つでもあると、修正されるまですべての割り当て変更がブロックされます（意図的な仕様、R7）。
- **−** プロセス間の競合は防止せず、許容しています。#732/#669 までは、Docker に問い合わせできない場合にランタイムチェックが通過します。
- **−** 既存の重複は、ユーザーが解消するまで稼働し続けます。
