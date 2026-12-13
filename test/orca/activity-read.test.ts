import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActivityReadRpc } from '../../src/orca/activity-read.ts';
import { OpenRpc } from '../../src/orca/open-gates.ts';
import { ReadOnlyRpc, type RpcTransport } from '../../src/orca/rpc.ts';
import { SendRpc } from '../../src/orca/send-gates.ts';

const method = 'agentActivity.setRead';
const params = { paneKeys: ['pane'], read: true, upToTimestamp: 0 };
function fake() {
  const calls: unknown[][] = [];
  const transport: RpcTransport = {
    async call(...args) {
      calls.push(args);
      return { ok: false, kind: 'timeout', message: 'timeout' };
    },
  };
  return { calls, transport };
}
test('時刻0を含めて上限を固定し、新しい要求で一度だけ送る', async () => {
  const { calls, transport } = fake();
  await new ActivityReadRpc(transport).call(method, params);
  assert.deepEqual(calls, [[method, params, { timeoutMs: 15000 }]]);
  assert.notEqual(calls[0]?.[1], params);
  assert.notEqual((calls[0]?.[1] as typeof params | undefined)?.paneKeys, params.paneKeys);
});
test('専用の形以外は輸送せず、ほかの門は既読を通さない', async () => {
  const { calls, transport } = fake();
  const rpc = new ActivityReadRpc(transport);
  for (const name of ['agentActivity.mark', 'agentActivity.clear', 'worktree.set', 'session.tabs.listAll'])
    await assert.rejects(rpc.call(name, params));
  for (const bad of [
    null,
    {},
    { read: true, paneKeys: ['p'] },
    { ...params, read: false },
    { ...params, extra: 1 },
    ...[undefined, [], [''], [' '], ['a', 'b'], [1], 'a'].map((paneKeys) => ({ ...params, paneKeys })),
    ...[undefined, '1', -1, 1.2, NaN, Infinity, 2 ** 53].map((upToTimestamp) => ({ ...params, upToTimestamp })),
  ])
    await assert.rejects(rpc.call(method, bad));
  for (const options of [{ timeoutMs: 1 }, { envelope: { orchestrationRequestId: 'x' } }])
    await assert.rejects(Reflect.apply(rpc.call, rpc, [method, params, options]));
  for (const Gate of [ReadOnlyRpc, OpenRpc, SendRpc]) await assert.rejects(new Gate(transport).call(method, params));
  assert.deepEqual(calls, []);
});
