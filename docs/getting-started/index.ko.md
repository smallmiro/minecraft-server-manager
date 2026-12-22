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

![플레이어는 25565 포트의 mc-router를 거쳐 Paper 또는 Vanilla 서버에 접속합니다. 각 서버는 월드를 따로 저장하며 관리자는 mcctl로 서버를 관리합니다.](../assets/images/compose-architecture.png)

**접속과 라우팅** — 기본 Docker Compose 환경에서 플레이어는 Minecraft Java에 호스트 이름을 입력합니다. 아래 두 주소는 모두 TCP 25565 포트의 `mc-router`로 연결됩니다. 라우터는 요청한 서버만 시작하고, 일정 시간 아무도 접속하지 않으면 서버를 중지할 수 있습니다.

| 플레이어가 입력하는 주소 | 컨테이너 | 게임 서버 |
|---|---|---|
| `myserver.192.168.1.100.nip.io:25565` | `mc-myserver` | Paper 1.21.1 |
| `creative.192.168.1.100.nip.io:25565` | `mc-creative` | Vanilla 1.20.4 |

**서버와 저장소** — 컨테이너마다 별도 월드를 사용합니다. 서버를 중지해도 월드 데이터는 호스트에 남습니다. 점선은 관리자가 `mcctl` CLI나 웹 콘솔로 컨테이너를 관리하는 경로입니다. 플레이어는 라우터를 통해 접속합니다.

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
