// 開いた頂点の既読（iss-00122）。子の描画の証拠（reduceEvidence）と、親の試すかの判定（decideActivity）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decideActivity, initialEvidence, reduceEvidence } from '../../web/activity-read.js';

const AGENT = 'chat:c';
const KEY = '0123456789abcdef';
const iso = (ms: number) => new Date(ms).toISOString();

function doc(over: Record<string, unknown> = {}) {
  return {
    schema: 'orca-web.transcript/v1',
    ok: true,
    agent: { id: AGENT, agentType: 'codex' },
    session: { key: KEY, short: 'abcd', source: 'agentSession' },
    messages: [{ id: 'm1', role: 'assistant', at: null, parts: [{ type: 'text', text: 'x' }] }],
    hasMore: false,
    before: null,
    readStartedAt: iso(12_000),
    readAt: iso(12_100),
    ...over,
  };
}

type Ev = Record<string, unknown>;
/** 証拠の出来事を順に通す。 */
function run(events: Ev[], start = initialEvidence()) {
  return events.reduce<ReturnType<typeof initialEvidence>>(
    (state, event) => reduceEvidence(state, event, AGENT),
    start,
  );
}
const connect = (connection: number) => ({ type: 'connect', connection });
const snapshot = (connection: number, generation: number, d = doc()) => ({
  type: 'event',
  connection,
  generation,
  event: { type: 'snapshot', document: d },
});
const rendered = (generation: number, rows = 1) => ({ type: 'rendered', generation, rows });

test('T-06：最初の snapshot を描き終えるまで rendered にならず、描いた値（agentId・鍵・時刻）を残す', () => {
  const pending = run([connect(1), snapshot(1, 1)]);
  assert.equal(pending.phase, 'pending');
  const done = reduceEvidence(pending, rendered(1), AGENT);
  assert.equal(done.phase, 'rendered');
  assert.deepEqual(done.values, { agentId: AGENT, sessionKey: KEY, readStartedAt: iso(12_000), readAt: iso(12_100) });
  // 別の世代の描画、行のない描画は証拠にならない。
  assert.equal(reduceEvidence(pending, rendered(2), AGENT).phase, 'pending');
  assert.equal(reduceEvidence(pending, rendered(1, 0), AGENT).phase, 'pending');
  // IME で描画が遅れても、後で同じ世代を描いたときに rendered になる。
  const later = run([{ type: 'event', connection: 1, generation: 1, event: { type: 'appended' } }], pending);
  assert.equal(reduceEvidence(later, rendered(1), AGENT).phase, 'rendered');
});

test('T-06：空・不正・別の会話・古いサーバー（readStartedAt なし）の最初の文書、unavailable、通信の誤り、replacement は失効', () => {
  const bad = [
    doc({ messages: [] }),
    doc({ agent: { id: 'other', agentType: 'codex' } }),
    doc({ session: { key: 'NOTHEX', short: 'x', source: 'nativeChat' } }),
    doc({ readStartedAt: undefined }),
    doc({ readAt: 5 }),
    null,
  ];
  for (const d of bad) assert.equal(run([connect(1), snapshot(1, 1, d as never)]).phase, 'expired');
  for (const type of ['unavailable', 'disconnected', 'replacement']) {
    const state = run([connect(1), snapshot(1, 1), rendered(1)]);
    const next = reduceEvidence(state, { type: 'event', connection: 1, generation: 2, event: { type } }, AGENT);
    assert.equal(next.phase, 'expired', type);
  }
  // 失効は戻らない（再接続でも再予約しない）。
  const expired = run([connect(1), { type: 'event', connection: 1, generation: 1, event: { type: 'disconnected' } }]);
  assert.equal(run([connect(2), snapshot(2, 2), rendered(2)], expired).phase, 'expired');
  // 文書の移動・破棄。
  assert.equal(run([connect(1), snapshot(1, 1), rendered(1), { type: 'leave' }]).phase, 'expired');
});

test('T-06：閉じた接続からの遅着は無視し、計画的な休止の後は同じ鍵の再開だけ続ける', () => {
  const done = run([connect(1), snapshot(1, 1), rendered(1)]);
  // 休止 → 再開。旧接続の遅着の誤りは無視する。
  const resumed = run(
    [
      { type: 'pause' },
      connect(2),
      { type: 'event', connection: 1, generation: 1, event: { type: 'disconnected' } },
      snapshot(2, 2, doc({ readStartedAt: iso(50_000), readAt: iso(50_100) })),
    ],
    done,
  );
  assert.equal(resumed.phase, 'rendered');
  assert.equal(resumed.values?.readStartedAt, iso(12_000), '前の描画済みの値を保つ');
  // 再開の snapshot が別の会話・空なら失効。
  for (const d of [
    doc({ session: { key: 'fedcba9876543210', short: 'x', source: 'agentSession' } }),
    doc({ messages: [] }),
  ])
    assert.equal(run([{ type: 'pause' }, connect(2), snapshot(2, 2, d)], done).phase, 'expired');
  // 休止の前に文書が来ていなければ、再開後の最初の文書を使う。
  const fresh = run([connect(1), { type: 'pause' }, connect(2), snapshot(2, 1), rendered(1)]);
  assert.equal(fresh.phase, 'rendered');
  // 旧接続の snapshot は使わない。
  assert.equal(run([connect(1), connect(2), snapshot(1, 1)]).phase, 'waiting');
});

const reservation = { agentId: AGENT, worktreeId: 'w', sortAt: 10_000 };
function evidence(start: number, end: number, over: Record<string, unknown> = {}) {
  return { state: 'rendered', agentId: AGENT, sessionKey: KEY, readStartedAt: iso(start), readAt: iso(end), ...over };
}
const decide = (ev: unknown, over: Record<string, unknown> = {}) =>
  decideActivity({ reservation, evidence: ev, visible: true, tried: new Map(), stopped: false, ...over });

test('T-06：sortAt + 2000 <= readStartedAt <= readAt の境界（1900/2100 破棄、2000/2000 許可、2001/2000 破棄、不正値破棄）', () => {
  assert.equal(decide(evidence(11_900, 12_100)), 'drop');
  assert.equal(decide(evidence(12_000, 12_000)), 'try');
  assert.equal(decide(evidence(12_001, 12_000)), 'drop');
  assert.equal(decide(evidence(12_000, 12_000, { readStartedAt: 'x' })), 'drop');
  assert.equal(decide(evidence(12_000, 12_000, { readAt: null })), 'drop');
});

test('T-06：描画前・読めない子・隠れている間は待ち、失効・別のエージェント・試行済み・非対応は破棄、予約なしは何もしない', () => {
  assert.equal(decide(null), 'wait');
  assert.equal(decide({ state: 'waiting' }), 'wait');
  assert.equal(decide({ state: 'pending' }), 'wait');
  assert.equal(decide({ state: 'expired' }), 'drop');
  assert.equal(decide(evidence(12_000, 12_100, { agentId: 'other' })), 'drop');
  assert.equal(decide(evidence(12_000, 12_100), { visible: false }), 'wait');
  assert.equal(decide(evidence(12_000, 12_100), { tried: new Map([[AGENT, new Set([10_000])]]) }), 'drop');
  assert.equal(decide(evidence(12_000, 12_100), { tried: new Map([[AGENT, new Set([9_000])]]) }), 'try');
  assert.equal(decide(evidence(12_000, 12_100), { stopped: true }), 'drop');
  assert.equal(decide(evidence(12_000, 12_100), { reservation: null }), 'none');
});

test('T-06：枠の画面は接続ごとに証拠を記録し、描き終えた行だけを rendered として親へ知らせる', () => {
  const code = readFileSync(new URL('../../web/embed/agent-frame.js', import.meta.url), 'utf8');
  assert.match(code, /from '\.\.\/activity-read\.js'/);
  // 描画の報告は snapshot の適用と変換の終わりだけ（前のページの読みは報告しない）。
  assert.equal([...code.matchAll(/noteDrawn\(renderChat\(/g)].length, 2);
  assert.match(code, /type: 'connect', connection/);
  assert.match(code, /type: 'pause'/);
  assert.match(code, /'pagehide'/);
  assert.match(code, /publishEvidence\(document, evidence\)/);
});
