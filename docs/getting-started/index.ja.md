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

[![mc-router がプレイヤーを Paper または Vanilla に接続します。ホストの CLI とオプションの PM2 サービスが Docker コンテナを管理します。](../assets/images/compose-runtime.png)](../assets/images/compose-runtime.png)

**単一ホストの Docker Compose 構成** · [構成図を原寸で開く](../assets/images/compose-runtime.png)

**ゲーム接続**　どちらのホスト名も同じホストを指します。TCP 25565 で接続を受けた `mc-router` は、Minecraft のハンドシェイクに含まれるホスト名を Docker の `mc-router.host` ラベルと照合し、`minecraft-net` 経由で該当するコンテナに接続を転送します。 自動スケーリングが有効な場合、接続時に該当するサーバーを起動し、プレイヤーがいない状態が設定時間続くと停止します。

| プレイヤーが入力するアドレス | コンテナ | ゲームサーバー |
|---|---|---|
| `myserver.192.168.1.100.nip.io:25565` | `mc-myserver` | Paper 1.21.1 |
| `creative.192.168.1.100.nip.io:25565` | `mc-creative` | Vanilla 1.20.4 |

**管理**　ホスト上の `mcctl` CLI は Docker Compose を直接操作します。オプションの Web コンソールを使う場合、ブラウザーは `mcctl-console` のポート 5000 に接続し、コンソールは `mcctl-api` のポート 5001 を呼び出します。どちらのサービスもホスト上で PM2 が実行します。

**ストレージ**　各サーバーは固有の `servers/<name>/data` をコンテナの `/data` にマウントします。既定の構成では、全サーバーがホストの `worlds/` を `/worlds` にマウントして共有します。各サーバーの `LEVEL` で使用するワールドのフォルダー `worlds/<LEVEL>` を指定します。コンテナを停止してもファイルはホストに残ります。

## k3s と MicroK8s のクラスター構成 {#kubernetes-clusters}

クラスターには **k3s** と **MicroK8s** のどちらかを選びます。どちらの構成でも、プレイヤーは MetalLB が `mc-router` Service に割り当てた仮想 IP（VIP）の TCP ポート 25565 に接続します。ルーターはホスト名でゲームサーバーを選びます。CLI と Web コンソールはどちらも `mcctl-api` を介してサーバーを管理します。

=== "単一ノード"

    [![ノード A でコントロールプレーン、ルーター、管理サービス、Minecraft Pod を実行し、Longhorn のレプリカを 1 つ保存します。](../assets/images/kubernetes-single-node.png)](../assets/images/kubernetes-single-node.png)

    [構成図を原寸で開く](../assets/images/kubernetes-single-node.png)

    1 台でインストールを試す場合に適しています。ノード A でコントロールプレーンとすべてのワークロードを実行します。この例ではワールドボリュームのレプリカがこのノードにしかないため、ノードが停止するとゲームにもワールドデータにもアクセスできなくなります。

=== "マルチノード（2 台の例）"

    [![ノード A のルーターがノード B の Minecraft Pod に接続を転送します。各ノードに同じワールドボリュームのレプリカを 1 つずつ保存します。](../assets/images/kubernetes-multi-node.png)](../assets/images/kubernetes-multi-node.png)

    [構成図を原寸で開く](../assets/images/kubernetes-multi-node.png)

    この例ではノード A でコントロールプレーン、ルーター、管理サービスを実行します。ノード B では StatefulSet が管理する Minecraft Pod が 1 つ動作します。Longhorn は同じワールドボリュームのレプリカを各ノードに 1 つずつ保存します。稼働するゲームサーバーは 1 台です。

    **ワーカー障害からの復旧**　Pod とレプリカの実際の配置を確認してください。ノード A でゲームを再開するには、コントロールプレーンが稼働し、ノード A に Pod を配置できる空きリソースがあり、ボリュームを再接続できる必要があります。2 台だけで高可用性が保証されるわけではありません。

ソースからビルドするプレビュー版については、[Kubernetes の事前準備](kubernetes-prerequisites.md)を確認してから、[クラスターへのインストールと管理](kubernetes.md)に進んでください。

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
