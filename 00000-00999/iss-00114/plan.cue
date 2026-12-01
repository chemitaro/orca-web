package spec

// 計画（Issue）。型 specdock/v1。

goal: "指揮の画面と /embed/agent で、各エージェントのモデル名と推論レベルが Orca の値のままいつも見える。"

steps: {
	"S-01": {title: "構造化 Chat の設定の読み（D-01・D-02）。対象：src/orca/rpc.ts、src/orca/read-chat-options.ts（新）、src/state/chat-options-cache.ts（新）、src/state/poller.ts、src/state/normalize.ts（DOCUMENT_STALE_SOURCES と sources の chatOptions だけ）、src/orca/read-state.ts（SourceName）、src/server/main.ts と src/orca/wiring.ts（実物のポーラーに読む口を渡す）、test/orca/read-chat-options.test.ts（新）、test/state/chat-options-cache.test.ts（新）、test/state/poller.test.ts、test/orca/rpc.test.ts。確かめ：T-01・T-02・T-03。`node --test test/orca/read-chat-options.test.ts test/state/chat-options-cache.test.ts test/state/poller.test.ts test/orca/rpc.test.ts`。終わり：試験が通り、ReadOnlyRpc が options を通し setOption を拒む。区切りのコードのレビューあり（Orca への要求の門を変えるため）", realizes: ["R-01", "R-06", "F-01"], status: "done", session: "impl"}
	"S-02": {title: "正規化と表示用の値（D-03・D-04・D-05）。対象：src/state/model.ts、src/state/normalize.ts、src/state/model-display.ts（新。値を変換しない）、src/apex/model.ts、src/apex/build.ts、src/apex/team.ts、test/state/model-display.test.ts（新）、test/state/structured-worker.test.ts ほか正規化の試験、test/apex/build.test.ts、test/apex/team.test.ts、test/server の文書の試験。確かめ：T-04・T-05・T-06。`npm test`。終わり：/api/state と /api/apexes に modelDisplay・model が出て、今の試験が通る。区切りのレビューなし", realizes: ["R-01", "R-02"], status: "todo", after: ["S-01"], session: "impl"}
	"S-03": {title: "画面（D-06・D-07・D-08）と AGENTS.md（D-09）。対象：web/embed/model-chip.js・model-chip.css（新）、web/apexes-view.js、web/apexes-live-view.js、web/apexes-team-view.js、web/apexes-dom.js、web/apexes-team-dom.js、web/style.css、web/apexes.html、web/embed/agent-view.js、agent-dom.js、agent-frame.js、agent.html、src/server/app.ts（STATIC_FILES）、test/web/*、AGENTS.md。確かめ：T-07・T-08。`npm test`・`npm run lint`。終わり：試験と lint が通る。区切りのレビューなし", realizes: ["R-03", "R-04", "R-05", "F-03"], status: "todo", after: ["S-02"], session: "impl"}
	"S-04": {title: "実機の確かめ（T-09・T-10）。worktree の orca-web を別の PORT（例 8793）で起動し、/api/state・/api/apexes の値を Orca のチャットの設定と比べ、1280px と 390px で指揮の画面と /embed/agent を撮る。プロセスのないセッションの provider のプロセスと状態が options の読みで変わらないことを見る（T-09）。変わるなら止めてタスク担当に返す（F-04）", realizes: ["R-01", "R-03", "R-05", "R-06", "F-04"], status: "todo", after: ["S-03"], session: "impl"}
}

tests: {
	"T-01": {title: "parseChatOptions：claude・antigravity・codex の形から current（model・effort・fastMode）を値のまま拾い、知らない値（例 `gpt-9-x`・`ultra`）も通し、空の model を null に、ほかの項目（models・reportedThreadGoal など）を持たない。method not found は unavailable、current のない形は invalid", verifies: ["R-01", "F-01"]}
	"T-02": {title: "ChatOptionsCache：初めてはすぐ、done 以外は 30 秒で due、done は done の間に成功1回だけ、done から離れたらまた due。失敗は 30 秒後にまた due（done も）で、30 秒のうちに2度読まない。1周 20 まで（初めてが先、残りは古い順）。失敗は lastOk を残す。消えたセッションを忘れる。unavailable の後 5 分は読まない", verifies: ["R-06", "F-01"]}
	"T-03": {title: "ポーラー：構造化 Chat のタブのセッションだけを同時 4 までで読み、読みの失敗でもタブと状態の文書が出る。sources に chatOptions（誤りは error に出る）。chatOptions の読みが全部失敗しても文書の stale は偽で connection は connected。main.ts の組み立てで実物のポーラーに読む口が渡る。ReadOnlyRpc が agentSession.options を通し agentSession.setOption を拒む", verifies: ["R-06", "F-01"]}
	"T-04": {title: "正規化：構造化 Chat の頂点の model・effort が current-selection（field agentSession.options.current.*）。worker の構造化 Chat は先頭が current-selection、後に launch-resolved。読めないときの missing（source-failed・invalid-value・source-unavailable・not-provided）", verifies: ["R-01"]}
	"T-05": {title: "modelDisplay：代表の値をそのまま（知らない値も）、fast をそのまま、basis、値なしは null。src/ と web/ の実装のコードにモデル名・推論レベルの値の一覧や変換の表がない（`claude-opus`・`xhigh` などの値の文字が src/・web/ にない）ことを grep で確かめる", verifies: ["R-02"]}
	"T-06": {title: "頂点の一覧の文書：items・members・unlinked の model と、team の agent・dispatch の節の model。判定（status・reasons・group）は変わらない", verifies: ["R-02"]}
	"T-07": {title: "modelChipView と modelChip：text（`claude-opus-5-5 · medium`、`claude-opus-5-5 · 推論不明`、`モデル不明 · high`、`モデル不明`、` · fast`、知らない値もそのまま）、tone（unknown・normal）、title の出どころ。DOM は textContent だけ", verifies: ["R-03", "R-04"]}
	"T-08": {title: "指揮の画面の DOM：頂点の行と結べないエージェントの行の meta の先頭に札があり agentType の span がない。結べない束の行には札がない。稼働中のメンバーの木とチームの帯の節が2行（札のある行と題名の行）。/embed/agent の summary に #detail-model があり、状態を読むと札が描かれる。head-compact の CSS が summary を隠さない。style.css に省略（ellipsis）と 900px 未満の規則", verifies: ["R-03", "R-05", "F-03"]}
	"T-09": {title: "実物：別の PORT の orca-web で、構造化 Chat の頂点（claude・antigravity・codex）の /api/apexes の model が Orca のチャットの設定と同じ。プロセスのない構造化 Chat のセッション（worktree の ps にその paneKey がない）を1つ選び、`agentSession.options` の読みの前後で、Orca の子のプロセスの一覧（`ps -A -o pid,ppid,command` の Orca の子孫の provider のプロセスの数と、そのセッションの id を含む行）と chatStatus が変わらない", verifies: ["R-01", "R-06", "F-04"]}
	"T-10": {title: "実物：1280px と 390px で、指揮の画面（3列の板、頂点を選んだ2ペイン）と /embed/agent を撮り、札が見え、重なりや横の巻きがないことを目で確かめる", verifies: ["R-03", "R-04", "R-05", "F-03"]}
}

verification: """
	最後に `npm run lint`、`npm test`、`npm run build`（Node 24）。
	関門：
	- merge：agent
	- merge_permission：本人「ユーザーの許可なくマージする権限を付与します」（2026-11-25、利用者との Claude Code の会話。orca-web の PR を、最終品質ゲートと CI の合格を条件にエージェントがマージしてよい。全文は公開しない）
	- 区切りのレビュー：S-01 の後（範囲 `<開始のコミット>..<S-01 の最後のコミット>`、code-reviewer、理由：Orca に送る RPC の門 READ_METHODS を変える）
	- 最終品質ゲート：範囲 `<開始のコミット>..HEAD`。追加の観点：Orca への要求が読むだけであること、会話の本文を文書に入れないこと、DOM が textContent だけであること。second_opinion：none
	- test_commands：`npm run lint`、`npm test`、`npm run build`
	- record_paths：なし
	- マージの後：本体の main を取り込み、利用者に常駐の入れ替え（ビルドと `npm run service:restart`）を頼む
	"""
rollback: "PR を revert する。文書は項目を足しただけなので、SpecDock の側の戻しは要らない。"
exit: "最終品質ゲートと CI が合格してマージされている。"

execution: {
	sessions: {
		spec: {task: "仕様化（タスク担当）", model: "opus", effort: "利用者の会話の値（記録なし）", rationale: "利用者が会話で起動したセッションの値の記録（Opus 5.5）"}
		impl: {task: "実装（S-01〜S-04。同じ実装のセッション）", model: "opus", effort: "high", rationale: "provider: claude。pstack の方針の feature（opus high）と ~/.agents/libexec/model-effort/policy.md。4手順のため同じセッションの例外に当たらず、coding-task で別のセッションを起動する"}
	}
	reviews: {
		spec: {role: "仕様のレビュー（spec-reviewer）", model: "opus", effort: "high"}
		code: {role: "区切りのコードのレビュー（code-reviewer）", after: "S-01", model: "opus", effort: "high"}
		gate: {role: "最終品質ゲート（quality-gate-reviewer）", after: "S-04", model: "opus", effort: "medium"}
	}
}
