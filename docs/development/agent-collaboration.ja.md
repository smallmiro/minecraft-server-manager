# エージェント連携

このページでは、`.claude/` にある Claude Code のサブエージェントとスキル (スラッシュコマンド) がこのリポジトリでどのように連携するかを説明します。誰が何を担当するか、作業をどのように計画するか、`/work` がどのように作業を振り分けるか、完了をどのように強制するかを扱います。Codex については [コーディングエージェントのワークフロー](git-workflow.md#coding-agent-workflows) を参照してください。

!!! note "信頼できる情報源"
    ここで説明する動作は、`.claude/agents/`、`.claude/skills/`、`.claude/hooks/` 内のファイルと、リポジトリルートの `AGENTS.md` および `DEVELOPMENT.md` によって定義されています。このページとそれらのファイルの内容が食い違う場合は、ファイルの内容が優先されます。

## 概要と原則

- **Issue 駆動。** すべての変更は GitHub Issue から始まります。1 つの Issue = 1 つのブランチ = 1 つの PR です。[Git ワークフロー](git-workflow.md) を参照してください。
- **計画してから実行。** `/plan-work` は計画を作成するだけで、コードは変更しません。実行は `/work` が行います。
- **専門エージェントがモジュールを担当。** 各エージェントは一連のパスを担当します。メインセッションがリクエストを受け取り、担当エージェントに作業を振り分けます。
- **メッセージバスはありません。** エージェント同士がランタイムプロトコルでメッセージをやり取りすることはありません。作業は `Agent` ツール呼び出しで引き渡されます。プロンプトを渡し、エージェントの最終報告を受け取ります。
- **進捗は Git と GitHub で管理。** ローカルの進捗は `task.md` (gitignore 対象) に記録されます。完了した項目は Issue のチェックボックスで追跡します。

## エージェント

すべてのエージェント定義は `.claude/agents/` にあります。各エージェントは `tools` の許可リストと `effort` レベルを宣言します。`orchestrator-agent` と `release-manager` を除くすべてのエージェントが `autoCompactWindow: 200000` を設定しており、`core-agent` はさらに `maxTurns: 300` も設定しています。モデル名はエイリアス (`opus`、`sonnet`) なので、新しいモデルがリリースされてもファイルを編集する必要はありません。

| エージェント | 担当 | モデル | Effort | ラベル |
|-------|------|-------|--------|-------|
| `orchestrator-agent` | 3 つ以上のモジュールにまたがる作業を調整します。計画、委任、統合を行います。コードは書きません。 | opus | high | `agent:orchestrator` |
| `core-agent` | `platform/services/shared/`、`platform/services/mod-source-*/` (ドメインエンティティ、値オブジェクト、ユースケース、ポート/アダプター) | sonnet | high | `agent:core` |
| `cli-agent` | `platform/services/cli/` | sonnet | medium | `agent:cli` |
| `backend-agent` | `platform/services/mcctl-api/` (Fastify、OpenAPI) | sonnet | medium | `agent:backend` |
| `frontend-agent` | `platform/services/mcctl-console/` (Next.js、React、MUI 5.x、Better Auth) | sonnet | medium | `agent:frontend` |
| `devops-agent` | Docker ファイルと `platform/` のその他の部分、`e2e/`、`.github/workflows/`、`.claude/hooks/` | sonnet | medium | `agent:devops` |
| `technical-writer` | `docs/`、`README*`、`CHANGELOG.md` (英語と韓国語) | sonnet | medium | `agent:docs` |
| `release-manager` | バージョンの更新、`v*` タグ、GitHub リリース、リリース後の検証 | sonnet | medium | `agent:release` |

スキル `/plan-work` と `/build-kb` も `opus` で実行され、`/work`、`/write-docs`、`/sync-docs`、`/update-docs` は `sonnet` で実行されます。`/work` はティア T2 では単一の委任を `opus` に切り替えます (ルーティングティアを参照してください)。

特定のエージェントに関する注意事項:

- `mcctl-console` は Docker ではなく、PM2 のもとでネイティブに動作します。
- `release-manager` が扱うのは Docker イメージではなく npm パッケージです。`v*` タグをプッシュすると `.github/workflows/release.yml` がトリガーされ、5 つのパッケージ (`shared`、`mod-source-modrinth`、`mcctl-api`、`mcctl-console`、`mcctl`) を公開し、GitHub Release を作成します。
- ラベル列の `agent:*` の値は、各領域の GitHub ラベルです。
- `orchestrator-agent` は `Edit` ツールも `Write` ツールも持ちません。担当エージェントを起動するための `Agent` と、`/plan-work` を実行するための `Skill` を持ちます。`technical-writer` は `/write-docs` 用に `Skill` を持ち、`release-manager` は `Agent` を持ちます。
- 設計はメインセッション、または影響を受けるモジュールの担当エージェントが行います。UI と UX の設計では、`frontend-agent` が作業を始める前に `frontend-design` スキルを使用してください。

## ワークフロー

```mermaid
flowchart LR
    A[Request] --> B[Main session<br/>intake and analysis]
    B --> C[GitHub Issue]
    C --> D["/plan-work<br/>plan only"]
    D --> E{Plan approved?}
    E -- no --> D
    E -- yes --> F["/work<br/>branch, TDD, PR, review, merge"]
    F --> G[Done: Stop hook verifies]
```

1. **受付。** `AGENTS.md` のリポジトリルールに従い、メインセッションはオーケストレータープロトコルでリクエストを受け付けます。リクエストを分析し、影響を受けるモジュールを特定し、担当エージェントに分析を委任します。`orchestrator-agent` は 3 つ以上のモジュールにまたがる作業の調整にのみ使用します。このフェーズではコードを変更しません。
2. **Issue。** 分析結果を GitHub Issue にします (概要、根本原因または要件、計画、変更対象ファイル、ブランチ戦略、受け入れ基準)。
3. **計画。** `/plan-work` が計画を作成します。作業分解、依存関係、並列グループ、エージェントの割り当て、実行案 (ワークツリーでの並列 `Agent` 実行、または逐次的なサブエージェント) です。コードの編集やブランチの作成は一切行いません。
4. **承認。** 計画をレビューします。
5. **実行。** 共有した Issue に対して `/work --issue <N>` を使用し、ブランチ、コミット、PR、レビュー、マージを承認します。コンテキストモードでは、実装前に承認のため Issue を共有します。

### `/plan-work`

```bash
/plan-work                           # Plan from the conversation
/plan-work --issue <N>               # One issue
/plan-work --milestone <N>           # Every open issue in a milestone
/plan-work --issues <N1,N2,...>      # Several issues
```

### 「計画してから実行」の適用方法

- メインセッションはリクエストを分析し、委任の前に `/plan-work` で計画します。`orchestrator-agent` は最初に `/plan-work` を実行し、計画が承認されるまで作業を割り当てません。
- `/work` の内部では、メインセッションがティア (後述) に応じて振り分けます。`/plan-work` を自ら実行するのはティア T4 の場合のみです。それより小さいティアでは Issue の `Files to Modify` を使い、そのまま実装に進みます。

## `/work` のモードとルーティング

```bash
/work                         # Context mode: create an issue from the conversation, then execute
/work --issue <N>             # Single issue
/work --milestone <N>         # All issues in a milestone, in dependency order
```

| オプション | 説明 |
|--------|-------------|
| `--dry-run` | 計画 (Issue、順序、ブランチ) を表示して停止します。状態ファイルは作成せず、変更も行いません。 |
| `--contributor` | フォークモード: マージしません。後述のコントリビューターモードのセクションを参照してください。 |
| `--skip-review` | コードレビューをスキップします (緊急修正の場合のみ)。`REVIEW=skipped` を記録します。 |
| `--parallel` | マイルストーンモード専用です。独立した Issue を並行して実行し、各 Agent は `isolation: "worktree"` で動作します。ブランチは 1 つずつマージし、マージのたびにテストを再実行します。 |

単一の Issue の場合、`/work` は次の処理を行います。

1. Issue を読み込み、状態ファイルを書き込みます。
2. 最新化した `develop` から `feature/<N>-<description>` (または `bugfix/...`) を作成します。
3. 作業を振り分け (後述)、TDD で実装し、チェックポイントごとに `<type>: <description> (#<N>)` の形式でコミットします。
4. 項目が完了するたびに Issue のチェックボックスにチェックを入れます。
5. 新規または変更された外部動作に対して E2E テストを追加します (REST API: `e2e/` の Playwright、CLI: `platform/services/cli/tests/e2e/` の Vitest)。
6. PR を作成し、利用可能であれば `/code-review:code-review` で、そうでなければメインセッションで差分をレビューし、指摘事項を修正して `REVIEW=done` を設定します。
7. マージコミットでマージし、`develop` に戻ります。

マイルストーンモードでは、各 Issue が同じ手順を経ます。ブロックされた Issue は `task.md` に記録され、依存先がマージされた後に再度取り組みます。

### モジュールのルーティング

メインセッションがオーケストレーターとして動作します。最も具体的なパスが優先されます。

| `Files to Modify` 内のパス | 担当 |
|----------------------------|-------|
| `platform/services/shared/**`、`platform/services/mod-source-*/**` | core-agent |
| `platform/services/cli/**` | cli-agent |
| `platform/services/mcctl-api/**` | backend-agent |
| `platform/services/mcctl-console/**` | frontend-agent |
| `platform/**` のその他の部分、`e2e/**`、`.github/workflows/**`、`.claude/hooks/**` | devops-agent |
| `docs/**`、`README*`、`CHANGELOG.md` | technical-writer |
| `.claude/skills/**`、`.claude/agents/**`、`.agents/skills/**`、`.codex/agents/**`、`AGENTS.md`、`DEVELOPMENT.md` (文章のみ) | メインセッションが直接対応 |

文章ファイルがロジックファイルと一緒に変更される場合は、ロジックの担当エージェントが両方を扱います。

### ルーティングティア

| ティア | 条件 | 対応 |
|------|-----------|----------|
| T0 direct | 1 モジュール、2 ファイル以下、新しい公開インターフェースなし、根本原因が確定済み。または誤字/コメント/指示文の文章のみ | メインセッション。PR 本文に直接対応した旨を 1 行記載します。 |
| T1 single | 1 モジュール、3〜8 ファイル、根本原因が確定済み | 担当エージェント 1 つ、デフォルトモデル |
| T2 hardened | shared のエンティティ、値オブジェクト、ポートの新規作成または変更。根本原因が未確定。`security` ラベル。データ損失のリスク。または 9 ファイル以上 | 担当エージェント (原因が未確定なら先に分析)、`model: opus`、`effort: high` |
| T3 multi-module | 2 モジュール | モジュールごとに委任。core を先に行い、独立した部分は並列 (ワークツリー) で実行 |
| T4 design | 3 つ以上のモジュール、またはアーキテクチャの変更 | `/plan-work` の後に T3 |

`model` と `effort` は、ティアで指定される値がエージェントのデフォルトと異なる場合にのみ委任時に設定します。

!!! info "すべてのタスクがエージェントに渡るわけではありません"
    ティア T0 の作業と文章のみのファイルはメインセッションが対応します。小さなコードレビューの指摘事項も直接修正し、大きなものは同じエージェントに差し戻します。ルールは「他のエージェントのファイルには決して触れない」ではなく、「表に従って振り分け、実行中のエージェントが担当するファイルは編集しない」です。

## 委任の取り決め

委任プロンプトには次の内容を含める必要があります。

- Issue 番号と本文
- すでにチェックアウト済みのブランチ
- エージェントが担当するファイル
- TDD、コミット形式、Tidy First (構造的な変更と振る舞いの変更を別々のコミットにする)
- 「チェックポイントごとにコミットする」

エージェントが**してはいけない**こと: ブランチの切り替え、PR の作成やマージ、Issue 本文の編集、`work-state` ファイルへの変更、`/work` の呼び出し。

エージェントが返すもの: コミット SHA、テスト結果、完了した項目の一覧。

委任されたエージェントはバックグラウンドで実行されます。エージェントの実行中に Stop フックがメインセッションをブロックした場合は、完了通知を待ち、そのエージェントのファイルは編集しないでください。

## 並列作業

| 仕組み | 使用する場面 | 備考 |
|-----------|------|-------|
| 単一エージェント | Issue の担当が 1 つ | フィーチャーブランチで直接作業します。**ワークツリーは使いません。** |
| `Agent` ツール + `isolation: "worktree"` | 並列委任 (T3、またはマイルストーンモードでの `--parallel`) | 各エージェントが専用のワークツリーを持ちます。PR の前にブランチをフィーチャーブランチにマージします。 |

並列作業とは、それぞれ `isolation: "worktree"` を指定した `Agent` を並列に実行し、1 つずつ統合することです。ブランチをマージしてテストを再実行し、それから次のブランチをマージします。タスク間の依存関係は計画 (`/plan-work`) から決まり、メインセッションまたは `orchestrator-agent` が各エージェントの結果を次のエージェントに渡します。

ワークツリーは並列委任のためのもので、すべてのエージェントに使うものではありません。これとは別に、同時に実行する `/work` の**セッション**は 1 つのチェックアウトのブランチと作業ツリーを共有するため、別々の `git worktree` フォルダーで実行してください。

## 完了の強制

`/work` はフロントマターで Stop フック `.claude/hooks/work-done-check.sh` を宣言しています。`/work` が開始すると (`--dry-run` の場合を除く)、`.claude/work-state.<session_id>` を書き込みます (gitignore 対象。同時実行中のセッションが互いにブロックしないよう、セッションごとに 1 ファイル):

```bash
# Issue モード
printf 'MODE=issue\nISSUE=%s\nREVIEW=pending\n' <N> > .claude/work-state.${CLAUDE_SESSION_ID}
# マイルストーンモード
printf 'MODE=milestone\nMILESTONE=%s\n' <N> > .claude/work-state.${CLAUDE_SESSION_ID}
```

Claude が停止しようとするたびに、フックは実際の GitHub と git の状態を確認し、条件を満たしていなければ停止をブロックして残りの作業を一覧表示します。

| モード | 作業が完了とみなされる条件 |
|------|-----------------------|
| Issue | Issue 本文に未チェックの `- [ ]` がない、Issue の PR がマージ済み、`REVIEW` が `done` または `skipped`、未コミットの変更がない |
| Issue、`ROLE=contributor` | Issue に対してクローズされていない PR が存在する、`REVIEW` が `done` または `skipped`、未コミットの変更がない |
| マイルストーン | マイルストーンにオープンな Issue がない、未コミットの変更がない |

安全装置:

- フックは停止を **30** 回ブロックした後に諦めます (`WORK_MAX_LOOPS` で上限を変更できます)。
- `gh` が失敗した場合、検証はスキップされます。
- 解決できないブロッカーが発生した場合、セッションはそれを報告し、状態ファイルを削除して停止します。
- 状態ファイルがなければ、フックは何もしません。

## コントリビューターモード

元のリポジトリへの書き込み権限を持たない人向けのモードです。`--contributor` を指定するか、`gh repo view --json viewerPermission` が `WRITE`、`MAINTAIN`、`ADMIN` 以外を返した場合に自動で有効になります。状態ファイルに `ROLE=contributor` が記録され、フローは次のように変わります。

- まずフォークの `develop` を同期してから、ブランチを作成します。
- Issue を編集できる場合にのみ Issue のチェックボックスにチェックを入れます。編集できない場合は、完了した項目を PR 本文に列挙します。
- フォークにプッシュし、元のリポジトリの `develop` に対して PR を作成します。
- マージはしません。PR が作成され、レビューが `done` になった時点で作業完了です。

コントリビューター向けの手順については、リポジトリルートの `DEVELOPMENT.md` (セクション 7.6) を参照してください。

## 引き継ぎ

エージェントは互いのコンテキストを参照できません。メインセッションまたは `orchestrator-agent` が、あるエージェントの成果物を委任プロンプトで次のエージェントに渡し、各エージェントは最終報告 (コミット SHA、テスト結果、完了した項目) を返します。`orchestrator-agent` は 3 つの同期ポイントを追跡します。

| 同期ポイント | 送り手 | 受け手 | 目的 |
|------------|------|----|---------|
| Interface ready | `core-agent` | すべて | 共有の型とポートを使用できる |
| API ready | `backend-agent` | `frontend-agent` | BFF ルートを構築できる |
| Services ready | `backend-agent`、`frontend-agent` | `devops-agent` | E2E テストを実行できる |

## コマンド

スラッシュコマンドはスキルです。各コマンドは `.claude/skills/<name>/SKILL.md` で定義されています。

| コマンド | 用途 | 起動できる人 |
|---------|---------|------------|
| `/plan-work` | 作業開始前に計画します (`--issue`、`--milestone`、`--issues`)。計画のみを行います。 | ユーザーまたはエージェント |
| `/work` | Issue またはマイルストーンを完了まで実行します: ブランチ、TDD、PR、コードレビュー、マージ。 | ユーザーのみ |
| `/write-docs` | 2 言語 (英語/韓国語) の技術ドキュメントを作成します。 | ユーザーまたはエージェント |
| `/sync-docs` | `AGENTS.md`、`README.md` などのドキュメントをコードと同期します。 | ユーザーのみ |
| `/update-docs` | 公式ドキュメントから `docs/itzg-reference/` を更新します。 | ユーザーのみ |
| `/build-kb` | ソースを詳細に分析し、LLM ナレッジベースを構築します。 | ユーザーのみ |

`/work`、`/build-kb`、`/sync-docs`、`/update-docs` は `disable-model-invocation: true` を設定しているため、モデルが自発的に起動することはできません。`/plan-work` と `/write-docs` は、`orchestrator-agent` が `/plan-work` を、`technical-writer` が `/write-docs` を実行するため、エージェントからも利用できるようになっています。

コントリビューター向けの説明は `DEVELOPMENT.md` (セクション 7) にあります。関連する開発ルールについては [開発ガイド](index.md) を参照してください。

## エージェントのプロンプトファイル

| ファイル | エージェント |
|------|-------|
| `.claude/agents/orchestrator-agent.md` | Orchestrator |
| `.claude/agents/core-agent.md` | Core |
| `.claude/agents/cli-agent.md` | CLI |
| `.claude/agents/backend-agent.md` | Backend |
| `.claude/agents/frontend-agent.md` | Frontend |
| `.claude/agents/devops-agent.md` | DevOps |
| `.claude/agents/technical-writer.md` | Technical Writer |
| `.claude/agents/release-manager.md` | Release Manager |

特定の領域を 1 つのエージェントに直接任せるには、会話の中でエージェント名を指定してください。例: 「cli-agent を使って `mcctl backup` に `--dry-run` オプションを追加して (issue #42)」。
