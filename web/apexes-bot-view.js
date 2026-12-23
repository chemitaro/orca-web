// 指揮の画面の Bot の札の表示用の値（iss-00124 D-04）。純粋な関数。描くのは apexes-dom.js の botChip。
// 板と見出し（apexes-view.js）、稼働の木（apexes-live-view.js）、チームの帯（apexes-team-view.js）が共有する。

/** 空白だけでない名前。ほかは null（iss-00124）。 */
function botNameOf(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * Bot の札の表示用の値（iss-00124 D-04）。chat は名前と役割の先頭行（CRLF・CR・LF で分けて trim、空なら省く）、
 * tip（札の title）は名前と改行と役割の全文。work は名前だけ。壊れた値は null（札を出さない）。
 * @param {any} bot
 */
export function botView(bot) {
  if (!bot || typeof bot !== 'object') return null;
  const name = botNameOf(bot.name);
  if (name === null) return null;
  if (bot.kind === 'work') return { kind: 'work', name, role: null, tip: name };
  if (bot.kind !== 'chat') return null;
  const full = typeof bot.specialty === 'string' && bot.specialty !== '' ? bot.specialty : null;
  const role = full === null ? null : full.split(/\r\n|\r|\n/)[0].trim() || null;
  return { kind: 'chat', name, role, tip: full === null ? name : `${name}\n${full}` };
}

/**
 * チームの節の Bot の小札（iss-00124 D-04）。名前だけ。行の名前（names）に同じ文字があれば出さない（null）。
 * @param {unknown} name
 * @param {unknown[]} [names] 行に出す名前と会話の題名
 */
export function botTagOf(name, names = []) {
  const value = botNameOf(name);
  return value === null || names.includes(value) ? null : { kind: 'work', name: value, role: null, tip: value };
}
