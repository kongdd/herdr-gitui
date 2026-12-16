import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const settings = new Map();
const agents = ['t1', 'mac/t1', 'mac/t2'].map(address => ({
  address, space: address === 'mac/t1' ? 's1' : 's2', status: 'working', pinned: address === 'mac/t1', title: address,
}));
let order;
globalThis.host = {
  checking: () => true, spaces: () => [], panes: () => [], focused: () => null,
  exec: (...args) => globalThis.gitExec(...args), notify: event => globalThis.toast(event),
  shared: key => settings.get(key), setShared: (key, value) => settings.set(key, value),
  agents: () => agents, layoutOptions: () => ({}), setAgentOrder: list => { order = list; },
  terminals: () => [{ address: 'mac/t3', parent: 't1', state: 'live', status: 'blocked' }],
};
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null } });

// Record controls that actually pass their GPUI .when() conditions.
const controls = new Map();
globalThis.element = () => new Proxy({}, {
  get(target, key, el) {
    return (value, fn) => {
      if (key === 'when' && value) fn(el);
      if (key === 'id') controls.set(value, target);
      target[key] = key === 'on_mouse_down' ? fn : value;
      return el;
    };
  },
});
const mocks = {
  herdr: `export const { agents, terminals, panes, focused, spaces, machines, hc, run, shared,
    setShared, setAgentOrder, window, layoutOptions, checking, openOverlay, exec, notify, watchFolder } = globalThis.host`,
  'gpui-kit': 'export const div = globalThis.element, svg = div;',
  'gpui-base': `export const h_flex = globalThis.element, v_flex = h_flex, Button = { new: id => h_flex().id(id) };`,
  '../address.js': 'export const addressMenu = () => {}, openHelper = () => {}, syncHelperViews = () => {};',
};
registerHooks({ resolve(name, ctx, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, ctx);
  return { url: 'data:text/javascript,' + encodeURIComponent(mocks[name]), shortCircuit: true };
} });
const { SpaceList } = await import('../mods/gitui/sheet-side/spaces.js');
const { AgentList } = await import('../mods/gitui/sheet-side/agents.js');

test('the Spaces button ignores hidden machines, whether expanded or folded', t => {
  t.after(() => settings.clear());
  settings.set('gitui.agents.hiddenMachines', ['amd', 'p520']);
  const spaces = new SpaceList({}, false);
  spaces.machines = [{ name: 'mac' }, { name: 'amd' }, { name: 'p520' }];
  spaces.folded.add('mac');
  spaces.folded.add('p520');
  spaces.grouped({}, false, [], [], {});
  const click = label => {
    spaces.foldAllButton({});
    const button = controls.get('sheet-fold-machines');
    assert.equal(button.tooltip, label);
    button.on_click({}, { notify() {} });
  };
  click('Collapse all visible machines');
  assert.deepEqual(spaces.folded, new Set([null, 'mac', 'p520']));
  click('Expand all visible machines');
  assert.deepEqual(spaces.folded, new Set(['p520']));
});

test('space ↑ pushes once on its own machine, stops row selection and refreshes after failure', async t => {
  const list = new SpaceList({}, false);
  const space = { id: 's1', machine: 'mac', folder: '/repo a', name: 'repo' };
  const key = JSON.stringify([space.machine, space.folder]);
  list.shown.add(space.id);
  list.git[key] = { key, name: 'repo', branch: 'dev', repo: 'common', ahead: 2, behind: 1 };
  const calls = [], notices = [], tasks = [];
  globalThis.gitExec = (cmd, args, options) => {
    calls.push([cmd, args, options]);
    return args[0] === 'for-each-ref' ? { code: 0, stdout: '* refs/heads/dev team refs/heads/topic\n' }
      : { code: 1, stderr: 'rejected' };
  };
  globalThis.toast = event => notices.push(event);
  t.after(() => { delete globalThis.gitExec; delete globalThis.toast; });
  let stopped = 0, refreshed;
  list.refreshGit = keys => { refreshed = new Set(keys); };
  const cx = { notify() {}, stop_propagation() { stopped++; }, spawn(fn) { tasks.push(fn(cx)); } };
  const draw = () => {
    controls.clear();
    list.grouped({ chrome: '#ffffff' }, false, [space], [], {});
    return controls.get('space-push-s1');
  };
  const button = draw();
  assert.equal(button.child, '↑2');
  button.on_mouse_down({}, cx);
  button.on_click({}, cx);
  assert.equal(stopped, 2);
  assert.equal(draw().child, '↑…');
  button.on_click({}, cx);
  await Promise.all(tasks);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], ['git', ['push', '--no-follow-tags', '--', 'team', 'refs/heads/dev:refs/heads/topic'],
    { on: 'mac', cwd: '/repo a', timeout: 120_000 }]);
  assert.equal(notices[0].body, 'rejected');
  assert.deepEqual(refreshed, new Set([key]));
  assert.equal(draw().child, '↑2');
  list.git[key].ahead = 0;
  assert.equal(draw(), undefined);
});

test('space counts include empty spaces and follow both eyes', t => {
  t.after(() => settings.clear());
  const spaces = new SpaceList({}, false);
  const rows = ['s1', 's2', 's3'].map(id => ({ id, name: 'repo', machine: id === 's1' ? 'mac' : null }));
  spaces.shown = new Set(rows.map(s => s.id));
  const draw = (rail = false) => {
    controls.clear();
    spaces.grouped({ chrome: '#ffffff' }, rail, rows, [], {});
    return rows.map(s => controls.get(`space-count-${s.id}`)?.child);
  };
  assert.deepEqual(draw(), ['1', '2', '0']);
  draw(true);
  assert.equal(controls.get('space-s2').tooltip, 'repo · 2 agents');
  settings.set('gitui.agents.hiddenMachines', ['mac']);
  settings.set('gitui.agents.hiddenSpaces', ['s2']);
  assert.deepEqual(draw(), [undefined, undefined, '0']);
});

test('space eye hides only its agents, including pins and helpers, until reopened', t => {
  settings.clear();
  agents.push({ address: 'mac/t3', space: 's1', status: 'blocked', title: 'helper' });
  t.after(() => { settings.clear(); agents.pop(); });
  const spaces = new SpaceList({}, false);
  const space = { id: 's1', name: 'GitUI.rs', machine: 'mac' };
  spaces.shown.add(space.id);
  const list = new AgentList({}, false);
  const theme = { chrome: '#ffffff' };
  const draw = () => {
    controls.clear();
    spaces.grouped(theme, false, [space], [], {});
    return controls.get('space-eye-s1');
  };
  let stopped = false;
  const cx = { notify() {}, stop_propagation() { stopped = true; } };
  assert.equal(draw(), undefined);
  controls.get('space-s1').on_hover(true, cx);
  const eye = draw();
  assert.equal(eye.tooltip, 'Hide agents in GitUI.rs');
  eye.on_mouse_down({}, cx);
  assert.ok(stopped);
  eye.on_click({}, cx);
  controls.get('space-s1').on_hover(false, cx);
  const closed = draw();
  assert.equal(closed.tooltip, 'Show agents in GitUI.rs');
  assert.equal(list.render(theme, false).list.length, 2);
  assert.deepEqual([...list.rowAddresses.values()], ['t1', 'mac/t2']);
  assert.equal(list.render(theme, true).rows.length, 2);
  assert.deepEqual(order, ['t1', 'mac/t2']);
  closed.on_click({}, cx);
  assert.equal(draw(), undefined);
  assert.equal(list.render(theme, false).list.length, 4);
});

test('machine eyes appear on hover and filter counts, pins, helpers and rail independently', t => {
  t.after(() => settings.clear());
  const spaces = new SpaceList({}, false);
  spaces.machines = [{ name: 'mac', state: 'connected' }];
  const list = new AgentList({}, false);
  const theme = { chrome: '#ffffff' };
  const draw = () => {
    controls.clear();
    spaces.grouped(theme, false, [], [], {});
  };
  const cx = { notify() {}, stop_propagation() {} };
  draw();
  assert.equal(controls.has('machine-eye-mac'), false);
  controls.get('machine-mac').on_hover(true, cx);
  draw();
  const eye = controls.get('machine-eye-mac');
  assert.equal(eye.tooltip, 'Hide agents on mac');
  eye.on_click({}, cx);
  assert.equal(list.render(theme, false).list.length, 1);
  assert.deepEqual([...list.rowAddresses.values()], ['t1']);
  assert.deepEqual(order, ['t1']);
  draw();
  assert.equal(controls.get('machine-eye-mac').tooltip, 'Show agents on mac');
  controls.get('machine-mac').on_hover(false, cx);
  controls.get('machine-local').on_hover(true, cx);
  draw();
  const closed = controls.get('machine-eye-mac');
  assert.equal(closed.tooltip, 'Show agents on mac');
  controls.get('machine-eye-').on_click({}, cx);
  assert.deepEqual(list.render(theme, true).rows, []);
  closed.on_click({}, cx);
  draw();
  assert.equal(controls.has('machine-eye-mac'), false);
  assert.equal(list.render(theme, true).list.length, 2);
  assert.deepEqual(order, ['mac/t1', 'mac/t2']);
});
