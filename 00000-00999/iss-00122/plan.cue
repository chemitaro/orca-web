package spec

goal: "指揮の画面で開いた頂点の既読を、別の通知を消さずに Orca と共有する。"
steps: {
	"S-01": {title: "決めた形の既読だけを一度通す門を作る", realizes: ["R-04", "F-03"], status: "done", session: "impl"}
	"S-02": {title: "共有状態と直読したタブで送ってよい一人を決める", realizes: ["R-03", "F-02"], status: "done", after: ["S-01"], session: "impl"}
	"S-03": {title: "保護した HTTP から門までを接続し結果を限定する", realizes: ["R-03", "R-04", "F-02", "F-03"], status: "done", after: ["S-02"], session: "impl"}
	"S-04": {title: "末尾の読みと枠での実描画を識別できるようにする", realizes: ["R-02", "F-01"], status: "done", after: ["S-03"], session: "ui"}
	"S-05": {title: "開いた未読だけを固定し可視時に一度送る。方針と案内を更新する", realizes: ["R-01", "R-02", "R-04", "R-05", "F-01", "F-03"], status: "done", after: ["S-04"], session: "ui"}
	"S-06": {title: "I5 の隔離受け入れで既読の作用と時刻の前提を判定する", realizes: ["R-01", "R-02", "R-04", "R-05", "F-04"], status: "done", after: ["S-05"], session: "ui"}
	"S-07": {title: "復元時に頂点の判定が分かるまで最長15秒待ち、I5 の復元を再確認する", realizes: ["R-01", "R-02", "R-05", "F-01", "F-04"], status: "done", after: ["S-06"], session: "ui"}
}
tests: {
	"T-01": {title: "AC7 偽輸送で正しい要求の厳密な形と1回を確認。read=false、mark、clear、worktree.set、欠落・空・複数鍵、時刻なし・文字列・負数・小数・NaN・Infinity・安全整数外、余分な鍵や封筒を0回とし、0は通す。既存3門でも setRead を拒否", verifies: ["R-04", "F-03"]}
	"T-02": {title: "AC6 端末と構造化 Chat を合成し、親なし頂点を受理。別 worktree にまたがる同一 paneKey、重複 id・タブ・ps、同一セッションの複数 worker、親不明、メンバー、タブなし、空の鍵、別会話、別所属を拒否", verifies: ["R-03", "F-02"]}
	"T-03": {title: "AC6 時刻・判定違い、前値、未掲載、未来、取得失敗・期限超過・途中周回・打切り・不正行・ページ欠損・未接続、直読中の変化と重複は書き込み0回。既存の公開応答に内部値を出さない", verifies: ["R-03", "F-02"]}
	"T-04": {title: "AC5・6 HTTP 統合で実トークンと偽 Orca を使い両種の成功を確認。Host、method、Origin、Sec-Fetch-Site、Content-Type、期限切れ・欠落、クエリ、配列、余分な paneKey・read、型、サイズの各拒否で Orca 呼出0、全応答 CORS なし", verifies: ["R-03", "F-02"]}
	"T-05": {title: "AC7・8 applied 真・偽、未知形、切断、例外、時間切れ、権限拒否、非対応と次回停止を検証。HTTP とログの許可項目を検査し、失敗後に読み取り継続、送信後の ps 未読→不明→既読でだけ点と並びが変わる", verifies: ["R-04", "F-03"]}
	"T-06": {title: "AC3 偽時計で末尾の共有・時刻差が開始1900ms/読了2100msなら破棄・開始2000ms/読了2000msなら許可・開始2001ms/読了2000msなら破棄・不正時刻、空・古いページ、IME 遅延、別セッション、エラーと旧接続の遅着を区別し実際の描画済み値を検査", verifies: ["R-02", "F-01"]}
	"T-07": {title: "AC1〜3 手動選択、復元の初回成功・失敗・時間切れ、裏で開く、初回可視化の前後、30秒休止と再開、通知、メンバーへの切替と戻り、単体表示を検証。未知・欠測・時刻なし、見出しの記憶だけなら送らない", verifies: ["R-01", "R-02", "F-01"]}
	"T-08": {title: "AC2・4 トークン待ちに選択解除・A→B→A・非表示・別時刻・別文書・失効で POST なし。可視イベント重複、401・通信失敗・再接続、同じ組の開き直しは高々1回。新しい未読はそのまま、別時刻を開き直せば1回", verifies: ["R-01", "R-02", "F-01", "F-03"]}
	"T-09": {title: "AC1〜9 合成した親画面と iframe、HTTP、偽輸送をつなぎ、固定値、呼出数、選択と枠の維持、点と数・順序、非対応後の表示、送信と下書きの回帰なし、案内との整合を確認", verifies: ["R-01", "R-02", "R-03", "R-04", "R-05", "F-01", "F-02", "F-03"]}
	"T-10": {title: "AC9 I5。検証先不明なら実行せず停止。専用頂点の前後を比較し、既読の上限と回数、次ターンの未読、同居する別の検証先と worktree の旗の不変を確認", verifies: ["R-01", "R-02", "R-04", "R-05", "F-04"]}
	"T-11": {title: "AC1〜4 偽時計と合成の一覧で復元を検証。初回不明（前値あり）→別頂点だけ既知→対象が14999msで既知未読ならそこで初めて枠を1つ作り、描画・可視化後にその sortAt で1回だけ。最初の既知が既読・時刻不正なら即表示し後の未読にも0回", verifies: ["R-01", "R-02", "F-01"]}
	"T-12": {title: "AC1・2・4・9 初回失敗・選択が残る欠落・重複からの回復と最初の使える一覧に対象がない場合の解除、古い応答、非表示、期限の延長なし、15000msちょうど・超過・タイマー遅延で予約なし、解除・切替・pagehide 後の遅着を検証。手動・通知・メンバーから戻る場合は不明でも即表示し後から送らない。I5 で初回不明からの復元を再測定", verifies: ["R-01", "R-02", "R-05", "F-01", "F-04"]}
}
verification: """
	## 実装step
	Phase B は iss-00120 反映済みの開始 SHA を固定し、下記を直列に行う。S-01〜05 と S-07 の自動試験は合成データで tdd の Red → Green を記録し、各手順で npm run lint と対象試験を通す。activity-read.test.ts は各ディレクトリに新設する試験名。各手順の区切りレビューは S-05 だけ。
	- S-01 D-06、AC7、T-01。node --test test/orca/activity-read.test.ts で許可形だけが偽輸送に届く。
	- S-02 D-05、AC6、T-02・03。node --test test/state/activity-read.test.ts test/orca/activity-read.test.ts で完全な行と直読の一致時だけ宛先を返す。
	- S-03 D-04〜06、AC5〜8、T-04・05。node --test test/server/activity-read.test.ts test/server/apexes-api.test.ts で応答・記録・回数と非対応時の停止を確認して ui に渡す。
	- S-04 D-02、AC3、T-06。node --test test/transcript/hub.test.ts test/web/activity-read.test.ts で描画完了前に試行可能にならない。
	- S-05 D-01〜04・06、AC1〜9（実測は次）、T-07〜09。node --test test/web/activity-read.test.ts test/server/activity-read.test.ts test/web/apexes-navigation.test.ts と AGENTS.md・README.md の差分照合。ui 担当が統合し、両種の会話から偽輸送までの値・回数と失効を実証する。
	- S-06 D-06、AC9、T-10。区切り合格と下記の準備後のみ、専用の一時起動スクリプト（下記）を node <検証用スクリプト> で起動し、画面 と orca worktree ps --json --limit 1000（対象のみ抽出、原文を保存しない）で実測する。本人か統括が隔離を確認できなければ未完のまま返す。
	- S-07 D-01〜03・06、AC1〜4・9、T-11・12。node --test test/web/activity-read.test.ts test/web/apexes-navigation.test.ts test/server/activity-read.test.ts で親の配線から偽輸送まで確認。枠の維持、下書き・再クリック・取消し、AGENTS.md・README.md の案内も照合する。自動試験後、S-06 と同じ命令・隔離条件で I5 の該当観測をやり直す。見る人のいない間の後に ?apex= で開き、初回不明→期限内に既知未読→表示後1回だけ既読、別対象と次の返答は不変を report.md に記録する。未再現や必須観測の不足は合格にせず統括へ返す。

	## I5 の受け入れ
	1. 統括か本人が用意した業務と分離した検証 worktree とテスト用頂点（端末・構造化 Chat）だけを使う。同居する比較用も検証用。空のブラウザー環境で復元や他の利用者のアクセスを防ぎ、Git 管理外の .workbench に一時スクリプトを置き、src/server/main.ts と同じ wireOrca・StatePoller・TranscriptHub・createAppHandler と実物の既読処理を使う。127.0.0.1 の未使用ポートだけで待ち受け、開く口・送信の依存は渡さず、専用の門の呼び出しを包んで実測前に固定した検証先の paneKey 1件以外を遮断する。通常配布に試験用の解除口を設けない。Orca の停止、常駐の変更、業務中の対象での試行を禁止する。
	2. Orca 側の自動既読を避けて検証先に識別できる無害な返答を用意。ps で対象と比較用の未読・sortAt と worktree の旗（unread・hasHostSidebarActivity）を確かめ、指揮画面で対象だけを開く。端末・構造化 Chat それぞれで、初回の SSE snapshot の末尾に用意した返答が実在することを確認し、末尾発言時刻・readStartedAt・readAt からそれぞれ開いた時の sortAt を引いた差をミリ秒で記録する。2000 ms ≤ readStartedAt − sortAt ≤ readAt − sortAt を確認する。両種とも照合に成功した試行で、表示後の POST と既読 RPC が各1回で、paneKey は対象1件だけ、upToTimestamp は固定した sortAt であること、ソケットの権限と結果を確認する。以後の ps で対象だけが既読になり、別対象と worktree の旗は変わらないことを確かめる。workers.stale で照合できない場合は unavailable・RPC 0回・同じページで再送なしを記録し、成功例には数えない。
	3. 開いたまま次の返答を発生させ、その未読が次の複数回の ps と画面で残り追送0を確認。別試行で送出直前に検証用の輸送を一時保留し、新しい未読を確認してから元の上限で1回だけ通し、新しい未読が残ることも確認。隠れた画面では送らず、可視化後に1回だけ送ることも確認する。窓なしは安全に分離できる環境だけで試し、窓を強制終了しない。
	4. 時刻差・件数・作用の有無・版と候補 SHA のみ report.md に残す。試験用プロセスと一時物を片付ける。権限不足、末尾欠落、予想外の作用、必須観測不能は合格にせず統括へ戻す。2秒の変更は観測に基づく仕様再採択が必要。窓なしの追加観測は未確認を明記して残せる。以下の3項目は I5 の必須観測から外し、未確認のまま合格の証拠には使わない。

	## マージ前の本人の確認
	Orca の窓が応答する状態で、検証用の未読の頂点と比較用の頂点の両方に OS 通知と完了の点があることを確かめる。本人が候補版の指揮画面で前者の会話だけを開き、当該返答の OS 通知と完了の点だけが消えるかを確認する。同じ Orca の状態を読める別の検証用端末では会話を開かず、一覧の更新で当該頂点だけが既読になるかを前後で比べる。I5 の待ち受けを広げず、業務の宛先は使わない。確認できない項目や予想外の作用があればマージを保留し、統括に戻す。

	## モデルと推論
	統括の依頼書と policy.md §2 の strict 欄を適用。担当・値・根拠は execution に記録。仕様と区切りと最終の各回は同方針 §3 の Gemini 4 Neon（Google、neon、推論指定なし）を併用し、未取得理由を記録する。仕様作成者は実装しない。

	## 関門
	区切りは S-05 後、Phase B 基点から S-05 までの全差分。既読による通知の取り下げを自動で戻せないため、実機に進む前に code-reviewer 1名（axis: both）で権限の限定と表示から送出までの競合を検査する。P0・P1 を解消してから S-06 に進む。
	最終品質ゲートは S-07 後、同基点から候補 HEAD までの全差分と I5 の記録。functional-correctness、requirements-closure に test-adequacy を追加。worker の誤判定、秘密の露出、重複・再送、上限と描画のずれを重点にする。実機の結果に影響する修正時には該当観測もやり直す。
	test_commands: ["npm run lint", "npm test", "npm run build"]（HTTP と画面の統合試験を含む全自動検証。I5 は別途上記の限定手順）
	record_paths: []（SpecDock の report.md は main の管理外）
	second_opinion: chatgpt（Latest / Extra High。未取得なら別の review-run で openai GPT-6.3 Astra / high）
	merge: owner（strict）。CI 合格後、統括は PR の HEAD が最終品質ゲート合格 SHA と一致しマージ可能であることを確かめ、本人に上記3項目の確認とマージを依頼する。確認後に本人がマージする。
	"""
rollback: "問題時は統括が新しい経路の利用を止め、実装差分を戻して旧版に戻す。既読済みの印や取り下げた通知は戻せない。未読への書き戻しを自動化しない。"
exit: "AC1〜9、T-01〜12、区切りと最終品質ゲート合格を照合し、制約と証跡を統括へ渡す。統括が本人にマージ前の確認とマージを依頼する。"
execution: {
	sessions: {
		spec: {task: "仕様作成のみ", model: "GPT-6.3 Astra", effort: "xhigh", rationale: "provider: codex。統括が Phase A 依頼書で指定。policy.md §2 仕様作成、本人の暫定切替。"}
		impl: {task: "S-01〜03", model: "GPT-6.3 Astra", effort: "medium", rationale: "provider: codex。policy.md §2 テストで確かめられるバックエンドの実装。"}
		ui: {task: "S-04〜07", model: "Opus 5.5", effort: "medium", rationale: "provider: claude。policy.md §2 フロントエンド・方針文書の実装とその受け入れ。"}
	}
	reviews: {
		spec: {role: "仕様主レーン（anthropic）", model: "Opus 5.5", effort: "high"}
		second: {role: "仕様副レーン（openai）", model: "GPT-6.3 Astra", effort: "high"}
		code: {role: "区切り（anthropic、policy.md §2 スポットの値）", after: "S-05", model: "Opus 5.5", effort: "high"}
		gate: {role: "最終品質ゲート主レーン（openai）", after: "S-07", model: "GPT-6.3 Astra", effort: "high"}
		opinion: {role: "最終品質ゲートの2人目（ChatGPT）", after: "S-07", model: "Latest", effort: "Extra High"}
	}
}
