# サーバータイプ

mcctl がサポートする各 Minecraft サーバープラットフォームの詳細ガイドです。

## クイックスタート

mcctl を使って、目的のタイプでサーバーを作成します。

```bash
# Paper（ほとんどのユーザーに推奨）
mcctl create myserver -t PAPER -v 1.21.1

# Vanilla（純粋な Minecraft）
mcctl create myserver -t VANILLA -v 1.21.1

# Forge（Mod）
mcctl create myserver -t FORGE -v 1.20.4

# NeoForge（Forge の新しいフォーク、1.20.1+）
mcctl create myserver -t NEOFORGE -v 1.21.1

# Fabric（軽量な Mod）
mcctl create myserver -t FABRIC -v 1.21.1

# Modrinth Modpack（名前を指定せずに `mcctl create` を実行すると対話形式で選択できます）
mcctl create myserver -t MODRINTH --modpack <modpack-slug>
```

## 概要

| タイプ | プラグイン | Mod | パフォーマンス | おすすめの用途 |
|------|---------|------|-------------|-----------------|
| **PAPER** | 対応 | 非対応 | 非常に高い | 一般用途、プラグイン |
| **VANILLA** | 非対応 | 非対応 | 良好 | 純粋な Minecraft 体験 |
| **FORGE** | 非対応 | 対応 | 環境による | Forge の Mod パック |
| **NEOFORGE** | 非対応 | 対応 | 環境による | 新しい Forge Mod（1.20.1+） |
| **FABRIC** | 非対応 | 対応 | 非常に高い | パフォーマンス向上 Mod |
| **MODRINTH** | 非対応 | 対応 | 環境による | Modrinth の Mod パック |
| **AUTO_CURSEFORGE** | 非対応 | 対応 | 環境による | CurseForge の Mod パック |
| **SPIGOT** | 対応 | 非対応 | 良好 | 従来のプラグインとの互換性 |
| **BUKKIT** | 対応 | 非対応 | 普通 | 非常に古いプラグイン |
| **PURPUR** | 対応 | 非対応 | 非常に高い | 高度なカスタマイズ |
| **PUFFERFISH** | 対応 | 非対応 | 環境による | 大規模サーバー向けの Paper フォーク |
| **FOLIA** | 対応 | 非対応 | 環境による | 大規模ワールド向けのマルチスレッド Paper フォーク |
| **LEAF** | 対応 | 非対応 | 環境による | 軽量な Paper フォーク |
| **QUILT** | 非対応 | 対応 | 非常に高い | Fabric の新しい代替 |

これらは `mcctl create -t` で指定できるタイプです。イメージがサポートするその他のタイプについては、[その他のサーバータイプ](#other-server-types)を参照してください。

---

## Paper

**ほとんどのユーザーにおすすめです。**

Paper は、Bukkit および Spigot のプラグインに対応しつつ、大幅なパフォーマンス向上を実現した高性能な Minecraft サーバーです。

### Paper サーバーを作成する

```bash
mcctl create myserver -t PAPER -v 1.21.1
```

### 特長

- Vanilla に比べて大幅なパフォーマンス向上
- Bukkit/Spigot プラグインとの完全な互換性
- 非同期チャンク読み込み
- エクスプロイト対策パッチ
- 豊富な設定オプション

### 推奨設定

```bash
# Aikar の最適化された JVM フラグを有効にします
mcctl config myserver USE_AIKAR_FLAGS true
```

### プラグインの追加 {#adding-plugins}

```bash
# Modrinth から
mcctl config myserver MODRINTH_PROJECTS "essentialsx,luckperms"

# Spigot から
mcctl config myserver SPIGET_RESOURCES "28140,81534"

# 変更を反映します
mcctl stop myserver && mcctl start myserver
```

または、プラグインの JAR ファイルを `shared/plugins/` ディレクトリに配置してください。

### ベストプラクティス

- 最適なパフォーマンスのため、常に `USE_AIKAR_FLAGS=true` を有効にしてください
- 可能な場合は Paper 専用のプラグインを使用してください
- Paper 組み込みのプロファイラー `/timings report` で監視してください

---

## Vanilla

Mojang 公式の Minecraft サーバーです。

### Vanilla サーバーを作成する

```bash
mcctl create myserver -t VANILLA -v 1.21.1
```

### 特長

- 公式の Minecraft 体験
- 改変なし
- Minecraft のすべての機能との互換性を保証
- 最小限のリソース消費

### ユースケース

- 純粋な Minecraft 体験
- バニラの挙動のテスト
- 最小限のサーバー要件

---

## Forge

Forge Mod を実行するためのサーバーです。

### Forge サーバーを作成する

```bash
mcctl create myserver -t FORGE -v 1.20.4
```

### 特長

- 大規模な Mod エコシステム
- 複雑な Mod パックへの対応
- 工業・技術系 Mod
- RPG 系 Mod

### 設定

```bash
# メモリを設定します（Modpack にはより多く必要です）
mcctl config myserver MEMORY 8G

# Mod を追加します（Java 17+ イメージでは CF_API_KEY は任意）
mcctl config myserver CURSEFORGE_FILES "jei,journeymap,create"

# または特定の Forge バージョンを指定します
mcctl config myserver FORGE_VERSION "47.2.0"

# 変更を反映します
mcctl stop myserver && mcctl start myserver
```

### Java バージョンの要件

Forge には対応する Minecraft バージョンの Java バージョンが必要です（[Java バージョンとイメージタグ](#java-versions-and-image-tags)を参照）。また、Forge 1.16.5 以前は Java 8 でのみ動作します。

!!! warning "Forge 1.16.5 以前"
    `mcctl create -t FORGE -v 1.16.5` を実行すると、サーバーには `java8` イメージが割り当てられます。後から `VERSION` を変更したサーバーは元のイメージのままです。`servers/<name>/server.yaml` でイメージを設定してから、ファイルを書き出してサーバーを起動してください。
    ```yaml
    image: itzg/minecraft-server:java8
    ```
    ```bash
    mcctl migrate spec myserver
    mcctl start myserver
    ```

### 推奨メモリ

| Mod パックの規模 | 推奨メモリ |
|--------------|-------------------|
| 軽量（10〜30 Mod） | 4-6G |
| 中規模（30〜100 Mod） | 6-8G |
| 大規模（100 以上の Mod） | 8-12G |

```bash
mcctl config myserver MEMORY 8G
```

---

## NeoForge

API が改善され、活発に開発が続けられている Forge のモダンなフォークです。Minecraft 1.20.1 以降に対応しています。

### NeoForge サーバーを作成する

```bash
mcctl create myserver -t NEOFORGE -v 1.21.1
```

### 特長

- モダンな API による活発な開発
- Forge Mod との互換性（多くの Forge Mod が NeoForge で動作します）
- 従来の Forge よりも向上したパフォーマンス
- 改善された Mod の読み込みと依存関係の管理

### 設定

```bash
# メモリを設定します（Modpack にはより多く必要です）
mcctl config myserver MEMORY 8G

# Modrinth から Mod を追加します
mcctl config myserver MODRINTH_PROJECTS "jei,create"

# 変更を反映します
mcctl stop myserver && mcctl start myserver
```

### 使用に適したケース

- Minecraft 1.20.1+ を対象とした新しい Mod サーバープロジェクト
- モダンな Forge API と活発なコミュニティ開発を重視する場合
- 従来の Forge よりも高いパフォーマンスを求める場合

!!! note "Minecraft バージョン要件"
    NeoForge には Minecraft 1.20.1 以降が必要です。それより古いバージョンでは、代わりに FORGE を使用してください。

---

## Modrinth モッドパック

Modrinth のモッドパックからサーバーを作成します。モッドパックには、必要なすべての Mod、設定、構成があらかじめ含まれています。

### Modrinth モッドパックサーバーの作成

```bash
# Modrinth の URL にある Modpack のスラッグを指定します
mcctl create myserver -t MODRINTH --modpack <modpack-slug>

# 任意：ローダー、Modpack のバージョン、除外する Mod
mcctl create myserver -t MODRINTH --modpack <modpack-slug> \
  --mod-loader fabric --modpack-version <version-id> --exclude-files <file1>,<file2>

# 対話式：名前を指定せずに実行し、「Modrinth Modpack」を選択します
mcctl create
```

対話形式のフローでは、次の項目を尋ねられます。

1. モッドパックのスラッグまたは URL
2. Mod ローダー：自動検出、またはモッドパックが対応しているローダーのいずれか
3. モッドパックのバージョン（空欄の場合は最新）
4. 除外する Mod（カンマ区切り）
5. ワールド
6. メモリ（デフォルトは `6G`）
7. ホワイトリスト

### 特長

- ローダーの動的検出：モッドパックが対応しているローダー（Forge、NeoForge、Fabric、Quilt）のみを表示します
- Minecraft のバージョンはモッドパックが決定します：`-v` を指定しない限り、`VERSION` は書き込まれません
- すぐに遊べるよう事前構成された Mod セット

### 設定

モッドパックサーバーは次のように構成されます。

```bash
TYPE=MODRINTH
MODRINTH_MODPACK=<modpack-slug>
MODRINTH_VERSION=<version-id>       # optional, --modpack-version
MODRINTH_LOADER=<loader>            # optional, --mod-loader: forge, neoforge, fabric, quilt
MODRINTH_EXCLUDE_FILES=<files>      # optional, --exclude-files
```

### 推奨メモリ

| Mod パックの規模 | 推奨メモリ |
|--------------|-------------------|
| 軽量（10〜30 Mod） | 4-6G |
| 中規模（30〜100 Mod） | 6-8G |
| 大規模（100 以上の Mod） | 8-12G |

### Web コンソール

Web コンソールの「サーバー作成」ダイアログでは、Modrinth でモッドパックを検索し、そのモッドパックで利用可能なローダーと Minecraft バージョンの組み合わせのみを提示します。また、検出したクライアント専用 Mod を **Exclude mods** に入力します。詳しくは [クライアント専用 Mod の除外](../mods-and-plugins/modpacks.md#excluding-client-only-mods) を参照してください。

---

## CurseForge モッドパック

CurseForge のモッドパックからサーバーを作成します。

```bash
mcctl create myserver -t AUTO_CURSEFORGE --modpack all-the-mods-8
```

`--modpack` は `CF_SLUG`、`--modpack-version` は `CF_FILENAME_MATCHER`（モッドパックのファイル名の一部）、`--exclude-files` は `CF_EXCLUDE_MODS` として書き込まれます。`--mod-loader` は無視されます。ローダーはモッドパックのマニフェストによって決まります。Java 17+ のイメージには CurseForge API キーが含まれているため、`CF_API_KEY` が必要なのは古いイメージタグの場合のみです。`CF_PAGE_URL`、`CF_FILE_ID` などの設定については、[CurseForge モッドパック](../mods-and-plugins/modpacks.md#curseforge-modpacks) を参照してください。

---

## Fabric

優れたパフォーマンスを備えた軽量な Mod プラットフォームです。

### Fabric サーバーの作成

```bash
mcctl create myserver -t FABRIC -v 1.21.1
```

### 特長

- 高速な起動と実行
- パフォーマンス最適化 Mod（Lithium、Sodium）
- モダンな Mod API
- 小さい Mod ファイルサイズ

### 設定

```bash
# メモリを設定します
mcctl config myserver MEMORY 6G

# Modrinth から入手する必須の Fabric Mod
mcctl config myserver MODRINTH_PROJECTS "fabric-api,lithium,starlight"
mcctl config myserver MODRINTH_DOWNLOAD_DEPENDENCIES required

# または特定の Fabric ローダーバージョンを指定します
mcctl config myserver FABRIC_LOADER_VERSION "0.15.0"

# 変更を反映します
mcctl stop myserver && mcctl start myserver
```

### 推奨 Mod

| Mod | 用途 | mcctl の設定 |
|-----|---------|--------------|
| `fabric-api` | ほとんどの Mod で必須 | `MODRINTH_PROJECTS` |
| `lithium` | ゲームロジックの最適化 | `MODRINTH_PROJECTS` |
| `starlight` | ライティングエンジンの書き換え | `MODRINTH_PROJECTS` |
| `krypton` | ネットワークの最適化 | `MODRINTH_PROJECTS` |
| `ferritecore` | メモリの最適化 | `MODRINTH_PROJECTS` |

```bash
mcctl config myserver MODRINTH_PROJECTS "fabric-api,lithium,starlight,krypton,ferritecore"
```

### パフォーマンス比較

最適化 Mod を導入した Fabric では、一般的に次の効果が得られます。

- バニラと比べて 50-100% 高い TPS
- チャンク読み込みの高速化
- メモリ使用量の削減

---

## Spigot

プラグインに対応した、Bukkit の改良版サーバーです。

### Spigot サーバーの作成

```bash
mcctl create myserver -t SPIGOT -v 1.21.1
```

### 特長

- Bukkit プラグインとの互換性
- Bukkit からのパフォーマンス向上
- 豊富なプラグインエコシステム

### 使用に適したケース

- Spigot 専用のプラグインが必要な場合
- 旧サーバーからの移行
- Paper で互換性の問題が発生する場合

!!! note "Paper を推奨"
    Paper は Spigot との完全な互換性を維持しつつ、より優れたパフォーマンスを提供するため、一般的に Spigot よりも Paper が推奨されます。

---

## Bukkit

古くからある Minecraft プラグインサーバーです。

### Bukkit サーバーの作成

```bash
mcctl create myserver -t BUKKIT -v 1.21.1
```

### 特長

- オリジナルのプラグイン API
- レガシープラグインのサポート
- 安定しており、ドキュメントも充実

### 使用に適したケース

- Spigot/Paper で動作しない非常に古いプラグイン
- 歴史的・アーカイブ目的

---

## Purpur

追加機能とカスタマイズ性を備えた Paper のフォークです。

### Purpur サーバーの作成

```bash
mcctl create myserver -t PURPUR -v 1.21.1
```

### 特長

- Paper のすべての機能に加えてさらに多くの機能
- 拡張された設定オプション
- 楽しいゲームプレイ要素の追加
- 活発な開発

### 設定

```bash
mcctl config myserver USE_AIKAR_FLAGS true
```

### 独自機能

- 騎乗可能なモブ（騎乗できるモブを設定可能）
- ダメージ時のプレイヤー体力表示
- 村人のロボトミー化を設定可能
- 拡張された権限

---

## Pufferfish

多数のプレイヤーが参加するサーバー向けの Paper のフォークです。プラグインは [Paper](#adding-plugins) と同じ方法で追加します。

### Pufferfish サーバーの作成

```bash
mcctl create myserver -t PUFFERFISH -v 1.21.1
```

---

## Folia

大規模ワールド向けに、ワールドの各リージョンを別々のスレッドで実行する Paper のフォークです。すべてのプラグインが Folia に対応しているわけではないため、追加する前に各プラグインを確認してください。

### Folia サーバーの作成

```bash
mcctl create myserver -t FOLIA -v 1.21.1
```

`FOLIA_CHANNEL`（`default` または `experimental`）でビルドチャンネルを選択し、`FOLIA_DOWNLOAD_URL` で独自の URL からサーバーをダウンロードします。

---

## Leaf

軽量な Paper のフォークです。プラグインは [Paper](#adding-plugins) と同じ方法で追加します。

### Leaf サーバーの作成

```bash
mcctl create myserver -t LEAF -v 1.21.1
```

`LEAF_BUILD` で特定のビルドを選択します。

---

## Quilt

API が改良された、モダンな Fabric のフォークです。

### Quilt サーバーの作成

```bash
mcctl create myserver -t QUILT -v 1.21.1
```

### 特長

- Fabric Mod との互換性
- 改良されたローダーと API
- Mod 競合の解決能力の向上
- コミュニティ主導の開発

### 設定

```bash
mcctl config myserver MODRINTH_PROJECTS "qsl,fabric-api"
```

### 使用に適したケース

- Quilt の Mod 開発方針を好む場合
- Quilt 専用の Mod が必要な場合
- Mod の互換性を向上させたい場合

---

## その他のサーバータイプ {#other-server-types}

イメージは `mcctl create -t` が受け付けるタイプよりも多くのタイプに対応しています。たとえば、ハイブリッドの `MOHIST`、`MAGMA_MAINTAINED`、`ARCLIGHT`、`KETTING`（1 つのサーバーで Mod と Bukkit プラグインを利用可能）、`FTBA`（Feed The Beast モッドパック）、`CUSTOM`（独自のサーバー jar）などがあります。受け付けられるタイプと `--no-start` でサーバーを作成し、その後 `mcctl config` で `TYPE` とそのタイプの変数を設定してください。

```bash
mcctl create hybrid -t FORGE -v 1.20.1 --no-start
mcctl config hybrid TYPE MOHIST
mcctl start hybrid
```

| タイプ | 変数 |
|------|-----------|
| `MOHIST` | `VERSION` |
| `MAGMA_MAINTAINED` | `VERSION`, `FORGE_VERSION` |
| `ARCLIGHT` | `VERSION`、`ARCLIGHT_TYPE`（`FORGE`、`NEOFORGE` または `FABRIC`） |
| `KETTING` | `VERSION` |
| `FTBA` | `FTB_MODPACK_ID`（[FTB モッドパック](../mods-and-plugins/modpacks.md#ftb-modpacks) を参照） |
| `CUSTOM` | `CUSTOM_SERVER`：サーバー jar の URL またはコンテナ内のパス |

Minecraft のバージョンに対応するイメージタグも確認してください（[Java バージョンとイメージタグ](#java-versions-and-image-tags) を参照）。

---

## Java バージョンとイメージタグ {#java-versions-and-image-tags}

各サーバーは、`servers/<name>/server.yaml` の `image:` で指定されたイメージで実行されます。新しいサーバーには、その `VERSION` に必要なタグが下表に基づいて割り当てられます。`LATEST`、`VERSION` なし（モッドパックが決定する場合）、およびスナップショットやプレリリースなど mcctl が読み取れないバージョンには `java25` が割り当てられます。各 Minecraft バージョンに対応するタグは次のとおりです。

| Minecraft バージョン | Java | イメージタグ |
|-------------------|------|-----------|
| 26.x, `LATEST` | 25 | `java25` |
| 1.20.5 - 1.21.x | 21 | `java21` |
| 1.17 - 1.20.4 | 17 | `java17` |
| 1.16.5 以前 | 8 | `java8` |

Forge 1.16.5 以前は新しい Java では動作しないため、`java8` が必要です。

イメージを変更するには、`server.yaml` の `image:` を編集し、`mcctl migrate spec <name>` を実行してから、サーバーを停止して再度起動します。サーバーの `docker-compose.yml` で `image:` を編集した場合も、その内容は `server.yaml` に取り込まれます。

`mcctl update` は、各サーバーのタグを、その `VERSION` に対応するこの表のタグに設定します。固定されていない `itzg/minecraft-server` のタグはすべて置き換えられるため、`latest` や `java21-graalvm` も置き換えられます。`itzg/minecraft-server:2026.10.0-java21` のようにリリースバージョンで始まるタグや、ダイジェスト（`itzg/minecraft-server:java21@sha256:…`）は固定されているとみなされます。`mcctl update` はそれらを維持し、その Java が `VERSION` に必要なものより古い場合は警告を表示します。`VERSION` がスナップショットなど mcctl が読み取れない値の場合、タグはそのまま残されます。その他のイメージは変更されません。

`javaNN` タグは、itzg の修正がすぐにサーバーへ反映されるよう、意図的に固定されていません。各 mcctl リリースでは、検証に使用したイメージダイジェストをリポジトリ内の [`image-pins.json`](https://github.com/smallmiro/minecraft-server-manager/blob/develop/image-pins.json) に記録しています。このファイルを含むリリースはまだないため、リンク先は `develop` ブランチになっています。リリースに含まれるようになったら、`<version>` をリリースタグに置き換えて `https://github.com/smallmiro/minecraft-server-manager/blob/v<version>/image-pins.json` を開いてください。サーバーを既知のイメージに固定するには、そのダイジェストを `image:` に `itzg/minecraft-server:java21@sha256:…` の形式で記述します。前述のとおり、`mcctl update` はこれを維持します。

| エラー | 原因 | 対処法 |
|-------|-------|-----|
| `class file version 69.0` | Java 25 が必要 | `java25` タグを使用する |
| `class file version 65.0` | Java 21 が必要 | `java21` タグを使用する |
| `Unsupported class file major version` | サーバーに対して Java が新しすぎる | 古いタグを使用する（例：Forge 1.16.5 以前には `java8`） |

---

## サーバータイプの選び方

### 決定ツリー

```mermaid
flowchart TD
    A{Need mods?} -->|Yes| B{Which type?}
    A -->|No| C{Need plugins?}

    B -->|Modpack from Modrinth| M[MODRINTH modpack]
    B -->|Forge mods| D{Minecraft version?}
    D -->|1.20.1+| N[NEOFORGE or FORGE]
    D -->|Older| O[FORGE]
    B -->|Fabric/Quilt| E{Priority?}
    E -->|Cutting-edge| F[QUILT]
    E -->|Compatibility| G[FABRIC]

    C -->|Yes| H{Priority?}
    C -->|No| I[VANILLA]

    H -->|Performance| J[PAPER]
    H -->|Customization| K[PURPUR]
    H -->|Legacy| L[SPIGOT/BUKKIT]
```

### クイック推奨

| ユースケース | コマンド |
|----------|---------|
| 一般的なマルチプレイ | `mcctl create myserver -t PAPER -v 1.21.1` |
| パフォーマンス重視 | `mcctl create myserver -t PAPER -v 1.21.1` または `-t FABRIC` |
| 複雑なモッドパック | `mcctl create myserver -t MODRINTH --modpack <modpack-slug>` |
| Forge Mod（最新） | `mcctl create myserver -t NEOFORGE -v 1.21.1` |
| Forge Mod（レガシー） | `mcctl create myserver -t FORGE -v 1.20.4` |
| 軽量な最適化 Mod | `mcctl create myserver -t FABRIC -v 1.21.1` |
| 純粋なバニラ | `mcctl create myserver -t VANILLA -v 1.21.1` |
| 最大限のカスタマイズ | `mcctl create myserver -t PURPUR -v 1.21.1` |

## 完全なセットアップ例

### サバイバルサーバー（Paper）

```bash
# サーバーを作成します
mcctl create survival -t PAPER -v 1.21.1

# Configure
mcctl config survival MOTD "Survival Server - Good luck!"
mcctl config survival DIFFICULTY hard
mcctl config survival MODE survival
mcctl config survival USE_AIKAR_FLAGS true

# プラグインを追加します
mcctl config survival MODRINTH_PROJECTS "essentialsx,luckperms"

# 再起動して反映します
mcctl stop survival && mcctl start survival

# オペレーターを追加します
mcctl op survival add YourName
```

### Mod サーバー（Forge）

```bash
# サーバーを作成します
mcctl create modded -t FORGE -v 1.20.4

# Configure
mcctl config modded MEMORY 8G
mcctl config modded USE_AIKAR_FLAGS true

# Mod を追加します（Java 17+ イメージでは CF_API_KEY は任意）
mcctl config modded CURSEFORGE_FILES "create,jei,journeymap"

# 再起動して反映します
mcctl stop modded && mcctl start modded
```

### Mod サーバー（NeoForge）

```bash
# サーバーを作成します
mcctl create modern -t NEOFORGE -v 1.21.1

# Configure
mcctl config modern MEMORY 8G
mcctl config modern USE_AIKAR_FLAGS true

# Modrinth から Mod を追加します
mcctl config modern MODRINTH_PROJECTS "create,jei,journeymap"

# 再起動して反映します
mcctl stop modern && mcctl start modern
```

### モッドパックサーバー（Modrinth）

```bash
# 起動せずに Modpack サーバーを作成します
mcctl create modpack-server -t MODRINTH --modpack <modpack-slug> --no-start

# Modpack のデフォルト（6G）より多くのメモリを割り当てます
mcctl config modpack-server MEMORY 8G

# サーバーを起動します
mcctl start modpack-server
```

### パフォーマンスサーバー（Fabric）

```bash
# サーバーを作成します
mcctl create performance -t FABRIC -v 1.21.1

# Configure
mcctl config performance MEMORY 6G
mcctl config performance MODRINTH_PROJECTS "fabric-api,lithium,starlight,krypton"
mcctl config performance MODRINTH_DOWNLOAD_DEPENDENCIES required

# 再起動して反映します
mcctl stop performance && mcctl start performance
```

## 関連項目

- **[環境変数](environment.md)** - すべての設定オプション
- **[CLI コマンド](../cli/commands.md)** - mcctl の完全なリファレンス
- **[itzg/minecraft-server のタイプ](https://docker-minecraft-server.readthedocs.io/en/latest/types-and-platforms/)** - 完全なドキュメント
