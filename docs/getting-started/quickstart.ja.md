# クイックスタート

5 分で最初の Minecraft サーバーを作成します。

## 前提条件

Windows 11 では、先に [WSL 2 ターミナルのセットアップ](windows.md)を完了してください。Windows のダッシュボードでサーバーを作成するか、インストーラーが構成した WSL ディストリビューション内で以下の CLI の例を実行してください。

[インストール](installation.md)の手順が完了していることを確認してください。

- [x] Docker がインストールされ、実行中である
- [x] Node.js 18+ がインストールされている
- [x] mcctl がインストールされている（`npm install -g @minecraft-docker/mcctl`）
- [x] プラットフォームが初期化されている（`mcctl init`）
- [x] mc-router が起動している（`mcctl router start`）

!!! note "mc-router は一度だけ起動"
    `mcctl init` は mc-router を起動せず、サーバーを作成してもそのサーバーのみが起動します。`mcctl router start` を一度実行してください。停止するまで、再起動後も Docker が mc-router を自動的に起動します。`mcctl up` は mc-router とすべてのサーバーを起動します。

## ステップ 1: 最初のサーバーを作成する

### 対話モード（初心者におすすめ）

引数なしで create コマンドを実行すると、ガイド付きでセットアップできます。

```bash
mcctl create
```

以下の項目を入力するよう求められます。

1. **サーバー名** - 一意の名前（例: `survival`、`creative`）
2. **サーバータイプ** - Paper、Vanilla、Forge、Fabric など
3. **Minecraft バージョン** - 例: 1.21.1、1.20.4（Modpack タイプの場合は代わりに Modpack を尋ねられます）
4. **ワールド** - 新しいワールド、シード指定の新しいワールド、`worlds/` 内の既存ワールド、またはワールド ZIP の URL
5. **メモリ割り当て** - デフォルトは 4GB（Modpack の場合は 6GB）
6. **ホワイトリスト** - デフォルトはオフです。オンにするとプレイヤーを追加できます
7. **playit.gg ドメイン** - playit.gg が有効な場合のみ

`/etc/avahi/hosts` が存在する場合（avahi-daemon がインストールされている場合）、mcctl は `<name>.local` を登録するため、最初に sudo パスワードを尋ねます（Enter キーを押すとパスワードなしで sudo を試みます。ターミナルがない場合は尋ねずに `sudo -n` を試し、失敗した場合は警告を表示してこの手順をスキップします）。

### CLI モード（自動化向け）

1 つのコマンドでサーバーを作成します。

```bash
mcctl create myserver -t PAPER -v 1.21.1
```

オプション:

| オプション | 説明 | デフォルト |
|--------|-------------|---------|
| `-t, --type` | サーバータイプ（PAPER、VANILLA、FORGE、NEOFORGE、FABRIC） | PAPER |
| `-v, --version` | Minecraft バージョン | 最新版 |
| `-s, --seed` | ワールドシード | ランダム |
| `--no-start` | 起動せずに作成 | 自動的に起動 |
| `--whitelist`, `--enable-whitelist` | ホワイトリストを有効化（指定したプレイヤーを登録、または空の状態） | オフ |

## ステップ 2: サーバーの起動を待つ

サーバーは自動的にダウンロードされ、起動します。ログを確認してください。

```bash
mcctl logs myserver -f
```

次の表示が出るまで待ちます。

```
[Server thread/INFO]: Done (X.XXXs)! For help, type "help"
```

!!! tip "初回起動には時間がかかります"
    初回起動時には Minecraft サーバーファイルのダウンロードとワールドの生成が行われます。
    2回目以降の起動ははるかに高速です。

## ステップ 3: サーバーに接続する

### サーバーアドレスを確認する

create コマンドが表示するのは `Connect via: myserver.local:25565` のみです。`mcctl status` を実行すると、HOSTNAME 列にサーバーのすべてのアドレスが表示されます:

```bash
mcctl status
```

```
MINECRAFT SERVERS
SERVER               STATUS       HEALTH     HOSTNAME
------               ------       ------     --------
myserver             running      healthy    myserver.local,myserver.192.168.1.100.nip.io
```

### Minecraft から接続する

1. Minecraft Java Edition を起動します
2. **マルチプレイ** > **サーバーを追加** をクリックします
3. サーバーアドレスを入力します: `myserver.192.168.1.100.nip.io:25565`
4. **完了** をクリックして参加します!

!!! success "接続方法"
    === "nip.io(推奨)"
        `192.168.1.100` に到達できるネットワーク(通常は LAN)から利用できます(`HOST_IPS` に含まれる VPN アドレスには個別のホスト名が割り当てられます):
        ```
        myserver.192.168.1.100.nip.io:25565
        ```

    === "mDNS"
        ローカルネットワークで利用できます(avahi/Bonjour が必要です):
        ```
        myserver.local:25565
        ```

    IP アドレスのみ(`192.168.1.100:25565`)では接続できません。mc-router はクライアントが送信するホスト名でサーバーを選択するためです。インターネットからプレイヤーを参加させるには、[外部アクセス](../advanced/external-access.md)を参照してください。

## ステップ 4: サーバーを管理する

### サーバーのステータスを表示する

```bash
mcctl status
```

出力:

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

タイプ、バージョン、メモリ、プレイヤーを確認するには、`mcctl status myserver`(全サーバーの場合は `mcctl status --detail`)を使用します:

```
=== Server: myserver ===

  myserver
    Container: mc-myserver
    Status:    running (healthy)
    Hostname:  myserver.local,myserver.192.168.1.100.nip.io
    Type:      PAPER
    Version:   1.21.1
    Memory:    4G
    Uptime:    5m
    Resources: 1.2 GB / 15.5 GB (7.7%) | CPU: 3.1%
    Players:   0/20 - none
```

### サーバーログを表示する

```bash
mcctl logs myserver

# ログをリアルタイムで追跡します
mcctl logs myserver -f
```

### サーバーを停止する

```bash
mcctl stop myserver
```

### サーバーを起動する

```bash
mcctl start myserver
```

!!! note "接続時の自動起動"
    mc-router を使用している場合、停止中のサーバーはプレイヤーが接続しようとすると自動的に起動します。これにはサーバーのコンテナが必要です。`--no-start` で作成したサーバー、および `mcctl down`(コンテナを削除します)の実行後のすべてのサーバーは、一度 `mcctl start <name>`(または `mcctl up`)を実行するまで接続時に起動しません。

### サーバーコンソール(RCON)にアクセスする

```bash
mcctl console myserver
```

対話型の RCON セッションが開きます(サーバーが実行中である必要があります):

```
> list
There are 0 of a max of 20 players online:
> help
```

終了するには `exit` または `quit` と入力するか、`Ctrl+C` または `Ctrl+D` を押します。

!!! note "Docker Desktop(macOS)"
    `mcctl console` は Docker ネットワーク上のコンテナの IP アドレスに TCP で接続しますが、Docker Desktop ではこのアドレスがホストに公開されない場合があります。その場合は `mcctl exec myserver <command>` を使用してください。

## 例: 複数のサーバーを作成する

ゲームモードごとに追加のサーバーを作成します:

```bash
# 特定のシードを指定したクリエイティブサーバー
mcctl create creative -t VANILLA -v 1.21.1 -s 12345

# Forge を使用した Mod サーバー
mcctl create modded -t FORGE -v 1.20.4

# すべてのサーバーを確認します
mcctl status
```

各サーバーには個別のホスト名が割り当てられます:

- `creative.192.168.1.100.nip.io:25565`
- `modded.192.168.1.100.nip.io:25565`

## mcctl を最新の状態に保つ

`mcctl update` は、CLI とインストール済みのサービス(mcctl-api、mcctl-console、共有ライブラリ)を npm から更新します。

### 更新を確認する

```bash
mcctl update --check   # exits 1 when a CLI update is available
```

### mcctl を更新する

```bash
# 対話式（確認を求められます）
mcctl update

# 自動承認（CI/CD で便利です）
mcctl update --yes

# CLI のみを更新します
mcctl update --cli-only
```

`mcctl update` は、各サーバーのイメージタグを `VERSION` と照合し、サーバーイメージを取得します。さらにターミナルでは、古いイメージを使用している停止中のサーバーを再作成するかどうかを確認します(デフォルトは No)。`mcctl upgrade` は実行しないため、続けて `mcctl upgrade` を実行し、`.env`、`servers/_template`、ルーターを更新してください。詳しい手順は[アップグレード手順書](../advanced/upgrade-runbook.md)を参照してください。

!!! tip "自動更新チェック"
    各コマンドの実行前(`--help` と `--version` を除く)に、mcctl は npm で新しいバージョンを確認します。結果は `~/.mcctl-update-check.json` に 24 時間キャッシュされます。キャッシュが古い場合、コマンドは確認の完了を待機します(最大で約 2 秒)。
    新しいバージョンがある場合は、mcctl が通知を表示します。

update コマンドの詳細なリファレンスは、[mcctl update](../cli/commands.md#mcctl-update) を参照してください。

## 次のステップ

<div class="grid cards" markdown>

-   :material-cog:{ .lg .middle } **サーバーをカスタマイズする**

    ---

    server.properties、プラグイン、Mod を設定します

    [:octicons-arrow-right-24: サーバー設定](../configuration/environment.md)

-   :material-earth:{ .lg .middle } **ワールドを管理する**

    ---

    ワールドをサーバーに割り当てます(1 つのワールドに 1 つのサーバー)

    [:octicons-arrow-right-24: ワールド管理](../cli/commands.md#world-management)

-   :material-backup-restore:{ .lg .middle } **バックアップを設定する**

    ---

    ワールドデータを GitHub に自動バックアップします

    [:octicons-arrow-right-24: バックアップ設定](../advanced/backup.md)

-   :material-network:{ .lg .middle } **高度なネットワーク設定**

    ---

    nip.io、mDNS、カスタムドメインを設定します

    [:octicons-arrow-right-24: ネットワークガイド](../advanced/networking.md)

-   :material-earth:{ .lg .middle } **外部アクセス(playit.gg)**

    ---

    ポート転送なしでフレンドがインターネットから参加できるようにします

    [:octicons-arrow-right-24: 外部アクセスガイド](../advanced/external-access.md)

</div>

## クイックリファレンス

### サーバー管理

| タスク | コマンド |
|------|---------|
| mc-router を起動 | `mcctl router start` |
| mc-router とすべてのサーバーを起動 | `mcctl up` |
| サーバーを作成 | `mcctl create <name> [-t TYPE] [-v VERSION]` |
| サーバー一覧を表示 | `mcctl status` |
| 詳細なステータス | `mcctl status --detail` |
| リアルタイム監視 | `mcctl status --watch` |
| サーバーを起動 | `mcctl start <name>` |
| サーバーを停止 | `mcctl stop <name>` |
| ログを表示 | `mcctl logs <name> [-f]` |
| RCON コンソール | `mcctl console <name>` |
| RCON コマンドを実行 | `mcctl exec <name> <command>` |
| サーバーを削除(事前に確認し、ワールドは保持) | `mcctl delete <name> [--delete-world]` |

### プレイヤー管理

| タスク | コマンド |
|------|---------|
| オペレーターを追加 | `mcctl op <server> add <player>` |
| オペレーターを削除 | `mcctl op <server> remove <player>` |
| オペレーター一覧を表示 | `mcctl op <server> list` |
| ホワイトリストに追加 | `mcctl whitelist <server> add <player>` |
| ホワイトリストを有効化 | `mcctl whitelist <server> on` |
| プレイヤーを BAN | `mcctl ban <server> add <player> [reason]` |
| プレイヤーをキック | `mcctl kick <server> <player> [reason]` |
| オンラインのプレイヤーを表示 | `mcctl player online <server>` |

### 設定

| タスク | コマンド |
|------|---------|
| 設定を表示 | `mcctl config <server>` |
| 設定を変更 | `mcctl config <server> KEY value` |
| チートを有効化 | `mcctl config <server> --cheats` |
| PvP を無効化 | `mcctl config <server> --no-pvp` |

### バックアップ

| タスク | コマンド |
|------|---------|
| サーバー設定をバックアップ | `mcctl server-backup <server>` |
| サーバー設定を復元 | `mcctl server-restore <server>` |
| ワールドを GitHub にバックアップ | `mcctl backup push -m "message"` |
| GitHub から復元 | `mcctl backup restore <commit>` |

### メンテナンス

| タスク | コマンド |
|------|---------|
| 更新を確認 | `mcctl update --check` |
| CLI とサービスを更新 | `mcctl update` |
| CLI のみを更新 | `mcctl update --cli-only` |
| 確認なしで更新 | `mcctl update --yes` |
| 更新後にプラットフォームファイルを同期 | `mcctl upgrade` |

---

## トラブルシューティング

### サーバーが起動しない

1. **ログでエラーを確認します**:
   ```bash
   mcctl logs <server> -n 100
   ```

2. **Java バージョンの互換性を確認します**:
   - Minecraft 26.x と `LATEST` には Java 25 が必要です
   - Minecraft 1.20.5–1.21.x には Java 21 が必要です
   - Minecraft 1.17–1.20.4 には Java 17 が必要です
   - Minecraft 1.16.5 以前には Java 8 が必要です

### サーバーに接続できない

1. **mc-router が実行中か確認します**:
   ```bash
   mcctl status
   # mc-router が "running" と "healthy" と表示されるはずです
   mcctl router start   # if it is not running
   ```

2. **サーバーのホスト名を確認します**:
   ```bash
   mcctl status <server>
   # ホスト名を控えておきます（例：myserver.192.168.1.100.nip.io）
   ```

3. **サーバーが実行中か確認します**:
   ```bash
   mcctl start <server>
   ```

### サーバーがクラッシュする

1. **メモリ割り当てを確認します**:
   ```bash
   mcctl config <server> MEMORY
   # 必要に応じて増やします：mcctl config <server> MEMORY 6G
   ```

2. **Mod の競合を確認します**:
   ```bash
   mcctl logs <server> | grep -i "error\|exception"
   ```

### 権限拒否(Permission Denied)エラー

```bash
# ファイルの所有者を修正します（必要な場合）
sudo chown -R $USER:$USER ~/minecraft-servers/
```

より詳しいトラブルシューティングについては、[itzg/minecraft-server のドキュメント](https://docker-minecraft-server.readthedocs.io/)を参照してください。
