import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

let popup, terminals, panes, command, hidden, tabs, gitStatus, gitExec, folder;
const controls = new Map(), tabSlots = [];
const calls = [], settings = new Map();
globalThis.host = {
  openOverlay: options => { popup = options; },
  checking: () => false, focused: () => ({ terminal: 't1' }),
  layout: () => ({ hidden, children: [{ id: 'agents' }] }),
  nextCommand: () => { const key = command; command = null; return key || new Promise(() => {}); },
  props: () => popup.props, closeOverlay() {},
  theme: () => ({ background: '#ffffff', chrome: '#eeeeee', foreground: '#000000', muted: '#888888' }),
  layoutOptions: () => ({}), settings: () => ({ zoom: 1 }), shared: key => settings.get(key),
  setShared: (key, value) => settings.set(key, value),
  agents: () => [{ address: 't1', app: 'pi', space: 's' }],
  terminals: () => terminals, panes: () => panes, keys: () => [], window: () => ({}),
  spaces: () => [{ id: 's', active: true, folder: folder ?? '/project', tabs }],
  exec: (cmd, args, options) => {
    if (gitExec) return gitExec(cmd, args, options);
    calls.push([cmd, ...args]);
    return { code: 0, stdout: args.includes('status') ? gitStatus : '/repo\n' };
  },
  run: (...args) => calls.push(args), notify: (...args) => calls.push(['notify', ...args]),
};
const mocks = {
  herdr: `export const { openOverlay, props, theme, closeOverlay, agents, terminals, terminalRows, panes, run, appHome,
    checking, nextCommand, exec, focused, hc, notify, spaces, layout, setShared, shared, keys, window,
    layoutOptions, settings, watchFolder, pickFolder, writeTextFile } = globalThis.host;
    export const readTextFile = async () => 'new line\\n';`,
  'gpui-kit': 'export class View {} export const div = globalThis.element, image = div, svg = div, PathBuilder = div, Background = div;',
  'gpui-base': `export const h_flex = globalThis.element, v_flex = h_flex, Button = h_flex, ScrollHandle = h_flex,
    InputState = h_flex, Input = h_flex, Textarea = h_flex, TextareaState = h_flex, TextView = { markdown: h_flex }, Scrollbar = { vertical: h_flex }, v_virtual_list = h_flex;`,
  './sheet-side/main.js': `export default class {
    render() { return globalThis.host.panes().find(p => p.focused)?.terminal; }
  } export const formatShortcut = () => "";`,
  '../sheet-side/main.js': `export default class {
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
      if (key === 'id' && /^(root-|t[12]:|details-|refresh-changes|stage-all|unstage-all|commit|staged-)/.test(value)) controls.set(value, target);
      if (key === 'child') (target.childNodes ??= []).push(value);
      target[key] = value;
      return el;
    };
  },
});
globalThis.element.new = globalThis.element.fill = globalThis.element.linear_gradient = globalThis.element;
globalThis.window = { paint_path: globalThis.element };
const { openAddressMenu, openHelper, paste, syncHelperViews } = await import('../mods/gitui/agents/address.js');
const { default: GitUI } = await import('../mods/gitui/main.js');
const { openTabMenu } = await import('../mods/gitui/views/menu.js');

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

test('Legion expands native seats and opens SDK leaves by owner, session and id', () => {
  const labels = child => ({ 'gitui.children': JSON.stringify({ session: 'sess', children: [
    { n: 1, status: 'running', task: 'inspect', ...child },
  ] }) });
  terminals = [
    { address: 't1', state: 'live', labels: labels({ agent: 'worker', terminal: 't2' }) },
    { address: 't2', parent: 't1', state: 'live', labels: labels({ agent: 'scout', backend: 'sdk', id: 'job' }) },
  ];
  popup = { props: { part: 'legion' } };
  const view = new GitUI();
  view.init({}, {});
  const click = id => {
    controls.clear();
    view.render();
    controls.get(id).on_click({}, { notify() {} });
  };
  click('root-t1');
  click('root-t1');
  assert.ok(!controls.has('t1:worker:sess:1'));
  click('t1:worker:sess:1');
  assert.ok(!controls.has('t2:scout:sess:job'));
  click('t2:scout:sess:job');
  click('details-t2:scout');
  const { owner, session, id } = popup.props.sdkTask;
  assert.deepEqual([owner, session, id], ['t2', 'sess', 'job']);
});

test('Legion expands SDK reports under their manager without changing the transport owner', () => {
  const sdk = (n, id, parentId) => ({
    n, id, parentId, agent: 'worker', backend: 'sdk', status: 'running', task: 'analyse',
  });
  const children = [sdk(3, 'leaf', 'middle'), sdk(2, 'middle', 'root'), sdk(1, 'root')];
  const snapshot = JSON.stringify({ session: 'sess', children });
  terminals = [{ address: 't1', state: 'live', labels: { 'gitui.children': snapshot } }];
  popup = { props: { part: 'legion' } };
  const view = new GitUI();
  view.init({}, {});
  const click = id => {
    controls.clear();
    view.render();
    assert.ok(controls.has(id), id);
    controls.get(id).on_click({}, { notify() {} });
  };
  click('t1:worker:sess:root');
  assert.ok(!controls.has('t1:worker:sess:middle'));
  click('t1:root:worker:sess:middle');
  assert.ok(!controls.has('t1:root:middle:worker:sess:leaf'));
  click('t1:root:middle:worker:sess:leaf');
  click('details-t1:root:middle:worker');
  const { owner, session, id, parentId } = popup.props.sdkTask;
  assert.deepEqual([owner, session, id, parentId], ['t1', 'sess', 'leaf', 'middle']);
});

function changesView() {
  popup = { props: { part: 'changes', bare: true } };
  const tasks = [];
  const cx = {
    ...tabContext, notify() {}, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    spawn(fn) { tasks.push(fn(cx)); return { is_done: () => false }; },
  };
  const view = new GitUI();
  view.init({}, cx);
  return {
    panel: view.changes,
    async flush() { while (tasks.length) await Promise.all(tasks.splice(0)); },
    click(id) { view.render(cx); controls.get(id).on_click({}, cx); },
  };
}

test('Changes refresh scans again before the poll interval and shows new files', async () => {
  gitStatus = '';
  const { panel, flush, click } = changesView();
  await flush();
  assert.deepEqual(panel.files, []);
  gitStatus = '?? new.txt\0';
  click('refresh-changes');
  await flush();
  assert.equal(calls.splice(0).filter(args => args.includes('status')).length, 2);
  assert.equal(panel.files[0].path, 'new.txt');
  assert.equal(panel.files[0].add, 1);
});

test('unresolved conflicts block stage all, unstage all and commit', async () => {
  gitStatus = 'UU conflict.txt\0M  staged.txt\0';
  const { panel, flush, click } = changesView();
  await flush();
  assert.equal(panel.conflicted, true);
  panel.message = 'Merge';
  for (const id of ['stage-all', 'unstage-all', 'commit']) {
    click(id);
    await flush();
  }
  const writes = calls.splice(0).filter(([, cmd]) => ['add', 'reset', 'commit'].includes(cmd));
  assert.deepEqual(writes, []);
});

test('Staged shows index-only diffs, supports bulk actions and commits only the index', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'gitui-changes-'));
  folder = dir;
  gitExec = (cmd, args, { cwd }) => {
    const result = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
    if (result.error) throw result.error;
    return { code: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  t.after(() => { folder = gitExec = undefined; rmSync(dir, { recursive: true, force: true }); });
  const git = (...args) => {
    const result = gitExec('git', args, { cwd: dir });
    assert.equal(result.code, 0, result.stderr);
    return result.stdout;
  };
  git('init', '-q');
  git('config', 'user.name', 'GitUI');
  git('config', 'user.email', 'gitui@example.com');
  git('config', 'commit.gpgsign', 'false');
  const write = text => writeFileSync(join(dir, 'mixed.txt'), text);
  write('initial\n');
  git('add', '-A');

  const { panel, flush, click } = changesView();
  await flush();
  assert.equal(panel.staged[0].path, 'mixed.txt');
  assert.equal(panel.rows.at(-1).text, 'initial');
  click('unstage-all');
  await flush();
  assert.equal(panel.staged.length, 0);
  assert.equal(git('status', '--porcelain'), '?? mixed.txt\n');
  click('stage-all');
  await flush();
  assert.equal(panel.files.length, 0);
  assert.equal(panel.staged[0].status, 'A');
  panel.message = 'Initial';
  click('commit');
  await flush();

  write('initial\nstaged\n');
  git('add', '-A');
  write('initial\nstaged\nunstaged\n');
  click('refresh-changes');
  await flush();
  assert.equal(panel.files[0].add, 1);
  assert.equal(panel.staged[0].add, 1);
  assert.equal(panel.rows.at(-1).text, 'unstaged');
  click('staged-mixed.txt');
  await flush();
  assert.equal(panel.rows.at(-1).text, 'staged');
  panel.message = 'Staged only';
  const run = gitExec;
  gitExec = (cmd, args, opts) => args.includes('status')
    ? { code: 1, stderr: 'scan failed' } : run(cmd, args, opts);
  click('refresh-changes');
  await flush();
  assert.match(panel.error, /scan failed/);
  assert.equal(panel.canCommit, false);
  assert.equal(panel.canUnstage, false);
  gitExec = run;
  click('refresh-changes');
  await flush();
  click('commit');
  await flush();
  assert.equal(git('show', 'HEAD:mixed.txt'), 'initial\nstaged\n');
  assert.equal(git('status', '--porcelain'), ' M mixed.txt\n');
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
  assert.equal(popup.height, 165);
  const rows = new GitUI().render().row.children;
  assert.equal(rows[2].row.child, 'Close Agent');
  assert.equal(rows[3].row.child, 'Close Subagents');
  assert.equal(rows[3].row.on_click, undefined);
  return rows[2].row.on_click;
}

test('Local agents show only Copy Address Local', () => {
  terminals = [{ address: 't1', state: 'live' }];
  panes = [{ terminal: 't1', tab: 'main' }];
  openAddressMenu('t1');
  assert.equal(popup.height, 134);
  const rows = new GitUI().render().row.children;
  assert.deepEqual(rows.map(row => row.row.childNodes[0]), ['Copy Address Local', 'Close Agent', 'Close Subagents', 'Close Subagents Dead']);
  assert.equal(rows[0].row.childNodes[1].row.child, 't1');
  const copied = [];
  rows[0].row.on_click({}, { write_to_clipboard: value => copied.push(value) });
  assert.deepEqual(copied, ['t1']);
});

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

test('Close Agent targets the live subagent, never its parent or a shared tab', () => {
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

test('Close Subagents Dead rechecks activity and protects active reports', async t => {
  const { isDead } = await import('../mods/gitui/agents/pi-children.js');
  const now = Date.now(), old = now - 901_000;
  assert.equal(isDead({ lastActivity: now - 900_000 }, now), false);
  assert.equal(isDead({ lastActivity: old }, now), true);
  const owner = { address: 't1', state: 'live', labels: {} };
  terminals = [owner, { address: 't2', parent: 't1', state: 'live' }];
  panes = [];
  const children = Array.from({ length: 7 }, (_, i) => ({
    n: i + 1, id: 'id' + i, status: 'running', task: 'work', agent: 'worker', backend: 'sdk', lastActivity: old,
  }));
  Object.assign(children[2], { parentId: 'id1', lastActivity: now });
  children[3].status = 'pending';
  children[4].status = 'completed';
  delete children[5].lastActivity;
  children.push({ n: 8, agent: 'worker', terminal: 't2', task: 'old', status: 'running', lastActivity: old });
  const publish = () => { owner.labels['gitui.children'] = JSON.stringify({ session: 'session1', children }); };
  publish();
  openAddressMenu('t1');
  assert.deepEqual(popup.props.dead, ['t1/session1/id0', 't1/session1/id4', 't1/session1/id6']);
  const row = new GitUI().render().row.children[2].row;
  assert.equal(row.child, 'Close Subagents Dead');
  children[6].lastActivity = now;
  children[7].n++;
  publish();
  calls.length = 0;
  t.after(() => { gitExec = undefined; settings.clear(); });
  gitExec = (_, args) => {
    calls.push(args[5]);
    return { code: 0, stdout: JSON.stringify({ id: args[5], status: 'canceling' }) };
  };
  const pending = [];
  row.on_click({}, { spawn(fn) { pending.push(fn()); } });
  await Promise.all(pending);
  assert.deepEqual(calls, ['id0']);
  openAddressMenu('t1');
  assert.ok(!popup.props.sdk.includes('t1/session1/id4'));
});

test('Dead cleanup uses guarded cancellation and keeps refused tasks visible', async t => {
  const owner = { address: 't1', state: 'live', labels: {} };
  const children = [
    { n: 1, id: 'dead', agent: 'worker', task: 'work', status: 'running', backend: 'sdk', lastActivity: Date.now() - 901_000 },
    { n: 2, id: 'paused', agent: 'worker', task: 'work', status: 'running', backend: 'sdk', lastActivity: Date.now() - 901_000, protectedFromCleanup: true },
    { n: 3, agent: 'native', task: 'work', status: 'running', terminal: 't2', lastActivity: Date.now() - 901_000 },
  ];
  const publish = () => { owner.labels['gitui.children'] = JSON.stringify({ session: 'session', children }); };
  terminals = [owner, { address: 't2', parent: 't1', state: 'live' }];
  panes = [];
  calls.length = 0;
  t.after(() => { gitExec = undefined; settings.clear(); });
  gitExec = (_, args) => { calls.push(args[3]); return { code: 1, stderr: 'not dead' }; };
  publish();
  openAddressMenu('t1');
  assert.deepEqual(popup.props.dead, ['t1/session/dead']);
  const row = new GitUI().render().row.children[2].row;
  const pending = [];
  row.on_click({}, { spawn(fn) { pending.push(fn()); } });
  await Promise.all(pending);
  assert.equal(calls[0], 'cancel-dead');
  assert.equal(calls[1][0], 'notify');
  children[0].status = 'aborted';
  publish();
  openAddressMenu('t1');
  assert.ok(popup.props.sdk.includes('t1/session/dead'));
});

test('Close Subagents targets the original remote SDK snapshot, leaving its owner and new work alone', async t => {
  calls.length = 0;
  const owner = { address: 'mac/t1', state: 'live', labels: {} };
  terminals = [owner, { address: 't1', state: 'live' }];
  panes = [{ terminal: owner.address, tab: 'main' }];
  const sdk = (n, status, parentId) => ({ n, id: 'id' + n, parentId, status, task: 'check', agent: 'worker', backend: 'sdk' });
  const children = [sdk(1, 'running'), sdk(2, 'pending'), sdk(3, 'running', 'id1'), sdk(4, 'failed')];
  const publish = session => { owner.labels['gitui.children'] = JSON.stringify({ session, children }); };
  const menuRows = () => {
    openAddressMenu(owner.address);
    return new GitUI().render().row.children.map(el => el.row);
  };
  const pending = [];
  const cx = { spawn(fn) { pending.push(fn()); } };
  t.after(() => { gitExec = undefined; settings.clear(); });
  gitExec = (_, args, options) => {
    calls.push([options.on, ...args.slice(3)]);
    return { code: 0, stdout: JSON.stringify({ id: args[5], status: 'canceling' }) };
  };
  publish('session1');
  const rows = menuRows();
  assert.deepEqual(rows.map(row => row.childNodes[0]), ['Copy Address', 'Copy Address Local', 'Close Agent', 'Close Subagents', 'Close Subagents Dead']);
  const hint = rows[0].childNodes[1].row;
  assert.equal(hint.child, owner.address);
  assert.equal(hint.text_color, '#888888');
  assert.equal(rows[1].childNodes[1].row.child, 't1');
  assert.equal(popup.height, 165);
  children.push(sdk(5, 'running'));
  publish('session1');
  rows[3].on_click({}, cx);
  await Promise.all(pending);
  assert.deepEqual(calls.splice(0), [
    ['mac', 'cancel', 'session1', 'id1', 't1'],
    ['mac', 'cancel', 'session1', 'id2', 't1'],
  ]);
  for (const task of children.slice(0, 3)) task.status = 'aborted';
  publish('session1');
  const stale = menuRows();
  assert.deepEqual(popup.props.sdk, ['mac/t1/session1/id5']);
  publish('session2');
  stale[3].on_click({}, cx);
  assert.deepEqual(calls, []);
  children[4].status = 'completed';
  publish('session2');
  menuRows()[3].on_click({}, cx);
  const empty = menuRows();
  assert.deepEqual(empty.map(row => row.childNodes[0]), ['Copy Address', 'Copy Address Local', 'Close Agent', 'Close Subagents', 'Close Subagents Dead']);
  assert.equal(empty[3].on_click, undefined);
  assert.equal(JSON.parse(owner.labels['gitui.children']).children.length, 5);
  assert.deepEqual(calls, []);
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
  assert.equal(popup.height, 165);
  openAddressMenu('mac/t2');
  const rows = new GitUI().render().row.children;
  assert.equal(popup.height, 165);
  assert.equal(rows[2].row.child, 'Close Agent');
  assert.equal(rows[3].row.child, 'Close Subagents');
  terminals[3].parent = 'mac/t1';
  terminals[5].state = 'exited';
  rows[3].row.on_click();
  assert.deepEqual(calls, [
    ['terminal.kill', { terminal: 'mac/t5' }],
    ['terminal.kill', { terminal: 'mac/t3' }],
  ]);
});
