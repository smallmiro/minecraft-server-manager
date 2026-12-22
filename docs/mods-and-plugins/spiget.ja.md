# Spiget (SpigotMC)

[Spiget API](https://spiget.org/) を使用して [SpigotMC](https://www.spigotmc.org/) からプラグインをダウンロードします。

## 概要

| 項目 | 値 |
|---------|-------|
| 公式サイト | [https://www.spigotmc.org/](https://www.spigotmc.org/) |
| Spiget API | [https://spiget.org/](https://spiget.org/) |
| API キーの要否 | 不要 |
| 対応タイプ | プラグインのみ |
| サーバータイプ | Paper, Spigot, Bukkit |

!!! note "Spiget と Spigot の違い"
    設定キーは「SPIGOT」ではなく、**SPIGET**（「E」）を使用します。Spiget は、SpigotMC のリソースにプログラムからアクセスできるようにするサードパーティ製 API です。

## mcctl によるクイックスタート

### サーバーの作成とプラグインの追加

```bash
# Paper サーバーを作成します
mcctl create survival -t PAPER -v 1.21.1

# SpigotMC のプラグインを追加します(数値のリソース ID を使用)
mcctl config survival SPIGET_RESOURCES "28140,34315,6245"

# 再起動して変更を反映します
mcctl stop survival && mcctl start survival
```

## リソース ID の確認方法

リソース ID は、SpigotMC のリソース URL の末尾にある数字部分です。

### 例

| プラグイン | URL | リソース ID |
|--------|-----|-------------|
| LuckPerms | `https://www.spigotmc.org/resources/luckperms.28140/` | `28140` |
| Vault | `https://www.spigotmc.org/resources/vault.34315/` | `34315` |
| PlaceholderAPI | `https://www.spigotmc.org/resources/placeholderapi.6245/` | `6245` |
| WorldEdit | `https://www.spigotmc.org/resources/worldedit.13932/` | `13932` |
| CoreProtect | `https://www.spigotmc.org/resources/coreprotect.8631/` | `8631` |

### リソース ID の確認手順

1. [SpigotMC Resources](https://www.spigotmc.org/resources/) にアクセスします
2. 目的のプラグインを検索します
3. プラグインをクリックしてページを開きます
4. URL を確認します: `https://www.spigotmc.org/resources/plugin-name.XXXXX/`
5. 末尾の数字（XXXXX）がリソース ID です

## mcctl による設定

### 基本設定

```bash
# プラグインを追加します(カンマ区切りの数値 ID)
mcctl config myserver SPIGET_RESOURCES "28140,34315,6245"

# または mcctl mod で ID を追記します(mcctl はこれらを確認しません)
mcctl mod add myserver --spiget 28140 34315

# 再起動して反映します
mcctl stop myserver && mcctl start myserver
```

### 現在の設定を表示する

```bash
# すべての設定を表示します
mcctl config myserver

# Spiget のリソースを表示します
mcctl config myserver SPIGET_RESOURCES
```

## 設定リファレンス

| 設定キー | 説明 |
|------------|-------------|
| `SPIGET_RESOURCES` | SpigotMC リソース ID のカンマ区切りリスト |

## ファイルの処理

Spiget API は、ファイルの種類に応じて自動的に処理します:

| ファイルの種類 | 処理 |
|-----------|--------|
| `.jar` ファイル | plugins ディレクトリへ直接移動されます |
| `.zip` ファイル | plugins ディレクトリに展開されます |

## 制限事項

!!! warning "ダウンロード制限"
    SpigotMC の一部のプラグインは、Spiget による自動ダウンロードを制限しています。これらのプラグインには、Spiget では提供できない外部ダウンロード認証が必要です。

    **制限されているプラグインの例**:

    - EssentialsX (ID: 9089)
    - 一部の有料プラグイン

    これらのプラグインは手動でダウンロードし、共有 plugins ディレクトリを使用してください。

### 手動ダウンロードによる代替手段

制限されているプラグインには、共有 plugins ディレクトリを使用してください:

```bash
# プラグインを手動でダウンロードし、共有ディレクトリに配置します
# Location: ~/minecraft-servers/shared/plugins/

# 各サーバーは次回起動時にそのファイルを自身の plugins/ フォルダーにコピーします
```

## 完全な例

### 複数のプラグインを使用する Paper サーバー

```bash
# 起動せずにサーバーを作成します
mcctl create survival -t PAPER -v 1.21.1 --no-start

# プラグインを設定します
mcctl config survival SPIGET_RESOURCES "28140,34315,6245"
mcctl config survival MEMORY "4G"

# サーバーを起動します
mcctl start survival
```

### Modrinth プラグインとの併用

```bash
# サーバーを作成します
mcctl create survival -t PAPER -v 1.21.1

# Spiget のプラグイン(SpigotMC)
mcctl config survival SPIGET_RESOURCES "28140,34315"

# Modrinth のプラグイン(追加分)
mcctl config survival MODRINTH_PROJECTS "chunky,spark"

# 再起動して反映します
mcctl stop survival && mcctl start survival
```

### 手動プラグインとの併用

Spiget からのダウンロードを制限しているプラグインの場合:

1. SpigotMC からプラグインを手動でダウンロードします
2. JAR ファイルを `~/minecraft-servers/shared/plugins/` に配置します
3. サーバーの起動時に、プラグインが各サーバーにコピーされます

```bash
# 起動せずにサーバーを作成します(shared/plugins/ は自動的にマウントされます)
mcctl create survival -t PAPER -v 1.21.1 --no-start

# 動作するものは Spiget のプラグインとして追加します
mcctl config survival SPIGET_RESOURCES "28140,34315"

# shared/plugins/ 内の手動プラグインは自動的に利用可能になります
mcctl start survival
```

## 人気の SpigotMC プラグイン

| プラグイン | リソース ID | 説明 |
|--------|-------------|-------------|
| LuckPerms | 28140 | 権限管理 |
| Vault | 34315 | 経済/権限 API |
| PlaceholderAPI | 6245 | プレースホルダーの拡張 |
| WorldEdit | 13932 | ワールド編集ツール |
| CoreProtect | 8631 | ブロックのログ記録 |
| Multiverse-Core | 390 | 複数ワールド |
| SkinsRestorer | 2124 | スキン管理 |
| DiscordSRV | 18494 | Discord 連携 |

!!! info "プラグインの互換性"
    サーバーに追加する前に、必ず SpigotMC のページでお使いの Minecraft バージョンとの互換性を確認してください。

## トラブルシューティング

### よくある問題

| 問題 | 原因 | 解決策 |
|-------|-------|----------|
| プラグインがダウンロードされない | ダウンロードが制限されている | 共有ディレクトリを使った手動ダウンロードを利用します |
| プラグインのバージョンが違う | Spiget は最新版を選択する | 最新版がお使いの MC バージョンに対応しているか確認します |
| プラグインが読み込まれない | 依存関係が不足している | プラグインの要件を確認し、必要なものを追加します |
| リソースが見つからない | リソース ID が無効 | SpigotMC の URL から ID を確認します |

### 現在の設定を確認する

```bash
# すべての設定を表示します
mcctl config myserver

# Spiget のリソースを表示します
mcctl config myserver SPIGET_RESOURCES
```

### サーバーログを表示する

```bash
# プラグインの読み込みエラーを確認します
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

### Spiget API を確認する

リソースが存在し、利用可能であることを確認します:

```bash
curl "https://api.spiget.org/v2/resources/28140"
```

## プラグインにおける Modrinth と Spiget の比較

プラグインが Modrinth と SpigotMC の両方で公開されている場合は、次の点を考慮してください:

| 機能 | Modrinth | Spiget (SpigotMC) |
|---------|----------|-------------------|
| ID 形式 | スラッグ（覚えやすい） | 数字（覚えにくい） |
| 依存関係のサポート | あり | なし |
| ダウンロード制限 | なし | 一部のプラグインで制限あり |
| 推奨 | **推奨** | Modrinth にない場合に使用 |

```bash
# 推奨: 利用可能な場合は Modrinth を使用します
mcctl config myserver MODRINTH_PROJECTS "luckperms,chunky,spark"

# 代替: SpigotMC 限定のプラグインには Spiget を使用します
mcctl config myserver SPIGET_RESOURCES "390,2124"
```

## 関連項目

- [SpigotMC Resources](https://www.spigotmc.org/resources/)
- [Spiget API ドキュメント](https://spiget.org/)
- [Mod とプラグインの概要](index.md)
- [Modrinth ガイド](modrinth.md)
- [直接ダウンロードガイド](direct-download.md)
- [CLI コマンドリファレンス](../cli/commands.md)
- [itzg 公式ドキュメント](https://docker-minecraft-server.readthedocs.io/en/latest/mods-and-plugins/spiget/)
