import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CHAT_OPTIONS_TIMEOUT_MS,
  createChatOptionsReader,
  parseChatOptions,
} from '../../src/orca/read-chat-options.ts';
import { ReadOnlyRpc, type RpcCallOptions, type RpcOutcome, type RpcTransport } from '../../src/orca/rpc.ts';

// 実機の応答のキーの形（2026-12-01 の調べ）。本文の値は仮のもの。
const claude = {
  current: {
    model: 'claude-opus-5-5',
    effort: 'medium',
    fastMode: false,
    confirmed: ['model'],
    defaulted: [],
    acceptedInputSources: ['saved'],
    permissionMode: 'default',
  },
  models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: [{ value: 'medium', label: 'Medium' }] }],
  listedModelIds: ['claude-opus-5-5'],
  fastModeSupport: true,
  reportedThreadGoal: 'PRIVATE-GOAL',
  compactInstructions: 'PRIVATE-COMPACT',
  conversationCommands: [{ name: 'PRIVATE-COMMAND' }],
  contextUsage: { used: { model: 'x' } },
  sessionNeverStarted: false,
};
const antigravity = {
  current: { model: 'gemini-4-neon', effort: 'medium' },
  models: [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: [] }],
};
const codex = { current: { model: 'gpt-6.2-sol', effort: 'xhigh', fastMode: true, serviceTier: 'flex' } };

test('parseChatOptions は claude・antigravity・codex の current から model・effort・fastMode を値のまま拾う（T-01）', () => {
  assert.deepEqual(parseChatOptions(claude), {
    current: { model: 'claude-opus-5-5', effort: 'medium', fastMode: false },
  });
  assert.deepEqual(parseChatOptions(antigravity), {
    current: { model: 'gemini-4-neon', effort: 'medium', fastMode: null },
  });
  assert.deepEqual(parseChatOptions(codex), { current: { model: 'gpt-6.2-sol', effort: 'xhigh', fastMode: true } });
});

test('知らない値も文字のまま通し、空の model を null に、真偽でない fastMode を null にする', () => {
  assert.deepEqual(parseChatOptions({ current: { model: 'gpt-9-x', effort: 'ultra', fastMode: 'yes' } }), {
    current: { model: 'gpt-9-x', effort: 'ultra', fastMode: null },
  });
  assert.deepEqual(parseChatOptions({ current: { model: '', effort: 3, fastMode: true } }), {
    current: { model: null, effort: null, fastMode: true },
  });
});

test('ほかの項目（models・reportedThreadGoal など）を持たない', () => {
  const parsed = parseChatOptions(claude);
  const text = JSON.stringify(parsed);
  for (const secret of ['PRIVATE-GOAL', 'PRIVATE-COMPACT', 'PRIVATE-COMMAND', 'Opus 5.5', 'saved', 'confirmed']) {
    assert.ok(!text.includes(secret), secret);
  }
  assert.deepEqual(Object.keys(parsed ?? {}), ['current']);
});

test('current のない形・物でない形は invalid（null）', () => {
  for (const shape of [null, 'x', [], {}, { current: null }, { current: 'claude' }, { current: [] }]) {
    assert.equal(parseChatOptions(shape), null, JSON.stringify(shape));
  }
});

class FakeRpc implements RpcTransport {
  readonly calls: { method: string; params: unknown; options: RpcCallOptions | undefined }[] = [];
  readonly answer: (method: string) => RpcOutcome;
  constructor(answer: (method: string) => RpcOutcome) {
    this.answer = answer;
  }
  async call<T>(method: string, params: unknown, options?: RpcCallOptions): Promise<RpcOutcome<T>> {
    this.calls.push({ method, params, options });
    return this.answer(method) as RpcOutcome<T>;
  }
}

test('read は agentSession.options に { sessionId } だけを 2 秒の時間切れで読む口（ReadOnlyRpc）で送る', async () => {
  const fake = new FakeRpc(() => ({ ok: true, result: claude, runtimeId: 'rt' }));
  const reader = createChatOptionsReader({ rpc: new ReadOnlyRpc(fake) });
  const r = await reader.read('session-1');
  assert.deepEqual(r, { ok: true, data: { current: { model: 'claude-opus-5-5', effort: 'medium', fastMode: false } } });
  assert.equal(CHAT_OPTIONS_TIMEOUT_MS, 2_000);
  assert.deepEqual(fake.calls, [
    { method: 'agentSession.options', params: { sessionId: 'session-1' }, options: { timeoutMs: 2_000 } },
  ]);
});

test('method not found は unavailable、ほかの誤りは failed、形の誤りは invalid、例外は failed（F-01）', async () => {
  const cases: [RpcOutcome | Error, string][] = [
    [{ ok: false, kind: 'orca-error', code: 'method_not_found', message: 'no such method' }, 'unavailable'],
    [{ ok: false, kind: 'timeout', message: 'agentSession.options: no response within 2000ms' }, 'failed'],
    [{ ok: false, kind: 'orca-error', code: 'not_found', message: 'session secret-session not found' }, 'failed'],
    [{ ok: true, result: { models: [] }, runtimeId: null }, 'invalid'],
    [new Error('boom'), 'failed'],
  ];
  for (const [answer, error] of cases) {
    const reader = createChatOptionsReader({
      rpc: {
        call: async () => {
          if (answer instanceof Error) throw answer;
          return answer as RpcOutcome<never>;
        },
      },
    });
    const r = await reader.read('secret-session');
    assert.equal(r.ok, false);
    if (r.ok) continue;
    assert.equal(r.error, error);
    // 誤りの文に Orca の本文（セッションの識別子を含みうる）を入れない。
    assert.ok(!r.message.includes('secret-session'), r.message);
  }
});
