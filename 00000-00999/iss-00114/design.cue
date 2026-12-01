package spec

// 設計（Issue）。型 specdock/v1。

goals: [
	"モデルと推論レベルは Orca の値を変換せずに運び、値ごとの規則や一覧を持たない（新しいモデル・推論レベルでも直さない）",
	"表示用の値はサーバーの1か所（純粋な関数）で代表を選ぶだけにし、画面は決まった値を描くだけにする",
	"Orca への新しい要求は読む RPC 1つだけにし、ポーリングの費用を抑える",
	"札の見た目は1つの共有の部品にし、指揮の画面と /embed/agent で二重に持たない",
]

current: """
	model・effort は状態の文書に `ReadingFact`（tabs の agentStatus、workerLaunch の起動の値）としてあるが、構造化 Chat には取得元がない。
	画面は `/embed/agent` の畳んだ詳細の行（`agent-view.js` の buildDetail の「モデル」「推論」）だけ。指揮の画面は行の meta に agentType の文字（`apexes-dom.js` の renderRow）。
	"""

target: """
	構造化 Chat は `agentSession.options` の今の選択を読む。状態の文書の各エージェントと、頂点の一覧の文書の頂点・メンバー・チームの節・結べない行に、表示用の値 `ModelDisplay` が付く。
	画面は共有の札（`web/embed/model-chip.js`）で、頂点の行・稼働中のメンバーの木・チームの帯・`/embed/agent` の詳細の summary に出す。
	"""

design: {
	"D-01": {
		title: "構造化 Chat の設定の読み（`src/orca/read-chat-options.ts`、`src/orca/rpc.ts`）"
		text: """
			- `READ_METHODS` に `'agentSession.options'` を足す。
			- 新しい `createChatOptionsReader({ rpc })` の `read(sessionId)` が `rpc.call('agentSession.options', { sessionId }, { timeoutMs: 2000 })` を送り、応答から決めた項目だけを拾う純粋な解き方 `parseChatOptions(result)` を通す：
			  `{ current: { model: string | null, effort: string | null, fastMode: boolean | null }, catalog: { id, label, efforts: { value, label }[] }[] }`。
			  `current.model` の空文字は null。`fastMode` は真偽だけ（Orca の文字の `'false'` も偽にしない。真偽でなければ null）。`models[]` の id が空の項目（Model not reported）は捨てる。ほかの項目（reportedThreadGoal、compactInstructions、conversationCommands、contextUsage など）は拾わない。
			  結果は `{ ok: true, data } | { ok: false, error: 'failed' | 'invalid' | 'unavailable' }`（method not found は unavailable）。
			"""
		satisfies: ["R-01", "R-06", "F-01"]
	}
	"D-02": {
		title: "ポーリングでの読みとキャッシュ（`src/state/poller.ts`、`src/state/chat-options-cache.ts`）"
		text: """
			- 新しい `ChatOptionsCache`（時計を注入）：セッションごとに `{ fetchedAt, result, lastOk, readWhileDone }` を持つ。`due(sessions: { sessionId, chatState }[], now)` が読む必要のあるセッションを返す：初めて見たもの、chatState が done 以外で前回から 30 秒、done で done になってから一度も読んでいないもの（done の間は2度目を読まない）。返すのは `MAX_CHAT_OPTIONS_READS_PER_CYCLE = 20` まで（初めてのものを先に、残りは fetchedAt の古い順）。`record(sessionId, result, now, chatState)` は失敗のとき lastOk を残す。`retain(sessionIds)` が今ないセッションを忘れる。unavailable を受けたら 5 分は due を空にする。
			- ポーラーは tabs を読み終えた後（fast の組の中）、今あるタブの構造化 Chat のセッションを due に渡し、同時 4 で読み、記録してから状態の文書を組む。読みの失敗は tabs の結果を変えない。
			- 新しい取得元 `chatOptions` を `SourceName`・`SOURCE_NAMES` に足し、鮮度（fetchedAt・lastSuccessAt・stale・error）を今の取得元と同じ形で `sources` に出す。毎周（読むものがなくても）fetchedAt を記録し、その周の読みに失敗がなければ lastSuccessAt も記録する（workerLaunch と同じ）。error はその周の最初の失敗。
			- 文書全体の `stale` は `chatOptions` を除いた取得元で決める（`normalize.ts` に `DOCUMENT_STALE_SOURCES` を置く）。ポーラーの接続の判定（fast の組の全取得元が失敗したら unreachable）にも `chatOptions` を入れない。こうして、options の誤りは表示の値が欠けるだけに留まり、頂点の一覧・要約・受け箱の stale と通知は変わらない。
			- 正規化には `chatOptions: Map<sessionId, { current, ok, missing }>` と、全セッションの表示名の表を合わせた `ModelCatalog`（id → { label, efforts: value → label }。同じ id は最後に読めた label）を渡す。
			"""
		satisfies: ["R-01", "R-06", "F-01"]
	}
	"D-03": {
		title: "正規化（`src/state/normalize.ts`、`src/state/model.ts`）"
		text: """
			- chatTab の model・effort：`chatOptions` に lastOk の current があれば、`{ value, meaning: 'current-selection', source: 'chatOptions', field: 'agentSession.options.current.model' }`（effort も同じ）を readings の先頭に置き、worker なら続けて launchReadings。値がなければ、worker なら今の launchMissing、そうでなければ `chatOptions` の missing（読めていない `source-failed`、形の誤り `invalid-value`、RPC がない `source-unavailable`、値が空 `not-provided`）。
			- `AgentState` に `fastMode: Fact<boolean>`（構造化 Chat は chatOptions の `current.fastMode`、ほかは no-source）と `modelDisplay: ModelDisplay` を足す。`WorkerState` にも `modelDisplay` を足す（起動の値から）。
			- 文書の版は変えない（項目を足すだけ）。
			"""
		satisfies: ["R-01", "R-02"]
	}
	"D-04": {
		title: "表示用の値の1か所（`src/state/model-display.ts`）"
		text: """
			純粋な関数 `modelDisplay(model: ReadingFact, effort: ReadingFact, fastMode: boolean | null, catalog: ModelCatalog): ModelDisplay`。
			`ModelDisplay = { model: string | null, effort: string | null, modelId: string | null, effortValue: string | null, heavy: boolean, fast: boolean | null, basis: 'current' | 'launch' | 'observed' | null }`。
			- model：catalog に id があれば label、なければ id。effort：そのモデルの efforts に value があれば label、なければ catalog の全モデルの同じ value の label（一つに決まるときだけ）、なければ value。
			- heavy：effortValue が `xhigh`・`max`、または fast が真。`HEAVY_EFFORTS` を1か所に置く。
			- basis：model の代表（なければ effort の代表）の meaning から。
			"""
		satisfies: ["R-02", "F-02"]
	}
	"D-05": {
		title: "頂点の一覧の文書（`src/apex/build.ts`、`src/apex/team.ts`、`src/apex/model.ts`）"
		text: """
			- `ApexItem`・`ApexMember`・`UnlinkedAgentItem` に `model: ModelDisplay`（そのエージェントの `modelDisplay`）を足す。
			- `ApexTeamNode` に `model: ModelDisplay | null`：agent の節はそのエージェントの modelDisplay、dispatch の節はその worker の `modelDisplay`、どちらもなければ null。
			- 判定（status・reasons・group）は変えない。
			"""
		satisfies: ["R-02", "R-03"]
	}
	"D-06": {
		title: "共有の札（`web/embed/model-chip.js`、`web/embed/model-chip.css`）"
		text: """
			- 純粋な関数 `modelChipView(display)`：`{ text, title, tone }` を返す。text は `Opus 5.5 · Medium`、effort だけないとき `Opus 5.5 · 推論不明`、モデルだけないとき `モデル不明 · High`、両方ないか display が null のとき `モデル不明`。fast なら text の後ろに ` · Fast`。tone は heavy なら `heavy`、両方ないとき `unknown`、ほかは `normal`。title は出どころ（basis が current `今の設定`、launch `起動の値`、observed `最後に観測した値`、null `Orca から読めない`）と id・値（例 `今の設定：claude-opus-5-5 / medium`）。
			- DOM `modelChip(doc, display, extraTitle?)`：`span.model-chip.model-chip--<tone>` を textContent で作り、title を付ける。`white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%`。
			- CSS は SpecDock の変数（`--ds-*`・`--sd-*`）を先に使い、heavy は警告の色（今の `apex-mark--waiting` と同じ系統の色の変数）、unknown は薄い色。
			- `agent-dom.js`（`/embed/agent`）と `apexes-dom.js`・`apexes-team-dom.js` がこの1つを使う。札を出すかは行の組み立てが決め、`modelChip` は渡された display を描くだけ（null は `モデル不明`）。`/embed/agent.html` と `apexes.html` は `model-chip.css` を読む。`app.ts` の静的な配りの表（`STATIC_FILES`）に2つのファイルを足す（読み取りの CORS は付けない）。
			"""
		satisfies: ["R-03", "R-04", "R-05", "F-03"]
	}
	"D-07": {
		title: "指揮の画面（`web/apexes-view.js`、`web/apexes-live-view.js`、`web/apexes-team-view.js`、`web/apexes-dom.js`、`web/apexes-team-dom.js`、`web/style.css`）"
		text: """
			- 行の組み立て（apexes-view.js）：頂点の行と結べないエージェントの行に `model`（その item の model）と `showModel: true` を足し、結べない束の行は `showModel: false`。`agentType` は札の title に添える文字にする。renderRow は `showModel` が真のときだけ meta の先頭に `modelChip` を置き、今の agentType の span をやめる（結べない束の行は今のまま）。
			- 稼働中のメンバーの木（apexes-live-view.js の buildLiveTeam）：各 row に `model`（team の節の model）を足す。renderLiveTeam は節を `span.apex-live-line`（アイコン・札・状態・印・経過）と `span.apex-live-title`（題名）の2行にする（ボタンの中なので span のまま、display: block / flex で行を分ける）。字下げ（--depth）は両方の行にかける。
			- チームの帯（apexes-team-view.js の buildTeamBand、apexes-team-dom.js の renderNode）：row に `model` を足し、節を1行目（状態・札・経過）と2行目（題名のリンクか文字）にする。
			- style.css：2行の節の余白・省略。幅 390px でも横に巻かない。
			"""
		satisfies: ["R-03", "R-04", "F-03"]
	}
	"D-08": {
		title: "`/embed/agent`（`web/embed/agent-view.js`、`agent-dom.js`、`agent-frame.js`、`agent.html`）"
		text: """
			- `agent-view.js` に純粋な関数 `modelOf(state, agentId)`：状態の文書のそのエージェントの `modelDisplay` を返す（なければ null）。
			- `agent.html` の詳細の summary に `<span id="detail-model"></span>` を稼働の印（`#detail-mark`）の後に置く。`agent-frame.js` は状態を読むたびに（renderDetailArea で）札を描き直す。状態が読めるまでは空。
			- `head=compact` は今どおり題名と Open の行だけを隠し、summary の行は隠さない（今の isHeadCompact の作りで見えることを試験で確かめる）。
			- 詳細の「モデル」「推論」の行は今のまま（構造化 Chat でも値が入る）。
			"""
		satisfies: ["R-05"]
	}
	"D-09": {
		title: "説明（AGENTS.md）"
		text:  "`src/orca/` の項に `read-chat-options.ts` と READ_METHODS の追加、`src/state/` の項に `chat-options-cache.ts`・`model-display.ts`、`src/apex/` の項に model、web の項に `model-chip.js` の共有の札と2行の節を足す。"
		satisfies: ["R-01", "R-02", "R-03", "R-05", "R-06"]
	}
}

rejected: [
	"`agentSession.history` の submissions から読む：ページの範囲の中の送信だけで、`limit: 1` では出ない。切り替えの後も追えない。",
	"`agentSession.modelCatalog` で表示名を得る：workspace の読み・取得の要求を Orca に出させるので使わない。options の `models[]` で足りる。",
	"画面（web）で id から名前を推し量る（`claude-opus-5-5`→`Opus 5.5` の書き換えの規則）：Orca の label と食い違いうる。表にないものは id のまま出す。",
	"頂点の行を1行に詰める：題名・札・経過が入りきらない。利用者が2行を許した。",
	"`/api/state` を画面が読んで model を組む：頂点の一覧の文書に持たせれば、指揮の画面は今の読み（`/api/apexes`）のままで済む。",
]

compatibility: """
	`orca-web.state/v1` と `orca-web.apexes/v1` は項目を足すだけ。SpecDock は今の項目しか読まないので影響はない。
	`sources` に `chatOptions` が増える（SpecDock の画面が sources を全部描いていれば1行増える）。
	"""

risks: [
	"`agentSession.options` が眠っているセッションに対して provider のプロセスへ要求を出す作りがある（`Dy(session, requestTimeoutMs)`）。done のセッションは done の間に1回しか読まないので影響は限られるが、実機でプロセスを起こさないことを確かめる（F-04、T-09）。起こすなら done のセッションを読まない作りに変える。",
	"構造化 Chat が 100 近くあると、最初は 1 周 20 ずつで 5 周（fast の間隔 5 秒で約 25 秒）かけて読み終える。その間、読んでいないセッションの札は `モデル不明`。1周の最悪（全部時間切れ）は 20/4×2 秒＝10 秒。",
	"端末のエージェント（worker でない Claude Code・Codex）のモデルは多くが不明のまま。Orca が値を出すまで直らない。",
]
