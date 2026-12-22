# はじめに

Docker Minecraft Server Management Platform へようこそ。このガイドでは、Docker を使って複数の Minecraft サーバーをセットアップし、管理する方法を説明します。

**すでに k3s や MicroK8s を運用していますか？** [Kubernetes の前提条件とアーキテクチャ](kubernetes-prerequisites.md)を確認してから、[クラスタに mcctl をインストールして管理](kubernetes.md)してください。

## mcctl とは？

**mcctl** は、Docker ベースの Minecraft サーバーを管理するためのコマンドラインツールです。次の機能を提供します。

- **簡単なサーバー作成** - 1 つのコマンドで Paper、Forge、Fabric、Vanilla サーバーを作成できます
- **マルチサーバールーティング** - ホスト名ベースのルーティングにより、1 台のマシンで複数のサーバーを実行できます
- **オートスケーリング** - プレイヤーが接続するとサーバーが自動的に起動し、アイドル時に停止します
- **ワールド管理** - ワールドをサーバーに割り当て（1 ワールドにつき 1 サーバー）、解放することができます
- **GitHub バックアップ** - ワールドデータをプライベートな GitHub リポジトリへ自動バックアップします

## アーキテクチャの概要

![プレイヤーはポート 25565 の mc-router を経由して Paper または Vanilla に接続します。各サーバーはワールドを個別に保存し、管理者は mcctl でサーバーを管理します。](../assets/images/compose-architecture.png)

**接続とルーティング**　既定の Docker Compose 構成では、プレイヤーは Minecraft Java 版でホスト名を入力します。次のどちらのアドレスも TCP 25565 の `mc-router` に接続します。ルーターは指定されたサーバーだけを起動し、一定時間プレイヤーがいなければ停止できます。

| プレイヤーが入力するアドレス | コンテナ | ゲームサーバー |
|---|---|---|
| `myserver.192.168.1.100.nip.io:25565` | `mc-myserver` | Paper 1.21.1 |
| `creative.192.168.1.100.nip.io:25565` | `mc-creative` | Vanilla 1.20.4 |

**サーバーとストレージ**　各コンテナは別々のワールドを使います。サーバーを停止してもワールドのデータはホストに残ります。点線は管理者が `mcctl` CLI または Web コンソールからコンテナを管理する経路です。プレイヤーはルーター経由で接続します。

## 主な機能

### nip.io によるホスト名ベースのルーティング

マジック DNS を使って任意のサーバーに接続できます。クライアント側の設定は不要です。

```
myserver.192.168.1.100.nip.io:25565
```

nip.io はホスト名をサーバーの IP アドレスに自動的に解決します。

### 対話型 CLI

mcctl には対話モードと CLI モードの両方があります。

=== "対話モード"
    ```bash
    mcctl create
    # サーバー名、タイプ、バージョンなどを入力するよう求められます
    ```

=== "CLI モード"
    ```bash
    mcctl create myserver -t PAPER -v 1.21.1
    ```

### ダウンタイムのないサーバー管理

- プレイヤーが接続するとサーバーが自動的に起動します
- 設定可能なアイドルタイムアウト後にサーバーが停止します
- すべてのサーバーがアイドル状態のときは mc-router のみが稼働します

### サーバーのライフサイクル全体を管理

```bash
# mc-router を起動します（mcctl init の後に一度だけ）
mcctl router start

# サーバーを作成します
mcctl create myserver -t PAPER -v 1.21.1

# サーバーを設定します
mcctl config myserver DIFFICULTY hard
mcctl config myserver MAX_PLAYERS 50
mcctl config myserver USE_AIKAR_FLAGS true

# プレイヤーを管理します
mcctl op myserver add Steve
mcctl whitelist myserver add Steve

# 監視と制御
mcctl status myserver
mcctl logs myserver -f
mcctl console myserver

# バックアップと復元
mcctl backup push -m "Before upgrade"
mcctl backup restore
```

## クイックリンク

<div class="grid cards" markdown>

-   :material-download:{ .lg .middle } **インストール**

    ---

    npm で mcctl をインストールし、前提条件をセットアップします

    [:octicons-arrow-right-24: インストールガイド](installation.md)

-   :material-rocket-launch:{ .lg .middle } **クイックスタート**

    ---

    5 分で最初のサーバーを作成します

    [:octicons-arrow-right-24: クイックスタート](quickstart.md)

-   :material-console:{ .lg .middle } **CLI リファレンス**

    ---

    全コマンドのリファレンス

    [:octicons-arrow-right-24: CLI コマンド](../cli/commands.md)

-   :material-cog:{ .lg .middle } **設定**

    ---

    環境変数とサーバー設定

    [:octicons-arrow-right-24: 設定](../configuration/index.md)

</div>

## システム要件

| 要件 | 最小 | 推奨 |
|-------------|---------|-------------|
| OS | Linux、macOS、Windows 11 22H2+ | Linux (Ubuntu 22.04+) |
| Node.js | 18.0.0+ | 20.0.0+ |
| Docker | 24.0+ | 最新版 |
| Docker Compose | v2.20+ | 最新版 |
| RAM | 4GB + 稼働中の各サーバーの `MEMORY`（デフォルト 4G） | 8GB+ |
| ストレージ | 10GB | 50GB+ SSD |

!!! note "Windows のサポート"
    Windows 11 では、[WSL 2 ターミナルプレビューガイド](windows.md)に従ってください。

## 次のステップ

1. **[mcctl をインストール](installation.md)** - CLI ツールをセットアップします
2. **[最初のサーバーを作成](quickstart.md)** - 数分でサーバーを稼働させます
3. **[ネットワークを設定](../advanced/networking.md)** - nip.io と mDNS をセットアップします
