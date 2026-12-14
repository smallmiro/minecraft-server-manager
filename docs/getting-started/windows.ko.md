# Windows 11 설치

WSL 2 안에서 mcctl을 실행하고 Windows 브라우저로 서버를 관리합니다. 설치기가 Linux에 Docker Engine을 구성합니다. 다른 배포판에서는 Docker Desktop을 계속 사용할 수 있습니다.

## 한 줄로 설치 마법사 시작하기

먼저 아래의 설치 전 준비 사항을 확인하고 월드를 백업하세요. 일반 권한으로 Windows에서 실행하세요. 아래 명령은 내려받은 스크립트를 실행합니다. 저장소와 릴리스를 신뢰할 때만 사용하세요. 파일을 먼저 확인하려면 아래의 **다운로드 및 검증** 절차를 따르세요.

사용하는 셸에 따라 **하나만** 실행하세요. 최신 릴리스에 선택한 스크립트와 Windows 실행 파일, `SHA256SUMS`가 있어야 합니다. 스크립트가 없는 이전 릴리스에서는 HTTP 404가 표시됩니다.

**Windows PowerShell 또는 PowerShell 7**

```powershell
curl.exe -fsSL https://github.com/smallmiro/minecraft-server-manager/releases/latest/download/install.ps1 | powershell.exe -NoProfile -NonInteractive -STA -Command -
```

**Windows용 Git Bash**

```bash
curl -fsSL https://github.com/smallmiro/minecraft-server-manager/releases/latest/download/install.sh | sh
```

특정 버전을 설치하려면 명령의 `/releases/latest/download/`를 `/releases/download/vX.Y.Z/`로 바꾸세요. `vX.Y.Z`에는 [GitHub Releases](https://github.com/smallmiro/minecraft-server-manager/releases)에 표시된 실제 태그를 넣으세요. Git Bash 명령은 Windows에서 실행하세요. Linux나 WSL 안에서는 사용할 수 없습니다.

스크립트는 같은 태그의 설치 파일과 체크섬을 내려받아 스크립트에 고정된 SHA-256 해시와 대조하고 제품명과 버전을 확인합니다. 체크섬만으로 게시자의 신원을 확인할 수는 없습니다. 미서명 미리 보기의 실행 확인 창은 기본값이 **아니요**입니다. 해당 빌드를 시험할 때만 **예**를 선택하세요. 시스템 변경은 설치 마법사에서 다시 확인합니다. 내려받기나 검증에 실패하면 실행을 중단하고 릴리스 파일을 확인하세요.

## 다운로드 및 검증

[GitHub Releases에서 Windows 설치 파일 확인](https://github.com/smallmiro/minecraft-server-manager/releases)

같은 릴리스에서 **mcctl-setup-&lt;버전&gt;.exe**와 **SHA256SUMS**를 찾으세요. 둘 중 하나라도 없으면 해당 릴리스에는 검증 가능한 설치 파일이 없습니다. 설치 마법사와 Windows 연동은 미리 보기 단계입니다. **unsigned preview**로 표시한 파일은 SmartScreen 경고가 나타날 수 있습니다. 프로젝트는 승인 후 SignPath Foundation을 통해 코드 서명을 제공할 계획입니다. 릴리스에 서명이 명시되고 Windows에서 확인되기 전까지는 서명되지 않은 파일로 취급하세요.

[코드 서명 정책](https://github.com/smallmiro/minecraft-server-manager/blob/main/CODE_SIGNING_POLICY.md) · [개인정보 처리방침](https://mcctl.mirolab.dev/privacy.html)

두 파일을 내려받은 폴더에서 PowerShell을 열고 아래 버전을 릴리스 버전으로 바꾸세요. 해당 파일명의 해시 전체가 다르면 실행을 중단하세요.

```powershell
$file = '.\mcctl-setup-<version>.exe'
Get-FileHash -Algorithm SHA256 -LiteralPath $file
Get-Content .\SHA256SUMS
Get-AuthenticodeSignature -FilePath $file
```

## 설치 전 준비

- Windows 11 22H2(빌드 22621) 이상에서 로컬 Administrators 그룹에 속한 계정으로 로그인하세요. 일반 권한으로 설치기를 실행하고 변경 사항을 검토한 뒤 UAC 요청을 승인하세요.
- 펌웨어에서 하드웨어 가상화를 켜세요. 설치 시 여유 메모리 2 GiB 이상, 여유 디스크 8 GiB 이상이 필요합니다. 서버를 운영할 때는 추가 용량이 필요합니다.
- WSL 2 NAT 네트워크를 사용하세요. TCP 5000과 25565 포트를 확보하고 `ipconfig`로 Windows의 LAN IPv4 주소를 확인하세요.
- 월드를 백업하고 작업을 저장하세요. 등록된 배포판은 검사 중에 시작될 수 있습니다. 설치 과정에서 배포판이 다시 시작되면 그 안의 셸도 닫힙니다.

기존 배포판의 PM2 부팅 서비스가 활성화되어 있으면 설치기가 그대로 사용합니다. 서비스가 비활성화되어 설치가 중단되면 해당 배포판의 기본 Linux 사용자로 `systemctl cat "pm2-$(id -un)"`을 실행해 설정을 확인하세요. 부팅할 때 해당 서비스가 시작되기를 원하면 활성화한 뒤 설치를 다시 시도하세요. 비활성 상태를 유지하려면 전용 배포판을 선택하세요.

## 설치 마법사 사용

1. 검증한 설치 파일을 여세요. 실패한 항목을 해결한 뒤 **Recheck**를 선택하세요.
2. 별도의 Ubuntu 환경 `minecraft-os`를 만들려면 **New distribution**을 선택하세요. 기존 WSL 2를 쓰려면 기본 사용자가 root가 아닌 Ubuntu 22.04·24.04·26.04 또는 Debian 12 중 검사에 통과한 배포판을 고르세요. 해당 배포판의 Docker Desktop 연동을 끄세요. 교체될 수 있는 Docker 패키지 등 변경 사항을 검토한 뒤 동의하세요. 기존 mcctl 데이터를 감지하면 그대로 보존하고 두 초기화 명령을 건너뜁니다.
3. 새 환경이면 콘솔 관리자 이메일과 이름, 암호를 입력하세요. 암호는 대문자, 소문자, 숫자를 포함해 8자 이상이어야 합니다. LAN IPv4 주소를 확인하세요. WSL 메모리 제한은 비워 두면 기존 값을 유지합니다. 로그인 시 시작 여부와 전원 연결 시 절전 동작을 선택하세요. 사용 통계 전송을 끄려면 체크를 해제하세요. 기존 설치의 설정은 유지됩니다.
4. **Install**을 누르세요. 재부팅 요청이 나오면 작업을 저장하고 재부팅한 뒤 같은 Windows 계정으로 로그인하세요. **Open console**을 눌러 [localhost:5000](http://localhost:5000)을 열고 만든 관리자 계정으로 로그인하세요.

## PowerShell로 실행

해당 릴리스의 소스를 받아 저장소 루트에서 일반 권한으로 Windows PowerShell 5.1을 여세요. 마법사 기능은 Windows 연동 스크립트와 대응하는 CLI가 함께 포함된 릴리스에서 사용할 수 있습니다. 재부팅 후 설치가 끝날 때까지 파일을 옮기지 마세요.

```powershell
Set-Location .\platform\installers\windows
.\install.ps1 -AdminEmail admin@example.com -AdminName Admin -NoTelemetry
$LASTEXITCODE
```

암호가 표시되지 않는 입력창에 전용 암호를 입력하세요. 자동화 환경에서는 UTF-8 한 줄을 표준 입력으로 전달할 수 있습니다. 종료 코드 3010은 재부팅이 필요하다는 뜻입니다. 같은 계정으로 로그인하면 RunOnce로 재개합니다. 기존 배포판은 `-UseExistingDistro Ubuntu-24.04`를 지정한 뒤 변경 목록을 검토하고 `-Yes`를 추가해 다시 실행하세요. `-HostIp`, `-MemoryGB`, `-NoAutoStart`, `-KeepAwake` 옵션도 지원합니다.

## 접속과 업데이트

[Minecraft EULA](https://www.minecraft.net/eula)를 검토하고 콘솔에서 서버를 만드세요. 신뢰하는 개인 네트워크를 사용하세요. 서버 이름이 `survival`이고 Windows 주소가 `192.168.1.42`라면 다른 기기의 브라우저에서 `http://192.168.1.42:5000`을 여세요. Minecraft Java Edition에서 **멀티플레이 → 직접 연결**을 선택하고 **`survival.192.168.1.42.nip.io:25565`**를 입력하세요. 서버와 버전을 맞추고 본인의 Minecraft 계정으로 접속하세요. 라우터가 서버를 찾으려면 주소에 서버 이름이 필요합니다. 잠든 서버가 깨어나는 데 1분 정도 걸릴 수 있습니다.

기존 환경을 사용한다면 `HOST_IP` 또는 `HOST_IPS`, 라우터 호스트 이름, API 수신 주소를 확인하세요. 설치기는 초기화를 건너뛰고 기존 값을 유지합니다. 가능하면 공유기에서 Windows LAN 주소를 예약하세요. Repair는 WSL 대상 주소가 바뀌면 갱신할 수 있지만 설정된 Windows LAN 주소는 교체할 수 없습니다.

인터넷에서 플레이하려면 새로 설치할 때 선택 항목인 playit.gg 키를 입력할 수 있습니다. [외부 접속 가이드](../advanced/external-access.md)를 따라 에이전트와 터널, 도메인을 설정하세요. 할당된 게임 주소만 공유하세요. HTTP 콘솔은 신뢰하는 네트워크에서만 사용하고 API는 루프백에 유지하세요.

업데이트 전에 월드를 백업하세요. 설치기는 `/usr/local`의 전역 CLI를 root 권한으로 관리합니다. 먼저 최신 버전에 맞는 Windows 설치기에서 **Repair**를 실행하세요. 그런 다음 일반 Linux 사용자로 서비스를 업데이트하세요. 전역 CLI 업데이트를 다시 제안하면 취소하고 설치기 버전을 확인하세요. 배포판 이름이 다르면 `-d` 뒤의 이름을 바꾸세요.

```powershell
wsl -d minecraft-os -- mcctl update
wsl -d minecraft-os -- mcctl status
```

## 시스템 변경과 제거

설치기를 다시 실행하면 **Repair** 또는 **Uninstall**을 선택할 수 있습니다. 설치 파일을 썼다면 **설정 → 앱 → 설치된 앱 → mcctl → 제거**로 진행하세요. 소스에서 설치했다면 설치기 폴더에서 `.\uninstall.ps1 -KeepDistro`를 실행해 전용 배포판을 유지할 수 있습니다.

| 항목 | 설치할 때 | 제거할 때 |
| --- | --- | --- |
| WSL 및 전용 배포판 | WSL 2를 활성화하거나 업데이트하고 검증된 Ubuntu 이미지를 가져옵니다. | WSL 기능을 유지합니다. Enter를 누르면 배포판과 월드를 보존합니다. 삭제하려면 정확한 배포판 이름과 새 내보내기 경로를 입력하거나 명시적으로 `SKIP`을 선택해야 합니다. 삭제하면 내부 파일이 모두 사라집니다. |
| 기존 배포판 | systemd를 켜고 Docker Engine, Compose, Node.js 22, mcctl, PM2, PM2 부팅 서비스를 설치할 수 있습니다. | 배포판, 월드, Docker, Node.js, systemd 설정을 유지합니다. 설치기가 추가한 것으로 확인된 CLI, PM2 앱, 시작 서비스만 조건에 따라 제거합니다. |
| `%USERPROFILE%\.wslconfig` | 모든 배포판에 적용되는 `[general] instanceIdleTimeout=-1`과 선택 항목인 `[wsl2] memory`를 설정합니다. 다음 WSL VM 시작 때 적용됩니다. | 설치 값과 일치하면 이전 값을 복원하거나 추가한 항목을 지웁니다. 그 밖의 변경은 보존합니다. |
| 방화벽 | 선택한 주소의 TCP 5000과 25565에 `mcctl-console`, `mcctl-router` 규칙을 만듭니다. 기본은 개인 네트워크입니다. 명령행에서 `-PublicNetwork`를 지정하면 공용도 허용합니다. | 기록한 규칙을 제거합니다. |
| 포트 전달 | IPv4 portproxy로 두 LAN 포트를 WSL에 전달합니다. Windows는 API 5001을 전달하지 않습니다. 새 설치에서는 루프백에서만 수신합니다. | 설치 기록과 일치하는 전달 항목을 지웁니다. |
| 로그인 | 선택 시 사용자 로그인 후 `mcctl-boot`가 WSL을 시작하고 관리자 권한의 `mcctl-forward`가 전달 주소를 갱신합니다. 부팅 스크립트는 Program Files 아래에 있습니다. | 설치한 작업과 부팅 스크립트를 지웁니다. Windows 자동 로그인은 설정하지 않습니다. |
| AC 전원 | 선택 시 현재 전원 관리 옵션의 AC 절전 및 최대 절전 대기 시간을 해제합니다. 배터리 설정은 유지합니다. | 대기 시간이 여전히 0이면 기록해 둔 AC 값을 복원합니다. |
| 설치 파일 | 스크립트는 `%LOCALAPPDATA%\Programs\mcctl`, 진행 상태는 `%LOCALAPPDATA%\mcctl\installer`에 둡니다. 재부팅 복구 파일은 Windows 사용자 계정으로 보호합니다. | 설치 상태와 재개 예약을 삭제합니다. 패키지 제거 시 설치한 스크립트와 앱 항목도 지웁니다. 진단 로그는 남을 수 있습니다. |

접속, 시작, 로그 확인은 [Windows 문제 해결](../troubleshooting/index.md#windows)을 참조하세요.
