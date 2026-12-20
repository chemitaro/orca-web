import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('メインが固まっても別スレッドが診断を残してプロセスを止める', () => {
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { startWatchdog, noteActivity } from './src/watchdog.ts';
    startWatchdog(20, 10);
    noteActivity('rpc');
    for (;;) {}
  `,
    ],
    { encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' },
  );
  assert.ifError(child.error);
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  assert.match(child.stderr, /event-loop-stall.*last=rpc/);
});

test('応答中は監視の期限を越えて動き、通常終了を妨げない', () => {
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { startWatchdog } from './src/watchdog.ts';
    startWatchdog(20, 15);
    setTimeout(() => console.log('ok'), 900);
  `,
    ],
    { encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' },
  );
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout.trim(), 'ok');
});
