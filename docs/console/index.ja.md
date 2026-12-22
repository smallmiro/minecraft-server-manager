# Management Console の概要

Management Console は、Docker Minecraft サーバー向けの Web ベースの管理インターフェースと REST API を提供します。モダンな Web コンソールを通じて、サーバーのリモート管理、監視、運用を行えます。

!!! info "ステータス"
    **mcctl-api**（REST API）と **mcctl-console**（Web UI）は、mcctl の各リリースとともに npm で公開されています。`mcctl console init` でインストールしてください。

## アーキテクチャ

```
                              +---------------------+
                              |    Web Browser      |
                              |  (Admin Console)    |
                              +----------+----------+
                                         |
                                    :5000 (HTTP)
                                         |
+------------------------+     +---------v---------+
|                        |     |                   |
|  Minecraft Servers     |     |  mcctl-console    |
|  (mc-xxx containers)   |     |  (Next.js + Auth) |
|                        |     |                   |
+----------+-------------+     +---------+---------+
           ^                             |
           |                      :5001 (Internal)
           |                             |
           |                   +---------v---------+
           |                   |                   |
           +-------------------+    mcctl-api      |
            docker CLI         |  (Fastify REST)   |
            (compose)          |                   |
                               +-------------------+
```

## コンポーネント

### mcctl-api（REST API サーバー）

Fastify ベースの REST API サーバーで、次の機能を提供します。

- **サーバー管理**: Minecraft サーバーの一覧表示、起動、停止、再起動
- **サーバー情報**: ヘルスステータス、プレイヤー、リソース使用量
- **RCON 連携**: コンソールコマンドのリモート実行
- **Swagger ドキュメント**: `NODE_ENV` が `production` でない場合、または `SWAGGER_ENABLED=true` が設定されている場合に、`/docs` で自動生成された API ドキュメントを提供します（`mcctl console init` は API を `NODE_ENV=production` で実行するため、その後は無効になります）
- **ヘルスチェック**: `/health` に組み込みのヘルスエンドポイントがあります

デフォルトポート: `5001`

### mcctl-console（Web 管理 UI）

Next.js 製の Web アプリケーションで、次の機能を提供します。

- **ダッシュボード**: サーバー、プレイヤー、ワールド、mc-router を一目で確認でき、SSE によるリアルタイムのステータス、サーバーのクイック操作、最近のアクティビティを表示します
- **サーバー**: サーバー一覧、サーバー作成、およびコンソール、プレイヤー、ワールド、アクティビティ、Mod、ファイル、設定履歴、バックアップ、アクセス、オプションの各タブを備えた詳細ページ
- **ワールド**: ワールドの一覧表示、作成またはアップロード、割り当て、解放、削除。マップやブロック統計を含むワールド詳細
- **プレイヤー**: サーバーごとのホワイトリスト、オペレーター、BAN、および全サーバーのオンラインプレイヤー
- **監査**: フィルター、統計、ライブ更新、エクスポート機能付きのアクティビティログ
- **バックアップ**: Git リポジトリへのワールドバックアップ、バックアップスケジュール、設定スナップショット
- **ルーティング**: mc-router のルーティングテーブル、ルーターのステータスと再起動、ルーターのライブログ、playit.gg による外部アクセス
- **設定とユーザー**: すべてのユーザー向けのアカウント設定。管理者向けの Platform Settings（プラットフォームの `.env`）と読み取り専用のユーザー一覧
- **ユーザー認証**: Better Auth による安全なログイン
- **BFF プロキシ**: 安全な API アクセスのための Backend-for-Frontend パターン
- **React Query フック**: 自動キャッシュによる型安全なデータ取得

デフォルトポート: `5000`

#### BFF プロキシのルート

コンソールは、すべての API リクエストを `/api/` 配下の Next.js サーバールート経由でプロキシします。例:

| ルート | 説明 |
|-------|-------------|
| `/api/servers/*` | サーバー管理（一覧表示、作成、削除、起動/停止/再起動） |
| `/api/servers/:name/exec` | RCON コマンドの実行 |
| `/api/servers/:name/logs` | サーバーログの取得 |
| `/api/worlds/*` | ワールド管理（一覧表示、作成、アップロード、削除、割り当て/解放、マップ、統計） |
| `/api/players/*` | ホワイトリスト、オペレーター、BAN、キック |
| `/api/backup/*` | ワールドのバックアップ、復元、バックアップスケジュール |
| `/api/router/*` | mc-router のステータスと再起動 |
| `/api/sse/*` | リアルタイムストリーム（サーバーステータス、ログ、ルーターログ）。サインイン済みのセッションが必要です |

このアーキテクチャにより、API キーがブラウザに渡ることはありません。これらのルートの背後にある mcctl-api のエンドポイントについては、[API リファレンス](../api/endpoints.md)を参照してください。

## 認証モード

Management Console は複数の認証モードをサポートしています。

| モード | 説明 | ユースケース |
|------|-------------|----------|
| `internal` | 内部アクセスのみ、外部公開なし（最も安全） | 本番環境のデフォルト |
| `api-key` | X-API-Key ヘッダーによる外部アクセス | 自動化/スクリプト |
| `ip-whitelist` | IP ベースのアクセス制御 | 既知のクライアント IP |
| `api-key-ip` | API キーと IP の両方が必要 | 高セキュリティ |
| `open` | 認証なし | 開発環境のみ |

!!! note
    `mcctl console init` は、アクセスモードを mcctl-api が認識する値として `AUTH_MODE` に書き込みます: `internal` → ループバック（127.0.0.1、::1）に限定した `ip-whitelist`、`api-key-ip` → `combined`、`open` → `disabled`。`api-key` と `ip-whitelist` はそのまま書き込まれます。

!!! warning "セキュリティ警告"
    本番環境では `open` モードを絶対に使用しないでください。すべての認証が無効になり、サーバーが不正アクセスにさらされます。

## 機能

### サーバー管理

- すべての Minecraft サーバーをステータス付きで表示
- サーバーの起動、停止、再起動
- サーバーログのリアルタイム表示
- プレイヤー数とサーバーのヘルス状態の監視

### コンソール連携

- Web インターフェースから RCON コマンドを実行
- サーバーログをリアルタイムで追跡（コマンドに対する RCON の応答は表示されません）
- 標準的な Minecraft コマンドをすべてサポート

### ユーザー管理

- ロールベースのアクセス制御による複数のユーザーアカウント
- Admin ロール: すべての機能へのフルアクセス
- User ロール: アカウントに付与されたサーバーのみにアクセス可能（サーバーごとに Viewer、Operator、Owner のいずれかの権限）

## クイックスタート

> **注意**: `mcctl admin` コマンドは非推奨です。代わりに `mcctl console` を使用してください。`admin` コマンドのエイリアスは後方互換性のために引き続き動作しますが、将来のリリースで削除される予定です。

### 1. Management Console の初期化

```bash
mcctl console init
```

対話形式のプロンプトに従って、次の項目を設定します。

1. インストールするサービスの選択（mcctl-api、mcctl-console）
2. 管理者のメールアドレスと名前（コンソールを選択した場合は必須）
3. 管理者パスワード（8 文字以上、大文字・小文字・数字が必要）
4. API アクセスモード（internal、api-key、ip-whitelist、api-key-ip、open）
5. IP ホワイトリスト（該当する場合。mcctl-console も併せてインストールする場合は `127.0.0.1` を含めてください）

### 2. Management Console の起動

```bash
mcctl console service start --console
```

`--console` を指定すると mcctl-api と mcctl-console が起動します。フラグを指定しない場合、両方がインストールされていると、どのサービスを起動するかを確認されます。

### 3. Web コンソールへのアクセス

ブラウザを開き、次の URL にアクセスします。

```
http://localhost:5000
```

初期化時に作成した管理者の認証情報でログインしてください。

## 要件

- mcctl プラットフォームが初期化済みであること（`mcctl init`）
- Docker が稼働していること（Docker Engine 24 以降、Docker Compose 2.20 以降）
- Node.js 18 以降と PM2 6 以降がグローバルにインストールされていること（`npm install -g pm2`）。`mcctl console init` が両方を確認します
- ポート 5000 と 5001 が利用可能であること（または `mcctl console init --api-port` / `--console-port` で指定したポート）

## 設定ファイル

初期化後、次のファイルが作成されます。

| ファイル | 説明 |
|------|-------------|
| `~/minecraft-servers/.mcctl-admin.yml` | Management Console の設定 |
| `~/minecraft-servers/data/mcctl.db` | コンソールのユーザーデータベース（SQLite、Better Auth。`mcctl-console` を選択した場合に作成） |
| `~/minecraft-servers/ecosystem.config.cjs` | PM2 の ecosystem 設定 |
| `~/minecraft-servers/.env` | `mcctl-console` を選択した場合、`mcctl console init` がコンソールのセッションシークレットである `BETTER_AUTH_SECRET` を追加します（既存のシークレットは保持されます） |

## 次のステップ

- **[セットアップガイド](setup-guide.md)** - 詳細なセットアップ手順
- **[CLI コマンド](cli-commands.md)** - CLI の完全なリファレンス
- **[API リファレンス](../api/endpoints.md)** - REST API ドキュメント
- **[Web コンソールガイド](web-console.md)** - Web インターフェースの使い方
