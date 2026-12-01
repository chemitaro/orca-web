// 画面に出すモデル・推論レベルの1か所（iss-00114 D-04）。純粋な関数。
// 値は ReadingFact の代表をそのまま出す。モデル名・推論レベルの値の一覧、変換の表、値ごとの分岐を持たない。
import type { ModelDisplay, ReadingFact, ValueMeaning } from './model.ts';

function basisOf(meaning: ValueMeaning | null): ModelDisplay['basis'] {
  switch (meaning) {
    case 'current-selection':
      return 'current';
    case 'launch-resolved':
    case 'launch-requested':
      return 'launch';
    case 'last-observed':
      return 'observed';
    default:
      return null;
  }
}

export function modelDisplay(model: ReadingFact, effort: ReadingFact, fastMode: boolean | null): ModelDisplay {
  return {
    model: model.value,
    effort: effort.value,
    fast: fastMode,
    basis: basisOf(model.value !== null ? model.meaning : effort.meaning),
  };
}
