import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withActivityTarget } from '../../src/orca/activity-read.ts';
import type { ReadOnlyOrcaCli } from '../../src/orca/orca-cli.ts';
import { createStateReader } from '../../src/orca/read-state.ts';
import { sessionKey } from '../../src/orca/read-transcript.ts';
import { ReadOnlyRpc, type RpcTransport } from '../../src/orca/rpc.ts';
import { structuredPaneKey } from '../../src/state/normalize.ts';
import { StatePoller } from '../../src/state/poller.ts';
import { report } from './helpers.ts';

function fixture(chat = false) {
  const paneKey = chat ? structuredPaneKey('secret') : 'tab:leaf';
  const agentId = chat ? 'chat:c' : paneKey;
  const request = {
    agentId,
    worktreeId: 'w',
    observedSortAt: 20,
    sessionKey: sessionKey(agentId, chat ? 'agentSession' : 'nativeChat', 'codex', 'secret'),
  };
  const tab: Record<string, unknown> = chat
    ? { type: 'agent-session', id: 'c', agent: 'codex', sessionId: 'secret' }
    : {
        type: 'terminal',
        id: 't',
        parentTabId: 'tab',
        leafId: 'leaf',
        terminal: 'h',
        agentStatus: { agentType: 'codex', providerSession: { id: 'secret' } },
      };
  const agent: Record<string, unknown> = { paneKey, activity: { listed: true, unread: true, sortAt: 20 } };
  const snapshots = [{ worktree: 'w', tabs: [tab] }];
  const worktrees = [{ worktreeId: 'w', agents: [agent] }];
  const workers: unknown[] = [];
  const page: Record<string, unknown> = { hasMore: false };
  const ps = { worktrees, truncated: false };
  const cli = {
    async json(args: string[]) {
      return {
        ok: true,
        result:
          args[1] === 'ps'
            ? ps
            : args[1] === 'worker-list'
              ? { workers, page }
              : { repos: [], runs: [], terminals: [], worktrees: [] },
      };
    },
  } as unknown as ReadOnlyOrcaCli;
  const seen: string[] = [];
  const rpc = new ReadOnlyRpc({
    async call<T>(method: string) {
      seen.push(method);
      return { ok: true, result: { snapshots } as T, runtimeId: null };
    },
  } as RpcTransport);
  const clock = { now: 100 };
  const poller = new StatePoller({
    reader: createStateReader(cli, rpc),
    capabilities: async () => report(),
    now: () => clock.now,
  });
  const snapshot = () => poller.activitySnapshot();
  const sent: string[] = [];
  const check = (read = rpc, snap = snapshot) =>
    withActivityTarget(request, snap, read, async (pane) => {
      sent.push(pane);
      return 'submitted';
    });
  return {
    request,
    paneKey,
    tab,
    agent,
    snapshots,
    worktrees,
    workers,
    page,
    ps,
    seen,
    poller,
    snapshot,
    check,
    sent,
    clock,
    rpc,
  };
}
test('端末と構造化 Chat の頂点は同じ会話を直読してから一度だけ渡す', async () => {
  for (const chat of [false, true]) {
    const f = fixture(chat);
    const state = await f.poller.snapshot();
    assert.doesNotMatch(JSON.stringify(state), /activityComplete|sessionKey|providerSession/);
    assert.equal(await f.check(), 'submitted');
    assert.deepEqual(f.sent, [f.paneKey]);
    assert.deepEqual(f.seen, ['session.tabs.listAll', 'session.tabs.listAll']);
  }
});

type Fixture = ReturnType<typeof fixture>;
test('全域で所有者が一意で、現在未読の同じ頂点だけを直読する', async () => {
  for (const change of [
    (f) => f.snapshots.push({ worktree: 'other', tabs: [f.tab] }),
    (f) => f.snapshots[0]?.tabs.push({ ...f.tab, id: 'another' }),
    (f) => f.worktrees.push({ worktreeId: 'other', agents: [f.agent] }),
    (f) => f.worktrees[0]?.agents.push(f.agent),
    (f) => {
      f.agent.parentPaneKey = 'lost';
    },
    (f) => {
      f.agent.paneKey = ' ';
    },
    (f) => {
      f.snapshots.length = 0;
    },
    (f) => {
      f.request.worktreeId = 'other';
    },
    (f) => {
      f.request.sessionKey = '0123456789abcdef';
    },
    (f) => {
      f.request.observedSortAt = 21;
    },
    (f) => {
      f.clock.now = 19;
    },
    ...[null, { listed: false, unread: true, sortAt: 20 }, { listed: true, unread: false, sortAt: 20 }].map(
      (activity) => (f: Fixture) => {
        f.agent.activity = activity;
      },
    ),
    (f) =>
      f.workers.push(
        ...['a', 'b'].map((dispatchId) => ({
          dispatchId,
          agentTerminalHandle: 'h',
          resource: { endpointIncarnation: 'structured:secret' },
        })),
      ),
  ] satisfies ((f: Fixture) => void)[])
    for (const chat of [false, true]) {
      const f = fixture(chat);
      change(f);
      await f.poller.snapshot();
      assert.notEqual(await f.check(), 'submitted', String(change));
      assert.deepEqual(f.sent, []);
      assert.equal(f.seen.length, 1);
    }
});

test('脱落する不正行、親の型異常、ページ欠損、打切りと期限超過は確認不能', async () => {
  for (const change of [
    (f) => f.workers.push({ agentTerminalHandle: 'h' }),
    (f) => f.workers.push({ dispatchId: 'd', resource: { endpointIncarnation: 1 } }),
    (f) => {
      f.page.hasMore = true;
    },
    (f) => {
      f.ps.truncated = true;
    },
    (f) => {
      f.agent.parentPaneKey = 1;
    },
    (f) => {
      f.worktrees.push({ worktreeId: '', agents: [f.agent] });
    },
    (f) => {
      f.snapshots.push({ worktree: '', tabs: [f.tab] });
    },
    (f) => {
      f.tab.agentStatus = { agentType: 'codex', providerSession: { id: 'secret' }, orchestration: { dispatchId: 1 } };
    },
  ] satisfies ((f: Fixture) => void)[]) {
    const f = fixture();
    change(f);
    await f.poller.snapshot();
    assert.equal(await f.check(), 'unavailable', String(change));
    assert.equal(f.seen.length, 1);
  }
  const f = fixture();
  await f.poller.snapshot();
  for (const field of ['stale', 'error', 'lastSuccessAt', 'fetchedAt', 'truncated'] as const) {
    const snap = f.snapshot();
    Object.assign(snap.state.sources.tabs, {
      [field]: field === 'lastSuccessAt' ? null : field === 'fetchedAt' ? 'other' : true,
    });
    assert.equal(await f.check(f.rpc, () => snap), 'unavailable', field);
  }
  const disconnected = f.snapshot();
  disconnected.state.connection.state = 'unreachable';
  assert.equal(await f.check(f.rpc, () => disconnected), 'unavailable');
  f.clock.now += 1_000_000;
  assert.equal(await f.check(), 'unavailable');
  assert.deepEqual(f.sent, []);
});

test('直読での重複・所属や役割・会話の変化、待ち時間中の共有状態の変化を拒否', async () => {
  for (const change of [
    (f) => f.snapshots.push({ worktree: 'w', tabs: [f.tab] }),
    (f) => {
      Object.assign(f.snapshots[0] ?? {}, { worktree: 'other' });
    },
    (f) => {
      f.tab.terminal = 'other';
    },
    (f) => {
      f.tab.id = 'other';
    },
    (f) => {
      f.tab.agentStatus = { agentType: 'codex', providerSession: { id: 'other' } };
    },
    ...[{ parentPaneKey: 'parent' }, { dispatchId: 'd' }].map((orchestration) => (f: Fixture) => {
      f.tab.agentStatus = { agentType: 'codex', providerSession: { id: 'secret' }, orchestration };
    }),
  ] satisfies ((f: Fixture) => void)[]) {
    const f = fixture();
    await f.poller.snapshot();
    change(f);
    assert.equal(await f.check(), 'target_changed', String(change));
    assert.deepEqual(f.sent, []);
  }
  const f = fixture(true);
  await f.poller.snapshot();
  const first = f.snapshot();
  const next = f.snapshot();
  next.state.sources.workers.stale = true;
  let count = 0;
  assert.equal(await f.check(f.rpc, () => (count++ === 0 ? first : next)), 'unavailable');
  f.tab.sessionId = 'other';
  assert.equal(await f.check(), 'target_changed');
  assert.deepEqual(f.sent, []);
});

test('FQG-004：worker-list の先のページで分かった総件数に、全ページの行が足りなければ確認不能', async () => {
  const pages: Record<string, Record<string, unknown>> = {
    first: { workers: [{ dispatchId: 'd1' }], page: { hasMore: true, nextCursor: 'c2', total: 2 } },
    c2: { workers: [], page: { hasMore: false } },
  };
  const cli = {
    async json(args: string[]) {
      const at = args.indexOf('--cursor');
      return { ok: true, result: pages[at < 0 ? 'first' : (args[at + 1] ?? '')] };
    },
  } as unknown as ReadOnlyOrcaCli;
  const reader = createStateReader(cli, {} as RpcTransport);
  const short = await reader.workers();
  assert.ok(short.ok);
  assert.equal(short.activityIncomplete, true);
  // 全ページで総件数に届けば完全。
  pages.c2 = { workers: [{ dispatchId: 'd2' }], page: { hasMore: false } };
  const full = await reader.workers();
  assert.ok(full.ok);
  assert.equal(full.activityIncomplete, undefined);
});

test('S-FQG-002：worker-list のページの間や中で同じ dispatchId が重なれば、件数が揃っても確認不能', async () => {
  for (const pages of [
    {
      first: { workers: [{ dispatchId: 'd1' }], page: { hasMore: true, nextCursor: 'c2', total: 2 } },
      c2: { workers: [{ dispatchId: 'd1' }], page: { hasMore: false } },
    },
    { first: { workers: [{ dispatchId: 'd1' }, { dispatchId: 'd1' }], page: { hasMore: false } } },
  ] as Record<string, Record<string, unknown>>[]) {
    const cli = {
      async json(args: string[]) {
        const at = args.indexOf('--cursor');
        return { ok: true, result: pages[at < 0 ? 'first' : (args[at + 1] ?? '')] };
      },
    } as unknown as ReadOnlyOrcaCli;
    const read = await createStateReader(cli, {} as RpcTransport).workers();
    assert.ok(read.ok);
    assert.equal(read.activityIncomplete, true, JSON.stringify(pages));
  }
});

test('S-FQG-003：端末のタブの agentStatus.paneKey が別の端末を示せば、共有状態でも直読だけでも書き込み0回', async () => {
  const status = (pane: string) => ({ agentType: 'codex', providerSession: { id: 'secret' }, paneKey: pane });
  // 一致していれば通る。
  const same = fixture();
  same.tab.agentStatus = status('tab:leaf');
  await same.poller.snapshot();
  assert.equal(await same.check(), 'submitted');
  // 共有状態から食い違う。
  const shared = fixture();
  shared.tab.agentStatus = status('other:leaf');
  await shared.poller.snapshot();
  assert.notEqual(await shared.check(), 'submitted');
  assert.deepEqual(shared.sent, []);
  // 直読で初めて食い違う。
  const direct = fixture();
  await direct.poller.snapshot();
  direct.tab.agentStatus = status('other:leaf');
  assert.notEqual(await direct.check(), 'submitted');
  assert.deepEqual(direct.sent, []);
  // 型の不正な paneKey は欠落とみなさず確認不能。
  const bad = fixture();
  bad.tab.agentStatus = { agentType: 'codex', providerSession: { id: 'secret' }, paneKey: 1 };
  await bad.poller.snapshot();
  assert.equal(await bad.check(), 'unavailable');
  assert.deepEqual(bad.sent, []);
});
