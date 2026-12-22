# k3s と MicroK8s の導入前の準備

既存の Kubernetes（K8s）クラスタで Minecraft Java 版のサーバーを運用する手順です。**k3s** と **MicroK8s** のどちらでも始められます。Docker ホスト 1 台で運用する場合は、[クイックスタート](quickstart.md)または [Windows のセットアップ](windows.md)をご覧ください。

!!! note "mcctl 3.6.0 以降が必要（プレビュー）"
    Kubernetes ランタイムは mcctl **3.6.0** から利用できます。API とコンソールのイメージは、CLI と同じリリースタグ（例: [`v3.6.0`](https://github.com/smallmiro/minecraft-server-manager/tree/v3.6.0)）からビルドします。k3s の手順をコマンド付きで確認するには [Kubernetes (k3s)](../usage/server-management.md#kubernetes-k3s) を参照してください。Windows インストーラーは Docker Compose 環境を構築します。クラスタの構築とノードの参加は管理者が行ってください。

## 管理操作とゲーム接続の経路

![ブラウザーからは mcctl-console を経由して mcctl-api に、プレイヤーからは mc-router を経由してゲームサーバーに接続します。](../assets/images/kubernetes-architecture.png)

**管理操作**　ブラウザーで `mc-console` のコンソールを開くと、コンソールが `mc-control` の API を呼び出します。管理者の CLI は同じ API を直接呼び出します。図の破線は、API が Kubernetes を介してゲームサーバーを管理する経路です。

**ゲーム接続**　プレイヤーは TCP 25565 で `mc-control` の `mc-router` に接続します。ルーターはホスト名から `mc-servers` 内の接続先を選びます。プレイヤーがいないときは Pod を停止し、接続時に起動できます。ワールドは Longhorn ボリュームに残ります。バックアップ、復元、マップ生成用の Job も `mc-servers` で実行されます。

## 1. ディストリビューションを選ぶ

インストールの確認には 1 ノードでも十分です。ワーカーノードの障害試験では、コントロールプレーンとルーターを稼働させたまま、ストレージのレプリカ 2 個を別々のノードに配置します。残ったノードでゲームを実行できるだけのリソースを確保してください。マシンが 2 台あっても、コントロールプレーンの可用性が保証されるわけではありません。

| 項目 | k3s | MicroK8s |
|---|---|---|
| 導入手順 | [ホスト要件](https://docs.k3s.io/installation/requirements)と[インストールおよびノードの参加](https://docs.k3s.io/quick-start) | [Snap のインストール](https://canonical.com/microk8s/docs/getting-started)と[ノードの参加](https://canonical.com/microk8s/docs/clustering) |
| 制御ノードでの確認 | `sudo k3s kubectl get nodes` を実行します。MetalLB を使う場合は、すべての k3s サーバーで `--disable=servicelb` を指定して [ServiceLB を無効化](https://docs.k3s.io/networking/networking-services)します。 | `sudo microk8s status --wait-ready` と `sudo microk8s kubectl get nodes` を実行します。DNS と RBAC の状態を確認し、無効なものを `sudo microk8s enable dns` と `sudo microk8s enable rbac` で有効にします。 |
| ストレージ | 配置先となる全ノードでマウント伝播と iSCSI を確認します。 | Longhorn の導入前に kubelet のルートディレクトリを確認します。検証時の Snap 環境では `csi.kubeletRootDir=/var/snap/microk8s/common/var/lib/kubelet` を使用しました。 |

認可方式の変更やロードバランサーの置き換えは他のワークロードにも影響します。既存のアクセス権と Service を先に確認してください。MicroK8s の検証では `AlwaysAllow` によってルーターが StatefulSet 全体を変更できる状態でした。[RBAC を有効にし](https://canonical.com/microk8s/docs/services-and-ports)、クラスタが正常に戻ってから mcctl を導入してください。

**構成例**　[検証に使ったノード](https://github.com/smallmiro/minecraft-server-manager/issues/1058)は 2 台で、各ノードに Ubuntu 24.04 amd64、4 vCPU、メモリ 8 GiB、仮想ディスク 70 GiB を割り当てました。同時に稼働するゲーム、ストレージのレプリカ、復元用の一時コピーを考慮して容量を決めてください。他の Kubernetes ディストリビューションは未検証です。

## 2. ストレージとゲーム接続先を準備する

- 配置先となる全ノードで iSCSI と NFS クライアントが動作することを確認し、[Longhorn](https://longhorn.io/docs/1.13.1/deploy/install/) を導入します。Ubuntu では `open-iscsi`、`nfs-common`、`iscsid` サービスを確認します。テスト用の ReadWriteOnce（RWO）ボリュームをマウントできることと、ReadWriteMany（RWX）ボリュームをノード間で共有できることを確認します。
- チャートの既定の容量は API の状態保存用に 2 GiB、コンソールの認証用に 1 GiB、ワールドごとに 10 GiB、アーカイブとマップの共有領域に 20 GiB です。レプリカの実際の配置とディスクの空き容量を確認します。API が Job と StatefulSet を作成できる `mc-servers` には、信頼できないワークロードを配置しないでください。
- [MetalLB を L2 モードで構成](https://metallb.io/configuration/)します。DHCP の配布範囲外に `IPAddressPool` を作り、対応する `L2Advertisement` を設定します。未使用のアドレスを 1 つ予約し、`survival.games.example.org` と `creative.games.example.org` を自分のドメインに置き換えて、両方の名前が予約したアドレスを指すようにします。対象クライアントからの TCP 25565 を許可し、RCON は外部に公開しないでください。

## 3. 管理用 PC を確認する

Linux または WSL の Bash で、対象クラスタの kubeconfig を使います。kubectl、Helm 3.18 以降または 4、Python 3 と PyYAML、Git、Node.js 22、pnpm 9、イメージ作成用の Docker Buildx が必要です。名前空間内にリソースを作成する権限と、検証時にサービスアカウントとして操作する権限も必要です。

```bash
kubectl config get-contexts
export CTX=lab  # 対象のコンテキストに置き換えてください。
kubectl --context "$CTX" get nodes -o wide
kubectl --context "$CTX" -n kube-system get pods
kubectl --context "$CTX" get storageclass longhorn
kubectl --context "$CTX" -n longhorn-system get nodes.longhorn.io
kubectl --context "$CTX" -n metallb-system get ipaddresspools,l2advertisements
helm version --short
python3 -c 'import yaml'
docker buildx version
```

ノードが Ready で、ネットワークと DNS の Pod が正常に動作し、Longhorn がレプリカを配置でき、アドレスプールと広告設定が一致していれば次に進めます。例ではインフラ用の既定の名前空間を使っています。クラスタに合わせて変更してください。

[次へ — Kubernetes に mcctl をインストールして管理する](kubernetes.md)
