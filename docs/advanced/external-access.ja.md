# playit.gg による外部アクセス

[playit.gg](https://playit.gg) のトンネリングを使用すると、ポートフォワーディング、ファイアウォールの変更、固定 IP アドレスなしで、外部のプレイヤーを Minecraft サーバーに参加させることができます。

!!! tip "友人向けのプライベートアクセス: Tailscale"
    招待できる相手がプレイヤーの場合は、[Tailscale サイドカー](networking.md#tailscale-sidecar-recommended) を使うと、公開アドレスなしでプライベートな tailnet 経由でアクセスできます。playit.gg（このページ）は、誰でも使える**公開**アドレス向けです。両方を併用することもできます。

## 概要

デフォルトでは、mcctl で作成したサーバーはローカルネットワーク内（nip.io または mDNS 経由）からのみアクセスできます。**playit.gg** は無料のトンネリングサービスで、サーバーに公開ドメイン名を付与し、インターネット上の誰でも接続できるようにします。

### 仕組み

```
External Players (Internet)
        |
  playit.gg cloud
  (TCP tunnel relay)
        |
  playit-agent container
  (network_mode: host)
        |
  forwards to localhost:25565
        |
  mc-router (:25565)
  reads hostname from Minecraft handshake
        |
   +----+----+
   |         |
 mc-aa    mc-bb
```

1. 外部プレイヤーが playit.gg ドメイン（例: `xx-xx.craft.playit.gg`）に接続します
2. playit.gg クラウドが、ホスト上で動作する playit-agent へ TCP 接続を中継します
3. playit-agent が、mc-router が待ち受けている `localhost:25565` へトラフィックを転送します
4. mc-router が Minecraft のハンドシェイクパケットからホスト名を読み取り、適切なサーバーへルーティングします

### playit.gg が提供する機能

| 機能 | 無料プラン | プレミアム |
|---------|-----------|---------|
| TCP トンネル | 無制限 | 無制限 |
| ドメイン | `xx-xx.craft.playit.gg` | カスタムドメイン対応 |
| 帯域幅 | 無制限 | 無制限 |
| プレイヤー数 | 制限なし | 制限なし |
| リージョン | 自動選択 | 選択可能 |

!!! note "playit.gg と他のトンネリングソリューションの比較"
    playit.gg はゲームサーバーのトンネリング専用に設計されており、Minecraft のプロトコルに必要な raw TCP パススルーに対応しています。汎用の HTTP トンネル（ngrok、Cloudflare Tunnels）は Minecraft では動作しません。

## 前提条件

外部アクセスを設定する前に、以下を確認してください:

- [x] mcctl がインストールされ、プラットフォームが初期化済み（`mcctl init`）
- [x] Minecraft サーバーを 1 つ以上作成済み（`mcctl create`）
- [x] Docker が実行中
- [x] [playit.gg アカウント](https://playit.gg)（無料）

## クイックスタート

6 つのステップで外部アクセスを設定します:

```bash
# 1. playit.gg エージェントを作成し、SECRET_KEY を取得します
#    Visit: https://playit.gg/account/agents/new-docker

# 2. プラットフォームで playit.gg を設定します
mcctl playit setup
# 尋ねられたら SECRET_KEY を入力します

# 3. playit-agent を起動します
mcctl playit start

# 4. playit.gg ダッシュボードで Minecraft Java トンネルを作成します
#    Visit: https://playit.gg/account/tunnels
#    - "Add Tunnel" をクリックします
#    - "Minecraft Java" を選択します
#    - Local Address: localhost:25565
#    - 保存し、割り当てられたドメインを控えておきます(例: xx-xx.craft.playit.gg)

# 5. playit のドメインをサーバーに登録します
mcctl create myserver -t PAPER -v 1.21.1 --playit-domain xx-xx.craft.playit.gg
# または既存のサーバーの場合(その後、停止して起動します):
# mcctl playit domain myserver xx-xx.craft.playit.gg

# 6. ドメインを友人と共有しましょう!
#    友人は xx-xx.craft.playit.gg に接続します
```

## ステップごとのセットアップガイド

### ステップ 1: playit.gg エージェントを作成する

1. [playit.gg](https://playit.gg) にアクセスし、無料アカウントを登録します
2. **Account** > **Agents** > **[New Docker Agent](https://playit.gg/account/agents/new-docker)** に移動します
3. エージェントに名前を付けます（例: "minecraft-host"）
4. ページに表示される **SECRET_KEY** をコピーします

!!! warning "SECRET_KEY を安全に保管してください"
    SECRET_KEY は一度しか表示されません。安全な場所に保存してください。紛失した場合は、新しいエージェントを作成する必要があります。

### ステップ 2: mcctl で playit.gg を設定する

playit.gg は、プラットフォームの初期セットアップ時またはその後に設定できます。

=== "mcctl init 実行時"
    ```bash
    # --playit-key フラグを使用する場合
    mcctl init --playit-key YOUR_SECRET_KEY

    # または対話形式で(入力を求められます)
    mcctl init
    # "Enable playit.gg tunneling?" と尋ねられたら Yes を選択します
    # 尋ねられたら SECRET_KEY を入力します

    # 次に playit-agent サービスを追加します(SECRET_KEY を再度入力します)
    mcctl playit setup
    ```

=== "プラットフォームのセットアップ後"
    ```bash
    # playit のセットアップコマンドを実行します
    mcctl playit setup
    # 尋ねられたら SECRET_KEY を入力します
    ```

=== "playit.gg をスキップ"
    ```bash
    # 初期化時に明示的に無効化します
    mcctl init --no-playit
    ```

`mcctl playit setup` は `PLAYIT_SECRET_KEY` を `.env` ファイルに保存し、`.mcctl.json` に `playitEnabled` を設定して、`mcctl playit start` に必要な `playit` サービス（Compose プロファイル `playit`）を `docker-compose.yml` に追加します。

### ステップ 3: playit-agent を起動する

```bash
mcctl playit start
```

エージェントが実行中であることを確認します:

```bash
mcctl playit status
```

期待される出力:

```
=== playit.gg Agent Status ===

  Agent:      running
  SECRET_KEY: configured ✓

REGISTERED SERVERS

  No servers with playit.gg domains configured

  Dashboard: https://playit.gg/account/tunnels
```

### ステップ 4: Minecraft Java トンネルを作成する

1. [playit.gg ダッシュボード](https://playit.gg/account/tunnels) にアクセスします
2. **Add Tunnel** をクリックします
3. トンネルの種類として **Minecraft Java** を選択します
4. **Local Address** を `localhost:25565` に設定します
5. **Create** をクリックします
6. 割り当てられたドメイン（例: `xx-xx.craft.playit.gg`）を控えておきます

!!! tip "すべてのサーバーに 1 つのトンネル"
    必要な playit.gg トンネルは、`localhost:25565` を指す**1 つ**だけです。mc-router が Minecraft のハンドシェイク内のホスト名に基づいて、適切なサーバーへルーティングします。

    ただし、複数のサーバーに外部プレイヤーがそれぞれ独立してアクセスできるようにするには、サーバーごとに playit.gg トンネルとドメインが必要です。

### ステップ 5: ドメインをサーバーに登録する

=== "新規サーバー"
    ```bash
    # playit のドメインでサーバーを作成します
    mcctl create myserver -t PAPER -v 1.21.1 --playit-domain xx-xx.craft.playit.gg
    ```

=== "既存サーバー"
    `mcctl playit domain` でドメインを登録します。サーバーの `PLAYIT_DOMAIN` が設定され、ドメインが `mc-router.host` ラベルに追加されます:

    ```bash
    mcctl playit domain myserver xx-xx.craft.playit.gg
    ```

    その後、コンテナを再作成します（再起動ではホスト名は反映されません）:

    ```bash
    mcctl stop myserver && mcctl start myserver   # or `mcctl start myserver` if it is stopped
    ```

    引数なしで `mcctl playit domain` を実行するとサーバーを選択してドメインを入力でき、`mcctl playit domain myserver --remove` で削除できます。ラベルに手動で追加したドメインはカスタムホスト名として扱われるため、`mcctl playit status` や Web コンソールでは外部アドレスとして表示されません。

### ステップ 6: 接続と共有

外部プレイヤーは playit.gg ドメインを使ってサーバーに接続できるようになります:

```
Server Address: xx-xx.craft.playit.gg
```

playit.gg は標準の Minecraft ポート（25565）にマッピングされるため、ポート番号は不要です。

LAN のプレイヤーは引き続き元のアドレスを使用できます:

```
LAN: myserver.192.168.1.100.nip.io:25565
External: xx-xx.craft.playit.gg
```

## カスタムドメインの設定（プレミアム）

playit.gg のプレミアムプランまたは所有しているドメインがあれば、サーバーにカスタムドメインを設定できます。

### DNS 設定

DNS レコードには 2 つの方法があります:

=== "A/CNAME レコード"
    ドメインを playit.gg トンネルに直接向けます:

    ```
    # A record (if playit provides an IP)
    minecraft.example.com    A      <playit-tunnel-ip>

    # CNAME record (if playit provides a domain)
    minecraft.example.com    CNAME  xx-xx.craft.playit.gg
    ```

    プレイヤーの接続先: `minecraft.example.com`

=== "SRV レコード"
    SRV レコードを使用して、非標準ポートを指定したりサブドメインを追加したりします:

    ```
    _minecraft._tcp.mc.example.com    SRV    0 5 <port> xx-xx.craft.playit.gg
    ```

    プレイヤーの接続先: `mc.example.com`

    !!! info "SRV レコードのフィールド"
        | フィールド | 値 | 説明 |
        |-------|-------|-------------|
        | Service | `_minecraft` | サービス識別子 |
        | Protocol | `_tcp` | Minecraft は TCP を使用 |
        | Priority | `0` | 値が小さいほど優先 |
        | Weight | `5` | 負荷分散の重み |
        | Port | `<port>` | playit.gg が割り当てたポート |
        | Target | `xx-xx.craft.playit.gg` | playit.gg のトンネルドメイン |

### A/CNAME と SRV の比較

| 項目 | A/CNAME | SRV |
|---------|---------|-----|
| 設定の難易度 | 簡単 | 中程度 |
| カスタムポート | 不可（25565 である必要あり） | 可 |
| サブドメイン対応 | 直接 | サービスレコード経由 |
| クライアント互換性 | すべてのクライアント | ほとんどのクライアント（一部の古いランチャーは SRV 非対応の場合あり） |
| TTL の反映 | 速い | 時間がかかる場合あり |

### mc-router ラベルを更新する

カスタムドメインを設定したら、それをサーバーの playit ドメインとして登録し、コンテナを再作成します:

```bash
mcctl playit domain myserver minecraft.example.com
mcctl stop myserver && mcctl start myserver
```

`xx-xx.craft.playit.gg` ドメインも残したい場合は、代わりにカスタムドメインをカスタムホスト名として追加します。Web コンソール > サーバー > **Options** > **Hostnames / Domains** > **Custom Domains**、または `servers/myserver/server.yaml` の `routing.customHostnames` に追加してから `mcctl migrate spec myserver` を実行します。

## playit-agent の管理

### CLI コマンド

コマンドリファレンス: [`mcctl playit`](../cli/commands.md#mcctl-playit)。

| コマンド | 説明 |
|---------|-------------|
| `mcctl playit start` | playit-agent コンテナを起動します |
| `mcctl playit stop` | playit-agent コンテナを停止します |
| `mcctl playit status` | エージェントの状態と登録済みサーバーを表示します |
| `mcctl playit setup` | SECRET_KEY を設定または再設定し、`playit` サービスを追加します |
| `mcctl playit domain <server> [domain]` | サーバーの playit.gg ドメインを設定します（`--remove` で削除、引数なしの場合は対話式で入力） |

### 状態の確認

```bash
mcctl playit status
```

登録済みサーバーがある場合の出力:

```
=== playit.gg Agent Status ===

  Agent:      running
  SECRET_KEY: configured ✓
  Uptime:     2d 5h 30m

REGISTERED SERVERS

  SERVER              EXTERNAL DOMAIN
  ------              ---------------
  myserver            xx-xx.craft.playit.gg
  creative            yy-yy.craft.playit.gg

  Dashboard: https://playit.gg/account/tunnels
```

### JSON 出力

スクリプトや自動化向け:

```bash
mcctl playit status --json
```

```json
{
  "agentStatus": "running",
  "agentRunning": true,
  "secretKeyConfigured": true,
  "enabled": true,
  "uptime": "2d 5h 30m",
  "servers": [
    {
      "serverName": "myserver",
      "playitDomain": "xx-xx.craft.playit.gg"
    }
  ]
}
```

## Web コンソールでの管理

Management Console をセットアップしている場合は、Web インターフェースから playit.gg を監視・操作できます。

### ダッシュボード

メインダッシュボードには、他のプラットフォーム情報とあわせて playit.gg の状態が表示されます。**PlayitSummaryCard** には以下が表示されます:

- エージェントの実行中/停止中の状態
- playit.gg ドメインが設定されたサーバーの数
- playit.gg ダッシュボードへのクイックリンク

### サーバー詳細ページ

各サーバーの詳細ページには、以下を表示する **ConnectionInfoCard** があります:

- LAN 接続アドレス（nip.io/mDNS）
- 外部接続アドレス（設定されている場合は playit.gg ドメイン）
- 接続状態インジケーター

### ルーティングページ

ルーティングページには、以下を含む **PlayitSection** が表示されます:

- エージェントの状態と稼働時間
- 登録済みのすべてのサーバーとその外部ドメイン
- playit-agent の起動/停止コントロール

### API エンドポイント

Management Console API は、以下の playit.gg エンドポイントを提供します:

| メソッド | エンドポイント | 説明 |
|--------|----------|-------------|
| `GET` | `/api/playit/status` | エージェントの状態とサーバーのドメインを取得します |
| `POST` | `/api/playit/start` | playit-agent を起動します |
| `POST` | `/api/playit/stop` | playit-agent を停止します |

## トラブルシューティング

### エージェントが起動しない

1. **SECRET_KEY が設定されているか確認します**:
   ```bash
   mcctl playit status
   # SECRET_KEY は "configured" と表示されるはずです
   ```

2. **Docker が実行中か確認します**:
   ```bash
   docker ps
   ```

3. **エージェントのログを確認します**:
   ```bash
   docker logs playit-agent
   ```

4. **必要に応じて再設定します**（`mcctl playit start` が `no such service: playit` を報告する場合も同様です）:
   ```bash
   mcctl playit setup   # adds the playit service to docker-compose.yml if it is missing
   ```

### 外部プレイヤーが接続できない

1. **エージェントが実行中か確認します**:
   ```bash
   mcctl playit status
   # エージェントは "running" と表示されるはずです
   ```

2. **playit.gg ダッシュボードにトンネルが存在するか確認します**:
   - [https://playit.gg/account/tunnels](https://playit.gg/account/tunnels) にアクセスします
   - `localhost:25565` を指す Minecraft Java トンネルが存在することを確認します

3. **mc-router.host ラベルに playit ドメインが含まれているか確認します**:
   ```bash
   docker inspect mc-myserver | grep mc-router.host
   # playit.gg のドメインが含まれているはずです
   ```

4. **まずローカル接続をテストします**:
   ```bash
   # LAN 接続は動作するが外部からは接続できない場合、問題はトンネルにあります
   mcctl status myserver
   ```

5. **mc-router のログを確認します**:
   ```bash
   mcctl logs router -n 200 | grep playit
   ```

### 接続タイムアウト

- playit.gg エージェントは、起動後トンネルを確立するまでに数秒かかります
- `mcctl playit start` の後、10～15 秒待ってからテストしてください
- ホストマシンのインターネット接続を確認してください

### ドメインが名前解決できない

- playit.gg ダッシュボードでトンネルが有効になっていることを確認してください
- カスタムドメインの場合は、DNS レコードが反映されているか確認してください:
  ```bash
  nslookup minecraft.example.com
  # or
  dig minecraft.example.com
  ```
- 新しいレコードの DNS 反映には最大 48 時間かかる場合があります

## セキュリティのベストプラクティス

!!! warning "セキュリティに関する注意事項"
    サーバーをインターネットに公開すると、悪用される可能性があります。安全を保つため、以下の対策に従ってください。

### ホワイトリストを有効にする

新しいサーバーは、作成時に有効化しない限り（例: `mcctl create --enable-whitelist`）ホワイトリストが無効のため、有効化するまではドメインを知っている人なら誰でも参加できます。サーバーに参加できるユーザーを制限してください:

```bash
mcctl whitelist myserver on
mcctl whitelist myserver add TrustedPlayer1
mcctl whitelist myserver add TrustedPlayer2
```

### オンラインモードを有効のままにする

オンラインモードでは、Mojang のサーバーを通じてプレイヤーの身元を確認します:

```bash
mcctl config myserver ONLINE_MODE true
```

!!! danger "公開サーバーではオンラインモードを絶対に無効にしないでください"
    オンラインモードを無効にすると（`ONLINE_MODE=false`）、誰でも任意のユーザー名で参加できるようになり、管理者へのなりすましも可能になります。

### デフォルトの RCON パスワードを変更する

`mcctl init` はランダムな RCON パスワードを生成します。2.32.0 より前に作成された環境では `changeme` のままの場合があります。パスワードを置き換えてから、各サーバーのコンテナを再作成してください（[RCON パスワード](index.md#rcon-password) を参照）:

```bash
# In ~/minecraft-servers/.env
RCON_PASSWORD=a-very-secure-random-password
```

### サーバーのアクティビティを監視する

```bash
# オンラインのプレイヤーを確認します
mcctl player online myserver

# サーバーログで不審なアクティビティを確認します
mcctl logs myserver -f

# 監査ログを確認します
mcctl audit list --limit 20
```

### SECRET_KEY を保護する

- playit.gg の SECRET_KEY を公開しないでください
- キーは `~/minecraft-servers/.env` に保存され、このファイルはデフォルトで gitignore の対象です
- 漏洩した場合は、playit.gg のダッシュボードでエージェントを無効化し、新しいエージェントを作成してください

## 制限事項

### 無料プランの制限

| 制限 | 詳細 |
|------------|---------|
| ドメイン名 | 自動割り当て（例: `xx-xx.craft.playit.gg`） |
| リージョン選択 | 自動（最寄りのリージョン） |
| カスタムドメイン | 利用不可 |
| 優先ルーティング | 標準 |

### 技術的な制限

| 制限 | 詳細 |
|------------|---------|
| レイテンシ | リージョンと距離に応じて ~10-50ms 増加します |
| プロトコル | TCP のみ（Minecraft には十分です） |
| Bedrock Edition | この構成では非対応（Java Edition のみ） |
| network_mode | playit-agent は `host` モードを使用します（localhost への転送に必要） |

### 他の方法との比較

| 方法 | ポート開放 | 導入難易度 | レイテンシ | コスト |
|----------|----------------|-----------------|---------|------|
| **playit.gg** | 不要 | 簡単 | 低～中 | 無料 |
| **Tailscale/ZeroTier** | 不要 | 普通 | 低 | 無料（制限あり） |
| **Port Forwarding** | 必要 | 普通 | なし | 無料 |
| **Cloud Hosting** | 不要 | 複雑 | 環境による | 有料 |

!!! tip "playit.gg と VPN メッシュの使い分け"
    - **playit.gg**: ドメインを知っている人なら誰でも接続できるようにしたい、公開または半公開のサーバーに最適です
    - **Tailscale/ZeroTier**: 信頼できる決まった友人グループ向けのプライベートサーバーに最適です（[ネットワークガイド](networking.md#vpn-mesh-networks) を参照）

## Docker 設定リファレンス

`mcctl playit setup` は、Docker Compose プロファイル付きで playit-agent をプラットフォームの `docker-compose.yml` に追加します:

```yaml
services:
  playit:
    image: ghcr.io/playit-cloud/playit-agent:0.16
    container_name: playit-agent
    network_mode: host
    environment:
      - SECRET_KEY=${PLAYIT_SECRET_KEY:?PLAYIT_SECRET_KEY must be set in .env}
    restart: unless-stopped
    profiles:
      - playit
```

主なポイント:

- **`network_mode: host`**: mc-router が待ち受けている `localhost:25565` にエージェントが転送するために必要です
- **`profiles: [playit]`**: エージェントは明示的に有効化した場合にのみ起動します（`mcctl playit start` または `docker compose --profile playit up -d` を使用）
- **`image: ghcr.io/playit-cloud/playit-agent:0.16`**: 安定性のためバージョン 0.16 に固定されています

### 環境変数

| 変数 | 必須 | 説明 |
|----------|----------|-------------|
| `PLAYIT_SECRET_KEY` | はい（有効化する場合） | playit.gg から取得するエージェント認証キー |
| `PLAYIT_DOMAIN` | いいえ | サーバーごとに `servers/<name>/config.env` で設定（`--playit-domain` または `mcctl playit domain` で設定）: サーバーのルーターホスト名に追加される playit.gg ドメイン |

## 関連項目

- **[ネットワークガイド](networking.md)** - nip.io、mDNS、VPN メッシュによる LAN ネットワーク
- **[クイックスタート](../getting-started/quickstart.md)** - 基本的なサーバーのセットアップ
- **[CLI コマンド](../cli/commands.md)** - コマンドリファレンス全体
- **[管理コンソール](../console/index.md)** - Web ベースのサーバー管理
- **[playit.gg ドキュメント](https://playit.gg/docs)** - playit.gg 公式ドキュメント
