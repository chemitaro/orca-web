// 指揮の画面の Bot の札のための、Bot の一覧の読み取り（iss-00124）。
// `bot list --json` だけを呼び、空白だけでない名前と空でない役割（specialty）だけを拾う。
// ほかの項目（id、agent、linked、chats、lastAsked など）は拾わない。誤りの文、stderr、原文は外に出さない。
import type { ReadOnlyOrcaCli } from './orca-cli.ts';

export interface BotInfo {
  /** 役割の全文。空の文字列や文字列でないときは null。 */
  specialty: string | null;
}

/** 名前（大小文字を区別して完全一致）から役割への表。同名の Bot は全候補を除く。 */
export type BotTable = ReadonlyMap<string, BotInfo>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const validName = (name: unknown): name is string =>
  typeof name === 'string' && name.trim() !== '' && name.trim() === name;

/**
 * `bot list` の result を表にする。一覧が壊れている、壊れた行がある、unreachable が空の配列でない（欠落を含む）、
 * truncated が真のときは null（全体を使わない）。
 */
export function parseBotList(result: unknown): BotTable | null {
  if (!isRecord(result) || !Array.isArray(result.bots)) return null;
  if (!Array.isArray(result.unreachable) || result.unreachable.length !== 0) return null;
  if (result.truncated === true) return null;
  const table = new Map<string, BotInfo>();
  const duplicated = new Set<string>();
  for (const row of result.bots) {
    if (!isRecord(row) || !validName(row.name)) return null;
    const name = row.name;
    if (table.has(name) || duplicated.has(name)) {
      table.delete(name);
      duplicated.add(name);
      continue;
    }
    const specialty = typeof row.specialty === 'string' && row.specialty !== '' ? row.specialty : null;
    table.set(name, { specialty });
  }
  return table;
}

/** Bot の一覧を読む口。読めない（失敗、未対応、壊れた応答、例外）ときは null。 */
export type BotReader = () => Promise<BotTable | null>;

export function createBotReader(cli: ReadOnlyOrcaCli): BotReader {
  return async () => {
    try {
      const outcome = await cli.json<unknown>(['bot', 'list']);
      return outcome.ok ? parseBotList(outcome.result) : null;
    } catch {
      return null;
    }
  };
}
