# ネットワークガイド

nip.io、mDNS、mc-router を使用して、Minecraft サーバーのホスト名ベースのルーティングを設定します。

## 概要

プラットフォームは次のホスト名方式をサポートしています。

| 方式 | URL の例 | クライアント側の設定 | 接続可能な範囲 |
|--------|-------------|--------------|----------------|
| **nip.io**（推奨） | `myserver.192.168.1.100.nip.io:25565` | 不要 | 名前に含まれる IP に到達できるネットワーク（LAN、VPN） |
| **mDNS** | `myserver.local:25565` | avahi/Bonjour | LAN のみ |

mc-router はクライアントが送信したホスト名でサーバーを選択するため、`192.168.1.100:25565` のような IP のみの指定ではサーバーに接続できません。インターネットからのアクセスについては、[外部アクセス](external-access.md)を参照してください。

## nip.io マジック DNS

**すべてのユーザーに推奨します。**

nip.io は、IP アドレスを含むホスト名を自動的に解決するマジック DNS サービスです。

```
myserver.192.168.1.100.nip.io → 192.168.1.100
creative.192.168.1.100.nip.io → 192.168.1.100
modded.192.168.1.100.nip.io   → 192.168.1.100
```

### 仕組み

1. クライアントが `myserver.192.168.1.100.nip.io:25565` に接続します
2. DNS クエリが nip.io サービスに送信されます
3. nip.io がホスト名から `192.168.1.100` を抽出します
4. IP アドレスとして `192.168.1.100` を返します
5. クライアントが `192.168.1.100:25565` に接続します
6. mc-router がホスト名 `myserver.192.168.1.100.nip.io` で接続を受け取ります
7. mc-router がホスト名に基づいて適切なサーバーにルーティングします

### 設定

`.env` でホスト IP を設定します。

```bash
# ~/minecraft-servers/.env
HOST_IP=192.168.1.100
```

サーバーを作成すると、mcctl は両方のホスト名をその `mc-router.host` ラベルに設定します。

- `myserver.192.168.1.100.nip.io:25565`（nip.io。`HOST_IPS` のアドレスごとに 1 つ、未設定の場合は `HOST_IP`）
- `myserver.local:25565`（mDNS）

`mcctl status` の HOSTNAME 列に表示されます。

### メリット

- **クライアント設定不要** - すぐに使えます
- **複数のネットワークで動作** - LAN や `HOST_IPS` 内の VPN アドレスなど、名前に含まれる IP に到達できる任意のネットワークから利用できます
- **簡単な設定** - .env で HOST_IP を設定するだけです
- **複数サーバー** - 各サーバーに固有のホスト名が割り当てられます

### 要件

- DNS 解決のためのインターネット接続
- .env で HOST_IP が正しく設定されていること
- mc-router が実行中であること

---

## mDNS（マルチキャスト DNS）

mDNS を使用すると、ローカルネットワークで `.local` ホスト名を利用できます。

### 仕組み

1. avahi-daemon がローカルネットワーク上でホスト名をブロードキャストします
2. mDNS 対応のクライアントがホスト名を検出します
3. /etc/hosts を手動で設定する必要はありません

### サーバー側の設定

#### avahi-daemon のインストール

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

=== "Arch Linux"
    ```bash
    sudo pacman -S avahi nss-mdns
    sudo systemctl enable --now avahi-daemon
    ```

#### ホスト名の登録 {#register-hostnames}

avahi-daemon がインストールされている場合、`mcctl create` は `<name>.local` を登録します。最初のホストアドレス（`HOST_IPS`、未設定の場合は `HOST_IP`。IPv4 のみ）を使用して、`/etc/avahi/hosts` に `<ip> <name>.local` を追記し、sudo で avahi-daemon を再起動します。

- `/etc/avahi/hosts` が存在する場合は sudo パスワードを尋ねられます。スクリプトでは `--sudo-password` を渡すか、`MCCTL_SUDO_PASSWORD` を設定してください。Enter キーを押すと、パスワードなしで sudo を試行します。
- パスワードなしで実行するには、mcctl が実行するコマンドを許可してください。例えば `/etc/sudoers.d/mcctl` で次のように設定します。

    ```
    %docker ALL=(ALL) NOPASSWD: /usr/bin/tee -a /etc/avahi/hosts
    %docker ALL=(ALL) NOPASSWD: /usr/bin/sed -i * /etc/avahi/hosts
    %docker ALL=(ALL) NOPASSWD: /usr/bin/systemctl restart avahi-daemon
    ```

- sudo が失敗してもサーバーは作成され、mcctl は警告を表示します。その場合は行を手動で追加してください（下記参照）。
- `mcctl delete` は同じ方法で `<name>.local` の行を削除します。

手動での登録:

```bash
# エントリーを追加します
echo "192.168.1.100 myserver.local" | sudo tee -a /etc/avahi/hosts

# avahi を再起動します
sudo systemctl restart avahi-daemon
```

### クライアント側の設定

| OS | 必要な設定 |
|----|----------------|
| **Linux** | avahi-daemon をインストール（通常はプリインストール済み） |
| **macOS** | 不要（Bonjour が組み込み済み） |
| **Windows** | Bonjour をインストール（iTunes または Bonjour Print Services） |

#### Windows クライアント

1. [Bonjour Print Services](https://support.apple.com/kb/DL999) をダウンロードします
2. インストールして再起動します
3. `.local` ホスト名が解決されるようになります

#### Linux クライアント

```bash
# Ubuntu/Debian
sudo apt install avahi-daemon libnss-mdns

# nss-mdns が設定されていることを確認します
grep mdns /etc/nsswitch.conf
# 次のように表示されるはずです: hosts: files mdns4_minimal [NOTFOUND=return] dns
```

### mDNS のトラブルシューティング

```bash
# avahi が実行中かどうかを確認します
systemctl status avahi-daemon

# 登録済みのホスト名を一覧表示します
cat /etc/avahi/hosts

# 名前解決をテストします
avahi-resolve -n myserver.local

# ネットワークインターフェースを確認します
avahi-daemon --check
```

---

## mc-router の設定

mc-router はホスト名ベースのルーティングとオートスケーリングを担当します。

!!! info "固定バージョン"
    再現可能なデプロイのため、プラットフォームは `docker-compose.yml` で `itzg/mc-router` を `1.47.1` に固定しています。
    `1.42.0` と比較して、このリリースではイベントベースの Docker ポーリング（オートスケールの反応が高速化）、
    タイムゾーン（`TZ`）のサポート、`--log-level` オプションが追加されています。破壊的変更はなく、
    ここで使用しているラベルベースの `--in-docker` オートスケールのワークフローに設定変更は必要ありません。

    `1.46` 以降、mc-router は非 root ユーザーとして実行されます。compose ファイルは
    `group_add: ["${DOCKER_GID:-999}"]` で Docker ソケットのグループを追加します。`mcctl init`/`mcctl upgrade` が `DOCKER_GID` を検出して `.env` に書き込みます。

### mcctl によるルーター管理

```bash
# ルーターの状態を確認します
mcctl status router

# ルーターを起動します(docker-compose.yml の変更後は再作成も行います)
mcctl router start

# 実行中のコンテナーを再起動します(現在の設定は維持されます)
mcctl router restart

# ルーターを停止します
mcctl router stop
```

### Docker ラベル

各サーバーは、mc-router による検出のために Docker ラベルを使用します。これらは `mcctl create` によって自動的に設定されます。

```yaml
# servers/myserver/docker-compose.yml(自動生成)
services:
  mc-myserver:
    labels:
      mc-router.host: "myserver.local,myserver.192.168.1.100.nip.io"
```

### オートスケーリングの設定

mc-router の設定は `.env` ではなく、`~/minecraft-servers/docker-compose.yml` の `router` サービスにあります。

```yaml
services:
  router:
    environment:
      IN_DOCKER: "true"
      AUTO_SCALE_UP: "true"          # Start servers on connect
      AUTO_SCALE_DOWN: "true"        # Stop idle servers (see note)
      AUTO_SCALE_DOWN_AFTER: "10m"   # Idle time before a server is stopped
      DOCKER_TIMEOUT: "120s"         # Wait time (Go time.Duration: 120s, 2m; bare integers fail)
```

編集後はルーターを再作成してください（`mcctl router restart` では古い設定が維持されます）。

```bash
mcctl router start
```

`mcctl upgrade` はルーターのイメージタグを変更し、不足しているキー（`group_add`、`logging`、`io.mcctl.role` ラベル、PROXY の環境変数エントリ）を追加するだけで、既存の値は変更しないため、編集内容は保持されます。

特定のサーバーでオートスケーリングを無効にするには、`servers/<name>/server.yaml` で `routing.autoScale.up` または `routing.autoScale.down` を `false` に設定し、`mcctl migrate spec <name>` を実行してから、コンテナを再作成します。実行中の場合は `mcctl stop <name> && mcctl start <name>`、停止中の場合は `mcctl start <name>` を実行してください。これらはサーバーの `mc-router.auto-scale-up` / `mc-router.auto-scale-down` ラベルになります。

!!! info "AUTO_SCALE_DOWN"
    オートスケールダウンは、mc-router v1.39.1 以降で完全に有効化され、サポートされています。
    サーバーは、設定されたアイドルタイムアウト（デフォルト: 10 分）の経過後に自動的に停止します。
    以前プレイヤーの切断を引き起こしていた競合状態は修正されています。
    詳細は [mc-router #507](https://github.com/itzg/mc-router/issues/507) を参照してください。

### 複数のホスト名

複数のネットワーク（LAN + VPN）からの接続を許可するには、複数の IP を設定します。

```bash
# ~/minecraft-servers/.env
HOST_IPS=192.168.1.100,100.64.0.5
```

これにより、IP ごとにホスト名が作成されます。
- `myserver.192.168.1.100.nip.io`（LAN）
- `myserver.100.64.0.5.nip.io`（VPN）

!!! tip "HOST_IP と HOST_IPS"
    - `HOST_IP`: 単一の IP アドレス（デフォルト）
    - `HOST_IPS`: カンマ区切りの複数の IP（VPN メッシュ用）

    `HOST_IPS` が設定されている場合は、`HOST_IP` より優先されます。

---

## VPN メッシュネットワーク {#vpn-mesh-networks}

Tailscale や ZeroTier などの VPN メッシュを使用すると、どこからでもサーバーにアクセスできます。

### VPN メッシュを使う理由

| シナリオ | 解決策 |
|----------|----------|
| 友人が別のネットワークにいる | VPN メッシュが仮想 LAN を構築します |
| 自宅サーバーにリモートでアクセスする | ポート転送なしで VPN 経由でアクセスできます |
| 複数の場所から接続する | 複数の IP ですべてのネットワークに対応します |

### Tailscale サイドカー（推奨） {#tailscale-sidecar-recommended}

mcctl は、`mcctl-tailscale` という名前のコンテナ（プラットフォームの `docker-compose.yml` の `tailscale` サービス、イメージ `tailscale/tailscale`、ユーザースペースネットワーキング、`minecraft-net` 上）で Tailscale を実行できます。tailnet 内に公開されるのは、mc-router 経由の Minecraft（ポート `25565`）と HTTPS 経由の Web コンソール（ポート `443`）の 2 つだけです。インターネットには何も公開されません。

**ホスト上の Tailscale には影響しません。** ホストですでに `tailscaled` が実行されている場合も、そのまま維持されます。サイドカーは独自の名前と IP を持つ tailnet の 2 つ目の独立したノードであるため、両方を同時に実行できます。

| | サイドカー（`mcctl tailscale`） | ホスト上の Tailscale |
|---|---|---|
| インストール主体 | mcctl（コンテナ内） | ユーザー（ホスト上） |
| ノード | 2 つ目のノード（デフォルトは `mcctl`） | ホスト自体 |
| コンソール | Tailscale 証明書付きの `https://<name>.<tailnet>.ts.net` | `http://<tailscale-ip>:5000` |
| プレイヤーの実 IP | PROXY プロトコル（mcctl が設定） | mcctl では設定されません |
| 到達範囲 | mc-router（25565）とコンソール（443）のみ | ホストのすべてのポート |

**tailnet の前提条件**（Tailscale 管理コンソール）:

- **MagicDNS** が有効になっていること。
- **HTTPS Certificates** が有効になっていること。
- ノード用の **認証キー** が *タグ付き* キーとして作成されていること（ノードはユーザーではなくタグに属します）。キーは 1 回しか使用されないため、再利用不可のキーで十分です。

!!! note "Certificate Transparency"
    HTTPS 証明書は公開認証局によって発行されるため、`<name>.<tailnet>.ts.net` の完全な名前が公開の Certificate Transparency ログに記録されます。そこに表示されても問題のないノード名を選んでください。

#### CLI からの設定

```bash
mcctl tailscale setup --auth-key tskey-auth-xxxxx --hostname mcctl
```

`--auth-key` を指定しない場合、ノードに保存済みの ID がなければ、`setup` はキーの入力を求めます（マスク表示）。`mcctl init` でも同じ手順が提供されます（`--tailscale-key <key>` または `--no-tailscale`）。`setup` は `docker-compose.yml` に `tailscale` サービスを追加し（事前にバックアップを作成）、`tailscale/config/serve.json` を書き込み、サイドカーを起動してログインを待機した後、次の処理を行います。

- `.env` に `TAILSCALE_CONSOLE_URL` を設定します（例: `https://mcctl.tail1.ts.net`）。
- サイドカーの tailnet IP を `HOST_IPS` に追加します。
- ルーターが新しいホスト名を認識できるよう、サーバーファイルを再生成します。

`mcctl tailscale status` で確認してください。オプションと JSON 出力については [mcctl tailscale](../cli/commands.md#tailscale) を参照してください。

#### Web コンソールからの設定

**Settings → Remote Access (Tailscale)** の管理カードにはサイドカーの状態が表示され、管理者は同じ操作（セットアップ、起動、停止）を実行できます。[リモートアクセス (Tailscale)](../console/web-console.md#remote-access-tailscale) を参照してください。API ルートについては [Tailscale](../api/endpoints.md#tailscale) を参照してください。

#### サインインと認証キー

- `TAILSCALE_AUTH_KEY` が必要なのは初回ログインまでです。その後、ノードの ID は `tailscale/state`（mcctl ルート内、ディレクトリモード `0700`、ファイルの所有者は root）に保存されます。`setup` はキーを `.env` に保存しますが、ノードが起動した後は使用されないため、削除してかまいません。
- `tailscale/state` は **mcctl のバックアップに含まれません**。削除すると、サイドカーは **新しいノード**（独自の tailnet IP を持つ新しいノード）として登録され、新しい認証キーが必要になります。古いノードは Tailscale 管理コンソールで削除してください。
- 対話型ログインリンク（`authUrl`）は、ノードが `NeedsLogin` 状態の間のみ、管理者にのみ通知されます。キーがない場合、サイドカーは約 1 分で待機を終了するため、確実にログインするには新しい認証キーを使用してください。

#### 接続

- **コンソール**: tailnet 内のデバイスから `TAILSCALE_CONSOLE_URL` のアドレス（`https://<name>.<tailnet>.ts.net`）を開きます。コンソールはこのアドレスからのサインインのみを受け付けます。[Web コンソール](../console/web-console.md)を参照してください。
- **Minecraft**: `<server>.<tailnet-ip>.nip.io:25565`（例: `survival.100.64.0.5.nip.io:25565`）。IP はサイドカーの `tailnetIPv4` です。

サーバーコンテナは、作成時のホスト名を保持します。`setup` と `start` は実行中でないサーバーを（起動せずに）再作成しますが、実行中のサーバーは再作成しません。コマンドが対象のサーバーを一覧表示するので、プレイヤーを切断してもよいタイミングで、それぞれに対して `mcctl stop <name> && mcctl start <name>` を実行してください。

!!! note "エンドツーエンドでは未検証"
    ここで説明しているコマンド、ファイル、API の動作はコードと一致しています。リモートの tailnet デバイスからサイドカーを経由してサーバーに至る経路全体は、tailnet のポリシーに依存し、すべての環境で検証されているわけではありません。

### プレイヤーの実 IP アドレス（PROXY プロトコル） {#real-player-ip-addresses-proxy-protocol}

サイドカーの背後では、実際のアドレスを受け取らない限り、mc-router はサイドカーをクライアントとして認識します。PROXY プロトコルを使用すると、サイドカーはプレイヤーの tailnet アドレスを mc-router に渡します。`setup` はデフォルトでこれを有効にします（`--no-proxy-protocol` で無効化）。

- **mc-router は 1 つのアドレスのみを信頼します。** `ROUTER_TRUSTED_PROXIES` は `<sidecar-ip>/32` であり、サブネットではありません。サイドカーは `minecraft-net` サブネットの最後の使用可能なアドレス（`TAILSCALE_IPV4`、デフォルト `172.28.255.254`）を使用します。`minecraft-net` にはサブネットの設定が必要です。設定されていない場合、`setup` は PROXY の受信を有効にせず、警告を表示します。
- **ルーターが先です。** サイドカーは、実行中のルーターが PROXY v2 を受け付けるようになって初めて PROXY v2（`serve.json` の `ProxyProtocol: 2`）を送信します。想定していないルーターに PROXY ヘッダーを送信すると、すべての接続が切断されるためです。それまでは結果に `proxyProtocolPending`（CLI: `waiting for mc-router`）が表示されます。
- **ルーターの再作成。** 稼働中のルーターが `.env` と異なる場合（`routerRecreateNeeded`）、`mcctl tailscale start --recreate-router`（API: `?recreateRouter=true`）でルーターを再作成し、同じ実行内で `serve.json` を切り替えます。接続中のプレイヤーは数秒間切断されます。
- **PROXY サポート以前のインストール。** `docker-compose.yml` のルーターサービスに `RECEIVE_PROXY_PROTOCOL` と `TRUSTED_PROXIES` がない場合は、まず `mcctl upgrade` を実行し（両方がデフォルトで無効の状態で追加されます）、その後 `mcctl tailscale start` を実行してください。

#### サーバーごとの実 IP

mc-router は、PROXY プロトコルを受け付けるサーバーに対してのみプレイヤーのアドレスを Minecraft サーバーに転送します。そのため、サーバー側で設定が必要です。

```bash
mcctl config survival --proxy-protocol on
mcctl config survival --proxy-protocol off
```

Web コンソールでは、サーバーの **Options** タブ（System セクション）に同じ切り替えがあり、API では `PATCH /api/servers/:name/config` で `proxyProtocol` を指定できます。

- 対応タイプ: Paper、Purpur、Folia（mc-router 1.56.0 以降）。
- 停止中のサーバーは起動されずに再作成されます。実行中のサーバーには `mcctl stop <name> && mcctl start <name>` が必要です。通常の再起動では適用されず、PROXY ヘッダーを想定しているサーバーは通常の接続を拒否するため、再起動できるときにのみ切り替えてください。

### ホスト上の Tailscale（代替手段）

ホストのすべてのポートに tailnet からアクセスできるようにしたい場合は、ホストに [Tailscale](https://tailscale.com/) を自分でインストールしてください。Minecraft とコンソールだけなら、上記のサイドカーのほうが簡単です。

#### 1. Tailscale のインストール

=== "Ubuntu/Debian"
    ```bash
    curl -fsSL https://tailscale.com/install.sh | sh
    sudo tailscale up
    ```

=== "Arch Linux"
    ```bash
    sudo pacman -S tailscale
    sudo systemctl enable --now tailscaled
    sudo tailscale up
    ```

#### 2. Tailscale IP の取得

```bash
tailscale ip -4
# Example: 100.64.0.5
```

#### 3. mcctl で複数の IP を設定

```bash
# ~/minecraft-servers/.env
# LAN IP + Tailscale IP
HOST_IPS=192.168.1.100,100.64.0.5
```

#### 4. サーバーの再作成またはラベルの更新

```bash
# 新しいサーバーには IP ごとにホスト名が自動的に割り当てられます
mcctl create myserver

# 既存のサーバー: "Host IP(s)" を選択し、すべてのアドレスを選択して、
# "Update existing servers with new IP hostnames?" に yes と答えます
mcctl init --reconfigure

# mc-router が実行されていることを確認します
mcctl router start

# 実行中の各サーバーを再作成し、コンテナーに新しいホスト名を反映させます
mcctl stop myserver && mcctl start myserver
```

コンテナは作成時のホスト名を保持するため、再起動しても新しいホスト名は適用されません。`mcctl start <name>` は停止中のサーバーを再作成して起動します。再作成して停止したままにするには、`~/minecraft-servers` で `docker compose up --no-start --no-deps mc-<name>` を実行してください。

#### 5. クライアントの接続

友人に Tailscale をインストールしてもらい、ネットワークに招待してから、次の操作を行います。

```
# Add server in Minecraft
myserver.100.64.0.5.nip.io:25565
```

### ZeroTier のセットアップ

[ZeroTier](https://zerotier.com/) も無料の VPN メッシュサービスです。

#### 1. ZeroTier のインストール

```bash
curl -s https://install.zerotier.com | sudo bash
```

#### 2. ネットワークの作成と参加

1. [my.zerotier.com](https://my.zerotier.com/) でネットワークを作成します
2. Network ID をコピーします（例: `8056c2e21c000001`）
3. ネットワークに参加します:
   ```bash
   sudo zerotier-cli join 8056c2e21c000001
   ```

#### 3. ZeroTier IP の確認

```bash
sudo zerotier-cli listnetworks
# or
ip addr show zt*
# Example: 10.147.20.1
```

#### 4. mcctl で複数の IP を設定する

```bash
# ~/minecraft-servers/.env
HOST_IPS=192.168.1.100,10.147.20.1
```

### 複数の VPN を同時に使用する

Tailscale と ZeroTier は同時に使用できます:

```bash
# ~/minecraft-servers/.env
# LAN + Tailscale + ZeroTier
HOST_IPS=192.168.1.100,100.64.0.5,10.147.20.1
```

すべてのネットワークからアクセスできます:
- `myserver.192.168.1.100.nip.io:25565`（LAN）
- `myserver.100.64.0.5.nip.io:25565`（Tailscale）
- `myserver.10.147.20.1.nip.io:25565`（ZeroTier）

### VPN メッシュのトラブルシューティング

```bash
# Tailscale の状態を確認します
tailscale status

# ZeroTier の状態を確認します
sudo zerotier-cli listnetworks

# ホスト名のラベルを確認します
docker inspect mc-myserver | grep mc-router.host

# mc-router のログでホスト名を確認します
mcctl logs router -n 200 | grep myserver
```

!!! warning "VPN IP が変わった場合"
    VPN IP が変わった場合は、`mcctl init --reconfigure` を実行して新しい IP を選択し、既存サーバーの更新を承認してから、手順 4 と同様に各サーバーを再作成してください。最初のアドレスが変わった場合は、`/etc/avahi/hosts` 内の `<name>.local` の行も修正してください。mcctl はこれらの行を書き換えません。

### デバッグモード

`~/minecraft-servers/docker-compose.yml` の `router` サービスの `environment:` に `DEBUG: "true"` を追加します:

```yaml
services:
  router:
    environment:
      DEBUG: "true"
```

次に router を再作成し、ログを追跡します:

```bash
mcctl router start
mcctl logs router -f
```

---

## ネットワーク構成

### Docker ネットワーク

すべての Minecraft コンテナは共有の Docker ネットワーク上で動作します。`mcctl init` はこれをサブネット `172.28.0.0/16` の `minecraft-net` という名前のブリッジネットワークとして作成し、Compose ファイルでは外部ネットワークとして使用します:

```yaml
# docker-compose.yml
networks:
  minecraft-net:
    external: true
    name: ${MINECRAFT_NETWORK:-minecraft-net}
```

`mcctl init` は、このネットワークがまだ存在しない場合、`.env` の `MINECRAFT_SUBNET`（デフォルトは `172.28.0.0/16`）を使って作成します。既存のネットワークのサブネットは変更されません。

### ポートマッピング

ポート 25565 を公開するのは mc-router のみです:

```yaml
services:
  router:
    ports:
      - "25565:25565"            # Public port
      - "127.0.0.1:25580:8080"   # mc-router management API (localhost only)
```

個々の Minecraft サーバーはポートを公開せず、mc-router 経由でアクセスされます。

### コンテナの検出

mc-router は Docker ソケットを使用してコンテナを検出します:

```yaml
volumes:
  - /var/run/docker.sock:/var/run/docker.sock:ro
```

---

## カスタムドメインの設定

本番環境では、独自のドメインを使用してください。

### DNS 設定

サーバーを指す A レコードを追加します:

```
survival.minecraft.example.com  A  192.168.1.100
creative.minecraft.example.com  A  192.168.1.100
```

### サーバー設定

ドメインをサーバーのカスタムホスト名として追加します:

- Web コンソール: サーバー詳細 > **Options** > **Hostnames / Domains** > **Custom Domains** で追加し、**Save** をクリックします
- または、`servers/survival/server.yaml` の `routing.customHostnames` に追加し、`mcctl migrate spec survival` を実行します

mcctl は、追加したドメインと並べて `survival.local` と nip.io のホスト名を `mc-router.host` ラベルに保持します。その後、コンテナを再作成してください（再起動ではホスト名は反映されません）。実行中の場合は `mcctl stop survival && mcctl start survival`、停止中の場合は `mcctl start survival` を実行します。

### HTTPS/TLS

Minecraft は HTTPS ではなく独自のプロトコルを使用します。ゲーム接続に TLS は不要です。

---

## ファイアウォール設定

### 必要なポート

| ポート | プロトコル | 用途 |
|------|----------|---------|
| 25565 | TCP | Minecraft クライアント接続 |
| 5353 | UDP | mDNS（ローカルネットワークのみ） |

### UFW（Ubuntu）

```bash
sudo ufw allow 25565/tcp comment "Minecraft"
sudo ufw allow 5353/udp comment "mDNS"
```

### firewalld（CentOS/RHEL）

```bash
sudo firewall-cmd --permanent --add-port=25565/tcp
sudo firewall-cmd --permanent --add-service=mdns
sudo firewall-cmd --reload
```

---

## トラブルシューティング

### 接続が拒否される

1. mc-router が実行中か確認します:
   ```bash
   mcctl status router
   mcctl router start   # if it is not running
   ```

2. ホスト名が設定されているか確認します:
   ```bash
   mcctl status myserver --detail
   ```

3. DNS の名前解決をテストします:
   ```bash
   nslookup myserver.192.168.1.100.nip.io
   ```

### サーバーが起動しない

1. `docker-compose.yml` の `router` サービスの `DOCKER_TIMEOUT` を確認し、`mcctl router start` で router を再作成します:
   ```yaml
   # ~/minecraft-servers/docker-compose.yml (router environment)
   DOCKER_TIMEOUT: "180s"   # Increase if server takes long to start
   ```

2. サーバーログを確認します:
   ```bash
   mcctl logs myserver
   ```

### mDNS が動作しない

1. サーバーで avahi が実行中か確認します
2. クライアントが mDNS に対応しているか確認します
3. 同じネットワークサブネットにあることを確認します
4. ファイアウォールでポート 5353/udp が許可されているか確認します

## 関連項目

- **[クイックスタート](../getting-started/quickstart.md)** - 基本的なサーバーのセットアップ
- **[環境変数](../configuration/environment.md)** - すべての設定オプション
- **[mc-router ドキュメント](https://github.com/itzg/mc-router)** - mc-router の完全なリファレンス
