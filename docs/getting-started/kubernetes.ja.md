# Kubernetes で mcctl をインストールして管理する

まず [k3s と MicroK8s の前提条件とアーキテクチャ](kubernetes-prerequisites.md) を確認してください。この手順では、管理者 PC から mcctl をデプロイし、`survival` という名前のサーバーを作成して、CLI と Web コンソールから管理します。デフォルトのランタイムは引き続き Docker Compose です。

## 1. CLI とイメージをまとめてビルドする

管理者 PC の Bash で以下のコマンドを実行します。mcctl 3.6.0 以降を使用し、同じリリースタグをチェックアウトしてください。`v3.6.0` には[実地検証済み](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7917312151)のアプリケーションコードがそのまま含まれています。このシェルの `mcctl` 関数は、ビルドしたばかりの CLI を使用します。このガイドの最後まで、このターミナルは開いたままにしてください。

```bash
git clone https://github.com/smallmiro/minecraft-server-manager.git mcctl-preview
cd mcctl-preview
git switch --detach v3.6.0
pnpm install --frozen-lockfile
pnpm --filter '@minecraft-docker/mcctl...' build
export MCCTL_SRC="$PWD"
mcctl() { node "$MCCTL_SRC/platform/services/cli/dist/index.js" "$@"; }
mcctl --version
```

このチェックアウトでは `3.6.0` と表示されます。イメージとバージョンが一致していれば、npm でインストールした CLI（`npm install -g @minecraft-docker/mcctl@3.6.0`）も同じように使用できます。

ノードから読み取れるレジストリにサインインし、例のプレフィックスを置き換えます。デフォルトのターゲットは `linux/amd64` です。arm64 の場合は、ビルド前に `export PLATFORM=linux/arm64` を実行してください。ローカルイメージを各ノードに直接インポートする場合は、両方のプッシュを省略してください。

```bash
export PREFIX=registry.example.org/mcctl TAG=lab1
bash deploy/kubernetes/images/build.sh
docker push "$PREFIX/api:$TAG"
docker push "$PREFIX/console:$TAG"
```

## 2. 名前空間と認証情報を準備する

リポジトリの外に非公開のディレクトリを用意し、そのパスを `KEYDIR` に設定します。ランダムな API キーと、それとは別のランダムな認証シークレット（それぞれ 32 バイト以上）を、末尾に改行のない 1 行のファイルとして書き込みます。ファイル名は `api-key`、`auth-secret`、`email`、`password` としてください。管理者のメールアドレスと、大文字・小文字・数字を含む 8～128 文字の強力なパスワードを指定します。2 つの API キーのコピーは同一に保ってください。認証シークレットはアップグレード後も変更しないでください。

```bash
export KEYDIR="$HOME/.config/mcctl-lab"  # 4 ファイルを保存したディレクトリ
export CTX=lab  # 対象のコンテキストに置き換えます
export NS_CONTROL=mc-control NS_CONSOLE=mc-console NS_SERVERS=mc-servers
for ns in "$NS_CONTROL" "$NS_CONSOLE" "$NS_SERVERS"; do
  kubectl --context "$CTX" create namespace "$ns"
done
kubectl --context "$CTX" -n "$NS_CONTROL" create secret generic mcctl-api \
  --from-file=api-key="$KEYDIR/api-key"
kubectl --context "$CTX" -n "$NS_CONSOLE" create secret generic mcctl-console \
  --from-file=api-key="$KEYDIR/api-key" --from-file=auth-secret="$KEYDIR/auth-secret"
kubectl --context "$CTX" -n "$NS_CONSOLE" create secret generic mcctl-admin \
  --from-file=email="$KEYDIR/email" --from-file=password="$KEYDIR/password"
```

## 3. デプロイして権限を確認する

ビルドごとに新しいタグを使用するか、イメージダイジェストを固定してください。`router.address` には予約済みの MetalLB アドレスを設定します。

以下を `deploy/kubernetes/site.yaml` に保存します。例のドメインは DNS で設定したドメインに置き換えてください。シークレットは Helm の values に含めないでください。デフォルトの ClusterIP 管理サービスにはプライベート接続が必要です。外部から HTTPS で接続する場合は、`management.ingress` を true に設定し、2 つの HTTPS オリジン、DNS、Ingress コントローラー、および各名前空間に対応する TLS シークレットを設定してください。

```yaml
namespaces: {control: mc-control, console: mc-console, servers: mc-servers}
storage: {className: longhorn, worldSize: 10Gi}
images:
  console: registry.example.org/mcctl/console:lab1
  api: registry.example.org/mcctl/api:lab1
router: {address: 192.0.2.12, domain: games.example.org}
management:
  ingress: false
  apiUrl: http://127.0.0.1:5001
  consoleUrl: http://127.0.0.1:5000
```

```bash
cd "$MCCTL_SRC/deploy/kubernetes"
python3 -B install.py --context "$CTX" -f site.yaml
python3 -B install.py --context "$CTX" -f site.yaml --apply
python3 -B check_access.py --context "$CTX" --control "$NS_CONTROL" \
  --console "$NS_CONSOLE" --servers "$NS_SERVERS"
kubectl --context "$CTX" -n "$NS_CONTROL" get deploy,svc,pvc
kubectl --context "$CTX" -n "$NS_CONSOLE" get deploy,svc,pvc
kubectl --context "$CTX" -n "$NS_SERVERS" get deploy,svc,pvc
```

プリフライトでは、コンテキスト、Namespace、ストレージ、必須のシークレットフィールド、サーバー側のアドミッションを確認します。RBAC テストには impersonation（なりすまし）が必要です。コンソール、API、ルーター、マップサービスが Ready であることを確認してください。

## 4. サインインして CLI を接続する

`Namespace RBAC checks passed` が表示されることを確認してください。クライアントを接続する前に、想定外のアクセスはすべて解消してください。各ポートフォワードは、管理者 PC 上の別々のターミナルで実行します。新しいシェルごとに、`CTX` とステップ 2 の名前空間変数を設定してください。

```bash
kubectl --context "$CTX" -n "$NS_CONTROL" port-forward svc/mcctl-api 5001:5001
```

```bash
kubectl --context "$CTX" -n "$NS_CONSOLE" port-forward svc/mcctl-console 5000:5000
```

`http://127.0.0.1:5000/login` を開きます。BFF は内部で `http://mcctl-api.mc-control:5001` を使用します。外部 CLI は独自のオリジンとキーを使用します。

```bash
# CLI をビルドした元のシェルに戻る
export MCCTL_RUNTIME=kubernetes MCCTL_API_URL=http://127.0.0.1:5001
export MCCTL_API_KEY="$(cat "$KEYDIR/api-key")"
mcctl audit list --json
```

## 5. 最初のサーバーを管理する

管理者アカウントでコンソールにサインインします。この例は、Minecraft EULA を確認して同意したうえで実行してください。これにより新しいワールドが作成されます。既存のワールドを持ち込む場合は、代わりに後述の移行セクションに従ってください。

```bash
mcctl create survival --type VANILLA --version 1.21.1 --memory 2G --no-start
mcctl start survival
mcctl status
kubectl --context "$CTX" -n "$NS_SERVERS" wait --for=jsonpath='{.status.readyReplicas}'=1 statefulset/mc-survival --timeout=5m
mcctl logs survival --lines 20
mcctl exec survival list
mcctl stop survival
kubectl --context "$CTX" -n "$NS_SERVERS" get sts,pods,pvc
```

コンソールのサーバー一覧で `survival` を開き、ステータスとログを確認します。`exec` コマンドは RCON 経由でプレイヤーを一覧表示します。停止後は、`mc-survival` の desired レプリカ数が 0 になり、ワールドのクレームが `Bound` になっていることを確認してください。Minecraft Java から、設定したホスト名（例: `survival.games.example.org:25565`）で接続します。起動するのはそのサーバーだけです。コンソールからも、サーバーの起動・停止、ログの表示、RCON コマンドの実行ができます。

## ゲーム接続

LAN、Tailscale、playit の接続はすべて `mc-router:25565` に到達します。各サーバーには `router.domain` 配下の DNS 名が割り当てられます。追加のホスト名は、サーバーホスト名 API で登録してください。元の Minecraft ハンドシェイクを維持したまま、両方の名前を同じエントリーポイント経由でルーティングします。RCON は内部に留めてください。

- 両エージェントはデフォルトで無効です。アクセス制御とオンライン認証を確認してから有効にしてください。playit はホワイトリストを使ってテストしてください。
- Tailscale の場合は、コントロール 名前空間に Secret `mcctl-tailscale` を作成し、キー `auth-key` に Tailscale の**デバイス認証キー**を格納します。`tailscale.enabled: true` と一意の `tailscale.hostname` を設定してください。ユーザースペースエージェントは、Compose のサイドカーと同じ TCP Serve マッピングを使用します。tailnet ポリシーで、選択したクライアントからの TCP 25565 を許可し、2 つのプライベートなゲーム用の名前をノード IP に向けてください。ログイン後、`tailscale.register: false` を設定して再適用し、登録用の Secret を削除します。ID 用の PVC は保護してください。同じ ID で 2 つのエージェントを実行しないでください。
- playit の場合は、コントロール 名前空間に Secret `mcctl-playit` を作成し、キー `key` にエージェントシークレットを格納します。`playit.enabled` を有効にし、そのエージェントで `127.0.0.1:25565` への Minecraft Java トンネルを設定してください。付属のコンパニオンがループバックをルーターに転送します。割り当てられたドメインを対象のサーバーに追加します。外部から実際のステータスとログインハンドシェイクを確認してください。

## アップグレードと復旧

イメージダイジェストを変更したら、同じインストールコマンドと values で再実行します。コンテキスト、リリース名、Namespace は変更しないでください。Recreate 戦略により、SQLite への書き込みは単一に保たれます。初回のログインに成功した後は、ブートストラップ用の Secret を削除できます。既存のコンソールデータベースを使う 2 回目以降の実行では `--initialized` を使用してください。ログイン、権限、サーバーのステータス、元の PVC の UID を確認します。Readiness に失敗した場合は、Pod のイベントとブートストラップのログを調べてください。LoadBalancer が Pending のままの場合は、対応するプールが必要です。再試行する前に、アタッチが滞っていないか CSI のイベントを確認してください。

`helm history mcctl -n "$NS_CONTROL" --kube-context "$CTX"` を使用し、データベースの互換性を確認したうえで、互換性のあるリビジョンにロールバックします。`helm uninstall mcctl -n "$NS_CONTROL" --kube-context "$CTX"` の前に、ゲームサーバーを停止し、オプションのエージェントを切断してください。チャートは状態と ID のクレームを保持します。ゲームのリソースは API によって作成され、サーバー 名前空間に残ります。再インストールに備えて、3 つの Namespace、Secret、保持された PVC はすべて残しておいてください。Namespace を削除すると、そのクレームも破棄されます。削除の前に、データを別途バックアップしてください。

クラスタの電源を切る前に、トンネルエージェントを無効にし、ルーターで新規接続をブロックして自動起動を防ぎます。スケジュールされた Job を一時停止し、ゲームを停止して、実行中の Job が完了するまで待ちます。前述のとおりリリースをアンインストールするか、一時的な停止であれば API、コンソール、ルーター、エージェント、マップの Deployment を 0 にスケールします。どの Pod もクレームを使用していないことを確認してください。起動後は以前の設定に戻します。`kubectl --context "$CTX" -n longhorn-system get volumes.longhorn.io,sharemanagers.longhorn.io` を確認してください。ボリューム名を、クレームにバインドされている PV と照合します。アーカイブ共有が停止し、ボリュームがデタッチされるまで待ちます。RWX 共有がディスクを解放する前に Helm が完了することがあります。ディスクがアタッチされたままの場合は、ストレージノードをオンラインのまま維持し、残っているマウントを調査してください。

### サーバー削除が中断された場合

管理 API が 503 を返すと、削除が途中まで実行された状態になることがあります。新規起動をブロックし、API、データストア、CSI のイベントを確認してください。ワールドのクレームの UID を、削除前に記録したものと比較します。クラスタが復旧しており、元の `mc-<server>` ConfigMap に `data.phase=deleting` が残っていて、どの Pod もクレームをマウントしておらず、UID が一致する場合は、そのサーバーに対して同じ `mcctl delete` を再実行してください。ConfigMap が存在しない場合は、サーバーを再作成する前に、削除が完了していることと保持されたクレームを確認してください。所有者や UID が一致しない場合は作業を中止して調査してください。このエラーを解消するために PVC を削除しないでください。[MicroK8s でのテスト](https://github.com/smallmiro/minecraft-server-manager/issues/1072)を参照してください。

## ワールドを移行する

1. Compose のサーバーを停止し、セーブデータをフラッシュして、別途オフラインのコピーを取ります。ロールバックに備えて元のデータは残しておいてください。2 つのインストール環境から同じワールドを同時に提供しないでください。
2. 非公開のディレクトリを用意し、移行元の割り当てごとに `servers/<name>/config.env` を配置します。LEVEL、WORLD_NAME、および EXTRA_ARGS のユニバース設定のみを残してください。`servers/global.env` は、ユニバースがそこで設定されている場合にのみ含めます。`worlds/<level>` または `servers/<name>/data/<level>` の下に、level.dat、region ファイル、DIM-1、DIM1、および同階層にあるネザーやジエンドのフォルダーをすべて含めてください。選択したワールドへの従来のリンクは維持します。`servers/<name>/data/server.properties` にはゲームプレイの設定のみを含めてください。認証情報、オペレーター用ファイル、実行可能なプラグイン、非公開のバックアップは除外してください。
3. オペレーターが、コピーを保持しているマシンでステージングコマンドを実行します。このコマンドには tar と、新しい PVC と一時的な Pod の作成、その Pod への exec、および削除を行う権限を持つ kubectl が必要です。ステージングでは、準備した servers と worlds ディレクトリ全体をアップロードします。転送用 Pod が終了すると、クレームが読み取り専用の移行元として公開されます。外部 CLI は認証済みの API のみを使用します。移行元と移行先のクレームは、データに見合ったサイズにしてください。

```bash
cd "$MCCTL_SRC/deploy/kubernetes"
python3 stage.py --context "$CTX" --servers "$NS_SERVERS" \
  --claim compose-copy --size 10Gi /private/offline-copy
mcctl migrate cluster valley --source-server alpine --source-claim compose-copy --id import1
# コピー前に保存先、割り当て、競合、ファイル数、容量、停止時間を確認します。
mcctl migrate cluster valley --source-server alpine --source-claim compose-copy --id import1 --apply --yes
mcctl world list
mcctl create alpine --type VANILLA --version 1.21.1 --world valley --no-start
mcctl start alpine
```

インポートごとに新しい ID を選択してください。接続が切れたクライアントは同じコマンドを再実行できます。レポートを確認してから、互換性のあるサーバーにクレームを割り当てます。既存のデータが上書きされることはありません。割り当てを切り替えるには、サーバーを停止した状態で `mcctl world assign valley alpine` を使用します。割り当てを解除すると、サーバーは自身と同じ名前のワールドに戻ります。サーバーを削除してもワールドは保持されます。RCON の認証情報を含め、コンテナーが管理する設定は再生成されます。

DNS を切り替える前に、セーブされた位置、ディメンション、設定を確認してください。確認に失敗した場合は、新しいサーバーを停止し、ルートを元に戻して、元の Compose 環境を再起動します。失敗したクレームは隔離しておいてください。Job のイベントを調査し、インフラストラクチャの障害を修正した後、`--retry` を付けて同じリクエストを再試行します。入力を変更した場合は、新しいコピーとオペレーション ID を使用してください。失敗したコピーが対象の名前をまだ所有している場合は、ロックを維持してください。その UID をオペレーションの ConfigMap と照合し、サーバー、Pod、実行中の Job がクレームを参照していないことを確認したうえで、失敗したクレームのスナップショットを取得します。その後、管理者は、割り当てられていない失敗した対象のみを廃棄してから、新しい入力を調査できます。サーバーが最初に別のワールドを使用していた場合、割り当ての解除によってデフォルトのクレームが作成されます。Pod が書き込んでいる可能性がある間は、ロックを解除したりボリュームを削除したりしないでください。

## バックアップ、リストア、マップのレンダリング

Chart 0.2 では、サーバー 名前空間に正常に動作する Longhorn の RWX クレームが必要です。各ノードで NFS クライアントをテストし、スナップショットとマップに見合うように `storage.archiveSize`（デフォルト 20Gi）を設定してください。保持される `mcctl-archives` PVC には、検証済みのスナップショットがワールドごとに保存されます。災害復旧に備えて、クラスタ外に別のコピーを保管してください。Git へのプッシュと保持期間の自動整理は Compose にのみ適用されます。容量を監視し、アーカイブの保持は手動で管理してください。

一意の小文字の Job ID（DNS ラベルとして使用できる文字で 40 文字以内）を使用してください。事前にサーバーのダウンタイムを確認してください。API は StatefulSet を削除してルーターによるスケーリングをブロックし、ゲームの Pod が終了するのを待ってから、そのワールドとアーカイブのクレームのみを持つ Job を開始します。実行中のサーバーには `--stop` が必要です。成功後、ゲームは停止した状態になり、オンデマンドで起動できます。

```bash
mcctl backup push --world valley --id save1 --stop
mcctl backup history
mcctl world map valley --id atlas1
mcctl world jobs
mcctl backup restore save1 --world valley --id restore1 --yes
mcctl start alpine
```

セーブされた位置とディメンションを確認してください。管理者としてコンソールの Worlds ページを使用すると、オペレーションの確認、レンダリングされた BlueMap の表示、リストアの確定ができます。レンダリングには Java 25、BlueMap 5.22、および初回の Minecraft リソースのダウンロードが使用されます。読み取り専用のマップサービスは、公開済みの Web ファイルのみを API 経由で提供します。コンソールはゲームやアーカイブのボリュームをマウントしません。

`mcctl backup schedule add --cron "0 3 * * *" --name nightly` は、API コンテナーのタイムゾーンで毎日の実行をスケジュールします。スケジュールによるプッシュとコンソール全体のプッシュでは、サーバーを停止し、初期化済みのすべてのワールドを処理します。`mcctl backup schedule list` と各 Job の結果を確認してください。ダウンタイムと、ワールドごとの個別のアーカイブを考慮して計画してください。空のクレームはスキップされます。

中断された場合は、`mcctl world jobs` を確認し、同じ ID で元のコマンドを再実行してください。`--retry` は、原因を修正した後の失敗したオペレーションにのみ付けてください。Job の期限は 2 時間で、自動再試行はありません。API は完了した Job をクリーンアップする前に結果を記録します。クライアントがタイムアウトしても、実行中の Job はキャンセルされません。リストアでは、置き換え前にスナップショットを検証し、以前のファイルを `/data/.mcctl-restore-<id>/previous` に保持します。ステージングと復旧のための容量を確保してください。リストアで安全なロールバックを確立できない場合は、ワールドをオフラインかつロックされた状態のままにしてください。クレームのスナップショットを取得し、イベントを調査して、元の ID とバックアップで再試行します。検証が成功するまで、復旧用ディレクトリは保持してください。

### リストア後のストレージの確認

各リストアの前後で、データボリュームの空き容量を確認してください。ステージング後、ワーカーには 10% の空き容量が必要です（最小 128 MiB、小さなボリュームでは上限 25%）。復旧ポイントはこのボリュームに蓄積されます。新しいワールドを確認した後、ワールドを停止し、ルーターによる再起動を防いで、どの Pod や Job もクレームを使用していないことを確認します。独立したスナップショットを取得し、Job ID をジャーナル内の成功したリストアと照合して、その `complete` ディレクトリを確認してください。その後、管理者はその完了済みの復旧用ディレクトリをオフラインストレージに移動できます。不完全なジャーナルと最新の復旧ポイントは保持してください。後続のバックアップやレンダリングで、そのワールドとアーティファクトの種類に一致するオペレーションマーカーを持つ放置されたステージングディレクトリが回収されます。

## テスト済みの構成

[実地テスト](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7917312151)では、コミット `cf0a5ff4`（v3.6.0 としてリリースされたアプリケーションコード）、Helm 4.3.3、2 レプリカの Longhorn 1.13.1、L2 モードの MetalLB 0.16.2、mc-router 1.57.4、Minecraft Java 1.21.1 を使用しました。1 台の Windows ホスト上の 2 つの WSL 2 ディストリビューションで、それぞれ独自の Ubuntu 24.04 amd64 カーネルとディスクを持つ QEMU/KVM ゲストを実行しました。TAP インターフェイスで両ゲストをプライベートな Linux ブリッジに接続しました。ワーカーの停止は、その QEMU プロセスのみを終了させることで行いました。テストでは、コントロールプレーンとルーターが稼働したまま、ゲームワーカー 1 台が失われるケースを対象としました。物理ホストの喪失は対象外です。ゲームのプローブでは、プレイヤーアカウントでサインインせずに、MOTD とオンライン認証リクエストを確認しました。

| ディストリビューション | 設定と名前空間 | 検証記録 |
|---|---|---|
| k3s v1.37.4+k3s1 | ServiceLB 無効、`k3s-ctl`、`k3s-web`、`k3s-games` | [結果](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7917963974) |
| MicroK8s v1.35.6 | RBAC 有効、Calico、`micro-ctl`、`micro-web`、`micro-games` | [結果](https://github.com/smallmiro/minecraft-server-manager/issues/1058#issuecomment-7919653044) |

ワーカーの電源が切れていることを確認した後、オペレーターは [out-of-service taint](https://kubernetes.io/docs/concepts/cluster-administration/node-shutdown/#non-graceful-node-shutdown) を適用し、復旧後に削除しました。`router.idleAfter` はチャートのデフォルトである `10m` から始め、計測した復旧時間がその上限に近づく場合は値を増やしてください。80 秒のテスト間隔では、k3s 上の最初の代替 Pod は、応答した時点ですでに終了処理中でした。Pod に削除タイムスタンプがなく、StatefulSet の desired レプリカと ready レプリカがそれぞれ 1 であることを確認してください。

## 実地テストを再現する

使い捨てのクラスタを使用し、ディストリビューションごとにこのチェックリストを 1 回実行してください。アプリケーションのコミットとイメージダイジェストは同じものを使用します。移行元データは別々のコピーを使用してください。シングルノードのスモークテストではフェイルオーバーを検証できません。

1. Git SHA、イメージダイジェスト、クラスタコンテキスト、Namespace、ノードのバージョン、アーキテクチャ、ストレージクラス、Longhorn のレプリカの健全性、MetalLB プール、ルーターのバージョンを記録します。オフラインのコピーを SHA-256 マニフェストと照合してください。テストの前に、独立したバックアップが利用可能であることを確認してください。
2. 両方のトンネルエージェントを無効にしてインストールします。前述のアクセスチェックを実行します。外部 CLI から 1 つ、ブラウザーからもう 1 つのサーバーを作成します。それぞれの方法で、サーバーの起動と停止、ログの読み取り、`list` の実行を行います。ブラウザーのリクエストがコンソールのオリジンに送られていることを確認してください。サーバーへのアクセス権を付与し、コンソールの Pod を置き換え、パッケージを再適用してから、設定をアップグレードします。再度サインインし、同じ権限付与と管理用 PVC の UID が維持されていることを確認してください。
3. 移行手順に従い、移行先の PVC の UID を記録します。ロード済みのチャンク内に、識別しやすいテスト用ブロックを置きます。`save-all flush` を実行し、バックアップを取得してから、ブロックを変更し、リストア、レンダリングを行ってマップを開きます。テストサーバーを削除し、保持されたワールドで再作成して、PVC の UID と元のブロックを確認してください。
4. 両方のゲームのレプリカが 0 の状態で一方のホスト名に接続し、固有の MOTD、ログインハンドシェイク、レプリカ数を確認します。もう一方は 0 のままにしておきます。切断してアイドル時のスケールダウンを待ち、2 つ目のホスト名で同じ手順を繰り返します。MetalLB の LAN VIP 経由で両方の名前をテストします。前述のとおり Tailscale を有効にし、別のピアから同じ手順を繰り返します。playit は個別に有効にして確認してください。障害訓練の前に両方のエージェントを無効にします。オンライン認証への到達と、プレイヤーアカウントでの参加は区別してください。
5. マルチノードテストの場合は、コントロールプレーンが稼働し続け、ゲームが別のワーカーで実行されていることを確認します。レプリカが別々のノードで正常であることを確認してください。新しいマーカーと設定を保存します。時刻を記録し、隔離したワーカーのみを停止して、以下のイベントを観察します。電源が切れたことは別の方法で確認してください。`NotReady` ステータスだけでは不十分です。そのうえで、手動での復旧が必要な場合にのみ、リンク先の手順に従って障害ノードに `node.kubernetes.io/out-of-service=nodeshutdown:NoExecute` を適用します。古い書き込み元が動作する可能性がある間は、デタッチを強制しないでください。手動による復旧操作は、自動フェイルオーバーとは分けて記録してください。
6. 残ったノードでゲームが実行されていることを確認し、**同じ**アドレスで再接続して、マーカー、設定、クレームの UID を確認します。ワーカーを復帰させ、ノードが正常になったらテスト用の taint を削除し、レプリケーションが回復することを確認します。いずれかのチェックに失敗した場合は、対象をオフラインのままにし、ログと復旧ポイントを保持して、前述のロールバック手順を使用してください。一時的なトンネルを無効にし、テスト用の ID を廃棄してください。

```bash
kubectl --context "$CTX" get nodes -o wide
kubectl --context "$CTX" -n "$NS_SERVERS" get sts,pods,pvc -o wide
kubectl --context "$CTX" -n longhorn-system get volumes.longhorn.io
kubectl --context "$CTX" -n "$NS_SERVERS" get events --sort-by=.lastTimestamp
```

各実行について、バージョン、コマンドまたは操作、期待される結果と実際の結果、障害・検知・ボリュームのアタッチ・Readiness・再接続の UTC タイムスタンプ、およびフォローアップ Issue へのリンクを記録してください。[#1058](https://github.com/smallmiro/minecraft-server-manager/issues/1058) で結果を共有する前に、認証情報、アドレス、プレイヤー情報を伏せてください。
