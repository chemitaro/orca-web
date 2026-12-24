# AGENTS.md

orca-web は、この Mac の Orca（stablyai/orca のデスクトップアプリ）の状態を読み、既存のタブを前面に出し、後には会話を読んで指示を送る、小さな Web サービスです。SpecDock のダッシュボードに部品として埋め込みます。

## テストの実行

```sh
npm ci
npm test            # node --test "test/**/*.test.ts"
npm run lint        # biome check と tsc --noEmit（型の検査）
make -s lint-quick FILES="<相対パス…>"  # 編集した分だけの biome check。編集時のフックが自動で呼ぶ
npm run build       # tsc で dist/ に出す
npm run format      # biome で整形する
```

`npm run service:install`、`service:uninstall`、`service:restart` は利用者の launchd の登録を変えます。エージェントは実行しないでください（`node src/tools/service.ts install --dry-run` と `service:status` は読むだけ。`npm run service:install -- --dry-run` は先にビルドして `dist/` を書き換える）。本物の登録は利用者か統括が行います。

単体は `node --test test/orca/cli-runner.test.ts`。録画を再生し Orca は起動しない。PR と main の CI は lint・テスト・ビルド。

## 守ること

- Git：コミットは `git-commit` スキル（`git add -- <パス>` の後に `git-autocommit`）。日本語の Conventional Commits。`git config user.name`／`user.email` が `chemitaro`／`84865385+chemitaro@users.noreply.github.com` であることを確かめる。`--no-verify`、強制 push、履歴の書き換え、（下の条件の外の）マージ、`main` への直接の push、タグの作成をしない。PR は `Refs #<番号>`（自動で閉じる語は使わない）。
- リポジトリは公開。秘密、トークン、`.env`、利用者の私的なプロンプトの文、絶対パスの個人の情報を、コミット、録画、ログに入れない。
- 利用者の環境（`~/.claude/settings.json`、`~/.codex/config.toml`、`~/.agents/`、`~/.local/state/spec-dock/`、launchd の登録と `~/Library/LaunchAgents`、Orca の設定）とほかのリポジトリを変えない。Orca には、許された操作のほかは読む要求だけを送る。開いた頂点の既読（`agentActivity.setRead`）は指揮の画面で頂点の会話を開いたときの1件だけで、対象を広げない（worktree 全体の既読、未読に戻す操作、配下の既読を足さない）。実物の Orca につないだ orca-web で頂点を開くと既読が送られうるので、実機の確かめは統括か利用者が用意した検証用の頂点だけで行う。開く口の実機の確かめ（`open:live`）は、このリポジトリの worktree だけを対象にする。送信の実機の確かめ（`send:live`）は、統括か利用者が用意した検証用の宛先だけに送り、業務中のエージェントには送らない。
- Orca を止めて確かめない（ほかのエージェントが止まる）。Orca に届かないときは、`ORCA_BIN` を存在しないパスにした一時の起動で確かめる。
- Orca の authToken とペアリングのコードを、記録、URL、画面、ログ、録画に出さない。
- 判断に迷ったら、統括（Orca の `ask`）か利用者に聞く。PR のマージは、利用者の許し（2026-11-25）により、coding-task の merge.md の条件（最終品質ゲートの合格、CI の合格、保証レベルが standard 以下で計画に merge_permission がある）を満たせばエージェントが行ってよい。strict 以上は利用者が行う。
- 裏で走らせた処理を待つときも、自分の番を終えて止まらず、終わったらそのまま次の手順に進む。

## 実装と参照先

- Node.js 24（LTS、版は `.node-version`）と TypeScript。TypeScript は Node の型の剥がしで直接動かします。erasable な構文だけを使います（`enum`、`namespace`、引数のプロパティは使わない）。相対の import は `.ts` の拡張子を付けます。
- 実行時の依存を足さない。
- Orca に触るのは `src/orca/` だけ。タブ・ファイル作成、送信・再送経路、連絡の既読化、HTML の解釈を追加しない。端末の判定に要求ヘッダーを使わない。
- 実装や録画を変更するときは[機能別の制約と構成](docs/features.md)の対象ディレクトリを読む。
- 実機確認・試用・常駐設定の確認には[対象の制限とコマンド](docs/live.md)を読む。

## 仕様の扱い

`spec-dock/workspace.json` の `schema_version` が 4 のリポジトリでは、次に従う。

- 仕様は `spec-dock/initiatives/` にある。普通のファイルとして読み書きする。
- 仕様は Git で扱わない（`git add`、`commit`、`stash`、`reset`、`checkout`、`clean` を仕様に使わない）。保存と共有は、1〜2分のうちに自動で行われる。
- 仕様が見えない、またはリンクの異常を示されたときは、`spec-dock canonical link` を実行する。サンドボックスの中で拒否されたら、利用者に、普通の端末での実行を頼む。
- 読み書きを拒否されたときは、`spec-dock canonical status` が示す1行の設定を、利用者に伝える。自分でツールの設定を変えない。
- 検索では、パスを明示する（`rg 語 spec-dock/initiatives/`、コードと一緒なら `rg 語 . spec-dock/initiatives/`）。
- Scope のディレクトリは `spec-dock/initiatives/<区切り>/<ID>/`（区切りは番号の千ごとの範囲。例 `spec-dock/initiatives/00000-00999/iss-00454/`）に平らに並ぶ。場所は `spec-dock scope show <ID> --json` の `path` で確かめる。親、子、依存は、ディレクトリの位置ではなく `spec-dock scope show <ID> --json` で確かめる。
- ID は `<種類>-<番号5桁>` で、コマンドの入力は0埋めしなくてよい（`iss-454` は `iss-00454`）。slug はなく、`scope create` と `scope import github` に `--slug` を付けない。題名は GitHub の題名が正本で、どの言語でもよい。既定のブランチ名は `<ID>`。
- 構造（作成、親子、依存、状態、題名、種類）は、SpecDock のコマンドだけで変える。Scope のディレクトリの名前を変えたり、別のディレクトリの下へ動かしたりしない。親の付け替えは `spec-dock scope move <ID> --parent <親>`（GitHub の親だけが変わり、ディレクトリは動かない）。
- `SCOPE_KIND_CHANGED` で止まったら、種類のラベルを戻すか作り直すかを利用者に確かめ、`recovery` の手順に従う。`work start` が警告 `SCOPE_IN_PROGRESS` を返したら、別のPCで作業中でないかを利用者に確かめる。
- `*.conflict-*` のファイルがあれば、中身を元のファイルに統合してから、そのファイルを消す。
- Claude Code の隔離セッション（`--worktree`）では、仕様を読むだけにする。
- 作業を終えるときは `spec-dock work finish` を使う。保存が確かめられるまで（最大180秒）待つ。確かめられずに止まったら、`spec-dock canonical status` を見る。
- リンクを消すときは `rm spec-dock/initiatives` と書く。末尾に `/` を付けない。mainのチェックアウトで `git clean -ff` を使わない。

利用者向けの用意、ツールの設定の1行、同期が止まったときの扱いは `spec-dock/docs/canonical.md` にある。
