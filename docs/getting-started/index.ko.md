# 시작하기

Docker Minecraft Server 관리 플랫폼에 오신 것을 환영합니다. 이 가이드는 Docker를 사용하여 여러 Minecraft 서버를 설정하고 관리하는 방법을 안내합니다.

**기존 k3s 또는 MicroK8s 클러스터를 쓰시나요?** [Kubernetes 사전 준비와 구조도](kubernetes-prerequisites.md)를 확인하고 [클러스터에 mcctl 설치 및 관리](kubernetes.md)로 진행하세요.

## mcctl이란?

**mcctl**은 Docker 기반 Minecraft 서버를 관리하기 위한 커맨드라인 도구입니다. 다음 기능을 제공합니다:

- **간편한 서버 생성** - 단일 명령으로 Paper, Forge, Fabric, Vanilla 서버 생성
- **멀티 서버 라우팅** - 호스트네임 기반 라우팅으로 단일 머신에서 여러 서버 운영
- **자동 스케일링** - 플레이어 접속 시 자동 시작, 유휴 상태에서 자동 중지
- **월드 관리** - 서버에 월드 배정(한 월드에 한 서버)과 해제
- **GitHub 백업** - 월드 데이터를 비공개 GitHub 저장소에 자동 백업

## 아키텍처 개요

[![mc-router는 플레이어를 Paper 또는 Vanilla로 연결합니다. 호스트의 CLI와 선택 사항인 PM2 서비스가 Docker 컨테이너를 관리합니다.](../assets/images/compose-runtime.png)](../assets/images/compose-runtime.png)

**단일 호스트의 Docker Compose 구성** · [구성도 크게 보기](../assets/images/compose-runtime.png)

**게임 접속** — 두 호스트 이름은 같은 서버 주소를 가리킵니다. TCP 25565에서 연결을 받는 `mc-router`는 Minecraft 접속 요청에 담긴 호스트 이름을 Docker의 `mc-router.host` 라벨과 대조합니다. 일치하는 컨테이너로 `minecraft-net`을 통해 연결을 전달합니다. 자동 스케일링을 켜면 접속 요청이 들어올 때 해당 서버를 시작하고, 설정한 시간 동안 플레이어가 없으면 중지합니다.

| 플레이어가 입력하는 주소 | 컨테이너 | 게임 서버 |
|---|---|---|
| `myserver.192.168.1.100.nip.io:25565` | `mc-myserver` | Paper 1.21.1 |
| `creative.192.168.1.100.nip.io:25565` | `mc-creative` | Vanilla 1.20.4 |

**관리** — 호스트에서 실행하는 `mcctl` CLI는 Docker Compose를 직접 제어합니다. 웹 콘솔을 설치하면 브라우저는 `mcctl-console`의 5000번 포트에 접속하고, 콘솔은 `mcctl-api`의 5001번 포트로 요청을 보냅니다. 두 서비스는 호스트에서 PM2가 실행합니다.

**저장소** — 서버마다 `servers/<name>/data`를 컨테이너의 `/data`에 마운트합니다. 기본 구성에서는 모든 서버가 호스트의 `worlds/`를 `/worlds`에 함께 마운트합니다. 각 서버는 `LEVEL`로 지정한 폴더(`worlds/<LEVEL>`)에 월드를 저장합니다. 컨테이너를 중지해도 파일은 호스트에 남습니다.

## k3s와 MicroK8s 클러스터 구성 {#kubernetes-clusters}

클러스터에는 **k3s**와 **MicroK8s** 중 하나를 선택합니다. 두 예시 모두 플레이어는 MetalLB가 `mc-router` 서비스에 할당한 가상 IP(VIP)의 TCP 25565 포트로 접속합니다. 라우터는 호스트 이름에 따라 게임 서버를 선택합니다. CLI와 웹 콘솔은 모두 `mcctl-api`를 통해 서버를 관리합니다.

=== "단일 노드"

    [![노드 A에서 컨트롤 플레인, 라우터, 관리 서비스, Minecraft Pod를 실행하고 Longhorn 복제본 하나를 저장합니다.](../assets/images/kubernetes-single-node.png)](../assets/images/kubernetes-single-node.png)

    [구성도 크게 보기](../assets/images/kubernetes-single-node.png)

    한 대로 설치를 시험할 때 적합합니다. 노드 A에서 컨트롤 플레인과 모든 워크로드를 실행합니다. 이 예시에서는 월드 볼륨의 Longhorn 복제본이 이 노드에만 있으므로 노드가 멈추면 게임과 월드 데이터에 모두 접근할 수 없습니다.

=== "멀티 노드 (2대 예시)"

    [![노드 A의 라우터가 노드 B의 Minecraft Pod 하나로 연결을 전달합니다. 두 노드에 같은 월드 볼륨의 복제본을 하나씩 저장합니다.](../assets/images/kubernetes-multi-node.png)](../assets/images/kubernetes-multi-node.png)

    [구성도 크게 보기](../assets/images/kubernetes-multi-node.png)

    이 예시에서 노드 A는 컨트롤 플레인, 라우터, 관리 서비스를 실행합니다. 노드 B에서는 StatefulSet이 관리하는 Minecraft Pod 하나가 실행됩니다. Longhorn은 같은 월드 볼륨의 복제본을 각 노드에 하나씩 저장합니다. 실행 중인 게임 서버는 한 대입니다.

    **워커 장애 시 복구** — 실제 Pod와 복제본의 배치를 확인하세요. 노드 A에서 게임을 다시 시작하려면 컨트롤 플레인이 정상이어야 하며, 노드 A에 Pod를 배치할 여유 자원이 있고 볼륨을 다시 연결할 수 있어야 합니다. 노드 두 대만으로 고가용성이 보장되지는 않습니다.

mcctl 3.6.0 이상에서는 [Kubernetes 사전 준비](kubernetes-prerequisites.md)를 확인한 뒤 [클러스터 설치 및 관리](kubernetes.md)를 따라 하세요.

## 주요 기능

### nip.io를 통한 호스트네임 기반 라우팅

Magic DNS를 사용하여 클라이언트 설정 없이 서버에 접속할 수 있습니다:

```
myserver.192.168.1.100.nip.io:25565
```

nip.io는 호스트네임을 자동으로 서버의 IP 주소로 해석합니다.

### 대화형 CLI

mcctl은 대화형 모드와 CLI 모드를 모두 제공합니다:

=== "대화형 모드"
    ```bash
    mcctl create
    # 서버 이름, 타입, 버전 등을 프롬프트로 입력
    ```

=== "CLI 모드"
    ```bash
    mcctl create myserver -t PAPER -v 1.21.1
    ```

### 무중단 서버 관리

- 플레이어 접속 시 서버 자동 시작
- 설정 가능한 유휴 시간 후 서버 자동 중지
- 모든 서버가 유휴 상태일 때는 mc-router만 실행

### 완전한 서버 라이프사이클

```bash
# mc-router 시작 (mcctl init 후 한 번)
mcctl router start

# 서버 생성
mcctl create myserver -t PAPER -v 1.21.1

# 서버 설정
mcctl config myserver DIFFICULTY hard
mcctl config myserver MAX_PLAYERS 50
mcctl config myserver USE_AIKAR_FLAGS true

# 플레이어 관리
mcctl op myserver add Steve
mcctl whitelist myserver add Steve

# 모니터링 및 제어
mcctl status myserver
mcctl logs myserver -f
mcctl console myserver

# 백업 및 복원
mcctl backup push -m "Before upgrade"
mcctl backup restore
```

## 빠른 링크

<div class="grid cards" markdown>

-   :material-download:{ .lg .middle } **설치**

    ---

    npm을 통해 mcctl을 설치하고 필수 요구사항 설정

    [:octicons-arrow-right-24: 설치 가이드](installation.ko.md)

-   :material-rocket-launch:{ .lg .middle } **빠른 시작**

    ---

    5분 만에 첫 번째 서버 생성

    [:octicons-arrow-right-24: 빠른 시작](quickstart.ko.md)

-   :material-console:{ .lg .middle } **CLI 레퍼런스**

    ---

    전체 명령어 레퍼런스

    [:octicons-arrow-right-24: CLI 명령어](../cli/commands.ko.md)

-   :material-cog:{ .lg .middle } **설정**

    ---

    환경 변수 및 서버 설정

    [:octicons-arrow-right-24: 설정](../configuration/index.ko.md)

</div>

## 시스템 요구사항

| 요구사항 | 최소 | 권장 |
|---------|------|------|
| OS | Linux, macOS, Windows 11 22H2+ | Linux (Ubuntu 22.04+) |
| Node.js | 18.0.0+ | 20.0.0+ |
| Docker | 24.0+ | 최신 |
| Docker Compose | v2.20+ | 최신 |
| RAM | 4GB + 실행 중인 서버마다 `MEMORY`(기본 4G) | 8GB+ |
| 스토리지 | 10GB | 50GB+ SSD |

!!! note "Windows 지원"
    Windows 11은 [WSL 2 터미널 설치 미리 보기 가이드](windows.md)를 따르세요.

## 다음 단계

1. **[mcctl 설치](installation.ko.md)** - CLI 도구 설정
2. **[첫 번째 서버 생성](quickstart.ko.md)** - 몇 분 만에 서버 실행
3. **[네트워킹 설정](../advanced/networking.ko.md)** - nip.io 및 mDNS 설정
