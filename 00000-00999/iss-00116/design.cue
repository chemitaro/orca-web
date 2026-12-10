package spec

// 設計（Issue）。型 specdock/v1。

goals: [
	"要約の `parent` の決め方を純粋な関数の1か所にまとめ、Orca の親（今までの規則）と引継ぎの付け替えを分けて読めるようにする",
	"付け替えは、世代と Run で確かめられたときだけ行い、決まらないときは今までの値に落とす（推測で結ばない）",
	"Orca への要求と、要約・状態の文書の形は変えない",
]

current: """
	`src/summary/build.ts` の `parentResolver(state.agents)` が、子の `parentPaneKey` と `paneKey` の一致だけで `parent` を決める。
	要約の道（`src/server/app.ts` の `/api/worktrees/summary`）は `options.poller.snapshot()` の状態の文書だけを渡し、Run と task の世代（内部の値 `OrchestrationExtras`）を使わない。
	"""

target: """
	新しい `src/summary/command-parent.ts` の `commandParentResolver` が、今までの規則の親（Orca の親）を先に解き、R-01 の条件に当たる子だけを Run の今の統括（R-03）に付け替える。
	要約の道は、状態の口に `snapshotWithExtras` があればそれで状態の文書と内部の値を受け取り、`buildWorktreeSummary` に内部の値を渡す。
	"""

design: {
	"D-01": {
		title: "親の解き方の1か所（新しい `src/summary/command-parent.ts`）"
		text: """
			純粋な関数 `commandParentResolver(state: StateDocument, extras: OrchestrationExtras | null): (agent: AgentState) => AgentParent | null` を置く。
			1. Orca の親：今の `parentResolver` をこのファイルへ移し `orcaParentResolver(agents)` とする（規則は変えない。`build.ts` からは使わなくなる）。
			2. 付け替えてよいか（読みの鮮度）：`extras` が null、`state.connection.state !== 'connected'`、`state.sources.runs`・`tasks`・`workers`・`tabs`・`worktreePs` のどれかの `stale` が真なら、付け替えを一切せず Orca の親を返す関数にする（F-01）。
			3. 引き：`tasks = state.tasks` の id → task、`agents` の id → agent。task の世代 `extras.tasks.get(id)?.generation`、Run の今の世代 `extras.runs.get(runId)?.generation`。どちらも `Number.isInteger` のときだけ数として使う。
			4. 今の統括（R-03）：状態の文書の各エージェントのうち、`worker.runId`・`worker.taskId` があり、その task が状態の文書にあって `parentId.value === null`、task の世代と Run の今の世代が数で等しいものについて、Orca の親（1.）が `id` を持つなら、その id を Run ごとの集合に入れる。集合の大きさがちょうど1なら、その id を Run の今の統括にする。0 か 2 以上なら決まらない。
			5. 返す関数：`base = orcaParent(agent)`。次のどれかなら `base` を返す：`agent.parentPaneKey.value === null`、`agent.worker` がない・`runId` か `taskId` がない、task が状態の文書にない、`parentId.value !== null`、世代のどちらかが数でない、task の世代 ≥ Run の今の世代、今の統括が決まらない、今の統括の id が `agent.id` と同じ、今の統括のエージェントが `agents` にない。ほかは `{ id: 統括の id, worktreeId: 統括の worktreeId }` を返す。
			子の状態・Dispatch の状態は見ない（D2）。入れ子の task は 5. の `parentId` の条件で除かれる（R-02）。今の統括の判定（4.）は Orca の親だけを使うので、付け替えた親から今の統括を決める循環はない。
			"""
		satisfies: ["R-01", "R-02", "R-03", "F-01"]
	}
	"D-02": {
		title: "要約の組み立て（`src/summary/build.ts`）"
		text: """
			- `SummaryOptions` に `extras?: OrchestrationExtras | null` を足す（既定は null）。
			- `buildWorktreeSummary` は `parentResolver(state.agents)` の代わりに `commandParentResolver(state, options.extras ?? null)` を使う。ほかの項目と並びは変えない。
			- `extras` が null のとき、要約は今と同じ値になる（Orca の親だけ）。
			"""
		satisfies: ["R-01", "R-02", "R-04", "F-02"]
	}
	"D-03": {
		title: "要約の道（`src/server/app.ts` の `/api/worktrees/summary`）"
		text: """
			- `options.poller.snapshotWithExtras` があれば、それを呼んで `{ state, extras }` を受け取り、`buildWorktreeSummary(state, { firstSeen: firstSeen.observe(state), extras })` を返す。なければ今と同じく `snapshot()` の状態の文書だけを渡す（extras は null。F-02）。
			- `noteViewer()`、CORS、`no-store`、誤りの応答は今のまま。`snapshotWithExtras` は Orca への新しい要求を出さない（`snapshot()` の後に、ポーラーが持つ runs・tasks・workers の最後の読みから内部の値を組むだけ。`src/state/poller.ts` の `snapshotWithExtras`）。
			- 束の対応表（`BundleOwners`）と頂点の判定の memo は使わない・掃除しない（指揮の画面と Run の木の挙動を変えない。D4）。
			"""
		satisfies: ["R-01", "R-04", "F-02"]
	}
	"D-04": {
		title: "契約の説明（README.md、AGENTS.md）"
		text: """
			- README.md の「SpecDock のダッシュボードに置く」の `parent` の行（今は「Orca の worktree ps の parentPaneKey が指すエージェント…」）に、次を足す：統括を引き継いだ（Run の世代が進んだ）後、前の世代の root の task の子は、今の世代の root の task の子が Orca で結ばれている統括（ちょうど1つのとき）を親にする。今の統括が決まらない・読みが古いときは Orca の親のまま。入れ子の task の子は Orca の親のまま。
			- AGENTS.md の `src/summary/` の項の「指揮の親 `parent`」の説明に、`command-parent.ts` の `commandParentResolver` と同じ規則を足す。
			"""
		satisfies: ["R-05"]
	}
}

compatibility: """
	要約の形と版は変わらない。SpecDock は同じ `parent` を読むので変更は要らない。変わるのは、引継ぎのあった Run の、前の世代の root の task の子の `parent` の値だけ（古い統括 → 今の統括）。
	orca-web の印の並び（`web/embed/agent-marks-view.js` の `orderAgents`）は同じ `parent` で並べるので、同じ worktree に今の統括がいれば並びが変わる（D1 で受け入れた）。
	"""

risks: [
	"今の統括は、今の世代の root の task の子のタブが要約に残っている間だけ決まる。新しい統括がまだ依頼していない、または今の世代の子のタブが全部閉じたら、古い世代の子は古い統括に結ばれたまま（D3 で受け入れた。README に書く）",
	"Orca が将来、今の世代の子にも作成者でない親を出すと、今の統括が2つ以上に分かれて決まらなくなる（付け替えないだけで、誤って結ばない）",
	"要約の道が `snapshotWithExtras` を呼ぶので、1回の要求で内部の値を組む分だけ処理が増える（Orca への要求は増えない）",
]
