// Orca の CLI の `--json` の応答を、型の結果に解く。
import type { CliResult, CliRunner } from './cli.ts';

export type CliFailureKind =
  | 'orca-error'
  | 'exit-nonzero'
  | 'timeout'
  | 'invalid-json'
  | 'spawn-failed'
  | 'output-too-large';

export type CliOutcome<T = unknown> =
  | { ok: true; result: T; durationMs: number }
  | { ok: false; kind: CliFailureKind; code?: string; message: string; exitCode?: number | null };

const MAX_MESSAGE_CHARS = 500;

export function clip(text: string, max = MAX_MESSAGE_CHARS): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** JSON でない stdout の文。中身は Orca の生の出力なので、誤りの文に入れない（長さだけ）。 */
const notJson = (r: CliResult): string => `stdout is not JSON (${Buffer.byteLength(r.stdout)} bytes)`;

/** 非ゼロの終了の文。Orca の誤りの説明として stderr だけを使い、stdout は使わない。 */
const nonZero = (r: CliResult): string => clip(r.stderr) || `exited with code ${r.exitCode}`;

function processFailure(r: CliResult): CliOutcome<never> | null {
  if (r.timedOut) return { ok: false, kind: 'timeout', message: `timed out after ${r.durationMs}ms` };
  if (r.spawnError !== undefined) return { ok: false, kind: 'spawn-failed', message: clip(r.spawnError) };
  if (r.outputOverflow) return { ok: false, kind: 'output-too-large', message: 'output exceeded the limit' };
  return null;
}

export class OrcaCli {
  readonly #runner: CliRunner;
  readonly #timeoutMs: number | undefined;

  constructor(runner: CliRunner, options: { timeoutMs?: number } = {}) {
    this.#runner = runner;
    this.#timeoutMs = options.timeoutMs;
  }

  async #run(argv: readonly string[]): Promise<CliResult> {
    return this.#runner.run(argv, this.#timeoutMs === undefined ? {} : { timeoutMs: this.#timeoutMs });
  }

  /** `orca <args> --json` を呼び、Orca の封筒（`{ ok, result }` か `{ ok: false, error }`）を解く。 */
  async json<T = unknown>(args: readonly string[]): Promise<CliOutcome<T>> {
    const r = await this.#run([...args, '--json']);
    const failed = processFailure(r);
    if (failed) return failed;
    let parsed: unknown;
    try {
      parsed = JSON.parse(r.stdout);
    } catch {
      if (r.exitCode !== 0) return { ok: false, kind: 'exit-nonzero', exitCode: r.exitCode, message: nonZero(r) };
      return { ok: false, kind: 'invalid-json', exitCode: r.exitCode, message: notJson(r) };
    }
    if (!isRecord(parsed) || typeof parsed.ok !== 'boolean') {
      return { ok: false, kind: 'invalid-json', exitCode: r.exitCode, message: 'stdout is not an Orca JSON envelope' };
    }
    if (parsed.ok === false) {
      const error = isRecord(parsed.error) ? parsed.error : {};
      const outcome: CliOutcome<T> = {
        ok: false,
        kind: 'orca-error',
        message: clip(typeof error.message === 'string' ? error.message : 'orca reported an error'),
        exitCode: r.exitCode,
      };
      if (typeof error.code === 'string') outcome.code = error.code;
      return outcome;
    }
    if (r.exitCode !== 0) {
      return { ok: false, kind: 'exit-nonzero', exitCode: r.exitCode, message: nonZero(r) };
    }
    return { ok: true, result: parsed.result as T, durationMs: r.durationMs };
  }

  /** `orca <args> --json` の、封筒のない JSON（`agent-context` など）を返す。 */
  async document<T = unknown>(args: readonly string[]): Promise<CliOutcome<T>> {
    const r = await this.#run([...args, '--json']);
    const failed = processFailure(r);
    if (failed) return failed;
    if (r.exitCode !== 0) return { ok: false, kind: 'exit-nonzero', exitCode: r.exitCode, message: nonZero(r) };
    try {
      return { ok: true, result: JSON.parse(r.stdout) as T, durationMs: r.durationMs };
    } catch {
      return { ok: false, kind: 'invalid-json', exitCode: r.exitCode, message: notJson(r) };
    }
  }

  /** `orca --version` の1行目。 */
  async version(): Promise<CliOutcome<string>> {
    const r = await this.#run(['--version']);
    const failed = processFailure(r);
    if (failed) return failed;
    if (r.exitCode !== 0) return { ok: false, kind: 'exit-nonzero', exitCode: r.exitCode, message: nonZero(r) };
    const line = r.stdout.split('\n')[0]?.trim() ?? '';
    if (!line) return { ok: false, kind: 'invalid-json', exitCode: r.exitCode, message: 'empty version output' };
    return { ok: true, result: line, durationMs: r.durationMs };
  }
}

/** 読むコマンドの一覧（コマンドの語の並び）。ここにないコマンドは ReadOnlyOrcaCli から呼べない。 */
export const READ_COMMANDS: readonly (readonly string[])[] = [
  ['status'],
  ['agent-context'],
  ['repo', 'list'],
  ['worktree', 'list'],
  ['worktree', 'ps'],
  ['terminal', 'list'],
  ['orchestration', 'run-list'],
  ['orchestration', 'check'],
  ['orchestration', 'gate-list'],
  ['orchestration', 'inbox'],
  ['orchestration', 'task-list'],
  ['orchestration', 'worker-list'],
  ['orchestration', 'worker-show'],
];

/** 接続先を変えるフラグ。読むコマンドでも渡さない。 */
const FORBIDDEN_FLAGS = ['--pairing-code', '--environment'];

function isReadCommand(args: readonly string[]): boolean {
  return READ_COMMANDS.some((cmd) => cmd.every((word, i) => args[i] === word) && !args[cmd.length]?.match(/^[a-z]/));
}

/**
 * `orchestration inbox` に許す引数。`--run <id>` は必ず1回、`--limit <n>` は多くて1回、`--full`・`--json` だけ。
 * inbox は Orca で access が reads の RPC（getInbox を返すだけで既読にしない）。宛先を選ぶ `--terminal` などは通さない。
 */
function inboxAllowed(rest: readonly string[]): boolean {
  const seen = new Set<string>();
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string;
    if (seen.has(arg)) return false;
    seen.add(arg);
    if (arg === '--run' || arg === '--limit') {
      const value = rest[i + 1];
      if (value === undefined || value.startsWith('-')) return false;
      i++;
    } else if (arg !== '--full' && arg !== '--json') {
      return false;
    }
  }
  return seen.has('--run');
}

/** Bot の一覧（iss-00124）。正確な2語だけを通す（OrcaCli が `--json` を足す）。ほかの bot の操作と引数は拒む。 */
const isBotList = (args: readonly string[]): boolean => args.length === 2 && args[0] === 'bot' && args[1] === 'list';

function refuse(args: readonly string[]): Error | null {
  if (isBotList(args)) return null;
  if (!isReadCommand(args)) return new Error(`orca ${args.slice(0, 2).join(' ')} is not a read-only command`);
  if (args[0] === 'orchestration' && args[1] === 'check') {
    const forbidden = ['--ack', '--all', '--unread', '--wait', '--retry-request'];
    if (!args.includes('--peek') || args.some((a) => forbidden.some((f) => a === f || a.startsWith(`${f}=`)))) {
      return new Error('only non-consuming check --peek is allowed; other check modes are not allowed');
    }
  }
  if (args[0] === 'orchestration' && args[1] === 'inbox' && !inboxAllowed(args.slice(2))) {
    return new Error('only inbox --run [--limit] [--full] is allowed; other inbox arguments are not allowed');
  }
  if (args.some((a) => FORBIDDEN_FLAGS.some((f) => a === f || a.startsWith(`${f}=`)))) {
    return new Error('connection-changing flags are not allowed');
  }
  return null;
}

/** 読むコマンドだけを呼べる OrcaCli。一覧にないコマンドは呼ばずに例外にする（呼び出し側の誤り）。 */
export class ReadOnlyOrcaCli {
  readonly #cli: OrcaCli;

  constructor(cli: OrcaCli) {
    this.#cli = cli;
  }

  json<T = unknown>(args: readonly string[]): Promise<CliOutcome<T>> {
    const refused = refuse(args);
    return refused ? Promise.reject(refused) : this.#cli.json<T>(args);
  }

  document<T = unknown>(args: readonly string[]): Promise<CliOutcome<T>> {
    const refused = refuse(args);
    return refused ? Promise.reject(refused) : this.#cli.document<T>(args);
  }

  version(): Promise<CliOutcome<string>> {
    return this.#cli.version();
  }
}
