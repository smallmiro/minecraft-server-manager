# コマンドリファレンス

すべての mcctl コマンドの完全なリファレンスです。

## ランタイムの機能

デフォルトは Docker Compose です。クラスタの場合は、`MCCTL_RUNTIME=kubernetes`、`MCCTL_API_URL`（HTTPS またはループバックの HTTP）、および非公開のソースから取得した `MCCTL_API_KEY` を設定します。`mcctl capabilities` は認証済みの API に問い合わせます。設定した Tailscale と playit のルートは、プレイヤーのデバイスからテストしてください。

```bash
mcctl capabilities --json
mcctl create alpine --type VANILLA --version 1.21.1 --no-start
mcctl hostnames alpine set alpine.example.org
mcctl config alpine MOTD "Alpine"
mcctl start alpine
mcctl list --detail
mcctl status alpine --detail
mcctl logs alpine -n 40
mcctl exec alpine list
mcctl restart alpine
mcctl stop alpine
mcctl delete alpine --yes
```

RCON を使う前に、サーバーが実行中になるまで待ってください。ログを追跡するには `mcctl logs alpine -f` を使用します。設定の変更は再起動時に反映されます。サーバーを削除してもワールドの PVC は保持されます。

コンソールの BFF は内部 API のオリジンを使用します。ユーザーはコンソールで管理し、マウントとエージェントの設定はクラスタツールで確認してください。ホストのサービス管理、avahi、sudo、ローカルファイルの編集、ホストファイルによるプレイヤー管理、ホストのワールド統計は Kubernetes では利用できません。無効化された API 操作は `UnsupportedCapability` とともに HTTP 501 を返します。ワールド、バックアップ、マップの操作を開始する前に、サポート状況を確認してください。

## プラットフォームコマンド

### mcctl init

プラットフォームのディレクトリ構造を初期化します。

```bash
mcctl init [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--root <path>` | カスタムデータディレクトリ |
| `--skip-validation` | 前提条件のチェック（Node.js、Docker、Docker Compose、avahi）をスキップします |
| `--skip-docker` | Docker ネットワーク（`MINECRAFT_NETWORK`、デフォルトは `minecraft-net`）を作成しません |
| `--reconfigure` | ホストの IP アドレス、タイムゾーン、RCON パスワードなど、初期化済みプラットフォームの設定を変更します |
| `--host-ip <ip>[,<ip>...]` | ルーティング用のホスト IPv4 アドレス。最初のアドレスを `HOST_IP` に書き込み、複数ある場合はその一覧を `HOST_IPS` に書き込みます |
| `--no-telemetry` | `.mcctl.json` に `"telemetry": false` を書き込み、コンソールの利用状況分析を無効にします |
| `--playit-key <key>` | この `PLAYIT_SECRET_KEY` で playit.gg を有効にします（確認なし） |
| `--no-playit` | playit.gg を有効にしません（確認なし） |
| `--tailscale-key <key>` | この認証キーで Tailscale サイドカーをセットアップします（確認なし） |
| `--no-tailscale` | Tailscale のステップをスキップします（確認なし） |
| `--upgrade` | 代わりに [`mcctl upgrade`](#mcctl-upgrade) を実行します |

**例**:

```bash
# デフォルトの場所（~/minecraft-servers）で初期化します
mcctl init

# 任意の場所で初期化します
mcctl --root /opt/minecraft init

# 無人での初期化
mcctl init --host-ip 192.168.0.10 --no-playit --no-telemetry
```

**作成されるもの**:

```text
~/minecraft-servers/
├── docker-compose.yml
├── .env
├── .gitignore
├── .mcctl.json
├── servers/
│   ├── compose.yml
│   ├── global.env
│   └── _template/
├── worlds/
├── shared/
│   ├── plugins/
│   └── mods/
└── backups/
```

`mcctl init` は、使用するホストの IP アドレス（`.env` の `HOST_IP`、`HOST_IPS`）と、playit.gg を有効にするかどうかを尋ねます。ランダムな 24 文字の `RCON_PASSWORD` を `.env` に書き込みます。ネットワークがまだ存在しない場合は、`.env` の `MINECRAFT_NETWORK`（デフォルトは `minecraft-net`）という名前の Docker ネットワークを、サブネット `MINECRAFT_SUBNET`（デフォルトは `172.28.0.0/16`）で作成します。`--skip-docker` を指定するとこの処理はスキップされます。すでに初期化済みのプラットフォームでは何も変更せず、`mcctl init --reconfigure` を案内します。

---

### mcctl up

すべてのインフラストラクチャ（mc-router とすべての Minecraft サーバー）を起動します。

```bash
mcctl up
```

**例**:

```bash
mcctl up
```

`docker compose up -d` と同等です。

---

### mcctl down

すべてのインフラストラクチャ（mc-router とすべての Minecraft サーバー）を停止します。

```bash
mcctl down
```

**例**:

```bash
mcctl down
```

mcctl が管理する実行中のコンテナーを 1 つずつ停止し、その後 `docker compose down` を実行して Compose プロジェクトのコンテナーを削除します。ラベル `io.mcctl.server` または `io.mcctl.role` を持つコンテナーが mcctl の管理対象です（ラベル導入以前のサーバーは、Compose プロジェクトと名前の接頭辞 `mc-` によって検出されます）。そのため、名前に `mc-` を含むだけの無関係なコンテナーには影響しません。ネットワーク（`MINECRAFT_NETWORK`、デフォルトは `minecraft-net`）は `external` として宣言されているため、保持されます。

コンテナーの一覧を読み取れない場合、またはいずれかのコンテナーの停止や `docker compose down` が失敗した場合、コマンドは 0 以外のコードで終了し、監査ログに失敗が記録されます。`mcctl start --all` と `mcctl stop --all` も同様に動作します。

---

### mcctl router

mc-router を Minecraft サーバーとは独立して管理します。

```bash
mcctl router <action>
```

**アクション**:

| アクション | 説明 |
|--------|-------------|
| `start` | mc-router のみを起動します |
| `stop` | mc-router のみを停止します |
| `restart` | mc-router を再起動します |

**例**:

```bash
# mc-router を起動します
mcctl router start

# mc-router を停止します
mcctl router stop

# mc-router を再起動します（コンテナは現在の設定を維持します）
mcctl router restart
```

mc-router は、すべての Minecraft サーバーに対するホスト名ベースのルーティングを処理します。クライアントがいずれかのサーバーに接続するには、mc-router が実行中である必要があります。

**設定**:

オートスケールの設定は、`<root>/docker-compose.yml` 内の `router` サービスの `environment:` にあります。

```yaml
  router:
    environment:
      AUTO_SCALE_UP: "true"            # Start a stopped server when a player connects
      AUTO_SCALE_DOWN: "true"          # Stop idle servers
      AUTO_SCALE_DOWN_AFTER: "10m"     # Idle timeout (1m, 5m, 10m, 30m, 1h)
      DOCKER_TIMEOUT: "120s"           # Container start timeout (Go time.Duration: 120s, 2m)
      AUTO_SCALE_ASLEEP_MOTD: "§e§lServer is sleeping§r\n§7Connect to wake up!"   # MOTD of a stopped server
```

変更を反映するには `mcctl router start` を実行します（`docker compose up -d router` によりコンテナが再作成されます）。`mcctl router restart` では古い値のままです。`mcctl upgrade` はルーターのイメージタグの変更と不足しているキー（`group_add`、`logging`、`io.mcctl.role` ラベル、PROXY 環境変数のエントリ）の追加のみを行い、既存の値は変更しないため、これらの編集はアップグレード後も維持されます。

---

### mcctl status

さまざまな表示オプションで、すべてのサーバーのステータスを表示します。

```bash
mcctl status [options]
mcctl status <server>
mcctl status router
```

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--detail` | `-d` | 詳細情報（メモリ、CPU、プレイヤー、稼働時間）を表示します |
| `--watch` | `-W` | リアルタイム監視モード |
| `--interval <sec>` | | 監視の更新間隔（デフォルト: 5） |
| `--json` | | JSON 形式で出力します |

**例**:

=== "基本ステータス"
    ```bash
    mcctl status
    ```

    **出力**:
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
    survival             running      healthy    survival.local,survival.192.168.1.100.nip.io
    ```

=== "詳細ステータス"
    ```bash
    mcctl status --detail
    ```

    **出力**:
    ```
    === Detailed Server Status ===

    INFRASTRUCTURE

      mc-router
        Status:    running (healthy)
        Port:      25565
        Mode:      --in-docker (auto-discovery)
        Uptime:    1d 1h 27m
        Routes:    2 configured
          - survival.local → mc-survival:25565
          - survival.192.168.1.100.nip.io → mc-survival:25565

      avahi-daemon
        Status:    running
        Type:      system

    MINECRAFT SERVERS

      survival
        Container: mc-survival
        Status:    running (healthy)
        Hostname:  survival.local,survival.192.168.1.100.nip.io
        Type:      PAPER
        Version:   1.21.1
        Memory:    4G
        Uptime:    1d 1h 16m
        Resources: 3.1 GB / 8.0 GB (38.8%) | CPU: 15.2%
        Players:   2/20 - Steve, Alex
    ```

=== "JSON 出力"
    ```bash
    mcctl status --json
    ```

    **出力**:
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
          "name": "survival",
          "container": "mc-survival",
          "status": "running",
          "health": "healthy",
          "hostname": "survival.local,survival.192.168.1.100.nip.io"
        }
      ]
    }
    ```

=== "単一サーバー"
    ```bash
    mcctl status survival
    ```

    **出力**:
    ```
    === Server: survival ===

      survival
        Container: mc-survival
        Status:    running (healthy)
        Hostname:  survival.local,survival.192.168.1.100.nip.io
        Type:      PAPER
        Version:   1.21.1
        Memory:    4G
        Uptime:    1d 1h 16m
        Resources: 3.1 GB / 8.0 GB (38.8%) | CPU: 18.2%
        Players:   2/20 - Steve, Alex
    ```

=== "ルーターのステータス"
    ```bash
    mcctl status router
    ```

    **出力**:
    ```
    === mc-router Status ===

      Status:    running (healthy)
      Port:      25565
      Mode:      --in-docker (auto-discovery)
      Uptime:    1d 1h 27m

    ROUTING TABLE

      HOSTNAME                                 TARGET                    STATUS
      --------                                 ------                    ------
      survival.local                           mc-survival:25565         running
      survival.192.168.1.100.nip.io            mc-survival:25565         running
    ```

=== "リアルタイム監視"
    ```bash
    # デフォルトの 5 秒間隔で更新
    mcctl status --watch

    # 2 秒間隔で更新するカスタム設定
    mcctl status --watch --interval 2
    ```

!!! warning "移行が必要なワールド"
    概要の表示後、`mcctl status` は、ワールドがまだサーバーディレクトリ内にあるサーバーごとに、stderr に警告を出力します（そのため `--json` の出力は汚れません）。

    ```text
    [WARN] Server 'survival' keeps its world in servers/survival/data/world: needs migration (mcctl migrate worlds --server survival)
    ```

    `servers/<name>/data/<LEVEL> was left behind by an earlier migration of '<name>': needs migration (...)` は、以前の `mcctl migrate worlds` の実行でコピーが残されたことを意味します。`mcctl world list` も同じ警告を出力します。[サーバーからワールドを移動する](#moving-a-world-out-of-a-server)を参照してください。
---

### mcctl update

> アップグレード後の検証を含む、リリースアップグレードの完全な手順: [アップグレード Runbook](../advanced/upgrade-runbook.md)。

更新を確認し、mcctl CLI とサービスを最新バージョンに更新します。

```bash
mcctl update [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--cli-only` | mcctl CLI バイナリのみを更新します（完全な更新は行いません） |
| `--check` | CLI とインストール済みサービスの利用可能な更新を表示します。何もインストールしません |
| `--yes` | 更新前に確認せず、停止中のサーバーも再作成しません（下記の **停止中のサーバー** を参照） |
| `--all` | 非推奨のエイリアス — デフォルトと同じです（後方互換性のために維持） |

デフォルトでは、`mcctl update` は CLI、インストール済みサービス（mcctl-api、mcctl-console、`shared`）、およびサーバーイメージを更新します。`--cli-only` は CLI バイナリのみを更新します。

サーバーのイメージタグは、その `VERSION` に従います（例: 1.21.1 なら `java21`）。`server.yaml` 内の `itzg/minecraft-server:2026.10.0-java21` のようなリリースタグやダイジェスト（`java21@sha256:…`）は固定（ピン留め）として扱われ保持されるため、上流で不具合が未解決の間も、サーバーを実績のあるイメージに留めておけます。固定された Java が `VERSION` に必要なものより古い場合、`mcctl update` は警告を出しますが、そのまま保持します。修正がリリースされたら、タグをその `VERSION` に対応するものに戻してください。

**例**:

=== "更新の確認"
    ```bash
    mcctl update --check
    ```

    **出力（更新あり）**:
    ```
    mcctl Version Info

      Installed: 3.0.1
      Latest:    3.0.2

      Update available: 3.0.1 → 3.0.2
    ```

    **出力（最新）**:
    ```
    mcctl Version Info

      Installed: 3.0.2
      Latest:    3.0.2

      You are using the latest version.
    ```

    `--cli-only` を指定しない場合は、その後にサービスが一覧表示されます（例: `Update available` または `Up to date`）。

=== "CLI のみ更新"
    ```bash
    mcctl update --cli-only
    ```

    バージョン情報の後、（`--yes` を指定しない限り）`Update mcctl to 3.0.2?` と尋ね、次を出力します。

    ```
    ✓ mcctl updated successfully!
    ```

=== "すべて更新（デフォルト）"
    ```bash
    mcctl update
    ```

    **出力（CLI の更新後）**:
    ```
    Updating services...

      mcctl-api        3.0.1 → 3.0.2  ✓ Updated & restarted
      mcctl-console    3.0.1 → 3.0.2  ✓ Updated & restarted

    Checking server image compatibility...
      ✓ survival: java21 (VERSION=1.21.1 - compatible)

    Updating Docker images...

      ✓ itzg/minecraft-server:java21

    Applying new images to stopped servers...
      ✓ survival: up to date

      Completed in 41.8s
    ```

=== "自動確認（CI/CD）"
    ```bash
    mcctl update --yes
    ```

**動作の詳細**:

- **各コマンド実行前の更新チェック**: `--help` と `--version` を除くすべてのコマンドの実行前に、mcctl は npm で新しい CLI バージョンを確認し、ある場合は通知を表示します。結果は `~/.mcctl-update-check.json` に 24 時間キャッシュされます。有効なキャッシュがない場合、コマンドは npm を最大 2 秒間待機します。
- **`--check` の終了コード**: 新しい CLI バージョンが利用可能な場合、または npm に接続できない場合は終了コード `1`、CLI が最新の場合は `0` です。サービスの更新は終了コードに影響しません。スクリプトで便利です。
- **デフォルト（完全な更新）**: CLI の更新後（CLI がすでに最新の場合も含む）:
    - `mcctl-api` と `mcctl-console`: 最新バージョンをインストールし、PM2 サービスを再起動します
    - `shared` ライブラリ: 最新バージョンをインストールします（再起動は不要）
    - 各サーバーのイメージタグを、`server.yaml` を通じてその `VERSION` に推奨されるタグに設定し（固定されたタグは保持されます。上記参照）、その後サーバーの Docker イメージをプルします
- **停止中のサーバー**: mc-router のオートスケールは既存のコンテナーを起動するため、停止中のサーバーはコンテナーが再作成されるまで古いイメージを使い続けます。プル後、`mcctl update` は、プルしたイメージを使用していない停止中（`exited` または `created`）のサーバーを一覧表示します。すでにそのイメージを使用しているサーバーは `up to date` と表示されます。ターミナルでは `Recreate the stopped servers now so they use the new image?` と尋ねます（デフォルトは No）。Yes を選ぶと、各サーバーに対して `docker compose up --no-start --no-deps mc-<server>` を実行し、ロールバック用のコマンド（`docker tag <old image ID> <image> && docker compose up --no-start --no-deps mc-<server>`）を出力します。`--yes` を指定した場合やターミナルがない場合は何も再作成せず、各サーバーの `docker compose up --no-start --no-deps` コマンドを出力します。実行中のサーバーは、`mcctl stop <server> && mcctl start <server>` を実行するまで現在のイメージを使い続けます。
- **`--cli-only` フラグ**: mcctl CLI バイナリのみを更新し、サービスとイメージはスキップします。

!!! tip "--check を使ったスクリプト"
    スクリプトで `--check` を使用すると、条件に応じて更新を実行できます。

    ```bash
    if ! mcctl update --check > /dev/null 2>&1; then
      mcctl update --yes
    fi
    ```

!!! note "update と upgrade の違い"
    `mcctl update` は CLI とサービスの **パッケージ** を npm から更新します。
    `mcctl upgrade` はプラットフォームの **設定ファイル** とテンプレートを新しいバージョンに移行します。

### mcctl upgrade

> アップグレード後の検証を含む、リリースアップグレードの完全な手順: [アップグレード Runbook](../advanced/upgrade-runbook.md)。

プラットフォームの設定ファイルを、インストール済みの mcctl バージョンに移行します。

```bash
mcctl upgrade [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--dry-run` | ファイルを変更せずに変更内容をプレビューします |
| `--non-interactive` | 確認なしで適用します |
| `--root <path>` | カスタムデータディレクトリ |

**実行内容**:

1. 同梱の `.env.example` から新しい変数を `.env` に追記します（既存の値は変更されません）。ターミナルでは新しい変数ごとに値を尋ねます（Enter でデフォルトを維持）。`--non-interactive` ではデフォルト値を書き込みます
2. Docker ソケットのグループ ID を検出し、`DOCKER_GID` を `.env` に書き込みます（非 root の mc-router 1.46+ で必要）
3. ルートの `docker-compose.yml` 内の `router` サービスにパッチを適用します（下記参照）
4. `servers/_template/` のファイルを更新し、`.mcctl.json` に `templateVersion` を記録します
5. `servers/global.env` がない場合は作成し、各サーバーの `docker-compose.yml` がプラットフォームの `.env` ではなくこのファイルを参照するようにします。これにより、プラットフォームのシークレットがサーバーに渡らなくなります。既存のコンテナーは再作成されるまで古い環境を使い続けます。一覧表示された各サーバーに対して `mcctl stop <server> && mcctl start <server>` を実行してください
6. `BETTER_AUTH_SECRET` と `BETTER_AUTH_BASE_URL` を `ecosystem.config.cjs` から `.env` に移動します（バックアップ: `ecosystem.config.cjs.bak-<timestamp>`）。`mcctl console service restart --console` で反映してください
7. まだ `server.yaml` がないサーバーを一覧表示しますが、何も書き込みません。これらは次回の変更時、または [`mcctl migrate spec`](#mcctl-migrate-spec) でインポートされます
8. `.mcctl.json` に `installId` がない場合は追加します（既存の値は保持されます）
9. （v3.0.0+）`<root>/scripts` が存在する場合は、そのパス、v3.0.0 以降は使用されておらず自分で編集したファイルが含まれている可能性がある旨の警告、および [スクリプトと mcctl の対応表](../advanced/upgrade-runbook.md#v300-scripts) へのリンクを表示します。ターミナルでは `Remove <path>?` と尋ね（デフォルトは `N`）、`y` の場合にのみ削除します。`--non-interactive` を指定した場合やターミナルがない場合は、ヒント（`rm -r <path>`）を表示し、何も削除しません。`--dry-run` では `Would ask before removing <path>.` のみを表示します。シンボリックリンクはリンク先をたどらず、リンク自体を削除します。この確認をスキップするオプションはありません。

10. 各サーバーの `docker-compose.yml` に不足しているキーを追加します: `stop_grace_period: 90s`、`logging` ブロック（`json-file`、`max-size: "50m"`、`max-file: "5"`）、およびラベル `io.mcctl.server: "<name>"` と `io.mcctl.role: "server"`。変更された各ファイルは、サーバーディレクトリ内に `docker-compose.yml.bak-<timestamp>` としてバックアップされます。`--dry-run` ではサーバーの一覧表示のみを行います。安全に編集できないファイル（例: リスト形式の `labels:`）は変更せず、`servers/_template/docker-compose.yml` からコピーすべきキーを表示します
11. `mem_limit` は追加しません。Mod 導入サーバーが実際に使用する量より低い制限を設定すると、保存中に強制終了されるためです。制限が設定されていないサーバーを一覧表示します。今すぐルールを適用するには `mcctl migrate spec <name>` を実行し、サーバーを再作成してください（[コンテナーのメモリ制限](../configuration/server-yaml.md#container-memory-limit)を参照）
12. [AI エージェント用ファイル](../advanced/ai-remote-management.md#on-the-host)（`AGENTS.md`、スキル、サブエージェント、MCP 設定）を作成または更新します。自分で書いた内容と設定は保持されます。`--agent-files-only` はこの手順のみ実行します

!!! warning "既存のコンテナーは古い設定を維持します"
    コンテナーは、作成時の停止タイムアウト、ログ設定、ラベルを保持します。再作成するまでは、Docker の 10 秒の停止タイムアウトと古いログ設定が使用されます。サーバーがアイドル状態のときに、アップグレードで表示されたコマンド `docker stop -t 90 mc-<name> && mcctl start <name>` を実行してください。ラベルのないサーバーも、Compose プロジェクトを通じて検出されます。サーバーの `STOP_DURATION`（または `STOP_SERVER_ANNOUNCE_DELAY`）を 90 秒より大きくしている場合は、その `stop_grace_period` も引き上げてください。

**docker-compose.yml の router パッチ**: `router` サービスの `image` タグと `group_add` エントリを同梱テンプレートに合わせ、`router` と `playit` サービスに `logging` ブロックがない場合は追加します。また、`router` サービスに `labels:` がない場合は `io.mcctl.role: "router"` ラベルを追加し（Tailscale サイドカーはこのラベルで mc-router を検出します）、`RECEIVE_PROXY_PROTOCOL` と `TRUSTED_PROXIES` の環境変数エントリがない場合は追加します（デフォルトはオフ）。イメージタグを除き、既存の値は変更されません。その他のサービス、ポート、コメント、改行コードは保持されます。

- 行単位の差分が表示され、確認を求められます（`--non-interactive` では確認なしで適用し、`--dry-run` では差分の表示のみを行います）
- 元のファイルは `docker-compose.yml.bak-<timestamp>` としてバックアップされ、書き込みに失敗した場合は復元されます
- パッチの適用に成功すると、`docker compose up -d router` で mc-router が再作成されます（実行中のサーバーには影響しません）。playit-agent には、再作成時にログ設定が適用されます: `mcctl playit stop && mcctl playit start`
- ファイルに自動でパッチを適用できない場合は、手動で追加すべき行が警告として表示されます
- Compose の更新が失敗した場合でも残りのステップは実行され、コマンドはコード `1` で終了します

```bash
mcctl upgrade --dry-run
mcctl upgrade
mcctl upgrade --non-interactive
```

---

## サーバーコマンド

### mcctl create

新しい Minecraft サーバーを作成します。

```bash
mcctl create [name] [options]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `name` | サーバー名（省略可。指定しない場合は入力を求められます） |

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--type` | `-t` | サーバーの種類（デフォルトは `PAPER`）: PAPER、VANILLA、FORGE、NEOFORGE、FABRIC、SPIGOT、BUKKIT、PURPUR、QUILT、LEAF、FOLIA、PUFFERFISH、MODRINTH、AUTO_CURSEFORGE |
| `--version` | `-v` | Minecraft のバージョン: `-v 1.21.1`、`--version 1.21.1` または `--version=1.21.1`（デフォルトは `LATEST`。Modpack の種類では Modpack のバージョンを使用します） |
| `--seed` | `-s` | ワールド生成用のシード値。負のシード値も使用できます（`-s -123`）。`--seed=<value>` は任意の値を受け付けます |
| `--world-url` | `-u` | ZIP の URL からワールドをダウンロードします |
| `--world` | `-w` | worlds/ ディレクトリ内の既存のワールドを使用します |
| `--modpack <slug>` | | Modpack のスラッグ。`-t MODRINTH` または `-t AUTO_CURSEFORGE` では必須です |
| `--modpack-version <version>` | | Modpack のバージョン（デフォルト: 最新） |
| `--mod-loader <loader>` | | Modpack の Mod ローダー。例: `fabric`、`forge`、`neoforge`、`quilt`（省略すると Modpack から検出します） |
| `--exclude-files <list>` | | Modpack から除外するファイル（カンマ区切り）。例: クライアント専用 Mod |
| `--no-start` | | 起動せずに作成します |
| `--whitelist` | | ホワイトリストを有効にし、初期プレイヤーを追加します（カンマ区切り。例: `Steve,Alex`） |
| `--enable-whitelist` | | 初期プレイヤーなしでホワイトリストを有効にします |
| `--no-whitelist` | | ホワイトリストを無効にします（デフォルト。上記 2 つのオプションより優先されます） |
| `--playit-domain <domain>` | | サーバーの playit.gg 外部ドメイン（例: `aa.example.com`） |
| `--sudo-password` | | mDNS 登録用の sudo パスワード（自動化用） |

新しいサーバーには 4G のメモリ（Modpack の種類では 6G）と、その `VERSION` に必要な `itzg/minecraft-server` のタグが割り当てられます。例えば 1.16.5 では `java8`、1.21.1 では `java21` です（`LATEST`、`-v` なしの Modpack、およびスナップショットでは `java25`。[Java バージョンとイメージタグ](../configuration/server-types.md#java-versions-and-image-tags)を参照）。対話モードの `mcctl create` ではメモリを尋ねられます。後から変更するには `mcctl config <name> MEMORY <size>` を使用します。Modpack の詳細については [Modpack](../mods-and-plugins/modpacks.md) を参照してください。

!!! info "1 つのワールドに 1 つのサーバー"
    別のサーバーがすでにそのワールドを使用している場合、`--world`（および新しいサーバーのデフォルトワールド `<name>`）は拒否されます。[ワールド割り当てのルール](#world-assignment-rules)を参照してください。

!!! info "create が書き込む内容"
    `mcctl create` は `servers/<name>/server.yaml` を書き込み、そこから `config.env`、`docker-compose.yml`、および `servers/compose.yml` のエントリを生成します（[サーバー定義](../configuration/server-yaml.md)）。サーバーが作成される前に何かが失敗した場合は何も残らないため、同じコマンドを再実行できます。サーバーが作成されたものの起動しない場合は、作成された状態のまま残り、コマンドは原因を表示してコード 1 で終了します。`mcctl start <name>` で起動してください。

!!! note "ホワイトリストはデフォルトでオフです"
    ホワイトリストのオプションを指定せずに作成したサーバーではホワイトリストが **無効** になっているため、正規版（online-mode）アカウントを持つ誰でも参加できます。アクセスを制限するには `--whitelist` または `--enable-whitelist` を使用するか、後から `mcctl whitelist <server> on` で有効にしてください。対話モードでは「Enable whitelist?」と尋ねられ（デフォルトは No）、Yes と答えた場合にのみプレイヤーを尋ねられます。Web コンソールから作成したサーバーも、ホワイトリストがオフの状態で作成されます。

    正規版アカウント認証（`ONLINE_MODE=TRUE`）は変更されておらず、有効のままです。この変更以前に作成されたサーバーは、既存のホワイトリスト設定を維持します。

!!! tip "sudo パスワードによる自動化"
    CI/CD パイプラインでサーバー作成を自動化する場合は、mDNS 登録用の sudo パスワードを指定できます。

    - 環境変数: `MCCTL_SUDO_PASSWORD`
    - CLI オプション: `--sudo-password`

    avahi-daemon がインストールされていてパスワードが指定されていない場合、stdin がターミナルのときにのみ入力を求められます。ターミナルがない場合（スクリプト、CI、`</dev/null`）は入力を求めず、mcctl は `sudo -n`（`NOPASSWD` またはキャッシュされた認証情報）を試し、それが失敗すると警告を表示して mDNS のステップをスキップします。サーバーの作成または削除は引き続き行われます。

**例**:

=== "対話モード"
    ```bash
    mcctl create
    # すべてのオプションの入力を求めます
    ```

=== "CLI モード"
    ```bash
    # 基本的な Paper サーバー
    mcctl create myserver

    # 特定バージョンの Forge サーバー
    mcctl create modded -t FORGE -v 1.20.4

    # ワールドシードを指定したサーバー
    mcctl create survival -t PAPER -v 1.21.1 -s 12345

    # 既存のワールドを使用する場合
    mcctl create legacy -w old-world -v 1.20.4

    # 起動せずに作成します
    mcctl create myserver --no-start

    # ホワイトリストを有効にし、初期プレイヤーを追加します
    mcctl create private --whitelist Steve,Alex

    # ホワイトリストを有効にし、プレイヤーは後で追加します
    mcctl create private --enable-whitelist
    ```

=== "Modpack"
    ```bash
    # スラッグで Modrinth の Modpack を指定します
    mcctl create cobblemon -t MODRINTH --modpack cobblemon

    # Modpack のバージョンとローダーを固定し、クライアント専用の Mod を除外します
    mcctl create mypack -t MODRINTH --modpack <slug> --modpack-version <version> --mod-loader fabric --exclude-files <file1>,<file2>

    # スラッグで CurseForge の Modpack を指定します
    mcctl create mypack -t AUTO_CURSEFORGE --modpack <slug>
    ```

    ガイド付きでセットアップするには、名前を指定せずに `mcctl create` を実行し、「Modpack Platforms」で **Modrinth Modpack** または **CurseForge Modpack** を選択します。続いて、Modpack のスラッグ、Mod ローダー（Modrinth のみ。CurseForge にはローダーの変数がないため、この質問はスキップされます）、Modpack のバージョン、除外するファイルを尋ねられます。

=== "自動化（CI/CD）"
    ```bash
    # 環境変数で sudo パスワードを指定します
    export MCCTL_SUDO_PASSWORD="your-password"
    mcctl create myserver -t PAPER -v 1.21.1

    # --sudo-password オプションを使用します
    mcctl create myserver --sudo-password "your-password"
    ```

**サーバーの種類**:

| 種類 | 説明 | プラグイン | Mod |
|------|-------------|---------|------|
| `PAPER` | 高パフォーマンス（推奨） | Yes | No |
| `VANILLA` | 公式 Minecraft サーバー | No | No |
| `FORGE` | Forge Mod 用の Mod 対応サーバー | No | Yes |
| `NEOFORGE` | Forge のモダンなフォーク（1.20.1+） | No | Yes |
| `FABRIC` | 軽量な Mod 対応サーバー | No | Yes |
| `SPIGOT` | Bukkit の改良版サーバー | Yes | No |
| `BUKKIT` | 従来型のプラグインサーバー | Yes | No |
| `PURPUR` | 機能を拡張した Paper のフォーク | Yes | No |
| `QUILT` | モダンな Mod 開発ツールチェーン | No | Yes |
| `LEAF` | 軽量な Paper のフォーク | Yes | No |
| `FOLIA` | 大規模ワールド向けのマルチスレッド Paper サーバー | Yes | No |
| `PUFFERFISH` | 大規模サーバー向けの Paper のフォーク | Yes | No |
| `MODRINTH` | Modrinth Modpack サーバー | No | Yes |
| `AUTO_CURSEFORGE` | CurseForge Modpack サーバー | No | Yes |

---

### mcctl delete

サーバーを削除します。

```bash
mcctl delete [name] [options]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `name` | サーバー名（省略可。指定しない場合は一覧を表示します） |

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--yes` | `-y` | 確認をスキップします |
| `--force` | | プレイヤーがオンラインでも削除します（`--yes` を含みます） |
| `--delete-world` | | サーバー内のワールドを `worlds/` に移動せずに削除します |
| `--sudo-password` | | mDNS 登録解除用の sudo パスワード（自動化用） |

`mcctl delete` は確認を求めます。ターミナルがない場合（スクリプト、CI）は、`--yes` または `--force` を指定しない限り削除を拒否します。

!!! info "ワールドはサーバーの削除後も残ります"
    - `worlds/` 内のワールドは保持されます。削除されたサーバーへの割り当てが解除されるだけです。
    - サーバー内のワールド（`servers/<name>/data/<LEVEL>`、および `<LEVEL>_nether` と `<LEVEL>_the_end`）は、サーバーディレクトリが削除される前に `worlds/<LEVEL>` に移動されます。後から別のサーバーに割り当てることができます。
    - `worlds/` に同じ名前のフォルダーがすでにある場合、削除は中止され、何も削除されません。`worlds/` 内のフォルダー名を変更するか、`--delete-world` を指定してください。
    - `--delete-world` はサーバー内のワールドを削除します。`worlds/` 内のワールドは決して削除しません。それらには [`mcctl world delete`](#mcctl-world-delete) を使用してください。

`--delete-world` を指定しない場合、ワールドを確実に保持できないときも、何かを削除する前に削除が中止されます。

- `config.env` からサーバーのワールドを特定できません。`LEVEL` は Docker Compose と同じ方法でファイルから読み取られます（引用符、末尾のコメント、`=` の前後のスペースは問題ありません。最後の `LEVEL` 行が優先されます）。値がワールド名（英字、数字、`-`、`_`）でない場合、`$` による変数展開を使用している場合、または `EXTRA_ARGS` が mcctl のサポートしない位置に `--universe` を指定している場合、削除は中止されます。これらは [ワールド割り当てルール](#world-assignment-rules) のルールです。`LEVEL` 行がない場合、ワールドは `world` になります。
- `servers/<name>/` またはその `data/` がシンボリックリンクである、または `data/<LEVEL>` がなく `<LEVEL>_nether`/`<LEVEL>_the_end` のみが存在します。
- 別のワールドフォルダー（以前の `LEVEL` の古いワールドなど、`level.dat`、`level.dat_old`、`region/` または `*.mca` ファイルを含むもの）が削除されることになる、またはサーバー内のシンボリックリンクがサーバー内の何かを指しています。メッセージにそれらが一覧表示されます。

`worlds/` がサーバー内のフォルダーに解決される場合（例: `servers/<name>/` へのシンボリックリンク）、`--delete-world` を指定していても削除は中止されます。サーバーのコンテナーを停止できない場合、または Docker に問い合わせできない場合、削除は中止され、何も削除されません。サーバーが稼働中で、オンラインのプレイヤーを RCON 経由で読み取れない場合、`--force` を指定しない限り `mcctl delete <name>` は実行を拒否します。

削除前にバックアップは実行されません。ワールドは `worlds/` に保持されます（`--delete-world` を指定した場合を除く）。同じサーバーの削除は一度に1つしか実行されません。最初の削除の実行中に、同じサーバーに対する2回目の `mcctl delete`（または API による削除）は失敗します。削除で扱うのは mcctl が書き込む `servers/compose.yml` のエントリー（`<name>/docker-compose.yml`）のみです。サーバー用に別の include エントリー（長い形式、追加の compose ファイル）を手動で記述した場合、削除は何も変更する前に中止され、先にそのエントリーを削除するよう求められます。mDNS ホスト名 `<name>.local` は、サーバーファイルの削除後に `sudo sed -i … /etc/avahi/hosts` によって `/etc/avahi/hosts` から削除されます。これは README の sudoers の `NOPASSWD` 行で許可されているコマンドです。sudo パスワードは `--sudo-password`、[`MCCTL_SUDO_PASSWORD`](#mcctl_sudo_password)、またはプロンプトから取得されます。この削除が失敗した場合（例: パスワードがなく `NOPASSWD` ルールもない場合）でも、サーバーは削除され、`mcctl delete` は警告を表示します。`<name>.local` の行を手動で削除してください。`mcctl delete` が `servers/<name>/` から削除できないファイル（例: コンテナーが root として書き込んだファイル）も、サーバーが `servers/compose.yml` から外された後に警告として表示されます。表示された `sudo rm -rf` コマンドで削除してください。

**例**:

```bash
# 対話モード - サーバー一覧を表示します
mcctl delete

# 確認ありで特定のサーバーを削除します
mcctl delete myserver

# 確認なしで削除します
mcctl delete myserver --yes

# サーバーとその中のワールドを削除します
mcctl delete myserver --yes --delete-world

# sudo パスワードを使用した自動化
MCCTL_SUDO_PASSWORD="your-password" mcctl delete myserver --yes
```

---

### mcctl start

停止中のサーバーまたはすべてのサーバーを起動します。

```bash
mcctl start <name>
mcctl start --all
```

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--all` | `-a` | すべての Minecraft サーバーを起動します（ルーターを除く） |

**例**:

```bash
# 単一のサーバーを起動します
mcctl start myserver

# すべてのサーバーを起動します
mcctl start --all
```

`mcctl start <name>` は必要に応じてコンテナーを作成し、起動します（`docker compose up -d mc-<name>`）。サーバーがすでに稼働中の場合は警告を表示して終了コード 2 で終了し、`servers/<name>/docker-compose.yml` が存在しない場合は終了コード 1 で終了します。

!!! tip "自動起動"
    mc-router を使用すると、プレイヤーが接続したときにサーバーが自動的に起動します。

---

### mcctl stop

稼働中のサーバーまたはすべてのサーバーを停止します。

```bash
mcctl stop <name>
mcctl stop --all
```

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--all` | `-a` | すべての Minecraft サーバーを停止します（ルーターを除く） |

**例**:

```bash
# 単一のサーバーを停止します
mcctl stop myserver

# すべてのサーバーを停止します
mcctl stop --all
```

`mcctl stop <name>` は、サーバーが稼働していない場合、警告を表示して終了コード 2 で終了します。Docker に問い合わせできない場合、`start` と `stop` は終了コード 1 で終了します。

`BACKUP_AUTO_ON_STOP=true` でバックアップが設定されている場合、`mcctl stop <name>` はサーバーの停止後に [`mcctl backup push --auto`](#mcctl-backup-push) と同じ方法でワールドをバックアップします。確認プロンプトは表示されず、実行中のバックアップがあれば最大 10 分間待機します。バックアップに失敗すると警告が表示されますが、停止自体は成功します（終了コード 0）。Web コンソールまたは API（`POST /api/servers/<name>/stop`）から停止した場合も、同じバックアップがバックグラウンドで実行されます。`mcctl stop --all` はバックアップを行いません。

---

### mcctl logs

サーバーログを表示します。

```bash
mcctl logs <name|router> [options]
```

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--follow` | `-f` | ログ出力を追跡します |
| `--lines` | `-n` | 表示する行数（デフォルト 50）。`-f` と併用すると、最後の N 行を表示した後、追跡を続けます |
| `--json` | | 行を JSON 配列として出力します（`-f` とは併用できません） |

**例**:

```bash
# 最後の 50 行を表示します
mcctl logs survival

# ログをリアルタイムで追跡します
mcctl logs survival -f

# 最後の 10 行を表示します
mcctl logs survival -n 10

# mc-router のログ
mcctl logs router
```

> `-f` を終了するには Ctrl+C を押します。終了コードは 0 です。`mcctl logs` は avahi-daemon を対象としません。必要に応じて `journalctl -u avahi-daemon` を自分で実行してください。

**出力例**:
```
[22:09:48] [Server thread/INFO]: Steve joined the game
[22:10:15] [Server thread/INFO]: Alex joined the game
[22:15:30] [Server thread/INFO]: <Steve> Hello everyone!
[22:15:45] [Server thread/INFO]: <Alex> Hi Steve!
[22:20:00] [Server thread/INFO]: Steve has made the advancement [Getting Wood]
[22:25:12] [Server thread/INFO]: Saving the game (this may take a moment!)
[22:25:12] [Server thread/INFO]: Saved the game
[22:30:00] [Server thread/INFO]: Alex left the game
[22:35:15] [RCON Listener #1/INFO]: Thread RCON Client started
[22:35:15] [RCON Client #1/INFO]: Thread RCON Client shutting down
```

---

### mcctl console

サーバーの RCON コンソールに接続します。これは [`mcctl rcon`](#mcctl-rcon) と同じ対話型セッションです。

```bash
mcctl console <name>
```

サブコマンド `mcctl console init`、`service`、`user`、`api`、`remove` は、代わりに Management Console を管理します。[Console CLI コマンド](../console/cli-commands.md) を参照してください。`mcctl admin <subcommand>` はこれらの非推奨のエイリアスです。これらと同じ名前のサーバーには `mcctl rcon <name>` で接続します。`mcctl console service enable`（新規）は、起動時に PM2 が開始されるよう登録します。[Console CLI コマンド](../console/cli-commands.md#mcctl-console-service-enable) を参照してください。

コンソールを無人インストールするには、`--services` と `--access-mode` を指定します。コンソールの管理者パスワードは標準入力の 1 行目で渡してください。

```bash
printf '%s\n' "$PW" | mcctl console init --services api,console \
  --admin-email admin@example.com --admin-name Admin --password-stdin \
  --access-mode internal
```

!!! note "v3.0.0 以降: `docker exec` の代わりに TCP RCON を使用"
    `mcctl console` は、`mcctl rcon` と同様に、TCP 経由でサーバーの RCON ポート（コンテナーのアドレス、`RCON_PORT` および `RCON_PASSWORD`）に接続します。以前は `docker exec -i mc-<name> rcon-cli` を実行していました。サーバーが稼働中であり、その RCON ポートに `mcctl` を実行するホストから到達できる必要があります。終了するには `exit` または `quit` と入力するか、`Ctrl+C`/`Ctrl+D` を押します。パイプで渡した入力は 1 行ずつ実行されます（`printf 'list\n' | mcctl console myserver`）。サーバーが接続を閉じるとセッションは終了します（例: `stop` の後）。接続エラーの場合は終了コード 1 で終了します。

**例**:

```bash
mcctl console myserver
```

```
> list
There are 2 of a max of 20 players online: Steve, Alex
> say Hello everyone!
> tp Steve Alex
```

終了するには `Ctrl+C` を押します。

---

### mcctl rcon

Minecraft サーバーの対話型 RCON コンソールに接続します。複数のコマンドを実行できる永続的なセッションが開きます。

```bash
mcctl rcon <server>
```

**例**:

```bash
$ mcctl rcon survival
[INFO] Connecting to RCON console for 'survival'...
[INFO] Connected! Type "help" for commands, "exit" or Ctrl+C to quit.

> list
There are 2 of a max of 20 players online: Steve, Alex
> say Server maintenance in 10 minutes!
[Server: Server maintenance in 10 minutes!]
> tp Steve 0 100 0
Teleported Steve to 0.0, 100.0, 0.0
> exit
```

**`rcon` と `exec` の使い分け**:

| コマンド | モード | ユースケース |
|---------|------|----------|
| `mcctl rcon <server>` | 対話型 | 手動での管理、デバッグ、複数のコマンド |
| `mcctl exec <server> <cmd>` | 非対話型 | スクリプト、自動化、CI/CD、単一のコマンド |

利用可能な RCON コマンドの一覧については、[RCON コマンドリファレンス](rcon-commands.md) を参照してください。

---

### mcctl exec

サーバー上で単一の RCON コマンドを実行します。これは `mcctl rcon` の非対話型の代替手段で、スクリプトや自動化に便利です。

```bash
mcctl exec <server> <command...>
```

負の数はそのまま渡されます（`mcctl exec myserver tp Steve -1 64 -5`）。`-` で始まる他の引数を含むコマンドは `--` の後に記述してください: `mcctl exec myserver -- say -h`。

**例**:

```bash
# 全プレイヤーにメッセージを送信します
mcctl exec myserver say "Hello everyone!"

# プレイヤーにアイテムを付与します
mcctl exec myserver give Steve diamond 64

# オンラインのプレイヤーを一覧表示します
mcctl exec myserver list

# 天候を変更します
mcctl exec myserver weather clear

# 時刻を設定します
mcctl exec myserver time set day

# スクリプトで使用する場合
PLAYERS=$(mcctl exec myserver list)
if echo "$PLAYERS" | grep -q "There are 0 of"; then
  mcctl stop myserver
fi
```

---

### mcctl config

サーバー設定を表示または変更します。

```bash
mcctl config <server> [key] [value] [options]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `server` | サーバー名 |
| `key` | 設定キー（省略可） |
| `value` | 新しい値（省略可）。空の値（`""`）を指定するとキーが削除され、イメージのデフォルトが再び適用されます |

**ショートカットオプション**:

| オプション | 説明 |
|--------|-------------|
| `--cheats` | チートを有効にします（ALLOW_CHEATS=true） |
| `--no-cheats` | チートを無効にします |
| `--pvp` | PvP を有効にします |
| `--no-pvp` | PvP を無効にします |
| `--command-block` | コマンドブロックを有効にします |
| `--no-command-block` | コマンドブロックを無効にします |
| `--proxy-protocol on\|off` | サーバーの PROXY プロトコルをオンまたはオフにします（Paper、Purpur、Folia のみ）。大文字と小文字は区別されません。その他の値はエラーになります。[PROXY プロトコル](#proxy-protocol-per-server) を参照してください |

`--json` を指定すると、値または変更内容（`server`、`key`、`oldValue`、`newValue`）を JSON として出力します。

**例**:

=== "すべての設定を表示"
    ```bash
    mcctl config survival
    ```

    **出力**:
    ```
    Configuration for survival:

      TYPE=PAPER
      VERSION=1.21.1
      MEMORY=4G
      MODE=survival
      DIFFICULTY=normal
      MAX_PLAYERS=20
      VIEW_DISTANCE=10
      PVP=true
      SPAWN_PROTECTION=0
      LEVEL=survival-world
      ENABLE_RCON=true
      MOTD=Welcome to survival! Your adventure begins here.
      ALLOW_CHEATS=false
      ENABLE_COMMAND_BLOCK=true
      OPS=Steve
    ```

=== "単一のキーを表示"
    ```bash
    mcctl config survival MOTD
    ```

=== "値を設定"
    ```bash
    mcctl config survival MOTD "Welcome to my server!"
    mcctl config survival MAX_PLAYERS 50
    ```

=== "ショートカットを使用"
    ```bash
    mcctl config survival --cheats
    mcctl config survival --no-pvp
    mcctl config survival --command-block
    ```

=== "PROXY プロトコル"
    ```bash
    mcctl config survival --proxy-protocol on
    mcctl config survival --proxy-protocol off
    ```

!!! note "再起動が必要"
    一部の設定変更は、反映するためにサーバーの再起動が必要です。

!!! note "キーの削除"
    `mcctl config <server> MOTD ""` はサーバーの設定から `MOTD` を削除し、その旨を表示します。設定されていないキーの場合はその旨が報告され、何も変更されません。`LEVEL` と `WORLD_NAME` はこの方法では削除できません。代わりにワールド名を設定してください。

!!! warning "`LEVEL` の変更"
    `LEVEL` はサーバーが使用するワールドです（[ワールド割り当てルール](#world-assignment-rules) を参照）。`mcctl config <server> LEVEL <world>` は、サーバーの稼働中、および別のサーバーが `<world>` を使用している場合は拒否されます。新しい値によってワールドが `worlds/` と `servers/<server>/data` の間で移動する場合（`--universe`）、`EXTRA_ARGS` にも同じことが当てはまります。


#### サーバーごとの PROXY プロトコル {#proxy-protocol-per-server}

`--proxy-protocol on` を指定すると、mc-router が PROXY プロトコルを使用して各プレイヤーの実際の IP をサーバーに渡します。これにより、サーバーログ、`mcctl ban ip`、`banned-ips.json` には、ルーターのコンテナー IP ではなく実際のアドレスが記録されます。この機能はサーバーごとのオプトインで、デフォルトではオフです。設定していないサーバーは変更されません。サイドカー側については [プレイヤーの実際の IP アドレス](../advanced/networking.md#real-player-ip-addresses-proxy-protocol) を参照してください。

**要件**:

- サーバーの `TYPE` が `PAPER`、`PURPUR` または `FOLIA` であること。その他のタイプは、サポートされるタイプを示すエラーとともに拒否されます。
- mc-router が 1.56.0 以降であること（稼働中のルーターと、プラットフォームの `docker-compose.yml` 内のイメージの両方）。それより古い場合や判別できない場合、コマンドは拒否され、先に `mcctl upgrade` を実行するよう求めるメッセージが表示されます。

**変更内容**:

| ファイル | 変更 |
|------|--------|
| `servers/<server>/server.yaml` | `routing.proxyProtocol: true`（オフにすると削除されます） |
| サーバーの compose | ラベル `mc-router.proxyProtocol: "true"` と環境変数 `USES_PROXY_PROTOCOL: "true"`。これにより、コンテナーのヘルスチェックと autostop のステータスチェックも PROXY プロトコルを使用します |
| `servers/<server>/data/config/paper-global.yml` | `proxies.proxy-protocol: true\|false`。オンにする際にファイルがない場合は最小構成で作成されます。その他の設定とコメントは保持されます |

**変更の適用**: ラベルと環境変数は、再作成されたコンテナーにのみ適用されます。`mcctl restart` では適用されません。

- **停止中のサーバー**: mcctl がコンテナーを起動せずに自動的に再作成するため、次回の起動（mc-router のオートスケールによる起動を含む）で新しい設定が使用されます。その他の操作は不要です。自動再作成に失敗した場合、mcctl は警告を表示します。`mcctl start <server>` で適用されます。
- **稼働中のサーバー**: mcctl は変更を加えません。すぐに `mcctl stop <server> && mcctl start <server>` を実行してください。

!!! warning "稼働中のサーバーはすぐに再作成してください"
    停止して起動するまでは、再起動やオートスケールによる起動を行うと、古いルーターのルートの背後で新しい設定の Paper が起動し、プレイヤーが参加できなくなります。

`--json` を指定すると、出力は `{ "server", "proxyProtocol", "changed", "recreated", "recreateRequired", "paperGlobalPath" }` となり、自動再作成に失敗した場合は `"recreateWarning"` が追加されます。

Web コンソールでも、サーバーの設定（System セクション）に同じ設定がトグルとして用意されています。サポートされていないタイプでは無効になります。

---

## サーバーのバックアップと復元

### mcctl server-backup

サーバーの設定ファイルを `backups/servers/<server>/<id>.tar.gz` にバックアップします。対象は `config.env`、`docker-compose.yml`、および存在する場合は `server.yaml`、`data/ops.json`、`data/whitelist.json`、`data/banned-players.json`、`data/banned-ips.json`、`data/server.properties` です。ID は作成日時（`20260120-203357`）です。

```bash
mcctl server-backup <server> [options]
```

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--message` | `-m` | バックアップの説明 |
| `--list` | | サーバーのすべてのバックアップを一覧表示します |
| `--json` | | JSON 形式で出力します |

**例**:

```bash
# メッセージ付きでバックアップします
mcctl server-backup survival -m "Before upgrade"

# すべてのバックアップを一覧表示します
mcctl server-backup survival --list
```

**出力例（--list）**:
```
Backups for survival:

  20260120-203357
    Created: 1/20/2026, 8:33:57 PM
    Size: 3 KB, Files: 7
    Description: Before upgrade

  20260118-150000
    Created: 1/18/2026, 3:00:00 PM
    Size: 3 KB, Files: 7
    Description: Initial setup
```

---

### mcctl server-restore

バックアップからサーバー設定を復元します。

```bash
mcctl server-restore <server> [backup-id] [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--force` | 確認をスキップします |
| `--dry-run` | 復元される内容を表示します |
| `--json` | JSON 形式で出力します |

**例**:

```bash
# 対話モード - バックアップ一覧を表示します
mcctl server-restore myserver

# 特定のバックアップを復元します
mcctl server-restore myserver 20260120-203357

# 復元内容をプレビューします
mcctl server-restore myserver 20260120-203357 --dry-run
```

`--force` または `--json` を指定しない限り、復元前に確認を求めます。現在のファイルは最初に `backups/servers/<server>/.pre-restore/` にコピーされます。復元したファイルを適用するには、サーバーを再起動してください。

---

## 設定スナップショット

### mcctl config-snapshot

サーバーの設定ファイルのコピーを保存・復元します。スナップショットには、`servers/<server>/` 直下のファイル（`data/` は含みません）が保存されます: `server.yaml`、`config.env`、`docker-compose.yml`、および 1 MB までのその他の `.yml`、`.yaml`、`.json`、`.properties` ファイル。スナップショットは `backups/meta/config-snapshots.db` と `backups/meta/config-snapshot-storage/` に保存されます。

```bash
mcctl config-snapshot <list|create|show|diff|restore|delete> [args] [options]
```

| コマンド | 説明 |
|---------|-------------|
| `list [server]` | スナップショットを新しい順に一覧表示します（`--limit <n>`、デフォルト 20、`--json`） |
| `create <server>` | スナップショットを作成します（`--description "..."`、`--json`） |
| `show <id>` | スナップショットを表示します（`--files` でファイルを一覧表示、`--json`） |
| `diff <id1> <id2>` | 2 つのスナップショット間の変更点を表示します（`--files-only`、`--json`） |
| `restore <id>` | スナップショットのファイルを `servers/<server>/` に書き戻します。`--force` を指定しない限り、事前に確認を求めます |
| `delete <id>` | スナップショットを削除します。`--force` を指定しない限り、事前に確認を求めます |

その他のコマンドには完全なスナップショット ID が必要です。ID は `list`、`create`、`list --json` で表示されます。サーバーのワールドを変更する復元は [ワールド割り当てルール](#world-assignment-rules) に従います。復元したファイルを適用するには、サーバーを再起動してください。

**例**:

```bash
mcctl config-snapshot create survival --description "Before mod update"
mcctl config-snapshot list survival
mcctl config-snapshot diff <id1> <id2> --files-only
mcctl config-snapshot restore <id>
```

### mcctl config-snapshot schedule

スケジュールに従ってスナップショットを作成します。スケジュールは mcctl-api によって実行され、毎分チェックされます。ここで行った変更は 1 分以内に反映されます。

| コマンド | 説明 |
|---------|-------------|
| `schedule list` | スケジュールを一覧表示します（`--server <name>`、`--json`） |
| `schedule add` | スケジュールを追加します。`--server <name>`、`--cron "<expression>"`、`--name "<name>"` は必須です。`--retention <n>` はこのスケジュールの最新 n 個のスナップショットを保持します（デフォルト 10）。`--json` |
| `schedule remove <id>` | スケジュールを削除します。`--force` を指定しない限り、事前に確認を求めます |
| `schedule enable <id>` | スケジュールを有効にします |
| `schedule disable <id>` | スケジュールを無効にします |

```bash
mcctl config-snapshot schedule add --server survival --cron "0 3 * * *" --name "Daily"
```

---

## プレイヤー管理

### mcctl op

サーバーのオペレーターを管理します。

```bash
mcctl op <server> <action> [player] [level]
```

**アクション**:

| アクション | 説明 |
|--------|-------------|
| `list` | オペレーターをレベルとロールとともに表示します（`data/ops.json` から読み取り） |
| `add <player> [level]` | オペレーターを追加します: `config.env` の `OPS` に追加し、サーバーが稼働中の場合は RCON 経由でも追加します（その後、レベルが `data/ops.json` に書き込まれます）。レベルを省略すると、ターミナルでは確認を求めます。`--json` を指定した場合は 4 を使用します |
| `remove <player>` | オペレーターを削除します |
| `set-level <player> <level>` | `data/ops.json` 内のオペレーターのレベルを変更します。サーバーが稼働中である必要があります。反映するには再起動してください |

レベル: `1` Moderator、`2` Gamemaster、`3` Admin、`4` Owner。`--json` を指定すると、結果を JSON として出力します。

**例**:

```bash
# オペレーターを一覧表示します
mcctl op survival list

# オペレーターを追加します（レベルの入力を求めます）
mcctl op survival add Steve

# レベル 2 でオペレーターを追加します
mcctl op survival add Alex 2

# レベルを変更します
mcctl op survival set-level Alex 3

# オペレーターを削除します
mcctl op survival remove Steve
```

**出力例（list）**:
```
Operators for survival:

  Player       Level             Role
  ------------------------------------------------------------
  Steve                4   Owner
  Alex                 2   Gamemaster
```

---

### mcctl whitelist

サーバーのホワイトリストを管理します。

```bash
mcctl whitelist <server> <action> [player]
```

**アクション**:

| アクション | 説明 |
|--------|-------------|
| `list` | ホワイトリストに登録されたプレイヤーを表示します |
| `add <player>` | ホワイトリストに追加します |
| `remove <player>` | ホワイトリストから削除します |
| `on` | ホワイトリストを有効にします |
| `off` | ホワイトリストを無効にします |
| `status` | ホワイトリストの状態を表示します |

`--json` を指定すると、結果を JSON として出力します。

**例**:

```bash
# ホワイトリストに登録されたプレイヤーを一覧表示します
mcctl whitelist survival list

# プレイヤーを追加します
mcctl whitelist survival add Steve

# ホワイトリストを有効にします
mcctl whitelist survival on

# ステータスを確認します
mcctl whitelist survival status
```

**出力例（list）**:
```
Whitelist for survival:

  Steve
  Alex
  Notch
```

**出力例（status）**:
```
Whitelist Status for survival:

  Enabled: Yes
  Players: 3
  Running: Yes
```

---

### mcctl ban

プレイヤーと IP の BAN を管理します。

```bash
mcctl ban <server> <action> [target] [reason]
mcctl ban <server> ip <action> [ip] [reason]
```

**プレイヤー BAN のアクション**:

| アクション | 説明 |
|--------|-------------|
| `list` | BAN されたプレイヤーを表示します |
| `add <player> [reason]` | プレイヤーを BAN します |
| `remove <player>` | プレイヤーの BAN を解除します |

**IP BAN のアクション**:

| アクション | 説明 |
|--------|-------------|
| `ip list` | BAN された IP を表示します |
| `ip add <ip> [reason]` | IP アドレスを BAN します |
| `ip remove <ip>` | IP アドレスの BAN を解除します |

`--json` を指定すると、結果を JSON として出力します。

**例**:

```bash
# BAN されたプレイヤーを一覧表示します
mcctl ban survival list

# 理由を付けてプレイヤーを BAN します
mcctl ban survival add Griefer "Griefing spawn area"

# プレイヤーの BAN を解除します
mcctl ban survival remove Griefer

# BAN された IP を一覧表示します
mcctl ban survival ip list

# IP を BAN します
mcctl ban survival ip add 192.168.1.100 "Spam"
```

**出力例（list）**:
```
Banned Players for survival:

  Griefer - Griefing spawn area
```

---

### mcctl kick

サーバーからプレイヤーをキックします。

```bash
mcctl kick <server> <player> [reason]
```

サーバーが稼働中である必要があります。`--json` を指定すると、結果を JSON として出力します。

**例**:

```bash
# プレイヤーをキックします
mcctl kick myserver Steve

# 理由を付けてキックします
mcctl kick myserver Steve "AFK too long"
```

---

### mcctl player online

サーバーのオンラインプレイヤーを表示します。

```bash
mcctl player online <server>
mcctl player online --all
```

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--all` | `-a` | すべてのサーバーのプレイヤーを表示します |
| `--json` | | JSON 形式で出力します |

**例**:

=== "単一サーバー"
    ```bash
    mcctl player online survival
    ```

    **出力**:
    ```
    Online Players for survival:

      Status: Running (2/20)

      Steve
      Alex
    ```

=== "すべてのサーバー"
    ```bash
    mcctl player online --all
    ```

    **出力**:
    ```
    Online Players (All Servers):

      Total: 2 players

      survival (2/20):
        Steve
        Alex
    ```

    プレイヤーがオンラインでない稼働中のサーバーは表示されません。

---

## ワールド管理 {#world-management}

### ワールド割り当てルール {#world-assignment-rules}

ワールドは、`servers/<name>/config.env` 内のサーバーの `LEVEL` によってサーバーに割り当てられます。`LEVEL` が未設定の場合は従来の `WORLD_NAME` が読み取られ、両方とも未設定の場合、サーバーは itzg のデフォルトである `world` を使用します。

- **ロックファイルなし。** `worlds/.locks` の読み取り、書き込み、作成は行われなくなりました（`mcctl init` も作成しません）。既存の `worlds/.locks` ディレクトリは無害で、`rm -rf worlds/.locks` を実行しても安全です。`lock.sh` と `mcctl.sh` スクリプトは削除されました（#670、#734）。
- **1 ワールドにつき 1 サーバー。** ワールドとその `<world>_nether` / `<world>_the_end` フォルダーは 1 つのワールドとして扱われます。別のサーバーが使用しているワールドは割り当てられません。`mcctl world assign`、`mcctl create --world`、新しいサーバーのデフォルトワールド `<name>`、`mcctl config <server> LEVEL <world>` は拒否されます。サーバーを削除すると、そのワールドは再利用可能になります。
- **停止中のサーバーのみ。** `world assign`、`world release`、`world new --server`、`config LEVEL` は、サーバーのコンテナーが running、paused、restarting または created の状態では拒否されます。自動的に停止されることはありません（`world new --server` は以前はサーバーの停止を試みていましたが、現在は拒否します）。
- **フェイルクローズ。** いずれかのサーバーの `config.env` を読み取れない場合、またはその `LEVEL` を安全に解釈できない場合、問題が修正されるまで、すべての割り当て変更とワールドの削除/リセットは拒否されます。安全でない値とは、パス区切り文字、`.` または `..`、引用符、制御文字、単一引用符の外にある `${VAR}` などの Compose の変数展開、およびサポートされていない `--universe` の場所です。`My World` のような従来の名前は既存の値として引き続き受け入れられますが、新しい名前には英字、数字、`-` または `_` のみを使用する必要があります。
- **古いインストール。** 重複した割り当ては報告されますが、修正はされません。[`mcctl world list`](#mcctl-world-list) を参照してください。

#### サーバーがワールドを保持する場所

サーバーは、`config.env` の `EXTRA_ARGS` によって設定される 2 つの場所のいずれかにあるワールドを使用します:

| 場所 | `EXTRA_ARGS` | ワールドフォルダー |
|-------|--------------|--------------|
| 共有の `worlds/`（このページで説明するモデル） | `--universe /worlds/` を含む | `worlds/<LEVEL>` |
| サーバー内（共有ディレクトリ導入前に作成されたサーバー） | `--universe` なし | `servers/<name>/data/<LEVEL>` |

割り当て、解放、またはサーバー間での共有ができるのは `worlds/` 内のワールドのみです。`mcctl create` で作成したサーバーは、すでに `worlds/` を使用しています。

#### サーバーからワールドを移動する {#moving-a-world-out-of-a-server}

ワールドが `servers/<name>/data/` 内にあるサーバーに対しては、[`mcctl migrate worlds`](#mcctl-migrate-worlds) を実行してください。`mcctl status` と `mcctl world list` は、これらのサーバーを `needs migration` と表示します。

```bash
mcctl migrate status                                   # which servers need it
mcctl migrate worlds --server survival --dry-run --backup   # the real plan, nothing changed
mcctl migrate worlds --server survival --backup
mcctl start survival                                   # the migration removed the container
```

#### 以前の `mcctl migrate worlds` 実行後の復旧 {#recovering-after-an-earlier-mcctl-migrate-worlds}

この変更より前のバージョンでは、ワールドを移動せずに `LEVEL` と `EXTRA_ARGS` を設定したり、ワールドの一部のみを移動したりすることがありました。この状態のサーバーは、`worlds/<LEVEL>` に新しい空のワールドを作成して起動します。`mcctl status` に表示される各サーバーを確認してください:

1. `mcctl status` を実行し、`needs migration` と表示されたサーバーを控えます。
2. `worlds/<LEVEL>` が存在しない場合（それ以降サーバーが起動されていない場合）は、`mcctl migrate worlds --server <name>` を実行し、続いて `mcctl start <name>` を実行します。
3. `worlds/<LEVEL>` が存在する場合（サーバーが起動され、空のワールドが作成された場合）:
    1. `mcctl stop <name>`.
    2. 空の `worlds/<LEVEL>`、`worlds/<LEVEL>_nether`、`worlds/<LEVEL>_the_end` を、例えば `worlds/<LEVEL>.empty` などの別の場所に移動します。事前に、起動後にそれらのワールドで建築やプレイが行われていないことを確認してください。
    3. `mcctl migrate worlds --server <name>` を再度実行するか、`servers/<name>/data/<LEVEL>`（および `_nether`、`_the_end`）を手動で `worlds/` に移動します。
    4. `mcctl start <name>` を実行し、元のワールドが読み込まれていることを確認します。

確信が持てるまで、移動したフォルダーは保持しておいてください。後で `mcctl world delete` で削除できます。

---

### mcctl world new

新しいワールドディレクトリを作成します。シード設定は任意です。このコマンドがサーバーを起動することはありません。`--server` を指定した場合はワールドの割り当て（`LEVEL` の設定）のみを行うため、その後で `mcctl start <server>` を実行してください。サーバーを起動するかどうかを尋ねるのは対話型の形式のみです。

```bash
mcctl world new [name] [options]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `name` | ワールド名（省略可、指定しない場合は入力を求めます） |

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--seed` | `-s` | ワールド生成用のシード値。負のシード値も使用できます（`-s -123`）。`--seed=<value>` は任意の値を受け付けます |
| `--server` | | ワールドを割り当てるサーバー（`LEVEL` を設定し、指定されている場合は `SEED` も設定します）。サーバーが停止している必要があります |
| `--no-start` | | 対話モード: サーバーを起動するかどうかを尋ねず、起動もしません |
| `--json` | | 結果を JSON として出力します |

**例**:

=== "対話モード"
    ```bash
    mcctl world new
    # 入力を求められる項目:
    # 1. ワールド名
    # 2. シード（任意）
    # 3. ワールドを割り当てるサーバー（停止している必要があります）
    # 4. サーバーを起動するかどうか
    ```

=== "CLI モード"
    ```bash
    # 空のワールドディレクトリを作成します
    mcctl world new myworld

    # 特定のシードでワールドを作成します
    mcctl world new myworld --seed 12345

    # 作成してサーバーに割り当てます
    mcctl world new myworld --server myserver

    # シードを指定して作成し、サーバーに割り当てます
    mcctl world new myworld --seed 12345 --server myserver
    ```

    ワールド名を指定した場合、サーバーは起動されません。`mcctl start <server>` で起動してください。

**実行内容**:

1. `worlds/<name>/` にワールドディレクトリを作成し、`.meta` ファイル（名前、シード、作成日時）を配置します
2. サーバーが割り当てられている場合:
   - サーバーが稼働中の場合、またはワールドが別のサーバーで使用されている場合は拒否します（サーバーが自動的に停止されることはありません）
   - サーバーの `config.env` を `LEVEL=<world-name>` で更新します
   - 指定されている場合は `SEED=<seed>` を設定します
   - 対話モードでは、「はい」と答えた場合にサーバーを起動します

`mcctl world new` には少なくとも 1 つのサーバーが必要です。サーバーがない場合は `No servers available. Create a server first.` と表示して中止します。

!!! tip "シードの動作"
    シードは、サーバーの `SEED` 環境変数を介して適用されます。
    ワールドは、サーバーの初回起動時にこのシードで生成されます。

---

### mcctl world list

すべてのワールドを、割り当てられているサーバーとともに一覧表示します。

```bash
mcctl world list [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**例**:

=== "デフォルトの出力"
    ```bash
    mcctl world list
    ```

    **出力**:
    ```
    Worlds:

      survival-world
        Status: assigned: survival
        Size: 514.0MB
        Path: /home/myuser/minecraft-servers/worlds/survival-world

      creative-world
        Status: unassigned
        Size: 128.5MB
        Path: /home/myuser/minecraft-servers/worlds/creative-world
    ```

=== "JSON 出力"
    ```bash
    mcctl world list --json
    ```

    **出力**:
    ```json
    [
      {
        "name": "survival-world",
        "path": "/home/myuser/minecraft-servers/worlds/survival-world",
        "isLocked": true,
        "lockedBy": "survival",
        "size": "514.0MB",
        "lastModified": "2026-01-21T13:19:48.853Z",
        "servers": ["survival"],
        "dimensions": { "nether": true, "end": true }
      },
      {
        "name": "creative-world",
        "path": "/home/myuser/minecraft-servers/worlds/creative-world",
        "isLocked": false,
        "size": "128.5MB",
        "lastModified": "2026-01-20T10:30:00.000Z",
        "servers": [],
        "dimensions": { "nether": false, "end": false }
      }
    ]
    ```

!!! warning "移行が必要なワールド"
    `mcctl world list` は、サーバーディレクトリ内にまだ存在するワールドについて、[`mcctl status`](#mcctl-status) で説明されている `needs migration` 警告も表示します。

!!! info "重複した割り当て"
    古いインストールで 2 つのサーバーが同じワールドを使用している場合、`mcctl world list` は `assigned: a, b` と表示し、重複ごとに警告を表示します（`config.env` を読み取れないサーバーごとにも警告を表示します）。自動的に修正されることはありません。1 つを除くすべてのサーバーに別のワールドを割り当ててください。`isLocked` と `lockedBy` は、「assigned」のエイリアスとして JSON 出力に残っています。

---

### mcctl world assign

ワールドをサーバーに割り当てます（サーバーの `LEVEL` を設定します）。

```bash
mcctl world assign [world] [server]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `world` | ワールド名（省略可、指定しない場合は入力を求めます） |
| `server` | サーバー名（省略可、指定しない場合は入力を求めます） |

**例**:

=== "対話モード"
    ```bash
    mcctl world assign
    # ワールド一覧を表示し、続いてサーバー一覧を表示します
    ```

=== "CLI モード"
    ```bash
    mcctl world assign survival myserver
    ```

!!! info "1 つのワールドに 1 つのサーバー"
    別のサーバーが使用しているワールドは割り当てられず、対象のサーバーは停止している必要があります。これにより、同時アクセスによるデータ破損を防ぎます。ワールドを `servers/<name>/data` 内に保持しているサーバーも拒否されます。先に `mcctl migrate worlds` を実行してください。[ワールド割り当てルール](#world-assignment-rules) を参照してください。

---

### mcctl world release

ワールドを使用しているサーバーを、そのサーバー自身のデフォルトワールド `<server>` に戻します。

```bash
mcctl world release [world] [options]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `world` | ワールド名（省略可、指定しない場合は入力を求めます） |

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--force` | 指定しても無視されます。ワールドの割り当てを解除する前にサーバーを停止してください。 |

**例**:

```bash
# 対話モード - 割り当て済みのワールドを表示します
mcctl world release

# 特定のワールドを解放します
mcctl world release survival
```

ワールドを使用しているサーバーには `LEVEL=<server>` が設定されます。空いている既存の `worlds/<server>` があればそれが使用され、なければ次回の起動時にワールドが作成されます。ワールド自体は `worlds/` に保持されます。

サーバーが実行中の場合、サーバーがすでに自身のデフォルトワールドを使用している場合、ワールドが複数のサーバーに割り当てられている場合、サーバーがワールドを `servers/<name>/data` 内に保持している場合、およびワールドを使用しているサーバーがない場合は、解放が拒否されます。

---

### mcctl world delete

ワールドとそのすべてのデータを完全に削除します。

```bash
mcctl world delete [world] [options]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `world` | ワールド名（省略可、指定しない場合は入力を求めます） |

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--force` | | 確認をスキップします(サーバーが使用中のワールドは削除しません) |
| `--yes` | `-y` | 確認については `--force` と同じです |
| `--json` | | JSON 形式で出力します(削除には引き続き `--force` または `-y` が必要です) |

`-f` は `--follow` であり、`--force` ではありません。

!!! danger "完全削除"
    このコマンドは、以下を含むすべてのワールドデータを完全に削除します:

    - ワールドファイル(level.dat、リージョンデータなど)
    - ネザーおよびエンドのディメンション
    - そのワールドのプレイヤーデータ

    **この操作は元に戻せません。** 削除する前に、重要なワールドは必ずバックアップしてください。

**例**:

=== "対話モード"
    ```bash
    mcctl world delete
    # 選択用のワールド一覧を表示します
    # 削除前に確認を求めます
    ```

=== "CLI モード"
    ```bash
    # 確認プロンプト付きで削除します（デフォルトは No、ターミナルが必要です）
    mcctl world delete old-world

    # 確認なしで削除します（スクリプト、CI 向け）
    mcctl world delete old-world --force
    mcctl world delete old-world -y
    ```

**安全機能**:

- **割り当てチェック**: 実行中かどうかにかかわらず、いずれかのサーバーが使用しているワールドは削除できません。`--force` でもこの制限は解除されません。先にサーバーへ別のワールドを割り当ててください。ワールドを `servers/<name>/data` 内に保持しているサーバー(`EXTRA_ARGS=--universe /worlds/` なし)は、`worlds/<world>` の削除を妨げません
- **フェイルクローズ**: いずれかのサーバーの `config.env` を読み取れない、または解釈できない間は拒否されます([ワールド割り当てルール](#world-assignment-rules)を参照)
- **確認プロンプト**: `--force` または `-y` を指定しない限り、削除前に確認(yes/no、デフォルトは No)を求めます。ターミナルがなく(スクリプトやパイプ)、かつ `--force`/`-y` も指定されていない場合、コマンドは拒否して終了コード 1 で終了します。`--json` のみでも削除は行われません。REST API の `DELETE /api/worlds/:name` は影響を受けません
- **サイズ**: 確認時にワールド名とサイズが表示され、削除後には解放されたサイズが出力されます

---

## バックアップ管理

### mcctl backup init

GitHub へのワールドバックアップを対話形式で設定します。

```bash
mcctl backup init [--force]
```

GitHub のパーソナルアクセストークン、リポジトリ(`username/repo`)、ブランチ、およびサーバー停止時にバックアップするかどうかを尋ねます。リポジトリへのアクセスをテストした後、`BACKUP_GITHUB_TOKEN`、`BACKUP_GITHUB_REPO`、`BACKUP_GITHUB_BRANCH`、`BACKUP_AUTO_ON_STOP` を `.env` に書き込みます。バックアップがすでに設定されている場合は上書き前に確認し、`--force` を指定するとこの確認をスキップします。リポジトリとトークンの作成方法は[バックアップガイド](../advanced/backup.md)で説明しています。

---

### mcctl backup status

バックアップの設定状況を表示します。サブコマンドなしの `mcctl backup` も同じ動作をします。

```bash
mcctl backup status [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**例**:

```bash
mcctl backup status
```

**出力(設定済み)**:

```
Backup Configuration:

  Status: Configured
  Repository: myuser/minecraft-backup-repo
  Branch: main
  Last backup: 1/20/2026, 9:06:35 PM
  Auto backup: enabled
```

**出力(未設定)**:

```
Backup Configuration:

  Status: Not configured

  To enable backups, set in .env:
    BACKUP_GITHUB_TOKEN=your-token
    BACKUP_GITHUB_REPO=username/repo
```

[`mcctl backup init`](#mcctl-backup-init) を使うと、これらの設定が自動で書き込まれます。

---

### mcctl backup push

ワールドデータを GitHub リポジトリにプッシュします。

```bash
mcctl backup push [options]
```

**オプション**:

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--message` | `-m` | コミットメッセージ |
| `--auto` | | プロンプトなし、タイムスタンプのメッセージを使用、実行中のバックアップを最大 10 分間待機します(停止時の自動バックアップと同じルール) |
| `--allow-missing` | | 意図的に削除されたワールドをバックアップから除外します([バックアップガイド](../advanced/backup.md#deleted-worlds)を参照) |

実行中のサーバーは、コピーの前にフラッシュされます(`save-off`、`save-all flush`、`save-on`)。「変更なし」は成功として扱われます。

**例**:

=== "対話モード"
    ```bash
    mcctl backup push
    # コミットメッセージの入力を求めます
    ```

=== "CLI モード"
    ```bash
    mcctl backup push -m "Before server upgrade"
    ```

---

### mcctl backup history

バックアップ履歴を表示します。

```bash
mcctl backup history [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**例**:

=== "デフォルトの出力"
    ```bash
    mcctl backup history
    ```

    **出力**:
    ```
    Backup History:

      fd8633b  Backup: 2026-01-20 21:06:30       2026-01-20
      19a7a4d  Backup: 2026-01-20 20:21:06       2026-01-20
      7c2ad14  Manual backup                     2026-01-19
      ddeda27  Initial backup                    2026-01-17
    ```

=== "JSON 出力"
    ```bash
    mcctl backup history --json
    ```

    **出力**:
    ```json
    [
      {
        "commitHash": "fd8633b2c1e4a7d9b0f3e6a5c8d1b4e7f0a3c6d9",
        "message": "Backup: 2026-01-20 21:06:30",
        "date": "2026-01-20T12:06:35.000Z",
        "author": "Minecraft Backup"
      }
    ]
    ```

---

### mcctl backup restore

バックアップからワールドデータを復元します。

```bash
mcctl backup restore [commit] [--force]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `commit` | コミットハッシュ(省略可。指定しない場合は一覧を表示) |
| `--force` | 確認を求めません |

すべてのサーバーを停止しておく必要があります。結果はコミットの内容と完全に一致し、`worlds/.locks` は保持され、置き換えられたデータは `backups/restore-previous/<timestamp>/` に保存されます。[バックアップガイド](../advanced/backup.md#restore-from-backup)を参照してください。

**例**:

=== "対話モード"
    ```bash
    mcctl backup restore
    # 選択用のバックアップ履歴を表示します
    ```

=== "CLI モード"
    ```bash
    mcctl backup restore abc1234
    ```

!!! danger "データの上書き"
    復元を行うと、現在のワールドデータは上書きされます。復元の前に必ずバックアップしてください。

---

### mcctl backup schedule

スケジュールに従ってワールドをバックアップします。スケジュールは mcctl-api によって実行され、毎分チェックされます。ここで行った変更は 1 分以内に反映されます。

| コマンド | 説明 |
|---------|-------------|
| `backup schedule list` | スケジュールを一覧表示します(`--json`) |
| `backup schedule add` | スケジュールを追加します: `--cron <expression or preset>`(必須。プリセットは `hourly`、`daily`、`every-6h`、`every-12h`、`weekly`)、`--name <name>`(デフォルトは `Backup Schedule`)、`--max-count <n>`、`--max-age-days <n>`、`--json` |
| `backup schedule remove <id>` | スケジュールを削除します |
| `backup schedule enable <id>` | スケジュールを有効にします |
| `backup schedule disable <id>` | スケジュールを無効にします |

スケジュールされた各バックアップの後、最新の `--max-count` 件を超えるバックアップと、`--max-age-days` より古いバックアップはリポジトリの履歴から削除されます(最新のバックアップは常に保持されます)。[スケジュールバックアップ](../advanced/backup.md#scheduled-backups)を参照してください。

```bash
mcctl backup schedule add --cron daily --name "Daily Backup" --max-count 30
```

---

## プレイヤーユーティリティ

### mcctl player(対話モード)

対話形式のワークフローによる統合プレイヤー管理です。

```bash
mcctl player
mcctl player <server>
```

**例**:

=== "完全対話"
    ```bash
    mcctl player
    # 1. 一覧からサーバーを選択します
    # 2. オンラインのプレイヤーを選択するか、名前を入力します
    # 3. アクションを選択します（op/deop、whitelist、ban、kick、info）
    ```

=== "サーバー指定"
    ```bash
    mcctl player myserver
    # 1. オンラインのプレイヤーを選択するか、名前を入力します
    # 2. アクションを選択します
    ```

対話モードでは以下の機能を提供します:

- サーバーの選択(実行中のサーバーのみ。操作は RCON 経由で実行されます)
- 簡単に選択できるオンラインプレイヤー一覧
- アクションメニュー(op/deop、ホワイトリストの追加/削除、ban/unban、kick、情報の表示)

---

### mcctl player info

Mojang API からプレイヤー情報を取得し、暗号化してローカルにキャッシュします。

```bash
mcctl player info <name> [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--offline` | Mojang への問い合わせの代わりにオフラインモードの UUID を計算します |
| `--json` | JSON 形式で出力します |

**例**:

```bash
# プレイヤー情報（UUID、スキン URL）を検索します
mcctl player info Notch

# オフライン UUID の計算
mcctl player info Steve --offline

# スクリプト用の JSON 出力
mcctl player info Notch --json
```

**出力**:

```
Player: Notch
  UUID: 069a79f4-44e9-4726-a5be-fca90e38aaf5
  Skin: http://textures.minecraft.net/texture/292009a4925b58f02c77dadc3ecef07ea4c7472f64e0fdc32ce5522489362680
  Source: mojang
```

**JSON 出力**:

```json
{
  "name": "Notch",
  "uuid": "069a79f4-44e9-4726-a5be-fca90e38aaf5",
  "uuidNoDashes": "069a79f444e94726a5befca90e38aaf5",
  "skinUrl": "https://textures.minecraft.net/texture/...",
  "source": "mojang"
}
```

!!! info "プレイヤーキャッシュ"
    プレイヤーデータは AES-256-GCM で暗号化されてローカルにキャッシュされます:

    - **UUID**: 永続的にキャッシュ(変更されることはありません)
    - **Username**: 30 日間キャッシュ(変更される可能性があります)
    - **Skin URL**: 1 日間キャッシュ(頻繁に変更されます)

    キャッシュの場所: `~/.mcctl/.player-cache`

---

### mcctl player cache

暗号化されたプレイヤーデータのキャッシュを管理します。

```bash
mcctl player cache <action>
```

**アクション**:

| アクション | 説明 |
|--------|-------------|
| `stats` | キャッシュの統計情報を表示します |
| `clear` | キャッシュされたプレイヤーデータをすべて消去します |

**例**:

```bash
# キャッシュの統計情報を表示します
mcctl player cache stats

# キャッシュされたデータをすべて消去します
mcctl player cache clear
```

**統計情報の出力**:

```
Player Cache Statistics
  Players cached: 5
  Cache size: 2.1 KB
```

---

`mcctl player online` については[プレイヤー管理](#mcctl-player-online)で説明しています。

---

!!! note "削除済み"
    `mcctl player lookup` と `mcctl player uuid` は削除されました。`mcctl player info <name>` を使用してください(オフライン UUID には `--offline` を追加します)。
    旧 `player.sh` は、バリアントビットのバグにより、一部の名前(例: Steve や Alex)で誤ったオフライン UUID を計算していました。`mcctl player info --offline` は Minecraft と一致します。

---

## 移行コマンド

### mcctl migrate status

すべてのサーバーの移行状況を確認します。

```bash
mcctl migrate status [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**例**:

```bash
mcctl migrate status
```

**出力**:

```
Migration Status:

  survival: needs migration
    World in servers/survival/data/world
  creative: up to date

1 server(s) need migration.
Run: mcctl migrate worlds to migrate.
```

---

### mcctl migrate worlds

ワールドを共有の `/worlds/` ディレクトリ構成に移行します。

```bash
mcctl migrate worlds [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--all` | 選択せずにすべてのサーバーを移行します |
| `--server <name>` | このサーバーのみを移行します |
| `--dry-run` | 各サーバーに実際に適用される計画を表示し、何も変更しません。拒否されるサーバーがある場合は終了コード 1 |
| `--backup` | 移動する前にワールドを `backups/migrate/<server>-<time>/` にコピーします |
| `--force` | 確認プロンプトをスキップし、実行中のサーバーを確認なしで停止します |

**例**:

=== "対話モード"
    ```bash
    mcctl migrate worlds
    # 移行が必要なサーバーを表示します。1 つまたはすべてを選択してください
    ```

=== "すべて移行"
    ```bash
    mcctl migrate worlds --all
    ```

=== "ドライラン"
    ```bash
    mcctl migrate worlds --dry-run
    ```

    **出力**:
    ```
    DRY RUN - No changes will be made

    Would migrate: survival
      1. Remove container mc-survival (mcctl start survival creates it again)
      2. Move servers/survival/data/world → worlds/survival
      3. Set LEVEL=survival and EXTRA_ARGS=--universe /worlds/ in config.env
    ```

    拒否されるサーバーについては `Would not migrate: <name>: <reason>` と出力され、コマンドは終了コード 1 で終了します。

=== "バックアップ付き"
    ```bash
    mcctl migrate worlds --all --backup
    ```

**サーバーごとの移行処理の内容**:

1. `LEVEL`(デフォルトは `world`)からワールドを読み取ります。分割されたディメンションフォルダー `<LEVEL>_nether` と `<LEVEL>_the_end`(Paper、Spigot)も一緒に移動されます。Vanilla はディメンションをワールドフォルダー内に保持します。
2. 何かを移動する前に**サーバーのコンテナを削除**します。これにより、mc-router が古い設定でコンテナを起動して新しいワールドを作成することを防ぎます。そのため、移行後に `mcctl start <server>` を実行する必要があります(サマリーに表示されます)。
3. `--backup` を指定した場合、ワールドフォルダーを `backups/migrate/<server>-<time>/` にコピーします。
4. フォルダーを `worlds/<LEVEL>` に移動します。`LEVEL` がデフォルトの `world` の場合、`worlds/world` がサーバー間で衝突するため、ワールドにはサーバー名が付けられます(`worlds/<server>`)。
5. `config.env` に `LEVEL` と `EXTRA_ARGS=--universe /worlds/`(すでに存在する場合は保持)を設定します。

`data/` にワールドがないサーバーは、設定のみが変更されます。

**以下の場合、サーバーの移行は停止し、何も変更されません**:

- `LEVEL` で指定されたワールドが `data/` に存在しないが、そこにある別のフォルダーにワールドが含まれている場合(`LEVEL` をサーバーが使用しているワールドに設定してから再実行してください)
- ワールドフォルダーがシンボリックリンクである場合(リンク先を手動で移動してください)
- `worlds/<LEVEL>`(またはその `_nether` / `_the_end`)がすでに存在する場合。例えば、以前の移行後にサーバーが空のワールドで起動された場合などです(一方のコピーを残し、もう一方を別の場所に移動してください。[以前の `mcctl migrate worlds` 後の復旧](#recovering-after-an-earlier-mcctl-migrate-worlds)を参照)
- 結果として 1 つのワールドが 2 つのサーバーに割り当てられる場合、またはサーバーの割り当てを判定できない場合([ワールド割り当てルール](#world-assignment-rules))
- コンテナを削除できない場合、または Docker に問い合わせできない場合(Docker が応答しない間は移行を続行しません)
- `data/` と `worlds/` が異なるファイルシステム上にある場合(リネームが失敗し、実行済みの手順はすべて元に戻されます)

移動が途中で失敗した場合、すでに移動したフォルダーは元に戻されます。`config.env` を読み取れないサーバーについては、`mcctl migrate status` に `cannot tell` と表示されます。

!!! info "ワールド保存方式の変更"
    `mcctl create` で作成された新しいサーバーは、すでに `/worlds/` ディレクトリ構成を使用しています。
    この移行コマンドは、この変更以前に作成された既存のサーバー向けです。

---

### mcctl migrate spec

サーバーを定義ファイル `servers/<name>/server.yaml` にインポートし、そこから生成されるファイル(`config.env`、`docker-compose.yml`、`servers/compose.yml` のエントリ)を書き込みます。[サーバー定義](../configuration/server-yaml.md)を参照してください。

```bash
mcctl migrate spec <server> [options]
mcctl migrate spec --all [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--all` | すべてのサーバー |
| `--dry-run` | インポートされる内容を報告し、何も書き込みません |
| `--force` | 生成ファイルへの手動編集を上書きして `server.yaml` から再生成します(`.bak` コピーを保持します) |
| `--json` | サーバーごとのレポートを JSON で出力します |

再実行しても安全です。同期済みのサーバーは `synced` と報告され、何も書き換えられません。ワールドまたはイメージを判定できない場合(例えば `config.env` 内の `${...}` の値)、サーバーは `refused`(終了コード 1)になります。変更された `world.level` は[ワールド割り当てルール](#world-assignment-rules)に照らしてチェックされ、サーバーを停止しておく必要があります。

このコマンドを実行する必要はありません。`server.yaml` のないサーバーは mcctl が初めて変更を加える際にインポートされ、`mcctl upgrade` はまだインポートされていないサーバーを一覧表示します。

---

## Mod 管理

Minecraft サーバーの Mod とプラグインを管理します。mcctl は Modrinth、CurseForge、Spiget(SpigotMC)、URL からの直接ダウンロードなど、複数の Mod ソースと連携します。

### mcctl mod search

Modrinth で Mod を検索します。

```bash
mcctl mod search <query> [options]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `query` | 検索クエリ(Mod 名、説明のキーワード) |

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**例**:

```bash
# 最適化 Mod を検索します
mcctl mod search sodium

# ワールド生成 Mod を検索します
mcctl mod search "world generation"

# スクリプト用の JSON 出力
mcctl mod search lithium --json
```

**出力例**:

```
Search results for "sodium" on Modrinth (25 total):

  sodium (12.5M downloads)
    Sodium server client
    A modern rendering engine for Minecraft

  sodium-extra (2.1M downloads)
    Sodium Extra server? client
    Extra options for Sodium

Use: mcctl mod add <server> <mod-slug> to install
```

出力内容:

- **Mod スラッグ**(インストールに使用)
- **ダウンロード数**(人気の指標)
- **サイド要件**(server/client/both)
- **説明**(省略表示)

---

### mcctl mod add

サーバー設定に Mod を追加します。

```bash
mcctl mod add <server> <mod...> [options]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `server` | サーバー名 |
| `mod...` | 1 つ以上の Mod スラッグ/ID |

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--modrinth` | Modrinth を使用します(デフォルト) |
| `--curseforge` | CurseForge を使用します(Java 17+ では CF_API_KEY は任意) |
| `--spiget` | Spiget を使用します(SpigotMC プラグイン) |
| `--url` | JAR の URL から直接ダウンロードします |
| `--force` | Mod が見つからない場合やサーバータイプが一致しない場合でも追加します |
| `--json` | JSON 形式で出力します |

**例**:

=== "Modrinth(デフォルト)"
    ```bash
    # 単一の Mod を追加します
    mcctl mod add myserver sodium

    # 複数の Mod を一度に追加します
    mcctl mod add myserver sodium lithium phosphor

    # Fabric サーバーに追加します
    mcctl mod add fabric-server fabric-api sodium lithium
    ```

=== "CurseForge"
    ```bash
    # Java 17 以降のイメージでは .env の CF_API_KEY は任意です
    mcctl mod add myserver --curseforge jei journeymap

    # 人気の Modpack の Mod を追加します
    mcctl mod add myserver --curseforge create applied-energistics-2
    ```

=== "Spiget(SpigotMC)"
    ```bash
    # SpigotMC のリソース ID を使用します
    mcctl mod add myserver --spiget 9089 1649

    # EssentialsX の例（リソース ID: 9089）
    mcctl mod add paper-server --spiget 9089
    ```

=== "直接 URL"
    ```bash
    # URL から JAR を直接ダウンロードします
    mcctl mod add myserver --url https://example.com/mod.jar

    # 複数の URL
    mcctl mod add myserver --url https://example.com/mod1.jar https://example.com/mod2.jar
    ```

**仕組み**:

1. **検証**: Mod が Modrinth 上に存在することを確認します(Modrinth ソースを使用する場合)
2. **サーバータイプのチェック**: `--force` を指定しない限り、Mod やプラグインに対応していないサーバータイプ(例: VANILLA)は拒否します
3. **設定の更新**: `config.env` の適切な環境変数に Mod を追加します
4. **再起動が必要**: 変更を適用するにはサーバーを再起動する必要があります

**使用される環境変数**:

| ソース | 環境変数 | サーバータイプ |
|--------|---------------------|--------------|
| Modrinth | `MODRINTH_PROJECTS` | すべて |
| CurseForge | `CURSEFORGE_FILES` | すべて(Java 17+ では CF_API_KEY は任意) |
| Spiget | `SPIGET_RESOURCES` | Paper, Spigot, Bukkit |
| URL | `MODS` | Forge, NeoForge, Fabric, Quilt |
| URL | `PLUGINS` | Paper, Spigot, Bukkit |

!!! warning "⚠️ 依存関係の自動ダウンロード"
    Mod は多くの場合、他の Mod を依存関係として必要とします(例: Iris には Sodium が必要です)。

    **デフォルトでは、依存関係は自動的にダウンロードされます。** これは `config.env` の `MODRINTH_DOWNLOAD_DEPENDENCIES=required` 設定によるものです。

    | 設定 | 動作 |
    |---------|----------|
    | `required` | 必須の依存関係を自動的にダウンロードします **(デフォルト、推奨)** |
    | `optional` | 必須およびオプションの依存関係をダウンロードします |
    | `none` | 依存関係をダウンロードしません(手動管理) |

    **例**: `iris` を追加すると、`sodium`(必須の依存関係)が自動的にダウンロードされます。

    ```bash
    mcctl mod add myserver iris
    # ✓ iris を追加しました
    # ✓ sodium はサーバー起動時に自動でダウンロードされます（必須の依存関係）
    ```

**出力例**:

```
Validating mods on Modrinth...
  ✓ Sodium (sodium)
  ✓ Lithium (lithium)

✓ Added 2 mod(s) to myserver

  sodium
  lithium

Config: MODRINTH_PROJECTS=sodium,lithium

Restart the server to apply changes:
  mcctl stop myserver && mcctl start myserver
```

---

### mcctl mod list

サーバーに設定されている Mod を一覧表示します。

```bash
mcctl mod list <server> [options]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `server` | サーバー名 |

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**例**:

```bash
# サーバーの Mod を一覧表示します
mcctl mod list myserver

# JSON output
mcctl mod list myserver --json
```

**出力例**:

```
Mods for myserver (FABRIC):

  Modrinth:
    - sodium
    - lithium
    - phosphor

  CurseForge:
    - jei
    - journeymap

Total: 5 mod(s)
```

**JSON 出力**:

```json
{
  "serverType": "FABRIC",
  "sources": [
    {"key": "MODRINTH_PROJECTS", "name": "Modrinth", "mods": ["sodium", "lithium"]},
    {"key": "CURSEFORGE_FILES", "name": "CurseForge", "mods": ["jei"]}
  ],
  "total": 3
}
```

---

### mcctl mod remove

サーバー設定から Mod を削除します。

```bash
mcctl mod remove <server> <mod...> [options]
```

**引数**:

| 引数 | 説明 |
|----------|-------------|
| `server` | サーバー名 |
| `mod...` | 削除する 1 つ以上の Mod スラッグ/ID |

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**例**:

```bash
# 単一の Mod を削除します
mcctl mod remove myserver sodium

# 複数の Mod を削除します
mcctl mod remove myserver sodium lithium phosphor
```

**出力例**:

```
  ✓ Removed sodium from MODRINTH_PROJECTS
  ✓ Removed lithium from MODRINTH_PROJECTS

✓ Removed 2 mod(s) from myserver

Restart the server to apply changes:
  mcctl stop myserver && mcctl start myserver
```

!!! note "再起動が必要"
    削除した Mod は、サーバーを再起動するまでサーバーの mods フォルダーに残ります。再起動時に、itzg/minecraft-server イメージが mods フォルダーを設定と同期します。

---

### mcctl mod sources

利用可能な Mod ソースとその設定を表示します。

```bash
mcctl mod sources [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**例**:

```bash
mcctl mod sources
```

**出力**:

```
Available Mod Sources:

  Modrinth --modrinth (default)
    Free, open-source mod platform. No API key required.
    Config: MODRINTH_PROJECTS
    mcctl mod add myserver sodium lithium

  CurseForge --curseforge
    Popular mod platform. Java 17+ images include a built-in CF_API_KEY; set it in .env only for java8 or pre-17 tags or your own key
    Config: CURSEFORGE_FILES
    mcctl mod add myserver --curseforge jei journeymap

  Spiget (SpigotMC) --spiget
    SpigotMC plugin repository. Use resource IDs.
    Config: SPIGET_RESOURCES
    mcctl mod add myserver --spiget 9089

  URL --url
    Direct JAR file download URLs.
    Config: MODS / PLUGINS
    mcctl mod add myserver --url https://example.com/mod.jar
```

---

### Mod 管理のワークフロー

#### Mod サーバーのセットアップ

Mod 入りの Fabric サーバーを作成・設定するための一連のワークフロー:

```bash
# 1. Fabric サーバーを作成します
mcctl create modded-server -t FABRIC -v 1.20.4

# 2. Mod を検索します
mcctl mod search "optimization"

# 3. 必須の Mod を追加します
mcctl mod add modded-server fabric-api sodium lithium phosphor

# 4. 設定済みの Mod を一覧表示します
mcctl mod list modded-server

# 5. 再起動して適用します
mcctl stop modded-server && mcctl start modded-server
```

#### プラグインサーバーのセットアップ

プラグインを導入した Paper サーバーの一連のワークフロー:

```bash
# 1. Paper サーバーを作成します
mcctl create plugin-server -t PAPER -v 1.21.1

# 2. Modrinth からプラグインを追加します
mcctl mod add plugin-server luckperms

# 3. Spiget（SpigotMC）からプラグインを追加します
mcctl mod add plugin-server --spiget 9089  # EssentialsX

# 4. 再起動して適用します
mcctl stop plugin-server && mcctl start plugin-server
```

#### CurseForge の設定

Java 17+ のイメージには CF_API_KEY が組み込まれています。設定が必要なのは java8/17 より前のタグを使う場合、または独自のキーを使用する場合のみです。独自のキーを設定するには:

1. [CurseForge for Studios](https://console.curseforge.com/) で API キーを取得します
2. `.env` ファイルに追加します:

```bash
CF_API_KEY=your-api-key-here
```

3. これで CurseForge の Mod を追加できます:

```bash
mcctl mod add myserver --curseforge jei journeymap
```

---

## 外部アクセス(playit.gg)

### mcctl playit

playit.gg エージェントとサーバーの外部ドメインを管理します。playit.gg のセットアップ方法は[外部アクセス(playit.gg)](../advanced/external-access.md)で説明しています。

```bash
mcctl playit <start|stop|status|setup|domain> [args]
```

| コマンド | 説明 |
|---------|-------------|
| `start` | `playit-agent` コンテナを起動します(`PLAYIT_SECRET_KEY` と playit.gg の有効化が必要) |
| `stop` | エージェントを停止します |
| `status` | エージェントの状態、`PLAYIT_SECRET_KEY` が設定されているかどうか、および playit.gg ドメインを持つサーバーを表示します(`--json`) |
| `setup` | `PLAYIT_SECRET_KEY` を尋ねて `.env` に保存し、playit.gg を有効にして、`playit` サービスが `docker-compose.yml` にない場合は追加します |
| `domain <server> <domain>` | サーバーの playit.gg ドメイン(`PLAYIT_DOMAIN`)を設定します |
| `domain <server> --remove` | サーバーの playit.gg ドメインを削除します |

引数なしの場合、`mcctl playit domain` はサーバーとドメインを尋ねます。ドメインの変更は `mcctl stop <server> && mcctl start <server>` の後に反映されます。コンテナの再起動では反映されません。

---

## Tailscale

### mcctl tailscale

tailnet 内で Web コンソールを HTTPS で公開する Tailscale サイドカーを実行します。tailnet では MagicDNS と HTTPS Certificates を有効にする必要があり、タグ付きの認証キーの使用を推奨します。ガイド[Tailscale サイドカー](../advanced/networking.md#tailscale-sidecar-recommended)を参照してください。

```bash
mcctl tailscale <setup|start|stop|status> [options]
```

| サブコマンド | 説明 |
|------------|-------------|
| `setup [--auth-key <key> \| --login browser] [--hostname <name>] [--no-proxy-protocol] [--recreate-router]` | `tailscale` サービスを追加してログインし、コンソールを公開して、`HOST_IPS` とサーバー仕様を同期します。`--auth-key` を指定せず、ノードに保存済みの ID がない場合は、キーを(マスク表示で)尋ねます。ターミナルがない場合は尋ねずに失敗します。同じ値で再実行しても何も変更されません。PROXY protocol はデフォルトで有効です(`--no-proxy-protocol` で無効化) |
| `start [--recreate-router]` | サイドカーを起動して再同期します(`setup` の後)。ルーターの手順は `setup` と同じです |
| `stop` | サイドカーを停止します |
| `status [--json]` | コンテナ、ノード、tailnet IPv4、MagicDNS 名、コンソール URL、serve、PROXY protocol |

`mcctl tailscale setup --login browser` は認証キーなしで登録を開始します。表示されたリンクは別のコンピューターで開くことができます。デバイスに tailnet 管理者の承認が必要な場合は、コマンドがその旨を表示します。

`setup` はコンソール URL、ノード名、tailnet IPv4 を出力し、続いて tailnet ホスト名を取得するために `mcctl stop <server> && mcctl start <server>` が必要な実行中サーバーを一覧表示します。これらのサーバーを再作成することはありません。

PROXY protocol(デフォルト): `setup` は `ROUTER_RECEIVE_PROXY_PROTOCOL=true` と `ROUTER_TRUSTED_PROXIES=<sidecar address>/32` を `.env` に書き込み、mc-router がプレイヤーの実際のアドレスを参照できるようにします。信頼するのは `minecraft-net` 上のサイドカーの固定アドレスのみで、サブネット全体を信頼することはありません。固定アドレスがない場合(ネットワークにサブネットが設定されていない場合)は、有効化を拒否して警告を表示します。

ルーターが先、サイドカーが後: `serve.json` に `ProxyProtocol: 2` が設定されるのは、実行中の mc-router に `RECEIVE_PROXY_PROTOCOL=true` が設定され、かつその `TRUSTED_PROXIES` にサイドカーのアドレスが含まれている間のみです。PROXY ヘッダーを想定していないルーターにサイドカーが PROXY ヘッダーを送信すると、すべてのプレイヤー接続が切断されるためです。`setup` と `start` は毎回稼働中のルーターコンテナを読み取り、`PROXY protocol: on`、`waiting for mc-router`、または `off` を出力します。稼働中のルーターが `.env` と異なる場合、ターミナルでは「Recreate mc-router now?」と尋ね(デフォルトは yes。接続中のプレイヤーは数秒間切断されます)、yes の場合はルーターを再作成し、同じ実行内で `ProxyProtocol` を書き込みます。ターミナルがない場合は `--recreate-router` を指定したときのみ再作成し(再作成に失敗した場合でも尋ねることはありません)、それ以外の場合は `docker compose up -d router` を出力します(mcctl のルートディレクトリで実行してください)。その後 `mcctl tailscale start` を実行してください。停止中のルーターがこのために起動されることはないため、先に起動してください。`--no-proxy-protocol` で PROXY を無効にする場合も同様です。まず `serve.json` から PROXY が削除され、その後ルーターが再作成されます。

PROXY 対応以前のインストールでは、`docker-compose.yml` のルーターサービスに `RECEIVE_PROXY_PROTOCOL` と `TRUSTED_PROXIES` がありません。`setup` は `.env` のキーを保持し、PROXY を有効にせずに警告を表示します。`mcctl upgrade` を実行し(この 2 つのエントリがデフォルト無効で追加され、既存の値は変更されません)、その後 `mcctl tailscale start` を実行してください。

API は `POST /api/tailscale/setup` と `POST /api/tailscale/start` で同じフィールドを返します: `proxyProtocol`(PROXY が有効)、`proxyProtocolPending`(要求済みでルーター待ち)、`routerRecreateNeeded`、`routerRecreated`。`start` は `?recreateRouter=true` を受け付けます。

実行中でないサーバーは `setup` と `start` によって再作成(起動はされません)されるため、mc-router とオートスケールによる起動時に tailnet ホスト名が使用されます。実行中のサーバーは一覧表示されるのみです。

`mcctl tailscale status --json` の出力:

```json
{
  "setUp": true,
  "container": "running",
  "backendState": "Running",
  "node": "mcctl",
  "dnsName": "mcctl.tail1.ts.net",
  "tailnetIPv4": "100.64.0.5",
  "consoleUrl": "https://mcctl.tail1.ts.net",
  "httpsCertificates": true,
  "serveConfigured": true,
  "proxyProtocol": false,
  "proxyProtocolPending": false,
  "online": true
}
```

ノードが返せないフィールドは `null` になります。`authUrl` は `backendState` が `NeedsLogin` の間のみ追加されます。`proxyProtocol` が `true` になるのは、`.env` で PROXY が要求され、サイドカーの稼働中の serve 設定が PROXY を送信し、かつ実行中の mc-router がサイドカーを受け入れている間のみです。`proxyProtocolPending` は、要求済みだがまだ有効になっていない間 `true` になります。このときテキスト出力には `waiting for mc-router` と表示され、`mcctl tailscale start` の実行が提案されます。これにより PROXY が有効になるか、mc-router に必要な対応が表示されます。

`mcctl init` にはオプションの Tailscale 手順があります。`--tailscale-key <key>` を指定するとそのキーでセットアップし、`--no-tailscale` を指定するとスキップします。ターミナルがなく、どちらのフラグも指定されていない場合、この手順はスキップされます。セットアップに失敗しても `init` は失敗しません。`mcctl tailscale setup` を再実行してください。

---

## AI リモート管理

### mcctl mcp

Claude Code などの AI クライアントが mcctl-api を通じてサーバーを管理できるように、標準入出力で [MCP](https://modelcontextprotocol.io/) サーバーを起動します。AI クライアントが起動するコマンドなので、通常は自分で実行しません。設定、ツール、セキュリティは [AI リモート管理](../advanced/ai-remote-management.md)を参照してください。

```bash
MCCTL_API_URL=<url> MCCTL_API_KEY=<key> mcctl mcp [--allow-destructive]
```

| オプション | 説明 |
|---|---|
| `--allow-destructive` | [データを失う可能性があるツール](../advanced/ai-remote-management.md#destructive-tools)（削除、ファイル編集、リセット、復元）も提供 |

| 環境変数 | 説明 |
|---|---|
| `MCCTL_API_URL` | mcctl-api のアドレス。HTTPS、または `localhost` への HTTP |
| `MCCTL_API_KEY` | mcctl-api の API キー |

どちらも設定しない場合は、ローカルインストールの mcctl-api を使います。データディレクトリ（`--root` または `MCCTL_ROOT`）の `ecosystem.config.cjs` からポートとキーを読み取り、`127.0.0.1` に接続します。それ以外の場合はどちらも必須で、ローカルの mcctl データディレクトリや Docker がなくても動作し、接続できない場合は stderr にメッセージを出力してコード 1 で終了します。

---

## 監査ログ

### mcctl audit

CLI、API、Web コンソールで実行された操作の監査ログを表示・整理します。詳細、アクション名、設定については[監査ログ](audit-log.md)を参照してください。

```bash
mcctl audit <list|stats|purge> [options]
```

| コマンド | 説明 |
|---------|-------------|
| `list` | エントリを新しい順に表示します: `--limit <n>`(デフォルト 50)、`--action`、`--actor`、`--target`、`--status <status>`(`success` または `failure`)、`--from <date>`、`--to <date>` |
| `stats` | ステータス、アクション、アクター別にエントリ数を集計します |
| `purge` | `--days <n>`(デフォルト 90)より古いエントリ、または `--before <date>` より前のエントリを削除します。`--force` を指定しない限り事前に確認します。`--dry-run` では件数のみを数えます |

---

## グローバルオプションリファレンス {#global-options-reference}

| オプション | 説明 | 例 |
|--------|-------------|---------|
| `--root <path>` | データディレクトリ(デフォルト: `MCCTL_ROOT` または `~/minecraft-servers`) | `mcctl --root /opt/mc status` |
| `--json` | JSON 出力(対応しているコマンドのみ。各コマンドに記載) | `mcctl status --json` |
| `--sudo-password <pwd>` | `create` と `delete` の mDNS エントリ用の sudo パスワード(または [`MCCTL_SUDO_PASSWORD`](#mcctl_sudo_password)) | `mcctl delete myserver --yes --sudo-password "..."` |
| `-h, --help` | ヘルプを表示します(すべてのコマンドで同じページ) | `mcctl --help` |
| `--version` | バージョンを表示します | `mcctl --version` |

値を必要とするオプションは、次の単語(`--seed 123`)または `=` の後(`--seed=123`)から値を受け取ります。`--force`、`--json`、`--yes` などのスイッチは `=true` または `=false` も受け付けます。`--` 以降はすべてそのまま渡されます(`mcctl exec myserver -- say -h`)。

---

## 環境変数

自動化および CI/CD パイプライン向けの環境変数です。

### NO_COLOR

`NO_COLOR` が空でない値に設定されている場合、mcctl は ANSI カラーコードを出力しません([no-color.org](https://no-color.org) を参照)。空の値は無視されます。

### MCCTL_SUDO_PASSWORD

root 権限が必要な操作(mDNS の登録/登録解除)用の sudo パスワードを指定します。

```bash
export MCCTL_SUDO_PASSWORD="your-password"
```

**使用するコマンド**:

- `mcctl create` - avahi-daemon で mDNS ホスト名を登録するため
- `mcctl delete` - mDNS ホスト名の登録解除用

**例（CI/CD）**:

```bash
# GitHub Actions の例
- name: Create Minecraft Server
  env:
    MCCTL_SUDO_PASSWORD: ${{ secrets.SUDO_PASSWORD }}
  run: |
    mcctl create myserver -t PAPER -v 1.21.1
```

!!! warning "セキュリティ"
    sudo パスワードは CI/CD のシークレットを使って安全に保管してください。パスワードをバージョン管理にコミットしないでください。

**代替手段**: `--sudo-password` オプションを直接使用します:

```bash
mcctl create myserver --sudo-password "your-password"
```

### MCCTL_ROOT

`--root` が指定されていない場合に使用されるデータディレクトリです（デフォルト: `~/minecraft-servers`）。

```bash
export MCCTL_ROOT=/opt/minecraft
```
