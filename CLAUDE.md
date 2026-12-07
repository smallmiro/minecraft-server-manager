# CLAUDE.md

@AGENTS.md

## Claude Code

`AGENTS.md` above holds the rules shared with every coding agent. This section covers only the Claude Code setup.

- Agents are in `.claude/agents/`. Skills are in `.claude/skills/` and run as `/name`: `/plan-work` plans before work starts (inside `/work`, only at T4) and `/work` executes.

## Multi-Agent Collaboration

Specialized agents own each module. 메인 세션이 orchestrator 프로토콜로 작업을 접수하고 담당 에이전트에게 위임한다. 3개 이상 모듈에 걸친 작업은 `orchestrator-agent`에 조율을 맡길 수 있다.

| Agent | Module |
|-------|--------|
| 🎯 **Orchestrator** | Coordinates work across three or more modules |
| 🔧 **Core** | `platform/services/shared/`, `platform/services/mod-source-*/` |
| 💻 **CLI** | `platform/services/cli/` |
| 🖥️ **Backend** | `platform/services/mcctl-api/` |
| 🎨 **Frontend** | `platform/services/mcctl-console/` |
| 🐳 **DevOps** | `platform/` outside services, `e2e/`, `.github/workflows/`, `.claude/hooks/` |
| 📝 **Technical Writer** | `docs/`, `README*`, `CHANGELOG.md` |
| 🚀 **Release Manager** | Version tagging, CHANGELOG, deployment |

### Intake Workflow

```
❌ WRONG: 사용자 요청 → 바로 코드 수정
✅ RIGHT: 사용자 요청 → 분석 → `/plan-work` 계획 → 담당 에이전트 위임 → 결과 종합
```

메인 세션의 역할:

1. **작업 접수**: 요청을 분석하여 관련 모듈 식별
2. **에이전트 위임**: 담당 에이전트에게 분석/구현 작업 할당 (경로 매핑·난이도 등급은 `.claude/skills/work/SKILL.md`)
3. **의존성 관리**: 작업 순서와 의존성 추적
4. **병렬 실행**: 독립적인 작업을 worktree로 병렬 처리
5. **동기화 조율**: 에이전트 간 핸드오프와 통합 관리

See [docs/development/agent-collaboration.md](docs/development/agent-collaboration.md) for the collaboration guide and [docs/orchestrator-workflow.md](docs/orchestrator-workflow.md) for the step-by-step workflow.

### Model Assignment

모델은 버전 없는 별칭(`opus`, `sonnet`)만 쓴다. 새 모델이 나와도 파일을 고치지 않기 위해서다.

| 모델 | 대상 | 이유 |
|------|------|------|
| `opus` | orchestrator-agent, `/plan-work`, `/build-kb` | 작업 분해, 대규모 코드 분석 |
| `sonnet` | core/backend/cli/frontend/devops-agent, release-manager, technical-writer, `/work`, `/sync-docs`, `/write-docs`, `/update-docs`, `/deploy-website` | 범위가 정해진 구현, 절차형 작업, 문서 작성 |

`/work`는 도메인 타입 변경, 미확정 원인, 보안, 데이터 손실 위험이 있는 작업(T2)에서 호출별로 `opus`를 지정한다.
