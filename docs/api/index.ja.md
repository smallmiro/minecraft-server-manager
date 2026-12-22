# REST API の概要

mcctl-api は Web Console を支える REST API です。`mcctl` CLI と同じコードでサーバー、ワールド、プレイヤー、バックアップ、mc-router を管理し、スクリプトや他のツールから直接呼び出すこともできます。

- **エンドポイント**: [API Endpoints](endpoints.md) にすべてのルートを記載しています。
- **ベース URL**: `http://<host>:5001`。mcctl-api は `HOST` と `PORT`（デフォルト `5001`）で待ち受けます。`mcctl console init` は、ホスト上のクライアントのみを許可する `internal` アクセスモードでは `HOST: '127.0.0.1'` を、それ以外のモードでは `0.0.0.0` を書き込みます。`HOST` が未設定の場合、API は `0.0.0.0` で待ち受けます。

## アーキテクチャ { #architecture }

mcctl-api と Web Console は、ホスト上で PM2 プロセス `mcctl-api` および `mcctl-console` として動作し、コンテナではありません。mcctl-api は `MCCTL_ROOT`（デフォルト `~/minecraft-servers`）配下のファイルを読み書きし、`docker` および `docker compose` コマンドでコンテナを制御します。Minecraft サーバーのコンテナはポートを公開しません。プレイヤーはポート `25565` の mc-router に接続し、mc-router がホスト名に基づいて各接続をルーティングします。

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        P["Minecraft clients"]
        B["Browser"]
        R["REST clients<br/>curl, scripts"]
    end

    subgraph Host["Host"]
        subgraph PM2["PM2"]
            CON["mcctl-console :5000"]
            API["mcctl-api :5001"]
        end
        FILES[("MCCTL_ROOT<br/>servers/ worlds/ backups/ data/")]
        subgraph Docker["Docker network minecraft-net"]
            ROUTER["mc-router :25565"]
            S1["mc-survival"]
            S2["mc-creative"]
        end
    end

    P -->|":25565"| ROUTER
    ROUTER --> S1 & S2
    B --> CON
    CON -->|"HTTP with X-User, X-Role"| API
    R -->|"HTTP"| API
    API -->|"docker, docker compose"| Docker
    API --> FILES
```

### リクエストの流れ { #request-flows }

**サーバーを起動する**

```mermaid
sequenceDiagram
    participant C as Client
    participant A as mcctl-api
    participant D as Docker

    C->>A: POST /api/servers/survival/start
    A->>A: Authenticate, check the server name
    A->>D: docker compose up -d mc-survival
    D-->>A: exit code 0
    A-->>C: { success: true, action: "start", ... }
```

**RCON コマンドを実行する**

```mermaid
sequenceDiagram
    participant C as Client
    participant A as mcctl-api
    participant MC as mc-survival

    C->>A: POST /api/servers/survival/exec<br/>{ command: "list" }
    A->>MC: docker exec mc-survival rcon-cli -- list
    MC-->>A: "There are 3 of a max of 20 players online: ..."
    A-->>C: { success: true, output: "There are 3 ..." }
```

**ワールドを割り当てる**

```mermaid
sequenceDiagram
    participant C as Client
    participant A as mcctl-api
    participant W as WorldManagementUseCase

    C->>A: POST /api/worlds/survival/assign<br/>{ serverName: "myserver" }
    A->>W: assignWorldByName("survival", "myserver")
    W->>W: 1. Check the world name and that worlds/survival exists
    W->>W: 2. Read every server's LEVEL; refuse if another server uses the world
    W->>W: 3. Refuse unless mc-myserver is stopped
    W->>W: 4. Write LEVEL=survival (server.yaml and config.env)
    W-->>A: success
    A-->>C: { success: true, worldName: "survival", serverName: "myserver" }
```

**サーバーログを追跡する（SSE）**

```mermaid
sequenceDiagram
    participant C as Client
    participant A as mcctl-api
    participant D as Docker

    C->>A: GET /api/servers/survival/logs?follow=true
    A-->>C: 200 text/event-stream
    A-->>C: data: {"type":"server-log","data":{"log":"..."}} (last 100 lines)
    A->>D: docker logs -f --tail 0 mc-survival
    loop Each new line
        D-->>A: log line
        A-->>C: data: {"type":"server-log","data":{"log":"..."}}
    end
    loop Every 30 seconds
        A-->>C: : heartbeat
    end
```

## 認証 { #authentication }

mcctl-api は、`AUTH_EXCLUDE_PATHS`（デフォルト `/health`）に含まれるパスを除くすべてのリクエストを検証します。モードは `AUTH_MODE` で設定します:

| モード | 要件 | リクエストヘッダー |
|------|-------------|----------------|
| `disabled` | なし（開発用途のみ） | - |
| `api-key` | `AUTH_API_KEY` | `X-API-Key: <key>` |
| `ip-whitelist` | 接続元アドレスが `AUTH_IP_WHITELIST` に含まれていること（リバースプロキシ経由の場合はプロキシのアドレス） | - |
| `basic` | `AUTH_USERS` に登録されたユーザー | `Authorization: Basic <base64 of user:password>` |
| `combined` | API キーと IP ホワイトリストの両方を検証 | `X-API-Key: <key>` |

```bash
# api-key または combined モード
curl -H "X-API-Key: mctk_your_key_here" http://localhost:5001/api/servers

# basic モード
curl -u admin:password http://localhost:5001/api/servers
```

API キーは `X-API-Key` からのみ読み取られます。`Authorization: Bearer` ヘッダーは受け付けません。

### 設定 { #auth-configuration }

これらは `mcctl-api` プロセスの環境変数です。`mcctl console init` は、これらを `<MCCTL_ROOT>/ecosystem.config.cjs` 内の `mcctl-api` アプリの `env` ブロックに書き込みます。

| 変数 | 説明 |
|----------|-------------|
| `AUTH_MODE` | 上記のいずれかのモード。未設定または不明な値の場合は、`NODE_ENV=production` なら `api-key`、それ以外は `disabled` |
| `AUTH_API_KEY` | `X-API-Key` と照合するキー。`api-key` と `combined` で必須 |
| `AUTH_IP_WHITELIST` | カンマ区切りのアドレスまたは CIDR 範囲（例: `127.0.0.1,192.168.1.0/24`）。`ip-whitelist` と `combined` で必須 |
| `AUTH_USERS` | `{"username": "...", "passwordHash": "<bcrypt hash>"}` の JSON 配列。`basic` で必須 |
| `AUTH_EXCLUDE_PATHS` | 認証をスキップするパスのカンマ区切りリスト。デフォルトは `/health,/health/` |

選択したモードに必要な変数が設定されていない場合、mcctl-api は起動しません。

`mcctl console init` はアクセスモードを尋ね、次のように書き込みます（[Access Modes](../console/setup-guide.md#access-modes)）:

| `mcctl console init` のモード | 書き込まれる `AUTH_MODE` |
|---------------------------|---------------------|
| `internal`（デフォルト） | `127.0.0.1,::1,::ffff:127.0.0.1` を指定した `ip-whitelist`: Web Console などホスト自身のクライアントのみ |
| `api-key` | 生成されたキーを使う `api-key`（キーは一度だけ表示されます） |
| `ip-whitelist` | 入力したアドレスを使う `ip-whitelist` |
| `api-key-ip` | 生成されたキーと入力したアドレスを使う `combined` |
| `open` | `disabled` |

後からモードやキーを変更するには、`mcctl console init --force` を実行してください。`mcctl console api` コマンドは `api-config.json` を更新するだけで、実行中の API はこのファイルを読み込みません。

認証失敗時:

| ステータス | ボディ |
|--------|------|
| `401` | `{"error": "AuthenticationError", "message": "Missing X-API-Key header"}`（ほかに `Invalid API key`、`Missing or invalid Authorization header`、`Invalid credentials`） |
| `403` | `{"error": "AuthenticationError", "message": "IP address not allowed"}` |

### ユーザーとロールのヘッダー { #user-headers }

Web Console は、これらを必要とするリクエストを転送する際に、サインイン中のユーザーの名前とロールを `X-User` と `X-Role` として付加します。名前が印字可能な ASCII でない場合（例: 韓国語の名前）、`X-User` にはユーザーのメールアドレスが入ります。その他のクライアントは、これらのルートを使う際に同じヘッダーを送信してください:

| ヘッダー | 使用箇所 |
|--------|---------|
| `X-Role` | `DELETE /api/audit-logs`、`GET /api/platform-settings`、`PUT /api/platform-settings`、および Tailscale の `POST` ルートは、値が `admin` でない限り `error: "Forbidden"` とともに `403` を返します。`GET /api/auth/me` はこれを `role` として返します |
| `X-User` | ファイル系ルートと `PUT /api/platform-settings` の監査ログのアクター `api:<user>`（その他のルートは `api:console` を記録）。`GET /api/auth/me` で必須 |

Web Console では、mc-router の再起動など、さらに多くの操作がコンソール自体によって管理者に制限されています。

## エラー { #errors }

エラーは単一の JSON 形式を使用します:

```json
{
  "error": "NotFound",
  "message": "Server 'unknown' not found"
}
```

| `error` | ステータス | 意味 |
|---------|--------|---------|
| `BadRequest` | 400 | ルートが入力を拒否しました（例: ワールドのオプションを 2 つ同時に指定） |
| `Bad Request` | 400 | リクエストがルートのスキーマ（型、範囲、パターン、必須フィールド）に一致しません |
| `AuthenticationError` | 401, 403 | [認証](#authentication)を参照してください |
| `Forbidden` | 403 | ルートに `X-Role: admin` が必要か、パスが許可されたディレクトリの外を指しています（ファイルおよびマップのルート） |
| `NotFound` | 404 | サーバー、ワールド、プレイヤー、ファイル、スケジュール、またはエントリが見つかりません |
| `Not Found` | 404 | 不明なルート |
| `Conflict` | 409 | 現在の状態により拒否されました: サーバーが存在する、または実行中である、ワールドが別のサーバーで使用中である、別の操作がロックを保持している |
| `PayloadTooLarge` | 413 | ファイルまたはアップロードがサイズ上限を超えています |
| `InternalServerError` | 500 | 操作が失敗しました。理由は `message` に示されます |
| `BadGateway` | 502 | クライアント専用 Mod の判定に失敗しました（`GET /api/mods/:slug/client-only`） |
| `ServiceUnavailable` | 503 | コンテナランタイムが応答しませんでした（タイムアウトを含む）（サーバー一覧、ステータス、詳細、ログ、exec、ルーターと playit のステータス、ワールドのリセット、スナップショットの復元、バックアップのルート）。応答には `Retry-After: 5` が含まれます。「判定不能」が「停止」や「存在しない」として報告されることはありません。そのほか、開いているイベントストリームが多すぎる場合や、API のシャットダウン中のすべてのリクエストでも返されます |

一部のルート（レガシールート、ブロック統計、サーバー操作）は別の名前を使用します。詳細は各セクションに記載しています。

スキーマ違反の場合、`message` にフィールド名が示されます。一部のルートは `statusCode` と `code` も返します:

```json
{
  "statusCode": 400,
  "code": "FST_ERR_VALIDATION",
  "error": "Bad Request",
  "message": "querystring/limit must be <= 200"
}
```

不明なルートは `{"message": "Route GET:/api/unknown not found", "error": "Not Found", "statusCode": 404}` とともに `404` を返します。

### ステータスコード { #status-codes }

| コード | 意味 |
|------|---------|
| 200 | 成功 |
| 201 | 作成済み（サーバー、ワールド、ワールドのアップロード、設定スナップショット、バックアップまたはスナップショットのスケジュール） |
| 204 | 削除済み、ボディなし（設定スナップショット、設定スナップショットのスケジュール） |
| 400 | 無効なリクエスト |
| 401 | 未認証 |
| 403 | 許可されていないアドレス、管理者ロールが必要、または許可されたディレクトリ外のパス |
| 404 | 見つかりません |
| 409 | 現在の状態との競合 |
| 413 | サイズ超過 |
| 500 | 操作の失敗 |
| 502 | 上流の Mod ソースの失敗 |
| 503 | Docker に問い合わせできない、イベントストリームが多すぎる、または API がシャットダウン中（再試行が有効な場合は `Retry-After: 5`） |

## Server-Sent Events { #sse }

ストリーミングを行うルートは `Content-Type: text/event-stream` を使用します。メッセージの形式は 2 種類あります:

| 形式 | ワイヤーフォーマット | ルート |
|-------|-------------|--------|
| 名前付きイベント | `event: <name>` と `data: <JSON>` | サーバーステータス、プレイヤー名簿とリアルタイム位置、ルーターのステータスとログ、監査ログ、マップのレンダリング、ブロック統計 |
| 型付きメッセージ | `event:` 行のない `data: {"type": "<type>", "data": {...}}` | サーバーログ（`server-log`、`connection-closed`）、サーバー作成（`server-create`、`server-create-log`） |

- **ハートビート。** 長時間接続のストリームは、30 秒ごとにコメント行 `: heartbeat` を送信します。監査ログのストリームは代わりに `{"timestamp": "..."}` を含む `event: heartbeat` を送信します。マップのレンダリングとブロック統計のストリームはジョブの終了とともに終わり、ハートビートは送信しません。
- **ポーリング間隔。** ポーリングを行うストリームは `interval` をミリ秒単位で受け取ります（1000～60000、デフォルト 5000）: サーバーステータス、プレイヤー名簿、プレイヤーのリアルタイム位置、ルーターのステータス。
- **切断。** 接続を閉じると、その背後のポーリングまたは `docker logs` プロセスが停止します。サーバー作成はクライアントが切断した後も実行を続けますが、ブロック統計の解析はキャンセルされます。
- **制限。** 同時に開けるストリームは最大 100 個です。101 個目のリクエストには `Retry-After: 5` とともに `503` が返されます。ストリームは 1 時間後にサーバー側で閉じられますが、`EventSource` は自動で再接続します（Web Console は試行の間に 3 秒待機します）。ハンドラーの処理中に離脱したクライアントにはストリームは提供されません。
- **ストリーム内のエラー。** プレイヤー名簿のストリームは、失敗したポーリングをスキップして次のポーリングを続行します。`follow=true` のログストリームは、`docker logs` を実行できない場合に `connection-closed` を送信して終了します。
- **シャットダウン。** `SIGTERM` を受け取ると、API は開いているすべてのストリームを終了し、新しいリクエストには `503` を返し、実行中のリクエストを 5 秒間待ってから残りを打ち切ります。実行中の自動バックアップは最大 120 秒待機し、合計 125 秒で、`ecosystem.config.cjs` の `kill_timeout` である 130 秒を下回ります。
- **ブラウザー。** ブラウザーの `EventSource` API はリクエストヘッダーを追加できないため、`X-API-Key` を送信できません。API がヘッダーを必要としない場合（`disabled` または `ip-whitelist`）にのみ使用してください。それ以外の場合は、`curl -N` やストリームリーダーを使った `fetch` など、ヘッダーを設定できるクライアントでストリームを読み取ってください。Web Console は独自のルートを通じて、サインイン中のユーザーにストリームを中継します。

```bash
curl -N -H "X-API-Key: mctk_your_key_here" \
  "http://localhost:5001/api/servers/survival/logs?follow=true&lines=50"
```

## クイックスタート { #quick-start }

```bash
# 1. mcctl-api と Web コンソールをセットアップします。
#    API アクセスモードを選択します。api-key モードではキーが一度だけ表示されます。
mcctl console init

# 2. mcctl-api を起動します
mcctl console service start --api

# 3. ヘルスチェック（認証不要）
curl http://localhost:5001/health

# 4. サーバーを一覧表示します。デフォルトの internal モードでは、ホスト自身からのリクエストにキーは不要です
curl http://localhost:5001/api/servers

# api-key または api-key-ip モードでは、キーを送信します
curl -H "X-API-Key: <key>" http://localhost:5001/api/servers
```

キーは `ecosystem.config.cjs` の `mcctl-api` の `env` ブロックにも `AUTH_API_KEY` として保存されます。

## OpenAPI と Swagger UI { #swagger }

Swagger UI（`/docs`）と OpenAPI ドキュメント（`/docs/json`）は、`NODE_ENV` が `production` でない場合、または `SWAGGER_ENABLED=true` の場合にのみ提供されます。`mcctl console init` はインストール済みパッケージに対して `NODE_ENV=production` を設定するため、通常のインストールではこれらは提供されません。有効にするには、`<MCCTL_ROOT>/.env` に `SWAGGER_ENABLED=true` を追加し（PM2 が mcctl-api を `MCCTL_ROOT` で実行するため、mcctl-api は起動時にこのファイルを読み込みます）、`mcctl console service restart --api` を実行してください。

どちらのパスも他のルートと同じ認証を使用します。`api-key` モードではブラウザーで `/docs` を直接開けないため、`curl -H "X-API-Key: <key>" http://localhost:5001/docs/json` でドキュメントを取得し、OpenAPI ビューアーで開いてください。

## エンドポイントグループ { #endpoint-groups }

| グループ | ルート |
|-------|--------|
| [Health](endpoints.md#health) | `GET /health` |
| [Servers](endpoints.md#servers) | 一覧、詳細、ステータスストリーム、作成、削除、起動/停止/再起動、RCON、ログ |
| [Server configuration](endpoints.md#server-configuration) | `config.env` の設定、ワールドのリセット |
| [Hostnames](endpoints.md#hostnames) | サーバーのカスタムホスト名 |
| [Mods](endpoints.md#mods) | サーバーの Mod、インストール済み jar、Modrinth 検索 |
| [Files](endpoints.md#files) | `servers/<name>/data` のファイルマネージャー |
| [Players and access lists](endpoints.md#players) | 名簿、プレイヤーの詳細、リアルタイム位置、ホワイトリスト、BAN、オペレーター、キック |
| [Worlds](endpoints.md#worlds) | 一覧、作成、アップロード、割り当て、解除、削除、ワールド情報、マップ、ブロック統計 |
| [Router](endpoints.md#router) | mc-router のステータス、ストリーム、再起動 |
| [Backups](endpoints.md#backups) | GitHub へのワールドバックアップとバックアップスケジュール |
| [Config snapshots](endpoints.md#config-snapshots) | サーバー設定ファイルのスナップショット、差分、スケジュール |
| [playit.gg](endpoints.md#playit) | playit-agent のステータス、起動、停止 |
| [Tailscale](endpoints.md#tailscale) | Tailscale サイドカーのステータス、セットアップ、起動、停止（管理者） |
| [Platform Settings](endpoints.md#platform-settings) | プラットフォームの `.env` |
| [Audit logs](endpoints.md#audit-logs) | 照会、統計、ストリーム、削除 |
| [Legacy](endpoints.md#legacy) | `/api/auth/login`、`/api/auth/me`、`/servers/:id/console/exec` |

## 次のステップ

- **[API Endpoints](endpoints.md)**: すべてのルート
- **[Setup Guide](../console/setup-guide.md)**: mcctl-api と Web Console のセットアップ
- **[CLI Commands](../console/cli-commands.md)**: `mcctl console` コマンド
