import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SendRpc } from '../../src/orca/send-gates.ts';
import { pollerReaders, wireOrca } from '../../src/orca/wiring.ts';

test('組み立ては接続せずに送信の門を用意する', () => {
  const wired = wireOrca({ executable: '/no-orca' });
  assert.ok(wired.sendRpc instanceof SendRpc);
});

test('openFrom は押した端末を見分けられなければ、Orca に何も送らずに device_unknown を返す', async () => {
  const wired = wireOrca({ executable: '/no-orca', userDataDir: '/no-orca-user-data' });
  const outcome = await wired.openFrom({ worktree: '/p-1' }, undefined);
  assert.equal(!outcome.ok && outcome.error, 'device_unknown');
});

test('ポーラーの読み手の組み立ては、構造化 Chat の設定の読み手を渡す（iss-00114 T-03）', async () => {
  const wired = wireOrca({ executable: '/no-orca', userDataDir: '/no-orca-user-data' });
  const readers = pollerReaders(wired);
  assert.equal(typeof readers.chatOptions.read, 'function');
  // Orca に届かなければ、誤り（failed）を返し、例外にしない。
  const r = await readers.chatOptions.read('s-1');
  assert.equal(!r.ok && r.error, 'failed');
});

test('ポーラーの読み手の組み立ては Bot の一覧の読み手を渡し、届かなければ null を返す（iss-00124）', async () => {
  const wired = wireOrca({ executable: '/no-orca', userDataDir: '/no-orca-user-data' });
  const readers = pollerReaders(wired);
  assert.equal(await readers.bots(), null);
});
