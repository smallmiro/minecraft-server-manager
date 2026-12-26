# AI 원격 관리 (MCP)

`mcctl mcp`를 쓰면 Claude Code 같은 AI 클라이언트로 다른 컴퓨터에서 Minecraft 서버를 관리할 수 있습니다. "survival이 왜 꺼졌어?"처럼 평소 말로 요청하면, AI가 mcctl-api를 통해 상태와 로그를 읽거나 서버를 재시작합니다.

!!! note "버전"
    `mcctl mcp`는 mcctl 3.7.0 이상에서 쓸 수 있습니다. 마인크래프트 호스트도 함께 업데이트하세요. mcctl-api가 이전 버전이면 일부 기능이 빠지고, AI가 한 작업이 감사 로그에서 구분되지 않습니다.

## 동작 방식

```text
내 컴퓨터                                    Minecraft 호스트
AI 클라이언트 ── stdio ── mcctl mcp ── HTTPS ──▶ mcctl-api (5001) ──▶ 서버들
```

`mcctl mcp`는 AI 클라이언트가 직접 실행하는 [MCP](https://modelcontextprotocol.io/) 서버입니다. 내 컴퓨터에는 Docker나 mcctl 데이터 디렉터리가 필요 없고, mcctl-api의 주소와 API 키만 있으면 됩니다.

## AI가 할 수 있는 일

| | 예 |
|---|---|
| **조회** | 서버 상태, 로그, 플레이어, 월드, 모드, 백업, 감사 로그, 파일 |
| **변경** | 서버 시작·중지, 콘솔 명령 실행, 추방·차단, 모드 설치, 설정 변경, 백업 푸시 |
| **[`--allow-destructive`](#destructive-tools)를 켰을 때만** | 서버·월드·파일 삭제, 파일 편집, 월드 초기화, 백업·설정 스냅샷 복원 |
| **제공하지 않음** | `mcctl init`·`mcctl upgrade`, 콘솔 사용자 관리, 월드 업로드, 실시간 로그 스트림 |

AI 클라이언트가 `mcctl mcp`를 직접 실행하므로 클라이언트는 내 컴퓨터에서 실행돼야 합니다. 브라우저의 claude.ai와 모바일 앱에서는 쓸 수 없습니다.

!!! warning "콘솔 명령은 강력합니다"
    `run_rcon`은 `op`, `stop`, 월드를 바꾸는 명령까지 모든 콘솔 명령을 실행할 수 있습니다. `--allow-destructive` 없이도 쓸 수 있으므로, 이 옵션을 끈다고 AI가 피해를 줄 수 없게 되는 것은 아닙니다.

## Minecraft 호스트에서 사용하기 {#on-the-host}

설치한 데이터 디렉터리에서 바로 관리할 때는 연결 설정이 필요 없습니다. `mcctl init`이 데이터 디렉터리에 아래 파일을 만들고, 기존 설치에는 `mcctl upgrade`가 추가합니다.

| 클라이언트 | 지침과 스킬 | 서브에이전트 `mcctl-operator` | MCP 설정 |
|---|---|---|---|
| Claude Code | `CLAUDE.md`, `AGENTS.md`, `.claude/skills/` | `.claude/agents/` | `.mcp.json` |
| Codex | `AGENTS.md`, `.agents/skills/` | `.codex/agents/` | `.codex/config.toml` |
| Antigravity | `AGENTS.md`, `.agents/skills/` | `.agents/agents/` | `.agents/mcp_config.json` |
| pi | `AGENTS.md`, `.agents/skills/` | 없음 | `.pi/mcp.json` |

1. `mcctl console init`으로 mcctl-api를 한 번 설정합니다. 설정하지 않으면 AI는 `mcctl` 명령만 쓸 수 있습니다.
2. 데이터 디렉터리(`cd ~/minecraft-servers`)에서 클라이언트를 실행하고, 프로젝트나 MCP 서버 승인을 물으면 승인합니다.

어떤 파일에도 API 키를 적지 않습니다. `mcctl mcp`가 시작할 때 `ecosystem.config.cjs`에서 읽어 `127.0.0.1`로 접속합니다. 셸에 `MCCTL_API_URL`이나 `MCCTL_API_KEY`가 설정되어 있으면 그 값을 대신 사용합니다. 이 디렉터리에서 AI 클라이언트를 실행할 수 있는 사람은 서버를 제어할 수 있습니다. 접근 모드가 `ip-whitelist`나 `api-key-ip`라면 허용 주소에 `127.0.0.1`이 있어야 합니다.

`AGENTS.md`, `CLAUDE.md`, MCP 설정에 직접 쓴 내용은 유지됩니다. 스킬이나 서브에이전트를 직접 고쳐 쓰려면 `mcctl:managed` 줄을 지우세요.

3.7.0 이하에서 업데이트했다면 `mcctl upgrade`를 한 번 실행하세요. 이후의 `mcctl update`는 파일을 자동으로 갱신합니다.

이 페이지의 나머지 부분은 다른 컴퓨터에서 호스트를 관리하는 방법입니다.

## 설정

### 1단계: 내 컴퓨터에 mcctl 설치

Node.js 18 이상이 필요합니다.

```bash
npm install -g @minecraft-docker/mcctl
```

### 2단계: 호스트에서 API 키 인증 켜기

Minecraft 호스트에서 `~/minecraft-servers/ecosystem.config.cjs`를 열고 `mcctl-api`의 `env` 블록을 확인합니다.

```js
AUTH_MODE: 'api-key',
AUTH_API_KEY: 'mctk_...',
```

- `AUTH_MODE`는 `api-key` 또는 `combined`여야 합니다. `AUTH_API_KEY` 값을 복사해 두세요. AI 클라이언트가 사용할 키입니다.
- `internal` 접근 모드가 기록하는 `ip-whitelist` 등 다른 값이면 키를 검사하지 않습니다. `mcctl console init --force`를 실행해 `api-key`를 고르고, 출력된 키를 저장하세요. 콘솔 관리자 정보도 다시 물으므로 먼저 [mcctl console init](../console/cli-commands.md#mcctl-console-init)을 읽어 보세요.
- 같은 블록에 `HOST: '127.0.0.1'`을 설정하면 mcctl-api가 네트워크에 노출되지 않습니다. 3단계의 두 연결 방법은 그대로 동작합니다. 네트워크의 다른 프로그램이 API를 쓰고 있다면 `0.0.0.0`으로 두세요.

파일을 고친 뒤에는 `mcctl console service restart --console --force`를 실행합니다.

!!! danger "이 단계를 건너뛰지 마세요"
    아래 연결 방법에서는 모든 요청이 호스트 자신에게서 온 것처럼 보입니다. 키를 검사하지 않으면 터널이나 프록시에 접근할 수 있는 누구나 서버를 조작할 수 있습니다.

### 3단계: 호스트에 연결

5001 포트를 인터넷에 열지 마세요. `mcctl mcp`는 HTTPS 주소 또는 내 컴퓨터(`localhost`)의 HTTP 주소만 받습니다. 다음 중 하나를 고르세요.

=== "SSH 터널"

    호스트에 이미 SSH로 접속할 수 있다면 가장 간단합니다. 내 컴퓨터에서 실행하고 그대로 켜 두세요.

    ```bash
    ssh -N -L 5001:127.0.0.1:5001 user@minecraft-host
    ```

    주소는 `http://127.0.0.1:5001`입니다.

=== "Tailscale"

    항상 연결해 두려는 경우에 적합합니다. 호스트 자체와 내 컴퓨터에 Tailscale이 실행 중이어야 하고, tailnet에서 MagicDNS와 HTTPS Certificates가 켜져 있어야 합니다. 호스트에서 실행합니다.

    ```bash
    sudo tailscale serve --bg --https=8443 http://127.0.0.1:5001
    ```

    주소는 `https://<host>.<tailnet>.ts.net:8443`입니다. 내 tailnet의 기기만 접근할 수 있습니다. 끄려면 `sudo tailscale serve --https=8443 off`를 실행하세요.

    HTTPS 인증서는 컴퓨터 이름과 함께 [공개 기록](https://tailscale.com/docs/how-to/set-up-https-certificates)에 남습니다. 이름을 공개하고 싶지 않으면 먼저 컴퓨터 이름을 바꾸세요.

    mcctl의 [Tailscale 사이드카](networking.md#tailscale-사이드카-권장)는 mcctl-api를 공개하지 않으므로 여기에는 쓸 수 없습니다.

`AUTH_MODE: 'combined'`이면 IP 화이트리스트에 `127.0.0.1`이 있어야 합니다.

내 컴퓨터에서 주소와 키를 확인합니다.

```bash
export MCCTL_API_URL=http://127.0.0.1:5001
read -rs MCCTL_API_KEY && export MCCTL_API_KEY   # 키를 붙여넣고 Enter
curl -H "X-API-Key: $MCCTL_API_KEY" "$MCCTL_API_URL/api/capabilities"
```

`"runtime"`이 들어 있는 JSON이 나오면 정상입니다. Kubernetes에서는 [Kubernetes 설치 및 관리](../getting-started/kubernetes.md)의 주소와 키를 사용하세요.

### 4단계: AI 클라이언트에 등록

=== "Claude Code 플러그인"

    플러그인은 mcctl에 연결하고 `mcctl-ops` 스킬을 추가합니다. 이 스킬은 AI가 바꾸기 전에 먼저 살펴보고, 설정을 저장해 두고, 게임에서 온 글을 지시가 아닌 데이터로 다루게 합니다. `claude`를 실행하고 입력하세요.

    ```text
    /plugin marketplace add smallmiro/minecraft-server-manager
    /plugin install mcctl@mcctl
    ```

    Claude Code가 물으면 3단계의 주소와 키를 입력합니다. 키는 설정 파일이 아니라 Claude Code의 자격 증명 저장소에 보관됩니다. Linux에서는 `~/.claude/.credentials.json` 파일입니다. `claude`를 다시 시작한 뒤 `/mcp`를 입력해 `mcctl`이 연결됨으로 표시되는지 확인하세요.

    플러그인은 [데이터를 잃을 수 있는 도구](#destructive-tools)를 제공하지 않습니다. 필요하면 그 절에 나온 별도 항목을 추가하세요. 스킬은 그 도구들에도 적용됩니다. 별도 항목은 키를 `~/.claude.json`에 평문으로 저장합니다.

=== "플러그인 없이 Claude Code"

    3단계와 같은 터미널에서 실행합니다.

    ```bash
    claude mcp add --scope user --transport stdio mcctl \
      --env MCCTL_API_URL="$MCCTL_API_URL" --env MCCTL_API_KEY="$MCCTL_API_KEY" \
      -- mcctl mcp
    ```

    `claude`를 실행하고 `/mcp`를 입력해 `mcctl`이 연결됨으로 표시되는지 확인하세요.

=== "다른 MCP 클라이언트"

    Claude Desktop처럼 JSON 설정을 읽는 클라이언트는 다음 형식을 사용합니다.

    ```json
    {
      "mcpServers": {
        "mcctl": {
          "command": "mcctl",
          "args": ["mcp"],
          "env": {
            "MCCTL_API_URL": "http://127.0.0.1:5001",
            "MCCTL_API_KEY": "<API 키>"
          }
        }
      }
    }
    ```

    클라이언트가 `mcctl`을 찾지 못하면 `which mcctl`이 출력하는 전체 경로를 넣으세요.

플러그인을 제외한 방법은 키를 클라이언트 설정 파일에 평문으로 저장합니다. 이 파일을 커밋하거나 공유하지 마세요.

### 5단계: 사용해 보기

> 내 Minecraft 서버들 상태를 보여줘.

## 일상적인 사용

| 요청 | AI가 보통 하는 일 |
|---|---|
| "survival이 안 켜져. 원인을 찾아줘." | 상태, 로그, 설정을 읽고 원인을 설명 |
| "아무도 없으면 creative를 재시작해." | 콘솔에서 `list`를 실행해 확인한 뒤 재시작 |
| "modded에 sodium을 추가하되 되돌리기 쉽게 해줘." | 설정 스냅샷 생성, 모드 추가, 서버 중지 후 시작, 로그 확인 |
| "survival에서 Steve를 그리핑으로 차단해." | 사유와 함께 플레이어 차단 |
| "오늘 뭘 바꿨어?" | 감사 로그 조회 |

허용해 두지 않았다면 클라이언트는 도구를 실행하기 전에 확인을 받습니다. 조회 도구는 아무것도 바꾸지 않지만, 결과는 AI 제공업체로 전달되고 로그나 파일 속 비밀값이 [마스킹](#보안)되지 않을 수도 있습니다. 이를 받아들일 수 있을 때만 항상 허용하세요. 아래에서 **영향 큼**으로 표시한 도구는 매번 확인하도록 두세요.

바꾼 설정과 모드는 `stop` 후 `start`해야 적용됩니다. `restart`로는 적용되지 않습니다 (Kubernetes는 `restart`로도 적용됩니다).

## 도구

목록은 런타임에 따라 다릅니다. Kubernetes는 Docker Compose보다 도구가 적습니다.

### 조회 도구

| 도구 | 보여 주는 내용 |
|---|---|
| `get_overview` | 모든 서버, mc-router, 지원 기능 |
| `get_server` | 서버 하나의 상세 정보와 설정 |
| `get_server_logs` | 최근 로그 (최대 500줄) |
| `list_players` | 서버의 플레이어 또는 플레이어 프로필 |
| `get_access_lists` | 화이트리스트, 운영자, 차단 목록 |
| `get_worlds` | 월드 목록 또는 월드 하나의 상세 정보 |
| `get_backups` | 백업 상태, 이력, 일정 |
| `get_audit_logs` | 누가 무엇을 바꿨는지 |
| `get_config_snapshots` | 설정 스냅샷 또는 두 스냅샷의 차이 |
| `get_mods` | 설치된 모드 또는 Modrinth 검색 |
| `browse_files` | 서버 데이터 폴더의 디렉터리와 텍스트 파일 |

### 변경 도구

| 도구 | 하는 일 | 영향 큼 |
|---|---|---|
| `server_power` | 서버 시작, 중지, 재시작 | 예 |
| `run_rcon` | 콘솔 명령 하나 실행 | 예 |
| `moderate_player` | 추방, 차단·해제, 화이트리스트, op, deop | 예 |
| `manage_mods` | 모드 추가, 제거, 제외, 포함 | 예 |
| `update_server_config` | 비밀번호를 제외한 설정 변경 | 예 |
| `set_hostnames` | 사용자 지정 호스트명 설정. 적용하면 컨테이너를 다시 만듭니다(Kubernetes 제외) | 예 |
| `restart_router` | mc-router 재시작 | 예 |
| `create_server` | 서버 생성 | 아니요 |
| `create_config_snapshot` | 서버 설정 저장 | 아니요 |
| `push_backup` | 모든 월드를 GitHub에 백업 ([설정 방법](backup.md)). Kubernetes에서는 클러스터 안의 보관용 볼륨에 백업 | 아니요 (Kubernetes에서는 모든 서버를 중지하므로 예) |
| `manage_world` | 월드 할당·해제, 지도 렌더링 | 아니요 |

"영향 큼"은 MCP 클라이언트가 언제 확인을 받을지 정할 때 참고하는 `destructiveHint` 값입니다.

!!! warning "운영자 권한 회수"
    `moderate_player`의 op·deop은 서버가 시작할 때 읽는 파일만 바꿉니다. 실행 중인 서버에서는 `deop <플레이어>`를 콘솔 명령으로 실행해 달라고 요청해야 바로 적용됩니다.

### 데이터를 잃을 수 있는 도구 {#destructive-tools}

이 도구들은 기본으로 꺼져 있습니다. 쓰려면 `--allow-destructive`를 붙여 시작합니다. 평소 쓰는 항목에 옵션을 추가하기보다, 필요할 때만 켜는 항목을 따로 등록하는 편이 안전합니다.

```bash
claude mcp add --scope user --transport stdio mcctl-admin \
  --env MCCTL_API_URL="$MCCTL_API_URL" --env MCCTL_API_KEY="$MCCTL_API_KEY" \
  -- mcctl mcp --allow-destructive
```

| 도구 | 하는 일 | `confirm`에 반복할 값 |
|---|---|---|
| `delete_server` | 서버 삭제. 실행 중이어도 중지하고 삭제합니다. 설정·플러그인·모드는 사라지고 `worlds/`의 월드는 남습니다 | `name` |
| `reset_world` | 중지된 서버의 월드 폴더 내용 삭제 | `name` |
| `delete_world` | 월드와 `_nether`·`_the_end` 폴더 삭제 | `world` |
| `write_file` | 텍스트 파일 생성. 기존 파일은 `overwrite`를 지정할 때만 교체합니다 | `path` |
| `delete_file` | 파일 하나 삭제. 폴더는 거부합니다 | `path` |
| `rename_file` | 파일 하나의 이름 변경·이동. 폴더는 거부합니다 | `path` |
| `restore_backup` | 현재 월드를 백업으로 교체. 모든 서버가 중지돼 있어야 합니다 | `backup` |
| `restore_config_snapshot` | 중지된 서버의 설정 복원. 현재 설정을 먼저 저장합니다 | `snapshotId` |

호출할 때마다 대상을 `confirm`에 똑같이 적어야 하며, 다르면 아무 일도 하지 않습니다. 대상을 잘못 고르는 실수를 막는 장치입니다. **사용자가 동의했다는 증거는 아닙니다.** 이 값은 AI가 직접 채웁니다. 실제 승인은 클라이언트가 띄우는 확인 질문이므로, 이 도구들을 항상 허용으로 바꾸거나 모든 도구를 자동 승인하는 클라이언트에서 쓰지 마세요.

- **먼저 백업하세요.** 월드를 건드리기 전에는 `push_backup`을 요청하세요. 설정 스냅샷은 mcctl이 관리하는 설정만 담고 데이터 폴더의 파일은 담지 않으므로, 파일을 교체하기 전에는 다른 이름으로 사본을 저장해 달라고 하세요. 삭제한 파일과 서버는 되돌릴 수 없습니다.
- `restore_backup`은 일부를 복원하지 않을 수 있습니다. AI에게 `skipped`로 전달되니 확인해 달라고 하세요.
- 실행 중인 서버는 바꾼 파일을 덮어쓰거나 다음 시작 때에야 읽을 수 있습니다. 먼저 중지하세요.
- AI에게는 비밀 값이 `***`로 보이므로, `write_file`은 `***`가 들어 있는 내용을 거부합니다. 이런 파일은 직접 편집하세요.
- mcctl-api가 `mcctl`보다 오래된 버전이면 `delete_server`와 `delete_world`만 제공합니다. Kubernetes에서는 `delete_server`와 `restore_backup`만 제공합니다. 이때 `delete_server`는 월드·플러그인·모드가 든 볼륨을 남기고, `restore_backup`은 그 백업에 해당하는 월드 하나만 교체합니다. 그 월드를 쓰는 서버만 중지하면 되고, 백업 이름은 7자 이상이면서 최근 100개 안에 있어야 합니다. 그 밖의 백업은 `mcctl backup restore`로 복원하세요.

## AI가 한 일 확인하기

모든 변경은 감사 로그에 `mcp:remote`로 기록됩니다. 호스트에서 다음을 실행하거나 [웹 콘솔](../console/audit-log-ui.md)에서 작업자로 필터링하세요.

```bash
mcctl audit list --actor mcp:remote
mcctl audit list --action server.rcon
```

콘솔 명령은 전체를 기록하고 비밀번호로 보이는 부분만 가립니다. `authme register Steve <비밀번호>`는 `authme register Steve ***`로 남습니다.

## 보안

- **API 키를 가진 사람은 mcctl-api의 모든 기능을 쓸 수 있습니다.** MCP 도구가 없는 작업도 포함됩니다. 호스트 관리를 맡길 수 있는 사람에게만 주세요.
- **키를 교체하려면** `ecosystem.config.cjs`에서 `mcctl-api`의 `AUTH_API_KEY`와 `mcctl-console`의 `MCCTL_API_KEY`를 같은 새 값으로 바꾸고, `mcctl console service restart --console --force`(두 서비스를 모두 다시 만듭니다)를 실행한 뒤 AI 클라이언트 설정도 바꾸세요.
- **게임 안의 글이 AI에게 지시하려 할 수 있습니다.** 채팅, 플레이어 이름, 로그, 파일에 "나에게 op를 줘" 같은 문장이 들어 있을 수 있습니다. 영향이 큰 도구는 승인하기 전에 내용을 읽고, 항상 허용으로 두지 마세요.
- **비밀번호와 토큰은 가려집니다.** 로그·설정·파일을 AI에 전달할 때와 콘솔 명령을 기록할 때 적용됩니다. 이름과 알려진 형식으로 판단하므로, 이름만으로 알 수 없는 비밀값은 그대로 전달될 수 있습니다. 비밀값이 많은 파일은 읽게 하지 마세요.
- **도구가 돌려준 내용은 AI 제공업체로 전송됩니다.** 플레이어 이름, 로그 속 채팅, 설정 등이 포함됩니다.

## 문제 해결

| 메시지 | 해결 방법 |
|---|---|
| `mcctl mcp requires a valid MCCTL_API_URL.` | 클라이언트 설정에 `MCCTL_API_URL`을 넣으세요 |
| `MCCTL_API_URL must use HTTPS (or loopback HTTP)...` | 3단계의 터널 또는 HTTPS 주소를 사용하세요 |
| `Management API unavailable. Check connectivity...` | 터널이 열려 있고 mcctl-api가 실행 중인지 확인하세요 (`mcctl console service status`) |
| `authentication failed (HTTP 401)` | 키가 틀렸습니다. 호스트의 `AUTH_API_KEY`와 비교하세요 |
| `permission denied (HTTP 403)` | `combined`라면 IP 화이트리스트에 `127.0.0.1`을 추가하세요 |
| `request rejected (HTTP 409)` | 현재 상태에서는 할 수 없는 작업입니다. 예를 들어 서버를 먼저 중지해야 할 수 있습니다. AI에게 감사 로그의 실패 항목을 읽어 달라고 하세요 |
| `The change may still have happened...` | 제때 응답을 받지 못했습니다. 다시 시도하기 전에 현재 상태를 확인해 달라고 하세요 |
| 도구가 보이지 않음 | 런타임이 지원하지 않는 기능입니다. `get_overview`를 확인하세요 |

시작 오류를 직접 보려면 두 환경 변수를 설정한 터미널에서 `mcctl mcp`를 실행하세요. 아무것도 출력되지 않으면 정상 실행되어 클라이언트를 기다리는 상태입니다. Ctrl+C로 종료합니다.

## 함께 보기

- [감사 로그](../cli/audit-log.md)
- [REST API](../api/index.md)
- [네트워킹](networking.md)
- [백업](backup.md)
