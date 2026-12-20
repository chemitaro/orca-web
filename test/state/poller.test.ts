import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CapabilityReport } from '../../src/orca/capabilities.ts';
import type { ChatOptionsReader, ChatOptionsResult } from '../../src/orca/read-chat-options.ts';
import type {
  OrcaPsActivity,
  OrcaPsAgent,
  OrcaPsWorktree,
  OrcaTab,
  OrcaTabSnapshot,
  OrcaTask,
  SourceRead,
  StateReader,
} from '../../src/orca/read-state.ts';
import { structuredPaneKey } from '../../src/state/normalize.ts';
import { StatePoller } from '../../src/state/poller.ts';
import { expectedState } from './expected.ts';
import { ms, PRIVATE_PATHS, PRIVATE_TEXTS, WT1 } from './fixture.ts';
import { CountingReader, replayReader, report, staticReader } from './helpers.ts';

class Clock {
  t = ms(40);
  now = (): number => this.t;
  advance(seconds: number): void {
    this.t += seconds * 1000;
  }
}

function poller(
  reader: StateReader,
  clock = new Clock(),
  capabilities: () => Promise<CapabilityReport> = async () => report(),
) {
  return new StatePoller({ reader, capabilities, now: clock.now });
}

test('揃った録画から、ポーリングを通した文書の全体が、期待する JSON と一致する', async () => {
  const { reader, runner, transport } = replayReader();
  const p = poller(reader);
  const doc = await p.snapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(doc)), expectedState);
  // 終わって端末を返した担当（ctx_hex-6）の worker-show は呼ばない。
  assert.ok(!runner.calls.some((argv) => argv.includes('ctx_hex-6')));
  assert.deepEqual(
    transport.calls.map((c) => c.method),
    ['session.tabs.listAll'],
  );
});

test('文書の文字列に、プロンプト、ツールの入力、最後の応答、Task の spec と result、transcript のパスが現れない', async () => {
  const { reader } = replayReader();
  const text = JSON.stringify(await poller(reader).snapshot());
  for (const secret of [...PRIVATE_TEXTS, ...PRIVATE_PATHS, 'text-907', 'text-908', 'text-909', 'text-910']) {
    assert.ok(!text.includes(secret), `${secret} must not appear`);
  }
  assert.ok(!text.includes('authToken'));
});

test('続けて snapshot を呼んでも、間隔の中では Orca を呼ばず、途中の読みを共有する', async () => {
  const counting = new CountingReader(await staticReader());
  const clock = new Clock();
  const p = poller(counting, clock);
  await Promise.all([p.snapshot(), p.snapshot(), p.snapshot()]);
  const first = counting.calls.length;
  assert.equal(counting.calls.filter((c) => c === 'tabs').length, 1);
  for (let i = 0; i < 5; i++) {
    p.noteViewer();
    await p.tick();
    await p.snapshot();
  }
  assert.equal(counting.calls.length, first);
  // 同じ Dispatch の worker-show は、時間がたっても1回だけ。
  clock.advance(10);
  await p.tick();
  assert.equal(counting.calls.filter((c) => c === 'workerLaunch:ctx_hex-1').length, 1);
  assert.equal(counting.calls.filter((c) => c === 'tabs').length, 2);
  assert.equal(counting.calls.filter((c) => c === 'runs').length, 2);
});

test('見る人がいないと間隔が遅くなり、要求が来ると元に戻る', async () => {
  const counting = new CountingReader(await staticReader());
  const clock = new Clock();
  const p = poller(counting, clock);
  p.noteViewer();
  await p.snapshot();
  const tabs = () => counting.calls.filter((c) => c === 'tabs').length;
  clock.advance(5);
  await p.tick();
  assert.equal(tabs(), 2, '見ているときは 5秒');
  clock.advance(60);
  await p.tick();
  assert.equal(tabs(), 3);
  // 最後の要求から 60秒を過ぎた。次は 30秒後。
  clock.advance(5);
  await p.tick();
  assert.equal(tabs(), 3, '見る人がいないときは 5秒では読まない');
  clock.advance(25);
  await p.tick();
  assert.equal(tabs(), 4, '見る人がいないときは 30秒');
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  assert.equal(tabs(), 5, '要求が来たら、最後の取得から 5秒を過ぎていればすぐ読む');
  assert.equal(p.snapshotSync().sources.tabs.stale, false);
});

test('終わった Run の task-list は遅い間隔で読み、終わっていない Run は毎回読む', async () => {
  const counting = new CountingReader(await staticReader());
  const clock = new Clock();
  const p = poller(counting, clock);
  p.noteViewer();
  await p.snapshot();
  const count = (run: string) => counting.calls.filter((c) => c === `tasks:${run}`).length;
  clock.advance(10);
  p.noteViewer();
  await p.tick();
  assert.equal(count('run_hex-3'), 2, '担当が動いている Run は毎回');
  assert.equal(count('run_hex-4'), 1, 'Task がすべて終わり担当もいない Run は読まない');
  clock.advance(50);
  p.noteViewer();
  await p.tick();
  assert.equal(count('run_hex-4'), 2, '60秒たてば読む');
});

test('Orca が動いていないと unreachable と前に読めた値を返し、stale が真になり、例外にならない', async () => {
  const clock = new Clock();
  let connected = true;
  const p = poller(await staticReader(), clock, async () => report({ connected }));
  await p.snapshot();
  connected = false;
  clock.advance(120);
  await p.tick();
  const doc = await p.snapshot();
  assert.equal(doc.connection.state, 'unreachable');
  assert.equal(doc.connection.reason, 'orca status: spawn-failed');
  assert.equal(doc.stale, true);
  assert.equal(doc.sources.tabs.stale, true);
  assert.equal(doc.sources.tabs.lastSuccessAt, new Date(ms(40)).toISOString());
  assert.equal(doc.sources.tabs.error?.kind, 'unreachable');
  assert.equal(doc.agents.length, expectedState.agents.length, '前に読めたエージェントが残る');
});

test('一度も読めていなければ、空の一覧と source-failed の取得元を返す', async () => {
  const counting = new CountingReader(await staticReader());
  const p = poller(counting, new Clock(), async () => report({ connected: false }));
  const doc = await p.snapshot();
  assert.equal(doc.connection.state, 'unreachable');
  assert.deepEqual([doc.repos, doc.worktrees, doc.agents, doc.runs, doc.tasks, doc.workers], [[], [], [], [], [], []]);
  assert.equal(doc.sources.worktreePs.lastSuccessAt, null);
  assert.equal(doc.sources.worktreePs.stale, true);
  assert.deepEqual(counting.calls, [], 'つながらないときは Orca を読まない');
});

test('1つの取得元だけ失敗すると、その取得元だけが前の値と誤りで返り、ほかは新しい値になる', async () => {
  const counting = new CountingReader(await staticReader());
  const clock = new Clock();
  const p = poller(counting, clock);
  p.noteViewer();
  await p.snapshot();
  counting.overrides.terminals = async () => ({ ok: false, error: { kind: 'timeout', message: 'timed out' } });
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  const doc = await p.snapshot();
  assert.equal(doc.connection.state, 'connected');
  assert.deepEqual(doc.sources.terminals.error, { kind: 'timeout', message: 'timed out' });
  assert.equal(doc.sources.terminals.stale, true);
  assert.equal(doc.sources.terminals.lastSuccessAt, new Date(ms(40)).toISOString());
  assert.equal(doc.sources.tabs.stale, false);
  assert.equal(doc.sources.tabs.fetchedAt, new Date(ms(40) + 5000).toISOString());
  const claude = doc.agents.find((a) => a.id === 'uuid-10:uuid-11');
  assert.equal(claude?.lastOutputAt.value, new Date(ms(33)).toISOString(), '前の値を使う');
});

test('readTabs が使えないと tabs を読まず、ps のエージェントで返り、タブの項目は source-unavailable になる', async () => {
  const counting = new CountingReader(await staticReader());
  const p = poller(counting, new Clock(), async () => report({ readTabs: false }));
  const doc = await p.snapshot();
  assert.ok(!counting.calls.includes('tabs'));
  assert.equal(doc.sources.tabs.error?.kind, 'unavailable');
  assert.deepEqual(
    doc.agents.map((a) => [a.id, a.kind]),
    [
      ['uuid-40:uuid-41', 'untabbed'],
      ['uuid-10:uuid-11', 'untabbed'],
    ],
  );
  const claude = doc.agents.find((a) => a.id === 'uuid-10:uuid-11');
  assert.equal(claude?.worktreeId, WT1);
  assert.equal(claude?.state.value, 'working');
  assert.equal(claude?.terminal.missing, 'source-unavailable');
  assert.equal(claude?.effort.missing, 'source-unavailable');
  assert.equal(claude?.model.missing, 'source-unavailable');
  assert.equal(doc.connection.state, 'connected');
});

test('形の違う応答の取得元は invalid-shape の誤りになり、ほかの取得元は読める', async () => {
  const counting = new CountingReader(await staticReader());
  counting.overrides.repos = async () => ({ ok: false, error: { kind: 'invalid-shape', message: 'repo list: x' } });
  const doc = await poller(counting).snapshot();
  assert.equal(doc.sources.repos.error?.kind, 'invalid-shape');
  assert.deepEqual(doc.repos, []);
  assert.equal(doc.worktrees.length, 3);
});

test('読み手が例外を投げても、取得元の誤りにして続ける', async () => {
  const counting = new CountingReader(await staticReader());
  counting.overrides.runs = async () => {
    throw new Error('boom');
  };
  const doc = await poller(counting).snapshot();
  assert.equal(doc.sources.runs.error?.kind, 'exception');
  assert.equal(doc.sources.tasks.error?.kind, 'exception');
  assert.equal(doc.workers.length, 2);
});

test('タイマーの最初の読みの途中に来た snapshot は、その読みの終わりを待つ', async () => {
  const p = poller(await staticReader());
  const ticking = p.tick();
  const doc = await p.snapshot();
  await ticking;
  assert.equal(doc.connection.state, 'connected');
  assert.equal(doc.agents.length, expectedState.agents.length);
});

test('受け箱用の lastAssistantMessage と updatedAt は状態の文書に公開しない', async () => {
  const reader = await staticReader();
  const tabs = await reader.tabs();
  assert.ok(tabs.ok);
  const tab = tabs.data[0]?.tabs.find((t) => t.agentStatus);
  assert.ok(tab?.agentStatus);
  tab.agentStatus.lastAssistantMessage = '仮の受け箱専用の一言';
  const runs = await reader.runs();
  assert.ok(runs.ok && runs.data[0]);
  runs.data[0].updatedAt = '2026-11-13T00:00:00Z';
  const text = JSON.stringify(await poller(reader).snapshot());
  assert.ok(!text.includes('lastAssistantMessage'));
  assert.ok(!text.includes('仮の受け箱専用'));
  assert.ok(!text.includes('updatedAt'));
});

test('統括の worktree は terminals を優先し、なければ agents に結び、欠けた理由を保つ', async () => {
  const make = async (handle: string | null, terminals: 'original' | 'empty' | 'failed' | 'different') => {
    const counting = new CountingReader(await staticReader());
    counting.overrides.runs = async () => ({
      ok: true,
      truncated: false,
      data: [{ id: 'r1', objective: null, updatedAt: null, coordinatorHandle: handle, consumerGeneration: null }],
    });
    if (terminals === 'different')
      counting.overrides.terminals = async () => ({
        ok: true,
        data: [{ handle: 'term_uuid-12', worktreeId: 'different-wt', connected: true, lastOutputAt: null }],
        truncated: false,
      });
    if (terminals === 'empty') counting.overrides.terminals = async () => ({ ok: true, data: [], truncated: false });
    if (terminals === 'failed')
      counting.overrides.terminals = async () => ({ ok: false, error: { kind: 'exception', message: '仮の失敗' } });
    return (await poller(counting).snapshot()).runs[0];
  };
  assert.deepEqual((await make('term_uuid-12', 'original'))?.coordinatorWorktreeId, {
    value: WT1,
    source: 'terminals',
    field: 'worktreeId',
    missing: null,
  });
  assert.equal((await make('term_uuid-12', 'different'))?.coordinatorWorktreeId.value, 'different-wt');
  assert.equal((await make('term_uuid-12', 'failed'))?.coordinatorWorktreeId.value, WT1);
  assert.equal((await make('term_uuid-12', 'empty'))?.coordinatorWorktreeId.value, WT1);
  assert.equal((await make('unknown', 'empty'))?.coordinatorWorktreeId.missing, 'not-linked');
  assert.equal((await make(null, 'original'))?.coordinatorWorktreeId.missing, 'not-provided');
  assert.equal((await make('unknown', 'failed'))?.coordinatorWorktreeId.missing, 'source-failed');
});

test('今ある Run の統括の端末を採用し、決めた根拠を run とする', async () => {
  const doc = await poller(await staticReader()).snapshot();
  const run = doc.runs.find((r) => r.coordinatorHandle === 'term_uuid-12');
  assert.ok(run);
  assert.equal(run.activeCoordinatorHandle, 'term_uuid-12');
  assert.equal(run.coordinatorResolvedBy, 'run');
});

function coordinatorTask(patch: Partial<OrcaTask> = {}): OrcaTask {
  return {
    id: 'task-current',
    runId: 'run-current',
    parentId: null,
    deps: null,
    title: '仮の依頼',
    displayName: null,
    status: null,
    createdAt: '2026-01-02T10:00:00Z',
    completedAt: null,
    createdByTerminalHandle: 'term-current',
    createdByPaneKey: null,
    createdByRunGeneration: null,
    ...patch,
  };
}

async function coordinatorReader(handle: string | null, tasks: OrcaTask[]) {
  const reader = new CountingReader(await staticReader());
  reader.overrides.runs = async () => ({
    ok: true,
    truncated: false,
    data: [
      {
        id: 'run-current',
        objective: '仮の統括',
        updatedAt: null,
        coordinatorHandle: handle,
        consumerGeneration: null,
      },
    ],
  });
  reader.overrides.tasks = async () => ({ ok: true, truncated: false, data: tasks });
  reader.overrides.terminals = async () => ({
    ok: true,
    truncated: false,
    data: [
      { handle: 'term-current', worktreeId: 'wt-current', connected: true, lastOutputAt: null },
      { handle: 'term-old', worktreeId: 'wt-old', connected: true, lastOutputAt: null },
    ],
  });
  return reader;
}

test('閉じた統括は、同じ Run の親なし task のうち今ある作り手の最新の端末に結ぶ', async () => {
  const reader = await coordinatorReader('term-closed', [
    coordinatorTask(),
    coordinatorTask({ id: 'old', createdAt: '2026-01-01T00:00:00Z', createdByTerminalHandle: 'term-old' }),
    coordinatorTask({
      id: 'child',
      parentId: 'task-current',
      createdAt: '2026-01-04T00:00:00Z',
      createdByTerminalHandle: 'term-old',
    }),
    coordinatorTask({
      id: 'other-run',
      runId: 'run-other',
      createdAt: '2026-01-05T00:00:00Z',
      createdByTerminalHandle: 'term-old',
    }),
    coordinatorTask({ id: 'closed', createdAt: '2026-01-06T00:00:00Z', createdByTerminalHandle: 'term-closed' }),
  ]);
  const run = (await poller(reader).snapshot()).runs[0];
  assert.ok(run);
  assert.equal(run.coordinatorHandle, 'term-closed');
  assert.equal(run.activeCoordinatorHandle, 'term-current');
  assert.equal(run.coordinatorResolvedBy, 'latest-task');
  assert.deepEqual(run.coordinatorWorktreeId, {
    value: 'wt-current',
    source: 'terminals',
    field: 'worktreeId',
    missing: null,
  });
});

test('Run の端末が今あれば、新しい task の作り手より優先する', async () => {
  const reader = await coordinatorReader('term-old', [coordinatorTask()]);
  const run = (await poller(reader).snapshot()).runs[0];
  assert.equal(run?.activeCoordinatorHandle, 'term-old');
  assert.equal(run?.coordinatorResolvedBy, 'run');
  assert.equal(run?.coordinatorWorktreeId.value, 'wt-old');
});

test('最新の依頼は時刻を正規化して比べ、同じ時刻なら id の順で最後に決める', async () => {
  const tasks = [
    coordinatorTask({ id: 'z-task', createdAt: '2026-01-02 10:00:00' }),
    coordinatorTask({ id: 'a-task', createdAt: '2026-01-02T19:00:00+09:00', createdByTerminalHandle: 'term-old' }),
    coordinatorTask({ id: 'zz-task', createdAt: '2026-01-02T18:59:59+09:00', createdByTerminalHandle: 'term-old' }),
  ];
  for (const ordered of [tasks, [...tasks].reverse()]) {
    const reader = await coordinatorReader(null, ordered);
    const run = (await poller(reader).snapshot()).runs[0];
    assert.equal(run?.activeCoordinatorHandle, 'term-current');
    assert.equal(run?.coordinatorResolvedBy, 'latest-task');
  }
});

test('今ある端末に結べる親なし task がなければ、登録時の統括と null を保つ', async () => {
  for (const handle of ['term-closed', null]) {
    const reader = await coordinatorReader(handle, [
      coordinatorTask({ createdByTerminalHandle: 'term-closed' }),
      coordinatorTask({ id: 'no-creator', createdByTerminalHandle: null }),
      coordinatorTask({ id: 'nested', parentId: 'task-current' }),
    ]);
    const run = (await poller(reader).snapshot()).runs[0];
    assert.equal(run?.activeCoordinatorHandle, handle);
    assert.equal(run?.coordinatorResolvedBy, null);
    assert.equal(run?.coordinatorWorktreeId.missing, handle === null ? 'not-provided' : 'not-linked');
  }
});

test('terminals が一度も読めなければ task の作り手を採用せず、登録時の統括と null を保つ', async () => {
  for (const handle of ['term-closed', null]) {
    const reader = await coordinatorReader(handle, [coordinatorTask()]);
    reader.overrides.terminals = async () => ({ ok: false, error: { kind: 'exception', message: '仮の失敗' } });
    const run = (await poller(reader).snapshot()).runs[0];
    assert.equal(run?.activeCoordinatorHandle, handle);
    assert.equal(run?.coordinatorResolvedBy, null);
    assert.equal(run?.coordinatorWorktreeId.missing, handle === null ? 'not-provided' : 'source-failed');
  }
});

const NEW_KEYS = [
  'consumerGeneration',
  'consumer_generation',
  'createdByPaneKey',
  'created_by_pane_key',
  'createdByRunGeneration',
  'created_by_run_generation',
  'attentionCategories',
  'attention',
  'activity',
  'stage',
];

function keysOf(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysOf(item, into);
  else if (typeof value === 'object' && value !== null)
    for (const [key, item] of Object.entries(value)) {
      into.add(key);
      keysOf(item, into);
    }
  return into;
}

test('状態の文書に、内部の値（世代、作成者の paneKey、attention、activity）の鍵が出ない（T-02）', async () => {
  const { reader } = replayReader();
  const doc = JSON.parse(JSON.stringify(await poller(reader).snapshot()));
  const keys = keysOf(doc);
  for (const key of NEW_KEYS) assert.ok(!keys.has(key), `${key} must not appear`);
  assert.deepEqual(keys, keysOf(expectedState));
});

test('snapshotWithExtras は、同じ読みの状態の文書と内部の値と、読み終えるたびに増える世代を返す', async () => {
  const { reader } = replayReader();
  const clock = new Clock();
  const p = poller(reader, clock);
  const first = await p.snapshotWithExtras();
  assert.deepEqual(JSON.parse(JSON.stringify(first.state)), expectedState);
  assert.deepEqual(first.extras.runs.get('run_hex-3'), { generation: 2 });
  assert.deepEqual(first.extras.tasks.get('task_hex-2'), { paneKey: 'uuid-10:uuid-11', generation: 2 });
  assert.deepEqual(first.extras.workers.get('ctx_hex-1'), {
    workerState: 'ready',
    attention: ['input'],
    activity: 'working',
  });
  const again = await p.snapshotWithExtras();
  assert.equal(again.generation, first.generation);
  clock.advance(60);
  await p.tick();
  const later = await p.snapshotWithExtras();
  assert.ok(later.generation > first.generation);
});

// --- 構造化 Chat の設定の読み（iss-00114 T-03） ---

const chatTab = (i: number, chatState = 'working'): OrcaTab => ({
  type: 'agent-session',
  id: `tab-${i}`,
  parentTabId: null,
  leafId: null,
  status: null,
  terminal: null,
  launchAgent: null,
  title: `chat-${i}`,
  customTitle: null,
  agent: 'claude',
  sessionId: `session-${i}`,
  chatState,
  chatWorkingMode: null,
  chatStateStartedAt: null,
  agentStatus: null,
});

const terminalTab: OrcaTab = { ...chatTab(999), type: 'terminal', sessionId: 'not-a-chat', agent: null };

class FakeChatOptions implements ChatOptionsReader {
  readonly calls: string[] = [];
  active = 0;
  maxActive = 0;
  answer: (sessionId: string) => ChatOptionsResult = () => ({
    ok: true,
    data: { current: { model: 'claude-opus-5-5', effort: 'medium', fastMode: false } },
  });
  async read(sessionId: string): Promise<ChatOptionsResult> {
    this.calls.push(sessionId);
    this.active++;
    this.maxActive = Math.max(this.maxActive, this.active);
    await new Promise((resolve) => setImmediate(resolve));
    this.active--;
    return this.answer(sessionId);
  }
}

async function chatSetup(count: number) {
  const counting = new CountingReader(await staticReader());
  const tabs = [{ worktreeId: WT1, tabs: [terminalTab, ...Array.from({ length: count }, (_, i) => chatTab(i))] }];
  counting.overrides.tabs = async () => ({ ok: true, data: tabs, truncated: false });
  const clock = new Clock();
  const chat = new FakeChatOptions();
  const p = new StatePoller({
    reader: counting,
    capabilities: async () => report(),
    now: clock.now,
    chatOptions: chat,
  });
  p.noteViewer();
  return { counting, clock, chat, p, tabs };
}

test('構造化 Chat のタブのセッションだけを、1周 20 まで、同時 4 までで読む（T-03）', async () => {
  const { clock, chat, p } = await chatSetup(30);
  const doc = await p.snapshot();
  assert.equal(chat.calls.length, 20);
  assert.ok(chat.maxActive <= 4 && chat.maxActive > 1, `maxActive ${chat.maxActive}`);
  assert.ok(!chat.calls.includes('not-a-chat'), '端末のタブは読まない');
  assert.deepEqual(doc.sources.chatOptions, {
    fetchedAt: new Date(clock.t).toISOString(),
    lastSuccessAt: new Date(clock.t).toISOString(),
    stale: false,
    truncated: false,
    error: null,
  });
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  assert.equal(chat.calls.length, 30, '次の周で残りの 10');
  assert.equal(new Set(chat.calls).size, 30);
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  assert.equal(chat.calls.length, 30, '30 秒のうちは読み直さない');
  clock.advance(20);
  p.noteViewer();
  await p.tick();
  assert.equal(chat.calls.length, 50, '30 秒たてば古い順に 20');
  assert.equal(p.snapshotSync().sources.chatOptions.error, null, '読むものがない周も成功として記録する');
});

test('chatOptions の読みが全部失敗しても、タブと文書は出て、文書の stale は偽で connection は connected（R-06）', async () => {
  const { chat, p } = await chatSetup(3);
  chat.answer = () => ({ ok: false, error: 'failed', message: 'agentSession.options failed (timeout)' });
  const doc = await p.snapshot();
  assert.equal(chat.calls.length, 3);
  assert.equal(doc.stale, false);
  assert.equal(doc.connection.state, 'connected');
  assert.equal(doc.sources.tabs.stale, false);
  assert.equal(doc.sources.chatOptions.stale, true);
  assert.equal(doc.sources.chatOptions.lastSuccessAt, null);
  assert.deepEqual(doc.sources.chatOptions.error, { kind: 'failed', message: 'agentSession.options failed (timeout)' });
  assert.equal(doc.agents.filter((a) => a.kind === 'chat-tab').length, 3);
});

test('読み手が例外を投げても、chatOptions の誤りにしてタブの読みを続ける', async () => {
  const { chat, p } = await chatSetup(2);
  chat.answer = () => {
    throw new Error('boom');
  };
  const doc = await p.snapshot();
  assert.equal(doc.sources.chatOptions.error?.kind, 'failed');
  assert.equal(doc.sources.tabs.error, null);
  assert.equal(doc.stale, false);
});

test('RPC がなければ chatOptions は unavailable になり、5 分は読まない（F-01）', async () => {
  const { clock, chat, p } = await chatSetup(2);
  chat.answer = () => ({ ok: false, error: 'unavailable', message: 'agentSession.options is not available' });
  const doc = await p.snapshot();
  assert.equal(chat.calls.length, 2);
  assert.equal(doc.sources.chatOptions.error?.kind, 'unavailable');
  for (let i = 0; i < 6; i++) {
    clock.advance(30);
    p.noteViewer();
    await p.tick();
  }
  assert.equal(chat.calls.length, 2, '5 分のうちは読まない');
  assert.equal(p.snapshotSync().sources.chatOptions.error?.kind, 'unavailable');
  assert.equal(p.snapshotSync().connection.state, 'connected');
  clock.advance(130);
  p.noteViewer();
  await p.tick();
  assert.equal(chat.calls.length, 4, '5 分たてば読み直す');
});

test('接続の判定に chatOptions を入れない：fast の取得元が全部失敗したら、chatOptions に関わらず unreachable', async () => {
  const { counting, p, clock } = await chatSetup(1);
  await p.snapshot();
  const timeout = async () => ({ ok: false as const, error: { kind: 'timeout', message: 'timed out' } });
  counting.overrides.tabs = timeout;
  counting.overrides.worktreePs = timeout;
  counting.overrides.terminals = timeout;
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  assert.equal(p.snapshotSync().connection.state, 'unreachable');
});

test('読む口がなければ chatOptions は読まずに unavailable の誤りを示し、文書の stale には入れない', async () => {
  const doc = await poller(await staticReader()).snapshot();
  assert.deepEqual(doc.sources.chatOptions.error, {
    kind: 'unavailable',
    message: 'chat options reader not configured',
  });
  assert.equal(doc.stale, false);
});

// --- 頂点のベルの判定の記憶（iss-00120 T-03・T-04） ---

type Activity = OrcaPsActivity | null;
const psA = (paneKey: string, activity: Activity, parentPaneKey: string | null = null): OrcaPsAgent => ({
  paneKey,
  parentPaneKey,
  agentType: 'claude',
  state: 'idle',
  workingMode: null,
  stateStartedAt: null,
  taskTitle: null,
  activity,
});
const psW = (worktreeId: string, agents: OrcaPsAgent[]): OrcaPsWorktree => ({
  worktreeId,
  repoId: null,
  path: null,
  branch: null,
  displayName: null,
  status: null,
  isArchived: null,
  isMainWorktree: null,
  parentWorktreeId: null,
  childWorktreeIds: null,
  lastActivityAt: null,
  lastOutputAt: null,
  linkedPR: null,
  agents,
});
const unread = (sortAt: number | null = null): Activity => ({ listed: true, unread: true, sortAt });
const seen = (sortAt: number | null = null): Activity => ({ listed: true, unread: false, sortAt });
const termTab = (parentTabId: string | null, leafId: string | null): OrcaTab => ({
  ...chatTab(0),
  type: 'terminal',
  id: `${parentTabId ?? 'x'}-tab`,
  parentTabId,
  leafId,
  sessionId: null,
  agent: null,
  launchAgent: 'claude',
  status: 'ready',
});
const sessionTab = (id: string, sessionId: string): OrcaTab => ({ ...chatTab(0), id, sessionId });

class BellWorld {
  ps: SourceRead<OrcaPsWorktree[]> = { ok: true, data: [], truncated: false };
  /** ps の読みにかかる秒数（読みの間に時計を進める）。 */
  psDelaySeconds = 0;
  tabs: SourceRead<OrcaTabSnapshot[]> = { ok: true, data: [], truncated: false };
  setPs(rows: OrcaPsWorktree[], truncated = false): void {
    this.ps = { ok: true, data: rows, truncated };
  }
  setTabs(snapshots: OrcaTabSnapshot[], truncated = false): void {
    this.tabs = { ok: true, data: snapshots, truncated };
  }
}

function bellSetup() {
  const world = new BellWorld();
  const empty = async () => ({ ok: true as const, data: [], truncated: false });
  const clock = new Clock();
  const reader: StateReader = {
    repos: empty,
    worktrees: empty,
    worktreePs: async () => {
      clock.advance(world.psDelaySeconds);
      return world.ps;
    },
    terminals: empty,
    tabs: async () => world.tabs,
    runs: empty,
    tasks: empty,
    workers: empty,
    workerLaunch: async () => ({ ok: false, error: { kind: 'orca-error', message: 'none' } }),
  };
  const p = new StatePoller({ reader, capabilities: async () => report(), now: clock.now });
  const next = async () => {
    clock.advance(31);
    await p.tick();
  };
  const bells = async () => (await p.snapshotWithExtras()).extras.bells;
  const bell = async (id: string) => (await bells())?.get(id);
  return { world, clock, p, next, bells, bell };
}

const NONE = { known: false, unread: null, sortAt: null };

test('ベルは初回欠測→未読→欠落→失敗→古い読み→時刻なし未読→既読→欠測で、現在値と前値を組で持つ（T-03）', async () => {
  const { world, clock, next, bell } = bellSetup();
  const set = (a: Activity) => world.setPs([psW('wt-a', [psA('p:1', a)])]);
  set(null);
  assert.deepEqual(await bell('p:1'), NONE, '初回欠測は点も優先もなし');
  set(unread(200));
  await next();
  assert.deepEqual(await bell('p:1'), { known: true, unread: true, sortAt: 200 });
  set(null);
  await next();
  assert.deepEqual(await bell('p:1'), { known: false, unread: true, sortAt: 200 }, 'activity の欠落は前値');
  world.ps = { ok: false, error: { kind: 'timeout', message: 'slow' } };
  await next();
  assert.deepEqual(await bell('p:1'), { known: false, unread: true, sortAt: 200 }, '失敗は前値');
  set(unread(250));
  await next();
  assert.deepEqual(await bell('p:1'), { known: true, unread: true, sortAt: 250 });
  clock.advance(200);
  assert.deepEqual(await bell('p:1'), { known: false, unread: true, sortAt: 250 }, '経過で古い読みは前値');
  set(unread(null));
  await next();
  assert.deepEqual(await bell('p:1'), { known: true, unread: true, sortAt: null }, '時刻のない未読は古い時刻を捨てる');
  set(seen(500));
  await next();
  assert.deepEqual(await bell('p:1'), { known: true, unread: false, sortAt: 500 });
  set(null);
  await next();
  assert.deepEqual(await bell('p:1'), { known: false, unread: false, sortAt: 500 });
});

test('ベルは別の取得元だけが古くても現在値を返し、照会の間に一度だけ読めた判定も覚える（T-03）', async () => {
  const { world, next, bell, p } = bellSetup();
  world.setPs([psW('wt-a', [psA('p:1', unread(100))])]);
  await bell('p:1');
  world.tabs = { ok: false, error: { kind: 'timeout', message: 'slow' } };
  await next();
  await next();
  await next();
  const doc = await p.snapshotWithExtras();
  assert.equal(doc.state.sources.tabs.stale, true);
  assert.deepEqual(doc.extras.bells?.get('p:1'), { known: true, unread: true, sortAt: 100 });
  world.setPs([psW('wt-a', [psA('p:1', unread(700))])]);
  await next();
  world.setPs([psW('wt-a', [psA('p:1', null)])]);
  await next();
  assert.deepEqual(await bell('p:1'), { known: false, unread: true, sortAt: 700 });
});

test('ベルは端末・構造化 Chat・タブのないエージェントを worktree と paneKey で照合し、別の行に流用しない（T-04）', async () => {
  const { world, next, bell, bells } = bellSetup();
  const chatKey = structuredPaneKey('s1');
  world.setTabs([
    { worktreeId: 'wt-a', tabs: [termTab('t', '1'), termTab(null, null), sessionTab('c1', 's1')] },
    { worktreeId: 'wt-b', tabs: [] },
  ]);
  world.setPs([
    psW('wt-a', [psA('t:1', unread(10)), psA(chatKey, unread(20)), psA('u:1', seen(5)), psA('u:2', unread(1), 'u:1')]),
    psW('wt-b', [psA('u:3', unread(30)), psA('d:1', unread(40)), psA('d:1', unread(41))]),
  ]);
  const all = await bells();
  assert.deepEqual(all?.get('t:1'), { known: true, unread: true, sortAt: 10 });
  assert.deepEqual(all?.get('chat:c1'), { known: true, unread: true, sortAt: 20 });
  assert.deepEqual(all?.get('u:1'), { known: true, unread: false, sortAt: 5 }, '配下の未読は親に伝わらない');
  assert.deepEqual(all?.get('u:2'), { known: true, unread: true, sortAt: 1 });
  assert.deepEqual(all?.get('u:3'), { known: true, unread: true, sortAt: 30 });
  assert.deepEqual(all?.get('x-tab'), NONE, '鍵のないタブ');
  for (const [id, value] of all ?? []) if (id.startsWith('d:')) assert.deepEqual(value.known, false, '重複した鍵');

  // Chat の ps の行が消えても、同じ worktree とタブのセッションから前値を引く。
  world.setPs([psW('wt-a', [psA('t:1', unread(10))]), psW('wt-b', [psA('u:3', unread(30))])]);
  await next();
  assert.deepEqual(await bell('chat:c1'), { known: false, unread: true, sortAt: 20 });
  // セッションが変われば、前のセッションの値を使わない。
  world.setTabs([
    { worktreeId: 'wt-a', tabs: [termTab('t', '1'), sessionTab('c1', 's2')] },
    { worktreeId: 'wt-b', tabs: [] },
  ]);
  await next();
  assert.deepEqual(await bell('chat:c1'), NONE);
  // 別の worktree の同じ paneKey には引き継がない。
  world.setPs([psW('wt-b', [psA('u:3', unread(30)), psA('t:1', null)])]);
  await next();
  assert.deepEqual(await bell('t:1'), { known: false, unread: true, sortAt: 10 });
  world.setTabs([{ worktreeId: 'wt-b', tabs: [] }]);
  await next();
  assert.deepEqual(await bell('t:1'), NONE, 'wt-b の t:1 は wt-a の値を使わない');
});

test('ベルは truncated の読みで消えた鍵を捨てず、全件の ps と tabs の両方から消えた鍵だけを捨てる。再起動で空になる（T-04）', async () => {
  const { world, next, bell } = bellSetup();
  world.setPs([psW('wt-a', [psA('u:1', unread(10)), psA('u:2', unread(20))])]);
  assert.deepEqual(await bell('u:1'), { known: true, unread: true, sortAt: 10 });
  world.setPs([psW('wt-a', [psA('u:2', unread(21))])], true);
  await next();
  world.setPs([psW('wt-a', [psA('u:1', null)])]);
  await next();
  assert.deepEqual(await bell('u:1'), { known: false, unread: true, sortAt: 10 }, 'truncated では捨てない');
  world.setPs([psW('wt-a', [])]);
  world.tabs = { ok: false, error: { kind: 'timeout', message: 'slow' } };
  await next();
  world.setPs([psW('wt-a', [psA('u:1', null)])]);
  world.setTabs([]);
  await next();
  assert.deepEqual(await bell('u:1'), { known: false, unread: true, sortAt: 10 }, 'tabs が読めない周回では捨てない');
  world.setPs([psW('wt-a', [])]);
  await next();
  world.setPs([psW('wt-a', [psA('u:1', null)])]);
  await next();
  assert.deepEqual(await bell('u:1'), NONE, '完全に消えた後の再登場は前値を持たない');

  const fresh = bellSetup();
  fresh.world.setPs([psW('wt-a', [psA('u:1', null)])]);
  assert.deepEqual(await fresh.bell('u:1'), NONE, '再起動は空');
});

test('ベルは読み終えた時点で既に古い ps の読みで前値を置き換えず、その周回で記憶を捨てない（T-03・F-01）', async () => {
  const { world, next, bell } = bellSetup();
  world.setPs([psW('wt-a', [psA('u:1', unread(200))])]);
  await next();
  assert.deepEqual(await bell('u:1'), { known: true, unread: true, sortAt: 200 });
  world.psDelaySeconds = 200;
  world.setPs([psW('wt-a', [psA('u:1', seen(300))])]);
  await next();
  assert.deepEqual(await bell('u:1'), { known: false, unread: true, sortAt: 200 }, '古い読みの既読で上書きしない');
  world.setPs([psW('wt-a', [])]);
  await next();
  world.psDelaySeconds = 0;
  world.setPs([psW('wt-a', [psA('u:1', null)])]);
  await next();
  assert.deepEqual(await bell('u:1'), { known: false, unread: true, sortAt: 200 }, '古い周回では捨てない');
});

test('ベルは別の worktree に同じ id のエージェントがいれば、どちらにも割り当てない（T-04・AC4）', async () => {
  const { world, bells } = bellSetup();
  world.setTabs([
    { worktreeId: 'wt-a', tabs: [termTab('t', '1')] },
    { worktreeId: 'wt-b', tabs: [termTab('t', '1')] },
  ]);
  world.setPs([psW('wt-a', [psA('t:1', seen(5))]), psW('wt-b', [psA('t:1', unread(9))])]);
  assert.deepEqual((await bells())?.get('t:1'), NONE);
});

test('fast の周回で tabs と worktreePs は両方を読み終えてから同じ時刻で記録し、途中の既読の照合に時刻のずれを見せない（iss-00122 S-06）', async () => {
  const counting = new CountingReader(await staticReader());
  const clock = new Clock();
  const p = poller(counting, clock);
  p.noteViewer();
  await p.snapshot();
  const before = p.activitySnapshot().state.sources;
  let releasePs: () => void = () => {};
  const inner = counting.overrides.worktreePs ?? (await staticReader()).worktreePs;
  counting.overrides.worktreePs = async () => {
    await new Promise<void>((resolve) => {
      releasePs = resolve;
    });
    return inner();
  };
  let tabsDone = false;
  const innerTabs = (await staticReader()).tabs;
  counting.overrides.tabs = async () => {
    const r = await innerTabs();
    tabsDone = true;
    return r;
  };
  clock.advance(5);
  p.noteViewer();
  const ticking = p.tick();
  while (!tabsDone) await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  const mid = p.activitySnapshot().state.sources;
  assert.equal(mid.tabs.fetchedAt, before.tabs.fetchedAt, 'ps を読み終えるまで tabs を記録しない');
  assert.equal(mid.tabs.fetchedAt, mid.worktreePs.fetchedAt);
  releasePs();
  await ticking;
  const after = p.activitySnapshot().state;
  assert.equal(after.sources.tabs.fetchedAt, new Date(ms(40) + 5000).toISOString());
  assert.equal(after.sources.worktreePs.fetchedAt, after.sources.tabs.fetchedAt);
  assert.equal(after.sources.tabs.stale, false);
  assert.equal(after.connection.state, 'connected');
});

test('fast の周回で ps だけ失敗しても、tabs は新しい値、ps は前の値と誤りで、同じ時刻に記録する（iss-00122 S-06）', async () => {
  const counting = new CountingReader(await staticReader());
  const clock = new Clock();
  const p = poller(counting, clock);
  p.noteViewer();
  await p.snapshot();
  counting.overrides.worktreePs = async () => ({ ok: false, error: { kind: 'timeout', message: 'timed out' } });
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  const doc = p.activitySnapshot().state;
  const at = new Date(ms(40) + 5000).toISOString();
  assert.equal(doc.sources.tabs.fetchedAt, at);
  assert.equal(doc.sources.tabs.lastSuccessAt, at);
  assert.equal(doc.sources.worktreePs.fetchedAt, at);
  assert.equal(doc.sources.worktreePs.lastSuccessAt, new Date(ms(40)).toISOString());
  assert.equal(doc.sources.worktreePs.stale, true);
  assert.equal(doc.connection.state, 'connected');
});

test('監視用の同期読みは初回の取得を開始せず、待機中の周期を縮めない', async () => {
  const reader = new CountingReader(await staticReader());
  const clock = new Clock();
  const p = poller(reader, clock);
  assert.equal(p.cachedWithExtras().state.stale, true);
  assert.equal(reader.calls.length, 0);
  await p.tick();
  const count = reader.calls.length;
  clock.advance(10);
  p.cachedWithExtras();
  await p.tick();
  assert.equal(reader.calls.length, count);
});
