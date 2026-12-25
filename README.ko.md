# Docker Minecraft Server Manager

[English](README.md) · **한국어** · [日本語](README.ja.md)

[![npm version](https://img.shields.io/npm/v/@minecraft-docker/mcctl)](https://www.npmjs.com/package/@minecraft-docker/mcctl)
[![npm downloads](https://img.shields.io/npm/dm/@minecraft-docker/mcctl)](https://www.npmjs.com/package/@minecraft-docker/mcctl)
[![GitHub issues](https://img.shields.io/github/issues/smallmiro/minecraft-server-manager)](https://github.com/smallmiro/minecraft-server-manager/issues)
[![Documentation](https://readthedocs.org/projects/minecraft-server-manager/badge/?version=latest)](https://minecraft-server-manager.readthedocs.io/en/latest/ko/)
[![License](https://img.shields.io/github/license/smallmiro/minecraft-server-manager)](https://github.com/smallmiro/minecraft-server-manager/blob/main/LICENSE)
[![Sponsor](https://img.shields.io/badge/Sponsor-%E2%9D%A4-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/smallmiro)

> **공식 웹사이트:** [www.mirolab.dev/mcctl](https://www.mirolab.dev/mcctl/?utm_source=github&utm_medium=readme&utm_id=mcctl)<br>
> **문서:** [ReadTheDocs](https://minecraft-server-manager.readthedocs.io/en/latest/ko/)<br>
> **가이드:** [Docker 마인크래프트 서버 만들기](https://www.mirolab.dev/docker-minecraft-server/ko/?utm_source=github&utm_medium=readme&utm_id=mcctl)

유휴 시 자동 종료와 웹 콘솔을 갖춘 Docker 기반 Minecraft 서버 관리자입니다.

`itzg/minecraft-server`와 `itzg/mc-router`를 사용해 자동 스케일링과 호스트 이름 기반 라우팅을 제공하는 멀티 서버 Minecraft 관리 시스템입니다.

[Windows 11 터미널 프리뷰](#windows-11-preview) · [Windows 설치 가이드](docs/getting-started/windows.ko.md) · [Windows セットアップ](docs/getting-started/windows.ja.md) · [Linux 또는 macOS에 설치](#linux-and-macos)

## 시스템 요구 사항

아래 표는 기본 Docker Compose 구성 기준입니다. 기존 클러스터를 사용하는 경우 [Kubernetes](#kubernetes)를 참고하십시오.

| 구성 요소 | 최소 버전 | 권장 | 비고 |
|-----------|-----------------|-------------|-------|
| **Node.js** | >= 18.0.0 | 20 LTS | mcctl CLI에 필요 |
| **Docker Engine** | >= 24.0.0 | 최신 | 컨테이너 런타임 |
| **Docker Compose** | >= 2.20.0 | 최신 | `include` 기능 필요 |
| **PM2** | >= 6.0.0 | 최신 | `mcctl console init` 전에 전역 설치(`npm install -g pm2`), 콘솔 서비스를 실행 |
| **OS** | Linux, macOS, Windows 11 22H2+ | Ubuntu 22.04+ | [WSL 2를 통한 Windows 설정(프리뷰)](docs/getting-started/windows.ko.md) |

<a id="kubernetes"></a>

## Kubernetes

이미 **k3s 또는 MicroK8s**를 운영하고 있습니까? Kubernetes 런타임은 **mcctl 3.6.0**부터 포함됩니다. **3.6.2**부터는 릴리스마다 Helm 차트와 이미지를 GitHub Container Registry에 발행하므로, 레포를 받거나 빌드하지 않고 Helm으로 콘솔, 관리 API, 게임 라우터를 배포할 수 있습니다. CLI는 관리자 PC에서 실행됩니다. 플레이어는 TCP 25565의 단일 주소로 접속합니다. 라우터는 호스트 이름에 따라 요청된 서버를 시작하며, Pod가 중지되어도 Longhorn이 월드를 보존합니다.

| 시작하기 | English | 한국어 | 日本語 |
|---|---|---|---|
| 1. RBAC, Longhorn, MetalLB 확인 | [Prerequisites and architecture](docs/getting-started/kubernetes-prerequisites.md) | [사전 준비와 구조도](docs/getting-started/kubernetes-prerequisites.ko.md) | [事前準備と構成図](docs/getting-started/kubernetes-prerequisites.ja.md) |
| 2. 배포 및 첫 서버 실행 | [Install and manage](docs/getting-started/kubernetes.md) | [클러스터 설치 및 관리](docs/getting-started/kubernetes.ko.md) | [導入と管理](docs/getting-started/kubernetes.ja.md) |
| k3s 클러스터 구성과 mcctl 연결 | [k3s guide](docs/usage/kubernetes.md) | [k3s 가이드](docs/usage/kubernetes.ko.md) | [k3s ガイド](docs/usage/kubernetes.ja.md) |

<details>
<summary>관리자와 플레이어가 클러스터에 접근하는 방식</summary>

![콘솔은 관리 API를 호출하고 플레이어는 mc-router를 통해 게임에 접속합니다](docs/assets/images/kubernetes-architecture.png)

</details>

## 기능

- **멀티 서버**: 여러 Minecraft 서버(서바이벌, 크리에이티브, 모드 등)를 실행합니다
- **단일 포트**: 호스트 이름 라우팅으로 모든 서버에 포트 25565를 통해 접속합니다
- **자동 스케일링**: 클라이언트가 접속하면 서버가 시작되고, 유휴 시간이 지나면 중지됩니다
- **nip.io Magic DNS**: `server.<ip>.nip.io`로 접속합니다 - 클라이언트 설정이 필요 없습니다
- **mDNS 검색**: 클라이언트가 Bonjour/Zeroconf로 서버를 자동 검색합니다
- **유휴 서버 중지**: 아무도 플레이하지 않을 때는 mc-router(설치된 경우 콘솔 서비스 포함)만 실행됩니다
- **대화형 CLI**: 서버 생성, 플레이어 관리 등을 안내형 프롬프트로 진행합니다
- **서버 정의(`server.yaml`)**: 각 서버는 `servers/<name>/server.yaml`로 정의되며, mcctl이 이를 바탕으로 `config.env`와 compose 파일을 작성합니다(`mcctl migrate spec`으로 기존 서버를 가져옵니다)
- **Tailscale 원격 접속(프리뷰)**: Tailscale 사이드카(`mcctl tailscale`)를 통해 HTTPS로 콘솔을 열고 tailnet 플레이어가 접속할 수 있습니다. Paper, Purpur, Folia 서버에서는 실제 플레이어 IP가 표시됩니다
- **AI 원격 관리(MCP)**: Claude Code 같은 AI 클라이언트에 다른 컴퓨터의 서버 진단, 재시작, 변경을 맡길 수 있습니다 (`mcctl mcp`, [가이드](docs/advanced/ai-remote-management.ko.md))
- **관리 콘솔**: 원격 관리를 위한 웹 콘솔(포트 5000) + REST API(포트 5001)
- **서버 파일 관리자**: 드래그 앤 드롭을 지원하며 서버 파일을 탐색, 편집, 업로드/다운로드합니다
- **server.properties 편집기**: server.properties 설정을 위한 FORM/RAW 전환형 인라인 편집기
- **플레이어 관리**: Mojang API와 연동된 통합 `mcctl player` 명령
- **모드 관리**: Modrinth, CurseForge, Spiget에서 모드를 검색, 추가, 제거합니다
- **모드팩 지원**: 로더를 동적으로 감지하여 Modrinth 모드팩으로 서버를 생성합니다
- **NeoForge 지원**: NeoForge 모드 서버를 완전히 지원합니다(Minecraft 1.20.1+)
- **GitHub 백업**: 수동, 일정 또는 서버 중지 시 비공개 GitHub 저장소로 월드를 백업합니다
- **백업 스케줄링**: 보존 정책을 포함한 Cron 기반 자동 백업 스케줄링
- **설정 스냅샷**: 서버 설정을 필요할 때 또는 일정에 따라 스냅샷, 비교, 복원합니다(`mcctl config-snapshot`)
- **감사 로그**: SQLite 저장소, 선택적 자동 정리, 웹 UI를 갖춘 활동 추적
- **월드 관리 UI**: 초기화, 할당, 실시간 상태를 제공하는 웹 기반 월드 관리
- **ZIP으로 월드 생성**: ZIP 업로드로 월드를 가져오고(flat/wrapper/split-dimension 구조 자동 감지) 서버 생성 시 기존 월드, 시드 또는 URL을 선택합니다
- **월드 정보 패널 및 지도**: 월드별 상세 정보(level.dat, 차원, 구조물, 플레이어), Ore & Block Stats, 오버월드에서 열리는 BlueMap 웹 지도
- **서버 플레이어 패널**: 플레이어별 통계, 마지막 위치, 세션 기록을 포함한 온라인/오프라인 명단
- **모드팩 안전성**: 로더/버전 호환성 검사 및 클라이언트 전용 모드 자동 제외(웹 콘솔)
- **라우팅 페이지**: 웹 콘솔에서 서버별 호스트 이름 라우팅 표, 실시간 mc-router 로그, 라우팅 흐름, mc-router 재시작을 제공합니다
- **플랫폼 설정**: 관리자가 웹 콘솔에서 플랫폼 `.env`를 조회하고 편집합니다(시크릿은 쓰기 전용)
- **설치형 PWA**: 웹 콘솔을 홈 화면에 추가할 수 있습니다
- **외부 접속(playit.gg)**: playit.gg 터널링으로 포트 포워딩 없이 외부 플레이어가 접속할 수 있습니다

## 빠른 시작

<a id="windows-11-preview"></a>

### Windows 11 프리뷰

하드웨어 가상화가 활성화된 Windows 11 22H2 이상을 사용하십시오. 로컬 Administrators 그룹 구성원으로 로그인한 뒤 Windows PowerShell 5.1을 일반 모드로 여십시오. 터미널 설치 프로그램이 WSL 2, Docker Engine, Docker Compose, Node.js, PM2를 준비하고 설정이 완료되면 로컬 대시보드를 엽니다.

[버전 번호가 있는 Windows 터미널 프리뷰 릴리즈](https://github.com/smallmiro/minecraft-server-manager/releases)를 선택하고 설치와 유지 관리에 같은 버전을 사용하십시오. Windows에 Node.js 18 이상이 설치되어 있다면 PowerShell에서 다음 명령을 실행하십시오. 새로 설치하는 경우 설치 프로그램이 Ubuntu WSL 2 배포판 `minecraft-os`를 생성합니다.

```powershell
$Version = '3.7.0'
npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" install
```

설정이 끝나면 생성한 대시보드 계정으로 [http://localhost:5000](http://localhost:5000)에 로그인하십시오. 전용 호스트로 사용하려면 mcctl을 설치한 Windows 계정에서 Windows 로그인 전 시작을 활성화하십시오. 관리자 권한 요청을 승인하고, 마스킹된 프롬프트에 해당 Windows 계정 암호를 입력하십시오.

```powershell
npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup enable
npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup status
```

수동으로 시작하고 대시보드를 열려면 `startup status` 대신 `start --open`을 사용하십시오. 신뢰할 수 있는 LAN의 다른 PC에서 접근하려면 대시보드 접근과 Minecraft 접근을 각각 활성화하십시오. Windows용 Node.js를 사용할 수 없다면 같은 릴리즈의 PowerShell ZIP을 사용하고 `SHA256SUMS`로 검증하십시오.

서버 생성, LAN 및 Tailscale 접속, 재부팅 후 복구, 월드를 유지한 채 제거하는 방법은 전체 가이드를 참고하십시오. [English](https://minecraft-server-manager.readthedocs.io/en/latest/getting-started/windows/) · [한국어](https://minecraft-server-manager.readthedocs.io/en/latest/ko/getting-started/windows/) · [日本語](https://minecraft-server-manager.readthedocs.io/en/latest/ja/getting-started/windows/)

<a id="linux-and-macos"></a>

### Linux 및 macOS

```bash
# 전역으로 설치합니다
npm install -g @minecraft-docker/mcctl

# 플랫폼을 초기화합니다 (~/minecraft-servers 생성)
mcctl init

# mc-router를 시작합니다 (모든 서버를 포트 25565로 라우팅하며, Docker와 함께 재시작됩니다)
mcctl router start

# 첫 번째 서버를 생성합니다 (대화형 모드)
mcctl create

# 또는 옵션을 지정하여 생성합니다 (CLI 모드)
mcctl create myserver -t VANILLA -v 1.21.1

# 상태를 확인합니다 (HOSTNAME 열에 서버의 모든 주소가 표시됩니다)
mcctl status
```

`mcctl create`는 새 서버만 시작합니다. mc-router가 실행되면 플레이어가 접속할 수 있으며, `mcctl up`은 mc-router와 모든 서버를 시작합니다.

### 관리 콘솔 설정(선택 사항)

첫 서버를 생성한 후 웹 기반 관리 콘솔을 추가합니다:

```bash
# Console을 초기화합니다 (API + Web UI)
mcctl console init
# 안내에 따라 진행합니다: 서비스 선택 → 관리자 사용자 생성 → 접근 모드 선택

# Console 서비스를 시작합니다 (--console = API + Console, 생략하면 선택하라는 메시지가 표시됩니다)
mcctl console service start --console

# 브라우저에서 엽니다
# http://localhost:5000
```

전체 절차는 [설정 가이드](https://minecraft-server-manager.readthedocs.io/en/latest/ko/console/setup-guide/)를 참고하십시오.

### Minecraft로 접속

**옵션 A: nip.io Magic DNS(권장)**

설정이 필요 없습니다 - nip.io 호스트 이름으로 접속하기만 하면 됩니다:
- `myserver.192.168.20.37.nip.io:25565`

`192.168.20.37`을 `.env`에 있는 서버의 HOST_IP로 바꾸십시오.

**옵션 B: mDNS(.local)**

avahi/Bonjour가 있으면 바로 접속할 수 있습니다:
- `myserver.local:25565`

**mDNS 요구 사항**(.local 호스트 이름용):
| OS | 요구 사항 |
|----|-------------|
| Linux | avahi-daemon(일반적으로 사전 설치됨) |
| macOS | 내장 Bonjour(설정 불필요) |
| Windows | Bonjour Print Services 또는 iTunes |

**대체 방법**(둘 다 사용할 수 없는 경우): hosts 파일에 `<server-ip> myserver.local`을 추가하십시오.

자세한 설치 방법은 [mDNS 설정 가이드](#mdns-setup-guide)를 참고하십시오.

**옵션 C: playit.gg(외부 접속 - 공개 서버에 권장)**

포트 포워딩 없이 인터넷의 누구나 접속할 수 있도록 합니다:

```bash
# playit.gg 터널링을 설정합니다
mcctl playit setup
# https://playit.gg/account/agents/new-docker 에서 발급받은 SECRET_KEY를 입력합니다

# 터널 에이전트를 시작합니다
mcctl playit start

# playit 도메인으로 서버를 생성합니다
mcctl create myserver -t PAPER -v 1.21.1 --playit-domain xx-xx.craft.playit.gg

# 또는 기존 서버에 도메인을 지정한 후 서버를 중지했다가 다시 시작합니다
mcctl playit domain myserver xx-xx.craft.playit.gg
```

친구는 다음 주소로 접속합니다: `xx-xx.craft.playit.gg`

새 서버는 화이트리스트가 꺼져 있습니다. 주소를 공유하기 전에 켜십시오: `mcctl whitelist myserver on`.

자세한 설정 방법은 [외부 접속 가이드](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/external-access/)를 참고하십시오.

**옵션 D: Tailscale 사이드카(비공개 원격 접속)**

mcctl은 Tailscale을 별도 컨테이너에서 실행할 수 있으며, 이는 mc-router와 웹 콘솔만 HTTPS로 제공하는 tailnet의 두 번째 노드가 됩니다. 호스트에 설치된 Tailscale은 건드리지 않습니다. tailnet에는 MagicDNS와 HTTPS Certificates가 필요하며, 태그가 지정된 인증 키가 있어야 합니다:

```bash
mcctl tailscale setup --auth-key tskey-auth-xxxxx
mcctl tailscale status
```

[Tailscale 사이드카 가이드](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/networking/#tailscale-사이드카-권장)를 참고하십시오. `*.ts.net` 이름은 공개 Certificate Transparency 로그에 표시됩니다.

**옵션 E: 호스트의 VPN 메시(원격 접속)**

포트 포워딩 없이 원격 접속하려면 [Tailscale](https://tailscale.com/) 또는 [ZeroTier](https://zerotier.com/)를 사용하십시오:

```bash
# "Host IP(s)"를 선택하고 LAN 주소와 VPN 주소를 모두 선택합니다
# (.env에 HOST_IP=192.168.1.100 및 HOST_IPS=192.168.1.100,100.64.0.5를 기록합니다)
mcctl init --reconfigure
```

기존 서버 업데이트 질문에 yes로 답한 뒤, mc-router가 새 호스트 이름을 인식하도록 각 서버를 중지했다가 다시 시작하십시오. VPN 네트워크에 있는 친구는 다음 주소로 접속할 수 있습니다:
- `myserver.100.64.0.5.nip.io:25565`

설정 방법은 [VPN 메시 네트워크 가이드](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/networking/#vpn-mesh-네트워크)를 참고하십시오.

`mcctl create`로 서버를 더 추가하십시오 - 자동으로 검색됩니다!

## 아키텍처

```
                    Minecraft Clients
                          │
              ┌───────────┴───────────┐
              │   mc-router (:25565)  │
              │   hostname routing    │
              │   auto-scale up/down  │
              └───────────┬───────────┘
                          │
        ┌─────────────────┼─────────────────┐
        ▼                 ▼                 ▼
  ┌──────────┐     ┌──────────┐     ┌──────────┐
  │mc-server1│     │mc-server2│     │mc-serverN│
  └──────────┘     └──────────┘     └──────────┘
        ▲                 ▲                 ▲
        │    Docker Compose (start/stop)    │
        └─────────────────┼─────────────────┘
                          │
              ┌───────────┴───────────┐
              │   mcctl-api (:5001)   │
              │   Fastify REST API    │
              └───────────┬───────────┘
                          │
              ┌───────────┴───────────┐
              │ mcctl-console (:5000) │
              │ Next.js Web UI + Auth │
              └───────────────────────┘
```

mc-router는 Docker 소켓을 읽기 전용으로 읽어 Docker 레이블(`mc-router.host`)로 서버를 찾습니다. `mcctl` CLI와 mcctl-api는 호스트에서 실행되며(mcctl-api와 mcctl-console은 PM2에서 실행), Docker Compose로 서버 컨테이너를 관리합니다.

## 새 서버 추가

명령 하나로 완전히 자동화됩니다:

```bash
mcctl create <server-name> [options]

# 기본 예시:
mcctl create myworld                            # Creates & starts myworld (PAPER, LATEST)
mcctl create techcraft -t FORGE                 # Creates & starts techcraft (FORGE)
mcctl create modern -t NEOFORGE -v 1.21.1       # NeoForge for modern mods
mcctl create myworld --no-start                 # Create only, don't start
mcctl create                                    # Interactive mode (guided prompts)

# 버전 지정:
mcctl create myworld -t VANILLA -v 1.21.1       # Specific version (-v)

# Modpack:
mcctl create cobblemon -t MODRINTH --modpack cobblemon   # Modrinth modpack slug

# 월드 옵션 (동시에 사용할 수 없음):
mcctl create myworld --seed 12345               # Specific seed
mcctl create myworld --world-url <URL>          # Download from ZIP
mcctl create myworld -w existing-world -v 1.21.1  # Use an existing world in worlds/ (sets LEVEL)

# 화이트리스트 (기본값: 꺼짐):
mcctl create myworld --whitelist Steve,Alex     # Turn it on with players
mcctl create myworld --enable-whitelist         # Turn it on, empty
```

`mcctl create`가 자동으로 수행하는 작업:
1. `servers/<name>/server.yaml`을 작성하고 이를 바탕으로 `config.env`와 `docker-compose.yml`을 생성합니다
2. `LEVEL`을 서버 이름(월드는 `worlds/<server-name>/`에 저장) 또는 `--world`로 지정한 월드로 설정합니다
3. 서버를 `servers/compose.yml`에 추가합니다(메인 `docker-compose.yml`은 수정하지 않습니다)
4. avahi-daemon에 `<name>.local`을 등록합니다(mDNS, sudo 필요, [자동화](#automation-sudo-password-handling) 참고)
5. 서버를 시작합니다(`--no-start`를 지정하지 않은 경우)

**기본값**: 유형 `PAPER`, 버전 `LATEST`, 메모리 `4G`(모드팩은 `6G`), 이미지 태그는 `VERSION`에 따름(`LATEST`는 `java25`, [Java 버전 선택 가이드](#java-version-selection-guide) 참고).

**월드 저장소**: 월드는 공유 `worlds/` 디렉터리에 저장됩니다(`EXTRA_ARGS=--universe /worlds/`). 하나의 월드는 한 번에 하나의 서버, 즉 `LEVEL`에서 해당 월드를 지정한 서버에만 속합니다.

**mc-router 자동 검색**: 서버는 Docker 레이블(`mc-router.host`)로 자동 검색됩니다: `<name>.local`, `HOST_IPS`(또는 `HOST_IP`)의 주소마다 하나씩 `<name>.<ip>.nip.io`, playit 도메인, 사용자 지정 호스트 이름. mc-router가 실행 중이어야 합니다(`mcctl router start`).

생성되는 파일의 내용은 [서버 정의(server.yaml)](docs/configuration/server-yaml.ko.md)를, 모든 `create` 옵션은 [CLI 명령 참조](docs/cli/commands.ko.md)를 참고하십시오.

## 관리 콘솔

관리 콘솔은 Minecraft 서버를 원격으로 관리할 수 있는 완전한 기능의 웹 인터페이스와 REST API를 제공합니다. `mcctl console init`으로 설치합니다 -- 자세한 내용은 [설정 가이드](https://minecraft-server-manager.readthedocs.io/en/latest/ko/console/setup-guide/)를 참고하십시오.

| 기능 | 설명 |
|---------|-------------|
| **대시보드** | 서버 상태, 플레이어 수와 메모리, 서버별 Console/Start/Stop/Restart, Create Server, mc-router 카드, 외부 접속 목록, 최근 활동(SSE로 실시간 갱신) |
| **서버 관리** | 서버 시작/중지/재시작, RCON 콘솔, 리소스 모니터링(CPU/메모리/월드 크기), 서버 전환기 |
| **서버 파일** | server.properties와 플레이어 데이터용 스마트 편집기로 파일 탐색, 편집, 업로드, 다운로드 |
| **서버 옵션** | 호스트 이름 관리, 게임플레이 설정, FORM/RAW 전환을 지원하는 JVM/성능 튜닝 |
| **모드 관리** | 풍부한 상세 카드로 Modrinth의 모드 검색, 설치, 제거, 모드팩 jar 포함/제외 |
| **설정 기록** | 서버 설정 스냅샷, 비교, 복원 및 일정 관리 |
| **월드 관리** | 월드 생성(시드, URL 또는 ZIP 업로드), 할당, 해제, 삭제, 초기화 및 각 월드를 사용하는 서버 표시 |
| **월드 정보 및 지도** | 월드 상세 정보, Ore & Block Stats, 구조물 마커, BlueMap 웹 지도(월드 상세 페이지에서 렌더링) |
| **플레이어 관리** | 모든 서버의 화이트리스트, 운영자, 밴 관리 및 통계와 세션 기록을 제공하는 서버별 Players 탭 |
| **백업 및 스케줄링** | 수동 푸시 + 보존 정책을 포함한 Cron 기반 자동 백업 일정 |
| **감사 로그** | 필터링, 통계, 내보내기, 실시간 업데이트를 지원하는 활동 추적 |
| **라우팅** | 서버별 호스트 이름 라우팅 표, mc-router 상태 및 재시작, 실시간 라우터 로그, 라우팅 흐름, mDNS(Avahi) 및 playit.gg 상태 |
| **플랫폼 설정**(관리자) | 플랫폼 `.env` 조회 및 편집, 시크릿은 쓰기 전용이며 변경 시 재시작이 필요한 항목을 안내 |
| **사용자**(관리자) | 콘솔 사용자, 역할, 서버별 접근 권한 관리 |

**엔드포인트:**

| 서비스 | 기본 포트 | 설명 |
|---------|-------------|-------------|
| mcctl-console | 5000 | Better Auth를 사용하는 Next.js 웹 UI |
| mcctl-api | 5001 | Fastify REST API(`.env`에 `SWAGGER_ENABLED=true`가 설정된 경우에만 `/docs`에서 Swagger UI 제공) |

전체 기능 안내는 [웹 콘솔 가이드](https://minecraft-server-manager.readthedocs.io/en/latest/ko/console/web-console/)를 참고하십시오.

---

## 모드 관리

mcctl은 여러 모드 소스와 연동되어 모드를 쉽게 설치할 수 있습니다:

```bash
# Modrinth에서 모드를 검색합니다
mcctl mod search sodium

# 서버에 모드를 추가합니다 (기본 소스인 Modrinth에서)
mcctl mod add myserver sodium lithium phosphor

# CurseForge에서 모드를 추가합니다 (Java 17+ 이미지에서는 CF_API_KEY 선택 사항)
mcctl mod add myserver --curseforge jei journeymap

# SpigotMC에서 플러그인을 추가합니다 (리소스 ID 사용)
mcctl mod add myserver --spiget 9089  # EssentialsX

# 직접 URL로 추가합니다
mcctl mod add myserver --url https://example.com/mod.jar

# 구성된 모드 목록을 표시합니다
mcctl mod list myserver

# 모드를 제거합니다
mcctl mod remove myserver sodium

# 사용 가능한 모든 소스를 표시합니다
mcctl mod sources
```

모드를 추가하거나 제거한 후에는 서버를 재시작하십시오:
```bash
mcctl stop myserver && mcctl start myserver
```

전체 문서는 [CLI 명령 참조](docs/cli/commands.ko.md)를 참고하십시오.

---

## 문서

### 시작하기

| 문서 | 설명 |
|----------|-------------|
| [설치](https://minecraft-server-manager.readthedocs.io/en/latest/ko/getting-started/installation/) | mcctl 및 사전 요구 사항 설치 |
| Windows 11 · [English](docs/getting-started/windows.md) · [한국어](docs/getting-started/windows.ko.md) · [日本語](docs/getting-started/windows.ja.md) | WSL 2로 설치, LAN 접속, 설정 실패 복구 |
| [빠른 시작](https://minecraft-server-manager.readthedocs.io/en/latest/ko/getting-started/quickstart/) | 첫 서버 생성 |
| [Kubernetes 사전 요구 사항](https://minecraft-server-manager.readthedocs.io/en/latest/ko/getting-started/kubernetes-prerequisites/) | k3s 또는 MicroK8s 준비 및 아키텍처 이해 |
| [Kubernetes 설치 및 관리](https://minecraft-server-manager.readthedocs.io/en/latest/ko/getting-started/kubernetes/) | 클러스터 배포, 서버 관리, 월드 마이그레이션 |
| [CLI 명령](https://minecraft-server-manager.readthedocs.io/en/latest/ko/cli/commands/) | 전체 명령 참조 |

### 설정

| 문서 | 설명 |
|----------|-------------|
| [서버 정의(server.yaml)](https://minecraft-server-manager.readthedocs.io/en/latest/ko/configuration/server-yaml/) | 각 서버 생성의 기반이 되는 파일, 직접 편집, `mcctl migrate spec` |
| [서버 유형](https://minecraft-server-manager.readthedocs.io/en/latest/ko/configuration/server-types/) | Paper, Forge, Fabric, NeoForge, 모드팩, Java 버전 |
| [환경 변수](https://minecraft-server-manager.readthedocs.io/en/latest/ko/configuration/environment/) | 모든 설정 옵션 |
| [모드 및 플러그인](https://minecraft-server-manager.readthedocs.io/en/latest/ko/mods-and-plugins/) | Modrinth, CurseForge, Spiget |

### 관리 콘솔

| 문서 | 설명 |
|----------|-------------|
| [설정 가이드](https://minecraft-server-manager.readthedocs.io/en/latest/ko/console/setup-guide/) | `mcctl init`부터 콘솔까지 전체 설정 |
| [웹 콘솔 가이드](https://minecraft-server-manager.readthedocs.io/en/latest/ko/console/web-console/) | 스크린샷과 함께 보는 전체 기능 안내 |
| [콘솔 CLI](https://minecraft-server-manager.readthedocs.io/en/latest/ko/console/cli-commands/) | 콘솔 CLI 명령 참조 |
| [REST API](https://minecraft-server-manager.readthedocs.io/en/latest/ko/api/) | mcctl-api 개요, 인증, 오류 |
| [API 엔드포인트](https://minecraft-server-manager.readthedocs.io/en/latest/ko/api/endpoints/) | 모든 mcctl-api 엔드포인트 |

### 고급

| 문서 | 설명 |
|----------|-------------|
| [네트워킹](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/networking/) | nip.io, mDNS, VPN 메시 |
| [외부 접속(playit.gg)](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/external-access/) | 포트 포워딩 없이 외부 플레이어 허용 |
| [백업](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/backup/) | GitHub 백업 설정 |
| [업그레이드 런북](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/upgrade-runbook/) | 릴리즈마다 모든 구성 요소 업그레이드 및 업그레이드 후 검증 |
| [문제 해결](https://minecraft-server-manager.readthedocs.io/en/latest/ko/troubleshooting/) | 일반적인 문제와 해결 방법 |

### 개발

| 문서 | 설명 |
|----------|-------------|
| [DEVELOPMENT.md](DEVELOPMENT.md) | 기여자 가이드: 포크, 이슈 기반 워크플로, PR |
| [CLI 아키텍처](docs/development/cli-architecture.ko.md) | 헥사고날 아키텍처와 패턴 |

---

## 개발 환경 설정

### 사전 요구 사항

| 구성 요소 | 최소 버전 | 권장 | 비고 |
|-----------|-----------------|-------------|-------|
| Node.js | >= 18.0.0 | 20 LTS | mcctl CLI에 필요 |
| Docker Engine | >= 24.0.0 | 최신 | 컨테이너 런타임 |
| Docker Compose | >= 2.20.0 | 최신 | `include` 기능 필요 |
| pnpm | >= 8.0.0 | 최신 | 개발 전용 |

### 소스에서 빌드

```bash
# 저장소를 클론합니다
git clone https://github.com/smallmiro/minecraft-server-manager.git
cd minecraft-server-manager

# 의존성을 설치합니다
pnpm install

# 모든 패키지를 빌드합니다 (shared → cli 순서)
pnpm build

# 개발용으로 CLI를 전역 링크합니다
cd platform/services/cli
pnpm link --global

# 설치를 확인합니다
mcctl --version
```

### 프로젝트 구조(모노레포)

```
minecraft-server-manager/
├── package.json              # Root workspace
├── pnpm-workspace.yaml       # pnpm workspace config
├── docs/                     # MkDocs documentation (EN/KO)
├── e2e/                      # Playwright E2E tests
├── scripts/                  # upgrade-v3.sh (v2.x → v3 upgrade helper)
├── website/                  # Landing page source (published at www.mirolab.dev/mcctl by smallmiro/www)
│
└── platform/services/
    ├── shared/               # @minecraft-docker/shared
    │   └── src/              # Common types, utils, domain models
    │
    ├── mod-source-modrinth/  # @minecraft-docker/mod-source-modrinth
    │   └── src/              # Modrinth API adapter
    │
    ├── mcctl-api/            # @minecraft-docker/mcctl-api
    │   └── src/              # Fastify REST API (port 5001)
    │
    ├── mcctl-console/        # @minecraft-docker/mcctl-console
    │   └── src/              # Next.js Web UI (port 5000)
    │
    └── cli/                  # @minecraft-docker/mcctl
        ├── src/              # CLI commands and adapters
        └── templates/        # Files `mcctl init` copies (docker-compose.yml, .env.example, servers/_template)
```

### 사용 가능한 스크립트

| 위치 | 명령 | 설명 |
|----------|---------|-------------|
| 저장소 루트 | `pnpm install` | 모든 의존성 설치 |
| 저장소 루트 | `pnpm build` | 모든 패키지 빌드(권장) |
| 저장소 루트 | `pnpm clean` | 모든 빌드 결과물 정리 |
| 저장소 루트 | `pnpm test` | `e2e`를 제외한 모든 패키지의 테스트 실행(CI와 동일) |
| 저장소 루트 | `pnpm test:e2e` | Playwright E2E 테스트 실행(먼저 `E2E_BASE_URL`과 `E2E_API_URL` 설정) |
| `platform/services/cli` | `pnpm build` | CLI만 빌드 |
| `platform/services/cli` | `pnpm test` | CLI 테스트 실행 |
| `platform/services/cli` | `pnpm link --global` | CLI를 전역으로 링크 |

### 빌드 순서

pnpm은 의존성 순서에 따라 패키지를 자동으로 빌드합니다:

```
1. @minecraft-docker/shared              (no dependencies)
2. @minecraft-docker/mod-source-modrinth (depends on shared)
3. @minecraft-docker/mcctl               (depends on shared, mod-source-modrinth)
4. @minecraft-docker/mcctl-api           (depends on shared, mod-source-modrinth)
5. @minecraft-docker/mcctl-console       (depends on shared)
```

---

## 빠른 참조 - 주요 환경 변수

서버 설정은 mcctl이 `server.yaml`에서 생성하는 `servers/<name>/config.env`에 있으며, `mcctl config <server> <KEY> <value>` 또는 웹 콘솔로 변경합니다. 플랫폼 `.env` 중 `TZ`, `EXTRA_ARGS`, `RCON_PASSWORD`, `RCON_PORT`만 (`servers/global.env`를 통해) 서버에 전달됩니다.

### 필수

| 변수 | 값 | 설명 |
|----------|-------|-------------|
| `EULA` | `TRUE` | Minecraft EULA 동의(mcctl이 모든 서버의 compose 파일에 설정) |

### 서버 기본 설정

기본값은 `mcctl create`가 작성하는 값이며, itzg 이미지 기본값이 다른 경우 괄호 안에 표시합니다.

| 변수 | 기본값 | 설명 |
|----------|---------|-------------|
| `TYPE` | `PAPER` (`VANILLA`) | 서버 유형(PAPER, FORGE, FABRIC 등) |
| `VERSION` | `LATEST` | Minecraft 버전 |
| `MEMORY` | `4G`, 모드팩은 `6G` (`1G`) | JVM 메모리 |

### 게임 설정

| 변수 | 기본값 | 설명 |
|----------|---------|-------------|
| `MOTD` | `Welcome to <name>! Your adventure begins here.` | 서버 메시지 |
| `DIFFICULTY` | `normal` (`easy`) | 난이도 |
| `MODE` | `survival` | 게임 모드 |
| `MAX_PLAYERS` | `20` | 최대 플레이어 수 |

### 보안

| 변수 | 설명 |
|----------|-------------|
| `RCON_PASSWORD` | RCON 암호(플랫폼 `.env`, `mcctl init`이 무작위로 생성) |
| `ENABLE_WHITELIST` | 화이트리스트 활성화(새 서버는 꺼져 있음) |
| `OPS` | 운영자 목록 |

### 네트워크

| 변수 | 설명 |
|----------|-------------|
| `HOST_IP` | nip.io 호스트 이름용 호스트 IP |
| `HOST_IPS` | VPN 메시용 여러 IP(쉼표로 구분) |

### 자동화

| 변수 | 설명 |
|----------|-------------|
| `MCCTL_ROOT` | 플랫폼 디렉터리(기본값 `~/minecraft-servers`, 또는 모든 명령에 `--root` 전달) |
| `MCCTL_SUDO_PASSWORD` | mDNS 등록(avahi-daemon)용 sudo 암호 |

### 백업

`mcctl backup init`이 이 값들을 묻고 `.env`에 기록합니다.

| 변수 | 설명 |
|----------|-------------|
| `BACKUP_GITHUB_TOKEN` | 백업 저장소에 접근 권한이 있는 GitHub 토큰 |
| `BACKUP_GITHUB_REPO` | 백업 저장소 (`owner/name`) |
| `BACKUP_GITHUB_BRANCH` | 푸시할 브랜치 (기본값 `main`) |
| `BACKUP_AUTO_ON_STOP` | `true`: 서버가 중지된 후 월드를 백업합니다 (CLI, API 또는 웹 콘솔에서 중지한 경우) |

### 감사 로그

이 값들은 플랫폼 `.env`에 설정합니다(mcctl-api가 읽음). CLI는 셸 환경 변수에서 읽습니다.

| 변수 | 기본값 | 설명 |
|----------|---------|-------------|
| `AUDIT_AUTO_CLEANUP` | on | 데이터베이스를 열 때와 로그를 기록하는 동안(100개 항목 또는 24시간마다) `AUDIT_RETENTION_DAYS`보다 오래된 로그를 삭제합니다. 로그를 영구 보관하려면 `false`로 설정합니다 |
| `AUDIT_RETENTION_DAYS` | `90` | 감사 로그 보관 일수 |

---

## 서버 유형 선택 가이드

```
Plugin server → TYPE=PAPER (mcctl create default)
Forge mods    → TYPE=FORGE
NeoForge mods → TYPE=NEOFORGE (1.20.1+)
Fabric mods   → TYPE=FABRIC
Modpacks      → mcctl create <name> -t MODRINTH --modpack <slug>
Vanilla       → TYPE=VANILLA
```

아래 가이드를 참고하여 Minecraft 버전에 맞는 이미지의 Java 버전을 선택합니다.

---

<a id="java-version-selection-guide"></a>

## Java 버전 선택 가이드

```
Minecraft 26.x / LATEST   → java25
Minecraft 1.20.5 - 1.21.x → java21
Minecraft 1.17 - 1.20.4   → java17
Minecraft 1.16.5 and older → java8 (required for old Forge)
```

`mcctl create`는 이 가이드에 따라 `VERSION`에 필요한 태그를 선택합니다. `LATEST`, `-v` 없이 지정한 모드팩, 스냅샷에는 `java25`가 적용됩니다. 서버의 이미지를 변경하려면 `servers/<name>/server.yaml`에서 `image:`를 설정하고 `mcctl migrate spec <name>`을 실행한 뒤(또는 `servers/<name>/docker-compose.yml`에서 이미지를 수정하면 mcctl이 이를 `server.yaml`에 반영합니다), 서버를 중지했다가 다시 시작합니다. `mcctl update`는 `java*` 태그를 `VERSION`에 필요한 태그로 변경하며, 릴리즈 태그(`2026.10.0-java21`)나 다이제스트처럼 고정된 태그는 유지합니다.

---

## CLI 명령어

### 대화형 모드 (mcctl)

CLI는 간편한 서버 관리를 위해 안내 프롬프트가 포함된 **대화형 모드**를 지원합니다:

```bash
# 안내 프롬프트를 통한 대화형 서버 생성
mcctl create

# 확인 절차를 포함한 대화형 서버 삭제
mcctl delete

# 대화형 월드 관리
mcctl world            # Same as world list
mcctl world list       # List worlds and the server that uses each
mcctl world new        # Interactively create new world
mcctl world assign     # Interactively assign world to server
mcctl world release    # Switch the server using a world back to its own world

# 대화형 백업 관리
mcctl backup status    # Show backup configuration
mcctl backup push      # Interactive backup with message prompt
mcctl backup history   # Show backup history
mcctl backup restore   # Interactive restore from backup
```

### CLI 모드 (인수 사용)

모든 명령어는 스크립트 작성을 위한 **CLI 모드**도 지원합니다:

```bash
# 옵션을 지정하여 서버를 생성합니다
mcctl create myserver -t PAPER -v 1.21.1 --seed 12345

# 서버를 삭제합니다 (먼저 확인하며, 월드는 worlds/에 보존됩니다)
mcctl delete myserver
mcctl delete myserver -y               # Skip the confirmation
mcctl delete myserver --force          # Delete even if players are online (implies -y)
mcctl delete myserver --delete-world   # Delete the world inside the server instead of keeping it

# 이름을 지정한 월드 관리 (서버가 중지된 상태여야 합니다)
mcctl world new myworld --seed 12345 --server myserver
mcctl world assign survival myserver   # Server name, not the mc- container name
mcctl world release survival

# 메시지와 함께 백업합니다
mcctl backup push -m "Before upgrade"
mcctl backup push --allow-missing      # Accept worlds deleted since the last backup
mcctl backup restore abc1234           # Asks first (--force skips); all servers must be stopped
```

### 인프라 명령어

```bash
# 전체 인프라를 시작/중지합니다 (mc-router + 모든 서버)
mcctl up                   # Start everything
mcctl down                 # Stop everything

# mc-router를 개별적으로 관리합니다
mcctl router start         # Start mc-router only
mcctl router stop          # Stop mc-router only
mcctl router restart       # Restart mc-router

# 모든 MC 서버를 시작/중지합니다 (mc-router는 계속 실행됩니다)
mcctl start --all          # or mcctl start -a
mcctl stop --all           # or mcctl stop -a

# 개별 서버 관리
mcctl start myserver
mcctl stop myserver
mcctl logs myserver

# RCON 콘솔 접속 (Docker 경유)
docker exec -i mc-myserver rcon-cli
```

### mc-router 구성

mc-router는 `docker-compose.yml`에 있는 `router` 서비스의 `environment:`에서 설정을 읽습니다. `.env`에서는 읽지 않습니다:

```yaml
# ~/minecraft-servers/docker-compose.yml
services:
  router:
    environment:
      AUTO_SCALE_UP: "true"            # Start a stopped server when a player connects
      AUTO_SCALE_DOWN: "true"          # Stop idle servers
      AUTO_SCALE_DOWN_AFTER: "10m"     # Idle timeout (default: 10 minutes)
      DOCKER_TIMEOUT: "120s"           # Container start timeout (Go duration: 120s, 2m; a bare number fails)
      AUTO_SCALE_ASLEEP_MOTD: "§e§lServer is sleeping§r\n§7Connect to wake up!"
      API_BINDING: ":8080"             # Management API (published on 127.0.0.1:25580)
```

서버별로 `servers/<name>/server.yaml`의 `routing.autoScale.up` / `down`이 이 설정을 재정의합니다(스케일 업은 `AUTO_SCALE_UP`이 켜져 있을 때만 동작합니다).

**자주 사용하는 타임아웃 값:**
| 값 | 설명 |
|-------|-------------|
| `1m` | 1분 |
| `5m` | 5분 |
| `10m` | 10분 (기본값) |
| `30m` | 30분 |
| `1h` | 1시간 |

수정한 후에는 변경 사항이 반영되도록 mc-router를 다시 생성합니다:
```bash
mcctl router start     # docker compose up -d router (recreates the container when its settings changed)
```

`mcctl router restart`는 기존 컨테이너를 이전 설정 그대로 재시작합니다. `mcctl upgrade`는 라우터의 `image`와 `group_add`만 업데이트하므로 수정한 내용은 유지됩니다.

### 서버 명령어 (RCON)

```bash
# 대화형 RCON 콘솔 (여러 명령 실행)
mcctl rcon myserver
> list
> say Hello!
> exit

# 단일 RCON 명령 (스크립트/자동화용)
mcctl exec myserver say "Hello!"         # Broadcast message
mcctl exec myserver list                 # List online players
mcctl exec myserver give Player diamond 64  # Give items
mcctl exec myserver tp Player 0 100 0    # Teleport player
```

### 서버 구성

```bash
# 구성을 확인합니다
mcctl config myserver              # View all config.env values
mcctl config myserver MOTD         # View specific key
mcctl config myserver --json       # JSON output

# 구성을 수정합니다
mcctl config myserver MOTD "Welcome!"  # Set any config value

# 자주 사용하는 설정을 위한 단축 플래그
mcctl config myserver --cheats         # Enable cheats (ALLOW_CHEATS=true)
mcctl config myserver --no-cheats      # Disable cheats
mcctl config myserver --pvp            # Enable PvP
mcctl config myserver --no-pvp         # Disable PvP
mcctl config myserver --command-block  # Enable command blocks
```

### 운영자 관리

```bash
# 운영자 목록 조회, 추가, 제거
mcctl op myserver list             # List current operators with level and role
mcctl op myserver add Notch        # Add operator (asks for the level, default 4)
mcctl op myserver add Notch 2      # Add operator with level 2
mcctl op myserver set-level Notch 3  # Change the level (server must be running)
mcctl op myserver remove Steve     # Remove operator
mcctl op myserver list --json      # JSON output

# 이중 업데이트 방식:
# - 서버 실행 중에는 RCON (/op, /deop)으로 즉시 적용합니다
# - 재시작 후에도 유지되도록 config.env의 OPS에 반영합니다 (server.yaml 경유)
```

### 화이트리스트 관리

```bash
mcctl whitelist myserver list      # List whitelisted players
mcctl whitelist myserver add Steve # Add to whitelist
mcctl whitelist myserver remove Steve  # Remove from whitelist
mcctl whitelist myserver on        # Enable whitelist
mcctl whitelist myserver off       # Disable whitelist
mcctl whitelist myserver status    # Show whitelist status
```

### 차단 관리

```bash
mcctl ban myserver list            # List banned players
mcctl ban myserver add Griefer "reason"  # Ban player with reason
mcctl ban myserver remove Griefer  # Unban player
mcctl ban myserver ip list         # List banned IPs
mcctl ban myserver ip add 1.2.3.4 "reason"  # Ban IP
mcctl ban myserver ip remove 1.2.3.4  # Unban IP
```

### 추방 및 접속 중인 플레이어

```bash
# 서버에서 플레이어를 추방합니다
mcctl kick myserver PlayerName "Too long AFK"

# 접속 중인 플레이어를 확인합니다
mcctl player online myserver       # List online players on server
mcctl player online --all          # List online players on all servers
```

### 통합 플레이어 관리 (대화형)

```bash
# 대화형 플레이어 관리 (서버 → 플레이어 → 작업)
mcctl player                       # Full interactive mode
mcctl player myserver              # Skip server selection

# 플레이어 정보 조회 (로컬 캐시를 사용하는 Mojang API)
mcctl player info Steve            # Show UUID, skin URL, etc.
mcctl player info Steve --json     # JSON output

# 캐시 관리 (Mojang API 요청 제한 방지)
mcctl player cache stats           # Show cache statistics
mcctl player cache clear           # Clear all cached data
```

**대화형 워크플로**:
```
$ mcctl player

? Select server:
❯ survival (3 players online)
  creative (0 players online)

? Select player:
❯ Steve (online)
  Alex (online)
  [Enter player name manually]

? Select action:
❯ View player info
  Add to whitelist
  Add as operator
  Ban player
  Kick player
```

### 서버 백업/복원

```bash
# 서버 구성을 백업합니다 (server.yaml, config.env, docker-compose.yml,
# ops/whitelist/ban 목록, server.properties 포함, 월드 데이터는 제외)
mcctl server-backup myserver              # Create backup with auto message
mcctl server-backup myserver -m "msg"     # Create backup with message
mcctl server-backup myserver --list       # List all backups

# 백업에서 서버를 복원합니다
mcctl server-restore myserver                   # Interactive restore (select from list)
mcctl server-restore myserver 20260120-203357   # Restore specific backup
mcctl server-restore myserver --dry-run         # Preview restore without applying
```

### 감사 로그 관리

모든 서버 작업의 감사 로그를 조회하고 관리합니다:

```bash
# 필터를 적용하여 감사 로그 목록을 표시합니다
mcctl audit list                   # List recent 50 logs
mcctl audit list --limit 100       # List 100 logs
mcctl audit list --action server.create  # Filter by action
mcctl audit list --actor cli:local  # Filter by actor
mcctl audit list --target myserver  # Filter by target server
mcctl audit list --status failure   # Show only failures
mcctl audit list --from 2026-01-01  # Date range filtering

# 통계를 표시합니다
mcctl audit stats                  # Overview of all logs

# 오래된 로그를 삭제합니다
mcctl audit purge                  # Delete logs older than 90 days (default)
mcctl audit purge --days 30        # Delete logs older than 30 days
mcctl audit purge --before 2026-01-01  # Delete before specific date
mcctl audit purge --dry-run        # Preview without deleting
mcctl audit purge --force          # Skip confirmation
```

감사 로그는 서버 수명 주기(생성, 삭제, 시작, 중지, 재시작), 플레이어 관리(화이트리스트, 차단, OP, 추방), 그리고 월드, 모드, 백업, 구성 및 설정 변경 사항을 기록합니다. 로그는 `~/minecraft-servers/data/audit.db`에 저장됩니다.
- 자동 정리는 기본적으로 켜져 있습니다. `AUDIT_RETENTION_DAYS`(기본값: 90)보다 오래된 항목은 삭제되며, 업그레이드 후 처음 시작할 때도 삭제됩니다. 보관하려면 `AUDIT_AUTO_CLEANUP=false`로 설정합니다

### 마이그레이션 (기존 서버)

기존 서버를 새로운 공유 월드 디렉터리 구조로 마이그레이션합니다:

```bash
# 마이그레이션 상태를 확인합니다
mcctl migrate status               # Show servers needing migration

# 월드를 /worlds/ 디렉터리로 마이그레이션합니다
mcctl migrate worlds               # Interactive server selection
mcctl migrate worlds --all         # Migrate all servers
mcctl migrate worlds --dry-run     # Preview changes without applying
mcctl migrate worlds --backup      # Create backup before migration
```

마이그레이션 내용:
- 월드 데이터를 `servers/<name>/data/world`에서 `worlds/<server-name>/`로 이동합니다
- `config.env`를 `EXTRA_ARGS=--universe /worlds/` 및 `LEVEL=<server-name>`으로 업데이트합니다
- 대소문자를 구분하지 않는 일치 방식으로 기존 월드를 감지합니다

v3.0.0 이전에 생성된 서버에는 아직 `server.yaml`이 없습니다. 이러한 서버는 계속 정상적으로 동작하며 mcctl이 처음 변경할 때 가져오기됩니다. 지금 바로 가져오려면:

```bash
mcctl migrate spec --all --dry-run   # Show what would be imported
mcctl migrate spec --all             # Import and write the files
mcctl migrate spec myserver --force  # Re-render one server from server.yaml (keeps .bak copies)
```

### 업데이트 및 업그레이드

mcctl과 모든 서비스를 최신 상태로 유지합니다:

```bash
# 업데이트를 확인합니다 (설치하지 않음, 종료 코드 1 = 업데이트 있음)
mcctl update --check

# CLI와 설치된 모든 서비스를 업데이트합니다 (mcctl-api, mcctl-console, shared)
mcctl update

# 확인 메시지 없이 자동으로 진행합니다 (CI/CD용)
mcctl update --yes

# mcctl CLI 바이너리만 업데이트합니다
mcctl update --cli-only
```

**옵션:**

| 옵션 | 설명 |
|--------|-------------|
| `--check` | 확인만 하고 설치하지 않습니다 (종료 코드 1 = 업데이트가 있거나 npm 레지스트리에 연결할 수 없음) |
| `--yes` | 프롬프트 없이 업데이트를 자동 승인합니다 |
| `--cli-only` | 서비스는 제외하고 CLI 바이너리만 업데이트합니다 |
| `--all` | 더 이상 사용되지 않는 별칭 (기본 동작과 동일) |

`mcctl update`는 패키지 외에도 각 서버의 `itzg/minecraft-server` 태그를 해당 `VERSION`에 맞추고(`2026.10.0-java21` 같은 고정 태그나 다이제스트는 유지) 이미지를 풀합니다. mc-router 자동 스케일링은 기존 컨테이너를 시작하므로, 중지된 서버는 이전 이미지로 깨어나게 됩니다. `mcctl update`는 이미지가 다른 중지된 서버 목록을 표시하고(나머지는 `up to date`), 터미널에서는 다시 생성할지 묻습니다(기본값 No). 실행 중인 서버는 변경하지 않으며, 새 이미지를 적용하려면 `mcctl stop <server> && mcctl start <server>`를 실행합니다.

**`update`와 `upgrade` 비교:**

| 명령어 | 용도 |
|---------|---------|
| `mcctl update` | npm 패키지(CLI, API, Console)를 업데이트하고 Console 서비스를 재시작합니다 |
| `mcctl upgrade` | CLI 업데이트 후 플랫폼 파일을 마이그레이션합니다: 새 `.env` 변수, `DOCKER_GID`, `servers/_template`, `servers/global.env`, `.env`로 이동된 콘솔 인증 키, 루트 `docker-compose.yml`의 `router` 서비스. 또한 `server.yaml`이 없는 서버 목록을 표시하고 사용하지 않는 `<root>/scripts` 폴더의 삭제를 제안합니다 |

`mcctl update`는 `mcctl upgrade`를 실행하지 **않습니다**. 이후에 직접 실행합니다:

```bash
mcctl upgrade --dry-run        # preview changes only
mcctl upgrade                  # apply (asks before changing docker-compose.yml)
mcctl upgrade --non-interactive  # apply defaults without prompting
```

`mcctl upgrade`는 `docker-compose.yml`에서 라우터의 `image` 태그와 `group_add`만 패치하고(먼저 타임스탬프가 붙은 `.bak` 파일을 생성합니다) 라우터를 다시 생성합니다. 백업, 검증, 롤백을 포함하여 릴리즈와 무관한 전체 절차는 [업그레이드 런북](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/upgrade-runbook/)을 참고합니다.

v2.x에서 v3.0.0으로 업그레이드합니까? 안내형 스크립트가 단계마다 질문하며 호스트 점검, 백업, 업데이트, 마이그레이션을 진행합니다. [업그레이드 스크립트](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/upgrade-runbook/#v300-upgrade-script)를 참고합니다.

<a id="automation-sudo-password-handling"></a>

### 자동화 (sudo 비밀번호 처리)

CI/CD 또는 스크립트 작업에서는 mDNS 등록을 위한 sudo 비밀번호를 제공할 수 있습니다:

```bash
# 환경 변수 (자동화에 권장)
MCCTL_SUDO_PASSWORD=secret mcctl create myserver

# CLI option
mcctl create myserver --sudo-password "secret"
mcctl delete myserver --sudo-password "secret"

# 대화형 모드 (avahi-daemon이 설치되어 있으면 입력을 요청합니다)
mcctl create myserver
# sudo 비밀번호를 입력합니다 (또는 Enter를 눌러 비밀번호 없이 sudo를 시도합니다): ********
```

비밀번호가 없으면 mcctl은 `sudo -n`을 실행하며, 이는 아래의 sudoers 규칙이나 캐시된 자격 증명이 있을 때 동작합니다. 그렇지 않으면 경고와 함께 mDNS 등록을 건너뜁니다. 비밀번호는 sudo 인증에만 사용됩니다.

**대안: sudoers NOPASSWD**

비밀번호 없이 실행하려면 `/etc/sudoers.d/mcctl`에 다음을 추가합니다:
```bash
# 비밀번호 없이 mcctl 명령을 허용합니다
%docker ALL=(ALL) NOPASSWD: /usr/bin/tee -a /etc/avahi/hosts
%docker ALL=(ALL) NOPASSWD: /usr/bin/sed -i * /etc/avahi/hosts
%docker ALL=(ALL) NOPASSWD: /usr/bin/systemctl restart avahi-daemon
```

### Docker 명령어 (대안)

```bash
cd ~/minecraft-servers

# mc-router와 모든 서버를 시작합니다
docker compose up -d

# 특정 서버를 시작합니다 (<server-name>을 서버 이름으로 바꿉니다)
docker compose up -d mc-<server-name>

# 특정 서버를 중지합니다
docker compose stop mc-<server-name>

# 라우터 로그를 확인합니다
docker logs -f mc-router

# 서버 로그를 확인합니다
docker logs -f mc-<server-name>

# 콘솔 접속
docker exec -i mc-<server-name> rcon-cli

# 명령을 실행합니다
docker exec mc-<server-name> rcon-cli say Hello World

# 모두 중지합니다
docker compose down
```

---

<a id="mdns-setup-guide"></a>

## mDNS 설정 가이드

mDNS(Multicast DNS)는 로컬 네트워크에서 호스트 이름을 자동으로 검색할 수 있게 합니다. 이를 통해 Minecraft 클라이언트는 hosts 파일을 구성하지 않고도 `.local` 호스트 이름으로 접속할 수 있습니다.

### 서버 호스트 설정 (Minecraft 서버가 실행되는 곳)

서버 호스트에서 `.local` 호스트 이름을 브로드캐스트하려면 avahi-daemon이 필요합니다.

#### Debian / Ubuntu (Systemd)

```bash
# avahi-daemon을 설치합니다
sudo apt update
sudo apt install avahi-daemon

# 서비스를 활성화하고 시작합니다
sudo systemctl enable avahi-daemon
sudo systemctl start avahi-daemon

# 상태를 확인합니다
sudo systemctl status avahi-daemon
```

#### CentOS / RHEL / Fedora (Systemd)

```bash
# avahi를 설치합니다
sudo dnf install avahi

# 서비스를 활성화하고 시작합니다
sudo systemctl enable avahi-daemon
sudo systemctl start avahi-daemon

# mDNS용 방화벽을 엽니다 (firewalld가 활성화된 경우)
sudo firewall-cmd --permanent --add-service=mdns
sudo firewall-cmd --reload
```

#### Arch Linux (Systemd)

```bash
# avahi와 nss-mdns를 설치합니다
sudo pacman -S avahi nss-mdns

# 서비스를 활성화하고 시작합니다
sudo systemctl enable avahi-daemon
sudo systemctl start avahi-daemon

# .local 이름 확인을 위해 /etc/nsswitch.conf를 편집합니다
# hosts 줄의 'resolve' 앞에 'mdns_minimal [NOTFOUND=return]'을 추가합니다
```

#### Alpine Linux (OpenRC)

```bash
# avahi를 설치합니다
apk add avahi

# 기본 런레벨에 추가하고 시작합니다
rc-update add avahi-daemon default
rc-service avahi-daemon start

# 상태를 확인합니다
rc-service avahi-daemon status
```

### 클라이언트 설정 (서버에 접속하는 쪽)

#### Linux

서버 설정과 동일합니다. 위의 안내에 따라 avahi-daemon을 설치합니다.

#### macOS

설정이 필요 없습니다. macOS에는 Bonjour 지원이 내장되어 있습니다.

#### Windows

**옵션 1: Bonjour Print Services (권장)**
1. Apple에서 [Bonjour Print Services](https://support.apple.com/kb/DL999)를 다운로드합니다
2. 설치하고 필요하면 재시작합니다
3. `.local` 호스트 이름이 자동으로 확인됩니다

**옵션 2: iTunes**
iTunes를 설치하면 Bonjour 지원도 함께 설치됩니다.

**옵션 3: WSL2 (Windows Subsystem for Linux)**
```bash
# WSL2 Ubuntu 내부에서
sudo apt update
sudo apt install avahi-daemon

# avahi-daemon을 시작합니다
sudo systemctl enable avahi-daemon
sudo systemctl start avahi-daemon

# 참고: WSL2 네트워크는 브리지 방식이므로 WSL 내 Linux 앱에서는 mDNS 검색이 작동합니다
# Windows 앱의 경우 Option 1 또는 2를 사용합니다
```

### mDNS 설정 확인

```bash
# Linux/macOS에서 호스트 이름 확인을 테스트합니다
ping myserver.local

# 또는 avahi-browse를 사용하여 서비스를 검색합니다
avahi-browse -art

# 호스트 이름이 avahi에 등록되어 있는지 확인합니다
cat /etc/avahi/hosts
```

### mDNS 문제 해결

| 문제 | 해결 방법 |
|-------|----------|
| `.local`이 확인되지 않음 | avahi-daemon이 실행 중이고 방화벽에서 UDP 5353을 허용하는지 확인합니다 |
| 호스트 이름 충돌 | `/etc/avahi/hosts`에 중복 항목이 있는지 확인합니다 |
| Windows에서 확인되지 않음 | Bonjour Print Services를 설치합니다 |
| Linux에서는 되지만 Windows에서는 안 됨 | Windows에는 Bonjour가 필요합니다. 또는 hosts 파일을 대안으로 사용합니다 |

---

## 변경 로그

### [3.7.0] - 2026-12-25

Claude Code 같은 AI 클라이언트와 대화하며 다른 컴퓨터의 서버를 관리할 수 있습니다. `mcctl mcp`와 Claude Code 플러그인이 mcctl-api에 연결합니다. 삭제·초기화·복원 도구는 기본으로 꺼져 있지만, 콘솔 명령은 기본으로 실행할 수 있습니다. 감사 로그에는 더 이상 비밀번호가 평문으로 저장되지 않습니다. [AI 원격 관리 가이드](docs/advanced/ai-remote-management.ko.md)

### [3.6.2] - 2026-12-22

Kubernetes API·콘솔 이미지와 Helm 차트를 GitHub Container Registry에 발행하므로 k3s나 MicroK8s에 설치할 때 레포를 받거나 빌드할 필요가 없습니다. [k3s 가이드](docs/usage/kubernetes.ko.md)

### [3.6.1] - 2026-12-22

Kubernetes 런타임의 미리보기 표기를 해제하고, Kubernetes 문서를 가이드 아래로 옮겨 k3s 가이드를 새로 만들었으며, 랜딩 페이지에 소개를 추가했습니다. 문서만 바뀌었습니다. [k3s 가이드](docs/usage/kubernetes.ko.md)

### [3.6.0] - 2026-12-22

Kubernetes 런타임: 콘솔, 관리 API, mc-router를 k3s나 MicroK8s에서 실행하고 클러스터 API를 통해 CLI나 콘솔로 서버, 월드, 백업, 지도를 관리합니다. 기본 런타임은 계속 Docker Compose입니다. [Kubernetes (k3s)](docs/usage/server-management.ko.md#kubernetes-k3s) · [클러스터 설치 및 관리](docs/getting-started/kubernetes.ko.md)

### [3.5.0] - 2026-12-21

감사 로그에 플레이어 접속 및 퇴장이 기록되고, Tailscale을 브라우저 로그인이나 OAuth App으로 설정할 수 있으며, mcctl 업데이트가 있으면 콘솔에 표시됩니다. 라이브 백업은 저장이 확인될 때까지 기다립니다. [감사 로그](docs/cli/audit-log.ko.md) · [웹 콘솔](docs/console/web-console.ko.md)

### [3.4.1] - 2026-12-17

Windows 설정에서 어떤 관리자 단계가 실패했는지와 종료 코드를 보고합니다. 복구 기능이 이전 CLI 업데이트 알림을 인식합니다. [Windows 설정 가이드](docs/getting-started/windows.ko.md)

### [3.4.0] - 2026-12-17

Windows 11에서 로그인 전에 관리형 Minecraft WSL 환경과 구성된 LAN 서비스를 시작할 수 있습니다. [Windows 설정 가이드](docs/getting-started/windows.ko.md)

### [3.3.2] - 2026-12-17

WSL을 활성화하는 데 재시작이 필요한 경우 Windows 설정에서 취소 가능한 재시작을 제안합니다. npm 런처는 Ubuntu를 다운로드하는 동안 진행 표시기를 계속 표시하며, npm 실패 시 복구 안내와 함께 보고합니다. [Windows 설정 가이드](docs/getting-started/windows.ko.md)

### [3.3.1]

**Windows 11 터미널 미리 보기.** 버전이 지정된 npm 런처 또는 Node가 필요 없는 PowerShell ZIP을 사용하여 WSL 2, Docker, Windows 대시보드를 설정합니다. 미리 보기에는 독립적인 LAN 제어와 선택적 Tailscale 접속이 포함됩니다. [Windows 설정 가이드](docs/getting-started/windows.ko.md)

**수정:** 새로 설치할 때 필요한 서버 Compose include 템플릿이 CLI 패키지에 포함됩니다 (#955).

### [3.2.1] - 2026-12-09

**업그레이드:** `mcctl update`를 실행한 다음 `mcctl upgrade`를 실행합니다. `io.mcctl.*` 레이블 도입 이전에 설치했고 Tailscale을 사용하는 경우 `mcctl upgrade`가 라우터 레이블을 추가하므로, 이후 `mcctl tailscale start`를 실행합니다.

**수정:** ASCII가 아닌 표시 이름을 가진 사용자의 콘솔 호출 (#915), `mcctl upgrade`가 라우터에 `io.mcctl.role` 레이블을 추가하여 Tailscale PROXY가 더 이상 대기 상태로 남지 않음 (#941), `mcctl tailscale status`가 PROXY를 실제로 활성화된 경우에만 켜짐으로 표시 (#942), `mcctl create` 및 `delete`가 터미널 없이 sudo 비밀번호를 더 이상 묻지 않음 (#943). [CHANGELOG.md](CHANGELOG.md)를 참고합니다.

### [3.2.0] - 2026-12-07

**업그레이드:** `mcctl update`를 실행한 다음 `mcctl upgrade`를 실행합니다(템플릿의 mc-router 이미지가 1.57.2로 변경되고 라우터가 다시 생성됩니다). Tailscale은 옵트인 방식이므로 `mcctl tailscale setup`을 실행하기 전까지는 아무것도 변경되지 않습니다.

**보안:** 콘솔 SSE 프록시 강화 및 상태를 변경하는 API 경로에 관리자 전용 검사를 추가했습니다. 특히 tailnet에 콘솔을 노출하기 전에 3.2.0으로 업데이트합니다.

**추가:** Tailscale 원격 접속(미리 보기): `mcctl tailscale`, tailnet 내부의 HTTPS 콘솔 및 플레이어 접속, Paper/Purpur/Folia에서 실제 플레이어 IP 표시, 콘솔의 원격 접속 카드 (#895-#904), 무인 `mcctl init` (#888). 실제 tailnet에서의 엔드 투 엔드 테스트는 아직 진행 중이므로 문제가 있으면 GitHub 이슈로 보고합니다.

**수정:** Tailscale 주소 및 `https://`를 통한 콘솔 로그인 (#895, #896). **알려진 문제:** ASCII가 아닌 표시 이름을 가진 사용자의 콘솔 호출이 실패합니다 (#915). [CHANGELOG.md](CHANGELOG.md)를 참고합니다.

### [3.1.1] - 2026-11-23

**수정:** v3.0.0부터 v3.1.0까지의 npm 설치 환경에서 `@minecraft-docker/shared`에 번들 서버 템플릿이 포함되지 않아 콘솔에서 서버 생성이 실패하던 문제 (#882).

### [3.1.0] - 2026-10-25

**업그레이드:** 업데이트 후 기존 `internal` 방식으로 설치된 mcctl-api를 루프백에 바인딩합니다(업그레이드 런북 4-3). 콘솔에서 저장한 게임 모드는 이제 `MODE`에 기록되므로 다음 시작 시점부터 적용됩니다. 터미널 없이 `mcctl world delete <world>`를 실행하려면 `--force` 또는 `-y`가 필요합니다.

**보안:** 원격 클라이언트가 mcctl-api의 IP 허용 목록 검사(기본 `internal` 접근 모드 포함)를 우회할 수 있었습니다 (#833). 3.1.0으로 업데이트하고, 그 전까지는 다른 호스트에서 5001 포트로의 접근을 차단합니다.

**추가:** 콘솔 서버 삭제 대화 상자에서 선택적으로 sudo 비밀번호를 입력할 수 있습니다 (#761).

**수정:** CLI 인수 파싱 (#824), CLI만 설치된 호스트에서의 `mcctl update`/`init` (#825), 고정 이미지 태그 유지 (#798), 새 서버에 해당 버전에 필요한 Java 이미지 적용 (#826), `mcctl world delete`가 먼저 확인 (#823), CLI 관련 소소한 후속 수정 (#828). [CHANGELOG.md](CHANGELOG.md)를 참고합니다.

### [3.0.2] - 2026-10-24

**업그레이드:** v3.0.x에서는 `mcctl update`를 실행하고, v2.x에서는 `upgrade-v3.sh`를 사용합니다.

**수정:** `mcctl update`와 `upgrade-v3.sh`가 이미 최신 이미지로 실행되는 중지된 서버의 재생성을 더 이상 제안하지 않고 `up to date`로 보고합니다 (#810). [CHANGELOG.md](CHANGELOG.md)를 참고합니다.

### [3.0.1] - 2026-10-24

**업그레이드:** v2.x에서는 수정된 `upgrade-v3.sh`를 사용하고, v3.0.0에서는 `mcctl update`를 두 번 실행합니다(중지된 서버 재생성 제안에는 새 CLI가 필요합니다).

**수정:** `upgrade-v3.sh`의 재시작 및 롤백 출력 (#794), 터미널 없이 실행하는 `mcctl console service` (#795), `mcctl update`가 중지된 서버의 재생성을 제안 (#796).

**변경:** 콘솔 라우팅 테이블을 서버별로 그룹화 (#799), 루트 `pnpm test`가 e2e를 건너뛰며 e2e에는 명시적 대상이 필요 (#797). [CHANGELOG.md](CHANGELOG.md)를 참고합니다.

### [3.0.0] - 2026-10-24

**호환성 깨짐:** 모든 Bash 스크립트가 제거되었습니다 (#715). [업그레이드 스크립트](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/upgrade-runbook/#v300-upgrade-script)를 실행하거나(먼저 `curl -fsSL https://raw.githubusercontent.com/smallmiro/minecraft-server-manager/main/scripts/upgrade-v3.sh | bash -s -- --dry-run` 실행), [런북](https://minecraft-server-manager.readthedocs.io/en/latest/ko/advanced/upgrade-runbook/#v300-scripts)을 따릅니다.

**추가:** `server.yaml`(ServerSpec) 및 `mcctl migrate spec`, `mcctl delete --delete-world`, 라우터 실시간 로그 및 상태 SSE, `POST /api/router/restart`, `GET /api/servers?include=summary`.

**변경:** 서버 생성, 삭제, 백업을 TypeScript에서 수행합니다. 삭제 시 기본적으로 월드를 유지합니다. 콘솔 대시보드, 서버 상세 및 라우팅 페이지를 호스트 이름 라우팅 테이블과 함께 Bento 기반으로 재구성했습니다.

**제거:** `scripts/` 및 스크립트 기반 `@minecraft-docker/shared` 내보내기. [CHANGELOG.md](CHANGELOG.md)를 참고합니다.

### [2.33.0] - 2026-10-18

**업그레이드:** `mcctl upgrade`를 실행한 다음 `mcctl console service restart --console`을 실행합니다. 2.31.x 이하 버전에서는 이 버전으로 바로 업그레이드합니다 (#699).

**변경:**
- 서버 생성 대화 상자에서 sudo 비밀번호가 비어 있으면 생성 전에 확인합니다. 기본값은 VANILLA / `LATEST`입니다 (#700)
- 라우팅 테이블의 호스트 이름 목록이 접힌 상태로 시작합니다

**수정:**
- `.env`에 이전 `BETTER_AUTH_*` 값이 있을 때 2.32.0으로 업그레이드하면 콘솔 사용자가 로그아웃되던 문제: 이제 `mcctl upgrade`가 값을 `.env`로 옮기기 전까지 ecosystem 값이 우선하며, 그동안 플랫폼 설정에서 해당 키를 읽기 전용으로 표시합니다 (#699)
- `mcctl console init`이 더 이상 오래된 `.env` 세션 시크릿을 유지하지 않습니다 (#699)

### [2.32.0] - 2026-10-18

**업그레이드:** `mcctl upgrade`를 실행한 다음, 플랫폼 시크릿이 컨테이너에서 제거되도록 모든 서버를 중지했다가 다시 시작합니다 (#685). 릴리즈되지 않은 2.31.1 핫픽스가 포함되어 있습니다.

**추가:**
- **플랫폼 설정(관리자)**: 콘솔 설정 페이지에서 플랫폼 `.env`를 조회 및 편집합니다. 쓰기 전용 시크릿, 충돌 감지, 재시작 안내, 키 이름별 감사 로그를 제공합니다 (#683)
- 콘솔 인증 설정(`BETTER_AUTH_SECRET`, `BETTER_AUTH_BASE_URL`)을 플랫폼 `.env`에서 읽습니다 (#686)
- `mcctl init` 시 무작위 `RCON_PASSWORD` 생성 (#680), `mcctl create --enable-whitelist` (#679), 모든 접속 주소를 복사 버튼과 함께 LAN 우선으로 표시 (#681)

**변경:**
- 새 서버에서는 화이트리스트가 기본적으로 꺼져 있습니다 (#679)
- `mcctl console init`이 mcctl-api가 인식하는 접근 모드를 기록합니다 (#633)

**수정:**
- 플랫폼 시크릿이 더 이상 서버 컨테이너에 전달되지 않습니다 (`servers/global.env`) (#685)
- sudo 비밀번호가 더 이상 `/etc/avahi/hosts`에 기록되지 않습니다 (#682)
- `DELETE /api/audit-logs`에 관리자 권한이 필요합니다 (#689). `.env` 쓰기를 원자적이고 bash에 안전하게 처리합니다 (#688)
- 일반 HTTP에서의 복사 (#681), 가짜 `[0m` 플레이어 (#600), Minecraft 26.x 월드 정보 (#601), 감사 로그 손상 시 CLI 종료 코드 (#602), `mcctl console service status` 가동 시간/상태 (#677)

### [2.31.0] - 2026-10-11

**추가:**
- **콘솔 사용 분석(GA4)**: 설치별 익명 `installId` + 정규화된 페이지 경로 + 콘솔 버전만 수집하며, 호스트 이름/IP, 서버/월드 이름, 쿼리 또는 계정 데이터는 수집하지 않습니다. `.mcctl.json`에 `"telemetry": false`를 설정하거나 `DO_NOT_TRACK=1`로 수집을 거부할 수 있습니다 (#631)

**수정:**
- `mcctl console user/api`가 이제 `--role`, `--password`, `--json`, `--force`를 적용합니다 (#628)

### [2.30.0] - 2026-10-11

제품 동작 변경 사항은 없습니다. 문서 및 개발 워크플로 릴리즈입니다.

- **문서**: 업그레이드 후 검증을 포함한 업그레이드 런북 (#577, #579), README 개선 (#581, #583), 기여자 가이드 `DEVELOPMENT.md` (#587)
- **개발 워크플로**: `/work` Stop 훅 (#585), 기여자(포크) 모드 (#589), 에이전트 라우팅 및 난이도 단계 (#591), 세션별 작업 상태 (#593)

### [2.29.1] - 2026-10-10

**수정:**
- **월드 맵 렌더링** - 비어 있는 네더/엔드가 있는 월드에서 더 이상 실패("exit code 1")하지 않으며, 해당 차원은 경고와 함께 건너뜁니다 (#575, #576)
- **월드 맵 기본 보기** - 맵 목록을 오버월드 → 네더 → 엔드 순으로 다시 작성하여 뷰어가 오버월드에서 열립니다. 기존 월드에 적용하려면 다시 렌더링합니다 (#575, #576)

### [2.29.0] - 2026-10-10

**추가:**
- **`mcctl upgrade`가 루트 `docker-compose.yml`의 라우터를 패치**합니다(image + `group_add`). 차이점 표시, 확인, 백업을 함께 수행합니다 (#562, #569)
- 월드 패널의 **광석 및 블록 통계** 시각화 (#567, #568)

**변경:**
- **mc-router 1.43.1 → 1.47.1**: 이제 라우터가 Docker 소켓에 접근하려면 `DOCKER_GID`가 필요합니다 (#549, #559)

### [2.28.0] - 2026-10-01

**변경:**
- 웹 콘솔 전체에 **Bento 레이아웃**을 적용하고, 데이터를 불러오지 못하면 "Unavailable"/"Reconnecting" 상태를 정확히 표시합니다

### [2.27.0] - 2026-09-27

**추가:**
- **서버 플레이어 패널** - 온라인/오프라인 명단, 통계, 위치, 세션 기록을 제공하는 플레이어 탭 (#528)

### [2.26.0] - 2026-06-28

**추가:**
- **월드 정보 패널** 및 **BlueMap 월드 맵** (#525, #529)
- 모드팩에서 **클라이언트 전용 모드 자동 감지** (#524, #527)

### [2.23.0] - 2026-06-21

**추가:**
- **ZIP에서 월드 생성** 및 서버 생성 시 유연한 월드 선택 (#490, #491)

전체 버전 기록은 [CHANGELOG.md](CHANGELOG.md)를 참고합니다.

---

## 링크

- [코드 서명 정책](CODE_SIGNING_POLICY.md)
- [개인정보 처리방침](https://mcctl.mirolab.dev/privacy.html)

- **문서**: https://minecraft-server-manager.readthedocs.io/
- **GitHub**: https://github.com/smallmiro/minecraft-server-manager
- **후원**: https://github.com/sponsors/smallmiro
- **변경 로그**: [CHANGELOG.md](CHANGELOG.md)
- **AI 어시스턴트**: [mcctl에 대해 질문하기](https://notebooklm.google.com/notebook/e91b656e-0d95-45b4-a961-fb1610b13962)

### 기반 프로젝트

- **itzg/minecraft-server**: https://hub.docker.com/r/itzg/minecraft-server/
- **itzg/mc-router**: https://github.com/itzg/mc-router
- **공식 문서**: https://docker-minecraft-server.readthedocs.io/
