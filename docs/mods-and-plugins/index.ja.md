# Mod とプラグイン

このガイドでは、mcctl CLI を使用して Minecraft サーバーに Mod とプラグインをインストールする方法を説明します。

## 概要 {#overview}

| タイプ | 説明 | サーバータイプ |
|------|-------------|--------------|
| **Mod** | ゲームの仕組みを変更します。クライアントへのインストールが必要です | Forge, NeoForge, Fabric, Quilt |
| **プラグイン** | サーバー側のみで動作し、クライアントの変更は不要です | Paper, Purpur, Spigot, Bukkit, Leaf, Folia, Pufferfish |

## mcctl によるクイックスタート

### Mod 対応サーバーの作成

まず、Mod またはプラグインに適したタイプでサーバーを作成します。

```bash
# Mod の場合（Forge/Fabric）
mcctl create modded -t FABRIC -v 1.21.1

# プラグインの場合(Paper)
mcctl create survival -t PAPER -v 1.21.1
```

### Mod/プラグインの設定

`mcctl config` を使用して、Mod とプラグインの取得元を設定します。

```bash
# Modrinth の mod(Fabric の例)
mcctl config modded MODRINTH_PROJECTS "fabric-api,lithium,sodium"

# CurseForge の Mod（Java 17+ イメージでは CF_API_KEY は任意）
mcctl config modded CURSEFORGE_FILES "jei,journeymap"

# SpigotMC plugins
mcctl config survival SPIGET_RESOURCES "28140,34315"

# 変更を反映します
mcctl stop modded && mcctl start modded
```

!!! tip "再起動が必要"
    Mod/プラグインの設定を変更した後は、変更を適用するためにサーバーを再起動してください。

### mcctl mod を使用する場合

`mcctl mod` を使うと、同じキーが自動的に書き込まれます。

```bash
# Modrinth を検索します
mcctl mod search sodium

# Modrinth プロジェクトを追加します(mcctl が Modrinth 上でスラッグを確認します)
mcctl mod add modded fabric-api lithium

# その他のソース
mcctl mod add modded --curseforge jei journeymap
mcctl mod add survival --spiget 28140
mcctl mod add modded --url https://example.com/custom-mod.jar

# 一覧表示と削除
mcctl mod list modded
mcctl mod remove modded lithium
```

`--curseforge` は `CURSEFORGE_FILES` に、`--spiget` は `SPIGET_RESOURCES` に書き込みます。`--url` はプラグインサーバーでは `PLUGINS` に、それ以外のサーバーでは `MODS` に書き込みます。[概要](#overview)の表にないサーバータイプ（モッドパック系のタイプを含む）では、`mcctl mod add` で `--force` が求められます。その後、サーバーを再起動してください。

## インストール元

| インストール元 | 主な用途 | API キーの要否 | mcctl 設定キー |
|--------|----------|------------------|------------------|
| [Modrinth](modrinth.md) | 最新の Mod/プラグイン | 不要 | `MODRINTH_PROJECTS` |
| [CurseForge](curseforge.md) | 大規模な Mod ライブラリ | 不要（Java 17+ イメージに組み込み済み） | `CURSEFORGE_FILES` |
| [Spiget](spiget.md) | SpigotMC プラグイン | 不要 | `SPIGET_RESOURCES` |
| [直接ダウンロード](direct-download.md) | カスタム/非公開ファイル | 不要 | `MODS` / `PLUGINS` |
| [モッドパック](modpacks.md) | 構成済みのコレクション | 場合による | サーバーの TYPE |

## 簡易比較

### Modrinth と CurseForge の比較

| 機能 | Modrinth | CurseForge |
|---------|----------|------------|
| API キー | 不要 | 任意（Java 17+ イメージに組み込み済み） |
| 依存関係の解決 | 自動 | 手動 |
| バージョンの自動検出 | あり | なし |
| Mod ライブラリの規模 | 拡大中 | 最大 |
| プラグインのサポート | あり | 限定的 |

### プラグインにおける Spiget と Modrinth の比較

| 機能 | Spiget | Modrinth |
|---------|--------|----------|
| プラットフォーム | SpigotMC リソース | Modrinth プロジェクト |
| ID 形式 | 数値のリソース ID | スラッグまたはプロジェクト ID |
| 依存関係のサポート | なし | あり |
| ダウンロード制限 | 一部のプラグインで制限あり | なし |

## mcctl による設定

### Mod のインストール元を設定する

```bash
# 現在の設定を表示します
mcctl config myserver

# Modrinth の mod を追加します
mcctl config myserver MODRINTH_PROJECTS "fabric-api,lithium,sodium"

# 依存関係のダウンロードを有効にします
mcctl config myserver MODRINTH_DOWNLOAD_DEPENDENCIES "required"

# 再起動して反映します
mcctl stop myserver && mcctl start myserver
```

### プラグインのインストール元を設定する

```bash
# Modrinth のプラグイン(Paper サーバー)
mcctl config survival MODRINTH_PROJECTS "luckperms,chunky,spark"

# SpigotMC のプラグイン(数値 ID)
mcctl config survival SPIGET_RESOURCES "28140,34315,6245"

# 再起動して反映します
mcctl stop survival && mcctl start survival
```

### 共有ディレクトリを使用する

`mcctl init` は `shared/plugins/` を作成し、すべてのサーバーがこれを `/plugins` に読み取り専用でマウントします。イメージは起動時に、それらの JAR をサーバーの `plugins/` フォルダーにコピーします。

```
~/minecraft-servers/
  shared/
    plugins/                 # Plugin JARs for all servers (read-only mount)
  servers/<name>/data/
    mods/                    # Mod JARs for one server
```

手動でダウンロードしたプラグインは `shared/plugins/` に配置してください。Mod の JAR は各サーバーの `servers/<name>/data/mods/` に配置するか、ダウンロード URL を `MODS` に記載してください（[直接ダウンロード](direct-download.md)を参照）。

## 自動クリーンアップ

### 古い Mod を削除する

新しいコンテンツを適用する前に、古い Mod を自動的にクリーンアップするよう設定します。

```bash
mcctl config myserver REMOVE_OLD_MODS "TRUE"
```

### 特定のファイルを除外する

```bash
mcctl config myserver REMOVE_OLD_MODS_INCLUDE "*.jar"
mcctl config myserver REMOVE_OLD_MODS_EXCLUDE "keep-this-mod.jar"
```

## ハイブリッドサーバー

Cardboard（Bukkit プラグインに対応した Fabric）のようなハイブリッドサーバーの場合:

```bash
mcctl config myserver TYPE "FABRIC"
mcctl config myserver USES_PLUGINS "true"
```

## 環境変数の処理

デフォルトでは、同期でコピーされたファイル内の環境変数は処理されません。有効にするには次のようにします。

```bash
mcctl config myserver REPLACE_ENV_DURING_SYNC "true"
```

## 高度な設定（手動）

mcctl config でサポートされていない複雑な設定を行う場合は、`config.env` を直接編集してください。

```bash
# サーバー設定ファイルを編集します
nano ~/minecraft-servers/servers/myserver/config.env
```

`config.env` の例:

```bash
# Modrinth の mod(1 行、カンマ区切り)
MODRINTH_PROJECTS=fabric-api,lithium,sodium,iris

# 依存関係の設定
MODRINTH_DOWNLOAD_DEPENDENCIES=required
```

各値は 1 行に収める必要があります。長いリストにはリストファイルを使用してください（[リストファイルを使用する](modrinth.md#using-listing-files)を参照）。手動で編集した内容は、次に mcctl がサーバーを変更する際に `server.yaml` に取り込まれます。

## 次のステップ

- [Modrinth ガイド](modrinth.md) - Modrinth からダウンロード
- [CurseForge ガイド](curseforge.md) - CurseForge からダウンロード
- [Spiget ガイド](spiget.md) - SpigotMC プラグインをダウンロード
- [直接ダウンロードガイド](direct-download.md) - URL からダウンロード
- [モッドパックガイド](modpacks.md) - モッドパックをインストール

## 関連項目

- [サーバータイプ](../configuration/server-types.md)
- [CLI コマンドリファレンス](../cli/commands.md)
- [itzg 公式ドキュメント](https://docker-minecraft-server.readthedocs.io/en/latest/mods-and-plugins/)
