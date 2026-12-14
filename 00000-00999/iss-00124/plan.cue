package spec

goal: "指揮画面で Bot と仕事を識別し、既存の Open が正しい対象に到達する条件と本体側の限界を確認する。"
steps: {
 "S-01": {title: "Bot 一覧と ps を必要な値に絞って読む", realizes: ["R-03","R-04","F-01"], status: "todo", session: "impl"}
 "S-02": {title: "新しい完全な情報からだけ帰属を渡す", realizes: ["R-03","R-04","F-01"], status: "todo", after: ["S-01"], session: "impl"}
 "S-03": {title: "頂点とチームの応答に帰属を添える", realizes: ["R-01","R-02","R-03","R-04","F-01"], status: "todo", after: ["S-02"], session: "impl"}
 "S-04": {title: "板と見出し、2つの木で Bot を区別する", realizes: ["R-01","R-02","R-03"], status: "todo", after: ["S-03"], session: "impl"}
 "S-05": {title: "既存 Bot Chat を再照合して Open へ渡す", realizes: ["R-04","R-05","F-02"], status: "todo", after: ["S-04"], session: "impl"}
}
tests: {
 "T-01": {title: "AC4、5 読み取りの引数完全一致と拒否、壊れた一覧・同名重複・未対応・余分な本文、録画の仮名化と独立検査", verifies: ["R-03","R-04","F-01"]}
 "T-02": {title: "AC4、5 fake 時計で初回・遅延・失敗・期限境界・runtime 変更・復帰、ps の欠損と重複、接続と既読への非干渉", verifies: ["R-03","R-04","F-01"]}
 "T-03": {title: "AC1、3〜5 合成の ps と Bot 表から HTTP 応答まで、5 Chat、git の false と省略、別名・不明・閉じた子・通常行を比較", verifies: ["R-01","R-02","R-03","R-04","F-01"]}
 "T-04": {title: "AC1〜4 表示用純粋関数と DOM で5つの Home と別 Chat、長文・空・改行・タグ風の役割、帯と稼働の木、後退時の同一性を検証", verifies: ["R-01","R-02","R-03"]}
 "T-05": {title: "AC5〜7 行と見出しから fake Open まで、Git と folder、host と client、指定先、拒否と切断を送信列で検証", verifies: ["R-04","R-05","F-02"]}
}
verification: """
  ## 実装step
  Phase B の impl が番号順に tdd で対象試験を先に失敗させ、Green と npm run lint を各手順の report に記録する。各手順は次の条件を満たし対象コマンドが成功すれば完了。区切りレビューは全手順なし。bot-display.test.ts は各階層に新設する。
  - S-01 D-01 / T-01。fake runner の argv と取り出した鍵を比較。bot list 以外の bot 操作、余分な引数、Open からの bot list は起動0回。node --test test/orca/bot-display.test.ts test/orca/orca-cli.test.ts test/orca/open-gates.test.ts test/orca/sanitize.test.ts
  - S-02 D-02 / T-02。fake 読み手と snapshotWithExtras を観測。slow ごと最大1回、読み残しや旧世代で札なし、state の形・既読用 snapshot と接続判定は従来どおり。node --test test/state/bot-display.test.ts test/state/poller.test.ts test/state/activity-read.test.ts
  - S-03 D-03 / T-03。実際の読み手に合成応答を注入し poller → buildApexList → /api/apexes を検証。帰属の優先順位と欠落、別 API に役割なし、追加キーを除いた応答が同一。node --test test/apex/bot-display.test.ts test/server/apexes-api.test.ts test/server/summary-api.test.ts
  - S-04 D-04 / T-04。node --test "test/web/apexes*.test.ts" test/web/activity-read.test.ts と、実機 Orca に接続しない合成ページで幅390、899、900、1280px を確認。選択前後で題名と札、全文 title、操作との重なりなし、ベル・通知・折り畳み・リンク・Open 引数の不変を記録する。
  - S-05 D-05、06 / T-05。node --test test/orca/open.test.ts test/orca/open-target.test.ts test/orca/open-gates.test.ts test/server/app.test.ts test/web/apexes-view.test.ts 。openTargetOf の値を fake 利用のサービスに通す。list 再読、ps 切れ・重複、非 Bot、タブ違い・同一 ID 重複・消失、runtime 不一致で新経路の書き込み0回。対応時は同じ対象へ2操作各1回、本体拒否時は1操作で終了、後段失敗・時間切れでも再送なし。Git 正常時は ps 追加なし。手順と制約を README・AGENTS.md に Phase B で反映する。

  ## 関門
  区切りなし。変更は可逆で毎手順の自動試験で境界を確認できる。最終品質ゲートは基点 e4d5587f02e41c388143256981a8eb0a10beb85d から候補までの全差分、全 AC と F、特に別人への帰属、非公開情報の混入、既読・通知、Open の誤選択と本体非対応の扱いを確認。同一 SHA の全試験成功と合否担当の P0/P1 なしを要する。
  test_commands = ["npm run lint", "npm test", "npm run build"]（Node 24、npm ci 後。統合試験を含む）。S-04 の幅別確認も証跡を照合。
  record_paths = ["spec-dock/initiatives/00000-00999/iss-00124/report.md"]
  second_opinion = none
  merge = owner
  Phase A/B は実機で Open しない。Phase C の統括が実機確認の要否と許可範囲を判断する。open:live はこのリポジトリの worktree のみ。Bot 本拠の実画面は本人が検証用に用意し許可した対象で、別 workspace から指定 Chat へ移るかを本人が確認する場合だけ結果を記録する。実物の業務中の頂点を開かない。

  ## モデルと推論
  下の execution に統括指定と方針 §2 の値を記す。仕様と最終の各レビューは review-run 主レーンのみ、追加・代替なし。コードレビューなし。仕様担当は実装しない。
  """
execution: {
 sessions: {
  spec: {task: "Phase A 仕様作成", provider: "codex", model: "GPT-6.3 Astra", effort: "high", rationale: "統括が指定して起動した gpt-6.3-astra / high。方針 §2 仕様作成。"}
  impl: {task: "Phase B S-01〜05", provider: "claude", model: "Opus 5.5", effort: "medium", rationale: "統括推奨、方針 §2 画面中心の変更で読み取りから表示・操作まで一貫させる。"}
 }
 reviews: {
  spec: {role: "仕様の合否。仕様作成と逆", provider: "anthropic", model: "Opus 5.5", effort: "high"}
  gate: {role: "最終品質ゲートの合否。実装と逆", after: "S-05", provider: "openai", model: "GPT-6.3 Astra", effort: "medium"}
 }
}
rollback: "本 Issue の変更を戻して従来表示・list 解決に戻す。永続データ移行なし。"
exit: "全手順と関門の結果を report に残す。fake での対応版成功、非対応時の拒否、実画面の成否・未確認を分ける。本体で未解決なら必要変更と残件を統括に引き継ぐ。"
