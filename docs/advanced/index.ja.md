# 高度な機能

このセクションでは、Docker Minecraft Server プラットフォームの高度な設定と機能について説明します。

## 概要

本プラットフォームは、本番環境へのデプロイや複雑な構成向けに、いくつかの高度な機能を提供しています:

- **ネットワーク** - nip.io マジック DNS、mDNS、mc-router の設定
- **外部アクセス** - ポート開放なしでインターネット全体からアクセスできる playit.gg トンネリング
- **バックアップ** - ワールドデータの GitHub への自動バックアップ
- **アップグレード手順書** - リリースに依存しない、全コンポーネントのアップグレード手順とアップグレード後の検証
- **RCON** - サーバー管理用のリモートコンソールプロトコル
- **ワールド管理** - サーバーへのワールドの割り当て（1 ワールドにつき 1 サーバー）
- **オートスケーリング** - プレイヤーのアクティビティに基づくサーバーの自動起動・停止

## 機能ガイド

<div class="grid cards" markdown>

-   :material-network:{ .lg .middle } **ネットワーク**

    ---

    nip.io、mDNS、mc-router を使ってホスト名ルーティングを設定します

    [:octicons-arrow-right-24: ネットワークガイド](networking.md)

-   :material-earth:{ .lg .middle } **外部アクセス(playit.gg)**

    ---

    playit.gg トンネリングにより、ポート開放なしで外部のプレイヤーが参加できるようにします

    [:octicons-arrow-right-24: 外部アクセスガイド](external-access.md)

-   :material-backup-restore:{ .lg .middle } **バックアップ**

    ---

    ワールドデータの GitHub への自動バックアップを設定します

    [:octicons-arrow-right-24: バックアップガイド](backup.md)

-   :material-update:{ .lg .middle } **アップグレード手順書**

    ---

    CLI、API、Console、ルーター、サーバー、マップを順番にアップグレードし、検証します

    [:octicons-arrow-right-24: アップグレード手順書](upgrade-runbook.md)

-   :material-robot-outline:{ .lg .middle } **AI リモート管理（MCP）**

    ---

    Claude Code などの AI クライアントでサーバーを確認・操作します

    [:octicons-arrow-right-24: AI リモート管理ガイド](ai-remote-management.md)

-   :material-console:{ .lg .middle } **RCON**

    ---

    サーバー管理用のリモートコンソールプロトコル

    [:octicons-arrow-right-24: RCON 仕様](rcon.md)

</div>

## アーキテクチャの詳細

### プラットフォームのコンポーネント

```mermaid
flowchart TB
    subgraph host["Host Machine"]
        subgraph router["mc-router (Port 25565)"]
            R["Always running<br/>Docker labels routing"]
        end

        subgraph network["minecraft-net (Docker network)"]
            S1["Server 1<br/>(Paper)"]
            S2["Server 2<br/>(Forge)"]
            SN["Server N<br/>(Fabric)"]
        end

        subgraph volumes["Volumes"]
            V1["servers/&lt;name&gt;/data"]
            V2["worlds/"]
            V3["shared/"]
        end

        router --> S1
        router --> S2
        router --> SN
        S1 --> volumes
        S2 --> volumes
        SN --> volumes
    end
```

### リクエストの流れ

1. クライアントが `myserver.192.168.1.100.nip.io:25565` に **接続します**。
2. nip.io がホスト名を `192.168.1.100` に **名前解決します**。
3. mc-router がポート 25565 で **接続を受け付けます**。
4. mc-router がホスト名を基に `mc-myserver` コンテナへ **接続を振り分けます**。
5. **サーバーが停止している場合**、mc-router がサーバーを起動します（自動スケールアップ）
6. 起動したサーバーが **接続を受け入れます**。

### オートスケーリングの動作

```mermaid
flowchart TB
    A[Player connects] --> B[mc-router]
    B --> C{Server stopped?}
    C -->|No| D[Route to server]
    C -->|Yes| E[Start server]
    E --> F[Wait DOCKER_TIMEOUT]
    F --> D
    D --> G[Player connected]
```

### ワールドの割り当て

ワールドは、`servers/<name>/config.env` 内のサーバーの `LEVEL` によってサーバーに割り当てられます（`LEVEL` が未設定の場合は従来の `WORLD_NAME` が読み込まれ、どちらも未設定の場合は itzg のデフォルトである `world` になります）。1 つのワールドは 1 つのサーバーのみが使用するため、同時アクセスによるデータ破損を防げます。ワールドとその `<world>_nether` / `<world>_the_end` フォルダは 1 つのワールドとして扱われます。

```mermaid
sequenceDiagram
    participant A as Server A
    participant W as World
    participant B as Server B

    A->>W: assign world (LEVEL=survival)
    Note over W: Used by A
    B->>W: try assign
    W--xB: DENIED
    A->>W: release (A stopped)
    Note over W: Free, A uses its own world
    B->>W: assign world (B stopped)
    Note over W: Used by B
```

**mcctl でワールドの割り当てを管理します**:

```bash
# すべてのワールドを割り当て先のサーバーとともに一覧表示します
mcctl world list

# 停止中のサーバーにワールドを割り当てます(LEVEL を設定します)
mcctl world assign survival myserver

# そのワールドを使用しているサーバーを、自身のデフォルトワールドに戻します
mcctl world release survival
```

- ロックファイルはありません。`worlds/.locks` の読み込み、書き込み、作成は行われなくなりました。既存のディレクトリが残っていても問題はなく、`rm -rf worlds/.locks` で削除しても安全です。
- 割り当てと解除にはサーバーの停止が必要です。自動では停止されません。
- ワールドを `servers/<name>/data` 内に保持しているサーバーは、`mcctl migrate worlds` でそのワールドを `worlds/` に移動するまで、別のワールドを割り当てられません。
- サーバーを削除すると、そのワールドは再利用できるようになります。`mcctl world delete` は、サーバーが使用中のワールドの削除を `--force` を指定しても拒否します。
- サーバーの `config.env` を読み込めない場合や、その `LEVEL` を安全に解釈できない場合は、問題が解消されるまで、すべての割り当て変更とワールドの削除・リセットが拒否されます。古い環境で生じた重複割り当ては `mcctl world list` で報告されますが、修正はされません。

ルールの詳細は [ワールド割り当てルール](../cli/commands.md#world-assignment-rules) を参照してください。

## パフォーマンスチューニング

### JVM の最適化

最適なパフォーマンスを得るには Aikar's flags を使用してください:

```bash
mcctl config myserver USE_AIKAR_FLAGS true
mcctl stop myserver && mcctl start myserver
```

大規模サーバーでは、G1GC のパラメータを調整してください（config.env を直接編集します）:

```bash
# In config.env
JVM_OPTS="-XX:+UseG1GC -XX:MaxGCPauseMillis=100 -XX:G1NewSizePercent=40"
```

### ネットワークの最適化

プレイヤー数の多いサーバーの場合:

```bash
mcctl config myserver NETWORK_COMPRESSION_THRESHOLD 256
mcctl config myserver VIEW_DISTANCE 8
mcctl config myserver SIMULATION_DISTANCE 6
```

### コンテナのリソース

Docker のリソース制限を設定するには、サーバーの docker-compose.yml を直接編集してください:

```yaml
services:
  mc-myserver:
    deploy:
      resources:
        limits:
          cpus: '4'
          memory: 8G
        reservations:
          cpus: '2'
          memory: 4G
```

その後、再起動します:

```bash
mcctl stop myserver && mcctl start myserver
```

!!! warning "手動で編集した compose ファイル"
    `servers/<name>/docker-compose.yml` は `servers/<name>/server.yaml` から生成されます。このように手動で編集すると、その後にファイルを書き換える変更（例: `mcctl update` によるイメージタグの変更、`mcctl playit domain`、ホスト名の編集、`mcctl init --reconfigure`）が `compose_edited` で失敗します。`mcctl migrate spec <name> --force` を実行するとファイルが再生成されて編集内容は破棄されますが、コピーが `docker-compose.yml.bak` に保存されます。[server.yaml の手動編集](../configuration/server-yaml.md#hand-edits) を参照してください。

## セキュリティに関する考慮事項

### RCON パスワード {#rcon-password}

`mcctl init` は、ランダムな 24 文字の `RCON_PASSWORD` を `.env` に書き込みます。2.32.0 より前に作成された環境では `changeme` のままの場合があるため、置き換えてください:

```bash
RCON_PASSWORD=your-very-secure-password-here
```

サーバーはコンテナ作成時に `servers/global.env` を通じてこの値を取得するため、各サーバーのコンテナを再作成してください:

```bash
mcctl stop myserver && mcctl start myserver                          # a running server
cd ~/minecraft-servers && docker compose up --no-start --no-deps mc-otherserver   # a stopped server, left stopped
```

`mcctl down && mcctl up` でも反映されますが、`mcctl up` はすべてのサーバーを起動します。

### ホワイトリスト

プライベートサーバーではホワイトリストを有効にしてください:

```bash
mcctl whitelist myserver on
mcctl whitelist myserver add Steve
mcctl whitelist myserver add Alex
mcctl whitelist myserver status
```

### オンラインモード

オフラインモードが特に必要な場合を除き、オンラインモードは有効のままにしてください:

```bash
mcctl config myserver ONLINE_MODE true
```

## モニタリング

### サーバーのステータス

```bash
# 基本的なステータス
mcctl status

# リソースを含む詳細なステータス
mcctl status --detail

# リアルタイム監視
mcctl status --watch

# スクリプト用の JSON 出力
mcctl status --json
```

### サーバーのログ

```bash
# 最近のログを表示します
mcctl logs myserver

# ログをリアルタイムで追跡します
mcctl logs myserver -f

# 最後の N 行を表示します
mcctl logs myserver -n 100
```

### リソース使用量

```bash
# 特定のサーバーを確認します
mcctl status myserver

# 出力内容:
#   Resources: 3.1 GB / 8.0 GB (38.8%) | CPU: 15.2%
#   Players:   2/20 - Steve, Alex
```

### オンラインのプレイヤー

```bash
# 単一サーバー
mcctl player online myserver

# すべてのサーバー
mcctl player online --all
```

## トラブルシューティング

### クイック診断

```bash
# 全体のステータスを確認します
mcctl status --detail

# ルーターのヘルスを確認します
mcctl status router

# 特定のサーバーのログを確認します
mcctl logs myserver -n 100

# RCON 接続をテストします
mcctl console myserver
```

### よくある問題

| 問題 | 診断 | 対処法 |
|-------|-----------|----------|
| サーバーが起動しない | `mcctl logs myserver` | Java のバージョンとメモリを確認します |
| 接続できない | `mcctl status router` | mc-router が動作しているか確認します |
| パフォーマンスが遅い | `mcctl status --detail` | メモリを確認し、Aikar flags を有効にします |
| ワールドの破損 | `mcctl world list` | ワールドの割り当てを確認します |

詳細は [トラブルシューティングガイド](../troubleshooting/index.md) を参照してください。

## 次のステップ

- **[ネットワークガイド](networking.md)** - ホスト名ルーティングの設定
- **[バックアップガイド](backup.md)** - 自動バックアップの設定
- **[アップグレード手順書](upgrade-runbook.md)** - 全コンポーネントのアップグレードと検証
- **[AI リモート管理（MCP）](ai-remote-management.md)** - AI クライアントでサーバーを管理
- **[RCON 仕様](rcon.md)** - リモートコンソールプロトコルの詳細
