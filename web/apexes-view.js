// 指揮の画面（/apexes）の組み立て（純粋な関数）。/api/apexes の文書（orca-web.apexes/v1）から、
// 段ごとの行、見出しの数、タブの題名、鮮度の帯を作る。DOM、時計、fetch に触らない。言葉の表はここの1か所。
// 選んだ頂点（?apex=）の扱い（iss-00077 D-02）：選びの状態 { id, autoPick, checked } を reduceSelection で移し、
// 右のペインの見出しと案内を buildPane で作る。枠の src は frameSrc の1か所。
// 新着の点（iss-00120 D-04）：頂点の bell.unread が真（Orca の未読。前値を含む）のときだけ出し、閲覧では消さない。
// 同じ条件で、各段の中で未読を先（sortAt の降順、時刻なし、それ以外。同順位は API の順）に並べ、
// 以前の完了・眠っている・不明の未読は完了の開いた段に移す（displayGroup。元の段には重ねない）。
// 見出しの数（D-09）は文書の counts ではなく、作った段の件数から出す。新着は全段の点の合計。

import { memberAttention } from './apexes-attention-view.js';
import { botView } from './apexes-bot-view.js';
import { buildLiveTeam } from './apexes-live-view.js';
import { iconKey, STATE_ICONS } from './embed/agent-marks-icons.js';
import { MARK_LABELS } from './embed/agent-marks-view.js';
import { formatElapsed } from './embed/elapsed.js';

export { botView };

/** 画面の段の順。先の3つは開き、後の4つは畳む。 */
export const SECTION_ORDER = [
  'needs_action',
  'working',
  'done_recent',
  'done_older',
  'sleeping',
  'unknown',
  'unlinked',
];
const COLLAPSED = new Set(['done_older', 'sleeping', 'unknown', 'unlinked']);

/**
 * 3列の組み立て（iss-00106 D-01）：対応が必要・作業中・完了の列。完了の列の下に、畳む段を SECTION_ORDER の順で置く。
 * 選んでいない広い画面では横に並べ、選んだときと狭い画面では縦に重ねる（段の並びは SECTION_ORDER と同じ）。
 */
export const BOARD_COLUMNS = [
  { key: 'needs_action', stages: ['needs_action'] },
  { key: 'working', stages: ['working'] },
  { key: 'done', stages: ['done_recent', 'done_older', 'sleeping', 'unknown', 'unlinked'] },
];

/**
 * 段を列に分ける。列の中の段は stages の順。どの列にもない段は捨てず、最後の列の後ろに足す。
 * @param {{ key: string }[]} sections buildApexesView の sections
 * @returns {{ key: string, sections: any[] }[]}
 */
export function boardColumns(sections) {
  const all = Array.isArray(sections) ? sections : [];
  const byKey = new Map(all.map((section) => [section.key, section]));
  const placed = new Set(BOARD_COLUMNS.flatMap((column) => column.stages));
  const columns = BOARD_COLUMNS.map((column) => ({
    key: column.key,
    sections: column.stages.map((key) => byKey.get(key)).filter((section) => section !== undefined),
  }));
  const rest = all.filter((section) => !placed.has(section.key));
  columns[columns.length - 1].sections.push(...rest);
  return columns;
}

export const SECTION_LABELS = {
  needs_action: '対応が必要',
  working: '作業中',
  done_recent: '完了',
  done_older: '以前の完了',
  sleeping: '眠っている',
  unknown: '不明',
  unlinked: '結べない仕事',
};

export const REASON_LABELS = {
  apex_blocked: '許可待ち',
  apex_waiting: '入力待ち',
  member_blocked: '配下が許可待ち',
  member_waiting: '配下が入力待ち',
  question: '未回答の質問',
  decision: '未解決の判断',
  question_working: '質問あり（作業は継続中）',
  question_answered: '質問の印あり（返事済み）',
  decision_resolved: '判断の印あり（門は解決済み）',
  stalled: '仕事が止まった',
  apex_closed: '統括のタブが閉じたのに仕事が残る',
  failed: '新しい失敗',
  working: '作業中',
  monitoring: STATE_ICONS.monitoring.label,
  members_working: '配下が作業中',
  live_work: '仕事が残っている',
  member_grace: '配下が待ち（様子見）',
  grace: '様子見',
  done: '完了',
  sleeping: 'スリープ',
};

export const TAG_LABELS = { unverified: '確かめられない' };

/** 完了の頂点の残りの札。count を付けるものは関数。 */
export const BADGE_LABELS = {
  merge_pending: () => 'マージ待ち',
  ci_failed: () => 'CI が失敗',
  failed_members: (count) => `失敗した作業者 ${count}`,
  remaining_tasks: (count) => `残りの task ${count}`,
};

export const UNLINKED_LABELS = {
  parent_missing: '親が見つからない',
  worker_without_parent: '作業者の親が見つからない',
  cycle: '親子が輪になっている',
};

/** 選んだ頂点を覚える URL の引数。 */
export const APEX_PARAM = 'apex';
/** これより広い幅で2ペインにし、?apex= なしに開いたときだけ対応が必要の先頭を選ぶ。 */
export const WIDE_MIN_PX = 900;
/** 右のペインの詳細（チームの帯と対応のカード）を畳んで始める窓（iss-00104 D-03）：幅 900px 未満か、高さ 700px 以下。 */
export const COMPACT_PANE_QUERY = '(max-width: 899.98px), (max-height: 700px)';

/** 詳細の始めの開閉。compact（COMPACT_PANE_QUERY に当たる）なら畳み、そうでなければ（読めないときも）開く。 */
export function initialExtrasOpen(compact) {
  return compact !== true;
}

/**
 * 詳細の切り替えのボタンの表示。畳んでいて対応のカードが n > 0 なら「対応 n」を添え、対応が必要の色にする。
 * @param {{ open: boolean, cards: unknown[] }} input
 * @returns {{ expanded: boolean, label: string, badge: string | null, alert: boolean }}
 */
export function paneExtrasToggle({ open, cards }) {
  const n = Array.isArray(cards) ? cards.length : 0;
  const expanded = open === true;
  const alert = !expanded && n > 0;
  return { expanded, label: '詳細', badge: alert ? `対応 ${n}` : null, alert };
}
/** 枠の中に処理中か結果不明の表示があるときの、切り替えの前の確かめの文（D-04）。 */
export const SWITCH_CONFIRM_TEXT = '送信の処理中か結果不明の表示があります。切り替えると表示を失います';
export const PANE_GUIDE_TEXT = '一覧から頂点を選ぶと、ここに会話が出ます';
export const MISSING_LABEL = '一覧にありません';
export const UNSEEN_LABEL = '新着';

const DETAIL_PREFIX = '/embed/agent?id=';
const RUN_PREFIX = '/runs/';
const BASE_TITLE = '指揮 — orca-web';
const FAVICON_PLAIN = '/favicon.svg';
const FAVICON_ALERT = '/favicon-alert.svg';

const str = (value) => (typeof value === 'string' && value !== '' ? value : null);
const num = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
const list = (value) => (Array.isArray(value) ? value : []);

/** タブの題名。対応が必要が1つ以上なら先頭に (n) を付ける。 */
export function apexesTitle(needsAction) {
  const n = num(needsAction);
  return n > 0 ? `(${n}) ${BASE_TITLE}` : BASE_TITLE;
}

/** タブの favicon（iss-00081 D-01）。対応が必要が1つ以上なら印付きの SVG。 */
export function apexesFavicon(needsAction) {
  return num(needsAction) > 0 ? FAVICON_ALERT : FAVICON_PLAIN;
}

/** 詳細とチャットの画面への道。 */
export function detailHref(id) {
  return `${DETAIL_PREFIX}${encodeURIComponent(String(id))}`;
}

function markOf(value) {
  return Object.hasOwn(MARK_LABELS, value) ? value : 'unknown';
}

/** Orca で開く先（頂点の worktree と id）。worktreeId がなければ null。行と右のペインの見出しが使う1か所。 */
export function openTargetOf(item) {
  return item && str(item.worktreeId) ? { worktree: item.worktreeId, agent: String(item.id) } : null;
}

function baseRow(item) {
  const mark = markOf(item.mark);
  const bot = botView(item.bot);
  const title = str(item.title) ?? str(item.worktreeName) ?? '題名なし';
  return {
    key: String(item.id),
    icon: iconKey(item.agentType),
    // agentType は札の title（ホバー）に添える文字（iss-00114 D-07。アイコンと重なる文字は行に出さない）。
    agentType: str(item.agentType),
    // モデル・推論レベルの札（Orca の値のまま。描くのは embed/model-chip.js）。
    model: item.model ?? null,
    showModel: true,
    mark,
    markLabel: MARK_LABELS[mark],
    // 名前は API が決めた1つの順（Orca の表示名を含む）。会話の題名は違うときだけ小さく添える。
    title,
    subtitle: str(item.subtitle),
    bot,
    // 行の名前と同じ Bot の名前は札に重ねない（役割は残す）。
    botNamed: ![title, item.subtitle].includes(bot?.name ?? null),
    project: str(item.project?.name),
    issue: str(item.issue),
    href: detailHref(item.id),
  };
}

/** 頂点自身の未読か（iss-00120 D-04）。bell.unread が真（前値を含む）のときだけ。点と並びの唯一の条件。 */
function bellUnread(item) {
  return item?.bell?.unread === true;
}

/** 未読なら完了の開いた段へ移す畳む段（iss-00120 D-04）。 */
const UNREAD_TO_RECENT = new Set(['done_older', 'sleeping', 'unknown']);

/** 表示する段。畳む段の未読は done_recent、ほかは元の group（group と状態の印は変えない）。 */
function displayGroup(item) {
  return bellUnread(item) && UNREAD_TO_RECENT.has(item.group) ? 'done_recent' : item.group;
}

/** 未読の時刻（有限の非負数）。なければ null。 */
function bellSortAt(item) {
  const value = item?.bell?.sortAt;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * 表示段の中の並び（安定ソートに渡す）。未読が先、双方が未読なら時刻のあるものが先で降順。
 * 同じ時刻・双方に時刻なし・双方が未読でないときは 0（API の順のまま）。
 */
function compareUnread(a, b) {
  const ua = bellUnread(a);
  const ub = bellUnread(b);
  if (ua !== ub) return ua ? -1 : 1;
  if (!ua) return 0;
  const ta = bellSortAt(a);
  const tb = bellSortAt(b);
  if (ta !== null && tb !== null) return tb - ta;
  if (ta !== null) return -1;
  if (tb !== null) return 1;
  return 0;
}

function badgeLabels(badges) {
  return list(badges)
    .filter((badge) => Object.hasOwn(BADGE_LABELS, badge?.kind))
    .map((badge) => BADGE_LABELS[badge.kind](num(badge.count)));
}

function apexRow(item, now, selectedId = null, teamLimit = undefined) {
  const reasons = list(item.reasons);
  const counts = item.counts ?? {};
  const total = num(counts.total);
  return {
    ...baseRow(item),
    selectable: true,
    open: openTargetOf(item),
    selected: selectedId !== null && String(item.id) === selectedId,
    unseen: bellUnread(item),
    monitoring: reasons.includes('monitoring'),
    reasons: reasons.map((r) => REASON_LABELS[r] ?? String(r)),
    tags: list(item.tags).map((t) => TAG_LABELS[t] ?? String(t)),
    badges: badgeLabels(item.badges),
    // 配下（生きた辺のメンバーと束の Dispatch）の「動いている/全体」。配下がなければ出さない。
    members: total > 0 ? `${num(counts.working)}/${total}` : null,
    membersLabel: total > 0 ? `配下 ${total} のうち ${num(counts.working)} が作業中` : null,
    elapsed: formatElapsed(item.lastActivityAt, now, { clampFuture: true }),
    // 稼働中のメンバーの内訳の木（iss-00092）。対応が必要の印（iss-00097）の節も出す。どちらもなければ null。
    live: buildLiveTeam(item.team, {
      now,
      limit: teamLimit,
      members: list(item.members),
      attention: memberAttention(item),
    }),
  };
}

/** 結べない束の行。Run の目的、生きた数、問いの数。行の全体が /runs/<id> を新しいタブで開くリンク。 */
function bundleRow(item) {
  const live = num(item.live);
  const questions = num(item.questions);
  const mark = live > 0 ? 'working' : 'waiting';
  const runId = String(item.runId);
  return {
    key: String(item.id),
    icon: iconKey(null),
    agentType: null,
    model: null,
    showModel: false,
    mark,
    markLabel: MARK_LABELS[mark],
    title: str(item.objective) ?? `Run ${runId}`,
    subtitle: null,
    bot: null,
    botNamed: false,
    project: null,
    issue: null,
    href: `${RUN_PREFIX}${encodeURIComponent(runId)}`,
    selectable: false,
    open: null,
    selected: false,
    unseen: false,
    monitoring: false,
    reasons: [...(live > 0 ? [`生きた仕事 ${live}`] : []), ...(questions > 0 ? [`問い ${questions}`] : [])],
    tags: [],
    badges: [],
    members: null,
    membersLabel: null,
    elapsed: null,
    live: null,
  };
}

function unlinkedRow(item) {
  if (item?.kind === 'bundle') return bundleRow(item);
  return {
    ...baseRow(item),
    selectable: false,
    open: null,
    selected: false,
    unseen: false,
    monitoring: false,
    reasons: [UNLINKED_LABELS[item.reason] ?? String(item.reason)],
    tags: [],
    badges: [],
    members: null,
    membersLabel: null,
    elapsed: null,
    live: null,
  };
}

function freshnessLines(doc, error) {
  const lines = [];
  if (doc.stale) lines.push({ text: 'Orca を読めていません。最後に読めた値を示しています', kind: 'warn' });
  if (error) lines.push({ text: `更新できない（${error}）。前の内容を示しています`, kind: 'bad' });
  return lines;
}

/**
 * 頂点の一覧の文書から画面の内容を作る。
 * @param {any} doc /api/apexes の文書
 * @param {{ now: number, error?: string | null, selectedId?: string | null, teamLimit?: number }} options
 *   teamLimit は稼働中の内訳の木の節の上限。省けば画面の既定（8）
 */
export function buildApexesView(doc, options) {
  const items = list(doc.items);
  const sections = SECTION_ORDER.map((key) => {
    const rows =
      key === 'unlinked'
        ? list(doc.unlinked).map(unlinkedRow)
        : items
            .filter((item) => displayGroup(item) === key)
            .sort(compareUnread)
            .map((item) => apexRow(item, options.now, options.selectedId ?? null, options.teamLimit));
    return { key, title: SECTION_LABELS[key], count: rows.length, collapsed: COLLAPSED.has(key), rows };
  });
  const counts = doc.counts ?? {};
  // 見出しの数は開いた段の件数（D-09）。題名の件数は counts.needs_action のまま（段と同じ値）。
  const sectionCount = (key) => sections.find((section) => section.key === key)?.count ?? 0;
  const needsShown = sectionCount('needs_action');
  const unseen = sections.reduce((n, section) => n + section.rows.filter((row) => row.unseen).length, 0);
  const headline = [
    { key: 'needs_action', text: `${SECTION_LABELS.needs_action} ${needsShown}`, emphasis: needsShown > 0 },
    { key: 'working', text: `${SECTION_LABELS.working} ${sectionCount('working')}`, emphasis: false },
    { key: 'done', text: `${SECTION_LABELS.done_recent} ${sectionCount('done_recent')}`, emphasis: false },
  ];
  if (unseen > 0) headline.push({ key: 'unseen', text: `${UNSEEN_LABEL} ${unseen}`, emphasis: false });
  return {
    title: apexesTitle(num(counts.needs_action)),
    favicon: apexesFavicon(num(counts.needs_action)),
    headline,
    freshness: freshnessLines(doc, options.error ?? null),
    sections,
  };
}

/** 頂点の一覧の API の道。 */
export function apexesApiPath(project) {
  return project ? `/api/apexes?project=${encodeURIComponent(project)}` : '/api/apexes';
}

/** 文書の頂点を id で探す。 */
function findItem(doc, id) {
  if (id === null) return null;
  return list(doc?.items).find((item) => String(item.id) === id) ?? null;
}

/** stale が偽で items が空でない、要求の id を確かめられる文書か。 */
const usable = (doc) => Boolean(doc) && doc.stale !== true && list(doc.items).length > 0;

/** URL の search から選んだ頂点の id（なければ null）。 */
export function apexFromSearch(search) {
  return str(new URLSearchParams(search).get(APEX_PARAM));
}

/** search の apex を足す・替える・外した文字列（ほかの引数は保つ。空なら ''）。 */
export function selectionUrl(currentSearch, id) {
  const params = new URLSearchParams(currentSearch);
  if (id === null || id === undefined || id === '') params.delete(APEX_PARAM);
  else params.set(APEX_PARAM, String(id));
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** 右のペインの枠の src。 */
export function frameSrc(id, { compose = true } = {}) {
  // head=compact は枠の中の題名と Open の行を隠す（右のペインの見出しと重なるため。iss-00104 D-02）。
  // compose=off は送る欄を出さない答えるだけの枠（iss-00080 D-02）。
  const src = `${detailHref(id)}&head=compact`;
  return compose ? src : `${src}&compose=off`;
}

/**
 * 選ぶ頂点。requestedId があればそれ（一覧になければ missing を真にしてそのまま返す）。
 * なく autoPick が真なら対応が必要の先頭、なければ null。
 * @returns {{ id: string, item: any, missing: boolean } | null}
 */
export function pickSelection(doc, requestedId, { autoPick = false } = {}) {
  if (requestedId !== null && requestedId !== undefined) {
    const item = findItem(doc, String(requestedId));
    return { id: String(requestedId), item, missing: item === null };
  }
  if (!autoPick) return null;
  const first = list(doc?.items).find((item) => item.group === 'needs_action');
  return first ? { id: String(first.id), item: first, missing: false } : null;
}

/**
 * 開いたときの選びの状態。autoPick は広い幅で ?apex= なしのときだけ真。checked は要求の id を確かめ終えたか。
 * @param {string} search
 * @param {{ wide: boolean }} options
 */
export function initialSelection(search, _options = {}) {
  // 広い画面でも自動で選ばない（3列が標準。iss-00106 D-03）。autoPick はいつも偽。
  const id = apexFromSearch(search);
  return { id, autoPick: false, checked: id === null };
}

/**
 * 選びの状態を移す。
 * - document：最初の使える文書で、?apex= の id が一覧になければ外す。autoPick は最初の文書で1回だけ使う。
 * - select：利用者が選んだ。clear：「← 一覧」。どちらも以後の自動の選びを止める。
 */
export function reduceSelection(state, event) {
  if (event.type === 'select') return { id: String(event.id), autoPick: false, checked: true };
  if (event.type === 'clear') return { id: null, autoPick: false, checked: true };
  if (event.type !== 'document' || !event.doc) return state;
  let { id, autoPick, checked } = state;
  if (!checked && usable(event.doc)) {
    checked = true;
    if (findItem(event.doc, id) === null) id = null;
  }
  if (autoPick) {
    autoPick = false;
    if (id === null) id = pickSelection(event.doc, null, { autoPick: true })?.id ?? null;
  }
  if (id === state.id && autoPick === state.autoPick && checked === state.checked) return state;
  return { id, autoPick, checked };
}

/**
 * 右のペインの内容。選んでいれば見出し（題名、状態の印、「一覧にありません」、開く先）、なければ案内の文。
 * remembered は前に見えた選んだ頂点（一覧から消えても題名を出すため）。返す remember を次に渡す。
 * @param {any} doc /api/apexes の文書（まだなければ null）
 * @param {{ id: string | null, checked: boolean }} selection
 * @param {{ now: number, remembered: any }} options
 */
export function buildPane(doc, selection, { now, remembered }) {
  if (selection.id === null) return { selected: false, header: null, guide: PANE_GUIDE_TEXT, remember: null };
  const found = findItem(doc, selection.id);
  const item = found ?? (remembered && String(remembered.id) === selection.id ? remembered : null);
  const missing = found === null && selection.checked === true && Boolean(doc);
  const row = item ? apexRow(item, now) : null;
  return {
    selected: true,
    header: {
      id: selection.id,
      title: row?.title ?? (missing ? '題名なし' : '読み込み中…'),
      subtitle: row?.subtitle ?? null,
      mark: row?.mark ?? 'unknown',
      markLabel: row?.markLabel ?? MARK_LABELS.unknown,
      monitoring: row?.monitoring ?? false,
      missing,
      missingLabel: missing ? MISSING_LABEL : null,
      newTab: frameSrc(selection.id),
      open: openTargetOf(item),
    },
    guide: null,
    remember: item,
  };
}
