// iss-00124 S-04：板と見出し、2つの木で Bot を区別する（T-04）。合成の値だけを使う。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { renderLiveTeam, renderRow } from '../../web/apexes-dom.js';
import { buildLiveTeam } from '../../web/apexes-live-view.js';
import { renderTeamBand } from '../../web/apexes-team-dom.js';
import { buildTeamBand } from '../../web/apexes-team-view.js';
import { botView, buildApexesView, buildPane, openTargetOf } from '../../web/apexes-view.js';

const NOW = Date.parse('2026-12-14T10:00:00.000Z');

class El {
  readonly tagName: string;
  readonly children: El[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  readonly style = { setProperty() {} };
  className = '';
  title = '';
  href = '';
  rel = '';
  target = '';
  type = '';
  open = false;
  #text = '';
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  set textContent(value: string) {
    this.#text = String(value);
    this.children.length = 0;
  }
  get textContent(): string {
    return this.#text + this.children.map((c) => c.textContent).join('');
  }
  set innerHTML(_v: string) {
    throw new Error('innerHTML must not be used');
  }
  setAttribute(name: string, value: string) {
    this.attrs[name] = value;
  }
  addEventListener() {}
  append(...nodes: El[]) {
    for (const node of nodes) {
      if (!(node instanceof El)) throw new Error('append a string is not expected');
      this.children.push(node);
    }
  }
  all(): El[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
}
const doc = {
  createElement: (tag: string) => new El(tag),
  createElementNS: (_ns: string, tag: string) => new El(tag),
};

const ROLE = '資料の整理 <b>tag</b>\r\n2行目の説明';
const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];

function item(id: string, patch: Record<string, unknown> = {}) {
  return {
    id,
    kind: 'chat-tab',
    agentType: 'claude',
    model: null,
    title: 'Home',
    worktreeId: `folder:${id}`,
    worktreeName: null,
    project: null,
    issue: null,
    mark: 'done',
    status: 'done',
    group: 'done_recent',
    reasons: [],
    tags: [],
    badges: [],
    lastActivityAt: null,
    stateStartedAt: null,
    members: [],
    counts: { total: 0, working: 0, waiting: 0, done: 0 },
    team: [],
    waitingMembers: [],
    questions: [],
    bell: { known: true, unread: false, sortAt: null },
    ...patch,
  };
}

const chat = (name: string, specialty: string | null = ROLE) => ({ kind: 'chat', name, specialty });

function apexDoc(items: unknown[], unlinked: unknown[] = []) {
  return {
    schema: 'orca-web.apexes/v1',
    generatedAt: new Date(NOW).toISOString(),
    stale: false,
    connection: { state: 'connected', reason: null, checkedAt: null },
    project: null,
    counts: { needs_action: 0, working: 0, done: items.length },
    items,
    unlinked,
  };
}

const rowsOf = (view: ReturnType<typeof buildApexesView>) => view.sections.flatMap((s) => s.rows);

test('botView は名前と役割の先頭行と全文を作り、空・壊れた値は null', () => {
  assert.deepEqual(botView(chat('Alpha')), {
    kind: 'chat',
    name: 'Alpha',
    role: '資料の整理 <b>tag</b>',
    tip: `Alpha\n${ROLE}`,
  });
  assert.deepEqual(botView(chat('Alpha', '')), { kind: 'chat', name: 'Alpha', role: null, tip: 'Alpha' });
  assert.deepEqual(botView(chat('Alpha', null)), { kind: 'chat', name: 'Alpha', role: null, tip: 'Alpha' });
  assert.deepEqual(botView(chat('Alpha', '   \n本文')), {
    kind: 'chat',
    name: 'Alpha',
    role: null,
    tip: 'Alpha\n   \n本文',
  });
  assert.deepEqual(botView({ kind: 'work', name: 'Bravo' }), { kind: 'work', name: 'Bravo', role: null, tip: 'Bravo' });
  for (const bad of [undefined, null, 'x', { kind: 'chat' }, { kind: 'chat', name: ' ' }, { kind: 'other', name: 'A' }])
    assert.equal(botView(bad), null);
});

test('5 つの Home は主な名前が Bot の名前で小さい字が Home、別の Chat も同じ規則、選んだ後の見出しも同じ', () => {
  const items = [
    ...NAMES.map((name, i) => item(`c${i}`, { title: name, subtitle: 'Home', bot: chat(name) })),
    item('other', { title: 'Alpha', subtitle: '別の Chat', bot: chat('Alpha') }),
    item('untitled', { title: null, bot: chat('Bravo') }),
  ];
  const doc0 = apexDoc(items);
  const rows = rowsOf(buildApexesView(doc0, { now: NOW }));
  const names = rows.map((row) => [row.title, row.subtitle]);
  assert.deepEqual(
    names.slice(0, 5),
    NAMES.map((n) => [n, 'Home']),
  );
  assert.deepEqual(names.slice(5), [
    ['Alpha', '別の Chat'],
    ['題名なし', null],
  ]);
  for (const [i, name] of NAMES.entries()) {
    const pane = buildPane(doc0, { id: `c${i}`, checked: true }, { now: NOW, remembered: null });
    assert.deepEqual([pane.header?.title, pane.header?.subtitle], [name, 'Home']);
    // 開く先・API の題名は変えない。
    assert.deepEqual(pane.header?.open, openTargetOf(items[i]));
  }
  // 同じ名前を1行に2回出さない。役割は札に残し、全文は札の title にある。
  const els = renderRow(doc, rows[0]).all() as El[];
  assert.ok(!els.some((el) => el.className === 'bot-name'));
  assert.equal(els.find((el) => el.className === 'bot-role')?.textContent, '資料の整理 <b>tag</b>');
  assert.equal(els.find((el) => el.className === 'name-main')?.textContent, 'Alpha');
  assert.equal(els.find((el) => el.className === 'name-sub')?.textContent, 'Home');
  // orca-web が表示名を読めないときは今までの題名のままで、札の名前も残す。
  const [old] = rowsOf(buildApexesView(apexDoc([item('o', { bot: chat('Alpha') })]), { now: NOW }));
  assert.deepEqual([old?.title, old?.subtitle, old?.botNamed], ['Home', null, true]);
});

test('行の meta はプロジェクト不明の位置に「bot: 名前」と役割の先頭行を出し、title に全文、HTML 風の文字は文字のまま', () => {
  const rows = rowsOf(buildApexesView(apexDoc([item('c0', { bot: chat('Alpha') })]), { now: NOW }));
  const li = renderRow(doc, rows[0]);
  const all = li.all() as El[];
  assert.ok(!all.some((el) => el.textContent === 'プロジェクト不明'));
  const chip = all.find((el) => el.className.includes('bot-chip'));
  assert.ok(chip);
  assert.equal(chip.title, `Alpha\n${ROLE}`);
  assert.equal(all.find((el) => el.className === 'bot-name')?.textContent, 'bot: Alpha');
  assert.equal(all.find((el) => el.className === 'bot-role')?.textContent, '資料の整理 <b>tag</b>');
  assert.ok(!all.some((el) => el.tagName === 'B'));
  assert.ok(!all.some((el) => el.textContent.includes('2行目') && el.className === 'bot-role'));
});

test('空の役割は名前だけ。実在する project は残し、仕事の行は project に小札を添える', () => {
  const view = buildApexesView(
    apexDoc([
      item('empty', { bot: chat('Echo', null) }),
      item('proj', { project: { id: 'r', name: '本物の' }, bot: chat('Alpha') }),
      item('work', {
        kind: 'terminal-tab',
        title: '仕事',
        project: { id: 'r', name: '本物の' },
        bot: { kind: 'work', name: 'Bravo' },
      }),
    ]),
    { now: NOW },
  );
  const [empty, proj, work] = ['empty', 'proj', 'work'].map(
    (key) =>
      renderRow(
        doc,
        rowsOf(view).find((row) => row.key === key),
      ).all() as El[],
  );
  assert.ok(empty && proj && work);
  assert.ok(!empty.some((el) => el.className === 'bot-role'));
  assert.equal(empty.find((el) => el.className.includes('bot-chip'))?.title, 'Echo');
  assert.ok(proj.some((el) => el.className === 'project' && el.textContent === '本物の'));
  assert.ok(proj.some((el) => el.className.includes('bot-chip')));
  assert.equal(rowsOf(view).find((row) => row.key === 'work')?.title, '仕事');
  assert.ok(work.some((el) => el.className === 'project' && el.textContent === '本物の'));
  assert.equal(work.find((el) => el.className === 'bot-name')?.textContent, 'bot: Bravo');
});

test('bot のない応答は従来どおり（題名・プロジェクト不明・札なし）で、bot を除いた行は同じ', () => {
  const withBot = rowsOf(buildApexesView(apexDoc([item('c0', { bot: chat('Alpha') })]), { now: NOW }))[0];
  const without = rowsOf(buildApexesView(apexDoc([item('c0')]), { now: NOW }))[0];
  assert.equal(without?.title, 'Home');
  assert.equal(without?.bot, null);
  const all = renderRow(doc, without).all() as El[];
  assert.ok(all.some((el) => el.textContent === 'プロジェクト不明'));
  assert.ok(!all.some((el) => el.className.includes('bot-chip')));
  const { title: _a, bot: _b, ...restWith } = withBot as Record<string, unknown>;
  const { title: _c, bot: _d, ...restWithout } = without as Record<string, unknown>;
  assert.deepEqual(restWith, restWithout);
});

const teamNode = (key: string, patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  key,
  kind: 'dispatch',
  agentId: null,
  dispatchId: key,
  parentKey: null,
  depth: 1,
  title: `仕事 ${key}`,
  status: 'live',
  createdAt: '2026-12-14T09:00:00.000Z',
  completedAt: null,
  stateStartedAt: null,
  model: null,
  ...patch,
});

test('稼働の木とチームの帯の節に同じ形式の小札を出し、botName のない節には出さない', () => {
  const team = [
    teamNode('d1', { botName: 'Alpha' }),
    teamNode('d2'),
    teamNode('d3', { botName: 'Bravo', status: 'done' }),
    teamNode('d4', { botName: 'Echo', title: 'Echo', subtitle: 'Home' }),
  ];
  const live = buildLiveTeam(team, { now: NOW });
  assert.ok(live);
  const liveEls = renderLiveTeam(doc, live).all() as El[];
  const liveNames = liveEls.filter((el) => el.className === 'bot-name').map((el) => el.textContent);
  assert.deepEqual(liveNames, ['bot: Alpha']);
  const band = buildTeamBand(item('c0', { team }), NOW);
  const bandEls = (renderTeamBand(doc, band, { open: true, groups: ['done:apex'] })?.all() ?? []) as El[];
  const bandNames = bandEls.filter((el) => el.className === 'bot-name').map((el) => el.textContent);
  assert.deepEqual(bandNames, ['bot: Alpha', 'bot: Bravo']);
  const chip = bandEls.find((el) => el.className.includes('bot-chip'));
  assert.equal(chip?.title, 'Alpha');
  // 札の有無で節の選び・並び・まとめは変わらない。
  const plain = team.map(({ botName: _n, ...rest }) => rest);
  const strip = (rows: unknown) => JSON.parse(JSON.stringify(rows), (k, v) => (k === 'bot' ? undefined : v));
  assert.deepEqual(strip(buildLiveTeam(plain, { now: NOW })), strip(live));
  assert.deepEqual(strip(buildTeamBand(item('c0', { team: plain }), NOW)), strip(band));
});

test('style.css は札の役割を1行で省略し、縮められ、狭い幅で折り返せる', async () => {
  const css = await readFile(new URL('../../web/style.css', import.meta.url), 'utf8');
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf('}', at));
  };
  const chip = rule('.apexes-page .bot-chip');
  assert.match(chip, /min-width: 0/);
  assert.match(chip, /max-width:/);
  for (const selector of ['.apexes-page .bot-name', '.apexes-page .bot-role']) {
    const r = rule(selector);
    assert.match(r, /overflow: hidden/);
    assert.match(r, /text-overflow: ellipsis/);
    assert.match(r, /white-space: nowrap/);
  }
});

test('style.css は札の名前を縮めず、役割を先に縮める（名前が読める。D-04）', async () => {
  const css = await readFile(new URL('../../web/style.css', import.meta.url), 'utf8');
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf('}', at));
  };
  const name = rule('.apexes-page .bot-name');
  assert.match(name, /flex: 0 0 auto/);
  assert.match(name, /max-width: 16em/);
  assert.match(rule('.apexes-page .bot-role'), /flex: 0 1 auto/);
  // 名前だけの小札（節の行の 9em）では、名前が札の幅の中で省略される。
  const small = rule(
    '.apexes-page .team-line > .bot-chip > .bot-name,\n.apexes-page .apex-live-line > .bot-chip > .bot-name',
  );
  assert.match(small, /flex: 0 1 auto/);
  assert.match(small, /max-width: 100%/);
});
