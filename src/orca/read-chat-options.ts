// 構造化 Chat の今の設定（モデル・推論レベル・fast mode）の読み取り（iss-00114 D-01）。
// Orca の読む RPC `agentSession.options` に `{ sessionId }` だけを送り、応答の `current` の3つの項目だけを拾う。
// 値は変換せず、中身も調べない（新しいモデル・推論レベルでも直さずに済むように）。
// models（表示名の表）、reportedThreadGoal、compactInstructions、conversationCommands、contextUsage などは拾わない。
import type { RpcOutcome, RpcTransport } from './rpc.ts';

export const CHAT_OPTIONS_METHOD = 'agentSession.options';
/** 1回の読みの時間切れ。 */
export const CHAT_OPTIONS_TIMEOUT_MS = 2_000;

export interface ChatOptionsCurrent {
  /** `current.model`。空でない文字ならそのまま、ほかは null（空は Orca の「Model not reported」）。 */
  model: string | null;
  /** `current.effort`。空でない文字ならそのまま、ほかは null。 */
  effort: string | null;
  /** `current.fastMode`。真偽でなければ null。 */
  fastMode: boolean | null;
}

export interface ChatOptionsData {
  current: ChatOptionsCurrent;
}

export type ChatOptionsError = 'failed' | 'invalid' | 'unavailable';

/** message は RPC の失敗の種類だけで作り、Orca の誤りの本文（セッションの識別子を含みうる）を入れない。 */
export type ChatOptionsResult =
  | { ok: true; data: ChatOptionsData }
  | { ok: false; error: ChatOptionsError; message: string };

export interface ChatOptionsReader {
  read(sessionId: string): Promise<ChatOptionsResult>;
}

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** 応答から `current` の3つの項目だけを拾う。`current` がない・物でなければ null（形の誤り）。 */
export function parseChatOptions(result: unknown): ChatOptionsData | null {
  if (!isRecord(result) || !isRecord(result.current)) return null;
  const c = result.current;
  return {
    current: {
      model: text(c.model),
      effort: text(c.effort),
      fastMode: typeof c.fastMode === 'boolean' ? c.fastMode : null,
    },
  };
}

function failureMessage(outcome: RpcOutcome & { ok: false }): string {
  return `${CHAT_OPTIONS_METHOD} failed (${outcome.code ? `${outcome.kind}: ${outcome.code}` : outcome.kind})`;
}

/** 読む口（ReadOnlyRpc）で `agentSession.options` を読む。例外も失敗（failed）にする。 */
export function createChatOptionsReader(options: { rpc: RpcTransport }): ChatOptionsReader {
  return {
    async read(sessionId) {
      let outcome: RpcOutcome;
      try {
        outcome = await options.rpc.call(CHAT_OPTIONS_METHOD, { sessionId }, { timeoutMs: CHAT_OPTIONS_TIMEOUT_MS });
      } catch {
        return { ok: false, error: 'failed', message: `${CHAT_OPTIONS_METHOD} failed (exception)` };
      }
      if (!outcome.ok) {
        const unavailable = outcome.kind === 'orca-error' && outcome.code === 'method_not_found';
        return { ok: false, error: unavailable ? 'unavailable' : 'failed', message: failureMessage(outcome) };
      }
      const data = parseChatOptions(outcome.result);
      return data
        ? { ok: true, data }
        : { ok: false, error: 'invalid', message: `${CHAT_OPTIONS_METHOD}: unexpected response shape` };
    },
  };
}
