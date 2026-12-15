## 목표

Windows 11의 기본 설치 경로는 Windows 전용 npm 패키지 `@minecraft-docker/mcctl-wsl`이다. npm으로 시작하면 WSL 2, 최신 Ubuntu WSL LTS, Docker와 mcctl이 자동으로 준비되고, 설치 후에도 Windows의 `mcctl-wsl` 명령으로 서비스를 관리한다. Windows 브라우저가 로컬 대시보드를 열고, 사용자가 허용한 LAN 기기는 대시보드에 로그인하고 Minecraft Java 월드에 들어갈 수 있다. Windows 재부팅 후 설치를 재개하거나 설치된 서비스를 다시 시작할 수 있다. 전용 호스트는 Windows 로그인 화면에서 서비스가 자동으로 시작되도록 설정할 수 있으며, Tailscale 원격 접속은 선택 기능으로 제공한다.

## 사용자 흐름

1. **기본 설치 경로.** Windows Node.js/npm이 있는 사용자는 Windows 전용 `@minecraft-docker/mcctl-wsl`의 Clack 화면에서 시작한다. Windows Node.js가 없는 사용자는 버전이 고정된 PowerShell ZIP과 SHA-256 체크섬을 내려받아 Windows PowerShell 5.1에서 실행한다. 두 경로는 같은 PowerShell 엔진을 사용하며 영어·한국어·일본어(`en`/`ko`/`ja`)를 지원한다. Windows 표시 언어를 기본으로 삼고 사용자가 바꾼 언어를 설치 재개에도 적용한다.
2. **WSL과 Ubuntu 준비.** Windows 11, 가상화, 로컬 관리자 그룹과 자원을 검사한다. 일반 PowerShell에서 시작하고 Windows 변경에 필요한 단계에 UAC를 요청한다. WSL 2가 준비되면 공식 Ubuntu **26.04.1 LTS** WSL 이미지(이번 프리뷰의 기준)를 아키텍처별 고정 URL과 SHA-256으로 검증하고 기본 전용 배포판 `minecraft-os`를 만든다. 기존 설치는 저장된 배포판 이름을 사용한다. 기존의 호환 배포판을 선택하면 읽기 전용 검사와 변경 계획을 먼저 보여준다.
3. **계정 설정.** 새 배포판에 쓸 Linux 사용자명과 암호를 가려서 받고 확인한 뒤 기본 비-root 계정으로 지정한다. 웹 콘솔 관리자 계정은 별도로 초기화한다. 원래 있던 배포판의 계정과 mcctl 데이터는 보존한다. 비밀이 아닌 설정과 단계는 `%LOCALAPPDATA%\mcctl\installer\state.json`에 기록하고, Linux 암호는 같은 Windows 계정에서 보호되는 DPAPI `credentials.clixml`에 별도로 보관한다. 초기화에 쓰는 임시 콘솔 암호는 재부팅 재개에 필요한 동안만 DPAPI로 보관한다. 설치기 제거 시 저장된 설치 자격 증명을 정리한다.
4. **필수 프로그램 자동 설치.** WSL 안에서 systemd를 확인한다. 필요한 경우 Docker 공식 서명 APT 저장소를 사용해 Docker Engine, CLI, containerd, Buildx와 Docker Compose 플러그인을 설치한다. Node.js 22와 npm, PM2, CA 인증서와 다운로드 도구, `build-essential`과 Python 3, 릴리스와 버전이 맞는 mcctl을 준비한다. 호환되는 구성은 재사용하고 Docker 데몬, Compose 및 mcctl의 SQLite 네이티브 의존성까지 검증한다. Clack과 기본 PowerShell에 **프로그램별 설치 중·재사용·검증 완료·실패**를 표시한다.
5. **대시보드와 접속 주소.** 서비스가 준비되면 Windows 기본 브라우저에서 `http://localhost:5000`을 연다. `mcctl-wsl network`에서 LAN 대시보드 TCP 5000과 Minecraft TCP 25565를 각각 관리한다. Windows Private 프로필 및 선택한 LAN 주소를 기본으로 하고, 내부 API TCP 5001은 WSL 내부에 둔다. 설치 완료 화면에 허용된 LAN 대시보드 주소와 Minecraft의 `<server>.<LAN-IP>.nip.io:25565` 주소를 표시한다.
6. **선택형 Tailscale.** 기존 mcctl 사이드카를 이용해 Windows 호스트에 추가 인바운드 규칙을 만들 필요 없이 tailnet HTTPS 대시보드(443)와 Minecraft(25565)를 제공한다. MagicDNS, HTTPS 인증서, 일회용 태그 키와 접근 정책을 안내하고 키는 가려서 입력한다. 설치 중 건너뛰거나 설치 후 설정할 수 있다.

## 실패, 재부팅과 제거

- 실패 화면에는 프로그램, 실패 단계, 정제된 진단, 바로 시도할 해결 방법과 `%LOCALAPPDATA%\mcctl\installer\install.log` 경로를 표시한다. **Google에서 해결 방법 검색**, **로그 열기**, **다시 시도**, **종료**를 제공한다. Google은 사용자가 선택했을 때 브라우저에서 열고, 검색어에는 버전·구성요소·정제된 오류만 포함한다. 암호, 키, 사용자명, 로컬 경로와 사설 IP는 검색용 진단에서 제거한다.
- WSL 기능 활성화 때문에 재부팅이 필요하면, 버전이 고정된 설치 파일과 체크포인트를 사용해 같은 Windows 계정의 다음 로그인에서 이어서 설치한다. 재시도와 `repair`는 이미 끝난 단계를 다시 확인한다.
- 일반 운영에서는 `mcctl-wsl start --open`이 WSL, Docker, 라우터와 콘솔을 시작하고 WSL IP 변경을 반영해 LAN 포트 포워딩을 갱신한 뒤 대시보드를 연다. Windows 소유자 로그인 시 자동 시작은 선택 사항이다. `mcctl-wsl startup enable`은 설치 계정의 암호를 가려서 입력받아 Windows 로그인 전 자동 시작을 구성한다. `startup status`로 예약 작업 설정을 확인하고 `startup disable`로 해제한다. 로그인 전과 로그인 시 자동 시작, 유휴 유지와 포트 갱신을 실기기에서 각각 확인한다.
- 제거 시 설치기가 관리한 Windows 방화벽·포워딩·예약 작업·설정과 자격 증명을 정리한다. 기존 배포판과 월드는 기본 보존이며, 전용 배포판 삭제는 백업 선택과 명시적인 확인을 거친다.

## 구현 순서와 이슈

| 순서 | 이슈 | 범위 |
| --- | --- | --- |
| 1 | [#976](https://github.com/smallmiro/minecraft-server-manager/issues/976), [#890](https://github.com/smallmiro/minecraft-server-manager/issues/890) | Ubuntu 이미지, 필수 프로그램 자동 설치·검증·진행 이벤트, 계정과 암호, 설치 엔진과 재부팅 재개 |
| 2 | [#891](https://github.com/smallmiro/minecraft-server-manager/issues/891) | LAN·방화벽 관리, 서비스 시작, 로그인 자동 시작·유휴 유지, 안전한 제거 |
| 3 | [#892](https://github.com/smallmiro/minecraft-server-manager/issues/892) | Windows Clack npm 명령, 공통 PowerShell 화면, 실패 복구와 Google 검색 |
| 4 | [#977](https://github.com/smallmiro/minecraft-server-manager/issues/977) | 선택형 Tailscale 설정과 외부 네트워크 검증 |
| 5 | [#893](https://github.com/smallmiro/minecraft-server-manager/issues/893), [#894](https://github.com/smallmiro/minecraft-server-manager/issues/894) | 릴리스 워크플로 수정, npm·검증된 ZIP 프리뷰 게시, EN/KO/JA 가이드 발행 |
| 6 | [#994](https://github.com/smallmiro/minecraft-server-manager/issues/994), [#999](https://github.com/smallmiro/minecraft-server-manager/issues/999) | Windows 로그인 전 시작, 권한 분리와 실기 부팅 검증 |

#976과 #890은 먼저 진행 이벤트와 계정 설정의 인터페이스를 맞춘다. 배포와 문서 초안은 앞 단계와 함께 진행하고, 실제 버전과 명령이 확정되면 문서를 발행한다. 작업은 `develop` 기준 이슈별 기능 브랜치와 PR로 진행하며, 저장소의 TDD 절차를 따른다.

## 완료 기록과 후속 범위

- #887 실측 PoC에서 WSL NAT, 사용자 로그인 시작, 유휴 유지 방식을 선택했다. 실제 로그인 예약 작업, 바뀐 WSL IP, 전체 LAN 경로 검증은 #891에 남긴다.
- #889의 Ubuntu 24.04 프로비저닝과 데이터 보존을 검증했다. 최신 LTS 전환은 #976에서 진행한다.
- CLI 초기화와 Windows 호환성 작업은 #888, #953, #955, #956, #959에서 완료됐다. 기존 GUI 및 EXE 런처 구현 기록은 #967, #968, #973, #974에 있다.
- GUI 배포와 미러링 지원은 후속 검토 범위다. 로그인 전 자동 시작은 #994에서 검증 중이며 Windows App Control과 호환되는 시작 구성 요소는 #999에서 추적한다. 이 마일스톤의 공개 릴리스는 터미널 설치 프리뷰다.

## 진행 및 실측 기록

- [#978](https://github.com/smallmiro/minecraft-server-manager/pull/978), [#980](https://github.com/smallmiro/minecraft-server-manager/pull/980), [#982](https://github.com/smallmiro/minecraft-server-manager/pull/982), [#983](https://github.com/smallmiro/minecraft-server-manager/pull/983), [#981](https://github.com/smallmiro/minecraft-server-manager/pull/981), [#984](https://github.com/smallmiro/minecraft-server-manager/pull/984), [#985](https://github.com/smallmiro/minecraft-server-manager/pull/985)를 각각 코드 리뷰와 CI 통과 후 `develop`에 머지했다.
- 현재 Windows 11 PC에서 공식 Ubuntu 26.04.1 이미지로 `minecraft-os`를 임시 등록했다. Ubuntu 시스템 계정 이름을 거절한 뒤 같은 등록에서 새 계정으로 복구했고, 기본 계정과 Docker 그룹 권한을 확인했다. 별도의 격리 배포판에서는 DPAPI에 보관한 비밀번호가 실제 Linux 인증에 사용됐고, Docker Engine·Compose를 선택한 계정으로 검증했다.
- 대시보드에 Windows에서 로그인하고 WSL 배포판 종료·재시작 후 같은 로그인 세션, 콘솔과 라우터가 복구되는 것을 확인했다. 실제 Windows RunOnce에는 스테이징한 설치기 경로를 등록해 버전·일본어·계정 및 LAN 선택이 유지되는지 확인했다. 임시 RunOnce와 `minecraft-os` 테스트 등록은 검증 직후 제거했다.
- 네트워크를 차단한 별도 Ubuntu에서 APT 실패를 재현하고 실패 구성 요소와 정제된 Google 검색어를 확인했다. 네트워크 복구 후 같은 등록에서 Docker와 Compose 검증까지 재시도에 성공했다.
- [3.3.0 배포 준비 #986](https://github.com/smallmiro/minecraft-server-manager/pull/986)는 리뷰와 전체 CI를 거쳐 develop에 머지했다. 머지 커밋의 소스 트리가 검증된 후보와 같은 것을 확인했다. 같은 Windows 11 PC에서 [CI 후보 아티팩트](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49298250056/artifacts/16755849159)를 내려받아 SHA-256과 npm/ZIP 공통 페이로드를 검증했다. 3.3.0 npm 실행과 Node 없이 PowerShell ZIP의 EN/KO/JA 읽기 전용 검사에 성공했다. 번호가 붙은 공개 태그와 자산 업로드는 현장 검증 이후 진행한다.
- [#987](https://github.com/smallmiro/minecraft-server-manager/pull/987)에서 Clack이 Ubuntu 패키지 목록과 Docker·Node.js 저장소의 APT 오류를 구분하도록 수정했다. 코드 리뷰와 CI 12개 검사를 통과한 소스 트리를 병합했다. [당시 3.3.0 CI 후보](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49302128287/artifacts/16758903982)의 체크섬, 공통 페이로드, npm 버전 실행 및 EN/KO/JA Node 없는 ZIP 검사를 현재 Windows에서 확인했다.
- 실제 Windows PowerShell 터미널에서 전용·기존 WSL 선택과 변경 검토, 암호 가림과 취소를 확인했다. 임시 Ubuntu에서 APT 오류를 유도해 EN/KO/JA 오류·해결 안내, 정제된 로그와 같은 단계 재시도를 확인했다. 자동 테스트로 Google 검색어에 암호·로컬 경로·사설 IP가 들어가지 않는지 검증했다.
- 기본 보존과 삭제 거부 후 임시 배포판 및 테스트 월드가 유지됐다. 기존 배포판 제거는 설치기 소유 PM2 앱만 지웠고, 전용 배포판 백업 후 삭제는 백업 파일에서 월드 데이터를 읽어 검증했다. Windows 방화벽·예약 작업 원복은 아래의 격리 Windows 실행기에서 검증했다.
- 공식 Ubuntu 26.04.1 AMD64·ARM64 파일을 후보 ZIP의 SHA-256과 대조했다. 손상 파일은 WSL 등록 전에 거절됐다. [#988](https://github.com/smallmiro/minecraft-server-manager/pull/988)에서 두 아키텍처의 CI 이미지 검증과 AMD64 Windows 실기기 시험 범위를 세 언어 가이드에 명시하고, 리뷰와 CI를 통과해 병합했다.
- Windows에서 Node.js를 PATH에서 제외하고, 배포 후보 PowerShell 엔진과 같은 소스에서 빌드한 3.3.0 CLI·API·콘솔로 임시 WSL의 웹 관리자 초기화, localhost 로그인과 설정 재사용을 검증했다. 임시 WSL을 다시 시작해도 Docker 라우터, 대시보드와 로그인 세션이 복구됐다. Windows 관리자 통합 직전까지 검증했다.
- 같은 임시 설치를 기존 배포판으로 다시 연결해 Linux 계정·암호, 대시보드 설정, 테스트 월드가 유지되는지 확인했다.
- 임시 WSL에서 유효하지 않은 Tailscale 등록을 시험했고, 로컬 대시보드와 같은 Docker 라우터가 계속 동작하는 것을 확인했다.
- WSL Docker 브리지 대역 중복 때문에 Mojang 다운로드가 시간 초과되는 경우를 재현했다. 영향을 받은 Compose 프로젝트만 복구하는 방법을 EN/KO/JA 문서에 추가하고 [#989](https://github.com/smallmiro/minecraft-server-manager/issues/989)를 완료했다. [진단 및 복구 문서 PR](https://github.com/smallmiro/minecraft-server-manager/pull/998)
- Windows 테스트 클라이언트로 localhost의 mc-router를 거쳐 WSL 2의 실제 Vanilla 1.21.8 월드에 입장했다. 대상 서버 로그에서 테스트 플레이어의 입장을 확인했다. 두 번째 LAN 기기의 접속과 Windows 방화벽 검증은 남아 있다.
- [격리 Windows 실행기](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49312177797)에서 3.3.0 후보 ZIP을 실제 Ubuntu WSL 2 NAT에 연결했다. Windows NIC에서 두 시험 포트의 전달과 Private 규칙, 개별 토글 및 설치기 소유 로그인 작업을 확인했다. WSL 인터페이스의 두 번째 주소로 포워딩을 갱신했고, WSL 셸을 닫은 상태로 30분 이상 두 포트에 응답을 받았다. 제거 후 포워딩·방화벽·예약 작업이 정리됐으며 시험용 WSL 설정이 복원됐다.
- UTF-8 콘솔의 Windows PowerShell 5.1이 WSL 표준 입력에 BOM을 붙여 새 Linux 계정 암호를 적용하지 못하는 문제를 [#990](https://github.com/smallmiro/minecraft-server-manager/pull/990)에서 수정했다. 코드 리뷰와 CI 12개 검사를 거쳐 병합했다. [갱신된 3.3.0 후보](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49329456747/artifacts/16777551402)로 현재 Windows 11에 임시 Ubuntu 26.04.1을 등록하고, 선택한 Linux 계정의 암호 저장과 일반 권한 로그인을 확인했다.
- [갱신 후보의 가상 네트워크 시험](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49330464954)에서 새 Ubuntu WSL 2 배포판에 필수 구성요소와 3.3.0 런타임을 설치했다. 별도 IPv4 주소를 가진 Linux 클라이언트가 Windows 포워딩으로 대시보드에 로그인하고 실제 Minecraft 월드에 입장했다. 내부 API TCP 5001은 이 경로에서 접근할 수 없었다. 이 시험은 Windows Server의 가상 어댑터에서 Public 프로필을 명시적으로 허용했다. Windows 11 실기기에서 별도 LAN PC와 Private 프로필 검증이 남아 있다.
- [예약 작업 시험](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49340231831)에서 임시 WSL 배포판을 종료한 뒤 설치기가 등록한 두 Windows 로그인 작업을 작업 스케줄러로 실행했다. 두 작업이 정상 종료됐고 대시보드와 실제 WSL 주소로의 포워딩이 복구됐다. Windows 11에서의 실제 재부팅과 로그인은 현장 검증 항목이다.
- 현재 Windows 11 Pro에 새 Ubuntu 26.04.1 시험 배포판을 등록하고 3.3.0 후보 ZIP으로 필수 패키지를 설치했다. 일반 Linux 계정에 Docker 그룹이 적용됐으며, sudo 없이 Docker Engine 29.10.2의 Unix 소켓과 Compose 5.8.1을 사용할 수 있었다. Node.js 22.24.0과 mcctl 3.3.0을 확인하고 시험 배포판을 제거했다.
- [ZIP 수동 시작·제거 시험](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49342927788)에서 임시 WSL을 종료한 다음 후보의 start.ps1을 실행해 대시보드와 두 포트 전달을 복구했다. uninstall.ps1 -KeepDistro는 배포판과 월드 경로의 테스트 데이터를 보존했다. 설치기 소유 방화벽 규칙, 포트 전달, 두 예약 작업, 부팅 파일과 암호화된 시험 자격 증명을 제거하고 이전 WSL 설정을 복원했다.
- [#991](https://github.com/smallmiro/minecraft-server-manager/pull/991)에서 Windows UI 언어가 npm 설치기의 저장된 언어를 덮어쓰는 문제를 수정했다. [갱신된 CI 후보](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49345722375/artifacts/16788402381)를 현재 Windows 11 Pro에서 실행해 EN/KO/JA의 저장 언어 재개와 버전 불일치 안내를 검증했다. 여섯 시험에서 설치 상태와 DPAPI 자격 증명은 유지됐다. npm과 ZIP의 설치기 파일 34개도 일치했다.
- 현재 Windows 11 Pro에서 재개용 복사본과 RunOnce 등록 내용을 검증했다. 원본 ZIP 압축을 푼 폴더를 옮긴 뒤 새 PowerShell 프로세스가 복사본에서 두 DPAPI 자격 증명과 일본어·버전·LAN 선택을 복원했다. 서명된 HTTPS 패키지 목록을 사용한 임시 minecraft-os에서 프로비저닝을 완료하고 Windows 로컬 대시보드에 로그인했다. 시험은 관리자 Windows 연동 단계 직전까지 진행했다. [이슈 #890](https://github.com/smallmiro/minecraft-server-manager/issues/890)
- Windows 11 ARM64의 WSL 초기 확인에서 네이티브 오류가 설치 명령 실행을 막는 문제를 수정했다. Pester 205개와 CI 검사 12개를 통과한 뒤 병합했다. ARM64 실행기에서 npm 명령과 Ubuntu 이미지 선택·체크섬을 확인했다. Microsoft 서명 MSI로 WSL 명령을 활성화했으나, 실행기가 WSL 2 가상 머신을 만들 때 HCS_E_HYPERV_NOT_INSTALLED를 반환했다. [PR #992](https://github.com/smallmiro/minecraft-server-manager/pull/992) · [ARM64 실행 결과](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49354113107)
- 최신 develop 문서를 strict 모드로 빌드했다. EN/KO/JA Windows 가이드가 각 언어로 렌더링되고 현지화된 홈 메뉴에서 열렸다. 설치·복구·제거 명령과 릴리스 페이지 링크를 빌드 결과에서 확인했다. [문서 빌드](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49357511315)
- 격리 Windows의 WSL 2에서 후보가 생성한 Tailscale 설정을 사용했다. 등록 전 사이드카의 네트워크에서 Docker 호스트 게이트웨이를 통해 대시보드에 로그인하고 mc-router를 통해 실제 Minecraft 월드에 입장했다. 게임 로그로 입장을 확인했고 내부 API TCP 5001은 이 경로에서 접근할 수 없었다. 실제 tailnet의 원격 HTTPS·Minecraft 접속과 Windows 재시작은 현장 확인 항목이다. [Tailscale 내부 경로 시험](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49356934342)
- Windows용 PowerShell과 npm 명령으로 시험용 Tailscale 사이드카의 상태를 조회하고 중지했다. 일본어 상태 안내와 한국어 중지 메시지를 확인했다. Windows LAN 방화벽 규칙과 포트 전달을 끈 상태에서 로컬 대시보드와 Minecraft 라우터가 계속 응답했다. [Windows Tailscale 명령 시험](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49358855616)
- 가상 Windows Server에서 후보 ZIP을 사용해 WSL 셸과 접속을 닫고 30분 10초 동안 기다렸다. 대기 후 첫 WSL 명령을 실행하기 전에 Windows 대시보드가 응답했다. WSL 인스턴스·Docker·mc-router가 유지됐고, 별도 IPv4 가상 클라이언트가 대시보드에 로그인하고 실제 Minecraft 월드에 다시 입장했다. 가상 어댑터는 Public 연결을 명시적으로 허용했다. [실제 앱 유휴 시험](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49355378809)
- 별도 가상 Windows Server 시험에서 같은 후보 ZIP으로 WSL 2, 실제 서비스 및 독립 IPv4 클라이언트를 준비했다. Windows가 가상 NAT 어댑터에 설정 가능한 네트워크 프로필을 부여하지 않아 Private 전용 방화벽 규칙을 적용하기 전에 시험을 중단했다. 기본 Private 규칙의 실기 검증 결과는 아래에 기록했다. [시험 결과](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49363884111/artifacts/16795328685)
- 가상 Windows Server에서 실제 Tailscale 사이드카가 시험용 인증 키를 거부한 뒤에도 Windows 대시보드가 응답하고 라우터가 그대로 실행됐다. 별도 IPv4 클라이언트가 거부 전후와 라우터 재시작 후에 각각 대시보드에 로그인하고 실제 Minecraft 월드에 입장했다. 시험용 어댑터에서만 Public 연결을 명시적으로 허용했다. [인증 거부 후 LAN 복구 시험](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49368998671/artifacts/16796329895)
- 저장된 Tailscale 키가 거부되면 터미널에서 마스킹된 입력창으로 새 키를 한 번 입력할 수 있게 했다. 실패한 입력을 로그에 표시하지 않는 테스트를 통과하고 [#993](https://github.com/smallmiro/minecraft-server-manager/issues/993)을 완료했다. [수정 PR](https://github.com/smallmiro/minecraft-server-manager/pull/996)
- Canonical 기본 다운로드가 응답하지 않으면 공식 보관 서버에서 같은 Ubuntu WSL 이미지를 받아 기존 SHA-256으로 검증한다. 보관된 x64·Arm64 파일을 실제로 검증하고 [#979](https://github.com/smallmiro/minecraft-server-manager/issues/979)를 완료했다. [수정 PR](https://github.com/smallmiro/minecraft-server-manager/pull/997)
- [#994](https://github.com/smallmiro/minecraft-server-manager/issues/994)의 Windows 로그인 전 자동 시작은 세션 0의 실제 WSL 2 시작, 권한 분리, 작업 중지 시험을 통과했다. 실제 Windows 11 재부팅 후 로그인 화면에서의 접속 검증은 남아 있다. [구현 PR](https://github.com/smallmiro/minecraft-server-manager/pull/995)
- 현장 시험 후보의 [Windows npm과 ZIP](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49408893300/artifacts/16816473335) 및 [게스트 패키지 5개](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49408386349/artifacts/16817107207)를 준비하고 SHA-256을 확인했다. [EN/KO/JA 문서 빌드](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49409584898)가 통과했다.
- 현재 Windows 11 PC의 Private LAN 주소를 통해 같은 PC에서 대시보드 로그인과 Minecraft Java 1.21.8 상태 응답을 확인했다. #995 수정본으로 로그인 전 예약 작업 두 개가 등록됐으며, 실제 실행 단계에서는 Windows App Control이 서명되지 않은 `BootToken.dll`을 차단했다. [실기기 검증 #994](https://github.com/smallmiro/minecraft-server-manager/issues/994#issuecomment-7734713991) · [호환성 이슈 #999](https://github.com/smallmiro/minecraft-server-manager/issues/999)
- Windows 11 실기기에서 기존 배포판 5개의 등록과 데이터를 보존하고 별도 시험 계정을 만들었다. 실제 재부팅 후 두 WSL 관련 선택 기능이 꺼져 있고 시험 계정에 배포판과 설치 기록이 없는 것을 확인했다. WSL 명령이 성공 코드를 반환해도 가상화 기능이 꺼져 있으면 설치를 이어가던 문제를 수정했다. Windows PowerShell 테스트 218개, 독립 리뷰, CI 검사 12개를 통과해 [PR #1000](https://github.com/smallmiro/minecraft-server-manager/pull/1000)을 머지했다. [첫 설치 검증 #890](https://github.com/smallmiro/minecraft-server-manager/issues/890#issuecomment-7735284940)
- WSL 기능을 끈 실제 Windows 11의 별도 시험 계정에서 3.3.0 PowerShell ZIP으로 첫 설치를 검증했다. 재부팅 후 같은 계정에서 자동 재개해 Ubuntu 26.04.1, Docker와 mcctl을 준비하고 대시보드가 열렸다. 공개 전 게스트 npm 패키지는 체크섬을 확인한 뒤 시험 배포판의 루프백 레지스트리에서 공급했다. 같은 설치를 다시 실행하는 검증과 별도 npm 첫 설치는 남아 있다. [실기 ZIP 재개](https://github.com/smallmiro/minecraft-server-manager/issues/890#issuecomment-7737044748)
- Private LAN의 다른 PC에서 대시보드에 로그인하고 실제 Minecraft Java 월드에 입장했다. 이후 WSL 터미널을 닫고 Windows 호스트의 LAN 주소를 30분 동안 관찰한 73회 모두에서 대시보드와 Minecraft 포트가 응답했다. 내부 API TCP 5001은 LAN에 노출되지 않았다. [LAN과 유휴 검증](https://github.com/smallmiro/minecraft-server-manager/issues/891)
- 초안 PR #995는 실행 중 컴파일한 DLL을 Windows 기본 도구를 사용하는 작업자로 교체했다. 검토한 소스로 Windows Server 예약 작업의 Ubuntu WSL 2 시작과 실제 WSL 명령 중지, 결과 전달을 검증했다. App Control이 강제 적용 중인 실기에서 같은 ZIP으로 시작 테스트 18개가 통과했다. 물리 PC를 재부팅한 뒤 로그인 전 다른 기기에서 접속하는 확인이 남아 있다. [예약 작업 시험](https://github.com/smallmiro/minecraft-server-manager/actions/runs/49574141822) · [App Control 실기 확인](https://github.com/smallmiro/minecraft-server-manager/issues/999#issuecomment-7740299758)
- 설치 진행 표시의 줄 정렬, 상승된 PowerShell의 WSL UTF-8 출력, 내부 API 모드의 월드 분석·렌더링 오류를 수정해 병합했다. 분석과 BlueMap 렌더링은 실제 시험 월드에서 완료됐으며 Windows 실기 재확인은 각각의 이슈에서 추적한다. [진행 표시](https://github.com/smallmiro/minecraft-server-manager/pull/1005) · [WSL 출력](https://github.com/smallmiro/minecraft-server-manager/pull/1008) · [월드 기능](https://github.com/smallmiro/minecraft-server-manager/pull/1007)
- WSL 기능 활성화 후 자동 재부팅 선택과 npm 실패 진단은 별도 후속 이슈에서 추적한다. [자동 재부팅](https://github.com/smallmiro/minecraft-server-manager/issues/1001) · [npm 진단](https://github.com/smallmiro/minecraft-server-manager/issues/1002)


## 완료 기준

- [x] 실제 Windows 11의 WSL 기능과 신규 시험 계정을 준비해 PowerShell ZIP의 첫 설치 및 재부팅 재개를 검증한다. Ubuntu 26.04.1, 사용자 계정, Docker, 필수 프로그램과 Windows 대시보드 로그인을 확인한다.
- [ ] WSL과 Docker가 없는 Windows 11 시험 환경에서 Windows npm 경로의 첫 설치, 기능 활성화, 실제 재부팅 재개와 대시보드 로그인을 검증한다.
- [x] 설치 실패를 재현해 프로그램별 진행 표시, 구체적인 복구 방법, 정제된 로그·Google 검색어 및 실패 단계부터의 재시도를 확인한다.
- [x] 다른 LAN PC에서 대시보드에 로그인하고 실제 Minecraft Java 월드에 입장한다. API 포트 TCP 5001은 내부에 두고, WSL 터미널을 닫은 30분 동안 Windows LAN 리스너의 대시보드와 Minecraft 포트 응답을 확인한다.
- [ ] 설치된 Windows 11 PC를 실제 재부팅한 뒤 수동 시작과 선택한 로그인 자동 시작을 각각 확인한다. WSL IP 변경 후 포워딩 갱신과 두 LAN 서비스의 개별 전환을 검증한다.
- [ ] Windows 11 재부팅 후 로그인 화면이 떠 있는 동안 설치한 계정의 `minecraft-os`가 시작되고, 두 번째 기기에서 대시보드 로그인과 Minecraft 입장이 된다. [#994](https://github.com/smallmiro/minecraft-server-manager/issues/994)
- [ ] Tailscale을 선택한 경우 다른 네트워크의 tailnet 기기에서 HTTPS 대시보드 로그인과 Minecraft 접속에 성공하고, Windows 재시작 후 기존 노드로 복구한다.
- [ ] 재실행과 제거가 계정·월드·기존 배포판을 보존하며 설치기가 소유한 Windows 변경을 되돌린다. Pester·프로비저닝·패키징 CI가 통과하고, 실제 번호가 붙은 공개 npm·ZIP 자산을 깨끗한 Windows 11 첫 설치에서 사용한다. EN/KO/JA 문서의 게시 링크와 명령을 확인한다. 세 언어에서 설치 진행·실패·재개 안내를 검증한다.

## 참고

[Ubuntu 공식 WSL 이미지](https://ubuntu.com/download/wsl) · [Docker Engine Ubuntu 설치](https://docs.docker.com/engine/install/ubuntu/) · [Clack 시작하기](https://bomb.sh/docs/clack/basics/getting-started/) · [Microsoft WSL 네트워킹](https://learn.microsoft.com/en-us/windows/wsl/networking) · [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)