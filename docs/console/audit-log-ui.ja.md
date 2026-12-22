# 監査ログ Web コンソールガイド

Web コンソールの **Audit** ページには、mcctl-api と mcctl CLI が書き込む監査ログが表示されます。対象はサーバーのライフサイクル、プレイヤー管理、ワールド、バックアップ、設定、ファイル操作です。同じデータをコマンドラインや HTTP で確認するには、[CLI - 監査ログコマンド](../cli/audit-log.md)と [API リファレンス](../api/endpoints.md)を参照してください。

![監査ログ](../images/audit-log.png)

## 監査ログへのアクセス

- 上部ナビゲーションバーの **Audit**、またはダッシュボードの **Recent Activity** カードにある **View All** をクリックします。
- URL: `http://localhost:5000/audit-logs`

サインインしているすべてのユーザーは、Admin ロールでも User ロールでも、監査ログを閲覧およびエクスポートできます。サーバーごとの権限（Viewer、Operator、Owner）による制限はありません。

## ライブ更新

リアルタイム（SSE）接続が開いている間、ページヘッダーには緑色のドットとともに **Live** が表示され、接続されていない間は灰色のドットとともに **Disconnected** が表示されます。ページは 3 秒ごとに自動的に再接続を試みます。

一覧は自動では再読み込みされません。新しいエントリが届くと、フィルターの上に「N new logs available - Click to refresh」というバナーが表示されます。クリックすると読み込まれます。フィルターを変更した場合も一覧が再読み込みされます。

## 統計

上部の 4 つのカードには、設定されているフィルターに関係なく、監査ログ全体の概要が表示されます。30 秒ごとに更新されます。

| カード | 値 |
|------|-------|
| **Total Logs** | エントリ数 |
| **Success Rate** | ステータスが success のエントリの割合 |
| **Failures** | 失敗したエントリ数 |
| **Active Users** | 最新 1,000 件のエントリにおける異なる実行者の数 |

## フィルター

**Filters** パネルは折りたたむことができ、有効なフィルターの数が表示され、**Clear All** ボタンがあります。フィルターは変更するとすぐに適用され、ページの URL に保持されるため、フィルター適用後の表示をブックマークできます。

| フィルター | 説明 |
|--------|-------------|
| **From** / **To** | 日単位の日付範囲（UTC） |
| **Action** | 1 つのアクション: Create、Delete、Start、Stop、Restart、Player Join、Player Leave、Whitelist Add、Whitelist Remove、Ban、Unban、Op、Deop、Kick、Purge、Platform Settings、Playit Start、Playit Stop、Router Restart、Tailscale Setup、Tailscale Start、Tailscale Stop。対象タイプを選択すると、一覧がサーバーまたはプレイヤーのアクションに絞り込まれます |
| **Target type** | **All**、**Server**、**Player** |
| **Status** | **All**、**Success**、**Failure** |
| **Target Name** | サーバー、ワールド、プレイヤーなど、対象の正確な名前 |
| **Actor** | 記録されたとおりの正確な実行者（例: `player:Steve`、`api:console`、`cli:local`） |

記録されるその他のアクション（ワールド、バックアップとそのスケジュール、設定スナップショット、Mod、ファイル）は **Action** の一覧にありません。**Target Name** または **Actor**、あるいは [`mcctl audit list --action <action>`](../cli/audit-log.md#mcctl-audit-list) で検索してください。

Web コンソールで行ったプレイヤーアクションは、サーバーを対象、プレイヤー名を詳細として記録されます。CLI ではプレイヤーが対象として記録されます。接続履歴を確認するには、対象タイプに **Server**、アクションに **Player Join** または **Player Leave** を選択してください。対象はサーバーで、実行者は `player:<username>` として保存されます。

## ログテーブル

| 列 | 説明 |
|--------|-------------|
| **Timestamp** | 「21m ago」のような相対時間です。ホバーすると正確な時刻が表示されます |
| **Action** | 色付きチップで表示されるアクションラベルです（[アクションの色](#action-colors)を参照） |
| **Actor** | Web コンソールからのアクションは `console`（`api:console` として記録）、Platform Settings の変更とファイル操作はユーザー名（`api:<user>` として記録）、CLI コマンドは `local` チップ（`cli:local` として記録）で表示されます。接続エントリでは、**Players** にリンクされたチップにプレイヤー名が表示されます |
| **Target** | サーバー、ワールド、プレイヤーなどの対象の名前です。サーバーは詳細ページに、プレイヤーは Players ページにリンクされます |
| **Status** | **OK**（緑）または **Error**（赤） |

- 詳細またはエラーメッセージを持つ行には先頭に矢印があります。クリックすると行の下に表示されます。失敗したエントリは最初から展開されています。
- 行をクリックすると詳細ドロワーが開きます（[ログの詳細](#log-details)を参照）。
- 1 ページあたりの行数は 25、50（デフォルト）、100 から選択できます。

サーバーの **Activity** タブには、1 台のサーバーについて同じテーブルが表示されます。Target 列はなく、**Action** フィルター、ステータス切り替え、このページへの **View Full History** リンクがあります（[Web コンソールガイド](web-console.md#activity-tab)を参照）。

ダッシュボードの **Recent Activity** フィードには、接続アクションと並んでサーバー名が、その下の行にプレイヤー名が表示されます。CSV および JSON のエクスポートでは、記録されたアクター、アクション、詳細がそのまま保持されます。

## ログの詳細 {#log-details}

右側のドロワーには、エントリの **ID**、**Timestamp**（秒単位、タイムゾーン付き）、**Action**、**Status**、**Actor**、**Target**（`<type>/<name>`）、失敗したエントリのエラーメッセージ、および記録されたフィールドを示す **Details** テーブルが表示されます。サーバー作成の場合、詳細は `type`、`version`、`memory`、`modpack`、`modpackVersion`、`modLoader`、`excludeFiles` です。

**Related Logs** には 2 つのタブがあります。**Same Target** の他のエントリ最大 10 件と、**Same Actor** のエントリ最大 10 件が、新しい順に表示されます。

## エクスポート

Filters パネルの **Export** をクリックすると、**Export Audit Logs** が開きます。

1. **CSV** または **JSON** を選択します。
2. **Applied Filters** と **Estimated Rows** を確認します。エクスポートには現在設定されているフィルターが使用されます。
3. **Export CSV** または **Export JSON** をクリックします。ファイルは `audit-logs-<timestamp>.csv` または `audit-logs-<timestamp>.json` として保存されます。

1 回のエクスポートは最大 5,000 行です。それより多くのエントリが一致する場合はダイアログに表示されます。残りをエクスポートするにはフィルターを絞り込んでください。

CSV の例:

```csv
ID,Timestamp,Action,Actor,Target Type,Target Name,Status,Error Message,Details
7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f,2026-10-24T14:32:15.123Z,server.start,api:console,server,survival,success,"",""
2b8e9f10-1a2b-4c3d-9e4f-5a6b7c8d9e0f,2026-10-24T14:30:45.020Z,player.whitelist.add,cli:local,player,Steve,success,"","{""server"":""survival""}"
```

JSON ファイルには `exportedAt`、`filters`、`total`、および `logs` 配列が含まれます。

## アクションの色 {#action-colors}

| 色 | アクション |
|-------|---------|
| 緑 | Player Join、Create、Whitelist Add、Unban、Tailscale Setup |
| 赤 | Delete、Ban、Kick |
| 青 | Start、Op、Playit Start、Tailscale Start |
| 琥珀色 | Stop、Whitelist Remove、Deop、Platform Settings、Playit Stop、Tailscale Stop |
| 紫 | Player Leave、Restart、Router Restart |
| 灰色 | Purge、および専用のラベルを持たないすべてのアクション（`world.create` のように名前で表示されます） |

## 古いログの削除

Web コンソールには削除用の操作はありません。古いエントリは [`mcctl audit purge`](../cli/audit-log.md#mcctl-audit-purge)（`--dry-run` で削除対象を確認できます）、または Admin ロールが必要な `DELETE /api/audit-logs` で削除してください。`AUDIT_RETENTION_DAYS`（デフォルト 90）より古いエントリは自動的に削除されます。無効にするには、プラットフォームの `.env` で `AUDIT_AUTO_CLEANUP=false` を設定してください。

## トラブルシューティング

### ログが更新されない

**症状**:
- ヘッダーに **Disconnected** と表示される
- 新しいアクションが発生しても「new logs available」バナーが表示されない

**解決策**:
1. 数秒待ちます。ページは 3 秒ごとに再接続します
2. ページを再読み込みします（F5）
3. mcctl-api と mcctl-console が実行中か確認します: `mcctl console service status`

### ページが遅い

**症状**:
- エントリが多いとテーブルの読み込みが遅くなる

**解決策**:
1. 日付範囲を絞り込みます
2. アクション、対象、アクターでフィルタリングします
3. 1 ページあたりの行数を減らします

### ログが見つからない

**症状**:
- 期待したエントリが表示されない

**考えられる原因**:
1. 自動クリーンアップで古いエントリが削除された（`AUDIT_AUTO_CLEANUP`、`AUDIT_RETENTION_DAYS`）
2. 手動で削除が実行された
3. フィルターで非表示になっている: **Clear All** をクリックしてください
4. アクションが **Action** リストにない: 代わりに **Target Name** または **Actor** で検索してください
5. Web コンソールからのプレイヤーアクションは、**Player** 対象タイプではなくサーバーの下に記録されます

## 関連項目

- [CLI - 監査ログコマンド](../cli/audit-log.md)
- [API リファレンス](../api/endpoints.md)
- [監査ログの変数](../configuration/environment.md#audit-log-variables)
- [Web コンソールガイド](web-console.md)
