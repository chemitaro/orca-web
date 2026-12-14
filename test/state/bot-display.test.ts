// iss-00124 S-02：新しい完全な情報からだけ Bot の帰属を渡す（T-02）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveBotAttribution } from '../../src/apex/bots.ts';
import type { CapabilityReport } from '../../src/orca/capabilities.ts';
import type { BotReader, BotTable } from '../../src/orca/read-bots.ts';
import type { OrcaPsBotFacts, OrcaPsWorktree, SourceRead } from '../../src/orca/read-state.ts';
import { StatePoller } from '../../src/state/poller.ts';
import { ms } from './fixture.ts';
import { CountingReader, report, staticReader } from './helpers.ts';

class Clock {
  t = ms(40);
  now = (): number => this.t;
  advance(seconds: number): void {
    this.t += seconds * 1000;
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

const v = <T>(value: T) => ({ kind: 'value' as const, value });
const absent = { kind: 'absent' as const };
const invalid = { kind: 'invalid' as const };

function psRow(worktreeId: string, botFacts?: OrcaPsBotFacts): OrcaPsWorktree {
  const row: OrcaPsWorktree = {
    worktreeId,
    repoId: null,
    path: null,
    branch: null,
    displayName: null,
    status: null,
    isArchived: false,
    isMainWorktree: false,
    parentWorktreeId: null,
    childWorktreeIds: [],
    lastActivityAt: null,
    lastOutputAt: null,
    linkedPR: null,
    agents: [],
  };
  if (botFacts) row.botFacts = botFacts;
  return row;
}

const home = (bot: string): OrcaPsBotFacts => ({
  bot: v(bot),
  botHome: v(true),
  workspaceKind: v('folder-workspace'),
});
const work = (bot: string, botHome: OrcaPsBotFacts['botHome'] = absent): OrcaPsBotFacts => ({
  bot: v(bot),
  botHome,
  workspaceKind: v('git'),
});

const TABLE: BotTable = new Map([
  ['Alice', { specialty: 'Docs' }],
  ['Bob', { specialty: null }],
]);

test('resolveBotAttribution は本拠と仕事を決め、壊れた・照合できない・重複・種別の不一致を無効にする', () => {
  const ps = [
    psRow('folder:a', home('Alice')),
    psRow('w-git-false', work('Alice', v(false))),
    psRow('w-git-absent', work('Bob')),
    psRow('w-plain'),
    psRow('w-none', { bot: absent, botHome: absent, workspaceKind: v('git') }),
    psRow('w-unknown-bot', work('Zed')),
    psRow('w-bad-bot', { bot: invalid, botHome: absent, workspaceKind: v('git') }),
    psRow('w-git-true', work('Alice', v(true))),
    psRow('w-folder-false', { bot: v('Alice'), botHome: v(false), workspaceKind: v('folder-workspace') }),
    psRow('w-kind-other', { bot: v('Alice'), botHome: absent, workspaceKind: v('other') }),
    psRow('w-bad-home', { bot: v('Alice'), botHome: invalid, workspaceKind: v('git') }),
    psRow('dup', work('Alice')),
    psRow('dup'),
  ];
  const out = resolveBotAttribution(ps, TABLE, true);
  assert.equal(out.tabsComplete, true);
  assert.deepEqual([...out.unattributed].sort(), ['w-none', 'w-plain']);
  assert.deepEqual(
    [...out.byWorktree],
    [
      ['folder:a', { name: 'Alice', specialty: 'Docs', home: true }],
      ['w-git-false', { name: 'Alice', specialty: 'Docs', home: false }],
      ['w-git-absent', { name: 'Bob', specialty: null, home: false }],
    ],
  );
  assert.deepEqual(
    [...out.invalid].sort(),
    ['dup', 'w-bad-bot', 'w-bad-home', 'w-folder-false', 'w-git-true', 'w-kind-other', 'w-unknown-bot'].sort(),
  );
});

/** 呼ぶたびに、手で決める約束を返す Bot の読み手。 */
class FakeBots {
  calls = 0;
  pending: { resolve: (t: BotTable | null) => void; reject: (e: unknown) => void }[] = [];
  read: BotReader = () => {
    this.calls++;
    return new Promise((resolve, reject) => this.pending.push({ resolve, reject }));
  };
  async settle(value: BotTable | null | Error): Promise<void> {
    const next = this.pending.shift();
    assert.ok(next, 'no pending bot read');
    if (value instanceof Error) next.reject(value);
    else next.resolve(value);
    await flush();
  }
}

async function setup(options: { bots?: FakeBots | null; capabilities?: () => Promise<CapabilityReport> } = {}) {
  const counting = new CountingReader(await staticReader());
  const base = await counting.worktreePs();
  counting.calls.length = 0;
  let ps: SourceRead<OrcaPsWorktree[]> = base.ok
    ? { ok: true, truncated: false, data: [...base.data, psRow('folder:a', home('Alice'))] }
    : base;
  const setPs = (next: SourceRead<OrcaPsWorktree[]>) => {
    ps = next;
  };
  counting.overrides.worktreePs = async () => ps;
  const clock = new Clock();
  const bots = options.bots === undefined ? new FakeBots() : options.bots;
  const p = new StatePoller({
    reader: counting,
    capabilities: options.capabilities ?? (async () => report()),
    now: clock.now,
    ...(bots ? { bots: bots.read } : {}),
  });
  p.noteViewer();
  return { p, clock, bots, counting, setPs, base };
}

test('初回の snapshot は Bot の読みを待たず、読み終えた後の snapshotWithExtras にだけ帰属が出る', async () => {
  const { p, bots } = await setup();
  const first = await p.snapshotWithExtras();
  assert.equal(first.extras.bots, undefined);
  assert.equal(bots?.calls, 1);
  await bots?.settle(TABLE);
  const later = await p.snapshotWithExtras();
  assert.deepEqual(later.extras.bots?.byWorktree.get('folder:a'), { name: 'Alice', specialty: 'Docs', home: true });
  // 状態の文書には Bot の値が出ない。
  assert.ok(!JSON.stringify(later.state).includes('Alice'));
  assert.ok(!JSON.stringify(later.state).includes('botFacts'));
});

test('slow の周回ごとに1回だけ読み、読みの途中では重ねて起動しない', async () => {
  const { p, clock, bots } = await setup();
  await p.snapshotWithExtras();
  assert.equal(bots?.calls, 1);
  clock.advance(61);
  p.noteViewer();
  await p.tick();
  assert.equal(bots?.calls, 1, 'in flight: no second start');
  await bots?.settle(TABLE);
  clock.advance(61);
  p.noteViewer();
  await p.tick();
  assert.equal(bots?.calls, 2);
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  assert.equal(bots?.calls, 2, 'fast cycles do not read bots');
});

test('失敗・例外は表を捨て、次の成功で戻る', async () => {
  const { p, clock, bots } = await setup();
  await p.snapshotWithExtras();
  await bots?.settle(TABLE);
  assert.ok((await p.snapshotWithExtras()).extras.bots);
  clock.advance(61);
  p.noteViewer();
  await p.tick();
  await bots?.settle(null);
  assert.equal((await p.snapshotWithExtras()).extras.bots, undefined);
  clock.advance(61);
  p.noteViewer();
  await p.tick();
  await bots?.settle(new Error('boom'));
  assert.equal((await p.snapshotWithExtras()).extras.bots, undefined);
  clock.advance(61);
  p.noteViewer();
  await p.tick();
  await bots?.settle(TABLE);
  assert.ok((await p.snapshotWithExtras()).extras.bots?.byWorktree.has('folder:a'));
});

test('成功から 120 秒未満は使い、120 秒以上たてば使わない', async () => {
  const { p, clock, bots } = await setup();
  await p.snapshotWithExtras();
  await bots?.settle(TABLE);
  clock.advance(61);
  p.noteViewer();
  await p.tick(); // 2回目の読みは返らないまま
  clock.advance(58.999);
  p.noteViewer();
  await p.tick();
  assert.ok((await p.snapshotWithExtras()).extras.bots);
  clock.advance(0.001);
  p.noteViewer();
  await p.tick();
  assert.equal((await p.snapshotWithExtras()).extras.bots, undefined);
});

test('runtime が変われば表を捨て、変わる前に始めた読みの完了も捨てる', async () => {
  let runtimeId = 'uuid-99';
  const { p, clock, bots } = await setup({ capabilities: async () => ({ ...report(), runtimeId }) });
  await p.snapshotWithExtras();
  await bots?.settle(TABLE);
  assert.ok((await p.snapshotWithExtras()).extras.bots);
  clock.advance(61);
  p.noteViewer();
  await p.tick(); // 古い runtime で2回目を開始
  runtimeId = 'uuid-100';
  clock.advance(5);
  p.noteViewer();
  await p.tick(); // fast の周回で runtime の変化を知る
  assert.equal((await p.snapshotWithExtras()).extras.bots, undefined);
  await bots?.settle(TABLE);
  assert.equal((await p.snapshotWithExtras()).extras.bots, undefined, 'stale completion discarded');
  clock.advance(61);
  p.noteViewer();
  await p.tick();
  await bots?.settle(TABLE);
  assert.ok((await p.snapshotWithExtras()).extras.bots);
});

test('readState が使えない slow の周回と stop は表を捨てる', async () => {
  let readState = true;
  const { p, clock, bots } = await setup({ capabilities: async () => report({ readState }) });
  await p.snapshotWithExtras();
  await bots?.settle(TABLE);
  readState = false;
  clock.advance(61);
  p.noteViewer();
  await p.tick();
  assert.equal(bots?.calls, 1);
  assert.equal((await p.snapshotWithExtras()).extras.bots, undefined);
  readState = true;
  clock.advance(61);
  p.noteViewer();
  await p.tick();
  await bots?.settle(TABLE);
  assert.ok((await p.snapshotWithExtras()).extras.bots);
  p.stop();
  assert.equal((await p.snapshotWithExtras()).extras.bots, undefined);
});

test('ps が truncated・activityIncomplete・古い・読めないときは帰属を渡さない', async () => {
  const { p, clock, bots, setPs, base } = await setup();
  await p.snapshotWithExtras();
  await bots?.settle(TABLE);
  assert.ok(base.ok);
  const rows = [...base.data, psRow('folder:a', home('Alice'))];
  setPs({ ok: true, truncated: true, data: rows });
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  assert.equal((await p.snapshotWithExtras()).extras.bots, undefined, 'truncated');
  setPs({ ok: true, truncated: false, activityIncomplete: true, data: rows });
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  assert.equal((await p.snapshotWithExtras()).extras.bots, undefined, 'activityIncomplete');
  setPs({ ok: false, error: { kind: 'timeout', message: 'x' } });
  clock.advance(30);
  p.noteViewer();
  await p.tick();
  assert.equal((await p.snapshotWithExtras()).extras.bots, undefined, 'stale');
  setPs({ ok: true, truncated: false, data: rows });
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  assert.ok((await p.snapshotWithExtras()).extras.bots, 'recovers');
});

test('Bot の読み手の有無と失敗は、状態の文書・既読の照合・接続の判定・世代を変えない', async () => {
  const withBots = await setup();
  const without = await setup({ bots: null });
  const a = await withBots.p.snapshotWithExtras();
  await withBots.bots?.settle(new Error('x'));
  const b = await without.p.snapshotWithExtras();
  assert.deepEqual(JSON.parse(JSON.stringify(a.state)), JSON.parse(JSON.stringify(b.state)));
  assert.equal(a.generation, b.generation);
  const sa = withBots.p.activitySnapshot();
  const sb = without.p.activitySnapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(sa)), JSON.parse(JSON.stringify(sb)));
  assert.equal(sa.state.connection.state, 'connected');
  assert.ok(!withBots.counting.calls.some((c) => c.startsWith('bot')));
});

test('tabs の読みが欠けた・読めないときは帰属に tabsComplete=false を添え、完全に戻れば真', async () => {
  const { p, clock, bots, counting } = await setup();
  const tabs = await counting.tabs();
  assert.ok(tabs.ok);
  await p.snapshotWithExtras();
  await bots?.settle(TABLE);
  assert.equal((await p.snapshotWithExtras()).extras.bots?.tabsComplete, true);
  counting.overrides.tabs = async () => ({ ok: true, truncated: false, activityIncomplete: true, data: tabs.data });
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  assert.equal((await p.snapshotWithExtras()).extras.bots?.tabsComplete, false, 'activityIncomplete');
  counting.overrides.tabs = async () => ({ ok: true, truncated: false, data: tabs.data });
  clock.advance(5);
  p.noteViewer();
  await p.tick();
  assert.equal((await p.snapshotWithExtras()).extras.bots?.tabsComplete, true, 'recovers');
});
