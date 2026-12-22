# Windows 11 터미널 설치

mcctl Windows 터미널 미리 보기는 WSL 2에서 Minecraft 서버를 실행하고 Windows 브라우저에서 대시보드를 엽니다.

!!! note "미리 보기 릴리스"
    **Windows 터미널 미리 보기**가 명시된 버전의 릴리스를 사용하세요. 대응하는 npm 패키지와 ZIP이 게시되면 아래 예시에 그 버전을 입력하세요. 다운로드 제공 여부와 서명 상태는 릴리스 노트에서 확인할 수 있습니다. 미리 보기 PowerShell 스크립트는 서명되지 않습니다. `SHA256SUMS`로 ZIP이 릴리스의 파일과 일치하는지 확인할 수 있습니다. 게시자를 신뢰할 수 있는 배포처에서 내려받으세요. [GitHub 릴리스](https://github.com/smallmiro/minecraft-server-manager/releases)

## 설치 전 준비

- 설치기는 Windows 아키텍처에 맞춰 x64(AMD64) 또는 Arm64용으로 버전이 고정된 Ubuntu WSL 이미지를 선택합니다. CI는 두 이미지의 해시를 Canonical의 서명된 체크섬과 대조하고 Linux에서 프로비저닝 테스트를 실행합니다. 미리 보기의 Windows 11 실기기 검증은 x64에서 진행했습니다.
- 하드웨어 가상화를 켠 Windows 11 22H2(빌드 22621) 이상을 사용하세요. 로컬 Administrators 그룹의 계정으로 로그인하여 **Windows PowerShell 5.1**을 일반 권한으로 여세요. 시스템 변경 내용을 확인하고 Windows에서 요청할 때 UAC를 승인하세요.
- 설치에 필요한 여유 공간으로 RAM 2 GiB와 디스크 8 GiB 이상을 확보하세요. 실제 Minecraft 서버에는 월드와 플레이어 수에 맞춰 추가 자원이 필요합니다.
- WSL 2는 NAT 모드를 사용하세요. 기존 월드는 먼저 백업하세요. 등록된 배포판을 검사하는 과정에서 배포판이 시작될 수 있습니다. 설치 과정에서 배포판이 다시 시작되면 열려 있던 Linux 셸이 종료됩니다. [Microsoft WSL 네트워킹](https://learn.microsoft.com/ko-kr/windows/wsl/networking)

## 설치 방법 선택

두 방법은 같은 PowerShell 설치기를 사용합니다. Windows 표시 언어가 영어·한국어·일본어(`en`, `ko`, `ja`)이면 해당 언어를 사용하고, 그 외에는 영어로 표시합니다. 아래 옵션으로 표시 언어를 바꿀 수 있습니다. 선택한 언어는 재부팅 후에도 적용됩니다.

### Windows Node.js와 npm 사용

**Windows에** Node.js 18 이상과 npm이 설치되어 있다면 터미널 미리 보기 릴리스 노트의 버전으로 실행하세요. 버전을 물으면 릴리스 태그 앞의 `v`를 뺀 npm 버전을 입력하세요. Clack 설치 화면에서 WSL 배포판을 선택하고 대시보드와 Minecraft의 LAN 접근을 각각 설정한 뒤 Windows 로그인 시 시작할지 정하세요.

```powershell
$Version = Read-Host 'Published Windows npm package version'
if ($Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') { throw 'Enter the published version as X.Y.Z.' }
npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" install
```

언어를 바꾸려면 `--locale en`, `--locale ko`, `--locale ja` 중 하나를 명령 끝에 추가하세요. 새 PowerShell 세션에서도 사용할 수 있도록 버전을 기억해 두세요.

### Windows Node.js 없이 PowerShell ZIP 사용

같은 버전의 터미널 미리 보기 릴리스에서 버전이 표시된 PowerShell ZIP과 `SHA256SUMS`를 한 폴더에 받으세요. 두 파일이 모두 올라온 릴리스를 사용하세요. Windows PowerShell에서 다운로드 폴더로 이동하고, 파일명을 물으면 내려받은 ZIP의 정확한 이름을 입력하세요.

```powershell
$Zip = Read-Host 'Downloaded ZIP filename'
Get-FileHash -Algorithm SHA256 -LiteralPath $Zip
Get-Content -LiteralPath .\SHA256SUMS
```

ZIP의 정확한 파일명에 해당하는 줄에서 16진수 해시 64자 전체가 일치하는지 확인하세요. 해당 줄이 없거나 해시가 다르면 중단하세요. 확인 후 새 폴더에 압축을 풀고 패키지에 들어 있는 설치기를 실행하세요. 아래 명령은 새 설치에서 전용 `minecraft-os` 배포판을 사용하고, 로컬 접속과 수동 시작으로 설정합니다. ZIP에 맞는 버전의 mcctl이 WSL에 설치됩니다.

```powershell
$Destination = [System.IO.Path]::GetFileNameWithoutExtension($Zip)
Expand-Archive -LiteralPath $Zip -DestinationPath $Destination
Set-Location -LiteralPath $Destination
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -LanConsole Disabled -LanMinecraft Disabled -NoAutoStart
```

설치할 때 LAN 접근을 허용할 서비스의 옵션을 `Enabled`로 바꾸세요. Windows 로그인 시 시작을 원하면 `-NoAutoStart`를 빼세요. 설치기는 활성 Windows LAN IPv4 주소를 선택합니다. ZIP으로 설치할 때 다른 로컬 주소를 쓰려면 `-HostIp`와 함께 해당 주소를 입력하세요.

ZIP으로 호환되는 기존 WSL 2 배포판을 재사용하려면 먼저 등록된 이름을 입력해 다음 명령을 실행하고 변경 계획을 확인하세요. 계획을 승인하려면 같은 명령에 `-Yes`를 추가해 다시 실행하세요.

```powershell
$ExistingDistro = Read-Host 'Existing WSL distribution name'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -UseExistingDistro $ExistingDistro -LanConsole Disabled -LanMinecraft Disabled -NoAutoStart
```

해당 배포판에서 대시보드 관리자를 새로 만들어야 한다면 계획을 승인할 때 `-AdminName`과 `-AdminEmail`에 값을 넣으세요. 설치기가 물으면 암호를 입력하세요.

언어를 바꾸려면 `-Locale en`, `-Locale ko`, `-Locale ja` 중 하나를 스크립트 경로 뒤에 추가하세요. 검증한 파일은 설치와 유지보수에 다시 쓸 수 있도록 보관하세요. `-ExecutionPolicy Bypass`는 검증한 스크립트를 실행하려고 시작한 PowerShell 프로세스에만 적용됩니다. 그룹 정책이나 응용 프로그램 제어가 서명되지 않은 스크립트를 차단하면 `Get-ExecutionPolicy -List`로 확인하고 관리자가 정한 정책을 따르세요. [PowerShell 실행 정책](https://learn.microsoft.com/ko-kr/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)

## 설치 완료 및 로그인

1. 전용 배포판에 새로 설치하면 설치기는 필요에 따라 WSL 2를 활성화하거나 업데이트하고, 공식 Ubuntu **26.04.1 LTS** 이미지의 SHA-256을 아키텍처별 고정 값과 대조한 후 `minecraft-os`로 가져옵니다. 기존 mcctl 설치에서는 저장된 배포판 이름을 사용합니다. 기존 배포판을 재사용하려면 기본 사용자가 root가 아닌 Ubuntu 22.04·24.04·26.04 또는 Debian 12의 WSL 2 배포판 중 검사에 통과한 배포판을 선택하세요. 변경 전 읽기 전용 검사 결과와 변경 계획을 확인하세요. 해당 배포판의 Docker Desktop 연동이 켜져 있으면 끄세요.
2. 새 배포판에서 쓸 Ubuntu 사용자 이름을 정하고, 화면에 표시되지 않는 암호를 입력한 뒤 확인하세요. 이 사용자가 기본 Linux 계정이 되며 root 권한으로 로그인하지 않습니다. 웹 콘솔 초기화가 필요하면 별도의 이름, 이메일과 암호로 대시보드 관리자 계정을 만드세요. 암호는 Linux 계정과 다르게 하고, 대문자, 소문자와 숫자를 포함해 8자 이상으로 정하세요. 복구 시 기존 계정, 설정과 월드를 재사용합니다.
3. 설치기는 systemd를 검사하고 Docker Engine, Docker CLI, containerd, Buildx, Docker Compose 플러그인, Node.js 22와 npm, PM2, CA 인증서와 다운로드 도구, `build-essential`, Python 3, 릴리스 버전에 맞는 mcctl CLI를 **WSL 내부에** 설치하거나 재사용합니다. 구성 요소마다 진행 중, 대기, 재사용, 검증 완료 또는 실패 상태를 표시합니다. Docker 데몬, Compose, mcctl의 SQLite 네이티브 의존성도 검증합니다. 선택한 Linux 사용자가 `docker` 그룹에 없다면 설치기가 그룹에 추가하고 그 사용자로 Docker 접근을 검증합니다. 이 그룹에 속하면 배포판에서 root와 같은 수준으로 Docker를 제어할 수 있습니다. [Docker 그룹 권한](https://docs.docker.com/engine/install/linux-postinstall/#manage-docker-as-a-non-root-user)
4. WSL을 활성화하려고 Windows 재부팅을 요청하면 작업을 저장하고 재시작한 다음 **같은 Windows 계정**으로 로그인하세요. 같은 버전의 설치 파일과 저장된 선택으로 이어서 설치합니다. 대시보드가 준비되면 [http://localhost:5000](http://localhost:5000)이 열립니다. 만든 대시보드 관리자 계정으로 로그인하세요. 아래 접속 예제를 따라 하려면 [Minecraft EULA](https://www.minecraft.net/eula)를 검토하고 서버를 만드세요.

자동 재시작을 지원하는 버전에서 확인을 선택하면 30초 카운트다운이 시작됩니다. Ctrl+C로 취소한 뒤 나중에 직접 다시 시작할 수 있습니다. 자동화에서 이 동작을 요청하려면 npm의 `install` 또는 `repair` 명령에 `--restart`를, `install.ps1`에는 `-RestartWhenReady`를 추가하세요. 옵션 없이 실행한 비대화형 설치에서 재시작이 필요하면 기존과 같이 `3010`을 반환합니다.

비밀 정보가 아닌 설치 설정과 진행 상태는 `%LOCALAPPDATA%\mcctl\installer\state.json`에 저장됩니다. 새 Linux 비밀번호는 별도의 `credentials.clixml`에 저장되며 설치한 Windows 계정의 DPAPI로 보호됩니다. 임시 대시보드 자격 증명은 재부팅 후 설치를 이어가는 동안 보호되며, 대시보드 초기화 후 삭제됩니다. Windows 연동을 제거하면 설치기에 보관된 자격 증명도 삭제됩니다.

## 첫 서버 만들고 접속하기

대시보드의 **서버** 메뉴에서 Minecraft Java 서버를 만들거나, Windows PowerShell에서 아래 명령을 실행하세요. 기존 WSL 배포판을 선택했다면 `minecraft-os`를 실제 배포판 이름으로 바꾸세요.

```powershell
wsl.exe --distribution minecraft-os --exec mcctl create
wsl.exe --distribution minecraft-os --exec mcctl status
```

설정 화면에서 `survival` 같은 서버 이름과 서버 유형, Minecraft 버전을 선택하세요. 서버를 생성할 때 시작을 건너뛰었다면 대시보드에서 시작하세요. 같은 버전의 Minecraft Java 클라이언트로 아래의 LAN 접속 절차를 따라 월드에 입장하세요.

## 재부팅 후 시작

Windows 로그인 시 시작을 선택했다면 설치한 계정으로 로그인할 때 서비스가 백그라운드에서 시작됩니다. 시작할 때 WSL, Docker, Minecraft 라우터와 대시보드를 확인하고 WSL 주소가 바뀌면 켜 둔 LAN 포트 전달을 갱신합니다. 같은 계정에서 아래 명령을 실행하면 수동으로 시작하며 대시보드가 준비되면 브라우저가 열립니다. 접속이 필요한 동안 Windows 호스트가 절전 상태로 전환되지 않도록 하세요.

npm을 쓴 경우 새 세션에서 같은 `$Version`을 다시 입력하세요. ZIP을 쓴 경우 검증한 스크립트 폴더를 여세요.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" start --open
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Open
    ```

### Windows 로그인 전 자동 시작

전용 호스트에서는 설치를 마친 후 로그인 전 자동 시작을 켤 수 있습니다. mcctl을 설치한 Windows 계정에서 명령을 실행하세요. 관리자 요청을 승인하고 가려진 입력창에 Windows 계정 암호를 입력하세요. 암호는 Windows 작업 스케줄러가 보관합니다. Windows Hello PIN 대신 계정 암호를 사용하세요.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup enable
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup status
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup disable
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\startup.ps1 -Action enable
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\startup.ps1 -Action status
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\startup.ps1 -Action disable
    ```

Windows 계정 암호를 바꿨다면 활성화 명령을 다시 실행하세요. `status`로 설정을 확인하고 Windows를 재부팅한 뒤 로그인 화면에서 다른 기기로 대시보드와 Minecraft에 접속해 보세요. 호스트가 켜져 있고 절전 상태가 아닐 때 기존 LAN 설정을 사용해 시작합니다.

`startup status`(npm) 또는 `startup.ps1 -Action status`(ZIP)는 마지막 예약 실행의 실패 여부와 결과 확인이 필요한 상태를 표시합니다.

재부팅 후 대시보드나 Minecraft에 접속할 수 없다면 작업 스케줄러에서 `mcctl-boot-at-startup`과 `mcctl-forward-at-startup`의 **마지막 실행 결과**를 확인하세요. `0x0`이면 해당 작업이 정상적으로 끝난 것입니다. **마지막 실행 시간**이 재부팅 후 로그인 전 사이인지 확인하세요. 로그인한 뒤 `%LOCALAPPDATA%\mcctl\installer\boot.log`에서 같은 구간에 남은 `Console ready` 기록을 확인하세요. 예약 작업을 점검하는 동안 위의 수동 시작 명령으로 서비스를 다시 열 수 있습니다.

## 같은 LAN의 다른 PC에서 접속

Windows에서 대시보드 TCP **5000**과 Minecraft Java TCP **25565**를 각각 관리합니다. 신뢰하는 **개인** 네트워크 프로필을 사용하세요. 공용 프로필을 사용하려면 설치할 때 명시적으로 설정합니다. 설치기는 LAN 접근을 켠 서비스에만 Windows 포트 전달을 구성합니다. 내부 API의 TCP **5001** 포트는 루프백에 바인딩하세요. 재사용한 배포판의 경우 API 수신 주소와 해당 포트의 기존 Windows 전달 규칙을 확인하세요.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" network
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" network --lan-console on --lan-minecraft on
    ```

    첫 번째 명령은 상태를 보여주며 대화형으로 변경할 수 있습니다. LAN 접근이 켜져 있고 설정이 완료된 서비스는 선택된 Windows LAN IP를 포함한 접속 주소가 표시됩니다. 두 번째 명령은 두 서비스를 모두 켭니다. 기존 설정을 유지할 서비스의 옵션은 빼고, 끄려면 `off`를 사용하세요.

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\network.ps1
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\network.ps1 -LanConsole Enabled -LanMinecraft Enabled
    ```

    첫 번째 명령은 상태와 선택된 Windows LAN IPv4 주소를 보여주고, 두 번째 명령은 두 서비스를 모두 켭니다. 서비스 하나만 변경하려면 해당 옵션만 지정하고, 끄려면 `Disabled`를 사용하세요.

Windows 호스트 주소가 `192.168.1.42`, 서버 이름이 `survival`이라면 같은 네트워크의 다른 PC에서 두 가지 접속을 확인하세요.

1. 브라우저에서 `http://192.168.1.42:5000`을 열고 대시보드 계정으로 로그인하세요.
2. Minecraft Java Edition에서 **멀티플레이 → 직접 연결**을 선택하고 `survival.192.168.1.42.nip.io:25565`를 입력해 월드에 들어가세요. 서버와 같은 Java Edition 버전을 사용하세요. 라우터는 호스트 이름에 포함된 서버 이름으로 대상을 찾습니다. 절전 중인 서버가 시작되기까지 1분 정도 걸릴 수 있습니다.

## 선택 사항인 Tailscale 원격 접속

로컬 대시보드가 동작한 뒤 Tailscale을 켤 수 있습니다. mcctl 사이드카는 WSL 안에서 실행되며 추가 Windows 인바운드 규칙이나 공유기의 공용 포트 포워딩 없이 동작합니다. Tailscale 관리 콘솔에서 **MagicDNS**와 **HTTPS Certificates**를 켜고, 태그가 지정된 일회용 인증 키를 만드세요. tailnet 정책에서 접속을 허용할 사용자나 기기에 사이드카 태그의 TCP **443**(대시보드)과 **25565**(Minecraft) 접근 권한을 부여하세요. [Tailscale 접근 권한](https://tailscale.com/docs/features/access-control/grants/grants-explained)

설치한 Windows 계정으로 아래에서 사용한 설치 방식에 해당하는 명령을 실행하세요. 인증 키는 입력 내용이 표시되지 않는 게스트 프롬프트에서 입력하세요.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" tailscale setup
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" tailscale status
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tailscale.ps1 -Action setup
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tailscale.ps1 -Action status
    ```

다른 네트워크에 있는 허용된 tailnet 기기에서 표시된 HTTPS 대시보드 URL을 열고 대시보드 계정으로 로그인하세요. Minecraft Java에서는 `<server>.<tailnet-IPv4>.nip.io:25565`로 접속하세요. 예를 들어 사이드카 주소가 `100.64.0.5`라면 `survival.100.64.0.5.nip.io:25565`입니다. Windows를 재부팅한 뒤 설치된 서비스를 다시 시작해 저장된 노드가 같은 ID로 연결되는지 확인하세요. [mcctl Tailscale 사이드카](../advanced/networking.md#tailscale-사이드카-권장)

## 실패 복구 {#recovery}

실패 화면에 구성 요소, 실패 단계, 진단, 먼저 시도할 해결 방법과 `%LOCALAPPDATA%\mcctl\installer\install.log`가 표시됩니다. **설치 로그 열기**에서 세부 정보를 확인하세요. **Google에서 해결 방법 검색**을 선택하면 브라우저가 열립니다. 검색어에는 구성 요소, 정제한 진단과 확인 가능한 설치기 버전이 들어갑니다. 암호, 키, 사용자 이름, 사설 IP와 로컬 경로는 제거됩니다. 원인을 해결한 뒤 **다시 시도**를 선택하면 완료된 단계를 확인한 후 진행합니다. 나중에 계속하려면 **종료**를 선택하세요.

| 증상 | 확인할 사항 |
| --- | --- |
| 가상화 또는 WSL 기능 검사 실패 | **작업 관리자 → 성능 → CPU → 가상화**에서 상태를 확인하고 필요하면 펌웨어에서 가상화를 켜세요. `wsl.exe --status`, `wsl.exe --version`, `wsl.exe --list --verbose`를 실행하세요. 설치기가 재부팅을 요청하거나 코드 `3010`을 반환하면 재부팅 후 설치한 Windows 계정으로 로그인하세요. |
| WSL에서 APT 또는 DNS 실패 | 먼저 Windows 호스트의 인터넷 연결을 확인하세요. 배포판이 이미 등록되어 있다면 배포판 이름을 맞춰 `wsl.exe -d minecraft-os -- getent hosts download.docker.com`을 실행하세요. VPN, 프록시, DNS 상태를 확인하고 다시 시도하세요. |
| Windows가 서명되지 않은 스크립트를 차단 | 정확한 릴리스와 ZIP 해시를 확인하세요. `Get-ExecutionPolicy -List`로 실행 정책을 확인하세요. 그룹 정책, SmartScreen 또는 응용 프로그램 제어로 차단되면 관리자에게 승인된 설치 방법을 문의하세요. |
| 포트 5000 또는 25565가 이미 사용 중 | `Get-NetTCPConnection -State Listen -LocalPort 5000,25565`를 실행하세요. 포트를 비울지 결정하기 전에 `Get-Process -Id <PID>`로 해당 프로세스를 확인하세요. 이 설치가 사용하는 포트라면 네트워크 상태를 확인하고 복구를 실행하세요. |
| 로컬 대시보드는 열리지만 LAN 접속 시간 초과 | Windows LAN 주소, 개인 프로필, 서비스별 LAN 설정, 공유기의 기기 간 통신 차단 여부를 확인하세요. 다른 PC에서 실제 주소를 넣어 `Test-NetConnection 192.168.1.42 -Port 5000` 또는 `Test-NetConnection survival.192.168.1.42.nip.io -Port 25565`를 실행하세요. WSL 주소가 바뀌었다면 다시 시작해 포트 전달을 갱신하세요. |
| Tailscale 인증 또는 연결 실패 | 사이드카 상태, MagicDNS와 HTTPS 인증서를 확인하세요. 등록 키가 만료되었거나 거부되었다면 태그가 지정된 일회용 키를 새로 만드세요. 사이드카가 연결된 상태에서 클라이언트만 거부되면 tailnet 가입 상태와 사이드카 태그 및 포트에 대한 접근 권한을 확인하세요. tailnet 문제를 해결하는 동안 로컬로 접속할 수 있습니다. |

기존 설치를 복구할 때는 같은 릴리스와 Windows 계정을 사용하세요. 기존 계정과 데이터로 저장된 배포판과 완료 단계를 다시 확인합니다.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" repair
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
    ```

### Docker 안에서 Minecraft 다운로드가 시간 초과될 때

WSL에서는 Mojang에 접속되지만 Minecraft 컨테이너의 Vanilla 다운로드가 시간 초과된다면, 다른 Docker 브리지가 같은 IPv4 서브넷을 쓰는지 확인하세요. 설치한 WSL 배포판에서 아래 읽기 전용 명령을 실행하세요. `root`에는 문제가 있는 mcctl 데이터 디렉터리를, `network`에는 해당 `.env`의 `MINECRAFT_NETWORK` 값을 넣으세요. 마지막 명령은 해당 프로젝트의 라우터 주소가 확인된 경우에만 실행됩니다.

```bash
root=${MCCTL_ROOT:-"$HOME/minecraft-servers"}
network=minecraft-net
compose=(docker compose --project-directory "$root" --env-file "$root/.env" -f "$root/docker-compose.yml")
docker network inspect --format '{{.Id}} {{json .IPAM.Config}} {{json .Options}}' "$network"
ip -4 route show scope link
if router_id=$("${compose[@]}" ps -q router) && [ -n "$router_id" ] &&
    router_ip=$(docker inspect --format "{{with index .NetworkSettings.Networks \"$network\"}}{{.IPAddress}}{{end}}" "$router_id") &&
    [ -n "$router_ip" ]; then
    ip -4 route get "$router_ip"
fi
```

네트워크의 IPv4 서브넷과 연결된 경로를 비교하세요. 같은 서브넷이 두 브리지 인터페이스에 표시되면 충돌입니다. 사용자 지정 브리지 이름은 출력의 `com.docker.network.bridge.name`에서 확인하세요. Docker가 사용자 정의 브리지의 이름을 자동으로 지정하면 보통 `br-` 뒤에 네트워크 ID의 앞 12자가 붙습니다. 라우터로 가는 경로가 다른 브리지를 선택한다면 서브넷을 바꿔야 합니다. [Docker 브리지 옵션](https://docs.docker.com/engine/network/drivers/bridge/#options)

1. 같은 셸에서 `"${compose[@]}" --profile tailscale down`을 실행하면 해당 프로젝트의 컨테이너만 중지하고 제거합니다. 외부 Docker 네트워크와 월드 데이터는 보존됩니다. [Docker Compose down](https://docs.docker.com/reference/cli/docker/compose/down/)
2. 사용하지 않는 사설 IPv4 CIDR과 새 네트워크 이름을 고릅니다. `docker network create --driver bridge --subnet CIDR NAME`에서 `CIDR`과 `NAME`을 선택한 값으로 바꿔 실행하세요. 설치 디렉터리의 `.env`에서도 `MINECRAFT_NETWORK`와 `MINECRAFT_SUBNET`에 같은 값을 넣으세요.
3. `mcctl up --root "$root"`을 실행하고 Minecraft 서버를 다시 시작하세요. Tailscale을 사용한다면 `mcctl tailscale setup --root "$root"`을 실행해 저장된 노드 상태를 유지하면서 새 서브넷에 사이드카 주소를 할당하세요. 이전에 PROXY 프로토콜을 껐다면 `--no-proxy-protocol`을 추가하세요. Vanilla 다운로드가 끝나고 월드에 입장할 수 있는지 확인하세요.

## 월드를 보존하면서 제거

월드를 먼저 백업하세요. 배포판과 월드를 보존하려면 아래 명령을 실행하세요. 전용 배포판의 백업 및 삭제 안내를 표시하려면 `--keep-distro` 또는 `-KeepDistro`를 뺍니다. 배포판과 그 안의 모든 파일을 삭제하려면 설치기가 제공하는 백업을 선택하거나 [WSL로 배포판을 내보내고](https://learn.microsoft.com/ko-kr/windows/wsl/basic-commands#export-a-distribution), 백업을 확인한 뒤 정확한 배포판 이름을 입력해 삭제를 승인하세요. 재사용한 배포판은 등록 상태를 유지하며 관련 없는 패키지와 PM2 서비스도 보존합니다. WSL 기능은 계속 활성화되어 있습니다.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" uninstall --keep-distro
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1 -KeepDistro
    ```

| Windows 변경 사항 | 제거 시 동작 |
| --- | --- |
| Windows 방화벽과 IPv4 포트 전달 | 이 설치가 관리하는 규칙과 전달 항목을 삭제합니다. |
| 재부팅 후 재개와 선택한 Windows 로그인 시 시작 | 설치기가 만든 재개 예약, 예약 작업과 관련 스크립트를 지웁니다. |
| `%USERPROFILE%\.wslconfig`의 WSL 유휴 설정과 선택한 메모리 제한 | 설치 값과 일치하는 항목을 이전 값으로 복원하고 관련 없는 변경은 보존합니다. 다음 WSL VM 시작 시 적용됩니다. |
| 선택한 AC 전원 계획 변경 | 설치기가 바꾼 값을 기록된 설정으로 복원합니다. |
| 설치 상태와 자격 증명 | 저장된 자격 증명과 재개 상태를 지웁니다. 진단 로그는 남을 수 있습니다. |
