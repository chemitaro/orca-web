---
種別: レポート（Issue）
ID: "iss-00116"
関連GitHub: ["#116"]
最終更新: "2026-12-10"
依存: ["requirement.cue", "design.cue", "plan.cue"]
---

# Result Summary

詳細: [Report Guide](../../../docs/authoring/report.md)

## Outcome

- S-01（748ffe25b2fa228769195b0772e7bff41fb4e63b）親の解決を純粋な関数として実装した。
- S-02（a5eeb138a8c7cdf45ee08511bbf1fa0b880b380c）要約の計算と HTTP の入口に組み込み、状態・頂点・Run の読みを従来どおりにした。
- S-03（983ef4d9b316fdd6e4658559c0143d98854ef7f4）README.md と AGENTS.md に要約の親の規則を記載した。
- S-04 は 8793 の一時プロセスで実機を検証し、停止後にポートの解放を確認した。

## Verification

- 基準 9f37c8702be6ccf08c0b0b9356add023192112a0、Node 24.21.0。npm run lint 成功（既存の test/web/approval-dom.test.ts:184 の info 1 件）、npm test 1478 件成功・失敗なし、npm run build 成功。S-01 は T-01 と T-04 の失敗を再現後、node --test test/summary/{command-parent,build}.test.ts が14件成功、変更ファイルの Biome と tsc が成功。
- S-02 は T-05・T-06 が旧統括を返すことを確認してから実装した。変更ファイルの Biome と tsc、npm test（1485 件成功、失敗・スキップなし）が成功。CORS・no-store、要約の項目、状態・頂点・Run の応答も試験で確認した。
- S-03（T-07）は R-01〜R-03・F-01 と文書の差分を照合し、npm run lint は基準と同じ既存の info 1 件で成功。
- S-04（T-08）は PORT=8793 npm start、orca orchestration run-show・task-list（--full --json）、GET /api/state・/api/worktrees/summary で確認した。run_28dacad07d19 は世代3、task 418 件（root は世代1が227件、世代2が15件、世代3が55件）。状態・要約はともに222エージェント、対象 Run のタブ付きは95件、task の未結合0件。接続は connected、必要な5取得元は新鮮で今の統括候補は1件。旧世代 root の88件は全件 parentPaneKey がなく、要約の parent は全件 null（付け替え対象0件）。今の世代の root 5件と入れ子2件は全件 Orca の親と一致した。最終 HEAD 983ef4d9b316fdd6e4658559c0143d98854ef7f4 で npm run lint、npm test、npm run build が成功。テストは基準の1478件から1485件へ増え、失敗・スキップなし。lint の既存 info 1件に変化なし。

## Residual Risks / Follow-ups

- 実機では付け替え対象が0件だったため、既存の親から今の統括への付け替えは T-01・T-05・T-06 で確認した。引継ぎ後に今の世代の root の子から統括を一意に特定できない間は Orca の親に戻る。

## 逸脱と判断

- S-04 は実機検証と Git 管理外の正本への記録のみで、ステージ対象の差分を生じない。git-commit の手順に従い、製品差分を持つ S-01〜S-03 の3件をコミットし、S-04 は S-03 の HEAD に対する検証として記録した。

## レビュー記録

- 仕様のレビュー（spec-review、standard、主レーンだけ）：2026-12-11、2回目で合格（P0 0・P1 0・P2 0・P3 0）。レビュアー：OpenAI gpt-6.2-sol / high（review-run、1回目と同じセッションの続き）。対象の orca-web の HEAD：9f37c8702be6ccf08c0b0b9356add023192112a0。
  - 合格した文書の sha256：requirement `9d64a8b77039642dd48cec0acb7029d6da7d815c83945ea7bbc8622be9e98b9b`、design `9df28e92140c4b4ea236f66d1c3645a77a8cdb4a0dba5d65947745fcb91550f2`、plan `f59cd589a86f6471c01086f1d2ae3bedd599a9c73bc39afa68e7c2fab3acbf31`
  - 結果：orca-web の `.workbench/spec-review/iss-00116/round-2.json`（検査 `round-2.check.json`）。1回目の指摘（P1 1：付け替えの前提の鮮度に tabs・worktreePs が抜けていた、P2 1：実機確認で世代を確かめる手順がない）は直した（`review-response.md`）。
