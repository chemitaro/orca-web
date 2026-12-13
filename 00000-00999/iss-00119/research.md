# 調査：指揮の画面のベルの印（Orca の未読の知らせ）の実現可能性と方式

- 調べた日：2026-12-13
- 対象：Orca v1.4.306（stablyai/orca タグ v1.4.306、commit 67c9a64f。この Mac の `orca --version` と一致）、orca-web main 3babc40
- 書き手：調査の担当（Claude Opus 5.5）。外部の意見（ChatGPT Strict、Gemini Task）は参考として §7 にまとめ、採否の理由を付けた
- 証拠の生の記録：`.workbench/coordinate/bell/evidence.md`（ソースのパスと行、実機の集計）

## 0. 結論（3行）

1. Orca のベルは、エージェントごとの未読（Agents list・Activity の verdict）で、orca-web が既に読んでいる `worktree ps` の `agents[].activity` に入っている（今は捨てている）。R1・R2・R3 は読むだけで実現できる。R4 は、本人が許した `agentActivity.setRead`（`upToTimestamp` 付き）で実現できる。
2. worker のベルは、人間が見る（Orca の画面で前面に表示する、Activity で既読にする、ワークスペースを Mark as read する）か、`agentActivity.setRead` が送られるかのほかでは消えない。統括が `check`・`inbox`・`reads` で読む、統括から送る、worker の次のターン、他のエージェントが会話を読む、のどれでも消えない（§9）。実機では、結べた worker 161 のうち 150 が未読で、そのうち 62 は統括が worker_done を既に読んでいる（未読の経過は中央値 214 時間）。
3. 推奨：worker には Orca のベルを出さない（ただの雑音になる）。頂点（統括）にだけベルを出し、ベル付きの頂点を列の中で上に並べ、頂点のチャットを開いた時点で自動で Orca に既読を送る（`upToTimestamp` は開いたときの `sortAt`）。統括が worker の報告を受け取ったかを俯瞰したいなら、Orca のベルではなく、orca-web が既に読む統括の受け箱の既読（`orchestration inbox` の `read`）から別の印を作れる（§9.4。本人の判断）。

### 本人の決定（2026-12-13。§4〜§6 はこれに合わせて改めた）

- `agentActivity.setRead` の書き込みを許す。
- 既読化は「チャットを開いたら自動」。ボタンでの既読化は作らない。
- 自動の既読は開いた時点で送る。一番下まで見たか・滞在時間・末尾が画面に入っているかは条件にしない。`upToTimestamp` は開いたときに表示した未読の `sortAt` に固定する（追加の決定）。
- 頂点を上に持ち上げるのは、頂点（統括）自身が未読のときだけ。配下の未読は並びに影響しない。
- 今の「新着の点」は、見た目を変えずに意味を Orca のベルに置き換える。
- ベル付きは枠や帯や区分けを作らず、並びの順だけ上にする。
- 頂点（統括）にはベルを付ける。worker にベルを出すかは §9 の結果で本人が決める。

## 1. ベルの印の正体

Orca v1.4.306 のベルは3種類ある（パスは stablyai/orca の v1.4.306 の下）。

| # | 印 | 持ち主・形 | 付く | 消える | 外から読む | 外から既読にする |
|---|---|---|---|---|---|---|
| A | エージェントの未読（Activity の行の塗りのベル、左のレールのベルの点） | レンダラーが `acknowledgedAgentsByPaneKey`（永続の UI 状態）と最新のターンの時刻から決め、`AgentListVerdict` `{listed, status, unread, clearable, sortAt, title, childOf?, foldedChild?}` として 250ms ごとにメインへ公開（`src/shared/agent-status/presentation/agent-list-status.ts:41-62`、`src/renderer/src/components/activity/paired-clients/agent-list-verdict-publisher.ts:18`） | エージェントのターンが終わり（返答し）、まだ見ていない | 窓が前面でフォーカス・そのワークスペースとタブが画面にある・信頼できる入力が離席のしきい値の内、を満たしたとき（`src/renderer/src/attention/on-screen-attention-scan.ts:150-240`、`agent-auto-ack-presence.ts`）。Activity の行のベルを押す。存在が分からないときは消さない | `worktree.ps` の各エージェントの行の `activity`（`src/main/runtime/workspaces/process-listing/runtime-worktree-agent-rows.ts:144`）。キーは paneKey | `agentActivity.setRead {paneKeys, read:true, upToTimestamp?}`（`src/main/runtime/rpc/methods/workspaces/agent-activity-methods.ts:120`） |
| B | worktree の旗 `isUnread`（左のサイドバーのカードの塗りのベル） | メインの worktree meta に永続 | 画面にないタブの端末ベル・エージェントの注意（`src/renderer/src/store/slices/workspace-attention/workspace-attention-slice.ts:128,158`） | ワークスペースが画面に来た・旗を上げたマーカーが全部消えた・Mark as read | `worktree.ps` の各 worktree の `unread`（`src/main/runtime/workspaces/process-listing/runtime-worktree-ps-summaries.ts:172,231`） | `worktree.set {isUnread:false, acknowledgeAttention:true}`（CLI `orca worktree set --worktree <sel> --read`）。ワークスペースの全体が対象 |
| C | タブの帯の点（`unreadTerminalTabs`・`unreadAgentCompletionPanes`） | レンダラーのメモリだけ | A・B と同時 | タブを画面で見る・閉じる・ack | なし | なし |

実機の読み（2026-12-13、`orca worktree ps --json`、読むだけ・集計だけ）：

- 未読のエージェント 153（done 148・working 3・monitoring 1・failed 1）。未読の経過は中央値 281 時間、最大 428 時間。Orca の Activity には古い未読がたまっている。
- 未読の worktree 107。A と B はずれる（未読のエージェントを含む未読の worktree 23、旗のない worktree にいる未読のエージェント 126、エージェントのいない未読の worktree 50）。
- orca-web の頂点 76 と paneKey で突き合わせると、verdict が引けた頂点 66、未読の頂点 3（done_recent 1・sleeping 2）、未読のメンバー 11。指揮の画面に出る数は今は小さい。

A の verdict の形の注意（ソースで確かめた）：

- `sortAt` は Activity の行の `thread.latestTimestamp`（`src/renderer/src/components/activity/paired-clients/agent-list-verdict-tracker.ts:36-46`）。未読になったターンの時刻で、orca-web の `lastActivityAt`（状態の始まりの最大）とは別物。
- 閉じた Chat の終わったターンは `{listed:false, unread:true}`（`sortAt` なし。同 `:202-209`。`state === 'done'` で ack の時刻が `stateStartedAt` より前）。
- `activity` のない行は「分からない」であって既読ではない（窓が公開していない、公開の後に変わった行。`runtime-worktree-agent-rows.ts:50-58`）。

判断：本人の言う「ユーザー向けの返答をするとベルが付き、開いて表示すると消える」は、エージェントの単位で付き・見たら消える A に合う。指揮の画面は頂点（エージェント）の一覧なので、単位も A と一致する。B は worktree の単位で、端末ベルやフォルダーなど A にない理由でも上がり、A とずれる（上の 126・50）。真実の源は A にする。

## 2. R1〜R4 の実現可能性

| 要件 | 判定 | 根拠 |
|---|---|---|
| R1 ベルを付ける | 可能（読むだけ） | A は `worktree ps` の `agents[].activity.unread` で読める。orca-web は既に `orca worktree ps` を 5 秒（見る人がいないとき 30 秒）ごとに読み、`pickPsWorktree`（`src/orca/read-state.ts:305-332`）で `activity` を捨てているだけ。頂点の id は端末なら paneKey と同じ、構造化 Chat は Orca と同じ式の paneKey（`src/state/normalize.ts:86-90`）で結べる。条件：Orca の窓が verdict を公開していること（窓がないと `activity` が付かない）。verdict のない頂点（今は 76 のうち 10。ps の行のない眠った Chat が多いと見るが、内訳は未確認）にはベルを出せない |
| R2 優先して並べる | 可能 | 並べるのは orca-web の中（`src/apex/build.ts:506` の `compareItems`、`web/apexes-view.js:30` の `BOARD_COLUMNS`）。新しさは `activity.sortAt`（Orca の Activity の行の並びと同じ値） |
| R3 Orca で見たら消える | 可能（読むだけ） | Orca が既読にすると verdict が 250ms 以内に公開され、次の `worktree ps`（最大 5 秒）で消える。orca-web の「Orca で開く」の後に本人が Orca の画面を前面で見れば、Orca 自身の規則で消える |
| R4 orca-web で見たら Orca でも消える | 条件つきで可能 | `agentActivity.setRead` が外から既読にする正規の口で、Orca の公式モバイルアプリが「開いているタブが前面でフォーカスのとき、表示した未読の時刻を `upToTimestamp` に付けて」呼ぶ先例がある（`mobile/src/session/tabs/use-mark-viewed-agent-read.ts:11-70`）。permission は orca-web が既に使う `agentSession.send` と同じ `workspace`。本人は書き込みを許した（2026-12-13）。条件：(1) 誤って既読にしない条件を守る（§4.3）、(2) 窓がないときは窓なしの記録に落ちる（`agent-activity-methods.ts:56-97`） |

R4 の `agentActivity.setRead` の副作用（ソースの読み。実機に送っていない）：

- 窓があれば、窓が `acknowledgeAgents(paneKeys, undefined, 'explicit')` を行う（`src/renderer/src/components/activity/paired-clients/activity-paired-client-change.ts:20-36`、`src/renderer/src/store/slices/ui/ui-slice-activity-actions.ts:34-105`）：ack の時刻を記録（永続）、そのペインの完了のマーカー（C の一部）を消す、そのペインの OS の通知を取り下げる（窓があるときだけ）。`upToTimestamp` より新しいターンのあるペインは既読にしない。
- 応答 `{applied:true}` は既読になった証ではない：`upToTimestamp` で外されたペインがあっても、窓が答えれば `applied:true` を返す（`activity-paired-client-change.ts:20-36`、`agent-activity-methods.ts:124-143`）。既読になったかは次の `worktree ps` の verdict で確かめる。
- 既読は、そのペインの「手動で未読に戻した」印も消す（`ui-slice-activity-actions.ts:47-48`）。同じターンを別の端末で未読に戻したのと競合したときの順序は、この RPC では守れない。
- 前面の切り替え、タブやファイルの作成、`navigation` はない（どの経路にもない）。
- 窓が 10 秒で答えないとき・窓がないときは、ホストの marks に記録するだけ（`agent-activity-methods.ts:56-97`。OS の通知は取り下げない）。
- worktree の旗 B は下げない見込み（`acknowledgeAgents` は `settleAttentionRemovedBy` を通らない。`attention-removal-follow-up.ts:125-150` の呼び手に含まれない）。端末ベルの理由のタブのマーカー（`unreadTerminalTabs`）も残る見込み。未確認（実機で送っていない）。
- `agentActivity.setRead` を呼ぶ CLI の命令はない（呼び手はモバイルアプリだけ）。orca-web は Unix ソケットの RPC で送ることになる。

## 3. 方式の選択肢（R4）

| 案 | 中身 | 良い点 | 危険 |
|---|---|---|---|
| (a) `agentActivity.setRead` を書き込みの門に足す（推奨） | `/embed/agent` が「見た」と決めたときに、サーバーの新しい口が paneKey と表示した `sortAt` を `upToTimestamp` にして1回送る（§4.3） | 真実の源が1つ（Orca）。Orca の画面・モバイル・orca-web が同じ状態を見る。先例どおりの使い方 | 方針の変更。誤って既読にすると、本人が Orca で気づく機会を失う（取り消しは `read:false` だが、それは足さない） |
| (b) orca-web だけの既読の記録 | orca-web が「見た時刻」を自分で持ち、表示だけ消す | 書き込みがない。方針を変えない | 真実の源が2つになり、Orca のベルと orca-web のベルがずれる。端末ごと・サーバーの再起動で消える。本人の要望（Orca 側でも既読）を満たさない |
| (c1) 明示の「既読にする」ボタンだけ | 自動で既読にせず、押したときに (a) の RPC を送る | 誤りの既読がない | 本人の要望（開いたら消える）に届かない。手間 |
| (c2) 「Orca で開く」のついでに既読 | 開く口の後に送る | 新しい画面の操作がない | 開いただけで読んだとは限らない。Orca 自身が見たら消すので不要 |
| (c3) `worktree.set --read` | worktree の旗を下げる | CLI がある | ワークスペースの全部のエージェントと通知を既読にする。1つの会話を見ただけでは広すぎる |

推奨は (a)。本人は (a) を、チャットを開いたら自動の形で選んだ（ボタンは作らない。2026-12-13）。(b) は採らない（真実の源が2つになり、本人の R4 を満たさない）。(c3) は使わない。

## 4. 推奨案の中身

### 4.1 読む（R1・R3）

- `src/orca/read-state.ts` の `pickPsWorktree` で `agents[].activity` から `listed`・`unread`・`sortAt` だけを拾う（`title` は本文に近いので拾わない。`status`・`childOf` は orca-web が自分で決めているので要らない）。worktree の `unread` は拾うが表示の判定に使わない（将来の補助）。
- 状態の文書 `orca-web.state/v1` のエージェントに未読の3つの値（未読 `{at: number | null}`・既読・分からない）と取得元を足す（あるいは `extras.ts` の内部の値で運ぶ。頂点の一覧だけが使うなら内部の値で足りる）。取得元 `worktreePs` が古い・窓が verdict を公開していない（`activity` がない）ときは「分からない」とし、ベルを出さない・消さない（前の値を保つ）。
- Orca の決まりに合わせる：Orca のサイドバーは、未読でも今動いている（working・permission）ときはベルを点に下げる（`WorktreeCardStatusSlot.tsx:266-269`）。orca-web も、working・needs_action の頂点では状態の印を主にし、ベルは小さく添える。

### 4.2 並べる（R2）

- 3列（対応が必要・作業中・完了）と段はそのまま。新しい枠・帯・区分け・見出しは作らない。
- 各列の中で、頂点自身が未読の行を先頭にし、未読の中は `activity.sortAt` の新しい順、その後は今の順（`compareItems`）。時刻のない未読（`listed:false`）は、時刻のある未読の後ろ、既読の前。
- 配下（メンバー・worker）の未読は並びに使わない。
- 畳まれた段（以前の完了・眠っている・不明）にある未読の頂点：並びの順だけで上にするには、完了の列の最初の開いた段（「完了」）の一番上に並べる（見出しは作らない。行の段の印はそのまま）。既読になれば元の段に戻る。今の実機では未読の頂点 3 のうち 2 が sleeping で、これをしないと畳まれて見えない（本人の判断 §5-1）。
- 並べ替えは表示の組み立て（`web/apexes-view.js` の `buildApexesView`）で行い、API の `group` は変えない（今の画面は `group` ごとに行を分けるので、`compareItems` だけを変えても畳まれた段の未読は上に来ない。`web/apexes-view.js:325-335`）。
- 選んでいる頂点のベルが消えて行が動いても、選択と iframe は動かさない。
- 今の「新着の点」（`web/apexes-dom.js:110` の `.apex-unseen`、見出しの「新着 n」）は見た目を変えず、意味を「頂点自身の Orca の未読」に置き換える。localStorage の既読（`orca-web.apexes.seen`、10 秒の閲覧の記録。`web/apexes.js:129-182`）は終える。点を出す段は、今の `done_recent`・`done_older` だけから、どの段の頂点にも広げる（Orca は動いている間のベルを点で示す。`WorktreeCardStatusSlot.tsx:266-269`）。古いブラウザに残る `orca-web.apexes.seen` は読まず、消してよい。
- `activity` がない・取得元が古いときは「分からない」とし、点を出さず、前の並びを保つ（未読と決めない、既読とも決めない）。

### 4.3 既読にする（R4。チャットを開いた時点で自動）

本人の決定（2026-12-13 の追加）：チャットを開くと最新の発言が表示されるので、開いた時点で既読を送る。一番下まで見たか・滞在時間・末尾が画面に入っているかは条件にしない。

送る時点：頂点のチャット（`/embed/agent`）を開き、最初の会話の文書を描いたとき。その頂点の未読について1回だけ送る。

残す最小の条件（どれも「開いて表示した」を確かめるためのもの）：

1. 開いたときにページが見えている（`visibilityState === 'visible'`）。隠れたまま開いた（ブラウザーが裏のタブを復元したなど）ときは、初めて見えたときに送る。
2. 表示した会話が、未読のターンまで届いている：描いた会話の文書の `readAt` が `sortAt` より後（§4.4）。会話を読めない・古いときは送らない。
3. 対象は開いた会話のエージェント1つだけ。頂点のチャットを開いても配下は既読にしない。メンバーの会話（`/embed/agent?id=<メンバー>`）を開いたときは、worker にベルを出さないなら送らない（§9.4）。

送る値：`upToTimestamp` は、開いたときに表示した未読の `sortAt` を固定して渡す。開いた後に来た新しいターンは既読にしない（Orca が `upToTimestamp` より新しいターンのあるペインを外す。`activity-paired-client-change.ts:20-36`）。開いたまま新しい未読が来ても、自動で次の既読に進まない。次に開き直したとき（選び直し・ページの読み直し）にまた送る。

送り方：

- 新しい口（仮 `POST /api/activity/read`）。体は `{agentId, sessionKey, observedSortAt}` で、RPC の名前・paneKey・read の真偽は画面に決めさせない。サーバーが最新の状態から paneKey を一意に引き（重複・worktree の不一致・古い取得元は拒否）、同じ会話のセッションかを確かめる。書き込みの守り（Host の完全一致、同じオリジンの JSON、短期のトークン）は送信と同じ。
- 新しい門（仮 `ActivityReadRpc`。`SendRpc` に混ぜない）が通すのは `agentActivity.setRead {paneKeys:[1つ], read:true, upToTimestamp: observedSortAt}` だけ。`read:false`、`agentActivity.clear`・`agentActivity.mark`、`worktree.set`、複数の paneKey、時刻のない要求は通さない。
- `upToTimestamp` に `Date.now()`、開いた時刻、`lastActivityAt`、送る直前に取り直した `sortAt` は使わない。
- 時刻のない未読（`listed:false`、閉じた Chat）は送らない（`upToTimestamp` を決められない）。表示だけ。
- 楽観的にはベルを消さない。送ったら次の `worktree ps` で Orca の verdict が既読になったのを見て消す（`applied:true` は既読の証ではない）。失敗・時間切れ・切断は自動で送り直さない（次に開いたときにまた試す）。再接続の後に古い要求を送らない（Orca のモバイルアプリと同じ）。
- 同じ `(agentId, sortAt)` には、成功・失敗に関わらず、その画面の間は1回だけ送る。
- `method_not_found` なら既読化を止め、表示だけを続ける。
- 記録：送った agentId と sortAt と結果だけ（会話の中身は書かない）。

先例との比べ：Orca の公式モバイルアプリも滞在時間を待たず、開いているタブが前面のときにすぐ送る（`mobile/src/session/tabs/use-mark-viewed-agent-read.ts:24-61`）。本人の決定はこれに近い。

### 4.4 「表示した」を確かめる条件（会話と `sortAt` の対応の代わり）

ターンの id で直接は結べない（verdict は時刻しか持たない）ので、時刻で代える。

- `sortAt` は Activity の行の `thread.latestTimestamp`（`agent-list-verdict-tracker.ts:36-46`）で、未読の出来事の時刻は `stateHistory` の done などの状態が始まった時刻（`activity-pane-events.ts:60-105`）。done のときはターンが終わった時刻に当たる。
- orca-web の会話の文書は、Orca から読んだ時刻 `readAt` を持つ（`src/transcript/normalize.ts:897-907`）。

条件：描いた会話の文書の `readAt` が `sortAt` より後（余裕を 2 秒とる）。ターンが終わった後に Orca から読んだ会話は、そのターンの出力を含む、と見なす。どちらの時刻も同じ Mac の時計（Orca の本体と orca-web のサーバー）。開いたときにまだ動いている（working）エージェントは、未読があっても前のターンの分で、`sortAt` より後に読んだ会話はそれを含むので、同じ条件でよい。

残る危険：Orca が会話の記録を書き終える前に done を出す遅れがあると、最後の発言が欠けたまま既読になる。この遅れは未確認なので、I5 の実機の確かめで `readAt − sortAt` と最後の発言の時刻を記録し、余裕の値を決める。

## 5. 本人が決めること（残り）

1. 畳まれた段（眠っている・以前の完了）にある未読の頂点を、完了の列の「完了」の一番上に並べてよいか（推奨。見出しは作らない）。しないと、眠っている頂点のベルは畳まれて見えない。
2. worker（配下）にベルを出すか（§9。推奨は出さない）。
3. 統括が worker の報告を受け取ったかを俯瞰する印（§9.4）を、ベルとは別に作るか（推奨は作る。ただし別の Issue）。
4. Orca 側の worker の古い未読（今 150）をどうするか：orca-web からは触らない（推奨）。片付けるなら本人が Orca の Activity で「すべて既読」にする。
5. worktree の旗（Orca のサイドバーのカードのベル）は orca-web から既読にしない（推奨。前回のまま）。

## 6. Epic の切り分け案

| Issue | 満たす要件 | 書く範囲 | 依存 | 仮の保証レベル |
|---|---|---|---|---|
| I1 未読の読み取りと正規化 | R1・R3 の土台 | `src/orca/read-state.ts`（`activity` の `listed`・`unread`・`sortAt` だけ）、`src/state/model.ts`・`normalize.ts`（paneKey で結び、未読・既読・分からない と取得元の古さ）、`src/orca/replay/sanitize.ts`、録画の fixture とテスト | なし | standard |
| I2 頂点のベル（新着の点の意味の置き換え）と並び | R1・R2・R3 | `src/apex/model.ts`・`build.ts`（頂点自身の未読と `sortAt`）、`web/apexes-view.js`（列の中の並び、畳んだ段からの持ち上げ、「新着」の数）、`web/apexes.js`・`apexes-dom.js`（localStorage の既読を終える。点の見た目は変えない） | I1、判断 §5-1 | standard |
| I3 既読化の書き込みの口 | R4 のサーバー側 | AGENTS.md の方針の改訂（読む要求のほかに `agentActivity.setRead` の決めた形を許す）、`src/orca/`（新しい門と既読化の処理）、`wiring.ts`、`src/server/app.ts`（新しい口と守り）、記録 | I1 | strict（Orca への新しい書き込み・方針の変更） |
| I4 チャットを開いた時点で自動で既読 | R4 の画面側 | `web/embed/`（開いた時点の判定の純粋な関数：ページが見えている、描いた会話の `readAt` が `sortAt` より後、同じ `(agentId, sortAt)` に1回だけ。開いたときの `sortAt` の固定）、`web/embed/agent-frame.js`（最初の会話の描画の後に1回呼ぶ） | I2・I3 | standard（書き込みは I3 の門を通るだけ） |
| I5 実機での受け入れ | R1〜R4 | 検証用の宛先だけで、`worktree ps` の反映、開いた時点の既読、開いた後の新しいターンが未読のまま残ること、`readAt − sortAt` の余裕、窓のないとき、複数の端末 | I2〜I4 | — |
| （任意）I6 統括の受け取りの印 | §9.4 | `src/orca/read-threads.ts`（`read` を拾う）、`src/apex/team.ts`・`build.ts`、`web/apexes-team-*`・`apexes-live-*` | I1、判断 §5-3 | standard |

ボタンでの既読化は作らない（本人の決定）。前回の I3「配下の未読」（並びと集約）は、配下の未読を並びに使わず、worker にベルを出さない推奨なので外した（判断 §5-2 で出すと決めたら、チームの帯と木の節に点を付ける小さな Issue を足す）。I1・I2 は読むだけで、I3 を待たずに進められる。

## 7. 外部の意見との突き合わせ

相談した相手と条件：

- ChatGPT Strict（Oracle の session `required-strict-github-connector-verificati-1779`、モデル Latest は選択の証拠で確認、推論 Extra High は画面の選択を確かめられず unverified）。GitHub のコネクターで orca-web main 3babc40 と stablyai/orca v1.4.306（67c9a64f）の一致を確かめてから答えた。回答：`chatgpt-run.out`。
- Gemini Task（request_id `orca-web-bell-research-1`、モデル neon、`@Desktop Commander` のチップあり）。orca-web と手元の Orca の複製を読んだ（AGENTS.md だけは読めなかった）。回答：`gemini-answer.md`。リポジトリに変更なし（`git status` が空）。

一致した点（3者とも）：

- 真実の源はエージェントの verdict（`agents[].activity`）。worktree の旗は混ぜない。
- R1〜R3 は読むだけでできる。R4 は `agentActivity.setRead` を `read:true`・1つの paneKey・`upToTimestamp` 必須の狭い門で通す。`read:false`・`clear`・`worktree.set` は通さない。orca-web だけの既読（案 b）は採らない。
- 3列（状態の軸）は変えず、ベルは列の中の並びで効かせる。未読を「対応が必要」へ移さない。
- 再送しない。今の localStorage の「新着の点」は Orca のベルに一本化する。（両者は明示の「既読にする」ボタンの併設も勧めたが、本人はボタンを作らないと決めた。）

外部の意見で採ったもの（ソースで確かめた）：

| 意見 | 出どころ | 確かめ |
|---|---|---|
| `{listed:false, unread:true}`（閉じた Chat、`sortAt` なし）がある | 両方 | `agent-list-verdict-tracker.ts:202-209`、`agent-list-status.ts:41-43` |
| `sortAt` は `thread.latestTimestamp` で、orca-web の `lastActivityAt` で代えてはいけない | ChatGPT | `agent-list-verdict-tracker.ts:36-46`、`src/apex/build.ts:436-448` |
| `applied:true` は既読になった証ではない。ベルは次の `worktree ps` で消す | ChatGPT | `activity-paired-client-change.ts:20-36` |
| setRead は手動の未読の印も消す | 両方 | `ui-slice-activity-actions.ts:47-48` |
| 窓なしの経路では OS の通知を取り下げない | Gemini | `agent-activity-methods.ts:84-97`（marks に書くだけ） |
| 公開の直後の行は `activity` が付かない（`updatedAt > publishedAt`） | Gemini | `runtime-worktree-agent-rows.ts:50-58` |
| `worktree.activate` で旗を下げるのは、host 以外への activate のときだけ | Gemini | `workspace-activation.ts:91-101` |
| `compareItems` だけでは畳んだ段の未読が上に来ない（画面が `group` で行を分ける） | ChatGPT | `web/apexes-view.js:325-335` |
| iframe の中の `visibilityState` は親に従い、CSS で隠しても visible。画面に出ているかは親が確かめる | ChatGPT | MDN の記述（外部の資料。手元では試していない） |
| 会話の SSE と状態の `sortAt` は別々に届くので、自動の既読は、表示したターンと `sortAt` の対応を確かめる契約ができるまで入れない | ChatGPT | `web/embed/agent-frame.js` の読みの経路が別であることは確かめた。`sortAt` と発言の時刻の対応は未確認 |
| 今の「新着」の印はメンバーの iframe を見ていても頂点の id で数えるので、既読化に流用しない | ChatGPT | `web/apexes.js:182` |
| 門は `SendRpc` に混ぜず、既読化だけの門を別に作る。HTTP は `{agentId, sessionKey, observedSortAt}` でサーバーが paneKey を引く | ChatGPT | 設計の判断として採用（送信・承認と取り違えない今の作りに合う） |

採らなかったもの・違うもの：

| 意見 | 出どころ | 採らなかった理由 |
|---|---|---|
| 指揮の画面は幅 900px 以上で先頭を自動で選ぶので、自動選択を既読の条件から外す | Gemini | 誤り。`initialSelection` は `autoPick: false` を返す（`web/apexes-view.js:415-417`、iss-00106 D-03）。古いコメント（同 `:396,410`）を読んだと見る。自動で開く経路は `?apex=` の復元で、こちらを条件から外す |
| 畳んだ段の未読は持ち上げず、見出しに「未読 n」を添えるだけ | Gemini | 本人は「ベル付きを上に」と言っている。持ち上げるのは完了の列の中だけで、対応が必要・作業中の上には来ないので、Gemini の心配（古い未読が指揮の優先を崩す）は起きない。古さは経過の表示で示す |
| `activity` がないときはローカルの「新着」に落とす | Gemini（案の1つ） | 真実の源が2つになる。分からないときは「分からない」として前の値を保つ |
| 配下の未読でも頂点を持ち上げる | ChatGPT | 本人は頂点自身だけと決めた（2026-12-13）。今の実機で配下の未読 11 に対し頂点自身 3 で、配下で持ち上げると、統括が既に扱った作業者の完了で並びが動く（§9 で、worker の未読は統括の読みでは消えないと確かめた） |
| 既読化の門を `SendRpc` に足す | Gemini | ChatGPT の「別の門」を採った。送信の門の許す形を広げないため |
| 滞在時間 3 秒、可視性・フォーカス・`IntersectionObserver`・末尾の表示を条件にする | ChatGPT（Gemini は 2〜3 秒） | 本人が開いた時点で既読と決めた（2026-12-13 の追加）。モバイルの先例も滞在を待たない。開いたときにページが見えていることと、表示した会話が未読のターンまで届いていること（`readAt`）だけを残した |


## 8. 確かめていないこと・危険

- `agentActivity.setRead` は実機に送っていない（禁止の範囲）。副作用（worktree の旗を下げない、端末ベルのタブのマーカーが残る、OS の通知を取り下げる）はソースの読みからの推論。I3・I5 で、検証用の宛先で確かめる必要がある。
- orca-web の Unix ソケットの接続が `agentActivity.setRead` を許されるか（permission `workspace`、`agentSession.send` と同じ）は、ソースからの推論で、送って確かめていない。
- Orca の窓が閉じている・Activity がまだ公開していないとき、`activity` は付かず、ベルは「分からない」になる。窓のないときの setRead はホストの marks に落ちるが、窓が後で開いたときの整合は読んでいない。
- 頂点のうち verdict の引けないもの（今は 10）がある。眠った構造化 Chat（ps の行がない）は Orca の `{listed:false, unread:true}`（閉じた Chat の未読）を `worktree ps` で受け取れない見込み。
- Orca の版の上げで `activity` の形や意味が変わる危険（今の機能も `src/orca/` の決めた項目に閉じているので、変わったら「分からない」に落とす）。
- verdict の `sortAt` と、`/embed/agent` が表示する会話の末尾（発言の時刻）の対応は未確認。§4.4 の代わりの条件（会話の `readAt` が `sortAt` より後）で補うが、記録の書き込みの遅れは I5 で測る。
- 同じターンを別の端末で「未読に戻す」のと orca-web の既読が競合したとき、どちらが勝つかはこの RPC では決められない（setRead は手動の未読の印も消す）。
- `psByPane` は `Map.set` で作るので、同じ paneKey の行が2つあると後の行が勝つ（`src/state/normalize.ts:330`）。読むだけなら害は小さいが、既読化の宛先を引くときは重複と worktree の不一致を拒否する。実機で重複が起きるかは未確認。
- `worktree ps --limit 500` の集計は 532 のうち 500 worktree の分（全体の未読の分布は概数）。
- 開いた時点で既読にするので、開いてすぐ閉じた・別の頂点へすぐ切り替えたときも既読になる（本人の決定で受け入れた）。また、本人の使い方（スマホで見る、複数の窓）で誤りや取りこぼしが出うる。送った記録（agentId・sortAt・結果）で、誤りと取りこぼしを確かめる。

## 9. worker のベルの消え方（追加の調査、2026-12-13）

### 9.1 仕組み（ソースの事実。Orca v1.4.306）

- Activity の未読は、そのペインの出来事（`stateHistory` の done などの状態の始まり）の時刻が、そのペインの既読の時刻 `acknowledgedAgentsByPaneKey[paneKey]` より新しいこと（`src/renderer/src/components/activity/events/activity-pane-events.ts:89`、既読の時刻の出どころ `activity-event-builder-sources.ts:63`）。worker も統括も同じ規則で、構造化 Chat と端末の区別もない。
- 既読の時刻を書くのは、レンダラーの `acknowledgeAgents`（`src/renderer/src/store/slices/ui/ui-slice-activity-actions.ts:34`）と、ホストの Activity の marks（`agentActivity.mark`、窓のないときの `agentActivity.setRead`。`src/main/runtime/client/activity-marks/activity-mark-registry.ts`）だけ。ペインがなくなると、その記録ごと消える（`agent-status-drop-reducer.ts:62-72`）。
- `acknowledgeAgents` を呼ぶのは、どれも人間の画面の操作か paired client の既読：画面で見る（`src/renderer/src/attention/agent-auto-ack-surfaces.ts:72`）、Activity で選んだ行（`ActivityPrototypePage.tsx:297-308`）、Activity の「既読にする」（`activity-thread-hover-card-summary.tsx:84`、`activity-thread-actions.ts`）、ワークスペースの Mark as read（`workspace-attention-slice.ts:277`。そのワークスペースの全部のエージェント）、ダッシュボード（`AgentDashboardDrawer.tsx:54`、`useDashboardPopoutBridge.ts:126`）、知らせから端末のペインへ移る（`focus-terminal-pane-event.ts:72-74`）、paired client の `agentActivity.setRead`（`activity-paired-client-change.ts:35`）。
- orchestration の側（`src/main/runtime/orchestration/`、`src/main/runtime/rpc/methods/orchestration/`、`src/cli/`）には、既読の時刻・Activity の marks・`agentActivity.*` に触れるところが1つもない（`rg` で該当なし）。統括の受け箱の既読（メッセージの `read`）は orchestration のデータベースの中だけの値で、Activity の未読とつながっていない。
- `agentSession.acknowledgeAttention` は OS の知らせを取り下げるだけで（`runtime-service-command-surface.ts:163-172`、`runtime-client-ipc-bridge.ts:93-99`）、Activity の未読を下げない。

### 9.2 問いごとの答え

| # | 出来事 | worker のベル | 根拠 |
|---|---|---|---|
| 1 | 統括（親）が worker のメッセージを読む：`orchestration check`（`--peek` の有無）、`inbox`、`reads`、`worker-read`・`worker-show`、`wait` | 消えない | orchestration の既読はメッセージの `read` だけで、Activity の既読の時刻に触れない（9.1）。実機：統括が worker_done を既に読んだ（`read` が真）のに未読の worker が 62 |
| 2 | 親から worker へ送る（`send`・`reply`）、worker が次のターンを始める | 消えない | 新しいターンは新しい出来事を足すだけで、古い出来事の未読は既読の時刻が進むまで残る（`activity-pane-events.ts:89`）。動いている間、Orca のサイドバーはベルを点に変えるだけ（`WorktreeCardStatusSlot.tsx:266-269`）。実機：未読の worker のうち dispatched（動いている）が 6 |
| 3 | worker のメッセージが親に届く（`worker_done`・`ask` の配達、親が起こされる） | 消えない | 配達も起こすのも orchestration の中だけ（9.1）。実機：未読の worker 150 のうち dispatch が completed（worker_done が記録済み）のものが 143 |
| 4 | 他のエージェント（親でない）が読む：`terminal read`、`agent read`、`nativeChat.readSession`、`agentSession.history`、orca-web の会話の読み | 消えない | 読む RPC はどれも既読の時刻を書かない（9.1 の書き手の一覧に入らない） |
| 5 | worker が終わる・止まる・タブが閉じる（`worker-stop`、teardown、settled） | 条件つき：既読にはならない。端末のタブが閉じてペインの記録が消えると、行ごと消えるのでベルも見えなくなる。構造化 Chat は閉じても `{listed:false, unread:true}` として残りうる | `worker-stop` は worker の端末を閉じる（`orca orchestration worker-stop --help`）。タブを閉じるとペインの状態と既読の記録を消す（`agent-status-drop-reducer.ts:34-72`）。閉じた Chat の未読（`agent-list-verdict-tracker.ts:202-209`）。実機：terminalState が released なのに未読の worker が 1、retained で未読が 145 |
| 5' | `childOf`・`foldedChild`（親の下に畳まれる） | 消えない（畳んでも未読はそのまま） | `foldedChild` は verdict に印を足すだけで `unread` を変えない（`agent-list-verdict-tracker.ts:186-199`）。Orca の Agents list は、終わった子を既定で隠す（`use-agent-pane-threads.ts:187-195`。「Show child agents」を入れたときだけ出る）ので、人間の目にも入らず、既読にする機会がない |
| 6 | 人間が Orca の画面で見る | 消える（条件つき） | worker のタブを前面で表示し、フォーカスと在席の条件を満たす（`on-screen-attention-scan.ts:150-240`）。統括のタブを見ても、別のタブの worker は既読にならない（見ている対象だけを既読にする。`agent-auto-ack-surfaces.ts:38-73`）。Activity で行を選ぶ・既読にする、ワークスペースの Mark as read でも消える |

まとめ：worker のベルを消せるのは、人間（Orca の画面、Activity、ワークスペースの Mark as read、モバイルアプリ）と、`agentActivity.setRead` を送るクライアント（本人の決定で orca-web も加わる）だけ。統括や他のエージェントのどの読み・送り・配達でも消えない。

### 9.3 実機の集計（2026-12-13、読むだけ・集計だけ）

読んだもの：`orca worktree ps --json --limit 1000`（worktree 532 の全部、エージェントの行 228）、`orca orchestration worker-list --full`（17 ページ、worker 1,625 の全部）、未読の worker のいる Run 13 の `orchestration inbox --run <id> --limit 1000 --full`（メッセージ 1,948。本文は読まず、type・from_handle・read・created_at だけ）。

- worker と結べた行：161（構造化 Chat は worker の `resource.endpointIncarnation` の `structured:<session>` と行の paneKey、端末は `agentTerminalHandle` と行の address で結んだ）。
- そのうち未読：150（93%）。全部が構造化 Chat。既読（または未掲載）は 11。
- 未読の worker の dispatch の状態：completed 143、dispatched 6、failed 1。terminalState：retained 145、active 4、released 1。
- 未読の経過（`sortAt` から）：中央値 283 時間、最大 428 時間。
- 統括の受け箱と結べたもの（worker_done の from_handle と worker の `agentTerminalHandle`）：62。62 のすべてで、統括は worker_done を既に読んでいる（`read` が真）。その 62 の未読の経過は中央値 214 時間。62 のうち 60 は、worker_done がその未読のターンの後に届いている（統括が受け取った後も未読が残っている）。
- 13 の Run の worker_done 406 は、すべて `read` が真。
- Orca 全体の未読のエージェント（前回 153）のほとんどは worker で、頂点（統括）自身の未読は 3 だった（前回の集計）。
- 限り：受け箱の読みは Run ごとに 1,000 件までで、worker の端末の handle が使い回されたものは結べないので、残りの 88 は「受け取ったか」を確かめていない。`childOf` が付いた未読の worker は 8（親の結びつきが Activity では弱い）。

### 9.4 推奨

- worker には Orca のベルを出さない。本人の言う「人間が開かない限りベルが付き続けるなら、ただの雑音」に当たる：統括がどう読んでも消えず、実機でも結べた worker の 93% が未読のまま、半月近く残っている。Orca 自身も、終わった worker を Agents list で既定で隠している。
- そのため、頂点のチャットの自動の既読（§4.3）は頂点のエージェントにだけ送る。メンバーの会話を開いたときも送らない（worker の未読を orca-web から片付けても、本人に見える効果がなく、Orca 側で本人がまとめて片付ける判断を奪うだけ）。
- 本人の本当の狙い（「worker が出したメッセージを統括が見ているか」を俯瞰したい）は、Orca のベルでは満たせない。代わりに、orca-web が既に読んでいる統括の受け箱（`orchestration inbox --run <id> --full`。`src/orca/read-threads.ts`）のメッセージの `read` を拾えば、worker ごとに「統括がまだ読んでいない報告がある」印を作れる。`read` は統括が `check`（`--peek` なし）で読むと真になる（orca-web の読みは `--peek` と `inbox` だけなので、印のために既読にしてしまうことはない）。これはベルと別の見た目にし、別の Issue（§6 の I6）にする。本人の判断（§5-3）。
- 今の Orca 側にたまっている worker の未読（150）は、orca-web からは触らない。片付けたいときは、本人が Orca の Activity で「すべて既読」にする。
