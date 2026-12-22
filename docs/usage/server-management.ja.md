# サーバーの起動と停止ガイド

このガイドでは、mcctl で管理する Minecraft サーバーの起動、停止、再起動のすべての方法をまとめています。

## 概要

サーバーのライフサイクルを管理する方法はいくつかあります。

| 方法 | 対象範囲 | 最適な用途 |
|--------|-------|----------|
| [mcctl CLI](#mcctl-cli-commands) | 個別のサーバーまたは全サーバー | 日常的な管理 |
| [Docker Compose](#docker-compose-direct) | インフラ全体または個別のコンテナ | 上級ユーザー |
| [Web Console](#web-console) | ブラウザ経由で個別のサーバー | 視覚的な管理 |
| [PM2](#pm2-service-management) | Management Console のサービス | コンソールのライフサイクル |
| [Auto-Scale](#auto-scale-mc-router) | プレイヤーのアクティビティに基づく自動起動・停止 | 手間のかからない運用 |
| [Kubernetes (k3s)](kubernetes.md) | k3s クラスタ上のサーバー（mcctl 3.6.0 以降） | 複数ノードのホームラボ |

---

## mcctl CLI コマンド {#mcctl-cli-commands}

### インフラ全体を起動する

mc-router とすべての Minecraft サーバーを起動します。

```bash
mcctl up
```

これは `docker compose up -d` と同等です。mc-router と登録済みのすべてのサーバーを含むプラットフォーム全体を起動します。

### インフラ全体を停止する

すべてのサーバーと mc-router を停止します。

```bash
mcctl down
```

すべての mc-* コンテナを停止し、`docker compose down` を実行してコンテナを削除します。`minecraft-net` ネットワークは保持されます。

### 個別のサーバーを起動する

```bash
# 特定のサーバーを起動します
mcctl start myserver

# すべての Minecraft サーバーを起動します（mc-router は除く）
mcctl start --all
```

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--all` | `-a` | すべての Minecraft サーバーを起動します（ルーターを除く） |

### 個別のサーバーを停止する

```bash
# 特定のサーバーを停止します
mcctl stop myserver

# すべての Minecraft サーバーを停止します（mc-router は除く）
mcctl stop --all
```

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--all` | `-a` | すべての Minecraft サーバーを停止します（ルーターを除く） |

### サーバーを再起動する

サーバーを再起動するには（例: 設定変更後）:

```bash
mcctl stop myserver && mcctl start myserver
```

サーバーが起動していない場合、`mcctl stop` は終了コード 2 で終了し、`&&` により起動がスキップされます。その場合は `mcctl start myserver` を単独で実行してください。`BACKUP_AUTO_ON_STOP=true` を設定している場合、`mcctl stop` を実行するたびにワールドもバックアップされます。

!!! tip "再起動が必要なタイミング"
    次の操作の後はサーバーを再起動する必要があります。

    - `config.env` の設定を変更したとき
    - `server.properties` を変更したとき
    - Mod やプラグインを追加・削除したとき
    - メモリ割り当てを変更したとき

### mc-router を個別に管理する

```bash
mcctl router start     # Start mc-router only
mcctl router stop      # Stop mc-router only
mcctl router restart   # Restart mc-router
```

プレイヤーがホスト名ルーティングでサーバーに接続するには、mc-router が起動している必要があります。

---

## Docker Compose（直接操作） {#docker-compose-direct}

Docker Compose コマンドを直接使いたい上級ユーザー向けです。すべてのコマンドはプラットフォームのルートディレクトリ（デフォルト: `~/minecraft-servers`）から実行してください。

### すべてを起動する

```bash
cd ~/minecraft-servers
docker compose up -d
```

### すべてを停止する

```bash
cd ~/minecraft-servers
docker compose down
```

### 個別のコンテナを起動・停止する

```bash
# 特定のサーバーコンテナーを起動します
docker compose up -d mc-myserver

# 特定のサーバーコンテナーを停止します
docker compose stop mc-myserver

# 特定のコンテナーを再起動します
docker compose restart mc-myserver
```

### コンテナのステータスを確認する

```bash
docker compose ps
```

!!! note "mcctl CLI の使用を推奨"
    Docker Compose コマンドを直接実行しても動作しますが、`mcctl` コマンドは mDNS 登録や compose ファイルの管理などの追加処理も行います。Docker Compose の直接実行は、トラブルシューティングや高度なシナリオで必要な場合にのみ使用してください。

---

## Web Console

Management Console は、`http://localhost:5000` でサーバー管理用のブラウザベースのインターフェースを提供します。

### 前提条件

Management Console がインストールされ、起動している必要があります。

```bash
mcctl console init       # First-time setup
mcctl console service start --console   # Start mcctl-api and the console
```

### Web UI によるサーバー操作

**Dashboard** では、各サーバーの行にクイックアクションボタンが表示されます。

| ボタン | 動作 | 使用可能な状態 |
|--------|--------|----------------|
| Start | サーバーを起動します | サーバーが停止中 |
| Console | サーバーのコンソールページを開きます | サーバーが稼働中 |
| Stop | グレースフルシャットダウンします（事前に確認あり） | サーバーが稼働中 |
| Restart | 停止してから起動します（事前に確認あり） | サーバーが稼働中 |

### サーバー詳細ページ

サーバーカードをクリックすると、詳細な操作画面にアクセスできます。

1. サーバー操作セクションの **Start/Stop/Restart** ボタン
2. **Console Panel** - `stop` を含む RCON コマンドを実行してサーバーを停止できます
3. **Real-time Status** - SSE ベースのリアルタイムなステータス更新（ポーリングなし）

### REST API

プログラムから操作する場合は、API エンドポイントを使用してください。

```bash
# サーバーを起動します
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/start

# サーバーを停止します
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/stop

# サーバーを再起動します
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/restart
```

認証の詳細については [API Reference](../api/index.md) を参照してください。

---

## PM2 によるサービス管理 {#pm2-service-management}

PM2 が管理するのは Management Console のサービス（mcctl-api と mcctl-console）であり、Minecraft サーバー自体ではありません。

### コンソールサービスのコマンド

```bash
# Management Console サービスを起動します
mcctl console service start

# Management Console サービスを停止します
mcctl console service stop

# Management Console サービスを再起動します
mcctl console service restart

# サービスのステータスを確認します
mcctl console service status
```

mcctl-api とコンソールの両方がインストールされている場合、`--api` や `--console` を指定せずに `start`、`stop`、`restart` を実行すると、対象のサービスを尋ねられます。ターミナルがない場合は失敗します。スクリプトでは `--console`（mcctl-api とコンソール。`stop` の場合はコンソールのみ）または `--api`（mcctl-api のみ。`stop` の場合は両方のサービス）を指定してください。

### PM2 コマンドの直接実行

```bash
# 管理対象のすべてのプロセスを表示します
pm2 list

# ログを表示します
pm2 logs mcctl-api
pm2 logs mcctl-console

# サービスを再起動します
pm2 restart mcctl-api
pm2 restart mcctl-console
```

!!! warning "PM2 と Minecraft サーバーの違い"
    PM2 が管理するのは **Management Console**（API + Web UI）であり、Minecraft サーバーではありません。Minecraft サーバーは Docker コンテナで管理されます。

---

## Auto-Scale（mc-router） {#auto-scale-mc-router}

mc-router は、プレイヤーのアクティビティに基づくサーバーの自動起動・停止に対応しています。リソースを最適化するための推奨される方法です。

### 仕組み

1. **Auto-Scale Up**: スリープ中のサーバーのホスト名にプレイヤーが接続すると、mc-router が Docker コンテナを自動的に起動します
2. **Auto-Scale Down**: 設定されたアイドルタイムアウトの間プレイヤーがいない場合、mc-router がコンテナを停止します

```
Player connects → mc-router detects → Docker container starts → Player joins
                                                                    ↓
                                                          No players for 10m
                                                                    ↓
                                                    mc-router stops container
```

### 設定

オートスケールの設定は、`<root>/docker-compose.yml` 内の `router` サービスの `environment:` にあります。

```yaml
  router:
    environment:
      AUTO_SCALE_UP: "true"            # Start a stopped server when a player connects
      AUTO_SCALE_DOWN: "true"          # Stop idle servers
      AUTO_SCALE_DOWN_AFTER: "10m"     # Idle timeout before stopping (1m, 5m, 10m, 30m, 1h)
      DOCKER_TIMEOUT: "120s"           # Container start timeout (Go time.Duration: 120s, 2m)
      AUTO_SCALE_ASLEEP_MOTD: "§e§lServer is sleeping§r\n§7Connect to wake up!"   # MOTD of a stopped server
```

変更を反映するには `mcctl router start` を実行します（`docker compose up -d router` によりコンテナが再作成されます）。`mcctl router restart` では古い値のままです。`mcctl upgrade` はルーターのイメージタグの変更と不足しているキー（`group_add`、`logging`、`io.mcctl.role` ラベル、PROXY 環境変数のエントリ）の追加のみを行い、既存の値は変更しないため、これらの編集はアップグレード後も維持されます。

!!! note "新しいイメージと停止中のサーバー"
    mc-router はスリープ中のサーバーの既存コンテナを起動するため、`mcctl update` で新しいイメージを取得した後も、停止中のサーバーはコンテナが再作成されるまで古いイメージで起動し続けます。`mcctl update` はこの再作成を提案します（[`mcctl update`](../cli/commands.md#mcctl-update) を参照）。手動で行う場合は、プラットフォームディレクトリから `docker compose up --no-start --no-deps mc-<server>` を実行してください。

### プレイヤーから見た動作

オートスケールが有効な場合:

- **スリープ中のサーバー**: プレイヤーにはカスタム MOTD が表示され、再接続を求められます
- **起動中のサーバー**: コンテナが起動するまでプレイヤーはしばらく待機します（通常 30〜120 秒）
- **稼働中のサーバー**: 通常どおりプレイでき、手動で起動したサーバーとの違いはありません

!!! tip "接続時の自動起動"
    オートスケールを有効にすると、サーバーを手動で起動する必要はありません。プレイヤーが接続するだけでサーバーが自動的に起動します。

---

## Kubernetes（k3s） {#kubernetes-k3s}

mcctl 3.6.0 からは、k3s または MicroK8s クラスターでもサーバーを動かせます。クラスターの構築、mcctl の接続、Docker Compose と異なるコマンドについては [k3s ガイド](kubernetes.md) を参照してください。

---

## クイックリファレンス

### よくあるシナリオ

=== "すべてを起動"

    ```bash
    mcctl up
    ```

=== "すべてを停止"

    ```bash
    mcctl down
    ```

=== "1 台のサーバーを再起動"

    ```bash
    mcctl stop myserver && mcctl start myserver
    ```

=== "全サーバーのみ起動"

    ```bash
    mcctl start --all
    ```

=== "全サーバーのみ停止"

    ```bash
    mcctl stop --all
    ```

### コマンド一覧

| タスク | コマンド |
|------|---------|
| すべてを起動（ルーター + サーバー） | `mcctl up` |
| すべてを停止 | `mcctl down` |
| 1 台のサーバーを起動 | `mcctl start <name>` |
| 1 台のサーバーを停止 | `mcctl stop <name>` |
| 全サーバーを起動（ルーターを除く） | `mcctl start --all` |
| 全サーバーを停止（ルーターを除く） | `mcctl stop --all` |
| mc-router のみ起動 | `mcctl router start` |
| mc-router のみ停止 | `mcctl router stop` |
| mc-router を再起動 | `mcctl router restart` |
| コンソールサービスを起動 | `mcctl console service start` |
| コンソールサービスを停止 | `mcctl console service stop` |

Kubernetes で異なるコマンドについては、[k3s でサーバーを起動・停止する](kubernetes.md#k3s-start-stop) を参照してください。

### インフラとサーバーの違い

インフラ用コマンドとサーバー用コマンドの違いを理解しておきましょう。

| 対象範囲 | 起動 | 停止 | 影響範囲 |
|-------|-------|------|-----------------|
| **インフラ全体** | `mcctl up` | `mcctl down` | mc-router + 全サーバー |
| **全サーバー** | `mcctl start --all` | `mcctl stop --all` | すべての Minecraft サーバー（ルーターを除く） |
| **単一サーバー** | `mcctl start <name>` | `mcctl stop <name>` | 1 台の Minecraft サーバー |
| **ルーターのみ** | `mcctl router start` | `mcctl router stop` | mc-router のみ |
| **コンソールサービス** | `mcctl console service start` | `mcctl console service stop` | API + Web UI（PM2） |

## 関連項目

- [CLI コマンドリファレンス](../cli/commands.md) - コマンドの完全なリファレンス
- [ネットワークガイド](../advanced/networking.md) - ホスト名ルーティングと DNS
- [Web Console ガイド](../console/web-console.md) - Web UI の詳細
- [API リファレンス](../api/index.md) - REST API エンドポイント
- [k3s で mcctl を動かす](kubernetes.md) - k3s クラスターの構築、mcctl の接続、サーバーの起動・停止
- [Kubernetes で mcctl をインストールして管理する](../getting-started/kubernetes.md) - k3s または MicroK8s での移行、バックアップ、アップグレード
