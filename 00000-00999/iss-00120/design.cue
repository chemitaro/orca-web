package spec

current: "3babc406 の pickPsWorktree は activity を捨て、画面は完了の一部を閲覧時刻と比較する。compareItems は group、lastActivityAt 降順（欠けは後）、id 順を決める。"
target: "ps の読み → ポーリングの内部値 → 頂点の一覧 → 表示段の決定 → 点と見出し。判定の保管はサーバーのメモリ1か所に限る。"
design: {
	"D-01": {
		title: "値の取り出しと録画の境界（AC1・2）"
		satisfies: ["R-01", "F-01"]
		text: """
			src/orca/read-state.ts の OrcaPsAgent と pickPsWorktree に activity を追加。非配列の物で listed と unread が共に boolean のときだけ新しい物に写す。その他は null。sortAt は有限の非負数（Unix ミリ秒、0を含む）をそのまま、欠落・不正なら null。文字列の変換や原文の展開をしない。既存の taskTitle と区別する。
			録画は合成の CLI fixture をテスト内に足す。src/orca/replay/sanitize.ts の sanitizeRecording は再帰的に真偽と数値を保ち、FREE_TEXT_KEYS の title を仮名化し、秘密の鍵を落とす。これを利用し、公開用の例は3項目に限る。検査用にだけ合成の title・秘密を混ぜ、assertRecordingSafe が未処理の例を拒むことも独立に確認。許可表を広げず、他の activity（worker の文字列等）を変えない。
			"""
	}
	"D-02": {
		title: "読みの鮮度と同じエージェントの前値（AC3・4）"
		satisfies: ["R-02", "F-01"]
		text: """
			src/state/poller.ts の StatePoller ごとに、worktreeId と paneKey の組を鍵に直近の有効な判定を記憶する。区切り文字を連結せず二段の Map を使う。worktreePs の読みを記録するとき、今回の全行から鍵ごとの件数を先に数える。新鮮な成功分で鍵が空でなく一意かつ D-01 が有効な行だけ、既読も含め未読と時刻を組で置換する。新しい未読に時刻がなければ古い時刻を捨てる。鮮度は normalizeState と同じ worktreePs の error・lastSuccessAt・経過と間隔の規則を共有する。別の取得元だけの stale では止めない。truncated でも実際に読めた一意な行を使い、不在を消滅とみなさない。
			snapshotWithExtras で state と同じ読みから、各エージェントの worktreeId と正規化済み paneKey で照合する。端末・untabbed はその鍵、Chat は src/state/normalize.ts の structuredPaneKey を共有し、ps 行が消えて paneKey が null でも同じ worktree と tabId の一意な Chat の sessionId から前値だけを引けるようにする。現在値には正規化で実際に結べた行が必要。照合先が複数のエージェントに重なるときは割り当てない。別 worktree や別セッション、鍵を確定できない行に前値を流用しない。
			worktreePs が stale、今回の行・判定がない、同じ鍵の ps 行が重複した場合は現在値なし。同じ鍵の前値があれば使う。全件の新鮮な ps と tabs が揃った fast の周回後に、両方から消えた鍵だけを捨てる（端末は terminalTabIdentity、Chat は上記の式で生存を確認）。途中の読みによる削除、一覧の project 絞り込みによる削除をしない。再起動時は空。照会がない間も有効な読みを反映する。
			"""
	}
	"D-03": {
		title: "頂点専用の応答（AC2〜4）"
		satisfies: ["R-01", "R-02", "F-01"]
		text: """
			src/apex/extras.ts の OrchestrationExtras にベル専用の任意の表を追加する。正規化したエージェントごとの照合結果の写しを渡す。workers の activity は作業状態であり兼用しない。利用者は指揮の画面だけなので、読み取り CORS のある orca-web.state/v1 に項目を増やさない。src/server/app.ts の /api/apexes は既に extras を渡す。追加の RPC、CLI、HTTP の口は不要。
			src/apex/model.ts の ApexItem と src/apex/build.ts の buildApexList で items[] に bell: {known: boolean, unread: boolean | null, sortAt: number | null} を必ず付ける。known=true は現在の有効な判定、unread は真偽、sortAt はその判定の数値または null。known=false は不明、残る2値は前値、前値なし（extras がない経路を含む）は両方 null。listed は外に出さない。頂点本人だけを引き、members・team・unlinked に付けない。paneKey、sessionId や生の activity を出さない。判定・並び・通知の入力にベルを混ぜない。
			"""
	}
	"D-04": {
		title: "表示段と点を同じ判定で作る（AC5〜7）"
		satisfies: ["R-03", "R-04", "F-02"]
		text: """
			web/apexes-view.js の buildApexesView は bell?.unread === true を前値も含め唯一の条件とする。API の items を変更せず、各頂点を一度だけ振り分ける。done_older・sleeping・unknown の未読の表示先を done_recent とし、他は元の group。各表示段の写しを安定ソートする。未読を先にし、双方が未読なら有効な時刻ありを先、両方あれば降順、同値・双方なし・双方非未読は入力順。group と状態の印を上書きしない。compareItems の変更だけでは段を越せない。unlinked は従来どおり。boardColumns は配置を維持。
			apexRow の unseen に同じ真偽を渡す。各段の count と見出し3件は移動後の表示行数から、新着は全段の点の合計から作る。タイトル・favicon は既存の対応が必要の件数を使う。web/apexes-dom.js の apex-unseen の位置・スタイル・aria-label と title「新着」は維持する。
			"""
	}
	"D-05": {
		title: "閲覧と未読判定を分離する（AC5・7）"
		satisfies: ["R-03", "R-04", "F-02"]
		text: """
			web/apexes.js の seenMap、閲覧時間・可視性による既読処理と掃除、DOM 側の createSeenStore・createSeenTracker、view 側の旧比較・pruneSeen・関連定数と引数を撤去する。旧鍵は放置し、通知など別の保存処理は維持する。旧応答で bell がなければ点なし・元の順。取得失敗時は従来の lastDoc を保つ。
			選択は引き続き id。表示位置から再選択しない。renderPane から mountAgentFrame に渡す対象 id と compose が同じなら同じ要素と src を保つ。メンバーを表示中も同様。移動先が畳まれても勝手に開閉・遷移しない。
			"""
	}
}
compatibility: "orca-web.apexes/v1 の加算変更。旧画面は未知の項目を無視する。README.md と AGENTS.md の旧既読説明も実装時に置き換える。"
risks: ["Orca が判定を公開しない期間には古い点が残り得る。known で現在値と区別できる。完全な消滅を観測できず同じ鍵が再利用された場合、次の有効な判定まで区別できない。"]
