# 実機と試用のコマンド

`npm run service:install`、`service:uninstall`、`service:restart` は利用者の launchd の登録を変えます。エージェントは実行しないでください（`node src/tools/service.ts install --dry-run` と `service:status` は読むだけ。`npm run service:install -- --dry-run` は先にビルドして `dist/` を書き換える）。本物の登録は利用者か統括が行います。

- 利用者の環境（`~/.claude/settings.json`、`~/.codex/config.toml`、`~/.agents/`、`~/.local/state/spec-dock/`、launchd の登録と `~/Library/LaunchAgents`、Orca の設定）とほかのリポジトリを変えない。Orca には、許された操作のほかは読む要求だけを送る。開いた頂点の既読（`agentActivity.setRead`）は指揮の画面で頂点の会話を開いたときの1件だけで、対象を広げない（worktree 全体の既読、未読に戻す操作、配下の既読を足さない）。実物の Orca につないだ orca-web で頂点を開くと既読が送られうるので、実機の確かめは統括か利用者が用意した検証用の頂点だけで行う。開く口の実機の確かめ（`open:live`）は、このリポジトリの worktree だけを対象にする。送信の実機の確かめ（`send:live`）は、統括か利用者が用意した検証用の宛先だけに送り、業務中のエージェントには送らない。
- Orca を止めて確かめない（ほかのエージェントが止まる）。Orca に届かないときは、`ORCA_BIN` を存在しないパスにした一時の起動で確かめる。
- Orca の authToken とペアリングのコードを、記録、URL、画面、ログ、録画に出さない。

```sh
npm run probe:live  # この Mac の Orca で読むだけの確かめ（集計だけを出す）
npm run open:live   # この Mac の Orca で開く口を確かめる（前面を切り替える。このリポジトリの worktree だけ）
npm run send:live -- --worktree <パス> --handle <handle>  # 実物の Orca に送る確かめ。統括か利用者が用意した検証用の宛先だけに使う
npm run transcript:live  # この Mac の Orca で会話を読むだけで確かめる（件数と結論だけ。会話の中身は出さない）
npm start           # http://127.0.0.1:8791/ で状態の API、画面、開く口を出す
npm run trial       # 試し用の orca-web（8792）と試しの画面（47900、許さないオリジン 47901）を起動する。止めるのは kill -TERM $(cat .workbench/trial/trial.pid)
node src/tools/service.ts install --dry-run   # LaunchAgent の定義と命令を見るだけ（ビルドせず、何も書かない）
```
