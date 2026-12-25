# 監査ログの管理

監査ログは Minecraft サーバー上で実行された操作を記録し、トラブルシューティングやセキュリティ監査のためのアクティビティ履歴を提供します。

## 概要

CLI と mcctl-api（Web コンソールも提供します）は、たとえば次のような操作について監査ログのエントリを書き込みます:

- **サーバー**: 作成、削除、起動、停止、再起動、設定およびホスト名の変更
- **プレイヤー**: 参加、退出、ホワイトリスト、BAN/BAN 解除、op/deop と OP レベル、キック
- **ワールド、Mod など**: ワールドの変更とマップのレンダリング、Mod、playit.gg、Tailscale サイドカーの変更、ルーターの再起動、プラットフォーム設定、ファイルブラウザーの操作、バックアップおよび設定スナップショットのスケジュール
- **監査メンテナンス**: ログの削除（パージ）操作

ログは SQLite データベース `<root>/data/audit.db`（デフォルト `~/minecraft-servers/data/audit.db`）に保存されます。古いエントリは、`mcctl audit purge` を実行した場合、または [自動クリーンアップ](#configuration) が有効な場合にのみ削除されます。

### パスワード { #passwords }

パスワード、トークン、キーは、エントリを保存する前に `details` と `error_message` の中で `***` に置き換えられます。変更した設定の名前は `changedFields` にそのまま残ります。フィールド名と一般的な表記をもとに判定するため、自由に書かれた文章の中のパスワードは検出できません。

!!! warning "mcctl 3.6.2 以前でパスワードを変更したことがある場合"
    Web コンソールまたは API で `rconPassword` や `websocketPassword` を変更すると、変更前と変更後の値が平文で保存されていました。新しいバージョンでは表示時に値が隠されますが、`audit.db` とそのバックアップ、以前エクスポートしたファイルには値が残っています。先にアップグレードしてから、該当するパスワードをもう一度変更してください。古いエントリは `mcctl audit purge` または [自動クリーンアップ](#configuration) で削除されますが、削除したデータがデータベースファイル内にしばらく残ることがあります。

### プレイヤーの接続

`player.join` と `player.leave` は Minecraft サーバーへの接続を記録します。サーバー名や、`player:Steve` などの記録されたアクターで絞り込むことができます。

```bash
mcctl audit list --action player.join --target survival
mcctl audit list --action player.leave --actor player:Steve
```

`mcctl audit list` と `mcctl audit stats` はどちらも、監査データベースを照会する前に最近のコンテナログの同期を試みます。これは CLI のみのインストールでも機能します。Docker やセッションデータベースが利用できない場合でも、監査データベースにアクセスできれば、既存の監査履歴は読み取られます。

切断ではコンテナログのタイムスタンプが使用され、`cause: "disconnect"` が設定されます。最後のログ読み取り後もセッションが開いたままサーバーが停止した場合は、検出された停止時刻が使用され、`cause: "server_stop"` が設定されます。対応するセッションが存在する場合、退出レコードには `joinedAt` と `durationSeconds` が含まれます。

## コマンド

### `mcctl audit list`

監査ログを一覧表示します（フィルタリングは任意）。

**構文**:
```bash
mcctl audit list [options]
```

**オプション**:

| オプション | 型 | 説明 |
|--------|------|-------------|
| `--limit <number>` | number | 表示するログの最大件数（デフォルト: 50） |
| `--action <action>` | string | アクションの種類で絞り込みます |
| `--actor <actor>` | string | アクションの実行者で絞り込みます |
| `--target <name>` | string | 対象のサーバー名/プレイヤー名で絞り込みます |
| `--status <status>` | success\|failure | 操作のステータスで絞り込みます |
| `--from <date>` | ISO date | 開始日（例: 2026-01-01） |
| `--to <date>` | ISO date | 終了日 |

**アクションの種類**:

`--action` には `server.create` や `player.whitelist.add` のような完全な名前を指定します:

| プレフィックス | アクション |
|--------|---------|
| `server.` | `create`, `delete`, `start`, `stop`, `restart`, `config`, `hostname` |
| `server.` | `rcon` (mcctl-api が記録するため、Web コンソール、API 呼び出し、MCP サーバーのコマンドだけが残ります。`details.command` にはパスワードを伏せたコマンドが入ります。ローカルの `mcctl exec` は記録しません) |
| `player.` | `join`, `leave`, `whitelist.add`, `whitelist.remove`, `whitelist.toggle`, `ban`, `unban`, `op`, `op.level`, `deop`, `kick` |
| `world.` | `create`, `delete`, `assign`, `release`, `map.render` |
| `mod.` | `add`, `remove` |
| `playit.` | `start`, `stop` |
| `router.` | `restart` |
| `tailscale.` | `setup`、`start`、`stop`（mcctl-api によって記録されるため、Web コンソールおよび API 呼び出しで記録されます。`mcctl tailscale` では記録されません） |
| `platform.` | `settings.update` |
| `file.` | `read`, `write`, `delete`, `mkdir`, `rename`, `upload`, `download` |
| `backup.` | `push`, `restore` (mcctl-api のみが記録します) |
| `backup.schedule.` | `create`, `update`, `delete`, `enable`, `disable`, `run` |
| `config.snapshot.` | `create`, `delete`, `restore` |
| `config.snapshot.schedule.` | `create`, `update`, `delete`, `enable`, `disable` |
| `audit.` | `purge` |

**例**:

```bash
# 最近のログ 50 件を一覧表示します（デフォルト）
mcctl audit list

# 最新のログ 100 件を一覧表示します
mcctl audit list --limit 100

# サーバー作成イベントのみを表示します
mcctl audit list --action server.create

# 特定ユーザーのすべてのアクションを表示します
mcctl audit list --actor cli:local

# 失敗した操作を表示します
mcctl audit list --status failure

# 特定のサーバーのログを表示します
mcctl audit list --target myserver

# 日付範囲によるクエリ
mcctl audit list --from 2026-01-01 --to 2026-01-31

# フィルターの組み合わせ
mcctl audit list --action server.start --status failure --limit 20
```

**出力形式**:

エントリは新しい順に表示され、時刻はシステムのロケール形式で表示されます。

```
Audit Logs (25 entries):

2/5/2026, 2:32:15 PM server.create             cli:local       server:myserver      success
2/5/2026, 2:30:45 PM player.whitelist.add      web:admin       player:Steve         success
2/5/2026, 2:28:10 PM server.start              api:service     server:survival      failure
```

---

### `mcctl audit stats`

監査ログの統計概要を表示します。

**構文**:
```bash
mcctl audit stats
```

**出力**:
```
Audit Log Statistics:

Total Logs: 1234
Success: 1180
Failure: 54


By Action:

  server.start                   456
  server.stop                    432
  player.whitelist.add           123
  server.create                   89
  player.ban                      45
  ...


By Actor:

  cli:local            678
  web:admin            456
  api:service          100
```

**ユースケース**:
- 最も頻繁に行われる操作の監視
- 最もアクティブなユーザーの特定
- 失敗率の追跡
- 監査コンプライアンスのレポート作成

---

### `mcctl audit purge`

古い監査ログを削除して、データベースの容量を解放します。

**構文**:
```bash
mcctl audit purge [options]
```

**オプション**:

| オプション | 型 | 説明 |
|--------|------|-------------|
| `--days <number>` | number | N 日より古いログを削除します（デフォルト: 90） |
| `--before <date>` | ISO date | 指定した日付より前のログを削除します |
| `--dry-run` | boolean | 実際には削除せずにプレビューします |
| `--force` | boolean | 確認プロンプトをスキップします |

**例**:

```bash
# 90 日より古いログを削除します（確認あり）
mcctl audit purge

# 30 日より古いログを削除します
mcctl audit purge --days 30

# 特定の日付より前のログを削除します
mcctl audit purge --before 2026-01-01

# 削除される内容をプレビューします
mcctl audit purge --days 60 --dry-run

# 確認なしで強制的に削除します
mcctl audit purge --days 180 --force
```

**出力**:
```
[DRY RUN] Would delete 234 audit logs older than 2025-11-07T00:00:00.000Z

# Or with actual deletion:
✓ Deleted 234 audit logs
```

**注意**: パージ操作自体も監査ログに記録されます。

---

## 設定 {#configuration}

自動クリーンアップは 2 つの環境変数で設定します:

```bash
# ~/minecraft-servers/.env

# 古いログを自動で削除します（デフォルト: 有効）。ログを無期限に保持する場合は false に設定します
AUDIT_AUTO_CLEANUP=true

# 保持期間（日数、デフォルト: 90）
AUDIT_RETENTION_DAYS=90
```

**AUDIT_AUTO_CLEANUP**:
- 未設定、または `false` 以外の値（デフォルト）: `AUDIT_RETENTION_DAYS` より古いエントリは、データベースを開いたときと、新しいエントリの書き込み中（新しいエントリ 100 件ごと、または前回のクリーンアップから 24 時間後）に削除されます。このデフォルトを持つバージョンへのアップグレード後の初回起動時には、90 日より古いエントリが削除されます
- `false`: 自動クリーンアップは行われません。`mcctl audit purge` を使用してください

mcctl-api は両方の変数を `<root>/.env` から読み込むため、クリーンアップは mcctl-api で実行されます。CLI はシェル環境からのみこれらの変数を読み込みます。

**AUDIT_RETENTION_DAYS**:
- 自動クリーンアップまで監査ログを保持する日数
- デフォルト: 90 日
- 推奨: コンプライアンス要件に応じて 30～180 日

## ストレージ

**データベースの場所**:
```
~/minecraft-servers/data/audit.db
```

**スキーマ**:
```sql
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_name TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL CHECK(status IN ('success', 'failure')),
  error_message TEXT,
  timestamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target ON audit_logs(target_type, target_name);
CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp);
CREATE INDEX IF NOT EXISTS idx_audit_logs_status ON audit_logs(status);
```

**Details フィールド**:
JSON エンコードされた追加のコンテキスト情報です。例:

```json
// Server creation
{
  "type": "PAPER",
  "version": "1.21.1",
  "memory": "4G"
}

// Player ban
{
  "server": "survival",
  "reason": "Griefing"
}

// Audit purge
{
  "deletedCount": 234,
  "cutoffDate": "2025-11-07T00:00:00.000Z"
}
```

## ベストプラクティス

### 保持ポリシー

| 環境 | 推奨保持期間 | 理由 |
|-------------|----------------------|--------|
| 開発 | 30 日 | テストが頻繁で、重要度が低いため |
| ステージング | 60 日 | 本番前の検証 |
| 本番 | 90～180 日 | コンプライアンス、トラブルシューティング |
| コンプライアンス重視 | 365 日以上 | 法規制上の要件 |

### 定期的な確認

```bash
# 失敗の週次レビュー
mcctl audit list --status failure --limit 100

# 月次統計レポート
mcctl audit stats > monthly-audit-$(date +%Y-%m).txt

# 四半期ごとのクリーンアップ
mcctl audit purge --days 180 --dry-run
```

### トラブルシューティング

**最近のサーバー障害を確認する**:
```bash
mcctl audit list --action server.start --status failure --limit 10
```

**サーバーを削除したユーザーを特定する**:
```bash
mcctl audit list --action server.delete --target myserver
```

**プレイヤー管理のアクティビティを追跡する**:
```bash
mcctl audit list --action player.ban
mcctl audit list --action player.whitelist.add --actor web:admin
```

## 関連項目

- [REST API - 監査ログ](../api/endpoints.md#audit-logs)
- [Web コンソール - 監査ログ UI](../console/audit-log-ui.md)
- [トラブルシューティング](../troubleshooting/index.md)
