# バックアップガイド

ワールドデータをプライベートな GitHub リポジトリへ自動バックアップするよう設定します。

## 概要

バックアップシステムが提供する機能:

- **Git ベースのバックアップ** - ワールドデータの完全なバージョン履歴
- **GitHub 連携** - プライベートリポジトリへの安全な保存
- **対話モードと CLI モード** - 柔軟なバックアップ管理
- **復元機能** - 過去の任意のバックアップへのロールバック

## 前提条件

- GitHub アカウント
- バックアップ用のプライベートリポジトリ
- `repo` スコープを持つ Personal Access Token
- ホスト上の git 2.31 以降（`git --version`）。古い git の場合は、わかりやすいエラーで拒否されます

## セットアップ

### ステップ 1: プライベートリポジトリを作成する

1. [github.com/new](https://github.com/new) にアクセスします
2. リポジトリ名を入力します（例: `minecraft-worlds-backup`）
3. **Private** を選択します
4. **Create repository** をクリックします

### ステップ 2: Personal Access Token を作成する

1. [GitHub Settings > Developer settings > Personal access tokens](https://github.com/settings/tokens) にアクセスします
2. **Generate new token (classic)** をクリックします
3. わかりやすい名前を付けます（例: "Minecraft Backup"）
4. スコープとして **repo**（プライベートリポジトリのフルコントロール）を選択します
5. **Generate token** をクリックします
6. **トークンはすぐにコピーしてください** - 再表示されません！

!!! warning "トークンのセキュリティ"
    - トークンをバージョン管理にコミットしないでください
    - トークンは `.env` ファイルにのみ保存してください
    - 漏洩した場合は再生成してください

### ステップ 3: バックアップを設定する

`mcctl backup init` を実行します。トークン、リポジトリ、ブランチ、サーバー停止時にバックアップするかどうかを尋ねられ、それらが `.env` に書き込まれます（バックアップがすでに設定されている場合は上書き前に確認され、`--force` を指定するとこの確認を省略します）。

または、`~/minecraft-servers/.env` を直接編集します:

```bash
# GitHub バックアップの設定
BACKUP_GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
BACKUP_GITHUB_REPO=yourusername/minecraft-worlds-backup
BACKUP_GITHUB_BRANCH=main
BACKUP_AUTO_ON_STOP=true
```

| 変数 | 説明 | 必須 |
|----------|-------------|----------|
| `BACKUP_GITHUB_TOKEN` | Personal Access Token | はい |
| `BACKUP_GITHUB_REPO` | `username/repo` 形式のリポジトリ | はい |
| `BACKUP_GITHUB_BRANCH` | 対象ブランチ | いいえ（デフォルト: main） |
| `BACKUP_AUTO_ON_STOP` | サーバー停止時の自動バックアップ | いいえ（デフォルト: false） |

### ステップ 4: 設定を確認する

```bash
mcctl backup status
```

期待される出力:

```
Backup Configuration:

  Status: Configured
  Repository: yourusername/minecraft-worlds-backup
  Branch: main
  Auto backup: enabled
```

---

## バックアップの使用

### 手動バックアップ

#### 対話モード

```bash
mcctl backup push
```

コミットメッセージの入力を求められます。

#### CLI モード

```bash
mcctl backup push -m "Before server upgrade"
mcctl backup push -m "Weekly backup"
```

### バックアップ履歴の表示

```bash
mcctl backup history
```

出力:

```
Backup History:

  abc1234  Before server upgrade    2024-01-15
  def5678  Weekly backup            2024-01-08
  ghi9012  Initial backup           2024-01-01
```

スクリプト向けの JSON 出力:

```bash
mcctl backup history --json
```

### バックアップからの復元 {#restore-from-backup}

#### 対話モード

```bash
mcctl backup restore
```

選択可能なバックアップの一覧が表示されます。

#### CLI モード

```bash
mcctl backup restore abc1234          # asks for confirmation
mcctl backup restore abc1234 --force  # no prompt (scripts)
```

復元のルール:

- **最初にすべてのサーバーを停止してください。** いずれかのサーバーが動作中の場合や、Docker に問い合わせできない場合、復元は拒否されます。
- 復元結果はバックアップのコミットと完全に一致します。そのコミット以降に追加されたファイルは混在せず、削除されます。
- `worlds/.locks` は一切変更されません。
- サーバー内部のワールド（`servers/<name>/data/<LEVEL>`）は、コミットに含まれるサーバーについてのみ復元されます。現在の `LEVEL` がコミット内のワールドと異なるサーバーは拒否されます（`restore_conflict`）。
- 置き換えられたデータは `~/minecraft-servers/backups/restore-previous/<timestamp>/` に保存されます。最新の 3 つが保持され、それより古いものは復元成功後に削除されます。

!!! warning "復元中のオートスケール"
    mc-router は、プレイヤーが接続するとサーバーを起動する場合があります。復元処理では動作中のサーバーを 2 回確認しますが、最後の確認から復元完了までの間に起動したサーバーは防げません。復元前に `mc-router` を停止してください（または誰も接続しないようにしてください）。

!!! danger "データ上書きの警告"
    復元すると現在のワールドデータが置き換えられます。事前にバックアップを取ることを検討してください:
    ```bash
    mcctl backup push -m "Backup before restore"
    mcctl backup restore abc1234
    ```

---

## 自動バックアップ

### サーバー停止時

サーバー停止時の自動バックアップを有効にします:

```bash
# .env
BACKUP_AUTO_ON_STOP=true
```

`mcctl stop <server>`、および Web コンソールや API からの停止では、サーバーの停止後に `mcctl backup push --auto` と同様にバックアップが行われます。確認プロンプトは表示されず、別のバックアップが実行中の場合は最大 10 分間待機します。バックアップの失敗は警告（CLI）またはログエントリ（API）として扱われ、停止処理自体が失敗することはありません。API ではバックアップがバックグラウンドで実行されるため、停止リクエストが先に応答を返します。mcctl-api は終了時に実行中のバックアップを待機し、90 秒経過するとバックアップを中止して、終了前に自動保存を再度有効化（`save-on`）します（合計で最大 2 分）。このリリースより前に `mcctl console init` でセットアップした環境では、この待機のために `ecosystem.config.cjs` に `kill_timeout` が必要です（[アップグレード手順書のステップ 4-2](upgrade-runbook.md#pm2-kill-timeout)）。`mcctl stop --all` ではバックアップは行われません。

### スケジュールバックアップ {#scheduled-backups}

保持ポリシー付きのスケジュールバックアップには、`mcctl backup schedule add`（または Web コンソール）を使用します。例: `mcctl backup schedule add --cron daily --name nightly --max-count 7`。コマンド: [`mcctl backup schedule`](../cli/commands.md#mcctl-backup-schedule)。

スケジュールは mcctl-api 内で実行されるため、Web コンソールのサービスがセットアップ済み（`mcctl console init`）で、動作している必要があります。Web コンソールで行った変更は即座に反映されます。mcctl-api はスケジュールを 1 分ごとに確認するため、CLI で行った変更は 1 分以内に反映されます。

mcctl-api を使用しない場合は、通常の cron ジョブを使用してください:

```cron
# Daily backup at 4 AM (--auto: no prompt, waits for a running backup)
0 4 * * * /usr/local/bin/mcctl backup push --auto
```

---

## バックアップ対象

- `worlds/.locks` を除く `worlds/` ディレクトリ全体
- サーバー内部のワールド: ワールドが `worlds/` にないサーバーの `servers/<name>/data/<LEVEL>`（存在する場合は `<LEVEL>_nether` と `<LEVEL>_the_end` も含む）

動作中のサーバーは、コピー前に `save-off`、`save-all flush`、コピー、`save-on` の順でデータがフラッシュされます。`save-on` はバックアップが失敗した場合でも送信されます。動作中のサーバーが RCON に応答しない場合は、書き込み中のワールドをコピーせず、バックアップを失敗とします。

前回のバックアップ以降に変更がない場合、バックアップは "No changes to backup" で成功します。

### バックアップ対象外

- サーバー設定ファイル（`servers/*/config.env`、compose ファイル）
- プラグイン/Mod（shared/*）
- コンテナデータ（ログ、一時ファイル）

!!! tip "サーバー設定は別途バックアップしてください"
    mcctl を使用してサーバー設定をバックアップします:
    ```bash
    mcctl server-backup myserver
    mcctl server-backup myserver --list
    mcctl server-restore myserver
    ```

### 削除されたワールド {#deleted-worlds}

前回のバックアップに含まれるワールドが見つからない場合、削除を記録せずにバックアップを中止します（そうしないと、マウントの欠落によってバックアップからすべてのワールドが削除されてしまうためです）。意図的にワールドを削除した場合は、一度だけ同意してください:

```bash
mcctl backup push --allow-missing
```

Web コンソールでは、プッシュダイアログで **Remove worlds I deleted on purpose** にチェックを入れます。スケジュールバックアップではこのフラグが渡されることはなく、失敗メッセージに該当コマンドが表示されます。`servers/<name>/` ディレクトリ全体を削除した場合は、意図的な削除とみなされます。

---

## リポジトリの構成

```text
minecraft-worlds-backup/
├── README.md                 # Auto-generated
├── worlds/
│   ├── survival/
│   └── creative/
└── servers/
    └── myserver/
        ├── world/            # server-internal world
        └── world_nether/
```

ローカルの作業コピーは `~/minecraft-servers/backups/worlds` です。手動で編集しないでください。

---

## ストレージに関する考慮事項

### リポジトリサイズ

GitHub ではリポジトリに次の制限があります:

| 制限 | 値 |
|-------|-------|
| 推奨最大サイズ | 1 GB |
| ハードリミット | 5 GB |
| 個別ファイルの上限 | 100 MB |

大きなワールドの場合は、次を検討してください:

- 大きなファイルに Git LFS を使用する
- バックアップを圧縮する
- 代替ストレージ (S3、Backblaze) を使用する

### バックアップサイズの削減

```bash
# ワールドのサイズを確認します
du -sh ~/minecraft-servers/worlds/*

# Output:
# 256M  ~/minecraft-servers/worlds/survival
# 128M  ~/minecraft-servers/worlds/creative
```

---

## トラブルシューティング

### 認証に失敗する

```
Error: Authentication failed
```

1. トークンに `repo` スコープがあることを確認します
2. トークンの有効期限が切れていないことを確認します
3. 必要に応じてトークンを再生成します

### リポジトリが見つからない

```
Error: Repository not found
```

1. リポジトリ名の綴りを確認します
2. リポジトリがプライベート (パブリックではない) であることを確認します
3. トークンがリポジトリにアクセスできることを確認します

### 別のバックアップが実行中

```
Error: Another backup operation is running (push, pid 1234 on host, since ...)
```

push、restore、保持期間による削除は 1 つのロック `~/minecraft-servers/backups/.backup.lock` を共有します。バックアップが実行されていない場合 (たとえば別のホストでクラッシュした後) は、記載されているプロセスが存在しないことを確認してから、このファイルを削除してください。

### ソースにワールドが見つからない

[削除されたワールド](#deleted-worlds) を参照してください。`mcctl backup push --allow-missing` は、削除が意図したものである場合にのみ使用してください。

### 実行中のサーバーを停止する

サーバーの実行中はリストアが拒否されます。サーバーを停止 (`mcctl stop <server>`) してから再試行してください。

### リストアが完了しなかった

```
Error: A restore did not finish; recover manually from .../backups/restore-previous/<timestamp>
```

リストアが失敗し、完全にはロールバックできませんでした。復旧するまで、以降のすべての push とリストアはブロックされます:

1. `backups/restore-previous/<timestamp>/INCOMPLETE` を開きます。各対象 (`live`) と、その以前のデータの保存先 (`previous`) が記載されています。
2. 各対象について、`live` が存在しないか正しくない場合は、`previous` のパスを `live` に戻します。リストアによってすでに移動されていたデータは `.new/` の下にあります。
3. `INCOMPLETE` ファイルを削除します。

### サポートされていないレイアウト

`unsupported_layout` は次のいずれかを意味します:

- ワールドにシンボリックリンクが含まれている (シンボリックリンクはバックアップもリストアもされません)。
- `worlds/`、`servers/<name>/`、`backups/` が異なるファイルシステム上にある (リストアはディレクトリを移動するため、これらが同一のファイルシステム上にある必要があります)。

### 古い `worlds.bak.<timestamp>` ディレクトリ

以前のバージョンでは、リストアのたびに `worlds/` の隣に `worlds.bak.<timestamp>` のコピーが残されていました。現在は作成されません。不要になったら手動で削除してください:

```bash
ls -d ~/minecraft-servers/worlds.bak.*
rm -rf ~/minecraft-servers/worlds.bak.<timestamp>
```

### 大きなファイルのエラー

```
Error: File exceeds 100MB limit
```

大きなファイルには Git LFS を使用してください:

```bash
cd ~/minecraft-servers/backups/worlds
git lfs install
git lfs track "*.dat"
git lfs track "*.mca"
git add .gitattributes
git commit -m "Enable Git LFS"
```

---

## その他のバックアップ戦略

### ローカルバックアップ

```bash
# シンプルな tar バックアップ
tar -czvf backup-$(date +%Y%m%d).tar.gz ~/minecraft-servers/worlds/

# rsync を使用する場合
rsync -av ~/minecraft-servers/worlds/ /backup/minecraft/worlds/
```

ワールドは Docker ボリュームではなく、サーバーにバインドマウントされたホストディレクトリです。コピー中にワールドが書き込まれないよう、コピーの前にサーバーを停止してください。

### クラウドストレージ

```bash
# AWS S3
aws s3 sync ~/minecraft-servers/worlds/ s3://my-bucket/minecraft/

# Backblaze B2
b2 sync ~/minecraft-servers/worlds/ b2://my-bucket/minecraft/
```

---

## ベストプラクティス

1. **定期的なバックアップ** - 毎日の自動バックアップ + 変更前の手動バックアップ
2. **リストアのテスト** - バックアップが機能することを定期的に確認する
3. **複数の保存先** - GitHub + ローカル/クラウドバックアップ
4. **変更の記録** - 意味のあるコミットメッセージを使用する
5. **サイズの監視** - リポジトリの増大に注意する

## 関連項目

- **[CLI コマンド](../cli/commands.md)** - すべてのバックアップコマンド
- **[クイックスタート](../getting-started/quickstart.md)** - 基本セットアップ
- **[GitHub Docs: 個人用アクセストークン](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/creating-a-personal-access-token)**
