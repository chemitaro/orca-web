---
種別: research
ID: "20261201t000948z-research"
タイトル: "Orca のモデルと推論レベルの取得元の調べ"
状態: "final"
作成者: "iwasawayuuta"
最終更新: "2026-12-01"
親: ["iss-00114"]
template: "research"
authority: "evidence"
derived_from: []
reflected_to: ["requirement.cue", "design.cue", "plan.cue"]
---

# 20261201t000948z-research Orca のモデルと推論レベルの取得元の調べ

## Question

- 指揮の画面（`/apexes`）と `/embed/agent` に、各エージェントのモデル名と推論レベル（effort）を出すとき、Orca のどこから、どのエージェントの種類について値を読めるか。
- 読む費用（時間・量）と、読むことの副作用はどうか。

## Source

- 確認日：2026-12-01。この Mac の Orca（`/Applications/Orca.app`、本番の runtime）。タスク担当（Claude Code、Opus 5.5）が読むだけの RPC で確かめた。会話の本文・プロンプトは出していない（キー名・モデルの id・件数・時間だけを見た）。
- orca-web の main（828ac3d）の `src/orca/read-state.ts`・`src/state/normalize.ts`・`src/state/model.ts`・`web/embed/agent-view.js`・`web/apexes-dom.js`。
- Orca のアプリの中の main プロセスの JS（`app.asar.unpacked/out/main/chunks/structured-agent-session-*.js`）の RPC の定義。

## Findings

### 1. 今の orca-web が持っている値（`/api/state` の `agents[].model`・`effort`）

`ReadingFact` で、取得元は次の3つだけ。

| 取得元 | 項目 | 対象 |
| --- | --- | --- |
| tabs | `agentStatus.model`（last-observed） | 端末のタブ。今の Orca ではほぼ出ない |
| tabs | `agentStatus.providerSession.effort`（current-selection） | 端末のタブの Claude Code |
| workerLaunch | `startOptions.launch.effective/requested.model/effort` | Orca の worker（Dispatch）だけ |

2026-12-01 の常駐（8791）の `/api/state`（146 エージェント）での埋まり方：

- model あり 57（ほぼ全部 worker の起動の値。`claude-opus-5-5`・`claude-fable-5-2`・`gpt-6.2-sol`・別名の `opus`・`fable`）。
- model なし 89：
  - chat-tab（構造化 Chat）で worker でないもの 15：取得元なし（`no-source`）。**統括（頂点）の多くはここ**。
  - chat-tab で worker のもの 23：起動の値が `not-provided`。
  - terminal-tab 51：`agentStatus.model` が `not-provided`。effort は Claude Code の一部だけ。
- 画面：`/embed/agent` は「詳細」（畳んだ details）の中に「モデル」「推論」の行があるだけ。指揮の画面には出ていない（行の meta に agentType の文字があるだけ）。

### 2. 構造化 Chat の今の選択：`agentSession.options`（読む RPC）

- Orca の RPC `agentSession.options`（permission `workspace`、引数 `{ sessionId }`）。定義は `readOptions(sessionId)` を呼び、`sessionNeverStarted` を添えて返すだけ。書き込みの処理は見当たらない。
- 応答の形（キー）：`current`、`models`、`listedModelIds`、`fastModeSupport`、`canSwitchAccount`、`forkSupport`、`rewind`、`conversationCommands`、`compactInstructions`、`acceptsImages`、`reportedThreadGoal`、`contextUsage`、`sessionNeverStarted`（provider によって一部が欠ける）。
- `current`：`model`、`effort`、`fastMode`（Claude・Codex）、`serviceTier`（Codex）、`confirmed`（確かめた項目）、`defaulted`、`acceptedInputSources`（`saved`・`policy` など）、`permissionMode`。
- `models[]`：`{ id, label, isDefault?, efforts: [{ value, label }] }`。表示名の表になる（例 `claude-opus-5-5` → `Opus 5.5`、`gemini-4-neon` → `Gemini 4 Neon`、effort `xhigh` → Claude は `Extra high`・Antigravity は `Extra`）。Codex は `efforts: []`。
- `current.model` が報告されていないとき、Orca は `current.model` を `""` にし、`models` の先頭に `{ id: "", label: "Model not reported" }` を足す（`readsWithoutModel` でない呼び手）。
- 実測（4セッション）：

| provider | chat の状態 | current.model | current.effort | 時間 |
| --- | --- | --- | --- | --- |
| claude | working | claude-opus-5-5 | medium | 4 ms |
| claude | done | claude-opus-5-5 | medium | 8 ms |
| antigravity | working | gemini-4-neon | medium | 4 ms |
| codex | working | gpt-6.2-sol | xhigh | 3 ms |

- 止まった（done）セッションでも読めた。眠っている（プロセスのない）セッションで状態を変えないかは、実装の実機の確かめで見る（provider によっては `readOptions` が provider のプロセスへ要求を出す作りがある：`Dy(this.session(...), requestTimeoutMs)`）。
- 構造化 Chat のタブは 92（2026-12-01）。provider は claude・antigravity・codex。

### 3. 採らなかった取得元

- `session.tabs.listAll` の構造化 Chat のタブ：`chatStatus`（`state`・`workingMode`・`mainAgent` など）に model・effort はない。
- `agentSession.history`：ページの `submissions[].options`（`model`・`effort`・`fastMode`）と `items[].body.contextUsage.used.model` に値があるが、ページの範囲の中の送信だけ（`limit: 1` では submissions が 0）。送信の後でモデルを切り替えた場合も追えない。
- `nativeChat.readSession`（端末の記録）：model・effort の項目はない（ツールの入力の中の `model: haiku` などだけ）。
- 端末のタブの `agentStatus`（4タブ）：`model` は 1、`providerSession.effort` は 3。端末の Claude Code の今の model を確かに読む口は見つからない。

### 4. Orca の RPC の一覧（`agentSession.*`、抜粋）

`agentSession.options`・`agentSession.modelCatalog`（カタログの取得。workspace の読み・取得の要求を出すので使わない）・`agentSession.history`・`agentSession.item`・`agentSession.agents` ほか。`agentSession.setOption` は書き込みで使わない。

## Reflection

- 構造化 Chat は `agentSession.options` の `current.model`・`current.effort`・`fastMode` を current-selection として読む（design D-01）。表示名は同じ応答の `models[]` の label から作る（D-02）。
- 端末と worker は今の取得元のまま。読めないものは「不明」と正直に出す（R-04）。
- 眠っているセッションへの副作用は計画の実機の確かめ（T-09）で確かめる。
