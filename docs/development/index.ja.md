# 開発ガイド

このガイドでは、`minecraft-server-manager` の開発環境、リポジトリ構成、コントリビューションのワークフローについて説明します。

!!! tip "コントリビューターガイド"
    正式なコントリビューターガイドは、リポジトリのルートにある [`DEVELOPMENT.md`](https://github.com/smallmiro/minecraft-server-manager/blob/develop/DEVELOPMENT.md) です。このページでは、ドキュメントサイト向けにその内容を要約しています。

## 概要

```text
Create issue in the original repo → Fork → Create branch → Tests first (TDD) → Implement → Open PR to the original repo → Address review → Merge
```

| ルール | 詳細 |
|------|---------|
| 作業単位 | **1 Issue = 1 ブランチ = 1 PR** |
| 各作業の場所 | Issue はオリジナルのリポジトリで管理します。作業はフォークで行います。PR はフォークからオリジナルのリポジトリに送ります。 |
| ベースブランチ | `develop`（`develop` からブランチを作成し、`develop` に対して PR を作成します） |
| 手法 | TDD（Red → Green → Refactor）、Tidy First |
| アーキテクチャ | ヘキサゴナル / クリーンアーキテクチャ |
| ドキュメント | 英語版（`.md`）と韓国語版（`.ko.md`）を揃えて管理します |

## 前提条件

| ツール | バージョン | 用途 |
|------|---------|---------|
| Node.js | 18 以降（CI は 20 を使用） | すべてのパッケージ |
| pnpm | 9（`packageManager` で固定） | モノレポ管理 |
| Docker / Docker Compose | Engine 24+、Compose 2.20+ | サーバーコンテナ、E2E |
| Git、GitHub CLI（`gh`） | 最新版 | フォーク、Issue、PR |

サポート対象の OS は Linux と macOS です。`better-sqlite3`（mcctl-console の依存パッケージ）はネイティブモジュールのため、環境によってはビルドツールチェーン（gcc、make、python）が必要です。

## フォークとセットアップ {#fork-and-set-up}

```bash
# 1) GitHub で smallmiro/minecraft-server-manager をフォークしてから、次を実行します:
git clone https://github.com/<your-account>/minecraft-server-manager.git
cd minecraft-server-manager

# 2) 元のリポジトリを「upstream」として登録します
git remote add upstream https://github.com/smallmiro/minecraft-server-manager.git

# 3) Issue と PR の対象を元のリポジトリにするよう gh を設定します
gh repo set-default smallmiro/minecraft-server-manager

# 4) 依存関係をインストールしてビルドします
pnpm install
pnpm build
```

作業を始める前に、`develop` を最新の状態にしてください。

```bash
git checkout develop
git fetch upstream
git merge --ff-only upstream/develop
git push origin develop
```

### ソースから CLI を実行する

```bash
# ローカルビルドをグローバルな mcctl コマンドとしてリンクします
cd platform/services/cli
pnpm link --global
mcctl --version

# またはビルド成果物を直接実行します
node platform/services/cli/dist/index.js --version
```

## リポジトリ構成

| パス | 説明 |
|------|-------------|
| `platform/services/shared/` | `@minecraft-docker/shared`：ドメインエンティティ、値オブジェクト、ユースケース、ポート/アダプター |
| `platform/services/cli/` | `@minecraft-docker/mcctl`：CLI（ヘキサゴナルアーキテクチャ） |
| `platform/services/mcctl-api/` | `@minecraft-docker/mcctl-api`：Fastify REST API（ポート 5001） |
| `platform/services/mcctl-console/` | `@minecraft-docker/mcctl-console`：Next.js Web UI（ポート 5000） |
| `platform/services/mod-source-modrinth/` | `@minecraft-docker/mod-source-modrinth`：Modrinth アダプター |
| `platform/services/cli/templates/` | `mcctl init` がコピーするプラットフォームテンプレートの唯一のソース（`platform/docker-compose.yml` と `platform/servers/_template` はここへのリンクです） |
| `e2e/` | Management Console 用の Playwright E2E テスト |
| `docs/` | MkDocs ドキュメント（英語/韓国語） |
| `website/` | プロジェクトのランディングページのソース。smallmiro/www により www.mirolab.dev/mcctl で公開されます |
| `.github/workflows/` | CI、リリース、mcctl.mirolab.dev リダイレクトのワークフロー |
| `.claude/` | Claude Code のサブエージェント、コマンド、フック |

### パッケージとビルド順序

`pnpm build` は `pnpm -r build` を実行し、ワークスペースのパッケージを依存関係の順にビルドします。

```text
1. @minecraft-docker/shared                (no workspace dependencies)
2. @minecraft-docker/mod-source-modrinth   (shared)
3. @minecraft-docker/mcctl                 (shared, mod-source-modrinth)
   @minecraft-docker/mcctl-api             (shared, mod-source-modrinth)
   @minecraft-docker/mcctl-console         (shared)
```

リリースタグがプッシュされると、5 つのパッケージすべてが同じバージョンで npm に公開されます。[Git ワークフロー](git-workflow.md#release-process)を参照してください。

## スクリプト

### ルートレベル

| コマンド | 説明 |
|---------|-------------|
| `pnpm install` | すべての依存関係をインストールします |
| `pnpm build` | すべてのパッケージを依存関係の順にビルドします |
| `pnpm dev` | 各パッケージの `dev` スクリプトを並列実行します（shared/cli は `tsc --watch`、mcctl-api は `tsx watch`、mcctl-console は `next dev -p 5000`） |
| `pnpm lint` | すべてのパッケージを Lint します |
| `pnpm test` | すべてのユニットテストを実行します（CI と同様に `e2e` を除く） |
| `pnpm clean` | ビルド成果物を削除します |
| `pnpm test:e2e` | Management Console の E2E スイートを実行します（Playwright、mcctl-api + mcctl-console） |
| `pnpm test:e2e:ui` | 同じスイートを Playwright UI モードで実行します |

### ビルドとテスト {#build-and-test}

```bash
pnpm build                                   # build everything
pnpm test                                    # all unit tests (excludes e2e)
pnpm lint                                    # lint everything

pnpm --filter @minecraft-docker/shared test  # a single package
pnpm --filter @minecraft-docker/mcctl test

E2E_BASE_URL=<console> E2E_API_URL=<api> pnpm test:e2e   # Management Console E2E (Playwright); both URLs required, use a disposable instance, never a live host
cd platform/services/cli && pnpm test:e2e    # CLI E2E (Vitest)
```

新しい REST エンドポイントの E2E テストは `e2e/tests/api-*.spec.ts` に、コンソール UI のフローは `e2e/tests/*.spec.ts` に、新しい CLI コマンドやオプションは `platform/services/cli/tests/e2e/cli-*.test.ts` に追加してください。

## コントリビューションのワークフロー

1. **まずオリジナルのリポジトリで Issue を作成します。** 概要（Summary）、根本原因（Root Cause、バグの場合）または要件（Requirements、機能の場合）、解決策 / 実装計画（Solution / Implementation Plan）、変更するファイル（Files to Modify）、およびチェックボックス形式の受け入れ基準（Acceptance Criteria）を記載してください。誤字修正などの 1 行程度の軽微な変更では、Issue を省略できます。
2. **フォーク内で `develop` からブランチを作成します**：`feature/<issue>-<description>` または `bugfix/<issue>-<description>`。`develop` や `main` で直接作業しないでください。
3. **TDD**：失敗するテストを書き、最小限のコードで通し、その後リファクタリングします。ドキュメントのみの変更とロジックを含まない設定変更を除き、テストのない PR は受け付けません。
4. **Tidy First**：構造的な変更（リファクタリング）と振る舞いの変更（機能追加、修正）を 1 つのコミットに混在させないでください。
5. **コミット**は `<type>: <description> (#<issue-number>)` の形式で行います。`type` は `feat`、`fix`、`docs`、`refactor`、`test`、`chore` のいずれかです。
6. **Issue ごとに 1 つの PR を作成します**。フォークからオリジナルのリポジトリの `develop` に対して作成し、本文に `Closes #<issue>` を記載してください。

```bash
git push -u origin feature/12-add-backup
gh pr create --repo smallmiro/minecraft-server-manager --base develop \
  --head <your-account>:feature/12-add-backup \
  --title "feat: add backup script (#12)" --body "Closes #12 ..."
```

### CI

マージ前に、`develop` に対する PR チェックがすべて成功している必要があります。`ci.yml` はパスフィルターなしで、すべての PR で実行されます。

| ジョブ | 内容 |
|-----|--------------|
| `lint, typecheck, test` | すべてのパッケージをビルドしてから、`pnpm lint`、`pnpm typecheck`、`e2e` を除く全パッケージのテスト、および cli の `verify:package` チェック（tarball に `docker/bluemap/Dockerfile` が含まれ、`scripts/` が含まれないこと）を実行します |
| `docker compose config`（platform、templates） | 両方の compose ファイルを検証します |

`e2e.yml` は毎日 03:00 KST と手動実行時に動作し、**PR では実行されません**。mcctl-api と mcctl-console を起動し、Playwright スイートを実行します。API やコンソールの動作を変更した場合は、ローカルで `pnpm test:e2e` を実行してください。

ブランチの命名、コミットのルール、バージョニング、リリースプロセスについては [Git ワークフロー](git-workflow.md)で説明しています。

## コーディングエージェントを使った開発 {#developing-with-claude-code}

プロジェクト共通のルールは `AGENTS.md` にあります。計画、実装、ドキュメント作成、デプロイに使用する Claude Code と Codex のコマンドについては、[コーディングエージェントのワークフロー](git-workflow.md#coding-agent-workflows)を参照してください。

## アーキテクチャの概要

TypeScript のコードは、**クリーンアーキテクチャ**のレイヤー構成による**ヘキサゴナルアーキテクチャ**（ポート & アダプター）に従います。

```text
+---------------------+
| Presentation Layer  |  CLI commands, API routes
+----------+----------+
           |
+----------v----------+
| Application Layer   |  Use cases, application services
+----------+----------+
           |
+----------v----------+
|    Domain Layer     |  Entities, value objects, ports
+----------+----------+
           |
+----------v----------+
| Infrastructure      |  Adapters: file system, Docker, external APIs
+---------------------+
```

- ドメイン層は外部への依存を持ちません。
- すべての I/O はアダプターを経由し、依存関係は注入されます。

詳細は [CLI アーキテクチャ](cli-architecture.md)を参照してください。

## 関連ドキュメント

- [`DEVELOPMENT.md`](https://github.com/smallmiro/minecraft-server-manager/blob/develop/DEVELOPMENT.md) - コントリビューターガイドの全文
- [Git ワークフロー](git-workflow.md) - ブランチ、コミット、バージョニング、リリース
- [CLI アーキテクチャ](cli-architecture.md) - CLI のレイヤー構成とコマンドの追加方法
- [エージェントとの協働](agent-collaboration.md) - Claude Code のサブエージェントと `/work` ワークフロー
- [CLI コマンド](../cli/commands.md) - CLI の完全なリファレンス

## トラブルシューティング

### ビルドエラー

```bash
# クリーンして再ビルドします
pnpm clean
pnpm install
pnpm build
```

### リンク後に `mcctl` が見つからない

```bash
# pnpm が使用するグローバル bin ディレクトリを確認します
pnpm bin --global

# 必要に応じて PATH に追加します（pnpm setup が自動で行います）
pnpm setup
```

### Docker の Permission Denied

```bash
docker --version
docker compose version

# ユーザーを docker グループに追加します
sudo usermod -aG docker $USER
newgrp docker
```
