import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ApexTeamNode } from '../../src/apex/model.ts';
import { readTeamState, renderTeamBand, revealTeamNode } from '../../web/apexes-team-dom.js';
import { buildTeamBand } from '../../web/apexes-team-view.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const NOW = Date.parse('2026-01-02T12:00:00.000Z');
const DANGER = '<script>alert(1)</script><img src=x onerror=alert(2)>';

/** 小さな偽の要素。textContent だけを文字として持ち、HTML を解く口を使うと失敗する。 */
class FakeElement {
  readonly tagName: string;
  readonly namespaceURI: string | null;
  readonly attrs: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  readonly dataset: Record<string, string> = {};
  className = '';
  title = '';
  href = '';
  rel = '';
  target = '';
  open = false;
  type = '';
  #text = '';

  constructor(tag: string, ns: string | null = null) {
    this.namespaceURI = ns;
    this.tagName = ns === SVG_NS ? tag : tag.toUpperCase();
  }

  set textContent(value: string) {
    this.#text = String(value);
    this.children.length = 0;
  }

  get textContent(): string {
    return this.#text + this.children.map((c) => c.textContent).join('');
  }

  set innerHTML(_value: string) {
    throw new Error('innerHTML must not be used');
  }

  set outerHTML(_value: string) {
    throw new Error('outerHTML must not be used');
  }

  insertAdjacentHTML(): void {
    throw new Error('insertAdjacentHTML must not be used');
  }

  setAttribute(name: string, value: string): void {
    if (this.namespaceURI !== SVG_NS && name !== 'aria-label') throw new Error('setAttribute is not expected');
    this.attrs[name] = String(value);
  }

  append(...nodes: (FakeElement | string)[]): void {
    for (const node of nodes) {
      if (typeof node === 'string') throw new Error('append a string is not expected');
      this.children.push(node);
    }
  }

  all(): FakeElement[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
}

const fakeDocument = {
  createElement: (tag: string) => new FakeElement(tag),
  createElementNS: (ns: string, tag: string) => new FakeElement(tag, ns),
};

function node(key: string, patch: Partial<ApexTeamNode> = {}): ApexTeamNode {
  const kind = key.startsWith('agent:') ? 'agent' : 'dispatch';
  return {
    key,
    kind,
    agentId: kind === 'agent' ? key.slice(6) : null,
    dispatchId: kind === 'dispatch' ? key.slice(9) : 'd-of-agent',
    parentKey: null,
    depth: 1,
    title: DANGER,
    status: 'done',
    createdAt: '2026-01-02T10:00:00.000Z',
    completedAt: null,
    stateStartedAt: kind === 'agent' ? '2026-01-02T11:00:00.000Z' : null,
    model: null,
    ...patch,
  };
}

function band() {
  const team = [
    node('agent:lead', { status: 'working' }),
    node('dispatch:ok', { parentKey: 'agent:lead', depth: 2 }),
    node('dispatch:old', {}),
  ];
  return buildTeamBand({ team }, NOW);
}

test('T-03: 帯は details で、innerHTML を使わず文字のまま描き、決めた要素だけを作る', () => {
  const root = renderTeamBand(fakeDocument, band()) as FakeElement;
  assert.equal(root.tagName, 'DETAILS');
  assert.equal(root.open, false);
  const allowed = new Set(['DETAILS', 'SUMMARY', 'DIV', 'UL', 'LI', 'SPAN', 'A', 'BUTTON']);
  for (const el of root.all()) assert.ok(allowed.has(el.tagName), `unexpected ${el.tagName}`);
  assert.equal(root.children[0]?.tagName, 'SUMMARY');
  assert.equal(root.children[0]?.textContent, 'チーム 3（作業中 1・待ち 0・完了 2・失敗 0）');
  assert.ok(root.textContent.includes(DANGER));
});

test('T-03: チームのない頂点では帯がない', () => {
  assert.equal(renderTeamBand(fakeDocument, null), null);
  assert.equal(renderTeamBand(fakeDocument, buildTeamBand({ team: [] }, NOW)), null);
});

test('T-03: エージェントの節は /embed/agent?id= を _blank・noopener noreferrer で開くリンク', () => {
  const root = renderTeamBand(fakeDocument, band()) as FakeElement;
  const links = root.all().filter((el) => el.tagName === 'A');
  assert.deepEqual(
    links.map((a) => a.href),
    ['/embed/agent?id=lead'],
  );
  for (const a of links) {
    assert.equal(a.target, '_blank');
    assert.equal(a.rel, 'noopener noreferrer');
  }
});

test('T-03: 履歴の帯は Dispatch ごとに1つの四角のボタンで、押す先の節の鍵を持つ', () => {
  const root = renderTeamBand(fakeDocument, band()) as FakeElement;
  const cells = root.all().filter((el) => el.dataset.teamTarget !== undefined);
  assert.deepEqual(
    cells.map((cell) => [cell.tagName, cell.dataset.teamTarget]),
    [
      ['BUTTON', 'agent:lead'],
      ['BUTTON', 'dispatch:ok'],
      ['BUTTON', 'dispatch:old'],
    ],
  );
  assert.ok(cells[0]?.className.includes('team-cell--working'));
  assert.equal(cells[0]?.attrs['aria-label'], `${DANGER}（作業中）`);
});

test('T-03: 開いた帯とまとめは描き直しても開いたまま。履歴から押すと、まとめを開いてその節を返す', () => {
  const first = renderTeamBand(fakeDocument, band()) as FakeElement;
  assert.deepEqual(readTeamState(first), { open: false, groups: [] });
  const target = revealTeamNode(first, 'dispatch:ok') as FakeElement;
  assert.equal(target.dataset.teamKey, 'dispatch:ok');
  assert.equal(first.open, true);
  const state = readTeamState(first);
  assert.deepEqual(state, { open: true, groups: ['done:agent:lead'] });
  const second = renderTeamBand(fakeDocument, band(), state) as FakeElement;
  assert.equal(second.open, true);
  const groups = second.all().filter((el) => el.dataset.teamGroup !== undefined);
  assert.deepEqual(
    groups.map((g) => [g.dataset.teamGroup, g.open]),
    [
      ['done:agent:lead', true],
      ['done:apex', false],
    ],
  );
  assert.equal(revealTeamNode(second, 'dispatch:none'), null);
});

test('iss-00097 T-04：節の印は状態の言葉の横に textContent の札で描き、対応が必要は urgent、控えめは quiet の class', () => {
  const team = [node('dispatch:q', {}), node('dispatch:w', { status: 'working' })];
  const root = renderTeamBand(
    fakeDocument,
    buildTeamBand(
      {
        team,
        questions: [
          { dispatchId: 'q', taskTitle: DANGER, kind: 'ask', working: false },
          { dispatchId: 'w', taskTitle: null, kind: 'ask', working: true },
        ],
        waitingMembers: [],
      },
      NOW,
    ),
  ) as FakeElement;
  const allowed = new Set(['DETAILS', 'SUMMARY', 'DIV', 'UL', 'LI', 'SPAN', 'A', 'BUTTON']);
  for (const el of root.all()) assert.ok(allowed.has(el.tagName), `unexpected ${el.tagName}`);
  const q = root.all().find((el) => el.dataset.teamKey === 'dispatch:q');
  assert.ok(q);
  // 2行の節（iss-00114）：1行目に状態・印・札・経過、2行目に題名。
  assert.deepEqual(
    q.children.map((el) => el.className),
    ['team-line', 'team-title'],
  );
  const qLine = q.children[0] as FakeElement;
  assert.deepEqual(
    qLine.children.map((el) => el.className),
    [
      'team-mark team-mark--done',
      'member-attention member-attention--urgent',
      'model-chip model-chip--unknown',
      'team-elapsed',
    ],
  );
  assert.equal(qLine.children[1]?.textContent, '対応が必要：質問');
  const w = root.all().find((el) => el.dataset.teamKey === 'dispatch:w');
  const wLine = w?.children[0] as FakeElement;
  assert.equal(wLine.children[1]?.className, 'member-attention member-attention--quiet');
  assert.equal(wLine.children[1]?.textContent, '質問あり（作業は継続中）');
});

test('iss-00114 T-08：チームの帯の節は2行（札のある行と題名の行）で、札は Orca の値のまま', () => {
  const model = { model: 'claude-opus-5-5', effort: 'medium', fast: false, basis: 'current' as const };
  const root = renderTeamBand(
    fakeDocument,
    buildTeamBand({ team: [node('agent:a', { status: 'working', model })], questions: [], waitingMembers: [] }, NOW),
  ) as FakeElement;
  const a = root.all().find((el) => el.dataset.teamKey === 'agent:a');
  assert.ok(a);
  const [line, title] = a.children as FakeElement[];
  assert.equal(line?.className, 'team-line');
  assert.equal(title?.className, 'team-title');
  assert.equal(title?.textContent, DANGER);
  const chip = line?.children.find((el) => el.className.startsWith('model-chip'));
  assert.equal(chip?.textContent, 'claude-opus-5-5 · medium');
  assert.equal(chip?.className, 'model-chip model-chip--normal');
});
