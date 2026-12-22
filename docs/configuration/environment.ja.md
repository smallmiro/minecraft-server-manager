# 環境変数

プラットフォームで使用されるすべての環境変数の完全なリファレンスです。

## mcctl によるクイック設定

ほとんどの設定は `mcctl config` を使用して構成できます：

```bash
# 現在の設定を表示します
mcctl config myserver

# 設定を変更します
mcctl config myserver MEMORY 8G
mcctl config myserver MOTD "Welcome!"
mcctl config myserver MAX_PLAYERS 50

# よく使う設定のショートカット
mcctl config myserver --cheats        # Enable cheats
mcctl config myserver --no-pvp        # Disable PvP
mcctl config myserver --command-block # Enable command blocks
```

!!! tip "推奨される方法"
    標準的な設定には `mcctl config` を使用してください。CLI でサポートされていない高度なオプションの場合のみ、設定ファイルを直接編集してください。

## Web Console から設定する

管理者は Web Console の **Settings** → **Platform Settings** でプラットフォームの `.env` を編集できます。キーはカードごとにグループ化されており、シークレットは書き込み専用で、保存時には `.env` のみが書き込まれます。保存後、再起動が必要な対象がダイアログに表示されます。サーバーごとの値は各サーバーの **Options** タブで管理します。詳しくは [Platform Settings](../console/web-console.md#platform-settings-admin) を参照してください。

![Platform Settings](../images/platform-settings.png)

---

## グローバル変数 (.env)

これらの変数は `~/minecraft-servers/.env` で設定します。サーバーコンテナに渡されるのは、`servers/global.env` に記載されたキーのみです。各キーを読み取るコンポーネントについては [設定の分類](#setting-classification) を参照してください。

### ネットワーク設定

| 変数 | 説明 | デフォルト | mcctl |
|----------|-------------|---------|-------|
| `HOST_IP` | ホストマシンの IP アドレス | 自動検出 | `mcctl init` |
| `HOST_IPS` | VPN メッシュ用の複数 IP（カンマ区切り） | - | 手動 |
| `DOCKER_GID` | 非 root で動作する mc-router 用の Docker ソケットのグループ ID (1.46+) | `999` | `mcctl init` / `mcctl upgrade` |
| `MINECRAFT_NETWORK` | compose ファイルが参加する Docker ネットワークの名前です。存在しない場合は `mcctl init` が作成します | `minecraft-net` | 手動 |
| `MINECRAFT_SUBNET` | `MINECRAFT_NETWORK` がまだ存在しないときに `mcctl init` が作成する Docker ネットワークのサブネット（デフォルト `172.28.0.0/16`）です。既存のネットワークはそのサブネットを維持します | `172.28.0.0/16` | - |

!!! tip "マルチネットワークアクセス (Tailscale/ZeroTier)"
    LAN と VPN の両方からの接続を許可するには、`HOST_IPS` を使用します。
    ```bash
    # LAN IP + Tailscale IP
    HOST_IPS=192.168.1.100,100.64.0.5
    ```
    詳しい設定方法は **[VPN メッシュネットワークガイド](../advanced/networking.md#vpn-mesh-networks)** を参照してください。[Tailscale サイドカー](../advanced/networking.md#tailscale-sidecar-recommended) を使用する場合は、`mcctl tailscale setup` がサイドカーの tailnet IP を自動的に `HOST_IPS` に追加します。

### サーバーのデフォルト設定

| 変数 | 説明 | デフォルト | mcctl |
|----------|-------------|---------|-------|
| `TZ` | サーバーコンテナのタイムゾーンです。`mcctl init` はテンプレートから `TZ=Asia/Seoul` をコピーするため、ご自身の IANA タイムゾーンを設定してください | `Asia/Seoul` | 手動 |
| `RCON_PASSWORD` | RCON コンソールのパスワードです。`mcctl init` によってランダムに生成されます。変更後はコンテナを再作成してください（`mcctl down && mcctl up`） | ランダム | `mcctl init` |
| `RCON_PORT` | RCON ポート | `25575` | 自動 |
| `EXTRA_ARGS` | まだ `server.yaml` を持たないサーバー向けの追加引数です。`server.yaml` を持つサーバーは常に `config.env` で独自の `EXTRA_ARGS` を設定するため（`world.storage` と `env.EXTRA_ARGS` から生成）、この値は適用されません。この値を継承している実行中のサーバーのワールドが移動する場合、または継承しているサーバーが他のサーバーで使用中のワールドを使うことになる場合、コンソールでの保存は拒否されます（409、対象サーバーを表示） | - | 手動 |

### バックアップ設定

| 変数 | 説明 | デフォルト | mcctl |
|----------|-------------|---------|-------|
| `BACKUP_GITHUB_TOKEN` | GitHub Personal Access Token | - | `mcctl backup init` |
| `BACKUP_GITHUB_REPO` | 対象リポジトリ | - | `mcctl backup init` |
| `BACKUP_GITHUB_BRANCH` | 対象ブランチ | `main` | `mcctl backup init` |
| `BACKUP_AUTO_ON_STOP` | サーバー停止時の自動バックアップ | `false` | `mcctl backup init` |

!!! info "バックアップの設定"
    バックアップ変数を設定したら、次のコマンドで確認してください。
    ```bash
    mcctl backup status
    ```

### 外部アクセスとコンソール

| 変数 | 説明 | デフォルト | mcctl |
|----------|-------------|---------|-------|
| `PLAYIT_SECRET_KEY` | playit.gg エージェントのシークレットキー | - | `mcctl playit setup` |
| `LOG_LEVEL` | mcctl-api のログレベル | `info` | 手動 |
| `BETTER_AUTH_SECRET` | コンソールのログインセッションの署名に使用します。変更すると全員がサインアウトされます | ランダム | `mcctl console init` |
| `BETTER_AUTH_BASE_URL` | 認証コールバック用のコンソールの公開 URL | `http://localhost:<console port>` | 手動 |

### リモートアクセス (Tailscale)

[Tailscale サイドカー](../advanced/networking.md#tailscale-sidecar-recommended) で使用されます。`mcctl tailscale setup` がこれらを書き込み、Platform Settings では **Remote Access (Tailscale)** グループに表示されます。

| 変数 | 説明 | デフォルト | mcctl |
|----------|-------------|---------|-------|
| `TAILSCALE_AUTH_KEY` | サイドカーの初回ログイン用の認証キー（`tskey-...`）です。セットアップで必要になるのは、`tailscale/state` にノード ID が保存されるまでです。シークレットとして扱われます | - | `mcctl tailscale setup`, `mcctl init --tailscale-key` |
| `TAILSCALE_HOSTNAME` | サイドカーの tailnet 上の名前（小文字の DNS ラベル 1 つ）です。MagicDNS 名は `<name>.<tailnet>.ts.net` になります | `mcctl` | `mcctl tailscale setup --hostname` |
| `TAILSCALE_CONSOLE_URL` | tailnet 上のコンソールの `https://<MagicDNS name>` です。コンソールはこのオリジンからのサインインのみを受け付けます | - | `setup` と `start` が書き込み |
| `TAILSCALE_IPV4` | `minecraft-net` 上のサイドカーの固定アドレスで、ネットワークのサブネットで使用可能な最後のアドレスです（`172.28.0.0/16` の場合は `172.28.255.254`）。未設定の場合、compose サービスは `172.28.255.254` にフォールバックします | - | `setup` が書き込み |
| `ROUTER_RECEIVE_PROXY_PROTOCOL` | mc-router が PROXY プロトコルヘッダーを読み取れるようにします（ルーターの `RECEIVE_PROXY_PROTOCOL`） | `false` | `setup` が書き込み |
| `ROUTER_TRUSTED_PROXIES` | mc-router が PROXY ヘッダーを受け付けるアドレス（ルーターの `TRUSTED_PROXIES`）です。`<TAILSCALE_IPV4>/32` のみ、つまりサイドカーだけを指定し、サブネット全体は指定しません | 空 | `setup` が書き込み |

!!! note "ルーターは起動時に環境変数を読み込みます"
    2 つの `ROUTER_*` キーの変更は、mc-router を再作成した後にのみ反映されます。`mcctl tailscale start --recreate-router` を実行するか、mcctl ルートで `docker compose up -d router` を実行してください。サイドカーは、実行中のルーターが PROXY ヘッダーを受け付けるようになってから送信を開始します。[PROXY プロトコル](../advanced/networking.md#real-player-ip-addresses-proxy-protocol) を参照してください。

### mcctl-api の制限値

mcctl-api は起動時に `.env` からこれらのキーを読み込みます。変更を反映するには `mcctl console service restart --api` を実行してください。コンソールのワールドアップロードルートも `.env` から `WORLD_UPLOAD_MAX_SIZE` を読み込むため、変更後は `mcctl console service restart --console` も実行してください。Platform Settings では **Unknown** に表示されます。

| 変数 | 説明 | デフォルト |
|----------|-------------|---------|
| `WORLD_UPLOAD_MAX_SIZE` | `POST /api/worlds/upload` が受け付けるワールド ZIP の最大サイズ（バイト） | `1073741824` (1 GiB) |
| `WORLD_EXTRACT_MAX_SIZE` | ワールド ZIP 展開時の非圧縮サイズ合計の上限（バイト） | `5368709120` (5 GiB) |
| `WORLD_EXTRACT_MAX_ENTRIES` | ワールド ZIP に含められるエントリ数の上限 | `100000` |
| `STATS_ANALYZE_TIMEOUT_MS` | 鉱石・ブロック統計スキャンの制限時間（ミリ秒） | `600000` (10 min) |
| `SWAGGER_ENABLED` | `true` にすると、`NODE_ENV=production` でも `/docs` で API ドキュメントを提供します（開発環境では常に有効） | - |

### 設定の分類 {#setting-classification}

`.env` の各キーには必ず 1 つのステータスがあり、テンプレートに含まれているかどうかではなく、実際にそのキーを読み取るコードによって決まります。コンソールの **Settings** ページ（管理者のみ）にも同じ分類が表示されます。[Platform Settings](../console/web-console.md#platform-settings-admin) を参照してください。

!!! info "サーバーコンテナに渡される `.env` キー"
    サーバーは `env_file: [../global.env, config.env]` を読み込みます。Docker Compose は、`servers/global.env` にある値なしの 4 つのキー（`TZ`、`EXTRA_ARGS`、`RCON_PASSWORD`、`RCON_PORT`）に `.env` の値を設定します。`BACKUP_GITHUB_TOKEN` や `PLAYIT_SECRET_KEY` を含むその他のプラットフォームキーは、コンテナには渡されません。別のキーをすべてのサーバーに渡すには、そのキー名を `servers/global.env` に追加してください。`.env` のすべてのキーは、起動時に `mcctl-api` の環境に読み込まれます。

    WSL を含む Linux の新規インストールでは、実行ユーザーの数値の `UID` と `GID` がどちらも 0 以外の場合、`mcctl init` がそれらを `servers/global.env` に直接書き込みます。これにより、サーバーが共有ワールドディレクトリに書き込めるようになります。既存のインストールでは設定が維持されます。サーバーの `config.env` は、そのサーバーに対してのみデフォルトを上書きします。

!!! warning "以前のバージョンからのアップグレード"
    この変更より前に作成されたサーバーは、`.env` 全体（`- ../../.env`）を読み込みます。`mcctl upgrade` は `servers/global.env` を作成し、既存のサーバーの参照先をそこに切り替えます。コンテナは再作成されるまで古い環境を保持するため、その後に各サーバーで `mcctl stop <name> && mcctl start <name>` を実行してください。`.env` 経由で渡されることを前提としていたキー（上記の 4 つ以外）は、`servers/global.env` に追加する必要があります。

| ステータス | 意味 | コンソールでの編集 |
|--------|---------|---------------------|
| Editable | サポート対象、型付きの入力コントロール | 可 |
| Read-only | サポート対象だが、UI からの変更は安全でない | 不可（CLI のみ） |
| Runtime-managed (PM2) | `ecosystem.config.cjs` によって注入される | 不可（`mcctl console init`） |
| Legacy | 現在のコードでは読み取られない | 削除のみ |
| Unknown | mcctl が認識しない | 詳細エディター |

**編集可能なキー**

| キー | 利用元 | 適用範囲 |
|-----|----------|-------------|
| `HOST_IP`, `HOST_IPS` | `mcctl create`、`mcctl init --reconfigure`、以降の mcctl によるサーバーへのあらゆる変更 | `next-create`: 次回の `mcctl create` で使用されます。既存のサーバーは、次に mcctl がそのファイルを書き換えたときに新しいアドレスを nip.io ホスト名に反映します。`mcctl init --reconfigure` はすべてのサーバーを再生成します。適用するにはサーバーを停止してから起動してください |
| `DOCKER_GID` | compose の `router.group_add` | `router`: `mcctl router start`（`mcctl router restart` では適用されません） |
| `TZ`, `EXTRA_ARGS` | すべてのサーバーコンテナ（`servers/global.env`）。`EXTRA_ARGS` は `server.yaml` のないサーバーにのみ渡されます | `servers`: 各サーバーを停止してから起動 |
| `RCON_PASSWORD`（シークレット）, `RCON_PORT` | すべてのサーバーコンテナ（`servers/global.env`）、CLI の `rcon` | `servers` |
| `BACKUP_GITHUB_TOKEN`（シークレット）, `BACKUP_GITHUB_REPO`, `BACKUP_GITHUB_BRANCH` | CLI と mcctl-api のバックアップ（`GitWorldBackupAdapter` は操作のたびに `.env` を再読み込みします） | `none`: 次回のバックアップ操作 |
| `BACKUP_AUTO_ON_STOP` | `mcctl stop <server>`、API/コンソールからの停止 | `none`: 次回の停止 |
| `PLAYIT_SECRET_KEY`（シークレット） | compose の `playit` サービス（`SECRET_KEY`） | `playit`: playit を停止してから起動 |
| `TAILSCALE_AUTH_KEY`（シークレット）, `TAILSCALE_HOSTNAME` | compose の `tailscale` サービス（`TS_AUTHKEY`、`TS_HOSTNAME`） | `tailscale`: コンテナが再作成されるよう、サイドカーを停止してから起動します（`mcctl tailscale stop && mcctl tailscale start`）。`TAILSCALE_HOSTNAME` は `TAILSCALE_CONSOLE_URL` も書き換えます |
| `LOG_LEVEL` | **mcctl-api のみ**（dotenv、cwd = MCCTL_ROOT） | `api` |
| `BETTER_AUTH_SECRET`（シークレット、削除不可）, `BETTER_AUTH_BASE_URL` | mcctl-console は起動時に `.env` からこれら 2 つの認証キーを読み込みます。空でない値が使用されるのは、`ecosystem.config.cjs` がそのキーを定義しなくなった場合のみです（定義されている間は ecosystem の値が優先され、`.env` と異なる場合は警告がログに記録されます）。`mcctl upgrade` はこれらを `.env` に移動します。シークレットを変更すると全員がサインアウトされます。ベース URL が未設定の場合は `http://localhost:<console port>` になります | `console`: `mcctl console service restart --console` |

**読み取り専用のキー**: `TAILSCALE_CONSOLE_URL`（`mcctl tailscale setup` と `start` が書き込み）と `TAILSCALE_IPV4`（`setup` が書き込み、`start` は読み取りのみ）、`ROUTER_RECEIVE_PROXY_PROTOCOL` と `ROUTER_TRUSTED_PROXIES`（`setup` が書き込み、適用範囲 `router`: mc-router の再作成時に反映）、`MINECRAFT_NETWORK`（`mcctl init` が指定された名前のネットワークを作成します。名前を変更するには、`mcctl down` を実行し、`docker network create <name>` を実行して `.env` を編集してから、`mcctl up` を実行します）、`MINECRAFT_SUBNET`（`mcctl init` がネットワークを作成するときにのみ使用され、既存のネットワークはそのサブネットを維持します）、`COMPOSE_PROJECT_NAME`（変更すると既存のコンテナとネットワークが孤立します。CLI のみ）。

**ランタイム管理 (PM2)**: `AUTH_MODE`（api）は `ecosystem.config.cjs` から提供されます。変更するには `mcctl console init` を再実行してください。以前のバージョンで生成された ecosystem ファイルは `BETTER_AUTH_SECRET` と `BETTER_AUTH_BASE_URL` も注入します。そこで定義されている間は ecosystem の値が `.env` より優先され、Platform Settings では読み取り専用として表示されます。`mcctl upgrade` を実行して両方を `.env` に移動し（シークレットは維持されるためセッションは有効なままで、バックアップとして `ecosystem.config.cjs.bak-<timestamp>` が書き込まれます）、その後 `mcctl console service restart --console` を実行してください。


**レガシー**: `API_ACCESS_MODE`、`BETTER_AUTH_TRUSTED_ORIGINS`、`BETTER_AUTH_URL`、`MCCTL_API_IMAGE`、`MCCTL_CONSOLE_IMAGE`、`MCCTL_CONSOLE_PORT`、`MCCTL_CORS_ORIGIN`、`MCCTL_JWT_EXPIRY`、`MCCTL_JWT_SECRET`、`NEXTAUTH_SECRET`、`NEXTAUTH_URL`、`DEFAULT_MEMORY`、`DEFAULT_VERSION`。`DEFAULT_MEMORY` と `DEFAULT_VERSION` は、どの作成処理でも読み取られません。

**不明**: mcctl が認識しないキーです。起動時に mcctl-api に読み込まれますが、Minecraft サーバーに渡されるのは、その名前が `servers/global.env` に記載されている場合のみです。

名前が `SECRET`、`TOKEN`、`PASSWORD`、`PASSWD`、`CREDENTIAL`、`PRIVATE` に一致するか、`_KEY` で終わるレガシーキーおよび不明なキーは、シークレットとして扱われ、表示されることはありません。

!!! note "再起動では `.env` は再読み込みされません"
    `docker compose restart` と `mcctl router restart` は `.env` を再読み込みしません。コンテナが再作成されるよう、停止してから起動する（または `mcctl router start` を使用する）ようにしてください。

---

## サーバー変数 (config.env)

これらの変数はサーバーごとに設定します。管理には `mcctl config` を使用してください。mcctl はサーバーの [server.yaml](server-yaml.md) から `config.env` を書き出します。手動で編集した内容は、次に mcctl がサーバーを変更するときに `server.yaml` に取り込まれます。

### 値のルール {#value-rules}

`config.env` は、Docker Compose が env ファイルを読み込むのと同じ方法で読み込まれます。

- 1 行につき 1 つの `KEY=value` を記述します。mcctl は複数行にまたがる値をサポートしていません。`=` を含まない後続の行は値の一部になりません。
- 引用符で囲まれていない値では、スペースの後に続く `#` 以降がコメントになります。`MOTD=Hi #1` は `Hi` を設定します。このような値は引用符で囲む（`MOTD='Hi #1'`）か、自動的に引用符で囲んでくれる `mcctl config` で設定してください。
- 同じキーが 2 回出現した場合は、最後の行が優先されます。
- mcctl は、制御文字を含む値や引用符で始まる値、および `$`、` #`、または先頭・末尾のスペースを含み、かつ `'` を含むか `\` で終わる値を拒否します。

### 必須設定

| 変数 | 説明 | デフォルト | mcctl コマンド |
|----------|-------------|---------|---------------|
| `EULA` | Minecraft EULA に同意 | `TRUE` | 自動設定 |
| `TYPE` | サーバータイプ | `PAPER`（`mcctl create` の場合。Web Console のフォームは `VANILLA` で始まります） | `mcctl create -t TYPE` |
| `VERSION` | Minecraft のバージョン | `LATEST` | `mcctl config <server> VERSION` |

### メモリ設定

| 変数 | 説明 | デフォルト | mcctl コマンド |
|----------|-------------|---------|---------------|
| `MEMORY` | JVM ヒープメモリ | `4G`（modpack タイプは `6G`） | `mcctl config <server> MEMORY` |
| `INIT_MEMORY` | 初期ヒープサイズ | `MEMORY` と同じ | 手動 |
| `MAX_MEMORY` | 最大ヒープサイズ | `MEMORY` と同じ | 手動 |
| `JVM_OPTS` | 追加の JVM オプション | - | 手動 |
| `JVM_DD_OPTS` | JVM の -D オプション | - | 手動 |

**例 - メモリの設定**:

```bash
mcctl config myserver MEMORY 8G
mcctl stop myserver && mcctl start myserver
```

### サーバープロパティ

これらは Minecraft の `server.properties` に直接対応します。デフォルトは新しいサーバーに適用される値で、`mcctl create` がテンプレートから `config.env` に書き込む値、それ以外の場合はイメージのデフォルトです。

| 変数 | 説明 | デフォルト | mcctl コマンド |
|----------|-------------|---------|---------------|
| `MOTD` | サーバーメッセージ | `Welcome to <name>! Your adventure begins here.` | `mcctl config <server> MOTD` |
| `MAX_PLAYERS` | 最大プレイヤー数 | `20` | `mcctl config <server> MAX_PLAYERS` |
| `DIFFICULTY` | ゲームの難易度 | `normal` | `mcctl config <server> DIFFICULTY` |
| `MODE` | デフォルトのゲームモード（`survival`、`creative`、`adventure`、`spectator`）。イメージが読み取るのは `GAMEMODE` ではなく `MODE` です | `survival` | `mcctl config <server> MODE` |
| `LEVEL` | ワールド/レベル名 | 自動設定 | `mcctl config <server> LEVEL` |
| `SEED` | ワールド生成シード | ランダム | `mcctl create -s SEED` |
| `PVP` | PvP を有効化 | `true` | `mcctl config <server> --pvp/--no-pvp` |
| `HARDCORE` | ハードコアモード | `false` | `mcctl config <server> HARDCORE` |
| `ALLOW_FLIGHT` | 飛行を許可 | `false` | `mcctl config <server> ALLOW_FLIGHT` |
| `SPAWN_PROTECTION` | スポーン保護の半径 | `0` | `mcctl config <server> SPAWN_PROTECTION` |
| `VIEW_DISTANCE` | 描画距離（チャンク） | `10` | `mcctl config <server> VIEW_DISTANCE` |
| `SIMULATION_DISTANCE` | シミュレーション距離 | `10` | `mcctl config <server> SIMULATION_DISTANCE` |
| `ONLINE_MODE` | Mojang で認証 | `true` | `mcctl config <server> ONLINE_MODE` |
| `ENABLE_COMMAND_BLOCK` | コマンドブロックを有効化 | `false` | `mcctl config <server> --command-block` |
| `FORCE_GAMEMODE` | デフォルトのゲームモードを強制 | `false` | `mcctl config <server> FORCE_GAMEMODE` |
| `ENABLE_WHITELIST` | ホワイトリストを有効化 | `false` | `mcctl whitelist <server> on` |

**例 - ゲーム設定の構成**:

```bash
mcctl config myserver DIFFICULTY hard
mcctl config myserver MODE survival
mcctl config myserver MAX_PLAYERS 30
mcctl config myserver --no-pvp
```

### ワールド設定

| 変数 | 説明 | デフォルト | mcctl コマンド |
|----------|-------------|---------|---------------|
| `LEVEL_TYPE` | ワールドタイプ | `DEFAULT` | `mcctl config <server> LEVEL_TYPE` |
| `GENERATOR_SETTINGS` | フラットワールドのプリセット | - | 手動 |
| `WORLD` | URL からワールドをダウンロード | - | `mcctl create -u URL` |
| `WORLD_INDEX` | ワールド ZIP 内のパス | `/` | 手動 |

### Mod/プラグイン設定

| 変数 | 説明 | デフォルト | mcctl コマンド |
|----------|-------------|---------|---------------|
| `MODRINTH_PROJECTS` | Modrinth の Mod スラッグ | - | `mcctl config <server> MODRINTH_PROJECTS` |
| `MODRINTH_DOWNLOAD_DEPENDENCIES` | 依存関係のダウンロード（`none`、`required`、`optional`。イメージのデフォルトは `none`） | `required` | `mcctl config <server> MODRINTH_DOWNLOAD_DEPENDENCIES` |
| `CF_API_KEY` | CurseForge API キーです。`java8` などの Java 17 より前のイメージタグを使う場合、または独自のキーを使う場合にのみ必要です。`.env` にのみ設定されたキーはサーバーに渡されません | - | `mcctl config <server> CF_API_KEY` |
| `CURSEFORGE_FILES` | CurseForge のプロジェクトスラッグ | - | `mcctl config <server> CURSEFORGE_FILES` |
| `SPIGET_RESOURCES` | Spigot のリソース ID | - | `mcctl config <server> SPIGET_RESOURCES` |
| `MODS` | Mod のダウンロード URL | - | 手動 |
| `PLUGINS_SYNC_UPDATE` | プラグインの自動更新 | `false` | 手動 |

**例 - Mod の追加**:

```bash
# パフォーマンス向上 Mod を導入した Fabric サーバー
mcctl config myserver MODRINTH_PROJECTS "fabric-api,lithium,sodium"
mcctl config myserver MODRINTH_DOWNLOAD_DEPENDENCIES required
mcctl stop myserver && mcctl start myserver
```

### サーバーオペレーター

| 変数 | 説明 | デフォルト | mcctl コマンド |
|----------|-------------|---------|---------------|
| `OPS` | オペレーターのユーザー名 | - | `mcctl op <server> add <player>` |
| `OPS_FILE` | ops ファイルのパス | - | 手動 |
| `WHITELIST` | ホワイトリストに登録されたプレイヤー | - | `mcctl whitelist <server> add <player>` |
| `WHITELIST_FILE` | ホワイトリストファイルのパス | - | 手動 |

**例 - オペレーターの管理**:

```bash
# オペレーターを追加します
mcctl op myserver add Steve

# オペレーターを一覧表示します
mcctl op myserver list

# オペレーターを削除します
mcctl op myserver remove Steve
```

### パフォーマンスチューニング

| 変数 | 説明 | デフォルト | mcctl コマンド |
|----------|-------------|---------|---------------|
| `USE_AIKAR_FLAGS` | Aikar の JVM フラグを使用 | `false` | `mcctl config <server> USE_AIKAR_FLAGS` |
| `MAX_TICK_TIME` | 1 ティックあたりの最大ミリ秒 | `60000` | 手動 |
| `NETWORK_COMPRESSION_THRESHOLD` | 圧縮のしきい値 | `256` | 手動 |
| `ENTITY_BROADCAST_RANGE_PERCENTAGE` | エンティティの描画距離 % | `100` | 手動 |

**例 - パフォーマンス最適化の有効化**:

```bash
mcctl config myserver USE_AIKAR_FLAGS true
mcctl stop myserver && mcctl start myserver
```

### コンテナ設定

| 変数 | 説明 | デフォルト | mcctl コマンド |
|----------|-------------|---------|---------------|
| `UID` | ファイル権限用のユーザー ID | init で設定された場合は Linux のユーザー ID、それ以外は `1000` | サーバーごとに上書き |
| `GID` | ファイル権限用のグループ ID | init で設定された場合は Linux のグループ ID、それ以外は `1000` | サーバーごとに上書き |
| `SKIP_CHOWN_DATA` | 所有権の変更をスキップ | `false` | 手動 |
| `TZ` | コンテナのタイムゾーン | `.env` から（`servers/global.env`） | 手動 |
| `ENABLE_RCON` | RCON を有効化 | `true` | 自動 |
| `RCON_PASSWORD` | RCON パスワード | グローバル .env から | 自動 |

### デバッグ

| 変数 | 説明 | デフォルト | mcctl コマンド |
|----------|-------------|---------|---------------|
| `DEBUG` | デバッグ出力を有効化 | `false` | 手動 |
| `DEBUG_EXEC` | exec コマンドのデバッグ | `false` | 手動 |
| `DEBUG_MEMORY` | メモリ使用量のデバッグ | `false` | 手動 |

---

## 監査ログの変数 {#audit-log-variables}

監査ログの動作を制御するため、これらは `~/minecraft-servers/.env` で設定します。mcctl-api は起動時にこれらを読み込みます。CLI はシェル環境からのみ読み込みます。

| 変数 | 説明 | デフォルト | 管理方法 |
|----------|-------------|---------|------------|
| `AUDIT_AUTO_CLEANUP` | 古い監査ログを自動的に削除 | `true`（`false` に設定しない限り有効） | 手動 |
| `AUDIT_RETENTION_DAYS` | 監査ログの保持日数 | `90` | 手動 |

**AUDIT_AUTO_CLEANUP**:
- 未設定、または `false` 以外の値（デフォルト）: データベースを開いたとき、および新しいエントリが記録される間（新しいエントリ 100 件ごと、または前回のクリーンアップから 24 時間経過した時点）に、`AUDIT_RETENTION_DAYS` より古いログを削除します
- `false`: 自動クリーンアップを行いません（`mcctl audit purge` による手動削除のみ）

!!! warning "アップグレード時の注意"
    以前は自動クリーンアップが無効でした。アップグレード後の初回起動時に、90 日より古い監査ログが削除されます。保持するには、mcctl-api を再起動する前に `.env` で `AUDIT_AUTO_CLEANUP=false` を設定するか、`AUDIT_RETENTION_DAYS` の値を増やしてください。

**AUDIT_RETENTION_DAYS**:
- 自動クリーンアップまで監査ログを保持する日数
- デフォルト: 90 日（無効な値の場合も 90 にフォールバックします）
- 推奨: コンプライアンス要件に応じて 30～180 日
- 本番環境: 90 日以上

**データベースの場所**:
```
~/minecraft-servers/data/audit.db
```

**例**:
```bash
# カスタム保持ポリシーを設定します（クリーンアップはデフォルトで有効です）
echo "AUDIT_RETENTION_DAYS=180" >> ~/minecraft-servers/.env

# または監査ログを無期限に保持します
echo "AUDIT_AUTO_CLEANUP=false" >> ~/minecraft-servers/.env

# 適用するには mcctl-api を再起動します
mcctl console service restart --api
```

---

## mc-router の変数

これらは `~/minecraft-servers/docker-compose.yml` の `router` サービスの `environment` ブロックで設定します。mc-router はこれらを `.env` から読み込みません。

| 変数 | 説明 | デフォルト | 管理方法 |
|----------|-------------|---------|------------|
| `IN_DOCKER` | Docker モードを有効化 | `true` | 自動 |
| `AUTO_SCALE_UP` | 接続時にサーバーを自動起動 | `true` | 手動 |
| `AUTO_SCALE_DOWN` | アイドル状態のサーバーを自動停止 | `true` | 手動 |
| `AUTO_SCALE_DOWN_AFTER` | アイドルタイムアウト | `10m` | 手動 |
| `DOCKER_TIMEOUT` | サーバー起動のタイムアウト（Go の duration 形式、例: `120s`） | `120s` | 手動 |
| `AUTO_SCALE_ASLEEP_MOTD` | スリープ中のサーバーの MOTD | `§e§lServer is sleeping§r\n§7Connect to wake up!` | 手動 |
| `API_BINDING` | 管理 API のバインド先 | `:8080` | 自動 |

サーバーの [server.yaml](server-yaml.md) では、`routing.autoScale` がそのサーバーの `AUTO_SCALE_UP` と `AUTO_SCALE_DOWN` を上書きし、`routing.asleepMotd` が `AUTO_SCALE_ASLEEP_MOTD` を上書きします。接続時にサーバーを起動するには、ここで `AUTO_SCALE_UP` を `true` に設定しておく必要もあります。

**mc-router の設定を変更した後**:

```bash
mcctl router start
```

`mcctl router start` は編集したファイルからコンテナを再作成します。`mcctl router restart` では古い設定が維持されます。`mcctl upgrade` はこのファイル内のルーターのイメージタグを変更し、不足しているキー（`group_add`、`logging`、`io.mcctl.role` ラベル、PROXY の環境変数エントリ）を追加するだけで、既存の値は変更しないため、編集内容は保持されます。

---

## シェル変数

これらは `.env` からではなく、mcctl を実行するシェル（または PM2）の環境から読み込まれます。

| 変数 | 説明 | デフォルト |
|----------|-------------|---------|
| `MCCTL_ROOT` | `mcctl`、mcctl-api、mcctl-console が使用するプラットフォームディレクトリです。`--root <path>` で 1 回のコマンドに限り上書きできます | `~/minecraft-servers` |
| `MCCTL_SUDO_PASSWORD` | CLI が `/etc/avahi/hosts` に `<server>.local` を追加・削除する際に使用する sudo パスワードです。`--sudo-password` で上書きできます | - |

`PLATFORM_PATH` は読み込まれなくなりました。`MCCTL_ROOT` を使用してください。

---

## 設定例

### サバイバルサーバー

```bash
# サーバーを作成します
mcctl create survival -t PAPER -v 1.21.1

# Configure
mcctl config survival MOTD "Survival Server - Good luck!"
mcctl config survival DIFFICULTY hard
mcctl config survival MODE survival
mcctl config survival MAX_PLAYERS 30
mcctl config survival --pvp
mcctl config survival USE_AIKAR_FLAGS true
mcctl config survival VIEW_DISTANCE 12

# 再起動して反映します
mcctl stop survival && mcctl start survival
```

### クリエイティブサーバー

```bash
# サーバーを作成します
mcctl create creative -t VANILLA -v 1.21.1

# Configure
mcctl config creative MOTD "Creative Mode - Build freely!"
mcctl config creative DIFFICULTY peaceful
mcctl config creative MODE creative
mcctl config creative MAX_PLAYERS 20
mcctl config creative SPAWN_PROTECTION 0
mcctl config creative --command-block

# 再起動して反映します
mcctl stop creative && mcctl start creative
```

### Mod サーバー（Forge）

```bash
# サーバーを作成します
mcctl create modded -t FORGE -v 1.20.4

# Configure
mcctl config modded MOTD "Modded Server - Enhanced Experience"
mcctl config modded DIFFICULTY normal
mcctl config modded MODE survival
mcctl config modded MEMORY 8G
mcctl config modded USE_AIKAR_FLAGS true

# Mod を追加します（Java 17+ イメージでは CF_API_KEY は任意）
mcctl config modded CURSEFORGE_FILES "jei,journeymap,create"

# 再起動して反映します
mcctl stop modded && mcctl start modded
```

### Mod サーバー（Fabric）

```bash
# サーバーを作成します
mcctl create fabric -t FABRIC -v 1.21.1

# Configure
mcctl config fabric MOTD "Fabric Server - Performance Mods"
mcctl config fabric DIFFICULTY normal
mcctl config fabric MODE survival
mcctl config fabric MEMORY 6G

# Modrinth から Mod を追加します
mcctl config fabric MODRINTH_PROJECTS "fabric-api,lithium,sodium,starlight"
mcctl config fabric MODRINTH_DOWNLOAD_DEPENDENCIES required

# 再起動して反映します
mcctl stop fabric && mcctl start fabric
```

---

## 変数の展開

設定ファイルを直接編集する場合、他の変数を参照できます。

```bash
# .env
HOST_IP=192.168.1.100

# config.env
MOTD=Connect via ${HOST_IP}
```

これは手作業で記述した行にのみ有効です。`mcctl config`、Web Console、または `server.yaml` で設定した値はシングルクォートで囲んで書き込まれるため、`${...}` は文字どおりの値として残ります。`TYPE`、`VERSION`、`MEMORY`、`LEVEL`、`PLAYIT_DOMAIN`、`EXTRA_ARGS`、およびサーバーイメージには `${...}` を使用しないでください。mcctl はそのような値を `server.yaml` に取り込めません。

## 関連項目

- **[サーバータイプ](server-types.md)** - タイプ別の設定
- **[CLI コマンド](../cli/commands.md)** - mcctl の完全なリファレンス
- **[itzg/minecraft-server ドキュメント](https://docker-minecraft-server.readthedocs.io/)** - 変数の完全なリファレンス
