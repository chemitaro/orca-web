// 構造化 Chat の設定の読み（agentSession.options）の、セッションごとの記録と読む順（iss-00114 D-02）。
// 時刻は呼び手が渡す（時計の注入）。読む時期の規則：
// - 初めて見たセッション（まだ読んでいない）はすぐ読む。
// - done でないセッションは、前の読みから 30 秒たったら読む。
// - done のセッションは、done の間に成功を1回だけ読む（その1回も 30 秒の間隔を守る）。done から離れたらまた 30 秒ごと。
// - 失敗も前の読みの時刻に数える（30 秒後にまた読む）が、done の1回には数えない。
// - 1周で読むのは 20 まで。初めてのものを先に、残りは前の読みの古い順。
// - Orca に RPC がない（unavailable）と分かったら、5 分は読まない。
import type { ChatOptionsCurrent, ChatOptionsError, ChatOptionsResult } from '../orca/read-chat-options.ts';

export const CHAT_OPTIONS_INTERVAL_MS = 30_000;
export const MAX_CHAT_OPTIONS_READS_PER_CYCLE = 20;
export const CHAT_OPTIONS_UNAVAILABLE_MS = 5 * 60_000;

const DONE = 'done';

/** 正規化に渡す、セッションごとの見え方。 */
export interface ChatOptionsView {
  /** 一度でも読めたか。 */
  ok: boolean;
  /** 最後に読めた current。読めていなければ null。 */
  current: ChatOptionsCurrent | null;
  /** 読めていないときの理由。読めていれば null。 */
  missing: 'source-failed' | 'invalid-value' | 'source-unavailable' | null;
}

export interface ChatSession {
  sessionId: string;
  /** タブの `chatStatus.state`。 */
  chatState: string | null;
}

interface Entry {
  /** 前の読み（成功も失敗も）の時刻。まだ読んでいなければ null。 */
  fetchedAt: number | null;
  lastOk: ChatOptionsCurrent | null;
  lastError: ChatOptionsError | null;
  /** done の間に成功を1回読んだ。done から離れたら偽に戻す。 */
  readWhileDone: boolean;
}

export class ChatOptionsCache {
  readonly #entries = new Map<string, Entry>();
  #unavailableUntil: number | null = null;

  /** 今あるセッションに合わせる。ないものは忘れ、新しいものは「まだ読んでいない」で持つ。 */
  retain(sessionIds: Iterable<string>): void {
    const keep = new Set(sessionIds);
    for (const id of this.#entries.keys()) if (!keep.has(id)) this.#entries.delete(id);
    for (const id of keep)
      if (!this.#entries.has(id))
        this.#entries.set(id, { fetchedAt: null, lastOk: null, lastError: null, readWhileDone: false });
  }

  /** RPC がないと分かってから 5 分のうちか。 */
  unavailable(now: number): boolean {
    return this.#unavailableUntil !== null && now < this.#unavailableUntil;
  }

  /** この周に読むセッション（20 まで）。done から離れたセッションの done の1回の印もここで戻す。 */
  due(sessions: readonly ChatSession[], now: number): string[] {
    for (const { sessionId, chatState } of sessions) {
      const entry = this.#entries.get(sessionId);
      if (entry && chatState !== DONE) entry.readWhileDone = false;
    }
    if (this.unavailable(now)) return [];
    const first: string[] = [];
    const again: { sessionId: string; fetchedAt: number }[] = [];
    const seen = new Set<string>();
    for (const { sessionId, chatState } of sessions) {
      if (seen.has(sessionId)) continue;
      seen.add(sessionId);
      const entry = this.#entries.get(sessionId);
      if (!entry || entry.fetchedAt === null) {
        first.push(sessionId);
        continue;
      }
      if (now - entry.fetchedAt < CHAT_OPTIONS_INTERVAL_MS) continue;
      if (chatState === DONE && entry.readWhileDone) continue;
      again.push({ sessionId, fetchedAt: entry.fetchedAt });
    }
    again.sort((a, b) => a.fetchedAt - b.fetchedAt);
    return [...first, ...again.map((a) => a.sessionId)].slice(0, MAX_CHAT_OPTIONS_READS_PER_CYCLE);
  }

  /** 読みの結果を記録する。失敗は前に読めた値を残す。 */
  record(sessionId: string, result: ChatOptionsResult, now: number, chatState: string | null): void {
    const entry = this.#entries.get(sessionId) ?? {
      fetchedAt: null,
      lastOk: null,
      lastError: null,
      readWhileDone: false,
    };
    entry.fetchedAt = now;
    if (result.ok) {
      entry.lastOk = result.data.current;
      entry.lastError = null;
      entry.readWhileDone = chatState === DONE;
    } else {
      entry.lastError = result.error;
      if (result.error === 'unavailable') this.#unavailableUntil = now + CHAT_OPTIONS_UNAVAILABLE_MS;
    }
    this.#entries.set(sessionId, entry);
  }

  /** セッションごとの見え方。 */
  view(now: number): ReadonlyMap<string, ChatOptionsView> {
    const unavailable = this.unavailable(now);
    const out = new Map<string, ChatOptionsView>();
    for (const [id, entry] of this.#entries) {
      if (entry.lastOk) {
        out.set(id, { ok: true, current: entry.lastOk, missing: null });
        continue;
      }
      const missing =
        unavailable || entry.lastError === 'unavailable'
          ? 'source-unavailable'
          : entry.lastError === 'invalid'
            ? 'invalid-value'
            : 'source-failed';
      out.set(id, { ok: false, current: null, missing });
    }
    return out;
  }
}
