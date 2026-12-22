# サーバーの起動と停止ガイド

このガイドでは、mcctl で管理する Minecraft サーバーの起動、停止、再起動のすべての方法をまとめています。

## 概要

サーバーのライフサイクルを管理する方法はいくつかあります。

| 方法 | 対象範囲 | 最適な用途 |
|--------|-------|----------|
| [mcctl CLI](#mcctl-cli-commands) | 個別のサーバーまたは全サーバー | 日常的な管理 |
| [Docker Compose](#docker-compose-direct) | インフラ全体または個別のコンテナ | 上級ユーザー |
| [Web Console](#web-console) | ブラウザ経由で個別のサーバー | 視覚的な管理 |
| [PM2](#pm2-service-management) | Management Console のサービス | コンソールのライフサイクル |
| [Auto-Scale](#auto-scale-mc-router) | プレイヤーのアクティビティに基づく自動起動・停止 | 手間のかからない運用 |
| [Kubernetes (k3s)](#kubernetes-k3s) | k3s クラスタ上のサーバー（mcctl 3.6.0 以降） | 複数ノードのホームラボ |

---

## mcctl CLI コマンド {#mcctl-cli-commands}

### インフラ全体を起動する

mc-router とすべての Minecraft サーバーを起動します。

```bash
mcctl up
```

これは `docker compose up -d` と同等です。mc-router と登録済みのすべてのサーバーを含むプラットフォーム全体を起動します。

### インフラ全体を停止する

すべてのサーバーと mc-router を停止します。

```bash
mcctl down
```

すべての mc-* コンテナを停止し、`docker compose down` を実行してコンテナを削除します。`minecraft-net` ネットワークは保持されます。

### 個別のサーバーを起動する

```bash
# 特定のサーバーを起動します
mcctl start myserver

# すべての Minecraft サーバーを起動します（mc-router は除く）
mcctl start --all
```

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--all` | `-a` | すべての Minecraft サーバーを起動します（ルーターを除く） |

### 個別のサーバーを停止する

```bash
# 特定のサーバーを停止します
mcctl stop myserver

# すべての Minecraft サーバーを停止します（mc-router は除く）
mcctl stop --all
```

| オプション | 短縮形 | 説明 |
|--------|-------|-------------|
| `--all` | `-a` | すべての Minecraft サーバーを停止します（ルーターを除く） |

### サーバーを再起動する

サーバーを再起動するには（例: 設定変更後）:

```bash
mcctl stop myserver && mcctl start myserver
```

サーバーが起動していない場合、`mcctl stop` は終了コード 2 で終了し、`&&` により起動がスキップされます。その場合は `mcctl start myserver` を単独で実行してください。`BACKUP_AUTO_ON_STOP=true` を設定している場合、`mcctl stop` を実行するたびにワールドもバックアップされます。

!!! tip "再起動が必要なタイミング"
    次の操作の後はサーバーを再起動する必要があります。

    - `config.env` の設定を変更したとき
    - `server.properties` を変更したとき
    - Mod やプラグインを追加・削除したとき
    - メモリ割り当てを変更したとき

### mc-router を個別に管理する

```bash
mcctl router start     # Start mc-router only
mcctl router stop      # Stop mc-router only
mcctl router restart   # Restart mc-router
```

プレイヤーがホスト名ルーティングでサーバーに接続するには、mc-router が起動している必要があります。

---

## Docker Compose（直接操作） {#docker-compose-direct}

Docker Compose コマンドを直接使いたい上級ユーザー向けです。すべてのコマンドはプラットフォームのルートディレクトリ（デフォルト: `~/minecraft-servers`）から実行してください。

### すべてを起動する

```bash
cd ~/minecraft-servers
docker compose up -d
```

### すべてを停止する

```bash
cd ~/minecraft-servers
docker compose down
```

### 個別のコンテナを起動・停止する

```bash
# 特定のサーバーコンテナーを起動します
docker compose up -d mc-myserver

# 特定のサーバーコンテナーを停止します
docker compose stop mc-myserver

# 特定のコンテナーを再起動します
docker compose restart mc-myserver
```

### コンテナのステータスを確認する

```bash
docker compose ps
```

!!! note "mcctl CLI の使用を推奨"
    Docker Compose コマンドを直接実行しても動作しますが、`mcctl` コマンドは mDNS 登録や compose ファイルの管理などの追加処理も行います。Docker Compose の直接実行は、トラブルシューティングや高度なシナリオで必要な場合にのみ使用してください。

---

## Web Console

Management Console は、`http://localhost:5000` でサーバー管理用のブラウザベースのインターフェースを提供します。

### 前提条件

Management Console がインストールされ、起動している必要があります。

```bash
mcctl console init       # First-time setup
mcctl console service start --console   # Start mcctl-api and the console
```

### Web UI によるサーバー操作

**Dashboard** では、各サーバーの行にクイックアクションボタンが表示されます。

| ボタン | 動作 | 使用可能な状態 |
|--------|--------|----------------|
| Start | サーバーを起動します | サーバーが停止中 |
| Console | サーバーのコンソールページを開きます | サーバーが稼働中 |
| Stop | グレースフルシャットダウンします（事前に確認あり） | サーバーが稼働中 |
| Restart | 停止してから起動します（事前に確認あり） | サーバーが稼働中 |

### サーバー詳細ページ

サーバーカードをクリックすると、詳細な操作画面にアクセスできます。

1. サーバー操作セクションの **Start/Stop/Restart** ボタン
2. **Console Panel** - `stop` を含む RCON コマンドを実行してサーバーを停止できます
3. **Real-time Status** - SSE ベースのリアルタイムなステータス更新（ポーリングなし）

### REST API

プログラムから操作する場合は、API エンドポイントを使用してください。

```bash
# サーバーを起動します
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/start

# サーバーを停止します
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/stop

# サーバーを再起動します
curl -X POST -H "X-API-Key: <key>" http://localhost:5001/api/servers/myserver/restart
```

認証の詳細については [API Reference](../api/index.md) を参照してください。

---

## PM2 によるサービス管理 {#pm2-service-management}

PM2 が管理するのは Management Console のサービス（mcctl-api と mcctl-console）であり、Minecraft サーバー自体ではありません。

### コンソールサービスのコマンド

```bash
# Management Console サービスを起動します
mcctl console service start

# Management Console サービスを停止します
mcctl console service stop

# Management Console サービスを再起動します
mcctl console service restart

# サービスのステータスを確認します
mcctl console service status
```

mcctl-api とコンソールの両方がインストールされている場合、`--api` や `--console` を指定せずに `start`、`stop`、`restart` を実行すると、対象のサービスを尋ねられます。ターミナルがない場合は失敗します。スクリプトでは `--console`（mcctl-api とコンソール。`stop` の場合はコンソールのみ）または `--api`（mcctl-api のみ。`stop` の場合は両方のサービス）を指定してください。

### PM2 コマンドの直接実行

```bash
# 管理対象のすべてのプロセスを表示します
pm2 list

# ログを表示します
pm2 logs mcctl-api
pm2 logs mcctl-console

# サービスを再起動します
pm2 restart mcctl-api
pm2 restart mcctl-console
```

!!! warning "PM2 と Minecraft サーバーの違い"
    PM2 が管理するのは **Management Console**（API + Web UI）であり、Minecraft サーバーではありません。Minecraft サーバーは Docker コンテナで管理されます。

---

## Auto-Scale（mc-router） {#auto-scale-mc-router}

mc-router は、プレイヤーのアクティビティに基づくサーバーの自動起動・停止に対応しています。リソースを最適化するための推奨される方法です。

### 仕組み

1. **Auto-Scale Up**: スリープ中のサーバーのホスト名にプレイヤーが接続すると、mc-router が Docker コンテナを自動的に起動します
2. **Auto-Scale Down**: 設定されたアイドルタイムアウトの間プレイヤーがいない場合、mc-router がコンテナを停止します

```
Player connects → mc-router detects → Docker container starts → Player joins
                                                                    ↓
                                                          No players for 10m
                                                                    ↓
                                                    mc-router stops container
```

### 設定

オートスケールの設定は、`<root>/docker-compose.yml` 内の `router` サービスの `environment:` にあります。

```yaml
  router:
    environment:
      AUTO_SCALE_UP: "true"            # Start a stopped server when a player connects
      AUTO_SCALE_DOWN: "true"          # Stop idle servers
      AUTO_SCALE_DOWN_AFTER: "10m"     # Idle timeout before stopping (1m, 5m, 10m, 30m, 1h)
      DOCKER_TIMEOUT: "120s"           # Container start timeout (Go time.Duration: 120s, 2m)
      AUTO_SCALE_ASLEEP_MOTD: "§e§lServer is sleeping§r\n§7Connect to wake up!"   # MOTD of a stopped server
```

変更を反映するには `mcctl router start` を実行します（`docker compose up -d router` によりコンテナが再作成されます）。`mcctl router restart` では古い値のままです。`mcctl upgrade` はルーターのイメージタグの変更と不足しているキー（`group_add`、`logging`、`io.mcctl.role` ラベル、PROXY 環境変数のエントリ）の追加のみを行い、既存の値は変更しないため、これらの編集はアップグレード後も維持されます。

!!! note "新しいイメージと停止中のサーバー"
    mc-router はスリープ中のサーバーの既存コンテナを起動するため、`mcctl update` で新しいイメージを取得した後も、停止中のサーバーはコンテナが再作成されるまで古いイメージで起動し続けます。`mcctl update` はこの再作成を提案します（[`mcctl update`](../cli/commands.md#mcctl-update) を参照）。手動で行う場合は、プラットフォームディレクトリから `docker compose up --no-start --no-deps mc-<server>` を実行してください。

### プレイヤーから見た動作

オートスケールが有効な場合:

- **スリープ中のサーバー**: プレイヤーにはカスタム MOTD が表示され、再接続を求められます
- **起動中のサーバー**: コンテナが起動するまでプレイヤーはしばらく待機します（通常 30〜120 秒）
- **稼働中のサーバー**: 通常どおりプレイでき、手動で起動したサーバーとの違いはありません

!!! tip "接続時の自動起動"
    オートスケールを有効にすると、サーバーを手動で起動する必要はありません。プレイヤーが接続するだけでサーバーが自動的に起動します。

---

## Kubernetes（k3s） {#kubernetes-k3s}

!!! info "mcctl 3.6.0 以降が必要"
    Kubernetes ランタイムは mcctl **3.6.0** から利用できます。それより前のバージョンが管理できるのは Docker Compose のみです。このランタイムはプレビュー版で、k3s と MicroK8s で実地テストしています。このセクションでは k3s を使います。デフォルトは引き続き Docker Compose です。

Kubernetes では管理 API がクラスタ内で動作し、すべての `mcctl` コマンドはこの API を経由します。mc-router は Deployment として動作し、各 Minecraft サーバーはレプリカ数が 0 と 1 の間で切り替わる StatefulSet で、ワールドはそれぞれ Longhorn ボリュームに残ります。アーキテクチャとノードのサイジングについては [Kubernetes の導入前の準備](../getting-started/kubernetes-prerequisites.md) を参照してください。

### 1. k3s クラスタを構築する {#k3s-cluster-setup}

実地テストでは、Ubuntu 24.04 amd64 のノード上で k3s v1.37.4+k3s1、2 レプリカの Longhorn 1.13.1、L2 モードの MetalLB 0.16.2 を使用しました。mcctl を試すだけなら 1 ノードで十分です。ワーカー停止のテストには 2 ノード以上が必要です。

**全ノード。** 各ノードに一意のホスト名を付け、Longhorn に必要な iSCSI と NFS のクライアントをインストールします。

```bash
sudo apt-get update
sudo apt-get install -y open-iscsi nfs-common
sudo systemctl enable --now iscsid
```

**最初のノード（サーバー）。** ゲーム用のアドレスは MetalLB が提供するため、組み込みの ServiceLB を無効にして k3s をインストールします。管理用 PC がこのノードに DNS 名でアクセスする場合は、`--tls-san <dns-name>` を追加してください。最後のコマンドで参加用トークンが表示されます。

```bash
curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION=v1.37.4+k3s1 sh -s - server --disable=servicelb
sudo k3s kubectl get nodes
sudo cat /var/lib/rancher/k3s/server/node-token
```

**その他のノード（エージェント）。** サーバーのアドレスとトークンを指定して参加させます。

```bash
curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION=v1.37.4+k3s1 \
  K3S_URL=https://192.0.2.10:6443 K3S_TOKEN='<node-token>' sh -
```

サーバーで `sudo k3s kubectl get nodes -o wide` を実行し、すべてのノードが `Ready` になるまで待ちます。

**管理用 PC。** kubectl、Helm 3.18 以降または 4、Python 3 と PyYAML、Node.js 22、Docker Buildx を備えた Linux または WSL の Bash シェルを使います。サーバー上の kubeconfig は root しか読み取れないため、一時ファイルを経由してコピーします。サーバーノードで次を実行します。

```bash
sudo install -m 600 -o "$USER" /etc/rancher/k3s/k3s.yaml ~/k3s.yaml
```

管理用 PC で次を実行します。`user@192.0.2.10` は自分のアカウントとサーバーのアドレスに置き換えてください。

```bash
mkdir -p ~/.kube
scp user@192.0.2.10:k3s.yaml ~/.kube/k3s.yaml && ssh user@192.0.2.10 rm k3s.yaml
chmod 600 ~/.kube/k3s.yaml
sed -i 's/127.0.0.1/192.0.2.10/' ~/.kube/k3s.yaml
export KUBECONFIG=~/.kube/k3s.yaml
kubectl config rename-context default k3s
export CTX=k3s
kubectl --context "$CTX" get nodes -o wide
```

k3s は自身の kubeconfig 内の証明書を更新します。kubectl が証明書の期限切れを報告した場合は、ファイルをもう一度コピーしてください。

**ストレージとゲーム用アドレス。** 管理用 PC から Longhorn と MetalLB をインストールします。Longhorn のレプリカ数は、ストレージノード数に合わせて最大 3 まで設定します（1 ノードの場合は `1`）。MetalLB には DHCP の範囲外の空きアドレス範囲を割り当て、そのうち 1 つを mc-router 用に予約します。

```bash
helm repo add longhorn https://charts.longhorn.io
helm repo add metallb https://metallb.github.io/metallb
helm repo update
helm install longhorn longhorn/longhorn --kube-context "$CTX" \
  --namespace longhorn-system --create-namespace --version 1.13.1 \
  --set persistence.defaultClassReplicaCount=2
helm install metallb metallb/metallb --kube-context "$CTX" \
  --namespace metallb-system --create-namespace --version 0.16.2
kubectl --context "$CTX" -n metallb-system rollout status deploy/metallb-controller
kubectl --context "$CTX" apply -f - <<'EOF'
apiVersion: metallb.io/v1beta1
kind: IPAddressPool
metadata: {name: lan, namespace: metallb-system}
spec:
  addresses: [192.0.2.12-192.0.2.15]
---
apiVersion: metallb.io/v1beta1
kind: L2Advertisement
metadata: {name: lan, namespace: metallb-system}
spec:
  ipAddressPools: [lan]
EOF
```

`*.games.example.org` のようなワイルドカード DNS レコード、またはサーバーごとのレコードを予約したアドレス（ここでは `192.0.2.12`）に向け、プレイヤーからの TCP 25565 を許可します。続いて [管理用 PC を確認する](../getting-started/kubernetes-prerequisites.md#3-管理用-pc-を確認する) の確認を実行します。すべてのノードが Ready で、Longhorn がレプリカを配置でき、MetalLB のプールと広告設定が一致していれば次に進みます。

### 2. mcctl をインストールして接続する {#k3s-install-mcctl}

CLI とイメージには同じバージョンの mcctl を使います。リリースタグから API とコンソールのイメージをビルドし、ノードから読み取れるレジストリにプッシュして、CLI は npm からインストールします。

```bash
git clone --branch v3.6.0 --depth 1 https://github.com/smallmiro/minecraft-server-manager.git mcctl-k8s
cd mcctl-k8s
export MCCTL_SRC="$PWD" PREFIX=registry.example.org/mcctl TAG=3.6.0
bash deploy/kubernetes/images/build.sh
docker push "$PREFIX/api:$TAG"
docker push "$PREFIX/console:$TAG"
npm install -g @minecraft-docker/mcctl@3.6.0
mcctl --version
```

arm64 ノードの場合は、ビルド前に `export PLATFORM=linux/arm64` を実行します。レジストリがない場合はプッシュを省略し、`docker save -o mcctl-images.tar "$PREFIX/api:$TAG" "$PREFIX/console:$TAG"` を実行してファイルを各ノードにコピーし、そこで `sudo k3s ctr images import mcctl-images.tar` を実行してください。

認証情報と名前空間を作成します。各ファイルは末尾に改行のない 1 行にする必要があります。コンソールのパスワードは、大文字・小文字・数字を含む 8～128 文字にします。認証シークレットはアップグレード後も変更しないでください。

```bash
export KEYDIR="$HOME/.config/mcctl-k3s"
install -d -m 700 "$KEYDIR"
openssl rand -hex 32 | tr -d '\n' > "$KEYDIR/api-key"
openssl rand -hex 32 | tr -d '\n' > "$KEYDIR/auth-secret"
printf '%s' 'admin@example.org' > "$KEYDIR/email"
read -rsp 'Console admin password: ' PW && printf '%s' "$PW" > "$KEYDIR/password"; unset PW; echo
chmod 600 "$KEYDIR"/*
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

サイト固有の値を書き出してチャートをインストールします。`router.address` は予約した MetalLB のアドレス、`router.domain` はそのアドレスに向けた DNS ゾーンです。1 回目の `install.py` はプリフライトで、`--apply` を付けるとインストールします。`check_access.py` の出力は `Namespace RBAC checks passed` で終わるはずです。

```bash
cd "$MCCTL_SRC/deploy/kubernetes"
cat > site.yaml <<'EOF'
namespaces: {control: mc-control, console: mc-console, servers: mc-servers}
storage: {className: longhorn, worldSize: 10Gi}
images:
  api: registry.example.org/mcctl/api:3.6.0
  console: registry.example.org/mcctl/console:3.6.0
router: {address: 192.0.2.12, domain: games.example.org, idleAfter: 10m}
management: {ingress: false, apiUrl: http://127.0.0.1:5001, consoleUrl: http://127.0.0.1:5000}
EOF
python3 -B install.py --context "$CTX" -f site.yaml
python3 -B install.py --context "$CTX" -f site.yaml --apply
python3 -B check_access.py --context "$CTX" --control "$NS_CONTROL" \
  --console "$NS_CONSOLE" --servers "$NS_SERVERS"
```

管理サービスは非公開（ClusterIP）です。各ポートフォワードは別々のターミナルで、そこで `KUBECONFIG` と `CTX` を設定してから実行します。

```bash
kubectl --context "$CTX" -n mc-control port-forward svc/mcctl-api 5001:5001
```

```bash
kubectl --context "$CTX" -n mc-console port-forward svc/mcctl-console 5000:5000
```

最初のシェルに戻り、mcctl の接続先をクラスタにします。

```bash
export MCCTL_RUNTIME=kubernetes
export MCCTL_API_URL=http://127.0.0.1:5001
export MCCTL_API_KEY="$(cat "$KEYDIR/api-key")"
mcctl capabilities
```

`mcctl capabilities` は `Runtime: kubernetes`、サポートされる機能、ゲーム用ドメイン、ルーターのアドレスを表示します。`http://127.0.0.1:5000/login` を開き、管理者のメールアドレスとパスワードでコンソールにサインインします。

| 変数 | 値 |
|----------|-------|
| `MCCTL_RUNTIME` | `kubernetes` にすると、すべてのコマンドが管理 API に送られます。ローカルの Compose 環境を再び管理するには、設定を解除するか `docker-compose` を指定します。 |
| `MCCTL_API_URL` | API のオリジン。HTTPS を使います。平文の HTTP は、ポートフォワードなどのループバックに限り使えます。認証情報、クエリ、フラグメントは指定できません。 |
| `MCCTL_API_KEY` | Secret `mcctl-api` の `api-key` の値です。 |

クラスタに対して `mcctl` を実行するすべてのシェルで、この 3 つの変数を設定してください。ポートフォワードの代わりに外部から HTTPS でアクセスする場合は、[デプロイして権限を確認する](../getting-started/kubernetes.md#3-デプロイして権限を確認する) を参照してください。

### 3. k3s でサーバーを起動・停止する {#k3s-start-stop}

先に Minecraft EULA を確認して同意してください。コマンドは Compose の場合と同じですが、それぞれ API を介して 1 台のサーバーを操作します。

```bash
mcctl create survival --type VANILLA --version 1.21.1 --memory 2G --no-start
mcctl start survival
mcctl status survival
mcctl logs survival --lines 50
mcctl exec survival list
mcctl restart survival
mcctl stop survival
```

`mcctl stop` は `mc-survival` StatefulSet を 0 にスケールし、ワールドのクレームは `Bound` のまま保持します。プレイヤーは `survival.games.example.org:25565` に接続します。mc-router は接続時にサーバーを起動し、プレイヤーがいない状態が `router.idleAfter`（デフォルト `10m`）続くと 0 にスケールします。変更するには `site.yaml` を編集して `install.py --apply` を再実行します。障害が起きたノードの復旧にかかる時間より長く設定してください。Web コンソールからも同じようにサーバーを起動、停止、再起動できます。

| Docker Compose の場合 | k3s の場合 |
|-------------------|--------|
| `mcctl up` / `mcctl down` | 利用できません。チャートが mc-router、API、コンソールを稼働させ続けます。クラスタをシャットダウンするには、[アップグレードと復旧](../getting-started/kubernetes.md#アップグレードと復旧) の手順に従ってください。 |
| `mcctl start --all` / `mcctl stop --all` | 利用できません。コマンドごとにサーバーを 1 台指定します。 |
| `mcctl router restart` | `kubectl --context "$CTX" -n mc-control rollout restart deploy/mc-router` |
| `mcctl console service restart` | `kubectl --context "$CTX" -n mc-console rollout restart deploy/mcctl-console`（API は `mc-control` の `deploy/mcctl-api` です） |
| `mcctl console init` / `mcctl console user` | 利用できません。最初のアカウントは管理者用の Secret から作成されます。ユーザーは Web コンソールで管理します。 |

サポートされないコマンドは、ローカルホストにフォールバックせず `Unsupported Kubernetes operation` で失敗します。クラスタがサポートする機能は `mcctl capabilities` で確認してください。ワールドの移行、バックアップ、マップ、トンネル、アップグレードについては [Kubernetes で mcctl をインストールして管理する](../getting-started/kubernetes.md) を参照してください。

---

## クイックリファレンス

### よくあるシナリオ

=== "すべてを起動"

    ```bash
    mcctl up
    ```

=== "すべてを停止"

    ```bash
    mcctl down
    ```

=== "1 台のサーバーを再起動"

    ```bash
    mcctl stop myserver && mcctl start myserver
    ```

=== "全サーバーのみ起動"

    ```bash
    mcctl start --all
    ```

=== "全サーバーのみ停止"

    ```bash
    mcctl stop --all
    ```

### コマンド一覧

| タスク | コマンド |
|------|---------|
| すべてを起動（ルーター + サーバー） | `mcctl up` |
| すべてを停止 | `mcctl down` |
| 1 台のサーバーを起動 | `mcctl start <name>` |
| 1 台のサーバーを停止 | `mcctl stop <name>` |
| 全サーバーを起動（ルーターを除く） | `mcctl start --all` |
| 全サーバーを停止（ルーターを除く） | `mcctl stop --all` |
| mc-router のみ起動 | `mcctl router start` |
| mc-router のみ停止 | `mcctl router stop` |
| mc-router を再起動 | `mcctl router restart` |
| コンソールサービスを起動 | `mcctl console service start` |
| コンソールサービスを停止 | `mcctl console service stop` |

Kubernetes で異なるコマンドについては、[k3s でサーバーを起動・停止する](#k3s-start-stop) を参照してください。

### インフラとサーバーの違い

インフラ用コマンドとサーバー用コマンドの違いを理解しておきましょう。

| 対象範囲 | 起動 | 停止 | 影響範囲 |
|-------|-------|------|-----------------|
| **インフラ全体** | `mcctl up` | `mcctl down` | mc-router + 全サーバー |
| **全サーバー** | `mcctl start --all` | `mcctl stop --all` | すべての Minecraft サーバー（ルーターを除く） |
| **単一サーバー** | `mcctl start <name>` | `mcctl stop <name>` | 1 台の Minecraft サーバー |
| **ルーターのみ** | `mcctl router start` | `mcctl router stop` | mc-router のみ |
| **コンソールサービス** | `mcctl console service start` | `mcctl console service stop` | API + Web UI（PM2） |

## 関連項目

- [CLI コマンドリファレンス](../cli/commands.md) - コマンドの完全なリファレンス
- [ネットワークガイド](../advanced/networking.md) - ホスト名ルーティングと DNS
- [Web Console ガイド](../console/web-console.md) - Web UI の詳細
- [API リファレンス](../api/index.md) - REST API エンドポイント
- [Kubernetes で mcctl をインストールして管理する](../getting-started/kubernetes.md) - k3s または MicroK8s での移行、バックアップ、アップグレード
