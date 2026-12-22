# 문제 해결

mcctl과 Minecraft Docker Server 플랫폼 사용 시 발생하는 일반적인 문제와 해결 방법을 다룹니다.

## Windows {#windows}

재부팅, 필수 프로그램, 포트, tailnet 문제는 [Windows 터미널 설치 실패 복구](../getting-started/windows.md#recovery)를 먼저 확인하세요.

로그인 시 시작에 실패하면 `%LOCALAPPDATA%\mcctl\installer\boot.log`를 열고 가이드의 수동 시작 절차를 시도하세요. WSL의 콘솔이나 Minecraft 서버를 확인하려면 아래 명령의 배포판과 서버 이름을 실제 값으로 바꿔 실행하세요.

```powershell
wsl.exe -d minecraft-os -- mcctl console service status
wsl.exe -d minecraft-os -- mcctl logs survival -n 100
```

로그 일부를 공유할 때 개인정보를 지우세요. 설치 자격 증명과 월드 백업은 안전하게 보관하세요.

## 빠른 진단

특정 문제를 살펴보기 전에 다음 명령어로 정보를 수집하세요:

```bash
# 전체 상태 확인
mcctl status --detail

# mc-router 상태 확인
mcctl status router

# 특정 서버 로그 확인
mcctl logs <server-name> -n 100

# RCON 연결 테스트
mcctl console <server-name>
```

---

## 일반적인 문제

### 서버가 시작되지 않음

**증상:** 서버 컨테이너가 즉시 종료되거나 시작에 실패합니다.

**진단:**

```bash
mcctl logs <server-name> -n 100
```

**일반적인 원인:**

| 원인 | 로그 메시지 | 해결책 |
|------|-------------|--------|
| 잘못된 Java 버전 | `UnsupportedClassVersionError` | 이미지 태그 변경 (`java8`, `java17`, `java21`, `java25`), 아래 참조 |
| 메모리 부족 | `OutOfMemoryError` | config.env에서 `MEMORY` 증가 |
| EULA 미동의 | `EULA must be accepted` | mcctl은 서버마다 `docker-compose.yml`에 `EULA: "TRUE"`를 설정합니다. 파일을 손으로 고쳤다면 이 줄을 되살리세요 |
| 포트 충돌 | `Address already in use` | 해당 포트를 사용하는 다른 서비스 확인 |
| 월드 손상 | `java.io.IOException` | 백업에서 복원 |

**Java 버전 가이드:**

| Minecraft 버전 | 필요한 Java |
|----------------|-------------|
| 26.x와 `LATEST` | Java 25 |
| 1.20.5–1.21.x | Java 21 |
| 1.17–1.20.4 | Java 17 |
| 1.16.5 이하 | Java 8 |

태그를 바꾸려면 `servers/<name>/docker-compose.yml`의 `image`를 고치고(mcctl이 이 변경을 `server.yaml`에 반영합니다) 서버를 중지했다가 시작합니다. `mcctl update`는 고정한 태그, 즉 릴리스 버전으로 시작하는 태그(예: `2026.10.0-java21`)나 다이제스트는 유지합니다.

### 서버에 연결할 수 없음

**증상:** Minecraft 클라이언트에서 "서버에 연결할 수 없습니다" 또는 "연결이 거부되었습니다" 표시.

**진단:**

```bash
# mc-router 실행 확인
mcctl status router

# 서버 실행 확인
mcctl status <server-name>

# RCON 연결 테스트
mcctl console <server-name>
```

**일반적인 원인:**

| 원인 | 해결책 |
|------|--------|
| mc-router 미실행 | `mcctl router start` |
| 서버 미실행 | `mcctl start <server-name>` |
| 잘못된 호스트네임 | 올바른 형식 사용: `<server>.<ip>.nip.io:25565` |
| 방화벽 차단 | 포트 25565 개방 |
| DNS 해석 실패 | nip.io 확인(`nslookup <server>.<ip>.nip.io`) 또는 LAN에서 `<server>.local` 사용. IP만으로는 mc-router가 라우팅하지 않음 |

### 느린 성능

**증상:** 서버 렉, 높은 TPS, 느린 청크 로딩.

**진단:**

```bash
mcctl status <server-name> --detail
```

**해결책:**

```bash
# Aikar의 JVM 플래그 활성화
mcctl config <server-name> USE_AIKAR_FLAGS true

# 시야 거리 줄이기
mcctl config <server-name> VIEW_DISTANCE 8

# 시뮬레이션 거리 줄이기
mcctl config <server-name> SIMULATION_DISTANCE 6

# 서버 재시작
mcctl stop <server-name> && mcctl start <server-name>
```

### `save-all flush` 중 워치독이 서버를 종료할 때 {#flush-watchdog}

서버 실행 중 Git 백업에서 `flush_failed`가 발생하거나 저장 도중 워치독이 서버를 종료하면 예약 백업을 일시 중지하세요. 워치독은 켜 두세요. `save-all`의 성공만으로는 실행 중인 월드를 안전하게 복사할 수 있는지 알 수 없습니다.

[#970](https://github.com/smallmiro/minecraft-server-manager/issues/970)에서 바닐라 26.4와 26.3 테스트 서버가 `ChunkMap.saveAllChunks`에서 대기하다 60초 뒤 워치독에 의해 종료됐습니다. 플레이어가 접속하지 않은 월드에서도 발생했습니다. 디스크 여유 공간과 쓰기 지연, 동시에 디스크를 사용하는 작업을 확인하세요. 실험으로 원인을 하나로 특정하지는 못했습니다.

1. 플레이어나 자동화 작업이 서버를 시작하지 않도록 하세요. `save-on`이 실패했지만 서버가 응답한다면 `mcctl exec <server-name> save-on`을 실행하고 자동 저장이 켜졌는지 확인하세요.
2. 자동 시작을 막기 위해 라우터를 중지한 뒤 **모든 서버**를 중지하세요. Git 백업은 플랫폼 전체의 월드를 복사합니다.

    ```bash
    mcctl router stop
    mcctl stop --all
    mcctl status
    ```

3. 실행 중이거나 재시작 중인 서버가 없는지 확인하세요. 비정상 종료됐다면 서버가 멈춘 상태에서 월드와 로그, 충돌 보고서를 별도로 복사해 두세요. 격리된 환경에서 복사본을 검증한 뒤 복구에 사용하세요. 정상으로 확인된 마지막 백업은 보관하세요.
4. [Git 백업 설정](../advanced/backup.md)을 마쳤다면 모든 서버를 중지한 상태에서 `mcctl backup push -m "Stopped servers"`를 실행하세요. 실행 결과와 원격 저장소의 내용을 확인하세요. 준비가 되면 `mcctl router start`로 라우터를 다시 시작하세요.

실행 중인 서버를 백업하려면 mcctl이 `save-off`와 `save-all flush`의 영어 응답을 인식할 수 있어야 합니다. RCON이 정상 종료돼도 응답이 비어 있거나 일부만 도착하거나 문구가 바뀌면 완료 여부를 확인할 수 없습니다. 이때는 위 절차에 따라 서버를 중지하고 백업하세요.

### 월드 손상

**증상:** 누락된 청크, 손상된 블록, 로드 시 서버 충돌.

**진단:**

```bash
# 각 월드를 사용하는 서버 확인
mcctl world list

# 서버 로그에서 오류 확인
mcctl logs <server-name> | grep -i error
```

**해결책:**

1. **백업에서 복원:**
   ```bash
   mcctl backup restore
   ```

2. **월드 할당 확인:**
   ```bash
   # 월드가 여러 서버에 할당되지 않았는지 확인
   mcctl world list

   # 월드를 다른 서버로 옮기기 (두 서버 모두 중지)
   mcctl world release <world-name>
   mcctl world assign <world-name> <server-name>
   ```

### 월드 할당이 거부됨

**증상:** `mcctl world assign`, `mcctl world release`, `mcctl world new --server`, `mcctl create --world`, `mcctl config <server> LEVEL <world>`, `mcctl world delete`, 또는 같은 동작의 웹 콘솔·API 요청이 거부됩니다(API: `409 Conflict`).

**원인:** 월드는 `servers/<name>/config.env`의 `LEVEL`로 서버에 할당되며(잠금 파일은 없습니다), 한 월드는 한 서버만 사용할 수 있습니다. 다음 경우에 요청이 거부됩니다:

- 다른 서버가 이미 그 월드를 사용 중이거나(월드와 `<world>_nether` / `<world>_the_end` 폴더는 하나의 월드로 봅니다), 삭제하려는 월드를 서버가 사용 중인 경우(`--force`로도 우회할 수 없음)
- 서버가 running, paused, restarting, created 상태인 경우(서버를 대신 중지하지 않습니다)
- 서버가 월드를 `servers/<name>/data` 안에 두는 경우: `mcctl migrate worlds`로 월드를 `worlds/`로 옮기기 전까지 다른 월드를 할당받을 수 없고, 그 월드를 해제할 수도 없습니다
- 어떤 서버의 `config.env`를 읽을 수 없거나 `LEVEL`을 안전하게 해석할 수 없는 경우(경로 구분자, `.`/`..`, 따옴표, 제어 문자, 작은따옴표 밖의 `${VAR}`, 지원하지 않는 `--universe` 위치). 고칠 때까지 모든 할당 변경과 월드 삭제·초기화가 거부됩니다

**진단:**

```bash
# 월드별 "assigned: <servers>"와, 중복 및 읽을 수 없는 설정에 대한 경고 표시
mcctl world list

# 각 서버가 쓰는 월드 확인
grep -E '^(LEVEL|WORLD_NAME)=' servers/*/config.env
```

**해결:**

1. 서버를 중지합니다(`mcctl stop <server-name>`).
2. 다른 서버가 쓰는 월드를 비우려면, 그 서버를 중지한 뒤 `mcctl world release <world-name>`을 실행합니다. 그 서버는 자신의 기본 월드 `<server>`로 돌아갑니다.
3. `config.env`를 읽을 수 없다고 보고되면 `LEVEL` 줄을 `LEVEL=<name>` 형태로 고친 뒤 명령을 다시 실행합니다.
4. 서버가 월드를 `servers/<name>/data` 안에 둔다는 오류가 나오면 서버를 중지하고 먼저 `mcctl migrate worlds --server <server-name>`을 실행합니다.
5. `created` 상태의 서버(예: `mcctl update`가 다시 만든 서버)는 `mcctl stop`으로 중지되지 않습니다. 한 번 시작한 뒤 중지하세요: `mcctl start <server-name> && mcctl stop <server-name>`.

!!! note "이전 설치의 중복 할당"
    이전 버전에서는 두 서버가 같은 월드를 쓸 수 있었습니다. 이런 경우는 고치지 않고 알려 줍니다. `mcctl world list`가 경고와 함께 `assigned: a, b`로 표시하고, `GET /api/worlds`는 `assignmentWarnings`에 담아 반환하며, 웹 콘솔은 경고 알림을 보여 줍니다. 한 서버만 남기고 나머지 서버에는 다른 월드를 할당하세요.

!!! tip "남아 있는 `worlds/.locks`"
    `mcctl`은 더 이상 `worlds/.locks`를 읽거나 쓰거나 만들지 않습니다. 기존 디렉토리는 무해하며 `rm -rf worlds/.locks`로 지워도 안전합니다.

### 모드/플러그인이 로드되지 않음

**증상:** 서버가 시작되지만 모드나 플러그인이 나타나지 않습니다.

**진단:**

```bash
mcctl logs <server-name> | grep -i "mod\|plugin"
```

**일반적인 원인:**

| 원인 | 해결책 |
|------|--------|
| 잘못된 서버 타입 | 모드는 FORGE/FABRIC, 플러그인은 PAPER 사용 |
| 버전 불일치 | 모드 버전을 Minecraft 버전과 일치 |
| 누락된 의존성 | 필요한 의존성 모드 설치 |
| 파일 권한 | shared/ 디렉토리의 파일 소유권 확인 |

### sudo 비밀번호가 /etc/avahi/hosts에 기록됨 (2.32.0 이전)

**해당 대상:** 2.32.0 이전 mcctl로 서버를 만들면서 `MCCTL_SUDO_PASSWORD`, `--sudo-password`, 또는 웹 콘솔의 sudo 비밀번호 입력란으로 sudo 비밀번호를 넘긴 경우.

그 시점에 sudo가 비밀번호를 물을 필요가 없었다면(직전 `sudo` 인증이 캐시돼 있었거나 sudoers에 `NOPASSWD`가 설정된 경우) 비밀번호 줄이 평문으로 `/etc/avahi/hosts`에 추가됐습니다. 이 파일은 호스트의 모든 사용자가 읽을 수 있습니다. 2.32.0에서 수정됐지만 이미 기록된 파일은 자동으로 고치지 않습니다.

**점검:** 주석, 빈 줄, `<IPv4> <name>.local` 한 개짜리 항목이 아닌 줄을 출력합니다.

```bash
grep -nvE '^[[:space:]]*(#|$)|^[0-9.]+[[:space:]]+[^[:space:]]+\.local[[:space:]]*$' /etc/avahi/hosts
```

아무것도 출력되지 않으면 정상입니다. 출력된 각 줄 앞에는 줄 번호가 붙습니다. 비밀번호인 줄, 또는 `192.168.1.10,100.64.0.5 myserver.local`처럼 IP가 여러 개인 항목은 고쳐야 합니다.

**조치:**

1. 문제 줄을 줄 번호로 삭제하고(`<N>`을 바꿔 입력) avahi를 재시작합니다.

    ```bash
    sudo sed -i '<N>d' /etc/avahi/hosts
    sudo systemctl restart avahi-daemon
    ```

2. 비밀번호 줄이 있었다면 `passwd`로 해당 계정의 비밀번호를 바꿉니다.
3. IP가 여러 개인 항목은 `.env`의 `HOST_IP`를 IPv4 주소 하나로 설정하고(여러 IP는 `HOST_IPS` 사용) 항목을 다시 추가합니다: `echo '192.168.1.10 myserver.local' | sudo tee -a /etc/avahi/hosts`.

### mc-router가 Docker 소켓을 읽지 못함

**증상:** `mcctl logs router`에 `/var/run/docker.sock`에 대한 `permission denied`가 보이고, 어떤 서버도 라우팅되거나 접속 시 시작되지 않습니다.

**원인:** mc-router 1.46+는 non-root 사용자로 실행되며 `docker-compose.yml`의 `group_add: ["${DOCKER_GID:-999}"]`로 소켓을 읽습니다. `.env`의 `DOCKER_GID`가 소켓의 그룹과 같아야 합니다.

**조치:**

```bash
stat -c %g /var/run/docker.sock                  # 소켓 그룹 ID (Linux)
grep '^DOCKER_GID=' ~/minecraft-servers/.env     # 같아야 함
mcctl upgrade                                    # 소켓에서 DOCKER_GID를 읽어 설정하고 router 서비스를 고침
mcctl router start                               # 새 그룹으로 mc-router를 다시 만듦
```

### 예전 `mcctl migrate worlds` 뒤 서버가 빈 월드로 시작함

**증상:** 월드가 있던 서버가 새 빈 월드로 시작하거나, `mcctl status` / `mcctl world list`가 해당 서버에 `needs migration`을 표시합니다.

**원인:** 예전 `mcctl migrate worlds`가 월드를 옮기지 않고(또는 일부만 옮기고) 서버의 `LEVEL`과 `EXTRA_ARGS`만 설정했습니다. 그러면 서버가 `worlds/<LEVEL>`에 새 월드를 만듭니다. 원래 월드는 `servers/<name>/data/<LEVEL>`에 그대로 있습니다.

**진단:**

```bash
mcctl status                       # "needs migration"인 서버 목록
ls worlds/ servers/<name>/data     # 원래 월드 옆에 worlds/<LEVEL>이 있는지 확인
```

**해결:** 서버를 중지하고, `worlds/<LEVEL>`(및 `_nether`, `_the_end`)이 있으면 비어 있는 그 폴더를 옆으로 치운 뒤 `mcctl migrate worlds --server <name>`을 실행하고 서버를 시작합니다. 전체 절차는 [예전 `mcctl migrate worlds`를 실행한 설치 복구](../cli/commands.md#recovering-after-an-earlier-mcctl-migrate-worlds)에 있습니다. 원래 월드가 로드되는 것을 확인하기 전에는 치워 둔 폴더를 삭제하지 마십시오.

**영향 버전:** 이 수정이 들어간 버전 이전에 `mcctl migrate worlds`를 실행한 설치([changelog](https://github.com/smallmiro/minecraft-server-manager/blob/main/CHANGELOG.md)의 `[Unreleased]` 참조).

### Node.js를 바꾼 뒤 웹 콘솔이 500을 반환함

**증상:** 콘솔 페이지가 HTTP 500을 반환하고, `pm2 logs mcctl-console`에 `NODE_MODULE_VERSION` 또는 `ERR_DLOPEN_FAILED`가 보입니다.

**원인:** 네이티브 모듈 `better-sqlite3`가 PM2 데몬이 실행하는 것과 다른 Node.js 버전으로 빌드되었습니다.

**조치:** `mcctl console service status`가 절차를 출력합니다. mcctl을 설치할 때 쓴 Node.js 버전으로 전환(예: `nvm use 22`)한 뒤 `mcctl console service restart --console --force`를 실행합니다. 재부팅 후에도 서비스가 복구되어야 하면 `mcctl console service enable`을 다시 실행합니다. [업그레이드 런북 4단계](../advanced/upgrade-runbook.ko.md#4-api--console-재시작-필요-시)도 참조하세요.

### `mcctl console`이 접속하지 못함

**증상:** `mcctl console <server-name>`(또는 `mcctl rcon <server-name>`)이 `Failed to connect to RCON`을 출력합니다.

**원인:** `mcctl console`은 Docker 네트워크의 컨테이너 IP 주소로 TCP 접속합니다. 서버가 완전히 시작되어 있어야 하고, 호스트가 그 IP에 접근할 수 있어야 합니다. macOS의 Docker Desktop은 이 IP를 노출하지 않을 수 있습니다.

**조치:** `mcctl logs <server-name>`에 `Done`이 보일 때까지 기다리거나, 컨테이너 안에서 `rcon-cli`를 실행하는 `mcctl exec <server-name> <command>`를 사용하세요.

---

## 도움 받기

여기서 문제를 찾을 수 없다면:

1. **서버 로그 확인:** `mcctl logs <server-name> -n 200`
2. **Docker 로그 확인:** `docker logs mc-<server-name>`
3. **AI 어시스턴트에게 질문:** [AI 어시스턴트](https://notebooklm.google.com/notebook/e91b656e-0d95-45b4-a961-fb1610b13962)
4. **GitHub 이슈 등록:** [GitHub Issues](https://github.com/smallmiro/minecraft-server-manager/issues)

문제 보고 시 다음 정보를 포함해 주세요:

- mcctl 버전 (`mcctl --version`)
- Docker 버전 (`docker --version`)
- 운영 체제
- 관련 로그 출력
- 재현 단계
