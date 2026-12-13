// 開いた頂点の既読（iss-00122）。純粋な関数と注入した口だけ。
// 子（/embed/agent）：今の EventSource の最初の末尾文書を、実際に行を描き終えたときだけ証拠にする（reduceEvidence、D-02）。
//   証拠は文書の上に同期で読める形（EVIDENCE_KEY）で置き、親の iframe 要素へ ACTIVITY_EVENT で変化を知らせる。本文・トークンは置かない。
// 親（指揮の画面）：試すかを decideActivity で決める。時刻はサーバーの値だけで sortAt + 2000 <= readStartedAt <= readAt を要求する。

/** 子の文書に置く、描画済みの値と失効の状態の名前。 */
export const EVIDENCE_KEY = 'orcaWebActivityEvidence';
/** 子が親の iframe 要素へ送る、証拠か可視性が変わった知らせ。 */
export const ACTIVITY_EVENT = 'orca-web-activity';
/** 記録の遅れへの余裕（ミリ秒）。ブラウザーの時刻や待ち時間で補わない。 */
export const READ_MARGIN_MS = 2_000;

const SESSION_KEY = /^[0-9a-f]{16}$/;

/**
 * 子の証拠の状態。
 * @typedef {{ phase: string, connection: number | null, seen: boolean, generation: number | null,
 *   values: { agentId: string, sessionKey: string, readStartedAt: string, readAt: string } | null }} EvidenceState
 */

/** 子の証拠の初め。phase は waiting・pending・rendered・expired。 @returns {EvidenceState} */
export const initialEvidence = () => ({
  phase: 'waiting',
  connection: null,
  seen: false,
  generation: null,
  values: null,
});

const expired = (state) => ({ ...state, phase: 'expired', values: null, generation: null });

/** 最初の文書から証拠の値を取る。空・不正・別のエージェントなら null。 */
function documentValues(document, agentId) {
  if (!document || typeof document !== 'object') return null;
  const { agent, session, messages, readStartedAt, readAt } = document;
  if (agent?.id !== agentId || typeof session?.key !== 'string' || !SESSION_KEY.test(session.key)) return null;
  if (typeof readStartedAt !== 'string' || typeof readAt !== 'string') return null;
  if (!Array.isArray(messages) || messages.length === 0) return null;
  return { agentId, sessionKey: session.key, readStartedAt, readAt };
}

/**
 * 子の証拠を進める（純粋な関数）。
 * - connect：新しい接続。pause：計画的な休止（描画済みの値は保ち、描く前の文書は捨てる）。leave：文書の移動・破棄。
 * - event：接続ごとの SSE の出来事（connection が今のものでなければ無視）。generation は reduceChat の後の世代。
 * - rendered：renderChat が実際に行を描き終えた（generation と行数）。
 * 失効は戻らない。
 * @param {EvidenceState} state
 * @param {any} event
 * @param {string} agentId
 * @returns {EvidenceState}
 */
export function reduceEvidence(state, event, agentId) {
  if (state.phase === 'expired') return state;
  switch (event?.type) {
    case 'connect':
    case 'pause': {
      const pending = state.phase === 'pending';
      return {
        phase: pending ? 'waiting' : state.phase,
        connection: event.type === 'connect' ? event.connection : null,
        seen: false,
        generation: null,
        values: pending ? null : state.values,
      };
    }
    case 'leave':
      return expired(state);
    case 'event': {
      if (state.connection === null || event.connection !== state.connection) return state;
      const type = event.event?.type;
      if (type === 'appended') return state;
      if (type !== 'snapshot' || state.seen) return expired(state);
      const values = documentValues(event.event.document, agentId);
      if (values === null) return expired(state);
      if (state.phase === 'rendered') {
        // 再開の snapshot は、同じ会話の空でない文書なら前の証拠を保つ。
        return values.sessionKey === state.values?.sessionKey ? { ...state, seen: true } : expired(state);
      }
      return { ...state, phase: 'pending', seen: true, generation: event.generation, values };
    }
    case 'rendered':
      if (state.phase !== 'pending' || event.generation !== state.generation || !(event.rows > 0)) return state;
      return { ...state, phase: 'rendered' };
    default:
      return state;
  }
}

/** 親が読む形（描画済みの値と状態だけ）。 */
export function evidenceView(state) {
  if (state.phase !== 'rendered' || !state.values) return Object.freeze({ state: state.phase });
  return Object.freeze({ state: 'rendered', ...state.values });
}

/** 子の文書に証拠を置く（同期で読める）。 */
export function publishEvidence(doc, state) {
  Object.defineProperty(doc, EVIDENCE_KEY, { value: evidenceView(state), configurable: true, enumerable: false });
}

/** 親の iframe 要素へ変化を知らせる。単独の表示や別オリジンでは何もしない。 */
export function notifyParent(win) {
  try {
    const frame = win.frameElement;
    frame?.dispatchEvent(new frame.ownerDocument.defaultView.Event(ACTIVITY_EVENT));
  } catch {
    // 読めない親には知らせない。
  }
}

const hasTried = (tried, agentId, sortAt) => tried.get(agentId)?.has(sortAt) === true;

/**
 * 親が試すか（純粋な関数）。none：予約なし。wait：保つ。drop：予約を捨てる。try：今試す。
 * @param {{ reservation: { agentId: string, sortAt: number } | null, evidence: any, visible: boolean,
 *   tried: Map<string, Set<number>>, stopped: boolean }} input
 */
export function decideActivity({ reservation, evidence, visible, tried, stopped }) {
  if (!reservation) return 'none';
  if (stopped || hasTried(tried, reservation.agentId, reservation.sortAt)) return 'drop';
  if (!evidence || typeof evidence !== 'object') return 'wait';
  if (evidence.state === 'expired') return 'drop';
  if (evidence.state !== 'rendered') return 'wait';
  if (evidence.agentId !== reservation.agentId || typeof evidence.sessionKey !== 'string') return 'drop';
  const start = typeof evidence.readStartedAt === 'string' ? Date.parse(evidence.readStartedAt) : Number.NaN;
  const end = typeof evidence.readAt === 'string' ? Date.parse(evidence.readAt) : Number.NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'drop';
  if (!(reservation.sortAt + READ_MARGIN_MS <= start && start <= end)) return 'drop';
  return visible ? 'try' : 'wait';
}
