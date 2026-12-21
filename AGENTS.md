# AGENTS.md - Docker Minecraft Server Project Guide

This file is the project guide for every coding agent working in this repository. Start Claude Code or Codex from the repository root to load the project instructions.

This project is a DevOps project for building and operating multiple Minecraft Java Edition servers using the `itzg/minecraft-server` Docker image with `itzg/mc-router` for connection routing and auto-scaling.

## Project Structure

pnpm monorepo. 패키지는 `platform/services/` 아래에 있고, 상세 구조는 파일시스템 탐색 또는 `docs/documentforllmagent.md` 참조.

- `platform/services/cli/templates/` is the single source of the templates for `mcctl init`. `platform/docker-compose.yml`, `platform/servers/_template`, and similar paths are symlinks to it.
- The CLI's `prepack` runs `sync-docker`, which copies `docker/bluemap` into the package. `platform/scripts/` was removed in v3.0.0; the only script left is the release helper `scripts/upgrade-v3.sh`.
- Server containers are managed only through `IContainerRuntimePort` (`DockerComposeRuntimeAdapter`). A runtime that cannot be asked throws `RuntimeUnavailableError` (fail-closed, mcctl-api answers 503), and servers are found by the `io.mcctl.*` labels. mcctl-api builds its dependencies in `plugins/container.ts` (`fastify.container`); tests pass fakes with `buildApp({ container })`. See [docs/development/cli-architecture.md](docs/development/cli-architecture.md).
- mcctl-api (:5001) and mcctl-console (:5000) run natively under PM2. Minecraft servers and mc-router (:25565) run in Docker.

## System Requirements

- **Runtime**: Node.js >= 18, Docker Engine >= 24, Docker Compose >= 2.20 (`include` required), PM2 >= 6. Native hosts run Linux or macOS. Windows 11 uses the [WSL 2 installer preview](docs/getting-started/windows.md).
- **Development**: pnpm >= 8, TypeScript >= 5.3.
- `mcctl console init` requires PM2 on `PATH` and stops otherwise (`shared/src/prerequisite/PrerequisiteChecker.ts`). The `pm2` dependency bundled with `mcctl` is used only by `mcctl console service` (`cli/src/infrastructure/pm2-cli.ts`).
- `better-sqlite3` is a native module, so a build toolchain (gcc, make, python) may be required.

## Development Philosophy

### Development Practices

> 아래 방식은 모든 코드 기여에 적용한다. TDD는 회귀를 막고, Tidy First는 리뷰와 롤백 단위를 깨끗하게 유지하기 위해서다.

| Practice | Enforcement |
|----------|-------------|
| **TDD** | Every new feature or bug fix follows Red → Green → Refactor. Tests come BEFORE implementation |
| **Tidy First** | Structural and behavioral changes go in separate commits |
| **DDD** | Use domain entities, value objects, aggregates |
| **Clean Architecture** | Dependency inversion, use cases, ports/adapters. Business logic stays independent of frameworks |
| **Hexagonal Architecture** | All external dependencies sit behind interfaces |

#### Architecture Enforcement

- The domain layer has NO external dependencies.
- Use cases orchestrate domain logic.
- All I/O operations go through adapters.
- Dependencies are injected for testability.

### CLI-First, Web-Ready

All features are implemented via CLI first, with the Web Management UI following. See [docs/development/cli-architecture.md](docs/development/cli-architecture.md) for the CLI's Hexagonal Architecture.

### Git-Flow Workflow

This project follows **Git-Flow** branching strategy with **Semantic Versioning**.

| Branch Type | Pattern | Example |
|-------------|---------|---------|
| Feature | `feature/<issue>-<desc>` | `feature/12-add-backup` |
| Bugfix | `bugfix/<issue>-<desc>` | `bugfix/15-fix-lock` |
| Release | `release/<version>` | `release/1.0.0` |

#### Commit Message Format

```
<type>: <description> (#<issue-number>)

<body>

Co-Authored-By: <the AI agent that wrote the change>
```

Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`

**PRs without tests will be rejected** unless they are documentation-only changes or configuration changes with no code logic.

#### Tidy First

**Never mix structural and behavioral changes in the same commit.**

```bash
# Good: Two separate commits
git commit -m "refactor: extract validate_world function"
git commit -m "feat: add world existence check (#7)"

# Bad: Mixed in one commit - AVOID
git commit -m "feat: add validation with new helper function"
```

#### Task Checkpoint (task.md)

Use `task.md` (gitignored) for local work-in-progress tracking.

See [docs/development/git-workflow.md](docs/development/git-workflow.md) for complete details.

#### Issue-Driven Development Workflow

> 이 워크플로우는 모든 개발 작업(버그 수정, 새 기능, 개선, 리팩토링)은 이 프로세스를 따릅니다. **develop 브랜치에서 직접 코드를 수정하는 것은 금지됩니다.**

```
❌ WRONG: 문제 발견 → 바로 코드 수정 → 커밋
✅ RIGHT: 문제 발견 → 분석 → GitHub Issue 생성 → 사용자 승인 → 브랜치에서 작업
```

**Phase 1: 분석 (Analysis)** - 코드 수정 금지

1. 문제/요청을 접수하고 관련 모듈을 파악합니다
2. 버그: 근본 원인(Root Cause)과 해결 방안을 도출합니다
3. 기능 요청: 요구사항 분석, 영향 범위, 구현 방안을 도출합니다
4. **이 단계에서 코드 수정은 절대 금지합니다**

**Phase 2: 이슈 생성 (Issue Creation)**

1. 분석 결과를 바탕으로 GitHub Issue를 생성합니다
2. 이슈에 반드시 포함할 내용:
   - **Summary**: 문제/기능 요약
   - **Root Cause** (버그) 또는 **Requirements** (기능): 분석 결과
   - **Solution / Implementation Plan**: 해결 방안 또는 구현 계획
   - **Files to Modify**: 수정 대상 파일 목록
   - **Branch Strategy**: Git-Flow 브랜치 전략 (아래 표 참조)
   - **Acceptance Criteria**: 완료 조건
3. 브랜치 전략 결정 기준:

| 유형 | 브랜치 | 기준 |
|------|--------|------|
| **hotfix** | `hotfix/<version>` | 운영 환경 장애, 긴급 버그, 데이터 손실 위험 |
| **bugfix** | `bugfix/<issue>-<desc>` | 일반 버그, 비긴급 수정 |
| **feature** | `feature/<issue>-<desc>` | 새 기능, 개선, 리팩토링 |

**Phase 3: 승인 및 실행 (Approval & Execution)**

1. 사용자에게 생성된 이슈를 공유하고 작업 진행 여부를 확인합니다
2. 승인되면 최신 `develop`에서 이슈의 Branch Strategy에 따라 브랜치를 만들고 구현, 검증, PR, 리뷰를 진행합니다.
3. 사용자가 승인한 범위에 머지가 포함된 경우에만 PR을 머지합니다. 도구별 계획·실행 방법은 [Git Workflow](docs/development/git-workflow.md#coding-agent-workflows)를 참고합니다.

**예외 사항**:
- 오타 수정, 주석 수정 등 1줄 이내의 사소한 변경은 이 워크플로우를 생략할 수 있습니다
- 사용자가 명시적으로 "바로 수정해주세요"라고 요청해도 이슈 생성을 먼저 권고합니다

## Coding Agent Workflows

### Claude Code

- Project subagents are in `.claude/agents/` and skills are in `.claude/skills/`. Invoke a skill with `/name`.
- Use `/plan-work --issue <N>` for a read-only plan or `/work --issue <N> --dry-run` for an execution preview. Running `/work --issue <N>` for an issue already shared with the user authorizes work through merge. Use `--contributor` for a reviewed PR from a fork.
- The `/work` skill registers a Stop hook through its frontmatter. The hook checks state for the current session. Use `/hooks` to inspect its registration.
- Use the `code-review` plugin for review and `frontend-design` for UI design when available. The main session can handle either task using the repository guidelines.
- The main session identifies affected modules and assigns work using the [work skill's routing table](.claude/skills/work/SKILL.md#agent-routing). Use `orchestrator-agent` to coordinate work across three or more modules. Assign disjoint files and a separate worktree to each agent making concurrent edits.
- Agent definitions use Claude model aliases `sonnet` and `opus`. Follow the routing table when a T2 task calls for `opus` with high effort.

See the [Claude Code collaboration guide](docs/development/agent-collaboration.md) and [orchestrator workflow](docs/orchestrator-workflow.md) for roles, skill options, and completion checks.

### Codex

- Project subagents are in `.codex/agents/` and skills are in `.agents/skills/`. Invoke a skill with `$name`.
- Use `$plan-work --issue <N>` for a read-only plan or `$work --issue <N> --dry-run` for an execution preview. Use `$work --issue <N>` to implement an approved issue through review and PR. Add `--merge` to authorize work through merge.

See [Coding Agent Workflows](docs/development/git-workflow.md#coding-agent-workflows) for invocation examples for both clients.

## Documentation Reference

| Topic | Document |
|-------|----------|
| CLI Commands | [docs/cli/commands.md](docs/cli/commands.md) |
| Getting Started | [docs/getting-started/quickstart.md](docs/getting-started/quickstart.md) |
| CLI Architecture | [docs/development/cli-architecture.md](docs/development/cli-architecture.md) |
| Git Workflow | [docs/development/git-workflow.md](docs/development/git-workflow.md) |
| itzg Reference | [docs/itzg-reference/](docs/itzg-reference/) |
| Troubleshooting | [docs/troubleshooting/index.md](docs/troubleshooting/index.md) |
