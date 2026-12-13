// 開いた頂点の既読（iss-00122）。子の描画の証拠（reduceEvidence）と、親の試すかの判定（decideActivity）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ACTIVITY_PATH,
  createActivityController,
  createEvidenceRecorder,
  createRestoreHold,
  decideActivity,
  ensureDraftFrame,
  initialEvidence,
  readFrameEvidence,
  reduceEvidence,
  reserveActivity,
} from '../../web/activity-read.js';
import { createDraftSender, DRAFT_TYPE, READY_TYPE } from '../../web/embed/draft-receiver.js';
import { createWriter } from '../../web/write.js';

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
  // 記録は createEvidenceRecorder の1か所（振る舞いは S-FQG-004 の試験）。
  assert.match(code, /createEvidenceRecorder\(\{ doc: document, win: window, agentId \}\)/);
  assert.equal([...code.matchAll(/publishEvidence|reduceEvidence/g)].length, 0);
});

// ---- S-05：予約と一回性（T-07〜09） ----

const item = (over: Record<string, unknown> = {}) => ({
  id: AGENT,
  worktreeId: 'w',
  bell: { known: true, unread: true, sortAt: 10_000 },
  ...over,
});
const list = (...items: unknown[]) => ({ items });

test('T-07 AC1：一覧に一意な頂点の既知の未読だけを固定し、未知・前値・既読・時刻の不正・重複・取得の誤りは固定しない', () => {
  assert.deepEqual(reserveActivity(list(item()), null, AGENT), { agentId: AGENT, worktreeId: 'w', sortAt: 10_000 });
  assert.deepEqual(reserveActivity(list(item({ bell: { known: true, unread: true, sortAt: 0 } })), null, AGENT), {
    agentId: AGENT,
    worktreeId: 'w',
    sortAt: 0,
  });
  const none: [unknown, unknown, string | null][] = [
    [list(item()), 'boom', AGENT],
    [null, null, AGENT],
    [list(item()), null, null],
    [list(item(), item()), null, AGENT],
    [list(item({ id: 'other' })), null, AGENT],
    [list(item({ worktreeId: '' })), null, AGENT],
    [list(item({ worktreeId: '  ' })), null, AGENT],
    [list(item({ bell: { known: false, unread: true, sortAt: 10_000 } })), null, AGENT],
    [list(item({ bell: { known: true, unread: false, sortAt: 10_000 } })), null, AGENT],
    [list(item({ bell: null })), null, AGENT],
    ...[null, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, '10000'].map(
      (sortAt): [unknown, unknown, string] => [
        list(item({ bell: { known: true, unread: true, sortAt } })),
        null,
        AGENT,
      ],
    ),
  ];
  for (const [doc, error, id] of none) assert.equal(reserveActivity(doc, error, id), null, JSON.stringify(doc));
});

/** 合成の親画面と iframe。枠の文書に証拠を置き、可視性を変えられる。 */
function harness(over: { doc?: unknown } = {}) {
  const sends: { body: unknown; allowed: boolean }[] = [];
  const page = {
    frame: null as null | { dataset: Record<string, string>; contentDocument: Record<string, unknown> | null },
    selectedId: AGENT as string | null,
    memberView: false,
    doc: (over.doc ?? list(item())) as unknown,
    error: null as string | null,
    visible: true,
  };
  let reply: () => Promise<{ status: number; body: unknown }> = async () => ({
    status: 200,
    body: { ok: true, result: 'submitted' },
  });
  let gate: Promise<void> = Promise.resolve();
  const controller = createActivityController({
    current: () => ({ ...page }),
    read: readFrameEvidence,
    send: async (body: unknown, beforeSend: () => boolean) => {
      await gate;
      const allowed = beforeSend();
      sends.push({ body, allowed });
      if (!allowed) return { status: 0, body: {}, aborted: true };
      return reply();
    },
  });
  function mount(id = AGENT, compose = 'on', reserve = true) {
    const childDoc: Record<string, unknown> = { visibilityState: 'visible' };
    const frame: { dataset: Record<string, string>; contentDocument: Record<string, unknown> | null } = {
      dataset: { agentId: id, compose },
      contentDocument: childDoc,
    };
    page.frame = frame;
    controller.frameChanged(frame, { reserve });
    return { frame, childDoc };
  }
  function draw(childDoc: Record<string, unknown>, start = 12_000, end = 12_100, over2: Record<string, unknown> = {}) {
    childDoc.orcaWebActivityEvidence = evidence(start, end, over2);
    controller.evaluate();
  }
  return {
    page,
    sends,
    controller,
    mount,
    draw,
    setReply: (r: typeof reply) => {
      reply = r;
    },
    hold: () => {
      let release = () => {};
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => release();
    },
  };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
const posted = (h: ReturnType<typeof harness>) => h.sends.filter((s) => s.allowed);

test('T-07 AC1・3：開いて描き終えて見えていれば1回だけ送り、本文は固定した値と描いた会話の鍵だけ', async () => {
  const h = harness();
  const { childDoc } = h.mount();
  h.controller.evaluate();
  await flush();
  assert.equal(h.sends.length, 0, '描画前は送らない');
  h.draw(childDoc);
  h.controller.evaluate();
  await flush();
  assert.deepEqual(posted(h), [
    { body: { agentId: AGENT, worktreeId: 'w', sessionKey: KEY, observedSortAt: 10_000 }, allowed: true },
  ]);
  assert.equal(ACTIVITY_PATH, '/api/activity/read');
});

test('T-07：メンバーの枠・答えるだけの枠・選んでいない・選びと違う枠・取得の誤り・時刻なしは予約しない', async () => {
  const cases: ((h: ReturnType<typeof harness>) => void)[] = [
    (h) => {
      h.page.memberView = true;
    },
    (h) => {
      h.page.selectedId = null;
    },
    (h) => {
      h.page.error = 'boom';
    },
    (h) => {
      h.page.doc = list(item({ bell: { known: true, unread: true, sortAt: null } }));
    },
  ];
  for (const setup of cases) {
    const h = harness();
    setup(h);
    const { childDoc } = h.mount();
    h.draw(childDoc);
    await flush();
    assert.equal(h.sends.length, 0);
  }
  for (const [id, compose] of [
    ['member', 'on'],
    [AGENT, 'off'],
  ]) {
    const h = harness();
    const { childDoc } = h.mount(id, compose);
    h.draw(childDoc);
    await flush();
    assert.equal(h.sends.length, 0, `${id} ${compose}`);
  }
});

test('T-07：隠れて開いたら見えたときに送り、隠れている間（30秒の休止を含む）は保つ。見出しの記憶だけなら送らない', async () => {
  const h = harness();
  h.page.visible = false;
  const { childDoc } = h.mount();
  childDoc.visibilityState = 'hidden';
  h.draw(childDoc);
  await flush();
  assert.equal(h.sends.length, 0);
  // 休止中も描画済みの値は残る（子が保つ）。見えたら試す。
  h.page.visible = true;
  h.controller.evaluate();
  await flush();
  assert.equal(h.sends.length, 0, '子がまだ隠れている');
  childDoc.visibilityState = 'visible';
  h.controller.evaluate();
  await flush();
  assert.equal(posted(h).length, 1);
  // 子の文書が読めない（別オリジン・単独・旧版）なら何もしない。
  const g = harness();
  const { frame } = g.mount();
  frame.contentDocument = null;
  g.controller.evaluate();
  await flush();
  assert.equal(g.sends.length, 0);
});

test('T-07：メンバーへ切り替えて戻ると、戻った枠で改めて固定し、試行済みでなければ1回送る', async () => {
  const h = harness();
  const first = h.mount();
  h.page.memberView = true;
  h.mount('member', 'off');
  h.draw(first.childDoc);
  await flush();
  assert.equal(h.sends.length, 0, '離れた枠の描画では送らない');
  h.page.memberView = false;
  const back = h.mount();
  h.draw(back.childDoc);
  await flush();
  assert.equal(posted(h).length, 1);
});

test('T-08 AC2・4：トークン待ちに選択解除・A→B→A・非表示・別時刻・別文書・失効なら POST しない', async () => {
  const changes: ((h: ReturnType<typeof harness>, child: ReturnType<ReturnType<typeof harness>['mount']>) => void)[] = [
    (h) => {
      h.page.selectedId = null;
      h.page.frame = null;
      h.controller.frameChanged(null);
    },
    (h) => {
      h.page.selectedId = 'b';
      h.mount('b');
      h.page.selectedId = AGENT;
      h.mount();
    },
    (h) => {
      h.page.visible = false;
    },
    (h) => {
      h.page.doc = list(item({ bell: { known: true, unread: true, sortAt: 11_000 } }));
    },
    (_h, child) => {
      child.frame.contentDocument = { visibilityState: 'visible', orcaWebActivityEvidence: evidence(12_000, 12_100) };
    },
    (_h, child) => {
      child.childDoc.orcaWebActivityEvidence = { state: 'expired' };
    },
  ];
  for (const change of changes) {
    const h = harness();
    const release = h.hold();
    const child = h.mount();
    h.draw(child.childDoc);
    change(h, child);
    release();
    await flush();
    assert.equal(posted(h).length, 0);
    assert.ok(h.sends.length <= 1);
    // 中止した組は未試行に戻さない。
    h.page.selectedId = AGENT;
    h.page.visible = true;
    h.page.doc = list(item());
    const again = h.mount();
    h.draw(again.childDoc);
    await flush();
    assert.equal(posted(h).length, 0, '同じ組は二度試さない');
  }
});

test('T-08 AC4・8：可視の重複・401・通信失敗・開き直しでも同じ組は高々1回。別時刻の開き直しは1回、非対応で以後止める', async () => {
  for (const fail of [
    async () => ({ status: 401, body: { ok: false } }),
    async () => {
      throw new Error('offline');
    },
    async () => ({ status: 502, body: { ok: false, error: 'unconfirmed' } }),
  ]) {
    const h = harness();
    h.setReply(fail);
    const { childDoc } = h.mount();
    h.draw(childDoc);
    h.controller.evaluate();
    h.controller.evaluate();
    await flush();
    const again = h.mount('b');
    h.page.selectedId = 'b';
    h.page.selectedId = AGENT;
    const back = h.mount();
    h.draw(back.childDoc);
    h.draw(again.childDoc);
    await flush();
    assert.equal(h.sends.length, 1);
  }
  const h = harness();
  const { childDoc } = h.mount();
  h.draw(childDoc);
  await flush();
  // 新しい未読（別の時刻）は、今の枠では送らない（上限を動かさない）。
  h.page.doc = list(item({ bell: { known: true, unread: true, sortAt: 20_000 } }));
  h.controller.evaluate();
  await flush();
  assert.equal(h.sends.length, 1);
  // 開き直せば別時刻として1回。
  const reopen = h.mount();
  h.draw(reopen.childDoc, 22_000, 22_100);
  await flush();
  assert.equal(posted(h).length, 2);
  // 非対応なら、以後の組は試さない。
  h.setReply(async () => ({ status: 501, body: { ok: false, error: 'unsupported' } }));
  h.page.doc = list(item({ bell: { known: true, unread: true, sortAt: 30_000 } }));
  const third = h.mount();
  h.draw(third.childDoc, 32_000, 32_100);
  await flush();
  assert.equal(posted(h).length, 3);
  h.page.doc = list(item({ bell: { known: true, unread: true, sortAt: 40_000 } }));
  const fourth = h.mount();
  h.draw(fourth.childDoc, 42_000, 42_100);
  await flush();
  assert.equal(h.sends.length, 3, '非対応の後は送らない');
});

test('T-08：一覧の更新で同じ未読を確かめられなくなれば、送る前の予約を捨て、後の一覧から補充しない', async () => {
  const h = harness();
  h.page.visible = false;
  const { childDoc } = h.mount();
  h.draw(childDoc);
  h.page.doc = list(item({ bell: { known: false, unread: true, sortAt: 10_000 } }));
  h.controller.evaluate();
  h.page.doc = list(item());
  h.page.visible = true;
  h.controller.evaluate();
  await flush();
  assert.equal(h.sends.length, 0);
  // 枠を離れれば（pagehide を含む）送る前の予約を捨てる。
  const g = harness();
  g.page.visible = false;
  const m = g.mount();
  g.draw(m.childDoc);
  g.controller.cancel();
  g.page.visible = true;
  g.controller.evaluate();
  await flush();
  assert.equal(g.sends.length, 0);
});

test('T-08：再送しない送り（sendOnce）は 401 でも1回だけで、直前の確かめが偽なら POST しない', async () => {
  const calls: { url: string; init: Record<string, unknown> }[] = [];
  let status = 401;
  const fetch = async (url: string, init: Record<string, unknown>) => {
    calls.push({ url, init });
    if (url === '/api/token')
      return { ok: true, status: 200, json: async () => ({ token: 't', expiresAt: '2099-01-01T00:00:00Z' }) };
    return { ok: status === 200, status, json: async () => ({ ok: false }) };
  };
  const writer = createWriter({ fetch, now: () => 0 });
  assert.equal((await writer.sendOnce(ACTIVITY_PATH, { a: 1 }, () => true)).status, 401);
  assert.deepEqual(
    calls.map((c) => c.url),
    ['/api/token', ACTIVITY_PATH],
  );
  const post = calls[1]?.init ?? {};
  assert.equal(post.method, 'POST');
  assert.equal(post.redirect, 'error');
  assert.equal(post.referrerPolicy, 'same-origin');
  assert.equal(post.cache, 'no-store');
  assert.equal(post.mode, 'same-origin');
  // 401 の後はトークンを取り直すが、送り直さない。確かめが偽なら POST しない。
  status = 200;
  const aborted = await writer.sendOnce(ACTIVITY_PATH, { a: 1 }, () => false);
  assert.equal(aborted.aborted, true);
  assert.deepEqual(
    calls.map((c) => c.url),
    ['/api/token', ACTIVITY_PATH, '/api/token'],
  );
});

/** 偽の時計とタイマーで復元の保留を作る。 */
function restore(target: string | null = AGENT) {
  let clock = 0;
  const timers: { fn: () => void; at: number; cancelled: boolean }[] = [];
  let timeouts = 0;
  const hold = createRestoreHold({
    target,
    now: () => clock,
    schedule: (fn: () => void, ms: number) => {
      timers.push({ fn, at: clock + ms, cancelled: false });
      return timers.length - 1;
    },
    cancel: (id: number) => {
      const timer = timers[id];
      if (timer) timer.cancelled = true;
    },
    onTimeout: () => timeouts++,
  });
  return {
    hold,
    timers,
    timeouts: () => timeouts,
    at: (ms: number) => {
      clock = ms;
    },
    /** 期限の来たタイマーを走らせる（取り消したものは呼ばれない）。 */
    fire: () => {
      for (const timer of timers) if (!timer.cancelled && timer.at <= clock) timer.fn();
    },
  };
}
const unknown = (sortAt = 10_000) => item({ bell: { known: false, unread: true, sortAt } });

test('T-11 AC1：復元は最初の一覧の読みから、対象が一意で判定の分かった最初の一覧まで待ち、14999ms の既知未読で1回だけ開いて送る', async () => {
  const r = restore();
  assert.equal(r.hold.holding(), true);
  assert.equal(r.timers.length, 0, '読みが始まるまで時計を使わない');
  r.at(100);
  r.hold.started();
  r.hold.started();
  assert.equal(r.timers.length, 1, '期限は最初の読みの開始で1回だけ決める');
  assert.equal(r.timers[0]?.at, 15_100);
  // 初回は不明（前値あり）。
  r.at(500);
  r.hold.observe(AGENT, list(unknown()));
  assert.equal(r.hold.holding(), true, '不明では待つ');
  // 別の頂点だけが既知。
  r.at(5_000);
  r.hold.observe(AGENT, list(unknown(), item({ id: 'other' })));
  assert.equal(r.hold.holding(), true, '別の頂点の判定では解かない');
  // 開始から 14999ms で対象が既知の未読。
  r.at(15_099);
  const doc = list(item({ bell: { known: true, unread: true, sortAt: 10_000 } }));
  r.hold.observe(AGENT, doc);
  assert.equal(r.hold.holding(), false);
  assert.equal(r.timers[0]?.cancelled, true, '解いたらタイマーを捨てる');
  const reserve = r.hold.frameCreated();
  assert.equal(reserve, true, 'そこで初めて作る枠は予約してよい');
  assert.equal(r.hold.frameCreated(), true, '後の枠は通常どおり');
  // その一覧で固定し、描画と可視化の後に1回だけ。
  const h = harness({ doc });
  h.page.visible = false;
  const { childDoc } = h.mount(AGENT, 'on', reserve);
  h.draw(childDoc);
  await flush();
  assert.equal(h.sends.length, 0, '隠れている間は送らない');
  h.page.visible = true;
  h.controller.evaluate();
  h.controller.evaluate();
  await flush();
  assert.deepEqual(
    posted(h).map((s) => s.body),
    [{ agentId: AGENT, worktreeId: 'w', sessionKey: KEY, observedSortAt: 10_000 }],
  );
  r.fire();
  assert.equal(r.timeouts(), 0, '解いた後のタイマーは何もしない');
});

test('T-11 AC1：最初に分かった判定が既読・時刻不正ならすぐ開き、その枠は後の未読にも送らない', async () => {
  for (const bell of [
    { known: true, unread: false, sortAt: 10_000 },
    { known: true, unread: true, sortAt: null },
  ]) {
    const r = restore();
    r.hold.started();
    r.hold.observe(AGENT, list(item({ bell })));
    assert.equal(r.hold.holding(), false, '既読でも開き、未読になるのを待たない');
    const h = harness({ doc: list(item({ bell })) });
    const { childDoc } = h.mount(AGENT, 'on', r.hold.frameCreated());
    h.page.doc = list(item());
    h.draw(childDoc);
    h.controller.evaluate();
    await flush();
    assert.equal(h.sends.length, 0, '後の一覧から補充しない');
  }
});

test('T-12 AC1：初回の失敗・欠落・重複・古い応答は待ち、回復した最初の既知の一覧で解く。読みを増やさない', () => {
  const r = restore();
  r.hold.started();
  r.hold.observe(AGENT, null);
  r.hold.observe(AGENT, list());
  r.hold.observe(AGENT, list(item(), item()));
  r.hold.observe(AGENT, list(unknown()));
  assert.equal(r.hold.holding(), true);
  assert.equal(r.timers.length, 1);
  r.hold.observe(AGENT, list(item()));
  assert.equal(r.hold.holding(), false);
  assert.equal(r.hold.frameCreated(), true);
});

test('T-12 AC1・4：15000ms ちょうど・超過・タイマーの遅れでは時間切れを優先し、枠を1回だけ開いて予約しない', async () => {
  // 一覧の採用が期限ちょうど。
  const exact = restore();
  exact.hold.started();
  exact.at(15_000);
  exact.hold.observe(AGENT, list(item()));
  assert.equal(exact.hold.holding(), false);
  assert.equal(exact.timeouts(), 0, '一覧の採用で解くとき、描くのは呼び手');
  assert.equal(exact.hold.frameCreated(), false, '時間切れの枠は予約しない');
  assert.equal(exact.hold.frameCreated(), true, '後の枠は通常どおり');
  // タイマーが先に来る。
  const timer = restore();
  timer.hold.started();
  timer.hold.observe(AGENT, list(unknown()));
  timer.at(15_000);
  timer.fire();
  assert.equal(timer.timeouts(), 1);
  assert.equal(timer.hold.holding(), false);
  timer.hold.observe(AGENT, list(item()));
  timer.fire();
  assert.equal(timer.timeouts(), 1, '時間切れは1回だけ');
  const reserve = timer.hold.frameCreated();
  assert.equal(reserve, false);
  const h = harness();
  const { childDoc } = h.mount(AGENT, 'on', reserve);
  h.draw(childDoc);
  await flush();
  assert.equal(h.sends.length, 0, '時間切れの枠は既知の未読でも送らない');
  // タイマーが遅れ、先に期限を過ぎた一覧が来る。
  const late = restore();
  late.hold.started();
  late.at(15_800);
  late.hold.observe(AGENT, list(item()));
  assert.equal(late.hold.holding(), false);
  late.fire();
  assert.equal(late.timeouts(), 0, '解いた後の遅いタイマーで作り直さない');
  assert.equal(late.hold.frameCreated(), false);
  // 再取得や可視性で期限を延ばさない。
  const again = restore();
  again.at(10);
  again.hold.started();
  again.at(9_000);
  again.hold.started();
  again.at(15_010);
  again.hold.observe(AGENT, list(unknown()));
  assert.equal(again.hold.holding(), false);
  assert.equal(again.hold.frameCreated(), false);
});

test('T-12 AC1・2：選びの解除・別の頂点・メンバーへの切替・pagehide・最初の使える一覧にない対象では保留とタイマーを捨て、後から予約しない', () => {
  // reduceSelection で選びが外れた（最初の使える一覧に対象がない）。
  const gone = restore();
  gone.hold.started();
  gone.hold.observe(null, list(item({ id: 'other' })));
  assert.equal(gone.hold.holding(), false);
  assert.equal(gone.timers[0]?.cancelled, true);
  gone.at(20_000);
  gone.fire();
  assert.equal(gone.timeouts(), 0);
  // pagehide：元の復元の保留を捨て、履歴の復帰で作った枠も元の復元によるものとして予約しない（D-01）。
  const hidden = restore();
  hidden.hold.started();
  hidden.hold.abandon();
  assert.equal(hidden.hold.holding(), false);
  assert.equal(hidden.timers[0]?.cancelled, true);
  hidden.hold.observe(AGENT, list(item()));
  assert.equal(hidden.hold.frameCreated(), false, 'pagehide の後の最初の枠は予約しない');
  assert.equal(hidden.hold.frameCreated(), true, '次の枠（利用者の選び直し）は通常の手順');
  // 保留していないときの pagehide は何も変えない。
  const plain = restore(null);
  plain.hold.abandon();
  assert.equal(plain.hold.frameCreated(), true);
  // 利用者の操作（選び直し・メンバー・下書き）。
  const user = restore();
  user.hold.started();
  user.hold.discard();
  assert.equal(user.hold.holding(), false);
  assert.equal(user.timers[0]?.cancelled, true);
  user.hold.observe(AGENT, list(item()));
  user.at(20_000);
  user.fire();
  assert.equal(user.timeouts(), 0, '遅着で枠を作り直さない');
  assert.equal(
    user.hold.frameCreated(),
    true,
    '利用者の操作の枠は通常の手順（判定が不明なら reserveActivity が固定しない）',
  );
  // 保留の前の捨て。
  const early = restore();
  early.hold.discard();
  early.hold.started();
  assert.equal(early.timers.length, 0);
  // 復元でない。
  const off = restore(null);
  assert.equal(off.hold.holding(), false);
  off.hold.started();
  assert.equal(off.timers.length, 0);
  assert.equal(off.hold.frameCreated(), true);
});

test('T-08 FQG-003：トークン待ちの間の一覧で同じ未読を確かめられなくなれば、後の一覧で戻っても POST しない', async () => {
  const changes: ((h: ReturnType<typeof harness>) => void)[] = [
    (h) => {
      h.page.doc = list(item({ bell: { known: false, unread: true, sortAt: 10_000 } }));
    },
    (h) => {
      h.page.error = '502';
    },
    (h) => {
      h.page.doc = list(item({ id: 'other' }));
    },
    (h) => {
      h.page.visible = false;
    },
  ];
  for (const change of changes) {
    const h = harness();
    const release = h.hold();
    const child = h.mount();
    h.draw(child.childDoc);
    change(h);
    h.controller.evaluate();
    // 後の一覧で同じ既知の未読に戻ってからトークンが届く。
    h.page.doc = list(item());
    h.page.error = null;
    h.page.visible = true;
    h.controller.evaluate();
    release();
    await flush();
    assert.equal(posted(h).length, 0);
    assert.ok(h.sends.length <= 1);
  }
});

test('P-FQG-001：［頂点に伝える］は、保留中でも pagehide の後でも、枠を作ってから下書きを渡し、その枠の ready で1回だけ届ける', () => {
  for (const after of ['holding', 'abandoned', 'mounted'] as const) {
    const r = restore();
    r.hold.started();
    if (after === 'abandoned') r.hold.abandon();
    const posts: unknown[] = [];
    const reserves: boolean[] = [];
    const sender = createDraftSender({
      selfOrigin: 'http://o',
      onResult: () => {},
      setTimer: () => 0,
      clearTimer: () => {},
    });
    let frame: { contentWindow: { postMessage: (m: unknown) => void } } | null = null;
    // apexes.js の renderPane → noteFrame の代わり：保留中は枠を作らず、作ったら送り手と予約に知らせる。
    const render = () => {
      if (r.hold.holding() || frame) return;
      frame = { contentWindow: { postMessage: (m: unknown) => posts.push(m) } };
      sender.frameCreated(frame);
      reserves.push(r.hold.frameCreated());
    };
    if (after === 'mounted') {
      r.hold.discard();
      render();
    }
    const before = frame;
    ensureDraftFrame(r.hold, () => frame !== null, render);
    sender.send('下書き');
    render();
    assert.ok(frame, after);
    if (after === 'mounted') assert.equal(frame, before, '今の枠は作り直さない');
    sender.handleMessage({
      origin: 'http://o',
      source: (frame as { contentWindow: unknown }).contentWindow,
      data: { type: READY_TYPE },
    });
    assert.deepEqual(posts, [{ type: DRAFT_TYPE, text: '下書き' }], after);
    // pagehide で捨てた元の復元からは予約しない。保留中の利用者の操作は通常の手順。
    if (after === 'abandoned') assert.deepEqual(reserves, [false]);
    if (after === 'holding') assert.deepEqual(reserves, [true]);
  }
});

test('S-FQG-004：子の記録は出来事から証拠を文書に置き、親の枠へ知らせ、親はその文書から読んで1回だけ送る', async () => {
  // 合成した子の文書と窓。親の iframe 要素は知らせを数える。
  let notices = 0;
  class Ev {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  }
  const childDoc: Record<string, unknown> = { visibilityState: 'visible' };
  const frame: Record<string, unknown> = {
    dataset: { agentId: AGENT, compose: 'on' },
    contentDocument: childDoc,
    ownerDocument: { defaultView: { Event: Ev } },
    dispatchEvent: (e: Ev) => {
      if (e.type === 'orca-web-activity') notices++;
      return true;
    },
  };
  const win = { frameElement: frame };
  const recorder = createEvidenceRecorder({ doc: childDoc, win, agentId: AGENT });
  const stateOf = () => (readFrameEvidence(frame)?.evidence as { state?: string } | null | undefined)?.state;
  assert.equal(stateOf(), 'waiting', '初めから置く');
  const sends: unknown[] = [];
  const page = { frame, selectedId: AGENT, memberView: false, doc: list(item()), error: null, visible: true };
  const controller = createActivityController({
    current: () => page,
    read: readFrameEvidence,
    send: async (body: unknown, beforeSend: () => boolean) => {
      if (beforeSend()) sends.push(body);
      return { status: 200, body: { ok: true, result: 'submitted' } };
    },
  });
  controller.frameChanged(frame);
  // 描く前（接続・最初の文書）は送らない。
  recorder.note(connect(1));
  recorder.note(snapshot(1, 1));
  controller.evaluate();
  await flush();
  assert.equal(sends.length, 0);
  // 描き終えた知らせで rendered を置き、親は読んで1回だけ送る。
  recorder.note({ type: 'rendered', generation: 1, rows: 1 });
  assert.equal(stateOf(), 'rendered');
  assert.ok(notices >= 3, '変化のたびに親へ知らせる');
  controller.evaluate();
  controller.evaluate();
  await flush();
  assert.deepEqual(sends, [{ agentId: AGENT, worktreeId: 'w', sessionKey: KEY, observedSortAt: 10_000 }]);
  // 失効は置き直す。
  recorder.note({ type: 'leave' });
  assert.equal(stateOf(), 'expired');
});

test('FQG-004 (a)：親は子の知らせの中で同期に読むだけで、描き終えたその場で1回送る（一覧の読み直しを待たない）', async () => {
  class Ev {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  }
  const sends: unknown[] = [];
  const childDoc: Record<string, unknown> = { visibilityState: 'visible' };
  let controller: ReturnType<typeof createActivityController> | null = null;
  // apexes.js の noteFrame と同じく、iframe 要素の知らせの中で同期に evaluate する。ほかに evaluate を呼ばない。
  const frame: Record<string, unknown> = {
    dataset: { agentId: AGENT, compose: 'on' },
    contentDocument: childDoc,
    ownerDocument: { defaultView: { Event: Ev } },
    dispatchEvent: (e: Ev) => {
      if (e.type === 'orca-web-activity') controller?.evaluate();
      return true;
    },
  };
  const page = { frame, selectedId: AGENT, memberView: false, doc: list(item()), error: null, visible: true };
  controller = createActivityController({
    current: () => page,
    read: readFrameEvidence,
    send: async (body: unknown, beforeSend: () => boolean) => {
      if (beforeSend()) sends.push(body);
      return { status: 200, body: { ok: true, result: 'submitted' } };
    },
  });
  const recorder = createEvidenceRecorder({ doc: childDoc, win: { frameElement: frame }, agentId: AGENT });
  controller.frameChanged(frame);
  recorder.note(connect(1));
  recorder.note(snapshot(1, 1));
  await flush();
  assert.equal(sends.length, 0, '描く前は送らない');
  recorder.note({ type: 'rendered', generation: 1, rows: 1 });
  await flush();
  assert.deepEqual(sends, [{ agentId: AGENT, worktreeId: 'w', sessionKey: KEY, observedSortAt: 10_000 }]);
});
