# k3s で mcctl を動かす

!!! info "mcctl 3.6.0 以降が必要"
    Kubernetes ランタイムは mcctl **3.6.0** から利用できます。それより前のバージョンが管理できるのは Docker Compose のみです。k3s と MicroK8s で実地テストしています。このガイドでは k3s を使います。デフォルトは引き続き Docker Compose です。

Kubernetes では管理 API がクラスタ内で動作し、すべての `mcctl` コマンドはこの API を経由します。mc-router は Deployment として動作し、各 Minecraft サーバーはレプリカ数が 0 と 1 の間で切り替わる StatefulSet で、ワールドはそれぞれ Longhorn ボリュームに残ります。アーキテクチャとノードのサイジングについては [Kubernetes の導入前の準備](../getting-started/kubernetes-prerequisites.md) を参照してください。

## 1. k3s クラスタを構築する {#k3s-cluster-setup}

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

**管理用 PC。** kubectl、Helm 3.18 以降または 4、Python 3 と PyYAML、Node.js 22、curl を備えた Linux または WSL の Bash シェルを使います。サーバー上の kubeconfig は root しか読み取れないため、一時ファイルを経由してコピーします。サーバーノードで次を実行します。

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

## 2. mcctl をインストールして接続する {#k3s-install-mcctl}

mcctl 3.6.2 からは、リリースごとに API とコンソールのイメージ（amd64、arm64）と Helm チャートを GitHub Container Registry に公開しているため、リポジトリの取得やビルドは不要です。CLI は npm からインストールし、同じバージョンのインストールスクリプト 3 つをダウンロードします。チャートは自身のバージョンのイメージを固定するため、CLI とチャートのバージョンをそろえてください。

```bash
export MCCTL_VERSION=3.7.0 MCCTL_DIR="$HOME/mcctl-k8s" CHART=oci://ghcr.io/smallmiro/charts/mcctl
npm install -g "@minecraft-docker/mcctl@$MCCTL_VERSION"
mcctl --version
install -d "$MCCTL_DIR" && cd "$MCCTL_DIR"
for f in install.py check_access.py stage.py; do
  curl -fsSLO "https://raw.githubusercontent.com/smallmiro/minecraft-server-manager/v$MCCTL_VERSION/deploy/kubernetes/$f"
done
```

ノードは認証なしで `ghcr.io/smallmiro/mcctl/api` と `ghcr.io/smallmiro/mcctl/console` を取得します。プライベートレジストリやオフラインのクラスタでは、リリースタグから `deploy/kubernetes/images/build.sh` でイメージをビルドしてレジストリにプッシュし、`site.yaml` で `images.api` と `images.console` を指定してください。mcctl 3.6.0 と 3.6.1 はイメージとチャートを公開していません。これらのバージョンでは、リリースタグを取得してイメージをビルドし、`deploy/kubernetes` で `install.py` を実行してください。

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
cd "$MCCTL_DIR"
cat > site.yaml <<'EOF'
namespaces: {control: mc-control, console: mc-console, servers: mc-servers}
storage: {className: longhorn, worldSize: 10Gi}
router: {address: 192.0.2.12, domain: games.example.org, idleAfter: 10m}
management: {ingress: false, apiUrl: http://127.0.0.1:5001, consoleUrl: http://127.0.0.1:5000}
EOF
python3 -B install.py --context "$CTX" --chart "$CHART" --version "$MCCTL_VERSION" -f site.yaml
python3 -B install.py --context "$CTX" --chart "$CHART" --version "$MCCTL_VERSION" -f site.yaml --apply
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

## 3. k3s でサーバーを起動・停止する {#k3s-start-stop}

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

Docker ホスト 1 台で運用する場合は [起動と停止](server-management.md) を参照してください。
