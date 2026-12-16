import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

let popup, terminals, panes, command, hidden, tabs, refreshButton, gitStatus;
const tabSlots = [];
const calls = [];
globalThis.host = {
  openOverlay: options => { popup = options; },
  checking: () => false, focused: () => ({ terminal: 't1' }),
  layout: () => ({ hidden, children: [{ id: 'agents' }] }),
  nextCommand: () => { const key = command; command = null; return key || new Promise(() => {}); },
  props: () => popup.props, closeOverlay() {},
  theme: () => ({ background: '#ffffff', chrome: '#eeeeee', foreground: '#000000', muted: '#888888' }),
  layoutOptions: () => ({}), settings: () => ({ zoom: 1 }), shared() {},
  terminals: () => terminals, panes: () => panes, keys: () => [], window: () => ({}),
  spaces: () => [{ id: 's', active: true, folder: '/project', tabs }],
  exec: (cmd, args) => {
    calls.push([cmd, ...args]);
    return { code: 0, stdout: args.includes('status') ? gitStatus : '/repo\n' };
  },
  run: (...args) => calls.push(args),
};
const mocks = {
  herdr: `export const { openOverlay, props, theme, closeOverlay, terminals, terminalRows, panes, run, appHome,
    checking, nextCommand, exec, focused, hc, notify, spaces, layout, setShared, shared, keys, window,
    layoutOptions, settings, watchFolder } = globalThis.host;
    export const readTextFile = async () => 'new line\\n';`,
  'gpui-kit': 'export class View {} export const div = globalThis.element, image = div, svg = div, PathBuilder = div, Background = div;',
  'gpui-base': `export const h_flex = globalThis.element, v_flex = h_flex, Button = h_flex, ScrollHandle = h_flex,
    InputState = h_flex, Input = h_flex, Scrollbar = { vertical: h_flex }, v_virtual_list = h_flex;`,
  './sheet-side/main.js': `export default class {
    render() { return globalThis.host.panes().find(p => p.focused)?.terminal; }
  } export const formatShortcut = () => "";`,
};
registerHooks({ resolve(name, ctx, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, ctx);
  return { url: 'data:text/javascript,' + encodeURIComponent(mocks[name]), shortCircuit: true };
} });

// Record the menu rows and click callbacks without a Herdr window.
globalThis.element = () => new Proxy({}, {
  get(target, key, el) {
    if (key === 'row') return target;
    return value => {
      if (key === 'id' && value.startsWith('tab-slot-')) tabSlots.push(target);
      if (key === 'id' && value === 'refresh-changes') refreshButton = target;
      target[key] = value;
      return el;
    };
  },
});
globalThis.element.new = globalThis.element.fill = globalThis.element;
const { openAddressMenu, openHelper, paste, syncHelperViews } = await import('../mods/gitui/address.js');
const { default: GitUI } = await import('../mods/gitui/main.js');
const { openTabMenu } = await import('../mods/gitui/menu.js');

test('Agents reads live focus on each root render without a hover or timer', () => {
  popup = { props: { part: 'agents', sidebar: 'sheet-side' } };
  const view = new GitUI();
  view.init({}, {});
  panes = [{ terminal: 't1', focused: true }];
  assert.equal(view.render(), 't1');
  panes = [{ terminal: 'mac/t2', focused: true }];
  assert.equal(view.render(), 'mac/t2');
});

const tabContext = { spawn() {}, timer: { every() {}, after() {} }, focus_handle: () => ({ focus() {} }) };

test('Changes refresh scans again before the poll interval and shows new files', async () => {
  popup = { props: { part: 'changes', bare: true } };
  gitStatus = '';
  const tasks = [];
  const cx = {
    ...tabContext, notify() {}, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    spawn(fn) { tasks.push(fn(cx)); return { is_done: () => false }; },
  };
  const view = new GitUI();
  view.init({}, cx);
  await Promise.all(tasks);
  view.render(cx);
  assert.deepEqual(view.changes.files, []);
  gitStatus = '?? new.txt\0';
  refreshButton.on_click({}, cx);
  await Promise.all(tasks);
  assert.equal(calls.splice(0).filter(args => args.includes('status')).length, 2);
  assert.equal(view.changes.files[0].path, 'new.txt');
  assert.equal(view.changes.files[0].add, 1);
});

test('Tab strip follows the active space on each root render', () => {
  popup = { props: { part: 'tabs' } };
  panes = [];
  const view = new GitUI();
  view.init({}, tabContext);
  tabs = [{ id: 'a', active: true }];
  view.render(tabContext);
  assert.deepEqual(tabSlots.splice(0).map(slot => slot.id), ['tab-slot-a']);
  tabs = [{ id: 'b' }, { id: 'c', active: true }];
  view.render(tabContext);
  assert.deepEqual(tabSlots.splice(0).map(slot => slot.id), ['tab-slot-b', 'tab-slot-c']);
});

test('Crowded tabs keep their minimum width and only strip automatic Pi prefixes', () => {
  popup = { props: { part: 'tabs' } };
  tabs = [{ id: 'a', active: true }, { id: 'b', named: true, name: 'π - custom' }, { id: 'c' }];
  panes = tabs.map(({ id }) => ({
    tab: id, title: 'π - project', program: { key: 'pi', name: 'Pi', agent: true, icon: id === 'c' ? null : 'pi.svg' },
  }));
  const view = new GitUI();
  view.init({}, tabContext);
  view.render(tabContext).row.on_size_change({ width: 640 }, { notify() {} });
  tabSlots.length = 0;
  view.render(tabContext);
  const rows = tabSlots.splice(0).map(slot => slot.child.row);
  assert.deepEqual(rows.map(row => row.w), [120, 120, 120]);
  assert.deepEqual(rows.map(row => row.tooltip), ['project', 'π - custom', 'π - project']);
});

test('Only the toolbar opens projects, not the tab overflow popup', async () => {
  const cx = { ...tabContext, spawn: fn => fn(cx) };
  async function launch(id, props = { part: 'tabs' }) {
    popup = { props };
    command = id;
    new GitUI().init({}, cx);
    await new Promise(resolve => setImmediate(resolve));
    return calls.splice(0);
  }
  panes = [];
  assert.deepEqual(await launch('gitui'), [
    ['/usr/bin/git', '-C', '/project', 'rev-parse', '--show-toplevel'],
    ['/Applications/GitUI.app/Contents/MacOS/gitui-launcher', '/repo'],
  ]);
  for (const [id, name] of [['vscode', 'Visual Studio Code'], ['zed', 'Zed'], ['explorer', 'Explorer']])
    assert.deepEqual(await launch(id), [['/usr/bin/open', '-a', name, '/project']]);
  assert.deepEqual(await launch('zed', { part: 'tabs', hidden: ['tab1'] }), []);
  assert.deepEqual(await launch('paste'), []);
  hidden = true;
  assert.deepEqual(await launch('paste'), [['terminal.paste']]);
  hidden = false;
});

test('Cmd+V copies the hovered address, otherwise pastes once', () => {
  const cx = { write_to_clipboard: text => calls.push(['copy', text]) };
  function dispatch(list) {
    paste(cx, list);
    return calls.splice(0);
  }
  const list = { hovered: 'helper-t1-mac/t2', rowAddresses: new Map([['helper-t1-mac/t2', 'mac/t2']]) };
  assert.deepEqual(dispatch(list), [['copy', 'mac/t2']]);
  list.rowAddresses.clear();
  assert.deepEqual(dispatch(list), [['terminal.paste']]);
});

function contextMenu() {
  const view = new GitUI();
  view.init({}, { new(View, options) {
    const menu = new View();
    menu.init(options, { focus_handle: () => ({ focus() {} }) });
    return menu;
  } });
  return view.render().render().row;
}

test('Tab copies its own terminal, preferring its focused split; mod-only tabs keep Rename first', () => {
  panes = [
    { tab: 'other', terminal: 't1', focused: true },
    { tab: 'a', terminal: 'mac/t2', program: { agent: true } },
    { tab: 'a', terminal: 'mac/t3', focused: true },
    { tab: 'b', terminal: null },
  ];
  openTabMenu('a', 'space');
  const copied = [];
  contextMenu().children[0].row.child.row.on_click({}, { write_to_clipboard: s => copied.push(s) });
  assert.deepEqual(copied, ['mac/t3']);
  openTabMenu('b', 'space');
  calls.length = 0;
  contextMenu().on_key_down({ key: 'enter' }, {});
  assert.deepEqual(calls, [['tab.rename', { id: 'b' }]]);
});

test('Pane copies the clicked remote address and keeps split and close actions', () => {
  panes = [{ pane: 'p1', terminal: 't1', focused: true }, { pane: 'p2', terminal: 'mac/t2' }];
  terminals = [{ address: 'mac/t2' }];
  popup = { props: { tab: 'pane', target: { pane: 'p2', terminal: 'mac/t2' } } };
  const menu = contextMenu();
  const copied = [];
  menu.on_key_down({ key: 'enter' }, { write_to_clipboard: s => copied.push(s) });
  assert.deepEqual(copied, ['mac/t2']);
  calls.length = 0;
  menu.children[2].row.child.row.on_click();
  menu.children.at(-1).row.child.row.on_click();
  assert.deepEqual(calls, [
    ['pane.split', { direction: 'right', pane: 'p2' }],
    ['pane.close', { pane: 'p2' }],
  ]);
});

function menu(address) {
  openAddressMenu(address);
  assert.equal(popup.height, 72);
  const rows = new GitUI().render().row.children;
  assert.equal(rows[1].row.child, 'Close');
  return rows[1].row.on_click;
}

test('Pi helpers open one detachable client in their own space, then select or reopen it', () => {
  calls.length = 0;
  const child = { address: 'mac/t2', labels: { 'pi.lite.native': 'claim' } };
  const create = ['tab.new', { space: 's', name: 'Pi · t2', argv: ['hc', 'attach', '--history', '1000', 't2'] }];
  tabs = [{ id: 'other', name: 'Pi · t2' }];
  terminals = [{ address: 'mac/t3', argv: ['/bin/zsh', '-l'] }];
  panes = [{ tab: 'other', pane: 'p3', terminal: 'mac/t3' }];
  openHelper(child, 's');
  openHelper(child, 's');
  assert.deepEqual(calls.splice(0), [create]);

  tabs.push({ id: 'view', name: 'Renamed' });
  terminals.push({ address: 'mac/t4', argv: ['zsh', ...create[1].argv] });
  syncHelperViews(terminals, Date.now());
  openHelper(child, 's');
  assert.deepEqual(calls, []); // The terminal was published before its pane.
  panes.push({ tab: 'view', pane: 'p4', terminal: 'mac/t4' });
  syncHelperViews(terminals, Date.now());
  openHelper(child, 's');
  assert.deepEqual(calls.pop(), ['pane.focus', { pane: 'p4' }]);
  tabs.pop();
  terminals.pop();
  panes.pop();
  openHelper(child, 's');
  assert.deepEqual(calls.pop(), create);
  syncHelperViews(terminals, Date.now() + 3000);
  terminals.push({ address: 't4', argv: create[1].argv });
  panes.push({ tab: 'local', pane: 'p5', terminal: 't4' });
  openHelper(child, 's');
  assert.deepEqual(calls.pop(), create);
  openHelper({ address: 't3' }, 's');
  assert.deepEqual(calls.pop(), ['terminal.peek', { terminal: 't3' }]);
});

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
