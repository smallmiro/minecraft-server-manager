# 直接ダウンロード

URL から Mod やプラグインを直接ダウンロードするか、ローカルファイルを使用します。

## 概要

| 項目 | 値 |
|---------|-------|
| API キーの要否 | 不要 |
| 対応 | アクセス可能な任意の URL またはローカルファイル |
| 用途 | カスタム Mod、非公開ファイル、直接 URL |

## 方法

| 方法 | 説明 | 用途 |
|--------|-------------|----------|
| `MODS` / `PLUGINS` | 直接 URL のリスト | URL を指定したシンプルなダウンロード |
| 共有 plugins ディレクトリ | `shared/plugins/`、すべてのサーバーにマウント | 手動でダウンロードしたプラグイン |
| サーバーのデータフォルダー | `servers/<name>/data/mods/` | 単一サーバー用のローカル Mod ファイル |

## mcctl によるクイックスタート

### 直接 URL を使用する

```bash
# Fabric サーバーを作成します
mcctl create modded -t FABRIC -v 1.21.1

# 直接 URL から mod を追加します
mcctl config modded MODS "https://example.com/custom-mod.jar,https://github.com/user/repo/releases/download/v1.0/mod.jar"

# 再起動して反映します
mcctl stop modded && mcctl start modded
```

### ローカルファイルを使用する

- プラグイン: JAR を `~/minecraft-servers/shared/plugins/` に配置します。すべてのサーバーがこのディレクトリを `/plugins` に読み取り専用でマウントし、サーバーの起動時にイメージが JAR をサーバーの `plugins/` フォルダーにコピーします。
- Mod: JAR を各サーバー専用の `~/minecraft-servers/servers/<name>/data/mods/` に配置します。共有 mods フォルダーはありません。

## mcctl による設定

### MODS 変数

Forge/Fabric サーバーでは、URL から Mod をダウンロードします:

```bash
# 単一の mod
mcctl config myserver MODS "https://example.com/custom-mod.jar"

# 複数の mod(カンマ区切り)
mcctl config myserver MODS "https://example.com/mod1.jar,https://example.com/mod2.jar"

# 再起動して反映します
mcctl stop myserver && mcctl start myserver
```

### PLUGINS 変数

Paper/Spigot サーバーでは、URL からプラグインをダウンロードします:

```bash
# 単一のプラグイン
mcctl config myserver PLUGINS "https://example.com/custom-plugin.jar"

# 複数のプラグイン
mcctl config myserver PLUGINS "https://example.com/plugin1.jar,https://example.com/plugin2.jar"

# 再起動して反映します
mcctl stop myserver && mcctl start myserver
```

### mcctl mod を使用する場合

```bash
# URL を追記します: プラグインサーバー(Paper とそのフォーク、Spigot、Bukkit)では PLUGINS に、それ以外では MODS に追記します
mcctl mod add myserver --url https://example.com/custom-mod.jar
```

### 使用できる区切り文字

URL は次の文字で区切ることができます:

- カンマ: `url1,url2,url3`
- スペース: `url1 url2 url3`
- 改行: `MODS_FILE` または `PLUGINS_FILE` で指定したファイル内でのみ使用できます（[ファイルリストを使用する](#using-file-lists) を参照）

## 設定リファレンス

| 設定キー | 説明 |
|------------|-------------|
| `MODS` | カンマまたはスペース区切りの Mod URL またはコンテナパス |
| `PLUGINS` | カンマまたはスペース区切りのプラグイン URL またはコンテナパス |

## 共有ディレクトリ

### ディレクトリ構成

`mcctl init` によって `shared/` が作成されます。サーバーの `data/` フォルダーは、コンテナ内の `/data` に対応します:

```
~/minecraft-servers/
  shared/
    plugins/    # Mounted read-only at /plugins in every server
    mods/       # Not mounted by servers
  servers/<name>/data/
    mods/       # This server's mods (/data/mods)
    plugins/    # This server's plugins (/data/plugins)
```

### 共有ディレクトリを使用する

1. プラグインの JAR ファイルを `shared/plugins/` に配置します
2. サーバーを再起動します。イメージが JAR を各サーバーの `plugins/` フォルダーにコピーします
3. 設定は不要です

```bash
# 例: カスタムプラグインを追加します
cp ~/downloads/custom-plugin.jar ~/minecraft-servers/shared/plugins/

# 次回起動後、すべての Paper/Spigot サーバーで利用可能になります

# 1 つのサーバー用の mod は、そのサーバーのデータフォルダーに配置します
cp ~/downloads/custom-mod.jar ~/minecraft-servers/servers/modded/data/mods/
```

### メリット

`shared/plugins/` のメリット:

- **サーバー間で共有**: 1 つのファイルをすべてのサーバーで利用できます
- **設定不要**: ディレクトリにファイルを置くだけです
- **読み取り専用マウント**: サーバーが元のファイルを変更することはありません
- **簡単な更新**: ファイルを置き換えてサーバーを再起動するだけです

## 完全な例

### GitHub Releases からのダウンロード

```bash
# サーバーを作成します
mcctl create modded -t FABRIC -v 1.21.1

# GitHub リリースから mod を追加します
mcctl config modded MODS "https://github.com/CaffeineMC/sodium-fabric/releases/download/mc1.21-0.6.0/sodium-fabric-0.6.0+mc1.21.jar"

# 再起動して反映します
mcctl stop modded && mcctl start modded
```

### 複数ソースの併用

```bash
# サーバーを作成します
mcctl create modded -t FABRIC -v 1.21.1

# カスタム mod には直接 URL
mcctl config modded MODS "https://example.com/custom-mod.jar"

# 人気の mod には Modrinth
mcctl config modded MODRINTH_PROJECTS "fabric-api,lithium,sodium"

# 再起動して反映します
mcctl stop modded && mcctl start modded
```

### ローカル開発環境のセットアップ

ローカルビルドを使った Mod 開発の場合:

1. Mod をビルドします
2. サーバーの `data/mods/` フォルダーにコピーします
3. サーバーを再起動します

```bash
# ビルドした mod をサーバーの mods フォルダーにコピーします
cp ~/my-mod/build/libs/my-mod-1.0.jar ~/minecraft-servers/servers/modded/data/mods/

# mod を読み込むためにサーバーを再起動します
mcctl stop modded && mcctl start modded
```

### プラグインを共有するサーバーネットワーク

すべてのサーバーが `shared/plugins/` の同じプラグインを共有します:

```bash
# 起動せずに複数のサーバーを作成します
mcctl create lobby -t PAPER -v 1.21.1 --no-start
mcctl create survival -t PAPER -v 1.21.1 --no-start
mcctl create creative -t PAPER -v 1.21.1 --no-start

# 共有プラグインを配置します
cp luckperms.jar ~/minecraft-servers/shared/plugins/
cp vault.jar ~/minecraft-servers/shared/plugins/

# サーバーはこれらのプラグインを読み込んで起動します
mcctl start --all
```

## 高度な設定（手動）

高度な設定を行う場合は、`config.env` を直接編集してください。各値は 1 行に記述します。長いリストには、ファイルリスト（後述）を使用してください。

```bash
nano ~/minecraft-servers/servers/myserver/config.env
```

`config.env` の例:

```bash
# 直接 mod URL(1 行、カンマ区切り)
MODS=https://example.com/mod1.jar,https://example.com/mod2.jar,https://github.com/user/repo/releases/download/v1.0/mod3.jar

# 自動クリーンアップの設定
REMOVE_OLD_MODS=TRUE
```

### ファイルリストを使用する {#using-file-lists}

非常に大きな Mod リストの場合:

```bash
# mod リストファイルを作成します
nano ~/minecraft-servers/servers/myserver/data/mods.txt
```

`mods.txt` の内容:

```text
# Performance mods
https://example.com/lithium.jar
https://example.com/phosphor.jar

# Utility mods
https://example.com/mod-menu.jar

# Comments starting with # are ignored
# Blank lines are also ignored

# You can also use special prefixes
modrinth:fabric-api
curseforge:jei
```

次に、`config.env` で MODS_FILE を設定します:

```bash
MODS_FILE=/data/mods.txt
```

### 同期パスのカスタマイズ

Mod/プラグインの同期先をカスタマイズします:

```bash
# In config.env
COPY_MODS_SRC=/custom-mods
COPY_MODS_DEST=/data/mods
COPY_PLUGINS_SRC=/custom-plugins
COPY_PLUGINS_DEST=/data/plugins
```

## 自動クリーンアップ

### 古い Mod を削除する

新しいコンテンツを適用する前の自動クリーンアップを設定します:

```bash
mcctl config myserver REMOVE_OLD_MODS "TRUE"
```

### 特定のファイルを除外する

```bash
mcctl config myserver REMOVE_OLD_MODS_INCLUDE "*.jar"
mcctl config myserver REMOVE_OLD_MODS_EXCLUDE "keep-this-mod.jar"
```

## トラブルシューティング

### よくある問題

| 問題 | 原因 | 解決策 |
|-------|-------|----------|
| ダウンロードに失敗する | URL が無効、またはネットワークの問題 | URL にアクセスできるか確認します |
| ファイルが見つからない | パスが間違っている | ファイルが `shared/plugins/` またはサーバーの `data/mods/` にあるか確認します |
| アクセスが拒否される | ファイルのパーミッション | ファイルが読み取り可能であることを確認します |
| Mod が読み込まれない | サーバータイプが間違っている | TYPE が Mod ローダーと一致しているか確認します |

### 現在の設定を確認する

```bash
# すべての設定を表示します
mcctl config myserver

# MODS の設定を表示します
mcctl config myserver MODS
```

### サーバーログを表示する

```bash
# mod/プラグインの読み込みエラーを確認します
mcctl logs myserver

# ログをリアルタイムで追跡します
mcctl logs myserver -f
```

### デバッグモード

トラブルシューティングのためにデバッグ出力を有効にします:

```bash
mcctl config myserver DEBUG "true"
mcctl stop myserver && mcctl start myserver
mcctl logs myserver
```

### URL へのアクセスを確認する

URL にアクセスできるかテストします:

```bash
curl -I "https://example.com/mod.jar"
```

### 共有ディレクトリを確認する

```bash
# サーバーの mod を一覧表示します
ls -la ~/minecraft-servers/servers/myserver/data/mods/

# 共有プラグインを一覧表示します
ls -la ~/minecraft-servers/shared/plugins/
```

## 関連項目

- [Mod とプラグインの概要](index.md)
- [Modrinth ガイド](modrinth.md)
- [CurseForge ガイド](curseforge.md)
- [Spiget ガイド](spiget.md)
- [CLI コマンドリファレンス](../cli/commands.md)
- [itzg 公式ドキュメント](https://docker-minecraft-server.readthedocs.io/en/latest/mods-and-plugins/)
