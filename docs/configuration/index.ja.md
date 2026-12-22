# 設定の概要

このセクションでは、Docker Minecraft Server プラットフォームのすべての設定オプションについて説明します。

## mcctl によるクイック設定

**mcctl** を使用すると、最も簡単にサーバーを設定できます。

```bash
# すべての設定を表示します
mcctl config myserver

# 特定の設定を表示します
mcctl config myserver MOTD

# 設定を変更します
mcctl config myserver MOTD "Welcome to my server!"
mcctl config myserver MAX_PLAYERS 50
mcctl config myserver MEMORY 8G

# ショートカットを使用します
mcctl config myserver --cheats        # Enable cheats
mcctl config myserver --no-pvp        # Disable PvP
mcctl config myserver --command-block # Enable command blocks
```

!!! tip "推奨される方法"
    ほとんどの設定変更には `mcctl config` を使用してください。検証を行い、変更を正しく適用します。

## 設定ファイル

参考として、プラットフォームでは次の設定ファイルを使用します（`~/minecraft-servers/` 配下）。

| ファイル | 用途 | 管理元 |
|------|---------|------------|
| `.env` | プラットフォームの設定。`servers/global.env` で指定されたキーのみがサーバーに渡されます | `mcctl init` |
| `servers/global.env` | すべてのサーバーに渡される `.env` キーの名前 | `mcctl init`、`mcctl upgrade` |
| `servers/<name>/server.yaml` | サーバー定義 | `mcctl create`、`mcctl config` およびその他すべての mcctl による変更 |
| `servers/<name>/config.env` | `server.yaml` から生成されるサーバーの環境変数 | mcctl |
| `docker-compose.yml` | メインのオーケストレーション：mc-router とその設定 | `mcctl init` |
| `servers/<name>/docker-compose.yml` | `server.yaml` から生成されるサーバーコンテナ | mcctl |
| `servers/compose.yml` | サーバーの compose ファイルの一覧 | mcctl |

mcctl が生成ファイルの整合性をどのように保つかについては、[サーバー定義（server.yaml）](server-yaml.md) を参照してください。

## 設定カテゴリ

<div class="grid cards" markdown>

-   :material-cog:{ .lg .middle } **環境変数**

    ---

    すべての環境変数の完全なリファレンス

    [:octicons-arrow-right-24: 環境変数](environment.md)

-   :material-server:{ .lg .middle } **サーバータイプ**

    ---

    Paper、Forge、Fabric などのサーバープラットフォーム

    [:octicons-arrow-right-24: サーバータイプ](server-types.md)

-   :material-file-document:{ .lg .middle } **サーバー定義**

    ---

    mcctl が各サーバーのファイルを生成する元となる `server.yaml`

    [:octicons-arrow-right-24: サーバー定義](server-yaml.md)

</div>

## よくある設定作業

### サーバーメモリの変更

```bash
mcctl config myserver MEMORY 8G
mcctl stop myserver && mcctl start myserver
```

### Minecraft バージョンの変更

```bash
mcctl config myserver VERSION 1.21.1
mcctl stop myserver && mcctl start myserver
```

`VERSION` を変更しても、サーバーの Java イメージは変更されません。新しいサーバーには `VERSION` に必要なタグが割り当てられます。`VERSION` を変更した後は、`mcctl update` を実行するか、[Java バージョンとイメージタグ](server-types.md#java-versions-and-image-tags) を参照してください。

### Mod/プラグインの有効化

Mod サーバー（Forge/Fabric）の場合：

```bash
# Modrinth の Mod
mcctl config myserver MODRINTH_PROJECTS "fabric-api,lithium,sodium"

# CurseForge の Mod（Java 17+ イメージでは CF_API_KEY は任意）
mcctl config myserver CURSEFORGE_FILES "jei,journeymap"
```

プラグインサーバー（Paper/Spigot）の場合は、プラグインを `shared/plugins/` ディレクトリに配置してください。

### オートスケーリングの設定

mc-router は、オートスケーリングの設定を `.env` ではなく、`~/minecraft-servers/docker-compose.yml` の `router` サービスから読み込みます。

```yaml
services:
  router:
    environment:
      AUTO_SCALE_UP: "true"         # Auto-start servers on player connect
      AUTO_SCALE_DOWN: "true"       # Auto-stop idle servers
      AUTO_SCALE_DOWN_AFTER: "10m"  # Idle timeout
      DOCKER_TIMEOUT: "120s"        # Server startup timeout (Go time.Duration: 120s, 2m)
```

```bash
# mc-router のステータスとルートを表示します
mcctl status router

# docker-compose.yml を編集した後、mc-router を再作成します
mcctl router start
```

`mcctl router restart` では古い設定が維持されます。`mcctl router start` は編集したファイルからコンテナを再作成します。`mcctl upgrade` はこのファイル内の router イメージタグを変更し、不足しているキー（`group_add`、`logging`、`io.mcctl.role` ラベル、PROXY 環境変数のエントリ）を追加するだけで、既存の値は変更しないため、編集内容は保持されます。特定のサーバーでオートスケーリングを無効にするには、そのサーバーの [server.yaml](server-yaml.md) で `routing.autoScale` を設定してください。

### サーバープロパティの変更

```bash
# ゲーム設定
mcctl config myserver DIFFICULTY hard
mcctl config myserver MODE survival
mcctl config myserver MAX_PLAYERS 30

# ワールド設定
mcctl config myserver SPAWN_PROTECTION 0
mcctl config myserver VIEW_DISTANCE 12

# ホワイトリストを有効にします
mcctl whitelist myserver on
mcctl whitelist myserver add Steve
```

## 設定の優先順位

設定は次の順序で適用されます（後のものが前のものを上書きします）。

1. **デフォルト値** - itzg/minecraft-server イメージに組み込まれた値
2. **`servers/global.env`** - ここで指定されたプラットフォームのキー（`TZ`、`EXTRA_ARGS`、`RCON_PASSWORD`、`RCON_PORT`）と、`.env` に記載されたその値
3. **サーバーの `config.env`** - `server.yaml` から生成されるサーバーごとの値（`mcctl config` で設定）
4. **サーバーの `docker-compose.yml` 内の `environment`** - `EULA=TRUE` のみ

その他の `.env` キーはサーバーに渡されません。すべてのサーバーにキーを渡すには、その名前を `servers/global.env` に追加してください（[設定の分類](environment.md#setting-classification) を参照）。

## 検証

設定を変更した後は、サーバーのステータスを確認してください。

```bash
# サーバーの設定を確認します
mcctl config myserver

# サーバーのステータスを確認します
mcctl status myserver

# ログにエラーがないか確認します
mcctl logs myserver -n 50
```

## 高度な設定

`mcctl config` で対応していない設定については、設定ファイルを直接編集してください。

```bash
# グローバル設定を編集します
nano ~/minecraft-servers/.env

# サーバー固有の設定を編集します
nano ~/minecraft-servers/servers/myserver/config.env

# 再起動して変更を反映します
mcctl stop myserver && mcctl start myserver
```

mcctl は、`servers/<name>/server.yaml` から `config.env` とサーバーの `docker-compose.yml` を書き出します。`config.env` を手動で編集した内容は、次回 mcctl がサーバーを変更する際に `server.yaml` に取り込まれます。`docker-compose.yml` のうち `image` と `mc-router.*` ラベル以外の編集（リソース制限など）は保持されますが、その後ファイルの書き換えが必要な変更を行うと `compose_edited` で停止します。`config.env` については、[手動編集](server-yaml.md#hand-edits) と [値のルール](environment.md#value-rules) を参照してください。

!!! note "ファイルを直接編集すべき場合"
    ファイルの直接編集が必要なのは、次の場合のみです。

    - 高度な JVM オプション（`JVM_OPTS`、`JVM_DD_OPTS`）
    - カスタム環境変数
    - Docker のリソース制限

    標準的な設定には、`mcctl config` の使用をおすすめします。

## 次のステップ

- **[環境変数](environment.md)** - 利用可能なすべての設定オプション
- **[サーバー定義（server.yaml）](server-yaml.md)** - 各サーバーの設定の生成元となるファイル
- **[サーバータイプ](server-types.md)** - 各サーバープラットフォームの詳細ガイド
- **[高度なネットワーク設定](../advanced/networking.md)** - ネットワークの構成
