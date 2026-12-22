# Windows 11 のターミナルセットアップ

mcctl の Windows ターミナルプレビューでは、WSL 2 内で Minecraft サーバーを実行し、Windows のブラウザーでダッシュボードを開きます。

!!! note "プレビューの公開状況"
    **Windows ターミナルプレビュー**と明記されたバージョンのリリースを使ってください。対応する npm パッケージと ZIP が公開されたら、以下の例にそのバージョンを入力します。配布状況と署名の有無はリリースノートで確認してください。プレビューの PowerShell スクリプトは署名されていません。`SHA256SUMS` で ZIP がリリースのファイルと一致するか確認できます。信頼できる配布元からダウンロードしてください。 [GitHub リリース](https://github.com/smallmiro/minecraft-server-manager/releases)

## インストール前の準備

- インストーラーは、Windows の x64（AMD64）または Arm64 に合わせて、バージョンを固定した Ubuntu WSL イメージを選びます。CI では両方のハッシュを Canonical の署名付きチェックサムと照合し、Linux でプロビジョニングのテストを実行します。プレビューの Windows 11 実機検証は x64 で実施しました。
- ハードウェア仮想化が有効な Windows 11 22H2（ビルド 22621）以降を使います。ローカルの Administrators グループに属するアカウントでサインインし、**Windows PowerShell 5.1** を通常の権限で開きます。システムへの変更内容を確認し、Windows が求めたときに UAC を承認します。
- セットアップ用にメモリの空き容量を 2 GiB 以上、ディスクの空き容量を 8 GiB 以上確保します。サーバーの運用にはワールドやプレイヤー数に応じてさらにリソースが必要です。
- WSL 2 は NAT モードで使用し、既存のワールドは事前にバックアップします。登録済みのディストリビューションは確認時に起動する場合があります。設定中の再起動で、開いていた Linux シェルが閉じる場合があります。 [Microsoft の WSL ネットワークガイド](https://learn.microsoft.com/ja-jp/windows/wsl/networking)

## インストール方法を選ぶ

どちらの方法も同じ PowerShell インストーラーを使います。Windows の表示言語が英語・韓国語・日本語（`en`、`ko`、`ja`）ならその言語を使い、それ以外では英語で表示します。以下のオプションで言語を指定できます。選択した言語は再起動後も引き継がれます。

### Windows の Node.js と npm を使う

**Windows 側に** Node.js 18 以降と npm がインストールされている場合は、ターミナルプレビューのリリースノートで案内されているバージョンを指定します。入力を求められたら、リリースタグの先頭の `v` を除いた npm バージョンを入力します。Clack で WSL ディストリビューションを選び、ダッシュボードと Minecraft の LAN アクセスを個別に設定し、Windows サインイン時に mcctl を起動するかを指定します。

```powershell
$Version = Read-Host 'Published Windows npm package version'
if ($Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') { throw 'Enter the published version as X.Y.Z.' }
npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" install
```

表示言語を指定するには、コマンドの末尾に `--locale en`、`--locale ko`、`--locale ja` のいずれかを追加します。新しい PowerShell セッションでも同じバージョンを使えるように控えておきます。

### Windows の Node.js なしで PowerShell ZIP を使う

同じバージョンのターミナルプレビューリリースから、バージョン付きの PowerShell ZIP と `SHA256SUMS` を同じフォルダーにダウンロードします。この 2 つのファイルがそろっているリリースを使ってください。Windows PowerShell でそのフォルダーに移動し、求められたら ZIP のファイル名を正確に入力します。

```powershell
$Zip = Read-Host 'Downloaded ZIP filename'
Get-FileHash -Algorithm SHA256 -LiteralPath $Zip
Get-Content -LiteralPath .\SHA256SUMS
```

その ZIP のファイル名と一致する行で、16 進数のハッシュ値 64 桁すべてを照合します。該当行が見つからないか、値が異なる場合は中止します。一致を確認したら、新しいフォルダーに展開し、同梱のインストーラーを実行します。以下の例では、新規インストールで専用ディストリビューション `minecraft-os` を使い、ローカル接続と手動起動を設定します。ZIP のリリースに対応する mcctl が WSL にインストールされます。

```powershell
$Destination = [System.IO.Path]::GetFileNameWithoutExtension($Zip)
Expand-Archive -LiteralPath $Zip -DestinationPath $Destination
Set-Location -LiteralPath $Destination
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -LanConsole Disabled -LanMinecraft Disabled -NoAutoStart
```

インストール時に LAN アクセスを許可するサービスのオプションを `Enabled` に変更します。Windows サインイン時に起動するなら `-NoAutoStart` を省略します。インストーラーは有効な Windows の LAN IPv4 アドレスを自動で選びます。ZIP でのセットアップ時に別のローカルアドレスを指定するには `-HostIp` とアドレスを追加します。

ZIP で互換性のある既存の WSL 2 ディストリビューションを再利用するときは、登録名を入力して次のコマンドを実行し、変更予定を確認します。内容を承認する場合は、同じコマンドに `-Yes` を追加して再実行します。

```powershell
$ExistingDistro = Read-Host 'Existing WSL distribution name'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -UseExistingDistro $ExistingDistro -LanConsole Disabled -LanMinecraft Disabled -NoAutoStart
```

再利用するディストリビューションでダッシュボード管理者を新規作成する場合は、承認時に `-AdminName` と `-AdminEmail` に自分の情報を指定します。パスワードはインストーラーに求められたときに入力します。

表示言語を指定するには、`-Locale en`、`-Locale ko`、`-Locale ja` のいずれかをスクリプトのパスの後に追加します。検証済みのファイルはセットアップ中やメンテナンス時に使えるよう保管します。`-ExecutionPolicy Bypass` は、検証済みのスクリプトを実行するために起動した PowerShell プロセスにだけ適用されます。グループポリシーやアプリケーション制御で未署名のスクリプトがブロックされた場合は、`Get-ExecutionPolicy -List` で確認し、管理者の方針に従ってください。 [PowerShell の実行ポリシー](https://learn.microsoft.com/ja-jp/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)

## セットアップを完了してサインインする

1. 専用ディストリビューションへの新規インストールでは、必要に応じて WSL 2 を有効化または更新し、公式の Ubuntu **26.04.1 LTS** イメージの SHA-256 をアーキテクチャごとに固定された値と照合してから、`minecraft-os` としてインポートします。既存の mcctl インストールには保存済みのディストリビューション名が使われます。既存のディストリビューションを再利用する場合は、既定ユーザーが root 以外の Ubuntu 22.04、24.04、26.04 または Debian 12 の WSL 2 ディストリビューションで、検査に合格したものを選びます。読み取り専用の検査結果と変更予定を確認してから承認します。そのディストリビューションで Docker Desktop の連携が有効なら無効にします。
2. 新しいディストリビューションでは Ubuntu のユーザー名を決め、入力内容が表示されないプロンプトでパスワードを入力して確認します。このユーザーが既定の非 root Linux ユーザーになります。Web コンソールの初期化を求められたら、名前、メールアドレス、パスワードを入力してダッシュボード管理者を作成します。Linux アカウントとは異なる、英大文字、英小文字、数字を含む 8 文字以上のパスワードを使います。修復時は既存のアカウント、設定、ワールドを使います。
3. インストーラーは systemd を確認し、**WSL 内**で Docker Engine、Docker CLI、containerd、Buildx、Docker Compose プラグイン、Node.js 22 と npm、PM2、CA 証明書、ダウンロード用ツール、`build-essential`、Python 3、リリースに対応する mcctl CLI をインストールまたは再利用します。コンポーネントごとに処理中、待機中、再利用済み、検証済み、失敗を表示します。Docker デーモン、Compose、mcctl のネイティブ SQLite 依存関係も検証します。 選択した Linux ユーザーが `docker` グループに所属していなければ、インストーラーが追加して、そのユーザーで Docker へのアクセスを確認します。このグループにはディストリビューション内で root 相当の権限が与えられます。 [Docker グループの権限](https://docs.docker.com/engine/install/linux-postinstall/#manage-docker-as-a-non-root-user)
4. WSL の有効化に Windows の再起動が必要な場合は、作業を保存して再起動し、**同じ Windows アカウント**でサインインします。保存済みの設定と同じバージョンのインストーラーで再開します。準備ができると [http://localhost:5000](http://localhost:5000) が開きます。ダッシュボード管理者でサインインしてください。以下の接続例を試すには、[Minecraft の EULA](https://www.minecraft.net/eula) を確認してサーバーを作成します。

自動再起動に対応するリリースでは、確認に同意すると 30 秒のカウントダウンが始まります。Ctrl+C で中止し、後で手動で再起動できます。自動化で再起動を要求するには、npm の `install` または `repair` コマンドに `--restart` を追加するか、`install.ps1` に `-RestartWhenReady` を渡します。オプションを指定しない非対話セットアップでは、再起動が必要な場合に従来どおり `3010` を返します。

インストーラーは機密情報を含まない設定と進行状況を `%LOCALAPPDATA%\mcctl\installer\state.json` に保存します。新しい Linux パスワードは別の `credentials.clixml` に保存され、インストールした Windows ユーザーの DPAPI で保護されます。一時的なダッシュボードの認証情報は再起動からの再開に備えて保護され、ダッシュボードの初期化後に消去されます。アンインストールすると、インストーラーが保持していた認証情報も削除されます。

## 最初のサーバーを作成して接続する

ダッシュボードの **Servers** から Minecraft Java サーバーを作成するか、Windows PowerShell で次のコマンドを実行します。既存の WSL ディストリビューションを再利用した場合は、`minecraft-os` をその名前に置き換えます。

```powershell
wsl.exe --distribution minecraft-os --exec mcctl create
wsl.exe --distribution minecraft-os --exec mcctl status
```

設定画面で `survival` などの名前を入力し、サーバーの種類と Minecraft のバージョンを選びます。作成時に自動で起動しなかった場合は、ダッシュボードから起動します。クライアントでも同じ Minecraft Java バージョンを使い、下記の LAN からの接続手順に沿ってワールドに参加します。

## 再起動後に開始する

Windows サインイン時の起動を選択した場合は、インストールしたアカウントでサインインするとサービスがバックグラウンドで起動します。起動時に WSL、Docker、Minecraft ルーター、ダッシュボードの動作を確認し、WSL のアドレスが変わったら LAN のポート転送を更新します。同じアカウントから以下のコマンドで手動起動すると、ダッシュボードの準備ができてからブラウザーが開きます。接続が必要な間は Windows ホストをスリープさせないでください。

npm の場合は新しいセッションで同じ `$Version` を設定します。ZIP の場合は検証済みのスクリプトのフォルダーを開きます。

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" start --open
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Open
    ```

### Windows サインイン前の自動起動

専用ホストでは、セットアップ後にサインイン前の自動起動を有効にできます。mcctl をインストールした Windows アカウントでコマンドを実行します。管理者の承認を与え、マスク付きのプロンプトに Windows アカウントのパスワードを入力してください。資格情報はタスク スケジューラが保存します。Windows Hello の PIN ではなくアカウントのパスワードを使用します。

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup enable
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup status
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup disable
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\startup.ps1 -Action enable
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\startup.ps1 -Action status
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\startup.ps1 -Action disable
    ```

Windows アカウントのパスワードを変更した場合は、有効化のコマンドをもう一度実行してください。`status` で設定を確認したら Windows を再起動し、サインイン前に別の端末からダッシュボードと Minecraft に接続してください。ホストがスリープしていない状態で、既存の LAN 設定を使用して起動します。

`startup status`（npm）または `startup.ps1 -Action status`（ZIP）で、前回の実行が失敗したか、結果の確認が必要かを確認できます。

再起動後にダッシュボードや Minecraft に接続できない場合は、タスク スケジューラで `mcctl-boot-at-startup` と `mcctl-forward-at-startup` の**前回の実行結果**を確認してください。`0x0` はタスクが正常に完了したことを示します。**前回の実行時刻**が再起動からサインインまでの間にあることを確認してください。サインイン後は、`%LOCALAPPDATA%\mcctl\installer\boot.log` でその時間帯の `Console ready` を確認してください。タスクを調べている間は、上記の手動起動コマンドでサービスを使用できます。

## 同じ LAN の別の PC から接続する

Windows からダッシュボード用の TCP **5000** と Minecraft Java 用の TCP **25565** を個別に管理できます。信頼できる **プライベート** ネットワークプロファイルを使います。パブリックプロファイルでのアクセスはインストーラーで明示的に指定します。Windows のポート転送は LAN アクセスを有効にしたサービスにだけ設定されます。内部 API の TCP **5001** はループバックにバインドします。既存のディストリビューションを再利用した場合は、API のバインド先と、このポートに対する既存の Windows 転送規則を確認します。

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" network
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" network --lan-console on --lan-minecraft on
    ```

    1 つ目のコマンドで状態を表示し、対話形式で変更できます。LAN 接続が有効で準備ができたサービスでは、選択された Windows の LAN IP アドレスを含む接続先が表示されます。2 つ目で両方のサービスを有効にします。設定を維持するサービスのオプションは省略し、無効にするには `off` を使います。

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\network.ps1
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\network.ps1 -LanConsole Enabled -LanMinecraft Enabled
    ```

    1 つ目のコマンドで状態と選択された Windows の LAN IPv4 アドレスを表示し、2 つ目で両方のサービスを有効にします。片方だけ変更するには対応するオプションのみを指定し、無効にするには `Disabled` を使います。

Windows ホストの LAN アドレスが `192.168.1.42`、サーバー名が `survival` の場合は、同じネットワークの別の PC から両方の接続を確認します。

1. ブラウザーで `http://192.168.1.42:5000` を開き、ダッシュボードのアカウントでサインインします。
2. Minecraft Java Edition で **マルチプレイ → ダイレクト接続** を選び、`survival.192.168.1.42.nip.io:25565` を入力してワールドに参加します。サーバーに対応する Java Edition のバージョンを使います。ルーターはホスト名に含まれるサーバー名で接続先を識別します。休止中のサーバーは起動に 1 分ほどかかる場合があります。

## Tailscale でリモート接続する（任意）

ローカルのダッシュボードが使えるようになってから、Tailscale を有効にできます。mcctl のサイドカーは WSL 内で動作し、Windows の追加インバウンド規則やルーターでのインターネットへの転送は不要です。Tailscale 管理コンソールで **MagicDNS** と **HTTPS Certificates** を有効にし、タグ付きの使い捨て認証キーを作成します。tailnet のポリシーで、接続を許可するユーザーや端末に対して、サイドカーのタグの TCP **443**（ダッシュボード）と **25565**（Minecraft）へのアクセスを許可します。 [Tailscale のアクセス許可](https://tailscale.com/docs/features/access-control/grants/grants-explained)

インストールした Windows アカウントで、使用したインストール方法に対応するコマンドを実行します。認証キーは入力内容が表示されないゲストのプロンプトで入力します。

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" tailscale setup
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" tailscale status
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tailscale.ps1 -Action setup
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tailscale.ps1 -Action status
    ```

別のネットワーク上の許可された tailnet 端末から、表示された HTTPS ダッシュボード URL を開き、ダッシュボードのアカウントでサインインします。Minecraft Java Edition では `<server>.<tailnet-IPv4>.nip.io:25565` を使います。たとえばサイドカーのアドレスが `100.64.0.5` なら、`survival.100.64.0.5.nip.io:25565` です。Windows の再起動後にサービスを起動し、保存されたノードが同じ ID で再接続することを確認します。 [mcctl の Tailscale サイドカー](../advanced/networking.md#tailscale-sidecar-recommended)

## エラーから復旧する {#recovery}

エラー画面にはコンポーネント、失敗した段階、診断、最初に試す対処と `%LOCALAPPDATA%\mcctl\installer\install.log` の場所が表示されます。**インストールログを開く** と詳細を確認できます。**Google で解決方法を検索** を選んだときだけブラウザーが開きます。検索語にはコンポーネント、機密情報を除いた診断、確認できる場合はインストーラーのバージョンが含まれます。パスワード、キー、ユーザー名、プライベート IP アドレス、ローカルパスは取り除かれます。原因を解消して **再試行** を選ぶと、完了済みの段階を確認して処理を続けます。後で再開する場合は **終了** を選びます。

| 症状 | 確認すること |
| --- | --- |
| 仮想化や WSL 機能の確認に失敗する | **タスク マネージャー → パフォーマンス → CPU → 仮想化** を確認し、必要に応じてファームウェアで有効にします。`wsl.exe --status`、`wsl.exe --version`、`wsl.exe --list --verbose` を実行します。再起動の指示または終了コード `3010` が出た場合は、再起動してインストールした Windows アカウントでサインインします。 |
| WSL 内で APT や DNS の処理に失敗する | Windows ホストのインターネット接続を確認します。ディストリビューションが登録済みなら、実際の名前を使って `wsl.exe -d minecraft-os -- getent hosts download.docker.com` を実行します。VPN、プロキシ、DNS の設定を確認してから再試行します。 |
| Windows が未署名のスクリプトをブロックする | リリースと ZIP のハッシュを照合します。`Get-ExecutionPolicy -List` で実行ポリシーを確認します。グループポリシー、SmartScreen、アプリケーション制御でブロックされている場合は、承認済みのインストール方法を管理者に確認します。 |
| ポート 5000 または 25565 が使用中 | `Get-NetTCPConnection -State Listen -LocalPort 5000,25565` を実行します。`Get-Process -Id <PID>` で使用中のプロセスを調べてから、ポートを解放するか判断します。このインストールで使っているポートなら、ネットワーク状態を確認して修復します。 |
| ローカルのダッシュボードは開くが LAN 接続がタイムアウトする | 選択した Windows の LAN アドレス、プライベートプロファイル、サービスごとの LAN 設定、ルーターによる端末間通信の制限を確認します。別の PC でアドレスを置き換えて `Test-NetConnection 192.168.1.42 -Port 5000` または `Test-NetConnection survival.192.168.1.42.nip.io -Port 25565` を実行します。WSL のアドレスが変わったら再度起動して転送を更新します。 |
| Tailscale の認証や接続に失敗する | サイドカーの状態、MagicDNS、HTTPS 証明書を確認します。登録キーが期限切れ、または拒否された場合は、タグ付きの使い捨てキーを作り直します。サイドカーが接続済みでクライアントが拒否される場合は、その端末が tailnet に参加しているか、サイドカーのタグとポートへのアクセスが許可されているか確認します。tailnet の復旧中もローカルで接続できます。 |

既存のインストールを修復するには、同じリリースと Windows アカウントを使います。保存済みのディストリビューションと完了済みの段階を既存のアカウントやデータで再確認します。

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" repair
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
    ```

### Docker 内の Minecraft ダウンロードがタイムアウトする場合

WSL から Mojang に接続できるのに、Minecraft コンテナで Vanilla のダウンロードがタイムアウトする場合は、同じ IPv4 サブネットを使う Docker ブリッジがないか確認します。インストールした WSL ディストリビューションで、次の読み取り専用コマンドを実行してください。`root` に影響を受けた mcctl のデータディレクトリを、`network` にその `.env` の `MINECRAFT_NETWORK` を指定します。最後の確認は同じプロジェクトのルーターアドレスが取得できた場合に実行されます。

```bash
root=${MCCTL_ROOT:-"$HOME/minecraft-servers"}
network=minecraft-net
compose=(docker compose --project-directory "$root" --env-file "$root/.env" -f "$root/docker-compose.yml")
docker network inspect --format '{{.Id}} {{json .IPAM.Config}} {{json .Options}}' "$network"
ip -4 route show scope link
if router_id=$("${compose[@]}" ps -q router) && [ -n "$router_id" ] &&
    router_ip=$(docker inspect --format "{{with index .NetworkSettings.Networks \"$network\"}}{{.IPAddress}}{{end}}" "$router_id") &&
    [ -n "$router_ip" ]; then
    ip -4 route get "$router_ip"
fi
```

ネットワークの IPv4 サブネットと直結ルートを比較します。同じサブネットが 2 つのブリッジにあれば競合しています。カスタムのブリッジ名は出力の `com.docker.network.bridge.name` に表示されます。ユーザー定義ブリッジに Docker が自動で付ける名前は通常 `br-` にネットワーク ID の先頭 12 文字を続けたものです。ルーターへの経路が競合するインターフェイスを選ぶ場合は、サブネットを変更します。 [Docker ブリッジのオプション](https://docs.docker.com/engine/network/drivers/bridge/#options)

1. 同じシェルで `"${compose[@]}" --profile tailscale down` を実行し、影響のあるプロジェクトのコンテナだけを停止して削除します。外部 Docker ネットワークとワールドデータは保持されます。 [Docker Compose down](https://docs.docker.com/reference/cli/docker/compose/down/)
2. 使われていないプライベート IPv4 CIDR と新しい Docker ネットワーク名を選びます。`docker network create --driver bridge --subnet CIDR NAME` の `CIDR` と `NAME` を実際の値に置き換えて実行します。インストール先の `.env` で `MINECRAFT_NETWORK` と `MINECRAFT_SUBNET` に同じ値を設定します。
3. `mcctl up --root "$root"` を実行してから Minecraft サーバーを再起動します。Tailscale を使用している場合は `mcctl tailscale setup --root "$root"` を実行し、保存済みのノード状態を再利用して新しいサブネットのサイドカーアドレスを割り当てます。PROXY プロトコルをオフにしていた場合は `--no-proxy-protocol` を追加します。Vanilla のダウンロードが完了し、プレイヤーがワールドに参加できることを確認してください。

## ワールドを残してアンインストールする

先にワールドをバックアップします。以下のコマンドを使うと、ディストリビューションとワールドを保持します。専用ディストリビューションのバックアップと削除の確認を表示するには、`--keep-distro` または `-KeepDistro` を省略します。ディストリビューションと内部のすべてのファイルを削除するには、表示されたバックアップを選ぶか、[WSL でディストリビューションをエクスポート](https://learn.microsoft.com/ja-jp/windows/wsl/basic-commands#export-a-distribution)します。バックアップを確認してから、正確なディストリビューション名を入力して削除を承認します。既存のディストリビューションを再利用した場合は、登録、無関係なパッケージや PM2 サービスが保持されます。WSL は有効なままです。

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" uninstall --keep-distro
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1 -KeepDistro
    ```

| Windows への変更 | アンインストール時の処理 |
| --- | --- |
| Windows ファイアウォールと IPv4 ポート転送 | このインストールが作成した規則と転送設定を削除します。 |
| 再起動後の再開と、任意の Windows サインイン時の起動 | インストーラーが作成した再開設定、スケジュールされたタスク、スクリプトを削除します。 |
| `%USERPROFILE%\.wslconfig` の WSL アイドル設定と任意のメモリ上限 | 値がインストール時の設定と一致する項目を以前の値に戻し、無関係な変更を保持します。次回の WSL VM 起動時に反映されます。 |
| 任意の AC 電源プラン設定 | インストーラーが変更した値を記録済みの設定に戻します。 |
| インストール状態と資格情報 | 保存済みの資格情報と再開状態を消去します。診断ログは残る場合があります。 |
