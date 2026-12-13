---
種別: レポート（Epic）
ID: "epic-00118"
関連GitHub: ["#118"]
最終更新: "2026-12-13"
依存: ["requirement.cue", "design.cue", "plan.cue"]
---

# Result Summary

詳細: [Report Guide](../../../docs/authoring/report.md)

## Outcome

- iss-00119（調査）：Orca のベルはエージェントごとの未読（Activity の verdict）。`worktree ps` で読め、`agentActivity.setRead` で既読にできる。worker のベルは統括の読みでは消えない。
- iss-00120（PR #121）：指揮の画面の頂点の「新着の点」を Orca の未読に置き換え、未読の頂点を各列の先頭に新しい順で並べる。worker にはベルを出さない。
- iss-00122（PR #123、strict）：頂点のチャットを開いた時点で `agentActivity.setRead` を1回送る（開いた時点の未読の sortAt まで、送り直さない）。URL の復元は既知の bell まで最長15秒待つ。既読は Orca の値なので全端末で共通。
- 本人の決定（2026-12-13）：setRead の書き込みを許す、開いた時点で自動の既読、頂点自身の未読だけで並びを上げる、新着の点の意味を置き換える、区分けを作らない、worker にベルを出さない、受け取りの別の印は今は作らない、I5 の Orca 側の表示3項目はマージ前の本人の確認に移す。
- 2026-12-13 に main e4d5587 をビルドし、常駐サービスを再起動して適用した（本人の依頼）。

## Verification

- 各 Issue の最終品質ゲート（PR #121 standard、PR #123 strict の主副）と CI に合格。
- iss-00122 の I5 を検証用の頂点2つだけで実機確認（開いた時点の既読、開いた後の返答が未読で残る、復元）。
- 再起動の後、`/api/health` が両方の待ち受けで listening、`/api/apexes` が bell を返すことを確かめた。

## Residual Risks / Follow-ups

- workers.stale：orchestration の周回が長いと照合が unavailable になり、開いても既読にならないことがある（I5 で3回中1回）。開き直せば既読になる。目立てば別の Issue で直す。
- 一度も ps 行を見ていない眠った構造化 Chat の頂点には点が出ない。
