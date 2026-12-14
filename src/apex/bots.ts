// 頂点の一覧の Bot の帰属（iss-00124 D-02・D-03）。ps の行と Bot の一覧の表から、worktree ごとの Bot を決める純粋な関数。
// 名前・役割は内部の値で、状態の文書には出さない。パス、repo、題名、ID の見かけでは結ばない。

import type { BotTable } from '../orca/read-bots.ts';
import type { OrcaPsWorktree } from '../orca/read-state.ts';

export interface BotAttribution {
  name: string;
  /** 役割の全文。なければ null。 */
  specialty: string | null;
  /** Bot の本拠（folder-workspace かつ botHome が真）なら真、仕事（git）なら偽。 */
  home: boolean;
}

export interface BotExtras {
  /** worktreeId → 帰属。 */
  byWorktree: Map<string, BotAttribution>;
  /** Bot の指定が壊れている・照合できない・重複した worktreeId。ここにある worktree では頂点の Bot を引き継がない。 */
  invalid: Set<string>;
  /** ps の一意な行で Bot の指定がない worktreeId。ここにある worktree の節だけが頂点の Bot を引き継げる（閉じた Dispatch は別）。 */
  unattributed: Set<string>;
  /** 同じ時点の tabs の読みが完全（欠けがなく読めた）なら真。偽なら本拠の Chat の札を省く。 */
  tabsComplete: boolean;
}

export function resolveBotAttribution(
  ps: readonly OrcaPsWorktree[],
  table: BotTable,
  tabsComplete: boolean,
): BotExtras {
  const out: BotExtras = { byWorktree: new Map(), invalid: new Set(), unattributed: new Set(), tabsComplete };
  const counts = new Map<string, number>();
  for (const row of ps) counts.set(row.worktreeId, (counts.get(row.worktreeId) ?? 0) + 1);
  for (const row of ps) {
    const id = row.worktreeId;
    if ((counts.get(id) ?? 0) > 1) {
      out.invalid.add(id);
      continue;
    }
    const facts = row.botFacts;
    if (!facts || facts.bot.kind === 'absent') {
      out.unattributed.add(id);
      continue;
    }
    if (facts.bot.kind === 'invalid') {
      out.invalid.add(id);
      continue;
    }
    const name = facts.bot.value;
    const info = table.get(name);
    const kind = facts.workspaceKind.kind === 'value' ? facts.workspaceKind.value : null;
    const home =
      kind === 'folder-workspace' && facts.botHome.kind === 'value' && facts.botHome.value === true
        ? true
        : kind === 'git' &&
            (facts.botHome.kind === 'absent' || (facts.botHome.kind === 'value' && facts.botHome.value === false))
          ? false
          : null;
    if (!info || home === null) {
      out.invalid.add(id);
      continue;
    }
    out.byWorktree.set(id, { name, specialty: info.specialty, home });
  }
  return out;
}
