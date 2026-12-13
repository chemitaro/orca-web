// 詳細と会話の行と、詳細の見出しの印を DOM の要素にする。文字はすべて textContent で入れ、HTML として解かない（innerHTML を使わない）。
// document を受けるので、テストは小さな偽の document で確かめる。
import { appIcon, LINK_ICONS, renderAgentMarks } from './agent-marks.js';
import { detailMarkWorktree, MISSING_LABELS } from './agent-view.js';
import { renderApprovalCard } from './approval-dom.js';
import { buildApprovalCard } from './approval-view.js';
import { formatElapsed } from './elapsed.js';
import { parseMarkdown } from './markdown.js';
import { renderMarkdown } from './markdown-dom.js';
import { modelChip } from './model-chip.js';
import { renderQuestionCard } from './question-dom.js';
import { buildQuestionCard } from './question-view.js';

/** title に入れる全体の時刻。 */
const fullTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ja-JP', { hour12: false });
};

function make(doc, tag, text, className) {
  const node = doc.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function newTabLink(doc, text, href) {
  const link = make(doc, 'a', text);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = '新しいタブで開く';
  link.className = 'newtab';
  link.append(make(doc, 'span', '（新しいタブで開く）', 'vh'), appIcon(doc, 'external', 'newtab-icon', LINK_ICONS));
  return link;
}

/**
 * assistant の発言の本文を Markdown で描いた div.bubble.md（D-03）。解くか描くかで例外が出たら、今と同じ文字の div.bubble（F-01）。
 * 第3引数はテストのための差し替え（既定は本物の parseMarkdown と renderMarkdown）。
 */
export function renderMarkdownBody(doc, text, { parse = parseMarkdown, render = renderMarkdown } = {}) {
  try {
    const body = render(doc, parse(text), { link: newTabLink });
    body.className = 'bubble md';
    return body;
  } catch {
    return make(doc, 'div', text, 'bubble');
  }
}

/**
 * 描いた本文の写し（D-04）。key の写しがあり本文が同じならその要素を返し、なければ render で作って覚える。
 * prune は keys にない写しを捨てる（覚える数は今の会話の行の数まで）。
 */
export function createMarkdownCache(doc, render = renderMarkdownBody) {
  const cache = new Map();
  return {
    body(row) {
      const hit = cache.get(row.key);
      if (hit && hit.text === row.text) return hit.element;
      const element = render(doc, row.text);
      cache.set(row.key, { text: row.text, element });
      return element;
    },
    prune(keys) {
      for (const key of cache.keys()) if (!keys.has(key)) cache.delete(key);
    },
  };
}

/** 詳細の行の並び（dl）。 */
export function renderDetail(doc, detail) {
  const list = make(doc, 'dl', null, 'detail');
  for (const row of detail.rows) {
    list.append(make(doc, 'dt', row.label));
    const dd = make(doc, 'dd');
    if (row.href) {
      dd.append(newTabLink(doc, row.text, row.href));
    } else {
      dd.textContent = row.text;
    }
    if (row.note) {
      const reason = MISSING_LABELS[row.note] ?? row.note;
      dd.title = reason;
      if (row.text === '—') {
        // 取れない理由は、ツールチップのない iPhone でも読めるように文字でも示す。
        dd.className = 'missing';
        dd.append(make(doc, 'span', `（取れない：${reason}）`, 'why'));
      }
    }
    for (const link of row.links ?? []) {
      dd.append(make(doc, 'br'), newTabLink(doc, link.text, link.href));
    }
    list.append(dd);
  }
  return list;
}

/**
 * 会話の欄を描き直す。前の行を消し、rows の各行を renderChatRow で足す。実際に欄に足した行の数を返す
 * （開いた頂点の既読の描画の証拠の rows。iss-00122）。
 */
export function renderChatLog(doc, log, rows, options = {}) {
  log.replaceChildren();
  let drawn = 0;
  for (const row of rows) {
    log.append(renderChatRow(doc, row, options));
    drawn += 1;
  }
  return drawn;
}

/**
 * 会話の1行。open は開いていた折り畳みの key の集合。
 * 質問の行は question-dom.js に任せる。options.question は行からカードの描く物を作る関数（選択・流れ・送れるかを持つ呼び手が渡す。
 * 渡さなければ読むだけの形）、options.onOpenControl はカードが「Orca で開く」の部品を作ったときに呼ぶ。
 * 承認の行は approval-dom.js に任せる。options.approval は question と同じく、行からカードの描く物を作る関数。
 * 承認の「詳しく」の開け閉めは open の `<key>:detail` で持つ。
 * options.markdown は assistant の本文の要素を返す関数（agent-frame.js の写し）。markdown 真の bubble の行だけで呼ぶ。渡さなければその場で解いて描く。
 */
export function renderChatRow(doc, row, options = {}) {
  const now = options.now ?? Date.now();
  const open = options.open ?? new Set();
  const item = make(doc, 'li', null, `row ${row.kind}${row.role ? ` ${row.role}` : ''}`);
  item.dataset.key = row.key;
  if (row.kind === 'tool') {
    const details = make(doc, 'details', null, row.isError ? 'tool error' : 'tool');
    details.open = open.has(row.key);
    details.append(make(doc, 'summary', `ツール ${row.name ?? '（結果）'}${row.isError ? '（誤り）' : ''}`));
    if (row.input !== null && row.input !== '') {
      details.append(make(doc, 'div', '入力', 'label'), make(doc, 'pre', row.input));
    }
    if (row.output !== null) details.append(make(doc, 'div', '結果', 'label'), make(doc, 'pre', row.output));
    if (row.truncated) details.append(make(doc, 'div', '（長いので切りました）', 'cut'));
    item.append(details);
  } else if (row.kind === 'question') {
    const view = options.question
      ? options.question(row)
      : buildQuestionCard(row.part, { key: row.key, answerText: row.answerText });
    const card = renderQuestionCard(doc, view, { open: open.has(row.key) });
    item.append(card.root);
    if (card.openControl) options.onOpenControl?.(row, card.openControl);
  } else if (row.kind === 'approval') {
    const view = options.approval ? options.approval(row) : buildApprovalCard(row.part, { key: row.key });
    const card = renderApprovalCard(doc, view, { open: open.has(row.key), detailOpen: open.has(`${row.key}:detail`) });
    item.append(card.root);
    if (card.openControl) options.onOpenControl?.(row, card.openControl);
  } else {
    // assistant の発言だけを Markdown で描く。本人の発言、道具の出力（role tool）、notice、unsupported は今のまま文字。
    const body =
      row.kind === 'bubble' && row.role === 'assistant' && row.markdown === true
        ? options.markdown
          ? options.markdown(row)
          : renderMarkdownBody(doc, row.text)
        : make(doc, 'div', row.text, row.kind === 'bubble' ? 'bubble' : row.kind);
    item.append(body);
    if (row.truncated) item.append(make(doc, 'div', '（長いので切りました）', 'cut'));
  }
  // 時刻は短い形（now・Nm・Nh・Nd、D-09）。元の時刻は datetime に、全体の時刻は title に持つ。未来と読めない値は出さない。
  const ago = row.at ? formatElapsed(row.at, now) : null;
  if (ago !== null) {
    const time = make(doc, 'time', ago);
    time.dateTime = row.at;
    time.title = fullTime(row.at);
    item.append(time);
  }
  return item;
}

/** 描いた会話の行の時刻を、now の時刻で描き直す（30 秒ごとに呼ぶ）。 */
export function refreshTimes(root, now) {
  for (const time of root.querySelectorAll('time[datetime]')) {
    const ago = formatElapsed(time.dateTime, now);
    if (ago !== null) time.textContent = ago;
  }
}

/**
 * 詳細の見出し（#detail-model）に、モデル・推論レベルの共有の札を1つ描く（iss-00114 D-08）。
 * display が undefined（状態をまだ読めていない・エージェントがいない）なら空にする。null は「モデル不明」。
 * @param {any} doc
 * @param {any} container 置き場の要素
 * @param {any} display modelOf の結果
 */
export function renderDetailModel(doc, container, display) {
  if (display === undefined) container.replaceChildren();
  else container.replaceChildren(modelChip(doc, display));
}

/**
 * 詳細の見出しの置き場に、要約の中のこのエージェントだけの印を1つ描く（D-08）。経過の文字は出さない。
 * 見つからない・読めないときは置き場を空にする。
 * @param {any} container 置き場の要素
 * @param {any} summary GET /api/worktrees/summary の文書（読めなければ null）
 * @param {string} agentId
 * @param {{ now?: number }} [options]
 */
export function renderDetailMark(container, summary, agentId, { now = Date.now() } = {}) {
  const worktree = detailMarkWorktree(summary, agentId);
  if (!worktree) {
    container.replaceChildren();
    return;
  }
  renderAgentMarks(container, worktree, { now, size: 'sm', max: 1 });
}
