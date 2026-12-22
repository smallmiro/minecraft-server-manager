# RCON コマンドリファレンス

## 概要

RCON（Remote Console）を使用すると、サーバー管理者は Minecraft サーバーのコマンドをリモートで実行できます。このガイドでは、mcctl で使用できるすべての RCON コマンドについて説明します。

### mcctl の RCON コマンド

| コマンド | モード | 説明 |
|---------|------|-------------|
| `mcctl rcon <server>` | 対話型 | RCON コンソールセッションを開きます |
| `mcctl console <server>` | 対話型 | `mcctl rcon` と同じセッションです |
| `mcctl exec <server> <cmd>` | 非対話型 | 単一のコマンドを実行します |

### 使い分け

| ユースケース | コマンド |
|----------|---------|
| サーバーの手動管理 | `mcctl rcon myserver` |
| 複数コマンドの連続実行 | `mcctl rcon myserver` |
| デバッグとトラブルシューティング | `mcctl rcon myserver` |
| シェルスクリプトと自動化 | `mcctl exec myserver <cmd>` |
| CI/CD パイプライン | `mcctl exec myserver <cmd>` |
| Cron ジョブ | `mcctl exec myserver <cmd>` |

---

## 使用例

### 対話モード（rcon）

```bash
$ mcctl rcon survival
[INFO] Connecting to RCON console for 'survival'...
[INFO] Connected! Type "help" for commands, "exit" or Ctrl+C to quit.

> list
There are 2 of a max of 20 players online: Steve, Alex
> say Server maintenance in 10 minutes!
[Server: Server maintenance in 10 minutes!]
> tp Steve 0 100 0
Teleported Steve to 0.0, 100.0, 0.0
> exit
$
```

### 非対話モード（exec）

```bash
# 単一コマンドの実行
$ mcctl exec survival list
There are 2 of a max of 20 players online: Steve, Alex

# スクリプトの例
$ mcctl exec myserver say "Backup starting..."
[Server: Backup starting...]

# スクリプトで使用する場合
PLAYERS=$(mcctl exec myserver list)
if echo "$PLAYERS" | grep -q "There are 0 of"; then
  mcctl stop myserver
fi
```

---

## プレイヤー管理コマンド

| コマンド | 説明 | 例 |
|---------|-------------|---------|
| `list` | オンラインのプレイヤーを表示します | `list` |
| `kick <player> [reason]` | プレイヤーをサーバーからキックします | `kick Steve AFK too long` |
| `ban <player> [reason]` | プレイヤーを永久に BAN します | `ban Griefer Griefing spawn` |
| `ban-ip <ip> [reason]` | IP アドレスを BAN します | `ban-ip 192.168.1.100 VPN` |
| `pardon <player>` | プレイヤーの BAN を解除します | `pardon Steve` |
| `pardon-ip <ip>` | IP アドレスの BAN を解除します | `pardon-ip 192.168.1.100` |
| `banlist [players\|ips]` | BAN リストを表示します | `banlist players` |
| `op <player>` | オペレーター権限を付与します | `op Steve` |
| `deop <player>` | オペレーター権限を剥奪します | `deop Steve` |
| `whitelist add <player>` | ホワイトリストに追加します | `whitelist add Steve` |
| `whitelist remove <player>` | ホワイトリストから削除します | `whitelist remove Steve` |
| `whitelist list` | ホワイトリストを表示します | `whitelist list` |
| `whitelist on` | ホワイトリストを有効にします | `whitelist on` |
| `whitelist off` | ホワイトリストを無効にします | `whitelist off` |

---

## コミュニケーションコマンド

| コマンド | 説明 | 例 |
|---------|-------------|---------|
| `say <message>` | 全プレイヤーにブロードキャストします | `say Server restart in 5 minutes` |
| `tell <player> <message>` | プライベートメッセージを送信します | `tell Steve Check your inventory` |
| `tellraw <player> <json>` | JSON 形式のメッセージを送信します | `tellraw @a {"text":"Hello","color":"gold"}` |
| `title <player> <action>` | 画面にタイトルを表示します | `title @a title {"text":"Welcome!"}` |
| `me <action>` | アクションメッセージを表示します | `me is restarting the server` |

---

## テレポートコマンド

| コマンド | 説明 | 例 |
|---------|-------------|---------|
| `tp <player> <x> <y> <z>` | 指定座標にテレポートします | `tp Steve 0 100 0` |
| `tp <player> <target>` | 別のプレイヤーの位置にテレポートします | `tp Steve Alex` |
| `tp @a <x> <y> <z>` | 全プレイヤーをテレポートします | `tp @a 0 100 0` |
| `spawnpoint <player>` | スポーン地点を設定します | `spawnpoint Steve 100 64 100` |
| `setworldspawn <x> <y> <z>` | ワールドのスポーン地点を設定します | `setworldspawn 0 64 0` |

### ターゲットセレクター

| セレクター | 説明 |
|----------|-------------|
| `@a` | 全プレイヤー |
| `@p` | 最も近いプレイヤー |
| `@r` | ランダムなプレイヤー |
| `@e` | 全エンティティ |
| `@s` | 実行中のエンティティ |

---

## アイテムコマンド

| コマンド | 説明 | 例 |
|---------|-------------|---------|
| `give <player> <item> [count]` | プレイヤーにアイテムを与えます | `give Steve diamond 64` |
| `clear <player> [item] [count]` | インベントリからアイテムを削除します | `clear Steve dirt` |
| `item replace <target> <slot>` | スロット内のアイテムを置き換えます | `item replace entity Steve armor.head with diamond_helmet` |

### よく使うアイテム ID

| カテゴリ | アイテム |
|----------|-------|
| 鉱石 | `diamond`、`iron_ingot`、`gold_ingot`、`emerald`、`netherite_ingot` |
| ツール | `diamond_pickaxe`、`netherite_sword`、`elytra`、`trident` |
| ブロック | `dirt`、`stone`、`oak_log`、`cobblestone` |
| 食料 | `cooked_beef`、`golden_apple`、`enchanted_golden_apple` |

---

## ワールド設定コマンド

### 時間

| コマンド | 説明 | 例 |
|---------|-------------|---------|
| `time set day` | 昼に設定します（1000） | `time set day` |
| `time set night` | 夜に設定します（13000） | `time set night` |
| `time set noon` | 正午に設定します（6000） | `time set noon` |
| `time set midnight` | 真夜中に設定します（18000） | `time set midnight` |
| `time set <ticks>` | 指定したティックに設定します | `time set 0` |
| `time add <ticks>` | 時間を進めます | `time add 1000` |
| `time query daytime` | 現在の時刻を表示します | `time query daytime` |

### 天候

| コマンド | 説明 | 例 |
|---------|-------------|---------|
| `weather clear [duration]` | 晴れにします | `weather clear 1000000` |
| `weather rain [duration]` | 雨を降らせます | `weather rain` |
| `weather thunder [duration]` | 雷雨にします | `weather thunder` |

### 難易度

| コマンド | 説明 |
|---------|-------------|
| `difficulty peaceful` | ピースフル（敵対モブが出現しません） |
| `difficulty easy` | イージー |
| `difficulty normal` | ノーマル |
| `difficulty hard` | ハード |

---

## ゲームルール

`gamerule` でゲームの仕組みを変更します:

| コマンド | 説明 | デフォルト |
|---------|-------------|---------|
| `gamerule keepInventory true` | 死亡時にアイテムを保持します | false |
| `gamerule doDaylightCycle false` | 時間の経過を停止します | true |
| `gamerule doWeatherCycle false` | 天候の変化を停止します | true |
| `gamerule mobGriefing false` | モブによるブロックの破壊を防止します | true |
| `gamerule doFireTick false` | 火の延焼を防止します | true |
| `gamerule pvp false` | プレイヤー同士の対戦（PvP）を無効にします | true |
| `gamerule announceAdvancements false` | 進捗メッセージを非表示にします | true |
| `gamerule showDeathMessages false` | 死亡メッセージを非表示にします | true |
| `gamerule naturalRegeneration false` | 体力の自然回復を無効にします | true |
| `gamerule commandBlockOutput false` | コマンドブロックの出力を非表示にします | true |
| `gamerule sendCommandFeedback false` | コマンドのフィードバックを非表示にします | true |
| `gamerule randomTickSpeed 0` | 作物・植物の成長を無効にします | 3 |
| `gamerule spawnRadius 0` | スポーン地点ちょうどにスポーンします | 10 |

### ゲームルールの確認

```bash
> gamerule keepInventory
keepInventory = false

> gamerule
# すべてのゲームルールを一覧表示します
```

---

## サーバー管理コマンド

| コマンド | 説明 | 例 |
|---------|-------------|---------|
| `stop` | サーバーを正常に停止します | `stop` |
| `save-all` | すべてのワールドデータを保存します | `save-all` |
| `save-off` | 自動保存を無効にします | `save-off` |
| `save-on` | 自動保存を有効にします | `save-on` |
| `seed` | ワールドのシード値を表示します | `seed` |
| `list` | オンラインのプレイヤーを表示します | `list` |
| `setidletimeout <minutes>` | 放置（AFK）キックまでの時間を設定します | `setidletimeout 30` |

### バックアップの手順

```bash
> save-off
Automatic saving is now disabled
> save-all
Saving the game (this may take a moment!)
Saved the game
# ... perform backup ...
> save-on
Automatic saving is now enabled
```

---

## ゲームモードコマンド

| コマンド | 説明 |
|---------|-------------|
| `gamemode survival <player>` | サバイバルモード |
| `gamemode creative <player>` | クリエイティブモード |
| `gamemode adventure <player>` | アドベンチャーモード |
| `gamemode spectator <player>` | スペクテイターモード |
| `defaultgamemode <mode>` | 新規プレイヤーのデフォルトを設定します |

```bash
> gamemode creative Steve
Set Steve's game mode to Creative Mode

> defaultgamemode survival
The default game mode is now Survival Mode
```

---

## エフェクトコマンド

| コマンド | 説明 | 例 |
|---------|-------------|---------|
| `effect give <player> <effect> [duration] [level]` | エフェクトを付与します | `effect give Steve speed 600 2` |
| `effect clear <player> [effect]` | エフェクトを解除します | `effect clear Steve` |

### よく使うエフェクト

| エフェクト | 説明 |
|--------|-------------|
| `speed` | 移動速度の上昇 |
| `slowness` | 移動速度の低下 |
| `haste` | 採掘速度の上昇 |
| `mining_fatigue` | 採掘速度の低下 |
| `strength` | 近接攻撃力の上昇 |
| `instant_health` | 即時回復 |
| `instant_damage` | 即時ダメージ |
| `jump_boost` | 跳躍力の上昇 |
| `regeneration` | 体力の再生 |
| `resistance` | ダメージ耐性 |
| `fire_resistance` | 火炎耐性 |
| `water_breathing` | 水中呼吸 |
| `invisibility` | 透明化 |
| `night_vision` | 暗視 |
| `saturation` | 満腹度の回復 |

---

## 経験値コマンド

| コマンド | 説明 | 例 |
|---------|-------------|---------|
| `xp add <player> <amount>` | 経験値ポイントを追加します | `xp add Steve 1000` |
| `xp add <player> <amount> levels` | 経験値レベルを追加します | `xp add Steve 30 levels` |
| `xp set <player> <amount>` | 経験値ポイントを設定します | `xp set Steve 0` |
| `xp query <player> points` | 経験値ポイントを照会します | `xp query Steve points` |
| `xp query <player> levels` | 経験値レベルを照会します | `xp query Steve levels` |

---

## 高度なコマンド

### execute コマンド

特定のコンテキストでコマンドを実行します:

```bash
# 別のプレイヤーとして実行します
> execute as Steve run say Hello from Steve!

# 指定した位置で実行します
> execute positioned 0 64 0 run summon lightning_bolt

# 条件を満たす場合に実行します
> execute if entity @a[distance=..10] run say Someone is nearby!
```

### スコアボード

値を記録して表示します:

```bash
# スコアボードの目的を作成します
> scoreboard objectives add kills playerKillCount

# サイドバーに表示します
> scoreboard objectives setdisplay sidebar kills

# スコアを設定します
> scoreboard players set Steve kills 10

# スコアを照会します
> scoreboard players get Steve kills
```

### データコマンド

エンティティ/ブロックの NBT データを変更します:

```bash
# プレイヤーデータを表示します
> data get entity Steve

# エンティティデータを変更します
> data modify entity Steve Health set value 20.0f
```

---

## ヘルプコマンド

| コマンド | 説明 |
|---------|-------------|
| `help` | 使用可能なすべてのコマンドを一覧表示します |
| `help <command>` | 特定のコマンドの使い方を表示します |
| `help <page>` | ヘルプページを表示します（1-8） |

```bash
> help tp
/tp <destination>
/tp <location>
/tp <targets> <destination>
/tp <targets> <location>
...
```

---

## エラー処理

### よくあるエラー

| エラー | 原因 | 対処法 |
|-------|-------|----------|
| `Unknown command` | 入力ミスまたは無効なコマンド | スペルを確認するか、`help` を使用してください |
| `Player not found` | プレイヤーがオフライン、または名前が間違っている | プレイヤーがオンラインであることを確認してください |
| `Expected whitespace` | コマンド内のスペースが不足している | コマンドの構文を確認してください |
| `Not a valid number` | 引数の型が間違っている | 正しいデータ型を使用してください |

### サーバー未起動エラー

```bash
$ mcctl rcon myserver
[ERROR] Server 'myserver' is not running
[INFO] Start the server first: mcctl start myserver
```

---

## リファレンス

- mcctl コマンド: [`mcctl rcon`](commands.md#mcctl-rcon)、[`mcctl console`](commands.md#mcctl-console)、[`mcctl exec`](commands.md#mcctl-exec)
- Minecraft コマンド一覧: [Minecraft Wiki - Commands](https://minecraft.wiki/w/Commands)
- Java Edition のコマンド構文: [Command Syntax](https://minecraft.wiki/w/Commands#Syntax)
- ターゲットセレクター: [Target Selector](https://minecraft.wiki/w/Target_selectors)
- NBT 形式: [NBT Format](https://minecraft.wiki/w/NBT_format)
