---
種別: レポート（Issue）
ID: "iss-00122"
関連GitHub: ["#122"]
最終更新: "2026-12-13"
依存: ["requirement.cue", "design.cue", "plan.cue"]
---

# Result Summary

詳細: [Report Guide](../../../docs/authoring/report.md)

## Outcome

## Verification

## Residual Risks / Follow-ups

## レビュー記録

2026-12-13 Phase A 合格。基点は main `fb1ff0fb13485a976fffb614f5f4ce17a0f22a81`。仕様作成のみ。実装・実機受け入れは未実施。

| 正本 | 合格時の SHA-256 |
|---|---|
| requirement.cue | `047772a8b7af55ecf175790843f4680e7d73994ee0657d3ec1fb6562c68b2f74` |
| design.cue | `342666b17d86c9ba40541d7f09ff700d73ae798cd68147d34df48e7e975ae5ec` |
| plan.cue | `c7e150cbf5561eaae9d5b3af100bada7a737f504fa1ab63696796c7dc2abfc12` |

- `spec-dock scope check iss-00122` はエラー・警告とも0件。証跡は main チェックアウトの `.workbench/spec-review/iss-00122/`。第1回は主合格、副 P1 が1件。AC3 と D-02 の時刻判定をそろえ、T-06 に境界例を追加した。詳細は `review-response.md`。
- 第2回は同じセッションを再開し、Opus 5.5 / high（`round-2.json`）と GPT-6.3 Astra / high（`secondary/round-2.json`）がともに合格。両方の `round-2.check.json` で valid、pass、各 P0=0、P1=0、P2=1、P3=0。文書の固定値と作業ツリーの一致を再確認した。
- 両回とも Gemini 未取得。固定した main で正本が Git 管理外のため、gemini-lane.md §3・5 に従い送信しなかった。
- 残る P2 は、fast 周回の途中に限り正当な要求も拒否され得ること、I5 の時刻差だけでは会話記録の遅れと閲覧開始までの時間を区別できないこと。実装判断を要する未解決の問いはない。次は Phase B の S-01。I5 の検証先とマージ直前の本人確認は統括が手配する。

### Phase B S-01

419cb573。開始 fb1ff0fb、Node 24.21.0 で npm run lint（既存 info 1件）、npm test（1496件）、npm run build 成功。T-01 は未実装と不正形の通過で失敗後、node --test test/orca/activity-read.test.ts 2件と npm run lint 成功。偽輸送のみ。git-autocommit の件名は英語、本文は日本語。記録先は担当範囲に従い本報告に集約。

### Phase B S-02

79e0a7fa。T-02・03 は未実装、別所属の重複、不正行、直読時の重複で失敗後、node --test test/state/activity-read.test.ts test/orca/activity-read.test.ts 6件成功。node --test test/state/*.test.ts test/orca/read-state.test.ts 116件、npm run lint、spec-dock scope check iss-00122 成功。偽の口だけを使用。

### Phase B S-03

fce032fe26ffd8be25267cdf9dab689f64ec46c0。T-04・05 は未実装、クエリ付き成功、対象違いの200応答で失敗後、node --test test/server/activity-read.test.ts test/server/apexes-api.test.ts 15件成功。npm run lint（既存 info 1件）、npm test（1508件）、npm run build、git diff --check fb1ff0fb HEAD 成功。実トークンと偽輸送で検証。実機への既読送信なし。S-04〜06 は ui 担当。main.ts の createActivityRead に渡す第3引数が専用の門。

### Phase B S-04

4dcef78。ui 担当（Opus 5.5 / medium）。T-06 は hub の readStartedAt 欠落（undefined）と web/activity-read.js 未作成（ERR_MODULE_NOT_FOUND）で失敗後、node --test test/transcript/hub.test.ts test/web/activity-read.test.ts 18件成功。hub は reader.read 直前の同じ時計で readStartedAt を snapshot・replacement の文書に添え、共有では振り直さず、appended と GET の形は維持。子は接続ごとに最初の文書を記録し、同じ世代の行を描き終えたときだけ rendered。空・不正・別会話・readStartedAt なし・unavailable・誤り・replacement・pagehide は失効し、休止後は同じ鍵の空でない snapshot だけ継続、旧接続の遅着は無視。境界 1900/2100 破棄、2000/2000 許可、2001/2000 破棄。/activity-read.js を STATIC_FILES に登録。npm run lint（既存 info 1件）、npm test（1515件）、npm run build 成功。

### Phase B S-05

e71fae4。T-07〜09 は ACTIVITY_PATH 等の未実装（SyntaxError: export なし）と apexes-navigation の配線の検査の失敗で Red の後、node --test test/web/activity-read.test.ts test/server/activity-read.test.ts test/web/apexes-navigation.test.ts 37件成功。親は枠の作り直しのときだけ一覧の一意な既知の未読を固定し（前値・時刻なし・取得の誤り・メンバー・compose off は固定しない、sortAt 0 は可）、一覧で確かめられなくなれば捨てて補充しない。試行済みはトークン前に同期で登録し、POST 直前に世代・枠・子の文書・選び・一覧・可視性・鍵を再確認。sendOnce は 401 でも送り直さず redirect: error。501 でページの間停止。?apex= の復元は最初の読みの終わりか開始から15秒まで枠を作らない。T-09 は合成の親と枠の文書から実 HTTP・実トークン・偽輸送まで両種で setRead 1回（paneKey 1件、read true、20）、開き直しで0回、応答後も bell は未読のまま。AGENTS.md・README.md に操作・対象・制限・副作用を記載。npm run lint（既存 info 1件）、npm test（1528件）、npm run build、git diff --check 成功。実機への送信と実 Orca につないだ起動はしていない。

### Phase B 区切りのレビュー（S-05 後）

範囲 fb1ff0fb..e71fae406555b5500968b89b0e31111939eb0411（clean）。review-run run --kind code、anthropic Opus 5.5（claude-opus-5-5）/ high、axis both、--billing なし。正本は requirement・design・plan（plan は status 更新後の sha256 c940755d…）。記録は worktree の `.workbench/code-review/iss-00122-s05/round-1.json`・`round-1.check.json`（valid、pass、P0=0、P1=0、P2=0、P3=0）。1回目の起動は spec-dock/templates 配下の .workbench との曖昧さで exit 64（レビュー前の機械的な失敗）。worktree 直下に Git 無視の .workbench を作って再実行した。Gemini は正本が Git 管理外のため gemini-lane.md §3・5 により未取得（送信なし）。レビュアーが挙げた安全側の残りリスク：一覧の完全性の欠けで unavailable になる、休止からの再開 snapshot の前に保った証拠で試しうる（サーバーが鍵を照合）、並行2要求の分散の一回性は保証外（設計どおり）。次は S-06（I5）で、検証先の準備は統括が手配する。
