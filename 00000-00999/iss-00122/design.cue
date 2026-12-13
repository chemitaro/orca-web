package spec

current: "iss-00120 では BellMemory が worktree と paneKey で判定を保ち、buildApexList が items に bell を載せる。known=false でも前値で点が付く。時刻は Activity の sortAt（Unix ミリ秒）。会話の発言と共通のターン ID はない。"
target: "枠の新設時に未読を固定 → 描画と可視性の確認 → 再送なしの POST → サーバーで再照合 → 専用 RPC → 通常のポーリングで反映。"
design: {
	"D-01": {
		title: "開く対象を親ページで固定する（AC1・2）"
		satisfies: ["R-01", "F-01"]
		text: """
			web/apexes.js の renderPane → noteFrame で、mountAgentFrame（web/apexes-dom.js）の返す要素が変わったときだけ世代を進める。古い予約を先に捨てる。一覧へ戻る、memberView、pagehide でも破棄。切替確認の取消しでは保持する。選択の id、現要素の dataset.agentId が一致し compose が on の頂点だけ。単独の埋め込みには親の予約がない。
			lastError がなく、直近の /api/apexes の items に同一 id が1行あり、worktreeId が空でなく bell.known と unread がともに true、sortAt が非負の安全な整数（0を含む）の場合だけ、値をコピーする。remembered、位置、lastActivityAt は使わない。不成立はこの枠では終了。以後の一覧更新で同じ id と worktree の一意な現在未読・同じ時刻を確認できなくなれば取消し。後の一覧から予約を補充しない。
			?apex= の初期選択だけ、web/activity-read.js の createRestoreHold で枠の新設を保留する。見る人がいない間の後は最初の一覧で判定が古くなり得る（S-06）。一覧と見出しは更新し、会話欄は読み込み中とする。開く時点は枠の新設時。先に枠を作る案 (b) は、開いた後の未読を取り込むおそれがあるため採らない。
			web/apexes.js の最初の load 開始で一度だけ期限を決める。隠れて読み始めない間は起算せず、開始後は再取得や可視性の変化で延長しない。isCurrent の結果だけを採用し、reduceSelection 後も復元対象を選んでいれば、成功した今回の items で同じ id が1行かつ bell.known === true となる最初の回に、描画前に保留を解く。選択が残る限り、取得失敗、行の欠落、重複、不明（前値ありを含む）では通常のポーリングを待ち、読みを増やさない。解除時の一覧だけで上記の固定を行い、既読や時刻不正なら予約なし。隠れて開く場合も同じ。
			開始から15秒以上なら時間切れを優先し、選択が残れば枠を一度だけ開き、この枠の予約を禁止する。タイマーが遅れても一覧採用時に同じ期限を照合する。解除済みのタイマーや遅着で枠を作り直さない。選択解除（reduceSelection による解除を含む）、別の頂点やメンバーへの切替、pagehide では元の保留とタイマーを破棄し、元の復元による予約を作らない。
			利用者が一覧や通知で選び直すとき、メンバーから戻るときは直ちに通常の手順で開く。応答や入力を最大15秒遅らせないためで、判定が不明ならその枠には予約しない。同じ行の再クリックは従来どおり何もしない。保留中も対応カードの操作を妨げず、頂点への下書き操作では保留を解いて枠を用意してから従来の下書きを渡す。リンクからの復元の待ちと既読条件を案内する。
			"""
	}
	"D-02": {
		title: "描画済みの末尾と可視性を照合する（AC2・3）"
		satisfies: ["R-01", "R-02", "F-01"]
		text: """
			src/transcript/hub.ts の TranscriptHub は共有した snapshot を返すことがある。buildDocument（src/transcript/normalize.ts）の readAt は読了時。長い読みを誤認しないため hub が reader.read 直前に採った同じサーバー時計の readStartedAt（ISO 文字列）も SSE 用の末尾文書に任意項目として添える。共有時に時刻を振り直さない。既存の GET、appended の形式は維持する。
			web/embed/agent-frame.js で現 EventSource の最初の snapshot.document の agent.id、session.key、readStartedAt、readAt、reduceChat の generation を控える。最初の文書の messages が空でなく表示行があり、renderChat が実際に同じ世代の行を DOM に追加し終えたときだけ証拠にする。IME 変換中の早期 return は不可、遅延描画時に判定。古いページ、appended、再描画は証拠を作らない。初回文書の不正・空・古さ、unavailable、通信エラー（reduceChat が表示を残す場合を含む）、別セッション、replacement は未送信なら終了。再接続でも再予約しない。隠れて30秒後の既存の計画的な購読休止は失敗と区別し、描画済みの同じ会話を保つ。再開の同一鍵 snapshot は既存の有効な証拠を同じ条件で再確認できる場合だけ継続。休止前に文書未着なら再開後の初回を使う。閉じた接続からの遅着は無視。
			同一オリジンの子だけが window.frameElement の専用イベントで親に変更を知らせる。親は現在の iframe 要素にだけ購読し、その contentDocument が同一で接続中かを確認。子の文書上に上記の描画済み値と失効状態のみを同期的に読める形で保持し、本文・トークンを渡さない。別オリジン・単独表示・旧版で読めなければ何もしない。文書の移動・破棄でも失効。下書きの postMessage と分ける。
			新設 web/activity-read.js の純関数は予約、現枠と描画の値、可視性、試行済み集合を受け、待機・破棄・試行を返す。id とセッション鍵を確認し、時刻はサーバーの値で sortAt + 2000 <= Date.parse(readStartedAt) <= Date.parse(readAt) を要求。不正値は破棄。2秒は記録の遅れに対する余裕で、ブラウザーの時刻や待ち時間で補わない。親子の visibilityState が visible で描画済みになった最初の機会に試行する。描画通知と双方の visibilitychange で再評価し、隠れたままなら保持。フォーカス・スクロール・タイマーに依存しない。
			"""
	}
	"D-03": {
		title: "画面ごとの一回性（AC2・4・8）"
		satisfies: ["R-01", "R-02", "R-04", "F-01", "F-03"]
		text: """
			親モジュールに Map<agentId, Set<sortAt>> を1つ置く。未試行から準備中への遷移と集合への登録を、トークン取得の前に同期的に行う。準備の失敗も消費する。web/write.js の createWriter.send は401で再送するため使わず、同じ非公開の ensureToken と request を使う再送なしの専用メソッドを追加する。POST /api/token 後、fetch 直前に世代・現要素と文書・選択・表示した鍵・現在の一覧・可視性を再確認。一致しなければ中止し、未試行に戻さない。準備中の判定に自分の登録を重複と数えない。
			同じオリジン、referrerPolicy same-origin、cache no-store、redirect error で1回。完了待ちの多重発火、401、拒否、切断で再試行しない。POST 開始後の切替は取り消せず、結果で新しい枠やベルを変更しない。unsupported だけは親ページの以後の試行を止める。集合は iframe を越えて維持し、永続化しない。別ページ・他端末・ページ再読込は独立であり、分散した一回性は保証しない。
			"""
	}
	"D-04": {
		title: "HTTP の契約と守り（AC5・6・8）"
		satisfies: ["R-03", "R-04", "F-02", "F-03"]
		text: """
			src/server/app.ts の createAppHandler に独立した POST /api/activity/read を追加。既存の checkHost（不一致421）、guardWrite の checkSameOriginWrite（POST 以外405、application/json 以外415、Origin が http://<Host> と一致しないか Sec-Fetch-Site が存在して same-origin でない場合403）、checkToken（X-Orca-Web-Token なし・不正・期限切れ401）をこの順で使う。成功も拒否も CORS なし。事前検査を含め失敗時に Orca を呼ばない。送信・質問回答用の sendEnabled とは独立した本人許可済みの操作とし、設定や権限の変更口は足さない。
			クエリなし。readBody で最大16 KiB、JSON オブジェクトのキーは agentId、worktreeId（いずれも空白だけでない文字列、変換せず比較）、sessionKey（会話の session.key、小文字16桁の16進）、observedSortAt（D-01 の数値）ちょうど。配列、余分な鍵、欠落、型違い、巨大・不正入力は400 invalid_request。worktreeId は照合用で宛先決定に使わない。描画と可視性は自前の画面が保証する。トークンは他サイトからの偽要求を防ぐもので同一オリジンのコードやローカルのプロセスの閲覧を証明しない。
			拒否は {ok:false,error:固定コード}。対象の不一致は409 target_changed、確認不能・未配線は503 unavailable、非対応は501 unsupported、結果不明は502 unconfirmed。応答が applied=true のときだけ200 {ok:true,result:"submitted"}。エラー文・要求値を返さない。既存の STATIC_FILES に新設 JS を同一オリジン用として登録する。
			"""
	}
	"D-05": {
		title: "書く直前に最新の行から一意性を確認する（AC6）"
		satisfies: ["R-03", "F-02"]
		text: """
			src/state/poller.ts の StatePoller に既読専用の同期スナップショットを追加。snapshotSync の状態と同じ時点の worktreePs、tabs、workers の正規化前の行を内部だけで参照する。読み取り用 BellMemory の前値、snapshotWithExtras の bell、normalizeState の psByPane は単独では全域の重複を検出できない。接続 connected、3取得元のデータあり、エラーなし、成功済み、既存の stale と truncated がともに偽、ps と tabs は同じ fast 周回（取得開始値一致）が必要。無関係な取得元の欠測では止めない。
			S-06（85f838e）で fast の tabs と worktreePs は並行して読み、両方が終わってから同じ周回開始時刻で続けて記録する。片方の失敗も同じ時刻で記録し、前値と誤りを保持して照合を通さない。ps 記録後に成功かつ新しければベルの記憶を更新する。terminals は独立に記録し、その完了も待ってからベルを整理し chatOptions を読む。
			src/orca/read-state.ts では投影時に落ちる行が一意性を壊さないよう、既読用にだけ列挙の完全性を内部で記録する。対象の照合に必要な一覧形の破損、worktree や dispatch の識別不能による脱落、親・worker の識別子の型異常、worker-list の hasMore=true で次カーソルなし等は確認不能。端末は pickAgentStatus が捨てる providerSession.id を生で広げず、pickTab 時に会話と同じ sessionKey を内部用に導出。公開状態・録画に秘密やパスを増やさない。
			新しい純関数で全 worktree を通じて照合。状態の agents で id 一意、terminal-tab または chat-tab、paneKey が空でなく所有者1、src/apex/build.ts の place と同じ親なし（parentPaneKey.value が null）かつ worker が null。候補の worktreeId は要求、タブの所属、ps の所属で完全一致。端末は terminalTabIdentity の paneKey 必須、構造化 Chat は chat:<タブid> と structuredPaneKey(sessionId)。該当 id のタブも該当 paneKey を作るタブも全体で同一の1件。全 ps の同じ paneKey も1件で、親なし、activity.listed=true、unread=true、sortAt が要求と厳密に一致し未来でない。worker の structuredSessionId が Chat のセッションと一致する行、または端末の terminal と terminalHandle が一致する行が1件でもあれば重複時を含め拒否。端末は handle 必須、agentStatus.orchestration の親・dispatch があっても拒否。セッション鍵は両種とも src/orca/read-transcript.ts の sessionKey と同じ計算で要求と照合する。
			初回の同期判定を通った場合だけ ReadOnlyRpc で session.tabs.listAll を新たに1回読み、同じ全域のタブ照合を行う。snapshots[].worktree を用い、重複を除外してから resolveFromTabs の key を照合する（先勝ちと createTranscriptReader の1秒キャッシュを避ける）。再度同期スナップショットで全条件を検査し、前後と直読で id、種別、worktree、タブ、端末なら handle、paneKey、セッション鍵が同じ場合のみ直ちに専用の門に渡す。確認待ちに非対応が判明した場合も止める。ps と worker は共有の最新値を使い、要求ごとに CLI を増やさない。
			"""
	}
	"D-06": {
		title: "許可した RPC と結果の扱い（AC7・8・9）"
		satisfies: ["R-04", "R-05", "F-02", "F-03", "F-04"]
		text: """
			新設 src/orca/activity-read.ts に処理と ActivityReadRpc を置き、src/orca/wiring.ts の wireOrca で UnixSocketRpc を包む。src/server/main.ts が読み取り口・同期参照・専用の門を組み立て、全リスナー共通の処理を注入。ReadOnlyRpc、OpenRpc、SendRpc の許可を変えない。
			門は agentActivity.setRead と {paneKeys:[照合済みの空白だけでない文字列1件],read:true,upToTimestamp:observedSortAt} だけ。型・数・鍵を実行時に検査し、新しい配列と物に組み直して渡す。余分な鍵、別 method、read=false、複数、時刻なし、負数・小数・非有限・非安全整数は輸送前に拒否。任意の envelope や options を受けず、時間切れは固定15秒。再送・代替 CLI なし。
			setRead の orca-error の code が method_not_found ならプロセス内で以後の要求を止める。applied=true 以外の成功形、他のエラー・例外・時間切れは unconfirmed。試みた RPC ごとにアプリの標準エラーへ JSON 1行、agentId（端末では paneKey と同値になり得るため全種類で sha256 の仮名）、sortAt、result（submitted、unsupported、unconfirmed）のみ。ログ失敗を再試行の契機にしない。拒否した入力は記録しない。会話、パス、識別子の原文、認証情報、Orca のエラー文は残さない。応答やログを既読の証にせず、通常の worktree ps → bell → 一覧更新だけで点を変える。
			AGENTS.md の許可・実機検証・画面と README.md の既読の説明を更新する。I5 では計画の隔離条件の下で、送信の対象・上限・回数と会話の末尾を照合し、既読と別対象・worktree の旗への影響を ps で判定する。OS 通知、Orca の完了の点、別の検証用端末での表示はマージ前に本人が目視する。
			"""
	}
}
compatibility: "既存の一覧・状態の応答と操作を維持する。古い画面・古いサーバー・描画の証拠なしでは表示だけ。作業場所全体への worktree.set は作用が広く、ローカルの既読管理は Orca とずれるため採用しない。"
risks: [
	"orchestration の周回が長引くと workers の最終成功から30秒を一時的に超え、workers.stale で正当な要求も unavailable になり得る。S-06 の 85f838e での再測定では0回、Phase C の追加観測（2de588a）では3回中1回。構造化 Chat で書き込みは0回、その後に新しいタブで開き直すと既読になった。同じページで同じ未読を選び直しても再試行しない。worker の誤認を防ぐため新しさの条件を維持し、次の周回を待つ再照合も再送もしない。",
	"readAt と読み始めは内容到達の代用。記録の遅れは I5 で測る。2秒未満で開いた場合は意図的に見送る。",
	"最後の読みと送信は不可分にできない。取得間隔内の役割変更、同じ時刻の別ターン、同じ返答を他端末で手動で未読に戻す競合を完全には識別できない。Orca の窓が応答しない場合の marks、通知の取り下げ、旗への影響は実測と区別する。",
]
