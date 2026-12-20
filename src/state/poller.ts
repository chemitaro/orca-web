// 共有のポーリング。Orca を読むのはここだけで、要求（/api/state）はキャッシュから正規化して返す。
// 取得元を3つの組に分け、組ごとに間隔と次の時刻を持つ。見る人がいなければ間隔を遅くする。
// 失敗しても、取得元ごとに最後に成功した値を残す。

import { type BotExtras, resolveBotAttribution } from '../apex/bots.ts';
import {
  buildOrchestrationExtras,
  type OrchestrationExtras,
  type RunGatesExtra,
  type RunThreadsExtra,
} from '../apex/extras.ts';
import type { InboxGate, InboxInputs, InboxMessage, MailSnapshot } from '../inbox/model.ts';
import { selectMailRuns } from '../inbox/select-runs.ts';
import type { CapabilityReport } from '../orca/capabilities.ts';
import type { BotReader, BotTable } from '../orca/read-bots.ts';
import type { ChatOptionsReader, ChatOptionsResult } from '../orca/read-chat-options.ts';
import type { MailReader } from '../orca/read-mail.ts';
import type {
  OrcaLaunch,
  OrcaPsWorktree,
  OrcaRun,
  OrcaTabSnapshot,
  OrcaTask,
  OrcaWorker,
  SourceError,
  SourceName,
  SourceRead,
  StateReader,
} from '../orca/read-state.ts';
import { SOURCE_NAMES } from '../orca/read-state.ts';
import type { ThreadReader } from '../orca/read-threads.ts';
import { noteActivity } from '../watchdog.ts';
import { BellMemory } from './bells.ts';
import { ChatOptionsCache, type ChatSession } from './chat-options-cache.ts';
import type { Connection, StateDocument } from './model.ts';
import {
  type NormalizeSources,
  needsLaunch,
  normalizeState,
  type SourceSnapshot,
  STALE_FACTOR,
  terminalTabIdentity,
} from './normalize.ts';

export type PollGroup = 'fast' | 'orchestration' | 'slow';
export type Intervals = Record<PollGroup, number>;

export const ACTIVE_INTERVALS: Intervals = { fast: 5_000, orchestration: 10_000, slow: 60_000 };
export const IDLE_INTERVALS: Intervals = { fast: 30_000, orchestration: 30_000, slow: 120_000 };
/** 最後の要求からこの時間を過ぎたら、見る人がいないとみなす。 */
export const VIEWER_WINDOW_MS = 60_000;
const TICK_MS = 1_000;
const CONCURRENCY = 4;
/** やり取りと門の読み（iss-00098）の同時の数。 */
const ATTENTION_CONCURRENCY = 2;
const MAX_LAUNCH_READS_PER_CYCLE = 30;
const MAX_LAUNCH_CACHE = 2_000;
/** Bot の一覧の成功を使う期間（iss-00124 D-02）。これ以上たてば使わない。 */
export const BOT_TABLE_MAX_AGE_MS = 120_000;
const SETTLED_TASK_STATES = new Set(['completed', 'failed', 'cancelled']);

const GROUPS: readonly PollGroup[] = ['fast', 'orchestration', 'slow'];
const GROUP_OF: Record<SourceName, PollGroup> = {
  tabs: 'fast',
  worktreePs: 'fast',
  terminals: 'fast',
  runs: 'orchestration',
  tasks: 'orchestration',
  workers: 'orchestration',
  workerLaunch: 'orchestration',
  chatOptions: 'fast',
  repos: 'slow',
  worktrees: 'slow',
};

/** 接続の判定（組の全取得元の失敗）に数えない取得元。chatOptions は表示の値だけ（iss-00114 R-06）。 */
const CONNECTION_EXCLUDED: ReadonlySet<SourceName> = new Set(['chatOptions']);

/** 同じ読みの状態の文書と内部の値。generation は読み終えるたびに増える。 */
export interface StateWithExtras {
  state: StateDocument;
  extras: OrchestrationExtras;
  generation: number;
}

export interface StatePollerOptions {
  reader: StateReader;
  mailReader?: MailReader;
  /** 頂点の一覧のための、Run のやり取りの読み（iss-00098）。なければ読まない（Orca の印を信じる）。 */
  threadReader?: ThreadReader;
  /** 構造化 Chat の今の設定の読み（iss-00114）。なければ読まず、chatOptions は unavailable。 */
  chatOptions?: ChatOptionsReader;
  /** 指揮の画面の Bot の札のための Bot の一覧の読み（iss-00124）。なければ読まない。 */
  bots?: BotReader;
  /** 機能の確かめ（CapabilityCache.get など）。1回の読みの間に1回だけ呼ぶ。 */
  capabilities: () => Promise<CapabilityReport>;
  now?: () => number;
  activeIntervals?: Intervals;
  idleIntervals?: Intervals;
  viewerWindowMs?: number;
}

interface Snap {
  activityIncomplete?: boolean;
  data: unknown;
  fetchedAt: number | null;
  lastSuccessAt: number | null;
  error: SourceError | null;
  truncated: boolean;
}

interface RunTasks {
  tasks: OrcaTask[];
  fetchedAt: number;
  settled: boolean;
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T);
    }
  });
  await Promise.all(workers);
  return results;
}

/** 読み手の例外を、取得元の誤りに変える。 */
async function guard<T>(read: () => Promise<SourceRead<T>>): Promise<SourceRead<T>> {
  try {
    return await read();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: { kind: 'exception', message: message.slice(0, 300) } };
  }
}

export class StatePoller {
  readonly #reader: StateReader;
  readonly #mailReader: MailReader | undefined;
  readonly #threadReader: ThreadReader | undefined;
  readonly #chatOptionsReader: ChatOptionsReader | undefined;
  readonly #chatOptions = new ChatOptionsCache();
  /** 頂点のベルの判定の記憶（iss-00120 D-02）。 */
  readonly #bells = new BellMemory();
  /** 最後の orchestration の読みの世代で読んだ、やり取りと門（iss-00098 D-02）。読むたびに置き換える。 */
  #threads = new Map<string, RunThreadsExtra>();
  #gates = new Map<string, RunGatesExtra>();
  /** Bot の一覧の読み（iss-00124 D-02）。周回番号と runtime で古い完了を捨てる。 */
  readonly #botReader: BotReader | undefined;
  #botCycle = 0;
  #botInflight = false;
  #bots: { table: BotTable; at: number } | null = null;
  /** 最後に見た capability の runtimeId。undefined はまだ見ていない。 */
  #runtimeId: string | null | undefined;
  #lastInboxViewerAt: number | null = null;
  readonly #runMail = new Map<string, { messages: InboxMessage[]; gates: InboxGate[] }>();
  #mail: MailSnapshot = {
    messages: [],
    gates: [],
    fetchedAt: null,
    lastSuccessAt: null,
    stale: true,
    error: null,
    runsRead: 0,
    runsFailed: 0,
  };
  readonly #capabilities: () => Promise<CapabilityReport>;
  readonly #now: () => number;
  readonly #active: Intervals;
  readonly #idle: Intervals;
  readonly #viewerWindowMs: number;

  readonly #sources = {} as Record<SourceName, Snap>;
  readonly #next: Record<PollGroup, number> = { fast: 0, orchestration: 0, slow: 0 };
  readonly #last: Record<PollGroup, number | null> = { fast: null, orchestration: null, slow: null };
  readonly #inflight: Record<PollGroup, Promise<void> | null> = { fast: null, orchestration: null, slow: null };
  readonly #runTasks = new Map<string, RunTasks>();
  readonly #launches = new Map<string, OrcaLaunch>();
  #lastViewerAt: number | null = null;
  #connection: Connection = { state: 'starting', reason: null, checkedAt: null };
  #orca: StateDocument['orca'] = null;
  /** 一度でも読み終えた組。 */
  readonly #completed = new Set<PollGroup>();
  #timer: NodeJS.Timeout | null = null;
  /** 読みの世代。組の読みが終わるたびに増える。 */
  #generation = 0;

  constructor(options: StatePollerOptions) {
    this.#reader = options.reader;
    this.#mailReader = options.mailReader;
    this.#threadReader = options.threadReader;
    this.#chatOptionsReader = options.chatOptions;
    this.#botReader = options.bots;
    this.#capabilities = options.capabilities;
    this.#now = options.now ?? Date.now;
    this.#active = options.activeIntervals ?? ACTIVE_INTERVALS;
    this.#idle = options.idleIntervals ?? IDLE_INTERVALS;
    this.#viewerWindowMs = options.viewerWindowMs ?? VIEWER_WINDOW_MS;
    for (const name of SOURCE_NAMES) {
      this.#sources[name] = { data: null, fetchedAt: null, lastSuccessAt: null, error: null, truncated: false };
    }
  }

  /** 1秒ごとに tick() を呼ぶ。 */
  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      this.tick().catch(() => {});
    }, TICK_MS);
    this.#timer.unref();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#discardBots();
  }

  /** 見る人がいることを知らせる（/api/state の要求ごと）。見る人が戻ったら、間隔をすぐ元に戻す。 */
  noteViewer(): void {
    const wasViewing = this.#viewing();
    this.#lastViewerAt = this.#now();
    if (wasViewing) return;
    for (const g of GROUPS) {
      const last = this.#last[g];
      if (last !== null) this.#next[g] = Math.min(this.#next[g], last + this.#active[g]);
    }
  }

  /** 期限の来た組を読む。 */
  async tick(): Promise<void> {
    noteActivity('poll');
    const now = this.#now();
    const due = GROUPS.filter((g) => now >= this.#next[g]);
    if (due.length === 0) return;
    const capabilities = this.#capabilityOnce();
    await Promise.all(due.map((g) => this.#refresh(g, capabilities)));
  }

  /** 正規化した文書。まだ読み終えていない組があれば、その最初の読み（途中なら、その読み）を待つ。 */
  async snapshot(): Promise<StateDocument> {
    const pending = GROUPS.filter((g) => !this.#completed.has(g));
    if (pending.length > 0) {
      const capabilities = this.#capabilityOnce();
      await Promise.all(pending.map((g) => this.#refresh(g, capabilities)));
    }
    return this.snapshotSync();
  }

  /** snapshot() と同じ文書に、頂点の一覧のための内部の値と読みの世代を添える。`/api/state` は使わない。 */
  async snapshotWithExtras(): Promise<StateWithExtras> {
    await this.snapshot();
    return this.cachedWithExtras();
  }

  /** 監視画面用。初回の取得も閲覧者の登録も行わない。 */
  cachedWithExtras(): StateWithExtras {
    const state = this.snapshotSync();
    return {
      state,
      extras: buildOrchestrationExtras({
        runs: this.#sources.runs.data as OrcaRun[] | null,
        tasks: this.#sources.tasks.data as OrcaTask[] | null,
        workers: this.#sources.workers.data as OrcaWorker[] | null,
        threads: this.#threads,
        gates: this.#gates,
        bells: this.#bells.resolve({
          agents: state.agents,
          ps: this.#sources.worktreePs.data as OrcaPsWorktree[] | null,
          psFresh: !state.sources.worktreePs.stale,
          tabs: this.#sources.tabs.data as OrcaTabSnapshot[] | null,
        }),
        bots: this.#botExtras(state),
      }),
      generation: this.#generation,
    };
  }

  /**
   * 状態の文書と同じ同期の区間で、接続中かつ ps が新しく完全なときだけ、Bot の帰属を決める（iss-00124 D-02）。
   * 表がない、120 秒以上たった、ps が古い・切れた・activity が欠けたときは undefined。tabs の読みの完全さを tabsComplete に添える。
   */
  #botExtras(state: StateDocument): BotExtras | undefined {
    const bots = this.#bots;
    if (!bots || this.#now() - bots.at >= BOT_TABLE_MAX_AGE_MS) return undefined;
    const ps = this.#sources.worktreePs;
    if (state.connection.state !== 'connected' || state.sources.worktreePs.stale) return undefined;
    if (ps.data === null || ps.truncated || ps.activityIncomplete || ps.error !== null) return undefined;
    const tabs = this.#sources.tabs;
    const tabsComplete = tabs.data !== null && !tabs.truncated && !tabs.activityIncomplete && tabs.error === null;
    return resolveBotAttribution(ps.data as OrcaPsWorktree[], bots.table, tabsComplete);
  }

  #discardBots(): void {
    this.#bots = null;
    this.#botCycle++;
  }

  /** slow の周回ごとに1回、Bot の一覧の読みを始める。待たない。読みの途中なら重ねない。 */
  #startBots(): void {
    const reader = this.#botReader;
    if (!reader || this.#botInflight) return;
    this.#botInflight = true;
    const cycle = ++this.#botCycle;
    const runtimeId = this.#runtimeId;
    const done = (table: BotTable | null) => {
      this.#botInflight = false;
      if (cycle !== this.#botCycle || runtimeId !== this.#runtimeId) return;
      this.#bots = table ? { table, at: this.#now() } : null;
    };
    reader().then(done, () => done(null));
  }

  noteInboxViewer(): void {
    const wasViewing = this.#inboxViewing();
    this.#lastInboxViewerAt = this.#now();
    this.noteViewer();
    if (!wasViewing) this.#next.orchestration = Math.min(this.#next.orchestration, this.#now());
  }

  async inboxSnapshot(): Promise<InboxInputs> {
    await this.snapshot();
    if (this.#inboxViewing() && this.#now() >= this.#next.orchestration) {
      await this.#refresh('orchestration', this.#capabilityOnce());
    }
    const lastWords = new Map<string, string>();
    const tabs = (this.#sources.tabs.data as OrcaTabSnapshot[] | null) ?? [];
    for (const snapshot of tabs)
      for (const tab of snapshot.tabs) {
        if (tab.type !== 'terminal') continue;
        const { id } = terminalTabIdentity(tab);
        const message = tab.agentStatus?.lastAssistantMessage;
        if (id && message) lastWords.set(id, message);
      }
    const last = this.#mail.lastSuccessAt === null ? null : Date.parse(this.#mail.lastSuccessAt);
    return {
      state: this.snapshotSync(),
      mail: {
        ...this.#mail,
        stale:
          last === null ||
          this.#mail.error !== null ||
          this.#now() - last > this.#interval('orchestration') * STALE_FACTOR,
      },
      lastWords,
    };
  }

  /** 既読の照合だけに使う。正規化で集約される前の行を同時に参照する。 */
  activitySnapshot() {
    return {
      state: this.snapshotSync(),
      incomplete: [this.#sources.tabs, this.#sources.worktreePs, this.#sources.workers].some(
        (s) => s.activityIncomplete,
      ),
      ps: this.#sources.worktreePs.data as OrcaPsWorktree[] | null,
      tabs: this.#sources.tabs.data as OrcaTabSnapshot[] | null,
      workers: this.#sources.workers.data as OrcaWorker[] | null,
    };
  }

  /** 待たずに、今のキャッシュから正規化する。 */
  snapshotSync(): StateDocument {
    noteActivity('snapshot');
    const snap = <T>(name: SourceName): SourceSnapshot<T> => {
      const s = this.#sources[name];
      return {
        data: s.data as T | null,
        fetchedAt: s.fetchedAt,
        lastSuccessAt: s.lastSuccessAt,
        error: s.error,
        truncated: s.truncated,
        intervalMs: this.#interval(GROUP_OF[name]),
      };
    };
    const sources = {} as Record<SourceName, SourceSnapshot<unknown>>;
    for (const name of SOURCE_NAMES) sources[name] = snap(name);
    return normalizeState({
      now: this.#now(),
      connection: this.#connection,
      orca: this.#orca,
      sources: sources as unknown as NormalizeSources,
    });
  }

  #inboxViewing(): boolean {
    return this.#lastInboxViewerAt !== null && this.#now() - this.#lastInboxViewerAt <= this.#viewerWindowMs;
  }

  #viewing(): boolean {
    return this.#lastViewerAt !== null && this.#now() - this.#lastViewerAt <= this.#viewerWindowMs;
  }

  #interval(g: PollGroup): number {
    return this.#viewing() ? this.#active[g] : this.#idle[g];
  }

  #capabilityOnce(): () => Promise<CapabilityReport | null> {
    let promise: Promise<CapabilityReport | null> | null = null;
    return () => {
      promise ??= this.#capabilities().catch(() => null);
      return promise;
    };
  }

  #refresh(g: PollGroup, capabilities: () => Promise<CapabilityReport | null>): Promise<void> {
    const inflight = this.#inflight[g];
    if (inflight) return inflight;
    const started = this.#now();
    this.#last[g] = started;
    const run = (async () => {
      try {
        await this.#read(g, started, capabilities);
        if (g === 'orchestration' && this.#inboxViewing()) await this.#readMail(started);
      } finally {
        this.#completed.add(g);
        this.#generation++;
        this.#next[g] = started + this.#interval(g);
        this.#inflight[g] = null;
      }
    })();
    this.#inflight[g] = run;
    return run;
  }

  #record<T>(name: SourceName, at: number, result: SourceRead<T>): void {
    const s = this.#sources[name];
    s.fetchedAt = at;
    if (result.ok) {
      s.data = result.data;
      s.lastSuccessAt = at;
      s.error = null;
      s.truncated = result.truncated;
      s.activityIncomplete = result.activityIncomplete === true;
    } else {
      s.error = result.error;
    }
  }

  #fail(names: readonly SourceName[], at: number, error: SourceError): void {
    for (const name of names) this.#record(name, at, { ok: false, error });
  }

  async #read(g: PollGroup, at: number, capabilities: () => Promise<CapabilityReport | null>): Promise<void> {
    const names = SOURCE_NAMES.filter((n) => GROUP_OF[n] === g);
    const report = await capabilities();
    const checkedAt = new Date(at).toISOString();
    if (!report) {
      this.#connection = { state: 'unreachable', reason: 'capability check failed', checkedAt };
      this.#fail(names, at, { kind: 'unreachable', message: 'capability check failed' });
      this.#discardBots();
      return;
    }
    if (this.#runtimeId !== undefined && report.runtimeId !== this.#runtimeId) this.#discardBots();
    this.#runtimeId = report.runtimeId;
    this.#orca = {
      appVersion: report.appVersion,
      cliVersion: report.cliVersion,
      features: { readState: report.features.readState.available, readTabs: report.features.readTabs.available },
    };
    if (report.connection.state !== 'connected') {
      this.#connection = { state: 'unreachable', reason: report.connection.reason, checkedAt };
      this.#fail(names, at, { kind: 'unreachable', message: report.connection.reason });
      this.#discardBots();
      return;
    }
    const readState = report.features.readState;
    const cliNames = names.filter((n) => n !== 'tabs' && n !== 'chatOptions');
    const unavailable = (feature: string, missing: string[]): SourceError => ({
      kind: 'unavailable',
      message: `${feature} is not available (${missing.join(', ') || 'unknown'})`,
    });
    if (!readState.available) this.#fail(cliNames, at, unavailable('readState', readState.missing));
    if (g === 'slow') {
      if (readState.available) this.#startBots();
      else this.#discardBots();
    }

    if (g === 'fast') {
      const readTabs = report.features.readTabs;
      // tabs と worktreePs は両方を読み終えてから同じ時刻で記録する。片方だけ新しい間を作らない（既読の照合。iss-00122 S-06）。
      const tabs = readTabs.available ? guard(() => this.#reader.tabs()) : null;
      if (!readTabs.available) this.#fail(['tabs', 'chatOptions'], at, unavailable('readTabs', readTabs.missing));
      const ps = readState.available ? guard(() => this.#reader.worktreePs()) : null;
      const terminals = readState.available
        ? guard(() => this.#reader.terminals()).then((r) => this.#record('terminals', at, r))
        : null;
      const [tabsResult, psResult] = await Promise.all([tabs, ps]);
      if (tabsResult) this.#record('tabs', at, tabsResult);
      if (psResult) {
        this.#record('worktreePs', at, psResult);
        if (psResult.ok && this.#freshFast(at)) this.#bells.record(psResult.data);
      }
      await terminals;
      this.#pruneBells(at);
      if (readTabs.available) await this.#readChatOptions(at);
    } else if (readState.available && g === 'slow') {
      await Promise.all([
        guard(() => this.#reader.repos()).then((r) => this.#record('repos', at, r)),
        guard(() => this.#reader.worktrees()).then((r) => this.#record('worktrees', at, r)),
      ]);
    } else if (readState.available && g === 'orchestration') {
      await this.#readOrchestration(at);
    }

    // 機能の欠け（unavailable）は接続の失敗に数えない。
    const counted = names.filter((n) => !CONNECTION_EXCLUDED.has(n));
    const failed = counted
      .map((n) => this.#sources[n])
      .filter((s) => s.fetchedAt === at && s.error !== null && s.error.kind !== 'unavailable');
    const allFailed = failed.length === counted.length;
    const firstError = failed[0]?.error;
    this.#connection =
      allFailed && firstError
        ? { state: 'unreachable', reason: `${firstError.kind}: ${firstError.message}`, checkedAt }
        : { state: 'connected', reason: null, checkedAt };
  }

  /** fast の組の at に成功した読みが、今まだ新しいか（normalizeState の stale と同じ規則）。 */
  #freshFast(at: number): boolean {
    return this.#now() - at <= STALE_FACTOR * this.#interval('fast');
  }

  /** この周回で ps と tabs の両方を全件・新しいうちに読めたときだけ、両方から消えた鍵のベルの記憶を捨てる（iss-00120 D-02）。 */
  #pruneBells(at: number): void {
    const full = (s: Snap) =>
      s.fetchedAt === at && s.lastSuccessAt === at && s.error === null && !s.truncated && this.#freshFast(at);
    const ps = this.#sources.worktreePs;
    const tabs = this.#sources.tabs;
    if (full(ps) && full(tabs)) this.#bells.prune(ps.data as OrcaPsWorktree[], tabs.data as OrcaTabSnapshot[]);
  }

  /**
   * 今あるタブの構造化 Chat のセッションの今の設定を読む（iss-00114 D-02）。tabs を読み終えた後に呼ぶ。
   * 読むのは ChatOptionsCache が選んだ 20 まで、同時 4 まで。失敗はタブの結果を変えない。
   * 毎周 fetchedAt を記録し、その周に失敗がなければ lastSuccessAt も記録する。error はその周の最初の失敗。
   */
  async #readChatOptions(at: number): Promise<void> {
    const s = this.#sources.chatOptions;
    s.fetchedAt = at;
    const reader = this.#chatOptionsReader;
    if (!reader) {
      s.error = { kind: 'unavailable', message: 'chat options reader not configured' };
      return;
    }
    const sessions = new Map<string, ChatSession>();
    for (const snapshot of (this.#sources.tabs.data as OrcaTabSnapshot[] | null) ?? [])
      for (const tab of snapshot.tabs)
        if (tab.type === 'agent-session' && tab.sessionId && !sessions.has(tab.sessionId))
          sessions.set(tab.sessionId, { sessionId: tab.sessionId, chatState: tab.chatState });
    const cache = this.#chatOptions;
    cache.retain(sessions.keys());
    const due = cache.due([...sessions.values()], at);
    let error: SourceError | null = null;
    await mapLimit(due, CONCURRENCY, async (sessionId) => {
      if (cache.unavailable(at)) return;
      let result: ChatOptionsResult;
      try {
        result = await reader.read(sessionId);
      } catch {
        result = { ok: false, error: 'failed', message: 'agentSession.options failed (exception)' };
      }
      cache.record(sessionId, result, at, sessions.get(sessionId)?.chatState ?? null);
      if (!result.ok)
        error ??= { kind: result.error === 'invalid' ? 'invalid-shape' : result.error, message: result.message };
    });
    if (error === null && cache.unavailable(at)) {
      error = { kind: 'unavailable', message: 'agentSession.options is not available' };
    }
    s.data = cache.view(at);
    s.error = error;
    if (error === null) s.lastSuccessAt = at;
  }

  async #readOrchestration(at: number): Promise<void> {
    const [runs, workers] = await Promise.all([guard(() => this.#reader.runs()), guard(() => this.#reader.workers())]);
    this.#record('runs', at, runs);
    this.#record('workers', at, workers);
    await Promise.all([this.#readTasks(at), this.#readLaunches(at), this.#readAttention()]);
  }

  /**
   * attention input の Dispatch のいる Run のやり取りと、approval の Dispatch のいる Run の門の一覧を読む（iss-00098 D-02）。
   * orchestration の読みの世代ごとに1回。読めなければ ok 偽で持ち、判定は Orca の印を信じる。
   */
  async #readAttention(): Promise<void> {
    const workers = (this.#sources.workers.data as OrcaWorker[] | null) ?? [];
    const runsOf = (category: string) => [
      ...new Set(
        workers
          .filter((w) => w.runId !== null && w.attentionCategories.includes(category))
          .map((w) => w.runId as string),
      ),
    ];
    const threadReader = this.#threadReader;
    const mailReader = this.#mailReader;
    const jobs: { kind: 'threads' | 'gates'; runId: string }[] = [
      ...(threadReader ? runsOf('input').map((runId) => ({ kind: 'threads' as const, runId })) : []),
      ...(mailReader ? runsOf('approval').map((runId) => ({ kind: 'gates' as const, runId })) : []),
    ];
    const threads = new Map<string, RunThreadsExtra>();
    const gates = new Map<string, RunGatesExtra>();
    await mapLimit(jobs, ATTENTION_CONCURRENCY, async ({ kind, runId }) => {
      if (kind === 'threads' && threadReader) {
        const r = await guard(() => threadReader.readThreads(runId));
        threads.set(runId, r.ok ? { ok: true, questions: r.data.questions } : { ok: false, questions: new Map() });
      } else if (kind === 'gates' && mailReader) {
        const r = await guard(() => mailReader.readGates(runId));
        const pending = r.ok ? r.data.filter((g) => g.status === 'pending' && g.taskId !== null) : [];
        gates.set(runId, { ok: r.ok, pendingTasks: new Set(pending.map((g) => g.taskId as string)) });
      }
    });
    this.#threads = threads;
    this.#gates = gates;
  }

  async #readMail(at: number): Promise<void> {
    if (this.#sources.runs.data === null) {
      this.#mail = {
        ...this.#mail,
        fetchedAt: new Date(at).toISOString(),
        error: { kind: 'runs-unavailable' },
        runsRead: 0,
        runsFailed: 0,
      };
      return;
    }
    const runs = selectMailRuns({
      runs: this.#sources.runs.data as OrcaRun[],
      workers: (this.#sources.workers.data as OrcaWorker[] | null) ?? [],
      state: this.snapshotSync(),
      now: at,
    });
    const sourceError = this.#sources.runs.error;
    if (!this.#mailReader || sourceError?.kind === 'unreachable' || sourceError?.kind === 'unavailable') {
      this.#mail = {
        ...this.#mail,
        fetchedAt: new Date(at).toISOString(),
        error: sourceError ?? { kind: 'unavailable', message: 'mail reader not configured' },
        runsRead: 0,
        runsFailed: runs.length,
      };
      return;
    }
    const reader = this.#mailReader;
    const results = await mapLimit(runs, CONCURRENCY, async (run) => {
      const m = await guard(() => reader.readRunMail(run.id));
      const g = await guard(() => reader.readGates(run.id));
      return { run, m, g };
    });
    let error: SourceError | null = null;
    let runsRead = 0;
    for (const { run, m, g } of results) {
      if (m.ok && g.ok) {
        this.#runMail.set(run.id, { messages: m.data, gates: g.data });
        runsRead++;
      } else {
        error ??= !m.ok ? m.error : !g.ok ? g.error : null;
      }
    }
    const selected = new Set(runs.map((r) => r.id));
    for (const id of this.#runMail.keys()) if (!selected.has(id)) this.#runMail.delete(id);
    const time = new Date(at).toISOString();
    const success = runs.length === 0 || runsRead > 0;
    this.#mail = {
      messages: runs.flatMap((r) => this.#runMail.get(r.id)?.messages ?? []),
      gates: runs.flatMap((r) => this.#runMail.get(r.id)?.gates ?? []),
      fetchedAt: time,
      lastSuccessAt: success ? time : this.#mail.lastSuccessAt,
      error: success ? null : error,
      stale: !success,
      runsRead,
      runsFailed: runs.length - runsRead,
    };
  }

  async #readTasks(at: number): Promise<void> {
    const runs = this.#sources.runs.data as { id: string }[] | null;
    if (runs === null) {
      this.#fail(['tasks'], at, this.#sources.runs.error ?? { kind: 'unavailable', message: 'runs not read' });
      return;
    }
    const workers = (this.#sources.workers.data as OrcaWorker[] | null) ?? [];
    const activeRuns = new Set(workers.filter((w) => needsLaunch(w) && w.runId).map((w) => w.runId));
    const due = runs.filter((run) => {
      const entry = this.#runTasks.get(run.id);
      if (!entry) return true;
      const active = !entry.settled || activeRuns.has(run.id);
      const interval = active ? this.#interval('orchestration') : this.#interval('slow');
      return at - entry.fetchedAt >= interval;
    });
    const results = await mapLimit(due, CONCURRENCY, (run) => guard(() => this.#reader.tasks(run.id)));
    let error: SourceError | null = null;
    results.forEach((result, i) => {
      const run = due[i];
      if (!run) return;
      if (result.ok) {
        const settled = result.data.every((t) => t.status !== null && SETTLED_TASK_STATES.has(t.status));
        this.#runTasks.set(run.id, { tasks: result.data, fetchedAt: at, settled });
      } else {
        error ??= { kind: result.error.kind, message: `${run.id}: ${result.error.message}` };
      }
    });
    const listed = new Set(runs.map((r) => r.id));
    for (const id of this.#runTasks.keys()) if (!listed.has(id)) this.#runTasks.delete(id);
    const s = this.#sources.tasks;
    s.fetchedAt = at;
    s.error = error;
    if (this.#runTasks.size > 0 || error === null) {
      s.data = runs.flatMap((r) => this.#runTasks.get(r.id)?.tasks ?? []);
    }
    if (error === null) s.lastSuccessAt = at;
  }

  async #readLaunches(at: number): Promise<void> {
    const workers = this.#sources.workers.data as OrcaWorker[] | null;
    if (workers === null) {
      this.#fail(
        ['workerLaunch'],
        at,
        this.#sources.workers.error ?? { kind: 'unavailable', message: 'workers not read' },
      );
      return;
    }
    const due = workers
      .filter((w) => needsLaunch(w) && !this.#launches.has(w.dispatchId))
      .slice(0, MAX_LAUNCH_READS_PER_CYCLE);
    const results = await mapLimit(due, CONCURRENCY, (w) => guard(() => this.#reader.workerLaunch(w.dispatchId)));
    let error: SourceError | null = null;
    results.forEach((result, i) => {
      const worker = due[i];
      if (!worker) return;
      if (result.ok) this.#launches.set(worker.dispatchId, result.data);
      else error ??= { kind: result.error.kind, message: `${worker.dispatchId}: ${result.error.message}` };
    });
    while (this.#launches.size > MAX_LAUNCH_CACHE) {
      const oldest = this.#launches.keys().next().value;
      if (oldest === undefined) break;
      this.#launches.delete(oldest);
    }
    const s = this.#sources.workerLaunch;
    s.fetchedAt = at;
    s.error = error;
    s.data = this.#launches;
    if (error === null) s.lastSuccessAt = at;
  }
}
