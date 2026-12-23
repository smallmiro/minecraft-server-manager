# Minecraft Docker Server Manager

**mcctl**은 오픈소스 Docker Minecraft 서버 관리 도구입니다. mc-router로 여러 Minecraft Java Edition 서버를 포트 하나로 운영하고, 플레이어가 접속하면 서버를 켜고 아무도 없으면 끄며, CLI와 웹 콘솔로 모두 관리합니다. 전체 소개는 [mcctl 공식 웹사이트](https://www.mirolab.dev/mcctl/ko/)에서 볼 수 있습니다. Docker가 처음이라면 [Docker 마인크래프트 서버 만들기](https://www.mirolab.dev/docker-minecraft-server/ko/)부터 읽어 보세요.

## 주요 기능

- **멀티 서버 관리**: 단일 호스트에서 여러 Minecraft 서버 실행
- **호스트네임 기반 라우팅**: mc-router를 통해 `server.local:25565`로 접속
- **nip.io 매직 DNS**: `server.<ip>.nip.io`로 클라이언트 설정 없이 접속
- **오토 스케일링**: 접속 시 서버 시작, 유휴 시간 후 자동 종료
- **대화형 CLI**: @clack/prompts 기반의 아름다운 터미널 UI
- **모드팩 지원**: Modrinth 모드팩으로 서버 생성 및 동적 로더 감지
- **월드 관리**: 서버에 월드 배정(한 월드에 한 서버)과 해제
- **플레이어 관리**: CLI를 통한 운영자, 화이트리스트, 밴, 킥
- **GitHub 백업**: 비공개 저장소에 자동 월드 백업
- **웹 콘솔과 REST API**: 브라우저에서 서버, 월드, 플레이어, 백업 관리 (`mcctl console init`)
- **외부 접속**: 포트 포워딩 없이 playit.gg로 인터넷에서 접속
- **원격 접속 (Tailscale, 프리뷰)**: 인터넷에 아무것도 노출하지 않고 HTTPS로 콘솔을 열고 tailnet 플레이어가 접속
## v3.2.0 새 소식

- **Tailscale 원격 접속 (프리뷰)**: `mcctl tailscale setup`으로 선택형 Tailscale 사이드카를 실행합니다. tailnet의 기기에서 웹 콘솔을 HTTPS로 열고 서버에 접속할 수 있으며, Paper, Purpur, Folia 서버는 플레이어의 실제 IP를 볼 수 있습니다. 실제 tailnet에서의 end-to-end 테스트가 아직 진행 중이므로, 문제는 [GitHub Discussions](https://github.com/smallmiro/minecraft-server-manager/discussions)에 알려 주세요. [Tailscale 가이드](advanced/networking.md#tailscale-사이드카-권장)를 먼저 읽어 보세요.
- **업그레이드 안내**: `mcctl update` 후 `mcctl upgrade`를 실행합니다(템플릿 mc-router 이미지가 1.57.2로 바뀝니다). Tailscale은 선택 기능이라 설정하기 전에는 아무것도 바뀌지 않습니다. [업그레이드 런북](advanced/upgrade-runbook.md#tailscale-sidecar)과 [CHANGELOG](https://github.com/smallmiro/minecraft-server-manager/blob/main/CHANGELOG.md)를 확인하세요.
- **보안**: 콘솔 SSE 프록시 보강과 상태를 바꾸는 API 라우트의 admin 전용 검사가 들어갔습니다. 특히 콘솔을 tailnet에 노출하기 전에 3.2.0으로 업데이트하세요.

## 시스템 요구사항

| 구성요소 | 최소 버전 | 비고 |
|----------|-----------|------|
| Node.js | >= 18.0.0 | 20 LTS 권장 |
| Docker Engine | >= 24.0.0 | |
| Docker Compose | >= 2.20.0 | `include` 기능 필요 |

## 빠른 시작

Windows 11에서는 [WSL 2 설치 및 사용 가이드](getting-started/windows.md)에서 mcctl 설치, 대시보드 접속, 첫 Minecraft 월드 입장 방법을 확인하세요.

```bash
# CLI 전역 설치
npm install -g @minecraft-docker/mcctl

# 플랫폼 초기화
mcctl init

# mc-router 한 번 시작 (중지하기 전까지 Docker와 함께 다시 시작됨)
mcctl router start

# 서버 생성 (대화형 모드)
mcctl create

# 또는 인자와 함께
mcctl create myserver -t PAPER -v 1.21.1

# 서버 시작/중지
mcctl start myserver
mcctl stop myserver

# 상태 보기
mcctl status
```

## 주요 명령어

| 명령어 | 설명 |
|--------|------|
| `mcctl router start` | mc-router 시작 (25565 포트의 호스트네임 라우팅) |
| `mcctl create` | 새 서버 생성 (대화형) |
| `mcctl start <name>` | 서버 시작 |
| `mcctl stop <name>` | 서버 중지 |
| `mcctl status` | 모든 서버 상태 표시 |
| `mcctl logs <name>` | 서버 로그 보기 |
| `mcctl console <name>` | RCON 콘솔 연결 |
| `mcctl config <name>` | 서버 설정 보기/편집 |

## 아키텍처

![플레이어는 25565 포트의 mc-router를 거쳐 Paper 또는 Vanilla 서버에 접속합니다. 각 서버는 월드를 따로 저장하며 관리자는 mcctl로 서버를 관리합니다.](assets/images/compose-architecture.png)

Docker Compose에서는 `server1.local`과 `server2.local`이 25565 포트를 함께 씁니다. 라우터는 호스트 이름을 보고 접속할 서버를 고릅니다. 관리자는 플레이어의 접속과 별개로 CLI와 웹 콘솔에서 서버를 관리합니다. [계층별 동작 방식 보기](getting-started/index.md)

## 문서

- [설치](getting-started/installation.ko.md) - 플랫폼 설정
- [빠른 시작](getting-started/quickstart.ko.md) - 첫 서버 만들기
- [CLI 명령어](cli/commands.ko.md) - 전체 명령어 참조
- [설정](configuration/index.ko.md) - mcctl로 서버 설정
- [관리 콘솔](console/index.ko.md) - 웹 콘솔과 REST API
- [외부 접속](advanced/external-access.ko.md) - playit.gg로 인터넷 접속

## 도움이 필요하신가요?

사용법이나 설정에 대해 궁금한 점이 있으신가요? **[AI 어시스턴트](https://notebooklm.google.com/notebook/e91b656e-0d95-45b4-a961-fb1610b13962)**에게 물어보세요 - 이 문서를 학습한 AI가 질문에 대화형으로 답변해 드립니다.

## 링크

- [문제 해결](troubleshooting/index.ko.md) - 자주 발생하는 문제와 해결책
- [GitHub 저장소](https://github.com/smallmiro/minecraft-server-manager)
- [itzg/minecraft-server 문서](https://docker-minecraft-server.readthedocs.io/)
