# AI リモート管理（MCP）

`mcctl mcp` を使うと、Claude Code などの AI クライアントから、別のコンピューターにある Minecraft サーバーを管理できます。「survival はなぜ止まったの？」のように普段の言葉で頼むと、AI が mcctl-api を通じて状態やログを読み取ったり、サーバーを再起動したりします。

!!! note "バージョン"
    `mcctl mcp` には mcctl 3.7.0 以降が必要です。Minecraft ホストも更新してください。mcctl-api が古いと一部の機能が使えず、AI が行った操作を監査ログで区別できません。

## 仕組み

```text
手元のコンピューター                          Minecraft ホスト
AI クライアント ── stdio ── mcctl mcp ── HTTPS ──▶ mcctl-api (5001) ──▶ サーバー
```

`mcctl mcp` は、AI クライアントが自分で起動する [MCP](https://modelcontextprotocol.io/) サーバーです。手元のコンピューターに Docker や mcctl のデータディレクトリは不要で、mcctl-api のアドレスと API キーだけが必要です。

## AI ができること

| | 例 |
|---|---|
| **参照** | サーバーの状態、ログ、プレイヤー、ワールド、Mod、バックアップ、監査ログ、ファイル |
| **変更** | サーバーの起動・停止、コンソールコマンドの実行、キック・BAN、Mod の導入、設定変更、バックアップのプッシュ |
| **[`--allow-destructive`](#destructive-tools) を付けたときだけ** | サーバー・ワールド・ファイルの削除、ファイルの編集、ワールドのリセット、バックアップや設定スナップショットの復元 |
| **提供なし** | `mcctl init`・`mcctl upgrade`、コンソールユーザーの管理、ワールドのアップロード、ログのリアルタイム配信 |

AI クライアントが `mcctl mcp` を起動するため、クライアントは手元のコンピューターで動作している必要があります。ブラウザーの claude.ai とモバイルアプリからは使えません。

!!! warning "コンソールコマンドは強力です"
    `run_rcon` は、`op` や `stop`、ワールドを書き換えるコマンドを含め、あらゆるコンソールコマンドを実行できます。`--allow-destructive` がなくても使えるため、このオプションを外しても AI が被害を出せなくなるわけではありません。

## Minecraft ホストで使う {#on-the-host}

インストール先のデータディレクトリから管理する場合、接続の設定は不要です。`mcctl init` がデータディレクトリに次のファイルを作成し、既存のインストールには `mcctl upgrade` が追加します。

| クライアント | 指示とスキル | サブエージェント `mcctl-operator` | MCP 設定 |
|---|---|---|---|
| Claude Code | `CLAUDE.md`、`AGENTS.md`、`.claude/skills/` | `.claude/agents/` | `.mcp.json` |
| Codex | `AGENTS.md`、`.agents/skills/` | `.codex/agents/` | `.codex/config.toml` |
| Antigravity | `AGENTS.md`、`.agents/skills/` | `.agents/agents/` | `.agents/mcp_config.json` |
| pi | `AGENTS.md`、`.agents/skills/` | なし | `.pi/mcp.json` |

1. `mcctl console init` で mcctl-api を一度設定します。設定しない場合、AI は `mcctl` コマンドのみ使えます。
2. データディレクトリ（`cd ~/minecraft-servers`）でクライアントを起動し、プロジェクトや MCP サーバーの承認を求められたら承認します。

API キーはどのファイルにも書き込みません。`mcctl mcp` が起動時に `ecosystem.config.cjs` から読み取り、`127.0.0.1` に接続します。シェルに `MCCTL_API_URL` または `MCCTL_API_KEY` が設定されている場合は、その値を使います。このディレクトリで AI クライアントを実行できる人は、サーバーを操作できます。アクセスモードが `ip-whitelist` または `api-key-ip` の場合は、許可アドレスに `127.0.0.1` が必要です。

`AGENTS.md`、`CLAUDE.md`、MCP 設定に自分で書いた内容は保持されます。スキルやサブエージェントを自分の版のまま使うには、`mcctl:managed` の行を削除してください。

3.7.0 以前から更新した場合は、`mcctl upgrade` を一度実行してください。以降の `mcctl update` はファイルを自動で更新します。

このページの残りは、別のコンピューターからホストを管理する方法です。

## セットアップ

### ステップ 1: 手元のコンピューターに mcctl をインストールする

Node.js 18 以降が必要です。

```bash
npm install -g @minecraft-docker/mcctl
```

### ステップ 2: ホストで API キー認証を有効にする

Minecraft ホストで `~/minecraft-servers/ecosystem.config.cjs` を開き、`mcctl-api` の `env` ブロックを確認します。

```js
AUTH_MODE: 'api-key',
AUTH_API_KEY: 'mctk_...',
```

- `AUTH_MODE` は `api-key` または `combined` である必要があります。`AUTH_API_KEY` の値を控えてください。AI クライアントが使うキーです。
- アクセスモード `internal` が書き込む `ip-whitelist` など、ほかの値ではキーを確認しません。`mcctl console init --force` を実行して `api-key` を選び、表示されたキーを保存してください。コンソール管理者の情報も再度尋ねられるため、先に [mcctl console init](../console/cli-commands.md#mcctl-console-init) をお読みください。
- 同じブロックに `HOST: '127.0.0.1'` を設定すると、mcctl-api はネットワークに公開されません。ステップ 3 の接続方法はどちらもそのまま動作します。ネットワーク上のほかのプログラムが API を使っている場合は `0.0.0.0` のままにしてください。

ファイルを編集したら、`mcctl console service restart --console --force` を実行します。

!!! danger "このステップを省略しないでください"
    以下の接続方法では、すべてのリクエストがホスト自身から届いたように見えます。キーを確認しないと、トンネルやプロキシに到達できる人なら誰でもサーバーを操作できてしまいます。

### ステップ 3: ホストに接続する

ポート 5001 をインターネットに公開しないでください。`mcctl mcp` が受け付けるのは、HTTPS のアドレスか、手元のコンピューター（`localhost`）への HTTP だけです。次のいずれかを選びます。

=== "SSH トンネル"

    すでに SSH でホストにログインできる場合は、最も簡単な方法です。手元のコンピューターで実行し、開いたままにします。

    ```bash
    ssh -N -L 5001:127.0.0.1:5001 user@minecraft-host
    ```

    アドレスは `http://127.0.0.1:5001` です。

=== "Tailscale"

    常時接続に向いています。ホスト自体と手元のコンピューターで Tailscale が動作し、tailnet で MagicDNS と HTTPS Certificates が有効になっている必要があります。ホストで実行します。

    ```bash
    sudo tailscale serve --bg --https=8443 http://127.0.0.1:5001
    ```

    アドレスは `https://<host>.<tailnet>.ts.net:8443` です。自分の tailnet のデバイスだけが接続できます。無効にするには `sudo tailscale serve --https=8443 off` を実行します。

    HTTPS 証明書は、コンピューター名とともに[公開ログ](https://tailscale.com/docs/how-to/set-up-https-certificates)に記録されます。名前を公開したくない場合は、先にコンピューター名を変更してください。

    mcctl の [Tailscale サイドカー](networking.md#tailscale-sidecar-recommended)は mcctl-api を公開しないため、この用途には使えません。

`AUTH_MODE: 'combined'` の場合は、IP ホワイトリストに `127.0.0.1` が必要です。

手元のコンピューターからアドレスとキーを確認します。

```bash
export MCCTL_API_URL=http://127.0.0.1:5001
read -rs MCCTL_API_KEY && export MCCTL_API_KEY   # キーを貼り付けて Enter
curl -H "X-API-Key: $MCCTL_API_KEY" "$MCCTL_API_URL/api/capabilities"
```

`"runtime"` を含む JSON が返れば成功です。Kubernetes の場合は、[Kubernetes への導入と管理](../getting-started/kubernetes.md)のアドレスとキーを使ってください。

### ステップ 4: AI クライアントに登録する

=== "Claude Code プラグイン"

    プラグインは mcctl に接続し、スキル `mcctl-ops` を追加します。このスキルにより、AI は変更の前にまず状態を調べ、設定を保存し、ゲーム内の文章を指示ではなくデータとして扱います。`claude` を起動して実行します。

    ```text
    /plugin marketplace add smallmiro/minecraft-server-manager
    /plugin install mcctl@mcctl
    ```

    Claude Code に聞かれたら、ステップ 3 のアドレスとキーを入力します。キーは設定ファイルではなく、Claude Code の認証情報ストアに保存されます。Linux では `~/.claude/.credentials.json` ファイルです。`claude` を起動し直してから `/mcp` を実行し、`mcctl` が接続済みと表示されることを確認します。

    プラグインは[データを失う可能性があるツール](#destructive-tools)を提供しません。必要な場合は、その節にある別の登録を追加してください。スキルはそれらのツールにも適用されます。別の登録では、キーは `~/.claude.json` に平文で保存されます。

=== "プラグインなしの Claude Code"

    ステップ 3 と同じターミナルで実行します。

    ```bash
    claude mcp add --scope user --transport stdio mcctl \
      --env MCCTL_API_URL="$MCCTL_API_URL" --env MCCTL_API_KEY="$MCCTL_API_KEY" \
      -- mcctl mcp
    ```

    `claude` を起動して `/mcp` を実行し、`mcctl` が接続済みと表示されることを確認します。

=== "その他の MCP クライアント"

    Claude Desktop のように JSON の設定を読み込むクライアントでは、次の形式を使います。

    ```json
    {
      "mcpServers": {
        "mcctl": {
          "command": "mcctl",
          "args": ["mcp"],
          "env": {
            "MCCTL_API_URL": "http://127.0.0.1:5001",
            "MCCTL_API_KEY": "<API キー>"
          }
        }
      }
    }
    ```

    クライアントが `mcctl` を見つけられない場合は、`which mcctl` が表示するフルパスを指定してください。

プラグイン以外の方法では、キーはクライアントの設定ファイルに平文で保存されます。このファイルをコミットしたり共有したりしないでください。

### ステップ 5: 試してみる

> 私の Minecraft サーバーの状態を見せて。

## 日常の使い方

| 頼みごと | AI が通常行うこと |
|---|---|
| 「survival が起動しない。原因を調べて」 | 状態、ログ、設定を読み、原因を説明する |
| 「誰もいなければ creative を再起動して」 | コンソールで `list` を実行して確認し、再起動する |
| 「modded に sodium を追加して。元に戻しやすくしておいて」 | 設定スナップショットを作成し、Mod を追加し、サーバーを停止・起動してログを確認する |
| 「survival で Steve を荒らし行為で BAN して」 | 理由を付けてプレイヤーを BAN する |
| 「今日は何を変更した？」 | 監査ログを読む |

許可済みにしていない限り、クライアントはツールの実行前に確認を求めます。参照用のツールは何も変更しませんが、結果は AI プロバイダーに送られ、ログやファイル内の秘密情報が[マスキング](#セキュリティ)されないこともあります。それを許容できる場合にだけ、常に許可してください。以下で **影響大** と示したツールは、毎回確認するようにしてください。

変更した設定と Mod は、`stop` の後に `start` すると適用されます。`restart` では適用されません（Kubernetes では `restart` でも適用されます）。

## ツール

一覧はランタイムによって異なります。Kubernetes では Docker Compose よりツールが少なくなります。

### 参照用のツール

| ツール | 表示する内容 |
|---|---|
| `get_overview` | すべてのサーバー、mc-router、対応機能 |
| `get_server` | サーバー 1 台の詳細と設定 |
| `get_server_logs` | 最近のログ（最大 500 行） |
| `list_players` | サーバーのプレイヤー、またはプレイヤーのプロフィール |
| `get_access_lists` | ホワイトリスト、オペレーター、BAN リスト |
| `get_worlds` | ワールドの一覧、または 1 つのワールドの詳細 |
| `get_backups` | バックアップの状態、履歴、スケジュール |
| `get_audit_logs` | 誰が何を変更したか |
| `get_config_snapshots` | 設定スナップショット、または 2 つの差分 |
| `get_mods` | 導入済みの Mod、または Modrinth の検索 |
| `browse_files` | サーバーのデータフォルダー内のディレクトリとテキストファイル |

### 変更を行うツール

| ツール | 内容 | 影響大 |
|---|---|---|
| `server_power` | サーバーの起動、停止、再起動 | はい |
| `run_rcon` | コンソールコマンドを 1 つ実行 | はい |
| `moderate_player` | キック、BAN・解除、ホワイトリスト、op、deop | はい |
| `manage_mods` | Mod の追加、削除、除外、除外の解除 | はい |
| `update_server_config` | パスワード以外の設定変更 | はい |
| `set_hostnames` | カスタムホスト名の設定。適用するとコンテナを再作成します（Kubernetes を除く） | はい |
| `restart_router` | mc-router の再起動 | はい |
| `create_server` | サーバーの作成 | いいえ |
| `create_config_snapshot` | サーバー設定の保存 | いいえ |
| `push_backup` | すべてのワールドを GitHub にバックアップ（[設定方法](backup.md)）。Kubernetes ではクラスター内の保管用ボリュームにバックアップ | いいえ（Kubernetes ではすべてのサーバーを停止するため、はい） |
| `manage_world` | ワールドの割り当て・解除、マップのレンダリング | いいえ |

「影響大」は、MCP クライアントが確認を求めるタイミングを決める際に参考にする `destructiveHint` の値です。

!!! warning "オペレーター権限の取り消し"
    `moderate_player` の op と deop は、サーバーが起動時に読み込むファイルだけを変更します。実行中のサーバーでは、`deop <プレイヤー>` をコンソールコマンドとして実行するよう AI に頼むと、すぐに適用されます。

### データを失う可能性があるツール {#destructive-tools}

これらのツールは既定で無効です。使うには `--allow-destructive` を付けて起動します。普段の登録にオプションを足すより、必要なときだけ有効にする登録を別に作るほうが安全です。

```bash
claude mcp add --scope user --transport stdio mcctl-admin \
  --env MCCTL_API_URL="$MCCTL_API_URL" --env MCCTL_API_KEY="$MCCTL_API_KEY" \
  -- mcctl mcp --allow-destructive
```

| ツール | 内容 | `confirm` に繰り返す値 |
|---|---|---|
| `delete_server` | サーバーを削除。稼働中でも停止して削除します。設定・プラグイン・Mod は失われ、`worlds/` のワールドは残ります | `name` |
| `reset_world` | 停止中のサーバーのワールドフォルダーの中身を消去 | `name` |
| `delete_world` | ワールドを `_nether`・`_the_end` フォルダーごと削除 | `world` |
| `write_file` | テキストファイルを作成。既存のファイルは `overwrite` を指定したときだけ置き換えます | `path` |
| `delete_file` | ファイルを 1 つ削除。フォルダーは拒否します | `path` |
| `rename_file` | ファイルを 1 つ改名・移動。フォルダーは拒否します | `path` |
| `restore_backup` | 現在のワールドをバックアップで置き換え。すべてのサーバーの停止が必要です | `backup` |
| `restore_config_snapshot` | 停止中のサーバーの設定を復元。現在の設定を先に保存します | `snapshotId` |

呼び出しのたびに対象を `confirm` にそのまま繰り返す必要があり、一致しなければ何も行いません。対象の取り違えを防ぐための仕組みです。**ユーザーが同意した証明ではありません。** この値は AI が自分で入力します。実際の承認はクライアントが表示する確認なので、これらのツールを常に許可したり、すべてを自動承認するクライアントで使ったりしないでください。

- **先にバックアップしてください。** ワールドに触れる前には `push_backup` を頼んでください。設定スナップショットに含まれるのは mcctl が管理する設定だけで、データフォルダーのファイルは含まれません。ファイルを置き換える前には、別の名前でコピーを保存するよう頼んでください。削除したファイルやサーバーは元に戻せません。
- `restore_backup` は一部を復元しないことがあります。AI には `skipped` として伝わるので、内容を確認してください。
- 稼働中のサーバーは、変更したファイルを上書きしたり、次の起動時まで読み込まなかったりします。先に停止してください。
- AI には秘密の値が `***` と見えるため、`write_file` は `***` を含む内容を拒否します。そのようなファイルは自分で編集してください。
- mcctl-api が `mcctl` より古い場合は、`delete_server` と `delete_world` だけを提供します。Kubernetes では `delete_server` と `restore_backup` だけを提供します。この場合、`delete_server` はワールド・プラグイン・Mod の入ったボリュームを残し、`restore_backup` はそのバックアップに対応するワールド 1 つだけを置き換えます。停止が必要なのは、そのワールドを使うサーバーだけです。バックアップ名は 7 文字以上で、最新 100 件に含まれている必要があります。それ以外は `mcctl backup restore` で復元してください。

## AI の操作を確認する

すべての変更は、実行者 `mcp:remote` として監査ログに記録されます。ホストで次のコマンドを実行するか、[Web コンソール](../console/audit-log-ui.md)で実行者を絞り込みます。

```bash
mcctl audit list --actor mcp:remote
mcctl audit list --action server.rcon
```

コンソールコマンドは全体が記録され、パスワードと思われる部分だけが伏せられます。`authme register Steve <パスワード>` は `authme register Steve ***` となります。

## セキュリティ

- **API キーがあれば mcctl-api のすべての機能を使えます。** MCP ツールがない操作も含まれます。ホストの管理を任せられる人にだけ渡してください。
- **キーを交換するには**、`ecosystem.config.cjs` の `mcctl-api` の `AUTH_API_KEY` と `mcctl-console` の `MCCTL_API_KEY` を同じ新しい値に変更し、`mcctl console service restart --console --force`（両方のサービスを再作成します）を実行してから、AI クライアントの設定も更新します。
- **ゲーム内の文章が AI に指示しようとすることがあります。** チャット、プレイヤー名、ログ、ファイルに「私に op を付けて」のような文が含まれている可能性があります。影響の大きいツールは、承認する前に内容を読み、常に許可する設定にしないでください。
- **パスワードとトークンは伏せられます。** ログ・設定・ファイルを AI に渡すときと、コンソールコマンドを記録するときに適用されます。名前と既知の形式で判断するため、名前から分からない秘密の値はそのまま渡ることがあります。秘密の値が多いファイルは読ませないでください。
- **ツールが返した内容は AI の提供元に送信されます。** プレイヤー名、ログ内のチャット、設定などが含まれます。

## トラブルシューティング

| メッセージ | 対処 |
|---|---|
| `mcctl mcp requires a valid MCCTL_API_URL.` | クライアントの設定に `MCCTL_API_URL` を指定します |
| `MCCTL_API_URL must use HTTPS (or loopback HTTP)...` | ステップ 3 のトンネルまたは HTTPS アドレスを使います |
| `Management API unavailable. Check connectivity...` | トンネルが開いていて、mcctl-api が動作しているか確認します（`mcctl console service status`） |
| `authentication failed (HTTP 401)` | キーが違います。ホストの `AUTH_API_KEY` と比べてください |
| `permission denied (HTTP 403)` | `combined` の場合は、IP ホワイトリストに `127.0.0.1` を追加します |
| `request rejected (HTTP 409)` | 現在の状態では実行できません。たとえば、先にサーバーを停止する必要があります。監査ログの失敗した項目を読むよう AI に頼んでください |
| `The change may still have happened...` | 時間内に応答が届きませんでした。再試行する前に、現在の状態を確認するよう頼んでください |
| ツールが表示されない | ランタイムが対応していない機能です。`get_overview` を確認してください |

起動時のエラーを直接確認するには、2 つの環境変数を設定したターミナルで `mcctl mcp` を実行します。何も表示されなければ、正常に起動してクライアントを待っている状態です。Ctrl+C で終了します。

## 関連項目

- [監査ログ](../cli/audit-log.md)
- [REST API](../api/index.md)
- [ネットワーク](networking.md)
- [バックアップ](backup.md)
