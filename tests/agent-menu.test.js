import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

let popup, terminals, panes;
const calls = [];
globalThis.host = {
  openOverlay: options => { popup = options; },
  props: () => popup.props, theme: () => ({}), closeOverlay() {},
  terminals: () => terminals, panes: () => panes,
  run: (...args) => calls.push(args),
};
const mocks = {
  herdr: `export const { openOverlay, props, theme, closeOverlay, terminals, panes, run,
    exec, focused, hc, notify, spaces, layout, setShared, shared } = globalThis.host`,
  'gpui-kit': 'export class View {} export const div = globalThis.element, image = div, svg = div;',
  'gpui-base': 'export const h_flex = globalThis.element, v_flex = h_flex;',
  './tabs.js': 'export default class Tabs {}',
  './sheet-side/main.js': 'export default class {}',
};
registerHooks({ resolve(name, ctx, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, ctx);
  return { url: 'data:text/javascript,' + encodeURIComponent(mocks[name]), shortCircuit: true };
} });

// Record the menu rows and click callbacks without a Herdr window.
globalThis.element = () => new Proxy({}, {
  get(target, key, el) {
    if (key === 'row') return target;
    return value => { target[key] = value; return el; };
  },
});
const { openAddressMenu } = await import('../mods/gitui/address.js');
const { default: GitUI } = await import('../mods/gitui/main.js');
function menu(address) {
  openAddressMenu(address);
  assert.equal(popup.height, 72);
  const rows = new GitUI().render().row.children;
  assert.equal(rows[1].row.child, 'Close');
  return rows[1].row.on_click;
}

test('Close targets the live subagent, never its parent or a shared tab', () => {
  calls.length = 0;
  terminals = [{ address: 'mac/t2', parent: 'mac/t1', state: 'live' }];
  panes = [{ terminal: 'mac/t1', tab: 'tab1' }];
  menu('mac/t2')();
  panes.push({ terminal: 'mac/t2', tab: 'tab1' });
  const close = menu('mac/t2');
  close();
  terminals[0].state = 'exited';
  close();
  menu('mac/t1')();
  assert.deepEqual(calls, [
    ['terminal.kill', { terminal: 'mac/t2' }],
    ['terminal.kill', { terminal: 'mac/t2' }],
    ['tab.close', { id: 'tab1' }],
  ]);
});

test('Close Subagents closes only live descendants of the selected row, deepest first', () => {
  calls.length = 0;
  terminals = [
    { address: 'mac/t1', state: 'live' },
    { address: 'mac/t2', parent: 'mac/t1', state: 'live' },
    { address: 'mac/t3', parent: 'mac/t2', state: 'live' },
    { address: 'mac/t4', parent: 'mac/t2', state: 'live' },
    { address: 'mac/t5', parent: 'mac/t3', state: 'live' },
    { address: 'mac/t6', parent: 'mac/t2', state: 'live' },
  ];
  panes = [{ terminal: 'mac/t1', tab: 'a' }, { terminal: 'mac/t5', tab: 'b' }];
  openAddressMenu('mac/t1');
  assert.equal(popup.height, 103);
  openAddressMenu('mac/t2');
  const rows = new GitUI().render().row.children;
  assert.equal(popup.height, 103);
  assert.equal(rows[1].row.child, 'Close Subagents');
  assert.equal(rows[2].row.child, 'Close');
  terminals[3].parent = 'mac/t1';
  terminals[5].state = 'exited';
  rows[1].row.on_click();
  assert.deepEqual(calls, [
    ['terminal.kill', { terminal: 'mac/t5' }],
    ['terminal.kill', { terminal: 'mac/t3' }],
  ]);
});
