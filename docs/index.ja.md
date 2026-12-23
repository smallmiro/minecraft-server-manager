# Minecraft Docker Server Manager

**mcctl** は、オープンソースの Docker 向け Minecraft サーバーマネージャーです。mc-router を使って複数の Minecraft Java Edition サーバーを 1 つのポートで運用し、プレイヤーの接続時にサーバーを起動、アイドル時に停止します。すべての管理は CLI と Web コンソールから行えます。概要については、[mcctl 公式サイト](https://www.mirolab.dev/mcctl/ja/)をご覧ください。Docker が初めての場合は、[Docker で Minecraft サーバーを立てる](https://www.mirolab.dev/docker-minecraft-server/ja/)から始めてください。

## 機能

- **マルチサーバー管理**: 1 台のホストで複数の Minecraft サーバーを実行できます
- **ホスト名ベースのルーティング**: mc-router により `server.local:25565` で接続できます
- **nip.io マジック DNS**: `server.<ip>.nip.io` を使えばクライアント側の設定は不要です
- **オートスケーリング**: 接続時にサーバーが起動し、アイドルタイムアウト後に停止します
- **対話型 CLI**: @clack/prompts による見やすいターミナル UI を備えています
- **MOD パック対応**: Modrinth の MOD パック からサーバーを作成でき、ローダーを動的に検出します
- **ワールド管理**: ワールドをサーバーに割り当て（1 ワールドにつき 1 サーバー）、解放することができます
- **プレイヤー管理**: オペレーター、ホワイトリスト、BAN、キックを CLI で管理できます
- **GitHub バックアップ**: ワールドをプライベートリポジトリへ自動バックアップします
- **Web コンソールと REST API**: サーバー、ワールド、プレイヤー、バックアップをブラウザーで管理できます（`mcctl console init`）
- **外部アクセス**: ポート転送なしで、playit.gg 経由でインターネットからプレイヤーが参加できます
- **リモートアクセス（Tailscale、プレビュー）**: インターネットに何も公開せずに、HTTPS でコンソールを開き、tailnet 上のプレイヤーを接続させることができます
## v3.2.0 の新機能

- **Tailscale リモートアクセス（プレビュー）**: `mcctl tailscale setup` で任意の Tailscale サイドカーを実行します。tailnet 内のデバイスから HTTPS で Web コンソールを開き、サーバーに参加できます。Paper、Purpur、Folia サーバーでは実際のプレイヤー IP が取得されます。実際の tailnet でのエンドツーエンドテストはまだ進行中のため、問題があれば [GitHub Discussions](https://github.com/smallmiro/minecraft-server-manager/discussions) でご報告ください。詳しくは [Tailscale ガイド](advanced/networking.md#tailscale-sidecar-recommended)をご覧ください。
- **アップグレードに関する注意**: `mcctl update` を実行してから `mcctl upgrade` を実行してください（テンプレートの mc-router イメージは 1.57.2 に更新されます）。Tailscale はオプトインのため、設定するまで何も変わりません。[アップグレード手順書](advanced/upgrade-runbook.md#tailscale-sidecar)と [CHANGELOG](https://github.com/smallmiro/minecraft-server-manager/blob/main/CHANGELOG.md) をご覧ください。
- **セキュリティ**: コンソールの SSE プロキシを強化し、状態を変更する API ルートに管理者専用のチェックを追加しました。特に tailnet 上にコンソールを公開する前に、3.2.0 へ更新してください。

## システム要件

| コンポーネント | 最小バージョン | 備考 |
|-----------|-----------------|-------|
| Node.js | >= 18.0.0 | 20 LTS を推奨 |
| Docker Engine | >= 24.0.0 | |
| Docker Compose | >= 2.20.0 | `include` 機能が必要 |

## クイックスタート

Windows 11 では、[WSL 2 のセットアップと使用ガイド](getting-started/windows.md)に従って mcctl をインストールし、ダッシュボードを開いて、最初の Minecraft ワールドに接続してください。

```bash
# CLI をグローバルにインストールします
npm install -g @minecraft-docker/mcctl

# プラットフォームを初期化します
mcctl init

# mc-router を一度起動します（停止するまで Docker とともに再起動します）
mcctl router start

# サーバーを作成します（対話モード）
mcctl create

# または引数を指定します
mcctl create myserver -t PAPER -v 1.21.1

# サーバーを起動・停止します
mcctl start myserver
mcctl stop myserver

# ステータスを表示します
mcctl status
```

## よく使うコマンド

| コマンド | 説明 |
|---------|-------------|
| `mcctl router start` | mc-router を起動（ポート 25565 でのホスト名ルーティング） |
| `mcctl create` | 新しいサーバーを作成（対話形式） |
| `mcctl start <name>` | サーバーを起動 |
| `mcctl stop <name>` | サーバーを停止 |
| `mcctl status` | すべてのサーバーの状態を表示 |
| `mcctl logs <name>` | サーバーログを表示 |
| `mcctl console <name>` | RCON コンソールに接続 |
| `mcctl config <name>` | サーバー設定を表示・編集 |

## アーキテクチャ

![プレイヤーはポート 25565 の mc-router を経由して Paper または Vanilla に接続します。各サーバーはワールドを個別に保存し、管理者は mcctl でサーバーを管理します。](assets/images/compose-architecture.png)

Docker Compose では `server1.local` と `server2.local` がポート 25565 を共有できます。ルーターはホスト名で接続先を選びます。管理者はプレイヤーの接続とは別に、CLI や Web コンソールからサーバーを管理できます。[各層の役割を見る](getting-started/index.md)

## ドキュメント

- [インストール](getting-started/installation.md) - プラットフォームをセットアップします
- [クイックスタート](getting-started/quickstart.md) - 最初のサーバーを作成します
- [CLI コマンド](cli/commands.md) - 全コマンドのリファレンス
- [設定](configuration/index.md) - mcctl によるサーバー設定
- [管理コンソール](console/index.md) - Web コンソールと REST API
- [外部アクセス](advanced/external-access.md) - playit.gg によるインターネットアクセス

## お困りですか？

使い方や設定について質問がありますか？ **[AI アシスタント](https://notebooklm.google.com/notebook/e91b656e-0d95-45b4-a961-fb1610b13962)** にお尋ねください。このドキュメントで学習しており、対話形式で質問に回答します。

## リンク

- [トラブルシューティング](troubleshooting/index.md) - よくある問題と解決方法
- [GitHub リポジトリ](https://github.com/smallmiro/minecraft-server-manager)
- [itzg/minecraft-server ドキュメント](https://docker-minecraft-server.readthedocs.io/)
