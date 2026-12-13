// 頂点のベルの判定の記憶（iss-00120 D-02）。worktreeId と paneKey の組ごとに、Orca の ps の
// `agents[].activity` の直近の有効な判定（未読と時刻の組）を覚え、同じ読みの状態の文書のエージェントに照合する。
// 覚えるのはメモリだけで、再起動で空になる。
import type { ApexBell } from '../apex/model.ts';
import type { OrcaPsActivity, OrcaPsWorktree, OrcaTabSnapshot } from '../orca/read-state.ts';
import type { AgentState } from './model.ts';
import { structuredPaneKey, terminalTabIdentity } from './normalize.ts';

interface Judgement {
  unread: boolean;
  sortAt: number | null;
}

interface Row {
  count: number;
  activity: OrcaPsActivity | null;
}

/** worktreeId → paneKey → 値。区切り文字で連結せず二段にする。 */
type Keyed<T> = Map<string, Map<string, T>>;

const lookup = <T>(map: Keyed<T>, worktreeId: string, paneKey: string): T | undefined =>
  map.get(worktreeId)?.get(paneKey);

function put<T>(map: Keyed<T>, worktreeId: string, paneKey: string, value: T): void {
  let inner = map.get(worktreeId);
  if (!inner) {
    inner = new Map();
    map.set(worktreeId, inner);
  }
  inner.set(paneKey, value);
}

/** 今回の全行から、鍵ごとの件数と（一意なら）その判定を数える。 */
function countRows(data: readonly OrcaPsWorktree[]): Keyed<Row> {
  const rows: Keyed<Row> = new Map();
  for (const w of data)
    for (const a of w.agents) {
      if (!a.paneKey) continue;
      const row = lookup(rows, w.worktreeId, a.paneKey);
      if (row) row.count++;
      else put(rows, w.worktreeId, a.paneKey, { count: 1, activity: a.activity });
    }
  return rows;
}

/** 一意で判定の有効な行の判定。重複や無効なら null。 */
function current(rows: Keyed<Row>, worktreeId: string, paneKey: string): Judgement | null {
  const row = lookup(rows, worktreeId, paneKey);
  const activity = row?.count === 1 ? row.activity : null;
  return activity ? { unread: activity.unread, sortAt: activity.sortAt } : null;
}

export interface BellResolveInput {
  agents: readonly AgentState[];
  /** 最後に成功した ps の読み。 */
  ps: readonly OrcaPsWorktree[] | null;
  /** ps の読みが新しいか（状態の文書の `sources.worktreePs.stale` の否定）。 */
  psFresh: boolean;
  tabs: readonly OrcaTabSnapshot[] | null;
}

export class BellMemory {
  readonly #memo: Keyed<Judgement> = new Map();

  /** worktreePs の成功した読み。鍵が一意で判定の有効な行だけ、既読も含めて未読と時刻を組で置き換える。 */
  record(data: readonly OrcaPsWorktree[]): void {
    const rows = countRows(data);
    for (const [worktreeId, inner] of rows)
      for (const paneKey of inner.keys()) {
        const judgement = current(rows, worktreeId, paneKey);
        if (judgement) put(this.#memo, worktreeId, paneKey, judgement);
      }
  }

  /** 全件の新しい ps と tabs が揃った周回の後に、両方から消えた鍵だけを捨てる。 */
  prune(ps: readonly OrcaPsWorktree[], tabs: readonly OrcaTabSnapshot[]): void {
    const alive: Keyed<true> = new Map();
    for (const w of ps) for (const a of w.agents) if (a.paneKey) put(alive, w.worktreeId, a.paneKey, true);
    for (const snapshot of tabs)
      for (const tab of snapshot.tabs) {
        const paneKey =
          tab.type === 'terminal'
            ? terminalTabIdentity(tab).paneKey
            : tab.type === 'agent-session' && tab.sessionId
              ? structuredPaneKey(tab.sessionId)
              : null;
        if (paneKey) put(alive, snapshot.worktreeId, paneKey, true);
      }
    for (const [worktreeId, inner] of this.#memo) {
      for (const paneKey of inner.keys()) if (!lookup(alive, worktreeId, paneKey)) inner.delete(paneKey);
      if (inner.size === 0) this.#memo.delete(worktreeId);
    }
  }

  /** 状態の文書のエージェントごとの照合の結果（エージェントの id → ベル）。 */
  resolve(input: BellResolveInput): Map<string, ApexBell> {
    const rows = input.psFresh && input.ps ? countRows(input.ps) : new Map<string, Map<string, Row>>();
    const keys = input.agents.map((agent) => keyOf(agent, input.tabs));
    const owners: Keyed<number> = new Map();
    input.agents.forEach((agent, i) => {
      const key = keys[i];
      if (key) put(owners, agent.worktreeId, key, (lookup(owners, agent.worktreeId, key) ?? 0) + 1);
    });
    // 結果は id で渡すので、同じ id のエージェントが複数いれば（別の worktree など）どれにも割り当てない。
    const ids = new Map<string, number>();
    for (const agent of input.agents) ids.set(agent.id, (ids.get(agent.id) ?? 0) + 1);
    const result = new Map<string, ApexBell>();
    input.agents.forEach((agent, i) => {
      const key = keys[i];
      if (!key || lookup(owners, agent.worktreeId, key) !== 1 || ids.get(agent.id) !== 1) {
        result.set(agent.id, { known: false, unread: null, sortAt: null });
        return;
      }
      // 現在値には、正規化で実際に結べた行（paneKey のあるエージェント）が要る。
      const now = agent.paneKey ? current(rows, agent.worktreeId, key) : null;
      if (now) {
        result.set(agent.id, { known: true, ...now });
        return;
      }
      const before = lookup(this.#memo, agent.worktreeId, key);
      result.set(agent.id, before ? { known: false, ...before } : { known: false, unread: null, sortAt: null });
    });
    return result;
  }
}

/**
 * エージェントの照合の鍵。端末・タブのないものは paneKey。構造化 Chat は paneKey、ps の行が消えて null なら、
 * 同じ worktree と tabId の一意な Chat のタブの sessionId から Orca の式で作る。決まらなければ null。
 */
function keyOf(agent: AgentState, tabs: readonly OrcaTabSnapshot[] | null): string | null {
  if (agent.paneKey) return agent.paneKey;
  if (agent.kind !== 'chat-tab' || !agent.tabId || !tabs) return null;
  const sessions = tabs
    .filter((s) => s.worktreeId === agent.worktreeId)
    .flatMap((s) => s.tabs)
    .filter((t) => t.type === 'agent-session' && t.id === agent.tabId);
  const sessionId = sessions.length === 1 ? sessions[0]?.sessionId : null;
  return sessionId ? structuredPaneKey(sessionId) : null;
}
