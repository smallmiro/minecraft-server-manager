# CLI コマンドリファレンス

> **注意**: `mcctl admin` コマンドは非推奨です。代わりに `mcctl console` を使用してください。`admin` コマンドのエイリアスは後方互換性のために引き続き動作しますが、将来のリリースで削除される予定です。

すべての `mcctl console` サブコマンドの完全なリファレンスです。

## 概要

`mcctl console` コマンドグループは、Management Console の管理機能を提供します:

```bash
mcctl console <subcommand> [options]
```

## コマンド概要

| コマンド | 説明 |
|---------|-------------|
| `mcctl console init` | Management Console の設定を初期化します |
| `mcctl console remove` | Management Console のプロセスと設定を削除します（コンソールのデータベースは保持されます） |
| `mcctl console user` | 管理コンソールのユーザーを管理します |
| `mcctl console api` | API 設定を管理します |
| `mcctl console service` | Management Console のライフサイクルを管理します |

---

## mcctl console init

Management Console の設定を初期化し、最初の管理者ユーザーを作成します。

### 使い方

```bash
mcctl console init [options]
```

### オプション

| オプション | 説明 |
|--------|-------------|
| `--root <path>` | カスタムデータディレクトリ |
| `--force` | 再初期化の確認をスキップし、同じメールアドレスの既存管理者ユーザーを置き換えます（後述の「再初期化」を参照） |
| `--api-port <port>` | API サーバーのポート（デフォルト: 5001） |
| `--console-port <port>` | コンソールサーバーのポート（デフォルト: 5000） |
| `--services <list>` | インストールするサービスのカンマ区切りリスト（`api`、`console`、または `api,console`） |
| `--admin-email <email>` | コンソール管理者のメールアドレス |
| `--admin-name <name>` | コンソール管理者の表示名 |
| `--password-stdin` | コンソール管理者のパスワードを標準入力の 1 行目から読み取ります |
| `--access-mode <mode>` | `internal`、`api-key`、`ip-whitelist`、`api-key-ip`、`open` のいずれか |
| `--allowed-ips <list>` | `ip-whitelist` および `api-key-ip` 用の、カンマ区切りの IP アドレスまたは CIDR 範囲 |
| `--yes` | `open` モードでの認証なし API アクセスを承認します |

ターミナルがない場合は、`--services` と `--access-mode` を指定してください。`console` を選択する場合は、管理者のメールアドレスと名前、および標準入力からのパスワードも必要です。IP ベースのモードには `--allowed-ips`、open モードには `--yes`、既存コンソールの再初期化には `--force` が必要です。入力が不足している場合は、0 以外の終了コードで終了し、該当するフラグ名を示すメッセージが表示されます。

### 対話フロー

このコマンドは次の手順を案内します:

1. **インストールするサービス** - `mcctl-api` はデフォルトで選択されています。Web コンソールをインストールするには `mcctl-console` も選択してください
2. **管理者メールアドレス** - Web コンソールへのサインインに使用します（例: `admin@example.com`）
3. **管理者名** - デフォルト: `Administrator`
4. **管理者パスワード** - パスワードの要件:
    - 8 文字以上
    - 大文字を 1 文字以上
    - 小文字を 1 文字以上
    - 数字を 1 文字以上
5. **API アクセスモード** - セキュリティレベルを選択します:
    - `internal` - 内部アクセスのみ、外部には公開しません（推奨）
    - `api-key` - X-API-Key ヘッダーが必要です
    - `ip-whitelist` - IP ベースのアクセス制御
    - `api-key-ip` - API キーと IP の両方が必要です
    - `open` - 認証なし（開発専用）
6. **追加設定** - 選択したモードに応じて設定します

管理者のメールアドレス、名前、パスワードは、`mcctl-console` を選択した場合にのみ尋ねられます。管理者アカウントは `admin` ロールで作成されます。

!!! note "アクセスモード"
    `mcctl console init` は、アクセスモードを mcctl-api が認識する値として `AUTH_MODE` に書き込みます: `internal` → ループバック（127.0.0.1、::1）に限定した `ip-whitelist`、`api-key-ip` → `combined`、`open` → `disabled`。`api-key` と `ip-whitelist` はそのまま書き込まれます。

このコマンドはポートを尋ねません。デフォルト以外のポートを使用するには、`--api-port` と `--console-port` を指定してください（下記の例を参照）。

### 例

```bash
# 標準の初期化
mcctl console init

# 強制的に再初期化します
mcctl console init --force

# カスタムのデータディレクトリ
mcctl console init --root /opt/minecraft

# カスタムのポート
mcctl console init --api-port 8001 --console-port 8000
```

### 再初期化

コンソールがすでに初期化されている場合、再初期化するかどうかを尋ねられます。`--force` を指定するとこの確認はスキップされます。再初期化では次の処理が行われます:

- `mcctl-api` と `mcctl-console` の PM2 プロセスを停止します。
- `.mcctl-admin.yml` と `ecosystem.config.cjs` を削除します。そのため API アクセスモードを選び直すことになり、api-key 系のモードでは新しい API キーが生成されます。また `--api-port` と `--console-port` を指定しない限り、ポートはデフォルトに戻ります。
- `data/mcctl.db` は保持されるため、他のユーザーには影響しません。
- `.env` 内のコンソールのセッションシークレット `BETTER_AUTH_SECRET` は保持されるため、サインイン中のユーザーはサインインしたままになります。

入力した管理者メールアドレスが `data/mcctl.db` にすでに存在する場合、コマンドは `User '<email>' already exists` で失敗し、`mcctl console init --force` を提案します。`--force` を指定すると、そのユーザーは（セッションを含めて）削除され、新しい名前とパスワードで再作成されます。

### 出力ファイル

すべてのパスはデータディレクトリ（`MCCTL_ROOT`、デフォルト `~/minecraft-servers`）からの相対パスです。

| ファイル | 説明 |
|------|-------------|
| `.mcctl-admin.yml` | Management Console のメイン設定 |
| `data/mcctl.db` | コンソールのユーザーデータベース（`mcctl-console` を選択した場合のみ作成） |
| `ecosystem.config.cjs` | PM2 のプロセス設定 |
| `.env` | `mcctl-console` を選択した場合、コンソールのセッションシークレット `BETTER_AUTH_SECRET` が追加されます。すでに使用中のシークレットは保持されます |

---

## mcctl console remove

Management Console の PM2 プロセスと設定ファイルを削除します。コンソールのデータベース（`data/mcctl.db`）は意図的に保持されます。

### 使い方

```bash
mcctl console remove [options]
```

### オプション

| オプション | 説明 |
|--------|-------------|
| `--root <path>` | カスタムデータディレクトリ |
| `--force` | 確認プロンプトをスキップします |
| `--keep-config` | 後で再インストールできるよう設定ファイルを保持します |

### 削除されるもの

| コンポーネント | 説明 |
|-----------|-------------|
| PM2 プロセス | mcctl-api、mcctl-console のプロセスが停止・削除されます |
| `.mcctl-admin.yml` | メイン設定ファイル |
| `ecosystem.config.cjs` | PM2 の ecosystem 設定 |
| `users.yaml` | レガシーのユーザー認証情報ファイル（存在する場合のみ削除） |

`--keep-config` を指定すると上記の 3 ファイルは保持され、PM2 プロセスのみが削除されます。

### 保持されるもの

| コンポーネント | 説明 |
|-----------|-------------|
| `data/mcctl.db` | コンソールのデータベース: ユーザー、セッション、ユーザーごとのサーバー権限。再インストール後もアカウントが残るよう、意図的に削除されません |
| `.services/` | インストール済みの `mcctl-api` および `mcctl-console` パッケージ |
| `api-config.json` | `mcctl console api` によって書き込まれた設定（存在する場合） |

Minecraft サーバーとワールドには影響しません。

### 削除後の再インストール

`data/mcctl.db` は保持されるため、同じ管理者メールアドレスで `mcctl console init` を再実行すると `User '<email>' already exists` で失敗します。そのユーザーを置き換えるには `mcctl console init --force` を使用するか、別のメールアドレスを入力してください。

完全に最初からやり直すには、データベースを手動で削除してください:

!!! danger "この操作は元に戻せません"
    データベースを削除すると、すべてのコンソールユーザー、セッション、ユーザーごとのサーバー権限が削除されます。

```bash
# ~/minecraft-servers をご自身のデータディレクトリ（MCCTL_ROOT）に置き換えてください
rm -f ~/minecraft-servers/data/mcctl.db*
```

`*` により、データベースの隣にある SQLite の `-wal` および `-shm` ファイルも削除されます。

### 例

```bash
# 対話形式で削除します（確認を求めます）
mcctl console remove

# 確認なしで強制的に削除します
mcctl console remove --force

# 設定ファイルを残します
mcctl console remove --keep-config
```

### 出力例

```
  This will remove:
    - PM2 processes (mcctl-api, mcctl-console)
    - Configuration files (.mcctl-admin.yml, users.yaml)
    - PM2 ecosystem config (ecosystem.config.cjs)

? Are you sure you want to remove Console Service? Yes

Stopping and removing PM2 processes...  Stopped and removed: mcctl-api, mcctl-console
Removing configuration files...  Removed 2 configuration file(s)

Console Service removed successfully

  To reinstall, run: mcctl console init
```

確認プロンプトには引き続き `users.yaml` が表示されますが、このファイルは存在する場合にのみ削除されるため、現在のインストールでは削除されたファイルは 2 つ（`.mcctl-admin.yml` と `ecosystem.config.cjs`）と表示されます。

---

## mcctl console user

管理コンソールのユーザーを管理します。

これらのコマンドは、`MCCTL_ROOT`（デフォルト `~/minecraft-servers`）で指定されたデータディレクトリ内の `data/mcctl.db` を操作します。`--root` は受け付けません。別のデータディレクトリを使う場合は、`MCCTL_ROOT=/opt/minecraft mcctl console user list` のように環境変数を設定してください。

### サブコマンド

| サブコマンド | 説明 |
|------------|-------------|
| `list` | すべてのユーザーを一覧表示します |
| `add` | 新しいユーザーを追加します |
| `remove` | ユーザーを削除します |
| `update` | ユーザーのロールを更新します |
| `reset-password` | ユーザーのパスワードをリセットします |

### mcctl console user list

登録されているすべてのユーザーを一覧表示します。

```bash
mcctl console user list [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**出力例**:

```
Users:

Email                         Name                Role        Created
---------------------------------------------------------------------------
operator@example.com          Operator            user        2025-01-16
admin@example.com             Administrator       admin       2025-01-15

Total: 2 user(s)
```

**JSON 出力**:

```bash
mcctl console user list --json
```

```json
[
  {
    "id": "0f9e8d7c6b5a49382716f5e4d3c2b1a0",
    "name": "Operator",
    "email": "operator@example.com",
    "role": "user",
    "emailVerified": true,
    "banned": false,
    "createdAt": "2025-01-16T14:30:00.000Z",
    "updatedAt": "2025-01-16T14:30:00.000Z"
  },
  {
    "id": "a1b2c3d4e5f60718293a4b5c6d7e8f90",
    "name": "Administrator",
    "email": "admin@example.com",
    "role": "admin",
    "emailVerified": true,
    "banned": false,
    "createdAt": "2025-01-15T10:00:00.000Z",
    "updatedAt": "2025-01-15T10:00:00.000Z"
  }
]
```

### mcctl console user add

新しいユーザーアカウントを追加します。ユーザーはメールアドレスで識別されます。

```bash
mcctl console user add [email] [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--role <role>` | ユーザーのロール: `admin` または `user` |
| `--password <password>` | ユーザーのパスワード |

**対話モード**:

```bash
mcctl console user add

? Email: operator@example.com
? Name: Operator
? Role: User - Standard access
? Password: ********
? Confirm password: ********

User 'operator@example.com' created successfully!
```

対話形式のパスワード入力では 8 文字以上が必要です。

**CLI モード**:

```bash
mcctl console user add operator@example.com --role user --password "SecurePass123"
```

```json
{"success":true,"email":"operator@example.com"}
```

CLI モードは `[email]`、`--role`、`--password` がすべて指定された場合にのみ適用され、それ以外の場合は対話プロンプトが表示されます。ユーザー名にはメールアドレスの `@` より前の部分が設定されます。また、`--password` で指定したパスワードは 8 文字の最小要件でチェックされません。

**ロール**:

| ロール | 権限 |
|------|-------------|
| `admin` | すべての機能へのフルアクセス |
| `user` | 標準アクセス。アカウントに許可されたサーバーに限定されます |

### mcctl console user remove

ユーザーアカウントを削除します。

```bash
mcctl console user remove [email] [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--force` | 確認プロンプトをスキップします |

**対話モード**:

```bash
mcctl console user remove

? Select user to remove: operator@example.com (user)
? Are you sure you want to delete user 'operator@example.com'? Yes

User 'operator@example.com' deleted successfully.
```

**CLI モード**:

```bash
mcctl console user remove operator@example.com --force
```

!!! note "保護"
    最後の管理者ユーザーは削除できません。これにより、誤ってロックアウトされることを防ぎます。

### mcctl console user update

ユーザーのロールを更新します。

```bash
mcctl console user update [email] [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--role <role>` | 新しいロール: `admin` または `user` |

**例**:

```bash
# 管理者に昇格します
mcctl console user update operator@example.com --role admin

# 一般ユーザーに降格します
mcctl console user update operator@example.com --role user
```

### mcctl console user reset-password

ユーザーのパスワードをリセットします。

```bash
mcctl console user reset-password [email] [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--password <password>` | 新しいパスワード（非対話での使用向け） |

**対話モード**:

```bash
mcctl console user reset-password operator@example.com

? New password: ********
? Confirm password: ********

Password for 'operator@example.com' has been reset.
```

**CLI モード**:

```bash
mcctl console user reset-password operator@example.com --password "NewSecurePass456"
```

---

## mcctl console api

API 設定とアクセス制御を管理します。

これらのコマンドは、データディレクトリ（`MCCTL_ROOT`、デフォルト `~/minecraft-servers`）内の `api-config.json` を読み書きします。これは `mcctl console init` が書き込む `.mcctl-admin.yml` とは別のファイルです。`mcctl console user` と同様に、`--root` は受け付けません。コマンドで変更を保存するまでは、デフォルト値（モード `internal`、ポート `5001`、空の IP ホワイトリスト）が使用されます。

!!! warning "変更は実行中の mcctl-api に反映されません"
    これらのコマンドは `api-config.json` のみを変更します。実行中の `mcctl-api` は、アクセスモード、API キー、IP ホワイトリストを `ecosystem.config.cjs` の `env` ブロック（`AUTH_MODE`、`AUTH_API_KEY`、`AUTH_IP_WHITELIST`）から取得しますが、これらのコマンドはそこを変更しません。そのため、ここで行った変更は `mcctl console service restart` の後でも API に反映されません。また `mcctl console api status` が表示するのは `api-config.json` の内容であり、実行中の API が使用している値と一致するとは限りません。

    有効なモードとキーは、`mcctl console init` の実行時に選択したものです。現時点では、`mcctl console init --force` で再初期化して変更してください。

### サブコマンド

| サブコマンド | 説明 |
|------------|-------------|
| `status` | API 設定を表示します |
| `key regenerate` | API キーを再生成します |
| `mode` | アクセスモードを変更します |
| `whitelist` | IP ホワイトリストを管理します |

### mcctl console api status

現在の API 設定を表示します。

```bash
mcctl console api status [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**出力例**:

```
API Configuration

  Access Mode: api-key
  Port: 5001
  API Key: mctk_a1b...9f3c

  IP Whitelist: (empty)

  Mode: External access with X-API-Key header
```

### mcctl console api key regenerate

新しい API キーを生成します。既存のクライアントはすべて更新する必要があります。

```bash
mcctl console api key regenerate [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--force` | 確認プロンプトをスキップします |

**例**:

```bash
mcctl console api key regenerate

? Are you sure you want to regenerate the API key? All existing clients will need to be updated. Yes
Note: saved to /home/user/minecraft-servers/api-config.json only. mcctl-api reads AUTH_* from ecosystem.config.cjs (written by `mcctl console init`), so this does not change the running API. Re-run `mcctl console init` to apply an access mode.
API key regenerated successfully.

New API Key: mctk_0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0

Please update all clients with the new API key.
```

### mcctl console api mode

API アクセスモードを変更します。

```bash
mcctl console api mode [mode] [options]
```

**モード**:

| モード | 説明 |
|------|-------------|
| `internal` | 内部アクセスのみ、外部には公開しません（最も安全） |
| `api-key` | X-API-Key ヘッダーによる外部アクセス |
| `ip-whitelist` | IP ベースのアクセス制御 |
| `api-key-ip` | API キーと IP の両方が必要です |
| `open` | 認証なし（開発専用） |

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--force` | `open` への切り替え時に表示される確認をスキップします |

成功すると、コマンドは `Access mode changed to: <mode>` を出力します。

**例**:

```bash
# 対話形式で選択します
mcctl console api mode

# モードを直接変更します
mcctl console api mode api-key

# オープンモードを強制します（開発専用です！）
mcctl console api mode open --force
```

### mcctl console api whitelist

ip-whitelist モードおよび api-key-ip モード用の IP ホワイトリストを管理します。

```bash
mcctl console api whitelist [action] [ip] [options]
```

**アクション**:

| アクション | 説明 |
|--------|-------------|
| `list` | ホワイトリストに登録された IP を一覧表示します（`[action]` を省略した場合のデフォルト） |
| `add <ip>` | IP または CIDR 範囲を追加します（IPv4 のみ。`<ip>` を省略すると値の入力を求められます） |
| `remove <ip>` | ホワイトリストから IP を削除します（`<ip>` を省略すると選択を求められます） |

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します（list のみ） |

**例**:

```bash
# ホワイトリストを一覧表示します（アクションなしの "whitelist" と同じです）
mcctl console api whitelist list

# 単一の IP を追加します
mcctl console api whitelist add 192.168.1.100

# CIDR 範囲を追加します
mcctl console api whitelist add 10.0.0.0/8

# IP を削除します
mcctl console api whitelist remove 192.168.1.100
```

---

## mcctl console service

PM2 を使って Management Console のライフサイクルを管理します。

!!! note "ターミナルがない場合"
    API と Console の両方がインストールされている場合、`start`、`stop`、`restart`、`logs` は対象とするサービスを尋ねます。ターミナルがない環境（cron、CI、パイプ）では尋ねることができないため、`--console`（API + Console）または `--api` を指定しない限り、終了コード 1 で終了します。自動で選択されることはありません。

### サブコマンド

| サブコマンド | 説明 |
|------------|-------------|
| `start` | PM2 で Management Console を起動します |
| `stop` | Management Console を停止します |
| `restart` | Management Console を再起動します |
| `status` | サービスのステータスを表示します |
| `logs` | サービスのログを表示します |
| `enable` | 起動時に PM2 と保存済みのサービスを開始します |

サブコマンドを指定しない場合、`mcctl console service` はステータスを表示します。

### mcctl console service start

PM2 で Management Console のプロセス（API と Console）を起動します。

```bash
mcctl console service start [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--api` | mcctl-api のみを起動します |
| `--console` | mcctl-console を起動します。コンソールは mcctl-api に依存するため、mcctl-api も起動されます |

`--api` も `--console` も指定しない場合、両方のサービスがインストールされていれば、「API only」と「API + Console」のどちらを起動するかを尋ねます。

**例**:

```bash
# サービスを起動します（両方がインストールされている場合はどれを起動するか確認します）
mcctl console service start

# API のみを起動します
mcctl console service start --api

# コンソールを起動します（API も一緒に起動します）
mcctl console service start --console
```

起動後、コマンドは最大 15 秒間 [ヘルスチェック](#health-checks-and-exit-codes) が成功するのを待ってからステータスを表示し、起動したサービスが正常でない場合は終了コード 1 で終了します。

**出力例**:

```
[INFO] Starting console services via PM2...
[INFO]   Started mcctl-api
[INFO]   Started mcctl-console
[INFO] Console services started successfully

  Console Service Status (PM2)

  mcctl-api
    Status: online
    PID: 12345
    CPU: 0%
    Memory: 50.2 MB
    Uptime: 5s
    Restarts: 0

  mcctl-console
    Status: online
    PID: 12346
    URL: http://localhost:5000
    CPU: 0%
    Memory: 80.5 MB
    Uptime: 3s
    Restarts: 0

  All services healthy
```

### mcctl console service stop

Management Console のプロセスを停止します。

```bash
mcctl console service stop [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--api` | mcctl-api を停止します。コンソールは API なしでは動作しないため、mcctl-console も停止されます |
| `--console` | mcctl-console のみを停止します |
| `--force` | mcctl の PM2 プロセスを停止する代わりに削除します。PM2 デーモンや、それが管理する他のアプリには影響しません |

`--api` も `--console` も指定しない場合、両方のサービスがインストールされていれば、「All services」と「Console only」のどちらを停止するかを尋ねます。

**例**:

```bash
# サービスを停止します（両方がインストールされている場合はどれを停止するか確認します）
mcctl console service stop

# コンソールのみを停止します
mcctl console service stop --console

# API を停止します（コンソールも停止します）
mcctl console service stop --api
```

### mcctl console service restart

Management Console のプロセスを再起動します。

```bash
mcctl console service restart [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--api` | mcctl-api のみを再起動します |
| `--console` | mcctl-console を再起動します。コンソールは mcctl-api に依存するため、mcctl-api も再起動されます |
| `--force` | 選択した mcctl の PM2 プロセスを削除し、`mcctl` を実行している Node.js をインタープリターとして `ecosystem.config.cjs` から再作成した後、PM2 のプロセスリストを保存します（`pm2 save`）。PM2 デーモンや、それが管理する他のアプリには影響しません。デーモン自体をリセットするには、`pm2 kill` を手動で実行してください |

`--api` も `--console` も指定しない場合、両方のサービスがインストールされていれば、「API only」と「API + Console」のどちらを再起動するかを尋ねます。

`--force` なしの再起動では、PM2 がすでに保持している環境とオプションがそのまま使われます。`ecosystem.config.cjs`（たとえば `env` ブロックや `max_memory_restart`）を編集した後は、ファイルからプロセスが再作成されるよう `--force` を使用してください。サービスが起動時にプラットフォームの `.env` から読み込む値については、通常の再起動だけで十分です。

`start` と同様に、コマンドは最大 15 秒間 [ヘルスチェック](#health-checks-and-exit-codes) を待ち、再起動したサービスが正常でない場合は終了コード 1 で終了します。

**例**:

```bash
# サービスを再起動します（両方がインストールされている場合はどれを再起動するか確認します）
mcctl console service restart

# API のみを再起動します
mcctl console service restart --api

# ecosystem.config.cjs から両方のプロセスを再作成します
mcctl console service restart --console --force
```

### mcctl console service status

PM2 を使って Management Console のステータスを表示します。

```bash
mcctl console service status [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `--json` | JSON 形式で出力します |

**出力例**:

```
  Console Service Status (PM2)

  mcctl-api
    Status: online
    PID: 12345
    CPU: 2%
    Memory: 52.1 MB
    Uptime: 2h 15m
    Restarts: 0

  mcctl-console
    Status: online
    PID: 12346
    URL: http://localhost:5000
    CPU: 1%
    Memory: 85.3 MB
    Uptime: 2h 15m
    Restarts: 0

  All services healthy
```

**JSON 出力**:

```json
{
  "api": {
    "name": "mcctl-api",
    "status": "online",
    "pid": 12345,
    "cpu": 2,
    "memory": "52.1 MB",
    "uptime": "2h 15m",
    "restarts": 0
  },
  "console": {
    "name": "mcctl-console",
    "status": "online",
    "pid": 12346,
    "cpu": 1,
    "memory": "85.3 MB",
    "uptime": "2h 15m",
    "restarts": 0,
    "url": "http://localhost:5000"
  },
  "healthy": true
}
```

PM2 に登録されていないサービスは、JSON 出力では `null` になります。

#### ヘルスチェックと終了コード {#health-checks-and-exit-codes}

オンラインの各サービスについて、コマンドは HTTP で応答するかを確認します。mcctl-api は `GET /health` に対して 2xx ステータスを、mcctl-console は `GET /api/auth/get-session` に対して 500 未満のステータスを返す必要があります。チェックに失敗すると、そのサービスに `Health: HTTP 500` や `Health: unreachable` などの行が追加され（JSON 出力では `"health"`）、サマリーが `Some services need attention` に変わります。

- `status` は、インストール済みのサービスがオンラインでない場合やチェックに失敗した場合に、終了コード 1 で終了します。どちらのサービスも PM2 に登録されていない場合は、`Services not running` を表示して終了コード 0 で終了します。
- `start` と `restart` は最大 15 秒間チェックを繰り返し、それでもサービスが正常でない場合は終了コード 1 で終了します。
- PM2 のエラーログに別の Node.js バージョン向けにビルドされたネイティブモジュール（`NODE_MODULE_VERSION` または `ERR_DLOPEN_FAILED`）が示されている場合は、復旧方法も表示されます: mcctl のインストールに使用した Node.js バージョンに切り替え（たとえば `nvm use 22`）、`mcctl console service restart --console --force` を実行してください。

### mcctl console service enable

PM2 が起動時に開始され、起動していたサービスを復元するようにします。これにより、再起動後もコンソールと API が維持されます。

```bash
mcctl console service enable
```

次の 2 つのステップを実行します:

1. `sudo env PATH=<directory of the Node.js running mcctl>:$PATH pm2 startup -u <user> --hp <home>` により、PM2 を systemd（Linux）または launchd（macOS）に登録します。ターミナルがない場合は `sudo -n` で実行されるため、パスワード入力を待たずに失敗します。root として実行した場合は `sudo` なしで実行されます。
2. `pm2 save` により現在のプロセスリストを保存します。`mcctl console service start` も保存を行うため、起動したサービスは再起動後に復元されます。

ステップが失敗した場合、コマンドは手動で実行すべきコマンド行を表示し、終了コード 1 で終了します。PM2 が `PATH` 上にある必要があります（ない場合はインストールのヒントを表示して終了コード 1 で終了します）。`PM2_HOME` は、そのディレクトリ名が `.pm2` の場合にのみサポートされます。

mcctl をインストールしたときと同じ Node.js で実行してください（たとえばホームサーバーでは `nvm use 22`）。ユニットはその Node.js の絶対パスを保持しており、`better-sqlite3` もその Node.js 向けにビルドされています。Node.js のバージョンを切り替えたり nvm ディレクトリを移動したりした後は、`mcctl console service restart --console --force` を実行してから、もう一度 `mcctl console service enable` を実行してください。元に戻すには `pm2 unstartup` を実行します。

### mcctl console service logs

PM2 を使って Management Console のログを表示します。

```bash
mcctl console service logs [options]
```

**オプション**:

| オプション | 説明 |
|--------|-------------|
| `-f, --follow` | ログ出力を追跡します（ストリーム） |
| `--api` | mcctl-api のログのみを表示します |
| `--console` | mcctl-console のログを表示します（mcctl-api のログも含まれます） |

CLI のヘルプでは `--console` を「Target console service only」と説明しています。`logs` の現在の動作では、`start` や `restart` と同じ選択として mcctl-api も含まれます。

**例**:

```bash
# 最近のログを表示します
mcctl console service logs

# ログをリアルタイムで追跡します
mcctl console service logs -f

# API のログのみを表示します
mcctl console service logs --api

# コンソールのログを追跡表示します（API のログも含まれます）
mcctl console service logs --console -f
```

ログの追跡を停止するには `Ctrl+C` を押します。

---

## クイックリファレンス

### 一般的なワークフロー

**初期セットアップ**:

```bash
mcctl console init
mcctl console service start
```

**オペレーターユーザーの追加**:

```bash
mcctl console user add operator@example.com --role user --password "SecurePass123"
```

**API キーモードへの切り替え**:

```bash
# API のアクセスモードを尋ねられたら "api-key" を選択します
mcctl console init --force
# 最後に表示される API キーを保存してください（一度しか表示されません）
mcctl console service start
```

`mcctl console api mode` と `mcctl console api key regenerate` は `api-config.json` を変更するだけなので、実行中の API は切り替わりません（[mcctl console api](#mcctl-console-api) の警告を参照）。

**IP ホワイトリストの設定**:

```bash
# "ip-whitelist" を選択し、許可する IP をカンマ区切りで入力します
mcctl console init --force
mcctl console service start
```

`mcctl console api whitelist` も同様に、現時点では `api-config.json` を編集するだけです。

**サービスのヘルス確認**:

```bash
mcctl console service status
mcctl console service logs --api
```

**設定変更後の再起動**:

```bash
# プラットフォームの .env を変更した後（例: Platform Settings で変更した場合）
mcctl console service restart --console

# ecosystem.config.cjs を編集した後（通常の再起動では古い env とオプションが維持されます）
mcctl console service restart --console --force
```

**起動時の自動開始**:

```bash
pm2 startup
pm2 save
```

**削除（`data/mcctl.db` は保持）**:

```bash
mcctl console remove
```
