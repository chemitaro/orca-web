---
種別: レポート（Issue）
ID: "iss-00119"
関連GitHub: ["#119"]
最終更新: "2026-12-13"
依存: ["requirement.cue", "design.cue", "plan.cue"]
---

# Result Summary

詳細: [Report Guide](../../../docs/authoring/report.md)

## Outcome

調査の本文は [research.md](research.md)、ソースの行と実機の集計は [evidence.md](evidence.md)。

- Orca のベルはエージェントごとの未読（Activity の verdict）。`orca worktree ps` の `agents[].activity`（`unread`・`sortAt`）で読める。R1〜R3（ベルを付ける、未読を先頭に新しい順、Orca で見たら消える）は読むだけで作れる。
- R4（orca-web でチャットを開いたら既読）は Orca の `agentActivity.setRead`（`read:true`、1つの paneKey、`upToTimestamp` 固定）で作れる。本人が書き込みを許した（2026-12-13）。
- worker のベルは、統括の check・inbox・reads、send・reply、worker_done・ask の配達、他のエージェントの読みでは消えない。消えるのは人間が Orca で見ることと setRead だけ。実機で統括が worker_done を読んだのに未読の worker が 62。推奨は worker にベルを出さない（本人の判断待ち）。

本人の決定（2026-12-13）：setRead を許す。チャットを開いた時点で自動の既読（ボタンなし、スクロールや滞在時間は条件にしない）。並びを上げるのは頂点自身の未読だけ。今の「新着の点」は見た目を変えずに意味をベルに置き換える。枠・帯・区分けを作らず並びの順だけ上にする。頂点にはベルを付ける。

## Verification

- Orca v1.4.306（stablyai/orca 67c9a64f）のソースを読み、行を evidence.md に記録。
- 実機は読むだけ（`orca worktree ps --json`、`orchestration worker-list`・`inbox`）。集計だけを記録。統括が `worktree ps` の `activity`（226 中 154 未読）と `agentActivity.setRead`（permission `workspace`）を別に確かめた。
- 外部の意見（ChatGPT Strict、Gemini Task）は参考にし、採否と理由を research.md §7 に記録。

## Residual Risks / Follow-ups

- setRead は実機に送っていない。副作用（worktree の旗を下げない、OS の通知の取り下げ）と orca-web のソケットの権限は実装の Issue で検証用の宛先で確かめる。
- 描いた会話の readAt と sortAt の対応の遅れは実機の受け入れで測る。
- 本人の決定（2026-12-13）：worker にはベルを出さない。統括が worker の報告を読んだかを示す別の印も今は作らない。畳まれた段の未読の頂点は完了の列の先頭へ並べる（iss-00120 で実装済み）。
