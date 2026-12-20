// orca-web の HTTP の入口。状態の API（/api/state）、項目の一覧と選択（/api/fields、/api/settings/fields）、
// 「Orca で開く」（/api/token、/api/open、/embed/*）、静的な画面（web/）を配る。
// すべての要求で Host を selfHosts と完全一致で確かめる（DNS の付け替えへの守り）。読み取りの CORS は許したオリジンにだけ返す。
// 書き込み（項目の選択の保存と開く口）は、同じオリジンの JSON と、/api/token が出した短期のトークンを要する。書き込みに CORS は付けない。
// 会話の API（/api/transcript、/api/transcript/events）は同じオリジンだけに読ませ、CORS を付けない（画面は orca-web のオリジンの iframe の中から読む）。

import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { buildApexList } from '../apex/build.ts';
import { ApexVerdictMemo } from '../apex/memo.ts';
import { monitorSnapshot } from '../apex/monitor.ts';
import { BundleOwners } from '../apex/owners.ts';
import { buildInbox } from '../inbox/classify.ts';
import type { InboxInputs } from '../inbox/model.ts';
import type { ActivityRequest, ActivityResult } from '../orca/activity-read.ts';
import type { OpenErrorCode, OpenOutcome, OpenRequest } from '../orca/open.ts';
import type { TranscriptErrorCode, TranscriptReader } from '../orca/read-transcript.ts';
import { buildRunList, buildRunTree, type RunBundleInput } from '../runs/tree.ts';
import type { SendFailure, SendService } from '../send/service.ts';
import { checkSelection, FIELDS } from '../state/fields.ts';
import type { StateDocument } from '../state/model.ts';
import type { StateWithExtras } from '../state/poller.ts';
import type { SettingsStore } from '../state/settings.ts';
import { buildWorktreeSummary } from '../summary/build.ts';
import { FirstSeenStartTimes } from '../summary/started.ts';
import type { HubErrorCode, TranscriptEvent, TranscriptHub } from '../transcript/hub.ts';
import { buildDocument, decodeBefore, normalizePage } from '../transcript/normalize.ts';
import { noteActivity } from '../watchdog.ts';
import { checkHost, checkSameOriginWrite, checkToken, type GuardResult, TokenStore } from './guard.ts';
import type { ListenerStatus } from './listen.ts';

export interface StateSource {
  noteViewer(): void;
  snapshot(): Promise<StateDocument>;
  /** 頂点の一覧のための、同じ読みの内部の値と読みの世代。なければ頂点の一覧は生きた辺だけで結ぶ。 */
  snapshotWithExtras?(): Promise<StateWithExtras>;
  cachedWithExtras?(): StateWithExtras;
}

export interface AppOptions {
  activityRead?: (request: ActivityRequest) => Promise<ActivityResult>;
  /** 送信のサービス。答えの口（answerIntent・answerConfirm、approvalIntent・approvalConfirm）がなければ、その道は unreachable を返す。 */
  send?: Pick<SendService, 'status' | 'intent' | 'confirm' | 'check'> &
    Partial<Pick<SendService, 'answerIntent' | 'answerConfirm' | 'approvalIntent' | 'approvalConfirm'>>;
  /** 守りの拒否件数だけを出す。本文・票・操作IDは含めない。 */
  sendGuard?: { now?: () => number; log?: (counts: Record<string, number>) => void };
  poller?: StateSource;
  runs?: StateSource;
  inbox?: { snapshot(): Promise<InboxInputs>; noteViewer(): void };
  stallMinutes?: number;
  settings?: SettingsStore;
  /** 開く処理。address は要求の TCP の元のアドレス（頭は使わない）。main.ts が wiring の openFrom を渡し、テストは偽の処理を渡す。 */
  open?: (request: OpenRequest, address: string | undefined) => Promise<OpenOutcome>;
  /** 書き込みの短期のトークン。待ち受けのアドレスごとのサーバーで共有する。 */
  tokens?: TokenStore;
  /** SpecDock の正確なオリジン。読み取りの CORS と、画面の frame-ancestors に使う。 */
  readOrigins?: readonly string[];
  /** 受ける Host（`<名前>:<ポート>`）の追加。既定は、待ち受けのポートの `127.0.0.1` と `localhost`。 */
  extraHosts?: readonly string[];
  /**
   * `/api/health` の中身（プロセスの pid と、待ち受けのアドレスごとの状態）。main.ts が渡す。
   * service:install は、この pid を launchd のサービスの pid と照らす（同じポートの別のプロセスを成功と見なさない）。
   */
  health?: () => { pid: number; listeners: readonly ListenerStatus[] };
  /** 会話の読み手と共有の見張り。main.ts が組み立てて渡す。 */
  transcripts?: { reader: TranscriptReader; hub: TranscriptHub };
  /** 画面のファイルの置き場。既定はリポジトリの web/。 */
  webDir?: string;
}

const SEND_ERROR_STATUS: Record<SendFailure['error'], number> = {
  invalid_text: 400,
  invalid_answer: 400,
  send_disabled: 403,
  agent_not_found: 404,
  not_sendable: 409,
  target_changed: 409,
  ticket_invalid: 409,
  busy: 409,
  unsupported: 501,
  unknown_shape: 502,
  unreachable: 503,
  record_failed: 503,
  record_unreadable: 503,
};

const DEFAULT_WEB_DIR = path.resolve(import.meta.dirname, '..', '..', 'web');
const MAX_SETTINGS_BODY_BYTES = 64 * 1024;
const MAX_OPEN_BODY_BYTES = 4 * 1024;
const MAX_WORKTREE_CHARS = 4096;
const MAX_AGENT_CHARS = 512;
const READ_ROUTES = new Set(['/api/state', '/api/fields', '/api/worktrees/summary']);
const TRANSCRIPT_ROUTES = new Set(['/api/transcript', '/api/transcript/events']);
const DEFAULT_TRANSCRIPT_LIMIT = 40;
const MAX_TRANSCRIPT_LIMIT = 200;
const SSE_KEEPALIVE_MS = 15_000;

/** 会話の API の誤りの種類。 */
export type TranscriptApiError =
  | TranscriptErrorCode
  | HubErrorCode
  | 'invalid_request'
  | 'session_changed'
  | 'transcript_unavailable';

/** 会話の API の誤りの種類ごとの HTTP の状態。 */
export const TRANSCRIPT_ERROR_STATUS: Record<TranscriptApiError, number> = {
  invalid_request: 400,
  agent_not_found: 404,
  no_session: 404,
  transcript_not_found: 404,
  session_changed: 409,
  unsupported: 501,
  read_failed: 502,
  unknown_shape: 502,
  unreachable: 503,
  busy: 503,
  transcript_unavailable: 503,
};

/** 開く処理の誤りの種類ごとの HTTP の状態。 */
export const OPEN_ERROR_STATUS: Record<OpenErrorCode, number> = {
  busy: 409,
  target_gone: 409,
  worktree_not_found: 404,
  unavailable: 503,
  runtime_changed: 503,
  unsupported: 501,
  orca_error: 502,
  unknown_shape: 502,
  unconfirmed: 504,
  device_not_connected: 409,
  device_unknown: 503,
};

/**
 * 配るファイル（道 → web/ の中の固定のファイルと型）。利用者のパスを受けない。page は CSP を付ける画面。
 * frameSelf は、自分の画面（指揮の画面）にも埋め込ませる画面（frame-ancestors の先頭に 'self'）。
 */
const STATIC_FILES: Readonly<
  Record<string, { file: string; type: string; page?: 'index' | 'embed'; cors?: 'read'; frameSelf?: true }>
> = {
  // 最初の画面は指揮の画面（iss-00082 D-01）。/apexes は別名として残す。受け箱は /inbox。
  '/': { file: 'apexes.html', type: 'text/html; charset=utf-8', page: 'index' },
  '/index.html': { file: 'apexes.html', type: 'text/html; charset=utf-8', page: 'index' },
  '/inbox': { file: 'inbox.html', type: 'text/html; charset=utf-8', page: 'index' },
  '/inbox.js': { file: 'inbox.js', type: 'text/javascript; charset=utf-8' },
  '/inbox-view.js': { file: 'inbox-view.js', type: 'text/javascript; charset=utf-8' },
  '/inbox-dom.js': { file: 'inbox-dom.js', type: 'text/javascript; charset=utf-8' },
  '/runs': { file: 'runs.html', type: 'text/html; charset=utf-8', page: 'index' },
  '/runs.js': { file: 'runs.js', type: 'text/javascript; charset=utf-8' },
  '/run.js': { file: 'run.js', type: 'text/javascript; charset=utf-8' },
  '/project.js': { file: 'project.js', type: 'text/javascript; charset=utf-8' },
  '/runs-view.js': { file: 'runs-view.js', type: 'text/javascript; charset=utf-8' },
  '/runs-dom.js': { file: 'runs-dom.js', type: 'text/javascript; charset=utf-8' },
  '/activity-read.js': { file: 'activity-read.js', type: 'text/javascript; charset=utf-8' },
  '/poll-loop.js': { file: 'poll-loop.js', type: 'text/javascript; charset=utf-8' },
  '/apexes': { file: 'apexes.html', type: 'text/html; charset=utf-8', page: 'index' },
  '/apexes.js': { file: 'apexes.js', type: 'text/javascript; charset=utf-8' },
  '/apexes-view.js': { file: 'apexes-view.js', type: 'text/javascript; charset=utf-8' },
  '/apexes-dom.js': { file: 'apexes-dom.js', type: 'text/javascript; charset=utf-8' },
  '/apexes-notify.js': { file: 'apexes-notify.js', type: 'text/javascript; charset=utf-8' },
  // チームの帯（iss-00079 D-02）。
  '/apexes-team-view.js': { file: 'apexes-team-view.js', type: 'text/javascript; charset=utf-8' },
  '/apexes-team-dom.js': { file: 'apexes-team-dom.js', type: 'text/javascript; charset=utf-8' },
  '/apexes-live-view.js': { file: 'apexes-live-view.js', type: 'text/javascript; charset=utf-8' },
  '/apexes-bot-view.js': { file: 'apexes-bot-view.js', type: 'text/javascript; charset=utf-8' },
  // 対応が必要なメンバーの節の印（iss-00097 D-01）。
  '/apexes-attention-view.js': { file: 'apexes-attention-view.js', type: 'text/javascript; charset=utf-8' },
  // 対応のカード（iss-00080 D-01）。
  '/apexes-cards-view.js': { file: 'apexes-cards-view.js', type: 'text/javascript; charset=utf-8' },
  // タブの印（iss-00081 D-01）。対応が必要があれば /apexes が印付きに差し替える。
  '/favicon.svg': { file: 'favicon.svg', type: 'image/svg+xml' },
  '/favicon-alert.svg': { file: 'favicon-alert.svg', type: 'image/svg+xml' },
  '/settings': { file: 'settings.html', type: 'text/html; charset=utf-8', page: 'index' },
  '/main.js': { file: 'main.js', type: 'text/javascript; charset=utf-8' },
  '/view.js': { file: 'view.js', type: 'text/javascript; charset=utf-8' },
  '/write.js': { file: 'write.js', type: 'text/javascript; charset=utf-8' },
  '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
  '/embed/open-button': { file: 'embed/open-button.html', type: 'text/html; charset=utf-8', page: 'embed' },
  '/embed/open-button.js': { file: 'embed/open-button.js', type: 'text/javascript; charset=utf-8' },
  '/embed/open-button-frame.js': { file: 'embed/open-button-frame.js', type: 'text/javascript; charset=utf-8' },
  '/embed/open-button.css': { file: 'embed/open-button.css', type: 'text/css; charset=utf-8' },
  // 開くボタンの部品。同じオリジンの画面と iframe だけが読む（CORS を付けない）。
  '/embed/open-control.js': { file: 'embed/open-control.js', type: 'text/javascript; charset=utf-8' },
  '/embed/open-control-view.js': { file: 'embed/open-control-view.js', type: 'text/javascript; charset=utf-8' },
  '/embed/open-control.css': { file: 'embed/open-control.css', type: 'text/css; charset=utf-8' },
  // モデル・推論レベルの共有の札（iss-00114）。同じオリジンの画面と iframe だけが読む（CORS を付けない）。
  '/embed/model-chip.js': { file: 'embed/model-chip.js', type: 'text/javascript; charset=utf-8' },
  '/embed/model-chip.css': { file: 'embed/model-chip.css', type: 'text/css; charset=utf-8' },
  '/embed/agent': { file: 'embed/agent.html', type: 'text/html; charset=utf-8', page: 'embed', frameSelf: true },
  '/embed/agent-frame.js': { file: 'embed/agent-frame.js', type: 'text/javascript; charset=utf-8' },
  '/embed/agent-view.js': { file: 'embed/agent-view.js', type: 'text/javascript; charset=utf-8' },
  '/embed/agent-dom.js': { file: 'embed/agent-dom.js', type: 'text/javascript; charset=utf-8' },
  '/embed/markdown.js': { file: 'embed/markdown.js', type: 'text/javascript; charset=utf-8' },
  '/embed/markdown-dom.js': { file: 'embed/markdown-dom.js', type: 'text/javascript; charset=utf-8' },
  '/embed/send-view.js': { file: 'embed/send-view.js', type: 'text/javascript; charset=utf-8' },
  '/embed/send-dom.js': { file: 'embed/send-dom.js', type: 'text/javascript; charset=utf-8' },
  '/embed/question-view.js': { file: 'embed/question-view.js', type: 'text/javascript; charset=utf-8' },
  '/embed/question-dom.js': { file: 'embed/question-dom.js', type: 'text/javascript; charset=utf-8' },
  '/embed/approval-view.js': { file: 'embed/approval-view.js', type: 'text/javascript; charset=utf-8' },
  '/embed/approval-dom.js': { file: 'embed/approval-dom.js', type: 'text/javascript; charset=utf-8' },
  '/embed/visibility-gate.js': { file: 'embed/visibility-gate.js', type: 'text/javascript; charset=utf-8' },
  '/embed/unsettled.js': { file: 'embed/unsettled.js', type: 'text/javascript; charset=utf-8' },
  // 親の画面からの下書きの口（iss-00080 D-04）。
  '/embed/draft-receiver.js': { file: 'embed/draft-receiver.js', type: 'text/javascript; charset=utf-8' },
  '/embed/agent-marks.js': { file: 'embed/agent-marks.js', type: 'text/javascript; charset=utf-8', cors: 'read' },
  '/embed/agent-marks-view.js': {
    file: 'embed/agent-marks-view.js',
    type: 'text/javascript; charset=utf-8',
    cors: 'read',
  },
  '/embed/agent-marks-icons.js': {
    file: 'embed/agent-marks-icons.js',
    type: 'text/javascript; charset=utf-8',
    cors: 'read',
  },
  '/embed/agent-marks.css': { file: 'embed/agent-marks.css', type: 'text/css; charset=utf-8', cors: 'read' },
  // 印の組み立てが import する経過の表記。別のオリジンからも import されるので同じ読み取りの CORS。
  '/embed/elapsed.js': { file: 'embed/elapsed.js', type: 'text/javascript; charset=utf-8', cors: 'read' },
  '/embed/agent.css': { file: 'embed/agent.css', type: 'text/css; charset=utf-8' },
};

type Headers = Record<string, string>;

function baseHeaders(extra: Headers = {}): Headers {
  return { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra };
}

function sendJson(res: ServerResponse, status: number, body: unknown, extra: Headers = {}): void {
  noteActivity('json');
  const payload = JSON.stringify(body);
  res.writeHead(
    status,
    baseHeaders({
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(Buffer.byteLength(payload)),
      ...extra,
    }),
  );
  res.end(payload);
}

const sendError = (res: ServerResponse, status: number, error: string, extra: Headers = {}): void =>
  sendJson(res, status, { ok: false, error }, extra);

const sendRejection = (res: ServerResponse, result: Exclude<GuardResult, { ok: true }>): void =>
  sendError(res, result.status, result.error);

/** 本文を上限まで読む。超えたら null（残りは読み捨てる）。 */
function readBody(req: IncomingMessage, maxBytes: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) over = true;
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseActivityRequest(raw: string | null): ActivityRequest | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || Object.keys(value).length !== 4) return null;
  const { agentId, worktreeId, sessionKey, observedSortAt } = value;
  if (
    typeof agentId !== 'string' ||
    !agentId.trim() ||
    typeof worktreeId !== 'string' ||
    !worktreeId.trim() ||
    typeof sessionKey !== 'string' ||
    !/^[a-f0-9]{16}$/.test(sessionKey) ||
    typeof observedSortAt !== 'number' ||
    !Number.isSafeInteger(observedSortAt) ||
    observedSortAt < 0
  )
    return null;
  return { agentId, worktreeId, sessionKey, observedSortAt };
}

const isBoundedText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

const MAX_ITEM_ID_CHARS = 1024;
const MAX_TICKET_CHARS = 128 * 1024;
/** 答えの口だけの本文の上限。問い4つ × その他 64KiB（JSON の逃がしで2倍まで）= 512KiB と、封筒の余り 128KiB。 */
const MAX_ANSWER_BODY_BYTES = 640 * 1024;
const ANSWER_INTENT = '/api/answer/intent';
const ANSWER_CONFIRM = '/api/answer/confirm';
const APPROVAL_INTENT = '/api/approval/intent';
const APPROVAL_CONFIRM = '/api/approval/confirm';
const MAX_OPTION_ID_CHARS = 1024;

const MAX_CALL_ID_CHARS = 1024;
const isTargetFingerprint = (value: unknown): boolean => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);

/** 答えと承認の意図に共通の `{agent, prompt: {itemId, revision}, target?}` の検査。鍵は keys のほかを許さない。 */
function parsePromptIntent(
  body: unknown,
  keys: readonly string[],
): {
  agent: string;
  prompt: { itemId: string; revision: number };
  target?: string;
  body: Record<string, unknown>;
} | null {
  if (!isRecord(body) || Object.keys(body).some((k) => !['agent', 'prompt', 'target', ...keys].includes(k)))
    return null;
  const prompt = body.prompt;
  if (
    !isBoundedText(body.agent, MAX_AGENT_CHARS) ||
    !isRecord(prompt) ||
    Object.keys(prompt).length !== 2 ||
    !isBoundedText(prompt.itemId, MAX_ITEM_ID_CHARS) ||
    !Number.isSafeInteger(prompt.revision) ||
    (prompt.revision as number) <= 0 ||
    ('target' in body && !isTargetFingerprint(body.target))
  )
    return null;
  return {
    agent: body.agent,
    prompt: { itemId: prompt.itemId, revision: prompt.revision as number },
    ...('target' in body ? { target: body.target as string } : {}),
    body,
  };
}

type AnswerIntentBody =
  | { agent: string; prompt: { itemId: string; revision: number }; answers: unknown[]; target?: string }
  | { agent: string; callId: string; answers: unknown[]; target?: string };

/**
 * 答えの意図。`{agent, prompt: {itemId, revision}, answers, target?}`（構造化 Chat の質問）か、
 * `{agent, callId, answers, target?}`（端末の質問と後の発言の質問）。prompt と callId はちょうど片方。答えの中身はサービスが確かめる。
 */
function parseAnswerIntent(body: unknown): AnswerIntentBody | null {
  if (!isRecord(body) || 'prompt' in body === 'callId' in body || !Array.isArray(body.answers)) return null;
  if ('callId' in body) {
    if (
      Object.keys(body).some((k) => !['agent', 'callId', 'answers', 'target'].includes(k)) ||
      !isBoundedText(body.agent, MAX_AGENT_CHARS) ||
      !isBoundedText(body.callId, MAX_CALL_ID_CHARS) ||
      ('target' in body && !isTargetFingerprint(body.target))
    )
      return null;
    return {
      agent: body.agent,
      callId: body.callId,
      answers: body.answers,
      ...('target' in body ? { target: body.target as string } : {}),
    };
  }
  const parsed = parsePromptIntent(body, ['answers']);
  if (!parsed) return null;
  const { body: raw, ...rest } = parsed;
  return { ...rest, answers: raw.answers as unknown[] };
}

/** 端末の承認の同一性（terminal-approval.ts の terminalApprovalId）。 */
const TERMINAL_APPROVAL_ID = /^ta_[0-9a-f]{20}$/;

type ApprovalIntentBody = {
  agent: string;
  optionId: string;
  confirmPersistent?: boolean;
  target?: string;
} & ({ prompt: { itemId: string; revision: number } } | { promptId: string });

/**
 * 承認の意図。構造化 Chat は `{agent, prompt: {itemId, revision}, optionId, confirmPersistent?, target?}`、
 * 端末は `{agent, promptId, optionId, confirmPersistent?, target?}`（prompt と promptId はちょうど片方）。選択肢はサービスが確かめる。
 */
function parseApprovalIntent(body: unknown): ApprovalIntentBody | null {
  const options = (raw: Record<string, unknown>) => {
    if (!isBoundedText(raw.optionId, MAX_OPTION_ID_CHARS)) return null;
    if ('confirmPersistent' in raw && typeof raw.confirmPersistent !== 'boolean') return null;
    return {
      optionId: raw.optionId,
      ...('confirmPersistent' in raw ? { confirmPersistent: raw.confirmPersistent as boolean } : {}),
    };
  };
  if (isRecord(body) && 'promptId' in body) {
    if (
      Object.keys(body).some((k) => !['agent', 'promptId', 'optionId', 'confirmPersistent', 'target'].includes(k)) ||
      !isBoundedText(body.agent, MAX_AGENT_CHARS) ||
      typeof body.promptId !== 'string' ||
      !TERMINAL_APPROVAL_ID.test(body.promptId) ||
      ('target' in body && !isTargetFingerprint(body.target))
    )
      return null;
    const chosen = options(body);
    if (!chosen) return null;
    return {
      agent: body.agent,
      promptId: body.promptId,
      ...chosen,
      ...('target' in body ? { target: body.target as string } : {}),
    };
  }
  const parsed = parsePromptIntent(body, ['optionId', 'confirmPersistent']);
  if (!parsed) return null;
  const { body: raw, ...rest } = parsed;
  const chosen = options(raw);
  return chosen ? { ...rest, ...chosen } : null;
}

/** 承認の確定 `{ticket, optionId}`。 */
function parseApprovalConfirm(body: unknown): { ticket: string; optionId: string } | null {
  if (!isRecord(body) || Object.keys(body).some((k) => k !== 'ticket' && k !== 'optionId')) return null;
  if (!isBoundedText(body.ticket, MAX_TICKET_CHARS) || !isBoundedText(body.optionId, MAX_OPTION_ID_CHARS)) return null;
  return { ticket: body.ticket, optionId: body.optionId };
}

/** 答えの確定 `{ticket, answers}`。 */
function parseAnswerConfirm(body: unknown): { ticket: string; answers: unknown[] } | null {
  if (!isRecord(body) || Object.keys(body).some((k) => k !== 'ticket' && k !== 'answers')) return null;
  if (!isBoundedText(body.ticket, MAX_TICKET_CHARS) || !Array.isArray(body.answers)) return null;
  return { ticket: body.ticket, answers: body.answers };
}

/** `{ worktree, agent? }` だけを受ける。 */
function parseOpenRequest(text: string): OpenRequest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || Object.keys(parsed).some((k) => k !== 'worktree' && k !== 'agent')) return null;
  if (!isBoundedText(parsed.worktree, MAX_WORKTREE_CHARS)) return null;
  if (parsed.agent === undefined) return { worktree: parsed.worktree };
  if (!isBoundedText(parsed.agent, MAX_AGENT_CHARS)) return null;
  return { worktree: parsed.worktree, agent: parsed.agent };
}

/**
 * 画面の CSP。埋め込みは SpecDock のオリジンだけに許す（なければ 'none'）。inline の script と style は許さない。
 * frameAncestors は、呼び手が画面ごとに決めた値（frameSelf の画面は 'self' を先頭に足した値）。
 */
function pagePolicy(page: 'index' | 'embed', frameAncestors: string): string {
  const common = ["base-uri 'none'", `frame-ancestors ${frameAncestors}`];
  if (page === 'index') return ["default-src 'self'", "form-action 'self'", ...common].join('; ');
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "form-action 'none'",
    ...common,
  ].join('; ');
}

export function createAppHandler(options: AppOptions = {}): (req: IncomingMessage, res: ServerResponse) => void {
  const readOrigins = new Set(options.readOrigins ?? []);
  const firstSeen = new FirstSeenStartTimes();
  // 束 → 頂点の対応表と最後の A3〜A6 の判定。app の生存の間に1つ。メモリだけに持つ。
  const bundleOwners = new BundleOwners();
  const verdictMemo = new ApexVerdictMemo();

  /** Run の木と一覧の読み。内部の値があれば、頂点の一覧と同じ対応表で束の頂点を結ぶ（iss-00082 D-03）。 */
  async function runsRead(source: StateSource): Promise<{ state: StateDocument; bundles?: RunBundleInput }> {
    if (!source.snapshotWithExtras) return { state: await source.snapshot() };
    const now = Date.now();
    const { state, extras, generation } = await source.snapshotWithExtras();
    bundleOwners.sweep(state, extras, generation, now);
    return { state, bundles: { extras, owners: bundleOwners, now } };
  }
  const frameAncestors = readOrigins.size > 0 ? [...readOrigins].join(' ') : "'none'";
  const frameAncestorsWithSelf = ["'self'", ...readOrigins].join(' ');
  const webDir = options.webDir ?? DEFAULT_WEB_DIR;
  const tokens = options.tokens ?? new TokenStore();

  const selfHosts = (req: IncomingMessage): Set<string> => {
    const port = req.socket.localPort;
    return new Set([`127.0.0.1:${port}`, `localhost:${port}`, ...(options.extraHosts ?? [])]);
  };

  /** 読み取りの CORS。通すなら付ける見出し、拒むなら null。 */
  const readAccess = (req: IncomingMessage): Headers | null => {
    const origin = req.headers.origin;
    const vary = { vary: 'Origin' };
    if (origin === undefined || origin === `http://${req.headers.host}`) return vary;
    if (readOrigins.has(origin)) return { ...vary, 'access-control-allow-origin': origin };
    return null;
  };

  /** 書き込みの守り（同じオリジンの JSON とトークン）。通らなければ応答を送って false。 */
  const guardWrite = (req: IncomingMessage, res: ServerResponse, method: 'POST' | 'PUT'): boolean => {
    const same = checkSameOriginWrite(req, method);
    if (!same.ok) {
      sendRejection(res, same);
      return false;
    }
    const token = checkToken(req, tokens);
    if (!token.ok) {
      sendRejection(res, token);
      return false;
    }
    return true;
  };

  async function handleSettings(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!guardWrite(req, res, 'PUT')) return;
    if (!options.settings) {
      sendError(res, 503, 'settings_unavailable');
      return;
    }
    const raw = await readBody(req, MAX_SETTINGS_BODY_BYTES);
    if (raw === null) {
      sendError(res, 400, 'body_too_large');
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      sendError(res, 400, 'invalid_json');
      return;
    }
    const selection = isRecord(body)
      ? checkSelection(body.selected)
      : ({ ok: false, message: 'body must be an object with selected' } as const);
    if (!selection.ok) {
      sendJson(res, 400, { ok: false, error: 'invalid_selection', message: selection.message });
      return;
    }
    try {
      await options.settings.saveSelected(selection.selected);
    } catch (error) {
      sendError(res, 500, error instanceof Error ? error.message : 'cannot save settings');
      return;
    }
    sendJson(res, 200, { ok: true, selected: options.settings.selected, settings: options.settings.info });
  }

  async function handleOpen(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!guardWrite(req, res, 'POST')) return;
    const raw = await readBody(req, MAX_OPEN_BODY_BYTES);
    if (raw === null) {
      sendError(res, 413, 'payload_too_large');
      return;
    }
    const request = parseOpenRequest(raw);
    if (!request) {
      sendError(res, 400, 'invalid_request');
      return;
    }
    if (!options.open) {
      sendError(res, 503, 'open_unavailable');
      return;
    }
    const outcome = await options.open(request, req.socket.remoteAddress);
    sendJson(res, outcome.ok ? 200 : (OPEN_ERROR_STATUS[outcome.error] ?? 502), outcome);
  }

  let rejectedCounts: Record<string, number> = {};
  let lastRejectionLog = -Infinity;

  async function handleSend(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const service = options.send;
    const pathname = url.pathname;
    const answering = pathname === ANSWER_INTENT || pathname === ANSWER_CONFIRM;
    const approving = pathname === APPROVAL_INTENT || pathname === APPROVAL_CONFIRM;
    const writing = answering || approving || pathname === '/api/send/intent' || pathname === '/api/send/confirm';
    const reject = (status: number, error: string): void => {
      sendError(res, status, error);
      if (![401, 403, 405, 413, 415].includes(status)) return;
      const route = writing || pathname === '/api/send/status' ? pathname : '/api/send/:operationId';
      const key = `${route}:${error}`;
      rejectedCounts[key] = (rejectedCounts[key] ?? 0) + 1;
      const now = (options.sendGuard?.now ?? Date.now)();
      if (now - lastRejectionLog >= 60_000) {
        (options.sendGuard?.log ?? ((counts) => console.log(JSON.stringify(counts))))({ ...rejectedCounts });
        rejectedCounts = {};
        lastRejectionLog = now;
      }
    };
    if (writing) {
      const same = checkSameOriginWrite(req, 'POST');
      if (!same.ok) return reject(same.status, same.error);
      const token = checkToken(req, tokens);
      if (!token.ok) return reject(token.status, token.error);
    }
    if (!writing) {
      if (req.method !== 'GET') return reject(405, 'method_not_allowed');
      const site = req.headers['sec-fetch-site'];
      if (
        (req.headers.origin !== undefined && req.headers.origin !== `http://${req.headers.host}`) ||
        (site !== undefined && site !== 'same-origin' && site !== 'none')
      )
        return reject(403, 'forbidden_origin');
    }
    if (!service) return sendError(res, 503, 'unreachable');
    if (writing) {
      const raw = await readBody(req, answering ? MAX_ANSWER_BODY_BYTES : 128 * 1024);
      if (raw === null) return reject(413, 'payload_too_large');
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return sendError(res, 400, 'invalid_request');
      }
      if (answering) {
        const answerIntent = service.answerIntent?.bind(service);
        const answerConfirm = service.answerConfirm?.bind(service);
        if (!answerIntent || !answerConfirm) return sendError(res, 503, 'unreachable');
        const intent = pathname === ANSWER_INTENT ? parseAnswerIntent(body) : null;
        const confirm = pathname === ANSWER_CONFIRM ? parseAnswerConfirm(body) : null;
        if (!intent && !confirm) return sendError(res, 400, 'invalid_request');
        const answer = intent
          ? await answerIntent(intent)
          : await answerConfirm(confirm as { ticket: string; answers: unknown[] });
        if (!answer.ok) return sendJson(res, SEND_ERROR_STATUS[answer.error], answer);
        const { ok: _ok, ...result } = answer;
        return sendJson(res, 200, result);
      }
      if (approving) {
        const approvalIntent = service.approvalIntent?.bind(service);
        const approvalConfirm = service.approvalConfirm?.bind(service);
        if (!approvalIntent || !approvalConfirm) return sendError(res, 503, 'unreachable');
        const intent = pathname === APPROVAL_INTENT ? parseApprovalIntent(body) : null;
        const confirm = pathname === APPROVAL_CONFIRM ? parseApprovalConfirm(body) : null;
        if (!intent && !confirm) return sendError(res, 400, 'invalid_request');
        const answer = intent
          ? await approvalIntent(intent)
          : await approvalConfirm(confirm as { ticket: string; optionId: string });
        if (!answer.ok) return sendJson(res, SEND_ERROR_STATUS[answer.error], answer);
        const { ok: _ok, ...result } = answer;
        return sendJson(res, 200, result);
      }
      const key = pathname === '/api/send/intent' ? 'agent' : 'ticket';
      if (
        !isRecord(body) ||
        Object.keys(body).some((k) => k !== key && k !== 'text' && !(key === 'agent' && k === 'target')) ||
        !isBoundedText(body[key], key === 'agent' ? MAX_AGENT_CHARS : 128 * 1024) ||
        typeof body.text !== 'string' ||
        (key === 'agent' &&
          'target' in body &&
          (typeof body.target !== 'string' || !/^[a-f0-9]{32}$/.test(body.target)))
      )
        return sendError(res, 400, 'invalid_request');
      const answer =
        key === 'agent'
          ? await service.intent({
              agent: body[key] as string,
              text: body.text,
              ...('target' in body ? { target: body.target as string } : {}),
            })
          : await service.confirm({ ticket: body[key] as string, text: body.text });
      if (!answer.ok) return sendJson(res, SEND_ERROR_STATUS[answer.error], answer);
      const { ok: _ok, ...result } = answer;
      return sendJson(res, 200, result);
    }
    if (pathname === '/api/send/status') {
      const agent = agentParam(url);
      if (!agent) return sendError(res, 400, 'invalid_request');
      return sendJson(res, 200, await service.status(agent));
    }
    const operationId = pathname.slice('/api/send/'.length);
    if (!/^\d{13}-[a-f0-9]{32}$/.test(operationId)) return sendError(res, 400, 'invalid_request');
    const answer = await service.check(operationId, { query: url.searchParams.get('check') === '1' });
    if (!answer.ok) return sendJson(res, SEND_ERROR_STATUS[answer.error], answer);
    const { ok: _ok, ...result } = answer;
    sendJson(res, 200, result);
  }

  /** `?agent=` の値。なければ null。 */
  const agentParam = (url: URL): string | null => {
    const agent = url.searchParams.get('agent');
    return agent !== null && isBoundedText(agent, MAX_AGENT_CHARS) ? agent : null;
  };

  async function handleTranscript(res: ServerResponse, url: URL): Promise<void> {
    const t = options.transcripts;
    const fail = (error: TranscriptApiError): void => sendError(res, TRANSCRIPT_ERROR_STATUS[error], error);
    if (!t) return fail('transcript_unavailable');
    const agent = agentParam(url);
    const limitText = url.searchParams.get('limit');
    const limit = limitText === null ? DEFAULT_TRANSCRIPT_LIMIT : Number(limitText);
    const beforeText = url.searchParams.get('before');
    const before = beforeText === null ? null : decodeBefore(beforeText);
    if (
      agent === null ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_TRANSCRIPT_LIMIT ||
      (beforeText !== null && before === null)
    ) {
      return fail('invalid_request');
    }
    const resolved = await t.reader.resolve(agent);
    if (!resolved.ok) return fail(resolved.error);
    const target = resolved.target;
    // 前のページは、要求の位置のセッションの鍵が今のセッションと同じときだけ読む（別の会話を混ぜない）。
    if (before && before.key !== target.key) return fail('session_changed');
    const read = await t.reader.read(target, before ? { limit, before: before.position } : { limit });
    if (!read.ok) return fail(read.error);
    const messages = normalizePage(read.page);
    if (!messages) return fail('unknown_shape');
    sendJson(res, 200, buildDocument(target, read.page, messages, new Date()));
  }

  function handleTranscriptEvents(req: IncomingMessage, res: ServerResponse, url: URL): void {
    const t = options.transcripts;
    const agent = agentParam(url);
    if (!t || agent === null) {
      sendError(res, t ? 400 : 503, t ? 'invalid_request' : 'transcript_unavailable');
      return;
    }
    res.writeHead(200, baseHeaders({ 'content-type': 'text/event-stream; charset=utf-8', connection: 'keep-alive' }));
    res.write('retry: 5000\n\n');
    const write = (event: TranscriptEvent): void => {
      const { type, ...data } = event;
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const subscription = t.hub.subscribe(agent, write);
    if (!subscription.ok) {
      write({ type: 'unavailable', error: subscription.error });
      res.end();
      return;
    }
    const keepalive = setInterval(() => res.write(': keepalive\n\n'), SSE_KEEPALIVE_MS);
    keepalive.unref();
    const stop = (): void => {
      clearInterval(keepalive);
      subscription.unsubscribe();
    };
    req.on('close', stop);
    res.on('close', stop);
  }

  /** 古い id（構造化 Chat の ps の paneKey）を、状態でまとめたエージェントの id に置き換えた転送先。転送しないときは null。 */
  async function mergedAgentLocation(url: URL): Promise<string | null> {
    const id = url.searchParams.get('id');
    if (!id?.startsWith('structured-agent-session-') || !options.poller) return null;
    let state: StateDocument;
    try {
      state = await options.poller.snapshot();
    } catch {
      return null;
    }
    const merged = state.agents.find((a) => a.kind === 'chat-tab' && a.paneKey === id);
    if (!merged) return null;
    const params = new URLSearchParams(url.search);
    params.set('id', merged.id);
    return `/embed/agent?${params.toString()}`;
  }

  async function handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const pathname = url.pathname;
    const method = req.method ?? 'GET';
    const runTreeRoute = /^\/api\/runs\/(.*)\/tree$/.exec(pathname);
    const host = checkHost(req, selfHosts(req));
    if (!host.ok) {
      sendRejection(res, host);
      return;
    }
    if (
      pathname.startsWith('/api/send/') ||
      pathname === ANSWER_INTENT ||
      pathname === ANSWER_CONFIRM ||
      pathname === APPROVAL_INTENT ||
      pathname === APPROVAL_CONFIRM
    )
      return handleSend(req, res, url);
    if (pathname.startsWith('/api/')) {
      if (pathname === '/api/health') {
        if (method !== 'GET') sendError(res, 405, 'method_not_allowed');
        else sendJson(res, 200, options.health ? { ok: true, ...options.health() } : { ok: true });
        return;
      }
      if (
        TRANSCRIPT_ROUTES.has(pathname) ||
        pathname === '/api/inbox' ||
        pathname === '/api/runs' ||
        pathname === '/api/monitor' ||
        pathname === '/api/apexes' ||
        runTreeRoute !== null
      ) {
        // 同じオリジンだけ（Origin がないか、自分のオリジン）。CORS を付けない。
        const origin = req.headers.origin;
        if (origin !== undefined && origin !== `http://${req.headers.host}`) {
          sendError(res, 403, 'forbidden_origin');
          return;
        }
        if (method !== 'GET') {
          sendError(res, 405, 'method_not_allowed');
          return;
        }
        if (runTreeRoute !== null) {
          let id: string;
          try {
            id = decodeURIComponent(runTreeRoute[1] ?? '');
          } catch {
            sendError(res, 400, 'invalid_request');
            return;
          }
          if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
            sendError(res, 400, 'invalid_request');
            return;
          }
          if (!options.runs) {
            sendError(res, 503, 'runs_unavailable');
            return;
          }
          options.runs.noteViewer();
          const { state, bundles } = await runsRead(options.runs);
          noteActivity('runs');
          const document = buildRunTree(state, id, bundles);
          if (document === null) sendError(res, 404, 'not_found');
          else sendJson(res, 200, document);
        } else if (pathname === '/api/runs') {
          const project = url.searchParams.get('project');
          if (project !== null && project.length > 512) {
            sendError(res, 400, 'invalid_request');
            return;
          }
          if (!options.runs) {
            sendError(res, 503, 'runs_unavailable');
            return;
          }
          options.runs.noteViewer();
          const { state, bundles } = await runsRead(options.runs);
          noteActivity('runs');
          sendJson(res, 200, buildRunList(state, project, bundles));
        } else if (pathname === '/api/monitor') {
          const snapshot = options.runs?.cachedWithExtras?.();
          if (!snapshot) {
            sendError(res, 503, 'monitor_unavailable');
            return;
          }
          const { state, extras, generation } = snapshot;
          const now = Date.now();
          bundleOwners.sweep(state, extras, generation, now);
          const doc = buildApexList({ state, extras, now, project: null, owners: bundleOwners, memo: verdictMemo });
          sendJson(res, 200, await monitorSnapshot(doc, state, now));
        } else if (pathname === '/api/apexes') {
          const project = url.searchParams.get('project');
          if (project !== null && project.length > 512) {
            sendError(res, 400, 'invalid_request');
            return;
          }
          if (!options.runs) {
            sendError(res, 503, 'apexes_unavailable');
            return;
          }
          options.runs.noteViewer();
          const now = Date.now();
          if (options.runs.snapshotWithExtras) {
            const { state, extras, generation } = await options.runs.snapshotWithExtras();
            bundleOwners.sweep(state, extras, generation, now);
            noteActivity('apex');
            sendJson(res, 200, buildApexList({ state, now, project, extras, owners: bundleOwners, memo: verdictMemo }));
          } else {
            sendJson(res, 200, buildApexList({ state: await options.runs.snapshot(), now, project }));
          }
        } else if (pathname === '/api/inbox') {
          const project = url.searchParams.get('project');
          if (project !== null && project.length > 512) {
            sendError(res, 400, 'invalid_request');
            return;
          }
          if (!options.inbox) {
            sendError(res, 503, 'inbox_unavailable');
            return;
          }
          options.inbox.noteViewer();
          const inputs = await options.inbox.snapshot();
          sendJson(
            res,
            200,
            buildInbox({ ...inputs, now: Date.now(), stallMs: (options.stallMinutes ?? 30) * 60_000, project }),
          );
        } else if (pathname === '/api/transcript') await handleTranscript(res, url);
        else handleTranscriptEvents(req, res, url);
        return;
      }
      if (READ_ROUTES.has(pathname)) {
        const access = readAccess(req);
        if (!access) {
          sendError(res, 403, 'forbidden_origin', { vary: 'Origin' });
          return;
        }
        if (method === 'OPTIONS') {
          res.writeHead(
            204,
            baseHeaders({ ...access, 'access-control-allow-methods': 'GET', 'access-control-max-age': '600' }),
          );
          res.end();
          return;
        }
        if (method !== 'GET') {
          sendError(res, 405, 'method_not_allowed', access);
          return;
        }
        if (pathname === '/api/worktrees/summary') {
          if (!options.poller) {
            sendError(res, 503, 'summary_unavailable', access);
            return;
          }
          options.poller.noteViewer();
          const { state, extras } = options.poller.snapshotWithExtras
            ? await options.poller.snapshotWithExtras()
            : { state: await options.poller.snapshot(), extras: null };
          sendJson(res, 200, buildWorktreeSummary(state, { firstSeen: firstSeen.observe(state), extras }), access);
          return;
        }
        if (pathname === '/api/state') {
          if (!options.poller) {
            sendError(res, 503, 'state_unavailable', access);
            return;
          }
          options.poller.noteViewer();
          sendJson(res, 200, await options.poller.snapshot(), access);
          return;
        }
        if (!options.settings) {
          sendError(res, 503, 'settings_unavailable', access);
          return;
        }
        sendJson(
          res,
          200,
          { fields: FIELDS, selected: options.settings.selected, settings: options.settings.info },
          access,
        );
        return;
      }
      if (pathname === '/api/token') {
        const same = checkSameOriginWrite(req, 'POST');
        if (!same.ok) {
          sendRejection(res, same);
          return;
        }
        await readBody(req, MAX_OPEN_BODY_BYTES);
        sendJson(res, 200, { ok: true, ...tokens.issue() });
        return;
      }
      if (pathname === '/api/settings/fields') {
        await handleSettings(req, res);
        return;
      }
      if (pathname === '/api/activity/read') {
        if (!guardWrite(req, res, 'POST')) return;
        const raw = await readBody(req, 16 * 1024);
        const request = parseActivityRequest(raw);
        if (!request || req.url?.includes('?')) return sendError(res, 400, 'invalid_request');
        const result = (await options.activityRead?.(request)) ?? 'unavailable';
        if (result === 'submitted') sendJson(res, 200, { ok: true, result });
        else
          sendError(res, { target_changed: 409, unavailable: 503, unsupported: 501, unconfirmed: 502 }[result], result);
        return;
      }
      if (pathname === '/api/open') {
        await handleOpen(req, res);
        return;
      }
      sendError(res, 404, 'not_found');
      return;
    }

    let asset = Object.hasOwn(STATIC_FILES, pathname) ? STATIC_FILES[pathname] : undefined;
    const pageRoute = /^\/(runs|projects)\/([^/]+)$/.exec(pathname);
    if (pageRoute) {
      let id = '';
      try {
        id = decodeURIComponent(pageRoute[2] ?? '');
      } catch {
        // 誤ったエンコードは、画面の道として扱わない。
      }
      const isRun = pageRoute[1] === 'runs';
      if (isRun ? /^[A-Za-z0-9_-]{1,128}$/.test(id) : isBoundedText(id, 512)) {
        asset = { file: isRun ? 'run.html' : 'project.html', type: 'text/html; charset=utf-8', page: 'index' };
      }
    }
    if (!asset) {
      sendError(res, 404, 'not_found');
      return;
    }
    let access: Headers = {};
    if (asset.cors === 'read') {
      const allowed = readAccess(req);
      if (allowed === null) {
        sendError(res, 403, 'forbidden_origin');
        return;
      }
      access = allowed;
      if (method === 'OPTIONS') {
        res.writeHead(
          204,
          baseHeaders({
            ...access,
            'access-control-allow-methods': 'GET, HEAD',
            'access-control-max-age': '600',
          }),
        );
        res.end();
        return;
      }
    }
    if (method !== 'GET' && method !== 'HEAD') {
      sendError(res, 405, 'method_not_allowed', access);
      return;
    }
    if (pathname === '/embed/agent') {
      const location = await mergedAgentLocation(url);
      if (location !== null) {
        res.writeHead(302, baseHeaders({ location, 'content-length': '0' }));
        res.end();
        return;
      }
    }
    const content = await readFile(path.join(webDir, asset.file));
    const headers = baseHeaders({ ...access, 'content-type': asset.type, 'content-length': String(content.length) });
    if (asset.page) {
      headers['content-security-policy'] = pagePolicy(
        asset.page,
        asset.frameSelf ? frameAncestorsWithSelf : frameAncestors,
      );
      // no-referrer だと、Fetch の仕様では同じオリジンの POST の Origin が null になりうる（守りが拒む）。
      headers['referrer-policy'] = 'same-origin';
    }
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : content);
  }

  return (req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      sendError(res, 400, 'bad_request');
      return;
    }
    handle(req, res, url).catch(() => {
      if (!res.headersSent) sendError(res, 500, 'internal_error');
      else res.destroy();
    });
  };
}

export function createAppServer(options: AppOptions = {}): Server {
  return createServer(createAppHandler(options));
}
