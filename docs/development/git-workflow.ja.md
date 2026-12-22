# Git ワークフロー

このプロジェクトは、Git-Flow ブランチ戦略とセマンティックバージョニングに従います。すべての変更は GitHub の Issue から始まり、プルリクエストを通じて `develop` に取り込まれます。

## ブランチ

```text
main      ← released source, promoted by reviewed PR from the release tag
  │
develop   ← integration branch for changes before release
  │
  ├── feature/<issue>-<description>   new features, improvements, refactoring
  ├── bugfix/<issue>-<description>    non-urgent bug fixes
  ├── release/<version>               release preparation (maintainers)
  └── hotfix/<version>                urgent production fixes (maintainers)
```

| 種類 | パターン | 例 | 用途 |
|------|---------|---------|------|
| Feature | `feature/<issue>-<description>` | `feature/12-add-backup` | 新機能、改善、リファクタリング |
| Bugfix | `bugfix/<issue>-<description>` | `bugfix/15-fix-lock` | 通常の緊急性のないバグ |
| Release | `release/<version>` | `release/2.30.0` | リリースの準備 |
| Hotfix | `hotfix/<version>` | `hotfix/2.30.1` | 本番環境の障害、緊急のバグ、データ損失のリスク |

`develop` や `main` に直接コミットしないでください。

## 標準ワークフロー

1. オリジナルのリポジトリ（`smallmiro/minecraft-server-manager`）で GitHub Issue を作成し、概要（Summary）、根本原因（Root Cause）または要件（Requirements）、解決策 / 実装計画（Solution / Implementation Plan）、変更するファイル（Files to Modify）、チェックボックス形式の受け入れ基準（Acceptance Criteria）を記載します。
2. Issue を共有して承認を得ます。承認後、最新の `develop` から、名前に Issue 番号を含むブランチを作成します。フォークで作業する場合は、ブランチをフォークにプッシュします。
3. TDD で実装し、Issue への参照（`#<issue>`）を付けてコミットします。受け入れ基準は進捗に合わせてチェックを入れます。
4. Issue ごとに 1 つの PR を、オリジナルのリポジトリの `develop` に対して作成し、本文に `Closes #<issue>` を記載します。
5. レビューコメントには、同じブランチへの新しいコミットで対応します。
6. マージ後、ローカルとフォークのブランチを削除します。

フォークと `upstream` リモートのセットアップコマンドは、[開発ガイド](index.md#fork-and-set-up)に記載しています。

## コミットメッセージ

```text
<type>: <description> (#<issue-number>)

<body>
```

スコープは任意です（例：`feat(cli): add mod search (#123)`）。エージェントが変更を作成した場合は、そのエージェントを示す `Co-Authored-By` トレーラーを追加してください。

| 種類 | 説明 | 例 |
|------|-------------|---------|
| `feat` | 新機能 | `feat: add world backup command (#12)` |
| `fix` | バグ修正 | `fix: resolve lock file race condition (#15)` |
| `docs` | ドキュメント | `docs: update CLI reference (#20)` |
| `refactor` | 振る舞いを変えないリファクタリング | `refactor: extract validation logic (#25)` |
| `test` | テスト | `test: add world locking tests (#30)` |
| `chore` | メンテナンス、リリース | `chore(release): bump version to v2.30.0` |

"fix"、"update"、"changes" のような曖昧なメッセージは避けてください。

## TDD

すべての機能、バグ修正、改善は **Red → Green → Refactor** に従います。

1. **Red**：期待する振る舞いを定義する、失敗するテストを書きます。
2. **Green**：テストを通す最小限のコードを書きます。
3. **Refactor**：テストが成功した状態を保ちながらコードを整理します。

ドキュメントのみの変更とロジックを含まない設定変更を除き、テストのない PR は受け付けません。テストの配置場所は[開発ガイド](index.md#build-and-test)に記載しています。

## Tidy First

構造的な変更と振る舞いの変更を同じコミットに混在させないでください。

| 変更の種類 | 例 |
|-------------|----------|
| 構造的 | 名前の変更、関数の抽出、ファイルの移動 |
| 振る舞い | 新機能、バグ修正、ロジックの変更 |

```bash
# 良い例: 2 つの別々のコミット
git commit -m "refactor: extract validate_world function (#7)"
git commit -m "feat: add world existence check (#7)"

# 悪い例: 1 つのコミットに混在
git commit -m "feat: add validation with new helper function (#7)"
```

## タスクチェックポイント（`task.md`）

作業中のチェックアウトにある、Git で無視される `task.md` を使用して、Issue とローカルでの進捗を記録します。

```markdown
## Working On
- [ ] Implementing lock.sh (#5)

## Context
- Branch: feature/5-world-locking

## Notes
- lock file format: <server>:<timestamp>:<pid>
```

要件と受け入れ基準は GitHub Issue に記録してください。

## コーディングエージェントのワークフロー {#coding-agent-workflows}

どちらのクライアントも、ルートの `AGENTS.md` にある Issue 承認と Git-Flow のルールに従います。リポジトリのルートからセッションを開始し、チャット入力欄に以下の例を入力してください。GitHub の読み取りと PR の作成には、認証済みの `gh` CLI を使用します。

| タスク | Claude Code | Codex |
|---|---|---|
| Issue を計画する | `/plan-work --issue 42` | `$plan-work --issue 42` |
| マイルストーンを計画する | `/plan-work --milestone 7` | `$plan-work --milestone 7` |
| 実行をプレビューする | `/work --milestone 7 --dry-run` | `$work --milestone 7 --dry-run` |
| 承認済みの Issue を実装する | `/work --issue 42` | `$work --issue 42` |
| コントリビューターとして PR を作成する | `/work --issue 42 --contributor` | `$work --issue 42 --contributor` |
| ドキュメントを作成・レビューする | `/write-docs review cli/commands` | `$write-docs review cli/commands` |
| ドキュメントの同期、リファレンスの更新、ナレッジベースの再構築 | `/sync-docs`、`/update-docs`、`/build-kb` | `$sync-docs`、`$update-docs`、`$build-kb` |
| ランディングページをデプロイする | `/deploy-website` | `$deploy-website` |

Claude Code v2.1.277 以降は `AGENTS.md` の直接読み込みに対応しています。親ディレクトリまたはローカルの Claude 指示ファイルが優先される場合は、`/config` の Project instructions で `claude-md-and-agents-md` を選択してください。新しいセッションで `/memory` を実行し、ファイルが読み込まれたことを確認してください。[Claude Code プロジェクト指示のドキュメント](https://code.claude.com/docs/en/memory#agents-md)

Claude Code は `.claude/skills/` と `.claude/agents/` を読み込みます。共有済みの Issue に対して `/work --issue 42` を実行すると、マージまでの作業が承認され、Stop フックが完了を確認します。コントリビューターモードは、レビュー済みの PR の時点で終了します。[Claude Code 協働ガイド](agent-collaboration.md)を参照してください。

Codex は `.agents/skills/` と `.codex/agents/` を読み込みます。`$work` スキルは、テスト、レビュー、PR の GitHub 上の状態を確認します。マージまでの作業を承認するには `$work --issue 42 --merge` を指定してください。作業を委任するには、`Have cli-agent map the CLI test coverage` のように、特定のタスクに名前付きロールを使うよう Codex に依頼します。ピッカーにスキルが表示されない場合は、リポジトリのルートで新しいセッションを開いてください。

[Codex スキルのドキュメント](https://learn.chatgpt.com/docs/build-skills) · [Codex サブエージェントのドキュメント](https://learn.chatgpt.com/docs/agent-configuration/subagents)

## セマンティックバージョニング

このプロジェクトは [Semantic Versioning 2.0.0](https://semver.org/) に従います。6 つの npm パッケージ（`@minecraft-docker/shared`、`mod-source-modrinth`、`mcctl`、`mcctl-api`、`mcctl-console`、`mcctl-wsl`）とルートの `package.json` は、同一のバージョンを共有します。

| 部分 | 上げるタイミング | 例 |
|------|----------------|---------|
| **MAJOR** | 互換性のない変更、または破壊的変更 | `1.9.0` → `2.0.0` |
| **MINOR** | 後方互換性のある新機能 | `2.29.1` → `2.30.0` |
| **PATCH** | 後方互換性のあるバグ修正 | `2.29.0` → `2.29.1` |

MAJOR を上げると MINOR と PATCH は 0 にリセットされ、MINOR を上げると PATCH は 0 にリセットされます。

## リリースプロセス {#release-process}

リリースはメンテナーが実施し、通常は `release-manager` エージェントを使用します。

1. **ブランチ**: `develop` から `release/<version>` を作成します。
2. **準備**: 1 つの `chore(release): bump version to v<version>` コミットで、ルートと 6 つすべてのパッケージの `package.json` ファイルのバージョンを上げ、`CHANGELOG.md` にバージョンを追加し、それを `platform/services/cli/CHANGELOG.md` にコピーし、`platform/services/cli/README.md` の Changelog セクション（npm ページに表示されます）を更新し、必要に応じて `README.md` と `docs/documentforllmagent.md` を更新します。

    `platform/services/cli/README.md` の変更履歴に加えて、冒頭の「What's new」セクションも更新します。見出し、Windows ランチャーの例、リリースリンクを新しいパッケージバージョンに合わせます。タグを付ける前に、`platform/services/cli` で `npm pack --ignore-scripts` を実行し、tarball 内の `package/README.md` を確認します。公開後は、[公開 npm ページ](https://www.npmjs.com/package/@minecraft-docker/mcctl) でバージョンと最初の見出しを確認します。

    バージョンアップのコミットの前に、未処理の Dependabot docker PR をすべてマージしてから、`node scripts/pin-images.mjs <version>` を実行します。このスクリプトはレジストリの読み取りのみを行い、`image-pins.json` 内のすべてのイメージのダイジェストとプラットフォームを更新し、リリースノート用の表を出力します。イメージに `linux/arm64` または `linux/amd64` がない場合、あるいは `platform/docker/bluemap/Dockerfile` の `FROM` 行にダイジェストがないかレジストリより古いダイジェストである場合は、終了コード 1 で終了します。その場合はリリースを保留してください。更新した `image-pins.json` をバージョンアップのコミットに含め、表をリリースノートに貼り付けます。
3. **マージとタグ付け**: リリースブランチを `develop` にマージし、注釈付きタグを作成してプッシュします。

    ```bash
    git tag -a v2.30.0 -m "Release v2.30.0"
    git push origin v2.30.0
    ```

4. **CI**: `v*` タグによって `.github/workflows/release.yml` がトリガーされ、ワークスペースのビルド、5 つのゲストパッケージと Windows ランチャーの npm への公開、GitHub Release の作成、MkDocs サイトの GitHub Pages へのデプロイが行われます。
5. **検証**: 6 つすべてのパッケージで `npm view <package> version` が新しいバージョンを返すことを確認します。CI はコミット一覧からリリースノートを生成するため、編集済みのノートは CI の完了後に適用してください（`gh release edit v<version> --notes-file ...`）。

### リリースを Read the Docs に反映する

[デフォルトのドキュメントサイト](https://minecraft-server-manager.readthedocs.io/) は、
`main` からビルドされる `latest` を開きます。`stable` ビルドはリリースタグに追従します。GitHub
Pages ジョブは `gh-pages` を独立して更新します。

1. 数値バージョンのリリースが公開されたら、成功したリリース実行とタグのコミットを
   照合します。`develop` が先に進んでいても、そのコミットから反映作業を開始します。
   たとえば v3.4.0 の場合は、クリーンなチェックアウトで次のコマンドを実行します。

    ```bash
    git fetch origin main --tags
    git rev-parse 'v3.4.0^{commit}'
    git switch -c release/3.4.0-main v3.4.0
    git merge --no-ff --no-commit origin/main
    git diff --cached HEAD
    ```

2. タグとの差分を確認します。すでに承認されたドキュメントの修正が
   `main` にあれば維持し、ナビゲーションと翻訳の重複を解消します。
   アプリケーションコードがタグと異なる場合は中止します。`mkdocs build --strict` を実行し、
   3 つの Windows ガイドすべてを確認します。保留中のマージがあれば、確認後にコミットします。
3. 反映用ブランチをプッシュし、`main` を対象とする PR を作成します。CLI JSON テストを
   含む CI の通過を必須とします。リリース履歴を保持するため、マージコミットを使用します。
   main のみにあるガイド修正は、レビュー済みの PR で `develop` に戻します。
4. [Read the Docs のビルド](https://app.readthedocs.org/projects/minecraft-server-manager/builds/) を確認します。
   成功した `latest` のビルドが反映後の `main` のコミットと一致し、
   `stable` がリリースコミットと一致することを確認します。
   新しいブラウザーで既定のサイトを開き、両バージョンの `getting-started/windows/`、
   `ko/getting-started/windows/`、`ja/getting-started/windows/` を確認します。
   いずれも `/en/<version>/` の下にあります。npm コマンド、ZIP のチェックサムの検証手順、
   起動コマンドを確認します。両方のビルドリンクとコミット ID をリリース PR に記録します。
5. ビルドが古い場合は、バージョンのマッピングと Webhook を確認してから、
   想定されるコミットを再ビルドします。内容はレビュー済みの PR で修正し、確認を繰り返します。
   リリース済みのタグと公開済みの npm パッケージは変更しないでください。

### 依存関係の更新

`.github/dependabot.yml` は Dependabot を毎週実行します。npm のマイナーおよびパッチのバージョンアップを 1 つの PR にまとめ（メジャーのバージョンアップは個別のままです）、BlueMap ベースイメージのダイジェストと CLI テンプレート内の `mc-router` イメージも対象とします。`itzg/minecraft-server` と `eclipse-temurin` のメジャーバージョンアップは無視します。`mc-router` のバージョン PR では `image-pins.json` も更新する必要があり、更新しない場合は CI が失敗します。

### CI ワークフロー

| ワークフロー | トリガー | 目的 |
|----------|---------|---------|
| `ci.yml` | `develop`/`main` へのすべての PR、`develop` へのプッシュ、`release.yml` からの呼び出し | 全パッケージのビルド、lint、型チェック、テスト、Linux と macOS でのスクリプトテスト、compose の検証 |
| `e2e.yml` | 毎日 03:00 KST、手動実行 | Management Console の E2E（Playwright） |
| `release.yml` | `v*` タグのプッシュ | まず `ci.yml` を実行し、その後 npm への公開、GitHub Release、ドキュメントのデプロイ |
| `deploy-website.yml` | `website/redirect.js` または `website/wrangler.jsonc` を変更する `main` へのプッシュ、手動実行 | mcctl.mirolab.dev を www.mirolab.dev/mcctl にリダイレクトする Cloudflare Worker のデプロイ |

ランディングページ自体は [smallmiro/www](https://github.com/smallmiro/www) によって https://www.mirolab.dev/mcctl/ に公開されます。毎時 17 分、または **Publish MiroLab Pages** ワークフローの実行時に、`main` から `website/` をビルドします。

## コード品質

- 共通ロジックを抽出して重複を取り除きます。
- 意図を表す名前を使用します。
- 各関数の責務は 1 つに保ちます。
- レビューや取り消しが容易になるよう、コミットは小さくアトミックに保ちます。
