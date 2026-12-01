// 表示用の値（iss-00114 D-04、T-05）。値を変換せず、代表をそのまま出す。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import type { Reading, ReadingFact, ValueMeaning } from '../../src/state/model.ts';
import { modelDisplay } from '../../src/state/model-display.ts';

function facts(...readings: [string, ValueMeaning][]): ReadingFact {
  const list: Reading[] = readings.map(([value, meaning]) => ({ value, meaning, source: 'tabs', field: 'f' }));
  const head = list[0];
  return head
    ? {
        value: head.value,
        source: head.source,
        field: head.field,
        missing: null,
        meaning: head.meaning,
        readings: list,
      }
    : { value: null, source: null, field: null, missing: 'no-source', meaning: null, readings: [] };
}

test('今の選択の代表の値をそのまま出す（R-02 の受入）', () => {
  assert.deepEqual(
    modelDisplay(facts(['claude-opus-5-5', 'current-selection']), facts(['medium', 'current-selection']), false),
    { model: 'claude-opus-5-5', effort: 'medium', fast: false, basis: 'current' },
  );
});

test('知らない値も文字のまま出し、fast は引数のまま', () => {
  assert.deepEqual(modelDisplay(facts(['gpt-9-x', 'launch-resolved']), facts(['ultra', 'launch-resolved']), true), {
    model: 'gpt-9-x',
    effort: 'ultra',
    fast: true,
    basis: 'launch',
  });
});

test('basis は model の代表の意味、なければ effort の代表の意味', () => {
  const cases: [ReadingFact, ReadingFact, string | null][] = [
    [facts(['opus', 'launch-requested']), facts(), 'launch'],
    [facts(['m', 'last-observed']), facts(['high', 'current-selection']), 'observed'],
    [facts(), facts(['high', 'current-selection']), 'current'],
    [facts(), facts(), null],
  ];
  for (const [model, effort, basis] of cases) assert.equal(modelDisplay(model, effort, null).basis, basis);
});

test('値がなければ null', () => {
  assert.deepEqual(modelDisplay(facts(), facts(), null), { model: null, effort: null, fast: null, basis: null });
});

/** src/ と web/ の実装のファイル。 */
async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sourceFiles(full)));
    else if (/\.(ts|js|html|css)$/.test(entry.name) && !full.includes(`${path.sep}trial${path.sep}`)) out.push(full);
  }
  return out;
}

test('src/ と web/ の実装にモデル名・推論レベルの値の一覧や変換の表がない（T-05）', async () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const files = [...(await sourceFiles(path.join(root, 'src'))), ...(await sourceFiles(path.join(root, 'web')))];
  const words = [/claude-opus/, /claude-fable/, /gemini-\d/, /gpt-\d/, /['"`]xhigh['"`]/, /Opus \d/, /Extra high/];
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    for (const word of words) assert.ok(!word.test(text), `${path.relative(root, file)} has ${word}`);
  }
});
