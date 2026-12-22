# Modrinth

オープンソースの Mod ホスティングプラットフォームである [Modrinth](https://modrinth.com/) から Mod やプラグインをダウンロードします。

## 概要

| 項目 | 値 |
|---------|-------|
| 公式サイト | [https://modrinth.com/](https://modrinth.com/) |
| API キーの要否 | 不要 |
| 依存関係の解決 | 自動（任意） |
| バージョンの自動検出 | あり |
| 対応タイプ | Mod、プラグイン、データパック |

## mcctl によるクイックスタート

### サーバーを作成して Mod を追加する

```bash
# Fabric サーバーを作成します
mcctl create modded -t FABRIC -v 1.21.1

# Modrinth の mod を追加します
mcctl config modded MODRINTH_PROJECTS "fabric-api,lithium,sodium"

# 依存関係の自動ダウンロードを有効にします
mcctl config modded MODRINTH_DOWNLOAD_DEPENDENCIES "required"

# 再起動して変更を反映します
mcctl stop modded && mcctl start modded
```

### Paper サーバーにプラグインを追加する

```bash
# Paper サーバーを作成します
mcctl create survival -t PAPER -v 1.21.1

# Modrinth のプラグインを追加します
mcctl config survival MODRINTH_PROJECTS "luckperms,chunky,spark"

# 再起動して変更を反映します
mcctl stop survival && mcctl start survival
```

### mcctl mod を使用する場合

```bash
# Modrinth を検索します
mcctl mod search lithium

# スラッグまたはプロジェクト ID でプロジェクトを追加します。mcctl は事前に Modrinth 上で確認します
mcctl mod add modded fabric-api lithium

# 再起動して変更を反映します
mcctl stop modded && mcctl start modded
```

`mcctl mod add` は各プロジェクトのスラッグを `MODRINTH_PROJECTS` に追加します。バージョン指定子とローダープレフィックス（後述）は `mcctl config` で設定してください。

## プロジェクトスラッグの確認方法

スラッグは、URL の `/mod/` または `/plugin/` より後の部分です。

例: `https://modrinth.com/mod/fabric-api` -> スラッグは `fabric-api`

!!! tip "プロジェクトスラッグ"
    Modrinth のプロジェクトスラッグとプロジェクト ID のどちらでも使用できます。

## プロジェクトの記述形式

`MODRINTH_PROJECTS` の値では、次のような形式を使用できます。

| 形式 | 説明 | 例 |
|--------|-------------|---------|
| `project` | 最新のリリース | `fabric-api` |
| `project:version` | 特定のバージョン ID または番号 | `fabric-api:0.92.0` |
| `project:release` | 最新のリリース版 | `fabric-api:release` |
| `project:beta` | 最新のベータ版 | `lithium:beta` |
| `project:alpha` | 最新のアルファ版 | `sodium:alpha` |
| `prefix:project` | ローダーの上書き | `fabric:sodium` |

### バージョン指定子

```bash
# 最新リリース
mcctl config myserver MODRINTH_PROJECTS "fabric-api"

# 特定のバージョン
mcctl config myserver MODRINTH_PROJECTS "fabric-api:0.92.0"

# ベータ版
mcctl config myserver MODRINTH_PROJECTS "lithium:beta"

# バージョンが混在する複数の mod
mcctl config myserver MODRINTH_PROJECTS "fabric-api,sodium:release,iris:beta"
```

### ローダープレフィックス

特定のプロジェクトについて、自動検出されたローダーを上書きします。

```bash
# Fabric ローダーを強制します
mcctl config myserver MODRINTH_PROJECTS "fabric:fabric-api"

# プラグイン用に Paper ローダーを強制します
mcctl config myserver MODRINTH_PROJECTS "paper:luckperms"

# Datapack
mcctl config myserver MODRINTH_PROJECTS "datapack:better-villages"
```

## 設定オプション

### 基本設定

```bash
# mod を追加します(カンマ区切り)
mcctl config myserver MODRINTH_PROJECTS "fabric-api,lithium,sodium"

# 依存関係を自動的にダウンロードします
mcctl config myserver MODRINTH_DOWNLOAD_DEPENDENCIES "required"

# すべての mod のデフォルトのバージョンタイプ
mcctl config myserver MODRINTH_PROJECTS_DEFAULT_VERSION_TYPE "release"
```

### 依存関係のオプション

| 値 | 説明 |
|-------|-------------|
| `none` | 依存関係をダウンロードしない（イメージのデフォルト） |
| `required` | 必須の依存関係のみダウンロード |
| `optional` | 必須および任意の依存関係をダウンロード |

mcctl で作成した新しいサーバーは `required` で開始されます。

### バージョン管理

```bash
# mod から Minecraft のバージョンを自動検出します
mcctl config myserver VERSION_FROM_MODRINTH_PROJECTS "true"

# ローダータイプを上書きします
mcctl config myserver MODRINTH_LOADER "fabric"
```

## 設定リファレンス

| 設定キー | デフォルト | 説明 |
|------------|---------|-------------|
| `MODRINTH_PROJECTS` | - | プロジェクトのカンマ区切りリスト（リストファイルでは 1 行に 1 つ） |
| `MODRINTH_DOWNLOAD_DEPENDENCIES` | `none`（mcctl の新規サーバー: `required`） | `none`、`required`、または `optional` |
| `MODRINTH_PROJECTS_DEFAULT_VERSION_TYPE` | `release` | デフォルト: `release`、`beta`、`alpha` |
| `VERSION_FROM_MODRINTH_PROJECTS` | `false` | Minecraft バージョンを自動設定 |
| `MODRINTH_LOADER` | auto | ローダータイプを上書き |

## 完全な例

### Fabric パフォーマンスサーバー

```bash
# 起動せずにサーバーを作成します
mcctl create performance -t FABRIC -v 1.21.1 --no-start

# mod を設定します
mcctl config performance MODRINTH_PROJECTS "fabric-api,lithium,phosphor,ferritecore,krypton,c2me-fabric"
mcctl config performance MODRINTH_DOWNLOAD_DEPENDENCIES "required"
mcctl config performance MEMORY "4G"

# サーバーを起動します
mcctl start performance
```

### Paper プラグインサーバー

```bash
# 起動せずにサーバーを作成します
mcctl create survival -t PAPER -v 1.21.1 --no-start

# プラグインを設定します
mcctl config survival MODRINTH_PROJECTS "luckperms,vault,chunky,spark"
mcctl config survival MEMORY "4G"

# サーバーを起動します
mcctl start survival
```

### 複数のバージョンタイプを混在させる

```bash
# デフォルトをベータに設定します
mcctl config myserver MODRINTH_PROJECTS_DEFAULT_VERSION_TYPE "beta"

# 個別の mod を上書きします
mcctl config myserver MODRINTH_PROJECTS "fabric-api,sodium:release,iris:alpha"
```

## 高度な設定（手動）

`mcctl config` で対応していない設定は、`config.env` を直接編集してください。各値は 1 行に収めます。長いリストにはリストファイル（後述）を使用してください。

```bash
nano ~/minecraft-servers/servers/myserver/config.env
```

`config.env` の例:

```bash
# Modrinth の mod(1 行、カンマ区切り)
MODRINTH_PROJECTS=fabric-api,lithium,phosphor,ferritecore,krypton,c2me-fabric

# 依存関係の設定
MODRINTH_DOWNLOAD_DEPENDENCIES=required

# カスタムローダー(カスタムサーバータイプ用)
MODRINTH_LOADER=fabric
```

### リストファイルを使用する {#using-listing-files}

非常に大きな Mod リストには、リストファイルを使用します。

```bash
# mod リストファイルを作成します
nano ~/minecraft-servers/servers/myserver/data/mods.txt
```

`mods.txt` の内容:

```text
# Performance mods
fabric-api
lithium
sodium

# Utility mods
iris:beta
modmenu

# Specific versions
fabric-api:0.92.0
```

次に、`config.env` でこのファイルを参照します。

```bash
MODRINTH_PROJECTS=@/data/mods.txt
```

## 自動削除

`MODRINTH_PROJECTS` からプロジェクトを削除すると、対応するファイルがサーバーから自動的に削除されます。

```bash
# リストから sodium を削除します
mcctl config myserver MODRINTH_PROJECTS "fabric-api,lithium"

# 再起動して反映します(sodium が削除されます)
mcctl stop myserver && mcctl start myserver
```

## トラブルシューティング

### よくある問題

| 問題 | 原因 | 解決策 |
|-------|-------|----------|
| Mod が見つからない | スラッグまたは ID の誤り | Modrinth の URL でスラッグを確認する |
| バージョンの不一致 | Mod がサーバーのバージョンに対応していない | `VERSION_FROM_MODRINTH_PROJECTS` を使用するか、互換性を確認する |
| 依存関係の不足 | 依存関係がダウンロードされていない | `MODRINTH_DOWNLOAD_DEPENDENCIES: "required"` を設定する |
| ローダーの誤り | 自動検出に失敗した | ローダープレフィックスまたは `MODRINTH_LOADER` を使用する |

### 現在の設定を確認する

```bash
# すべての設定を表示します
mcctl config myserver

# 特定の設定を表示します
mcctl config myserver MODRINTH_PROJECTS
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

## 関連項目

- [Modrinth 公式サイト](https://modrinth.com/)
- [Modrinth API ドキュメント](https://docs.modrinth.com/)
- [Mod とプラグインの概要](index.md)
- [CurseForge ガイド](curseforge.md)
- [CLI コマンドリファレンス](../cli/commands.md)
- [itzg 公式ドキュメント](https://docker-minecraft-server.readthedocs.io/en/latest/mods-and-plugins/modrinth/)
