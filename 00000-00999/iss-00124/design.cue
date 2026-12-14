package spec

goals: ["識別は表示層に閉じ、開く操作はクリック時の読み直しで決める。両者の成否を連動させない。"]
current: """
  2026-12-14、基点 e4d5587、Orca 1.4.309。read-state.ts の pickPsWorktree は bot と botHome を捨てる。web/apexes-dom.js の renderRow は project がなければ一律にプロジェクト不明。実測で bot list の chats.home は真偽値でセッション ID ではない。ps の Bot 付き git 1件は botHome キーなし。
  list --limit 1000 は568件、folder: は0、ps --limit 1000 は573件、うち Bot 本拠5件。両方 truncated=false。実 CLI 読みと available を固定した OpenService（RPC は呼ばれたら失敗する偽物）で本拠5件とも #resolveWorktree が worktree_not_found。別途 ReadOnlyRpc の session.tabs.list に id:folder:<uuid> を渡すと5件とも worktree が一致し、type=agent-session の既存タブを parseTabsSnapshot と chooseTarget で選択できた。Bot の git は list にあり同じ読みで2タブを個別に選べた。git の実画面の失敗は未再現。
  同版 app.asar の packed-backend で worktree.activate → activateManagedWorktree → resolveGitWorktreeSelector と getRepo が必要。session.tabs.activate → activateMobileSessionTab の host の focusEditorTab(d.id,s) は userInitiated を渡さず、renderer の App の onFocusEditorTab は別 workspace の agent-session をその場合捨てる。したがって folder への切替に本体側の対応が必要と判断する。これはコードからの判断で、実機で activate は送っていない。
  """
design: {
 "D-01": {
  title: "読み取りの入口と値の削減（AC4、5）"
  satisfies: ["R-03","R-04","F-01"]
  text: """
   src/orca/orca-cli.ts の ReadOnlyOrcaCli にだけ正確な2語 ['bot','list'] を許す。OrcaCli.json が --json を付加するのでフラグ、余分な語、接続先変更をすべて拒む。OPEN_COMMANDS の元の READ_COMMANDS は変えない。新設 read-bots.ts は result.bots の配列から空白だけでない name と空でない文字列 specialty（なければ null）だけを Map にする。前後空白を含む名は無効、大小文字を区別し完全一致。重複名は全候補を無効化。非オブジェクトや名の壊れた行、unreachable が空配列以外（欠落含む）、truncated=true、CLI 失敗は全体を空にする。例外・stderr・原文を出さない。
   pickPsWorktree に内部専用の bot、botHome、workspaceKind を明示抽出。型不正を省略と混同しない。bot chats、bot work list は不要。既存の Chat 題名と仕事の木で足り、lastAsked・lastSaid の収集を避けられる。録画コマンドに bot list を足さず、replay/sanitize.ts の自由文と独立検査で bot、specialty、lastAsked、lastSaid の生値を残さない。fixture は架空名・架空文だけ。
   """
 }
 "D-02": {
  title: "ポーリングに影響を閉じ込める（AC4、5）"
  satisfies: ["R-03","R-04","F-01"]
  text: """
   wiring.ts の pollerReaders から任意の Bot 読み手を StatePoller へ注入。slow の readState 可の周回ごとに1回、repos 等と並行に開始。初回 snapshot の待ち条件には加えず、完了まで空でもよい。専用の短い上限（2秒、専用 OrcaCli の timeoutMs）を設定し多重起動せず、周回番号と capability の runtimeId を照合し古い完了は破棄。失敗・利用不可・runtime 変更・停止で破棄し、成功後120秒以上経過でも使わない。未注入なら読まない。既存の capability 必須一覧、接続判定、stale、sources、世代、既読用の同時記録を変えない。
   snapshotWithExtras で snapshotSync と同じ同期区間に、接続中かつ worktreePs が新しく完全（非 stale、非 truncated、activityIncomplete でない）なときだけ、ps と有効な表を純粋関数に渡す。extras.ts の任意 Map（worktreeId → 名前・役割・本拠か）に限定。state 正規化やログに広げず、後の /api/apexes の読みで反映する。
   """
 }
 "D-03": {
  title: "帰属と表示情報を決める（AC1、3〜5）"
  satisfies: ["R-01","R-02","R-03","R-04","F-01"]
  text: """
   ps の worktreeId が全行で一意で bot が表にある場合だけ採用。folder-workspace かつ botHome=true を本拠、git かつ botHome=false またはキー省略を仕事とする。不一致・未知の種別は無効。パス、repo、題名、ID の見かけでは結ばない。src/apex/model.ts、build.ts で頂点と結べない agent 行に任意の bot を追加。本拠の chat-tab だけ {kind:'chat',name,specialty:string|null}、それ以外の帰属ありは {kind:'work',name}。Chat の情報は tabs が古い・不完全なら省く。既存 title、project 等は不変。結べない束は対象外。
   team.ts で既存の木を組んだ後、agent は agent.worktreeId、dispatch は worker.worktreeId.value で直接の帰属を先に採る。明示の Bot が別人ならその名。直接の指定がない（ps の一意な行に bot がない、または閉じた Dispatch で workspace 行なし）ときは、結び付いた頂点の Bot 名を引き継ぐ。重複、壊れた指定、照合できない名前では代用しない。この区別用に無効なキーの集合も内部で渡す。継承は tabs・workers・tasks・runs が新しいときだけ。節には任意の botName:string だけを加える。members の別配列やカードへの追加なし。帰属なしは追加キー自体を省く。判定、順序、折り畳み、件数に使わない。
   """
 }
 "D-04": {
  title: "名前を先に読み、役割を一行で読む（AC1〜4）"
  satisfies: ["R-01","R-02","R-03"]
  text: """
   web/apexes-view.js の baseRow で表示用だけを作る。Chat は名前 · 従来題名（欠落時の従来代替も維持）。apexRow 経由で右の見出しにも反映。apexes-dom.js の renderRow は Chat のとき「bot: 名前」に役割の先頭行（CRLF、CR、LF で分割し trim、空なら省略）を添える。札の title は名前と改行と役割全文。実在する project は残し不明表示だけを置換する。仕事は従来の project 表示に小札を追加。apexes-live-view.js と apexes-team-view.js で botName を渡し、apexes-dom.js の稼働の木と apexes-team-dom.js の節の状態行に同じ小札を出す。
   新規要素は textContent と title のみ。style.css で min-width:0、幅上限と一行省略を役割に適用し、名前も長ければ末尾省略し全文を title に残す。狭幅は札を次の行に折り返せる。既存の390px以下の行の Open 非表示、右見出しの操作、900px 境界を保つ。元の API 値、通知用の題名、openTargetOf、選択、iframe の鍵、ベルを変えない。
   """
 }
 "D-05": {
  title: "既存の切替操作へ安全につなぐ（AC6、7）"
  satisfies: ["R-05","R-04","F-02"]
  text: """
   src/orca/open.ts の OpenService で、従来の list（必要時は totalCount まで再読）が成功し、最終応答が明示的に truncated=false、totalCount が行数と一致し、id または path の一致が0件の場合だけ追加解決を許す。候補は小文字の標準 UUID 形式の folder:<uuid> と空でない chat:agent-session:<sessionId> の組だけ。重複や list 異常は従来失敗のまま。既存の一意な Git 解決と選択規則を変えない。
   OpenOrcaCli が既に許す worktree ps --limit 1000 をその場で1回。配列、全行の非空 worktreeId、truncated=false、整数 totalCount と件数一致を確認。要求 ID がちょうど1件かつ folder-workspace、botHome=true、非空の bot のときだけ進む。表示キャッシュ・名前の逆引き・パス解決を使わない。CLI 失敗は orca_error、形や切れは unknown_shape、非該当と重複は worktree_not_found。新しい失敗文は固定する。
   session.tabs.list({worktree:'id:'+id}) と既存 runtime 照合・parseTabsSnapshot の後、新経路だけ raw tabs で指定 tabId が唯一かつ type=agent-session、sessionId が要求末尾と完全一致、chooseTarget も requestedAgentFound=true で同じ tab-activate であることを要求する。不一致・消失は target_gone で無送信。空タブや他タブへ逃がさない。
   以降は #send 共通。worktree.activate 成功時だけ session.tabs.activate（同じ id:、tabId、intent=user）。navigation は host または clients。失敗分類、worktreeShown、screen=unverified、成功時 host だけ raise、busy、Host・token・端末判定は維持。再送、別 method、作成、OpenRpc・OpenOrcaCli の許可変更なし。既存の同形式の Open 要求にも同じ照合がかかる。
   """
 }
 "D-06": {
  title: "本体の前提と受け入れを分ける（AC6、7）"
  satisfies: ["R-05","F-02"]
  text: "本体に求めるのは worktree.activate が id:folder:… を既存 folder として解決し、指定 navigation の画面をその workspace に切り替えてから Chat を選べること。タブ単独の送信で成功扱いしない。対応あり・なしを fake で検証し、現行版の不足は report に明示。実画面の確認は Phase C 統括が許可範囲内で判断。未対応なら本体対応待ちを明記し、成功を断定しない。"
 }
}
compatibility: "表示情報は orca-web.apexes/v1 の省略可能な追加だけ。旧応答はそのまま表示し、Open の要求・応答形式を維持する。"
risks: ["Bot 名の変更が反映されるまで slow の周期分遅れうる。","Orca 本体の実装次第で folder の Open は引き続き失敗する。"]
