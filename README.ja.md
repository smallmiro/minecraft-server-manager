# Docker Minecraft Server Manager

[English](README.md) · [한국어](README.ko.md) · **日本語**

[![npm version](https://img.shields.io/npm/v/@minecraft-docker/mcctl)](https://www.npmjs.com/package/@minecraft-docker/mcctl)
[![npm downloads](https://img.shields.io/npm/dm/@minecraft-docker/mcctl)](https://www.npmjs.com/package/@minecraft-docker/mcctl)
[![GitHub issues](https://img.shields.io/github/issues/smallmiro/minecraft-server-manager)](https://github.com/smallmiro/minecraft-server-manager/issues)
[![Documentation](https://readthedocs.org/projects/minecraft-server-manager/badge/?version=latest)](https://minecraft-server-manager.readthedocs.io/en/latest/ja/)
[![License](https://img.shields.io/github/license/smallmiro/minecraft-server-manager)](https://github.com/smallmiro/minecraft-server-manager/blob/main/LICENSE)
[![Sponsor](https://img.shields.io/badge/Sponsor-%E2%9D%A4-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/smallmiro)

> **公式サイト:** [www.mirolab.dev/mcctl](https://www.mirolab.dev/mcctl/?utm_source=github&utm_medium=readme&utm_id=mcctl)<br>
> **ドキュメント:** [ReadTheDocs](https://minecraft-server-manager.readthedocs.io/en/latest/ja/)<br>
> **ガイド:** [Docker で Minecraft サーバーを立てる](https://www.mirolab.dev/docker-minecraft-server/ja/?utm_source=github&utm_medium=readme&utm_id=mcctl)

アイドル時の自動停止と Web コンソールを備えた、Docker ベースの Minecraft サーバーマネージャーです。

`itzg/minecraft-server` と `itzg/mc-router` を使用し、自動スケーリングとホスト名ベースのルーティングを実現するマルチサーバー Minecraft 管理システムです。

[Windows 11 ターミナルプレビュー](#windows-11-preview) · [Windows 설치 가이드](docs/getting-started/windows.ko.md) · [Windows セットアップ](docs/getting-started/windows.ja.md) · [Linux または macOS へのインストール](#linux-and-macos)

## システム要件

以下の表は、デフォルトの Docker Compose 構成を対象としています。既存のクラスターを使用する場合は、[Kubernetes](#kubernetes)を参照してください。

| コンポーネント | 最小バージョン | 推奨 | 備考 |
|-----------|-----------------|-------------|-------|
| **Node.js** | >= 18.0.0 | 20 LTS | mcctl CLI に必要 |
| **Docker Engine** | >= 24.0.0 | 最新版 | コンテナランタイム |
| **Docker Compose** | >= 2.20.0 | 最新版 | `include` 機能が必要 |
| **PM2** | >= 6.0.0 | 最新 | `mcctl console init` の前にグローバルインストールします(`npm install -g pm2`)。Console サービスを実行します |
| **OS** | Linux, macOS, Windows 11 22H2+ | Ubuntu 22.04+ | [WSL 2 による Windows セットアップ(プレビュー)](docs/getting-started/windows.ja.md) |

<a id="kubernetes"></a>

## Kubernetes

すでに **k3s または MicroK8s** を運用している場合、Kubernetes ランタイムは **mcctl 3.6.0** から利用できます。**3.6.2** からはリリースごとに Helm チャートとイメージを GitHub Container Registry に公開しているため、リポジトリの取得やビルドなしで、コンソール、管理 API、ゲームルーターを Helm でデプロイできます。CLI は管理者 PC で実行します。プレイヤーは TCP 25565 の 1 つのアドレスに接続します。ルーターはホスト名に応じて要求されたサーバーを起動し、Pod が停止してもワールドは Longhorn に保持されます。

| はじめに | English | 한국어 | 日本語 |
|---|---|---|---|
| 1. RBAC、Longhorn、MetalLB を確認 | [Prerequisites and architecture](docs/getting-started/kubernetes-prerequisites.md) | [사전 준비와 구조도](docs/getting-started/kubernetes-prerequisites.ko.md) | [事前準備と構成図](docs/getting-started/kubernetes-prerequisites.ja.md) |
| 2. デプロイして最初のサーバーを実行 | [Install and manage](docs/getting-started/kubernetes.md) | [클러스터 설치 및 관리](docs/getting-started/kubernetes.ko.md) | [導入と管理](docs/getting-started/kubernetes.ja.md) |
| k3s クラスタの構築と mcctl の接続 | [k3s guide](docs/usage/kubernetes.md) | [k3s 가이드](docs/usage/kubernetes.ko.md) | [k3s ガイド](docs/usage/kubernetes.ja.md) |

<details>
<summary>管理者とプレイヤーがクラスターにアクセスする仕組み</summary>

![コンソールは管理 API を呼び出し、プレイヤーは mc-router を経由してゲームに接続します](docs/assets/images/kubernetes-architecture.png)

</details>

## 機能

- **マルチサーバー**: 複数の Minecraft サーバー(サバイバル、クリエイティブ、Mod 導入など)を実行できます
- **単一ポート**: ホスト名ルーティングにより、すべてのサーバーにポート 25565 でアクセスできます
- **オートスケール**: クライアント接続時にサーバーが起動し、アイドルタイムアウト後に停止します
- **nip.io Magic DNS**: `server.<ip>.nip.io` で接続でき、クライアント側の設定は不要です
- **mDNS 検出**: Bonjour/Zeroconf により、クライアントがサーバーを自動検出します
- **アイドルサーバーの停止**: 誰もプレイしていないときは、mc-router(インストール済みの場合はコンソールサービスも)のみが動作し続けます
- **対話型 CLI**: サーバー作成やプレイヤー管理などをガイド付きプロンプトで行えます
- **サーバー定義(`server.yaml`)**: 各サーバーは `servers/<name>/server.yaml` で定義され、mcctl はそこから `config.env` と compose ファイルを生成します(`mcctl migrate spec` で旧形式のサーバーを取り込めます)
- **Tailscale リモートアクセス(プレビュー)**: Tailscale サイドカー(`mcctl tailscale`)を介して HTTPS でコンソールを開き、tailnet 上のプレイヤーを接続させられます。Paper、Purpur、Folia サーバーでは実際のプレイヤー IP を取得できます
- **AI リモート管理（MCP）**: Claude Code などの AI クライアントに、別のコンピューターのサーバーの診断・再起動・変更を任せられます（`mcctl mcp`、[ガイド](docs/advanced/ai-remote-management.ja.md)）
- **管理コンソール**: リモート管理用の Web Console(ポート 5000)+ REST API(ポート 5001)
- **サーバーファイルマネージャー**: ドラッグ＆ドロップ対応で、サーバーファイルの閲覧、編集、アップロード/ダウンロードができます
- **server.properties エディター**: server.properties の設定用に、FORM/RAW を切り替えられるインラインエディターを提供します
- **プレイヤー管理**: Mojang API と連携した統合 `mcctl player` コマンド
- **Mod 管理**: Modrinth、CurseForge、Spiget から Mod を検索、追加、削除できます
- **Modpack 対応**: Modrinth の Modpack からサーバーを作成でき、ローダーを動的に検出します
- **NeoForge 対応**: NeoForge の Mod サーバー(Minecraft 1.20.1+)を完全にサポートします
- **GitHub バックアップ**: 手動、スケジュール、またはサーバー停止時に、ワールドをプライベート GitHub リポジトリへバックアップします
- **バックアップのスケジュール設定**: 保持ポリシー付きの Cron ベースの自動バックアップスケジュール
- **設定スナップショット**: サーバー設定のスナップショット作成、比較、復元を、オンデマンドまたはスケジュールで行えます(`mcctl config-snapshot`)
- **監査ログ**: SQLite に保存されるアクティビティ追跡、任意の自動クリーンアップ、Web UI
- **ワールド管理 UI**: リセット、割り当て、リアルタイムステータスを備えた Web ベースのワールド管理
- **ZIP からワールドを作成**: ZIP アップロードからワールドをインポートでき(flat/wrapper/split-dimension 形式を自動検出)、サーバー作成時に既存のワールド、シード、URL を選択できます
- **ワールド情報パネルとマップ**: ワールドごとの詳細(level.dat、ディメンション、構造物、プレイヤー)、鉱石・ブロック統計、オーバーワールドで開く BlueMap Web マップ
- **サーバープレイヤーパネル**: プレイヤーごとの統計、最終位置、セッション履歴を含むオンライン/オフライン一覧
- **Modpack の安全性**: ローダー/バージョンの互換性チェックと、クライアント専用 Mod の自動除外(Web コンソール)
- **ルーティングページ**: Web コンソールで、サーバーごとのホスト名ルーティング表、mc-router のライブログ、ルーティングフロー、mc-router の再起動を利用できます
- **プラットフォーム設定**: 管理者は Web コンソールからプラットフォームの `.env` を表示・編集できます(シークレットは書き込み専用です)
- **インストール可能な PWA**: Web コンソールをホーム画面に追加できます
- **外部アクセス(playit.gg)**: playit.gg のトンネリングにより、ポート転送なしで外部のプレイヤーが参加できます

## クイックスタート

<a id="windows-11-preview"></a>

### Windows 11 プレビュー

ハードウェア仮想化を有効にした Windows 11 22H2 以降を使用してください。ローカルの Administrators グループのメンバーとしてサインインし、Windows PowerShell 5.1 を通常どおり開きます。ターミナルインストーラーが WSL 2、Docker Engine、Docker Compose、Node.js、PM2 を準備し、セットアップが完了するとローカルダッシュボードを開きます。

[番号付きの Windows ターミナルプレビューリリース](https://github.com/smallmiro/minecraft-server-manager/releases)を選択し、インストールとメンテナンスには同じバージョンを使用してください。Windows に Node.js 18 以降がインストールされている状態で、PowerShell で以下のコマンドを実行します。新規セットアップでは、インストーラーが Ubuntu WSL 2 ディストリビューション `minecraft-os` を作成します。

```powershell
$Version = '3.7.0'
npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" install
```

セットアップ後、作成したダッシュボードアカウントで [http://localhost:5000](http://localhost:5000) にサインインします。専用ホストの場合は、mcctl をインストールした Windows アカウントから、Windows サインイン前の起動を有効にしてください。管理者プロンプトを承認し、マスクされた入力欄にその Windows アカウントのパスワードを入力します。

```powershell
npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup enable
npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup status
```

手動で起動してダッシュボードを開くには、`startup status` の代わりに `start --open` を使用します。信頼できる LAN 上の他の PC からのダッシュボードと Minecraft へのアクセスは、それぞれ個別に有効にしてください。Windows の Node.js が利用できない場合は、同じリリースの PowerShell ZIP を使用し、`SHA256SUMS` で検証してください。

サーバーの作成、LAN と Tailscale によるアクセス、再起動後の復旧、ワールドを残したままのアンインストールについては、完全なガイドを参照してください。 [English](https://minecraft-server-manager.readthedocs.io/en/latest/getting-started/windows/) · [한국어](https://minecraft-server-manager.readthedocs.io/en/latest/ko/getting-started/windows/) · [日本語](https://minecraft-server-manager.readthedocs.io/en/latest/ja/getting-started/windows/)

<a id="linux-and-macos"></a>

### Linux と macOS

```bash
# グローバルにインストールします
npm install -g @minecraft-docker/mcctl

# プラットフォームを初期化します（~/minecraft-servers を作成）
mcctl init

# mc-router を起動します（すべてのサーバーをポート 25565 経由でルーティングし、Docker とともに再起動します）
mcctl router start

# 最初のサーバーを作成します（対話モード）
mcctl create

# またはオプションを指定します（CLI モード）
mcctl create myserver -t VANILLA -v 1.21.1

# ステータスを確認します（HOSTNAME 列にサーバーのすべてのアドレスが表示されます）
mcctl status
```

`mcctl create` は新しいサーバーのみを起動します。mc-router が動作していればプレイヤーは接続できます。`mcctl up` を実行すると、mc-router とすべてのサーバーが起動します。

### 管理コンソールをセットアップする(任意)

最初のサーバーを作成した後、Web ベースの管理コンソールを追加します:

```bash
# Console を初期化します（API + Web UI）
mcctl console init
# プロンプトに従います：サービスを選択 → 管理者ユーザーを作成 → アクセスモードを選択

# Console サービスを起動します（--console = API + Console。指定しない場合は確認されます）
mcctl console service start --console

# ブラウザーで開きます
# http://localhost:5000
```

詳しい手順については、[セットアップガイド](https://minecraft-server-manager.readthedocs.io/en/latest/ja/console/setup-guide/)を参照してください。

### Minecraft から接続する

**オプション A: nip.io Magic DNS(推奨)**

設定は不要です。nip.io のホスト名で接続するだけです:
- `myserver.192.168.20.37.nip.io:25565`

`192.168.20.37` は、`.env` に記載されているサーバーの HOST_IP に置き換えてください。

**オプション B: mDNS(.local)**

avahi/Bonjour があれば、直接接続できます:
- `myserver.local:25565`

**mDNS の要件**(.local ホスト名を使用する場合):
| OS | 要件 |
|----|-------------|
| Linux | avahi-daemon(通常はプリインストール済み) |
| macOS | 標準搭載の Bonjour(設定不要) |
| Windows | Bonjour Print Services または iTunes |

**代替手段**(どちらも利用できない場合): hosts ファイルに `<server-ip> myserver.local` を追加します。

詳しいインストール手順については、[mDNS セットアップガイド](#mdns-setup-guide)を参照してください。

**オプション C: playit.gg(外部アクセス - 一般公開に推奨)**

ポート転送なしで、インターネット上の誰でも参加できるようにします:

```bash
# playit.gg のトンネリングを設定します
mcctl playit setup
# https://playit.gg/account/agents/new-docker で取得した SECRET_KEY を入力します

# トンネルエージェントを起動します
mcctl playit start

# playit ドメインを指定してサーバーを作成します
mcctl create myserver -t PAPER -v 1.21.1 --playit-domain xx-xx.craft.playit.gg

# または既存のサーバーにドメインを設定し、停止してから起動します
mcctl playit domain myserver xx-xx.craft.playit.gg
```

フレンドの接続先: `xx-xx.craft.playit.gg`

新しいサーバーではホワイトリストが無効になっています。アドレスを共有する前に有効にしてください: `mcctl whitelist myserver on`。

詳しいセットアップ手順については、[外部アクセスガイド](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/external-access/)を参照してください。

**オプション D: Tailscale サイドカー(プライベートリモートアクセス)**

mcctl は Tailscale を専用コンテナで実行できます。これは tailnet の 2 つ目のノードとして、mc-router と Web Console のみを HTTPS で提供します。ホスト自身の Tailscale には影響しません。tailnet で MagicDNS と HTTPS 証明書を有効にし、タグ付きの認証キーを用意する必要があります:

```bash
mcctl tailscale setup --auth-key tskey-auth-xxxxx
mcctl tailscale status
```

[Tailscale サイドカーガイド](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/networking/#tailscale-sidecar-recommended)を参照してください。`*.ts.net` の名前は公開の Certificate Transparency ログに記録されます。

**オプション E: ホスト上の VPN メッシュ(リモートアクセス)**

ポート転送なしでリモートアクセスするには、[Tailscale](https://tailscale.com/) または [ZeroTier](https://zerotier.com/) を使用します:

```bash
# 「Host IP(s)」を選択し、LAN と VPN の両方のアドレスを選択します
# （.env に HOST_IP=192.168.1.100 と HOST_IPS=192.168.1.100,100.64.0.5 を書き込みます）
mcctl init --reconfigure
```

既存サーバーの更新には「はい」と答え、mc-router が新しいホスト名を認識できるよう各サーバーを停止してから起動してください。VPN ネットワーク上のフレンドは次のアドレスで接続できます:
- `myserver.100.64.0.5.nip.io:25565`

セットアップ手順については、[VPN メッシュネットワークガイド](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/networking/#vpn-mesh-networks)を参照してください。

`mcctl create` でサーバーを追加すると、自動的に検出されます!

## アーキテクチャ

```
                    Minecraft Clients
                          │
              ┌───────────┴───────────┐
              │   mc-router (:25565)  │
              │   hostname routing    │
              │   auto-scale up/down  │
              └───────────┬───────────┘
                          │
        ┌─────────────────┼─────────────────┐
        ▼                 ▼                 ▼
  ┌──────────┐     ┌──────────┐     ┌──────────┐
  │mc-server1│     │mc-server2│     │mc-serverN│
  └──────────┘     └──────────┘     └──────────┘
        ▲                 ▲                 ▲
        │    Docker Compose (start/stop)    │
        └─────────────────┼─────────────────┘
                          │
              ┌───────────┴───────────┐
              │   mcctl-api (:5001)   │
              │   Fastify REST API    │
              └───────────┬───────────┘
                          │
              ┌───────────┴───────────┐
              │ mcctl-console (:5000) │
              │ Next.js Web UI + Auth │
              └───────────────────────┘
```

mc-router は Docker ソケットを読み取り専用で参照し、Docker ラベル(`mc-router.host`)からサーバーを検出します。`mcctl` CLI と mcctl-api はホスト上で動作し(mcctl-api と mcctl-console は PM2 で管理)、Docker Compose でサーバーコンテナを管理します。

## 新しいサーバーを追加する

1 つのコマンドで完全に自動化されています:

```bash
mcctl create <server-name> [options]

# 基本的な例：
mcctl create myworld                            # Creates & starts myworld (PAPER, LATEST)
mcctl create techcraft -t FORGE                 # Creates & starts techcraft (FORGE)
mcctl create modern -t NEOFORGE -v 1.21.1       # NeoForge for modern mods
mcctl create myworld --no-start                 # Create only, don't start
mcctl create                                    # Interactive mode (guided prompts)

# バージョンを指定する場合：
mcctl create myworld -t VANILLA -v 1.21.1       # Specific version (-v)

# Modpack:
mcctl create cobblemon -t MODRINTH --modpack cobblemon   # Modrinth modpack slug

# ワールドのオプション（同時に指定できません）：
mcctl create myworld --seed 12345               # Specific seed
mcctl create myworld --world-url <URL>          # Download from ZIP
mcctl create myworld -w existing-world -v 1.21.1  # Use an existing world in worlds/ (sets LEVEL)

# ホワイトリスト（デフォルトはオフ）：
mcctl create myworld --whitelist Steve,Alex     # Turn it on with players
mcctl create myworld --enable-whitelist         # Turn it on, empty
```

`mcctl create` は自動的に以下を行います:
1. `servers/<name>/server.yaml` を書き込み、そこから `config.env` と `docker-compose.yml` を生成します
2. `LEVEL` をサーバー名(ワールドは `worlds/<server-name>/` に保存)、または `--world` で指定したワールドに設定します
3. サーバーを `servers/compose.yml` に追加します(メインの `docker-compose.yml` は変更されません)
4. avahi-daemon に `<name>.local` を登録します(mDNS。sudo が必要です。[自動化](#automation-sudo-password-handling)を参照してください)
5. サーバーを起動します(`--no-start` を指定した場合を除く)

**デフォルト**: タイプ `PAPER`、バージョン `LATEST`、メモリ `4G`(Modpack の場合は `6G`)、イメージタグは `VERSION` に応じて決定(`LATEST` の場合は `java25`。[Java バージョン選択ガイド](#java-version-selection-guide)を参照)。

**ワールドの保存先**: ワールドは共有の `worlds/` ディレクトリに保存されます(`EXTRA_ARGS=--universe /worlds/`)。1 つのワールドは同時に 1 つのサーバーにのみ属します。そのサーバーとは、`LEVEL` でそのワールドを指定しているサーバーです。

**mc-router の自動検出**: サーバーは Docker ラベル(`mc-router.host`)によって自動検出されます。対象は `<name>.local`、`HOST_IPS`(または `HOST_IP`)のアドレスごとに 1 つの `<name>.<ip>.nip.io`、playit ドメイン、カスタムホスト名です。mc-router が実行中である必要があります(`mcctl router start`)。

生成されるファイルの内容については [Server Definition (server.yaml)](docs/configuration/server-yaml.ja.md) を、`create` のすべてのオプションについては [CLI Commands Reference](docs/cli/commands.ja.md) を参照してください。

## 管理コンソール

管理コンソールは、Minecraft サーバーをリモートで管理するための多機能な Web インターフェースと REST API を提供します。`mcctl console init` でインストールします。詳しくは [Setup Guide](https://minecraft-server-manager.readthedocs.io/en/latest/ja/console/setup-guide/) を参照してください。

| 機能 | 説明 |
|---------|-------------|
| **ダッシュボード** | サーバーの状態、プレイヤー数とメモリ、サーバーごとの Console/Start/Stop/Restart、サーバー作成、mc-router カード、外部アクセス一覧、最近のアクティビティ（SSE によるライブ更新） |
| **サーバー管理** | サーバーの起動/停止/再起動、RCON コンソール、リソース監視（CPU/メモリ/ワールドサイズ）、サーバー切り替え |
| **サーバーファイル** | ファイルの閲覧、編集、アップロード、ダウンロード。server.properties とプレイヤーデータには専用のスマートエディターを用意 |
| **サーバーオプション** | ホスト名の管理、ゲームプレイ設定、FORM/RAW 切り替え付きの JVM/パフォーマンスチューニング |
| **Mod 管理** | 詳細カード付きで Modrinth から Mod を検索、インストール、削除。Modpack の jar を含める/除外する設定 |
| **設定履歴** | サーバー設定のスナップショット作成、比較、復元（スケジュール対応） |
| **ワールド管理** | ワールドの作成（シード、URL、ZIP アップロード）、割り当て、解除、削除、リセット。各ワールドを使用しているサーバーも表示 |
| **ワールド情報とマップ** | ワールドの詳細、Ore & Block Stats、構造物マーカー、BlueMap の Web マップ（ワールド詳細ページからレンダリング） |
| **プレイヤー管理** | 全サーバー共通のホワイトリスト、オペレーター、BAN の管理に加え、統計とセッション履歴を表示するサーバーごとの Players タブ |
| **バックアップとスケジュール** | 手動プッシュと cron ベースの自動バックアップスケジュール（保持ポリシー付き） |
| **監査ログ** | フィルタリング、統計、エクスポート、リアルタイム更新に対応したアクティビティ追跡 |
| **ルーティング** | サーバーごとのホスト名ルーティングテーブル、mc-router の状態と再起動、ルーターのライブログ、ルーティングフロー、mDNS（Avahi）と playit.gg の状態 |
| **プラットフォーム設定**（管理者） | プラットフォームの `.env` を表示・編集します。シークレットは書き込み専用で、変更時には再起動が必要なものが表示されます |
| **ユーザー**（管理者） | コンソールユーザー、ロール、サーバーごとのアクセス権を管理します |

**エンドポイント:**

| サービス | デフォルトポート | 説明 |
|---------|-------------|-------------|
| mcctl-console | 5000 | Better Auth を使用した Next.js Web UI |
| mcctl-api | 5001 | Fastify REST API（Swagger UI は `.env` で `SWAGGER_ENABLED=true` の場合のみ `/docs` で利用可能） |

すべての機能の詳しい説明は [Web Console Guide](https://minecraft-server-manager.readthedocs.io/en/latest/ja/console/web-console/) を参照してください。

---

## Mod 管理

mcctl は複数の Mod 配布元と連携しており、Mod を簡単にインストールできます:

```bash
# Modrinth で Mod を検索します
mcctl mod search sodium

# サーバーに Mod を追加します（デフォルトは Modrinth から）
mcctl mod add myserver sodium lithium phosphor

# CurseForge から Mod を追加します（Java 17+ イメージでは CF_API_KEY は任意）
mcctl mod add myserver --curseforge jei journeymap

# SpigotMC からプラグインを追加します（リソース ID を使用）
mcctl mod add myserver --spiget 9089  # EssentialsX

# 直接 URL から追加します
mcctl mod add myserver --url https://example.com/mod.jar

# 設定済みの Mod を一覧表示します
mcctl mod list myserver

# Mod を削除します
mcctl mod remove myserver sodium

# 利用可能なすべてのソースを表示します
mcctl mod sources
```

Mod を追加または削除した後は、サーバーを再起動してください:
```bash
mcctl stop myserver && mcctl start myserver
```

詳しいドキュメントは [CLI Commands Reference](docs/cli/commands.ja.md) を参照してください。

---

## ドキュメント

### はじめに

| ドキュメント | 説明 |
|----------|-------------|
| [Installation](https://minecraft-server-manager.readthedocs.io/en/latest/ja/getting-started/installation/) | mcctl と前提ソフトウェアのインストール |
| Windows 11 · [English](docs/getting-started/windows.md) · [한국어](docs/getting-started/windows.ko.md) · [日本語](docs/getting-started/windows.ja.md) | WSL 2 でのインストール、LAN 経由での接続、セットアップ失敗からの復旧 |
| [Quick Start](https://minecraft-server-manager.readthedocs.io/en/latest/ja/getting-started/quickstart/) | 最初のサーバーを作成する |
| [Kubernetes prerequisites](https://minecraft-server-manager.readthedocs.io/en/latest/ja/getting-started/kubernetes-prerequisites/) | k3s または MicroK8s の準備とアーキテクチャの理解 |
| [Kubernetes installation and management](https://minecraft-server-manager.readthedocs.io/en/latest/ja/getting-started/kubernetes/) | クラスターへのデプロイ、サーバーの管理、ワールドの移行 |
| [CLI Commands](https://minecraft-server-manager.readthedocs.io/en/latest/ja/cli/commands/) | 完全なコマンドリファレンス |

### 設定

| ドキュメント | 説明 |
|----------|-------------|
| [Server Definition (server.yaml)](https://minecraft-server-manager.readthedocs.io/en/latest/ja/configuration/server-yaml/) | 各サーバーの生成元となるファイル、手動での編集、`mcctl migrate spec` |
| [Server Types](https://minecraft-server-manager.readthedocs.io/en/latest/ja/configuration/server-types/) | Paper、Forge、Fabric、NeoForge、Modpack、Java バージョン |
| [Environment Variables](https://minecraft-server-manager.readthedocs.io/en/latest/ja/configuration/environment/) | すべての設定オプション |
| [Mods & Plugins](https://minecraft-server-manager.readthedocs.io/en/latest/ja/mods-and-plugins/) | Modrinth、CurseForge、Spiget |

### 管理コンソール

| ドキュメント | 説明 |
|----------|-------------|
| [Setup Guide](https://minecraft-server-manager.readthedocs.io/en/latest/ja/console/setup-guide/) | `mcctl init` からコンソールまでの完全なセットアップ |
| [Web Console Guide](https://minecraft-server-manager.readthedocs.io/en/latest/ja/console/web-console/) | スクリーンショット付きの全機能解説 |
| [Console CLI](https://minecraft-server-manager.readthedocs.io/en/latest/ja/console/cli-commands/) | コンソール CLI コマンドリファレンス |
| [REST API](https://minecraft-server-manager.readthedocs.io/en/latest/ja/api/) | mcctl-api の概要、認証、エラー |
| [API Endpoints](https://minecraft-server-manager.readthedocs.io/en/latest/ja/api/endpoints/) | mcctl-api の全エンドポイント |

### 応用

| ドキュメント | 説明 |
|----------|-------------|
| [Networking](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/networking/) | nip.io、mDNS、VPN メッシュ |
| [External Access (playit.gg)](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/external-access/) | ポートフォワーディングなしで外部プレイヤーの接続を許可 |
| [Backup](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/backup/) | GitHub バックアップの設定 |
| [Upgrade Runbook](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/upgrade-runbook/) | リリースごとに全コンポーネントをアップグレードし、アップグレード後に検証する手順 |
| [Troubleshooting](https://minecraft-server-manager.readthedocs.io/en/latest/ja/troubleshooting/) | よくある問題と解決方法 |

### 開発

| ドキュメント | 説明 |
|----------|-------------|
| [DEVELOPMENT.md](DEVELOPMENT.md) | コントリビューターガイド: フォーク、Issue 駆動のワークフロー、PR |
| [CLI Architecture](docs/development/cli-architecture.ja.md) | ヘキサゴナルアーキテクチャとパターン |

---

## 開発環境のセットアップ

### 前提条件

| コンポーネント | 最小バージョン | 推奨 | 備考 |
|-----------|-----------------|-------------|-------|
| Node.js | >= 18.0.0 | 20 LTS | mcctl CLI に必要 |
| Docker Engine | >= 24.0.0 | Latest | コンテナランタイム |
| Docker Compose | >= 2.20.0 | Latest | `include` 機能が必要 |
| pnpm | >= 8.0.0 | Latest | 開発時のみ |

### ソースからのビルド

```bash
# リポジトリをクローンします
git clone https://github.com/smallmiro/minecraft-server-manager.git
cd minecraft-server-manager

# 依存関係をインストールします
pnpm install

# すべてのパッケージをビルドします（shared → cli の順）
pnpm build

# 開発用に CLI をグローバルにリンクします
cd platform/services/cli
pnpm link --global

# インストールを確認します
mcctl --version
```

### プロジェクト構成（モノレポ）

```
minecraft-server-manager/
├── package.json              # Root workspace
├── pnpm-workspace.yaml       # pnpm workspace config
├── docs/                     # MkDocs documentation (EN/KO)
├── e2e/                      # Playwright E2E tests
├── scripts/                  # upgrade-v3.sh (v2.x → v3 upgrade helper)
├── website/                  # Landing page source (published at www.mirolab.dev/mcctl by smallmiro/www)
│
└── platform/services/
    ├── shared/               # @minecraft-docker/shared
    │   └── src/              # Common types, utils, domain models
    │
    ├── mod-source-modrinth/  # @minecraft-docker/mod-source-modrinth
    │   └── src/              # Modrinth API adapter
    │
    ├── mcctl-api/            # @minecraft-docker/mcctl-api
    │   └── src/              # Fastify REST API (port 5001)
    │
    ├── mcctl-console/        # @minecraft-docker/mcctl-console
    │   └── src/              # Next.js Web UI (port 5000)
    │
    └── cli/                  # @minecraft-docker/mcctl
        ├── src/              # CLI commands and adapters
        └── templates/        # Files `mcctl init` copies (docker-compose.yml, .env.example, servers/_template)
```

### 利用可能なスクリプト

| 場所 | コマンド | 説明 |
|----------|---------|-------------|
| リポジトリのルート | `pnpm install` | すべての依存関係をインストール |
| リポジトリのルート | `pnpm build` | すべてのパッケージをビルド（推奨） |
| リポジトリのルート | `pnpm clean` | すべてのビルド成果物を削除 |
| リポジトリのルート | `pnpm test` | `e2e` を除く全パッケージのテストを実行（CI と同じ） |
| リポジトリのルート | `pnpm test:e2e` | Playwright の E2E テストを実行（事前に `E2E_BASE_URL` と `E2E_API_URL` を設定） |
| `platform/services/cli` | `pnpm build` | CLI のみをビルド |
| `platform/services/cli` | `pnpm test` | CLI のテストを実行 |
| `platform/services/cli` | `pnpm link --global` | CLI をグローバルにリンク |

### ビルド順序

pnpm は依存関係の順序に従ってパッケージを自動的にビルドします:

```
1. @minecraft-docker/shared              (no dependencies)
2. @minecraft-docker/mod-source-modrinth (depends on shared)
3. @minecraft-docker/mcctl               (depends on shared, mod-source-modrinth)
4. @minecraft-docker/mcctl-api           (depends on shared, mod-source-modrinth)
5. @minecraft-docker/mcctl-console       (depends on shared)
```

---

## クイックリファレンス - 主な環境変数

サーバー設定は `servers/<name>/config.env` にあり、mcctl が `server.yaml` から生成します。変更するには `mcctl config <server> <KEY> <value>` または Web コンソールを使用してください。プラットフォームの `.env` のうち、サーバーに渡されるのは `TZ`、`EXTRA_ARGS`、`RCON_PASSWORD`、`RCON_PORT` のみです（`servers/global.env` 経由）。

### 必須

| 変数 | 値 | 説明 |
|----------|-------|-------------|
| `EULA` | `TRUE` | Minecraft EULA への同意（mcctl が各サーバーの compose ファイルに設定します） |

### サーバーの基本設定

デフォルト値は `mcctl create` が書き込む値です。itzg イメージのデフォルト値が異なる場合は括弧内に示しています。

| 変数 | デフォルト | 説明 |
|----------|---------|-------------|
| `TYPE` | `PAPER` (`VANILLA`) | サーバータイプ（PAPER、FORGE、FABRIC など） |
| `VERSION` | `LATEST` | Minecraft のバージョン |
| `MEMORY` | `4G`、Modpack は `6G` (`1G`) | JVM メモリ |

### ゲーム設定

| 変数 | デフォルト | 説明 |
|----------|---------|-------------|
| `MOTD` | `Welcome to <name>! Your adventure begins here.` | サーバーメッセージ |
| `DIFFICULTY` | `normal` (`easy`) | 難易度 |
| `MODE` | `survival` | ゲームモード |
| `MAX_PLAYERS` | `20` | 最大プレイヤー数 |

### セキュリティ

| 変数 | 説明 |
|----------|-------------|
| `RCON_PASSWORD` | RCON パスワード（プラットフォームの `.env`。`mcctl init` がランダムに生成します） |
| `ENABLE_WHITELIST` | ホワイトリストを有効化（新規サーバーではオフ） |
| `OPS` | オペレーターの一覧 |

### ネットワーク

| 変数 | 説明 |
|----------|-------------|
| `HOST_IP` | nip.io ホスト名に使用するホスト IP |
| `HOST_IPS` | VPN メッシュ用の複数の IP（カンマ区切り） |

### 自動化

| 変数 | 説明 |
|----------|-------------|
| `MCCTL_ROOT` | プラットフォームディレクトリ（デフォルトは `~/minecraft-servers`。または各コマンドに `--root` を指定） |
| `MCCTL_SUDO_PASSWORD` | mDNS 登録（avahi-daemon）用の sudo パスワード |

### バックアップ

`mcctl backup init` がこれらの値を尋ね、`.env` に書き込みます。

| 変数 | 説明 |
|----------|-------------|
| `BACKUP_GITHUB_TOKEN` | バックアップリポジトリへのアクセス権を持つ GitHub トークン |
| `BACKUP_GITHUB_REPO` | バックアップリポジトリ（`owner/name`） |
| `BACKUP_GITHUB_BRANCH` | プッシュ先のブランチ（デフォルトは `main`） |
| `BACKUP_AUTO_ON_STOP` | `true`: サーバー停止後にワールドをバックアップします（CLI、API、Web コンソールのいずれからの停止でも対象） |

### 監査ログ

これらはプラットフォームの `.env` に設定します（mcctl-api が読み込みます）。CLI はシェルの環境変数から読み込みます。

| 変数 | デフォルト | 説明 |
|----------|---------|-------------|
| `AUDIT_AUTO_CLEANUP` | オン | データベースを開いたときと、ログの書き込み中（100 件ごとまたは 24 時間ごと）に、`AUDIT_RETENTION_DAYS` より古いログを削除します。ログを無期限に保持するには `false` を設定してください |
| `AUDIT_RETENTION_DAYS` | `90` | 監査ログを保持する日数 |

---

## サーバータイプ選択ガイド

```
Plugin server → TYPE=PAPER (mcctl create default)
Forge mods    → TYPE=FORGE
NeoForge mods → TYPE=NEOFORGE (1.20.1+)
Fabric mods   → TYPE=FABRIC
Modpacks      → mcctl create <name> -t MODRINTH --modpack <slug>
Vanilla       → TYPE=VANILLA
```

以下のガイドを参考に、Minecraft のバージョンに合ったイメージの Java バージョンを選択してください。

---

<a id="java-version-selection-guide"></a>

## Java バージョン選択ガイド

```
Minecraft 26.x / LATEST   → java25
Minecraft 1.20.5 - 1.21.x → java21
Minecraft 1.17 - 1.20.4   → java17
Minecraft 1.16.5 and older → java8 (required for old Forge)
```

`mcctl create` はこのガイドに基づき、`VERSION` に必要なタグを選択します。`LATEST`、`-v` を指定しない Modpack、スナップショットには `java25` が使用されます。サーバーのイメージを変更するには、`servers/<name>/server.yaml` で `image:` を設定して `mcctl migrate spec <name>` を実行し（または `servers/<name>/docker-compose.yml` のイメージを編集すると、mcctl がそれを `server.yaml` に取り込みます）、その後サーバーを停止して起動してください。`mcctl update` は `java*` タグを `VERSION` に必要なタグへ移行し、リリースタグ（`2026.10.0-java21`）やダイジェストなどの固定タグはそのまま保持します。

---

## CLI コマンド

### 対話モード（mcctl）

CLI は、ガイド付きプロンプトで簡単にサーバーを管理できる**対話モード**をサポートしています:

```bash
# ガイド付きプロンプトによる対話式のサーバー作成
mcctl create

# 確認付きの対話式サーバー削除
mcctl delete

# 対話式のワールド管理
mcctl world            # Same as world list
mcctl world list       # List worlds and the server that uses each
mcctl world new        # Interactively create new world
mcctl world assign     # Interactively assign world to server
mcctl world release    # Switch the server using a world back to its own world

# 対話式のバックアップ管理
mcctl backup status    # Show backup configuration
mcctl backup push      # Interactive backup with message prompt
mcctl backup history   # Show backup history
mcctl backup restore   # Interactive restore from backup
```

### CLI モード（引数あり）

すべてのコマンドは、スクリプト向けの **CLI モード**にも対応しています:

```bash
# オプションを指定してサーバーを作成します
mcctl create myserver -t PAPER -v 1.21.1 --seed 12345

# サーバーを削除します（事前に確認されます。ワールドは worlds/ に保持されます）
mcctl delete myserver
mcctl delete myserver -y               # Skip the confirmation
mcctl delete myserver --force          # Delete even if players are online (implies -y)
mcctl delete myserver --delete-world   # Delete the world inside the server instead of keeping it

# 名前を指定したワールド管理（サーバーを停止しておく必要があります）
mcctl world new myworld --seed 12345 --server myserver
mcctl world assign survival myserver   # Server name, not the mc- container name
mcctl world release survival

# メッセージ付きでバックアップします
mcctl backup push -m "Before upgrade"
mcctl backup push --allow-missing      # Accept worlds deleted since the last backup
mcctl backup restore abc1234           # Asks first (--force skips); all servers must be stopped
```

### インフラストラクチャコマンド

```bash
# すべてのインフラを起動・停止します（mc-router + すべてのサーバー）
mcctl up                   # Start everything
mcctl down                 # Stop everything

# mc-router を個別に管理します
mcctl router start         # Start mc-router only
mcctl router stop          # Stop mc-router only
mcctl router restart       # Restart mc-router

# すべての MC サーバーを起動・停止します（mc-router は稼働したままです）
mcctl start --all          # or mcctl start -a
mcctl stop --all           # or mcctl stop -a

# 個別のサーバー管理
mcctl start myserver
mcctl stop myserver
mcctl logs myserver

# RCON コンソールへのアクセス（Docker 経由）
docker exec -i mc-myserver rcon-cli
```

### mc-router の設定

mc-router は `docker-compose.yml` 内の `router` サービスの `environment:` から設定を読み込みます。`.env` からは読み込まれません:

```yaml
# ~/minecraft-servers/docker-compose.yml
services:
  router:
    environment:
      AUTO_SCALE_UP: "true"            # Start a stopped server when a player connects
      AUTO_SCALE_DOWN: "true"          # Stop idle servers
      AUTO_SCALE_DOWN_AFTER: "10m"     # Idle timeout (default: 10 minutes)
      DOCKER_TIMEOUT: "120s"           # Container start timeout (Go duration: 120s, 2m; a bare number fails)
      AUTO_SCALE_ASLEEP_MOTD: "§e§lServer is sleeping§r\n§7Connect to wake up!"
      API_BINDING: ":8080"             # Management API (published on 127.0.0.1:25580)
```

サーバーごとに、`servers/<name>/server.yaml` の `routing.autoScale.up` / `down` でこれらを上書きできます（スケールアップは `AUTO_SCALE_UP` がオンの場合のみ有効です）。

**一般的なタイムアウト値:**
| 値 | 説明 |
|-------|-------------|
| `1m` | 1 分 |
| `5m` | 5 分 |
| `10m` | 10 分（デフォルト） |
| `30m` | 30 分 |
| `1h` | 1 時間 |

編集後は、変更を反映させるために mc-router を再作成してください:
```bash
mcctl router start     # docker compose up -d router (recreates the container when its settings changed)
```

`mcctl router restart` は既存のコンテナを古い設定のまま再起動します。`mcctl upgrade` はルーターの `image` と `group_add` のみを更新するため、編集内容は保持されます。

### サーバーコマンド（RCON）

```bash
# 対話式 RCON コンソール（複数のコマンド）
mcctl rcon myserver
> list
> say Hello!
> exit

# 単一の RCON コマンド（スクリプト・自動化向け）
mcctl exec myserver say "Hello!"         # Broadcast message
mcctl exec myserver list                 # List online players
mcctl exec myserver give Player diamond 64  # Give items
mcctl exec myserver tp Player 0 100 0    # Teleport player
```

### サーバー設定

```bash
# 設定を表示します
mcctl config myserver              # View all config.env values
mcctl config myserver MOTD         # View specific key
mcctl config myserver --json       # JSON output

# 設定を変更します
mcctl config myserver MOTD "Welcome!"  # Set any config value

# よく使う設定のショートカットフラグ
mcctl config myserver --cheats         # Enable cheats (ALLOW_CHEATS=true)
mcctl config myserver --no-cheats      # Disable cheats
mcctl config myserver --pvp            # Enable PvP
mcctl config myserver --no-pvp         # Disable PvP
mcctl config myserver --command-block  # Enable command blocks
```

### オペレーター管理

```bash
# オペレーターの一覧表示・追加・削除
mcctl op myserver list             # List current operators with level and role
mcctl op myserver add Notch        # Add operator (asks for the level, default 4)
mcctl op myserver add Notch 2      # Add operator with level 2
mcctl op myserver set-level Notch 3  # Change the level (server must be running)
mcctl op myserver remove Steve     # Remove operator
mcctl op myserver list --json      # JSON output

# 二重の更新方式：
# - サーバー稼働中は RCON（/op、/deop）で即座に反映します
# - 再起動後も維持するため config.env の OPS に（server.yaml 経由で）保存します
```

### ホワイトリスト管理

```bash
mcctl whitelist myserver list      # List whitelisted players
mcctl whitelist myserver add Steve # Add to whitelist
mcctl whitelist myserver remove Steve  # Remove from whitelist
mcctl whitelist myserver on        # Enable whitelist
mcctl whitelist myserver off       # Disable whitelist
mcctl whitelist myserver status    # Show whitelist status
```

### BAN 管理

```bash
mcctl ban myserver list            # List banned players
mcctl ban myserver add Griefer "reason"  # Ban player with reason
mcctl ban myserver remove Griefer  # Unban player
mcctl ban myserver ip list         # List banned IPs
mcctl ban myserver ip add 1.2.3.4 "reason"  # Ban IP
mcctl ban myserver ip remove 1.2.3.4  # Unban IP
```

### キックとオンラインプレイヤー

```bash
# プレイヤーをサーバーからキックします
mcctl kick myserver PlayerName "Too long AFK"

# オンラインのプレイヤーを表示します
mcctl player online myserver       # List online players on server
mcctl player online --all          # List online players on all servers
```

### 統合プレイヤー管理（対話モード）

```bash
# 対話式のプレイヤー管理（サーバー → プレイヤー → 操作）
mcctl player                       # Full interactive mode
mcctl player myserver              # Skip server selection

# プレイヤー情報の検索（ローカルキャッシュ付きの Mojang API）
mcctl player info Steve            # Show UUID, skin URL, etc.
mcctl player info Steve --json     # JSON output

# キャッシュ管理（Mojang API のレート制限を回避します）
mcctl player cache stats           # Show cache statistics
mcctl player cache clear           # Clear all cached data
```

**対話型ワークフロー**:
```
$ mcctl player

? Select server:
❯ survival (3 players online)
  creative (0 players online)

? Select player:
❯ Steve (online)
  Alex (online)
  [Enter player name manually]

? Select action:
❯ View player info
  Add to whitelist
  Add as operator
  Ban player
  Kick player
```

### サーバーのバックアップ/リストア

```bash
# サーバー設定をバックアップします（server.yaml、config.env、docker-compose.yml、
# ops/whitelist/ban リスト、server.properties。ワールドデータは含みません）
mcctl server-backup myserver              # Create backup with auto message
mcctl server-backup myserver -m "msg"     # Create backup with message
mcctl server-backup myserver --list       # List all backups

# バックアップからサーバーを復元します
mcctl server-restore myserver                   # Interactive restore (select from list)
mcctl server-restore myserver 20260120-203357   # Restore specific backup
mcctl server-restore myserver --dry-run         # Preview restore without applying
```

### 監査ログの管理

すべてのサーバー操作の監査ログを表示・管理します:

```bash
# 監査ログをフィルタリングして一覧表示します
mcctl audit list                   # List recent 50 logs
mcctl audit list --limit 100       # List 100 logs
mcctl audit list --action server.create  # Filter by action
mcctl audit list --actor cli:local  # Filter by actor
mcctl audit list --target myserver  # Filter by target server
mcctl audit list --status failure   # Show only failures
mcctl audit list --from 2026-01-01  # Date range filtering

# 統計情報を表示します
mcctl audit stats                  # Overview of all logs

# 古いログを削除します
mcctl audit purge                  # Delete logs older than 90 days (default)
mcctl audit purge --days 30        # Delete logs older than 30 days
mcctl audit purge --before 2026-01-01  # Delete before specific date
mcctl audit purge --dry-run        # Preview without deleting
mcctl audit purge --force          # Skip confirmation
```

監査ログには、サーバーのライフサイクル（作成、削除、起動、停止、再起動）、プレイヤー管理（ホワイトリスト、BAN、OP、キック）、およびワールド、Mod、バックアップ、構成、設定の変更が記録されます。ログは `~/minecraft-servers/data/audit.db` に保存されます。
- 自動クリーンアップはデフォルトで有効です。`AUDIT_RETENTION_DAYS`（デフォルト: 90）より古いエントリーは削除され、アップグレード後の初回起動時にも削除されます。保持したい場合は `AUDIT_AUTO_CLEANUP=false` を設定してください

### 移行（既存サーバー）

既存のサーバーを新しい共有ワールドディレクトリ構成に移行します:

```bash
# 移行状況を確認します
mcctl migrate status               # Show servers needing migration

# ワールドを /worlds/ ディレクトリに移行します
mcctl migrate worlds               # Interactive server selection
mcctl migrate worlds --all         # Migrate all servers
mcctl migrate worlds --dry-run     # Preview changes without applying
mcctl migrate worlds --backup      # Create backup before migration
```

移行では次の処理を行います:
- ワールドデータを `servers/<name>/data/world` から `worlds/<server-name>/` に移動します
- `config.env` を `EXTRA_ARGS=--universe /worlds/` と `LEVEL=<server-name>` で更新します
- 大文字と小文字を区別しない照合で既存のワールドを検出します

v3.0.0 より前に作成されたサーバーには、まだ `server.yaml` がありません。これらはそのまま動作し、mcctl が初めて変更を加えるときにインポートされます。今すぐインポートするには:

```bash
mcctl migrate spec --all --dry-run   # Show what would be imported
mcctl migrate spec --all             # Import and write the files
mcctl migrate spec myserver --force  # Re-render one server from server.yaml (keeps .bak copies)
```

### アップデートとアップグレード

mcctl とすべてのサービスを最新の状態に保ちます:

```bash
# 更新を確認します（インストールはしません。終了コード 1 = 更新あり）
mcctl update --check

# CLI とインストール済みのすべてのサービスを更新します（mcctl-api、mcctl-console、shared）
mcctl update

# 確認プロンプトなしで自動承認します（CI/CD 向け）
mcctl update --yes

# mcctl CLI バイナリのみを更新します
mcctl update --cli-only
```

**オプション:**

| オプション | 説明 |
|--------|-------------|
| `--check` | 確認のみでインストールしません（終了コード 1 = アップデートあり、または npm レジストリに接続できなかった） |
| `--yes` | プロンプトなしでアップデートを自動承認 |
| `--cli-only` | サービスは更新せず、CLI バイナリのみを更新 |
| `--all` | 非推奨のエイリアス（デフォルトと同じ） |

`mcctl update` はパッケージに加えて、各サーバーの `itzg/minecraft-server` タグをその `VERSION` に合わせ（`2026.10.0-java21` などの固定タグやダイジェストは保持されます）、イメージをプルします。mc-router のオートスケールは既存のコンテナを起動するため、停止中のサーバーは古いイメージのまま起動してしまいます。そのため `mcctl update` は、イメージが異なる停止中のサーバーを一覧表示し（それ以外は `up to date`）、ターミナルではそれらを再作成するかどうかを尋ねます（デフォルトは No）。稼働中のサーバーには影響しません。新しいイメージを適用するには `mcctl stop <server> && mcctl start <server>` を実行してください。

**`update` と `upgrade` の違い:**

| コマンド | 用途 |
|---------|---------|
| `mcctl update` | npm パッケージ（CLI、API、Console）を更新し、Console サービスを再起動します |
| `mcctl upgrade` | CLI の更新後にプラットフォームファイルを移行します: 新しい `.env` 変数、`DOCKER_GID`、`servers/_template`、`servers/global.env`、`.env` へ移されたコンソール認証キー、ルートの `docker-compose.yml` 内の `router` サービス。また、`server.yaml` のないサーバーを一覧表示し、使用されていない `<root>/scripts` フォルダーの削除を提案します |

`mcctl update` は `mcctl upgrade` を**実行しません**。続けて実行してください:

```bash
mcctl upgrade --dry-run        # preview changes only
mcctl upgrade                  # apply (asks before changing docker-compose.yml)
mcctl upgrade --non-interactive  # apply defaults without prompting
```

`mcctl upgrade` は `docker-compose.yml` 内のルーターの `image` タグと `group_add` のみを修正し（事前にタイムスタンプ付きの `.bak` が書き出されます）、ルーターを再作成します。バックアップ、検証、ロールバックを含む、リリースに依存しない完全な手順については [Upgrade Runbook](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/upgrade-runbook/) を参照してください。

v2.x から v3.0.0 にアップグレードしますか？ ガイド付きスクリプトが、ステップごとに確認しながらホストのチェック、バックアップ、アップデート、移行を行います。[the upgrade script](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/upgrade-runbook/#v300-upgrade-script) を参照してください。

<a id="automation-sudo-password-handling"></a>

### 自動化（sudo パスワードの扱い）

CI/CD やスクリプトで使用する場合は、mDNS 登録用の sudo パスワードを指定できます:

```bash
# 環境変数（自動化に推奨）
MCCTL_SUDO_PASSWORD=secret mcctl create myserver

# CLI option
mcctl create myserver --sudo-password "secret"
mcctl delete myserver --sudo-password "secret"

# 対話モード（avahi-daemon がインストールされている場合に確認されます）
mcctl create myserver
# sudo パスワードを入力します（または Enter キーを押してパスワードなしで sudo を試行します）: ********
```

パスワードが指定されていない場合、mcctl は `sudo -n` を実行します。これは下記の sudoers ルールまたはキャッシュされた認証情報がある場合に機能し、それ以外の場合は警告を表示して mDNS 登録をスキップします。パスワードは sudo の認証にのみ使用されます。

**代替手段: sudoers NOPASSWD**

パスワードなしで実行するには、`/etc/sudoers.d/mcctl` に以下を追加してください:
```bash
# パスワードなしで mcctl コマンドを許可します
%docker ALL=(ALL) NOPASSWD: /usr/bin/tee -a /etc/avahi/hosts
%docker ALL=(ALL) NOPASSWD: /usr/bin/sed -i * /etc/avahi/hosts
%docker ALL=(ALL) NOPASSWD: /usr/bin/systemctl restart avahi-daemon
```

### Docker コマンド（代替手段）

```bash
cd ~/minecraft-servers

# mc-router とすべてのサーバーを起動します
docker compose up -d

# 特定のサーバーを起動します（<server-name> をサーバー名に置き換えてください）
docker compose up -d mc-<server-name>

# 特定のサーバーを停止します
docker compose stop mc-<server-name>

# ルーターのログを表示します
docker logs -f mc-router

# サーバーのログを表示します
docker logs -f mc-<server-name>

# コンソールへのアクセス
docker exec -i mc-<server-name> rcon-cli

# コマンドを実行します
docker exec mc-<server-name> rcon-cli say Hello World

# すべて停止します
docker compose down
```

---

<a id="mdns-setup-guide"></a>

## mDNS セットアップガイド

mDNS（マルチキャスト DNS）は、ローカルネットワーク上でホスト名を自動的に検出できるようにします。これにより、Minecraft クライアントは hosts ファイルを設定せずに `.local` ホスト名で接続できます。

### サーバーホストのセットアップ（Minecraft サーバーを実行するマシン）

サーバーホストでは、`.local` ホスト名をブロードキャストするために avahi-daemon が必要です。

#### Debian / Ubuntu（Systemd）

```bash
# avahi-daemon をインストールします
sudo apt update
sudo apt install avahi-daemon

# サービスを有効化して起動します
sudo systemctl enable avahi-daemon
sudo systemctl start avahi-daemon

# ステータスを確認します
sudo systemctl status avahi-daemon
```

#### CentOS / RHEL / Fedora（Systemd）

```bash
# avahi をインストールします
sudo dnf install avahi

# サービスを有効化して起動します
sudo systemctl enable avahi-daemon
sudo systemctl start avahi-daemon

# mDNS 用にファイアウォールを開放します（firewalld が有効な場合）
sudo firewall-cmd --permanent --add-service=mdns
sudo firewall-cmd --reload
```

#### Arch Linux（Systemd）

```bash
# avahi と nss-mdns をインストールします
sudo pacman -S avahi nss-mdns

# サービスを有効化して起動します
sudo systemctl enable avahi-daemon
sudo systemctl start avahi-daemon

# .local の名前解決のため /etc/nsswitch.conf を編集します
# hosts 行の 'resolve' の前に 'mdns_minimal [NOTFOUND=return]' を追加します
```

#### Alpine Linux（OpenRC）

```bash
# avahi をインストールします
apk add avahi

# デフォルトのランレベルに追加して起動します
rc-update add avahi-daemon default
rc-service avahi-daemon start

# ステータスを確認します
rc-service avahi-daemon status
```

### クライアントのセットアップ（サーバーに接続するマシン）

#### Linux

サーバーのセットアップと同じです。上記の手順に従って avahi-daemon をインストールしてください。

#### macOS

セットアップは不要です。macOS には Bonjour が標準で組み込まれています。

#### Windows

**オプション 1: Bonjour Print Services（推奨）**
1. Apple から [Bonjour Print Services](https://support.apple.com/kb/DL999) をダウンロードします
2. インストールし、必要に応じて再起動します
3. `.local` ホスト名が自動的に名前解決されるようになります

**オプション 2: iTunes**
iTunes をインストールすると、Bonjour も一緒にインストールされます。

**オプション 3: WSL2（Windows Subsystem for Linux）**
```bash
# WSL2 の Ubuntu 内で実行します
sudo apt update
sudo apt install avahi-daemon

# avahi-daemon を起動します
sudo systemctl enable avahi-daemon
sudo systemctl start avahi-daemon

# 注意：WSL2 のネットワークはブリッジ接続のため、WSL 内の Linux アプリでは mDNS 検出が機能します
# Windows アプリの場合は、オプション 1 または 2 を使用してください
```

### mDNS セットアップの確認

```bash
# Linux/macOS でホスト名の名前解決をテストします
ping myserver.local

# または avahi-browse を使用してサービスを検出します
avahi-browse -art

# ホスト名が avahi に登録されているか確認します
cat /etc/avahi/hosts
```

### mDNS のトラブルシューティング

| 問題 | 解決方法 |
|-------|----------|
| `.local` が名前解決されない | avahi-daemon が実行中であり、ファイアウォールで UDP 5353 が許可されていることを確認してください |
| ホスト名の競合 | `/etc/avahi/hosts` に重複したエントリーがないか確認してください |
| Windows で名前解決できない | Bonjour Print Services をインストールしてください |
| Linux では動作するが Windows では動作しない | Windows には Bonjour が必要です。または hosts ファイルによる代替手段を使用してください |

---

## 変更履歴

### [3.7.0] - 2026-12-25

Claude Code などの AI クライアントと対話しながら、別のコンピューターのサーバーを管理できます。`mcctl mcp` と Claude Code プラグインが mcctl-api に接続します。削除・初期化・復元のツールは既定で無効ですが、コンソールコマンドは既定で実行できます。監査ログにパスワードが平文で保存されなくなりました。 [AI リモート管理ガイド](docs/advanced/ai-remote-management.ja.md)

### [3.6.2] - 2026-12-22

Kubernetes の API とコンソールのイメージと Helm チャートを GitHub Container Registry に公開するようになり、k3s や MicroK8s へのインストールにリポジトリの取得やビルドが不要になりました。[k3s ガイド](docs/usage/kubernetes.ja.md)

### [3.6.1] - 2026-12-22

Kubernetes ランタイムのプレビュー表記を外し、Kubernetes のドキュメントをガイドの下に移して k3s ガイドを新設し、ランディングページで紹介するようにしました。ドキュメントのみの変更です。[k3s ガイド](docs/usage/kubernetes.ja.md)

### [3.6.0] - 2026-12-22

Kubernetes ランタイム: コンソール、管理 API、mc-router を k3s または MicroK8s で実行し、クラスタ API を通じて CLI やコンソールからサーバー、ワールド、バックアップ、マップを管理できます。デフォルトのランタイムは引き続き Docker Compose です。[Kubernetes (k3s)](docs/usage/server-management.ja.md#kubernetes-k3s) · [導入と管理](docs/getting-started/kubernetes.ja.md)

### [3.5.0] - 2026-12-21

監査ログにプレイヤーの参加と退出が記録されるようになり、Tailscale をブラウザーログインまたは OAuth App から設定できるようになりました。また、mcctl のアップデートが利用可能な場合にコンソールに表示されます。ライブバックアップは保存の完了を確認してから実行されます。[Audit log](docs/cli/audit-log.ja.md) · [Web console](docs/console/web-console.ja.md)

### [3.4.1] - 2026-12-17

Windows のセットアップで、失敗した管理者ステップとその終了コードが報告されるようになりました。修復機能が古い CLI アップデート通知を認識するようになりました。[Windows setup guide](docs/getting-started/windows.ja.md)

### [3.4.0] - 2026-12-17

Windows 11 で、管理対象の Minecraft WSL 環境と設定済みの LAN サービスをサインイン前に起動できるようになりました。[Windows setup guide](docs/getting-started/windows.ja.md)

### [3.3.2] - 2026-12-17

WSL の有効化に再起動が必要な場合、Windows セットアップではキャンセル可能な再起動を案内します。npm ランチャーは Ubuntu のダウンロード中も進行状況インジケーターを表示し続け、npm のエラー発生時には復旧方法を案内します。[Windows セットアップガイド](docs/getting-started/windows.ja.md)

### [3.3.1]

**Windows 11 ターミナル プレビュー。** バージョン指定の npm ランチャー、または Node 不要の PowerShell ZIP を使用して、WSL 2、Docker、Windows ダッシュボードをセットアップできます。プレビューには、個別の LAN 設定と任意の Tailscale アクセスが含まれます。[Windows セットアップガイド](docs/getting-started/windows.ja.md)

**修正:** 新規インストールに必要なサーバー用 Compose include テンプレートが CLI パッケージに同梱されるようになりました (#955)。

### [3.2.1] - 2026-12-09

**アップグレード:** `mcctl update` を実行してから `mcctl upgrade` を実行してください。`io.mcctl.*` ラベル導入以前のインストールで Tailscale を使用している場合は、`mcctl upgrade` がルーターにラベルを追加します。その後 `mcctl tailscale start` を実行してください。

**修正:** 表示名に非 ASCII 文字を含むユーザーのコンソール呼び出しを修正しました (#915)。`mcctl upgrade` がルーターに `io.mcctl.role` ラベルを追加するため、Tailscale PROXY が保留状態のままになることはなくなりました (#941)。`mcctl tailscale status` は、PROXY が実際に有効な場合にのみオンと表示するようになりました (#942)。`mcctl create` と `delete` は、ターミナルがない環境で sudo パスワードを要求しなくなりました (#943)。[CHANGELOG.md](CHANGELOG.md) を参照してください。

### [3.2.0] - 2026-12-07

**アップグレード:** `mcctl update` を実行してから `mcctl upgrade` を実行してください (テンプレートの mc-router イメージが 1.57.2 に更新され、ルーターが再作成されます)。Tailscale はオプトイン方式です。`mcctl tailscale setup` を実行するまで何も変更されません。

**セキュリティ:** コンソールの SSE プロキシを強化し、状態を変更する API ルートに管理者専用のチェックを追加しました。特に tailnet 上にコンソールを公開する前に、3.2.0 へ更新してください。

**追加:** Tailscale リモートアクセス (プレビュー): `mcctl tailscale`、tailnet 内での HTTPS コンソールおよびプレイヤーアクセス、Paper/Purpur/Folia での実際のプレイヤー IP 取得、コンソールのリモートアクセスカード (#895-#904)。無人実行の `mcctl init` (#888)。実際の tailnet でのエンドツーエンドテストは現在も進行中です。問題があれば GitHub の Issue でご報告ください。

**修正:** Tailscale アドレスおよび `https://` 経由でのコンソールへのサインインを修正しました (#895, #896)。**既知の問題:** 表示名に非 ASCII 文字を含むユーザーではコンソール呼び出しが失敗します (#915)。[CHANGELOG.md](CHANGELOG.md) を参照してください。

### [3.1.1] - 2026-11-23

**修正:** v3.0.0 から v3.1.0 までの npm インストールで、`@minecraft-docker/shared` に同梱サーバーテンプレートが含まれていなかったため、コンソールからのサーバー作成が失敗していた問題を修正しました (#882)。

### [3.1.0] - 2026-10-25

**アップグレード:** 更新後、既存の `internal` 設定の mcctl-api をループバックにバインドしてください (アップグレード手順書 4-3)。コンソールで保存したゲームモードは `MODE` に書き込まれるようになったため、次回の起動時から反映されます。ターミナルがない環境では、`mcctl world delete <world>` に `--force` または `-y` が必要です。

**セキュリティ:** mcctl-api の IP 許可リストによるチェック (デフォルトの `internal` アクセスモードを含む) が、リモートクライアントによって回避される可能性がありました (#833)。3.1.0 へ更新してください。更新するまでは、他のホストからのポート 5001 へのアクセスをブロックしてください。

**追加:** コンソールのサーバー削除ダイアログで、任意で sudo パスワードを入力できるようになりました (#761)。

**修正:** CLI の引数解析 (#824)、CLI のみのホストでの `mcctl update`/`init` (#825)、固定したイメージタグの保持 (#798)、新規サーバーにバージョンに応じた Java イメージを割り当て (#826)、`mcctl world delete` の実行前確認 (#823)、CLI の細かな修正 (#828)。[CHANGELOG.md](CHANGELOG.md) を参照してください。

### [3.0.2] - 2026-10-24

**アップグレード:** v3.0.x からは `mcctl update` を実行してください。v2.x からは `upgrade-v3.sh` を使用してください。

**修正:** `mcctl update` と `upgrade-v3.sh` は、すでに最新のイメージで動作している停止中のサーバーの再作成を提案しなくなり、`up to date` と表示するようになりました (#810)。[CHANGELOG.md](CHANGELOG.md) を参照してください。

### [3.0.1] - 2026-10-24

**アップグレード:** v2.x からは修正済みの `upgrade-v3.sh` を使用してください。v3.0.0 からは `mcctl update` を 2 回実行してください (停止中サーバーの再作成の提案には新しい CLI が必要です)。

**修正:** `upgrade-v3.sh` の再起動およびロールバック時の出力 (#794)、ターミナルがない環境での `mcctl console service` (#795)、`mcctl update` が停止中のサーバーの再作成を提案するように修正 (#796)。

**変更:** コンソールのルーティングテーブルをサーバーごとにグループ化しました (#799)。ルートの `pnpm test` は e2e をスキップし、e2e には明示的なターゲット指定が必要になりました (#797)。[CHANGELOG.md](CHANGELOG.md) を参照してください。

### [3.0.0] - 2026-10-24

**破壊的変更:** すべての Bash スクリプトを削除しました (#715)。[アップグレードスクリプト](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/upgrade-runbook/#v300-upgrade-script) を実行するか (まず `curl -fsSL https://raw.githubusercontent.com/smallmiro/minecraft-server-manager/main/scripts/upgrade-v3.sh | bash -s -- --dry-run` を実行してください)、[手順書](https://minecraft-server-manager.readthedocs.io/en/latest/ja/advanced/upgrade-runbook/#v300-scripts) に従ってください。

**追加:** `server.yaml` (ServerSpec) と `mcctl migrate spec`、`mcctl delete --delete-world`、ルーターのライブログとステータス SSE、`POST /api/router/restart`、`GET /api/servers?include=summary`。

**変更:** サーバーの作成、削除、バックアップを TypeScript で行うようになりました。削除時はデフォルトでワールドを保持します。コンソールのダッシュボード、サーバー詳細、ルーティングページを Bento で再構築し、ホスト名ルーティングテーブルを追加しました。

**削除:** `scripts/` と、スクリプトベースの `@minecraft-docker/shared` エクスポートを削除しました。[CHANGELOG.md](CHANGELOG.md) を参照してください。

### [2.33.0] - 2026-10-18

**アップグレード:** `mcctl upgrade` を実行してから `mcctl console service restart --console` を実行してください。2.31.x 以前からは、このバージョンへ直接アップグレードしてください (#699)。

**変更:**
- サーバー作成ダイアログで、sudo パスワードが空のまま作成する前に確認するようになりました。デフォルトは VANILLA / `LATEST` です (#700)
- ルーティングテーブルのホスト名リストは折りたたまれた状態で表示されるようになりました

**修正:**
- `.env` に古い `BETTER_AUTH_*` の値が残っている場合、2.32.0 へのアップグレードでコンソールユーザーがサインアウトされていた問題を修正しました。`mcctl upgrade` が値を `.env` に移すまではエコシステム側の値が優先され、その間プラットフォーム設定ではこれらのキーが読み取り専用で表示されます (#699)
- `mcctl console init` が古い `.env` のセッションシークレットを保持しなくなりました (#699)

### [2.32.0] - 2026-10-18

**アップグレード:** `mcctl upgrade` を実行してから、すべてのサーバーを停止して再起動し、プラットフォームのシークレットをコンテナから除去してください (#685)。未リリースの 2.31.1 ホットフィックスを含みます。

**追加:**
- **プラットフォーム設定 (管理者)**: コンソールの設定ページからプラットフォームの `.env` を表示・編集できます。書き込み専用のシークレット、競合検出、再起動の案内、キー名単位の監査ログに対応しています (#683)
- コンソールの認証設定 (`BETTER_AUTH_SECRET`、`BETTER_AUTH_BASE_URL`) をプラットフォームの `.env` から読み込むようになりました (#686)
- `mcctl init` でランダムな `RCON_PASSWORD` を生成 (#680)、`mcctl create --enable-whitelist` (#679)、すべての接続アドレスをコピーボタン付きで LAN 優先で表示 (#681)

**変更:**
- 新規サーバーではホワイトリストがデフォルトで無効になりました (#679)
- `mcctl console init` が mcctl-api で認識されるアクセスモードを書き込むようになりました (#633)

**修正:**
- プラットフォームのシークレットがサーバーコンテナ (`servers/global.env`) に渡されなくなりました (#685)
- sudo パスワードが `/etc/avahi/hosts` に書き込まれなくなりました (#682)
- `DELETE /api/audit-logs` に管理者権限が必要になりました (#689)。`.env` への書き込みをアトミックかつ bash で安全に行うようになりました (#688)
- プレーン HTTP でのコピー (#681)、偽の `[0m` プレイヤー (#600)、Minecraft 26.x のワールド情報 (#601)、監査ログ破損時の CLI 終了コード (#602)、`mcctl console service status` の稼働時間/ヘルス表示 (#677)

### [2.31.0] - 2026-10-11

**追加:**
- **コンソールの利用状況分析 (GA4)**: インストールごとの匿名 `installId`、正規化されたページパス、コンソールのバージョンのみを送信します。ホスト名/IP、サーバー名/ワールド名、クエリ、アカウント情報は送信しません。`.mcctl.json` に `"telemetry": false` を設定するか、`DO_NOT_TRACK=1` を指定するとオプトアウトできます (#631)

**修正:**
- `mcctl console user/api` が `--role`、`--password`、`--json`、`--force` に対応しました (#628)

### [2.30.0] - 2026-10-11

製品の動作に変更はありません。ドキュメントと開発ワークフローのリリースです。

- **ドキュメント**: アップグレード後の検証を含むアップグレード手順書 (#577, #579)、README の刷新 (#581, #583)、コントリビューターガイド `DEVELOPMENT.md` (#587)
- **開発ワークフロー**: `/work` Stop フック (#585)、コントリビューター (フォーク) モード (#589)、エージェントのルーティングと難易度ティア (#591)、セッションごとの作業状態 (#593)

### [2.29.1] - 2026-10-10

**修正:**
- **ワールドマップのレンダリング** - ネザー/エンドが空のワールドで失敗 ("exit code 1") しなくなりました。該当するディメンションは警告を出してスキップされます (#575, #576)
- **ワールドマップのデフォルト表示** - マップ一覧をオーバーワールド → ネザー → エンドの順に書き換え、ビューアーがオーバーワールドで開くようになりました。既存のワールドに適用するには再レンダリングしてください (#575, #576)

### [2.29.0] - 2026-10-10

**追加:**
- **`mcctl upgrade` がルーターをパッチ**: ルートの `docker-compose.yml` 内のルーター (イメージ + `group_add`) を、差分表示、確認、バックアップ付きで更新します (#562, #569)
- ワールドパネルに **鉱石・ブロック統計** の可視化を追加 (#567, #568)

**変更:**
- **mc-router 1.43.1 → 1.47.1**: ルーターが Docker ソケットにアクセスするには `DOCKER_GID` が必要になりました (#549, #559)

### [2.28.0] - 2026-10-01

**変更:**
- Web コンソール全体に **Bento レイアウト** を適用し、データの読み込みに失敗した場合は「Unavailable」/「Reconnecting」と正確に表示するようになりました

### [2.27.0] - 2026-09-27

**追加:**
- **サーバープレイヤーパネル** - オンライン/オフラインの一覧、統計、位置、セッション履歴を表示するプレイヤータブ (#528)

### [2.26.0] - 2026-06-28

**追加:**
- **ワールド情報パネル** と **BlueMap ワールドマップ** (#525, #529)
- モッドパック内の **クライアント専用 Mod の自動検出** (#524, #527)

### [2.23.0] - 2026-06-21

**追加:**
- **ZIP からのワールド作成** と、サーバー作成時の柔軟なワールド選択 (#490, #491)

全バージョンの履歴は [CHANGELOG.md](CHANGELOG.md) を参照してください。

---

## リンク

- [コード署名ポリシー](CODE_SIGNING_POLICY.md)
- [プライバシーポリシー](https://mcctl.mirolab.dev/privacy.html)

- **ドキュメント**: https://minecraft-server-manager.readthedocs.io/
- **GitHub**: https://github.com/smallmiro/minecraft-server-manager
- **スポンサー**: https://github.com/sponsors/smallmiro
- **変更履歴**: [CHANGELOG.md](CHANGELOG.md)
- **AI アシスタント**: [mcctl について質問する](https://notebooklm.google.com/notebook/e91b656e-0d95-45b4-a961-fb1610b13962)

### ベースとなるプロジェクト

- **itzg/minecraft-server**: https://hub.docker.com/r/itzg/minecraft-server/
- **itzg/mc-router**: https://github.com/itzg/mc-router
- **公式ドキュメント**: https://docker-minecraft-server.readthedocs.io/
