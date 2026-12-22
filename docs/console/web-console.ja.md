# Web コンソールガイド

**mcctl-console** Web 管理インターフェースの完全なユーザーガイドです。mcctl-console は、ブラウザから Docker Minecraft サーバーを管理できる、モダンで多機能なダッシュボードです。

## 概要

mcctl-console は、Minecraft サーバーインフラのあらゆる側面をグラフィカルに操作できる Next.js Web アプリケーションです。CLI コマンドを実行する代わりに、Server-Sent Events (SSE) によるリアルタイム更新に対応した、直感的なダークテーマの UI から、サーバー、ワールド、プレイヤー、バックアップ、監査ログ、ルーティングを管理できます。

**デフォルト URL**: `http://localhost:5000`

## アーキテクチャ

mcctl-console は、安全な API 通信のために Backend-for-Frontend (BFF) プロキシパターンを使用しています。

```
+------------------+      +-------------------+      +---------------+
|   Web Browser    | ---> |   mcctl-console   | ---> |   mcctl-api   |
|   (React/Query)  |      |   (Next.js BFF)   |      |   (Fastify)   |
+------------------+      +-------------------+      +---------------+
       ^                          |
       |                   Session Auth +
       |                   X-API-Key forwarding
       |
   React Query
   (auto-refresh)
```

### BFF プロキシを使う理由

1. **セキュリティ**: API キーはサーバー側に保持され、ブラウザに公開されることはありません
2. **セッション管理**: Better Auth はセッションをコンソールのデータベース（`data/mcctl.db`）に保持し、セッション Cookie で識別します
3. **型安全性**: フロントエンドとバックエンドで TypeScript インターフェースを共有します
4. **キャッシュ**: React Query により楽観的更新とインテリジェントなキャッシュが行われます

## コンソールへのアクセス

### サインイン

![ログイン](../images/login.png)

1. Management Console のサービスを起動します。`--console` を指定すると mcctl-api と mcctl-console が起動します。フラグを指定しない場合、両方がインストールされていれば、どのサービスを起動するかをコマンドが確認します:
   ```bash
   mcctl console service start --console
   ```

2. ブラウザを開き、`http://localhost:5000` にアクセスします。**Welcome Back** サインインページにリダイレクトされます。

3. 認証情報を入力します:
    - **Email**: `mcctl console init` の実行時に入力した管理者のメールアドレス
    - **Password**: 管理者のパスワード（目のアイコンで表示／非表示を切り替えられます）

4. **Sign In** をクリックします。ログインに成功すると [ダッシュボード](#dashboard) が表示されます。

!!! tip "セッションの維持"
    セッションは 7 日間有効で、コンソールを使い続けている間は自動的に延長されます（最大で 24 時間に 1 回）。セッションを手動で終了するには、ユーザーアバターメニュー（右上）の **Logout** をクリックします。

### サインアップ

![サインアップ](../images/signup.png)

まだアカウントをお持ちでない場合は、サインインフォームの下にある **Sign up**（"Don't have an account? Sign up"）をクリックして **Create Account** ページを開きます:

1. **Name** と **Email** を入力します
2. **Password**（8 文字以上）を決め、**Confirm Password** にもう一度入力します
3. **Sign Up** をクリックします

アカウントが作成されるとすぐにサインインされ、ダッシュボードが表示されます。サインインページに戻るには、フォームの下にある **Sign in** を使用します。

!!! note "新しいアカウントには User ロールが付与されます"
    新しいアカウントには **User** ロールが付与されます。User には、管理者またはサーバーの Owner がアクセスを許可したサーバーのみが表示されるため（[Access タブ](#access-tab) を参照）、アクセスが許可されるまで Servers ページは空のままです。User が作成したサーバーについては、その User に自動的に Owner 権限が付与されます。サインアップページは確認メールを送信しません。

---

## ダッシュボード {#dashboard}

ダッシュボードは管理の司令塔です。Minecraft サーバーインフラ全体の概要をひと目で確認できます。

![ダッシュボード](../images/dashboard.png)

### ステータスヒーロー

v2.28.0 以降、ダッシュボードの先頭にはプラットフォームの健全性をまとめたステータスヒーローが表示されます。オンラインのサーバー数（例: プログレスバー付きの "2 of 3 servers online"）、対応が必要なサーバー数（停止中または `unhealthy`。該当がない場合は "All systems operational"）、およびリアルタイム（SSE）接続の状態を示す **Live** / **Reconnecting** チップが表示されます。サーバーデータを読み込めない場合は、ゼロを表示する代わりにその旨が表示されます。

ヒーロー内の **Create Server** ボタンをクリックすると、[Create New Server](#creating-a-new-server) ダイアログが開いた状態で Servers ページが表示されます。

### 統計カード

ステータスヒーローの下に、主要な指標を示す 4 枚のカードが表示されます。

| カード | 説明 |
|------|-------------|
| **Total Servers** | 設定済みサーバーの数。稼働中／停止中の内訳と、稼働中の割合を示すバーが表示されます |
| **Online Players** | 稼働中のサーバーでオンラインのプレイヤー数を `online / max` 形式で表示し、"Across N running servers" を併記します（稼働中のサーバーがプレイヤー照会に応答しない場合は "M not responding" も表示されます）。プレイヤーデータを取得できない場合は `—` と "Player data unavailable" が表示されます |
| **Worlds** | ワールドストレージ内のワールド数。割り当て済み／未割り当ての内訳が表示されます |
| **mc-router** | ルーターの待ち受けポート（例: `:25565`）と、コンテナのステータス、ヘルス、ルート数。ルーターの稼働中は緑、停止中または unhealthy の場合は赤、起動中や再起動中などその他の状態では黄色で表示されます |

### Servers パネル

ダッシュボードの左側には、ステータスフィルター（**All**、**Running**、**Stopped**。それぞれ件数付き）と最大 5 台のサーバーを含む **Servers** パネルが表示されます。各行には次の情報が表示されます。

- **サーバー名**、**ステータスチップ**（`running`、`exited`、`created` など）、およびコンテナがヘルス状態を報告している場合はアウトライン表示の **ヘルスチップ**（`healthy`、`unhealthy`、`starting`）
- コピーボタン付きのプライマリホスト名（サーバーに LAN の nip.io アドレスがある場合はそのアドレス）。`+N` チップをクリックするとすべてのホスト名が一覧表示されます
- 稼働中のサーバーでは **Players**（`online / max`）と **Memory**（`used / limit`）、停止中のサーバーではメモリ割り当て量、および **Type**（`TYPE · version`）
- アクションボタン: **Console**（[サーバーコンソールページ](#server-console-page) を開きます）、稼働中のサーバーでは **Restart** と **Stop**、停止中のサーバーでは **Start**。**Restart** と **Stop** は接続中のプレイヤーが切断されるため、実行前に確認を求めます

行をクリックすると、そのサーバーの詳細ページが開きます。サーバーが 5 台を超える場合は、パネルヘッダーの **View All (N)** リンクから Servers ページ全体を開けます。

### External Access カード

右側の **External Access** カードには、playit.gg トンネルのステータスが表示されます。

- 外部ドメインが設定されているサーバーの数（例: "1 / 3 servers"）
- 現在のエージェントのステータス（`Running` または `Stopped`）と、エージェント稼働中はその稼働時間。playit.gg が未設定の場合は `Not configured` チップ
- 外部アドレスとコピーボタン付きで最大 3 台のサーバー
- 詳細な設定を行う Routing ページへ移動する **Manage** リンク

### Recent Activity フィード

**Recent Activity** フィードには、サーバーに対して実行された最新の管理操作が表示されます。例:

- サーバーの起動／停止イベント
- バックアップスケジュールの変更
- 設定の変更
- プレイヤー管理の操作

各エントリーには、色付きのドット（失敗は赤、バックアップは青、設定変更・設定スナップショット・Platform Settings は紫、その他のサーバー操作は緑、それ以外はグレー）、操作の種類（色分けされたバッジ付き）、対象のサーバーまたはリソース、操作を実行したユーザー、および経過時間（ホバーすると正確な時刻が表示されます）が表示されます。Web コンソールで行った操作では、実行者として `console` が表示されます（[監査ログ](#audit-log) を参照）。失敗した操作には追加のステータスバッジが付きます。**View All** をクリックすると Audit Log ページ全体に移動します。

### Recent Updates フィード

**Recent Updates** カードには、GitHub の `main` ブランチにあるプロジェクトの `CHANGELOG.md` から最新リリースが表示されます。バージョン、日付、および **Added**、**Fixed**、**Changed** の各項目が含まれます。**View all** をクリックすると GitHub で変更履歴全体が開きます。

npm でインストール済みパッケージの新しい安定版が提供されている場合、管理者には **Update available** が表示されます。**Settings → Software updates** には、mcctl CLI、mcctl-api、mcctl-console、shared のインストール済みバージョンと公開済みバージョンが、確認日時とともに一覧表示されます。レジストリを利用できない場合は、最後に確認できたバージョンとその確認日時が表示されます。管理ホストから `mcctl update --check` で確認し、`mcctl update` でインストールする方法については、[アップグレード手順書](../advanced/upgrade-runbook.md) を参照してください。

コンソールサーバーは変更履歴を自ら（`GET /api/changelog` 経由で）取得し、1 時間キャッシュします。GitHub に接続できない場合は最後に取得したコピーを表示し続けます。コピーがない場合、カードには "Unable to load updates" と表示されます。

---

## サーバー

Servers ページでは、すべての Minecraft サーバーを管理できます。

![サーバー](../images/servers.png)

### サーバー一覧

ページ上部のサマリーパネルには、**Live** / **Reconnecting** インジケーターと **+ Create Server** ボタンが表示されます。その下に、**Total servers**、**Running servers**、**Needs attention**（停止中または unhealthy のサーバー）を示す 3 枚のカードがあります。続いて、設定済みのすべてのサーバーがグリッドレイアウトのカードとして表示されます。各サーバーカードには次の情報が表示されます。

- **サーバー名**（例: `botagent`、`factory`、`wild-deity`）
- **ステータスバッジ** -- `Running`（緑）、`Stopped`（赤）、または `Created` / `Not Created`
- **ホスト名** -- プライマリアドレス（サーバーに LAN の nip.io アドレスがある場合はそのアドレス）と追加のホスト名の数（例: `botagent.192.168.1.10.nip.io +2`）。`+2` チップをクリックするとすべてのホスト名が一覧表示されます
- **コンテナ名**（例: `mc-botagent`）
- **クイックアクションボタン** -- 右下にあり、停止中のサーバーでは Start（再生）、稼働中のサーバーでは Stop が表示されます

### フィルターと検索

カードの上で、サーバーをステータスで絞り込めます。

- **ALL** -- すべてのサーバーを表示します
- **RUNNING** -- 稼働中のサーバーのみを表示します
- **STOPPED** -- 停止中のサーバーのみを表示します

右側の **Search servers...** ボックスでは、サーバー名でリアルタイムに絞り込めます。一致したサーバーの数はフィルターの下に表示されます。

### 新しいサーバーの作成 {#creating-a-new-server}

![Create Server ダイアログ](../images/server-create-dialog.png)

ページヘッダーの **+ Create Server** ボタンをクリックすると、**Create New Server** ダイアログが開きます。ダイアログでは次の手順を案内します。

1. **Server Name** -- 一意の識別子です。小文字の英字、数字、ハイフンからなる 2～32 文字で、英字で始まり、ハイフンで終わらず、`--` を含まない必要があります。`router` は予約されています
2. **Server Type** -- トグルでカテゴリを選択します:
    - **Standard Server** -- **Server Type**（VANILLA、PAPER、FABRIC、FORGE、NEOFORGE）と **Minecraft Version**（例: `1.21.1` または `LATEST`）を選択します。デフォルトは VANILLA と `LATEST` です。その他のタイプでは、ローダーが最新の Minecraft リリースにまだ対応していない場合、`1.21.1` などのバージョンを固定してください
    - **Modpack** -- Modrinth の MOD パック を名前で検索（または `cobblemon` などのスラッグを入力）し、**Mod Loader** と対応する **Minecraft Version** を選択します。検出されたクライアント専用 Mod は自動的に **Exclude mods (optional)** に追加されます。このカンマ区切りのリストは編集できます
3. **World Setup** -- **Default World**、**Seed**（シード値を入力）、または **Existing World**（未割り当てのワールドを選択）
4. **Memory** -- 割り当てる RAM の量（デフォルトは標準サーバーで `4G`、Modpack で `6G`）
5. **Sudo Password** -- mDNS ホスト名の登録（avahi）に必要です。空のままにすると、**Create** の実行時に確認が表示されます。ホストの sudo がパスワードを要求しない場合は **Continue without password** を、フィールドに戻る場合は **Enter password** を選択します
6. **Auto-start after creation** -- 作成後すぐにサーバーを起動します

**Create** をクリックすると開始します。ダイアログは mcctl-api によるサーバー作成を待ち、進行状況（**Initializing**、**Creating**、**Configuring**、**Starting**）を順に表示します。最終的に次のいずれかが表示されます。

- **Server Created Successfully**
- **Server Created with a Warning** -- サーバーは作成されましたが、初回起動に失敗したか、バックグラウンドでまだ実行中です（イメージのプル中など）。ダイアログは開いたまま理由を表示します。サーバーの詳細ページから起動または確認してください
- **Creation Failed** -- エラーが Servers ページに表示されます

### サーバー詳細ページ

いずれかのサーバーカードをクリックすると、サーバーの詳細管理画面が開きます。詳細ページには次の機能があります。

#### ヘッダーセクション {#header-section}

- 一覧に戻るための **All servers** ボタン
- サーバー名と、その横の **Switch server** ボタン。サーバーの一覧を表示し（稼働中のサーバーには緑のドットが付きます）、選択したサーバーを開きます
- 現在の状態（例: `Running`、`Exited`）、ヘルス（例: `Healthy`、`Unhealthy`、コンテナにヘルスチェックがない場合は `Unknown`）、サーバータイプ、Minecraft バージョンを示すチップと、リアルタイム接続の復旧中に表示される **Reconnecting** チップ
- ホスト名（コピーボタンと追加のホスト名の数付き）と稼働時間
- 停止中のサーバーでは **Start**、稼働中のサーバーでは **Stop** と **Restart**
- **Delete Server** を含む **⋮** メニュー。確認ダイアログではサーバー名の入力が必要で、削除は元に戻せません。稼働中のサーバーは停止されてから削除されます。ダイアログではワールドの扱いも確認されます。**Keep the world (move to worlds/)** がデフォルトで、サーバーのワールドを `worlds/` に移動します（すでに `worlds/` にあるワールドは割り当てが解除されるだけです）。**Delete the world inside the server too** を選択すると、サーバー内のワールドが削除されます。`worlds/` 内のワールドが削除されることはありません。削除に失敗した場合（例: `worlds/<name> already exists`）、何も削除されず、エラーがページに表示されます
- 削除ダイアログには任意の **Sudo Password** フィールドがあり、`/etc/avahi/hosts` からサーバーの `<name>.local` エントリーを削除するために使用されます。sudo にパスワードが不要なホストでは空のままにしてください。パスワードはこのリクエストでのみ使用され、ダイアログを閉じるとクリアされます。ホスト名エントリーや一部のファイルを削除できなかった場合、ダイアログは **Server deleted** に切り替わり、警告が表示されます。**Close** をクリックするとサーバー一覧に戻ります

#### ナビゲーションタブ

サーバー詳細ページは、それぞれアイコン付きの 10 個のタブで構成されています。**Players** タブにはオンラインプレイヤー数が、**Mods** タブには Mods タブの読み込み後にインストール済み Mod ファイルの数が表示されます。タブを直接開くには、URL に `?tab=<Tab>` を追加します（例: `/servers/survival?tab=Options`）。

| タブ | 説明 |
|-----|-------------|
| **Overview** | ライブログ出力と RCON コマンド入力を備えたサーバーコンソールに加え、設定、オンラインプレイヤー、接続情報 |
| **Players** | オンライン＋オフラインのプレイヤー名簿と管理操作、プレイヤーごとの詳細ビュー（v2.27.0+） |
| **World** | 割り当てられたワールドの情報、BlueMap Web マップ、鉱石・ブロックの統計、プレイヤーの位置 |
| **Activity** | このサーバーで実行されたすべての操作を示す、サーバー単位の監査履歴 |
| **Mods** | Mod 管理 -- Modrinth からの Mod の検索、インストール、削除 |
| **Files** | サーバーファイルの閲覧、編集、アップロード、ダウンロードができる本格的なファイルマネージャー |
| **Config History** | サーバー設定スナップショットのタイムライン。比較、復元、削除が可能 |
| **Backups** | このサーバーの Config Snapshots と World Backups |
| **Access** | ユーザー権限の管理 -- ユーザーごとのアクセスの付与、変更、取り消し |
| **Options** | ホスト名管理とゲーム設定を含むサーバー設定エディター |

#### リソース監視

タブの上には、リソース使用状況を示す 3 枚のカードが表示されます。

- **CPU usage** -- 現在の CPU 使用率（小数点以下 1 桁）。70% 以上で **High**、90% 以上で **Critical** と表示されます
- **Memory usage** -- 割り当てメモリに対する使用中の RAM（`used / allocated`、GB 単位）。割合と、同じ **High** / **Critical** の表示が付きます
- **World size** -- 現在のワールドが使用しているディスク容量とワールド名

リソース統計がない場合（サーバーの停止中など）、CPU とメモリのカードには `—` と "No data" が表示されます。

### Overview タブ

Overview タブは、サーバーの詳細ページを開いたときのデフォルト表示です。サーバーの監視と操作をリアルタイムで行うための司令塔として機能します。

![サーバー概要](../images/server-overview.png)

#### コンソール {#console}

Overview タブの中心となるのは **Console** パネルで、サーバーのライブログ出力とコマンドインターフェースに直接アクセスできます。

- **ライブログストリーム** -- コンソールにはサーバーのログメッセージがリアルタイムで表示されます。ワールドの読み込み、プレイヤーの接続、ゲーム状態の変化などのサーバーイベントがタイムスタンプ付きで記録されます。各ログ行にはタイムスタンプとログレベル（例: `INFO`）が含まれ、トラブルシューティングが容易です。行はイベントごとに色分けされます。エラーは赤、警告は黄色、プレイヤーの参加は緑、プレイヤーの退出は青、起動完了の "Done" 行は緑です。RCON の内部処理の行は除外され、ヘッダーにはログストリームの **Connected** / **Disconnected** インジケーターが表示されます。
- **コマンド入力** -- コンソール下部の `>` プロンプトの後にコマンド（例: `say Hello!`、`gamemode creative Player1`、`time set day`）を入力し、Enter キーを押すか **Send** をクリックすると、RCON 経由で実行されます。フィールドの下にあるチップ（`/list`、`/tps`、`/save-all`、`/say`、`/whitelist list`）をクリックすると、コマンドがフィールドに入力されます。コマンドに対する RCON の応答は表示されません。コンソールに表示されるのは、サーバーがログに書き込んだ内容のみです。サーバーが稼働していない場合や、ログストリームが接続中または再接続中の場合はフィールドが無効になり、その理由がフィールドの下に表示されます。リクエストが失敗した場合は、エラーがフィールドの下に表示されます。
- **ツールバー** -- パネルヘッダーには、**Jump to latest**（上にスクロールしたときに表示）、**Download logs**（コンソールが保持している行を `<server>-console.log` として保存）、**Clear console (screen only)**、**Expand console** があります。
- **自動スクロール** -- 最下部にいる間、コンソールは新しいログエントリーに追従します。上にスクロールすると古い行を読めます。**Jump to latest** で最新の位置に戻ります。
- **拡大コンソール** -- **Expand console** をクリックすると、全画面の **Console - `<server>`** ダイアログが開きます。ログレベルフィルター（**ALL**、**INFO**、**WARN**、**ERROR**）、**Auto-scroll** と **Hide RCON** のチェックボックス、ログのクリアボタン、切断時の **Reconnect** ボタン、**Quick** コマンドボタン（`say`、`give`、`tp`、`gamemode`）、および **Send** ボタン付きの **Enter command...** 入力欄があります。入力欄で上下の矢印キーを使うと、ダイアログで送信したコマンドを再利用できます。このダイアログでも RCON の応答は表示されません。

!!! tip "コンソールコマンド"
    コンソールは、Minecraft サーバーの標準コマンドをすべてサポートしています。コマンドの先頭に `/` を付ける必要はありません。コマンド名と引数をそのまま入力してください（例: `whitelist add Player1`）。

#### 設定

コンソールの下にある **Settings** パネルには、ヘッダーに表示されない情報が一覧表示されます。

| フィールド | 説明 |
|-------|-------------|
| **Container** | Docker コンテナ名（例: `mc-botagent`） |
| **Memory allocation** | 割り当てメモリ（例: `4G`） |
| **World** | サーバーが使用するワールド |

サーバー名、タイプ、Minecraft バージョン、ホスト名、稼働時間は [ヘッダー](#header-section) に表示されます。

#### プレイヤー

**Players** パネルには `online / max` 形式のプレイヤー数と、オンラインのプレイヤーごとに 1 行が表示され、プレイヤーのアバターと **OP**、**Whitelisted** バッジが付きます。行をクリックすると [プレイヤー詳細モーダル](#player-detail-modal) が開きます。誰もオンラインでない場合は "No players online" と表示されます。

#### 接続

**Connection** カードには、クライアントがサーバーに接続する方法が表示されます。

- **Addresses** -- サーバーのすべてのホスト名がポート `25565` とコピーボタン付きで表示され、種類別に **LAN**、**Tailscale / VPN**、**nip.io**、**External**（独自ドメイン）、**mDNS**（`.local`）のラベルが付きます。LAN アドレスが先頭に表示されます
- **External Address** -- このサーバーに割り当てられた playit.gg ドメイン（コピーボタン付き）、または `Not configured` が表示されます。この行は playit.gg が有効な場合に表示されます

コピーボタンは、別のマシンから通常の HTTP でコンソールを開いた場合にも動作し、コピーに失敗した場合はメッセージが表示されます。

### サーバーコンソールページ {#server-console-page}

Dashboard で実行中のサーバーの **Console** ボタンをクリックすると、そのサーバー専用のフルページコンソール `/servers/<name>/console` が開きます。ヘッダーには接続状態（**Connected**、**Connecting**、または **Disconnected (Retry N)**）、パンくずリスト（**Servers** › サーバー名 › **Console**）、およびサーバー詳細ページに戻るボタンが表示されます。コンソール自体は[拡張コンソール](#console)と同様に動作し、ログレベルフィルター、**Auto-scroll**、**Hide RCON**、**Quick** コマンドボタン、履歴付きのコマンド入力を備えています。コマンドに対する RCON の応答は表示されません。

### Players タブ

*v2.27.0 以降で利用できます。*

![Server Players](../images/server-players.png)

**Players** タブには、現在オンラインのプレイヤーだけでなく、サーバーが把握しているすべてのプレイヤーが一覧表示されます。次の 2 つのソースを組み合わせています。

- **オンラインプレイヤー** -- サーバーの実行中に RCON 経由でリアルタイムに取得します
- **既知のプレイヤー** -- サーバーのファイル（`usercache.json`、`playerdata/`、`ops.json`、`whitelist.json`、`banned-players.json`）から読み取ります

ファイルベースの部分は RCON を必要としないため、サーバーが **停止中** でも一覧が表示されます（その場合は全員が Offline として表示されます）。一覧は SSE によってリアルタイムに更新されます。ヘッダーの `online / max` カウンター横のドットは、ライブ接続が有効かどうかを示します。

各行には、プレイヤーのアバター（`mc-heads.net` から取得）、名前、およびバッジが表示されます。

| バッジ | 意味 |
|-------|---------|
| **Online** / **Offline** | 現在の接続状態 |
| **OP** | プレイヤーがサーバーオペレーターです |
| **Banned** | プレイヤーが BAN リストに登録されています |
| **Whitelisted** | プレイヤーがホワイトリストに登録されています |

オフラインのプレイヤーには **Last saved**（サーバーがプレイヤーデータを最後に書き込んだ日時）も表示されます。

#### プレイヤー操作

行の **⋮** メニューをクリックしてプレイヤーを管理します。プレイヤーの現在の状態に該当する操作のみが表示されます。

| 操作 | 表示条件 | 備考 |
|--------|------------|-------|
| **Details** | プレイヤーに UUID がある | プレイヤー詳細モーダルを開きます（後述） |
| **Kick** | プレイヤーがオンライン | 理由を任意で入力できる確認ダイアログが表示されます |
| **Ban** / **Unban** | BAN されていない / BAN されている | Ban では理由の入力を求められます（デフォルト: `Banned by administrator`） |
| **Make OP** / **Remove OP** | OP ではない / OP である | Make OP では権限レベル 4 が付与されます |
| **Add to Whitelist** / **Remove from Whitelist** | ホワイトリスト未登録 / 登録済み | |

!!! note "Players タブと Players ページの違い"
    Players タブでは、詳細ページから単一サーバーのプレイヤーを管理します。上部のナビゲーションバーから開く[プレイヤー管理](#player-management)ページでは、サーバーセレクター付きでホワイトリスト / OP / BAN リストを扱えます。

#### プレイヤー詳細モーダル {#player-detail-modal}

![Player Detail](../images/player-detail.png)

操作メニューで **Details** を選択すると、プレイヤー詳細モーダルが開きます。ヘッダーにはアバター、名前、UUID、および一覧と同じバッジが表示されます。本文は 3 つのセクションで構成されます。

**Statistics** -- サーバーが最後に保存した値です（ワールドフォルダー内の `stats/<uuid>.json` と `advancements/<uuid>.json` から取得）。

| 統計 | 説明 |
|------|-------------|
| Play Time | ゲーム内の合計プレイ時間（`Xh Ym`） |
| Deaths | 死亡回数 |
| Mob Kills / Player Kills | キル数 |
| Distance Traveled | 合計移動距離（m / km） |
| Blocks Mined | 採掘したブロックの合計 |
| Items Crafted | クラフトしたアイテムの合計 |
| Advancements | 達成済みの進捗 |

プレイヤーの統計ファイルがまだない場合は、"No statistics recorded yet." と表示されます。

**Position & Status** -- プレイヤーの `playerdata/<uuid>.dat` を解析した情報です。

- 座標（X / Y / Z）とディメンション
- 体力と満腹度（20 段階）、経験値レベル、ゲームモード
- インベントリの概要: 使用中のスロット数と最大 10 個のアイテムスタック

プレイヤーがオンラインでサーバーが実行中の場合、位置は RCON 経由でリアルタイムに読み取られ、**Live** バッジ付きの **Live position** として表示されます。プレイヤーがオンラインの間、モーダルは 5 秒ごとに更新されます。オフラインのプレイヤーには代わりに **Last saved position** が表示されます。

**Session History** -- サーバーログから収集した参加 / 退出の履歴です。

- **Visits**、**Total Playtime**、**Last Seen**
- 直近のセッション（最大 20 件、新しい順）と参加 → 退出時刻および滞在時間。継続中のセッションには **Online now** と表示されます

!!! warning "セッション履歴はコレクターの導入時点から記録されます"
    セッション履歴はワールドファイルからは読み取られません。mcctl-api は実行中の各サーバーの Docker ログ（`<player> joined/left the game`）を 30 秒ごとに解析し、イベントを `data/players.db`（SQLite、プラットフォームルート配下）に保存します。そのため、履歴は **mcctl-api v2.27.0 以降が初めてコレクターを実行した時点から** のみ存在します。サーバーに対する初回処理では、コレクターはそのコンテナのログを最大で **直近 24 時間分** までさかのぼって取り込みます。それより古いセッションは復元されません。以降はサーバーごとのカーソルから再開するため、欠落期間（たとえば mcctl-api が停止していた間）は、該当する行がコンテナのログに残っている場合にのみ補完されます。再作成されたコンテナのログは失われます。サーバーが停止していることが検出されると、その時点で未終了のセッションが終了扱いになります。

    データが収集されるまで、このセクションには "No sessions recorded yet (history is collected from server logs)." と表示されます。

### World タブ {#world-tab}

![Server World](../images/server-world.png)

**World** タブには、サーバーに割り当てられたワールドが表示されます。ワールドが割り当てられていない場合は "No world is assigned to this server." と表示されます。[Worlds](#worlds) ページでワールドカードをクリックすると、同じパネルが **World Details** として開きます。内容は次のとおりです。

- **Header** -- ワールド名と **Overworld**、**Nether**、**End** のチップ。ワールドにそのディメンションが含まれている場合、チップが塗りつぶし表示になります
- **Info cards** -- **Seed**、**Spawn**、**Game Mode**、**Difficulty**（該当する場合は "(Hardcore)" 付き）、**Day**、**Version**、**Size**、**Border**、**Regions**、**Weather**。Seed または Spawn のカードをクリックすると値をコピーできます
- **Map** -- BlueMap の Web マップ（後述）
- **Ore & Block Stats** -- ワールド全体のブロック統計（後述）
- **Players** -- 既知の各プレイヤーについて、`online` / `offline` チップ、名前、座標（クリックでコピー）、ディメンションを表示します。オンラインのプレイヤーはリアルタイムの位置、オフラインのプレイヤーは最後に保存された位置を使用し、誰もオンラインでない場合はその旨の通知が表示されます

#### Map

![World Map](../images/world-map.png)

**Render map** でワールドの BlueMap Web マップを生成し、**Re-render** で更新します。レンダリングはメモリ 2 GB に制限された Docker コンテナで実行され、初回のレンダリング時には BlueMap イメージもビルドされます。マップはボタンのすぐ下に埋め込まれ、レンダリング中は進行状況バーが表示されます。マップはデフォルトで **Overworld** を表示します（Nether と End もビューアーで選択できます）。v2.29.0 より前にレンダリングされたワールドは、**Re-render** を実行するとこの動作が反映されます。レンダリング後に **Show structures** を使うとマップ上に構造物が表示され、BlueMap の凡例で構造物の種類ごとに表示を切り替えられます。

#### Ore & Block Stats

![World Stats](../images/world-stats.png)

**Analyze** はワールドのすべてのチャンクをスキャンして結果をキャッシュし（大きなワールドでは数分かかる場合があります。進行状況が表示されます）、**Re-analyze** で結果を更新します。パネルにはワールドを最後に分析した日時が表示され、その下に次の内容が続きます。

- **KPI カード**: 総ブロック数、ブロックの種類数、スキャンしたリージョン数、分析時間、ディメンション
- **Ores**: 凡例（数と割合）付きのドーナツチャート、希少鉱石（金、ダイヤモンド、エメラルド、古代の残骸）のハイライトチップ、および **Merge stone/deepslate variants** トグル
- **Top blocks**: カテゴリ別（Stone、Earth、Wood、Fluid、Nether、Other）の積み上げ棒グラフと、**Show all** で展開できる上位 5 件のリスト

### Activity タブ {#activity-tab}

![Server Activity](../images/server-activity.png)

**Activity** タブには、このサーバーの監査履歴が [Audit Log](#audit-log) ページと同じ表で表示されます（Target 列はありません）。

- **Action** ドロップダウン（**All Actions** または特定のサーバー操作）とステータストグル（**ALL**、**SUCCESS**、**FAILURE**）
- 1 ページあたりの表示行数（25 または 50）
- このサーバーで絞り込んだ状態の Audit Log ページを開く **View Full History** リンク

### Mods タブ

Mods タブは、Mod 対応プラットフォーム（FORGE、NEOFORGE、FABRIC）で動作するサーバー向けの総合的な Mod 管理画面です。このタブでは、ファイルを手動で管理することなく、[Modrinth](https://modrinth.com/) リポジトリから直接 Mod を検索、インストール、削除できます。

![Server Mods](../images/server-mods.png)

!!! note "Mod サーバー専用"
    Mods タブは主に Mod 対応のサーバータイプ（FORGE、NEOFORGE、FABRIC）で役立ちます。タブはすべてのサーバーで表示されますが、Mod のインストールには対応するサーバープラットフォームが必要です。

#### Installed Mods

**Installed Mods** カードには、追加した Mod が提供元（例: `Modrinth`）ごとにまとめて表示されます。各項目には次の情報が表示されます。

- **Mod アイコン** -- Modrinth から取得した Mod のサムネイル画像
- **Mod 名** -- Mod の表示名（例: `Create`）
- **説明** -- Mod の機能の簡単な概要（例: "Aesthetic Technology that empowers the Player"）
- **ダウンロード数** -- Modrinth での総ダウンロード数（例: `12.6M`）。Mod の人気の目安になります
- **作者** -- Mod 作成者のユーザー名（例: `simibubi`）
- **View on Modrinth** ボタン（外部リンクアイコン） -- Modrinth の Mod ページを新しいタブで開き、詳細情報、変更履歴、ドキュメントを確認できます
- **Remove** ボタン（赤いゴミ箱アイコン） -- 確認なしで、サーバーの Mod リストから Mod を即座に削除します

Mod が追加されていない場合、カードには "No mods installed" と表示されます。

#### 新しい Mod の追加

Installed Mods カード右上の **+ Add Mods** ボタンをクリックすると、**Search Mods** ダイアログが開きます。

1. **Search Modrinth...** に Mod 名またはキーワードを入力します。入力に応じて結果が表示されます
2. 各結果のアイコン、タイトル、説明、ダウンロード数、作者を確認します
3. **Add** をクリックして Mod を追加します。すでにサーバーにある Mod には **Installed** と表示されます

#### Installed Jar Files

Modpack から作成したサーバーでは、**Installed Jar Files (from modpack)** カードに mods ディレクトリ内のすべての `.jar` が一覧表示されます。行の **Included** / **Excluded** スイッチを使うと、次回のインストールから Mod を除外できます。専用サーバーをクラッシュさせるクライアント専用 Mod の除外に便利です。Modpack を初めてインストールする前は、カードに "No jar files found in the mods directory." と表示されます。

!!! warning "サーバーの再起動が必要です"
    Mod の追加・削除や除外リストの変更を行った後は、変更を反映するためにサーバーを再起動する必要があります。変更が行われると、タブに "Restart the server to apply mod changes." という通知が表示されます。

### Files タブ

Files タブは、サーバーのファイルシステムを操作できる高機能なファイルマネージャーです。

![Server Files](../images/server-files.png)

#### ファイルブラウザー

ファイルブラウザーは、サーバーのデータディレクトリの内容を一般的なリスト形式で表示します。

- 上部の **パンくずナビゲーション** には現在のパス（例: `root /`）が表示され、クリックして親ディレクトリに移動できます
- **Search files...** ボックスで、現在のディレクトリ内のファイルを名前で絞り込めます
- 各ファイルには、ファイル名、サイズ、最終更新日時が表示されます
- **フォルダー** が先に表示され、その後にファイルが続きます

#### ファイル操作

ツールバーでは次の操作を行えます。

| アクション | 説明 |
|--------|-------------|
| **Upload** | ドラッグ＆ドロップ対応のダイアログから、現在のディレクトリにファイルをアップロードします |
| **New Folder** | 現在のパスに新しいディレクトリを作成します |
| **Refresh** | ファイル一覧を再読み込みします |

各行の末尾にある **⋮** メニューでは、次の操作を行えます。

- **Open** -- フォルダーを開きます（フォルダーのみ）
- **Edit** -- 編集可能なファイルをエディターで開きます（テキストファイルのみ）
- **Download** -- ファイルをローカルマシンにダウンロードします（ファイルのみ）
- **Rename** -- ファイルまたはフォルダーの名前を変更します
- **Delete** -- 確認ダイアログの後、ファイルまたはフォルダーを削除します。重要なファイルの場合は、確認のためファイル名を入力する必要があります

#### スマートファイルエディター

ファイルマネージャーには、ファイルの種類に応じて切り替わるインテリジェントなエディターが含まれています。

- **server.properties** -- **Form** ビュー（カテゴリ分けされ検索可能なフィールド）と **Raw** ビュー（プレーンテキスト）を備えた専用エディターで開きます
- **プレイヤーデータファイル**（whitelist.json、ops.json、banned-players.json） -- ユーザー名検索のための Mojang API 連携を備えた専用のプレイヤーエディターで開きます
- **テキストファイル**（.txt、.md、.json、.yml、.yaml、.properties、.cfg、.conf、.ini、.toml、.xml、.csv、.log、.sh、.bat） -- 構文を認識するコードエディターで開きます
- **その他のファイル** -- ダウンロードのみ可能です

!!! warning "server.properties の編集"
    `server.properties` エディターは、実行中のサーバーのファイルを直接変更します。これらの編集内容は、サーバーコンテナを再作成すると失われます。設定を永続化するには [Options タブ](#options-tab)を使用してください。

### Config History タブ {#config-history-tab}

![Config History](../images/server-config-history.png)

**Config History** タブでは、このサーバーの設定スナップショットをタイムラインとして保持します。スナップショットにはサーバーの設定ファイル（`server.properties`、`config.env` など）が保存されるため、バージョンを比較したりロールバックしたりできます。同じスナップショットは [Backups](#backups) ページでも利用できます。

- **Create Snapshot** -- 現在の設定を保存します。"Before modpack update" のような説明を任意で追加できます
- **Timeline** -- スナップショットは新しい順に、日付ごとにまとめて表示されます。各項目には時刻、スケジュールで作成された場合は **Scheduled** チップ、説明（ない場合は "No description"）、ファイル数が表示されます
- **View diff** -- スナップショットを 1 つ前のものと比較します
- **Restore** -- 設定をそのスナップショットの状態にロールバックします
- **Delete** -- ゴミ箱ボタンをクリックし、3 秒以内に **Confirm** をクリックします
- **Compare** -- スナップショットが 2 つ以上ある場合に表示されます。比較モードで任意の 2 つのスナップショットを選択し、**View Diff** をクリックします
- **Load More** -- 一覧が長い場合に、古いスナップショットを読み込みます

**Config Diff** ダイアログには **Snapshot A** と **Snapshot B** の比較が表示され、左側のファイルツリー、**Unified** / **Split** 表示の切り替え、変更・追加・削除されたファイルの概要を確認できます。このタブでは **Restore to Snapshot A** も利用できます。

**Restore Configuration** ダイアログには適用される変更が一覧表示され、**Create safety snapshot before restoring (recommended)** はデフォルトでオンになっています。サーバーが実行中の場合は、変更を反映するために再起動が必要になる可能性がある旨の警告が表示されます。

### Backups タブ

![Server Backups](../images/server-backups.png)

サーバーの **Backups** タブには 2 つのサブタブがあります。

- **Config Snapshots**（デフォルト） -- このサーバーのスナップショット概要カード（最新のスナップショット、ファイル数、スナップショット総数、スケジュールの状態）と、**View History**、**Create Snapshot**、**View Diff** ボタンが表示されます。**Manage Schedules** をクリックすると、[Config Snapshots](#config-snapshots) で説明しているスケジュールパネルが開きます
- **World Backups** -- プラットフォーム全体のワールドバックアップ画面です。[Backups](#backups) ページとまったく同じく、**Push Backup**、バックアップの状態、バックアップスケジュール、バックアップ履歴が表示されます

### Access タブ {#access-tab}

![Server Access](../images/server-access.png)

**Access** タブでは、このサーバーを操作できるユーザーを管理します。各行には、ユーザーのアバター、名前、メールアドレス、権限バッジが表示されます。

| 権限 | 意味（付与ダイアログでの説明） |
|------------|--------------------------------------------|
| **Viewer** | サーバーの状態とログを閲覧できます |
| **Operator** | サーバーの起動、停止、設定ができます |
| **Owner** | 他のユーザーの管理を含むすべての操作ができます |

- **Add User** をクリックすると **Add User Access** ダイアログが開きます。名前またはメールアドレスで検索し（2 文字以上入力）、**Permission Level** を選択して **Add User** をクリックします
- 行の **⋮** メニューには、**Change to Owner**、**Change to Operator**、**Change to Viewer**、**Remove Access** があります。サーバーの最後の Owner は降格または削除できません
- アクセスを管理できるのは、プラットフォーム管理者とサーバーの Owner のみです。プラットフォーム管理者はすべてのサーバーを表示できますが、その他のユーザーには権限を付与されたサーバーのみが表示されます

### Options タブ {#options-tab}

Options タブは、サーバーの包括的な設定エディターです。

![Server Options](../images/server-options.png)

#### Hostnames / Domains

Options タブの上部にある **Hostnames / Domains** カードには、このサーバーへの接続をルーティングするために設定されたすべてのホスト名が表示されます。

- **System Hostnames (read-only)** -- 自動生成されたホスト名（例: `botagent.local`、`botagent.192.168.xx.xx.nip.io`）
- **Custom Domains** -- ユーザーが定義したカスタムドメイン名で、それぞれに削除ボタンがあります。サーバーに playit.gg ドメインがある場合は、**playit** チップ付きでここに表示されます。これを削除するとサーバーの playit.gg ドメインが解除され、同じ保存操作でちょうど 1 つの新しいドメインに置き換えると、そのドメインが playit.gg ドメインになります
- **+ Add Domain** ボタンで、カスタムホスト名を追加入力できます。`.local` または `.nip.io` で終わるドメインはシステムホスト名用に予約されています
- **Save Hostnames** ボタンで一覧を保存します。ホスト名の変更は、サーバーコンテナが再作成された後にのみ反映されます。保存直後に表示される警告内の **Apply now** をクリックする（実行中のサーバーは再起動され、プレイヤーは切断されます。停止中のサーバーは再作成のみ行われ、停止したままです）か、サーバーを停止してから再度起動してください（**Restart** では反映されません）。このボタンは保存直後の同じセッション内でのみ表示されます。以前に保存したホスト名を反映するには、停止と起動が必要です

#### 設定セクション

ホスト名の下には、設定がカードごとにまとめて表示されます。各カードでは主要なフィールドが先に表示され、カード下部の **Show Advanced Settings (N)** トグルで追加のフィールドを表示できます。

| セクション | 主要なフィールド |
|---------|------------------|
| **Gameplay** | Difficulty（Peaceful、Easy、Normal、Hard）、Game Mode（Survival、Creative、Adventure、Spectator）、Max Players、Enable PvP |
| **World** | MOTD（Message of the Day）、World Name、Level Type（Default、Flat、Large Biomes、Amplified、Buffet）、World Seed |
| **Security** | Online Mode（Mojang 認証）、Enable Whitelist |
| **Performance & JVM** | Memory、Aikar's Flags、View Distance |
| **Auto-pause / Auto-stop** | Enable Auto-pause、Pause Timeout |
| **System** | Timezone、Resource Pack URL、Enable RCON、PROXY protocol (real player IPs) |
| **Remote Access** | Enable WebSocket Console、Enable SSH Console |
| **Configuration Repositories** | `server.properties` および Paper、Pufferfish、Purpur の設定用の Git リポジトリ URL（起動時に適用） |

高度なフィールドには、たとえば Gameplay の Hardcore、Allow Flight、Spawn Protection、Performance & JVM の Simulation Distance、Initial Heap、Max Heap、JVM -XX Options、Auto-pause / Auto-stop の Enable Auto-stop、System の RCON Password、RCON Port、UID、GID などがあります。

**PROXY protocol (real player IPs)** を有効にすると、mc-router が各プレイヤーの実際のアドレスをこのサーバーに渡すため、IP BAN やログで実際のアドレスを確認できます（[PROXY protocol](../advanced/networking.md#real-player-ip-addresses-proxy-protocol) を参照）。この項目はすべてのサーバーで表示されますが、有効にできるのは Paper、Purpur、Folia のみで、mc-router 1.56.0 以降が必要です。変更はコンテナの再作成時に反映されます。停止中のサーバーは保存時に再作成され、実行中のサーバーの場合は `mcctl stop <name> && mcctl start <name>` を実行するよう画面に案内が表示されます（再起動では反映されず、この変更では **Save & Restart** はスキップされます）。

Game Mode は、サーバーイメージが読み取る変数 `MODE` として保存されます。以前のバージョンで作成されたサーバーでは、イメージが無視する `GAMEMODE` が使われています。フィールドにはその値が表示され、設定を保存すると `MODE` に移行されるため、次回の起動からゲームモードが適用されます。

#### 保存と再起動

設定を変更すると、次のように動作します。

1. ページ下部に **固定アクションバー** が表示され、"N unsaved changes"（必要に応じて、再起動が必要なフィールド）が示されます
2. **Save Changes (N)** をクリックして変更を適用します
3. サーバーが実行中で、変更した設定に再起動が必要なもの（例: メモリ、オンラインモード、ワールド設定）が含まれる場合は、**Save Only**、**Save & Restart**、**Cancel** を備えた **Restart Required** ダイアログが表示されます
4. 未保存の変更を破棄するには **Discard** をクリックします

!!! warning "再起動が必要です"
    一部の設定（メモリ割り当て、オンラインモード、ワールドシードなど）は、反映するためにサーバーの再起動が必要です。変更後に再起動が必要な設定は、UI 上で明確に示されます。

#### Danger Zone

オプションタブの下部にある **Danger Zone** カードには **Reset World** があり、現在のワールドを完全に削除して新しいワールドを生成します。サーバーの実行中はボタンが無効になり（"Stop the server first"）、確認ダイアログでは `RESET` と入力する必要があります。この操作は元に戻せません。

---

## プレイヤー管理 {#player-management}

Players ページでは、すべてのサーバーのプレイヤーを包括的に管理できます。

![プレイヤー管理](../images/players.png)

### サーバーセレクター

ページ上部の **Server** ドロップダウンで、管理するサーバーを選択します。選択したサーバーによって、下の **Whitelist**、**Operators**、**Ban List** タブに表示されるデータが決まります。その上にある 2 枚のカードには、利用可能なサーバー数と実行中のサーバー数が表示されます。

### タブ

プレイヤー管理ページは 4 つのタブで構成されています。

#### オンラインプレイヤー

現在接続中のプレイヤーをサーバーごとに一覧表示し、**Kick** 操作（理由は任意）を行えます。このタブはすべてのサーバーを対象とし、Server ドロップダウンには依存しません。一覧を再読み込みするには更新ボタンを使用します。

#### ホワイトリスト

サーバーへの参加を許可するプレイヤーを管理します。

- **Whitelist トグル** -- ホワイトリストを有効または無効にします（ON/OFF スイッチで表示）
- **プレイヤー入力欄** -- ホワイトリストに追加する Minecraft ユーザー名を入力します
- **Add ボタン** -- プレイヤーを 1 人追加します
- **Bulk ボタン** -- 複数行入力（`player1, player2, player3`）に切り替え、**Add All** で複数のプレイヤーを一度に追加します
- **プレイヤー一覧** -- ホワイトリストに登録されたすべてのプレイヤーを Minecraft のアバターと削除ボタン付きで表示します。一覧が 5 人以上になると検索ボックスが表示されます

!!! info "オフラインサーバーのデータ"
    サーバーがオフラインの場合、Players ページはサーバーのファイル（whitelist.json、ops.json、banned-players.json）から直接データを読み込みます。情報バナーには次のように表示されます: "Server is offline. Showing data from whitelist.json. Changes will apply on next server start."

#### オペレーター

オペレーター（管理者）権限を持つプレイヤーを管理します。

- 権限レベル（1-4）を設定してプレイヤーをオペレーターに追加できます
- **Level 1**: スポーン保護を無視できます
- **Level 2**: /clear、/gamemode などを使用できます
- **Level 3**: /ban、/kick、/op などを使用できます
- **Level 4**: /stop を使用でき、すべての権限を持ちます

右側の情報パネルで、各 OP レベルについて詳しく説明しています。

#### BAN リスト

BAN されたプレイヤーを管理します。

- ユーザー名でプレイヤーを BAN します（理由は任意）
- 現在 BAN されているすべてのプレイヤーを表示します
- ワンクリックでプレイヤーの BAN を解除（Pardon）します
- 情報パネルで BAN の仕組みを説明しています

---

## ワールド {#worlds}

Worlds ページでは、プラットフォームに保存されているすべての Minecraft ワールドを管理できます。

![ワールド](../images/worlds.png)

### ワールド一覧

ページヘッダーには **+ Create World** ボタンと、**Total worlds**、**Assigned worlds**、**Free worlds** の 3 枚のカードが表示されます。ワールドはグリッドレイアウトのカードとして表示されます。各ワールドカードには次の内容が表示されます。

- **ワールド名**（例: `Wild-Deity`、`botagent`、`factory`）
- **ステータスバッジ** -- 未割り当てのワールドには `Available`（緑）、現在サーバーに割り当てられているワールドには `Assigned` が表示されます。古いインストールで複数のサーバーが同じワールドを使用している場合は、赤い **Assigned to N servers** チップが表示されます
- **サイズ** -- ワールドが使用しているディスク容量（例: `610.2MB`、`20.5MB`）。ワールドに複数のディメンションがある場合は、**Overworld** / **Nether** / **End** のチップも表示されます
- **サーバー** -- そのワールドを使用しているサーバー、または "No servers"。割り当て済みのワールドには、割り当て先のサーバーも表示されます
- **日付** -- ワールドが最後に更新された日時
- **操作ボタン**:
    - **Assign**（リンクアイコン） -- 利用可能なワールドをサーバーに割り当てます
    - **Release**（リンク解除アイコン） -- そのワールドを使用しているサーバーを、サーバー独自のデフォルトワールドに戻します（ワールドは `worlds/` に保持されます）
    - **Delete**（赤いゴミ箱アイコン） -- ワールドを削除します

カードの本体をクリックすると **World Details** が開き、サーバーの [World タブ](#world-tab) と同じパネル（情報カード、マップ、鉱石とブロックの統計、プレイヤーの位置）が表示されます。

### フィルターと検索

一覧の上部:

- **ALL** -- すべてのワールドを表示します
- **AVAILABLE** -- 利用可能な（未割り当ての）ワールドのみを表示します
- **ASSIGNED** -- 現在サーバーに割り当てられているワールドのみを表示します

**Search worlds...** ボックスで、ワールドを名前で絞り込めます。

### 割り当てに関する警告

古いインストールで 2 つのサーバーが同じワールドを使用している場合や、サーバーの `config.env` を読み込めない場合は、ページ上部の警告に各問題が一覧表示されます。自動では修正されないため、1 つを除くすべてのサーバーに別のワールドを割り当ててください。サーバーの `config.env` が修正されるまで、ワールドの割り当て、解除、削除は拒否されます。

### 新しいワールドの作成

![Create World ダイアログ](../images/world-create-dialog.png)

ページヘッダーの **+ Create World** をクリックすると、**Create New World** ダイアログが開きます。

1. **World Name** を入力します（英字、数字、ハイフン、アンダースコアが使用可能）
2. 必要に応じて **Seed** を指定します（空欄の場合はランダムなシードになります）
3. **Create** をクリックします

既存のワールドを取り込む場合は、`.zip` ファイルを **Upload world .zip (optional)** 領域にドロップします（またはクリックしてファイルを選択します）。**Seed** フィールドが非表示になり、ボタンが **Import** に変わります。**Server type** ドロップダウンは結果に影響せず、ワールドの zip 化方法に関する画面上のガイダンスが変わるだけです。

- VANILLA、FORGE、NEOFORGE、FABRIC、QUILT -- ワールドフォルダーを zip 化します（`level.dat` を含んでいる必要があり、ネザーとエンドはその中にあります）。一部の Modpack ではこれらを `<world-name>_nether` と `<world-name>_the_end` として保存しているため、その場合は 3 つのフォルダーをまとめて zip 化してください
- PAPER、SPIGOT、BUKKIT -- `<world-name>`、`<world-name>_nether`、`<world-name>_the_end` をまとめて zip 化します。いずれかが欠けると、そのディメンションは失われます

### ワールドをサーバーに割り当てる

利用可能なワールドカードの **Assign**（リンク）アイコンをクリックすると、**Assign World** ダイアログが開きます。**Select Server** でサーバーを選択します。停止中のサーバーは **Available Servers** の下に表示されます。実行中のサーバーは **Running Servers (stop them first)** の下に表示され、選択できません。**Assign** をクリックすると、サーバーの `LEVEL` がそのワールドに設定され、カードは `Assigned` になります。

1 つのワールドを使用できるのは 1 つのサーバーのみで、サーバーは停止している必要があります。サーバーを独自のデフォルトワールドに戻すには、割り当て済みワールドのカードにある **Release** アイコンをクリックします。この操作でもサーバーを停止しておく必要があります。

### ワールドの削除

ワールドカードの **赤いゴミ箱アイコン** をクリックします。**Delete World** ダイアログが表示され、誤削除を防ぐためにワールド名を正確に入力する必要があります。この操作は元に戻せません。サーバーが使用中のワールドは削除できないため、先にそのサーバーへ別のワールドを割り当ててください。

!!! warning "データ損失"
    ワールドを削除すると、地形、プレイヤーの建築物、エンティティを含むすべてのワールドデータが完全に削除されます。ワールドを削除する前に、必ずバックアップを作成してください。

---

## バックアップ {#backups}

Backups ページでは、ワールドのバックアップ、自動バックアップスケジュール、サーバー設定のスナップショットを管理します。ヘッダーのチップには、バックアップが `Configured` かどうかが表示されます。

![バックアップ](../images/backup.png)

このページには **World Backups**（デフォルト）と **Config Snapshots** の 2 つのタブがあります。選択したタブは URL（`/backups?tab=config-snapshots`）に保持されます。

### ワールドバックアップ

#### バックアップステータス

**Backup Status** カードには、現在のバックアップ設定が表示されます。

- **Status** -- バックアップシステムが `Configured`（緑のチェックマーク）か `Not Configured` かを示します。未設定の場合、カードに `BACKUP_GITHUB_REPO` と `BACKUP_GITHUB_TOKEN` を設定するよう表示されます
- **Repository** -- バックアップの保存先として設定された Git リポジトリ（例: `smallmiro/minecraft-worlds-backup`）
- **Last Backup** -- 最後にバックアップが実行された日時（例: "5 minutes ago"）、または "No backups yet"

#### バックアップのプッシュ

ページヘッダーの **Push Backup** ボタンを押すと、すべてのワールドを設定済みの Git リポジトリへ即座に手動バックアップします。ダイアログで任意の **Commit Message**（`Backup <date>` が初期入力済み）を入力し、**Push** をクリックします。

前回のバックアップに含まれていたワールドが存在しなくなっている場合、誤って削除したワールドがバックアップから消えないよう、プッシュは中止されます。意図的に削除した場合は、**Push** をクリックする前に **Remove worlds I deleted on purpose from the backup** にチェックを入れてください（`mcctl backup push --allow-missing` と同じです）。

#### バックアップスケジュール

**Backup Schedules** カードでは、cron ベースの自動バックアップスケジュールを管理します。

- 各スケジュールには、**名前**、わかりやすい実行頻度（例: "Every hour"）、cron 式が表示されます
- 前回実行結果のチップ（**OK** または **Failed**） -- カーソルを合わせると日時とメッセージが表示されます
- **Retention** バッジ -- バックアップの保持ポリシー（最大数または最大保存期間）が設定されているかどうかを示します
- **トグルスイッチ** -- 個々のスケジュールを有効または無効にします
- **編集ボタン**（鉛筆アイコン） -- スケジュールを変更します
- **削除ボタン**（ゴミ箱アイコン） -- スケジュールを削除します
- **+ Add Schedule** ボタンで、新しい自動バックアップスケジュールを作成します（名前、頻度のプリセットまたはカスタム cron 式、最大バックアップ数、最大保存日数）

#### バックアップ履歴

**Backup History** カード（バックアップシステムが設定済みの場合に表示）には、過去のバックアップがコミットハッシュ、日付、メッセージ、作成者とともに一覧表示されます。行の復元ボタンをクリックすると **Restore Backup** が開き、選択したバックアップからすべてのワールドが復元され、現在のワールドデータが上書きされることが警告されます。先にすべてのサーバーを停止してください。いずれかのサーバーが実行中の場合、復元は拒否されます（"Stop all servers before restoring"）。

### 設定スナップショット {#config-snapshots}

**Config Snapshots** タブでは、すべてのサーバーの設定スナップショットをまとめて管理します。サーバーごとに 1 枚のカードが表示され、次の内容が含まれます。

- 最新のスナップショット（"Latest: 2h ago"）、そのファイル数、スナップショットの総数（または "No snapshots yet"）
- スケジュールのチップ: **Schedule: Active**、**Schedule: Paused**、または **No schedule**
- **View History**（スナップショットが 2 つ以上必要）、**Create Snapshot**、**View Diff**（サーバーにスナップショットが 2 つ以上ある場合に表示され、最新の 2 つを比較します）

ヘッダーには 2 つのボタンがあります。

- **Create Snapshot** -- **Create Config Snapshot** を開きます。**Server** を選択し、必要に応じて説明（例: "Before modpack update"）を追加して、**Create Snapshot** をクリックします
- **Manage Schedules** -- **Config Snapshot Schedules** パネルを開きます。**Add Schedule** をクリックし、**Server**、**Schedule Name**、**Cron Preset**（Every hour、Every 6 hours、Daily at midnight、Daily at 3 AM、Weekly、Custom）または **Cron Expression**、**Retention Count**（サーバーごとに保持するスケジュールスナップショットの最大数）を入力します。既存のスケジュールは、スイッチで有効化・無効化したり、編集・削除したりできます

単一サーバーのスナップショットのタイムラインで比較、復元、削除を行うには、そのサーバーの [Config History タブ](#config-history-tab) を使用します。

---

## 監査ログ {#audit-log}

**Audit** ページ（`/audit-logs`）には、mcctl-api と CLI によって記録された管理操作が一覧表示されます。**Live** / **Disconnected** インジケーターと "new logs available" バナー、4 枚のサマリーカード、フィルター、展開可能な行と詳細ドロワーを備えたテーブル、CSV / JSON エクスポート（最大 5,000 行）があります。

![監査ログ](../images/audit-log.png)

**Actor** 列では、Web コンソールで行った操作は `console`（`api:console` として記録）と表示されます。サインイン中のユーザー名が記録されるのは、Platform Settings の変更とファイル操作のみです。CLI コマンドは `local` と表示されます。

フィルター、テーブル、詳細ドロワー、エクスポートについては、[監査ログ Web コンソールガイド](audit-log-ui.md) を参照してください。

---

## ルーティング

Routing ページでは、プレイヤーが mc-router を経由してサーバーに到達する仕組みを確認できます。ヘッダーには、ルーターのコンテナーのステータスと、ルーティングされているサーバー数およびホスト名の数（例: "3 servers · 8 hostnames"）が表示されます。管理者には **Restart mc-router** ボタンも表示されます（[mc-router の再起動](#restarting-mc-router) を参照）。

![ルーティング](../images/routing.png)

### ルーティングテーブル

**Routing Table** パネルには、サーバーごとに 1 行が表示されます。折りたたまれた行には次の内容が表示されます。

- サーバー名と、そのタイプおよび Minecraft バージョン
- タイプバッジとコピーボタン付きのプライマリアドレス、およびサーバーのその他のホスト名を示す `+N`。プライマリアドレスは、nip.io、mDNS、WAN、Custom の順で最初にルーティングされているホスト名です
- ステータス（例: **Running**、**Sleeping · wakes on connect**）と、mc-router がサーバーの一部のホスト名を認識していない場合の **N not routed** 警告
- 停止中のサーバー向けの **Wake**（または **Start**）、**Edit hostnames**（サーバーの [Options タブ](#options-tab) を開きます）、**Open server**

行（またはその矢印）をクリックすると、そのサーバーのすべてのホスト名が、コピーボタン、タイプ、必要に応じて **Not routed** 警告とともに一覧表示されます。複数のサーバーを同時に開くことができ、**Expand all** / **Collapse all** ですべてのサーバーを開閉できます。検索ボックスはサーバー名とホスト名に一致します。ホスト名が一致した場合は、そのサーバーが開き、一致したホスト名が強調表示されます。

### ルーティングフロー

**Routing Flow** 図には現在のルートが描画されます。ホスト名のタイプとその数（mDNS、nip.io、WAN、Custom）、次にステータスとポートを示す mc-router、さらにステータス付きで最大 8 つのサーバーが表示されます（`+N more` は残りのサーバーを表します）。

### ライブルーターログ

**Live Router Log** パネルは mc-router のログを追跡表示します。各行には、時刻、種類（**CONNECT**、**WAKE**、**ERROR**、**INFO**）、接続と起動の場合はホスト名と接続先サーバー（その他の行ではログテキスト）、ログ行にプレイヤー名が含まれる場合はプレイヤー名が表示されます。パネルは直近 500 行を保持し、**Auto-scroll** スイッチと **Clear** ボタンを備え、ストリームの状態（**Connecting**、**Live**、**Disconnected**、**Ended**）を表示します。

### mc-router ゲートウェイ

**mc-router Gateway** カードには、ルーターコンテナーのステータスとヘルス、リッスンしている **Port**、**Active routes**（サーバーが実行中のルート数を `x / y` 形式で表示）、**Container** 名、**Mode**（例: `Auto Discovery`）、**Uptime**、**Image** が表示されます。ルーターの自動スケール設定を読み取れる場合は、**Auto-scale up**、**Auto-scale down**、**Idle time** と、スリープ中のサーバーがサーバーリストに表示する **Asleep MOTD** のプレビューも表示されます。

### ホスト名リゾルバー

**Hostname Resolver** カードには、nip.io ホスト名に使用されるホスト IP（プライマリには **Primary** の印）、コピーボタン付きの nip.io アドレスの例、**mDNS (Avahi)** のステータスが表示されます。ローカルネットワークで `.local` ホスト名を名前解決するには、Avahi が実行されている必要があります。[Tailscale のセットアップ](#remote-access-tailscale)が完了すると、**Tailscale** ブロックに、サイドカーが `running` か `stopped` か、tailnet の IPv4、コピーボタン付きの HTTPS コンソール URL が表示されます。

### mc-router の再起動 {#restarting-mc-router}

ページヘッダーの **Restart mc-router** は管理者にのみ表示されます。最初に確認が求められます。mc-router 経由で接続しているプレイヤーは切断され、ルーターが復帰するまで新規接続は失敗しますが、実行中のサーバーは停止しません。ルーターコンテナーが存在しない場合、ボタンは無効になります。

### 外部アクセス（playit.gg）

**External Access (playit.gg)** カードでは、ポートフォワーディングなしでサーバーをインターネットからアクセス可能にするための playit.gg トンネル設定を管理します。

- playit エージェントを管理する **Start Agent** / **Stop Agent** ボタンと、playit.gg のトンネルページへの **View Dashboard** リンク
- **Agent Status** -- Running または Stopped と、エージェントの稼働時間
- **Server Domains** テーブル -- 外部ドメインが設定されているサーバー（例: `possible-tracks.gl.joinmc.link`）を、それぞれコピーボタン付きで表示します
- 外部ドメインが設定されていないサーバーの一覧

playit.gg が未設定の場合、カードには "Not configured" と表示されます。有効にするには、`PLAYIT_SECRET_KEY` を設定してください（例: `mcctl playit setup` を使用）。


---

## ナビゲーション

上部のナビゲーションバーはすべてのページで共通で、次の項目があります。

![ユーザーメニュー](../images/navigation-user-menu.png)

| 項目 | 説明 |
|------|-------------|
| **Minecraft Console** ロゴ | クリックすると Dashboard に戻ります |
| **Dashboard** | インフラの概要 |
| **Servers** | サーバー管理 |
| **Worlds** | ワールド管理 |
| **Players** | プレイヤー管理 |
| **Audit** | アクティビティの監査ログ |
| **Backups** | バックアップ管理 |
| **Routing** | ネットワークルーティングの設定 |
| **ユーザーアバター**（右上） | ユーザーメニューを開きます |

現在表示中のページは、ナビゲーションバーで強調表示されます。

ユーザーメニューには、名前とメールアドレス（管理者の場合は **Admin** チップ付き）が表示され、次の項目があります。

| メニュー項目 | 説明 |
|-----------|-------------|
| **Users** | [ユーザー管理](#user-management-admin) -- 管理者のみ |
| **Settings** | [アカウント設定](#account-settings) |
| **Logout** | セッションを終了し、サインインページに戻ります |

コンソールは常にダークテーマを使用し、テーマの切り替えはありません。

---

## アカウント設定 {#account-settings}

![アカウント設定](../images/settings.png)

自分のアカウントを管理するには、ユーザーメニューから **Settings** を開きます。このページには 3 枚のカードがあります。

- **Profile** -- **Name** を編集して **Save Changes** をクリックします。**Email** は読み取り専用（"Email cannot be changed"）で、**Role**（Admin または User）は参考として表示されます
- **Account Information** -- **Account ID**、**Created** 日時、**Last Updated** 日時
- **Change Password** -- **Current Password**、**New Password**（8 文字以上で、現在のパスワードと異なるもの）、**Confirm New Password** を入力し、**Change Password** をクリックします。サインイン中の他のセッションはサインアウトされません

---

## プラットフォーム設定（管理者） {#platform-settings-admin}

管理者には、**Settings** ページのアカウントカードの上に **Platform Settings** セクションが追加で表示されます。ここではプラットフォームの `.env` ファイルを編集します。管理者以外のユーザーには自分のアカウントカードのみが表示され、プラットフォーム設定の閲覧や変更はできません。この制限は UI とは別に API でも適用されます。

![Platform Settings](../images/platform-settings.png)

- **Bento カード** -- 設定は Network & Routing、Server Runtime、RCON、Backup、External Access、Remote Access (Tailscale)、Console & Logging のカードにグループ化されています。各フィールドは型に応じたコントロール（テキスト、スイッチ、セレクト、数値、IP リスト）を使用し、フィールド単位で検証されます
- **シークレットは書き込み専用** -- シークレットフィールド（`RCON_PASSWORD`、`BACKUP_GITHUB_TOKEN`、`PLAYIT_SECRET_KEY`、`TAILSCALE_AUTH_KEY`、`BETTER_AUTH_SECRET`）には **Configured** または **Not configured** が表示されます。入力欄に値が事前入力されることはなく、値を入力するとフィールドが変更済みになります
- **コンソールのサインイン設定** -- **Console & Logging** には `BETTER_AUTH_SECRET`（コンソールのセッションシークレット。変更すると全員がサインアウトされます）と `BETTER_AUTH_BASE_URL`（コンソールの公開 URL。[ログインできない場合](#login-fails) を参照）があります
- **Runtime (PM2)** -- 読み取り専用のカードに、`ecosystem.config.cjs` の `AUTH_MODE` と、古い ecosystem ファイルがまだ注入している場合は `BETTER_AUTH_BASE_URL` / `BETTER_AUTH_SECRET`（設定済みかどうかのみ）が表示されます。ecosystem で定義されている間はそちらが `.env` より優先され、ここでは変更できません。`.env` に移行するには `mcctl upgrade` を実行してください
- **Advanced Environment** -- 不明なキーをキー/値の行として表示します（追加、編集、削除が可能）。サーバーがその値を受け取るのは、名前が `servers/global.env` に記載されている場合のみです
- **Legacy / Unused** -- レガシーキーを警告スタイルで表示します（"Not read by any current code."）。明示的に削除しない限り、何も削除されません
- **読み取り専用のネットワーク識別情報** -- `MINECRAFT_NETWORK`、`MINECRAFT_SUBNET`、`COMPOSE_PROJECT_NAME` は CLI のガイダンスとともに表示されるのみです

サーバー固有の値は、各サーバーの **Options** タブで設定します。サーバーの `config.env` はそのサーバーに対してプラットフォームの値より優先され、UI のサーバーランタイムのキーにはその旨が表示されます。完全な分類については、[環境変数](../configuration/environment.md#setting-classification) を参照してください。

### リモートアクセス (Tailscale) {#remote-access-tailscale}

管理者は **Settings → Remote Access (Tailscale)** で、サイドカーと PROXY protocol のステータスの確認、サイドカーの起動・停止、**Set up Tailscale** の起動を行えます。**Routing → Hostname Resolver** には、tailnet の IP とコンソール URL が表示されます。

| サインイン方法 | 接続方法 |
|----------------|----------------|
| **Browser login** | **Create login link** を選択し、リンクを新しいタブで開くか、別のコンピューターにコピーします。tailnet でデバイスの承認が必要な場合は、管理者が Tailscale で新しいノードを承認します。 |
| **Use auth key** | 既存の Tailscale 認証キーを入力します。タグベースのアクセスが必要なサーバーには、タグ付きのキーを使用してください。 |
| **OAuth App** | 設定済みの HTTPS アドレスでコンソールを開き、**Continue to Tailscale** を選択します。同意すると、同じブラウザーでコンソールに戻ります。 |

サイドカーを再起動すると、保存されているノードの状態が再利用されます。**Stop** を確定すると、tailnet 経由のプレイヤーは切断され、サイドカーが再び起動されるまで HTTPS のコンソールアドレスは利用できなくなります。PROXY protocol と mc-router の再作成については、[ネットワークガイド](../advanced/networking.md#tailscale-sidecar-recommended) を参照してください。

#### OAuth App の設定

1. `auth_keys:create:once` スコープを持つ Tailscale OAuth App に、既存の到達可能な HTTPS コンソールアドレスに `/api/tailscale/oauth/callback` を付加したものを登録します。同意操作を行うコンピューターは、セットアップ時点でこのアドレスに到達できる必要があります。新しいサイドカーには、登録後に MagicDNS アドレスが割り当てられます。
2. アプリのクライアントシークレットは、コンソールを実行するアカウントのみが読み取れるファイル（`0600`）に、プラットフォームのバックアップ対象外の場所で保存します。
3. コンソールの環境変数またはプラットフォームの `.env` に、`MCCTL_TAILSCALE_OAUTH_CLIENT_ID`、`MCCTL_TAILSCALE_OAUTH_CLIENT_SECRET_FILE`（絶対パス）、`MCCTL_TAILSCALE_OAUTH_REDIRECT_URI`（登録済みの HTTPS URL）を設定します。リバースプロキシを使用する場合は、コールバックのクエリ文字列をアクセスログから除外してください。
4. 設定済みの HTTPS コンソールで、管理者セッションから **OAuth App** を開始します。同意する Tailscale ユーザーは、アプリと同じ tailnet に所属している必要があります。[Tailscale OAuth App device provisioning](https://tailscale.com/docs/features/oauth-apps/device-provisioning)

### 変更の保存と適用

![未保存の変更バー](../images/platform-settings-save-bar.png)

いずれかのフィールドを変更すると、**Discard** と **Save Changes** を含む固定バーが表示され、カードの上部にあるチップに未保存のフィールド数が表示されます。**保存によって書き込まれるのは `.env` のみであり、何も再起動されません。** 保存後、**Restart required** ダイアログに、再起動が必要な対象がスコープごとに一覧表示されます。

![再起動が必要ダイアログ](../images/platform-settings-restart.png)

| スコープ | 対応方法 |
|-------|------------|
| Servers | 各サーバーを**停止してから起動**します（Servers ページ、または `mcctl stop <name> && mcctl start <name>`）。**再起動では `.env` は再読み込みされません。** mc-router のオートスケールは既存のコンテナを古い環境のまま起動するため、start による再作成が必要です |
| Router | `mcctl router start`（`restart` ではありません） |
| playit | Routing ページで playit エージェントを停止してから起動するか、`mcctl playit stop && mcctl playit start` を実行します |
| Tailscale | コンテナが再作成されるよう、Settings（**Remote Access (Tailscale)**）でサイドカーを停止してから起動するか、`mcctl tailscale stop && mcctl tailscale start` を実行します |
| API | `mcctl console service restart --api`。mcctl-api に依存する設定には、再起動されるまで「restart pending」チップが表示されます |
| Console | `mcctl console service restart --console`（mcctl-api も再起動されます）。セッションシークレットが変更されていない限り、サインアウトされるユーザーはいません |
| Next create | この変更後に作成されるサーバーに適用されます。既存サーバーのホスト名は変更されません |

ページの読み込み後にファイルが変更された場合（CLI 経由など）、保存すると **409 conflict** が返され、再読み込みを求めるダイアログが表示されます。編集内容が自動的に上書きされることはありません。

### CLI での同等操作

| カード | CLI |
|------|-----|
| Network & Routing | `mcctl init --reconfigure` |
| Backup | `mcctl backup init` |
| External Access | `mcctl playit setup` |
| Remote Access (Tailscale) | `mcctl tailscale setup` |
| Runtime (PM2) | `mcctl console init` |

---

## ユーザー管理（管理者） {#user-management-admin}

![ユーザー管理](../images/admin-users.png)

管理者には、ユーザーメニューに **Users** 項目が表示され、**User Management** ページ（`/admin/users`）を開けます。その他のユーザーがこのページを開くと、Dashboard にリダイレクトされます。

- 3 つのカードに **Total users**、**Administrators**、**Banned users** の概要が表示されます
- ユーザー一覧には、各アカウントの **Email**、**Name**、**Role**（Admin または User）、**Status**（Active または Banned）、**Created At** が表示されます
- 行をクリックすると、同じフィールドに **User ID** を加えた **User Details** が開きます

このページは読み取り専用です。ユーザーの追加、ロールの変更、パスワードのリセットには CLI を使用してください（[CLI Commands](cli-commands.md) を参照）。

```bash
mcctl console user add user@example.com --role user --password "SecurePass123"
mcctl console user update user@example.com --role admin
mcctl console user reset-password user@example.com
```

---

## ベストプラクティス

### セキュリティ

1. **強力なパスワードを使用する** -- `mcctl console init` 実行時にパスワード要件に従ってください
2. **アクセスを制限する** -- Access タブを使用して、各ユーザーに必要最小限の権限を付与してください
3. **HTTPS を使用する** -- 本番環境では SSL 対応のリバースプロキシを構成し、`BETTER_AUTH_BASE_URL` にプロキシの URL を設定してください（[Login Fails](#login-fails) を参照）
4. **監査ログを確認する** -- 想定外のアクティビティがないか、Audit Log を定期的に確認してください

### サーバー管理

1. **ダッシュボードを監視する** -- サーバーの状態、プレイヤー数、最近のアクティビティを定期的に確認してください
2. **正常にシャットダウンする** -- コンテナを強制終了せず、必ず Stop ボタンを使用してください
3. **変更前にバックアップする** -- ワールドデータを変更する前にバックアップをプッシュし、サーバー設定を変更する前に設定スナップショットを作成してください
4. **スケジュールバックアップを使用する** -- 安心のために自動バックアップのスケジュールを設定してください

### パフォーマンス

1. **同時操作を避ける** -- 複数のサーバーを同時に起動/停止しないでください
2. **リソース使用量を監視する** -- サーバー詳細ページのリソース統計カードで CPU とメモリを確認してください
3. **未使用のワールドを整理する** -- 不要になったワールドを削除してディスク容量を確保してください

---

## 利用状況の分析 {#usage-analytics}

本番モードでは、どの画面が使われているかを把握するため、Web コンソールは匿名の利用データを Google Analytics 4 (GA4) に送信します。開発モード（`pnpm dev`）では何も送信されません。

**送信される情報**:

- インストールごとに 1 つ発行される匿名の `installId`（ランダムな UUID）。GA の `user_id` として送信されます。アカウントやホスト名とは関係ありません。
- `/dashboard`、`/servers/:name`、`/servers/:name/console` などの正規化されたページパス
- mcctl コンソールのバージョン（`mcctl_version`）

**送信されない情報**:

- コンソールのホスト名や IP アドレス（ページ URL は送信前に `http://mcctl-console.invalid/...` に書き換えられます）
- サーバー名、ワールド名、クエリ文字列
- アカウントやメールアドレス

!!! note
    リクエストはお使いのブラウザから Google に送信されるため、Google は接続元の IP アドレスを受け取ります。Google のドキュメントによると、GA4 は IP アドレスを記録・保存しません。

### installId について

`installId` は `<root>/.mcctl.json` に `installId` として保存されます。一度作成されると変更されることはありません。

- 新規インストール: `mcctl init` によって作成されます
- アップグレード: `mcctl upgrade` は、値が存在しない場合にのみ追加します（既存の値は保持されます）
- `mcctl update` によるパッケージのみの更新: コンソールへの最初のリクエスト時に作成・保存されます

分析が有効な場合、`mcctl console init` と `mcctl update` は次の通知を表示します。

```
Console usage analytics is on (anonymous install ID and page paths, sent to Google Analytics). To turn it off, set "telemetry": false in <root>/.mcctl.json.
```

### 無効にする方法

=== "方法 1: .mcctl.json"

    既存のフィールドを残したまま、`<root>/.mcctl.json` に `"telemetry": false` を追加します。次回のページ読み込みから反映され、再起動は不要です。

    ```json
    {
      "telemetry": false
    }
    ```

=== "方法 2: DO_NOT_TRACK"

    PM2 の `ecosystem.config.cjs` にある mcctl-console の `env` に `DO_NOT_TRACK=1` を設定し、新しい `env` が読み込まれるよう PM2 プロセスを再作成します。通常の `mcctl console service restart` では、PM2 が保持している既存の環境がそのまま使われます。

    ```bash
    mcctl console service restart --console --force
    ```

    `--force` は mcctl のプロセスのみを削除して再作成します。PM2 デーモンやその他のアプリには影響しません（[`mcctl console service restart`](cli-commands.md#mcctl-console-service-restart) を参照）。`mcctl console init --force` は、この設定を含まない新しい `ecosystem.config.cjs` を書き込みます。

---

## トラブルシューティング

### コンソールにアクセスできない

1. **サービスの状態を確認する**:
   ```bash
   mcctl console service status
   ```

2. **ポートを確認する**:
   ```bash
   netstat -tlnp | grep 5000
   ```

3. **ログを確認する**:
   ```bash
   pm2 logs mcctl-console --lines 100
   ```

### ログインに失敗する {#login-fails}

1. **認証情報を確認する**: **Email** 列に表示されているメールアドレスでサインインしてください。
   ```bash
   mcctl console user list
   ```

2. **パスワードをリセットする**: サインインページにはセルフサービスのリセット機能がないため、アカウントのメールアドレスを指定して CLI を使用してください。
   ```bash
   mcctl console user reset-password <email>
   ```

3. **サインイン元のアドレスを確認する**: コンソールがサインインを受け付けるのは、`localhost`、プライベート LAN アドレス（`10.x`、`172.16.x`-`172.31.x`、`192.168.x`）、Tailscale アドレス（`100.64.0.0/10`）、`.local` 名、`BETTER_AUTH_BASE_URL` に設定された URL（デフォルトは `http://localhost:<console port>`）、および `mcctl tailscale setup` が書き込む `TAILSCALE_CONSOLE_URL` の HTTPS アドレスと完全に一致するもの（10 秒以内に `.env` から再読み込みされ、コンソールの再起動は不要）です。`*.ts.net` 名全体が信頼されるわけではなく、信頼されるのはその 1 つのアドレスのみです。ドメイン名、別の `*.ts.net` 名、HTTPS リバースプロキシなど、それ以外のアドレスからは、プラットフォームの `.env`（または [Platform Settings](#platform-settings-admin)）で `BETTER_AUTH_BASE_URL` にその URL を設定するまでサインインに失敗します。設定後、コンソールを再起動してください。
   ```bash
   mcctl console service restart --console
   ```
   `ecosystem.config.cjs` に `BETTER_AUTH_BASE_URL` がまだ定義されているインストール環境では、先に `mcctl upgrade` を実行してください。それまでは ecosystem の値が使用されます。コンソールがセキュア Cookie を設定するのは、この URL が `https://` で始まる場合のみです。

### サーバーの状態が更新されない

1. **API の状態を確認する**:
   ```bash
   curl http://localhost:5001/health
   ```

2. **Docker ソケットを確認する**:
   Docker が実行中であり、mcctl-api プロセスが Docker ソケットにアクセスできることを確認してください。

3. **ネットワークを確認する**:
   mcctl-console がポート 5001 で mcctl-api に到達できることを確認してください。

### コマンドが動作しない

1. **サーバーが実行中である必要があります** -- RCON コマンドは、サーバーが `running` 状態の場合にのみ動作します
2. **RCON が有効である必要があります** -- サーバー設定で RCON が有効になっていることを確認してください
3. **API ログを確認する**:
   ```bash
   pm2 logs mcctl-api --lines 100
   ```

---

## モバイルからのアクセス

Web コンソールは、さまざまな画面サイズに対応するレスポンシブな Material UI レイアウトを採用しています。

- **スマートフォン** -- 折りたたみ可能なナビゲーションを備えた簡易カードレイアウト
- **タブレット** -- タッチ操作に最適化されたフルダッシュボード
- **デスクトップ** -- パネルを並べて表示する全機能レイアウト

!!! tip "モバイルのヒント"
    - コンソールでコマンドを入力しやすくするには、横向きモードを使用してください
    - 小さな画面では、ナビゲーションがハンバーガーメニューに折りたたまれます
    - モバイルでは、操作しやすいようにほとんどのダイアログが全画面で表示されます
