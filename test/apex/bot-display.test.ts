// iss-00124 S-03：頂点とチームの応答に Bot の帰属を添える（T-03）。合成の値だけを使う。
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { type BotExtras, resolveBotAttribution } from '../../src/apex/bots.ts';
import { buildApexList } from '../../src/apex/build.ts';
import type { OrchestrationExtras } from '../../src/apex/extras.ts';
import type { ApexListDocument } from '../../src/apex/model.ts';
import { BundleOwners } from '../../src/apex/owners.ts';
import type { BotTable } from '../../src/orca/read-bots.ts';
import type { OrcaPsBotFacts, OrcaPsWorktree, OrcaTab, StateReader } from '../../src/orca/read-state.ts';
import { createAppServer } from '../../src/server/app.ts';
import type { AgentState, StateDocument } from '../../src/state/model.ts';
import { StatePoller } from '../../src/state/poller.ts';
import { agent, fact, input, NOW, worktree } from '../inbox/fixture.ts';
import { ms } from '../state/fixture.ts';
import { CountingReader, report, staticReader } from '../state/helpers.ts';
import { type Orchestration, orchestration, tabbedWorker } from './fixture.ts';

const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];
const TABLE: BotTable = new Map(
  NAMES.map((name, i) => [name, { specialty: i === 4 ? null : `${name} の役割\n2行目 <b>tag</b>` }]),
);

const v = <T>(value: T) => ({ kind: 'value' as const, value });
const absent = { kind: 'absent' as const };
const invalid = { kind: 'invalid' as const };

function ps(worktreeId: string, botFacts?: OrcaPsBotFacts): OrcaPsWorktree {
  return {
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
    ...(botFacts ? { botFacts } : {}),
  };
}
const home = (bot: string): OrcaPsBotFacts => ({ bot: v(bot), botHome: v(true), workspaceKind: v('folder-workspace') });
const work = (bot: string, botHome: OrcaPsBotFacts['botHome'] = absent): OrcaPsBotFacts => ({
  bot: v(bot),
  botHome,
  workspaceKind: v('git'),
});

function bots(): BotExtras {
  return resolveBotAttribution(
    [
      ...NAMES.map((name, i) => ps(`folder:${i}`, home(name))),
      ps('wt-git', work('Alpha', v(false))),
      ps('wt-git2', work('Bravo')),
      ps('wt-plain'),
      ps('wt-a'),
      ps('wt-unknown', work('Zulu')),
      ps('wt-bad', { bot: invalid, botHome: absent, workspaceKind: v('git') }),
    ],
    TABLE,
    true,
  );
}

const chatHome = (i: number): AgentState =>
  agent(`c${i}`, {
    kind: 'chat-tab',
    worktreeId: `folder:${i}`,
    paneKey: `pane-c${i}`,
    terminal: fact(null),
    title: fact('Home'),
    state: fact('done'),
  });

function scenario(): AgentState[] {
  return [
    ...NAMES.map((_, i) => chatHome(i)),
    agent('chat-other', {
      kind: 'chat-tab',
      worktreeId: 'folder:0',
      paneKey: 'pane-o',
      terminal: fact(null),
      title: fact('別の Chat'),
    }),
    agent('work-git', { worktreeId: 'wt-git', paneKey: 'pane-g', title: fact('仕事') }),
    agent('work-git2', { worktreeId: 'wt-git2', paneKey: 'pane-g2', title: fact('仕事2') }),
    agent('plain', { worktreeId: 'wt-a', paneKey: 'pane-p', title: fact('通常') }),
    agent('unknown-bot', { worktreeId: 'wt-unknown', paneKey: 'pane-u', title: fact('不明') }),
    agent('lost', { worktreeId: 'wt-git', parentPaneKey: fact('gone') }),
  ];
}

const extrasWith = (b: BotExtras | undefined): OrchestrationExtras => {
  const o = orchestration({});
  return b ? { ...o.extras, bots: b } : o.extras;
};

function build(state: StateDocument, b: BotExtras | undefined, o?: Orchestration): ApexListDocument {
  const extras = o ? { ...o.extras, ...(b ? { bots: b } : {}) } : extrasWith(b);
  return buildApexList({ state, now: NOW, project: null, extras, owners: new BundleOwners() });
}

/** bot と botName の鍵を除いた写し。 */
function strip(doc: ApexListDocument): unknown {
  return JSON.parse(JSON.stringify(doc), (key, value) => (key === 'bot' || key === 'botName' ? undefined : value));
}

test('5 つの Bot の Home は5種類の chat の札、別の Chat も chat、git の false と省略は work、通常行と照合できない名前は鍵なし', () => {
  const state = input({ agents: scenario(), worktrees: [worktree()] }).state;
  const doc = build(state, bots());
  const byId = new Map([...doc.items, ...doc.unlinked].map((item) => [item.id, 'bot' in item ? item.bot : undefined]));
  for (const [i, name] of NAMES.entries()) {
    assert.deepEqual(byId.get(`c${i}`), { kind: 'chat', name, specialty: TABLE.get(name)?.specialty ?? null });
  }
  assert.deepEqual(byId.get('chat-other'), {
    kind: 'chat',
    name: 'Alpha',
    specialty: TABLE.get('Alpha')?.specialty ?? null,
  });
  assert.deepEqual(byId.get('work-git'), { kind: 'work', name: 'Alpha' });
  assert.deepEqual(byId.get('work-git2'), { kind: 'work', name: 'Bravo' });
  assert.deepEqual(byId.get('lost'), { kind: 'work', name: 'Alpha' });
  const plain = doc.items.find((item) => item.id === 'plain');
  assert.ok(plain && !('bot' in plain));
  const unknown = doc.items.find((item) => item.id === 'unknown-bot');
  assert.ok(unknown && !('bot' in unknown));
  // 題名・project など既存の値は変えない。
  assert.equal(doc.items.find((item) => item.id === 'c0')?.title, 'Home');
});

test('Bot の値がない・tabs が古い・切れたときは chat の札を省き、ほかの値は従来と同じ', () => {
  const state = input({ agents: scenario() }).state;
  const plain = build(state, undefined);
  const withBots = build(state, bots());
  assert.deepEqual(strip(withBots), strip(plain));
  assert.ok(!JSON.stringify(plain).includes('"bot'));
  // 実際の tabs の読みが欠けた（tabsComplete が偽）ときも chat の札を省く。
  const incomplete = build(state, { ...bots(), tabsComplete: false });
  const c0i = incomplete.items.find((item) => item.id === 'c0');
  assert.ok(c0i && !('bot' in c0i), 'tabsComplete=false');
  assert.deepEqual(incomplete.items.find((item) => item.id === 'work-git')?.bot, { kind: 'work', name: 'Alpha' });
  for (const patch of [{ stale: true }, { truncated: true }]) {
    const stale: StateDocument = { ...state, sources: { ...state.sources, tabs: { ...state.sources.tabs, ...patch } } };
    const doc = build(stale, bots());
    const c0 = doc.items.find((item) => item.id === 'c0');
    assert.ok(c0 && !('bot' in c0), JSON.stringify(patch));
    assert.deepEqual(doc.items.find((item) => item.id === 'work-git')?.bot, { kind: 'work', name: 'Alpha' });
  }
});

test('チームの節は直接の帰属を先に採り、指定のない節と閉じた Dispatch は頂点の Bot を引き継ぎ、壊れた指定では引き継がない', () => {
  const o = orchestration({
    tasks: [
      { id: 't-root', paneKey: 'pane-c0' },
      { id: 't-1', parent: 't-root' },
      { id: 't-2', parent: 't-root' },
      { id: 't-3', parent: 't-root', status: 'completed' },
      { id: 't-4', parent: 't-root' },
      { id: 't-5', parent: 't-root' },
    ],
    dispatches: [
      { id: 'd1', task: 't-1', state: 'working', worktree: 'wt-plain' },
      { id: 'd2', task: 't-2', state: 'working', worktree: 'wt-git2' },
      { id: 'd3', task: 't-3', state: 'succeeded', worktree: 'wt-gone' },
      { id: 'd4', task: 't-4', state: 'working', worktree: 'wt-bad' },
      { id: 'd5', task: 't-5', state: 'working', worktree: 'wt-missing' },
    ],
  });
  const kid = tabbedWorker('kid', 'd1', 't-1', { worktreeId: 'wt-plain', parentPaneKey: fact('pane-c0') });
  const apex = chatHome(0);
  const state = input({ agents: [apex, kid], tasks: o.tasks, workers: o.workers }).state;
  const doc = build(state, bots(), o);
  const team = doc.items.find((item) => item.id === 'c0')?.team ?? [];
  const names = Object.fromEntries(team.map((node) => [node.key, node.botName]));
  assert.deepEqual(names, {
    'agent:kid': 'Alpha',
    'dispatch:d2': 'Bravo',
    'dispatch:d3': 'Alpha',
    'dispatch:d4': undefined,
    // 稼働中で ps に行がない Dispatch は対応が不明なので引き継がない。
    'dispatch:d5': undefined,
  });
  assert.ok(!('botName' in (team.find((node) => node.key === 'dispatch:d4') ?? {})));
  // 引き継ぎは tabs・workers・tasks・runs が新しいときだけ。直接の帰属は残る。
  for (const source of ['tabs', 'workers', 'tasks', 'runs'] as const) {
    const stale: StateDocument = {
      ...state,
      sources: { ...state.sources, [source]: { ...state.sources[source], stale: true } },
    };
    const staleTeam = build(stale, bots(), o).items.find((item) => item.id === 'c0')?.team ?? [];
    const staleNames = Object.fromEntries(staleTeam.map((node) => [node.key, node.botName]));
    assert.equal(staleNames['agent:kid'], undefined, source);
    assert.equal(staleNames['dispatch:d2'], 'Bravo', source);
  }
  // 札の有無で並び・件数・状態は変わらない。
  assert.deepEqual(strip(doc), strip(build(state, undefined, o)));
});

// --- 実際の読み手からポーリングと /api/apexes まで ---

const chatTab = (id: string, sessionId: string): OrcaTab => ({
  type: 'agent-session',
  id,
  parentTabId: null,
  leafId: null,
  status: null,
  terminal: null,
  launchAgent: null,
  title: 'Home',
  customTitle: null,
  agent: 'claude',
  sessionId,
  chatState: 'idle',
  chatWorkingMode: null,
  chatStateStartedAt: null,
  agentStatus: null,
});

async function pipeline(withBots: boolean, tabsIncomplete = false) {
  const counting = new CountingReader(await staticReader());
  const basePs = await counting.worktreePs();
  const baseTabs = await counting.tabs();
  assert.ok(basePs.ok && baseTabs.ok);
  const folders = NAMES.map((_, i) => `folder:00000000-0000-4000-8000-00000000000${i}`);
  counting.overrides.worktreePs = async () => ({
    ok: true,
    truncated: false,
    data: [...basePs.data, ...folders.map((id, i) => ps(id, home(NAMES[i] as string)))],
  });
  counting.overrides.tabs = async () => ({
    ok: true,
    truncated: false,
    ...(tabsIncomplete ? { activityIncomplete: true } : {}),
    data: [...baseTabs.data, ...folders.map((id, i) => ({ worktreeId: id, tabs: [chatTab(`tab-${i}`, `s-${i}`)] }))],
  });
  const reader: StateReader = counting;
  const poller = new StatePoller({
    reader,
    capabilities: async () => report(),
    now: () => ms(40),
    ...(withBots
      ? {
          bots: async () => new Map([...TABLE].map(([name, info]) => [name, info] as const)) as BotTable,
        }
      : {}),
  });
  await poller.snapshotWithExtras();
  await new Promise((resolve) => setImmediate(resolve));
  const server = createAppServer({ runs: poller, poller });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const get = async (path: string) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { host: `127.0.0.1:${port}` } });
    return res.text();
  };
  try {
    return {
      apexes: await get('/api/apexes'),
      state: await get('/api/state'),
      summary: await get('/api/worktrees/summary'),
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('合成の ps と Bot の表をポーリングに通し、/api/apexes だけに札が出て、ほかの API に役割が出ない', async () => {
  const on = await pipeline(true);
  const off = await pipeline(false);
  const doc = JSON.parse(on.apexes) as ApexListDocument;
  const chats = [...doc.items, ...doc.unlinked].flatMap((item) =>
    'bot' in item && item.bot?.kind === 'chat' ? [item.bot.name] : [],
  );
  assert.deepEqual([...chats].sort(), [...NAMES].sort());
  for (const text of [on.state, on.summary]) {
    assert.ok(!text.includes('の役割'), 'specialty must not leak');
    assert.ok(!text.includes('"bot'), 'bot keys must not leak');
  }
  const strippedOn = strip(JSON.parse(on.apexes));
  const strippedOff = strip(JSON.parse(off.apexes));
  const drop = (d: unknown) => ({ ...(d as object), generatedAt: null });
  assert.deepEqual(drop(strippedOn), drop(strippedOff));
});

test('実際の tabs の読みが欠けたときは、ポーリングから /api/apexes まで通しても chat の札が出ない', async () => {
  const doc = JSON.parse((await pipeline(true, true)).apexes) as ApexListDocument;
  const chats = [...doc.items, ...doc.unlinked].filter((item) => 'bot' in item && item.bot?.kind === 'chat');
  assert.deepEqual(chats, []);
});
