# トラブルシューティング

このガイドでは、mcctl および Minecraft Docker Server プラットフォームを使用する際によくある問題とその解決方法を説明します。

## Windows {#windows}

再起動、依存関係、ポート、tailnet に関する失敗については、まず [Windows ターミナルインストーラーの復旧](../getting-started/windows.md#recovery) を参照してください。

サインイン時の起動に失敗する場合は、`%LOCALAPPDATA%\mcctl\installer\boot.log` を開き、ガイドの手動起動を試してください。WSL 内のコンソールや Minecraft サーバーを確認するには、保存したディストリビューション名とサーバー名で以下のコマンドを実行してください。

```powershell
wsl.exe -d minecraft-os -- mcctl console service status
wsl.exe -d minecraft-os -- mcctl logs survival -n 100
```

ログの抜粋を共有する前に、個人情報を削除してください。インストーラーの認証情報とワールドのバックアップは非公開にしてください。

## クイック診断

個別の問題を調べる前に、次のコマンドを実行して情報を収集してください。

```bash
# 全体のステータスを確認します
mcctl status --detail

# mc-router のヘルスを確認します
mcctl status router

# 特定のサーバーのログを確認します
mcctl logs <server-name> -n 100

# RCON 接続をテストします
mcctl console <server-name>
```

---

## よくある問題

### サーバーが起動しない

**症状**: サーバーコンテナがすぐに終了する、または起動しない。

**診断**:

```bash
mcctl logs <server-name> -n 100
```

**主な原因**:

| 原因 | ログメッセージ | 解決方法 |
|-------|-------------|----------|
| Java バージョンが正しくない | `UnsupportedClassVersionError` | イメージタグ（`java8`、`java17`、`java21`、`java25`）を変更します。下記を参照してください |
| メモリ不足 | `OutOfMemoryError` | config.env の `MEMORY` を増やします |
| EULA に同意していない | `EULA must be accepted` | mcctl は各サーバーの `docker-compose.yml` に `EULA: "TRUE"` を設定します。ファイルを手動で編集した場合は、その行を元に戻してください |
| ポートの競合 | `Address already in use` | そのポートを使用している他のサービスを確認します |
| ワールドの破損 | `java.io.IOException` | バックアップから復元します |

**Java バージョンガイド**:

| Minecraft バージョン | 必要な Java |
|-------------------|---------------|
| 26.x および `LATEST` | Java 25 |
| 1.20.5–1.21.x | Java 21 |
| 1.17–1.20.4 | Java 17 |
| 1.16.5 以前 | Java 8 |

タグを変更するには、`servers/<name>/docker-compose.yml` の `image` を編集し（mcctl がその変更を `server.yaml` に反映します）、サーバーを停止してから起動してください。`mcctl update` は固定されたタグ（リリースバージョンで始まるタグ（例: `2026.10.0-java21`）またはダイジェスト）を維持します。

### サーバーに接続できない

**症状**: Minecraft クライアントに「Can't connect to server」または「Connection refused」と表示される。

**診断**:

```bash
# mc-router が実行中か確認します
mcctl status router

# サーバーが実行中か確認します
mcctl status <server-name>

# RCON 接続をテストします
mcctl console <server-name>
```

**主な原因**:

| 原因 | 解決方法 |
|-------|----------|
| mc-router が起動していない | `mcctl router start` |
| サーバーが起動していない | `mcctl start <server-name>` |
| ホスト名が正しくない | 正しい形式を使用します: `<server>.<ip>.nip.io:25565` |
| ファイアウォールによるブロック | ポート 25565 を開放します |
| DNS が名前解決できない | nip.io を確認する（`nslookup <server>.<ip>.nip.io`）か、LAN 上では `<server>.local` を使用します。IP アドレスのみでは mc-router にルートがありません |

### パフォーマンスが低い

**症状**: サーバーのラグ、高い TPS、チャンクの読み込みが遅い。

**診断**:

```bash
mcctl status <server-name> --detail
```

**解決策**:

```bash
# Aikar の JVM フラグを有効にします
mcctl config <server-name> USE_AIKAR_FLAGS true

# 描画距離を短くします
mcctl config <server-name> VIEW_DISTANCE 8

# シミュレーション距離を短くします
mcctl config <server-name> SIMULATION_DISTANCE 6

# サーバーを再起動します
mcctl stop <server-name> && mcctl start <server-name>
```

### `save-all flush` 中のウォッチドッグによるシャットダウン {#flush-watchdog}

ライブ Git バックアップで `flush_failed` が報告された場合や、保存中にウォッチドッグがサーバーを停止した場合は、スケジュールされたバックアップを一時停止してください。ウォッチドッグは有効のままにしてください。通常の `save-all` では、稼働中のワールドを安全にコピーできることは確認できません。

[#970](https://github.com/smallmiro/minecraft-server-manager/issues/970) では、使い捨てのバニラ 26.4 および 26.3 サーバーが `ChunkMap.saveAllChunks` で待機中に 60 秒のウォッチドッグに達しました。これはプレイヤーが参加していない場合にも発生しました。ディスクの空き容量、書き込みレイテンシ、競合する I/O を確認してください。テストでは単一の原因は特定されていません。

1. プレイヤーや自動化処理がサーバーを起動しないようにします。`save-on` が失敗し、サーバーがまだ応答する場合は、`mcctl exec <server-name> save-on` を実行し、自動保存が有効になっていることを確認してください。
2. 自動起動を防ぐために router を停止し、**すべての**サーバーを停止します。Git バックアップはプラットフォーム全体を対象とします。

    ```bash
    mcctl router stop
    mcctl stop --all
    mcctl status
    ```

3. 実行中または再起動中のサーバーがないことを確認します。シャットダウンが正常に行われなかった場合は、停止したワールド、ログ、クラッシュレポートのコピーを別途保存してください。復旧ポイントとして扱う前に、コピーを隔離した環境でテストしてください。最後の正常なバックアップは保持してください。
4. [Git バックアップを設定済み](../advanced/backup.md) の場合は、すべてのサーバーを停止したまま `mcctl backup push -m "Stopped servers"` を実行します。結果とリモートの内容を確認してください。準備ができたら `mcctl router start` で router を再起動します。

ライブバックアップでは、`save-off` と `save-all flush` に対して認識可能な英語の応答が必要です。応答が空、不完全、またはカスタマイズされている場合、RCON が正常終了しても確認できないことがあります。その場合は、停止した状態での手順を使用してください。

### ワールドの破損

**症状**: チャンクの欠落、ブロックの破損、読み込み時のサーバークラッシュ。

**診断**:

```bash
# 各ワールドを使用しているサーバーを確認します
mcctl world list

# サーバーログにエラーがないか確認します
mcctl logs <server-name> | grep -i error
```

**解決策**:

1. **バックアップから復元する**:
   ```bash
   mcctl backup restore
   ```

2. **ワールドの割り当てを確認する**:
   ```bash
   # ワールドが複数のサーバーに割り当てられていないことを確認します
   mcctl world list

   # ワールドを別のサーバーに移動します（両方のサーバーを停止した状態で）
   mcctl world release <world-name>
   mcctl world assign <world-name> <server-name>
   ```

### ワールドの割り当てが拒否される

**症状**: `mcctl world assign`、`mcctl world release`、`mcctl world new --server`、`mcctl create --world`、`mcctl config <server> LEVEL <world>`、`mcctl world delete`、または対応する Web Console や API の操作が拒否される（API: `409 Conflict`）。

**原因**: ワールドは `servers/<name>/config.env` の `LEVEL` によってサーバーに割り当てられ（ロックファイルはありません）、1 つのワールドは 1 つのサーバーでしか使用できません。次の場合にリクエストは拒否されます。

- 別のサーバーがすでにそのワールドを使用している（ワールドとその `<world>_nether` / `<world>_the_end` フォルダーは 1 つのワールドとして扱われます）、または削除しようとしているワールドをサーバーが使用している（`--force` でもこれは上書きできません）
- サーバーが実行中、一時停止中、再起動中、または created 状態である（自動では停止されません）
- サーバーがワールドを `servers/<name>/data` 内に保持している。`mcctl migrate worlds` でワールドを `worlds/` に移動するまで、別のワールドを割り当てることも、そのワールドを解放することもできません
- いずれかのサーバーの `config.env` を読み取れない、またはその `LEVEL` を安全に解釈できない（パス区切り文字、`.`/`..`、引用符、制御文字、シングルクォート外の `${VAR}`、またはサポートされていない `--universe` の場所）。修正されるまで、すべての割り当て変更とワールドの削除/リセットは拒否されます

**診断**:

```bash
# ワールドごとに "assigned: <servers>" を表示し、重複や読み取れない設定について警告します
mcctl world list

# 各サーバーがどのワールドを使用しているか確認します
grep -E '^(LEVEL|WORLD_NAME)=' servers/*/config.env
```

**解決方法**:

1. サーバーを停止します（`mcctl stop <server-name>`）。
2. 別のサーバーが使用しているワールドを解放するには、停止したそのサーバーで `mcctl world release <world-name>` を実行します。そのサーバーは自身のデフォルトワールド `<server>` に戻ります。
3. `config.env` が読み取れないと報告された場合は、その `LEVEL` 行を単純な `LEVEL=<name>` に修正し、コマンドを再度実行してください。
4. サーバーがワールドを `servers/<name>/data` 内に保持しているというエラーが表示された場合は、サーバーを停止し、先に `mcctl migrate worlds --server <server-name>` を実行してください。
5. `created` 状態のサーバー（例: `mcctl update` で再作成された後）は、`mcctl stop` では停止されません。一度起動してから停止してください: `mcctl start <server-name> && mcctl stop <server-name>`。

!!! note "旧バージョンのインストールでの重複割り当て"
    旧バージョンでは、2 つのサーバーで同じワールドを使用できました。これらは報告されますが、修正はされません。`mcctl world list` は警告付きで `assigned: a, b` と表示し、`GET /api/worlds` は `assignmentWarnings` で返し、Web Console には警告アラートが表示されます。1 つを除くすべてのサーバーに別のワールドを割り当ててください。

!!! tip "残っている `worlds/.locks`"
    `mcctl` は `worlds/.locks` の読み取り、書き込み、作成を行わなくなりました。既存のディレクトリは無害であり、`rm -rf worlds/.locks` で安全に削除できます。

### Mod/プラグインが読み込まれない

**症状**: サーバーは起動するが、Mod やプラグインが表示されない。

**診断**:

```bash
mcctl logs <server-name> | grep -i "mod\|plugin"
```

**主な原因**:

| 原因 | 解決方法 |
|-------|----------|
| サーバータイプが正しくない | Mod には FORGE/FABRIC、プラグインには PAPER を使用します |
| バージョンの不一致 | Mod のバージョンを Minecraft のバージョンに合わせます |
| 依存関係の不足 | 必要な依存 Mod をインストールします |
| ファイルの権限 | shared/ ディレクトリ内のファイルの所有者を確認します |

### sudo パスワードが /etc/avahi/hosts に書き込まれる問題（2.32.0 より前）

**影響を受ける環境**: 2.32.0 より前の mcctl でサーバーを作成し、`MCCTL_SUDO_PASSWORD`、`--sudo-password`、または Web コンソールの sudo パスワード欄で sudo パスワードを指定した場合。

その時点で sudo がパスワードを要求する必要がなかった場合（直前の `sudo` による認証情報のキャッシュ、または sudoers の `NOPASSWD`）、パスワードの行が平文で `/etc/avahi/hosts` に追記されていました。このファイルはホスト上のすべてのユーザーが読み取れます。2.32.0 でこの問題は修正されていますが、既存のファイルは自動的には変更されません。

**確認**: コメント、空行、または単一の `<IPv4> <name>.local` エントリ以外の行を一覧表示します。

```bash
grep -nvE '^[[:space:]]*(#|$)|^[0-9.]+[[:space:]]+[^[:space:]]+\.local[[:space:]]*$' /etc/avahi/hosts
```

何も出力されなければ、ファイルに問題はありません。出力される各行の先頭には行番号が付きます。パスワードそのものの行や、`192.168.1.10,100.64.0.5 myserver.local` のように複数の IP を含むエントリは修正が必要です。

**修正**:

1. 行番号を指定して問題の行を削除し（`<N>` を置き換えてください）、avahi を再起動します。

    ```bash
    sudo sed -i '<N>d' /etc/avahi/hosts
    sudo systemctl restart avahi-daemon
    ```

2. パスワードの行があった場合は、`passwd` でそのアカウントのパスワードを変更してください。
3. 複数 IP のエントリの場合は、`.env` の `HOST_IP` を 1 つの IPv4 アドレスに設定し（複数の場合は `HOST_IPS` を使用）、エントリを再度追加します: `echo '192.168.1.10 myserver.local' | sudo tee -a /etc/avahi/hosts`。

### mc-router が Docker ソケットを読み取れない

**症状**: `mcctl logs router` に `/var/run/docker.sock` に対する `permission denied` が表示され、接続時にサーバーがルーティングも起動もされない。

**原因**: mc-router 1.46 以降は非 root ユーザーとして実行され、`docker-compose.yml` の `group_add: ["${DOCKER_GID:-999}"]` を通じてソケットを読み取ります。`.env` の `DOCKER_GID` がソケットのグループと一致している必要があります。

**修正**:

```bash
stat -c %g /var/run/docker.sock                  # socket group ID (Linux)
grep '^DOCKER_GID=' ~/minecraft-servers/.env     # must match
mcctl upgrade                                    # sets DOCKER_GID from the socket and patches the router service
mcctl router start                               # recreate mc-router with the new group
```

### 以前の `mcctl migrate worlds` の後、サーバーが空のワールドで起動する

**症状**: 以前はワールドがあったサーバーが新しい空のワールドで起動する、または `mcctl status` / `mcctl world list` でそのサーバーに `needs migration` と表示される。

**原因**: 以前の `mcctl migrate worlds` が、ワールドを移動せずに（または一部だけ移動して）サーバーの `LEVEL` と `EXTRA_ARGS` を設定しました。その結果、サーバーは `worlds/<LEVEL>` に新しいワールドを作成します。元のワールドは `servers/<name>/data/<LEVEL>` に残っています。

**診断**:

```bash
mcctl status                       # lists servers with "needs migration"
ls worlds/ servers/<name>/data     # is there a worlds/<LEVEL> next to the original?
```

**解決方法**: サーバーを停止し、空の `worlds/<LEVEL>`（および `_nether`、`_the_end`）が存在する場合は別の場所に移動してから、`mcctl migrate worlds --server <name>` を実行してサーバーを起動します。詳しい手順は [以前の `mcctl migrate worlds` からの復旧](../cli/commands.md#recovering-after-an-earlier-mcctl-migrate-worlds) を参照してください。元のワールドが読み込まれるまで、移動したフォルダーは削除しないでください。

**影響を受けるバージョン**: この修正を含むバージョンより前に `mcctl migrate worlds` を実行したインストール（[changelog](https://github.com/smallmiro/minecraft-server-manager/blob/main/CHANGELOG.md) の `[Unreleased]` を参照）。

### Node.js の変更後に Web Console が 500 を返す

**症状**: Console のページが HTTP 500 を返し、`pm2 logs mcctl-console` に `NODE_MODULE_VERSION` または `ERR_DLOPEN_FAILED` が表示される。

**原因**: ネイティブモジュール `better-sqlite3` が、PM2 デーモンが実行している Node.js とは異なるバージョン向けにビルドされています。

**修正**: `mcctl console service status` に手順が表示されます。mcctl をインストールしたときの Node.js バージョンに切り替え（例: `nvm use 22`）、`mcctl console service restart --console --force` を実行してください。再起動後もサービスを復帰させる場合は、`mcctl console service enable` を再度実行してください。[アップグレード手順書の手順 4](../advanced/upgrade-runbook.md#4-restart-api--console-if-needed) も参照してください。

### `mcctl console` で接続できない

**症状**: `mcctl console <server-name>`（または `mcctl rcon <server-name>`）で `Failed to connect to RCON` と表示される。

**原因**: `mcctl console` は Docker ネットワーク上のコンテナの IP アドレスに TCP で接続します。サーバーが完全に起動しており、ホストからその IP に到達できる必要があります。macOS の Docker Desktop では、その IP が公開されない場合があります。

**修正**: `mcctl logs <server-name>` に `Done` が表示されるまで待つか、コンテナ内で `rcon-cli` を実行する `mcctl exec <server-name> <command>` を使用してください。

---

## ヘルプを得る

ここに記載されていない問題の場合:

1. **サーバーログを確認する**: `mcctl logs <server-name> -n 200`
2. **Docker のログを確認する**: `docker logs mc-<server-name>`
3. **AI アシスタントに質問する**: [AI Assistant](https://notebooklm.google.com/notebook/e91b656e-0d95-45b4-a961-fb1610b13962)
4. **GitHub Issue を作成する**: [GitHub Issues](https://github.com/smallmiro/minecraft-server-manager/issues)

問題を報告する際は、次の情報を含めてください。

- mcctl のバージョン（`mcctl --version`）
- Docker のバージョン（`docker --version`）
- オペレーティングシステム
- 関連するログ出力
- 再現手順
