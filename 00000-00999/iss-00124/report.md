---
種別: レポート（Issue）
ID: "iss-00124"
関連GitHub: ["#124"]
最終更新: "2026-12-14"
依存: ["requirement.cue", "design.cue", "plan.cue"]
---

# Result Summary

詳細: [Report Guide](../../../docs/authoring/report.md)

## レビュー記録

2026-12-14 Phase A、iss-00124、基点 e4d5587f02e41c388143256981a8eb0a10beb85d。spec-dock scope check は errors=0、warnings=0。review-run run --kind spec、anthropic claude-opus-5-5 / high、round 1 合格（exit 0、validate-review valid=true、P0/P1/P2/P3 は 0/0/1/0）。課金指定なし。結果は作業ツリーの `.workbench/spec-review/iss-00124/round-1.json` と `round-1.check.json`。レビュー前後で Git の作業ツリーは clean、digest と仕様の SHA-256 は一致。

| 合格時の文書 | SHA-256 |
|---|---|
| requirement.cue | d12ec0bc4135a7e9e77b56f0a945a135850e69011f8d6c54a4051b1eb02bacfb |
| design.cue | 99ef7cb1d1713b537c3dc50f92277c8609420ab08992fce38c33ea74220cbd9e |
| plan.cue | 127205f0b3ff4209cbbeea1ca795424e49642d6bb77bad6f05ee2f8dc2a6c38f |

表示は指揮画面に限定。実測では本拠5件すべてで list に行がなく worktree_not_found、読み取り RPC では正しいタブを選択できた。Git の作業先は一覧にあり失敗は未再現。ps の git では botHome が省略される例も確認した。

Orca 1.4.309 の worktree.activate は resolveGitWorktreeSelector と repo を必要とし、タブ単独の選択は別 workspace の Chat では画面側で捨てられる。Orca 本体で既存の folder を解決し、指定端末でその workspace へ切り替える対応が必要と判断した。実機の前面切替は未実施。P2 は本体拒否時に既存の失敗分類で「タブが閉じられていました」と表示されうる点。参考指摘として残す。実装・全試験・実画面の確認はこのレビューの対象外。

## 実装の記録（Phase B、impl、Opus 5.5 / medium）

開始 e4d5587。基準：npm test 1543 合格、npm run lint は npm ci 後に合格（npm ci 前は biome なしで 127）。記録 `.workbench/implement/iss-00124/start.md`。

- S-01（abb5a58）：`ReadOnlyOrcaCli` に正確な `['bot','list']` だけを許し、`read-bots.ts`（`parseBotList`・`createBotReader`）、ps の `botFacts`（absent・invalid・value）、録画の自由文に bot・specialty・lastAsked・lastSaid。Red（モジュールなし）→ Green。`node --test test/orca/bot-display.test.ts test/orca/orca-cli.test.ts test/orca/open-gates.test.ts test/orca/sanitize.test.ts test/orca/read-state.test.ts` 49 合格、`npm run lint` 合格。逸脱：git-autocommit の文に `Refs #124` が入らない（履歴を書き換えないため後から足さない。PR で関連付ける）。
- S-02（0b9ae84）：`src/apex/bots.ts` の `resolveBotAttribution`（本拠・仕事・無効な worktreeId の集合）、`StatePoller` の `bots` 読み手（slow の readState 可の周回ごとに1回、待たない、重ねない、周回番号と runtimeId で古い完了を捨てる、失敗・利用不可・切断・stop で捨てる、成功から 120 秒以上で使わない）、`snapshotWithExtras` で接続中かつ ps が新しく完全なときだけ `extras.bots`。`wiring.ts` に 2 秒の `botCli`。Red（8 失敗）→ Green。`node --test test/state/bot-display.test.ts test/state/poller.test.ts test/state/activity-read.test.ts test/orca/wiring.test.ts test/apex/extras.test.ts` 58 合格、`npm run lint` 合格。
- S-03（f8b522b）：`ApexItem`・`UnlinkedAgentItem` に任意の `bot`（本拠の chat-tab は tabs が新しく完全なときだけ `{kind:'chat',name,specialty}`、ほかの帰属は `{kind:'work',name}`）、`ApexTeamNode` に任意の `botName`（直接の帰属が先、指定なし・閉じた Dispatch は tabs・workers・tasks・runs が新しいときだけ頂点の名を引き継ぐ、無効な worktree では引き継がない）。実装を先に書き、テストで確かめた（パイプラインのテストは時計を固定）。`node --test test/apex/bot-display.test.ts test/server/apexes-api.test.ts test/server/summary-api.test.ts test/apex/*.test.ts` 108 合格、`npm run lint` 合格。/api/state と要約に bot・役割が出ないこと、追加の鍵を除いた /api/apexes が同一であることを確かめた。
- S-04（65e8ac2）：`web/apexes-bot-view.js`（`botView`・`botTagOf`）、`baseRow` で Chat を「名前 · 題名」（右の見出しも同じ。API の題名・通知・`openTargetOf` は不変）、`renderRow` はプロジェクト不明の位置に `bot-chip`（「bot: 名前」と役割の先頭行、title に名前と全文）、実在の project と仕事の行は project を残して札を添える。稼働の木とチームの帯の状態行に名前だけの小札。`style.css` で札の min-width:0・上限・1行省略、札のある節の行だけ折り返し。Red（botView なし）→ Green。`node --test "test/web/apexes*.test.ts" test/web/activity-read.test.ts test/server/routes.test.ts` 161 合格、`npm run lint` 合格。合成ページ（`.workbench/implement/iss-00124/preview.html`、実機の Orca に接続しない、iframe で幅固定）で 390・899・900・1280px を、選ぶ前と後で確認：札と操作（Open、新しいタブ、← 一覧、詳細）の重なり 0、横のはみ出しなし、札の title に全文、選んだ後の見出しは「Alpha · Home」。390px は行の Open を出さない従来どおりで、長い名前・役割は末尾で省略。最初の確認で稼働の木の札がモデルの札を押し縮めたため、札のある節の行だけ折り返すようにした。
- S-05（e164777）：`OpenService` に、一覧が完全（明示の truncated=false、totalCount 一致）で一致0件、要求が `folder:<小文字 UUID>` と `chat:agent-session:<sessionId>` の組のときだけの経路。`worktree ps --limit 1000`（完全・その id がちょうど1行・folder-workspace・botHome 真・空でない bot）と生のタブ（tabId がちょうど1つ・agent-session・sessionId 一致・`chooseTarget` も同じ tab-activate）で確かめ、崩れたら書き込みの前に止める（CLI 失敗 orca_error、形・切れ unknown_shape、非該当・重複 worktree_not_found、タブ不一致 target_gone、runtime 不一致 runtime_changed）。以降は従来の `#send`（worktree.activate 成功時だけ session.tabs.activate、host は raise）。README・AGENTS.md に反映。Red（新しい 4 件が失敗）→ Green。`node --test test/orca/open.test.ts test/orca/open-target.test.ts test/orca/open-gates.test.ts test/server/app.test.ts test/web/apexes-view.test.ts` 76 合格。

### 全体の確認（e164777）

`npm test` 1577 合格・0 失敗、`npm run lint` 合格、`npm run build` 合格（記録 `.workbench/implement/iss-00124/final-test.log`）。

### D-06：本体の前提と受け入れ

- fake での対応版：host・clients とも worktree.activate → session.tabs.activate を各1回、同じ folder と指定の Chat に送り成功（screen=unverified）。
- fake での非対応版：worktree.activate が拒まれる（selector_not_found → target_gone、ほかの誤り → orca_error、method_not_found → unsupported、時間切れ → unconfirmed）と成功にせず、タブの選択を送らない。後段の失敗・時間切れも送り直さない。
- 実画面：未確認（Phase B は実機で Open しない）。Orca 1.4.309 の本体は `worktree.activate` が `resolveGitWorktreeSelector` と repo を要し folder を解決しないと仕様の調べにあり、現行版では本拠の Chat の Open は失敗を返すと見込む（成功を断定しない）。本体に要る変更：`worktree.activate` が `id:folder:…` を既存の folder として解決し、指定の navigation の画面をその workspace に切り替えてから Chat を選べること。
- 仕様レビューの P2（本体拒否時に既存の分類で「タブが閉じられていました」と出うる）は既存の分類を保つ設計（D-05）のため変えていない。

## Phase C：最終品質ゲート

- キャンペーン：`.workbench/final-quality-gate/iss-00124/`（範囲 e4d5587..c83fe06、standard、合否担当 review-run・GPT-6.3 Astra / medium、second_opinion none）。
- attempt 01（e164777）：P1 3件。FQG-001 実際の tabs の読みが欠けても本拠 Chat の札が出る → ポーリングが `BotExtras.tabsComplete` を決め、偽なら chat を省く。FQG-002 ps に行のない稼働中の節に頂点の Bot を引き継ぐ → `unattributed`（一意な行で指定なし）と節の `closedDispatch` を区別し、継承は指定のない行と workspace の行のない閉じた Dispatch に限る（既存試験の d3 の state を Orca の終了状態 'succeeded' に直した）。FQG-003 本拠の Open の ps 失敗文に CLI の error.code が入る → 固定文 'worktree ps failed'。修正コミット c83fe06。
- attempt 02（c83fe06）：合格（P0・P1・P2・P3 なし、前回の3件は closed）。同じコミットで `npm run lint`・`npm test`（1579 合格・0 失敗）・`npm run build` が exit 0。
- 実機の Open と頂点を選ぶ操作は行っていない。画面のスクリーンショットは統括が撮る。Orca 本体の folder の `worktree.activate` 対応は残る。
