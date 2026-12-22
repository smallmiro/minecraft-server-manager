# API エンドポイントリファレンス

mcctl-api のすべてのルートを領域ごとにまとめています。認証、エラー形式、Server-Sent Events（SSE）については [REST API Overview](index.md) でまとめて説明しており、このページでは各ルート固有の事項を記載します。

- **ベース URL**: `http://localhost:5001`。以下のパスは完全なパスです。レガシーの `/servers/:id/console/exec` のみ `/api` プレフィックスがありません。
- **認証**: `api-key` および `combined` モードでは `X-API-Key: <key>` を送信してください（[Authentication](index.md#authentication)）。`X-Role: admin` が必要なルートはその旨を記載しています。
- **ボディ** は、ルートで特に記載がない限り JSON です。

## 規約 { #conventions }

- **サーバー名。** `/api/servers/:name/...` の `:name` は `mc-` プレフィックスを除いたサーバー名です（コンテナ `mc-survival` なら `survival`）。既存のサーバー名は、英字または数字で始まる、英字・数字・`_`・`-` からなる最大 64 文字の名前の場合があります。新しいサーバーは [POST /api/servers](#post-apiservers) のより厳しいルールに従います。サーバーを指定するリクエストフィールド（`serverName`）も同じ名前を受け取り、コンテナ名は受け取りません。
- **ワールド名。** `/api/worlds/:name/...` の `:name` は `worlds/` 直下のディレクトリです。各ワールドのルートには、受け付ける名前が記載されています。
- **バリデーション。** ボディ、クエリ、パスの値が記載された型、範囲、パターンから外れている場合、ルートの実行前に `400` が返されます（[Errors](index.md#errors)）。
- **`config.env` に書き込まれる値**（シード、MOTD、Mod のスラッグ、その他の自由記述テキスト）は、改行を含む制御文字を含む場合、または引用符やバッククォートで始まる場合、`400` で拒否されます。
- **`server.yaml` を介した書き込み。** サーバーの設定を変更するルート（設定、ホワイトリストのオン/オフ、ホスト名、Mod、ワールドの割り当て）は `servers/<name>/server.yaml` を更新し、そこから `config.env` とサーバーの `docker-compose.yml` を生成します。生成された `docker-compose.yml` が手動で編集されている場合など、その書き込みが拒否されたときは `409` を返します（[server.yaml](../configuration/server-yaml.md)）。

---

## ヘルスチェック { #health }

### GET /health

サービスのステータスを返します。`AUTH_EXCLUDE_PATHS` を変更しない限り、認証は不要です。

```json
{
  "status": "ok",
  "timestamp": "2026-10-25T10:30:00.000Z"
}
```

mcctl-api の実行中は、常に `200` を返します。

---

## サーバー { #servers }

### GET /api/servers

すべてのサーバーを一覧表示します。対象は、`config.env` を持つ `servers/` 配下のディレクトリと、`mc-router` 以外のすべての `mc-*` コンテナです。

**クエリパラメーター**:

| パラメーター | 型 | 説明 |
|-----------|------|-------------|
| `include` | string | 任意。`summary` を指定すると、サーバーごとに `type`、`version`、`memory`、`players`、`stats` が、トップレベルに `totals` が追加されます。その他の値では `400` が返されます。 |

**レスポンス**:

```json
{
  "servers": [
    {
      "name": "survival",
      "container": "mc-survival",
      "status": "running",
      "health": "healthy",
      "hostname": "survival.192.168.1.100.nip.io"
    }
  ],
  "total": 1
}
```

| フィールド | 説明 |
|-------|-------------|
| `name` | サーバー名 |
| `container` | コンテナ名（`mc-<name>`） |
| `status` | コンテナの状態（下記参照） |
| `health` | `healthy`、`unhealthy`、`starting`、`none` または `unknown` |
| `hostname` | サーバーの `mc-router.host` ラベル。複数のホスト名がある場合はカンマ区切り、ない場合は `-` |

**ステータスの値**:

| ステータス | 説明 |
|--------|-------------|
| `running` | コンテナが実行中です |
| `exited` | コンテナが停止しています |
| `created` | コンテナは作成済みですが、起動していません |
| `paused` | コンテナが一時停止中です |
| `restarting` | コンテナが再起動中です |
| `dead` | Docker がコンテナを dead と報告しています |
| `not_created` | サーバーディレクトリは存在しますが、コンテナがありません（`health` は `none`、`hostname` は `-`） |

**`include=summary` 指定時のレスポンス**:

`include` を省略した場合、上記のデフォルトのレスポンスは変わりません。

```json
{
  "servers": [
    {
      "name": "survival",
      "container": "mc-survival",
      "status": "running",
      "health": "healthy",
      "hostname": "survival.192.168.1.100.nip.io",
      "type": "PAPER",
      "version": "1.21.1",
      "memory": "4G",
      "players": {
        "online": 3,
        "max": 20,
        "players": ["Player1", "Player2", "Player3"]
      },
      "stats": {
        "memoryUsage": 2254857830,
        "memoryLimit": 4294967296
      }
    }
  ],
  "total": 1,
  "totals": {
    "playersOnline": 3,
    "playersMax": 20,
    "running": 1
  }
}
```

!!! note "サマリーの動作"
    - `type`、`version`、`memory` はサーバーの `config.env` から取得されます。
    - `players` と `stats` は実行中のサーバーについてのみ返されます。RCON の問い合わせが失敗またはタイムアウトした場合、`players` は `null` になります。`docker stats` が時間内に応答しない場合、`stats`（`memoryUsage`、`memoryLimit`、バイト単位）は省略されます。
    - 実行中のサーバーでは、RCON と stats は約 2 秒（RCON）と約 3 秒（stats）のタイムアウトで並行して実行されるため、応答の遅いサーバーがあっても、そのサーバーが `players: null` になる（または `stats` がなくなる）だけです。
    - 結果はサーバーごとに約 10 秒間キャッシュされます。
    - `totals.playersOnline` と `totals.playersMax` は、プレイヤー数が判明しているサーバーのみを合計します。`totals.running` は実行中のサーバーの数です。

---

### GET /api/servers/:name

1 つのサーバーの詳細を返します。

```json
{
  "server": {
    "name": "survival",
    "container": "mc-survival",
    "status": "running",
    "health": "healthy",
    "hostname": "survival.192.168.1.100.nip.io",
    "type": "PAPER",
    "version": "1.21.1",
    "memory": "4G",
    "uptime": "2d 5h 30m",
    "uptimeSeconds": 192600,
    "players": {
      "online": 3,
      "max": 20,
      "players": ["Player1", "Player2", "Player3"]
    },
    "stats": {
      "memoryUsage": 2254857830,
      "memoryLimit": 4294967296,
      "memoryPercent": 52.5,
      "cpuPercent": 15.2
    },
    "worldName": "survival",
    "worldSize": "1.2 GB",
    "playitDomain": null
  }
}
```

| フィールド | 説明 |
|-------|-------------|
| `type`, `version`, `memory` | `config.env` の `TYPE`、`VERSION`、`MEMORY` |
| `uptime`, `uptimeSeconds` | コンテナが起動してからの時間。実行中のみ |
| `players` | RCON の `list` で取得したオンラインプレイヤー。サーバーが実行中で RCON が応答する場合のみ |
| `stats` | `docker stats` から取得: メモリ使用量と上限（バイト単位）、メモリと CPU の使用率（パーセント）。サーバーの実行中のみ |
| `worldName` | `config.env` の `LEVEL`（またはレガシーの `WORLD_NAME`）。どちらも未設定の場合は `world` |
| `worldSize` | `worlds/<worldName>` のサイズ。ディレクトリが存在しない場合は `0 B` |
| `playitDomain` | `config.env` の `PLAYIT_DOMAIN`、または `null` |

コンテナのないサーバーは、`config.env` をもとに `status: "not_created"` として返されます。その際、`TYPE`、`VERSION`、`MEMORY` が未設定であれば、それぞれ `PAPER`、`LATEST`、`2G` と表示されます。

**エラー**: コンテナも `servers/<name>/config.env` も存在しない場合は `404`。

---

### GET /api/servers-status

すべてのサーバーの現在のステータスを返します。`follow=true` を指定するとストリーミングします。

**クエリパラメーター**:

| パラメーター | 型 | デフォルト | 説明 |
|-----------|------|---------|-------------|
| `follow` | boolean | `false` | SSE としてストリーミングします |
| `interval` | integer | `5000` | ストリームのポーリング間隔（ミリ秒、1000～60000） |

**レスポンス**:

```json
[
  {
    "serverName": "survival",
    "status": "running",
    "health": "healthy",
    "timestamp": "2026-10-25T10:30:00.000Z"
  }
]
```

ここでの `status` は簡略化されています: `running`、`exited`、`created`、`stopped`（一時停止、dead、またはコンテナなし）、`unknown`（再起動中または認識不能）。`health` は `healthy`、`unhealthy`、`starting`、`none` または `unknown` です。

**ストリーム**: `interval` ごとにサーバー 1 台につき 1 つの `server-status` イベントを送信し、30 秒ごとに `: heartbeat` を送信します。

```
event: server-status
data: {"serverName":"survival","status":"running","health":"healthy","timestamp":"2026-10-25T10:30:00.000Z"}
```

---

### GET /api/servers/:name/status

1 台のサーバーについて、[GET /api/servers-status](#get-apiservers-status) と同じステータスオブジェクトを返します。同じ `follow` と `interval` パラメーターを受け取り、ストリームは `interval` ごとに `server-status` イベントを送信します。

**エラー**: サーバーが存在しない場合は `404`。

---

### POST /api/servers

サーバーを作成します: `servers/<name>/`（`server.yaml`、`config.env`、`docker-compose.yml` を含む）を書き込み、ホストのアドレスが判明している場合は `/etc/avahi/hosts` に `<name>.local` を追加し、コンテナを起動します。

**リクエストボディ**:

```json
{
  "name": "newserver",
  "type": "PAPER",
  "version": "1.21.1",
  "memory": "4G",
  "seed": "12345",
  "autoStart": true
}
```

| フィールド | 型 | 必須 | 説明 |
|-------|------|----------|-------------|
| `name` | string | はい | 2～32 文字: 先頭は英小文字、以降は英小文字、数字、単一のハイフン（末尾のハイフンと `--` は不可）。`router` は予約済み |
| `type` | string | いいえ | `PAPER`（デフォルト）、`VANILLA`、`FORGE`、`FABRIC`、`SPIGOT`、`NEOFORGE`、`MODRINTH` または `AUTO_CURSEFORGE` |
| `version` | string | いいえ | `1.21.1` などの Minecraft バージョン、`LATEST`、またはスナップショット ID（英字、数字、`.`、`_`、`-`、最大 64 文字）。デフォルトは `LATEST`。`MODRINTH` と `AUTO_CURSEFORGE` では、指定しない限り `VERSION` は書き込まれません |
| `memory` | string | いいえ | `4G` や `512M` などの JVM メモリ。デフォルトは `4G`、`MODRINTH` と `AUTO_CURSEFORGE` では `6G` |
| `seed` | string | いいえ | ワールドのシード（最大 256 文字） |
| `worldUrl` | string | いいえ | ダウンロードするワールド ZIP の URL |
| `worldName` | string | いいえ | `worlds/` 内の既存のワールド（英字、数字、`-`、`_`） |
| `autoStart` | boolean | いいえ | ファイルの書き込み後にコンテナを起動します（デフォルト `true`） |
| `sudoPassword` | string | いいえ | `/etc/avahi/hosts` に `<name>.local` を追加するための sudo パスワード（書き込み専用）。sudo にパスワードが不要な場合は不要です |
| `modpack` | string | `MODRINTH`、`AUTO_CURSEFORGE` で必須 | Modrinth の MOD パック のスラッグ、ID または URL |
| `modpackVersion` | string | いいえ | Modpack のバージョン（最大 128 文字） |
| `modLoader` | string | いいえ | `forge`、`fabric`、`neoforge` または `quilt` |
| `excludeFiles` | string[] | いいえ | 除外する Mod（最大 100 個、英字、数字、`.`、`_`、`-`）。`MODRINTH_EXCLUDE_FILES` または `CF_EXCLUDE_MODS` に書き込まれます |

`seed`、`worldUrl`、`worldName` のうち、指定できるのは最大 1 つです。

**クエリパラメーター**:

| パラメーター | 型 | デフォルト | 説明 |
|-----------|------|---------|-------------|
| `follow` | boolean | `false` | 1 つの JSON 応答の代わりに、進捗を SSE で報告します |

**レスポンス（201）**:

```json
{
  "success": true,
  "server": {
    "name": "newserver",
    "container": "mc-newserver",
    "status": "starting"
  }
}
```

コンテナが起動された場合、`server.status` は `starting` になります。`autoStart` が `false` の場合、または起動が完了しなかった場合は `created` になります。後者の場合、レスポンスには `warning` も含まれます:

- 初回起動に失敗した: `warning` にエラーが入ります。サーバーは保持されるため、後で `POST /api/servers/:name/start` で起動してください。
- 120 秒経ってもコンテナの起動が完了しなかった（初回起動ではイメージの pull や mod のダウンロードが行われることがあります）: その旨が `warning` に示され、起動はバックグラウンドで継続します。

**エラー**:

| ステータス | 条件 |
|--------|------|
| `400` | ボディが不正; `modpack` なしの `MODRINTH` または `AUTO_CURSEFORGE`; modpack が提供していない `modLoader` と `version`（両方が送信され、かつ Modrinth が応答した場合のみ確認）; `seed`、`worldUrl`、`worldName` のうち 2 つ以上を指定; `worldName` が見つからない; サーバーファイルに保持できない値 |
| `409` | サーバーがすでに存在する; 使用予定のワールド（`worldName`、未指定時は `<name>`）が別のサーバーで使用されている; 別のサーバーの `config.env` を読み取れない（[ワールド割り当てのルール](#world-assignment-rules)） |
| `500` | 作成に失敗した; `message` は `Failed to create server:` で始まります |

**ストリーミング（`follow=true`）。** 上記のチェックの後、レスポンスは `text/event-stream` に切り替わり、型付きメッセージを送信します:

```
data: {"type":"server-create","data":{"status":"initializing","message":"Initializing server creation..."}}
data: {"type":"server-create","data":{"status":"creating","message":"Creating server directory..."}}
data: {"type":"server-create","data":{"status":"configuring","message":"Registering mDNS hostname..."}}
data: {"type":"server-create","data":{"status":"starting","message":"Starting container..."}}
data: {"type":"server-create-log","data":{"log":"..."}}
data: {"type":"server-create","data":{"status":"completed","message":"Server created successfully","server":{"name":"newserver","container":"mc-newserver","status":"starting"}}}
```

初回起動に失敗した場合、`completed` は `Server created, but it did not start` となり、`server.status` は `created`、さらに `warning` が追加されます。その他の失敗は `{"status": "error", "message": "Server creation failed: ..."}` で終了します。ストリームは起動全体の完了まで（最大 30 分）待機します。クライアントが切断してもサーバーは作成されます。

作成および削除リクエストは mcctl-api 内で 1 件ずつ実行され、リクエストは先行するリクエストの完了を待ちます。作成のたびに `server.create` 監査エントリーが書き込まれます。

---

### DELETE /api/servers/:name

サーバーを削除します。コンテナは実行中であっても停止・削除されます。

**クエリパラメーター**:

| パラメーター | 型 | デフォルト | 説明 |
|-----------|------|---------|-------------|
| `force` | boolean | `false` | 互換性のために受け付けますが、動作には影響しません |
| `deleteWorld` | boolean | `false` | サーバー内のワールド（`servers/<name>/data/<LEVEL>`）を `worlds/` に移動せず削除します。`worlds/` 内のワールドが削除されることはありません |

**リクエストボディ（任意）**:

| フィールド | 型 | 説明 |
|-------|------|-------------|
| `sudoPassword` | string | `/etc/avahi/hosts` から mDNS ホスト名 `<name>.local` を削除するための sudo パスワード（書き込み専用、ログには記録されません）。sudoers の `NOPASSWD` ルールがある場合は不要です |

デフォルトでは、サーバー内のワールドは `worlds/<LEVEL>` に移動されます。`worlds/` に同じ名前がすでに存在する場合や、サーバー内のワールドの場所を確実に特定できない場合（[`mcctl delete`](../cli/commands.md#mcctl-delete) を参照）、リクエストは `409` で失敗し、何も削除されません。Docker に問い合わせできない場合やコンテナを停止できない場合は、`500` で失敗し、何も削除されません。コンテナ削除後の `409`（たとえば別の mcctl プロセスが `servers/compose.yml` をロックしている場合や、ワールドの移動に失敗した場合）では、その旨と、すでに `worlds/` に移動されたワールド、および残りのクリーンアップ対象が示されます。サーバーはワールドの移動前に `servers/compose.yml` から外されるため、その間に起動リクエストでサーバーが復活することはありません。移動に失敗した場合は元に戻されます。別のプロセス（たとえば `mcctl delete`）が削除中のサーバーの削除は `409` で失敗します。`servers/compose.yml` に手書きの include エントリー（`<name>/docker-compose.yml` 以外のもの）があるサーバーも同様で、いずれも変更前に失敗します。削除前にバックアップは実行されません。

**例**:

```bash
curl -X DELETE "http://localhost:5001/api/servers/myserver" \
  -H "X-API-Key: mctk_xxx" \
  -H "Content-Type: application/json" \
  -d '{"sudoPassword": "your-sudo-password"}'
```

**レスポンス**:

```json
{
  "success": true,
  "server": "myserver",
  "message": "Server deleted successfully"
}
```

サーバーは削除されたものの mDNS ホスト名を削除できなかった場合、レスポンスに `warning` が追加されます（例: `"mDNS hostname myserver.local was not removed: sudo authentication failed; check the sudo password"`）。`servers/compose.yml` から外された後に `servers/<name>/` にファイルが残った場合（たとえばコンテナが root として書き込んだファイル）も同様です。サーバーは削除済みとして扱われ、`warning` で `sudo rm -rf` による削除が案内されます。両方の警告は `; ` で連結されます。

**エラー**: サーバーが存在しない場合は `404`。`409` と `500` は上記のとおりです。

削除は作成と合わせて 1 件ずつ実行され、それぞれ `server.delete` 監査エントリーが書き込まれます。

---

### POST /api/servers/:name/start

`MCCTL_ROOT` で `docker compose up -d mc-<name>` を実行してサーバーを起動します（タイムアウト 60 秒）。

**レスポンス**:

```json
{
  "success": true,
  "server": "survival",
  "action": "start",
  "timestamp": "2026-10-25T10:30:00.000Z",
  "message": ""
}
```

`message` には `docker compose` コマンドの標準出力が入ります。空の場合もあります。

**エラー** は同じオブジェクトで `success: false` となります:

| ステータス | 条件 | フィールド |
|--------|------|--------|
| `400` | 名前が既存名のルールに違反している（[規約](#conventions)） | `error` にルールの説明 |
| `500` | `docker compose` コマンドが失敗した（不明なサーバーの場合も含む） | `error`: コマンドのエラー; `message`: その標準エラー出力 |

名前チェックを通過した各リクエストは `server.start` 監査エントリーを書き込みます。

---

### POST /api/servers/:name/stop

`docker compose stop mc-<name>` でサーバーを停止します。レスポンスとエラーは [start](#post-apiserversnamestart) と同じで、`action: "stop"` となり、`server.stop` 監査エントリーが書き込まれます。

プラットフォームの `.env` で `BACKUP_AUTO_ON_STOP=true` が設定され、バックアップが構成されている場合、停止に成功するとバックグラウンドでワールドのバックアップも開始されます。その結果は mcctl-api のログに出力され、レスポンスには影響しません。mcctl-api はシャットダウン時に、このバックアップを最大 2 分間待機します。

---

### POST /api/servers/:name/restart

`docker compose restart mc-<name>` でサーバーを再起動します。レスポンスとエラーは [start](#post-apiserversnamestart) と同じで、`action: "restart"` となり、`server.restart` 監査エントリーが書き込まれます。

---

### POST /api/servers/:name/exec

`docker exec mc-<name> rcon-cli -- <command>` で RCON コマンドを実行します。`--` があるため、`-` で始まるコマンドもそのままサーバーに渡されます。

**リクエストボディ**:

```json
{
  "command": "list"
}
```

`command` は 1〜1024 文字です。

**レスポンス**:

```json
{
  "success": true,
  "output": "There are 3 of a max of 20 players online: Player1, Player2, Player3"
}
```

`output` は `rcon-cli` の標準出力をトリムしたものです。標準エラー出力は返されません。コンテナが存在する限り `success` は `true` となるため、`output` が空の場合は、サーバーが停止しているなどの理由でコマンドを実行できなかった可能性もあります。

**エラー**: コンテナが存在しない場合は `404`。

**よく使うコマンド**:

| コマンド | 説明 |
|---------|-------------|
| `list` | オンラインのプレイヤーを一覧表示 |
| `say <message>` | メッセージを全体に送信 |
| `give <player> <item> [count]` | プレイヤーにアイテムを付与 |
| `save-all` | ワールドを保存 |
| `whitelist add <player>` | ホワイトリストに追加 |
| `op <player>` | オペレーター権限を付与 |

---

### GET /api/servers/:name/logs

コンテナのログを返すか、ストリーミングします。

**クエリパラメーター**:

| パラメーター | 型 | デフォルト | 説明 |
|-----------|------|---------|-------------|
| `lines` | integer | `100` | 直近の行数（1〜10000） |
| `follow` | boolean | `false` | SSE としてストリーミングします |

**JSON レスポンス**:

```json
{
  "logs": "[10:30:15] [Server thread/INFO]: Player1 joined the game\n...",
  "lines": 100
}
```

`lines` は返された空でない行の数です。

**ストリーム（`follow=true`）。** まず直近の `lines` 行が送信され、その後は新しい行ごとに型付きメッセージとして送信されます。30 秒ごとに `: heartbeat` が送られます。`docker logs` が終了すると `connection-closed` メッセージが送信され、ストリームが閉じられます。

```
data: {"type":"server-log","data":{"log":"[10:30:15] [Server thread/INFO]: Player1 joined the game"}}

data: {"type":"connection-closed","data":{"timestamp":"2026-10-25T10:31:00.000Z"}}
```

**エラー**: コンテナが存在しない場合は `404`。`config.env` はあるがまだコンテナがないサーバーの場合も同様です。

---

## サーバー設定 { #server-configuration }

### GET /api/servers/:name/config

`config.env` からサーバーの設定を返します。各フィールドは 1 つの itzg 変数に対応します。たとえば `maxPlayers` は `MAX_PLAYERS`、`gameMode` は `MODE`、`level` は `LEVEL` に対応します。`config.env` に存在する変数のみが表示されます。古い `GAMEMODE` のみを持つサーバーでは、それが `gameMode` として返されます。`gameMode` を含む `PATCH` は `MODE` を書き込み、`GAMEMODE` を削除します。

```json
{
  "config": {
    "difficulty": "normal",
    "gameMode": "survival",
    "maxPlayers": 20,
    "motd": "Welcome to survival",
    "memory": "4G",
    "enableWhitelist": false
  }
}
```

| グループ | フィールド |
|-------|--------|
| ゲームプレイ | `difficulty`（`peaceful`、`easy`、`normal`、`hard`）、`gameMode`（`survival`、`creative`、`adventure`、`spectator`）、`maxPlayers`（1〜1000）、`pvp`、`forceGamemode`、`hardcore`、`allowFlight`、`allowNether`、`enableCommandBlock`、`spawnProtection`（0〜256）、`spawnAnimals`、`spawnMonsters`、`spawnNpcs` |
| ワールド | `motd`（最大 500）、`level`、`levelType`（`default`、`flat`、`largeBiomes`、`amplified`、`buffet`）、`seed`、`generateStructures`、`maxWorldSize`（1〜29999984）、`icon` |
| セキュリティ | `onlineMode`、`enableWhitelist`、`enforceWhitelist`、`enforceSecureProfile` |
| パフォーマンスと JVM | `memory`（例: `4G`）、`useAikarFlags`、`viewDistance`（2〜32）、`simulationDistance`（3〜32）、`maxTickTime`（-1 以上）、`initMemory`、`maxMemory`、`jvmXxOpts` |
| 自動一時停止と自動停止 | `enableAutopause`、`autopauseTimeoutEst`、`autopauseTimeoutInit`、`autopausePeriod`、`enableAutostop`、`autostopTimeoutEst`、`pauseWhenEmptySeconds` |
| システム | `tz`、`resourcePack`、`resourcePackSha1`、`resourcePackEnforce`、`resourcePackPrompt`、`enableRcon`、`rconPassword`、`rconPort`（1024〜65535）、`stopDuration`、`uid`、`gid` |
| リモートアクセス | `websocketConsole`、`websocketAddress`、`websocketPassword`、`websocketDisableAuthentication`、`websocketAllowedOrigins`、`websocketLogBufferSize`、`enableSsh` |
| 設定リポジトリ | `paperConfigRepo`、`pufferfishConfigRepo`、`purpurConfigRepo`、`serverPropertiesRepoUrl` |

**エラー**: サーバーまたはその `config.env` が存在しない場合は `404`。

さらに 2 つのフィールドが `server.yaml` から取得されます（spec を読み取れない場合は省略されます）: `proxyProtocol`（サーバーが PROXY protocol を受け付けるかどうか。未設定の場合は `false`）と `proxyProtocolSupported`（Paper、Purpur、Folia の場合は `true`）です。

---

### PATCH /api/servers/:name/config

上記フィールドの任意の組み合わせを変更します。

**リクエストボディ**:

```json
{
  "memory": "6G",
  "motd": "Welcome back"
}
```

**レスポンス**:

```json
{
  "success": true,
  "config": {
    "difficulty": "normal",
    "maxPlayers": 20,
    "memory": "6G",
    "motd": "Welcome back"
  },
  "restartRequired": true,
  "changedFields": ["memory", "motd"]
}
```

| フィールド | 説明 |
|-------|-------------|
| `config` | 変更後のすべての設定（`GET` と同じ形式） |
| `changedFields` | 値が変更されたフィールド |
| `restartRequired` | 変更されたフィールドが再起動後にのみ反映される場合は `true`（例: `memory`、`onlineMode`、`enableWhitelist`、`level`、`seed`、`rconPassword`、`tz`） |

`level` の変更はワールドの割り当てとして扱われます。値は英字、数字、`-`、`_` からなるワールド名である必要があり（既存のレガシー値を変更せずに送り返した場合は保持されます）、サーバーが停止している必要があり、他のサーバーがそのワールドを使用していてはなりません（[ワールド割り当てのルール](#world-assignment-rules)）。ワールドディレクトリはまだ存在していなくてもかまいません。

**エラー**: `400` 値または `level` が不正; `404` サーバーまたは `config.env` が見つからない; `409` ワールドの割り当てが拒否された、または `server.yaml` への書き込みが拒否された。

**実際のプレイヤー IP。** `proxyProtocol`（boolean）で、サーバーの PROXY protocol のオン・オフを切り替えます。この設定は `config.env` ではなく `server.yaml` に保存され、Paper、Purpur、Folia でのみ機能します。サポートされていないサーバータイプでは `400` となり、有効化には mc-router 1.56.0 以降が必要です（それ以外は `409`）。このときレスポンスには `proxyProtocol`、`recreateRequired`、`recreated`、`message` が追加され、停止中のサーバーの再作成に失敗した場合は `recreateWarning` が設定されます。停止中のサーバーは起動されずに再作成されます（`recreated: true`）。実行中のサーバーには変更が加えられません。`recreateRequired: true` の場合は `mcctl stop <name> && mcctl start <name>` を実行してください。単純な再起動では反映されず、プレイヤーが接続できなくなるためです。`paper-global.yml` への書き込みに失敗した場合は `500` が返されます。[PROXY protocol](../advanced/networking.md#real-player-ip-addresses-proxy-protocol) を参照してください。

変更のたびに、変更されたフィールドの旧値と新値を含む `server.config` 監査エントリーが書き込まれます。

---

### POST /api/servers/:name/world/reset

サーバーのワールドディレクトリ `worlds/<LEVEL>` の内容を削除し、次回起動時に新しいワールドが生成されるようにします。そのディレクトリ内の `.meta` ファイルは保持されます。

**レスポンス**:

```json
{
  "success": true,
  "message": "World data has been reset. Start the server to generate a new world.",
  "worldName": "survival"
}
```

**エラー**:

| ステータス | 条件 |
|--------|------|
| `400` | サーバー設定のワールド名が使用できない |
| `404` | サーバーまたはそのワールドディレクトリが存在しない |
| `409` | コンテナが実行中、一時停止中、再起動中、または created 状態; サーバーがワールドを `servers/<name>/data` 内に保持している; 別のサーバーが同じワールドを使用している; いずれかのサーバーの `config.env` を読み取れない |

リセットは `type: "reset"` を持つ `world.delete` 監査エントリーを書き込みます。

---

## ホスト名 { #hostnames }

### GET /api/servers/:name/hostnames

サーバーの `mc-router.host` ラベルのホスト名を一覧表示します。

```json
{
  "serverName": "survival",
  "hostnames": ["survival.local", "survival.192.168.1.100.nip.io", "play.example.com"],
  "systemHostnames": [
    { "hostname": "survival.local", "type": "system", "description": "mDNS (Local Network)" },
    { "hostname": "survival.192.168.1.100.nip.io", "type": "system", "description": "nip.io (192.168.1.100)" }
  ],
  "customHostnames": ["play.example.com"]
}
```

`<server>.local` と `<server>.<ip>.nip.io` はシステムホスト名で、それ以外はすべてカスタムホスト名です。

**エラー**: サーバーまたはその `docker-compose.yml` が存在しない場合は `404`。

---

### PUT /api/servers/:name/hostnames

カスタムホスト名をすべて置き換えます。システムホスト名は保持されます。

**リクエストボディ**:

```json
{
  "customHostnames": ["play.example.com"]
}
```

各ホスト名は英字、数字、`-`、`.` からなる 1〜253 文字で、小文字で保存され、重複は許されません。`<label>.local` および `<label>.<ip>.nip.io` の形式の名前はシステムホスト名であるため拒否されます。

**レスポンス**: [GET](#get-apiserversnamehostnames) のフィールドに加えて:

| フィールド | 説明 |
|-------|-------------|
| `success` | `true` |
| `recreateRequired` | 常に `true`: 新しいラベルはコンテナの再作成時に反映されます。[`POST .../hostnames/apply`](#post-apiserversnamehostnamesapply) を呼び出すか、サーバーを停止してから起動してください。再起動では反映されません |
| `playitDomain` | 変更後の `PLAYIT_DOMAIN`。引き続き一覧に含まれていればそのまま維持されます。削除された場合は、新たに追加されたホスト名が 1 つだけならそれに置き換えられ、それ以外はクリアされます。playit.gg ドメインを持たないサーバーは引き続きドメインなしのままです |

**エラー**: `400` ホスト名が不正または重複している; `404` サーバーまたは `docker-compose.yml` が見つからない; `409` `server.yaml` への書き込みが拒否された。

変更のたびに `server.hostname` 監査エントリーが書き込まれます。

### POST /api/servers/:name/hostnames/apply

保存された `docker-compose.yml` からサーバーのコンテナを再作成し、保存済みのホスト名を mc-router に適用します。Web Console では、ホスト名の保存後に **Apply now** からこれを呼び出します。リクエストボディはありません。

- **実行中** のサーバーは `docker compose up -d --force-recreate --no-deps` で再作成されます。サーバーは再起動し、プレイヤーは切断されます。
- **停止中** のサーバーは再作成のみ行われます（`--no-start`）。停止したままとなり、次回の接続時に mc-router が起動します。

```json
{ "success": true, "serverName": "survival" }
```

**エラー**: `404` サーバーが見つからない; `500` 再作成に失敗した（メッセージに compose の出力が含まれます）。この呼び出しは `details.applied` を `true` に設定した `server.hostname` 監査エントリーを書き込みます。

---

## Mod { #mods }

Mod はサーバーの `config.env` で管理され、Modrinth プロジェクトは `MODRINTH_PROJECTS` に保存されます。Mod のソースは `modrinth`（利用可能な唯一のソース）です。

### GET /api/servers/:name/mods

```json
{
  "mods": {
    "modrinth": ["sodium", "lithium"]
  }
}
```

`mods` はソースごとのスラッグを一覧表示します。何もない場合は `{}` です。

**エラー**: サーバーが存在しない場合は `404`。

---

### POST /api/servers/:name/mods

Mod を追加します。すでに一覧にあるスラッグはスキップされます。

**リクエストボディ**:

| フィールド | 型 | 必須 | 説明 |
|-------|------|----------|-------------|
| `slugs` | string[] | はい | Mod のスラッグ（1 つ以上） |
| `source` | string | いいえ | `modrinth`（デフォルト） |

**レスポンス**:

```json
{
  "success": true,
  "added": ["sodium"],
  "mods": ["lithium", "sodium"]
}
```

`added` は新しく追加されたスラッグ、`mods` はそのソースの全一覧です。

**エラー**: `400` `slugs` が空、または `config.env` に保持できないスラッグ; `404` サーバーまたは `config.env` が見つからない; `409` `server.yaml` への書き込みが拒否された。各リクエストは `mod.add` 監査エントリーを書き込みます。

---

### DELETE /api/servers/:name/mods/:slug

スラッグを、それを含むソースから削除します。

```json
{
  "success": true,
  "removed": "sodium"
}
```

**エラー**: `404` サーバー、`config.env`、またはスラッグが見つからない; `409` `server.yaml` への書き込みが拒否された。削除のたびに `mod.remove` 監査エントリーが書き込まれます。

---

### GET /api/servers/:name/mods/installed

`servers/<name>/data/mods/` 内の `.jar` ファイルと、それぞれが除外されているかどうかを一覧表示します。除外リストは `MODRINTH_EXCLUDE_FILES` で、`TYPE` が `AUTO_CURSEFORGE` の場合は `CF_EXCLUDE_MODS` です。

```json
{
  "mods": [
    { "filename": "sodium-fabric-0.5.11.jar", "excluded": false }
  ]
}
```

ディレクトリが存在しない場合、`mods` は空です。

**エラー**: サーバーが存在しない場合は `404`。

---

### PATCH /api/servers/:name/mods/installed/:filename/exclude

jar のファイル名を除外リストに追加、または除外リストから削除します。

**リクエストボディ**:

```json
{
  "excluded": true
}
```

**レスポンス**:

```json
{
  "success": true,
  "filename": "sodium-fabric-0.5.11.jar",
  "excluded": true,
  "excludeList": ["sodium-fabric-0.5.11.jar"],
  "restartRequired": true
}
```

**エラー**: `400` `excluded` がない、またはファイル名に英字、数字、`.`、`_`、`+`、`-` 以外の文字が含まれる、もしくは `.jar` で終わらない; `404` サーバーが見つからない、またはファイルが `data/mods/` にない; `409` `server.yaml` への書き込みが拒否された。

---

### GET /api/mods/search

Modrinth を検索します。

**クエリパラメーター**:

| パラメーター | 型 | デフォルト | 説明 |
|-----------|------|---------|-------------|
| `q` | string | | 検索テキスト（必須） |
| `limit` | integer | `10` | 1 ページあたりの結果数 |
| `offset` | integer | `0` | スキップする結果数 |
| `type` | string | | `modpack` を指定すると modpack のみを返します |

**レスポンス**: `{"hits": [...], "totalHits": 120, "offset": 0, "limit": 10}`。各ヒットには `slug`、`title`、`description`、`downloads`、`iconUrl`、`serverSide`、`clientSide`、`projectType`、`categories`、`author`、`license`、`sourceId`、`sourceName` が含まれます。

**エラー**: `q` がない場合は `400`。

---

### GET /api/mods/projects

複数のスラッグのプロジェクト詳細を返します。

**クエリパラメーター**:

| パラメーター | 型 | 説明 |
|-----------|------|-------------|
| `slugs` | string | カンマ区切りのスラッグ（必須） |
| `source` | string | `modrinth`（デフォルト） |

```json
{
  "projects": {
    "sodium": {
      "slug": "sodium",
      "title": "Sodium",
      "description": "...",
      "downloads": 1000000,
      "iconUrl": "https://...",
      "author": "...",
      "categories": ["optimization"],
      "sourceUrl": "https://modrinth.com/mod/sodium"
    },
    "unknown-slug": null
  }
}
```

見つからないスラッグは `null` にマッピングされます。

**エラー**: `slugs` がない、または空の場合は `400`。

---

### GET /api/mods/:slug/versions

modpack または mod がサポートするローダーと Minecraft バージョンを返します。Web Console はこれを使用して、作成ダイアログで有効な組み合わせのみを提示します。

```json
{
  "slug": "example-pack",
  "loaders": ["fabric", "neoforge"],
  "byLoader": {
    "fabric": {
      "gameVersions": ["1.21.1", "1.20.1"],
      "recommended": { "1.21.1": "2.1.0", "1.20.1": "1.9.4" }
    }
  }
}
```

`recommended` は、Minecraft バージョンごとに、そのローダー向けの pack の最新バージョンを示します。`source`（デフォルトは `modrinth`）を受け付けます。

**エラー**: バージョンが見つからない場合は `404`。

---

### GET /api/mods/:slug/client-only

modpack 内でサーバー側のサポートが `unsupported` の mod を、[POST /api/servers](#post-apiservers) の `excludeFiles` 用の部分ファイル名として一覧表示します。

**クエリパラメーター**: `version`（modpack のバージョン。デフォルトは最新）と `source`（デフォルトは `modrinth`）。

```json
{
  "slug": "example-pack",
  "clientOnly": ["oculus", "iris"]
}
```

**エラー**: 検出に失敗した場合は `error: "BadGateway"` を伴う `502`。

---

## ファイル { #files }

ファイル系のルートは `servers/<name>/data` 内で動作します。`path` はそのディレクトリからの相対パスで、先頭の `/` は許可され、`/` はそのディレクトリ自体を表します。シンボリックリンク経由を含め、ディレクトリの外に出るパスは `403`（`Path traversal detected`）で拒否されます。サーバーが存在しない場合、すべてのファイル系ルートは `404` を返します。

書き込み、削除、ディレクトリ作成、名前変更、アップロード、ダウンロードは、アクター `api:<X-User>`（`X-User` がない場合は `api:console`）で監査エントリー（`file.write`、`file.delete`、`file.mkdir`、`file.rename`、`file.upload`、`file.download`）を書き込みます。

### GET /api/servers/:name/files

ディレクトリの内容を一覧表示します。名前が `.` で始まるエントリーは除外されます。ディレクトリがファイルより先に表示され、それぞれ名前順に並べられます。

**クエリパラメーター**: `path`（デフォルトは `/`）。

```json
{
  "path": "/",
  "files": [
    { "name": "plugins", "type": "directory", "size": 0, "modifiedAt": "2026-10-25T10:00:00.000Z" },
    { "name": "server.properties", "type": "file", "size": 1432, "modifiedAt": "2026-10-25T09:58:00.000Z" }
  ]
}
```

**エラー**: `400` パスがディレクトリではない; `403`; `404` パスが見つからない。

---

### GET /api/servers/:name/files/read

ファイルを UTF-8 テキストとして読み取ります。

**クエリパラメーター**: `path`（必須）。

**レスポンス**: `{"path": "/server.properties", "content": "...", "size": 1432, "modifiedAt": "..."}`

**エラー**: `400` `path` がない、またはディレクトリである; `403`; `404` ファイルが見つからない; `413` ファイルが 5 MB を超えている。

---

### PUT /api/servers/:name/files/write

ファイルを作成または置き換えます。内容は一時ファイルに書き込まれ、その後対象ファイルと置き換えられます。

**クエリパラメーター**: `path`（必須）。**リクエストボディ**: `{"content": "..."}`（最大 5 MB）。

**レスポンス**: `{"success": true, "path": "/server.properties", "size": 1440, "modifiedAt": "..."}`

**エラー**: `400` `path` または `content` がない、またはパスがディレクトリである; `403`; `413` 内容が 5 MB を超えている。

---

### DELETE /api/servers/:name/files

ファイル、またはディレクトリをその中身ごと削除します。

**クエリパラメーター**: `path`（必須。`/` は拒否されます）。

**レスポンス**: `{"success": true, "path": "/logs/old.log"}`

**エラー**: `400` `path` がない、または `/` である; `403`; `404` パスが見つからない。

---

### POST /api/servers/:name/files/mkdir

存在しない親ディレクトリも含めてディレクトリを作成します。

**クエリパラメーター**: `path`（必須）。

**レスポンス**: `{"success": true, "path": "/plugins/config"}`

**エラー**: `400` `path` がない; `403`; `409` パスがすでに存在する。

---

### POST /api/servers/:name/files/rename

データディレクトリ内でファイルまたはディレクトリの名前変更・移動を行います。

**リクエストボディ**: `{"oldPath": "/a.txt", "newPath": "/b.txt"}`

**レスポンス**: `{"success": true, "oldPath": "/a.txt", "newPath": "/b.txt"}`

**エラー**: `400` パスがない、または `/` である; `403`; `404` `oldPath` が見つからない; `409` `newPath` がすでに存在する。

---

### POST /api/servers/:name/files/upload

`multipart/form-data` で、`path` で指定したディレクトリ（存在している必要があります）にファイルをアップロードします。各ファイルパートはそれ自身のベース名で保存され、同名のファイルを置き換えます。ファイルの上限は 100 MB で、これを超えるファイルがあると、そのファイルと同じリクエストですでに保存されたファイルが削除され、リクエストは `413` を返します。

**クエリパラメーター**: `path`（必須）。

```bash
curl -X POST -H "X-API-Key: mctk_xxx" \
  -F "file=@./myplugin.jar" \
  "http://localhost:5001/api/servers/survival/files/upload?path=/plugins"
```

**レスポンス**: `{"success": true, "path": "/plugins", "files": ["myplugin.jar"]}`

**エラー**: `400` `path` がない; `403`; `404` ディレクトリが見つからない; `413` ファイルが 100 MB を超えている。

---

### GET /api/servers/:name/files/download

ファイルを `Content-Disposition: attachment` 付きの `application/octet-stream` として送信します。

**クエリパラメーター**: `path`（必須）。

**エラー**: `400` `path` がない、またはディレクトリである; `403`; `404` ファイルが見つからない。

---

## プレイヤーとアクセスリスト { #players }

オンラインプレイヤーは、サーバーの実行中に RCON の `list` から取得されます。既知のプレイヤーは `servers/<name>/data` 内のファイル（`usercache.json`、`ops.json`、`whitelist.json`、`banned-players.json`、およびプレイヤーデータファイル）から取得されます。

名簿、プレイヤー詳細、リアルタイム位置、ホワイトリスト、ホワイトリスト状態の読み取りは、`config.env` しかないサーバーでも動作します。変更、BAN リストとオペレーターリスト、キックは、サーバーにまだコンテナがない場合は `404` を返します。

### GET /api/servers/:name/players

オンライン（RCON）と既知（ファイル）のプレイヤーを統合して一覧表示します。サーバーの停止中も動作し、その場合 `roster` はファイルのみから取得され、`online`、`max`、`players` は `0` および空になります。RCON が応答しない場合も同様です。

**クエリパラメーター**: `follow` と `interval` は [GET /api/servers-status](#get-apiservers-status) と同じです。ストリームは `interval` ごとに以下の JSON を含む `event: players` を送信し、さらに 30 秒ごとに `: heartbeat` を送信します。

```json
{
  "serverName": "survival",
  "running": true,
  "online": 3,
  "max": 20,
  "players": ["Player1", "Player2", "Player3"],
  "roster": [
    {
      "uuid": "069a79f4-44e9-4726-a5be-fca90e38aaf5",
      "name": "Player1",
      "lastSeen": "2026-09-20T12:34:56.000Z",
      "isOp": false,
      "isBanned": false,
      "isWhitelisted": true,
      "online": true
    }
  ]
}
```

`roster` は、まずオンラインのプレイヤー、次にその他のプレイヤーを最終確認日時順（新しい順）、さらに名前順で一覧表示します。

**エラー**: サーバーが存在しない場合は `404`。

---

### GET /api/servers/:name/players/:uuid

既知のプレイヤー 1 人を返します。`uuid` はハイフン付きの Minecraft UUID である必要があります。

**クエリパラメーター**:

| パラメーター | 型 | 説明 |
|-----------|------|-------------|
| `include` | string | カンマ区切りの追加情報: `stats`、`nbt`、`sessions`（順不同）。不明な値の場合は `400` を返します |

- `stats` は、プレイヤーの `stats/<uuid>.json` と `advancements/<uuid>.json` から `stats` を追加します。統計ファイルがない場合は `null` です。
- `nbt` は `data`（プレイヤーデータファイルから取得した、最後に保存された位置、ディメンション、体力、満腹度、経験値レベル、ゲームモード、インベントリの概要）と `livePosition`（RCON 経由の現在位置。プレイヤーがオンラインかつサーバーの実行中のみ）を追加します。利用できない場合、それぞれ `null` になります。
- `sessions` を指定すると `sessions` が追加されます：訪問回数、合計プレイ時間、最終ログイン日時、および最大 20 件の最近のセッション（新しい順）です。mcctl-api は 30 秒ごとに、稼働中の各サーバーのログにある `joined the game` 行と `left the game` 行からこれらを収集し、`MCCTL_ROOT` 配下の `data/players.db` に保存します。初回実行時には最大 24 時間分のログを遡って読み込みます。履歴のないプレイヤーは `visitCount: 0`、`totalPlaytimeSeconds: 0`、`lastSeen: null`、`recent: []` になります。

リクエストされなかったキーはレスポンスに含まれません。

**`?include=stats,nbt,sessions` を指定した場合のレスポンス**：

```json
{
  "uuid": "069a79f4-44e9-4726-a5be-fca90e38aaf5",
  "name": "Player1",
  "lastSeen": "2026-09-20T12:34:56.000Z",
  "isOp": false,
  "isBanned": false,
  "isWhitelisted": true,
  "online": true,
  "stats": {
    "playTimeSeconds": 600,
    "deaths": 3,
    "mobKills": 10,
    "playerKills": 1,
    "distanceMeters": 500,
    "blocksMined": 42,
    "itemsCrafted": 7,
    "advancementsCompleted": 1
  },
  "data": {
    "x": 10.5,
    "y": 64,
    "z": -20.25,
    "dimension": "overworld",
    "health": 20,
    "food": 18,
    "xpLevel": 7,
    "gameMode": "survival",
    "inventory": { "slotsUsed": 3, "items": [{ "id": "minecraft:diamond", "count": 12 }] }
  },
  "livePosition": { "x": 10.6, "y": 64, "z": -20.1, "dimension": "overworld" },
  "sessions": {
    "visitCount": 12,
    "totalPlaytimeSeconds": 43200,
    "lastSeen": "2026-09-27T08:13:49.000Z",
    "recent": [
      { "joinedAt": "2026-09-27T07:00:00.000Z", "leftAt": "2026-09-27T08:13:49.000Z", "durationSeconds": 4429 }
    ]
  }
}
```

**エラー**： サーバーが存在しない場合、またはプレイヤーが不明な場合は `404`。

---

### GET /api/servers/:name/players/live

オンラインプレイヤーの位置を RCON 経由で返します。サーバーが停止している場合、リストは空になります。

```json
{
  "players": [
    {
      "uuid": "069a79f4-44e9-4726-a5be-fca90e38aaf5",
      "name": "Player1",
      "x": 10.6,
      "y": 64,
      "z": -20.1,
      "dimension": "overworld",
      "online": true
    }
  ]
}
```

各エントリには `health`、`food`、`xpLevel` が含まれる場合もあります。`follow` と `interval` を受け付けます。ストリームは同じオブジェクトを `event: players-live` として送信します。

**エラー**: サーバーが存在しない場合は `404`。

---

### GET /api/players/:username

Mojang API でプレイヤーを検索します。

```json
{
  "username": "Notch",
  "uuid": "069a79f4-44e9-4726-a5be-fca90e38aaf5",
  "skinUrl": "https://crafatar.com/avatars/069a79f444e94726a5befca90e38aaf5?overlay"
}
```

`username` は Mojang が返す表記になります。

**エラー**： `404` 不明なプレイヤー、`500` Mojang API の呼び出しに失敗。

---

### GET /api/servers/:name/whitelist

```json
{
  "players": [
    { "name": "Player1", "uuid": "069a79f4-44e9-4726-a5be-fca90e38aaf5" }
  ],
  "total": 1,
  "source": "rcon",
  "enabled": true
}
```

- サーバーの稼働中は、名前を RCON の `whitelist list` から、UUID を `whitelist.json` から取得します（ファイルに存在しない名前の `uuid` は `""` になります）。`source` は `rcon` です。RCON が名前を返さない場合はファイルを読み込みます。
- それ以外の場合、リストは `whitelist.json` から取得されます（`source: "file"`）。ファイルが空の場合は `config.env` の `WHITELIST` 変数から取得されます（`source: "config"`、`uuid` は空）。
- `enabled` は `config.env` の `ENABLE_WHITELIST` です。

**エラー**: サーバーが存在しない場合は `404`。

---

### POST /api/servers/:name/whitelist

プレイヤーを追加します。

**リクエストボディ**： `{"player": "Steve"}`（1～16 文字）。

**レスポンス**:

```json
{
  "success": true,
  "message": "Added Steve to the whitelist",
  "source": "rcon"
}
```

サーバーの稼働中は RCON の `whitelist add` を使用し、`message` はサーバーの応答になります。その応答がエラーを示す場合（例：`already whitelisted`）、またはサーバーが停止している場合は、Mojang から取得した UUID とともにプレイヤーを `whitelist.json` に書き込みます（稼働中は `source: "file+reload"` となり RCON の `whitelist reload` を実行、停止中は `source: "file"` で `(will apply on next server start)` が付きます）。

各リクエストは `player.whitelist.add` 監査エントリを書き込みます。

---

### DELETE /api/servers/:name/whitelist/:player

プレイヤーを削除します。RCON とファイルの扱いは追加時と同じです（`whitelist remove`。ファイルでの照合は大文字・小文字を区別しません）。応答のフィールドも同じです。各リクエストは `player.whitelist.remove` 監査エントリを書き込みます。

---

### GET /api/servers/:name/whitelist/status

```json
{
  "enabled": true,
  "source": "config"
}
```

`enabled` は `config.env` の `ENABLE_WHITELIST` です。

---

### PUT /api/servers/:name/whitelist/status

ホワイトリストを有効または無効にします。

**リクエストボディ**： `{"enabled": true}`

`ENABLE_WHITELIST` を書き込み、サーバーの稼働中は RCON の `whitelist on` または `whitelist off` も送信します。応答は上記のステータスオブジェクトです。

**エラー**： `404` サーバーまたはコンテナが見つからない、`409` `server.yaml` への書き込みが拒否された。各変更は `player.whitelist.toggle` 監査エントリを書き込みます。

---

### GET /api/servers/:name/bans

```json
{
  "players": [
    {
      "name": "Griefer1",
      "uuid": "6f0a1e3c-1234-4cde-9abc-0123456789ab",
      "reason": "Griefing is not allowed",
      "created": "2026-10-20T08:00:00.000Z",
      "source": "mcctl-api",
      "expires": "forever"
    }
  ],
  "total": 1,
  "source": "file"
}
```

サーバーの稼働中は、名前を RCON の `banlist players` から取得し、その他のフィールドは空になります（`expires` は `forever`）。それ以外の場合は `banned-players.json` を読み込みます。どちらの場合も `source` は `file` です。

---

### POST /api/servers/:name/bans

プレイヤーを BAN します。

**リクエストボディ**： `{"player": "Griefer", "reason": "Griefing is not allowed"}`（`reason` は任意）。

サーバーの稼働中は RCON の `ban` を使用し、`message` はその応答になります（`source: "rcon"`）。停止中は、Mojang から取得した UUID とともにプレイヤーを `banned-players.json` に追加します（`source: "file"`、`message` の末尾は `(will apply on next server start)`）。各リクエストは `player.ban` 監査エントリを書き込みます。

---

### DELETE /api/servers/:name/bans/:player

プレイヤーの BAN を解除します。稼働中は RCON の `pardon` を使用し、それ以外の場合は `banned-players.json` から削除します。応答のフィールドは BAN 時と同じです。各リクエストは `player.unban` 監査エントリを書き込みます。

---

### GET /api/servers/:name/ops

`ops.json` を読み込みます。

```json
{
  "operators": [
    {
      "name": "Admin1",
      "uuid": "069a79f4-44e9-4726-a5be-fca90e38aaf5",
      "level": 4,
      "role": "Owner",
      "bypassesPlayerLimit": false
    }
  ],
  "count": 1,
  "source": "file"
}
```

`role` はレベルの名称です：`Moderator`（1）、`Gamemaster`（2）、`Admin`（3）、`Owner`（4）。

---

### POST /api/servers/:name/ops

`ops.json` にオペレーターを追加するか、既存のオペレーターのレベルを変更します。RCON コマンドは送信されません。

**リクエストボディ**:

| フィールド | 型 | 必須 | 説明 |
|-------|------|----------|-------------|
| `player` | string | はい | プレイヤー名（1～16 文字） |
| `level` | integer | いいえ | 1～4、デフォルトは `4` |

**レスポンス**:

```json
{
  "success": true,
  "operator": {
    "name": "TrustedPlayer",
    "uuid": "8667ba71-b85a-4004-af54-457a9734eed7",
    "level": 4,
    "role": "Owner",
    "bypassesPlayerLimit": false
  },
  "source": "file"
}
```

**エラー**： Mojang からプレイヤーの UUID を取得できない場合は `404`。各リクエストは `player.op` 監査エントリを書き込みます。

---

### PATCH /api/servers/:name/ops/:player

`ops.json` 内のオペレーターのレベルを変更します（名前の照合は大文字・小文字を区別しません）。

**リクエストボディ**： `{"level": 2}`（1～4）。

**レスポンス**： [POST /api/servers/:name/ops](#post-apiserversnameops) と同じです。

**エラー**： プレイヤーがオペレーターでない場合は `404`。各変更は `player.op.level` 監査エントリを書き込みます。

---

### DELETE /api/servers/:name/ops/:player

`ops.json` からオペレーターを削除します。

```json
{
  "success": true,
  "message": "Removed operator status from TrustedPlayer",
  "source": "file"
}
```

**エラー**： プレイヤーがオペレーターでない場合は `404`。各削除は `player.deop` 監査エントリを書き込みます。

---

### POST /api/servers/:name/kick

RCON の `kick` でオンラインのプレイヤーをキックします。

**リクエストボディ**： `{"player": "AFKPlayer", "reason": "AFK timeout"}`（`reason` は任意）。

```json
{
  "success": true,
  "message": "Kicked AFKPlayer: AFK timeout"
}
```

`message` はサーバーの応答です。応答が空の場合は `Kicked <player>` になります。

**エラー**： サーバーが稼働していない場合は `400`、コンテナが存在しない場合は `404`。各リクエストは `player.kick` 監査エントリを書き込みます。

---

## ワールド { #worlds }

### ワールドの割り当てルール { #world-assignment-rules }

ワールドは、`servers/<name>/config.env` にあるサーバーの `LEVEL` によってサーバーに割り当てられます（`LEVEL` が未設定の場合は従来の `WORLD_NAME` を読み込み、どちらも未設定の場合は itzg のデフォルトである `world` になります）。ロックファイルはありません。`worlds/.locks` の読み込み、書き込み、作成はすべて行われなくなりました。

- **1 ワールドにつき 1 サーバー。** ワールドとその `<world>_nether` / `<world>_the_end` フォルダーは 1 つのワールドとして扱われます。他のサーバーが使用しているワールドは割り当てられません。これは `POST /api/worlds/:name/assign`、`serverName` を指定した `POST /api/worlds`、`POST /api/servers`（新しいサーバーのデフォルトワールド `<name>` を含む）、および `level` を指定した `PATCH /api/servers/:name/config` に適用されます。サーバーを削除すると、そのワールドは再利用可能になります。
- **停止中のサーバーのみ。** 割り当て、解放、`serverName` を指定した `POST /api/worlds`、および `level` を指定した `PATCH /api/servers/:name/config` は、コンテナが running、paused、restarting、created のいずれかの状態にある間は拒否されます。自動的に停止されることはありません。
- **フェイルクローズ。** いずれかのサーバーの `config.env` を読み込めない場合、またはその `LEVEL` を安全に解釈できない場合（パス区切り文字、`.`/`..`、引用符、制御文字、シングルクォート外の `${VAR}` などの Compose 変数展開、サポートされていない `--universe` の場所）、問題が修正されるまで、すべての割り当て変更とワールドの削除・リセットが拒否されます。`My World` のような従来の名前は既存の値としては引き続き受け付けられますが、新しい名前には英字、数字、`-`、`_` のみを使用でき、末尾を `_nether` または `_the_end` にすることはできません。
- **ステータスコード**（ワールドの割り当て・解放・削除・作成、および config の `level`）：無効なワールド名は `400`、不明なサーバーまたはワールドは `404`、これらのルールにより拒否されたその他すべての場合は `409`（競合、サーバー稼働中、設定を判定できない）です。
- **設定スナップショットの復元**は、復元される `config.env` によって他のサーバーが使用しているワールドが割り当てられる場合、または稼働中のサーバーのワールドが変更される場合（force 指定時も含む）、さらに復元される `docker-compose.yml` が `environment` で `LEVEL`、`WORLD_NAME`、`EXTRA_ARGS` を設定している場合や、`/worlds` または `/data` のボリュームマッピングを変更する場合に `409` を返します。
- **ワールドのリセット。** `POST /api/servers/:name/world/reset` は、ワールドを `servers/<name>/data` 内に保持しているサーバーの場合、および他のサーバーが同じワールドを使用している場合に拒否されます。

---

### GET /api/worlds

`worlds/` 内のワールドを、割り当て先のサーバーとともに一覧表示します。

```json
{
  "worlds": [
    {
      "name": "survival",
      "path": "/home/user/minecraft-servers/worlds/survival",
      "isLocked": true,
      "lockedBy": "survival",
      "servers": ["survival"],
      "size": "1.2 GB",
      "lastModified": "2025-01-30T10:00:00.000Z",
      "dimensions": { "nether": true, "end": true }
    }
  ],
  "total": 1,
  "assignmentWarnings": []
}
```

| フィールド | 説明 |
|-------|-------------|
| `servers` | `LEVEL` がそのワールドを指しているサーバーの名前 |
| `isLocked`, `lockedBy` | 「割り当て済み」および `servers` の最初の要素のエイリアス |
| `dimensions` | 分割フォルダー `<name>_nether` と `<name>_the_end` が存在するかどうか。これらは独立したワールドとしては一覧表示されず、そのサイズは `size` に含まれます |
| `assignmentWarnings` | `string[]`：複数のサーバーで使用されているワールドごと、および `config.env` を読み込めないサーバーごとに 1 エントリ。以前のインストールで生じた重複は報告されますが、修正はされません |

---

### GET /api/worlds/:name

1 つのワールドを、[GET /api/worlds](#get-apiworlds) の項目と同じフィールドで `world` にラップして返します。

`:name` には、`worlds/` 直下の任意のディレクトリ名を指定できます。`My World` のような従来の名前も含まれます（`My%20World` のように URL エンコードしてください）。`.` で始まる名前、または `/`、`\`、制御文字を含む名前は `400` を返します。通常のファイルなど、`worlds/` 直下のディレクトリではない名前は `404` を返します。`survival_nether` のような分割ディメンションフォルダーは `survival` の一部であり、単独では見つかりません。

---

### POST /api/worlds

`.meta` ファイル（名前、シード値、作成日時）を含むディレクトリ `worlds/<name>` を作成します。ワールド自体は、そのワールドでサーバーが起動したときに生成されます。`serverName` を指定すると、そのサーバーの `LEVEL`（および指定時は `SEED`）が新しいワールドに設定されます。

**リクエストボディ**:

```json
{
  "name": "myworld",
  "seed": "12345",
  "serverName": "myserver",
  "autoStart": false
}
```

| フィールド | 型 | 必須 | 説明 |
|-------|------|----------|-------------|
| `name` | string | はい | ワールド名：英字、数字、`-`、`_` |
| `seed` | string | いいえ | ワールドのシード値 |
| `serverName` | string | いいえ | ワールドを割り当てるサーバー（停止中である必要があります。他のサーバーがワールドを使用している場合は `409`） |
| `autoStart` | boolean | いいえ | 作成後にそのサーバーを起動します（デフォルトは `false`） |

**レスポンス（201）**:

```json
{
  "success": true,
  "worldName": "myworld",
  "seed": "12345",
  "serverName": "myserver",
  "started": false
}
```

起動が要求されなかった場合、または起動に失敗した場合、`started` は `false` になります。いずれの場合もワールドは作成されます。

**エラー**： `400` 無効な名前またはシード値、同名のワールドが存在する、またはサーバーが 1 つも存在しない（`No servers available. Create a server first.`）、`404` 不明な `serverName`、`409` [ワールドの割り当てルール](#world-assignment-rules)のとおり。各リクエストは `world.create` 監査エントリを書き込みます。

---

### POST /api/worlds/upload

ZIP ファイルからワールドをインポートします。リクエストは `multipart/form-data` で、`level.dat` を含む `.zip` ファイルパートを 1 つ含めます。

**クエリパラメーター**:

| パラメーター | 型 | 説明 |
|-----------|------|-------------|
| `name` | string | ワールド名（必須）：英字、数字、`-`、`_` |
| `seed` | string | 受け付けますが使用されません |

```bash
curl -X POST -H "X-API-Key: mctk_xxx" \
  -F "file=@./myworld.zip" \
  "http://localhost:5001/api/worlds/upload?name=myworld"
```

**レスポンス（201）**： `{"success": true, "worldName": "myworld"}`

**エラー**： `400` `.zip` ファイルではない、ファイルパートがない、またはアーカイブをインポートできなかった、`409` 同名のワールドが存在する、`413` ファイルが `WORLD_UPLOAD_MAX_SIZE`（デフォルト 1 GB）を超えている。各リクエストは `source: "upload"` を含む `world.create` 監査エントリを書き込みます。

---

### POST /api/worlds/:name/assign

サーバーの `LEVEL` を設定して、ワールドをサーバーに割り当てます。サーバーは停止している必要があります。

**リクエストボディ**:

```json
{
  "serverName": "survival"
}
```

**レスポンス**:

```json
{
  "success": true,
  "worldName": "survival",
  "serverName": "survival"
}
```

**エラー（409 Conflict）**：

```json
{
  "error": "Conflict",
  "message": "World 'survival' is assigned to 'creative'; assign another world to 'creative' or delete it first"
}
```

**エラー**： `400` 無効なワールド名（従来の名前、および末尾が `_nether` または `_the_end` の名前を含む）、`404` 不明なワールドまたはサーバー、`409` ワールドが他のサーバーで使用されている、サーバーが停止していない、サーバーがワールドを `servers/<name>/data` 内に保持している、または `config.env` を読み込めない。各リクエストは `world.assign` 監査エントリを書き込みます。

---

### POST /api/worlds/:name/release

そのワールドを使用しているサーバーを、サーバー自身のデフォルトワールド `<server>` に戻します。空いている既存の `worlds/<server>` があればそれを使用し、なければ次回起動時に作成されます。ワールドは `worlds/` に残ります。サーバーは停止している必要があります。サーバー自身のデフォルトワールドからの解放、複数のサーバーに割り当てられたワールドの解放、およびワールドが `servers/<name>/data` 内にあるサーバーの解放は `409` で拒否されます。

**クエリパラメーター**:

| パラメーター | 型 | デフォルト | 説明 |
|-----------|------|---------|-------------|
| `force` | boolean | false | 受け付けますが無視されます |

**レスポンス**:

```json
{
  "success": true,
  "worldName": "survival",
  "previousServer": "survival",
  "fallbackWorld": "survival",
  "fallbackExists": false
}
```

`fallbackWorld` は、それまでのサーバーが現在使用しているワールドです。`worlds/<fallbackWorld>` がまだ存在せず次回起動時に作成される場合、`fallbackExists` は `false` になります。各リクエストは `world.release` 監査エントリを書き込みます。

---

### DELETE /api/worlds/:name

`worlds/<name>` を、その分割ディメンションフォルダー `<name>_nether` および `<name>_the_end` とともに削除します。いずれかのサーバーがそのワールドを使用している間は `409` で拒否されます。ワールドを `servers/<name>/data` 内に保持しているサーバー（`EXTRA_ARGS=--universe /worlds/` なし）は、`worlds/<name>` の削除を妨げません。

`:name` は [GET /api/worlds/:name](#get-apiworldsname) のルールに従います。`My World` のような従来の名前は削除でき、`worlds/` 直下のディレクトリではない名前は見つからない（`404`）ため、`worlds/` の外にあるものが削除されることはありません。

**クエリパラメーター**:

| パラメーター | 型 | デフォルト | 説明 |
|-----------|------|---------|-------------|
| `force` | boolean | false | 互換性のために受け付けます。サーバーが使用しているワールドは削除しません |

**レスポンス**:

```json
{
  "success": true,
  "worldName": "oldworld",
  "size": "500 MB"
}
```

`size` は `worlds/<name>` のサイズです。各リクエストは `world.delete` 監査エントリを書き込みます。

---

### GET /api/worlds/:name/info

ワールドの内容を返します：`level.dat` のメタデータ、ディスク上に存在するディメンション、サイズ、およびリージョンファイルの数です。

```json
{
  "info": {
    "name": "survival",
    "level": {
      "levelName": "survival",
      "seed": "-4172144997902289642",
      "spawn": { "x": 0, "y": 64, "z": 0 },
      "gameMode": "survival",
      "difficulty": "normal",
      "hardcore": false,
      "dayTime": 6000,
      "dayCount": 42,
      "raining": false,
      "thundering": false,
      "versionName": "1.21.1",
      "dataVersion": 3955,
      "worldBorder": { "size": 59999968, "centerX": 0, "centerZ": 0 },
      "dataPacks": ["vanilla"],
      "gameRules": { "keepInventory": "false" }
    },
    "dimensions": { "overworld": true, "nether": true, "end": false },
    "sizeBytes": 1288490188,
    "regionCount": 64,
    "lastModified": "2026-10-25T09:00:00.000Z"
  }
}
```

**エラー**： ワールドが存在しない場合は `404`。

---

### GET /api/worlds/:name/players

ワールドのプレイヤーデータファイルから、各プレイヤーの最後に保存された位置を返します：[ライブ位置](#get-apiserversnameplayerslive)のエントリフィールドを持つ `{"players": [...]}` です。

**エラー**： ワールドが存在しない場合は `404`。

---

### GET /api/worlds/:name/map/status

ワールドの BlueMap Web マップがレンダリング済みかどうかを返します。

```json
{
  "rendered": true,
  "maps": ["overworld", "nether"],
  "lastModified": "2026-10-25T09:30:00.000Z"
}
```

初回レンダリング前の応答は `{"rendered": false, "maps": []}` です。

マップおよびブロック統計のルート（`/map/...`、`/stats`、`/stats/analyze`）は、英字、数字、`-`、`_` で構成されたワールド名のみを受け付けます。それ以外の名前は `400` を返します。

---

### POST /api/worlds/:name/map/render

Docker コンテナ内で BlueMap CLI を使用して静的 Web マップをレンダリングします（メモリ上限 2 GB。イメージは初回使用時にビルドされます）。サーバーが稼働している必要はありません。出力は `MCCTL_ROOT` 配下の `maps/<name>/web` に保存されます。

**リクエストボディ（任意）**:

| フィールド | 型 | 説明 |
|-------|------|-------------|
| `dimensions` | string[] | `overworld`、`nether`、`end`。デフォルトはワールドに存在するすべてのディメンション |
| `force` | boolean | キャッシュされたタイルを再利用せず、すべてを再レンダリングします |

**クエリパラメーター**： `follow`（boolean）：進捗を SSE で通知します。

**レスポンス**:

```json
{
  "world": "survival",
  "maps": ["overworld", "nether"],
  "webroot": "/home/user/minecraft-servers/maps/survival/web",
  "entry": "/home/user/minecraft-servers/maps/survival/web/index.html"
}
```

**ストリーム（`follow=true`）**： `{"map": "overworld", "percent": 42, "eta": "20 seconds"}` を含む `progress` イベント（`eta` は BlueMap が報告した場合のみ）、続いて上記のレスポンスを含む `done`、または `{"message": "..."}` を含む `error` が送信されます。

**エラー**： `404` ワールドが見つからない、`500` レンダリングに失敗した（終了コード 137 はメモリ不足の可能性として報告されます）。各レンダリングは `world.map.render` 監査エントリを書き込みます。

---

### GET /api/worlds/:name/map/web/*

レンダリングされたマップのファイルを配信します（例：`/api/worlds/survival/map/web/index.html`）。パスが空の場合は `index.html` を配信します。要求されたファイルが `<file>.gz` としてのみ存在する場合は、展開して送信します。

**エラー**： `403` マップディレクトリ外のパス、`404` ファイルが見つからない。

---

### POST /api/worlds/:name/map/markers

ワールドのリージョンデータから生成済みの構造物（村、要塞、寺院など）を読み取り、レンダリング済みのディメンションごとに BlueMap マーカーとしてレンダリング済みマップに書き込みます。タイルは再レンダリングされません。

```json
{
  "counts": { "overworld": 12, "nether": 3 },
  "total": 15
}
```

**エラー**： `404` ワールドが見つからない、`409` マップがまだレンダリングされていない。

---

### GET /api/worlds/:name/stats

`MCCTL_ROOT` 配下の `stats/<name>.json` に保存されている、最後のブロック統計分析の結果を返します。

```json
{
  "world": "survival",
  "analyzedAt": "2026-10-25T09:45:00.000Z",
  "durationMs": 81234,
  "dimensions": ["overworld", "nether"],
  "regionsScanned": 64,
  "totalBlocks": 402653184,
  "blockTypeCount": 412,
  "ores": { "minecraft:diamond_ore": 1832, "minecraft:iron_ore": 51204 },
  "topBlocks": [{ "id": "minecraft:stone", "count": 120034521 }]
}
```

**エラー**： 分析がまだ一度も実行されていない場合は `404`。

---

### POST /api/worlds/:name/stats/analyze

ワールドのすべてのリージョンファイルをスキャンし、ブロックと鉱石の数を集計します。結果は返されるとともに、[GET /api/worlds/:name/stats](#get-apiworldsnamestats) 用に保存されます。分析は `STATS_ANALYZE_TIMEOUT_MS`（デフォルト 10 分）が経過したとき、およびクライアントが切断したときに停止します。

**クエリパラメーター**： `follow`（boolean）：進捗を SSE で通知します。

**ストリーム（`follow=true`）**： `{"dimension": "overworld", "regionsDone": 10, "regionsTotal": 64}` を含む `progress` イベント、続いて結果を含む `done`、`cancelled`、または `{"message": "..."}` を含む `error`（タイムアウト時も含む）が送信されます。

**エラー**： `500` 分析に失敗した、タイムアウトした（`error: "GatewayTimeout"`）、またはキャンセルされた（`error: "Cancelled"`）、`404` ワールドが見つからない。

---

## ルーター { #router }

### GET /api/router/status

mc-router のステータスとルーティング情報を返します。

```json
{
  "router": {
    "name": "mc-router",
    "status": "running",
    "health": "healthy",
    "port": 25565,
    "uptime": "5d 12h 30m",
    "uptimeSeconds": 477000,
    "mode": "--in-docker (auto-discovery)",
    "routes": [
      {
        "hostname": "survival.192.168.1.100.nip.io",
        "target": "mc-survival:25565",
        "serverStatus": "running",
        "serverType": "PAPER",
        "serverVersion": "1.21.1",
        "autoScaleUp": true,
        "autoScaleDown": true,
        "discoveredByRouter": true
      },
      {
        "hostname": "creative.192.168.1.100.nip.io",
        "target": "mc-creative:25565",
        "serverStatus": "exited",
        "autoScaleUp": true,
        "autoScaleDown": false,
        "discoveredByRouter": true
      }
    ],
    "image": "itzg/mc-router:1.47.1",
    "autoScale": {
      "up": true,
      "down": true,
      "downAfter": "10m",
      "asleepMotd": "§e§lServer is sleeping§r\\n§7Connect to wake up!"
    },
    "resolver": {
      "hostIp": "192.168.1.100",
      "hostIps": ["192.168.1.100"]
    }
  },
  "avahi": {
    "name": "avahi-daemon",
    "status": "running",
    "type": "system"
  },
  "playit": {
    "enabled": false,
    "agentRunning": false,
    "secretKeyConfigured": false
  }
}
```

| フィールド | 説明 |
|-------|-------------|
| `status` | ルーターコンテナのステータス |
| `health` | ヘルスチェックのステータス |
| `port` | 外部リッスンポート |
| `uptime` / `uptimeSeconds` | ルーターの稼働時間（表示用文字列および秒数）（任意） |
| `mode` | 常に `--in-docker (auto-discovery)` です：mc-router は Docker ラベルを通じてサーバーを検出します。オートスケールの設定は `autoScale` にあります |
| `routes` | 各サーバーコンテナのホスト名ごとに 1 エントリ |
| `image` | ルーターコンテナのイメージ（任意） |
| `autoScale` | ルーターコンテナのグローバルなオートスケール設定（任意） |
| `resolver` | `<server>.<ip>.nip.io` ホスト名に使用されるホストアドレス（任意） |
| `avahi` | `avahi-daemon` のステータス（任意） |
| `playit` | playit.gg の概要：`enabled`、`agentRunning`、`secretKeyConfigured`。playit のステータスを読み取れない場合は省略されます |
| `tailscale` | Tailscale サイドカーの概要：`running`、`dnsName`、`tailnetIPv4`、`consoleUrl`、`proxyProtocol`（PROXY が有効：要求されており、サイドカーの serve 設定が送信し、稼働中のルーターがサイドカーを受け入れている）、および `proxyProtocolPending`（要求されているがまだ有効になっていない）。セットアップの実行後にのみ存在し、ステータスを読み取れない場合は省略されます。[Tailscale](#tailscale) を参照してください |

**`router.autoScale`:**

| フィールド | 型 | 説明 |
|-------|------|-------------|
| `up` | boolean | グローバルな `AUTO_SCALE_UP`：クライアントが接続したときに停止中のサーバーを起動します。値がない、または無効な場合は `false` |
| `down` | boolean | グローバルな `AUTO_SCALE_DOWN`：アイドル状態のサーバーを停止します。値がない、または無効な場合は `false` |
| `downAfter` | string | 記述どおりの `AUTO_SCALE_DOWN_AFTER`（Go の duration 形式、例：`10m`）。未設定の場合は存在しません |
| `asleepMotd` | string | 記述どおりの `AUTO_SCALE_ASLEEP_MOTD`。リテラルの `\n` や `§` カラーコードを含む場合があります。未設定の場合は存在しません |

**`router.resolver`:**

| フィールド | 型 | 説明 |
|-------|------|-------------|
| `hostIps` | string[] | ホストアドレス。サーバー作成時と同じルールを使用します：`.env` 内のカンマ区切りの `HOST_IPS` / `HOST_IP` リスト、なければ検出されたホストアドレス |
| `hostIp` | string | `hostIps` の最初のエントリ。アドレスが不明な場合は存在しません |

**`router.routes[]` のフィールド**：

| フィールド | 型 | 説明 |
|-------|------|-------------|
| `hostname` | string | サーバーの `mc-router.host` ラベルから取得したホスト名 |
| `target` | string | バックエンドの `container:25565` |
| `serverStatus` | string | コンテナのステータス（[GET /api/servers](#get-apiservers) と同様） |
| `serverType`, `serverVersion` | string | サーバーの `config.env` の `TYPE` と `VERSION`。未設定の場合は存在しません |
| `autoScaleUp` | boolean | サーバーの `mc-router.auto-scale-up` ラベルが boolean として解釈できる場合はその値、そうでなければルーターのグローバル設定。グローバルな `AUTO_SCALE_UP` が無効の間は、mc-router が停止中のコンテナを無視するため、常に `false` です |
| `autoScaleDown` | boolean | サーバーの `mc-router.auto-scale-down` ラベルが boolean として解釈できる場合はその値、そうでなければルーターのグローバル設定 |
| `discoveredByRouter` | boolean | mc-router が管理 API（`127.0.0.1:25580` `/routes`）でこのホスト名を一覧表示しているかどうか |

フィールドが存在しない場合：

- mc-router が稼働していない場合、または管理 API を読み取れない場合、すべてのルートで `discoveredByRouter` が存在しません。
- グローバルな `AUTO_SCALE_UP` が無効の間は、mc-router がそのモードで停止中のコンテナを無視するため、停止中のルートは判定されず `discoveredByRouter` を持ちません。稼働中のルートは引き続き判定されます。
- `autoScaleUp` / `autoScaleDown` は、判定できない場合（使用可能なラベルがなく、ルーターのグローバル設定も不明な場合）に存在しません。

**エラー**： ステータスを読み取れない場合は `500`。

---

### GET /api/router/status/stream

[GET /api/router/status](#get-apirouterstatus) と同じペイロードをストリーミングします。

**クエリパラメーター**:

| パラメーター | 型 | デフォルト | 説明 |
|-----------|------|---------|-------------|
| `interval` | integer | 5000 | ポーリング間隔（ミリ秒）（1000..60000） |

**イベント**：

| イベント | データ | 説明 |
|-------|------|-------------|
| `router-status` | `GET /api/router/status` と同じペイロード | 接続時に送信され、その後はステータスが変化したときのみ送信されます |
| `router-status-error` | `{ "timestamp": "..." }` | ポーリングに失敗しました。クライアントは `GET /api/router/status` のポーリングにフォールバックしてください。次の正常なペイロードは、変化がなくても再送信されます |

- `uptimeSeconds` にのみ影響する変更は無視されます。表示用の `uptime` 文字列の変化は変更として扱われます。
- 同じ `interval` を使用する接続は、1 つのポーリングを共有します。
- 30 秒ごとに `: heartbeat` コメントが送信されます。

**例**:

```bash
curl -N "http://localhost:5001/api/router/status/stream?interval=5000" \
  -H "X-API-Key: mctk_xxx"
```

---

### GET /api/router/logs/stream

mc-router のログをリアルタイムで追跡します（`docker logs -f mc-router`）。各ログ行が 1 つの `router-log` イベントになります。

**クエリパラメーター**:

| パラメーター | 型 | デフォルト | 説明 |
|-----------|------|---------|-------------|
| `tail` | integer | 100 | 最初に再送する直近のログ行数。1..500 の範囲に制限されます。空または数値以外の値の場合は 100 になります |

**例**:

```bash
curl -N "http://localhost:5001/api/router/logs/stream?tail=50" \
  -H "X-API-Key: mctk_xxx"
```

**イベント**：

| イベント | データ | 説明 |
|-------|------|-------------|
| `connected` | `{ "timestamp": "..." }` | ストリームの開始時に 1 回送信されます |
| `router-log` | `RouterLogEvent` | ログ行ごとに 1 つ |
| `end` | `{ "code": 0, "error"?: "..." }` | ログプロセスが終了しました（実行できなかった場合、`code` は `null`）。この後ストリームは閉じられます |

30 秒ごとに `: heartbeat` コメントが送信されます。クライアントが切断すると、サーバー側の `docker logs -f mc-router` プロセスは強制終了されます。

```
event: connected
data: {"timestamp":"2026-10-24T09:12:03.418Z"}

event: router-log
data: {"ts":"2026-10-24T09:12:01Z","kind":"connect","hostname":"survival.192.168.1.100.nip.io","target":"mc-survival:25565","player":"Steve","raw":"time=\"2026-10-24T09:12:01Z\" level=info msg=\"Connecting to backend\" backendHostPort=\"mc-survival:25565\" player=Steve/069a79f4-44e9-4726-a5be-fca90e38aaf5 server=survival.192.168.1.100.nip.io"}
```

**`RouterLogEvent`:**

| フィールド | 型 | 説明 |
|-------|------|-------------|
| `ts` | string | ログ行の `time` フィールド。行が logfmt 形式でない場合は存在しません |
| `kind` | string | `connect`、`wake`、`error`、`info` のいずれか |
| `hostname` | string | クライアントが要求したホスト名。`connect`、`wake`、`error` イベントで、行に含まれている場合のみ |
| `target` | string | 接続のルーティング先のバックエンド `host:port`。条件は `hostname` と同じ |
| `player` | string | プレイヤー名。ログイン接続の場合のみで、ステータス ping では含まれません |
| `raw` | string | 元のログ行 |

kind の対応表：

| 条件 | `kind` |
|-----------|--------|
| ログレベルが `warning` 以上（`warning`、`error`、`fatal`、`panic`） | `error` |
| メッセージ `Connecting to backend` | `connect` |
| メッセージ `Scaling up backend server` または `Woke up backend server` | `wake` |
| その他すべての行（解析できない行を含む） | `info`（`raw` のみ。判明している場合は `ts` も含む） |

---

### POST /api/router/restart

`docker compose restart router` を実行して mc-router コンテナを再起動します。再起動中は、ルーター経由のアクティブなプレイヤー接続が切断されます。

認証はグローバルな API 認証に従います。リクエストにボディはありません。Web Console では、再起動ボタンは管理者にのみ表示されます。

**レスポンス（200）**：

```json
{
  "success": true,
  "message": "mc-router restarted"
}
```

**レスポンス（500）**：

```json
{
  "error": "InternalServerError",
  "message": "Failed to restart mc-router"
}
```

`message` には、`docker compose` が失敗した場合に報告されたエラーが入ります。

すべてのリクエストについて監査ログエントリが書き込まれます：アクション `router.restart`、ステータス `success` または `failure`、ターゲットタイプ `service`、ターゲット名 `mc-router`。

---

## バックアップ { #backups }

ワールドのバックアップは、プラットフォームの `.env` で `BACKUP_GITHUB_TOKEN` と `BACKUP_GITHUB_REPO`（必要に応じて `BACKUP_GITHUB_BRANCH`）を設定した GitHub リポジトリにプッシュされます。

### GET /api/backup/status

```json
{
  "configured": true,
  "repository": "username/minecraft-worlds",
  "branch": "main",
  "lastBackup": "2026-01-31T10:30:00.000Z"
}
```

`BACKUP_GITHUB_BRANCH` が設定されていない場合、およびバックアップが設定されていない場合も、`branch` は `main` になります。`repository` と `lastBackup` は不明な場合は省略されます。

---

### POST /api/backup/push

ワールドをバックアップリポジトリにプッシュします。稼働中のサーバーは先にフラッシュされます（RCON の `save-off` と `save-all flush` を実行し、コピー後に `save-on` を実行）。RCON が応答しない場合は、書き込み中のワールドをコピーせず、プッシュが失敗します。

**リクエストボディ（任意）**:

```json
{
  "message": "Before server upgrade",
  "allowMissing": false
}
```

`allowMissing`：前回のバックアップには存在するものの現在は見つからないワールドを削除することへの同意です。指定しない場合、そのようなプッシュは `400` で拒否されます。

**レスポンス**:

```json
{
  "success": true,
  "commitHash": "abc1234",
  "message": "Backup pushed successfully"
}
```

変更がない場合、プッシュは `"message": "No changes to backup"` で成功します。

**エラー**:

| ステータス | 条件 |
|--------|------|
| `400` | 未設定（`Backup is not configured: set BACKUP_GITHUB_TOKEN and BACKUP_GITHUB_REPO in .env`）、`allowMissing` なしでのワールド欠落、バックアップ対象なし、またはサポートされていないワールド構成 |
| `409` | 別のバックアップ処理が実行中、またはリストアが完了していません |
| `500` | プッシュに失敗しました（例：RCON が応答しなかった場合） |
| `503` | Docker に問い合わせできませんでした |

---

### GET /api/backup/history

直近 20 件のバックアップコミットを一覧表示します。

```json
{
  "commits": [
    {
      "hash": "abc1234",
      "message": "Before server upgrade",
      "date": "2026-01-31T10:30:00.000Z",
      "author": "mcctl"
    }
  ],
  "total": 1
}
```

**エラー**: `400` `{"error": "BadRequest", "message": "Backup not configured"}`。

---

### POST /api/backup/restore

バックアップコミットからワールドをリストアします。

**リクエストボディ**:

```json
{
  "commitHash": "abc1234"
}
```

`commitHash` は 7 文字以上です。すべてのサーバーが停止している必要があります。置き換えられたデータは `backups/restore-previous/<timestamp>/` に保持されます（直近 3 件を保持）。リクエストが入力待ちになることはありません。

**レスポンス**:

```json
{
  "success": true,
  "message": "Restored to commit abc1234"
}
```

**エラー**: `409` サーバー稼働中、別のバックアップが実行中、未完了のリストア、または `LEVEL` の競合。`404` 不明なコミット。`503` Docker に問い合わせできません。

!!! warning "リストアの影響"
    バックアップをリストアすると、現在のワールドデータが上書きされます。リストアの前にすべてのサーバーを停止してください。

---

### GET /api/backup/schedules

バックアップスケジュールを一覧表示します。スケジュールは `backups/meta/backup-schedules.db` に保存されます。各実行ではバックアップをプッシュした後、スケジュールの保持ポリシーを適用します。

```json
{
  "schedules": [
    {
      "id": "b7c9...",
      "name": "Nightly",
      "cronExpression": "0 3 * * *",
      "cronHumanReadable": "Daily at 3:00 AM",
      "retentionPolicy": { "maxCount": 14 },
      "enabled": true,
      "lastRunAt": "2026-10-25T03:00:00.000Z",
      "lastRunStatus": "success",
      "lastRunMessage": "Backup complete (abc1234)",
      "createdAt": "2026-10-01T12:00:00.000Z",
      "updatedAt": "2026-10-25T03:00:05.000Z"
    }
  ],
  "total": 1
}
```

---

### POST /api/backup/schedules

スケジュールを作成します。**レスポンス (201)**: スケジュールオブジェクト。

| フィールド | 型 | 必須 | 説明 |
|-------|------|----------|-------------|
| `name` | string | はい | スケジュール名 |
| `cron` | string | はい | Cron 式 |
| `maxCount` | number | いいえ | 保持するバックアップの最大数（1 以上） |
| `maxAgeDays` | number | いいえ | この日数より古いバックアップを削除（1 以上） |
| `enabled` | boolean | いいえ | スケジュールを実行するかどうか（デフォルト `true`） |

**エラー**: `400` 無効な cron 式または空の名前。作成ごとに `backup.schedule.create` 監査エントリが書き込まれます。

---

### GET /api/backup/schedules/:id

スケジュールを 1 件返します。**エラー**: `404`。

---

### PUT /api/backup/schedules/:id

`name`、`cron`、`maxCount`、`maxAgeDays` を変更します（いずれも任意）。スケジュールを返します。**エラー**: `404`。

---

### PATCH /api/backup/schedules/:id/toggle

スケジュールを有効化または無効化します。**リクエストボディ**: `{"enabled": true}`。スケジュールを返します。**エラー**: `404`。

---

### DELETE /api/backup/schedules/:id

スケジュールを削除します。**レスポンス**: `{"success": true, "message": "Schedule deleted"}`。**エラー**: `404`。

---

## 設定スナップショット { #config-snapshots }

設定スナップショットは、`servers/<name>/` 直下の設定ファイルのコピーを保存します：`server.yaml`、`config.env`、`docker-compose.yml`、およびその他 1 MB までの `.yml`、`.yaml`、`.json`、`.properties` ファイルです。`servers/<name>/data` 内のファイルは含まれません。スナップショットは `MCCTL_ROOT` の `backups/meta/` 配下に保持されます。

**スナップショットオブジェクト**:

```json
{
  "id": "3f6c...",
  "serverName": "survival",
  "createdAt": "2026-10-25T10:00:00.000Z",
  "description": "Before changing view distance",
  "files": [
    { "path": "config.env", "hash": "9b1e...", "size": 812 }
  ],
  "scheduleId": "a1d2..."
}
```

`scheduleId` は、スケジュールによって作成されたスナップショットにのみ含まれます。

### GET /api/servers/:name/config-snapshots

**クエリパラメーター**: `limit`（1〜100、デフォルト 20）、`offset`（デフォルト 0）。

**レスポンス**: `{"snapshots": [ ... ], "total": 12}`

**エラー**: `404` サーバーが見つかりません。

---

### POST /api/servers/:name/config-snapshots

スナップショットを作成します。**リクエストボディ（任意）**: `{"description": "..."}`（500 文字まで）。**レスポンス (201)**: スナップショットオブジェクト。

**エラー**: `404` サーバーが見つかりません。作成ごとに `config.snapshot.create` 監査エントリが書き込まれます。

---

### GET /api/servers/:name/config-snapshots/:id

スナップショットを 1 件返します。**エラー**: `404` 不明なスナップショット、または別のサーバーに属するスナップショット。

---

### DELETE /api/servers/:name/config-snapshots/:id

スナップショットを削除します。**レスポンス**: ボディなしの `204`。**エラー**: `404`。

---

### POST /api/servers/:name/config-snapshots/:id/restore

スナップショットのファイルを `servers/<name>/` に書き戻します。

**リクエストボディ（任意）**:

| フィールド | 型 | デフォルト | 説明 |
|-------|------|---------|-------------|
| `createSnapshotBeforeRestore` | boolean | `true` | 先に現在のファイルの安全用スナップショットを作成します |
| `force` | boolean | `false` | サーバーの稼働中にリストアします |

**レスポンス**: `{"restored": { snapshot }, "safetySnapshot": { snapshot }}`。安全用スナップショットが作成されなかった場合、`safetySnapshot` は含まれません。

**エラー**: `404` 不明なスナップショット。`409` サーバーが稼働中（`force` なし）、またはリストアされたファイルが[ワールド割り当てルール](#world-assignment-rules)に違反します。リストアごとに `config.snapshot.restore` 監査エントリが書き込まれます。

---

### GET /api/config-snapshots/:id1/diff/:id2

2 つのスナップショットを比較します。

```json
{
  "baseSnapshotId": "3f6c...",
  "compareSnapshotId": "8a2b...",
  "changes": [
    {
      "path": "config.env",
      "status": "modified",
      "oldContent": "VIEW_DISTANCE=10\n",
      "newContent": "VIEW_DISTANCE=12\n",
      "oldHash": "9b1e...",
      "newHash": "4c7d..."
    }
  ],
  "summary": { "added": 0, "modified": 1, "deleted": 0 },
  "hasChanges": true
}
```

`status` は `added`、`modified`、`deleted` のいずれかです。

**エラー**: いずれかのスナップショットが存在しない場合は `404`。

---

### GET /api/config-snapshot-schedules

スナップショットスケジュールを一覧表示します。**クエリパラメーター**: `serverName`（任意のフィルター）。

**レスポンス**: `{"schedules": [ ... ]}`。各スケジュールには `id`、`serverName`、`name`、`cronExpression`、`cronHumanReadable`、`enabled`、`retentionCount`、`lastRunAt`、`lastRunStatus`、`createdAt`、`updatedAt` が含まれます。

---

### POST /api/config-snapshot-schedules

スケジュールを作成します。**レスポンス (201)**: スケジュール。

| フィールド | 型 | 必須 | 説明 |
|-------|------|----------|-------------|
| `serverName` | string | はい | サーバー名 |
| `name` | string | はい | スケジュール名 |
| `cronExpression` | string | はい | Cron 式（例：`0 3 * * *`） |
| `retentionCount` | number | いいえ | 保持するスナップショット数、1〜100（デフォルト 10） |
| `enabled` | boolean | いいえ | デフォルト `true` |

**エラー**: `400` 無効な値。作成ごとに `config.snapshot.schedule.create` 監査エントリが書き込まれます。

---

### GET /api/config-snapshot-schedules/:id

スケジュールを 1 件返します。**エラー**: `404`。

---

### PUT /api/config-snapshot-schedules/:id

`name`、`cronExpression`、`retentionCount` を変更します。スケジュールを返します。**エラー**: `400`、`404`。

---

### PATCH /api/config-snapshot-schedules/:id/toggle

**リクエストボディ**: `{"enabled": false}`。スケジュールを返します。**エラー**: `404`。

---

### DELETE /api/config-snapshot-schedules/:id

スケジュールを削除します。そのスナップショットは保持されます。**レスポンス**: ボディなしの `204`。**エラー**: `404`。

---

## playit.gg { #playit }

### GET /api/playit/status

```json
{
  "enabled": true,
  "agentRunning": true,
  "secretKeyConfigured": true,
  "containerStatus": "running",
  "uptime": "3h 12m",
  "uptimeSeconds": 11520,
  "servers": [
    {
      "serverName": "survival",
      "playitDomain": "abc-def.craft.playit.gg",
      "lanHostname": "survival.192.168.1.100.nip.io"
    }
  ]
}
```

| フィールド | 説明 |
|-------|-------------|
| `enabled` | `.mcctl.json` で `playitEnabled` が設定されているか、`.env` で `PLAYIT_SECRET_KEY` が設定されている場合に `true` |
| `agentRunning` | `playit-agent` コンテナが稼働しているかどうか |
| `secretKeyConfigured` | `PLAYIT_SECRET_KEY` が設定されているかどうか |
| `containerStatus` | `playit-agent` コンテナのステータス |
| `uptime`, `uptimeSeconds` | エージェントの稼働中のみ |
| `servers` | サーバーごと：`PLAYIT_DOMAIN` を `playitDomain`（または `null`）、`mc-router.host` ラベルを `lanHostname` として返します |

---

### POST /api/playit/start

`playit-agent` コンテナを起動します。**レスポンス**: `{"success": true, "message": "playit-agent started"}`。**エラー**: 理由付きの `500`。リクエストごとに `playit.start` 監査エントリが書き込まれます。

---

### POST /api/playit/stop

`playit-agent` コンテナを停止します。**レスポンス**: `{"success": true, "message": "playit-agent stopped"}`。**エラー**: `500`。リクエストごとに `playit.stop` 監査エントリが書き込まれます。

---

## Tailscale { #tailscale }

[Tailscale サイドカー](../advanced/networking.md#tailscale-sidecar-recommended)（独立した tailnet ノードとして動作する別の `tailscale` コンテナ）用のルートです。`GET /api/tailscale/status` は他のステータスルートと同様に公開されています。3 つの `POST` ルートは、リクエストに `X-Role: admin` がない場合（ボディより先にチェックされます）`403` と `{"error": "Forbidden", "message": "Administrator role required"}` を返します。また、これらは一度に 1 つずつ実行されます。1 つが実行中の間、別のリクエストには `409` と `{"error": "busy", ...}` が返されます（API プロセスごとにチェックされます）。

`POST` ルートの**エラー**。`error` フィールドには HTTP 名（`BadRequest`、`Conflict`、`BadGateway`、`GatewayTimeout`、`Forbidden`）が入り、原因は `message` に入ります。唯一のリテラルコードは `busy` で、同時リクエストが受け取る `409` の `error` に入ります。

| ステータス | `error` | 該当するケース |
|--------|---------|-----------------|
| `400` | `BadRequest` | 無効な認証キーまたはホスト名。Tailscale がキーを拒否した（無効または期限切れ）。ノードがログインしておらず、キーも設定されていない |
| `403` | `Forbidden` | リクエストに `X-Role: admin` がない |
| `409` | `Conflict` | ルートに `docker-compose.yml` がない（`mcctl init` を実行してください）。セットアップが未実行（`setup` より前の `start` または `stop`）。`docker-compose.yml` を安全にパッチできないため、サービスを手動で追加してください |
| `409` | `busy` | 別の Tailscale 操作が実行中 |
| `502` | `BadGateway` | サイドカーコンテナを起動できませんでした |
| `503` | | コンテナランタイムが応答しませんでした（`Retry-After` 付き） |
| `504` | `GatewayTimeout` | サイドカーが時間内（約 75 秒）に `Running` に達しませんでした |

### GET /api/tailscale/status

```json
{
  "configured": true,
  "hostname": "mcctl",
  "consoleUrl": "https://mcctl.tail1.ts.net",
  "agent": {
    "containerStatus": "running",
    "backendState": "Running",
    "hostname": "mcctl",
    "dnsName": "mcctl.tail1.ts.net",
    "tailnetIPv4": "100.64.0.5",
    "certDomain": "mcctl.tail1.ts.net",
    "serveConfigured": true,
    "online": true
  }
}
```

| フィールド | 説明 |
|-------|-------------|
| `configured` | セットアップが実行済み（`.mcctl.json` の `tailscaleEnabled`） |
| `hostname`, `consoleUrl` | `.env` の `TAILSCALE_HOSTNAME` と `TAILSCALE_CONSOLE_URL`、または `null` |
| `agent` | サイドカーが報告する内容。取得できないフィールドは `null` です（コンテナがない場合、`containerStatus` は `not_found`） |
| `agent.certDomain` | tailnet で HTTPS Certificates が無効の場合は `null` |
| `agent.authUrl` | `backendState` が `NeedsLogin` の間のみ、かつ**管理者のみ**（`X-Role: admin`）：このリンクを持つ人は誰でもノードを登録できます |

認証キーが返されることはありません。**エラー**: `500`、`503`。

---

### POST /api/tailscale/setup

管理者専用です。`tailscale` サービスが `docker-compose.yml` にない場合は追加し（バックアップ `docker-compose.yml.bak-<timestamp>`）、`tailscale/config/serve.json` を書き込み、サイドカーを起動してログインを待機した後、`TAILSCALE_CONSOLE_URL`、`HOST_IPS`、サーバー仕様を同期します。同じ値で繰り返し実行しても何も変更されません。

**リクエストボディ**（すべて任意）：

```json
{
  "authKey": "tskey-auth-k123-abc",
  "hostname": "mcctl",
  "proxyProtocol": true,
  "recreateRouter": false
}
```

| フィールド | 説明 |
|-------|-------------|
| `authKey` | `tskey-...`、1〜512 文字。`tailscale/state` がノード ID を保持するまでは必須。返却、ログ記録、監査されることはありません |
| `hostname` | tailnet 名。小文字の DNS ラベル 1 つ。デフォルト：`.env` の `TAILSCALE_HOSTNAME`、なければ `mcctl` |
| `proxyProtocol` | mc-router が実際のアドレスを取得できるよう、PROXY protocol v2 を送信します。デフォルト `true`。サイドカーの固定アドレスが必要です。[PROXY protocol](../advanced/networking.md#real-player-ip-addresses-proxy-protocol) を参照してください |
| `recreateRouter` | 稼働中の mc-router の PROXY 環境変数が `.env` と異なる場合に mc-router を再作成します（接続中のプレイヤーは数秒間切断されます）。デフォルト `false` |

**レスポンス**:

```json
{
  "status": { "containerStatus": "running", "backendState": "Running", "hostname": "mcctl", "dnsName": "mcctl.tail1.ts.net", "tailnetIPv4": "100.64.0.5", "certDomain": "mcctl.tail1.ts.net", "serveConfigured": true, "online": true },
  "consoleUrl": "https://mcctl.tail1.ts.net",
  "hostIps": ["192.168.1.100", "100.64.0.5"],
  "rerendered": ["survival", "creative"],
  "failed": [],
  "recreateNeeded": ["survival"],
  "recreated": ["creative"],
  "routerRecreateNeeded": false,
  "routerRecreated": true,
  "proxyProtocol": true,
  "proxyProtocolPending": false,
  "warnings": [],
  "composeService": "added",
  "fixedIPv4": "172.28.255.254"
}
```

| フィールド | 説明 |
|-------|-------------|
| `status` | サイドカーのステータス（上記の `agent` と同じ） |
| `consoleUrl` | `https://<MagicDNS name>` |
| `hostIps` | 同期後の `HOST_IPS`（サイドカーの tailnet IP が追加されます） |
| `rerendered`, `failed` | ファイルが再レンダリングされたサーバーと、`reason` 付きで失敗したサーバー |
| `recreateNeeded` | ルーターのホスト名にサイドカーのアドレスが含まれていない稼働中のサーバー。自動で再作成されることはありません：`mcctl stop <name> && mcctl start <name>` |
| `recreated` | 稼働していなかったため、起動せずに再作成されたサーバー |
| `routerRecreateNeeded` | 稼働中の mc-router が `.env` の PROXY 設定と異なり、再作成が必要です |
| `routerRecreated` | このリクエストで mc-router が再作成されました |
| `proxyProtocol` | `serve.json` が PROXY v2 を送信します：有効化が要求され、稼働中のルーターがサイドカーを受け入れています |
| `proxyProtocolPending` | PROXY が要求されていますが、ルーター待ちです（ルーターを再作成するか、PROXY サポート以前のインストールでは先に `mcctl upgrade` を実行してください） |
| `warnings` | ユーザーに表示するテキスト |
| `composeService` | `added` または `present` |
| `fixedIPv4` | `minecraft-net` 上のサイドカーのアドレス。ネットワークにサブネットが設定されていない場合は `null`（その場合、PROXY の受信は有効になりません） |

リクエストごとに `tailscale.setup` 監査エントリが書き込まれます。

---

### POST /api/tailscale/start

管理者専用です。`setup` と同様にサイドカーを起動して再同期しますが、`.env` のセットアップ用キー（認証キー、ホスト名、`TAILSCALE_IPV4`）は書き込みません。稼働中のルーターから `serve.json` を再レンダリングし、`ROUTER_TRUSTED_PROXIES`、`TAILSCALE_CONSOLE_URL`、`HOST_IPS` を更新します。**クエリ**: `recreateRouter=true` を指定すると、稼働中の mc-router の PROXY 環境変数が `.env` と異なる場合に mc-router を再作成します（デフォルト `false`）。クエリパラメーターであるため、ボディを送信しないクライアントも引き続き動作します。**レスポンス**: `composeService` と `fixedIPv4` を除く `setup` と同じフィールド。リクエストごとに `tailscale.start` 監査エントリが書き込まれます。

---

### POST /api/tailscale/stop

管理者専用です。サイドカーを停止します。**レスポンス**: `{"success": true, "message": "tailscale sidecar stopped"}`。セットアップが未実行の場合は `409`（`Conflict`）。リクエストごとに `tailscale.stop` 監査エントリが書き込まれます。

失敗した操作も（`403` や `busy` による拒否を除き）、エラーメッセージ付き・認証キーなしで監査されます。

---

## プラットフォーム設定 { #platform-settings }

これらのルートはプラットフォームの `.env`（`<MCCTL_ROOT>/.env`）を読み書きします。どちらも、リクエストに `X-Role: admin` がない場合は `403` と `{"error": "Forbidden", "message": "Administrator role required"}` を返し、いずれも `Cache-Control: no-store` を送信します。`mcctl init` の実行前は `404`（`Platform not initialized (run mcctl init)`）を返します。

### GET /api/platform-settings

```json
{
  "revision": "5f2a...",
  "settings": [
    {
      "key": "HOST_IP",
      "label": "Host IP",
      "description": "Host IPv4 used for nip.io hostnames of newly created servers.",
      "group": "Network & Routing",
      "type": "ipv4",
      "status": "supported",
      "source": "platform-env",
      "editable": true,
      "secret": false,
      "value": "192.168.1.100",
      "restartScope": "next-create"
    },
    {
      "key": "BACKUP_GITHUB_TOKEN",
      "label": "GitHub token",
      "description": "Token used to push world backups.",
      "group": "Backup",
      "type": "secret",
      "status": "supported",
      "source": "platform-env",
      "editable": true,
      "secret": true,
      "configured": true,
      "restartScope": "api"
    }
  ],
  "runtime": [
    { "key": "AUTH_MODE", "source": "pm2-ecosystem", "value": "ip-whitelist" }
  ]
}
```

| フィールド | 説明 |
|-------|-------------|
| `revision` | ファイル内容のバージョン。`PUT` で送り返してください |
| `settings[].type` | `string`、`secret`、`boolean`、`enum`、`integer`、`port`、`ipv4`、`ipv4-list`、`tz`、`repo` のいずれか |
| `settings[].status` | `supported`、`readonly`、`shadowed`、`legacy`、`unknown` のいずれか |
| `settings[].value` / `configured` | シークレットは値を返さず、`configured` のみを返します |
| `settings[].restartScope` | 変更時に再起動が必要な対象：`none`、`next-create`、`router`、`servers`、`playit`、`tailscale`、`api`、`console` のいずれか |
| `runtime` | `ecosystem.config.cjs` がサービスに設定する値（ここでは読み取り専用）：稼働中の API の `AUTH_MODE`、および ecosystem ファイルでまだ定義されている間の `BETTER_AUTH_SECRET` / `BETTER_AUTH_BASE_URL` |

---

### PUT /api/platform-settings

**リクエストボディ**:

```json
{
  "revision": "5f2a...",
  "set": { "HOST_IP": "192.168.1.100" },
  "remove": ["OLD_KEY"]
}
```

- `""` として送信されたシークレットは現在の値を保持します。シークレットは `remove` によってのみクリアされます。
- ファイルはモード `0600` でアトミックに書き込まれます。コメントとキーの順序は保持されます。

**レスポンス**:

```json
{
  "revision": "8c1d...",
  "changedKeys": ["HOST_IP"],
  "removedKeys": ["OLD_KEY"],
  "restartScopes": ["next-create"]
}
```

**エラー**:

| ステータス | 条件 |
|--------|------|
| `400` | 無効な値、読み取り専用キー、`set` と `remove` の両方に含まれるキー、必須キーの削除。ボディに `errors: [{"key", "message"}]` が追加されます |
| `403` | `X-Role` が `admin` ではありません |
| `404` | プラットフォームが初期化されていません |
| `409` | `revision` が古い（ボディに `currentRevision` が追加されます）、または変更によってサーバーのワールドの場所が[ワールド割り当てルール](#world-assignment-rules)に反して移動します（ボディに `servers` が追加されます） |

リクエストごとに、キー名のみ（値は含まない）を記録した `platform.settings.update` 監査エントリが書き込まれます。

---

## 監査ログ { #audit-logs }

監査エントリは `MCCTL_ROOT` 配下の `data/audit.db` に保存されます。CLI と mcctl-api は同じデータベースに書き込みます。

プレイヤーの接続には、アクション `player.join` と `player.leave` が使用され、`actor: "player:<username>"`、`targetType: "server"`、`targetName` にサーバー名が入ります。これらのいずれのフィールドでもフィルタリングできます。参加には `details.player` が含まれます。退出には `details.cause`（`disconnect` または `server_stop`）が追加され、セッションが判明している場合は `joinedAt` と `durationSeconds` も追加されます。参加と切断のタイムスタンプはコンテナログから取得されます。`server_stop` のタイムスタンプは停止が検出された時刻です。

### GET /api/audit-logs

エントリを新しい順に一覧表示します。

**クエリパラメーター**:

| パラメーター | 型 | 説明 |
|-----------|------|-------------|
| `action` | string | アクションフィルター。カンマ区切りで複数のアクションを指定した場合、最初のもののみが適用されます。不明なアクションの場合はフィルターが適用されません |
| `actor` | string | アクターの完全一致（例：`api:console`） |
| `targetType` | string | ターゲットタイプの完全一致（例：`server`） |
| `targetName` | string | ターゲット名の完全一致 |
| `status` | string | `success` または `failure`。その他の値ではフィルターが適用されません |
| `from` | ISO 8601 | 期間の開始 |
| `to` | ISO 8601 | 期間の終了 |
| `limit` | number | 1〜200、デフォルト 50 |
| `offset` | number | スキップするエントリ数、デフォルト 0 |
| `sort` | string | `timestamp:desc`（デフォルト）または `timestamp:asc`。`timestamp:asc` は返されるページの順序を反転します。ページ自体は新しい順で選択されます |

**レスポンス**:

```json
{
  "logs": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "action": "server.create",
      "actor": "api:console",
      "targetType": "server",
      "targetName": "myserver",
      "details": {
        "type": "PAPER",
        "version": "1.21.1",
        "memory": "4G",
        "modpack": null,
        "modpackVersion": null,
        "modLoader": null,
        "excludeFiles": null
      },
      "status": "success",
      "errorMessage": null,
      "timestamp": "2026-02-05T14:32:15.123Z"
    }
  ],
  "total": 1,
  "limit": 50,
  "offset": 0,
  "filters": {
    "action": null,
    "actor": null,
    "targetType": null,
    "targetName": null,
    "status": null,
    "from": null,
    "to": null
  }
}
```

`filters` は送信されたフィルターパラメーターをそのまま返します。

---

### GET /api/audit-logs/stats

全エントリの統計を返します。クエリパラメーターはありません。

```json
{
  "total": 1234,
  "byAction": {
    "server.start": 456,
    "server.stop": 432,
    "player.whitelist.add": 123
  },
  "byStatus": {
    "success": 1180,
    "failure": 54
  },
  "byActor": {
    "api:console": 678,
    "cli:local": 322
  },
  "recentActivity": [],
  "oldestEntry": "2025-11-07T08:00:00.000Z",
  "newestEntry": "2026-02-05T14:32:15.123Z"
}
```

| フィールド | 説明 |
|-------|-------------|
| `byAction` | 出現するアクションごとの件数 |
| `byStatus` | `success` と `failure` の件数 |
| `byActor` | 全エントリにおけるアクターごとの件数 |
| `recentActivity` | 最新の 10 件のエントリ |
| `oldestEntry`, `newestEntry` | タイムスタンプ。エントリがない場合は `null` |

---

### GET /api/audit-logs/:id

関連エントリとともにエントリを 1 件返します。

```json
{
  "log": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "action": "server.create",
    "actor": "api:console",
    "targetType": "server",
    "targetName": "myserver",
    "details": { "type": "PAPER", "version": "1.21.1", "memory": "4G" },
    "status": "success",
    "errorMessage": null,
    "timestamp": "2026-02-05T14:32:15.123Z"
  },
  "relatedLogs": {
    "sameTarget": [
      { "id": "...", "action": "server.start", "targetName": "myserver", "timestamp": "2026-02-05T14:33:00.000Z" }
    ],
    "sameActor": []
  }
}
```

`sameTarget` と `sameActor` は、それぞれ最大 10 件の他のエントリを一覧表示します。

**エラー**: エントリが存在しない場合は `404`。

---

### GET /api/audit-logs/stream

新しいエントリを SSE としてストリーミングします。

```
event: connected
data: {"timestamp":"2026-02-05T14:30:00.000Z"}

event: audit-log
data: {"id":"...","action":"server.start","actor":"api:console","targetType":"server","targetName":"myserver","details":null,"status":"success","errorMessage":null,"timestamp":"2026-02-05T14:35:00.000Z"}

event: heartbeat
data: {"timestamp":"2026-02-05T14:35:30.000Z"}
```

| イベント | 説明 |
|-------|-------------|
| `connected` | ストリームの開始時に 1 回送信されます |
| `audit-log` | この mcctl-api プロセスが書き込んだエントリ。CLI が書き込んだエントリはストリーミングされません |
| `heartbeat` | 30 秒ごと |

ストリームはフィルターパラメーターを受け付けず、すべてのエントリが送信されます。

---

### DELETE /api/audit-logs

指定日時より古いエントリを削除します。`X-Role: admin` が必要です。

**リクエストボディ**:

| フィールド | 型 | 必須 | 説明 |
|-------|------|----------|-------------|
| `before` | ISO 8601 日時 | はい | これより古いエントリを削除します |
| `dryRun` | boolean | いいえ | エントリ数のカウントのみ行います（デフォルト `false`） |

```bash
curl -X DELETE "http://localhost:5001/api/audit-logs" \
  -H "X-API-Key: mctk_xxx" \
  -H "X-Role: admin" \
  -H "Content-Type: application/json" \
  -d '{"before": "2025-11-07T00:00:00.000Z", "dryRun": true}'
```

**レスポンス**:

```json
{
  "deleted": 234,
  "dryRun": true,
  "message": "234 audit log entries would be deleted before 2025-11-07T00:00:00.000Z"
}
```

`dryRun` なしの場合、メッセージは `<n> audit log entries deleted before <before>` となり、エントリが削除された場合は `audit.purge` エントリが書き込まれます。

**エラー**: `400` `before` がない、または日時ではない。`403` `{"error": "Forbidden", "message": "Admin access required for audit log purge"}`。

---

### 監査ログエントリ { #audit-log-entries }

| フィールド | 型 | 説明 |
|-------|------|-------------|
| `id` | string | UUID |
| `action` | string | アクション（下記参照） |
| `actor` | string | 実行者（下記参照） |
| `targetType` | string | ターゲットの種類 |
| `targetName` | string | ターゲットの名前 |
| `details` | object または `null` | アクションのコンテキスト。フィールドはアクションによって異なります |
| `status` | string | `success` または `failure` |
| `errorMessage` | string または `null` | 失敗したアクションのエラー |
| `timestamp` | string | ISO 8601 |

**アクション**:

| 領域 | アクション |
|------|---------|
| サーバー | `server.create`, `server.delete`, `server.start`, `server.stop`, `server.restart`, `server.config`, `server.hostname` |
| プレイヤー | `player.join`, `player.leave`, `player.whitelist.add`, `player.whitelist.remove`, `player.whitelist.toggle`, `player.ban`, `player.unban`, `player.op`, `player.op.level`, `player.deop`, `player.kick` |
| ワールド | `world.create`, `world.delete`, `world.assign`, `world.release`, `world.map.render` |
| ファイル | `file.read`, `file.write`, `file.delete`, `file.mkdir`, `file.rename`, `file.upload`, `file.download` |
| Mod | `mod.add`, `mod.remove` |
| バックアップスケジュール | `backup.schedule.create`, `backup.schedule.update`, `backup.schedule.delete`, `backup.schedule.enable`, `backup.schedule.disable`, `backup.schedule.run` |
| 設定スナップショット | `config.snapshot.create`, `config.snapshot.delete`, `config.snapshot.restore`, `config.snapshot.schedule.create`, `config.snapshot.schedule.update`, `config.snapshot.schedule.delete`, `config.snapshot.schedule.enable`, `config.snapshot.schedule.disable` |
| システム | `audit.purge`, `platform.settings.update`, `playit.start`, `playit.stop`, `tailscale.setup`, `tailscale.start`, `tailscale.stop`, `router.restart` |

**アクター**:

| アクター | 書き込み元 |
|-------|------------|
| `api:console` | ほとんどの mcctl-api ルート |
| `api:<user>` | ファイルルートと `PUT /api/platform-settings`。ユーザーは `X-User` から取得します（ない場合は `api:console`） |
| `cli:local` | `mcctl` コマンド |
| `scheduler` | スケジュールされたバックアップ後の保持ポリシーによるクリーンアップ |

使用されている**ターゲットタイプ**：`server`、`world`、`player`、`service`（`mc-router`、`playit`、`tailscale`）、`system`（監査ログのパージ）、`platform`（`.env`）、`backup`、`backup-schedule`、`config-snapshot-schedule`、`audit`。

---

## レガシー { #legacy }

### POST /api/auth/login

ユーザー名とパスワードを `<MCCTL_ROOT>/users.yaml` と照合します。現在の mcctl のバージョンではこのファイルは作成されません。Web Console のアカウントはコンソールのデータベースに保存され、`mcctl console user` で管理されます。そのため、新規インストールではこのルートは `401` を返します。また、通常の API 認証も必要です。

**リクエストボディ**:

```json
{
  "username": "admin",
  "password": "secret"
}
```

**レスポンス（200）**：

```json
{
  "id": "user-123",
  "username": "admin",
  "role": "admin",
  "name": "admin"
}
```

**レスポンス (401)**:

```json
{
  "error": "Unauthorized",
  "message": "Invalid username or password"
}
```

`username` または `password` が空の場合も `401`（`Username and password are required`）を返します。ファイルの読み込み中に失敗した場合は、`500` と `{"error": "Internal Server Error", "message": "Authentication service error"}` を返します。

---

### GET /api/auth/me

`X-User` ヘッダーと `X-Role` ヘッダーで指定されたユーザーを返します。

**ヘッダー**:

| ヘッダー | 説明 |
|--------|-------------|
| `X-User` | ユーザー名 |
| `X-Role` | ユーザーロール。ない場合、`role` は `user` になります |

**レスポンス**:

```json
{
  "username": "admin",
  "role": "admin"
}
```

`X-User` がない場合、`401` と `{"error": "Unauthorized", "message": "Not authenticated"}` を返します。

---

### POST /servers/:id/console/exec

`/api` プレフィックスなしで RCON コマンドを実行するための代替エンドポイントです。`:id` はサーバー名です（すでに `mc-` で始まる値はコンテナ名として使用されます）。`docker exec mc-<id> rcon-cli -- <command>` を実行し、サーバーが存在するかどうかはチェックしません。

**リクエストボディ**:

```json
{
  "command": "help"
}
```

**レスポンス**:

```json
{
  "output": "...",
  "exitCode": 0
}
```

`output` は前後の空白を除去した標準出力で、出力がない場合は標準エラー出力になります。`exitCode` は `docker exec` の終了コードです（実行できなかった場合は 1）。空白のみのコマンドには `400` と `error: "ValidationError"` を返します。

---

## コード例 { #code-examples }

### Python

```python
import requests

API_URL = "http://localhost:5001"
API_KEY = "mctk_your_key_here"

headers = {"X-API-Key": API_KEY}

# List servers
response = requests.get(f"{API_URL}/api/servers", headers=headers)
servers = response.json()["servers"]

# Start a server
requests.post(f"{API_URL}/api/servers/survival/start", headers=headers)

# Execute command
response = requests.post(
    f"{API_URL}/api/servers/survival/exec",
    headers=headers,
    json={"command": "list"}
)
print(response.json()["output"])

# Create a world and assign it to the stopped server "survival"
requests.post(
    f"{API_URL}/api/worlds",
    headers=headers,
    json={"name": "newworld", "seed": "12345", "serverName": "survival"}
)
```

### JavaScript/TypeScript

```typescript
const API_URL = "http://localhost:5001";
const API_KEY = "mctk_your_key_here";

const headers = {
  "X-API-Key": API_KEY,
  "Content-Type": "application/json"
};

// List servers
const servers = await fetch(`${API_URL}/api/servers`, { headers })
  .then(res => res.json());

// Start a server
await fetch(`${API_URL}/api/servers/survival/start`, {
  method: "POST",
  headers
});

// Execute command
const result = await fetch(`${API_URL}/api/servers/survival/exec`, {
  method: "POST",
  headers,
  body: JSON.stringify({ command: "list" })
}).then(res => res.json());
console.log(result.output);

// Stream logs (SSE). fetch can send X-API-Key; the browser EventSource cannot.
const res = await fetch(`${API_URL}/api/servers/survival/logs?follow=true`, { headers });
const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
let buffer = "";
for (;;) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += value;
  const events = buffer.split("\n\n");
  buffer = events.pop() ?? "";
  for (const event of events) {
    const line = event.split("\n").find(l => l.startsWith("data: "));
    if (!line) continue;
    const message = JSON.parse(line.slice("data: ".length));
    if (message.type === "server-log") console.log(message.data.log);
  }
}
```

### Bash/curl

```bash
#!/bin/bash
API_URL="http://localhost:5001"
API_KEY="mctk_your_key_here"

# サーバーを一覧表示します
curl -H "X-API-Key: $API_KEY" "$API_URL/api/servers"

# サーバーを起動します
curl -X POST -H "X-API-Key: $API_KEY" "$API_URL/api/servers/survival/start"

# コマンドを実行します
curl -X POST \
  -H "X-API-Key: $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"command": "list"}' \
  "$API_URL/api/servers/survival/exec"

# ワールドを一覧表示します
curl -H "X-API-Key: $API_KEY" "$API_URL/api/worlds"

# ワールドを作成します
curl -X POST \
  -H "X-API-Key: $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name": "newworld", "seed": "12345"}' \
  "$API_URL/api/worlds"

# 停止中のサーバー「survival」にワールドを割り当てます
curl -X POST \
  -H "X-API-Key: $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"serverName": "survival"}' \
  "$API_URL/api/worlds/newworld/assign"

# ログを追跡します（SSE）
curl -N -H "X-API-Key: $API_KEY" "$API_URL/api/servers/survival/logs?follow=true"
```
