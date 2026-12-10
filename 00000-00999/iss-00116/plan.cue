package spec

// 計画（Issue）。型 specdock/v1。

goal: "統括を引き継いだ Run で、前の世代の root の task の子の要約の `parent` が今の統括を指し、SpecDock の指揮の線が古い統括に残らない。"

steps: {
	"S-01": {title: "親の解き方（D-01）を純粋な関数で作る（テスト先行）。対象：src/summary/command-parent.ts（新。今の parentResolver を orcaParentResolver として移す）、test/summary/command-parent.test.ts（新。test/inbox/fixture.ts の agent・task・worker・input と、src/apex/extras.ts の emptyExtras で組む）。確かめ：T-01・T-02・T-03・T-04。`node --test test/summary/command-parent.test.ts`。終わり：試験が通り、移した Orca の親の規則が今の試験と同じ値を返す。区切りのレビューなし", realizes: ["R-01", "R-02", "R-03", "F-01"], status: "doing", session: "impl"}
	"S-02": {title: "要約の組み立てと道に入れる（D-02・D-03）。対象：src/summary/build.ts（SummaryOptions.extras、commandParentResolver を使う）、src/server/app.ts（/api/worktrees/summary が snapshotWithExtras を使い、なければ snapshot）、test/summary/build.test.ts（extras なしで今と同じ値、extras ありで付け替わる）、test/server/summary-api.test.ts（snapshotWithExtras のある口とない口、文書の項目が増えない、/api/apexes・/api/runs の文書が同じ入力で変わらない）。確かめ：T-05・T-06。`npm test`。終わり：全試験が通る。区切りのレビューなし", realizes: ["R-01", "R-04", "F-02"], status: "todo", after: ["S-01"], session: "impl"}
	"S-03": {title: "契約の説明（D-04）。対象：README.md の「SpecDock のダッシュボードに置く」の parent の説明、AGENTS.md の src/summary/ の項。確かめ：T-07。`npm run lint`。終わり：説明が R-01〜R-03・F-01 と同じ規則を述べ、lint が通る", realizes: ["R-05"], status: "todo", after: ["S-02"], session: "impl"}
	"S-04": {title: "実機の確かめ（T-08）。worktree の orca-web を別の PORT（例 8793）で起動し（`PORT=8793 npm start`。常駐の 8791 と LaunchAgent には触れない）、/api/worktrees/summary を読む。引継ぎのある Run（例 run_28dacad07d19：今の世代3）について、世代は要約と /api/state に出ないので、読むだけの `orca orchestration run-show --id <Run> --full --json`（consumer_generation）と `orca orchestration task-list --run <Run> --full --json`（各 task の created_by_run_generation・parent_id）で確かめ、/api/state の worker.taskId と結ぶ。前の世代の root の task の子のうち、タブが残っているものの parent が今の統括の id を指し、今の世代の子と入れ子の子の parent が Orca の親のままであることを、/api/state の parentPaneKey・worker と照らして確かめる。該当する子がいなければ、その事実と /api/state の観測を記録して止まらずに終える（試験の T-01〜T-06 が規則を確かめる）。Orca には読む要求だけを送る", realizes: ["R-01", "R-02", "R-03", "F-01"], status: "todo", after: ["S-03"], session: "impl"}
}

tests: {
	"T-01": {title: "付け替え：世代2の root の task の子（parentPaneKey は統括 A）、Run の世代3、世代3の root の task の子の Orca の親が B のとき、世代2の子の parent が B（A のタブが残っていても）。子が done・Dispatch completed でも B。世代1と2の子がどちらも B", verifies: ["R-01"]}
	"T-02": {title: "付け替えない：入れ子の task（parentId あり）の子は Orca の親（作った worker）。今の世代の子は Orca の親。parentPaneKey が null の子は null。worker のない子・runId か taskId のない子・task が状態の文書にない子は今までの値。今までの parent の試験（一致なし・2つ・自分自身）が同じ値", verifies: ["R-02", "F-01"]}
	"T-03": {title: "今の統括の決め方：今の世代の root の task の子の Orca の親が B だけなら B。子がいない、親が B と C に分かれる、親が id のない（見えない）ものだけ、のときは決まらず付け替えない。B 自身に親がある（上位の統括の配下）ときも今の統括は B。今の統括が子自身のときは付け替えない", verifies: ["R-03", "F-01"]}
	"T-04": {title: "読みの鮮度と値の欠け：extras が null、接続が connected でない、sources の runs・tasks・workers・tabs・worktreePs のどれかが stale（例：tabs だけが失敗して直前のタブの値が残り、閉じた今の世代の子から今の統括が決まりうる場合）、Run か task の世代が null のときは、付け替えず Orca の親", verifies: ["F-01"]}
	"T-05": {title: "要約：extras なしの buildWorktreeSummary が今と同じ文書（今の build.test.ts が通る）。extras ありで付け替わった parent の worktreeId が要約の worktrees[].id にある。各エージェントの項目の集まりが今と同じで、paneKey・Run の id・世代が出ない", verifies: ["R-01", "R-04", "F-02"]}
	"T-06": {title: "要約の道：snapshotWithExtras のある状態の口では extras を使った parent を返し、ない口では今までの parent を返す（誤りにしない）。CORS と Cache-Control は今のまま。同じ入力で /api/state・/api/apexes・/api/runs/<id>/tree の文書が変わらない", verifies: ["R-04", "F-02"]}
	"T-07": {title: "README.md と AGENTS.md の parent の説明が、前の世代の root の task の子を今の統括に結ぶ規則、今の統括の決め方、決まらない・古いときは Orca の親のまま、入れ子は変えない、を述べることを読んで確かめる", verifies: ["R-05"]}
	"T-08": {title: "実物：run-show と task-list（読むだけ）で世代を確かめたうえで、別の PORT の orca-web の /api/worktrees/summary で、引継ぎのある Run の前の世代の root の task の子（タブの残るもの）の parent が今の統括、今の世代・入れ子の子は Orca の親（/api/state と照らす）", verifies: ["R-01", "R-02", "R-03"]}
}

verification: """
	最後に `npm run lint`、`npm test`、`npm run build`（Node 24）。
	関門：
	- merge：agent
	- merge_permission：本人「ユーザーの許可なくマージする権限を付与します」（2026-11-25、利用者との Claude Code の会話。orca-web の PR を、最終品質ゲートと CI の合格を条件にエージェントがマージしてよい。AGENTS.md の守ること。全文は公開しない）
	- 区切りのレビュー：なし（standard。Orca への要求と書き込みの門を変えない）
	- 最終品質ゲート：範囲 `<開始のコミット>..HEAD`。追加の観点：Orca への要求が増えず読むだけであること、要約の形と版が変わらないこと、付け替えが決まらないときに推測で結ばないこと、指揮の画面と Run の木の挙動が変わらないこと。second_opinion：none
	- test_commands：`npm run lint`、`npm test`、`npm run build`
	- record_paths：なし
	- マージの後：本体の main を取り込み、利用者に常駐の入れ替え（ビルドと `npm run service:restart`）を頼む。SpecDock の側は変更なし
	"""
rollback: "PR を revert する。要約の形は変わらないので、SpecDock の側の戻しは要らない。"
exit: "最終品質ゲートと CI が合格してマージされている。"

execution: {
	sessions: {
		spec: {task: "仕様化（タスク担当）", model: "opus", effort: "利用者の会話の値（記録なし）", rationale: "利用者が Claude Code の会話で起動したセッションの値の記録（Opus 5.5）"}
		impl: {task: "実装（S-01〜S-04。同じ実装のセッション）", model: "gpt-6.2-sol", effort: "medium", rationale: "provider: codex。~/.agents/libexec/model-effort/policy.md の実装担当（テストで確かめられる実装。バックエンド）standard の値。S-03 の文書は同じ規則の説明を足すだけなので、文書の担当（Opus）に分けず同じセッションで書く"}
	}
	reviews: {
		spec: {role: "仕様のレビュー（spec-reviewer、review-run --kind spec の主レーン）", model: "gpt-6.2-sol", effort: "high"}
		gate: {role: "最終品質ゲート（quality-gate-reviewer）", after: "S-04", model: "opus", effort: "medium"}
	}
}
