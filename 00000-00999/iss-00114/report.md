---
種別: レポート（Issue）
ID: "iss-00114"
関連GitHub: ["#114"]
最終更新: "2026-12-01"
依存: ["requirement.cue", "design.cue", "plan.cue"]
---

# Result Summary

詳細: [Report Guide](../../../docs/authoring/report.md)

## Outcome

## Verification

## 実装の記録

- 基準（開始のコミット 828ac3d）：`npm run lint` exit 0、`npm test` 1428 pass・0 fail、`npm run build` exit 0。既存の失敗なし。
- S-01（コミット f974457、2026-12-01）：`agentSession.options` の読み（`src/orca/read-chat-options.ts`）、`READ_METHODS` への追加、セッションごとの記録と読む順（`src/state/chat-options-cache.ts`）、ポーラーでの読みと取得元 `chatOptions`（文書の stale は `DOCUMENT_STALE_SOURCES`、接続の判定から除く）、`wiring.ts` の `pollerReaders` を main.ts が使う。
  - 確かめ：`node --test test/orca/read-chat-options.test.ts test/state/chat-options-cache.test.ts test/state/poller.test.ts test/orca/rpc.test.ts test/orca/wiring.test.ts test/orca/send-gates.test.ts` 全部合格。`npm test` 1451 pass・0 fail。`npm run lint` exit 0（既存の info 1 件のみ）。
  - 解釈：done の1回の読みも 30 秒の間隔を守る（round-4 P3）。失敗は fetchedAt を進め、done の1回は成功だけで立てる（round-2 P2）。RPC の失敗の文は種類と code だけで作り、Orca の誤りの本文（セッションの識別子を含みうる）を入れない。読む口を渡さないポーラー（実機の道具・録画の試験）は chatOptions を unavailable（reader not configured）として示す。
- S-01 の区切りのコードのレビュー：合格（規約・仕様の2人とも P0〜P3 0、範囲 828ac3d..f974457。タスク担当の返事）。
- S-02（コミット e877cf5）：表示用の値 `modelDisplay`（`src/state/model-display.ts`。値を変換しない）、状態の文書の chat-tab の model・effort を current-selection（`agentSession.options.current.*`）にし worker なら起動の値を後ろに、`fastMode`・`modelDisplay`（エージェント）と `modelDisplay`（worker）、頂点の一覧の items・members・unlinked・team の節の `model`。
  - 確かめ：`npm test` 1465 pass・0 fail、`npm run lint` exit 0。T-05 の grep（src/・web/ にモデル名・推論レベルの値の文字がない）は `test/state/model-display.test.ts` の試験にした。
  - 期待値の直し：worker のない chat-tab の model・effort は no-source から `chatOptions` の欠け（まだ読めていなければ source-failed、読む口がなければ source-unavailable）に変わった（R-01 のとおり）。
- S-03（コミット 9d88436）：共有の札 `web/embed/model-chip.js`・`model-chip.css`、指揮の画面の頂点の行と結べないエージェントの行の meta の先頭の札（agentType の span をやめ title に「種類：…」）、稼働中のメンバーの木とチームの帯の節の2行、`/embed/agent` の summary の `#detail-model`（`modelOf`・`renderDetailModel`、状態を読むたびに描き直す）、`STATIC_FILES` に2つ、AGENTS.md。
  - 確かめ：`npm test` 1478 pass・0 fail、`npm run lint` exit 0。
  - 計画の対象の外の1つ：`web/embed/agent.css` に `#detail-model` の規則（min-width 0 と空なら隠す）を足した。summary は flex で幅 fit-content なので、これがないと長いモデル名が省略されずにはみ出す。
  - 既存の試験の直し：内訳の木とチームの帯の節の子の並びの試験（iss-00097 T-04）を2行の形に合わせた。
- S-04（実機の確かめ、2026-12-01、コードの変更なし）：worktree の orca-web を PORT 8793（設定と送信の記録は workbench の一時の場所）で起動し、終わって止めた。常駐（8791）と launchd には触れていない。Orca には読む要求だけを送った。
  - T-09（値）：起動から約 20 秒で構造化 Chat 92 のすべてを読み終えた（current-selection 88、Orca が model を空で返す未開始のセッション 4 は not-provided）。`/api/apexes` の構造化 Chat の行 92（頂点 claude 13・antigravity 2、メンバー claude 52・codex 2、結べない claude 23）の model・effort・fast を `agentSession.options` の直接の読みと比べて全部一致。codex の頂点は今の Orca にないので、codex はメンバーで確かめた。文書の stale は偽、connection は connected、`sources.chatOptions` の誤りなし。
  - T-09（F-04）：ps の行もプロセスもないセッション（4、どれも未開始の claude）と、done のセッション（claude 2・codex 1・antigravity 2）で、1回の読みの前後（4 秒待つ）に provider のプロセスの数（30→30、31→31）、セッションの id を含むプロセス（0→0）、chatStatus（変わらず）、ps の行（変わらず）が変わらなかった。眠っているセッションを起こさないので、F-04 の作りの変更は要らない。記録 `/Volumes/990p2t/workspace/worktrees/orca/orca-web/iss-00114/.workbench/implement/iss-00114/live/f04.log`・`f04-done.log`・`compare.log`。
  - T-10：ヘッドレスの Chrome（CDP）で 1280px と 390px を撮った。どの画面も横の巻きなし、札のはみ出しなし、2行の節の1行目のあふれなし。`/embed/agent` と head=compact の枠で summary の札（`claude-opus-5-5 · medium`）が見える。画像 `/Volumes/990p2t/workspace/worktrees/orca/orca-web/iss-00114/.workbench/implement/iss-00114/live/shots/`（board-1280・board-390・selected-1280・selected-390・embed-1280・embed-390・team-1280・team-390 の png）。
  - 最後の test_commands（HEAD 9d88436）：`npm run lint` exit 0、`npm test` 1478 pass・0 fail、`npm run build` exit 0。

## Residual Risks / Follow-ups

- 端末のエージェント（worker でない Claude Code・Codex）のモデルは多くが「モデル不明」のまま（Orca が値を出さない。仕様の risks のとおり）。
- 受け箱の「状態の読めない部分」は sources を全部並べるので、chatOptions の誤りがあればそこに出る（stale は変わらない）。読む口を渡さない実機の道具（send-live・transcript-live）のポーラーでは chatOptions が unavailable と出る。

## レビュー記録

- 仕様のレビュー（spec-reviewer、Opus 5.5 / high、standard）：round-1 不合格（P1 1・P2 3・P3 2）、直して round-2 で合格（2026-12-01）。P0・P1 0、P2 1・P3 0。
  - round-1 の P1（chatOptions の誤り・古さが文書全体の stale と接続の判定に波及する）は、R-06・D-02 で文書の stale と connection から chatOptions を外して直した。P2・P3 も直した（対応は `.workbench/spec-review/iss-00114/review-response.md`）。
  - round-2 の P2（done のセッションの1回だけの読みが失敗したとき読み直すかが決まっていない）は文書を直さず、実装では「失敗の読みは読んだに数えない（次の周でまた due）」と解する。実装担当への引き継ぎで伝える。
  - 結果 `.workbench/spec-review/iss-00114/round-1.json`・`round-2.json`。sha256：requirement.cue `7051280ba556b9e0a059dea4b223c59c409472b5825eda3577a19f2758a91026`、design.cue `8f0cc57dc0a26181cf89f570d61bd69c628e04d81258a4994eb1e7c26c3759fb`、plan.cue `4b5f5ad258223350a5ba501e2a142c7665b05b183d660dc3fe5d02a4e1861f9a`
- 合格の後の仕様の変更（2026-12-01、利用者の決定：モデル名・推論レベルは変換せず Orca の値をそのまま出す）。表示名の表・変換・重い設定の判定と F-02 をやめた。新しい一連のレビュー：round-3 合格（P2 1・P3 1。P2 の失敗の読み直しの間隔と P3 の goal を直した）、round-4 で合格（P0・P1・P2 0、P3 1）。
  - round-4 の P3（done になった直後の1回の読みが 30 秒の間隔と食い違いうる）は文書を直さず、実装では「done の1回の読みも 30 秒の間隔を守る」と解する（R-06 の受入どおり）。
  - 結果 `.workbench/spec-review/iss-00114/round-3.json`・`round-4.json`。sha256：requirement.cue `ad3d9d4a6d6b0106f341506f1bd98d797f39222a2a19d170e4d8738bbd69a326`、design.cue `7778160dfa756d5169d68e1bc758332a857016d9ce7f5ee9aabd1de6db31484a`、plan.cue `24782737dd5d76f4359979ded3400c248a5ff6a27762d1af550a988483cdca39`

## 区切りのレビュー（タスク担当）

- S-01（2026-12-01）：範囲 828ac3d..f974457。code-reviewer（Opus 5.5 / high）の規約と仕様の2人とも合格（P0〜P3 0）。結果は worktree の `.workbench/code-review/iss-00114-s01/`。レビューの間に実装担当が S-02 の未コミットの編集を始めていたが、範囲のコミットは変わっていない。
- 最終品質ゲート（2026-12-01）：合格（campaign iss-00114-fqg-1、試行 1、合格のコミット 9d88436）。quality-gate-reviewer（Opus 5.5 / medium）P0〜P2 0・P3 1（chatOptions の誤りが受け箱の「状態の読めない部分」に出る。文書の stale は変わらない）。lint 0・test 1478 pass・build 0。closure は worktree の `.workbench/final-quality-gate/iss-00114-fqg-1/closure.md`。
- マージ（2026-12-01）：PR #115（CI OBSERVED_CI_PASS・READY、head 9d88436）、マージコミット 9f37c87。本体の main を取り込んだ。
- 残り：常駐への反映は利用者の入れ替え（ビルドと `npm run service:restart`）を待つ。端末のエージェントの多くはモデルが `モデル不明` のまま（Orca が値を出さない）。稼働の印の要約・SpecDock の部品への表示は後の Issue の候補。
