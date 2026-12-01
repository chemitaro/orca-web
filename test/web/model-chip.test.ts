// モデル・推論レベルの共有の札（iss-00114 D-06、T-07）。値は Orca の文字のまま、DOM は textContent だけ。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { modelChip, modelChipView } from '../../web/embed/model-chip.js';

const display = (model: string | null, effort: string | null, fast: boolean | null = null, basis = 'current') => ({
  model,
  effort,
  fast,
  basis: model === null && effort === null ? null : basis,
});

test('T-07：text は Orca の値のまま、欠けは「モデル不明」「推論不明」、fast は後ろに添える', () => {
  const cases: [unknown, string][] = [
    [display('claude-opus-5-5', 'medium'), 'claude-opus-5-5 · medium'],
    [display('claude-opus-5-5', null), 'claude-opus-5-5 · 推論不明'],
    [display(null, 'high'), 'モデル不明 · high'],
    [display(null, null), 'モデル不明'],
    [null, 'モデル不明'],
    [undefined, 'モデル不明'],
    [display('gpt-6.2-sol', 'xhigh', true), 'gpt-6.2-sol · xhigh · fast'],
    [display('gpt-9-x', 'ultra', false), 'gpt-9-x · ultra'],
    [display('', ''), 'モデル不明'],
  ];
  for (const [value, text] of cases) assert.equal(modelChipView(value).text, text, JSON.stringify(value));
});

test('T-07：tone は両方ないときだけ unknown', () => {
  assert.equal(modelChipView(display(null, null)).tone, 'unknown');
  assert.equal(modelChipView(null).tone, 'unknown');
  assert.equal(modelChipView(display(null, 'high')).tone, 'normal');
  assert.equal(modelChipView(display('m', null)).tone, 'normal');
});

test('T-07：title は出どころと値', () => {
  assert.equal(modelChipView(display('claude-opus-5-5', 'medium')).title, '今の設定：claude-opus-5-5 / medium');
  assert.equal(modelChipView(display('opus', null, null, 'launch')).title, '起動の値：opus / 推論不明');
  assert.equal(modelChipView(display(null, 'high', null, 'observed')).title, '最後に観測した値：モデル不明 / high');
  assert.equal(modelChipView(display(null, null)).title, 'Orca から読めない');
  assert.equal(modelChipView(display('m', 'e', true)).title, '今の設定：m / e / fast');
});

class FakeElement {
  readonly tagName: string;
  className = '';
  title = '';
  #text = '';
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  set textContent(value: string) {
    this.#text = String(value);
  }
  get textContent(): string {
    return this.#text;
  }
  set innerHTML(_value: string) {
    throw new Error('innerHTML must not be used');
  }
  setAttribute(): void {
    throw new Error('setAttribute is not expected');
  }
}
const fakeDocument = { createElement: (tag: string) => new FakeElement(tag) };

test('T-07：modelChip は span.model-chip.model-chip--<tone> を textContent と title だけで作る。extraTitle を添える', () => {
  const chip = modelChip(fakeDocument, display('<script>x</script>', 'medium'), '種類：claude') as FakeElement;
  assert.equal(chip.tagName, 'SPAN');
  assert.equal(chip.className, 'model-chip model-chip--normal');
  assert.equal(chip.textContent, '<script>x</script> · medium');
  assert.equal(chip.title, '今の設定：<script>x</script> / medium\n種類：claude');
  const unknown = modelChip(fakeDocument, null) as FakeElement;
  assert.equal(unknown.className, 'model-chip model-chip--unknown');
  assert.equal(unknown.textContent, 'モデル不明');
  assert.equal(unknown.title, 'Orca から読めない');
});

test('T-08：model-chip.css は省略（ellipsis）で1行に収め、SpecDock の変数を先に使い、unknown は薄い色', () => {
  const css = readFileSync(new URL('../../web/embed/model-chip.css', import.meta.url), 'utf8');
  const base = /\.model-chip\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  for (const rule of ['white-space: nowrap', 'overflow: hidden', 'text-overflow: ellipsis', 'max-width: 100%'])
    assert.ok(base.includes(rule), rule);
  assert.match(css, /var\(--ds-/);
  assert.match(css, /\.model-chip--unknown\s*\{[^}]*color:\s*var\(--model-chip-muted\)/);
});
