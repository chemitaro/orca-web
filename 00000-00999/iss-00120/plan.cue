package spec

goal: "既存の読みから頂点の未読を返し、指揮の画面で点と表示順に反映する。"
steps: {
	"S-01": {title: "ps の判定を3項目に絞って再生できるようにする", realizes: ["R-01", "F-01"], status: "done", session: "impl"}
	"S-02": {title: "ポーリングで同じ鍵の判定を更新し、欠測時は前値を渡す", realizes: ["R-02", "F-01"], status: "done", after: ["S-01"], session: "impl"}
	"S-03": {title: "一覧の頂点にだけ bell を返す", realizes: ["R-01", "R-02", "F-01"], status: "done", after: ["S-02"], session: "impl"}
	"S-04": {title: "新着の点と数をベルに切り替え、閲覧による既読を廃止する", realizes: ["R-03", "F-02"], status: "done", after: ["S-03"], session: "impl"}
	"S-05": {title: "未読を表示列の先頭に並べ、選択を保つ。利用案内を更新する", realizes: ["R-03", "R-04", "F-02"], status: "done", after: ["S-04"], session: "impl"}
}
tests: {
	"T-01": {title: "ps に listed=true/false、未読・既読、時刻0・欠落・負数・文字列、判定の非物・真偽欠落・文字列 false を混ぜ、D-01 の形と余分な項目の不在を深い比較で確認。従来と同じ読みだけ", verifies: ["R-01", "F-01"]}
	"T-02": {title: "合成録画を仮名化し3値の保持、title の仮名化、秘密の除去、未処理の拒否を確認。新旧の CLI 録画を再生して同じ境界を通す", verifies: ["R-01"]}
	"T-03": {title: "偽の時計と reader で初回欠測→未読200→activity 欠落→失敗→経過で古い読み→有効な時刻なし未読→既読→欠測。known と値の組を検査。別取得元だけ古い時と、照会間に一度だけ読めた場合も確認", verifies: ["R-02", "F-01"]}
	"T-04": {title: "端末・Chat・untabbed で照合。別 worktree、鍵なし、重複、Chat の ps 行消失とセッション変更、truncated、完全消滅後の再登場、再起動を区別。配下だけ未読でも親に伝わらない", verifies: ["R-02", "F-01"]}
	"T-05": {title: "実 HTTP と偽の読みで /api/apexes と project 絞り込みを往復。extras なしは不明。bell を除いた一覧と /api/state が変更前と一致し内部値が漏れない。要求の履歴に追加の読み書きなし", verifies: ["R-01", "R-02", "F-01"]}
	"T-06": {title: "全6段、配下、unlinked、旧応答、前値あり・なしで点の位置、aria-label、title、新着合計と0件時の省略を確認。旧鍵と10秒の処理がなく、選択・時間経過でも点が残る", verifies: ["R-03", "F-02"]}
	"T-07": {title: "各列で既読の lastActivityAt が最大でも未読優先。完了列は sleeping 300、done_recent 200、unknown 200、done_older 時刻なし、既読の順。同時刻・時刻なし同士は入力順。移動と復帰前後で段の数・開閉・重複なし・元文書不変を確認", verifies: ["R-03", "R-04"]}
	"T-08": {title: "一覧→選択→並び変更→欠測・取得失敗→既読で畳む段へ復帰。幅900以上と未満、頂点表示とメンバー表示で URL、選択 id、iframe の参照・src・入力が保たれ、再選択と新たな書き込みがない", verifies: ["R-03", "R-04", "F-02"]}
}
verification: """
	## 実装step
	Node 24。各手順は対応するテストを先に失敗させ、実装後に次の検証が通り、記載の観測結果が揃えば完了。Red と Green を report.md に残す。旧仕様だけの試験は新しい契約の試験と交代し、無関係な検査を維持する。
	- S-01 D-01 AC1・2 T-01〜02。読みの返り値と録画の検査結果を確認。node --test test/orca/read-state.test.ts test/orca/sanitize.test.ts test/orca/replay.test.ts
	- S-02 D-02 AC3・4 T-03〜04。snapshotWithExtras の写しで時系列と照合を確認。node --test test/state/poller.test.ts
	- S-03 D-03 AC2〜4 T-04〜05。buildApexList と HTTP 応答で境界を確認。node --test test/apex/build.test.ts test/server/apexes-api.test.ts
	- S-04 D-04・05 AC5 T-06。view、DOM、入口の配線で旧処理の撤去と点を確認。node --test test/web/apexes-view.test.ts test/web/apexes-dom.test.ts
	- S-05 D-04・05 AC5〜7 T-07〜08。node --test test/web/apexes-view.test.ts test/web/apexes-dom.test.ts test/web/apexes-navigation.test.ts。合成応答の画面でも3列と縦積みの件数、既読での復帰と同じ iframe の保持を確認し、結果を記録する。README.md と AGENTS.md を実装と照合する。

	## モデルと推論
	起動値と担当は execution を参照。policy.md §2 のフロントエンドの設計と実装の行を使う。画面での段の移動と会話の維持までを同じ実装担当が検証する。仕様と最終品質ゲートのレビューには §3 の Gemini 4 Neon（Google、neon、推論指定なし）を併用し、未取得理由を記録する。

	## 関門
	区切りのコードレビューは S-01〜05 ともなし。読み取りと表示に閉じ、書き込みの境界を変えない。
	最終品質ゲートは S-05 後、Phase B 開始時に固定する基点から候補 HEAD までの全差分。追加観点は欠測と別人の区別、公開録画、状態文書の不変、未読の二重計上、iframe の作り直しと意図しない既読操作。合成画面の確認記録も照合する。
	test_commands: ["npm run lint", "npm test", "npm run build"]（HTTP 統合試験を含む全件）
	record_paths: []（SpecDock の report.md は Git 対象外）
	second_opinion: none
	merge: owner（今回の依頼にマージ作業は含まない。standard の既定）
	"""
rollback: "変更一式を戻す。保存形式の移行や Orca の状態の復旧は不要。旧ブラウザの既読値が残っていれば旧画面で再び参照される。"
exit: "AC1〜7 と失敗条件を満たし、同じ候補で全検証と最終品質ゲートに合格し、残る制約を報告する。"
execution: {
	sessions: {
		spec: {task: "仕様作成のみ", model: "GPT-6.3 Astra", effort: "high", rationale: "provider: codex。統括の Phase A 依頼書の指定。2026-12-12 本人の暫定切替、policy.md §2 仕様作成の行。"}
		impl: {task: "S-01〜S-05 の実装と検証", model: "Opus 5.5", effort: "medium", rationale: "provider: claude。policy.md §2 実装担当（フロントエンドの設計と実装）。画面の並びと選択を含むため。"}
	}
	reviews: {
		spec: {role: "spec-reviewer（anthropic）", model: "Opus 5.5", effort: "high"}
		gate: {role: "quality-gate-reviewer（openai）", after: "S-05", model: "GPT-6.3 Astra", effort: "medium"}
	}
}
