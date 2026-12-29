// 外枠の引き出しに置いた /embed/agent（portal=1）が、枠の中の未処理の Escape を親へ知らせる口（agent-view.js の watchPortalEscape）。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { watchPortalEscape } from '../../web/embed/agent-view.js';

const PARENT_ORIGIN = 'http://portal.example:8766';

type KeyInit = { key?: string; [name: string]: unknown };

/** 偽の窓と偽の親。press は keydown を1回起こす（handle は、窓より先に受ける既存の操作の代わり）。 */
function rig(search: string, { embedded = true } = {}) {
  const posted: unknown[][] = [];
  const parent = { postMessage: (...args: unknown[]) => posted.push(args) };
  const target = new EventTarget();
  const win = {
    location: { search, hostname: 'portal.example' },
    parent: parent as unknown,
    addEventListener: target.addEventListener.bind(target),
  };
  if (!embedded) win.parent = Object.assign(win, parent);
  watchPortalEscape(win);
  const press = (init: KeyInit = {}, handle?: (event: Event) => void) => {
    const event = new Event('keydown', { cancelable: true });
    for (const [name, value] of Object.entries({ key: 'Escape', ...init })) {
      Object.defineProperty(event, name, { value });
    }
    handle?.(event);
    target.dispatchEvent(event);
    return event;
  };
  return { posted, press };
}

test('portal=1 の枠は Escape で、種類だけの知らせを同じホスト名の http の 8766 へ1回送る', () => {
  const { posted, press } = rig('?id=agent-1&theme=dark&portal=1');
  const event = press();
  assert.deepEqual(posted, [[{ type: 'orca-web:close' }, PARENT_ORIGIN]]);
  assert.equal(event.defaultPrevented, false);
});

test('portal=1 でない埋め込みと、枠に入っていない画面は送らない', () => {
  for (const search of ['', '?id=agent-1', '?id=agent-1&head=compact', '?portal=0', '?portal=', '?portal=true']) {
    const { posted, press } = rig(search);
    press();
    assert.deepEqual(posted, [], search);
  }
  const top = rig('?portal=1', { embedded: false });
  top.press();
  assert.deepEqual(top.posted, []);
});

test('変換中・処理済み・押し続け・修飾キー付き・ほかのキーでは送らない', () => {
  const { posted, press } = rig('?portal=1');
  for (const init of [
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
    { shiftKey: true },
    { altKey: true },
    { ctrlKey: true },
    { metaKey: true },
    { key: 'Enter' },
    { key: 'a' },
  ]) {
    press(init);
    assert.deepEqual(posted, [], JSON.stringify(init));
  }
  press({}, (event) => event.preventDefault());
  assert.deepEqual(posted, []);
});

test('知らせの口は /embed/agent の入口だけが使う', () => {
  const root = new URL('../../web/', import.meta.url);
  const users = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.js'))
    .filter((path) => /^watchPortalEscape\(window\);$/m.test(readFileSync(new URL(path, root), 'utf8')));
  assert.deepEqual(users, ['embed/agent-frame.js']);
});
