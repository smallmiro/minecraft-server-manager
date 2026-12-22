# CLI の概要

mcctl は Docker 上の Minecraft サーバーを管理するためのコマンドラインインターフェースです。すべての操作で、対話モードとコマンドラインモードの両方を利用できます。

## インストール

```bash
npm install -g @minecraft-docker/mcctl
```

## 基本的な使い方

```bash
mcctl <command> [options]
```

### ヘルプを表示する

```bash
# すべてのコマンドとオプションを表示します
mcctl --help
```

`mcctl <command> --help` でも同じページが表示されます。各コマンドの説明は [コマンドリファレンス](commands.md) を参照してください。

## コマンドのカテゴリ

### インフラストラクチャコマンド

| コマンド | 説明 |
|---------|-------------|
| `mcctl init` | プラットフォームのディレクトリ構成を初期化します |
| `mcctl up` | すべてのインフラストラクチャ（router + サーバー）を起動します |
| `mcctl down` | すべてのインフラストラクチャを停止します |
| `mcctl router <action>` | mc-router を管理します（start/stop/restart） |

### サーバー管理

| コマンド | 説明 |
|---------|-------------|
| `mcctl create` | 新しいサーバーを作成します（対話モードまたは CLI） |
| `mcctl delete` | サーバーを削除します（ワールドデータは保持されます） |
| `mcctl status` | すべてのサーバーの状態を表示します |
| `mcctl start` | 停止中のサーバーを起動します |
| `mcctl stop` | 実行中のサーバーを停止します |
| `mcctl logs` | サーバーログを表示します |
| `mcctl console` | RCON コンソールに接続します |
| `mcctl rcon` | RCON コンソールに接続します（`mcctl console` と同じセッション） |
| `mcctl exec` | RCON コマンドを 1 つ実行します |
| `mcctl config` | サーバー設定を表示または変更します |

### プレイヤー管理

| コマンド | 説明 |
|---------|-------------|
| `mcctl op` | サーバーのオペレーターを管理します（add/remove/list） |
| `mcctl whitelist` | ホワイトリストを管理します（add/remove/on/off/status） |
| `mcctl ban` | プレイヤーと IP の BAN を管理します |
| `mcctl kick` | プレイヤーをサーバーからキックします |
| `mcctl player` | 対話形式のプレイヤー管理（サーバー、プレイヤー、アクション） |
| `mcctl player online` | オンラインのプレイヤーを表示します |
| `mcctl player info` | プレイヤーの UUID とスキンを検索します |
| `mcctl player cache` | プレイヤー検索キャッシュを表示またはクリアします |

### ワールド管理

| コマンド | 説明 |
|---------|-------------|
| `mcctl world list` | すべてのワールドと割り当て先のサーバーを一覧表示します |
| `mcctl world new` | ワールドを作成します。必要に応じてサーバーに割り当てます |
| `mcctl world assign` | 停止中のサーバーにワールドを割り当てます（1 ワールドにつき 1 サーバー） |
| `mcctl world release` | ワールドのサーバーを、そのサーバー自身のデフォルトワールドに戻します |
| `mcctl world delete` | どのサーバーも使用していないワールドを削除します |

### サーバーのバックアップ/リストア

| コマンド | 説明 |
|---------|-------------|
| `mcctl server-backup` | サーバー設定をバックアップします |
| `mcctl server-restore` | バックアップからサーバーを復元します |
| `mcctl config-snapshot` | サーバー設定ファイルのスナップショット（スケジュール実行も可能） |

### ワールドのバックアップ（GitHub）

| コマンド | 説明 |
|---------|-------------|
| `mcctl backup init` | GitHub バックアップをセットアップします |
| `mcctl backup status` | バックアップ設定を表示します |
| `mcctl backup push` | バックアップを GitHub にプッシュします |
| `mcctl backup history` | バックアップ履歴を表示します |
| `mcctl backup restore` | バックアップから復元します |
| `mcctl backup schedule` | スケジュールに従ってバックアップします |

### Mod とプラグイン

| コマンド | 説明 |
|---------|-------------|
| `mcctl mod` | Mod とプラグインの検索、追加、一覧表示、削除を行います（`search`、`add`、`list`、`remove`、`sources`） |

### プラットフォームのメンテナンス

| コマンド | 説明 |
|---------|-------------|
| `mcctl update` | CLI、インストール済みのサービス、サーバーイメージを更新します |
| `mcctl upgrade` | プラットフォームの設定ファイルをインストール済みのバージョンに移行します |
| `mcctl migrate` | ワールドを共有の `worlds/` ディレクトリに移動するか、サーバーを `server.yaml` にインポートします |

### 外部アクセス、コンソール、監査

| コマンド | 説明 |
|---------|-------------|
| `mcctl playit` | playit.gg エージェントとサーバーの外部ドメインを管理します |
| `mcctl console` のサブコマンド（`init`、`service`、`user`、`api`、`remove`） | Web コンソールを管理します（[Console CLI コマンド](../console/cli-commands.md)） |
| `mcctl audit` | 監査ログを表示・整理します（[監査ログ](audit-log.md)） |

## 対話モードと CLI モード

ほとんどのコマンドは両方のモードに対応しています。

### 対話モード

引数なしでコマンドを実行すると、ガイド付きモードになります。

```bash
mcctl create
# 入力を求められる項目: サーバー名、タイプ、バージョン、メモリ

mcctl world assign
# 入力を求められる項目: ワールドの選択、サーバーの選択

mcctl backup push
# 入力を求められる項目: バックアップメッセージ
```

### CLI モード

スクリプトや自動化のために、引数を直接指定します。

```bash
mcctl create myserver -t PAPER -v 1.21.1
mcctl world assign survival myserver
mcctl backup push -m "Before upgrade"
```

## グローバルオプション

| オプション | 説明 |
|--------|-------------|
| `--root <path>` | データディレクトリ（デフォルト: `MCCTL_ROOT` または `~/minecraft-servers`） |
| `--json` | JSON 出力（対応しているコマンドのみ） |
| `--sudo-password <pwd>` | `create` と `delete` の mDNS エントリ用の sudo パスワード |
| `-h, --help` | ヘルプを表示します |
| `--version` | バージョンを表示します |

値と `--` の扱いについては、[グローバルオプションリファレンス](commands.md#global-options-reference) を参照してください。

## 出力形式

### 人間が読める形式（デフォルト）

```bash
mcctl status
```

```
=== Server Status (mc-router Managed) ===

INFRASTRUCTURE
SERVICE              STATUS       HEALTH     PORT/INFO
-------              ------       ------     ---------
mc-router            running      healthy    :25565 (hostname routing)
avahi-daemon         running      (system)   mDNS broadcast

MINECRAFT SERVERS
SERVER               STATUS       HEALTH     HOSTNAME
------               ------       ------     --------
myserver             running      healthy    myserver.local,myserver.192.168.1.100.nip.io
```

### JSON 形式

```bash
mcctl status --json
```

```json
{
  "router": {
    "name": "mc-router",
    "status": "running",
    "health": "healthy",
    "port": 25565
  },
  "avahi_daemon": {
    "name": "avahi-daemon",
    "status": "running",
    "type": "system"
  },
  "servers": [
    {
      "name": "myserver",
      "container": "mc-myserver",
      "status": "running",
      "health": "healthy",
      "hostname": "myserver.local,myserver.192.168.1.100.nip.io"
    }
  ]
}
```

## 終了コード

| コード | 意味 |
|------|---------|
| 0 | 成功 |
| 1 | 一般エラー |
| 2 | `mcctl start` / `mcctl stop`: サーバーがすでに実行中 / 実行されていない |

`mcctl update --check` は新しい CLI バージョンが利用可能な場合に 1 で終了し、`mcctl exec` は RCON コマンドの終了コードで終了します。

## 環境変数

mcctl は次の環境変数を参照します。

| 変数 | 説明 |
|----------|-------------|
| `MCCTL_ROOT` | デフォルトのデータディレクトリ |
| `MCCTL_SUDO_PASSWORD` | `create` と `delete` の mDNS エントリ用の sudo パスワード |

## 次のステップ

- **[コマンドリファレンス](commands.md)** - すべてのコマンドの詳細なドキュメント
- **[設定](../configuration/index.md)** - 環境変数と設定
- **[クイックスタート](../getting-started/quickstart.md)** - 最初のサーバーを始めましょう
