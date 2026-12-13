import { createHash } from 'node:crypto';
import { structuredPaneKey, terminalTabIdentity } from '../state/normalize.ts';
import type { StatePoller } from '../state/poller.ts';
import { type OrcaTab, type OrcaTabSnapshot, projectTabs } from './read-state.ts';
import { resolveFromTabs, sessionKey } from './read-transcript.ts';
import type { ReadOnlyRpc, RpcOutcome, RpcTransport } from './rpc.ts';

export class ActivityReadRpc {
  readonly #transport: RpcTransport;
  constructor(transport: RpcTransport) {
    this.#transport = transport;
  }
  async call(method: string, params: unknown, ...extra: never[]): Promise<RpcOutcome> {
    if (
      extra.length !== 0 ||
      method !== 'agentActivity.setRead' ||
      !params ||
      typeof params !== 'object' ||
      Array.isArray(params) ||
      Reflect.ownKeys(params).length !== 3 ||
      !['paneKeys', 'read', 'upToTimestamp'].every((k) => Object.hasOwn(params, k))
    )
      throw new Error('invalid activity read');
    const { paneKeys, read, upToTimestamp } = params as Record<string, unknown>;
    const pane = Array.isArray(paneKeys) ? paneKeys[0] : null;
    if (
      !Array.isArray(paneKeys) ||
      paneKeys.length !== 1 ||
      Reflect.ownKeys(paneKeys).length !== 2 ||
      typeof pane !== 'string' ||
      !pane.trim() ||
      read !== true ||
      typeof upToTimestamp !== 'number' ||
      !Number.isSafeInteger(upToTimestamp) ||
      upToTimestamp < 0
    )
      throw new Error('invalid activity read');
    return this.#transport.call(method, { paneKeys: [pane], read: true, upToTimestamp }, { timeoutMs: 15000 });
  }
}

export interface ActivityRequest {
  agentId: string;
  worktreeId: string;
  sessionKey: string;
  observedSortAt: number;
}
type Snapshot = StatePoller['activitySnapshot'];
export type ActivityResult = 'submitted' | 'unsupported' | 'unconfirmed' | 'target_changed' | 'unavailable';
/** 直読の前後に照合し、最後の同期判定から送出までの間は待たない。 */
export async function withActivityTarget(
  request: ActivityRequest,
  snapshot: Snapshot,
  read: ReadOnlyRpc,
  submit: (pane: string) => Promise<ActivityResult>,
): Promise<ActivityResult> {
  const before = target(snapshot(), request);
  if (typeof before === 'string') return before;
  const result = await read.call('session.tabs.listAll', null).catch(() => null);
  if (!result?.ok) return 'unavailable';
  const direct = projectTabs(result.result);
  if (!direct.ok || direct.activityIncomplete) return 'unavailable';
  const tab = matchTab(direct.data, request, before.paneKey);
  if (!tab || !sameTab(tab, before.tab)) return 'target_changed';
  const resolved = resolveFromTabs(result.result, request.agentId);
  if (!resolved.ok || resolved.target.key !== request.sessionKey) return 'target_changed';
  const after = target(snapshot(), request);
  if (typeof after === 'string') return after;
  if (after.paneKey !== before.paneKey || !sameTab(after.tab, before.tab)) return 'target_changed';
  return submit(before.paneKey);
}

function sameTab(a: OrcaTab, b: OrcaTab) {
  return (
    a.type === b.type &&
    a.id === b.id &&
    a.terminal === b.terminal &&
    a.parentTabId === b.parentTabId &&
    a.leafId === b.leafId
  );
}
function matchTab(tabs: OrcaTabSnapshot[], request: ActivityRequest, paneKey: string) {
  const matches = [];
  for (const group of tabs)
    for (const tab of group.tabs) {
      if (tab.type !== 'terminal' && tab.type !== 'agent-session') continue;
      const chat = tab.type === 'agent-session';
      const identity = chat
        ? { id: tab.id && `chat:${tab.id}`, paneKey: tab.sessionId && structuredPaneKey(tab.sessionId) }
        : terminalTabIdentity(tab);
      if (identity.id !== request.agentId && identity.paneKey !== paneKey) continue;
      if (identity.id !== request.agentId || identity.paneKey !== paneKey || group.worktreeId !== request.worktreeId)
        return null;
      const role = tab.agentStatus?.orchestration;
      if (chat) {
        if (
          !tab.id?.trim() ||
          !tab.sessionId?.trim() ||
          !tab.agent ||
          sessionKey(request.agentId, 'agentSession', tab.agent, tab.sessionId) !== request.sessionKey
        )
          return null;
      } else if (
        !tab.terminal?.trim() ||
        // Orca が示す会話の paneKey が、親タブと leaf から作る宛先と食い違えば照合しない（S-FQG-003）。
        (tab.agentStatus?.paneKey != null && tab.agentStatus.paneKey !== paneKey) ||
        role?.dispatchId != null ||
        role?.parentPaneKey != null ||
        tab.activitySessionKey !== request.sessionKey
      )
        return null;
      matches.push(tab);
    }
  return matches.length === 1 ? matches[0] : null;
}

function target({ state, ps, tabs, workers, incomplete }: ReturnType<Snapshot>, request: ActivityRequest) {
  const sources = state.sources;
  if (
    incomplete ||
    state.connection.state !== 'connected' ||
    sources.tabs.fetchedAt !== sources.worktreePs.fetchedAt ||
    [sources.tabs, sources.worktreePs, sources.workers].some(
      (s) => s.error || s.stale || s.truncated || !s.lastSuccessAt || s.fetchedAt !== s.lastSuccessAt,
    ) ||
    !ps ||
    !tabs ||
    !workers
  )
    return 'unavailable';
  const agents = state.agents.filter((a) => a.id === request.agentId);
  const agent = agents[0];
  if (
    agents.length !== 1 ||
    !agent?.paneKey?.trim() ||
    agent.kind === 'untabbed' ||
    agent.worktreeId !== request.worktreeId ||
    agent.worker ||
    agent.parentPaneKey.value !== null ||
    state.agents.filter((a) => a.paneKey === agent.paneKey).length !== 1
  )
    return 'target_changed';
  const paneKey = agent.paneKey;
  const tab = matchTab(tabs, request, paneKey);
  if (!tab) return 'target_changed';
  const chat = tab.type === 'agent-session';
  if (
    agent.kind !== (chat ? 'chat-tab' : 'terminal-tab') ||
    agent.tabId !== (chat ? tab.id : tab.parentTabId) ||
    agent.terminalHandle !== (chat ? null : tab.terminal) ||
    workers.some((w) => (chat ? w.structuredSessionId === tab.sessionId : w.terminalHandle === tab.terminal))
  )
    return 'target_changed';
  const rows = ps.flatMap((w) =>
    w.agents.filter((a) => a.paneKey === paneKey).map((a) => ({ worktreeId: w.worktreeId, agent: a })),
  );
  const row = rows[0];
  const activity = row?.agent.activity;
  if (
    rows.length !== 1 ||
    row?.worktreeId !== request.worktreeId ||
    row.agent.parentPaneKey !== null ||
    !activity?.listed ||
    !activity.unread ||
    activity.sortAt !== request.observedSortAt ||
    activity.sortAt > Date.parse(state.generatedAt)
  )
    return 'target_changed';
  return { paneKey, tab };
}

export function createActivityRead(
  snapshot: Snapshot,
  read: ReadOnlyRpc,
  rpc: Pick<ActivityReadRpc, 'call'>,
  log: (line: string) => void = console.error,
) {
  let unsupported = false;
  return async (request: ActivityRequest): Promise<ActivityResult> => {
    if (unsupported) return 'unsupported';
    return withActivityTarget(request, snapshot, read, async (pane) => {
      // 他の要求が直読待ちの間に非対応を確定した場合もここで止める。
      if (unsupported) return 'unsupported';
      const sortAt = request.observedSortAt;
      let result: ActivityResult = 'unconfirmed';
      try {
        const reply = await rpc.call('agentActivity.setRead', { paneKeys: [pane], read: true, upToTimestamp: sortAt });
        if (!reply.ok && reply.kind === 'orca-error' && reply.code === 'method_not_found') {
          unsupported = true;
          result = 'unsupported';
        } else if (
          reply.ok &&
          reply.result !== null &&
          typeof reply.result === 'object' &&
          !Array.isArray(reply.result) &&
          'applied' in reply.result &&
          reply.result.applied === true
        )
          result = 'submitted';
      } catch {
        // 送出の有無が分からないため再送しない。
      }
      try {
        log(JSON.stringify({ agentId: createHash('sha256').update(request.agentId).digest('hex'), sortAt, result }));
      } catch {
        // 記録の失敗は送出結果に影響させない。
      }
      return result;
    });
  };
}
