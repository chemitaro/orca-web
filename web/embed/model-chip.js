// モデル・推論レベルの共有の札（iss-00114 D-06）。指揮の画面（apexes-dom.js・apexes-team-dom.js）と /embed/agent（agent-dom.js）が使う1つ。
// 値は Orca が出した文字のまま並べ、変換の表・表示名・値ごとの分岐を持たない（新しいモデル・推論レベルでも直さない）。
// 描くのは textContent と title だけ（innerHTML を使わない）。札を出すかは呼び手が決め、ここは渡された値を描くだけ。

export const MODEL_UNKNOWN = 'モデル不明';
export const EFFORT_UNKNOWN = '推論不明';
const SEPARATOR = ' · ';

/** 代表の値の出どころ（文書の modelDisplay.basis）の言葉。 */
export const BASIS_LABELS = { current: '今の設定', launch: '起動の値', observed: '最後に観測した値' };
export const BASIS_NONE = 'Orca から読めない';

const text = (value) => (typeof value === 'string' && value !== '' ? value : null);

/**
 * 札の文字・title・調子。display は文書の modelDisplay（なければ null）。
 * @param {any} display
 * @returns {{ text: string, title: string, tone: 'normal' | 'unknown' }}
 */
export function modelChipView(display) {
  const model = text(display?.model);
  const effort = text(display?.effort);
  const fast = display?.fast === true;
  const parts =
    model === null && effort === null ? [MODEL_UNKNOWN] : [model ?? MODEL_UNKNOWN, effort ?? EFFORT_UNKNOWN];
  if (fast) parts.push('fast');
  const basis = Object.hasOwn(BASIS_LABELS, display?.basis) ? BASIS_LABELS[display.basis] : null;
  const title =
    basis === null || (model === null && effort === null)
      ? BASIS_NONE
      : `${basis}：${[model ?? MODEL_UNKNOWN, effort ?? EFFORT_UNKNOWN, ...(fast ? ['fast'] : [])].join(' / ')}`;
  return { text: parts.join(SEPARATOR), title, tone: model === null && effort === null ? 'unknown' : 'normal' };
}

/**
 * 札の要素（span.model-chip.model-chip--<tone>）。extraTitle（例 種類）は title の次の行に添える。
 * @param {any} doc
 * @param {any} display
 * @param {string | null} [extraTitle]
 */
export function modelChip(doc, display, extraTitle = null) {
  const view = modelChipView(display);
  const span = doc.createElement('span');
  span.className = `model-chip model-chip--${view.tone}`;
  span.textContent = view.text;
  span.title = extraTitle ? `${view.title}\n${extraTitle}` : view.title;
  return span;
}
