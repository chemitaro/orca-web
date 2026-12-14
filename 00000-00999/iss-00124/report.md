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
- S-03（下の行の SHA）：`ApexItem`・`UnlinkedAgentItem` に任意の `bot`（本拠の chat-tab は tabs が新しく完全なときだけ `{kind:'chat',name,specialty}`、ほかの帰属は `{kind:'work',name}`）、`ApexTeamNode` に任意の `botName`（直接の帰属が先、指定なし・閉じた Dispatch は tabs・workers・tasks・runs が新しいときだけ頂点の名を引き継ぐ、無効な worktree では引き継がない）。実装を先に書き、テストで確かめた（パイプラインのテストは時計を固定）。`node --test test/apex/bot-display.test.ts test/server/apexes-api.test.ts test/server/summary-api.test.ts test/apex/*.test.ts` 108 合格、`npm run lint` 合格。/api/state と要約に bot・役割が出ないこと、追加の鍵を除いた /api/apexes が同一であることを確かめた。
