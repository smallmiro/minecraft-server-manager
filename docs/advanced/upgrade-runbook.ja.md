# アップグレード手順書 (全リリース共通)

すべてのリリースで同じ手順です。システム全体 (CLI、API、Console、プラットフォーム設定、ルーター、サーバー、マップ) を決まった順序でアップグレードします。バージョンに依存せず、変わるのは `NEW` 変数だけです。リリース固有の注意事項については、先にそのリリースの [CHANGELOG](https://github.com/smallmiro/minecraft-server-manager/blob/main/CHANGELOG.md) とリリースノートを読んでください。

!!! warning "最初にお読みください"
    - `mcctl update` はパッケージ (CLI/API/Console/shared) をアップグレードし、サーバーイメージを pull します (ステップ 5)。**`mcctl upgrade` は実行しません** (`.env`、`servers/_template`、ルートの compose のルーター)。`mcctl upgrade` は別途実行してください。
    - すべてのコマンドは、**PM2 が使用しているのと同じ Node バージョン** のシェルで実行してください (ステップ 0)。異なる場合、ネイティブモジュール `better-sqlite3` で ABI の不一致が発生し、Console が 500 を返すことがあります。

## v3.0.0 アップグレードスクリプト {#v300-upgrade-script}

v2.x から v3.0.0 へのアップグレードでは、`scripts/upgrade-v3.sh` が以下のステップを順に実行し、各変更の前に確認を求めます。まず内容を確認してから実行してください:

```bash
# 1. ドライラン: チェックを行い計画を表示します（変更は行いません）
curl -fsSL https://raw.githubusercontent.com/smallmiro/minecraft-server-manager/main/scripts/upgrade-v3.sh | bash -s -- --dry-run
# 2. 本番実行（各変更の前に確認します）
curl -fsSL https://raw.githubusercontent.com/smallmiro/minecraft-server-manager/main/scripts/upgrade-v3.sh | bash
```

実行前にスクリプトを読むには:

```bash
curl -fsSLO https://raw.githubusercontent.com/smallmiro/minecraft-server-manager/main/scripts/upgrade-v3.sh
less upgrade-v3.sh
bash upgrade-v3.sh --dry-run
```

`bash` にパイプしても安全です。質問はターミナルから読み取られ、スクリプトが起動するすべてのコマンドには空の入力が渡され、途中で中断されたダウンロードは何も実行しません。Linux と macOS (bash 3.2) がサポートされています。ターミナルがなく `--yes` も指定されていない場合、変更を伴うステップはスキップされます。全出力は `upgrade.log` にも書き込まれます (バックアップフォルダー内、ドライランの場合は一時フォルダー内)。

| オプション | 意味 |
|---|---|
| `--root <dir>` | プラットフォームのルート (デフォルトは `$MCCTL_ROOT`、未設定なら `~/minecraft-servers`) |
| `--yes` | 確認せず、各質問のデフォルトの回答を使用します |
| `--dry-run` | チェックして計画を表示します。何も変更しません |
| `--skip-update` | `mcctl update` を実行しません (CLI が更新済み、またはローカルビルドの場合) |
| `--remove-scripts` | バックアップ後に、確認せず `<root>/scripts` を削除します |
| `--help` | オプションを表示します |

最初のステップの前に、スクリプトは `mcctl --version` と `npm view @minecraft-docker/mcctl version` を読み取ります。CLI がすでに 3.x の場合、更新はスキップされます。npm の `latest` が 3.x でない場合は停止します (v3 ビルドで `--skip-update` を使用してください)。

| ステップ | 内容 | 種類 (デフォルトの回答) |
|---|---|---|
| 0 事前チェック | ルートのファイル、`which -a mcctl` と最初のものが `npm prefix -g` の下にあるかどうか、PM2 とシェルの Node の比較、バックアップ用の git 2.31、`scripts/*.sh` または `player lookup\|uuid` を呼び出す cron とタイマー、macOS の `mcctl console` に関する注意 | 自動、読み取りのみ |
| 1 バックアップ | [ステップ 1](#1-backup) のファイルと `<root>/scripts` を `<root>/backups/upgrade-v3-<time>/` にコピーします。任意で `mcctl backup push` | 任意 (yes、push: no) |
| 2 更新 | `mcctl update --yes` (サーバーイメージも pull します) を実行し、バージョンが 3.x であることを確認します | 任意 (yes) |
| 3 アップグレード | `mcctl upgrade --dry-run` を表示し、続いて `mcctl upgrade --non-interactive` を実行します | 任意 (yes) |
| 4 `<root>/scripts` | フォルダーを保持または削除します (バックアップ後のみ。リンクの場合はリンクが解除されます) | 任意 (保持) |
| 5 `ecosystem.config.cjs` | v2.32.0 より前の場合は古い `AUTH_MODE` の値を書き換えます ([4-1](#4-1-upgrading-to-v2320-or-later-check-the-console-access-mode-633))。mcctl-api に `kill_timeout` を追加します ([4-2](#pm2-kill-timeout))。その後 `mcctl console service restart --console --force` を実行します | 任意 (AUTH_MODE: no、kill_timeout: `BACKUP_AUTO_ON_STOP=true` の場合は yes、再起動: yes) |
| 6 ServerSpec | `mcctl migrate spec --all --dry-run` を表示し、任意で実行します | 任意 (no) |
| 7 ワールド | `mcctl world list` を表示し、重複または警告の行を強調表示します | 自動 |
| 7b 停止中のサーバー | 実行中のサーバー (ご自身で再起動してください) と、compose サービスが指定するローカルイメージですでに動作する停止中のサーバー (`up to date`) を一覧表示します。yes の場合、それ以外の停止中のサーバーをそれぞれ `docker compose up --no-start --no-deps mc-<server>` で再作成し、次回の起動時に pull したイメージが使われるようにします。それ以外の場合は、サマリーにそれらのコマンドが表示されます。該当するサーバーがない場合は質問しません | 任意 (no) |
| 8 検証 | `mcctl --version`、`docker compose config -q`、PM2 のステータス、PM2 の mcctl-api の `kill_timeout` が `ecosystem.config.cjs` の値と一致すること、API の `/health` (`ecosystem.config.cjs` が存在する場合のみ) | 自動 |
| 9 サマリー | 各ステップの結果、残っている作業 (古いバージョンのままの mcctl インストールを含む)、ロールバック、ログのパス | 自動 |

ステップ 2 がスキップされた場合 (no と回答した場合、またはターミナルがなく `--yes` も指定されていない場合) または失敗した場合、スクリプトは以降のステップを実行せず、"The upgrade did not finish" と表示して停止します。以降のステップには v3 CLI が必要なためです。原因を解消してから、スクリプトを再実行してください。バックアップまたは `mcctl upgrade` が失敗した場合も同様に停止します。いずれかのステップが失敗すると、終了コードは 1 になります。

ステップ 0 では、更新が実行される予定で、かつ `PATH` 上の最初の `mcctl` が `npm prefix -g` の下にない場合も、何も変更する前に停止します。`mcctl update` は `npm install -g` でインストールするため、別のインストールを更新してしまうからです。PM2 の Node の bin ディレクトリを `PATH` の先頭に置き (たとえば `nvm use 22`、または `ecosystem.config.cjs` の `interpreter` のディレクトリ)、スクリプトを再実行してください。`--skip-update` を指定すると、このチェックはスキップされます。

v2 CLI でドライランを行う場合、`mcctl upgrade --dry-run` のプレビューは現在インストールされている v2 CLI の計画です。v3 の計画は更新後に表示されます。

ステップ 5 では `ecosystem.config.cjs` を `node` で読み込み (つまり PM2 と同様にファイルを実行します)、mcctl-api の `name:` 行が単独の行で `name: 'mcctl-api',` となっている場合にのみ編集し、再度読み込んで結果を確認し、確認に失敗した場合は元のファイルに戻します (その場合は再起動しません)。シンボリックリンクや 1 行で書かれたアプリオブジェクトは編集されず、スクリプトが手動で追加すべき内容を表示します。再起動には `--console` を使用します。`--console` も `--api` も指定しない場合、CLI は再起動するサービスを尋ねますが、スクリプトはコマンドに入力を渡さないためです。

ステップ 7b があるのは、mc-router が停止中のサーバーを `docker start` で起動し、その場合はコンテナー作成時のイメージがそのまま使われるためです。再作成してもワールドと設定 (バインドマウントとボリューム) は保持され、サーバーは停止したままになりますが、新しいイメージに不具合 (リグレッション) がある場合は次回の起動時に表面化するため、デフォルトは no です (`--yes` の場合も同様)。再作成しない場合、サマリーには停止中の各サーバーについて、準備ができたときにプラットフォームのディレクトリで実行する `docker compose up --no-start --no-deps mc-<server>` が表示されます。それまでは、オートスケールによって古いイメージで起動されます。再作成した場合、サマリーには再作成した各サーバーについて、元に戻すための `docker tag <old image ID> <image> && docker compose up --no-start --no-deps mc-<server>` が表示されます。

**スクリプトが行わないこと** (サマリーでも繰り返し表示されます):

- **実行中のサーバーの再起動。** 利用の少ない時間帯に `mcctl stop <server> && mcctl start <server>` で行ってください。
- `<root>/scripts/*.sh` を呼び出していた **cron ジョブ、タイマー、独自スクリプトの置き換え**。警告のみ行います。[3-1 の表](#v300-scripts) を参照してください。
- **ロールバック。** サマリーには、今回の実行時の値を使った [ステップ 8](#8-rollback) が表示されます。バックアップフォルダーから戻すファイル (その後 `docker compose up -d router`)、`npm install -g @minecraft-docker/mcctl@<old version>`、`.services/` (古いインストールではルート) にインストールされている mcctl-api、mcctl-console、shared を古いバージョンで `npm install`、そして `mcctl console service restart --console --force` です。

テスト用フック: `MCCTL_UPGRADE_TTY` は `/dev/tty` を置き換えます (読み取り可能なファイルは回答を提供し、開けないパスは「ターミナルなし」を意味します)。

## 0. 事前チェック

```bash
# 変数: 現在のバージョン / 対象バージョン / プラットフォームのルート
export OLD=$(mcctl --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+')   # for rollback
export NEW=3.2.1
export ROOT=~/minecraft-servers          # directory with docker-compose.yml, .env, .mcctl.json

# PM2 の Node バージョンを確認し、シェルを同じバージョン（例: 22）に切り替えます
pm2 jlist | python3 -c "import sys,json;[print(p['name'],p['pm2_env']['version'],p['pm2_env']['node_version']) for p in json.load(sys.stdin)]"
nvm use 22 && node --version

# mcctl が複数インストールされている場合は、どれが実行されるかを確認します
which -a mcctl && mcctl --version
npm view @minecraft-docker/mcctl version      # must equal $NEW (registry can lag 1-2 min after publish)
```

**確認ポイント**: シェルの Node のメジャーバージョンが PM2 の Node のメジャーバージョンと一致し、`npm view` が `$NEW` を返すこと。

## 1. バックアップ {#1-backup}

```bash
cd $ROOT
S=pre-$NEW; B=$ROOT/backups-$S
mkdir -p $B                                   # keep it OUTSIDE servers/ (see warning below)
cp docker-compose.yml $B/docker-compose.yml
cp .env $B/.env
cp .mcctl.json $B/.mcctl.json
cp -r servers/_template $B/_template
mcctl status                                  # record current state
mcctl server-backup <server> -m "Before v$NEW"   # server config files (server.yaml, config.env, compose)
mcctl backup push -m "Before v$NEW"              # worlds, if GitHub backup is set up
```

**確認ポイント**: `$B` に `docker-compose.yml`、`.env`、`.mcctl.json`、`_template` が含まれていること。

!!! danger "バックアップを `servers/` 内に置かないでください"
    `mcctl update` は `servers/` 配下のすべてのディレクトリをサーバーとして扱い、そのイメージタグを確認・変更します。`servers/_template.pre-…` のようなコピーはサーバーと誤認されて変更されるため、ロールバックすると改変された値が復元されてしまいます。

## 2. パッケージの更新

```bash
mcctl update --check          # exits 1 when an update is available
mcctl update --yes            # CLI + api/console/shared, restarts PM2
hash -r && mcctl --version    # = $NEW
```

- `Updated (restart manually)` と表示された場合は、ステップ 4 を実行してください。
- `mcctl update` がサーバーの compose イメージのタグを変更した場合は、`⚠ <server>: A → B` の出力を控えておいてください。固定されたタグは保持されます。リリースバージョンで始まるタグ (たとえば `2026.10.0-java21`) またはダイジェスト (`java21@sha256:…`) の場合は `- <server>: <tag> - pinned tag, keeping` と表示され、その Java が `VERSION` の要件より古い場合は `⚠ <server>: <tag> is pinned, but VERSION=<version> needs <tag> - keeping` と表示されます。mc-router のオートスケールは既存のコンテナーを起動するだけで再作成はしないため、停止中のサーバーはコンテナーが再作成されるまで古いイメージのままです。起動に使う CLI が v3.0.1 以降の場合、`mcctl update` は停止中のサーバーの再作成を提案します (デフォルトは No。`--yes` の場合はスキップされます。ステップ 5 を参照)。

**ロールバックポイント**: `npm install -g @minecraft-docker/mcctl@<previous>` を実行してから `mcctl console service restart --console --force` を実行します。

## 3. 設定の移行

```bash
mcctl upgrade --dry-run       # preview only
```

ドライランで、新しい `.env` 変数、compose の変更 (`router.image`、`router.group_add`)、および想定外の変更がないかを確認してください。問題がありそうな場合は、作業を中止して報告してください。

```bash
mcctl upgrade                 # accept defaults for new .env vars, y to apply compose changes
mcctl upgrade --non-interactive   # apply defaults without prompting (automation)
```

- 新しい `.env` 変数 (例: `DOCKER_GID`) が追加され、`docker-compose.yml.bak-<timestamp>` が作成され、ルーターが変更された場合は `docker compose up -d router` が自動的に実行されます。
- `servers/_template/*` が上書きされ、`.mcctl.json` の `templateVersion` が更新されます。
- (v2.32.0+) `servers/global.env` が存在しない場合は作成され、既存のサーバーの参照先が `- ../../.env` から `- ../global.env` に変更されます。これにより、プラットフォームのシークレットがサーバーコンテナーに渡らなくなります。コンテナーは再作成されるまで古い環境変数を保持するため、ステップ 5 で各サーバーを停止してから起動してください。[環境変数](../configuration/environment.md#setting-classification) を参照してください。
- (v2.33.0+) `ecosystem.config.cjs` にまだ `BETTER_AUTH_SECRET` / `BETTER_AUTH_BASE_URL` が定義されている場合、それらは `.env` に移動され (シークレットは保持されるため、セッションは有効なままです)、ecosystem ファイルからキーが削除され、その隣に `ecosystem.config.cjs.bak-<timestamp>` が書き込まれます。ステップ 4 (`mcctl console service restart --console`) で反映されます。`--dry-run` では表示のみ行われ、2 回目の実行では何も変更されません (#699)。
- `.mcctl.json` に `installId` がない場合は、一度だけ追加されます (既存の値は保持されます)。Web コンソールはこれを匿名の利用状況分析に使用します。オプトアウトするには、`.mcctl.json` で `"telemetry": false` を設定してください ([利用状況分析](../console/web-console.md#usage-analytics) を参照)。
- **ルーターイメージがタグなしの `itzg/mc-router` の場合、`mcctl upgrade` はイメージを更新しません。** `docker-compose.yml` の `image:` をリリースノートに記載されたバージョンに固定してから、`docker compose config -q && docker compose up -d router` を実行してください。

### 3-1. v3.0.0 へのアップグレード: `scripts` フォルダーの廃止 (#736) {#v300-scripts}

v3.0.0 ではすべての Bash スクリプトが削除されました (#715)。`mcctl` は `<root>/scripts` を読み込まなくなり、`MCCTL_SCRIPTS` 環境変数は無視されます。

- `mcctl upgrade` は、`<root>/scripts` のパス、v3.0.0 以降は使用されておらずご自身で編集したファイルが含まれている可能性がある旨の警告、およびこの表へのリンクを表示します。ターミナルでは `Remove <path>?` と尋ね、**`y` と回答した場合にのみ** 削除します (デフォルトは `N`)。`--non-interactive` を指定した場合やターミナルがない場合 (cron) は、ヒントとして `rm -r <path>` を表示するだけで何も削除しません。`--dry-run` では `Would ask before removing <path>.` と表示するだけです。シンボリックリンクの場合はリンク先をたどらず、リンクが解除されます。質問をスキップするオプションはありません。フォルダーをご自身で削除してもかまいません。プラットフォームのルートにある他のものはこのフォルダーに依存していません。
- **削除する前に、編集したスクリプトをコピーしてください** (たとえば `cp -r $ROOT/scripts ~/scripts-backup`)。削除は元に戻せません。
- cron ジョブ、systemd ユニット、または独自のスクリプトが `<root>/scripts/*.sh` を直接呼び出していた場合は、フォルダーを削除する前にそれらを変更してください。次の表を参照してください:

| 旧スクリプト (`<root>/scripts/`) | v3.0.0 |
|---|---|
| `mcctl.sh start` / `stop` / `status` / `logs` | `mcctl start` / `mcctl stop` / `mcctl status` / `mcctl logs` |
| `mcctl.sh console` | `mcctl console <server>` (TCP RCON) |
| RCON コマンド (スクリプト経由の `rcon-cli`) | `mcctl exec <server> <command...>` |
| `create-server.sh` | `mcctl create` |
| `delete-server.sh` | `mcctl delete` |
| `backup.sh push` / `status` / `history` / `restore` | `mcctl backup push` / `status` / `history` / `restore` |
| `lock.sh` | `mcctl world` (`list`、`assign`、`release`。[ワールド割り当てルール](../cli/commands.md#world-assignment-rules) を参照) |
| `player.sh lookup` / `uuid` | `mcctl player info <name> [--offline]` |
| `logs.sh` | `mcctl logs` |
| `init.sh` | `mcctl init` |
| `render-map.sh` | CLI コマンドはありません。Web コンソールの **Render map**、または API (BlueMap) を使用してください |
| `migrate-nip-io.sh` | 専用のコマンドはありません。ホストの IP が変わった後、`mcctl init --reconfigure` を実行し、"Update existing servers with new IP hostnames?" に yes と回答してください。すべてのサーバーが再生成され、nip.io のルーターホストが新しい `HOST_IPS` に追従します (カスタムホストは保持されます)。その後、各サーバーのコンテナーを再作成してください (`mcctl stop <server> && mcctl start <server>`、停止中の場合は `mcctl start <server>`)。それまでは古いホスト名のままです |
| `lib/common.sh` | なし。スクリプト専用のヘルパーライブラリでした。名前のルールは TypeScript で実装されています |

- サーバーは引き続き動作します。サーバーを変更する最初のコマンドで `servers/<name>/server.yaml` が書き込まれ、`config.env` とサーバーの `compose.yml` が書き換えられます。[server.yaml](../configuration/server-yaml.md) を参照してください。

**確認ポイント**: `ls $ROOT/scripts` でフォルダーが存在しないと表示される (または保持を選択した) こと、そして `crontab -l` や `systemctl list-timers` にそのフォルダー内の `.sh` ファイル名が残っていないこと。

### 3-2. 既存のインストールに Tailscale サイドカーを追加する {#tailscale-sidecar}

サイドカーは任意であり、アップグレードでは追加されません。アップグレード後に追加するには:

1. 先に `mcctl upgrade` を実行します。`docker-compose.yml` のルーターサービスに `RECEIVE_PROXY_PROTOCOL` と `TRUSTED_PROXIES` が追加されます (デフォルトは無効で、既存の値は変更されません)。これらがないルーターは PROXY プロトコルを受け付けられないため、`mcctl tailscale setup` は有効化せずに警告を表示します。また、ルーターにラベルがない場合は `io.mcctl.role: "router"` ラベルも追加されます。Tailscale はこのラベルでのみルーターを見つけるため、これがないと PROXY は保留状態のままになります。
2. Tailscale の管理コンソールで MagicDNS と HTTPS Certificates を有効にし、タグ付きの認証キーを作成します。
3. `mcctl tailscale setup --auth-key <key>` を実行します。`docker-compose.yml` をバックアップし、`tailscale` サービスを追加し、サイドカーを起動して、その tailnet IP を `HOST_IPS` に追加します。実行中のサーバーは一覧表示されるだけです。新しい nip.io ホスト名が適用されるよう、利用の少ない時間帯に `mcctl stop <server> && mcctl start <server>` で各サーバーを再作成してください。PROXY プロトコルのためにルーターを再作成する必要がある場合は、`mcctl tailscale start --recreate-router` で再作成できます (接続中のプレイヤーは数秒間切断されます)。
4. サイドカーは HTTPS でコンソールを提供し、`TAILSCALE_CONSOLE_URL` は `setup` によって設定されます。コンソールは約 10 秒以内にこれを再読み込みするため、そのアドレスからサインインするために再起動する必要はありません。

ホスト自体の Tailscale は変更されません。詳しいガイドは [Tailscale サイドカー](networking.md#tailscale-sidecar-recommended) を参照してください。

**確認ポイント**: `mcctl tailscale status` に `Running` と MagicDNS 名が表示され、tailnet 上のデバイスから `https://<name>.<tailnet>.ts.net` でコンソールが開けること。

## 4. API / Console の再起動 (必要な場合) {#4-restart-api--console-if-needed}

```bash
mcctl console service restart
# 新しいビルドが起動しない場合や ABI エラー（NODE_MODULE_VERSION）が表示される場合
mcctl console service restart --console --force
cd $ROOT/.services 2>/dev/null || cd $ROOT     # where mcctl-api and mcctl-console are installed
npm rebuild better-sqlite3 && mcctl console service restart --console --force
```

### 4-1. v2.32.0 以降へのアップグレード: コンソールのアクセスモードを確認する (#633) {#4-1-upgrading-to-v2320-or-later-check-the-console-access-mode-633}

v2.31.0 以前から v2.32.0 以降にアップグレードする際に一度だけ、`mcctl console init` を実行したことのあるホストでのみ行ってください。

v2.31.0 までは、`mcctl console init` は選択されたアクセスモードをそのまま `AUTH_MODE` に書き込んでいました。mcctl-api は `internal`、`api-key-ip`、`open` を認識せず、`NODE_ENV=production` の場合は `api-key` に (それ以外の場合は `disabled` に) フォールバックします。v2.32.0 からは、`mcctl console init` は mcctl-api が認識する値を書き込みます。`mcctl update` と `mcctl upgrade` は `ecosystem.config.cjs` を書き換えないため、既存のインストールでは変更するまで古い値が残ります。

```bash
grep -nE "AUTH_MODE|AUTH_IP_WHITELIST" $ROOT/ecosystem.config.cjs
```

| 現在の `AUTH_MODE` | 変更後 | 効果 |
|---|---|---|
| `api-key`、`ip-whitelist`、`disabled`、`basic`、`combined` | 対応不要 | - |
| `internal` | `ip-whitelist` + `AUTH_IP_WHITELIST: '127.0.0.1,::1,::ffff:127.0.0.1'` | ホスト自身のクライアント (Console) のみが API を呼び出せます |
| `api-key-ip` | `combined` (`AUTH_API_KEY` と `AUTH_IP_WHITELIST` は保持) | IP ホワイトリストが実際に適用されるようになり、範囲外のクライアントには 403 が返されます |
| `open` | `disabled` | 認証が実際に無効になります。開発環境専用です |

```bash
cd $ROOT
cp ecosystem.config.cjs $B/ecosystem.config.cjs     # for rollback (step 8)
sed -i \
  -e "s/^\( *\)AUTH_MODE: 'internal',/\1AUTH_MODE: 'ip-whitelist',\n\1AUTH_IP_WHITELIST: '127.0.0.1,::1,::ffff:127.0.0.1',/" \
  -e "s/AUTH_MODE: 'api-key-ip',/AUTH_MODE: 'combined',/" \
  -e "s/AUTH_MODE: 'open',/AUTH_MODE: 'disabled',/" \
  ecosystem.config.cjs
grep -nE "AUTH_MODE|AUTH_IP_WHITELIST" ecosystem.config.cjs
mcctl console service restart --console --force     # plain restart keeps the old env
```

`sed` は他のモードを変更しません。ファイルを編集する代わりに `mcctl console init --force` を再実行することもできます。この場合、ファイル全体が書き換えられ、すべてのセットアップの質問が再度表示されます。

**確認ポイント**: `AUTH_MODE` が `disabled`、`api-key`、`ip-whitelist`、`basic`、`combined` のいずれかであり、API の `/health` が 200 を返し、Console でサーバーの一覧を表示できること (ステップ 7-6)。

### 4-2. mcctl-api に自動バックアップを完了する時間を与える (#734) {#pm2-kill-timeout}

このリリースより前に `mcctl console init` を実行し、`BACKUP_AUTO_ON_STOP=true` が設定されているホストで、一度だけ行ってください。

API または Console からの停止では自動バックアップがバックグラウンドで実行され、mcctl-api はシャットダウン時に最大 2 分間その完了を待ちます。これにより、バックアップはフラッシュしたサーバーで自動保存 (`save-on`) を再び有効にできます。アプリで `kill_timeout` が設定されていない場合、PM2 は停止を要求してから 1.6 秒後にプロセスを強制終了します。`mcctl console init` は現在 mcctl-api に `kill_timeout: 130000` を書き込みますが、`mcctl update` と `mcctl upgrade` は `ecosystem.config.cjs` を書き換えず、通常の PM2 の再起動では古い設定が維持されます。

```bash
cd $ROOT
grep -n "kill_timeout" ecosystem.config.cjs || echo "missing: add it"
# mcctl-api アプリの max_memory_restart の隣にこの行を追加します:
#       kill_timeout: 130000,
mcctl console service restart --console --force     # re-registers the apps from the file
```

ファイルを編集する代わりに `mcctl console init --force` を再実行することもできます。この場合、ファイル全体が書き換えられ、すべてのセットアップの質問が再度表示されます。

**確認ポイント**: `pm2 describe mcctl-api` に `kill timeout` 130000 が表示されること (または再起動前に `grep kill_timeout ecosystem.config.cjs` で確認できること)。

### 4-3. `internal` アクセスモードで mcctl-api をループバックにバインドする (#833) {#api-loopback-bind}

このリリースより前に `internal` アクセスモード (`AUTH_IP_WHITELIST` にループバックアドレスのみを指定した `AUTH_MODE: 'ip-whitelist'`) で `mcctl console init` を実行したホストで、一度だけ行ってください。推奨されます。

`internal` は同じホスト上のクライアントのみを許可するため、mcctl-api が他のインターフェースで待ち受ける必要はありません。このモードでは、`mcctl console init` が mcctl-api に `HOST: '127.0.0.1'` を書き込み（他のモードでは `0.0.0.0` のままです）、コンソールの接続先を `MCCTL_API_URL: 'http://127.0.0.1:<api port>'` に設定するようになりました。`mcctl update` と `mcctl upgrade` は `ecosystem.config.cjs` を書き換えません。

```bash
cd $ROOT
grep -nE "AUTH_MODE|AUTH_IP_WHITELIST|HOST:|MCCTL_API_URL" ecosystem.config.cjs
cp ecosystem.config.cjs $B/ecosystem.config.cjs     # for rollback (step 8)
sed -i \
  -e "s/^\( *\)HOST: '0.0.0.0',/\1HOST: '127.0.0.1',/" \
  -e "s#MCCTL_API_URL: 'http://localhost:#MCCTL_API_URL: 'http://127.0.0.1:#" \
  ecosystem.config.cjs
mcctl console service restart --console --force     # re-registers the apps from the file
```

`sed` はアクセスモードが `internal` の場合にのみ実行してください。他のモードでは別のホスト上のクライアントを許可するため、`0.0.0.0` が必要です。ファイルを編集する代わりに `mcctl console init --force` を再実行することもできます。この場合、ファイル全体が書き換えられ、すべてのセットアップの質問が再度表示されます。

**ゲート**: `ss -ltnp | grep 5001` に `127.0.0.1:5001` が表示されること。ホスト上で API の `/health` が 200 を返し、Console でサーバー一覧を表示できること（手順 7-6）。

## 5. サーバーイメージを適用する

停止中のサーバーは、起動しても更新されません。オートスケールは既存のコンテナに対して `docker start` を実行するだけなので、古いイメージのまま起動します。プル後、`mcctl update` は停止中の各サーバーを確認します。コンテナがすでにプルしたローカルイメージを使用しているサーバーは `up to date` と表示され、それ以外のサーバーは古いイメージを使用中として一覧表示されます。ターミナルで実行している場合は、それらのコンテナを再作成するか（起動はしません）確認されます。新しいイメージで不具合が生じる可能性があるため、デフォルトは No です。`--yes` を指定した場合やターミナルがない場合は再作成せず、コマンドを表示するだけです。Yes を選ぶと、サーバーごとに `recreated`（以前のイメージ ID 付き）、`up to date`、または失敗を報告し、ロールバック方法として `docker tag <old image ID> <image> && docker compose up --no-start --no-deps mc-<server>` を表示します。再作成されたサーバーは、起動するまで `created` と表示されます。更新処理全体はそれを開始した CLI プロセス内で実行されるため、その CLI が v3.0.1 より古かった場合（v3.0.0 → v3.0.1 を含む）、この手順は実行されていません。ターミナルで `mcctl update` をもう一度実行して yes と答えるか、古いイメージを使用している停止中の各サーバーについて、プラットフォームディレクトリで次を実行してください。

```bash
docker compose up --no-start --no-deps mc-<server>
```

実行中のサーバーには変更を加えません。利用の少ない時間帯に `mcctl stop <server> && mcctl start <server>` で再起動してください（ワールドは保持されます）。

## 6. マップの再レンダリング（BlueMap）— リリースノートにマップの変更が記載されている場合のみ

マップがあるワールドについては、Console のワールド詳細ページから **Render map** を再度実行してください。レンダラーはレンダリングのたびにマップ設定を再生成するため、通常 `--force` は不要です。

## 7. アップグレード後の検証

すべての項目に合格する必要があります。いずれかが失敗した場合は、手順 8（ロールバック）に進んでください。

### 7-1. バージョン

```bash
hash -r
mcctl --version                                   # = $NEW
pm2 jlist | python3 -c "import sys,json;[print(p['name'],p['pm2_env']['version'],p['pm2_env']['status'],p['pm2_env']['node_version'],'restarts=',p['pm2_env']['restart_time']) for p in json.load(sys.stdin)]"
# 期待される結果: mcctl-api / mcctl-console がともに $NEW、online、PM2 と同じ Node で、再起動回数が増え続けていないこと
mcctl update --check                              # nothing left to update (incl. shared)
```

### 7-2. 設定ファイル

```bash
cd $ROOT
python3 -c "import json;c=json.load(open('.mcctl.json'));print('templateVersion =',c.get('templateVersion'),'| installId present =','installId' in c)"
diff <(grep -oE '^[A-Z_]+=' .env | sort) <(grep -oE '^[A-Z_]+=' $B/.env | sort)   # only added variables
docker compose config -q && echo "compose OK"
```

### 7-3. router

```bash
stat -c %g /var/run/docker.sock                   # socket GID
grep '^DOCKER_GID=' .env                          # must match
docker inspect mc-router --format '{{.Config.Image}} {{.HostConfig.GroupAdd}}'   # expected tag, GroupAdd has the GID
docker logs --tail 30 mc-router                   # no "permission denied", routing started
```

### 7-4. API / Console

```bash
curl -s -o /dev/null -w 'console %{http_code}\n' http://localhost:5000          # 200 or 3xx
curl -s -o /dev/null -w 'api %{http_code}\n'     http://localhost:5001/health   # 200
mcctl console service status                      # both online
pm2 logs mcctl-console --lines 30 --nostream      # no better-sqlite3 / NODE_MODULE_VERSION errors
```

### 7-5. サーバー / オートスケール

```bash
mcctl status
# 停止中のサーバー（<server>.<HOST_IP>.nip.io:25565）に接続し、起動することを確認します
docker logs --tail 30 mc-router | grep -iE "error|denied|scale"
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}'
```

### 7-6. UI スモークテスト

ブラウザで `http://<host>:5000` を開き（ハードリロード）、ログイン → サーバー一覧 → ワールド詳細（情報/統計パネル）→ マップパネル（デフォルト表示はオーバーワールドである必要があります）の順に確認します。リリースノートで言及されている画面も確認してください。

### 7-7. 完了チェックリスト

- [ ] `mcctl --version`、PM2 の api/console が `$NEW`、online、Node が一致している
- [ ] `mcctl update --check` で残りの項目が報告されない
- [ ] `.mcctl.json` の `templateVersion` が更新され、`docker compose config -q` が成功する
- [ ] router のイメージタグ / `DOCKER_GID` / GroupAdd が一致し、ログにエラーがない
- [ ] API `/health` が 200、Console が 200、PM2 の再起動回数が増えていない
- [ ] 停止中のサーバーが接続時に起動する（オートスケール）
- [ ] UI スモークテストに合格する
- [ ] （v2.31.0 以前 → v2.32.0 以降）`ecosystem.config.cjs` の `AUTH_MODE` が mcctl-api で認識される値である（手順 4-1）
- [ ] 安定したら `$B`（`backups-pre-$NEW`）を削除する

## 8. ロールバック {#8-rollback}

```bash
cd $ROOT; B=$ROOT/backups-pre-$NEW
cp $B/docker-compose.yml docker-compose.yml
cp $B/.env .env
cp $B/.mcctl.json .mcctl.json
rm -rf servers/_template && cp -r $B/_template servers/_template
docker compose up -d router
[ -f $B/ecosystem.config.cjs ] && cp $B/ecosystem.config.cjs ecosystem.config.cjs   # if changed in step 4-1
[ -n "$(ls ecosystem.config.cjs.bak-* 2>/dev/null)" ] && echo "restore the latest ecosystem.config.cjs.bak-* if step 3 moved BETTER_AUTH_*"
# パッケージを $OLD に戻します（PM2 の Node のシェルで）
npm install -g @minecraft-docker/mcctl@$OLD
cd $ROOT/.services 2>/dev/null || cd $ROOT     # where mcctl-api and mcctl-console are installed
npm install @minecraft-docker/mcctl-api@$OLD @minecraft-docker/mcctl-console@$OLD @minecraft-docker/shared@$OLD
mcctl console service restart --console --force
```

!!! note
    mc-router 1.46 以降は非 root で実行されるため、`group_add`（`DOCKER_GID`）が必要です。router イメージも古いバージョンに戻す場合を除き、削除しないでください。
