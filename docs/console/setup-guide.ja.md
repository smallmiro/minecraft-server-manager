# 完全セットアップガイド: 初期化からコンソールまで

このガイドでは、mcctl プラットフォームの初期化から、Web ベースの管理インターフェースを備えた Management Console の起動まで、**ワンストップの完全なセットアップ**手順を説明します。最後には、CLI と Web の両方で管理できる、完全に稼働する Minecraft サーバー管理プラットフォームが完成します。

## 概要

セットアップは、主に次の 3 つのフェーズで構成されています。

```mermaid
flowchart LR
    A["mcctl init"] --> B["mcctl console init"]
    B --> C["mcctl console service start"]

    A --- A1["Platform Setup"]
    B --- B1["API + Console Setup"]
    C --- C1["Launch Services"]
```

| フェーズ | コマンド | 内容 |
|-------|---------|-------------|
| **1. プラットフォームの初期化** | `mcctl init` | ディレクトリ構成を作成し、Docker ネットワークを構成し、ホスト IP を設定します |
| **2. コンソールの初期化** | `mcctl console init` | API/Console サービスをインストールし、管理者ユーザーを作成し、認証を構成します |
| **3. サービスの起動** | `mcctl console service start` | PM2 で管理される API と Console のプロセスを起動します |

## 前提条件 {#prerequisites}

開始する前に、次のものがインストールされていることを確認してください。

- [x] **Node.js 18 以上**
  ```bash
  node --version  # Should be v18.0.0 or higher
  ```

- [x] **Docker Engine 24.0.0 以上**
  ```bash
  docker --version
  docker compose version  # v2.20.0 or higher required
  ```

- [x] **mcctl CLI がグローバルにインストール済み**
  ```bash
  npm install -g @minecraft-docker/mcctl
  mcctl --version
  ```

- [x] **PM2 6 以上がグローバルにインストール済み**（フェーズ 2 から必要）
  ```bash
  npm install -g pm2
  pm2 --version  # Should be 6.0.0 or higher
  ```

- [x] **ポートが利用可能**
  - Web コンソール用のポート 5000
  - API 用のポート 5001

!!! tip "新規インストールの場合"
    mcctl をまだインストールしていない場合は、Node.js、Docker、mcctl のセットアップ手順について [インストールガイド](../getting-started/installation.md) を参照してください。

## フェーズ 1: プラットフォームの初期化（`mcctl init`）

`mcctl init` コマンドは、Minecraft サーバーを実行するための基盤となるプラットフォームをセットアップします。

### コマンドの実行

```bash
mcctl init
```

初期化処理は 6 つのステップで進みます。

### ステップ 1: 前提条件の確認

mcctl は、必要なソフトウェアがすべてインストールされ、バージョン要件を満たしているかを自動的に確認します。

```
[1/6] Checking prerequisites...
  ✓ Node.js            v20.10.0  (>= 18.0.0)
  ✓ Docker Engine      v24.0.7  (>= 24.0.0)
  ✓ Docker Compose     v2.24.5  (>= 2.20.0)
  ✓ avahi-daemon       running  (>= any)
```

avahi-daemon は任意です。見つからない場合は、その行にインストールのヒントとともに `⚠` が表示され、init はそのまま続行されます。

!!! warning "前提条件の確認に失敗した場合"
    いずれかの確認に失敗すると、init 処理は停止し、不足しているコンポーネントのインストール方法が表示されます。問題を解決してから、再度 `mcctl init` を実行してください。

### ステップ 2: ディレクトリ構成

mcctl は、プラットフォームのディレクトリ構成を `~/minecraft-servers/`（デフォルト）に作成します。

```
[2/6] Creating directory structure...

  Created: ~/.minecraft-servers/servers
  Created: ~/.minecraft-servers/servers/_template
  Created: ~/.minecraft-servers/worlds
  Created: ~/.minecraft-servers/shared/plugins
  Created: ~/.minecraft-servers/backups
```

!!! tip "カスタムデータディレクトリ"
    別の場所を使用するには、`--root` を指定します。
    ```bash
    mcctl --root /path/to/data init
    ```

### ステップ 3: テンプレートファイル

設定テンプレートがデータディレクトリにコピーされます。

```
[3/6] Copying template files...

  Copied: docker-compose.yml
  Copied: .env
  Copied: .gitignore
  Copied: servers/compose.yml
  Copied: servers/global.env
  Copied: servers/_template/docker-compose.yml
  Copied: servers/_template/config.env
  ✓ Set DOCKER_GID from docker socket
```

`servers/global.env` には、すべてのサーバーコンテナに渡されるプラットフォームの `.env` キーが記載されています。`DOCKER_GID` は Docker ソケットのグループで、mc-router がソケットを読み取るために必要です。

### ステップ 4: ホスト IP の設定

サーバーのホスト名ルーティング（nip.io）に使用するホスト IP アドレスを選択するよう求められます。

```
[4/6] Configuring host IP address(es)...

  Detected network interfaces:
    192.168.1.100 (eth0)
    172.17.0.1 (docker0)

? Select host IP address(es):
  ✓ 192.168.1.100 (eth0)

  ✓ Set HOST_IP=192.168.1.100
```

!!! info "複数の IP"
    複数のネットワークインターフェース（例: LAN + VPN）がある場合は、複数の IP を選択できます。最初の IP がプライマリの `HOST_IP` となり、すべての IP がマルチホスト名ルーティング用に `HOST_IPS` に保存されます。

### ステップ 4.5: playit.gg の設定（任意）

必要に応じて、ポート転送なしで外部アクセスを可能にする [playit.gg](https://playit.gg) のトンネリングを有効にできます。

```
[4.5/6] Configuring playit.gg (optional)...

  playit.gg enables external access without port forwarding.
  Setup: https://playit.gg/account/agents/new-docker

? Enable playit.gg tunneling? No
  ✓ playit.gg disabled
```

!!! note "後で設定する場合"
    playit.gg は、後から `mcctl init --reconfigure` でいつでも設定できます。初回セットアップでは、このステップをスキップしても問題ありません。

### ステップ 5: 設定ファイル

プラットフォームの設定ファイル `.mcctl.json` が作成されます。

```
[5/6] Creating configuration...

  Created: .mcctl.json
```

### ステップ 6: Docker ネットワーク

mcctl は、Minecraft サーバー専用の Docker ブリッジネットワークを作成します。

```
[6/6] Setting up Docker network...

  ✓ Created network: minecraft-net
```

### 初期化の完了

すべてのステップが正常に完了すると、次のように表示されます。

```
════════════════════════════════════════════════════════
  ✓ Platform initialized successfully!
════════════════════════════════════════════════════════

  Next steps:

  1. Edit configuration (optional):
     nano ~/minecraft-servers/.env

  2. Create your first server:
     mcctl create myserver

  3. Connect via Minecraft:
     myserver.local:25565

  For help:
     mcctl --help
```

この時点で、CLI から Minecraft サーバーを作成・管理する準備が整いました。Web ベースの管理インターフェースを追加するには、フェーズ 2 に進んでください。

---

## フェーズ 2: コンソールの初期化（`mcctl console init`） {#phase-2-console-initialization-mcctl-console-init}

`mcctl console init` コマンドは Management Console をインストールして構成します。Management Console は、REST API（`mcctl-api`）と、任意の Web 管理 UI（`mcctl-console`）を提供します。

### コマンドの実行

```bash
mcctl console init
```

### ステップ 1: 前提条件の確認

コンソールの初期化では、プラットフォームの初期化に加えて、追加の前提条件を確認します。

```
Checking prerequisites...
  ✓ Node.js            v20.10.0  (>= 18.0.0)
  ✓ Docker Engine      v24.0.7  (>= 24.0.0)
  ✓ Docker Compose     v2.24.5  (>= 2.20.0)
  ✓ PM2                v6.0.14  (>= 6.0.0)
```

!!! warning "PM2 が必要"
    `pm2` コマンドが `PATH` 上にない場合、またはバージョンが 6.0.0 より古い場合、`mcctl console init` は停止します。PM2 をグローバルにインストールしてください。
    ```bash
    npm install -g pm2
    ```
    mcctl は自身の処理（例: `mcctl console service`）用に PM2 ライブラリを同梱していますが、それによって `pm2` コマンドが `PATH` に追加されるわけではないため、この確認の要件は満たされません。

### ステップ 2: サービスの選択

インストールするサービスを選択するよう求められます。

```
Initialize Console Service

  Node.js: v20.10.0
  PM2: 6.0.14

? Select services to install:
  ✓ mcctl-api       - REST API server for managing Minecraft servers
  ○ mcctl-console   - Web UI for server management
```

| サービス | 説明 | デフォルトポート |
|---------|-------------|-------------|
| **mcctl-api** | Docker と RCON を介して Minecraft サーバーを管理する Fastify REST API サーバー | 5001 |
| **mcctl-console** | ダッシュボード、サーバー管理、管理者機能を備えた Next.js Web アプリケーション | 5000 |

!!! tip "API のみのモード"
    REST API のみが必要な場合（自動化、スクリプト、独自 UI の構築など）は、`mcctl-api` のみを選択してください。`mcctl console init` を再度実行すれば、後からいつでも `mcctl-console` を追加できます。

### ステップ 3: 管理者ユーザーの設定（コンソールのみ）

`mcctl-console` を選択した場合は、管理者アカウントの作成を求められます。

**管理者のメールアドレス**:

```
? Admin email? admin@example.com
```

メールアドレスは Better Auth による認証に使用されます。

**管理者の名前**:

```
? Admin name? Administrator
```

管理者アカウントの表示名です。

**管理者パスワード**:

```
? Admin password? ********
```

パスワードの要件:

- 8 文字以上
- 大文字（A-Z）を 1 文字以上
- 小文字（a-z）を 1 文字以上
- 数字（0-9）を 1 文字以上

!!! note "API のみのモード"
    `mcctl-api` のみを選択した場合（`mcctl-console` を選択しない場合）、管理者ユーザーの設定は完全にスキップされます。認証は代わりに API アクセスモードで処理されます。

### Step 4: API アクセスモード {#step-4-api-access-mode}

REST API の認証モードを選択します。

```
? API access mode?
  ● internal       - Local network only (default, most secure)
  ○ api-key        - External access with API key
  ○ ip-whitelist   - IP-based access control
  ○ api-key-ip     - Both API key and IP required
  ○ open           - No authentication (development only)
```

| モード | セキュリティレベル | 推奨用途 |
|------|---------------|----------|
| `internal` | 最高 | 自宅/ローカルネットワークでのデプロイ |
| `api-key` | 高 | リモートアクセス、自動化スクリプト |
| `ip-whitelist` | 高 | 既知のクライアント IP、社内ネットワーク |
| `api-key-ip` | 最大 | 両方を必要とする高セキュリティ環境 |
| `open` | なし | ローカルでの開発/テストのみ |

!!! note "アクセスモード"
    `mcctl console init` は、アクセスモードを mcctl-api が認識する値として `AUTH_MODE` に書き込みます: `internal` → ループバック（127.0.0.1、::1）に限定した `ip-whitelist`、`api-key-ip` → `combined`、`open` → `disabled`。`api-key` と `ip-whitelist` はそのまま書き込まれます。

    各モードと後から変更する方法については、[アクセスモード](#access-modes)を参照してください。

!!! danger "open モードに関する警告"
    `open` モードはすべての認証を無効にします。選択すると、確認プロンプトが表示されます。
    ```
    WARNING: Open mode has no authentication. Use only for local development!
    ? Are you sure you want to use open mode? No
    ```
    本番環境やインターネットからアクセス可能なネットワークでは、絶対に `open` モードを使用しないでください。

### Step 5: API キーの生成（条件付き）

`api-key` または `api-key-ip` モードを選択した場合、API キーが自動的に生成されます。

```
Generating API key...  API key generated
```

API キーは初期化の最後に表示されます。**安全に保存してください** -- 表示されるのは一度だけです。

### Step 6: IP ホワイトリストの設定（条件付き） {#step-6-ip-whitelist-configuration-conditional}

`ip-whitelist` または `api-key-ip` モードを選択した場合、許可する IP の入力を求められます。

```
? Allowed IPs (comma-separated)? 127.0.0.1, 192.168.1.0/24
```

個別の IPv4 アドレスまたは CIDR 範囲をカンマ区切りで入力できます。

!!! warning "mcctl-console をインストールする場合は 127.0.0.1 を含めてください"
    Web コンソールは同じホストから mcctl-api を呼び出し、mcctl-api はリストにないアドレスからのリクエストを拒否します（HTTP 403）。mcctl-console もインストールする場合は、`127.0.0.1` を含めてください。アドレスで記述してください。`localhost` というエントリはプロンプトでは受け付けられますが、どのリクエストにも一致しません。

### Step 7: サービスのインストール

`mcctl-console` を選択した場合、まず `data/mcctl.db` に管理者ユーザーが作成されます。その後、選択したパッケージ（mcctl-api、mcctl-console）が未インストールであれば npm からインストールされます。

```
Creating admin user...  Admin user created
Checking mcctl-api installation...  mcctl-api ready
Checking mcctl-console installation...  mcctl-console ready
```

パッケージはデータルート配下の `.services/` ディレクトリにインストールされます。

### Step 8: PM2 Ecosystem の設定

PM2 ecosystem 設定ファイルが生成されます。

```
Resolving service script paths...  Using production node_modules paths
Generating PM2 ecosystem config...  PM2 ecosystem config generated
```

これによりデータディレクトリ（デフォルトは `~/minecraft-servers`）に `ecosystem.config.cjs` が作成され、PM2 が API と Console のプロセスをどのように実行するかが定義されます。

`mcctl-console` を選択した場合、このステップではコンソールのセッションシークレット `BETTER_AUTH_SECRET` もデータディレクトリの `.env` に書き込まれます。既に使用中のシークレットは保持されるため、サインイン中のユーザーはサインインしたままになります。

### Step 9: 設定の保存

管理設定が保存されます。

```
Saving configuration...  Configuration saved
```

### Console の初期化完了

すべてのステップが完了すると、概要が表示されます。

```
Console Service initialized!

  Configuration:
    Config file: /home/user/minecraft-servers/.mcctl-admin.yml
    Console DB:  /home/user/minecraft-servers/data/mcctl.db
    PM2 config:  /home/user/minecraft-servers/ecosystem.config.cjs
    Access mode: internal

  Endpoints:
    API:     http://localhost:5001
    Console: http://localhost:5000

  Next steps:
    1. Start the service: mcctl console service start
    2. Access the console in your browser
```

`api-key` または `api-key-ip` モードを選択した場合は、API キーも表示されます。

```
  API Key (save this, shown only once):
    mctk_a1B2c3D4e5F6g7H8i9J0...
```

`ip-whitelist` と `api-key-ip` の場合は、概要に許可された IP も一覧表示されます。利用状況分析が有効な場合は、最後にその旨の通知が表示されます（[利用状況分析](web-console.md#usage-analytics)を参照）。

!!! warning "API キーを保存してください"
    API キーは初期化時に一度だけ表示されます。コピーして安全な場所に保管してください。実行中の API が使用するキーは `ecosystem.config.cjs` 内の `AUTH_API_KEY` です。新しいキーを取得するには、`mcctl console init --force` で再初期化してください。`mcctl console api key regenerate` は現在このキーを変更しません（[CLI コマンド](cli-commands.md#mcctl-console-api)の警告を参照）。

---

## Phase 3: サービスの起動（`mcctl console service start`） {#phase-3-starting-services-mcctl-console-service-start}

すべての設定が完了したら、サービスを起動します。`--console` は mcctl-api と mcctl-console を起動します。フラグを指定しない場合、両方がインストールされていれば、どのサービスを起動するかを尋ねられます。

```bash
mcctl console service start --console
```

### サービスの起動

PM2 が設定済みのサービスを起動します。

```
[INFO] Starting console services via PM2...
[INFO]   Started mcctl-api
[INFO]   Started mcctl-console
[INFO] Console services started successfully
```

### ステータスの確認

起動後、コマンドは HTTP で各サービスをチェックし（最大 15 秒待機）、ステータスレポートを表示します。サービスが正常な状態にならない場合、レポートにはそのサービスの `Health:` 行が表示され、コマンドは終了コード 1 で終了します。

```
  Console Service Status (PM2)

  mcctl-api
    Status: online
    PID: 12345
    CPU: 0%
    Memory: 50.2 MB
    Uptime: 5s
    Restarts: 0

  mcctl-console
    Status: online
    PID: 12346
    URL: http://localhost:5000
    CPU: 0%
    Memory: 80.5 MB
    Uptime: 3s
    Restarts: 0

  All services healthy
```

### API のヘルスチェック

API エンドポイントをテストします。

```bash
curl http://localhost:5001/health
```

期待されるレスポンス:

```json
{"status":"ok","timestamp":"2026-10-25T12:00:00.000Z"}
```

### Web コンソールへのアクセス

1. ブラウザを開き、`http://localhost:5000` にアクセスします
2. `mcctl console init` で作成した管理者のメールアドレスとパスワードでログインします
3. Minecraft サーバー一覧を含むダッシュボードが表示されます

---

## セットアップの完全な例

最初から最後までのセットアップの流れは次のとおりです。

```bash
# ステップ 1: mcctl をインストールします
npm install -g @minecraft-docker/mcctl

# ステップ 2: プラットフォームを初期化します
mcctl init
# 対話型プロンプトに従います(IP の選択、playit.gg)

# ステップ 3: 最初の Minecraft サーバーを作成します
mcctl create survival -t PAPER -v 1.21.1

# ステップ 4: Management Console を初期化します
mcctl console init
# サービスを選択 -> 管理者ユーザーを作成 -> アクセスモードを選択

# ステップ 5: Console サービスを起動します
mcctl console service start --console

# ステップ 6: すべてが実行中であることを確認します
mcctl status                    # Check Minecraft servers
mcctl console service status    # Check Console services
curl http://localhost:5001/health  # Check API health

# ステップ 7: Web コンソールを開きます
# ブラウザーで http://localhost:5000 にアクセスします
```

---

## 設定ファイルリファレンス

セットアップをすべて完了すると、データディレクトリに次のファイルが作成されます。

| ファイル | 作成元 | 説明 |
|------|-----------|-------------|
| `.mcctl.json` | `mcctl init` | プラットフォーム設定（バージョン、デフォルト値、機能） |
| `.env` | `mcctl init` | 環境変数（HOST_IP、タイムゾーン、RCON パスワードなど）。`mcctl console init` によりコンソールのセッションシークレット `BETTER_AUTH_SECRET` が追加されます |
| `docker-compose.yml` | `mcctl init` | mc-router 用のメインの Docker オーケストレーション |
| `.mcctl-admin.yml` | `mcctl console init` | Console サービスの設定（アクセスモード、ポート） |
| `data/mcctl.db` | `mcctl console init` | ユーザーアカウント用の SQLite データベース（Better Auth） |
| `ecosystem.config.cjs` | `mcctl console init` | API と Console 用の PM2 プロセス設定 |

### 環境変数 {#environment-variables}

| 変数 | 説明 | デフォルト |
|----------|-------------|---------|
| `MCCTL_ROOT` | データディレクトリのパス | `~/minecraft-servers` |
| `PORT` | 各サービスの待ち受けポート。各サービスの `env` ブロックで設定します | `5001`（mcctl-api）、`5000`（mcctl-console） |
| `HOST` | mcctl-api の待ち受けアドレス | `internal` アクセスモードでは `127.0.0.1`、それ以外では `0.0.0.0` |
| `HOSTNAME` | Console サーバーのホスト名 | `0.0.0.0` |
| `MCCTL_API_URL` | 内部 API の URL | `http://127.0.0.1:5001` |
| `NODE_ENV` | 環境モード | `production` |
| `LOG_LEVEL` | mcctl-api のログレベル: `fatal`、`error`、`warn`、`info`、`debug`、`trace`、`silent` | `NODE_ENV=production` の場合は `info`、それ以外は `debug` |
| `WORLD_UPLOAD_MAX_SIZE` | `POST /api/worlds/upload` で受け付けるワールド ZIP の最大サイズ（バイト） | `1073741824`（1 GB） |
| `BETTER_AUTH_SECRET` | コンソールのセッションシークレット。`mcctl console init` により `<root>/.env` に書き込まれます。変更すると全員がサインアウトされます | 自動生成 |
| `BETTER_AUTH_BASE_URL` | コンソールの公開 URL。`<root>/.env` から読み込まれます。`localhost`、プライベート LAN アドレス、`.local` 名以外のアドレスからユーザーがコンソールを開く場合に設定してください（[Web コンソールにログインできない](#cannot-log-in-to-web-console)を参照） | `http://localhost:<console port>` |

### PM2 Ecosystem の設定 {#pm2-ecosystem-configuration}

`mcctl console init` コマンドは、データディレクトリに `ecosystem.config.cjs` を生成します（`<root>/ecosystem.config.cjs`。`<root>` は `MCCTL_ROOT` で、デフォルトは `~/minecraft-servers`）。サービスパッケージは `<root>/.services/` 配下にインストールされ、ファイルでは絶対パスで参照されます。以下の値は `<root>` = `/home/user/minecraft-servers` の場合の例です。

```javascript
// ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'mcctl-api',
      script: '/home/user/minecraft-servers/.services/node_modules/@minecraft-docker/mcctl-api/dist/index.js',
      cwd: '/home/user/minecraft-servers',
      env: {
        NODE_ENV: 'production',
        PORT: 5001,
        HOST: '127.0.0.1', // internal access mode; 0.0.0.0 for the other modes
        MCCTL_ROOT: '/home/user/minecraft-servers',
        AUTH_MODE: 'ip-whitelist', // written for the "internal" access mode, see the "Access modes" note in Step 4
        AUTH_IP_WHITELIST: '127.0.0.1,::1,::ffff:127.0.0.1',
        // AUTH_API_KEY is added for the api-key access modes
      },
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      autorestart: true,
      max_memory_restart: '500M',
      // Shutdown waits for a running auto-backup to re-enable auto-save (#734)
      kill_timeout: 130000,
    },
    {
      name: 'mcctl-console',
      script: '/home/user/minecraft-servers/.services/node_modules/@minecraft-docker/mcctl-console/.next/standalone/platform/services/mcctl-console/server.js',
      cwd: '/home/user/minecraft-servers',
      env: {
        NODE_ENV: 'production',
        PORT: 5000,
        HOSTNAME: '0.0.0.0',
        MCCTL_API_URL: 'http://127.0.0.1:5001',
        MCCTL_ROOT: '/home/user/minecraft-servers',
        // MCCTL_API_KEY is added for the api-key access modes
        // BETTER_AUTH_SECRET is written to .env, not here
      },
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      autorestart: true,
      max_memory_restart: '500M',
    },
  ],
};
```

`AUTH_MODE` の値は選択したアクセスモードから変換されます。[Step 4](#step-4-api-access-mode) の「アクセスモード」の注記を参照してください。

ファイルには `mcctl console init` で選択したサービスのみが記載されます。`.services/` ディレクトリ導入前のインストールではパッケージが `<root>/node_modules/` に置かれており、パッケージがそこに見つかった場合、`mcctl console init` は引き続きその場所を使用します。

`kill_timeout: 130000` により、mcctl-api はシャットダウン時に実行中の自動バックアップを完了するための時間を確保できます。v3.0.0 より前のバージョンで書き込まれたファイルにはこの設定がありません。[mcctl-api に自動バックアップを完了する時間を与える](../advanced/upgrade-runbook.md#pm2-kill-timeout)を参照してください。

---

## アクセスモード {#access-modes}

`mcctl console init` はセットアップ中にアクセスモードを尋ねます（[Step 4](#step-4-api-access-mode)）。モード、API キー、IP ホワイトリストは `ecosystem.config.cjs` の `env` ブロック（`AUTH_MODE`、`AUTH_API_KEY`、`AUTH_IP_WHITELIST`）に書き込まれ、実行中の mcctl-api はこれを読み込みます。`mcctl console api` コマンドはまだこれらの値を変更しません（[CLI コマンド](cli-commands.md#mcctl-console-api)の警告を参照）。そのため、現時点でモードの切り替え、キーの変更、IP ホワイトリストの変更を行うには、`mcctl console init --force` で再初期化してください。

### internal（本番環境に推奨）

内部アクセスのみで、外部には公開されません。自宅/ローカルでのデプロイに最も安全な選択肢です。

```bash
mcctl console init
# API アクセスモードを尋ねられたら "internal" を選択します
```

### api-key

すべての API リクエストに `X-API-Key` ヘッダーが必要です。

```bash
mcctl console init
# 尋ねられたら "api-key" を選択します
# API キーが生成され、表示されます
```

初期化後、API キーが表示されます。安全に保存してください。

新しい API キーを取得するには、`mcctl console init --force` で再初期化してください。`mcctl console api key regenerate` は現在、実行中の API が使用するキーを変更しません。

### ip-whitelist

指定した IP アドレスまたは CIDR 範囲からのアクセスのみを許可します。

```bash
mcctl console init
# 尋ねられたら "ip-whitelist" を選択します
# 尋ねられたら許可する IP を入力します(カンマ区切り)
```

許可する IP を変更するには、`mcctl console init --force` で再初期化し、新しいリストを入力してください。`mcctl console api whitelist` は現在、実行中の API が使用するホワイトリストを変更しません。

mcctl-console もインストールする場合は、リストに `127.0.0.1` を含めてください。[Step 6](#step-6-ip-whitelist-configuration-conditional) の警告を参照してください。`api-key-ip` にも同様に当てはまります。

### api-key-ip

有効な API キーとホワイトリストに含まれるクライアント IP の両方が必要です。

### open（開発専用）

!!! danger "セキュリティリスク"
    このモードはすべての認証を無効にします。本番環境では絶対に使用しないでください！

---

## ユーザー管理 {#user-management}

`mcctl console user` は Web コンソールにサインインするアカウントを管理します。

```bash
mcctl console user add                                   # Add a user (interactive)
mcctl console user list                                  # List users
mcctl console user update operator@example.com --role admin  # Change a role
mcctl console user reset-password operator@example.com   # Reset a password
mcctl console user remove operator@example.com           # Remove a user
```

最後の管理者を削除したり、そのロールを変更したりすることはできません。これにより誤ってロックアウトされることを防ぎます。すべてのオプションと出力については [CLI コマンド](cli-commands.md#mcctl-console-user)を参照してください。

---

## 起動時の自動起動 {#auto-start-on-boot}

システム起動時にサービスが自動的に起動するようにするには、次のようにします。

```bash
# PM2 のスタートアップスクリプトを生成します
pm2 startup

# PM2 が表示するコマンドを実行します(例):
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u $USER --hp $HOME

# 現在のプロセスリストを保存します
pm2 save
```

---

## カスタムポートの設定 {#custom-port-configuration}

デフォルトのポート（5000、5001）が他のサービスと競合する場合は、カスタムポートを指定します。

```bash
mcctl console init --api-port 8001 --console-port 8000
```

`mcctl console init` が対話形式でポートを尋ねることはありません。ポートを設定する方法は `--api-port` と `--console-port` フラグのみです。デフォルトは API が `5001`、コンソールが `5000` です。

ポートは `ecosystem.config.cjs` に書き込まれ、サービスは常にそのポートで起動します。既存のインストールのポートを変更するには、新しい値で再初期化してください: `mcctl console init --force --api-port 8001 --console-port 8000`。

---

## 再初期化

### プラットフォーム設定の再構成

完全な再初期化を行わずにプラットフォーム設定（IP、メモリ、タイムゾーン）を変更するには、次のようにします。

```bash
mcctl init --reconfigure
```

### Console の再初期化 {#reinitialize-console}

Console の設定をリセットするには、次のようにします（メジャーアップデート後に便利です）。

```bash
mcctl console init --force
```

`--force` フラグは確認プロンプトをスキップし、再初期化の前に既存の設定をクリーンアップします。その後、サービスを再度起動してください。

```bash
mcctl console service start --console
```

`--force` は設定を保持しません。PM2 サービスを停止し、`.mcctl-admin.yml` と `ecosystem.config.cjs` を削除します。そのため、API アクセスモードを再度選択することになり、`--api-port` と `--console-port` を指定しない限りポートはデフォルトに戻り、api-key 系のモードでは新しい API キーが生成されます。コンソールのデータベース `data/mcctl.db` は保持されるため、他のユーザーはそのまま残ります。`.env` 内のセッションシークレット `BETTER_AUTH_SECRET` も保持されるため、他のユーザーはサインインしたままになります。既存の管理者のメールアドレスを入力した場合、そのユーザーは（セッションも含めて）削除され、今回入力したパスワードで再作成されます。別のメールアドレスを入力した場合、既存の管理者は残り、新しい管理者が追加されます。

---

## アップグレード {#upgrading}

### mcctl とサービスの更新

```bash
mcctl update
```

`mcctl update` は、mcctl CLI と `<root>/.services/` にインストールされたサービス（`mcctl-api`、`mcctl-console`、`shared` ライブラリ）を一度に更新します。更新された PM2 サービスはそれぞれ自動的に再起動されます。出力にサービスについて `Updated (restart manually)` と表示された場合は、`mcctl console service restart` を実行してください。`.services/` ディレクトリのないインストールではパッケージが `<root>/node_modules` に置かれており、`mcctl update` はそこで更新します。サービスパッケージが 1 つ以上インストールされている場合、このコマンドは Minecraft サーバーのイメージタグを揃え、Docker イメージのプルも行います。これは `--check` と `--cli-only` を指定した場合、およびサービスパッケージがインストールされていない場合はスキップされます。

| オプション | 説明 |
|--------|-------------|
| `--check` | 更新の確認のみを行い、何もインストールしません |
| `--cli-only` | CLI のみを更新し、サービスはそのままにします |
| `--yes` | 確認プロンプトをスキップします |

`npm update -g @minecraft-docker/mcctl` は CLI パッケージのみを更新し、`.services/` 内のサービスには影響しません。すべてのオプションについては [mcctl update リファレンス](../cli/commands.md#mcctl-update)を参照してください。

### メジャーアップデート後の再初期化

リリースに破壊的変更が含まれる場合は、[Console の再初期化](#reinitialize-console)の説明に従ってコンソールを再初期化してください。

---

## アンインストール {#uninstallation}

Management Console を削除するには、次のようにします。

```bash
# コンソールサービスを削除します(対話型)
mcctl console remove

# または確認なしで強制的に削除します
mcctl console remove --force

# 後で再インストールするために設定ファイルを保持します
mcctl console remove --keep-config
```

これにより、次の処理が行われます。

- PM2 プロセス（mcctl-api、mcctl-console）を停止して削除します
- 設定ファイル（`.mcctl-admin.yml`、および存在する場合は旧形式の `users.yaml`）を削除します
- PM2 ecosystem 設定（`ecosystem.config.cjs`）を削除します

!!! warning "データの保持"
    Management Console を削除しても、Minecraft サーバーやワールドデータには影響しません。

!!! note "コンソールのデータベースは保持されます"
    `data/mcctl.db`（コンソールのユーザー、セッション、ユーザーごとのサーバー権限）と `.services/` 内のパッケージは削除されません。これは再インストール後もアカウントが残るようにするための意図的な仕様です。同じ管理者のメールアドレスで `mcctl console init` を再度実行するには `--force` が必要です。指定しない場合、コマンドは `User '<email>' already exists` で失敗します。

完全に最初からやり直すには、データベースも削除してください。

!!! danger "この操作は元に戻せません"
    データベースを削除すると、すべてのコンソールユーザー、セッション、ユーザーごとのサーバー権限が削除されます。

```bash
rm -f ~/minecraft-servers/data/mcctl.db*
```

削除される項目と保持される項目の完全な一覧については、[`mcctl console remove`](cli-commands.md#mcctl-console-remove) を参照してください。

### PM2 のクリーンアップ（任意）

PM2 の設定を完全に削除したい場合は、次のようにします。

```bash
# 保存されたプロセスリストを削除します
pm2 unstartup

# PM2 デーモンを終了します
pm2 kill
```

---

## トラブルシューティング {#troubleshooting}

### プラットフォーム初期化の問題

#### `mcctl init` で「Already Initialized」と表示される

```
[WARN] Platform is already initialized
```

**解決策**: `--reconfigure` を使用して設定を変更するか、データディレクトリを削除して最初からやり直してください。

```bash
# オプション 1: 既存のセットアップを再設定します
mcctl init --reconfigure

# オプション 2: 完全リセット(警告: すべてのサーバーデータが削除されます)
rm -rf ~/minecraft-servers
mcctl init
```

#### Docker ネットワークの作成に失敗する

```
[WARN] Failed to create Docker network (may already exist)
```

**解決策**: ネットワークが既に存在している可能性があります。次のコマンドで確認してください。

```bash
docker network ls | grep minecraft-net
```

### Console 初期化の問題

#### 「Platform not initialized」エラー

```
[ERROR] Platform not initialized. Run: mcctl init
```

**解決策**: `mcctl console init` を実行する前に、まず `mcctl init` を実行してください。

#### PM2 がインストールされていない

```
  ✗ PM2                not found  (>= 6.0.0)
    npm install -g pm2

[ERROR] PM2 is not installed
```

PM2 のバージョンが 6.0.0 より古い場合、この行にはそのバージョンが表示され、エラーは `PM2 version <version> does not meet minimum requirement >= 6.0.0` となります。

**解決策**:

```bash
npm install -g pm2
```

#### パッケージのインストールに失敗する

```
[ERROR] Failed to install mcctl-api: ...
[INFO] Try installing manually: npm install @minecraft-docker/mcctl-api
```

**解決策**: 手動でインストールしてみてください。

```bash
cd ~/minecraft-servers/.services
npm install @minecraft-docker/mcctl-api@latest
npm install @minecraft-docker/mcctl-console@latest
```

### サービス起動の問題 {#service-start-issues}

#### Ecosystem 設定が見つからない

```
[ERROR] Ecosystem config not found.
[INFO] Please run 'mcctl console init' to initialize console services
```

**解決策**: `mcctl console init` を実行して ecosystem 設定を生成してください。

#### ポートが既に使用されている

```bash
# ポートを使用しているプロセスを確認します
lsof -i :5000
lsof -i :5001

# または netstat を使用します
netstat -tlnp | grep -E "5000|5001"
```

**解決策**: 競合しているプロセスを停止するか、`--api-port` と `--console-port` でカスタムポートを使用してください。

#### サービスが再起動を繰り返す {#services-keep-restarting}

```bash
# ログでエラーを確認します
mcctl console service logs -f

# または PM2 のログを直接確認します
pm2 logs mcctl-api --lines 100
pm2 logs mcctl-console --lines 100
```

主な原因:

- 依存関係の不足: `mcctl console init` を再度実行してください
- ポートの競合: カスタムポートを使用してください
- メモリ制限: PM2 は `max_memory_restart`（`ecosystem.config.cjs` では `500M`）を超えたサービスを再起動します。そこで値を引き上げ、`mcctl console service restart --console --force` で適用してください。通常の再起動では以前の PM2 設定が維持されるためです

サービスパッケージがインストールされていることを確認するには、次のようにします（パッケージはデータディレクトリの `.services/` ディレクトリにインストールされます）。

```bash
cd ~/minecraft-servers/.services
npm ls @minecraft-docker/mcctl-api @minecraft-docker/mcctl-console
```

`.services/` ディレクトリのないインストールでは、パッケージは `~/minecraft-servers/node_modules` に置かれています。代わりに `~/minecraft-servers` で `npm ls` を実行してください。

### API アクセスの問題

#### API が 401 Unauthorized を返す {#api-returns-401-unauthorized}

1. **アクセスモードを確認します**（実行中の API は `ecosystem.config.cjs` から読み込みます。`mcctl console api status` は代わりに `api-config.json` を表示します）:
   ```bash
   grep AUTH_MODE ~/minecraft-servers/ecosystem.config.cjs
   ```

2. **API キーを確認します（api-key モードを使用している場合）**:
   - リクエストに `X-API-Key` ヘッダーが含まれていることを確認してください
   - 使用中のキーは `ecosystem.config.cjs` 内の `AUTH_API_KEY` です。新しいキーを取得するには、`mcctl console init --force` で再初期化してください

3. **IP ホワイトリストを確認します（ip-whitelist モードを使用している場合）**: リストにないクライアント IP には HTTP 403 が返されます
   ```bash
   grep AUTH_IP_WHITELIST ~/minecraft-servers/ecosystem.config.cjs
   ```

### ログインの問題

#### Web コンソールにログインできない {#cannot-log-in-to-web-console}

1. 管理者ユーザーが作成されていることを確認します:
   ```bash
   mcctl console user list
   ```

2. 管理者のパスワードをリセットします:
   ```bash
   mcctl console user reset-password admin@example.com
   ```

3. `mcctl-console` が実行中であることを確認します:
   ```bash
   mcctl console service status
   ```

4. `localhost`、プライベート LAN アドレス、`.local` 名以外のアドレス（例: Tailscale の `100.x` アドレス、ドメイン名、HTTPS リバースプロキシ）からコンソールを開く場合は、`.env` で `BETTER_AUTH_BASE_URL` をその URL に設定し、`mcctl console service restart --console` を実行してください。[ログインに失敗する](web-console.md#login-fails)を参照してください。

---

## 次のステップ

セットアップ完了後:

- **[Web コンソールガイド](web-console.md)** - Web 管理画面の使い方を学びます
- **[CLI コマンド](cli-commands.md)** - Console CLI の完全なリファレンス
- **[API リファレンス](../api/endpoints.md)** - REST API ドキュメント
- **[クイックスタート](../getting-started/quickstart.md)** - Minecraft サーバーの作成と管理
