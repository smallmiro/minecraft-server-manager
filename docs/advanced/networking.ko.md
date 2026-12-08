# 네트워킹 가이드

nip.io, mDNS, mc-router를 사용하여 Minecraft 서버의 호스트네임 기반 라우팅을 설정합니다.

## 개요

플랫폼은 다음 호스트네임 방식을 지원합니다:

| 방법 | URL 예제 | 클라이언트 설정 | 접속 가능한 곳 |
|------|----------|----------------|----------|
| **nip.io** (권장) | `myserver.192.168.1.100.nip.io:25565` | 없음 | 이름에 든 IP에 접근할 수 있는 네트워크 (LAN, VPN) |
| **mDNS** | `myserver.local:25565` | avahi/Bonjour | LAN만 |

mc-router는 클라이언트가 보낸 호스트네임으로 서버를 고르므로 `192.168.1.100:25565` 같은 IP만으로는 서버에 접속할 수 없습니다. 인터넷에서 접속하려면 [외부 접속](external-access.ko.md)을 참조하세요.

## nip.io Magic DNS

**모든 사용자에게 권장됩니다.**

nip.io는 IP 주소가 포함된 호스트네임을 자동으로 해석하는 magic DNS 서비스입니다:

```
myserver.192.168.1.100.nip.io → 192.168.1.100
creative.192.168.1.100.nip.io → 192.168.1.100
modded.192.168.1.100.nip.io   → 192.168.1.100
```

### 작동 방식

1. 클라이언트가 `myserver.192.168.1.100.nip.io:25565`에 접속
2. DNS 쿼리가 nip.io 서비스로 전달
3. nip.io가 호스트네임에서 `192.168.1.100`을 추출
4. `192.168.1.100`을 IP 주소로 반환
5. 클라이언트가 `192.168.1.100:25565`에 접속
6. mc-router가 호스트네임 `myserver.192.168.1.100.nip.io`로 연결 수신
7. mc-router가 호스트네임을 기반으로 올바른 서버로 라우팅

### 설정

`.env`에 호스트 IP를 설정합니다:

```bash
# ~/minecraft-servers/.env
HOST_IP=192.168.1.100
```

서버를 생성하면 mcctl이 두 호스트네임을 모두 서버의 `mc-router.host` 라벨에 넣습니다:

- `myserver.192.168.1.100.nip.io:25565` (nip.io, `HOST_IPS`의 주소마다 하나, 없으면 `HOST_IP`)
- `myserver.local:25565` (mDNS)

`mcctl status`의 HOSTNAME 열에서 확인할 수 있습니다.

### 장점

- **클라이언트 설정 불필요** - 즉시 작동
- **여러 네트워크에서 작동** - 이름에 든 IP에 접근할 수 있는 모든 네트워크(LAN, `HOST_IPS`의 VPN 주소 등)에서 접속 가능
- **간단한 설정** - .env에 HOST_IP만 설정
- **다중 서버** - 각 서버가 고유한 호스트네임을 가짐

### 요구사항

- DNS 해석을 위한 인터넷 접속
- .env에 HOST_IP가 올바르게 설정됨
- mc-router가 실행 중이어야 함

---

## mDNS (Multicast DNS)

mDNS는 `.local` 호스트네임이 로컬 네트워크에서 작동하게 합니다.

### 작동 방식

1. avahi-daemon이 로컬 네트워크에 호스트네임을 브로드캐스트
2. mDNS를 지원하는 클라이언트가 호스트네임을 발견
3. 수동 /etc/hosts 설정 불필요

### 서버 설정

#### avahi-daemon 설치

=== "Ubuntu/Debian"
    ```bash
    sudo apt install avahi-daemon
    sudo systemctl enable --now avahi-daemon
    ```

=== "CentOS/RHEL"
    ```bash
    sudo dnf install avahi
    sudo systemctl enable --now avahi-daemon
    ```

=== "Arch Linux"
    ```bash
    sudo pacman -S avahi nss-mdns
    sudo systemctl enable --now avahi-daemon
    ```

#### 호스트네임 등록

avahi-daemon이 설치되어 있으면 `mcctl create`가 `<name>.local`을 등록합니다. 첫 번째 호스트 주소(`HOST_IPS`, 없으면 `HOST_IP`; IPv4만)로 `/etc/avahi/hosts`에 `<ip> <name>.local`을 추가하고 sudo로 avahi-daemon을 재시작합니다:

- `/etc/avahi/hosts`가 있으면 sudo 비밀번호를 묻습니다. 스크립트에서는 `--sudo-password`를 넘기거나 `MCCTL_SUDO_PASSWORD`를 설정하세요. Enter를 누르면 비밀번호 없이 sudo를 시도합니다.
- 비밀번호 없이 쓰려면 mcctl이 실행하는 명령을 허용하세요. 예를 들어 `/etc/sudoers.d/mcctl`에:

    ```
    %docker ALL=(ALL) NOPASSWD: /usr/bin/tee -a /etc/avahi/hosts
    %docker ALL=(ALL) NOPASSWD: /usr/bin/sed -i * /etc/avahi/hosts
    %docker ALL=(ALL) NOPASSWD: /usr/bin/systemctl restart avahi-daemon
    ```

- sudo가 실패해도 서버는 생성되고 mcctl이 경고를 출력합니다. 이때는 아래처럼 직접 추가하세요.
- `mcctl delete`는 같은 방식으로 `<name>.local` 줄을 지웁니다.

수동 등록:

```bash
# 항목 추가
echo "192.168.1.100 myserver.local" | sudo tee -a /etc/avahi/hosts

# avahi 재시작
sudo systemctl restart avahi-daemon
```

### 클라이언트 설정

| OS | 필요한 설정 |
|----|------------|
| **Linux** | avahi-daemon 설치 (보통 사전 설치됨) |
| **macOS** | 없음 (Bonjour 내장) |
| **Windows** | Bonjour 설치 (iTunes 또는 Bonjour Print Services) |

#### Windows 클라이언트

1. [Bonjour Print Services](https://support.apple.com/kb/DL999) 다운로드
2. 설치 후 재시작
3. `.local` 호스트네임이 해석됨

#### Linux 클라이언트

```bash
# Ubuntu/Debian
sudo apt install avahi-daemon libnss-mdns

# nss-mdns가 설정되었는지 확인
grep mdns /etc/nsswitch.conf
# 다음과 같이 표시되어야 함: hosts: files mdns4_minimal [NOTFOUND=return] dns
```

### mDNS 문제 해결

```bash
# avahi가 실행 중인지 확인
systemctl status avahi-daemon

# 등록된 호스트네임 목록
cat /etc/avahi/hosts

# 해석 테스트
avahi-resolve -n myserver.local

# 네트워크 인터페이스 확인
avahi-daemon --check
```

---

## mc-router 설정

mc-router는 호스트네임 기반 라우팅과 자동 스케일링을 처리합니다.

!!! info "고정된 버전"
    플랫폼은 재현 가능한 배포를 위해 `docker-compose.yml`에서 `itzg/mc-router`를 `1.47.1`로 고정합니다.
    `1.42.0` 대비 이 릴리스는 이벤트 기반 Docker 폴링(자동 스케일 반응성 향상),
    타임존(`TZ`) 지원, `--log-level` 옵션을 추가했습니다. 호환성을 깨는 변경(breaking change)은 없으며,
    여기서 사용하는 라벨 기반 `--in-docker` 자동 스케일 방식은 설정 변경이 필요하지 않습니다.

    `1.46`부터 mc-router는 non-root 사용자로 실행됩니다. compose 파일이 `group_add: ["${DOCKER_GID:-999}"]`로
    Docker 소켓의 그룹을 추가하며, `mcctl init`/`mcctl upgrade`가 `DOCKER_GID`를 감지해 `.env`에 기록합니다.

### mcctl로 라우터 관리

```bash
# 라우터 상태 확인
mcctl status router

# 라우터 시작 (docker-compose.yml을 바꾼 뒤에는 컨테이너도 다시 만듦)
mcctl router start

# 실행 중인 컨테이너 재시작 (현재 설정 유지)
mcctl router restart

# 라우터 중지
mcctl router stop
```

### Docker 라벨

각 서버는 mc-router 검색을 위해 Docker 라벨을 사용합니다. `mcctl create`가 자동으로 설정합니다:

```yaml
# servers/myserver/docker-compose.yml (자동 생성됨)
services:
  mc-myserver:
    labels:
      mc-router.host: "myserver.local,myserver.192.168.1.100.nip.io"
```

### 자동 스케일링 설정

mc-router 설정은 `.env`가 아니라 `~/minecraft-servers/docker-compose.yml`의 `router` 서비스에 있습니다:

```yaml
services:
  router:
    environment:
      IN_DOCKER: "true"
      AUTO_SCALE_UP: "true"          # 접속 시 서버 시작
      AUTO_SCALE_DOWN: "true"        # 유휴 서버 중지 (참고 사항 확인)
      AUTO_SCALE_DOWN_AFTER: "10m"   # 서버를 중지하기 전 유휴 시간
      DOCKER_TIMEOUT: "120s"         # 서버 시작 대기 시간 (Go time.Duration: 120s, 2m; 정수만 쓰면 실패)
```

수정한 뒤 라우터를 다시 만듭니다(`mcctl router restart`는 예전 설정을 유지합니다):

```bash
mcctl router start
```

`mcctl upgrade`는 라우터의 이미지 태그만 바꾸고 없는 키(`group_add`, `logging`, `io.mcctl.role` 레이블, PROXY 환경 변수)만 추가하며 기존 값은 바꾸지 않으므로 직접 수정한 내용은 유지됩니다.

서버 하나만 자동 스케일링을 끄려면 `servers/<name>/server.yaml`에서 `routing.autoScale.up` 또는 `routing.autoScale.down`을 `false`로 바꾸고 `mcctl migrate spec <name>`을 실행한 뒤 컨테이너를 다시 만드세요. 실행 중이면 `mcctl stop <name> && mcctl start <name>`, 중지 상태면 `mcctl start <name>`입니다. 이 값은 서버의 `mc-router.auto-scale-up` / `mc-router.auto-scale-down` 라벨이 됩니다.

!!! info "AUTO_SCALE_DOWN"
    mc-router v1.39.1 이후 자동 스케일 다운이 완전히 지원됩니다.
    서버는 설정된 유휴 시간 초과 후 자동으로 중지됩니다 (기본값: 10분).
    이전에 플레이어 연결 끊김을 유발했던 경쟁 조건이 수정되었습니다.
    자세한 내용은 [mc-router #507](https://github.com/itzg/mc-router/issues/507)을 참조하세요.

### 다중 호스트네임

여러 네트워크(LAN + VPN)에서 동시에 접속하려면 다중 IP를 설정합니다:

```bash
# ~/minecraft-servers/.env
HOST_IPS=192.168.1.100,100.64.0.5
```

각 IP에 대해 호스트네임이 생성됩니다:
- `myserver.192.168.1.100.nip.io` (LAN)
- `myserver.100.64.0.5.nip.io` (VPN)

!!! tip "HOST_IP vs HOST_IPS"
    - `HOST_IP`: 단일 IP 주소 (기본)
    - `HOST_IPS`: 쉼표로 구분된 다중 IP (VPN mesh용)

    `HOST_IPS`가 설정되면 `HOST_IP`보다 우선합니다.

---

## VPN Mesh 네트워크

Tailscale이나 ZeroTier 같은 VPN mesh를 사용하면 어디서든 서버에 접속할 수 있습니다.

### 왜 VPN Mesh를 사용하나요?

| 시나리오 | 해결책 |
|---------|--------|
| 친구가 다른 네트워크에 있음 | VPN mesh로 가상 LAN 구성 |
| 외부에서 홈 서버 접속 | 포트포워딩 없이 VPN으로 접속 |
| 여러 위치에서 접속 | 다중 IP로 모든 네트워크 지원 |

### Tailscale 사이드카 (권장)

mcctl은 Tailscale을 `mcctl-tailscale`이라는 컨테이너(플랫폼 `docker-compose.yml`의 `tailscale` 서비스, 이미지 `tailscale/tailscale`, userspace 네트워킹, `minecraft-net`에 연결)로 대신 실행할 수 있습니다. tailnet 안에 공개하는 것은 mc-router를 통한 Minecraft(포트 `25565`)와 HTTPS 웹 콘솔(포트 `443`) 두 가지뿐이며, 인터넷에는 아무것도 노출하지 않습니다.

**호스트의 Tailscale은 건드리지 않습니다.** 호스트에서 이미 `tailscaled`가 실행 중이면 그대로 둡니다. 사이드카는 자기 이름과 IP를 가진 tailnet의 두 번째 독립 노드이므로 둘을 동시에 실행할 수 있습니다.

| | 사이드카 (`mcctl tailscale`) | 호스트에 설치한 Tailscale |
|---|---|---|
| 설치 주체 | mcctl이 컨테이너로 | 사용자가 호스트에 |
| 노드 | 두 번째 노드(기본 이름 `mcctl`) | 호스트 자체 |
| 콘솔 | Tailscale 인증서를 쓰는 `https://<name>.<tailnet>.ts.net` | `http://<tailscale-ip>:5000` |
| 실제 플레이어 IP | mcctl이 설정하는 PROXY protocol | mcctl이 설정하지 않음 |
| 접근 범위 | mc-router(25565)와 콘솔(443)만 | 호스트의 모든 포트 |

**tailnet 사전 조건**(Tailscale 관리 콘솔):

- **MagicDNS**를 켭니다.
- **HTTPS Certificates**를 켭니다.
- 노드용 **auth key**를 *태그가 붙은* 키로 만듭니다(노드가 사용자가 아니라 태그에 속하게 됩니다). 키는 한 번만 쓰므로 reusable을 끈 키로 충분합니다.

!!! note "Certificate Transparency"
    HTTPS 인증서는 공개 인증 기관이 발급하므로 `<name>.<tailnet>.ts.net` 전체 이름이 공개 Certificate Transparency 로그에 나타납니다. 공개되어도 괜찮은 노드 이름을 고르세요.

#### CLI로 설정

```bash
mcctl tailscale setup --auth-key tskey-auth-xxxxx --hostname mcctl
```

`--auth-key`가 없고 노드에 저장된 ID도 없으면 `setup`이 키를 묻습니다(입력은 가려집니다). `mcctl init`도 같은 단계를 제공합니다(`--tailscale-key <key>` 또는 `--no-tailscale`). `setup`은 `docker-compose.yml`에 `tailscale` 서비스를 추가하고(먼저 백업을 만듭니다), `tailscale/config/serve.json`을 쓰고, 사이드카를 시작해 로그인을 기다린 뒤 다음을 수행합니다.

- `.env`에 `TAILSCALE_CONSOLE_URL`을 설정합니다(예: `https://mcctl.tail1.ts.net`).
- 사이드카의 tailnet IP를 `HOST_IPS`에 추가합니다.
- 라우터가 새 호스트명을 알도록 서버 파일을 다시 렌더링합니다.

`mcctl tailscale status`로 확인합니다. 옵션과 JSON 출력은 [mcctl tailscale](../cli/commands.md#tailscale)에 있습니다.

#### 웹 콘솔로 설정

**Routing** 페이지의 **Remote Access (Tailscale)** 카드에서 사이드카 상태를 보고, 관리자는 같은 작업(설정, 시작, 정지)을 실행할 수 있습니다. [원격 접속 (Tailscale)](../console/web-console.md#원격-접속-tailscale)을 참조하세요. API 라우트는 [Tailscale](../api/endpoints.md#tailscale)에 있습니다.

#### 로그인과 auth key

- `TAILSCALE_AUTH_KEY`는 첫 로그인까지만 필요합니다. 이후 노드 ID는 `tailscale/state`(mcctl 루트 안, 디렉터리 권한 `0700`, 파일 소유자 root)에 저장됩니다. `setup`이 키를 `.env`에 저장하지만 노드가 올라온 뒤에는 쓰지 않으므로 지워도 됩니다.
- `tailscale/state`는 **mcctl 백업에 포함되지 않습니다**. 삭제하면 사이드카가 **새 노드**(고유한 tailnet IP를 가진 새 노드)로 등록되므로 새 auth key가 필요합니다. 이전 노드는 Tailscale 관리 콘솔에서 제거하세요.
- 대화형 로그인 링크(`authUrl`)는 노드가 `NeedsLogin` 상태일 때만, 관리자에게만 제공됩니다. 키가 없으면 사이드카가 약 1분 뒤 기다림을 포기하므로, 로그인은 새 auth key를 쓰는 방법이 확실합니다.

#### 접속

- **콘솔:** tailnet에 속한 기기에서 `TAILSCALE_CONSOLE_URL` 주소(`https://<name>.<tailnet>.ts.net`)를 엽니다. 콘솔은 정확히 이 주소에서의 로그인을 허용합니다. [웹 콘솔](../console/web-console.md)을 참조하세요.
- **Minecraft:** `<server>.<tailnet-ip>.nip.io:25565`(예: `survival.100.64.0.5.nip.io:25565`). IP는 사이드카의 `tailnetIPv4`입니다.

서버 컨테이너는 만들어질 때의 호스트명을 유지합니다. `setup`과 `start`는 실행 중이 아닌 서버를 (시작하지 않고) 재생성하지만 실행 중인 서버는 절대 재생성하지 않습니다. 대상 서버를 목록으로 보여 주므로, 플레이어가 끊겨도 되는 때에 서버마다 `mcctl stop <name> && mcctl start <name>`을 실행하세요.

!!! note "엔드 투 엔드 검증은 하지 않았습니다"
    여기에 적은 명령, 파일, API 동작은 코드와 일치합니다. 원격 tailnet 기기에서 사이드카를 거쳐 서버에 이르는 전체 경로는 tailnet 정책에 따라 달라지며 모든 환경에서 검증하지는 않았습니다.

### 실제 플레이어 IP (PROXY protocol)

사이드카 뒤에서는 실제 주소를 전달받지 않으면 mc-router가 사이드카를 클라이언트로 봅니다. PROXY protocol을 쓰면 사이드카가 플레이어의 tailnet 주소를 mc-router에 넘깁니다. `setup`은 기본적으로 이를 켭니다(`--no-proxy-protocol`로 끕니다).

- **mc-router는 주소 하나만 신뢰합니다.** `ROUTER_TRUSTED_PROXIES`는 `<sidecar-ip>/32`이며 서브넷 전체가 아닙니다. 사이드카는 `minecraft-net` 서브넷의 마지막 사용 가능 주소(`TAILSCALE_IPV4`, 기본값 `172.28.255.254`)를 씁니다. `minecraft-net`에 설정된 서브넷이 있어야 하며, 없으면 `setup`이 PROXY 수신을 켜지 않고 경고합니다.
- **라우터가 먼저입니다.** 사이드카는 실행 중인 라우터가 받아들인 뒤에만 PROXY v2(`serve.json`의 `ProxyProtocol: 2`)를 보냅니다. 예상하지 않는 라우터에 PROXY 헤더를 보내면 모든 연결이 끊어지기 때문입니다. 그때까지 결과는 `proxyProtocolPending`을 보고합니다(CLI: `waiting for mc-router`).
- **라우터 재생성.** 실행 중인 라우터가 `.env`와 다르면(`routerRecreateNeeded`) `mcctl tailscale start --recreate-router`(API: `?recreateRouter=true`)가 라우터를 재생성하고 같은 실행에서 `serve.json`을 전환합니다. 접속 중인 플레이어는 몇 초간 끊깁니다.
- **PROXY 지원 이전 설치.** `docker-compose.yml`의 라우터 서비스에 `RECEIVE_PROXY_PROTOCOL`과 `TRUSTED_PROXIES`가 없으면 먼저 `mcctl upgrade`(두 항목을 기본 꺼짐으로 추가)를 실행한 뒤 `mcctl tailscale start`를 실행합니다.

#### 서버별 실제 IP

mc-router는 PROXY protocol을 받는 서버에만 플레이어 주소를 전달하며, 서버도 이를 위해 설정되어야 합니다.

```bash
mcctl config survival --proxy-protocol on
mcctl config survival --proxy-protocol off
```

웹 콘솔에서는 서버의 **Options** 탭(System 섹션)에 같은 토글이 있고, API는 `PATCH /api/servers/:name/config`의 `proxyProtocol`을 받습니다.

- 지원 타입: Paper, Purpur, Folia이며 mc-router 1.56.0 이상이 필요합니다.
- 정지된 서버는 시작하지 않고 재생성합니다. 실행 중인 서버는 `mcctl stop <name> && mcctl start <name>`이 필요합니다. 단순 재시작으로는 적용되지 않고, PROXY 헤더를 기대하는 서버는 일반 접속을 거부하므로 재시작할 수 있을 때만 전환하세요.

### 호스트에 Tailscale 설치 (대안)

호스트의 모든 포트를 tailnet에서 접근하게 하려면 호스트에 [Tailscale](https://tailscale.com/)을 직접 설치합니다. Minecraft와 콘솔만 쓴다면 위의 사이드카가 더 간단합니다.

#### 1. Tailscale 설치

=== "Ubuntu/Debian"
    ```bash
    curl -fsSL https://tailscale.com/install.sh | sh
    sudo tailscale up
    ```

=== "Arch Linux"
    ```bash
    sudo pacman -S tailscale
    sudo systemctl enable --now tailscaled
    sudo tailscale up
    ```

#### 2. Tailscale IP 확인

```bash
tailscale ip -4
# 예: 100.64.0.5
```

#### 3. mcctl에 다중 IP 설정

```bash
# ~/minecraft-servers/.env
# LAN IP + Tailscale IP
HOST_IPS=192.168.1.100,100.64.0.5
```

#### 4. 서버 재생성 또는 라벨 업데이트

```bash
# 새 서버는 IP마다 호스트네임을 자동으로 받음
mcctl create myserver

# 기존 서버: "Host IP(s)"를 고르고 모든 주소를 선택한 뒤
# "Update existing servers with new IP hostnames?"에 yes로 답함
mcctl init --reconfigure

# mc-router가 실행 중인지 확인
mcctl router start

# 실행 중인 서버마다 컨테이너를 다시 만들어 새 호스트네임 적용
mcctl stop myserver && mcctl start myserver
```

컨테이너는 생성될 때의 호스트네임을 유지하며, 재시작으로는 새 호스트네임이 적용되지 않습니다. 중지된 서버는 `mcctl start <name>`이 컨테이너를 다시 만들고 시작합니다. 다시 만들되 중지된 상태로 두려면 `~/minecraft-servers`에서 `docker compose up --no-start --no-deps mc-<name>`을 실행하세요.

#### 5. 클라이언트 접속

친구도 Tailscale을 설치하고 같은 네트워크에 초대한 후:

```
# Minecraft에서 서버 추가
myserver.100.64.0.5.nip.io:25565
```

### ZeroTier 설정

[ZeroTier](https://zerotier.com/)는 또 다른 무료 VPN mesh 서비스입니다.

#### 1. ZeroTier 설치

```bash
curl -s https://install.zerotier.com | sudo bash
```

#### 2. 네트워크 생성 및 참여

1. [my.zerotier.com](https://my.zerotier.com/)에서 네트워크 생성
2. Network ID 복사 (예: `8056c2e21c000001`)
3. 네트워크 참여:
   ```bash
   sudo zerotier-cli join 8056c2e21c000001
   ```

#### 3. ZeroTier IP 확인

```bash
sudo zerotier-cli listnetworks
# 또는
ip addr show zt*
# 예: 10.147.20.1
```

#### 4. mcctl에 다중 IP 설정

```bash
# ~/minecraft-servers/.env
HOST_IPS=192.168.1.100,10.147.20.1
```

### 다중 VPN 동시 사용

Tailscale과 ZeroTier를 동시에 사용할 수도 있습니다:

```bash
# ~/minecraft-servers/.env
# LAN + Tailscale + ZeroTier
HOST_IPS=192.168.1.100,100.64.0.5,10.147.20.1
```

모든 네트워크에서 접속 가능:
- `myserver.192.168.1.100.nip.io:25565` (LAN)
- `myserver.100.64.0.5.nip.io:25565` (Tailscale)
- `myserver.10.147.20.1.nip.io:25565` (ZeroTier)

### VPN Mesh 문제 해결

```bash
# Tailscale 상태 확인
tailscale status

# ZeroTier 상태 확인
sudo zerotier-cli listnetworks

# 호스트네임 라벨 확인
docker inspect mc-myserver | grep mc-router.host

# mc-router 로그에서 호스트네임 확인
mcctl logs router -n 200 | grep myserver
```

!!! warning "VPN IP 변경 시"
    VPN IP가 바뀌면 `mcctl init --reconfigure`를 실행해 새 IP를 선택하고 기존 서버 갱신을 승인한 뒤, 4단계처럼 서버마다 컨테이너를 다시 만드세요. 첫 번째 주소가 바뀌었다면 `/etc/avahi/hosts`의 `<name>.local` 줄도 고치세요. mcctl은 이 줄을 다시 쓰지 않습니다.

### 디버그 모드

`~/minecraft-servers/docker-compose.yml`의 `router` 서비스 `environment:`에 `DEBUG: "true"`를 추가합니다:

```yaml
services:
  router:
    environment:
      DEBUG: "true"
```

그런 다음 라우터를 다시 만들고 로그를 확인합니다:

```bash
mcctl router start
mcctl logs router -f
```

---

## 네트워크 아키텍처

### Docker 네트워크

모든 Minecraft 컨테이너는 공유 Docker 네트워크에서 실행됩니다. `mcctl init`이 서브넷 `172.28.0.0/16`의 브리지 네트워크 `minecraft-net`을 만들고, compose 파일은 이를 외부 네트워크로 사용합니다:

```yaml
# docker-compose.yml
networks:
  minecraft-net:
    external: true
    name: ${MINECRAFT_NETWORK:-minecraft-net}
```

이 네트워크가 아직 없으면 `mcctl init`이 `.env`의 `MINECRAFT_SUBNET`(기본값 `172.28.0.0/16`)으로 만듭니다. 이미 있는 네트워크는 서브넷을 유지합니다.

### 포트 매핑

mc-router만 포트 25565를 노출합니다:

```yaml
services:
  router:
    ports:
      - "25565:25565"            # 공개 포트
      - "127.0.0.1:25580:8080"   # mc-router 관리 API (localhost 전용)
```

개별 Minecraft 서버는 포트를 노출하지 않습니다 - mc-router를 통해 접근합니다.

### 컨테이너 검색

mc-router는 Docker 소켓을 사용하여 컨테이너를 검색합니다:

```yaml
volumes:
  - /var/run/docker.sock:/var/run/docker.sock:ro
```

---

## 커스텀 도메인 설정

프로덕션 배포의 경우 자체 도메인을 사용합니다.

### DNS 설정

서버를 가리키는 A 레코드를 추가합니다:

```
survival.minecraft.example.com  A  192.168.1.100
creative.minecraft.example.com  A  192.168.1.100
```

### 서버 설정

도메인을 서버의 커스텀 호스트네임으로 추가합니다:

- 웹 콘솔: 서버 상세 > **Options** > **Hostnames / Domains** > **Custom Domains**에서 추가한 뒤 **Save**
- 또는 `servers/survival/server.yaml`의 `routing.customHostnames`에 추가하고 `mcctl migrate spec survival` 실행

mcctl은 `mc-router.host` 라벨에 도메인과 함께 `survival.local`과 nip.io 호스트네임을 유지합니다. 재시작으로는 호스트네임이 적용되지 않으므로 컨테이너를 다시 만드세요. 실행 중이면 `mcctl stop survival && mcctl start survival`, 중지 상태면 `mcctl start survival`입니다.

### HTTPS/TLS

Minecraft는 HTTPS가 아닌 자체 프로토콜을 사용합니다. 게임 연결에는 TLS가 필요하지 않습니다.

---

## 방화벽 설정

### 필요한 포트

| 포트 | 프로토콜 | 용도 |
|------|----------|------|
| 25565 | TCP | Minecraft 클라이언트 연결 |
| 5353 | UDP | mDNS (로컬 네트워크만) |

### UFW (Ubuntu)

```bash
sudo ufw allow 25565/tcp comment "Minecraft"
sudo ufw allow 5353/udp comment "mDNS"
```

### firewalld (CentOS/RHEL)

```bash
sudo firewall-cmd --permanent --add-port=25565/tcp
sudo firewall-cmd --permanent --add-service=mdns
sudo firewall-cmd --reload
```

---

## 문제 해결

### 연결 거부됨

1. mc-router가 실행 중인지 확인:
   ```bash
   mcctl status router
   mcctl router start   # 실행 중이 아니면
   ```

2. 호스트네임이 설정되었는지 확인:
   ```bash
   mcctl status myserver --detail
   ```

3. DNS 해석 테스트:
   ```bash
   nslookup myserver.192.168.1.100.nip.io
   ```

### 서버가 시작되지 않음

1. `docker-compose.yml`의 `router` 서비스에서 `DOCKER_TIMEOUT`을 확인하고, `mcctl router start`로 라우터를 다시 만듭니다:
   ```yaml
   # ~/minecraft-servers/docker-compose.yml (router environment)
   DOCKER_TIMEOUT: "180s"   # 서버 시작이 오래 걸리면 증가
   ```

2. 서버 로그 확인:
   ```bash
   mcctl logs myserver
   ```

### mDNS가 작동하지 않음

1. 서버에서 avahi가 실행 중인지 확인
2. 클라이언트가 mDNS를 지원하는지 확인
3. 동일한 네트워크 서브넷인지 확인
4. 방화벽이 포트 5353/udp를 허용하는지 확인

## 참고

- **[빠른 시작](../getting-started/quickstart.ko.md)** - 기본 서버 설정
- **[환경 변수](../configuration/environment.ko.md)** - 모든 설정 옵션
- **[mc-router 문서](https://github.com/itzg/mc-router)** - 전체 mc-router 레퍼런스
