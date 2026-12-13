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

/**
 * 子（/embed/agent）の証拠の記録。出来事を reduceEvidence で進め、変われば文書に置き直して親の枠へ知らせる。
 * 初めの状態は作ったときに置く。
 * @param {{ doc: any, win: any, agentId: string }} deps
 */
export function createEvidenceRecorder({ doc, win, agentId }) {
  let state = initialEvidence();
  publishEvidence(doc, state);
  return {
    note(event) {
      const next = reduceEvidence(state, event, agentId);
      if (next === state) return;
      state = next;
      publishEvidence(doc, state);
      notifyParent(win);
    },
  };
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

// ---- 親（指揮の画面）：予約と一回性（D-01・D-03） ----

/** 既読の口（同じオリジンだけ）。 */
export const ACTIVITY_PATH = '/api/activity/read';
/** 復元（?apex=）で、最初の一覧の読みの開始から枠を作るまで待つ上限。 */
export const RESTORE_TIMEOUT_MS = 15_000;

/**
 * 開く枠の未読を固定する（純粋な関数）。取得の誤りがなく、一覧に同じ id がちょうど1行で、worktree があり、
 * bell が既知の未読で sortAt が非負の安全な整数（0 を含む）のときだけ値を写す。前値・位置・lastActivityAt は使わない。
 * @returns {{ agentId: string, worktreeId: string, sortAt: number } | null}
 */
export function reserveActivity(doc, error, agentId) {
  if ((error !== null && error !== undefined) || typeof agentId !== 'string' || agentId === '') return null;
  const items = Array.isArray(doc?.items) ? doc.items : null;
  if (!items) return null;
  const found = items.filter((item) => item?.id === agentId);
  if (found.length !== 1) return null;
  const { worktreeId, bell } = found[0];
  if (typeof worktreeId !== 'string' || worktreeId.trim() === '') return null;
  if (bell?.known !== true || bell.unread !== true) return null;
  if (!Number.isSafeInteger(bell.sortAt) || bell.sortAt < 0) return null;
  return { agentId, worktreeId, sortAt: bell.sortAt };
}

/** 予約がまだ今の一覧で同じ worktree の一意な現在の未読・同じ時刻か。 */
export function reservationHolds(reservation, doc, error) {
  const now = reserveActivity(doc, error, reservation.agentId);
  return now !== null && now.worktreeId === reservation.worktreeId && now.sortAt === reservation.sortAt;
}

/**
 * 枠の子の文書から証拠と可視性を読む。読めない（別オリジン・まだない・例外）なら null。
 * @returns {{ document: any, evidence: any, visible: boolean } | null}
 */
export function readFrameEvidence(frame) {
  try {
    const document = frame?.contentDocument;
    if (!document) return null;
    return { document, evidence: document[EVIDENCE_KEY] ?? null, visible: document.visibilityState === 'visible' };
  } catch {
    return null;
  }
}

/**
 * 親の予約と一回性。注入した口だけを使う。
 * - current()：今の親の状態 { frame, selectedId, memberView, doc, error, visible }。
 * - read(frame)：readFrameEvidence。
 * - send(body, beforeSend)：再送しない送り（write.js の sendOnce）。beforeSend が偽なら POST しない。
 * 同じ (agentId, sortAt) は、トークンを取る前に同期で試行済みにし、成功・失敗・中止を問わず二度と試さない。
 */
export function createActivityController({ current, read, send }) {
  let generation = 0;
  /** @type {{ agentId: string, worktreeId: string, sortAt: number, frame: any, generation: number } | null} */
  let reservation = null;
  /** @type {Map<string, Set<number>>} */
  const tried = new Map();
  let stopped = false;
  /** トークンを待っている試行。間の確かめで一度でも外れたら valid を偽にし、戻らない（D-01・D-03、F-01）。 */
  /** @type {{ check: () => boolean, valid: boolean } | null} */
  let inflight = null;

  /** 予約が今の枠・選び・一覧と合うか。 */
  function matches(res, page) {
    return (
      res.generation === generation &&
      page.frame === res.frame &&
      page.selectedId === res.agentId &&
      !page.memberView &&
      reservationHolds(res, page.doc, page.error)
    );
  }

  function start(res, child) {
    reservation = null;
    const set = tried.get(res.agentId) ?? new Set();
    set.add(res.sortAt);
    tried.set(res.agentId, set);
    const shown = child.document;
    const sessionKey = child.evidence.sessionKey;
    const body = { agentId: res.agentId, worktreeId: res.worktreeId, sessionKey, observedSortAt: res.sortAt };
    // POST の直前に、世代・今の枠と文書・選び・描いた鍵・今の一覧・可視性を確かめ直す。
    // トークンを待つ間に一度でも外れた試行は、後の一覧で戻っても送らない。
    const check = () => {
      const page = current();
      if (stopped || !page.visible || !matches(res, page)) return false;
      const now = read(res.frame);
      return (
        now !== null &&
        now.document === shown &&
        now.visible &&
        now.evidence?.state === 'rendered' &&
        now.evidence.agentId === res.agentId &&
        now.evidence.sessionKey === sessionKey
      );
    };
    const attempt = { check, valid: true };
    inflight = attempt;
    const beforeSend = () => attempt.valid && check();
    const settle = () => {
      if (inflight === attempt) inflight = null;
    };
    Promise.resolve()
      .then(() => send(body, beforeSend))
      .then((result) => {
        settle();
        // 結果で枠やベルを変えない。非対応だけは、このページの以後の試行を止める。
        if (result?.status === 501) stopped = true;
      }, settle);
  }

  function evaluate() {
    if (inflight?.valid && !inflight.check()) inflight.valid = false;
    const res = reservation;
    if (!res) return;
    const page = current();
    if (!matches(res, page)) {
      reservation = null;
      return;
    }
    const child = read(res.frame);
    const decision = decideActivity({
      reservation: res,
      evidence: child?.evidence ?? null,
      visible: page.visible === true && child?.visible === true,
      tried,
      stopped,
    });
    if (decision === 'drop') reservation = null;
    else if (decision === 'try' && child) start(res, child);
  }

  return {
    /** 枠の要素が変わった（作り直し・外し）。古い予約を先に捨て、頂点の答えられる枠なら固定する。reserve が偽なら固定しない。 */
    frameChanged(frame, { reserve = true } = {}) {
      generation += 1;
      reservation = null;
      if (!frame || reserve !== true) return;
      const page = current();
      const id = frame.dataset?.agentId;
      if (page.frame !== frame || page.memberView || frame.dataset?.compose !== 'on' || id !== page.selectedId) return;
      const fixed = reserveActivity(page.doc, page.error, id);
      if (fixed) reservation = { ...fixed, frame, generation };
      evaluate();
    },
    evaluate,
    /** 送る前の予約とトークン待ちの試行を捨てる（pagehide）。 */
    cancel() {
      reservation = null;
      if (inflight) inflight.valid = false;
    },
  };
}

/** 一覧で対象がちょうど1行あり、その判定（bell.known）が分かったか。前値・欠落・重複は分からないとする。 */
function restoreKnown(doc, target) {
  const items = Array.isArray(doc?.items) ? doc.items : null;
  if (!items) return false;
  const found = items.filter((item) => item?.id === target);
  return found.length === 1 && found[0]?.bell?.known === true;
}

/**
 * 復元（?apex=）の保留（D-01）。最初の一覧の読みの開始で期限（上限 15 秒）を1回だけ決め、
 * 選びが対象のまま、今回の成功した一覧で対象が一意で判定の分かった最初の回に解く（その一覧で予約を固定するのは呼び手）。
 * 期限に達したら（タイマーか、遅れたタイマーより先の一覧の採用で）時間切れとして解き、その枠は予約しない。
 * 選びが外れた・利用者の操作では保留とタイマーを捨て、後から枠を作り直さない（discard）。
 * pagehide では保留とタイマーを捨て、履歴から戻って作る最初の枠も元の復元によるものとして予約しない（abandon）。
 * 読みが始まらない間（隠れてポーリングが始まらない）は時計を使わない。読みは増やさない。
 * - observe(selectedId, doc)：採用した読みの後（reduceSelection の後の選びと、成功なら今回の文書、失敗なら null）。描く前に呼ぶ。
 * - frameCreated()：保留の後に枠を作った。予約してよいか（時間切れの最初の枠だけ偽）。
 * - onTimeout：タイマーで解いた（呼び手が描き直す）。
 */
export function createRestoreHold({ target, now, schedule, cancel, onTimeout, timeoutMs = RESTORE_TIMEOUT_MS }) {
  /** holding・released・timedOut・abandoned・done */
  let phase = typeof target === 'string' && target !== '' ? 'holding' : 'done';
  let deadline = null;
  let timer = null;
  const stopTimer = () => {
    if (timer !== null) cancel(timer);
    timer = null;
  };
  const leave = (next) => {
    phase = next;
    stopTimer();
  };
  return {
    holding: () => phase === 'holding',
    started() {
      if (phase !== 'holding' || deadline !== null) return;
      deadline = now() + timeoutMs;
      timer = schedule(() => {
        timer = null;
        if (phase !== 'holding') return;
        phase = 'timedOut';
        onTimeout();
      }, timeoutMs);
    },
    observe(selectedId, doc) {
      if (phase !== 'holding') return;
      if (selectedId !== target) leave('done');
      else if (deadline !== null && now() >= deadline) leave('timedOut');
      else if (restoreKnown(doc, target)) leave('released');
    },
    discard() {
      leave('done');
    },
    abandon() {
      if (phase === 'holding') leave('abandoned');
    },
    frameCreated() {
      const reserve = phase !== 'timedOut' && phase !== 'abandoned';
      if (phase !== 'holding') phase = 'done';
      return reserve;
    },
  };
}

/**
 * ［頂点に伝える］の前に、下書きの宛先の枠を用意する（D-01、P-FQG-001）。
 * 復元の保留中なら利用者の操作として保留を捨てる。pagehide で捨てた復元（abandoned）は捨て直さず、
 * その後に作る最初の枠は予約しないまま。今の枠がなければ下書きを渡す前に描いて作る（送り手は新しい枠の ready を待つ）。
 * @param {{ holding: () => boolean, discard: () => void }} hold
 * @param {() => boolean} hasFrame
 * @param {() => void} render
 */
export function ensureDraftFrame(hold, hasFrame, render) {
  if (hold.holding()) hold.discard();
  if (!hasFrame()) render();
}
