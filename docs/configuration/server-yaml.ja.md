# サーバー定義（server.yaml）

各サーバーは 1 つのファイル `servers/<name>/server.yaml` で定義されます。mcctl はこのファイルから、Docker Compose が読み込むファイルを書き出します。

| ファイル | server.yaml から書き出されるか |
|------|--------------------------|
| `servers/<name>/config.env` | はい（コメントと変更されていない行は保持されます） |
| `servers/<name>/docker-compose.yml` | はい（同梱のテンプレートからレンダリングされます） |
| `servers/compose.yml` | `<name>/docker-compose.yml` の include エントリが追加されます。その他のエントリは保持されます |

プラットフォームファイル（`.env`、メインの `docker-compose.yml`、`.mcctl.json`）は対象外です。

## ファイルの内容

```yaml
specVersion: 1
name: survival
type: PAPER
version: "1.21.1"
memory: 4G
image: itzg/minecraft-server:java21
world:
  level: survival
  storage: universe        # worlds/<level>; "data" = servers/<name>/data/<level>
routing:
  customHostnames:
    - mc.example.com
  playitDomain: aa.example.com
  autoScale:
    up: true
    down: true
  asleepMotd: "§e§lServer is sleeping§r\n§7Connect to wake up!"   # optional
  loadingMotd: "§a§lServer is starting...§r\n§7Please wait!"       # optional
env:                       # every other config.env key, unchanged
  MODE: survival
  ENABLE_RCON: "true"
  MOTD: Welcome to survival! Your adventure begins here.
```

- `TYPE`、`VERSION`、`MEMORY`、`LEVEL`、`PLAYIT_DOMAIN` はそれぞれ独立したフィールドであり、`env` には記述できません。
- `EXTRA_ARGS` は `world.storage`（`universe` の場合は `--universe /worlds/`）と `env.EXTRA_ARGS` から書き出されます。常に書き出されるため、サーバーが `.env` からこの値を継承することはなくなりました。
- `image` はサーバーのコンテナイメージです。新規サーバーには、その `VERSION` に必要な `itzg/minecraft-server` のタグ（`LATEST` の場合は `java25`）が設定されます。`mcctl update` は、タグが固定されていない限り、`VERSION` に必要な Java タグに変更します。[Java バージョンとイメージタグ](server-types.md#java-versions-and-image-tags)を参照してください。
- mc-router のホストは、`<name>.local`、`HOST_IPS` の各アドレスに対する `<name>.<ip>.nip.io`（未設定の場合は `HOST_IP`、それもなければ検出したホストアドレス）、playit ドメイン、カスタムホストの順です。
- `routing.autoScale` は、接続時に mc-router がサーバーを起動するか（`up`）、アイドル時に停止するか（`down`）を設定します。`asleepMotd` と `loadingMotd` は、サーバーのスリープ中および起動中に表示する MOTD を設定します。設定しない場合はテンプレートの MOTD が使用されます。
- YAML が数値または真偽値として解釈する値は引用符で囲んでください（`version: "1.21"`、`ENABLE_RCON: "true"`）。囲まない場合、mcctl はそのフィールドをエラーとして報告します。
- 不明なキーはエラーになります。`env` のキーはシェル変数名である必要があり、値は制御文字を含まない 1 行で、引用符で始まってはいけません。`env.EXTRA_ARGS` に `--universe` を含めることはできません（代わりに `world.storage` を設定してください）。ホスト名は有効な DNS 名である必要があります。

## 書き込みを行うもの

サーバーを変更するすべての mcctl コマンドと Web Console の操作は `server.yaml` を経由します。対象は `mcctl create`、`mcctl config`、`whitelist`、`op`、`mod`、`playit domain`、`update`、`init --reconfigure`、ワールドの割り当て、`migrate worlds`、およびコンソールの設定・ホワイトリスト・Mod・ホスト名の各ページです。

## 既存のサーバー

この変更より前に作成されたサーバーには `server.yaml` がありません。従来どおり動作し、mcctl が初めてそのサーバーを変更した時点でインポートされます。今すぐインポートしてレポートを確認するには、次のようにします。

```bash
mcctl migrate spec --all --dry-run   # what would be imported
mcctl migrate spec --all             # import and write the files
```

機械可読なレポートが必要な場合は `--json` を追加します。インポートでは `config.env` のキーはすべて保持されます。`docker-compose.yml` の `environment` エントリは `env` に移動します（Compose では `config.env` より優先されていたため、競合がある場合は報告されます）。ワールドまたはイメージが `${...}` による展開で設定されているサーバーは、値を固定値にするまでインポートできません。`VERSION=` のような空の値は空のまま（`version: ""`）保持されます。これは、空の値でも `servers/global.env` を上書きするためです。mcctl は、`config.env` の値に含まれる `$` をシングルクォート内に書き込み（そのような値は `\` で終わってはいけません）、compose のイメージやルーターラベルに含まれる `$` を `$$` として書き込むため、Docker Compose による展開は行われません。`mcctl upgrade` は、まだ `server.yaml` がないサーバーを一覧表示します。

## 手動編集 {#hand-edits}

生成されたファイルの 1 行目にはハッシュを含むヘッダーがあり、mcctl はこれによって手動編集を検出します。

- **config.env** を編集した場合：次に mcctl がサーバーを変更する際に、編集内容が `server.yaml` に取り込まれます。
- **docker-compose.yml** の `image` または `mc-router.*` ラベルを編集した場合：同様に `server.yaml` に取り込まれます。
- **docker-compose.yml** のその他の箇所（ポート、ボリュームなど）を編集した場合：ファイルは保護されます。このファイルに影響しない変更ではそのまま残され、ファイルを書き換える必要がある変更は `compose_edited` で失敗し、編集されたフィールドが示されます。
- **server.yaml** を手動で編集した場合：次に mcctl がサーバーを変更する際、または `mcctl migrate spec <name>` の実行時に適用されます。
- **config.env と server.yaml の両方**を編集した場合：`edit_conflict` になります。いずれかの編集を元に戻すか、`mcctl migrate spec <name> --force` で `server.yaml` から再レンダリングしてください（`config.env.bak` / `docker-compose.yml.bak` が保持されます）。

`mcctl start` はファイルをレンダリングせず、ディスク上の内容をそのまま起動します。

書き込み時に発生するその他のエラー：

- `storage_change`：この変更により、ワールドが `worlds/` とサーバーの `data/` の間で移動することになります（`world.storage`）。mcctl はこれを拒否し、`mcctl migrate worlds` を案内します。
- `invalid_spec`：無効なフィールドがあります。メッセージに各フィールドが示されます。
- `unsupported_spec_version`：ファイルが新しいバージョンの mcctl で書き込まれています。mcctl をアップグレードしてください。
- `locked`：別の mcctl プロセスが `servers/compose.yml` を変更中、またはサーバーを削除中です。完了してから再試行してください。

## コンテナの制限、停止時間、ログ {#container-memory-limit}

`server.yaml` のフィールドに含まれない、コンテナの Compose 設定：

- **メモリ制限。** 新規サーバー、および `server.yaml` が再度書き込まれたサーバーには、`mem_limit` = ヒープ + max(2G, ヒープ / 2) が設定されます。ヒープは、`env` に `MAX_MEMORY` が設定されていればその値、なければ `memory` です。JVM はヒープ以外にもメモリ（メタスペース、コードキャッシュ、スレッドスタック、ダイレクトバッファ）を必要とし、制限超過で強制終了されたコンテナは保存の途中で停止してしまいます。例：`512M` は `2560m`、`2G` は `4g`、`4G` は `6g`、`6G` は `9g`、`8G` は `12g` になります。`memory` が未設定の場合、単位付きのサイズでない場合（パーセンテージ、単位のない数値）、または `env` の値に `-Xmx` や `-XX:MaxRAM` が含まれる場合は制限されません（`servers/global.env` の `JVM_OPTS` は考慮されません）。スワップが有効なホストでは、コンテナは `mem_limit` と同量までスワップを使用できます。
- **停止時間。** `stop_grace_period: 90s` により、サーバーがワールドを保存する時間を確保します。itzg はワールドの保存を最大 `STOP_DURATION`（デフォルト 60 秒）待機しますが、Docker のデフォルトの 10 秒ではその前に強制終了されてしまいます。`STOP_DURATION`（または `STOP_SERVER_ANNOUNCE_DELAY`）を 90 秒より大きくする場合は、サーバーの `docker-compose.yml` の `stop_grace_period` も引き上げてください。mc-router は、`AUTO_SCALE_DOWN_AFTER` で設定したアイドル時間が経過するとアイドル状態のサーバーを停止します。停止そのものを待機する 60 秒は mc-router 内で固定されています。
- **ログローテーション。** サーバー、mc-router、playit-agent は `json-file` ドライバーを `max-size: "50m"` および `max-file: "5"` で使用します。`docker logs` はコンテナあたり最大 250 MB を保持します。

`memory` を変更すると `mem_limit` も変更されます。手動で編集した `mem_limit` は手動編集（上記参照）として扱われるため、[`mcctl migrate spec`](../cli/commands.md#mcctl-migrate-spec) に `--force` を指定しない限り、mcctl はそれを上書きする compose ファイルの書き換えを拒否します。compose ファイルの設定はコンテナが再作成された後にのみ適用されます。サーバーを停止し、`mcctl migrate spec <name>` の後に `mcctl start <name>` を実行してください。

## サーバーの作成

`mcctl create` と Web Console は `server.yaml` と上記のファイルを書き込み、`<name>.local` を avahi に登録し（失敗した場合は警告になります）、`--no-start` が指定されていなければサーバーを起動します。サーバーが作成される前に何かが失敗した場合は何も残らず、同じ作成をすぐに再試行できます。サーバーは作成されたものの起動しなかった場合、サーバーは作成済みのまま残ります。CLI は原因を表示して終了コード 1 で終了し、コンソールにもその旨が表示されます。`mcctl start <name>` で起動してください。
