import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatOptionsResult } from '../../src/orca/read-chat-options.ts';
import {
  CHAT_OPTIONS_INTERVAL_MS,
  CHAT_OPTIONS_UNAVAILABLE_MS,
  ChatOptionsCache,
  MAX_CHAT_OPTIONS_READS_PER_CYCLE,
} from '../../src/state/chat-options-cache.ts';

const T0 = 1_000_000;
const sec = (s: number) => T0 + s * 1000;
const okResult = (model: string | null = 'claude-opus-5-5', effort: string | null = 'medium'): ChatOptionsResult => ({
  ok: true,
  data: { current: { model, effort, fastMode: false } },
});
const failed: ChatOptionsResult = { ok: false, error: 'failed', message: 'agentSession.options failed (timeout)' };
const invalid: ChatOptionsResult = { ok: false, error: 'invalid', message: 'agentSession.options: unexpected shape' };
const unavailable: ChatOptionsResult = { ok: false, error: 'unavailable', message: 'agentSession.options missing' };
const s = (sessionId: string, chatState: string | null = 'working') => ({ sessionId, chatState });

test('定数：30 秒、1周 20、RPC がないときは 5 分', () => {
  assert.equal(CHAT_OPTIONS_INTERVAL_MS, 30_000);
  assert.equal(MAX_CHAT_OPTIONS_READS_PER_CYCLE, 20);
  assert.equal(CHAT_OPTIONS_UNAVAILABLE_MS, 300_000);
});

test('初めてのセッションはすぐ、done でないものは 30 秒たつまで読まない（T-02）', () => {
  const cache = new ChatOptionsCache();
  assert.deepEqual(cache.due([s('a')], sec(0)), ['a']);
  cache.record('a', okResult(), sec(0), 'working');
  assert.deepEqual(cache.due([s('a')], sec(0)), []);
  assert.deepEqual(cache.due([s('a')], sec(29.999)), [], '30 秒のうちに2度読まない');
  assert.deepEqual(cache.due([s('a')], sec(30)), ['a']);
});

test('done のセッションは done の間に成功1回だけ読み、done から離れたらまた 30 秒ごとに読む', () => {
  const cache = new ChatOptionsCache();
  assert.deepEqual(cache.due([s('a', 'done')], sec(0)), ['a']);
  cache.record('a', okResult(), sec(0), 'done');
  for (const t of [1, 30, 60, 600, 3600]) assert.deepEqual(cache.due([s('a', 'done')], sec(t)), [], `${t}s`);
  // working になったら、前の読みから 30 秒たっているのですぐ読む。
  assert.deepEqual(cache.due([s('a', 'working')], sec(3601)), ['a']);
  cache.record('a', okResult(), sec(3601), 'working');
  // また done になった。前の読みは working の間なので、done の1回を読む。ただし 30 秒の間隔は守る。
  assert.deepEqual(cache.due([s('a', 'done')], sec(3611)), [], 'done の直後の1回も 30 秒の間隔を守る');
  assert.deepEqual(cache.due([s('a', 'done')], sec(3631)), ['a']);
  cache.record('a', okResult(), sec(3631), 'done');
  assert.deepEqual(cache.due([s('a', 'done')], sec(3700)), []);
});

test('done の短い離れ（done → working → done）も、離れた後の done で1回読む', () => {
  const cache = new ChatOptionsCache();
  cache.due([s('a', 'done')], sec(0));
  cache.record('a', okResult(), sec(0), 'done');
  assert.deepEqual(cache.due([s('a', 'working')], sec(10)), [], '30 秒のうち');
  assert.deepEqual(cache.due([s('a', 'done')], sec(40)), ['a'], 'working を見たので done の1回をまた読む');
});

test('失敗は 30 秒後にまた読む（done も）。失敗は done の1回に数えない（F-01）', () => {
  const cache = new ChatOptionsCache();
  cache.record('a', failed, sec(0), 'done');
  cache.record('b', failed, sec(0), 'working');
  assert.deepEqual(cache.due([s('a', 'done'), s('b')], sec(10)), [], '失敗の後も 30 秒のうちは読まない');
  assert.deepEqual(cache.due([s('a', 'done'), s('b')], sec(30)), ['a', 'b']);
  cache.record('a', invalid, sec(30), 'done');
  assert.deepEqual(cache.due([s('a', 'done')], sec(60)), ['a'], '成功するまで 30 秒ごと');
  cache.record('a', okResult(), sec(60), 'done');
  assert.deepEqual(cache.due([s('a', 'done')], sec(1000)), [], '成功したら done の間はもう読まない');
});

test('1周 20 まで。初めてのものを先に、残りは前に読んだのが古い順', () => {
  const cache = new ChatOptionsCache();
  const old = Array.from({ length: 15 }, (_, i) => `old-${i}`);
  // old-14 が一番古く、old-0 が一番新しい。
  old.forEach((id, i) => {
    cache.record(id, okResult(), sec(-100 - i), 'working');
  });
  const fresh = Array.from({ length: 10 }, (_, i) => `new-${i}`);
  const due = cache.due([...old.map((id) => s(id)), ...fresh.map((id) => s(id))], sec(0));
  assert.equal(due.length, 20);
  assert.deepEqual(due.slice(0, 10), fresh);
  assert.deepEqual(
    due.slice(10),
    Array.from({ length: 10 }, (_, i) => `old-${14 - i}`),
  );
});

test('失敗しても前に読めた値（lastOk）を残し、見えるのは lastOk と欠けた理由', () => {
  const cache = new ChatOptionsCache();
  cache.retain(['a', 'b', 'c', 'd', 'e']);
  cache.record('a', okResult('claude-opus-5-5', 'medium'), sec(0), 'working');
  cache.record('a', failed, sec(30), 'working');
  cache.record('b', failed, sec(0), 'working');
  cache.record('c', invalid, sec(0), 'working');
  cache.record('d', okResult(null, null), sec(0), 'working');
  const view = cache.view(sec(31));
  assert.deepEqual(view.get('a'), {
    ok: true,
    current: { model: 'claude-opus-5-5', effort: 'medium', fastMode: false },
    missing: null,
  });
  assert.deepEqual(view.get('b'), { ok: false, current: null, missing: 'source-failed' });
  assert.deepEqual(view.get('c'), { ok: false, current: null, missing: 'invalid-value' });
  assert.deepEqual(view.get('d'), { ok: true, current: { model: null, effort: null, fastMode: false }, missing: null });
  assert.deepEqual(view.get('e'), { ok: false, current: null, missing: 'source-failed' }, 'まだ読めていない');
});

test('retain は今ないセッションを忘れ、また現れたら初めてとして読む', () => {
  const cache = new ChatOptionsCache();
  cache.record('a', okResult(), sec(0), 'working');
  cache.record('b', okResult(), sec(0), 'working');
  cache.retain(['b']);
  assert.deepEqual([...cache.view(sec(1)).keys()], ['b']);
  assert.deepEqual(cache.due([s('a'), s('b')], sec(1)), ['a']);
});

test('RPC がない（unavailable）を受けたら 5 分は読まず、その間の欠けは source-unavailable', () => {
  const cache = new ChatOptionsCache();
  cache.retain(['a', 'b']);
  cache.record('a', unavailable, sec(0), 'working');
  assert.equal(cache.unavailable(sec(1)), true);
  assert.deepEqual(cache.due([s('a'), s('b'), s('c')], sec(1)), []);
  assert.deepEqual(cache.due([s('a'), s('b'), s('c')], sec(299)), []);
  assert.deepEqual(cache.view(sec(1)).get('b'), { ok: false, current: null, missing: 'source-unavailable' });
  assert.deepEqual(cache.view(sec(1)).get('a'), { ok: false, current: null, missing: 'source-unavailable' });
  assert.equal(cache.unavailable(sec(300)), false);
  assert.deepEqual(cache.due([s('a'), s('b'), s('c')], sec(300)), ['b', 'c', 'a']);
});
