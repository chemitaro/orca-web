package spec

// 要件（Issue）。型 specdock/v1。書き方は spec-dock/docs/authoring/ のガイドにある。

// 型の版。消さない。
schema: "specdock/v1"

// 保証レベル（light、standard、strict、critical）と、その理由。
assurance: {
	level:  "standard"
	reason: "読み取りの要約の parent の決め方だけを変え、版・送信・Orca への書き込みはなく、PR を戻せば元に戻る。影響は SpecDock の線と印の並びの見え方"
}

purpose: "Orca の統括を新しいセッションへ引き継いだ（`orca orchestration run-use`）後、SpecDock の構造の図と横断の構造の指揮の線（黄色の線）が古い統括に結ばれたまま残らないように、orca-web の要約（`GET /api/worktrees/summary`）の各エージェントの `parent` を「今の指揮上の親」にする。"

background: """
	原因の調べ（2026-12-10。SpecDock のリポジトリの `.workbench/orch-parent-stale/` に、Gemini Task と ChatGPT Strict の回答と証拠。読むだけ）と、タスク担当の確かめ（2026-12-10〜11、読むだけ）。
	- Orca 本体（閉じたソース、`/Applications/Orca.app/Contents/Resources/app.asar` の `qDt`・`pqe`）は、子の `parentPaneKey` を Dispatch の作成者（`dispatch_contexts.creator_orca_session_id`）から先に決め、Run の今の統括は作成者が解けないときの予備にする（`pqe(e,t,n){return e??(n?void 0:t)}`）。
	- `run-use` で Run の今の統括と世代（`consumer_generation`）は進むが、既にある Dispatch の作成者は変わらない。例：`run_28dacad07d19` では2代目の統括が作った root の Dispatch 251件が、3代目への引継ぎの後も作成者=2代目。
	- orca-web の要約の `parent`（`src/summary/build.ts` の `parentResolver`、iss-00043 R-01）は、子の `parentPaneKey` と同じ `paneKey` のエージェントを結ぶだけで、Run も世代も見ない。だから古い統括のタブが残る間、子はその古い統括に結ばれる。SpecDock（`views/graph/command.js` の `commandPairs`、`views/allgraph`）はその `parent` を線にするだけ。
	- Orca の CLI は、構造化 Chat の統括を Run に出さない（`run-list --full`・`run-show --full` の `coordinator_handle` は null）。worker にも作成者の項目はない。構造化 Chat の統括が作った root の task は `created_by_pane_key` が null で、`created_by_run_generation` は作った時の Run の世代（`run_28dacad07d19`：世代1 227件、世代2 15件、世代3 47件）。
	- task の世代と Run の世代は、orca-web の内部の値 `OrchestrationExtras`（`src/apex/extras.ts`。`snapshotWithExtras` が返す）にあり、状態の文書には出ていない。実データ（2026-12-10）で、`run_28dacad07d19` の世代3の root の task の子（iss-02558 の worker）の Orca の親は3代目の統括。
	"""

includes: [
	"要約の各エージェントの `parent` の決め方（`src/summary/`）",
	"要約の道（`src/server/app.ts` の `/api/worktrees/summary`）で、内部の値（Run と task の世代）を要約に渡すこと",
	"テスト、README.md の要約の契約（`parent` の説明）、AGENTS.md の `src/summary/` の説明",
]

excludes: [
	"要約・状態の文書の版の変更。要約に新しい項目を足すこと（`parent` の形は今のまま）",
	"指揮の画面（`/apexes`。頂点・メンバー・チームの帯）と Run の木・一覧（`src/runs/`）の親の決め方",
	"状態の文書（`/api/state`）の `parentPaneKey` の値",
	"SpecDock の側の変更（線・帯・印の描き方）",
	"Orca への新しい命令や RPC、Orca への書き込み、Orca の内部の DB を直接読むこと",
	"取得に失敗した取得元の古い値を保つ仕組み（`poller.ts`）と、SpecDock が `stale` の要約でも線を描くこと（調べで見つかった別の原因の候補。この Issue では扱わない）",
]

requirements: {
	"R-01": {
		title: "引継ぎより前の世代の root の task の子は、今の統括を親にする"
		text: """
			次のすべてに当たる子のエージェントの `parent` を、Run の今の統括 `{id: <統括の id>, worktreeId: <統括の worktreeId>}` にする。
			- 子の状態の文書の `parentPaneKey` に値がある（Orca が親を出している）。
			- 子に worker（`agent.worker`）が結ばれていて、その `runId` と `taskId` がある。
			- その task が root（状態の文書の task の `parentId` の値が null）。
			- その task の作成の時の Run の世代（`created_by_run_generation`）と、Run の今の世代（`consumer_generation`）がどちらも数で、task の世代のほうが小さい。
			- Run の今の統括（R-03）が1つに決まり、要約のエージェントにいて、子自身でない。
			子の状態（作業中・完了・スリープなど）と Dispatch の状態（生きている・終わった）は問わない（終わった子も付け替える。利用者の決定 D2）。
			"""
		acceptance: [
			"世代2の root の task の子（parentPaneKey は世代2の統括 A の paneKey）がいて、Run の今の世代が3で、世代3の束の統括が B のとき、子の `parent` が `{id: B, worktreeId: B の worktree}`。A のタブが要約に残っていても同じ",
			"同じ条件で子の状態が done、Dispatch が completed でも B に付け替わる",
			"統括が2回替わった（世代1・2の root の task の子がいて、今の世代が3）とき、どちらの世代の子も世代3の統括に結ばれる",
		]
	}
	"R-02": {
		title: "付け替えに当たらない子は、今までどおり Orca の親を結ぶ"
		text: """
			R-01 に当たらない子の `parent` は、今までの規則（iss-00043 R-01：`parentPaneKey` が null なら null、一致する自分でないエージェントがちょうど1つならそれ、ほかは `{id: null, worktreeId: null}`）のまま。
			特に次は付け替えない。
			- 入れ子の task（`parentId` に値がある。worker が作った task）の子。親は Orca の親（作った worker）のまま。
			- 今の世代の task の子。
			- `parentPaneKey` が null の子（null のまま。新しく線を作らない）。
			- worker の結ばれていない子、Run の外の子。
			"""
		acceptance: [
			"入れ子の task（parentId あり、世代は古い）の子は、Orca の親（作った worker）を結ぶ",
			"今の世代の root の task の子は、Orca の親を結ぶ（その親が今の統括なら同じ値）",
			"parentPaneKey が null の子は、古い世代の root の task の子でも `parent: null`",
			"worker のない子、Run の分からない子は、今までの規則の値",
			"iss-00043 R-01 の今のテスト（`test/summary/build.test.ts` の parent の試験）がそのまま通る",
		]
	}
	"R-03": {
		title: "Run の今の統括は、今の世代の root の task の子が Orca で結ばれている親で決める"
		text: """
			Run の今の統括は、次の子の集まりの、今までの規則（R-02）で解いた親（id のあるもの）で決める。
			- worker の `runId` がその Run で、task が root（`parentId` が null）で、task の世代が Run の今の世代と等しい子。
			その親がちょうど1つ（同じエージェント）なら、それが今の統括。子が1つもない、または親が2つ以上に分かれるなら、今の統括は決まらない。
			引継ぎの後の Dispatch の作成者は新しい統括なので、Orca はその子の親に新しい統括を出す（調べの事実）。新しい統括がまだ何も依頼していない、またはその子のタブがもう残っていないときは決まらない（利用者の決定 D3 で古い親のまま）。
			"""
		acceptance: [
			"今の世代（3）の root の task の子が2つあり、どちらも Orca の親が B のとき、今の統括は B",
			"今の世代の root の task の子がいない Run では今の統括は決まらず、古い世代の子は付け替えない（R-02 の値）",
			"今の世代の root の task の子の親が B と C に分かれるとき、今の統括は決まらない",
			"今の統括 B 自身が上位の統括の配下（B にも親がある）でも、今の統括は B（根の頂点ではない）",
		]
	}
	"R-04": {
		title: "要約の形と、ほかの文書は変わらない"
		text: "要約の文書の版（`orca-web.worktree-summary/v1`）と項目の形（`parent: null | {id: string | null, worktreeId: string | null}`）は変えない。要約に paneKey・Run の id・世代を出さない。状態の文書・頂点の一覧・Run の木の文書は変わらない。"
		acceptance: [
			"要約の各エージェントの項目の集まりが今と同じ（足した項目がない）",
			"同じ入力で `/api/state`・`/api/apexes`・`/api/runs/<id>/tree` の文書が変わらない",
		]
	}
	"R-05": {
		title: "契約の説明を直す"
		text: "README.md の「SpecDock のダッシュボードに置く」の `parent` の説明と、AGENTS.md の `src/summary/` の説明に、引継ぎの後は今の統括を親にする規則と、今の統括が決まらない間は Orca の親のままにすることを書く。"
		acceptance: ["README.md と AGENTS.md の `parent` の説明が R-01〜R-03 と F-01 と同じ規則を述べる"]
	}
}

failures: {
	"F-01": {
		title: "今の統括が決まらない・読みが古い・値が欠けるときは、付け替えずに Orca の親を結ぶ"
		text: """
			次のときは R-01 の付け替えをせず、R-02 の値にする（推測で結ばない。利用者の決定 D3）。
			- 今の統括が決まらない（R-03）、要約のエージェントにいない、子自身。
			- Run の今の世代、task の世代のどちらかが数でない（読めない・ない）。
			- 状態の文書の取得元 `runs`・`tasks`・`workers`・`tabs`・`worktreePs` のどれかが stale、または接続が connected でない（子の worker・`parentPaneKey`・エージェントの有無は `tabs`・`worktreePs` から来るので、それが古いと閉じたタブを根拠に今の統括を決めてしまう）。
			- task が状態の文書にない。
			"""
	}
	"F-02": {
		title: "内部の値を読めない（`snapshotWithExtras` がない）状態の口でも、要約は今までどおり出る"
		text: "要約の道は、状態の口が内部の値を持たないとき、付け替えをせずに今までの要約を返す（誤りにしない）。"
	}
}

constraints: [
	"Orca には読む要求だけを送る。新しい命令・RPC を足さない（AGENTS.md の守ること）",
	"実行時の依存を足さない。要約の組み立ては純粋な関数のまま（時刻と対応表は呼び手が渡す）",
	"要約の道の CORS とキャッシュの扱い（`no-store`）は今のまま",
]

decisions: [
	"D1（利用者、2026-12-11、Claude Code の会話）：新しい項目を足さず、要約の既存の `parent` の意味を「今の指揮上の親」に改める。版は変えず、SpecDock は変えない。orca-web の印の並び（`orderAgents`）も同じ親を使う",
	"D2（利用者、同上）：古い世代の root の task の子は、終わった子も含め（タブが残っていれば）今の統括に付け替える。入れ子の親子は変えない",
	"D3（利用者、同上）：今の統括を特定できない間は、Orca が返す親（古い統括）のままにする",
	"D4（利用者、同上）：直すのは要約だけ。指揮の画面と Run の木は変えない",
	"今の統括は、今の世代の root の task の子の Orca の親で決める（タスク担当、2026-12-11）。指揮の画面の `bundleApexes` は指揮の根（頂点）を返すため、統括自身が上位の統括の配下にいると上位を返してしまうので使わない。Run の木の `coordinatorAgent` は世代を見ない手掛かりを含むので使わない",
]
