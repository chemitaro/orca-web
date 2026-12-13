---
種別: レポート（Issue）
ID: "iss-00122"
関連GitHub: ["#122"]
最終更新: "2026-12-13"
依存: ["requirement.cue", "design.cue", "plan.cue"]
---

# Result Summary

詳細: [Report Guide](../../../docs/authoring/report.md)

## Outcome

## Verification

## Residual Risks / Follow-ups

## レビュー記録

2026-12-13 Phase A 合格。基点は main `fb1ff0fb13485a976fffb614f5f4ce17a0f22a81`。仕様作成のみ。実装・実機受け入れは未実施。

| 正本 | 合格時の SHA-256 |
|---|---|
| requirement.cue | `047772a8b7af55ecf175790843f4680e7d73994ee0657d3ec1fb6562c68b2f74` |
| design.cue | `342666b17d86c9ba40541d7f09ff700d73ae798cd68147d34df48e7e975ae5ec` |
| plan.cue | `c7e150cbf5561eaae9d5b3af100bada7a737f504fa1ab63696796c7dc2abfc12` |

- `spec-dock scope check iss-00122` はエラー・警告とも0件。証跡は main チェックアウトの `.workbench/spec-review/iss-00122/`。第1回は主合格、副 P1 が1件。AC3 と D-02 の時刻判定をそろえ、T-06 に境界例を追加した。詳細は `review-response.md`。
- 第2回は同じセッションを再開し、Opus 5.5 / high（`round-2.json`）と GPT-6.3 Astra / high（`secondary/round-2.json`）がともに合格。両方の `round-2.check.json` で valid、pass、各 P0=0、P1=0、P2=1、P3=0。文書の固定値と作業ツリーの一致を再確認した。
- 両回とも Gemini 未取得。固定した main で正本が Git 管理外のため、gemini-lane.md §3・5 に従い送信しなかった。
- 残る P2 は、fast 周回の途中に限り正当な要求も拒否され得ること、I5 の時刻差だけでは会話記録の遅れと閲覧開始までの時間を区別できないこと。実装判断を要する未解決の問いはない。次は Phase B の S-01。I5 の検証先とマージ直前の本人確認は統括が手配する。

### Phase B S-01

419cb573。開始 fb1ff0fb、Node 24.21.0 で npm run lint（既存 info 1件）、npm test（1496件）、npm run build 成功。T-01 は未実装と不正形の通過で失敗後、node --test test/orca/activity-read.test.ts 2件と npm run lint 成功。偽輸送のみ。git-autocommit の件名は英語、本文は日本語。記録先は担当範囲に従い本報告に集約。

### Phase B S-02

79e0a7fa。T-02・03 は未実装、別所属の重複、不正行、直読時の重複で失敗後、node --test test/state/activity-read.test.ts test/orca/activity-read.test.ts 6件成功。node --test test/state/*.test.ts test/orca/read-state.test.ts 116件、npm run lint、spec-dock scope check iss-00122 成功。偽の口だけを使用。

### Phase B S-03

fce032fe26ffd8be25267cdf9dab689f64ec46c0。T-04・05 は未実装、クエリ付き成功、対象違いの200応答で失敗後、node --test test/server/activity-read.test.ts test/server/apexes-api.test.ts 15件成功。npm run lint（既存 info 1件）、npm test（1508件）、npm run build、git diff --check fb1ff0fb HEAD 成功。実トークンと偽輸送で検証。実機への既読送信なし。S-04〜06 は ui 担当。main.ts の createActivityRead に渡す第3引数が専用の門。

### Phase B S-04

4dcef78。ui 担当（Opus 5.5 / medium）。T-06 は hub の readStartedAt 欠落（undefined）と web/activity-read.js 未作成（ERR_MODULE_NOT_FOUND）で失敗後、node --test test/transcript/hub.test.ts test/web/activity-read.test.ts 18件成功。hub は reader.read 直前の同じ時計で readStartedAt を snapshot・replacement の文書に添え、共有では振り直さず、appended と GET の形は維持。子は接続ごとに最初の文書を記録し、同じ世代の行を描き終えたときだけ rendered。空・不正・別会話・readStartedAt なし・unavailable・誤り・replacement・pagehide は失効し、休止後は同じ鍵の空でない snapshot だけ継続、旧接続の遅着は無視。境界 1900/2100 破棄、2000/2000 許可、2001/2000 破棄。/activity-read.js を STATIC_FILES に登録。npm run lint（既存 info 1件）、npm test（1515件）、npm run build 成功。

### Phase B S-05

e71fae4。T-07〜09 は ACTIVITY_PATH 等の未実装（SyntaxError: export なし）と apexes-navigation の配線の検査の失敗で Red の後、node --test test/web/activity-read.test.ts test/server/activity-read.test.ts test/web/apexes-navigation.test.ts 37件成功。親は枠の作り直しのときだけ一覧の一意な既知の未読を固定し（前値・時刻なし・取得の誤り・メンバー・compose off は固定しない、sortAt 0 は可）、一覧で確かめられなくなれば捨てて補充しない。試行済みはトークン前に同期で登録し、POST 直前に世代・枠・子の文書・選び・一覧・可視性・鍵を再確認。sendOnce は 401 でも送り直さず redirect: error。501 でページの間停止。?apex= の復元は最初の読みの終わりか開始から15秒まで枠を作らない。T-09 は合成の親と枠の文書から実 HTTP・実トークン・偽輸送まで両種で setRead 1回（paneKey 1件、read true、20）、開き直しで0回、応答後も bell は未読のまま。AGENTS.md・README.md に操作・対象・制限・副作用を記載。npm run lint（既存 info 1件）、npm test（1528件）、npm run build、git diff --check 成功。実機への送信と実 Orca につないだ起動はしていない。

### Phase B 区切りのレビュー（S-05 後）

範囲 fb1ff0fb..e71fae406555b5500968b89b0e31111939eb0411（clean）。review-run run --kind code、anthropic Opus 5.5（claude-opus-5-5）/ high、axis both、--billing なし。正本は requirement・design・plan（plan は status 更新後の sha256 c940755d…）。記録は worktree の `.workbench/code-review/iss-00122-s05/round-1.json`・`round-1.check.json`（valid、pass、P0=0、P1=0、P2=0、P3=0）。1回目の起動は spec-dock/templates 配下の .workbench との曖昧さで exit 64（レビュー前の機械的な失敗）。worktree 直下に Git 無視の .workbench を作って再実行した。Gemini は正本が Git 管理外のため gemini-lane.md §3・5 により未取得（送信なし）。レビュアーが挙げた安全側の残りリスク：一覧の完全性の欠けで unavailable になる、休止からの再開 snapshot の前に保った証拠で試しうる（サーバーが鍵を照合）、並行2要求の分散の一回性は保証外（設計どおり）。次は S-06（I5）で、検証先の準備は統括が手配する。

### Phase B S-06（I5 第1回。修正前の e71fae4）

2026-12-13、ui 担当（Opus 5.5 / medium）。候補 HEAD e71fae4、Orca の CLI `/Applications/Orca.app/.../orca`、Node v26.15.0（シェルの版。.node-version は 24）。検証先は統括が用意した bell-verify の親なし頂点2件（端末1・構造化 Chat 1）だけ。一時起動 `.workbench/i5/serve.ts`（Git 管理外）が wireOrca・StatePoller・TranscriptHub・createAppHandler と実物の createActivityRead を使い、127.0.0.1:8795 だけで待ち受け、開く口・送信は渡さず、専用の門の輸送を包んで実測前に固定した paneKey 1件以外を遮断（遮断の発生0）。ブラウザーは空のプロファイルの Chrome（CDP で操作、Browser.close で終了、プロファイル削除済み）。観測は `orca worktree ps --json --limit 1000` から検証先2件の unread・sortAt と worktree の unread・hasHostSidebarActivity だけを抽出。

| 項目 | 結果 |
|---|---|
| 開いた時点の既読（端末） | 合格。setRead 1回、applied=true、submitted。直後の ps で端末の unread=false、Chat は unread のまま（別対象の不変）。 |
| 開いた時点の既読（構造化 Chat） | 合格。同上。画面の点も次の一覧で消え、端末の点は残った。 |
| 開いたままの次の返答 | 合格（両種）。返答後の ps 4回と画面で unread のまま、追送0（輸送1回・POST 1回のまま）。 |
| 送出直前の保留 | 合格（端末）。輸送の直前で保留中に返答を起こし新しい未読（sortAt +517287ms）を確認後、元の上限 15 秒で1回だけ通した。applied=true でも新しい未読は ps 4回で残った（applied は既読の証にならない）。 |
| 隠れた画面の可視化 | 合格（Chat）。背景タブで25秒 POST 0、可視化の後に POST 1回。 |
| worktree の旗 | 合格（維持）。2件とも既読にした後も worktree の unread・hasHostSidebarActivity は真のまま。 |
| ソケットの権限 | 合格。全6回の輸送が ok・applied=true、権限の誤りなし。 |
| readAt − sortAt の余裕 | readStartedAt − sortAt は 206394〜639305ms、readAt − readStartedAt は 6〜27ms（2000ms の境界に近い例なし。I5 の頂点は開く前に返答済み）。 |
| OS の通知・完了の点 | 確かめられず（OS 通知を読む手段を使っていない）。 |
| 別の検証用端末での表示 | 確かめられず（127.0.0.1 だけで待ち受けたため）。 |
| 正当な要求の安全側の失敗 | 要判断。実機の開く操作7回中2回が unavailable（書き込み0、同じページでは再試行しない）。既読済みの対象への要求90回（書き込みは起き得ない）で 28回 unavailable（約31%）：snapshot の tabs.fetchedAt≠worktreePs.fetchedAt 22回、workers.stale 8回（重複2）。原因は poller の fast の周回で tabs と worktreePs を別々に記録するため（src/state/poller.ts の #read）、周回中は時刻がずれる。仕様の P2（fast 周回の途中に限り拒否され得る）の想定より頻度が高い。 |

統括の判断（msg_767b76a8b57f）：(B) で直し、関係する I5 の観測をやり直し、workers.stale の原因を調べる。

### Phase B S-06（修正と I5 第2回）

85f838e `fix(state): tabs と worktreePs の記録時刻を揃える`。src/state/poller.ts の fast の周回で tabs と worktreePs を両方読み終えてから同じ時刻で記録し、ps の後にベルの記憶を更新する（terminals は従来どおり別に記録し、chatOptions はその後に読む）。Red：test/state/poller.test.ts の新しい試験が「ps を読み終えるまで tabs を記録しない」で失敗。Green の後に node --test test/state/*.test.ts test/orca/*.test.ts test/server/*.test.ts 449件成功。stale・接続の判定・chatOptions の順・ベル・受け箱と頂点の memo は既存の試験と新しい試験（ps だけ失敗：tabs は新しい値、ps は前の値と誤りで同じ時刻、stale 真、connected）で確認。npm run lint（既存 info 1件）、npm test（1530件）、npm run build 成功。

I5 第2回（85f838e、同じ隔離条件。書き込みは検証先2件だけ、遮断の発生0）：

| 項目 | 結果 |
|---|---|
| unavailable の率 | 合格。見る人がいる状態の別プロセスの診断で、修正前 120秒中 tabs≠ps 24・workers.stale 12、修正後 120秒中 0・0。既読済みの対象への要求90回（書き込みは起き得ない）で、修正前 28回、修正後 0回（全て target_changed、事前の条件は90回とも一致）。 |
| 開いた時点の既読 | 合格。Chat 1回・端末 3回が submitted、その後の ps で当該の unread=false、別対象は不変。 |
| 開いた時点の既読（見る人のいない間の後の復元） | 不合格（安全側、書き込み0）。下記。 |

見る人のいない間の後の復元：orca-web が見る人のいない間（idle の間隔、fast 30秒）にあり、`?apex=` で頂点を開くと、最初の /api/apexes の bell が known=false になる（ps の読みが active の基準 3×5秒より古い）。D-01 のとおり予約を作らず、後の一覧から補充しないため、そのページでは既読にならない（端末で3回再現。読み直しや暖まった後の移動では submitted）。サーバー起動の直後や、長く画面を閉じた後に、通知やリンクから頂点を開く使い方で起きる。仕様の変更が要るため直していない。案：(a) 復元の保留を「最初の一覧」ではなく「選んだ頂点の bell.known が真の最初の一覧」か上限 15 秒までにする。開いた枠は同じまま待つだけで、書き込みの条件は変えない。(b) 同じ枠・同じ世代のまま予約がなく、次の一覧で初めて既知の未読になったとき1回だけ固定する。開いた後の新しい返答を既読にしないよう、sortAt ≤ 枠を作った時刻を条件にする。(a) の方が単純で、固定の意味（開いた時点の未読）を保つ。

workers.stale の原因：orchestration の周回（runs・workers の後に tasks・launches・attention、受け箱を見ていれば連絡）が 15〜25秒かかり、次の周回が遅れる。workers の lastSuccessAt は周回の開始時刻なので、古さが 3×10秒 = 30秒を一時的に越える（観測では 30.1〜32.1秒）。D-05 は「3取得元の … 既存の stale と truncated がともに偽」と workers の新しさを求め、照合の理由は worker の端末・構造化 Chat を頂点として既読にしないためである。修正後の2回の測定では発生0（周回の長さは Run の数で変わるため、再び起こりうる）。仕様を変えずに直すには、runs・workers を tasks などと別の周回にする必要があり、受け箱・頂点の memo の世代の意味が変わるので本件では直していない。案：unavailable のときだけサーバーが次の読みの後に1回だけ照合し直す（書き込み前なので二重の作用はない。待つ上限を周回1回分にし、照合のやり直しで選び・一覧・可視性はサーバーに分からないため、画面の再確認は効かない。対象の未読と sortAt が変わらないことは再照合で守られる）。

確かめられず：OS の通知と完了の点の作用（OS の通知を読む手段を使っていない）、別の検証用端末での表示（127.0.0.1 だけで待ち受けた）。片付け：試験用のサーバー・Chrome は停止し、プロファイルを削除した。.workbench/i5 に一時スクリプトと抽出した観測だけが残る（Git 管理外）。

### S-06 後の仕様改訂（2026-12-13）

統括の改訂依頼書により案 (a) を採択。仕様担当は GPT-6.3 Astra / xhigh、担当とモデル・推論の値は既存のまま。手動選択や入力を遅らせないため、最初の一覧取得から最長15秒の保留は URL 復元だけとした。D-05 に 85f838e を反映し、workers.stale は再照合なしの残余リスクとした。S-01〜06 の状態と割当を維持し、ui に S-07（T-11・12）を追加。最終品質ゲートは S-07 後。

| 改訂正本 | 合格時の SHA-256 |
|---|---|
| requirement.cue | `4341f62b92ef1311a1fa9d9843869e52a1625d6bbc6669aca04f814f14e321b5` |
| design.cue | `b3984108964de31bd26160e0943efa484c201ddbe53f5a36f77c431f711aa873` |
| plan.cue | `e615e1460d2f6ef4b720063a52a902e95598b99f104ff7534de5596e5fa2ed63` |

- 前回合格後の変更依頼に対する初回審査（通算第3回）。main `fb1ff0fb13485a976fffb614f5f4ce17a0f22a81`、`.workbench/spec-review/iss-00122/` で主・副とも前回のセッションを --resume。主 Opus 5.5 / high は `round-3.json`（P2 1件、P3 0件）、副 GPT-6.3 Astra / high は `secondary/round-3.json`（P2 2件、P3 1件）。各 round-3.check.json は valid、pass、P0・P1 各0件。副の初回起動失敗は機械的失敗で、同じ設定で復旧。Gemini は main の固定コミットに仕様が含まれず未取得。
- 主は Bash の権限エラーで独自のハッシュ計算と git show ができず、文書と実測記録を確認。副と仕様担当が 85f838e の差分と文書の固定値を照合した。作業ツリーの digest 一致、Workbench はレビュー出力以外の変更なし。spec-dock scope check iss-00122 はエラー・警告とも0件。
- 主 P2 は S-07 の実機再測定前に新たな区切りレビューがない点。副 P2 は S-06 が done でも OS 通知・完了の点・別端末が未確認である点と、時刻差だけでは記録到達の遅れを分離できない点。副 P3 は worker のベル表示判断の記述差（iss-00119/report.md 末尾で非表示に決定済み）。仕様だけが合格。S-07 の実装と隔離再測定は未実施で、必須観測が欠ければ受け入れは合格にしない。

### Phase B S-07（復元の保留と I5 第3回）

2026-12-13、ui 担当（Opus 5.5 / medium）。c9d0391 `fix(activity-read): 復元時の一覧判定と既読予約を制御`。`web/activity-read.js` の `createRestoreHold` を、最初の一覧の読みの開始で期限（15秒）を1回だけ決め、採用した成功の一覧で reduceSelection の後も対象を選び、対象が一意で `bell.known === true` の最初の回に描く前に解く形にした（`observe`）。期限に達したら（タイマーか、遅れたタイマーより先の一覧の採用で）時間切れとして解き、その最初の枠は `frameCreated()` が偽を返して `createActivityController.frameChanged(frame, { reserve: false })` で予約しない。選びの解除・別の頂点・メンバーへの切替・下書き・pagehide は `discard` で保留とタイマーを捨て、通常の手順で開く。同じ行の再クリックと切替確認の取消しは保留を保つ。`web/apexes.js` の配線、AGENTS.md・README.md の案内を合わせた。

- Red：test/web/activity-read.test.ts の T-11・T-12（`observe is not a function`）、test/web/apexes-navigation.test.ts の配線の試験。Green：`node --test test/web/activity-read.test.ts test/web/apexes-navigation.test.ts test/server/activity-read.test.ts` 41件成功。
- `npm run lint` 成功（既存 info 1件）、`npm test` 1534件成功、`npm run build` 成功。

I5 第3回（c9d0391、S-06 と同じ隔離条件。`.workbench/i5/serve.ts` を 127.0.0.1:8795 だけで、検証先1件ずつに固定。遮断の発生0。空のプロファイルの Chrome を CDP で操作、Browser.close で終了しプロファイル削除。書き込みは bell-verify の検証先2件だけ）。各回とも試験用サーバーを起動して見る人のいない状態で置き、検証先に無害な返答を起こして未読を確かめてから `?apex=` で開いた。

| 項目 | 結果 |
|---|---|
| 見る人のいない間の後の復元（端末） | 合格。最初の一覧は known=false（前値は既読）、10.25秒後の一覧で known=true・unread=true になり、そこで初めて枠を作り、描画後に POST 1回・輸送1回・applied=true・submitted。直後の ps で端末の unread=false、Chat は不変。snapshot の到着 − sortAt は約36.7秒（2000ms の境界から遠い）。 |
| 見る人のいない間の後の復元（構造化 Chat） | 合格。最初の一覧は known=false（前値は未読・前の時刻）、約10.1秒後に known=true・unread=true（新しい sortAt）で枠を作り、POST 1回・submitted（固定は新しい sortAt）。ps で Chat の unread=false、端末は不変。snapshot の到着 − sortAt は約24.0秒。 |
| 開いた後の次の返答 | 合格（両種）。開いたままの返答の未読が、ps 5回（端末）・6回（Chat）で残り、輸送・POST は1回のまま。 |
| 手動の選択 | 合格（端末）。`?apex=` なしで開き、未読の頂点の行を押すとすぐ枠を作り、POST 1回・submitted。待たない。 |
| worktree の旗 | 維持（unread・hasHostSidebarActivity は真のまま）。 |
| 15秒の時間切れ・選び直し・下書き・pagehide | 実機では起こしていない（自然に15秒を越える例がない）。自動試験 T-12 で確認。 |
| OS の通知・完了の点、別の検証用端末 | 確かめられず（S-06 と同じ理由）。 |

片付け：試験用のサーバー（端末・Chat）と Chrome を停止、プロファイルを削除。.workbench/i5 に一時スクリプトと抽出した観測（s07-*）だけが残る（Git 管理外）。検証先の Chat は最後の返答が未読のまま残る。

### Phase C 最終品質ゲート中の I5 追加観測（第3回で欠けた値）

2026-12-13、最終品質ゲート担当（Opus 5.5 / medium）。統括の指示（msg_5c49ad881279）で、第3回の記録に欠けていた「末尾の返答の実在・末尾発言時刻・readStartedAt と readAt の各 sortAt との差」を取り直した。候補 2de588a（最終品質ゲートの修正を含む）。S-06・S-07 と同じ隔離条件：`.workbench/i5/serve.ts` を 127.0.0.1:8795 だけで、検証先1件ずつに固定（遮断の発生0）、開く口・送信は渡さない。空のプロファイルの Chrome を CDP で操作し、Browser.close で終了してプロファイルを削除した。書き込みは bell-verify の検証先2件だけ。各回とも試験用サーバーを見る人のいない状態で置き、検証先に無害な返答を起こし、ps で未読を確かめてから `?apex=` で開いた。値は SSE の snapshot から本文を除いて拾い、`.workbench/i5/s08-values.json` に残した（本文・ps の原文は残していない）。

| 項目 | 端末 | 構造化 Chat（1回目） | 構造化 Chat（2回目、新しいタブ） |
|---|---|---|---|
| 最初の一覧の bell | known=false（未読・同じ時刻）、10.0秒後の一覧で known=true・unread=true になり枠を作った | known=true・unread=true（すぐ枠を作った） | known=true・unread=true |
| 末尾の返答 | 実在（末尾は assistant、22件） | 実在（末尾は assistant、12件） | 同左 |
| 末尾発言時刻 − sortAt | −43 ms | −2515 ms | −2515 ms |
| readStartedAt − sortAt | 38358 ms | 28468 ms | 114471 ms |
| readAt − sortAt | 38377 ms | 28474 ms | 114481 ms |
| readAt − readStartedAt | 19 ms | 6 ms | 10 ms |
| 結果 | POST 1回・輸送1回・applied=true・submitted。ps で端末の unread=false、Chat は不変 | unavailable（`workers.stale`、書き込み0。同じページでは送り直さない） | POST 1回・輸送1回・applied=true・submitted。ps で Chat の unread=false、端末は不変 |

- 3回とも sortAt + 2000 <= readStartedAt <= readAt を満たし、2000ms の境界から遠い。末尾発言時刻は sortAt の少し前（Orca の sortAt はターンの終わりの時刻）。
- 構造化 Chat の1回目は、既知の残余リスク（D-05、workers.stale）の安全側の失敗。今回の3回中1回。
- worktree の旗（unread・hasHostSidebarActivity）は真のまま。
- 片付け：試験用のサーバーと Chrome を停止し、プロファイルを削除。`.workbench/i5` に一時スクリプト（probe2.mjs）と抽出した観測（s08-*）だけが残る（Git 管理外）。

### Phase C 中の仕様改訂と仕様レビュー（2026-12-13、FQG-005）

本人の決定（案 (1)、統括の改訂依頼書、msg_704854b33209）に従い、OS 通知・Orca の完了の点・別の検証用端末での表示だけを I5 の必須観測からマージ前の本人確認へ移した。3項目は未確認。AC9、D-06、T-10、I5 の受け入れと merge を合わせ、上記の追加観測の workers.stale（3回中1回）を残余リスクに追記した。統括が指定した仕様担当は GPT-6.3 Astra / xhigh。担当・モデル・推論・S-01〜07 の割当と状態（全て done）に変更なし。

| 改訂正本 | 合格時の SHA-256 |
|---|---|
| requirement.cue | `cd3cbb42e4c149e1ce28ffc3e9a88d0a9ec11a6d4451fff4941ac9278fd0ce61` |
| design.cue | `3de1dc3128e14a0300e9cc13b9fe72450dafba61a8ef880b2095bce917e19fcc` |
| plan.cue | `957f58dd4f6f3715eaaa2491d9b908745f92fc2a025c0e70b645e75e2c2e2113` |

- main `fb1ff0fb13485a976fffb614f5f4ce17a0f22a81` の `.workbench/spec-review/iss-00122/` で両セッションを --resume。主 Opus 5.5 / high は `round-4.json`（P2・P3 各0件）、副 GPT-6.3 Astra / high は `secondary/round-4.json`（P2・P3 各1件）。各 `round-4.check.json` は valid、pass、P0・P1 各0件。副の初回起動失敗は同じ設定で復旧。Gemini は main の固定コミットに正本がなく未取得（送信なし）。
- 主はシェルの権限エラーで独自のハッシュ計算、作業ツリーと実測記録・候補の確認ができず、固定文書を審査。副は候補 2de588a の関連実装と実測記録も照合した。副と仕様担当が正本の SHA-256 と作業ツリーを確認。両レーンの文書は一致し、レビュー前後の作業ツリーの digest は同一。Workbench の変更はレビュー出力のみ。spec-dock scope check iss-00122 はエラー・警告とも0件。
- 副 P2 は実測では閲覧までの時間と記録到達の遅れを分離できず、2秒時点での到達は未実証。副 P3 は worker のベル表示に関する判断待ちと決定済みの記述差（iss-00119/report.md 末尾で非表示に決定）。いずれも情報として記録。
- 合格したのは改訂仕様。最終品質ゲートは別途判定する。CI 合格後に統括が本人に3項目の確認とマージを依頼し、確認後に本人がマージする。

### Phase C 最終品質ゲート

2026-12-13、最終品質ゲート担当（Opus 5.5 / medium）。合格のコミット cdafbc1。元のキャンペーン（.workbench/final-quality-gate/iss-00122-fqg/）は2回で合格せず（主・副の P1：復元の保留中と pagehide 後の下書き、トークン待ち中の失効、pagehide 後の予約、worker-list の総件数と重複、端末の agentStatus.paneKey、証拠の公開の試験、I5 の必須観測）、347173a と 2de588a で直した。収束しないときの手順で外部の分析（ChatGPT strict・Gemini）を取り、I5 の項目は本人の判断で AC9 と I5 の受け入れを改訂した。回復のキャンペーン（.workbench/final-quality-gate/iss-00122-fqg-recovery/）の attempt 01（2de588a）は主レーン pass・テスト合格で、副レーンの P1 1件（描画の証拠の試験の頑健さ）を統括の指示で試験を足して閉じた。attempt 02（cdafbc1）で主レーン・副レーン（どちらも openai gpt-6.3-astra / high、--resume）とも pass・P0〜P3 0件、テスト（lint・test 1543件・build）合格。2人目の ChatGPT は取れず（形式不正2回、送信失敗1回、その後は重複送信を避けて送らず）、計画どおり代わりの review-run を使った。記録は closure.md。
