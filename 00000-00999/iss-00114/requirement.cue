package spec

// 要件（Issue）。型 specdock/v1。書き方は spec-dock/docs/authoring/ のガイドにある。

schema: "specdock/v1"

assurance: {
	level:  "standard"
	reason: "Orca に読むだけの RPC（agentSession.options）を1つ足し、表示を足す。送信や判定は変えず、誤りは表示の誤りに留まり戻しやすい"
}

purpose: """
	指揮の画面（`/`・`/apexes`）と、エージェントの詳細・チャットの画面（`/embed/agent`）で、各エージェントが使っているモデルの名前と推論レベル（effort）を、アイコンの種類（Anthropic・OpenAI・Antigravity など）に加えて、いつも見えるように出す。
	過剰に高いモデルや推論レベル（xhigh・max、fast mode）が選ばれてトークンが速く減っていることに、ダッシュボードで気づけるようにする。
	"""

background: """
	利用者の依頼（2026-12-01、Claude Code の会話）：指揮の画面はどのエージェントがどう活動しているか一覧で見られて良いが、アイコンで企業は分かってもモデルと推論レベルが分からない。例えば「Opus 5.5 の Medium」「Gemini 4 Neon の High」のように出してほしい。行が増えるのは許す（1行に収めにくいので、1つのエージェントを2行にしてよい）。チャットの画面（`/embed/agent`）にも必ず出す。理由：トークンがやたら速く減ることがあり、過剰に高度なモデル・推論レベルが選ばれている場合がありうるので、画面で気づきたい。
	タスク担当の調べ（2026-12-01、読むだけ。詳細は artifacts/20261201t000948z-research-orca-model-effort-sources.md）：
	- `/api/state` は既に model・effort を `ReadingFact` で持つが、値があるのは主に worker の起動の値（146 中 57）。構造化 Chat（統括の多く）は取得元がない（no-source）。
	- Orca の読む RPC `agentSession.options`（`{ sessionId }`）が、構造化 Chat（claude・antigravity・codex）の今のモデル・推論レベル・fast mode と、表示名の表（`models[].label`・`efforts[].label`）を数ミリ秒で返す。止まったセッションでも読める。
	- 端末のタブは `agentStatus.model`（ほぼ出ない）と `providerSession.effort`（Claude Code の一部）だけ。端末の今のモデルを確かに読む口はない。
	- 画面は、`/embed/agent` の畳んだ「詳細」の中に「モデル」「推論」の行があるだけ。指揮の画面には出ていない。
	"""

includes: [
	"Orca の読む RPC `agentSession.options` を読む口と、ポーリングでの読み（キャッシュ付き）",
	"状態の文書（`orca-web.state/v1`）の構造化 Chat の model・effort の取得元を足し、表示用の値（`modelDisplay`）を足す（版は変えない）",
	"頂点の一覧の文書（`orca-web.apexes/v1`）の頂点・メンバー・チームの節・結べない行に表示用の値を足す（版は変えない）",
	"指揮の画面：頂点の行、行の中の稼働中のメンバーの木、チームの帯の節に、モデル・推論レベルの札",
	"`/embed/agent`：詳細を畳んでいても、`head=compact` でも見える場所に、モデル・推論レベルの札",
	"重い設定（effort が xhigh・max、または fast mode）の目印",
	"AGENTS.md の説明",
]
excludes: [
	"稼働の印の要約（`/api/worktrees/summary`）と SpecDock に渡す部品（`agent-marks*.js`）への表示（後の Issue の候補）",
	"受け箱（`/inbox`）、Run の木・一覧、プロジェクトの画面への表示",
	"トークンの使用量・費用の表示と、重い設定の通知・警告の音",
	"モデル・推論レベルを画面から変える操作（`agentSession.setOption` などの書き込み）",
	"端末のエージェントの今のモデルを、記録やプロセスから推し量る読み",
]

requirements: {
	"R-01": {
		title: "構造化 Chat の今のモデルと推論レベルを読む"
		text: """
			構造化 Chat のタブ（`agent-session`）のエージェントについて、Orca の `agentSession.options` の `current.model`・`current.effort`・`current.fastMode` を、今の選択（meaning `current-selection`）として状態の文書の model・effort に出す。worker の構造化 Chat では、起動の値（launch-resolved・launch-requested）より先に置く（`readings` の先頭が代表）。
			同じ応答の `models[]`（id と label、efforts の value と label）を、表示名の表として覚える。
			`current.model` が空（Orca の「Model not reported」）なら、モデルは値なし（not-provided）にする。
			"""
		acceptance: [
			"構造化 Chat の頂点（worker でない）の `/api/state` の `agents[].model.value` が Orca のチャットの設定と同じ id（例 `claude-opus-5-5`・`gemini-4-neon`）で、meaning `current-selection`、field `agentSession.options.current.model`",
			"effort も同じく `current.effort`（例 `medium`）",
			"worker の構造化 Chat では readings の先頭が current-selection、後に launch-resolved が続く",
			"`current.model` が空文字のとき model は value null・missing `not-provided`",
		]
	}
	"R-02": {
		title: "表示用の値を1か所で決める"
		text: """
			各エージェント（と、エージェントのいない Dispatch の節）について、画面に出す値 `modelDisplay` を純粋な関数1つで決める：
			- `model`：表示名（表にあればその label、例 `Opus 5.5`。なければ id のまま。値がなければ null）
			- `effort`：表示名。表のそのモデルの efforts にその値があればその label（例 `Medium`・`Extra high`）。なければ、表の全モデルの efforts で同じ値の label が1種類に決まるときその label（例 `high` は Claude・Antigravity とも `High`）。決まらなければ値のまま（例 `xhigh` は `Extra high` と `Extra` に分かれるので `xhigh`）。値がなければ null
			- `heavy`：effort の値が `xhigh` か `max`、または fast mode が真のとき真
			- `fast`：fast mode が真なら真（分からなければ null）
			- `basis`：代表の値の意味（current-selection は `current`、launch-* は `launch`、last-observed は `observed`、なければ null）
			状態の文書の各エージェントに `modelDisplay` を、頂点の一覧の文書の頂点・メンバー・チームの節・結べないエージェントの行に `model` として同じ形を出す。Dispatch の節は、その worker の起動の値から作る。
			"""
		acceptance: [
			"表に `claude-opus-5-5`→`Opus 5.5` と effort `medium`→`Medium` があるとき、modelDisplay は `{ model: 'Opus 5.5', effort: 'Medium', heavy: false, fast: false|null, basis: 'current' }`",
			"表にない id（例 `opus`）はそのまま出る。表の Claude と Antigravity の efforts があるとき、efforts が空の `gpt-6.2-sol` の effort `xhigh` は `xhigh`、`high` は `High`",
			"effort `xhigh`・`max`、fast mode 真で heavy が真。`high` 以下で偽",
			"値のないエージェントは model・effort が null で、画面は不明と出す（R-04）",
			"`/api/apexes` の items[].model、members[].model、team[].model（agent と dispatch の節）が出る",
		]
	}
	"R-03": {
		title: "指揮の画面にモデルと推論レベルを出す"
		text: """
			指揮の画面で、次の場所に、モデルの札（`Opus 5.5 · Medium` の形。アイコンはそのまま残す）を出す：
			- 頂点の行と結べないエージェントの行（3列の板と、選んだときの左の一覧の両方。結べない束の行には出さない）：題名の下の行（meta）の先頭。今の agentType の文字はアイコンと重なるので札に置き換え、agentType は札の title（ホバー）に入れる。
			- 行の中の稼働中のメンバーの木（`renderLiveTeam`）：各節を2行にする。1行目にアイコン・モデルの札・状態の言葉・対応の印・経過、2行目に題名。
			- 右のペインのチームの帯（`apexes-team-dom.js`）：各節を2行にする。1行目に状態の言葉・モデルの札・経過、2行目に題名。
			重い設定（heavy）の札は目立つ色（警告の色）にし、fast mode なら札に `Fast` を添える。
			"""
		acceptance: [
			"3列の板の頂点の行の meta の先頭に `Opus 5.5 · Medium` の札がある",
			"稼働中のメンバーの木の各節が2行で、1行目に札、2行目に題名がある",
			"チームの帯の節が2行で、札がある",
			"effort xhigh の札に heavy の class があり、色が普通の札と違う",
			"幅 390px と 1280px で、札と題名が重ならず、横に巻かない（長い名前は省略の…）",
		]
	}
	"R-04": {
		title: "値がないときは推し量らずに不明と出す"
		text: """
			モデルが分からないときは札に `モデル不明`、推論レベルだけが分からないときは `Opus 5.5 · 推論不明` のように出す。モデル・推論の両方が分からないときは `モデル不明` だけにする。
			札の title（ホバー）に値の出どころ（`今の設定`・`起動の値`・`最後に観測した値`、不明なら `Orca から読めない`）を出す。
			"""
		acceptance: [
			"値のない端末のエージェントの札が `モデル不明` で、unknown の class（薄い色）",
			"effort だけある（例 端末の Claude Code の effort high）とき、表で `high` の label が `High` に決まれば `モデル不明 · High`、表が空なら `モデル不明 · high`",
			"札の title に出どころの言葉がある",
		]
	}
	"R-05": {
		title: "チャットの画面にいつもモデルと推論レベルを出す"
		text: """
			`/embed/agent` で、詳細（`#detail-box`）を畳んでいても、`head=compact`（指揮の画面の枠）でも見える場所（詳細の summary の行の、稼働の印の後）に、R-03 と同じ札を出す。
			詳細の中の「モデル」「推論」の行は今のまま残す（構造化 Chat でも値が入る）。
			"""
		acceptance: [
			"指揮の画面で頂点を選んだときの右のペインの枠（head=compact）で、詳細を開かずに札が見える",
			"`/embed/agent?id=<構造化 Chat の頂点>` を単独で開いても札が見える",
			"状態が読めるまでは札を出さず、読めたら出す。値が変わったら描き直す",
		]
	}
	"R-06": {
		title: "読みは軽く、Orca に読む要求だけを送る"
		text: """
			`agentSession.options` は読む RPC の許す一覧（`READ_METHODS`）に足し、引数は `{ sessionId }` だけにする。
			ポーリングで、今あるタブの構造化 Chat のセッションだけを読む。セッションごとに覚え、新しいセッションはすぐ、チャットの状態が done でないものは 30 秒ごとに読み直す。done のセッションは初めて見たときに1回だけ読み、done から離れたら（working などになったら）また 30 秒ごとに読む。1周で読むのは 20 セッションまで（初めてのものを先に、残りは前に読んだのが古い順）、同時に 4 まで、1回の時間切れは 2 秒。消えたセッションは忘れる。
			読みに失敗しても、タブの読みと状態の文書は止めない。`chatOptions` の取得元の誤り・古さは、文書全体の `stale` と接続の判定（`connection`）に含めない（表示の値が欠けるだけにする）。
			"""
		acceptance: [
			"`ReadOnlyRpc` が `agentSession.options` を通し、`agentSession.setOption` などは通さない",
			"同じセッションを 30 秒のうちに2度読まない。done のセッションは done の間は2度目を読まない（試験で時計を進めて確かめる）",
			"1周の読みが 20 を超えず、同時の読みが 4 を超えない",
			"chatOptions の読みが全部失敗しても、ほかの取得元が新しければ文書の stale は偽で、connection は connected のまま",
			"`/api/state` の `sources` に新しい取得元 `chatOptions` の鮮度と誤りが出る",
		]
	}
}

failures: {
	"F-01": {
		title: "agentSession.options が失敗・時間切れ・知らない形のとき"
		text:  "そのセッションは前に読めた値を使い続け（次の読み直しの時刻まで）、一度も読めていなければ model・effort を missing `source-failed`（形が違えば `invalid-value`）にする。ほかのセッションとタブの読みは続ける。Orca に RPC がない（method not found）ときは取得元を `source-unavailable` にし、5 分は呼ばない。"
	}
	"F-02": {
		title: "表示名の表にない id・effort"
		text:  "id・値のまま出す。推測で名前を作らない。"
	}
	"F-03": {
		title: "狭い幅"
		text:  "幅 390px でも、札は1行に収まらなければ省略（…）し、横に巻かない。2行の節の2行目の題名も省略する。"
	}
	"F-04": {
		title: "眠っている（プロセスのない）セッション"
		text:  "`agentSession.options` を読んでも、セッションを起こしたり状態を変えたりしないことを実機で確かめる。確かめは、プロセスのない（Orca の worktree の ps にそのセッションの paneKey がなく、provider のプロセスもない）セッションを選び、読みの前後で provider のプロセス（Orca の子のプロセスの一覧）と chatStatus が変わらないことを見る。変える場合は、done・眠っているセッションを読まない作りに変え、仕様を直す（計画の S-04）。"
	}
}

constraints: [
	"AGENTS.md：実行時の依存を足さない。Orca には読む要求だけを送る。会話の本文・プロンプトを文書に入れない（options の `reportedThreadGoal`・`compactInstructions`・`conversationCommands` などは拾わない）。",
	"web は素の ES Modules で、DOM は textContent と決めた属性だけで描く（innerHTML を使わない）。",
	"状態の文書・頂点の一覧の文書は項目を足すだけで、版を変えない。",
	"launchd の登録の入れ替え（service:restart）はエージェントがしない（利用者が行う）。",
]

decisions: [
	"表示する場所は指揮の画面（頂点の行・稼働中のメンバーの木・チームの帯）と `/embed/agent` の見出し（利用者、2026-12-01、会話：「少なくともこの指揮の画面」「チャットの画面にも必ず」）",
	"1つのエージェントを2行にしてよい（利用者、2026-12-01、会話：「行数増える可能性がありますが、それは許容をします」）",
	"節の2行の分け方は、1行目にアイコン・モデル・推論・状態・経過、2行目に題名（利用者の案「モデルと作業中と時間で、その下にタスクの内容」をタスク担当が採用、2026-12-01）",
	"構造化 Chat の取得元は `agentSession.options`。`agentSession.history` の submissions はページの範囲に限られるので採らない（タスク担当、2026-12-01、調べの Artifact）",
	"表示名は Orca の `models[].label`・`efforts[].label` を使い、英語のまま（Orca の画面と同じ言葉）（タスク担当、2026-12-01）",
	"重い設定の目印は xhigh・max・fast mode で、色と `Fast` の文字だけ。通知や警告の音は出さない（タスク担当、2026-12-01。利用者の目的「気づけるように」から。利用者が変えてよい）",
	"稼働の印の要約と SpecDock の部品への表示は対象外（タスク担当、2026-12-01。利用者の「少なくともまず指揮の画面」から。後の Issue の候補）",
]

questions: []
