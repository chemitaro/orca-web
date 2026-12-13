---
種別: レポート（Issue）
ID: "iss-00120"
関連GitHub: ["#120"]
最終更新: "2026-12-13"
依存: ["requirement.cue", "design.cue", "plan.cue"]
---

# Result Summary

詳細: [Report Guide](../../../docs/authoring/report.md)

## Outcome

Phase B（実装、Opus 5.5 / medium）で S-01〜S-05 を完了。ブランチ `iss-00120`、基点 `3babc40`。

| step | commit | 内容 |
|---|---|---|
| S-01 | `8ddb80d` | `read-state.ts` の ps の agents に `activity`（listed・unread・sortAt だけ）を追加 |
| S-02 | `327a99b` | `src/state/bells.ts` の `BellMemory`（二段の Map の前値、照合、全件の ps と tabs での掃除）、poller の記録と `extras.bells` |
| S-03 | `d981d7b` | `ApexItem.bell` を頂点にだけ付ける（なければ不明） |
| S-04 | `360e8af` | 点と「新着 n」を `bell.unread` に切り替え、見た時刻の保存・10 秒の数え・掃除を撤去 |
| S-05 | `72921cf` | 表示段の未読の先頭化と畳む段の未読の移動、README・AGENTS.md の更新 |

逸脱：判定の記憶を poller.ts の中ではなく新しいファイル `src/state/bells.ts` に置いた（poller.ts から呼ぶ。設計の振る舞いは同じ。AGENTS.md に記載）。

## Verification

- 基線（`3babc40`）：`npm run lint` 0、`npm test` 1485 件合格、`npm run build` 0。
- S-01：Red（新しい2件が失敗）→ Green。`node --test test/orca/read-state.test.ts test/orca/sanitize.test.ts test/orca/replay.test.ts` 30 件合格。T-02 の sanitize の部分は既存の `sanitizeRecording` で最初から合格（設計どおり許可表を変えない）。
- S-02：HEAD の poller.ts に戻して新しい4件が失敗することを確認 → Green。`node --test test/state/poller.test.ts` 32 件合格。
- S-03：Red（build の頂点のテストと HTTP のテストが失敗）→ Green。`node --test test/apex/build.test.ts test/server/apexes-api.test.ts` 35 件合格。分類・並び・集計の不変のテストは最初から合格（不変の確認）。
- S-04：Red（新しい4件）→ Green。`node --test test/web/apexes-view.test.ts test/web/apexes-dom.test.ts` 合格。旧 T-07 の見た時刻の試験（isUnseen・pruneSeen・保存・数え・入口）は新しい契約の試験と交代。
- S-05：T-07 の2件 Red → Green。T-08 の2件（選びと枠の保持、入口の源の確認）は不変の確認で最初から合格。`node --test test/web/apexes-view.test.ts test/web/apexes-dom.test.ts test/web/apexes-navigation.test.ts` 70 件合格。
- 合成応答の画面（Orca に触らない偽の /api/apexes）：幅 1400（Claude in Chrome）と幅 600（headless Chrome、CDP の Browser.close）で、3列と縦積みの段の件数・行数の一致、未読の完了の段への移動と既読での眠っている段（畳んだまま）への復帰、欠測・取得失敗・既読の各読みで ?apex=、iframe の参照・src・入力が保たれることを確認。記録は `.workbench/implement/iss-00120/screen/result.md`。メンバー表示の枠の保持は単体試験で確認。
- 最終：`npm run lint` 0、`npm test` 1494 件合格（旧試験の撤去と新試験の追加の差）、`npm run build` 0。

## Residual Risks / Follow-ups

- 仕様レビューの P3 を引き継ぐ：起動後に一度も ps 行を観測できない眠った構造化 Chat は、Orca で未読でも点も優先もない（再起動後も同じ）。
- Orca が判定を公開しない期間は古い点が残り得る（`known` で区別できる）。
- 旧ブラウザの `orca-web.apexes.seen` は放置（読み書きしない）。

## レビュー記録

2026-12-13 Phase A。main の基点は `3babc40666bdf904ee6ffeaa30b2e570b69e5108`。保証レベル standard。SpecDock の scope check はエラー・警告ともに0件。第1回の review-run（spec、Opus 5.5 / high）は終了コード0、独立に再検証した結果も pass。P0・P1・P2 は各0件、P3 は1件。レビュー前後の作業ツリーと固定した文書のハッシュは一致。

| 正本 | SHA-256 |
|---|---|
| requirement.cue | `c838fef948e0921f54fb98bd3e7ad3dd25784f934b71754f7452b95f875cef03` |
| design.cue | `ae97610e32467d9d9024cabfe65ef7828a1978f74b2942aab624c0bc3d19880b` |
| plan.cue | `1a2dde1f9f9a19698aa443496e116756c441c2d2e13248ba66cec0a477ce3d2b` |

- 証跡は `.workbench/spec-review/iss-00120/` の packet.json、round-1.json、round-1.check.json、round-1.meta.json。課金経路は review-run の設定により circuit_open で subscription に切り替わった。
- Gemini は未取得。main が3正本と iss-00119 の判断文書を追跡していないため、gemini-lane.md §3・5 と統括の回答に従い送信せず、同じディレクトリの review-response.md に記録した。
- P3 の制約を実装後の報告にも引き継ぐ。起動後に一度も ps 行を観測できない眠った構造化 Chat は、Orca 側で未読でも前値がないため点も優先表示もない。再起動後も同じ。AC4 の初回欠測に該当する。
- この Issue の未決事項はない。次は Phase B の S-01 から。worker への表示は本人判断待ち、自動既読は別 Issue とする。
