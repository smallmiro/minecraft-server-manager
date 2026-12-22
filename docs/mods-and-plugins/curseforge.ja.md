# CurseForge

最大の Mod ホスティングプラットフォームである [CurseForge](https://www.curseforge.com/minecraft) から Mod やプラグインをダウンロードします。

## 概要

| 項目 | 値 |
|---------|-------|
| 公式サイト | [https://www.curseforge.com/minecraft](https://www.curseforge.com/minecraft) |
| API キーの要否 | **不要**（Java 17+ イメージに組み込み済み。`CF_API_KEY` の設定が必要なのは java8/Java 17 より前のタグを使う場合か、独自のキーを使う場合のみ） |
| API コンソール | [https://console.curseforge.com/](https://console.curseforge.com/) |
| 依存関係の解決 | 手動（メタデータのみ） |
| Mod ライブラリの規模 | 最大 |

## mcctl によるクイックスタート

### ステップ 1: API キーを取得する

Java 17+ イメージにはキーが含まれているため、このステップは不要です。mcctl は新しいサーバーに `VERSION` に応じたタグを割り当てるため、`-v 1.16.5` 以前で作成したモッドパックサーバーは `java8` で動作し、キーが必要になります。独自のキーが必要なのは、`java8` などの Java 17 より前のタグを使う場合か、自分のキーを使いたい場合のみです。

1. [CurseForge API コンソール](https://console.curseforge.com/)にアクセスします
2. サインインして API キーを作成します
3. ステップ 2 でサーバーにキーを設定するか、[ステップ 4: API キーを設定する](#step-4-configure-api-key)の手順ですべてのサーバーに設定します

### ステップ 2: サーバーを作成して Mod を追加する

```bash
# Forge サーバーを作成します
mcctl create modded -t FORGE -v 1.20.4

# 独自のキーを使用する場合のみ(java8 など Java 17 より前のタグ、または独自のキー)
mcctl config modded CF_API_KEY '<your-api-key>'

# CurseForge の mod を追加します
mcctl config modded CURSEFORGE_FILES "jei,journeymap,jade"

# 再起動して変更を反映します
mcctl stop modded && mcctl start modded
```

!!! note "API キーは任意"
    Java 17+ イメージには CF_API_KEY が組み込まれています。設定が必要なのは java8/Java 17 より前のタグを使う場合か、独自のキーを使う場合のみです。`mcctl config` でサーバーごとに設定してください。プラットフォームの `.env` にのみ記載したキーはサーバーに渡されません。

## API キーの取得 {#getting-api-key}

### ステップ 1: CurseForge アカウントを作成する

1. [CurseForge](https://www.curseforge.com/) にアクセスします
2. 「Sign In」または「Register」をクリックします
3. 登録手続きを完了します

### ステップ 2: API コンソールにアクセスする

1. [https://console.curseforge.com/](https://console.curseforge.com/) にアクセスします
2. CurseForge アカウントでサインインします
3. API 利用規約に同意します

### ステップ 3: API キーを生成する

1. 「Create API Key」をクリックするか、API Keys セクションに移動します
2. キーにわかりやすい名前を付けます（例: "Minecraft Docker Server"）
3. 生成された API キーをすぐにコピーします

!!! danger "セキュリティ"
    - API キーは安全に保管してください
    - API キーをバージョン管理システムにコミットしないでください
    - `.env` を `.gitignore` ファイルに追加してください

### ステップ 4: API キーを設定する {#step-4-configure-api-key}

1 つのサーバーにキーを設定する場合:

```bash
mcctl config myserver CF_API_KEY '<your-api-key>'
```

すべてのサーバーに設定する場合は、`~/minecraft-servers/servers/global.env` に `CF_API_KEY` の行を追加し、`~/minecraft-servers/.env` に値をシングルクォートで囲んで記載してから、サーバーを停止して再度起動します。

```bash
# servers/global.env
CF_API_KEY

# .env
CF_API_KEY='your_api_key_here'
```

`.env` にのみ記載したキーはサーバーに渡されません。サーバーが受け取るのは、`servers/global.env` に名前が記載された `.env` のキーのみです。

!!! tip "`$` を含むキー"
    `mcctl config` は値を自動的にシングルクォートで囲んで書き込みます。また、`.env` でもシングルクォートで囲めば値はそのまま扱われます。`$` を `$$` とエスケープしないでください。シングルクォート内では `$$` のままになります。

## 対応している参照形式

| 形式 | 説明 | 例 |
|--------|-------------|---------|
| プロジェクト URL | Mod ページの完全な URL | `https://www.curseforge.com/minecraft/mc-mods/jei` |
| ファイル URL | 特定のファイルを指す URL | `https://www.curseforge.com/minecraft/mc-mods/jei/files/4593548` |
| スラッグ | URL 内の短い識別子 | `jei` |
| プロジェクト ID | 数値のプロジェクト識別子 | `238222` |
| Slug:FileID | スラッグと特定のファイル | `jei:4593548` |
| ID:FileID | プロジェクト ID とファイル ID | `238222:4593548` |
| Slug@Version | スラッグとバージョン文字列 | `jei@10.2.1.1005` |

!!! tip "プロジェクト ID の確認方法"
    1. CurseForge で Mod のページにアクセスします
    2. 「About Project」セクションまでスクロールします
    3. 「Project ID」を確認します（例: JEI の場合は 238222）

## mcctl による設定

### 基本設定

```bash
# mod を追加します(カンマ区切り)
mcctl config myserver CURSEFORGE_FILES "jei,journeymap,jade"

# 再起動して反映します
mcctl stop myserver && mcctl start myserver
```

### 特定のバージョン

```bash
# 特定のファイル ID に固定します
mcctl config myserver CURSEFORGE_FILES "jei:4593548,journeymap:4596105"

# バージョン文字列で固定します
mcctl config myserver CURSEFORGE_FILES "jei@10.2.1.1005"
```

### 参照形式の混在

```bash
# 異なる参照形式を併用します
mcctl config myserver CURSEFORGE_FILES "jei,journeymap:4596105,238222"
```

### mcctl mod を使用する場合

```bash
# CURSEFORGE_FILES に参照を追加します(mcctl はこれらを確認しません)
mcctl mod add myserver --curseforge jei journeymap jade

# 1 つを再び削除します
mcctl mod remove myserver jade
```

## 設定リファレンス

| 設定キー | 説明 |
|------------|-------------|
| `CURSEFORGE_FILES` | Mod 参照のカンマ区切りまたはスペース区切りリスト |

!!! note "API キーの設定場所"
    `CF_API_KEY` は `mcctl config` でサーバーごとに設定するか、`servers/global.env` にその名前を追加して `.env` の値をすべてのサーバーに渡します。`.env` にのみ記載したキーはサーバーに渡されません。

## 完全な例

### Forge Mod サーバー

```bash
# 起動せずにサーバーを作成します
mcctl create modded -t FORGE -v 1.20.4 --no-start

# mod を設定します
mcctl config modded CURSEFORGE_FILES "jei,journeymap,jade,mouse-tweaks,appleskin"
mcctl config modded MEMORY "6G"

# サーバーを起動します
mcctl start modded
```

### 複数のインストール元の混在（CurseForge + Modrinth）

```bash
# Fabric サーバーを作成します
mcctl create mixed -t FABRIC -v 1.21.1

# CurseForge の Mod（Java 17+ イメージでは CF_API_KEY は任意）
mcctl config mixed CURSEFORGE_FILES "jei,journeymap"

# Modrinth の mod(API キーは不要です)
mcctl config mixed MODRINTH_PROJECTS "fabric-api,sodium,lithium"

# 再起動して反映します
mcctl stop mixed && mcctl start mixed
```

### 再現性のためのバージョン固定

```bash
# 一貫したビルドのために特定のファイルバージョンを固定します
mcctl config myserver CURSEFORGE_FILES "jei:4593548,journeymap:4596105,jade:4587399"
```

## 自動削除とアップグレード

- 新しいバージョンが利用可能になると、ファイルは自動的に**アップグレード**されます
- **削除**された参照は自動的にクリーンアップされます
- CurseForge の Mod を削除するには、その参照を削除します。

```bash
# CURSEFORGE_FILES に記述されているとおりに参照を削除します
mcctl mod remove myserver jei journeymap
mcctl stop myserver && mcctl start myserver
```

リスト全体を削除するには、`servers/myserver/server.yaml` の `env:` 以下にある `CURSEFORGE_FILES` を削除し、`mcctl migrate spec myserver` を実行してから、サーバーを停止して再度起動します。

## 依存関係

!!! warning "依存関係の手動管理"
    CurseForge は不足している依存関係を検出できますが、自動的に解決することはできません。

    必須の依存関係は `CURSEFORGE_FILES` に手動で追加する必要があります。

例: JEI が Forge API を必要とする場合は、両方を追加する必要があります。

```bash
mcctl config myserver CURSEFORGE_FILES "jei,forge-api"
```

## 高度な設定（手動）

複雑な設定を行う場合は、`config.env` を直接編集してください。各値は 1 行に収めます。長いリストにはリストファイル（後述）を使用してください。

```bash
nano ~/minecraft-servers/servers/myserver/config.env
```

`config.env` の例:

```bash
# CurseForge の mod(1 行、カンマ区切り)
CURSEFORGE_FILES=jei,journeymap,jade,mouse-tweaks,appleskin,storage-drawers
```

### リストファイルを使用する

非常に大きな Mod リストの場合:

```bash
# mod リストファイルを作成します
nano ~/minecraft-servers/servers/myserver/data/cf-mods.txt
```

`cf-mods.txt` の内容:

```text
# Core mods
jei
journeymap

# Utility mods
jade
mouse-tweaks

# Specific versions
create:5678901
```

次に、`config.env` でこのファイルを参照します。

```bash
CURSEFORGE_FILES=@/data/cf-mods.txt
```

コンテナ内の `/data` は、サーバーの `servers/myserver/data/` フォルダーに対応します。

## トラブルシューティング

### よくある問題

| 問題 | 原因 | 解決策 |
|-------|-------|----------|
| 401 Unauthorized | API キーが無効または未設定 | サーバーの `CF_API_KEY` を確認する（`mcctl config <server> CF_API_KEY`、または `servers/global.env` と `.env`） |
| 403 Forbidden | API キーの権限不足 | コンソールで API キーを再生成する |
| Mod が見つからない | スラッグまたは ID の誤り | CurseForge の URL で確認する |
| バージョンの不一致 | Mod がサーバーのバージョンに対応していない | 互換性のあるバージョンのファイル ID を指定する |
| 依存関係の不足 | 依存関係が解決されていない | 必須の Mod を手動で追加する |

### API キーの設定を確認する

```bash
# 1 つのサーバーに設定されたキー(出力を共有しないでください!)
mcctl config myserver CF_API_KEY

# すべてのサーバーに渡されるキー
grep CF_API_KEY ~/minecraft-servers/servers/global.env ~/minecraft-servers/.env
```

### 現在の設定を確認する

```bash
# すべての設定を表示します
mcctl config myserver

# 特定の設定を表示します
mcctl config myserver CURSEFORGE_FILES
```

### サーバーログを表示する

```bash
# mod の読み込みエラーを確認します
mcctl logs myserver

# ログをリアルタイムで追跡します
mcctl logs myserver -f
```

### デバッグモード

問題のトラブルシューティングのため、デバッグ出力を有効にします。

```bash
mcctl config myserver DEBUG "true"
mcctl stop myserver && mcctl start myserver
mcctl logs myserver
```

### API キーを検証する

curl で API キーをテストします。

```bash
curl -H "x-api-key: YOUR_API_KEY" \
  "https://api.curseforge.com/v1/mods/238222"
```

## 関連項目

- [CurseForge 公式サイト](https://www.curseforge.com/minecraft)
- [CurseForge API コンソール](https://console.curseforge.com/)
- [Mod とプラグインの概要](index.md)
- [Modrinth ガイド](modrinth.md)
- [モッドパックガイド](modpacks.md)
- [CLI コマンドリファレンス](../cli/commands.md)
- [itzg 公式ドキュメント](https://docker-minecraft-server.readthedocs.io/en/latest/mods-and-plugins/curseforge-files/)
