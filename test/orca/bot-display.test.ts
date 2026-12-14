// iss-00124 S-01：Bot の一覧と ps の Bot の項目を、必要な値だけに絞って読む（T-01）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CliResult, CliRunner } from '../../src/orca/cli.ts';
import { OpenOrcaCli } from '../../src/orca/open-gates.ts';
import { OrcaCli, ReadOnlyOrcaCli } from '../../src/orca/orca-cli.ts';
import { createBotReader, parseBotList } from '../../src/orca/read-bots.ts';
import { createStateReader } from '../../src/orca/read-state.ts';
import type { CliRecording } from '../../src/orca/replay/recording.ts';
import { assertRecordingSafe, sanitizeRecording } from '../../src/orca/replay/sanitize.ts';
import type { RpcTransport } from '../../src/orca/rpc.ts';

function runner(stdout: string, seen: string[][] = [], extra: Partial<CliResult> = {}): CliRunner {
  return {
    async run(argv) {
      seen.push([...argv]);
      return { exitCode: 0, stdout, stderr: '', durationMs: 1, timedOut: false, ...extra };
    },
  };
}

const envelope = (result: unknown): string => JSON.stringify({ ok: true, result });

const BOTS = [
  { id: 'b1', name: 'Alice', agent: 'claude', paused: false, linked: [], specialty: 'Docs\nsecond line', chats: {} },
  { id: 'b2', name: 'Bob', agent: 'codex', paused: false, linked: [], specialty: '', chats: { home: true } },
  { id: 'b3', name: 'Carol', agent: 'codex', paused: true, linked: [] },
];

test('ReadOnlyOrcaCli は bot list を正確な2語だけ通し、ほかの bot の操作と余分な引数を起動せずに拒む', async () => {
  const seen: string[][] = [];
  const cli = new ReadOnlyOrcaCli(new OrcaCli(runner(envelope({ bots: [], unreachable: [] }), seen)));
  await cli.json(['bot', 'list']);
  assert.deepEqual(seen, [['bot', 'list', '--json']]);
  for (const args of [
    ['bot'],
    ['bot', 'chats'],
    ['bot', 'work', 'list'],
    ['bot', 'list', '--all'],
    ['bot', 'list', 'x'],
    ['bot', 'list', '--environment', 'e'],
    ['bot', 'list', '--pairing-code=x'],
    ['bot', 'create'],
    ['bot', 'send'],
  ]) {
    await assert.rejects(cli.json(args));
    await assert.rejects(cli.document(args));
  }
  assert.equal(seen.length, 1);
});

test('開く口の門は bot list を通さない', async () => {
  const seen: string[][] = [];
  const open = new OpenOrcaCli(new OrcaCli(runner(envelope({}), seen)));
  await assert.rejects(open.json(['bot', 'list']));
  assert.equal(seen.length, 0);
});

test('parseBotList は名前と空でない役割だけを拾い、ほかの鍵を持たない', () => {
  const table = parseBotList({ bots: BOTS, unreachable: [] });
  assert.ok(table);
  assert.deepEqual(
    [...table.entries()],
    [
      ['Alice', { specialty: 'Docs\nsecond line' }],
      ['Bob', { specialty: null }],
      ['Carol', { specialty: null }],
    ],
  );
});

test('parseBotList は同名の全候補を無効にし、大小文字を区別する', () => {
  const table = parseBotList({
    bots: [
      { name: 'Alice', specialty: 'a' },
      { name: 'Alice', specialty: 'b' },
      { name: 'alice', specialty: 'c' },
    ],
    unreachable: [],
  });
  assert.deepEqual([...(table ?? new Map()).entries()], [['alice', { specialty: 'c' }]]);
});

test('parseBotList は壊れた一覧・壊れた名・unreachable・truncated で全体を null にする', () => {
  const bad: unknown[] = [
    null,
    [],
    { bots: BOTS },
    { bots: BOTS, unreachable: ['x'] },
    { bots: BOTS, unreachable: null },
    { bots: BOTS, unreachable: [], truncated: true },
    { bots: 'x', unreachable: [] },
    { bots: [...BOTS, 'x'], unreachable: [] },
    { bots: [...BOTS, { name: '  ' }], unreachable: [] },
    { bots: [...BOTS, { name: ' Dan' }], unreachable: [] },
    { bots: [...BOTS, { name: 3 }], unreachable: [] },
    { bots: [...BOTS, {}], unreachable: [] },
  ];
  for (const v of bad) assert.equal(parseBotList(v), null, JSON.stringify(v));
  assert.deepEqual(parseBotList({ bots: [], unreachable: [] }), new Map());
  assert.ok(parseBotList({ bots: BOTS, unreachable: [], truncated: false }));
});

test('createBotReader は bot list だけを呼び、失敗・未対応・例外を null にし、stderr や原文を出さない', async () => {
  const seen: string[][] = [];
  const ok = createBotReader(new ReadOnlyOrcaCli(new OrcaCli(runner(envelope({ bots: BOTS, unreachable: [] }), seen))));
  assert.equal((await ok())?.size, 3);
  assert.deepEqual(seen, [['bot', 'list', '--json']]);

  const unsupported = createBotReader(
    new ReadOnlyOrcaCli(
      new OrcaCli(
        runner(JSON.stringify({ ok: false, error: { code: 'unknown_command', message: 'secret text' } }), [], {
          exitCode: 1,
          stderr: 'secret stderr',
        }),
      ),
    ),
  );
  assert.equal(await unsupported(), null);
  const broken = createBotReader(new ReadOnlyOrcaCli(new OrcaCli(runner('not json'))));
  assert.equal(await broken(), null);
  const throwing = createBotReader(
    new ReadOnlyOrcaCli(
      new OrcaCli({
        async run() {
          throw new Error('boom');
        },
      }),
    ),
  );
  assert.equal(await throwing(), null);
});

const noRpc: RpcTransport = {
  async call() {
    return { ok: false, kind: 'unavailable', message: 'no rpc' } as never;
  },
};

test('worktree ps の bot・botHome・workspaceKind を、値・省略・型の誤りで分けて拾う', async () => {
  const rows = [
    { worktreeId: 'w1', workspaceKind: 'folder-workspace', bot: 'Alice', botHome: true, path: '/x' },
    { worktreeId: 'w2', workspaceKind: 'git', bot: 'Alice' },
    { worktreeId: 'w3', workspaceKind: 'git' },
    { worktreeId: 'w4', workspaceKind: 7, bot: 3, botHome: 'yes' },
  ];
  const cli = new ReadOnlyOrcaCli(
    new OrcaCli(runner(envelope({ worktrees: rows, totalCount: rows.length, truncated: false }))),
  );
  const read = await createStateReader(cli, noRpc).worktreePs();
  assert.ok(read.ok);
  assert.deepEqual(
    read.data.map((w) => w.botFacts),
    [
      {
        bot: { kind: 'value', value: 'Alice' },
        botHome: { kind: 'value', value: true },
        workspaceKind: { kind: 'value', value: 'folder-workspace' },
      },
      {
        bot: { kind: 'value', value: 'Alice' },
        botHome: { kind: 'absent' },
        workspaceKind: { kind: 'value', value: 'git' },
      },
      { bot: { kind: 'absent' }, botHome: { kind: 'absent' }, workspaceKind: { kind: 'value', value: 'git' } },
      { bot: { kind: 'invalid' }, botHome: { kind: 'invalid' }, workspaceKind: { kind: 'invalid' } },
    ],
  );
});

test('録画の仮名化は bot・specialty・lastAsked・lastSaid の生値を残さず、独立した検査もそれを拒む', () => {
  const raw: CliRecording = {
    version: 1,
    kind: 'cli',
    entries: [
      {
        argv: ['worktree', 'ps', '--json'],
        exitCode: 0,
        stdout: JSON.stringify({
          ok: true,
          result: {
            worktrees: [{ worktreeId: 'w', bot: 'Alice', lastAsked: 'hi', lastSaid: 'yo', specialty: 'docs' }],
          },
        }),
        stderr: '',
        delayMs: 0,
      },
    ],
  };
  assert.throws(() => assertRecordingSafe(raw, { homeDir: '/home-not-used' }));
  const safe = sanitizeRecording(raw);
  const out = safe.kind === 'cli' ? (safe.entries[0]?.stdout ?? '') : '';
  for (const v of ['Alice', '"hi"', '"yo"', 'docs']) assert.ok(!out.includes(v), v);
  assertRecordingSafe(safe, { homeDir: '/home-not-used' });
});
