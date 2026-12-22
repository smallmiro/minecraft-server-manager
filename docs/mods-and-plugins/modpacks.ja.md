# Modpack

さまざまな配布元から、事前構成済みの Modpack をインストールします。

## 概要

| プラットフォーム | 設定キー | API キーの要否 | 適した用途 |
|----------|-----------|------------------|----------|
| [Packwiz](#packwiz) | `PACKWIZ_URL` | 不要 | カスタム/セルフホストの Modpack |
| [CurseForge](#curseforge-modpacks) | `CF_PAGE_URL`, `CF_SLUG` | 不要（Java 17+ イメージに組み込み済み） | 人気の Modpack |
| [Modrinth](#modrinth-modpacks) | `MODRINTH_MODPACK` | 不要 | オープンソースの Modpack |
| [FTB](#ftb-modpacks) | `FTB_MODPACK_ID` | 不要 | Feed the Beast の Modpack |
| [ZIP アーカイブ](#zip-modpacks) | `MODPACK`, `GENERIC_PACKS` | 不要 | 手動/カスタムのアーカイブ |

!!! note "Modpack とサーバータイプ"
    `mcctl create <name> -t AUTO_CURSEFORGE --modpack <slug>` と `mcctl create <name> -t MODRINTH --modpack <slug>` は、`TYPE` と Modpack を自動で設定します。その他のプラットフォームでは、`--no-start` を付けてサーバーを作成し、`mcctl config` で `TYPE` とプラットフォームのキーを設定してから起動してください。`--no-start` を付けない場合、`mcctl create` はすぐにサーバーを起動し、Modpack が設定される前にワールドを生成してしまいます。

---

## Packwiz

[Packwiz](https://packwiz.infra.link/) は、CurseForge と Modrinth の両方のソースに対応した、Modpack の作成・管理用コマンドラインツールです。

### mcctl でのクイックスタート

```bash
# Packwiz modpack 用の Fabric サーバーを、起動せずに作成します
mcctl create modded -t FABRIC -v 1.21.1 --no-start

# Packwiz modpack の URL を設定します
mcctl config modded PACKWIZ_URL "https://example.com/modpack/pack.toml"

# サーバーを起動します
mcctl start modded
```

### 設定リファレンス

| 設定キー | 説明 |
|------------|-------------|
| `PACKWIZ_URL` | Modpack 定義ファイル `pack.toml` の URL |

### 主な機能

- **処理順序**: Packwiz の定義は他の Mod 定義（`MODPACK`、`MODS` など）より先に処理されるため、追加のカスタマイズが可能です
- **サーバー側のみ**: サーバー対応の Mod のみをダウンロードするよう事前構成されています
- **複数ソース**: CurseForge と Modrinth の両方の Mod ソースに対応しています

### クライアント側 Mod

クライアント側 Mod が問題を引き起こす場合は、`pack.toml` の side 設定で `"both"` ではなく `"client"` に設定されていることを確認してください。

### 詳細情報

- [Packwiz 公式ドキュメント](https://packwiz.infra.link/tutorials/getting-started/)

---

## CurseForge Modpack {#curseforge-modpacks}

[CurseForge](https://www.curseforge.com/minecraft/modpacks) から、自動アップグレードに対応した Modpack をインストールします。

### 前提条件

!!! note "API キーは任意"
    Java 17+ イメージには CF_API_KEY が組み込まれています。java8/17 未満のタグを使用する場合、または独自のキーを使用する場合にのみ設定してください。設定方法は [CurseForge ガイド](curseforge.md#getting-api-key) を参照してください。

### mcctl でのクイックスタート

```bash
# サーバーを起動せずに作成します(TYPE=AUTO_CURSEFORGE と CF_SLUG が書き込まれます)
mcctl create modded -t AUTO_CURSEFORGE --modpack all-the-mods-8 --no-start

# メモリを設定します(modpack サーバーは 6G で起動します。大規模なパックではさらに必要です)
mcctl config modded MEMORY "8G"

# サーバーを起動します
mcctl start modded
```

`--modpack-version` は `CF_FILENAME_MATCHER` を書き込み、ファイル名にその値を含む Modpack ファイルが選択されます。`--exclude-files` は `CF_EXCLUDE_MODS` を書き込みます。`--mod-loader` は警告とともに無視されます。ローダーは Modpack のマニフェストによって決まります。スラッグではなくページ URL で Modpack を指定するには、`mcctl config` で `CF_PAGE_URL` を設定してください。

### Modpack の指定方法

| 方法 | 説明 | 例 |
|--------|-------------|---------|
| `CF_PAGE_URL` | Modpack ページの完全な URL | `https://www.curseforge.com/minecraft/modpacks/all-the-mods-8` |
| `CF_SLUG` | URL 内の短い識別子 | `all-the-mods-8` |
| `CF_FILE_ID` | バージョン固定用の特定のファイル ID | `4567890` |
| `CF_FILENAME_MATCHER` | ファイル名と照合する部分文字列 | `server` |

### 設定リファレンス

| 設定キー | 説明 |
|------------|-------------|
| `CF_API_KEY` | CurseForge API キー（任意: Java 17+ イメージには組み込み済み。java8/17 未満のタグを使用する場合、または独自のキーを使用する場合にのみ設定） |
| `CF_PAGE_URL` | Modpack または特定ファイルの完全な URL |
| `CF_SLUG` | URL パス内の短い識別子 |
| `CF_FILE_ID` | バージョン固定用の特定のファイル ID |
| `CF_FILENAME_MATCHER` | 目的のファイル名と照合する部分文字列 |

### Mod のフィルタリング

```bash
# 特定の mod を除外します
mcctl config modded CF_EXCLUDE_MODS "optifine,journeymap"

# 誤ってクライアント専用とタグ付けされた mod を強制的に含めます
mcctl config modded CF_FORCE_INCLUDE_MODS "some-mod"

# 並列ダウンロード数
mcctl config modded CF_PARALLEL_DOWNLOADS "6"
```

| 設定キー | 説明 |
|------------|-------------|
| `CF_EXCLUDE_MODS` | 除外するプロジェクトのスラッグまたは ID（カンマ/スペース区切り） |
| `CF_FORCE_INCLUDE_MODS` | 誤ってクライアント専用とタグ付けされた Mod を強制的に含めます |
| `CF_EXCLUDE_ALL_MODS` | すべての Mod を除外します（サーバーのみのセットアップ用） |
| `CF_PARALLEL_DOWNLOADS` | Mod の同時ダウンロード数（デフォルト: 4） |

### 完全な例

```bash
# CurseForge modpack サーバーを起動せずに作成します
mcctl create atm8 -t AUTO_CURSEFORGE --modpack all-the-mods-8 --no-start

# modpack を設定します
mcctl config atm8 MEMORY "8G"
mcctl config atm8 CF_EXCLUDE_MODS "optifine,journeymap"
mcctl config atm8 CF_PARALLEL_DOWNLOADS "6"

# サーバーを起動します
mcctl start atm8
```

---

## Modrinth Modpack {#modrinth-modpacks}

[Modrinth](https://modrinth.com/modpacks) から Modpack をインストールします。

### mcctl でのクイックスタート

```bash
# サーバーを起動せずに作成します(TYPE=MODRINTH と MODRINTH_MODPACK が書き込まれます)
mcctl create modded -t MODRINTH --modpack cobblemon-modpack --no-start

# メモリを設定します(modpack サーバーは 6G で起動します)
mcctl config modded MEMORY "8G"

# サーバーを起動します
mcctl start modded
```

`--mod-loader`、`--modpack-version`、`--exclude-files` は、それぞれ `MODRINTH_LOADER`、`MODRINTH_VERSION`、`MODRINTH_EXCLUDE_FILES` を書き込みます。名前を指定せずに `mcctl create` を実行すると、これらを対話形式で入力できます。

### Modpack の指定方法

| 方法 | 説明 | 例 |
|--------|-------------|---------|
| プロジェクトスラッグ | URL の識別子 | `cobblemon-modpack` |
| プロジェクト ID | 数値 ID | `1234567` |
| ページ URL | Modpack の完全な URL | `https://modrinth.com/modpack/cobblemon-modpack` |
| mrpack URL | mrpack ファイルの直接 URL | `https://example.com/pack.mrpack` |
| ローカルパス | コンテナパス | `/packs/custom.mrpack` |

### 設定リファレンス

| 設定キー | デフォルト | 説明 |
|------------|---------|-------------|
| `MODRINTH_MODPACK` | - | プロジェクトのスラッグ、ID、URL、またはパス |
| `VERSION` | - | 自動選択するには `LATEST` または `SNAPSHOT` を設定します |
| `MODRINTH_MODPACK_VERSION_TYPE` | - | `release`、`beta`、`alpha` のいずれかに絞り込みます |
| `MODRINTH_VERSION` | - | Modpack の正確なバージョン ID |
| `MODRINTH_LOADER` | auto | 特定のローダー: `forge`, `neoforge`, `fabric`, `quilt` |

### ファイル管理

```bash
# 特定のファイルを除外します
mcctl config modded MODRINTH_EXCLUDE_FILES "optifine,shaders"

# 特定の mod を強制的に含めます
mcctl config modded MODRINTH_FORCE_INCLUDE_FILES "some-server-mod"

# 強制的に同期します(mod の互換性を繰り返し調整する場合)
mcctl config modded MODRINTH_FORCE_SYNCHRONIZE "true"
```

### クライアント専用 Mod の除外 {#excluding-client-only-mods}

一部の MOD パックには、Status Effect Bars などの HUD や UI を変更する **クライアント専用 MOD** が含まれています。
専用サーバーでこうした MOD を読み込むと、次のようなエラーでサーバーが異常終了することがあります。

```
java.lang.BootstrapMethodError: Attempted to load class
net/minecraft/client/gui/screens/Screen for invalid dist DEDICATED_SERVER
→ Failed to start the minecraft server
```

これは、MOD パックがクライアント専用 MOD を誤ってサーバー対応として登録しているためです。
イメージの自動フィルターでは、このような MOD を検出できません。
サーバー作成時に、ファイル名の全体または一部を指定して除外してください。

```bash
# 1 つ以上のクライアント専用 mod を除外します(カンマ区切り)
mcctl create myserver -t MODRINTH --modpack create-plus \
  --mod-loader neoforge --exclude-files statuseffectbars
```

Web コンソールでは、サーバー作成ダイアログの MOD パック欄にある **Exclude mods** に入力します。
指定した値は、サーバーの設定ファイルにある `MODRINTH_EXCLUDE_FILES` に書き込まれます。
CurseForge の場合は `config.env` の `CF_EXCLUDE_MODS` が使われます。

Modrinth の MOD パックを選ぶと、ダイアログが同梱の各 MOD を Modrinth で検索します。
サーバー非対応の MOD は **Exclude mods** に自動で追加されます。サーバー作成前にリストを確認してください。
ローダーと Minecraft バージョンは、その MOD パックが対応している組み合わせだけを選択できます。
それ以外の組み合わせは API でも拒否されます。

サーバーを一度起動すると、MOD パックがインストールした JAR ファイルが **Mods** タブに表示されます。
JAR ファイルを **Excluded** に切り替えると、同じ除外リストに追加されます。
変更を反映するにはサーバーを再起動してください。

### 完全な例

```bash
# Modrinth modpack サーバーを起動せずに作成します
mcctl create cobblemon -t MODRINTH --modpack cobblemon-modpack --no-start

# modpack を設定します
mcctl config cobblemon MODRINTH_MODPACK_VERSION_TYPE "release"
mcctl config cobblemon MEMORY "6G"
mcctl config cobblemon MODRINTH_EXCLUDE_FILES "optifine,shaders"

# サーバーを起動します
mcctl start cobblemon
```

---

## FTB Modpacks

[Feed the Beast](https://www.feed-the-beast.com/modpacks) から Modpack をインストールします。

### mcctl でのクイックスタート

```bash
# サーバーを起動せずに作成します(mcctl create -t は FTBA を受け付けません)
mcctl create ftb --no-start

# サーバータイプを設定します(FTB ではなく FTBA を使用します)
mcctl config ftb TYPE "FTBA"

# modpack ID を設定します(URL から取得)
mcctl config ftb FTB_MODPACK_ID "23"

# メモリを設定します(FTB パックは大規模です)
mcctl config ftb MEMORY "8G"

# サーバーを起動します
mcctl start ftb
```

!!! info "FTBA と FTB の違い"
    `TYPE: "FTBA"`（末尾に「A」が付きます）を使用してください。「FTB」エイリアスは非推奨で、CurseForge を指します。

### Modpack ID の確認方法

Modpack ID は URL に含まれています。

`https://www.feed-the-beast.com/modpacks/23-ftb-infinity-evolved-17` -> ID は `23` です

### 設定リファレンス

| 設定キー | 説明 |
|------------|-------------|
| `FTB_MODPACK_ID` | 数値の Modpack ID（必須） |
| `FTB_MODPACK_VERSION_ID` | 特定のバージョン ID（任意） |
| `FTB_FORCE_REINSTALL` | `true` に設定すると強制的に再インストールします |

### アップグレード

- **自動アップグレード**: バージョンを固定していない場合、コンテナを再起動すると最新版を取得します
- **手動アップグレード**: `FTB_MODPACK_VERSION_ID` を更新し、コンテナを再作成します

### 完全な例

```bash
# FTB modpack サーバーを起動せずに作成します
mcctl create infinity --no-start

# modpack を設定します
mcctl config infinity TYPE "FTBA"
mcctl config infinity FTB_MODPACK_ID "23"
mcctl config infinity MEMORY "8G"

# サーバーを起動します
mcctl start infinity
```

---

## ZIP Modpacks

ZIP アーカイブから Modpack をインストールします。

### mcctl でのクイックスタート

```bash
# パックのビルド対象のタイプとバージョンでサーバーを起動せずに作成します
mcctl create modded -t FORGE -v 1.20.1 --no-start

# modpack の URL を設定します
mcctl config modded MODPACK "https://example.com/modpack.zip"

# サーバーを起動します
mcctl start modded
```

### 複数のパック

複数のパックや追加コンテンツを使用する場合:

```bash
# 複数のパックを設定します(カンマ区切り)
mcctl config modded GENERIC_PACKS "https://example.com/base-pack.zip,https://example.com/addon-pack.zip"
```

### 設定リファレンス

| 設定キー | 説明 |
|------------|-------------|
| `MODPACK` | Modpack ZIP の URL またはコンテナ内パス |
| `GENERIC_PACKS` | 複数のパックの URL/パス（カンマ/改行区切り） |

---

## 比較表

| 機能 | Packwiz | CurseForge | Modrinth | FTB | ZIP |
|---------|---------|------------|----------|-----|-----|
| API キー | 不要 | 任意（Java 17+ では組み込み） | 不要 | 不要 | 不要 |
| 自動アップグレード | 対応 | 対応 | 対応 | 対応 | 非対応 |
| バージョン管理 | pack.toml | CF_FILE_ID | MODRINTH_VERSION | FTB_MODPACK_VERSION_ID | 手動 |
| カスタム Mod | 対応 | 限定的 | 限定的 | 非対応 | 対応 |
| 依存関係の解決 | 対応 | 一部対応 | 対応 | 対応 | 非対応 |
| 複数ソース対応 | 対応 | 非対応 | 非対応 | 非対応 | N/A |

## トラブルシューティング

### よくある問題

| 問題 | 原因 | 解決策 |
|-------|-------|----------|
| Modpack が読み込まれない | TYPE が誤っている | 適切な TYPE（AUTO_CURSEFORGE、MODRINTH、FTBA）を設定してください |
| Mod が不足している | クライアント専用 Mod の除外 | CF_FORCE_INCLUDE_MODS または MODRINTH_FORCE_INCLUDE_FILES を使用してください |
| メモリ不足 | 割り当て不足 | MEMORY の値を増やしてください（大規模なパックでは 8G 以上を推奨） |
| バージョンの不一致 | バージョンの互換性がない | バージョン ID 変数で特定のバージョンを固定してください |

### 現在の設定を確認する

```bash
# すべての設定を表示します
mcctl config myserver

# 特定の設定を表示します
mcctl config myserver TYPE
mcctl config myserver CF_PAGE_URL
mcctl config myserver MODRINTH_MODPACK
```

### サーバーログを表示する

```bash
# modpack の読み込みエラーを確認します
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

## 高度な設定（手動）

複雑な構成の場合は、`config.env` を直接編集してください。

```bash
nano ~/minecraft-servers/servers/myserver/config.env
```

CurseForge Modpack 用の `config.env` の例:

```bash
TYPE=AUTO_CURSEFORGE
CF_PAGE_URL=https://www.curseforge.com/minecraft/modpacks/all-the-mods-8
MEMORY=8G
CF_EXCLUDE_MODS=optifine,journeymap
CF_PARALLEL_DOWNLOADS=6
```

Modrinth Modpack 用の `config.env` の例:

```bash
TYPE=MODRINTH
MODRINTH_MODPACK=cobblemon-modpack
MODRINTH_MODPACK_VERSION_TYPE=release
MEMORY=6G
```

## 関連項目

- [CurseForge Mod ガイド](curseforge.md)
- [Modrinth Mod ガイド](modrinth.md)
- [Mod とプラグインの概要](index.md)
- [CLI コマンドリファレンス](../cli/commands.md)
- [itzg 公式ドキュメント - Auto CurseForge](https://docker-minecraft-server.readthedocs.io/en/latest/types-and-platforms/mod-platforms/auto-curseforge/)
- [itzg 公式ドキュメント - Modrinth Modpacks](https://docker-minecraft-server.readthedocs.io/en/latest/types-and-platforms/mod-platforms/modrinth-modpacks/)
- [itzg 公式ドキュメント - FTB](https://docker-minecraft-server.readthedocs.io/en/latest/types-and-platforms/mod-platforms/ftb/)
- [itzg 公式ドキュメント - Packwiz](https://docker-minecraft-server.readthedocs.io/en/latest/mods-and-plugins/packwiz/)
