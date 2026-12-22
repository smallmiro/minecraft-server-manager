# k3s와 MicroK8s 설치 전 준비

Minecraft Java 서버를 기존 Kubernetes(K8s) 클러스터에서 운영하려면 **k3s**와 **MicroK8s** 중 하나를 선택하세요. Docker 호스트 한 대에서 시작하려면 [빠른 시작](quickstart.md)이나 [Windows 설치](windows.md)를 참고하세요.

!!! note "mcctl 3.6.0 이상 필요 (미리보기)"
    Kubernetes 런타임은 mcctl **3.6.0**부터 포함됩니다. API·콘솔 이미지는 CLI와 같은 릴리스 태그(예: [`v3.6.0`](https://github.com/smallmiro/minecraft-server-manager/tree/v3.6.0))에서 빌드합니다. k3s 명령을 단계별로 보려면 [Kubernetes (k3s)](../usage/server-management.ko.md#kubernetes-k3s)를 참고하세요. Windows 설치 프로그램은 Docker Compose 환경을 구성합니다. 클러스터 설치와 노드 가입은 운영자가 진행합니다.

## 관리 요청과 게임 접속 경로

![브라우저는 mcctl-console을 통해 mcctl-api에 연결하고 플레이어는 mc-router를 통해 게임 서버에 접속합니다.](../assets/images/kubernetes-architecture.png)

**관리 경로**는 그림 위쪽입니다. 브라우저로 `mc-console`의 콘솔을 열면 콘솔이 `mc-control`의 관리 API를 호출합니다. 관리자 PC의 CLI는 같은 API를 직접 호출합니다. 점선은 API가 Kubernetes를 통해 게임 서버를 관리하는 경로입니다.

**게임 접속 경로**는 그림 아래쪽입니다. 플레이어가 `mc-control`의 `mc-router`에 TCP 25565로 접속하면 호스트명에 따라 `mc-servers`의 게임 서버가 선택됩니다. 접속자가 없을 때 Pod가 정지해도 월드는 Longhorn 볼륨에 남습니다. 다시 접속하면 서버가 시작됩니다. 백업·복원·지도 생성 작업도 같은 네임스페이스에서 실행됩니다.

## 1. 배포판 선택

설치 시험은 노드 한 대로도 가능합니다. 워커 장애까지 시험하려면 제어 노드와 라우터가 계속 작동하도록 배치하고 서로 다른 노드에 복제본을 하나씩 둡니다. 남은 노드에서 게임을 실행할 수 있도록 여유 자원을 확보하세요. 두 대만으로 제어 영역의 고가용성이 보장되지는 않습니다.

| 구분 | k3s | MicroK8s |
|---|---|---|
| 처음 설치할 때 | [호스트 요구 사항](https://docs.k3s.io/installation/requirements)과 [설치 및 노드 가입](https://docs.k3s.io/quick-start) | [snap 설치](https://canonical.com/microk8s/docs/getting-started)와 [클러스터 가입](https://canonical.com/microk8s/docs/clustering) |
| 제어 노드에서 확인 | `sudo k3s kubectl get nodes`를 실행합니다. MetalLB를 쓸 때는 모든 k3s 서버에 `--disable=servicelb`를 적용해 [ServiceLB를 끕니다](https://docs.k3s.io/networking/networking-services). | `sudo microk8s status --wait-ready`와 `sudo microk8s kubectl get nodes`를 실행합니다. DNS와 RBAC를 확인하고 꺼진 항목은 `sudo microk8s enable dns`와 `sudo microk8s enable rbac`로 켭니다. |
| 스토리지 준비 | 볼륨을 사용할 모든 노드에서 마운트 전파와 iSCSI를 확인합니다. | Longhorn 설치 전에 kubelet 루트를 확인합니다. 실증에 사용한 snap에서는 `csi.kubeletRootDir=/var/snap/microk8s/common/var/lib/kubelet`을 지정했습니다. |

권한 설정이나 로드 밸런서를 변경하면 다른 워크로드에도 영향을 줍니다. 기존 접근 권한과 Service부터 확인하세요. MicroK8s 실증에서 `AlwaysAllow` 설정은 라우터에 StatefulSet 전체의 수정 권한까지 허용했습니다. [RBAC를 활성화](https://canonical.com/microk8s/docs/services-and-ports)하고 클러스터가 정상으로 돌아온 뒤 mcctl을 설치하세요.

**장비 구성 예시**로 [실증 환경](https://github.com/smallmiro/minecraft-server-manager/issues/1058)에서는 Ubuntu 24.04 amd64 노드 두 대에 각각 4 vCPU, 메모리 8 GiB, 가상 디스크 70 GiB를 할당했습니다. 실제 용량은 동시 실행할 게임 수, 스토리지 복제본, 복원용 임시 복사본에 맞춰 정하세요. 다른 Kubernetes 배포판은 아직 검증하지 않았습니다.

## 2. 스토리지와 게임 주소 준비

- 볼륨을 사용할 모든 노드에 iSCSI와 NFS 클라이언트를 준비하고 [Longhorn](https://longhorn.io/docs/1.13.1/deploy/install/)을 설치합니다. Ubuntu에서는 `open-iscsi`, `nfs-common` 패키지와 `iscsid` 서비스를 확인합니다. 시험용 단일 노드 쓰기 볼륨(RWO)을 마운트하고 여러 노드에서 공유 쓰기 볼륨(RWX)을 사용할 수 있는지 확인합니다.
- 차트 기본값은 API 상태 2 GiB, 콘솔 인증 1 GiB, 월드당 10 GiB, 백업·지도 공유 공간 20 GiB입니다. 실제 복제본 위치와 디스크 여유 공간을 확인합니다. API가 Job과 StatefulSet을 만들 수 있는 `mc-servers`에는 신뢰한 워크로드만 배포하세요.
- [MetalLB의 L2 모드](https://metallb.io/configuration/)에서 DHCP 범위 밖의 `IPAddressPool`과 해당 풀의 `L2Advertisement`를 구성합니다. 풀에서 사용하지 않는 IP 하나를 예약합니다. 보유한 도메인으로 `survival.games.example.org`와 `creative.games.example.org`처럼 이름 두 개를 만들어 같은 IP를 가리키도록 설정하세요. 허용할 클라이언트에 TCP 25565를 열고 RCON은 내부에서만 사용합니다.

## 3. 관리자 PC 점검

대상 클러스터의 kubeconfig를 준비하고 Linux 또는 WSL의 Bash에서 실행하세요. kubectl, Helm 3.18 이상 또는 4, PyYAML을 설치한 Python 3, Git, Node.js 22, pnpm 9, 이미지 빌드용 Docker Buildx가 필요합니다. 네임스페이스 리소스를 설치하고 권한 검사에서 서비스 계정을 가장할 수 있어야 합니다.

```bash
kubectl config get-contexts
export CTX=lab  # 대상 컨텍스트 이름으로 바꾸세요.
kubectl --context "$CTX" get nodes -o wide
kubectl --context "$CTX" -n kube-system get pods
kubectl --context "$CTX" get storageclass longhorn
kubectl --context "$CTX" -n longhorn-system get nodes.longhorn.io
kubectl --context "$CTX" -n metallb-system get ipaddresspools,l2advertisements
helm version --short
python3 -c 'import yaml'
docker buildx version
```

노드가 Ready이고 네트워크와 DNS Pod가 정상인지 확인합니다. Longhorn이 복제본을 배치할 수 있고 MetalLB의 주소 풀과 광고 설정이 연결돼 있으면 다음 단계로 진행하세요. 예제는 기본 인프라 네임스페이스를 사용하므로 환경에 맞게 조정하세요.

[다음 단계 — Kubernetes 클러스터에 mcctl 설치 및 관리](kubernetes.md)
