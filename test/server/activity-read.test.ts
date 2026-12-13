import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request as http } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type TestContext, test } from 'node:test';
import type { ApexListDocument } from '../../src/apex/model.ts';
import { ActivityReadRpc, createActivityRead } from '../../src/orca/activity-read.ts';
import type { ReadOnlyOrcaCli } from '../../src/orca/orca-cli.ts';
import { createStateReader } from '../../src/orca/read-state.ts';
import { sessionKey } from '../../src/orca/read-transcript.ts';
import { ReadOnlyRpc, type RpcOutcome, type RpcTransport } from '../../src/orca/rpc.ts';
import { createAppServer } from '../../src/server/app.ts';
import { TokenStore } from '../../src/server/guard.ts';
import { structuredPaneKey } from '../../src/state/normalize.ts';
import { StatePoller } from '../../src/state/poller.ts';
import { createActivityController, readFrameEvidence } from '../../web/activity-read.js';
import { buildApexesView } from '../../web/apexes-view.js';
import { createWriter } from '../../web/write.js';
import { report } from '../state/helpers.ts';

async function app(t: TestContext, chat = false, wired = true) {
  const pane = chat ? structuredPaneKey('private') : 'parent:leaf';
  const agentId = chat ? 'chat:c' : pane;
  const body = {
    agentId,
    worktreeId: 'w',
    observedSortAt: 20,
    sessionKey: sessionKey(agentId, chat ? 'agentSession' : 'nativeChat', 'codex', 'private'),
  };
  const tab = chat
    ? { id: 'c', type: 'agent-session', agent: 'codex', sessionId: 'private' }
    : {
        id: 't',
        type: 'terminal',
        parentTabId: 'parent',
        leafId: 'leaf',
        terminal: 'handle',
        agentStatus: { agentType: 'codex', providerSession: { id: 'private' } },
      };
  const agent = { paneKey: pane, activity: { listed: true, unread: true, sortAt: 20 } as unknown };
  const cli = {
    async json(args: string[]) {
      return {
        ok: true,
        result: {
          worktrees: args[1] === 'ps' ? [{ worktreeId: 'w', agents: [agent] }] : [],
          truncated: false,
          runs: [],
          repos: [],
          terminals: [],
          workers: [],
          page: { hasMore: false },
        },
      };
    },
  } as unknown as ReadOnlyOrcaCli;
  const calls: unknown[][] = [],
    logs: string[] = [];
  const control = {
    readFails: false,
    now: 100,
    reply: (): RpcOutcome => ({ ok: true, result: { applied: true }, runtimeId: null }),
  };
  const transport: RpcTransport = {
    async call<T>(method: string, params: unknown, options?: unknown) {
      calls.push([method, params, options]);
      if (control.readFails) throw new Error('private');
      if (method === 'session.tabs.listAll')
        return { ok: true, result: { snapshots: [{ worktree: 'w', tabs: [tab] }] } as T, runtimeId: null };
      return control.reply() as RpcOutcome<T>;
    },
  };
  const read = new ReadOnlyRpc(transport);
  const poller = new StatePoller({
    reader: createStateReader(cli, read),
    capabilities: async () => report(),
    now: () => control.now,
  });
  await poller.snapshot();
  calls.length = 0;
  const activityRead = createActivityRead(
    () => poller.activitySnapshot(),
    read,
    new ActivityReadRpc(transport),
    (line) => logs.push(line),
  );
  const server = createAppServer({
    runs: poller,
    ...(wired ? { activityRead } : {}),
    tokens: new TokenStore({ now: () => control.now }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  let token: string | undefined;
  function send(
    raw = JSON.stringify(body),
    headers: Record<string, string | undefined> = {},
    method = 'POST',
    path = '/api/activity/read',
  ) {
    return new Promise<{ status: number | undefined; json: unknown }>((resolve, reject) => {
      const h: Record<string, string> = { origin, 'content-type': 'application/json' };
      if (token) h['x-orca-web-token'] = token;
      for (const [k, v] of Object.entries(headers)) {
        if (v === undefined) delete h[k];
        else h[k] = v;
      }
      const req = http({ agent: false, hostname: '127.0.0.1', port, method, path, headers: h }, (res) => {
        let text = '';
        res.on('data', (chunk) => {
          text += chunk;
        });
        res.on('end', () => {
          if (res.headers['access-control-allow-origin'] !== undefined) return reject(new Error('CORS'));
          resolve({ status: res.statusCode, json: JSON.parse(text) });
        });
      });
      req.on('error', reject);
      req.end(raw);
    });
  }
  token = ((await send('{}', {}, 'POST', '/api/token')).json as { token: string }).token;
  return { send, body, calls, logs, control, agent, pane, poller, port, origin };
}
test('実トークンで両種の未読を1件だけ送り、仮名の記録だけを残す', async (t) => {
  for (const chat of [false, true]) {
    const f = await app(t, chat);
    assert.deepEqual(await f.send(), { status: 200, json: { ok: true, result: 'submitted' } });
    assert.deepEqual(f.calls, [
      ['session.tabs.listAll', null, undefined],
      ['agentActivity.setRead', { paneKeys: [f.pane], read: true, upToTimestamp: 20 }, { timeoutMs: 15000 }],
    ]);
    assert.deepEqual(
      f.logs.map((line) => JSON.parse(line)),
      [{ agentId: createHash('sha256').update(f.body.agentId).digest('hex'), sortAt: 20, result: 'submitted' }],
    );
  }
});

test('守り・形式の拒否では直読も記録もしない', async (t) => {
  const f = await app(t);
  const path = '/api/activity/read';
  for (const [status, headers, method] of [
    [401, { 'x-orca-web-token': undefined }],
    [421, { host: 'bad' }],
    [405, {}, 'PUT'],
    [405, {}, 'OPTIONS'],
    [403, { origin: 'http://other' }],
    [403, { 'sec-fetch-site': 'same-site' }],
    [415, { 'content-type': 'text/plain' }],
    [401, { 'x-orca-web-token': 'bad' }],
  ] as [number, Record<string, string | undefined>, string?][]) {
    const response = await f.send(undefined, headers, method);
    assert.equal(response.status, status);
    assert.deepEqual(Object.keys(response.json as object), ['ok', 'error']);
  }
  const invalid = { status: 400, json: { ok: false, error: 'invalid_request' } };
  for (const suffix of ['?x=1', '?']) assert.deepEqual(await f.send(undefined, {}, 'POST', path + suffix), invalid);
  for (const raw of [
    '{',
    '[]',
    'null',
    ' '.repeat(16385),
    JSON.stringify(f.body) + ' '.repeat(16384),
    ...[
      { paneKey: 'a' },
      { read: true },
      { agentId: undefined },
      { agentId: ' ' },
      { worktreeId: 1 },
      { sessionKey: 'ABCDEF0123456789' },
      { sessionKey: '0' },
      ...[null, '1', -1, 1.3, 2 ** 53].map((observedSortAt) => ({ observedSortAt })),
    ].map((bad) => JSON.stringify({ ...f.body, ...bad })),
  ])
    assert.deepEqual(await f.send(raw), invalid);
  f.control.now += 600000;
  assert.equal((await f.send()).status, 401);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.logs, []);
});

test('対象違い・確認不能と結果不明を区別し、失敗を再送せず非対応なら次回から止める', async (t) => {
  const f = await app(t);
  assert.deepEqual(await f.send(JSON.stringify({ ...f.body, worktreeId: 'else' })), {
    status: 409,
    json: { ok: false, error: 'target_changed' },
  });
  assert.deepEqual(f.calls, []);
  const failure = (kind: 'orca-error' | 'disconnected' | 'timeout', code: string): RpcOutcome => ({
    ok: false,
    kind,
    code,
    message: 'private',
  });
  for (const reply of [
    ...[false, null, {}, [], { applied: false }, { applied: 1 }].map(
      (result) => (): RpcOutcome => ({ ok: true, result, runtimeId: null }),
    ),
    () => failure('disconnected', 'method_not_found'),
    () => failure('timeout', 'timeout'),
    () => failure('orca-error', 'permission_denied'),
    () => {
      throw new Error('private');
    },
  ]) {
    f.control.reply = reply;
    assert.deepEqual(await f.send(), { status: 502, json: { ok: false, error: 'unconfirmed' } });
    assert.equal(JSON.parse(f.logs.at(-1) ?? '').result, 'unconfirmed');
  }
  f.control.reply = () => failure('orca-error', 'method_not_found');
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await f.send(), { status: 501, json: { ok: false, error: 'unsupported' } });
  assert.equal(f.logs.length, 11);
  assert.equal(f.calls.length, 22);
  assert.equal(JSON.parse(f.logs.at(-1) ?? '').result, 'unsupported');
  assert.doesNotMatch(f.logs.join(''), /private|parent|handle|permission_denied|method_not_found/);
  assert.equal((await f.send('', {}, 'GET', '/api/apexes')).status, 200);
});

test('応答では点を変えず、ps が不明なら前値、既読になって初めて点と順序を変える', async (t) => {
  const f = await app(t);
  const check = async (known: boolean, unread: boolean) => {
    const doc = (await f.send('', {}, 'GET', '/api/apexes')).json as ApexListDocument;
    const item = doc.items[0];
    assert.ok(item);
    assert.deepEqual(item.bell, { known, unread, sortAt: 20 });
    const other = { ...item, id: 'other', bell: { known: true, unread: true, sortAt: 10 } };
    const view = buildApexesView({ ...doc, items: [other, item] }, { now: f.control.now, selectedId: item.id });
    const rows = view.sections.flatMap((section) => section.rows) as {
      key: string;
      unseen: boolean;
      selected: boolean;
    }[];
    assert.deepEqual(
      rows.map((row) => row.key),
      unread ? [item.id, 'other'] : ['other', item.id],
    );
    assert.equal(rows.find((row) => row.selected)?.unseen, unread);
  };
  await check(true, true);
  assert.equal((await f.send()).status, 200);
  await check(true, true);
  f.agent.activity = null;
  f.control.now += 30000;
  await f.poller.tick();
  await check(false, true);
  assert.equal((await f.send()).status, 409);
  f.agent.activity = { listed: true, unread: false, sortAt: 20 };
  f.control.now += 30000;
  await f.poller.tick();
  await check(true, false);
  assert.equal(f.logs.length, 1);
});

test('非対応が直読中に判明したら送らず、記録の例外でも再送しない', async (t) => {
  const f = await app(t);
  const wait = Promise.withResolvers<void>();
  let reads = 0;
  const read = new ReadOnlyRpc({
    async call<T>() {
      if (++reads === 2) await wait.promise;
      return {
        ok: true,
        result: {
          snapshots: [
            {
              worktree: 'w',
              tabs: [
                {
                  type: 'terminal',
                  id: 't',
                  parentTabId: 'parent',
                  leafId: 'leaf',
                  terminal: 'handle',
                  agentStatus: { agentType: 'codex', providerSession: { id: 'private' } },
                },
              ],
            },
          ],
        } as T,
        runtimeId: null,
      };
    },
  });
  let calls = 0;
  const service = createActivityRead(
    () => f.poller.activitySnapshot(),
    read,
    {
      async call() {
        calls++;
        return { ok: false, kind: 'orca-error', code: 'method_not_found', message: 'private' };
      },
    },
    () => {
      throw new Error('log');
    },
  );
  const first = service(f.body);
  const pending = service(f.body);
  assert.equal(await first, 'unsupported');
  wait.resolve();
  assert.equal(await pending, 'unsupported');
  assert.equal(calls, 1);
});

test('未配線・直読失敗は確認不能で記録なし', async (t) => {
  for (const wired of [false, true]) {
    const f = await app(t, false, wired);
    f.control.readFails = true;
    assert.deepEqual(await f.send(), { status: 503, json: { ok: false, error: 'unavailable' } });
    assert.equal(f.calls.length, wired ? 1 : 0);
    assert.deepEqual(f.logs, []);
  }
});

/** 画面の writer が使う fetch を、同じオリジンの実 HTTP に渡す（ブラウザーが付ける Origin を添える）。 */
function pageFetch(port: number, origin: string) {
  return (url: string, init: Record<string, unknown>) =>
    new Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>((resolve, reject) => {
      const headers = { origin, ...(init.headers as Record<string, string>) };
      const req = http(
        { agent: false, hostname: '127.0.0.1', port, method: String(init.method), path: url, headers },
        (res) => {
          let text = '';
          res.on('data', (chunk) => {
            text += chunk;
          });
          res.on('end', () => {
            const status = res.statusCode ?? 0;
            resolve({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text) });
          });
        },
      );
      req.on('error', reject);
      req.end(String(init.body ?? ''));
    });
}

test('T-09 AC1〜8：合成した親画面と枠から HTTP と偽輸送まで、両種で固定した値を1回だけ送り、点は変えない', async (t) => {
  for (const chat of [false, true]) {
    const f = await app(t, chat);
    const doc = (await f.send('', {}, 'GET', '/api/apexes')).json as ApexListDocument;
    assert.equal(doc.items[0]?.id, f.body.agentId);
    const writer = createWriter({ fetch: pageFetch(f.port, f.origin) });
    const sent: Promise<unknown>[] = [];
    const page = {
      frame: null as unknown,
      selectedId: f.body.agentId,
      memberView: false,
      doc,
      error: null,
      visible: true,
    };
    const controller = createActivityController({
      current: () => ({ ...page }),
      read: readFrameEvidence,
      send: (body: unknown, beforeSend: () => boolean) => {
        const p = writer.sendOnce('/api/activity/read', body, beforeSend);
        sent.push(p);
        return p;
      },
    });
    const open = () => {
      const childDoc: Record<string, unknown> = {
        visibilityState: 'visible',
        orcaWebActivityEvidence: {
          state: 'rendered',
          agentId: f.body.agentId,
          sessionKey: f.body.sessionKey,
          readStartedAt: new Date(2_020).toISOString(),
          readAt: new Date(2_100).toISOString(),
        },
      };
      const frame = { dataset: { agentId: f.body.agentId, compose: 'on' }, contentDocument: childDoc };
      page.frame = frame;
      controller.frameChanged(frame);
      controller.evaluate();
    };
    open();
    controller.evaluate();
    await new Promise((resolve) => setImmediate(resolve));
    await Promise.all(sent);
    // 完了後に同じ組で開き直しても送らない。
    open();
    const results = await Promise.all(sent);
    assert.equal(results.length, 1);
    assert.deepEqual(results[0], { status: 200, body: { ok: true, result: 'submitted' } });
    assert.deepEqual(
      f.calls.filter((call) => call[0] === 'agentActivity.setRead'),
      [['agentActivity.setRead', { paneKeys: [f.pane], read: true, upToTimestamp: 20 }, { timeoutMs: 15000 }]],
    );
    // 応答では点を変えない（次の ps を待つ）。
    const after = (await f.send('', {}, 'GET', '/api/apexes')).json as ApexListDocument;
    assert.deepEqual(after.items[0]?.bell, { known: true, unread: true, sortAt: 20 });
  }
});

test('T-09：既読の部品は同じオリジンの静的なファイルとして配り、CORS を付けない', async (t) => {
  const f = await app(t);
  const res = await new Promise<{ status?: number | undefined; cors?: string | undefined; type?: string | undefined }>(
    (resolve, reject) => {
      const req = http({ agent: false, hostname: '127.0.0.1', port: f.port, path: '/activity-read.js' }, (r) => {
        r.resume();
        r.on('end', () =>
          resolve({
            status: r.statusCode,
            cors: r.headers['access-control-allow-origin'] as string | undefined,
            type: r.headers['content-type'],
          }),
        );
      });
      req.on('error', reject);
      req.end();
    },
  );
  assert.deepEqual(res, { status: 200, cors: undefined, type: 'text/javascript; charset=utf-8' });
});
