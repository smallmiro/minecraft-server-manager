# インストールガイド

このガイドでは、mcctl のインストールと必要な依存関係のセットアップ手順を説明します。Windows 11 では、セットアップ中にゲスト側の依存関係をインストールする [WSL 2 ターミナルプレビュー](windows.md)を使用してください。

## システム要件

| コンポーネント | 最小バージョン | 推奨 | 備考 |
|-----------|-----------------|-------------|-------|
| **Node.js** | >= 18.0.0 | 20 LTS | mcctl CLI に必要 |
| **Docker Engine** | >= 24.0.0 | 最新版 | コンテナランタイム |
| **Docker Compose** | >= 2.20.0 | 最新版 | `include` 機能が必要 |
| **OS** | Linux、macOS、Windows 11 22H2+ | Ubuntu 22.04+ | [WSL 2 による Windows セットアップ（プレビュー）](windows.md) |
| **git** | >= 2.31 | 最新版 | GitHub ワールドバックアップを使う場合のみ |
| **PM2** | >= 6.0.0 | 最新版 | Web コンソールを使う場合のみ: `mcctl console init` には `PATH` 上の `pm2` が必要です（`npm install -g pm2`） |

!!! warning "Docker Compose のバージョン"
    Docker Compose **v2.20.0 以上**が必要です。mcctl が使用する `include` ディレクティブはこのバージョンで導入されました。`docker compose version` でバージョンを確認してください。

    `mcctl init` は Node.js、Docker Engine、Docker Compose をチェックし、いずれかが存在しないか古すぎる場合は停止します。

## 前提条件

mcctl をインストールする前に、以下がインストールされていることを確認してください。

### Docker

Minecraft サーバーの実行には Docker が必要です。Docker Engine をインストールしてください。

=== "Ubuntu/Debian"
    ```bash
    # Docker の公式 GPG キーを追加します
    sudo apt-get update
    sudo apt-get install ca-certificates curl
    sudo install -m 0755 -d /etc/apt/keyrings
    sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    sudo chmod a+r /etc/apt/keyrings/docker.asc

    # リポジトリを追加します
    echo \
      "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
      $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
      sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

    # Docker をインストールします
    sudo apt-get update
    sudo apt-get install docker-ce docker-ce-cli containerd.io docker-compose-plugin

    # ユーザーを docker グループに追加します
    sudo usermod -aG docker $USER
    newgrp docker
    ```

=== "CentOS/RHEL"
    ```bash
    sudo dnf install -y dnf-plugins-core
    sudo dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
    sudo dnf install docker-ce docker-ce-cli containerd.io docker-compose-plugin
    sudo systemctl enable --now docker
    sudo usermod -aG docker $USER
    ```

=== "macOS"
    [Docker Desktop for Mac](https://www.docker.com/products/docker-desktop/) をダウンロードしてインストールしてください。

Docker のインストールを確認します。

```bash
docker --version
# Docker version 24.0.0 以上

docker compose version
# Docker Compose version v2.20.0 以上
```

### Node.js

Node.js 18 以上が必要です。

=== "nvm を使用（推奨）"
    ```bash
    # nvm をインストールします
    curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.0/install.sh | bash
    source ~/.bashrc

    # Node.js 20 LTS をインストールします
    nvm install 20
    nvm use 20
    ```

=== "Ubuntu/Debian"
    ```bash
    curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
    sudo apt-get install -y nodejs
    ```

=== "macOS (Homebrew)"
    ```bash
    brew install node@20
    ```

Node.js のインストールを確認します。

```bash
node --version
# v20.0.0 以上

npm --version
# v10.0.0 以上
```

## mcctl のインストール

### グローバルインストール（推奨）

npm で mcctl をグローバルにインストールします。

```bash
npm install -g @minecraft-docker/mcctl
```

または pnpm を使用します。

```bash
pnpm add -g @minecraft-docker/mcctl
```

`mcctl update` は `npm install -g` で CLI を再インストールするため、pnpm のグローバルインストールは更新されません。npm の使用をおすすめします。

インストールを確認します。

```bash
mcctl --version
# mcctl version 3.0.2 (or newer)
```

### npx を使用（インストール不要）

インストールせずに mcctl を実行することもできます。

```bash
npx @minecraft-docker/mcctl --help
```

## プラットフォームの初期化

mcctl をインストールしたら、プラットフォームを初期化します。

```bash
mcctl init
```

これにより、`~/minecraft-servers/` にプラットフォームのディレクトリ構成が作成されます。

```text
~/minecraft-servers/
├── docker-compose.yml     # Main orchestration (mc-router, server includes)
├── .env                   # Platform settings (HOST_IP, RCON_PASSWORD, ...)
├── .mcctl.json            # mcctl settings (template version, playit, install ID)
├── .gitignore             # Keeps .env, servers, worlds and backups out of git
├── servers/               # Server configurations
│   ├── compose.yml        # Server include list
│   ├── global.env         # .env keys passed to every server
│   └── _template/         # Server template
├── worlds/                # Shared world storage
├── shared/
│   ├── plugins/           # Mounted read-only into every server (/plugins)
│   └── mods/              # Created, but not mounted by the server template
└── backups/               # Backup storage
```

`mcctl init` では、nip.io ホスト名に使用するホストの IP アドレスと、playit.gg を有効にするかどうかも尋ねられ、Docker ネットワーク `minecraft-net` が作成されます。

!!! tip "カスタムデータディレクトリ"
    `--root` で任意の場所を指定できます。
    ```bash
    mcctl --root /path/to/data init
    ```

    以降のすべてのコマンドにも `--root` を渡すか、`MCCTL_ROOT` を設定してください（例: シェルプロファイルに `export MCCTL_ROOT=/path/to/data` を記述）。指定しない場合、mcctl は `~/minecraft-servers` を使用します。

## mc-router の起動

`mcctl init` は、ポート 25565 で接続を受け付けるルーターである mc-router を起動しません。一度だけ起動してください。

```bash
mcctl router start
```

mc-router には `restart: unless-stopped` が設定されているため、停止する（`mcctl router stop`）まで、再起動後も Docker が自動的に起動します。サーバーの作成や起動では、そのサーバーのみが起動します。`mcctl up` は mc-router とすべてのサーバーを起動します。

## オプション: mDNS のセットアップ

`.local` ホスト名によるローカルネットワーク検出を使うには、avahi-daemon をインストールします。

=== "Ubuntu/Debian"
    ```bash
    sudo apt install avahi-daemon
    sudo systemctl enable --now avahi-daemon
    ```

=== "CentOS/RHEL"
    ```bash
    sudo dnf install avahi
    sudo systemctl enable --now avahi-daemon
    ```

=== "macOS"
    macOS には Bonjour が標準で組み込まれているため、追加のインストールは不要です。

!!! note "`.local` 名には sudo が必要"
    `mcctl create` は sudo を使って `/etc/avahi/hosts` に `<server>.local` を登録します。このファイルが存在する場合は sudo パスワードを尋ねられます（または `--sudo-password` / `MCCTL_SUDO_PASSWORD` で指定できます）。Enter キーを押すと、パスワードなしで sudo を試みます（sudoers の `NOPASSWD`）。[ホスト名の登録](../advanced/networking.md#register-hostnames)をご覧ください。

!!! note "nip.io を推奨"
    nip.io マジック DNS はクライアント側の設定なしで動作するため、mDNS よりも推奨します。
    詳しくは[ネットワークガイド](../advanced/networking.md)をご覧ください。

## 設定

環境ファイルを編集して設定をカスタマイズします。

```bash
nano ~/minecraft-servers/.env
```

主な設定:

```bash
# サーバーの IP アドレス（nip.io に必須）
HOST_IP=192.168.1.100

# 複数の IP を持つ VPN メッシュの場合（Tailscale/ZeroTier）
# HOST_IPS=192.168.1.100,100.64.0.5

# Timezone
TZ=Asia/Seoul

# RCON パスワード（`mcctl init` でランダムに生成されます。変更後はコンテナーを再作成してください）
RCON_PASSWORD=<random, generated by mcctl init>
```

## インストールの確認

`mcctl router start` の後、status コマンドを実行してすべてが正常に動作していることを確認します。

```bash
mcctl status
```

期待される出力（サーバー未作成の状態）:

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
  No Minecraft servers configured
```

avahi-daemon がない場合、その行には `not installed` と表示されます。

## トラブルシューティング

### Docker の Permission Denied

権限エラーが発生した場合:

```bash
# ユーザーを docker グループに追加します
sudo usermod -aG docker $USER

# グループの変更を反映します
newgrp docker
```

### ポート 25565 がすでに使用されている

ポート 25565 を別のプロセスが使用していないか確認します。

```bash
sudo lsof -i :25565
```

競合しているサービスを停止するか、docker-compose.yml でポートを変更してください。

### mcctl コマンドが見つからない

npm のグローバル bin が PATH に含まれていることを確認してください。

```bash
# npm の場合
export PATH="$PATH:$(npm config get prefix)/bin"

# 永続化するため ~/.bashrc に追加します
echo 'export PATH="$PATH:$(npm config get prefix)/bin"' >> ~/.bashrc
```

## 次のステップ

- **[クイックスタート](quickstart.md)** - 最初の Minecraft サーバーを作成します
- **[CLI コマンド](../cli/commands.md)** - 利用可能なすべてのコマンドを確認します
- **[設定](../configuration/index.md)** - サーバー設定をカスタマイズします
