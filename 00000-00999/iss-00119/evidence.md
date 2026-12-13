# 証拠のまとめ（Claude の読み。外部の相談に渡す材料）

Orca のソース：stablyai/orca タグ v1.4.306（commit 67c9a64fce18593e1e1f1e6d98c9d6c72361a3e3）。この Mac の `orca --version` も 1.4.306。
orca-web：chemitaro/orca-web main 3babc40666bdf904ee6ffeaa30b2e570b69e5108。

## Orca のベルの印は3種類ある（ソースの事実）

1. ワークスペース（worktree）の旗 `isUnread`（サイドバーのカードの塗りのベル）
   - 描画：`src/renderer/src/components/sidebar/workspace-card/surface/WorktreeCardStatusSlot.tsx:268`（`showsUnreadBell = isUnread && !(working|permission)`）。
   - 上げる：`src/renderer/src/store/slices/workspace-attention/workspace-attention-slice.ts:128`（`markTerminalBell`：画面にないタブの端末ベル）、同 `:158`（`markAgentAttentionUnread`：エージェントの完了など）。どちらも `markWorkspaceUnreadFlag`（`workspace-unread-flag.ts:27`）。メインの worktree meta に永続（`persistPassiveWorktreeMetaForOwner`）。
   - 下げる：ワークスペースが画面に来た（arrival）・その旗を上げたマーカーが全部消えた・「Mark as read」。メイン側でも `src/main/runtime/workspaces/startup/workspace-activation.ts:98`（worktree を activate すると `isUnread: false`）。
   - 外から読む：`worktree.ps` の各 worktree の `unread`（`src/main/runtime/workspaces/process-listing/runtime-worktree-ps-summaries.ts:172,231`）。
   - 外から下げる：`worktree.set`（`isUnread:false, acknowledgeAttention:true`。`src/main/runtime/rpc/methods/workspaces/worktree-set-method.ts`）。CLI は `orca worktree set --worktree <sel> --read`（`src/cli/workspaces/worktree-unread-flag.ts`）。ワークスペース全体の注意を既読にする。

2. エージェント（Agents list・Activity）ごとの未読 `AgentListVerdict.unread`（Activity の行の塗りのベル、Activity のレールのベルの点）
   - 型：`src/shared/agent-status/presentation/agent-list-status.ts:41-62`（`{listed:true,status,unread,clearable,sortAt,title,childOf?,foldedChild?}`。`sortAt` は行の新しさ）。
   - 決めるのはデスクトップの窓（レンダラー）。`acknowledgedAgentsByPaneKey`（永続の UI 状態）と最新のターンの時刻で決め、250ms ごとにメインへ公開（`src/renderer/src/components/activity/paired-clients/agent-list-verdict-publisher.ts:18`）。
   - 外から読む：`worktree.ps` の各エージェントの行の `activity`（`src/main/runtime/workspaces/process-listing/runtime-worktree-agent-rows.ts:144`）。キーは paneKey。窓が公開していなければ付かない。`session.tabs.*` の `unread`/`unreadAt` は clientKind が mobile のときだけ（`src/main/runtime/rpc/methods/session-tabs/session-tab-unread-projection.ts:48`）。
   - Orca 自身の「見たら既読」：窓が前面でフォーカス・ワークスペースとタブが画面にある・信頼できる入力が離席のしきい値の内にある、を満たすと `acknowledgeAgents`（`src/renderer/src/attention/on-screen-attention-scan.ts:150-240`、`agent-auto-ack-presence.ts`）。存在が分からないときは既読にしない（"Unknown presence must not clear unread attention."）。
   - 外から既読にする：`agentActivity.setRead`（`src/main/runtime/rpc/methods/workspaces/agent-activity-methods.ts:120`。params `{paneKeys[1..500], read:boolean, upToTimestamp?}`、permission `workspace`）。窓があれば窓が `acknowledgeAgents(paneKeys, undefined, 'explicit')`（`ui-slice-activity-actions.ts:34`：ack の時刻を記録、そのペインの完了マーカーを消す、OS の通知を取り下げる）。窓がなければホストの marks に記録。`upToTimestamp` より新しいターンのあるペインは既読にしない。前面の切り替え・タブの作成・navigation はない（ソースの読みから）。
   - 先例：Orca の公式モバイルアプリが、開いているタブの未読のエージェントを、画面にフォーカスがありアプリが前面のときだけ `agentActivity.setRead {paneKeys:[pk], read:true, upToTimestamp: unreadAt}` で既読にする（`mobile/src/session/tabs/use-mark-viewed-agent-read.ts:11-70`）。再接続の後に再送しない。

3. タブのマーカー（タブの帯の点。`unreadTerminalTabs`・`unreadAgentCompletionPanes`）：レンダラーのメモリだけ。外から読む口はない。

- `sidebarInputs.reportView`（クライアントの見ている画面を伝えて旗を上げさせない）は、出荷版で切られている機能（`src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1`「off in shipped builds」）の下にある。

## 実機の読み（2026-12-13、読むだけ。集計だけ）

- `orca worktree ps --json --limit 500`：worktree 500（全 532、truncated）、`unread` の worktree 107。エージェントの行 227、`activity` あり 227、listed 172、`activity.unread` 153（done 148・working 3・monitoring 1・failed 1）。未読の経過は中央値 281 時間、最大 428 時間（古い未読がたまっている）。
- worktree の旗とエージェントの未読はずれる：未読のエージェントを含む未読の worktree は 23、旗のない worktree の中の未読のエージェントは 126、旗はあるがエージェントのない worktree は 50。
- orca-web の頂点の一覧（`/api/apexes`）と突き合わせ：頂点 76（sleeping 62・done_older 5・done_recent 5・working 4）、paneKey で verdict が引けた頂点 66、未読の頂点 3（done_recent 1・sleeping 2、経過 10・14・181 時間）、未読のメンバー 11。

## orca-web の今の形（このリポジトリ）

- `worktree ps` は CLI で読む（`src/orca/read-state.ts:493`）。`pickPsWorktree`（`:305-332`）が決めた項目だけを拾い、`unread` と `agents[].activity` は捨てている。
- RPC は `ReadOnlyRpc` の許す一覧 `READ_METHODS`（`src/orca/rpc.ts:192`）だけ。書き込みは `src/orca/send-gates.ts` の決めた形だけ（AGENTS.md の方針：Orca には許された操作のほかは読む要求だけを送る）。
- ポーリング：`worktreePs` は fast の組（見ている人がいれば 5 秒、いなければ 30 秒。`src/state/poller.ts:42-57`）。
- 頂点の並び：`src/apex/build.ts:506` の `compareItems`（段の順、次に lastActivityAt の新しい順）。画面の列は `web/apexes-view.js:30` の `BOARD_COLUMNS`（対応が必要・作業中・完了。完了の列の下に以前の完了・眠っている・不明・結べないを畳む）。
- `/embed/agent` は iframe。見えない状態が 30 秒続くと SSE を止める（`web/embed/visibility-gate.js`）。指揮の画面では、頂点を選ぶと右のペインに iframe を作る（`web/apexes-dom.js` の `mountAgentFrame`）。
