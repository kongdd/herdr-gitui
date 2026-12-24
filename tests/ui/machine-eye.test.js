import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const settings = new Map();
const agents = ['t1', 'mac/t1', 'mac/t2'].map(address => ({
  address, space: address === 'mac/t1' ? 's1' : 's2', status: 'working', pinned: address === 'mac/t1', title: address,
}));
const terminals = [{ address: 'mac/t3', parent: 't1', state: 'live', status: 'blocked' }];
let order;
globalThis.host = {
  checking: () => !globalThis.active, spaces: () => [], panes: () => [], focused: () => null,
  exec: (...args) => globalThis.gitExec(...args), notify: event => globalThis.toast(event),
  pickFolder: async () => globalThis.folder, writeTextFile: async (...args) => globalThis.save(...args),
  shared: key => settings.get(key), setShared: (key, value) => settings.set(key, value),
  agents: () => agents, layoutOptions: () => globalThis.options ?? {}, setAgentOrder: list => { order = list; },
  terminals: () => terminals, openOverlay: spec => { globalThis.dialog = spec; },
};
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null } });

// Record controls that actually pass their GPUI .when() conditions.
const controls = new Map();
globalThis.element = () => new Proxy({}, {
  get(target, key, el) {
    if (key === 'row') return target;
    return (value, fn) => {
      if (key === 'when' && value) fn(el);
      if (key === 'id') controls.set(value, target);
      if (key === 'child' && value?.row?.id?.startsWith('sdk-')) value.row.container = target;
      target[key] = key === 'on_mouse_down' ? fn : value;
      return el;
    };
  },
});
const mocks = {
  herdr: `export const { agents, terminals, panes, focused, spaces, machines, hc, run, shared, layout,
    setShared, setAgentOrder, window, layoutOptions, checking, openOverlay, closeOverlay, exec, notify, watchFolder, pickFolder, writeTextFile } = globalThis.host;
    export const settings = () => ({ zoom: 2 });`,
  'gpui-kit': 'export const div = globalThis.element, svg = div;',
  'gpui-base': `export const h_flex = globalThis.element, v_flex = h_flex, Button = { new: id => h_flex().id(id) },
    TextView = { markdown: (id, text) => h_flex().id(id).child(text) }, Input = { new: h_flex },
    InputState = { new: () => ({ text: '', on(key, fn) { this[key] = fn; }, value() { return this.text; },
      set_value(v) { this.text = v; }, set_auto_grow() {}, focus() {} }) }, Textarea = Input, TextareaState = InputState,
    ScrollHandle = { new: () => ({ offset: () => ({ y: 0 }), viewport_size: () => ({ height: 0 }),
      content_size: () => ({ height: 0 }), scroll_to_item(index) { this.last = index; } }) };`,
};
registerHooks({ resolve(name, ctx, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, ctx);
  return { url: 'data:text/javascript,' + encodeURIComponent(mocks[name]), shortCircuit: true };
} });
const { SpaceList } = await import('../../mods/gitui/sheet-side/spaces.js');
const { AgentList } = await import('../../mods/gitui/sheet-side/agents.js');

test('helpers show the role and latest instruction, with or without a parent label', t => {
  const child = { terminal: 't4', n: 2, agent: 'reviewer', status: 'running', task: '检查边界条件', contextPercent: 0 };
  const { parent } = sdkParent(t, 'mac/t1', [child]);
  const native = { address: 'mac/t4', parent: parent.address, state: 'live', app: 'pi', argv: ['pi', '--name', 'reviewer'] };
  const helper = { address: 't4', parent: 't1', state: 'live', name: '文献核查', app: 'pi',
    labels: { 'gitui.task': '<hc from="t1">核对引文</hc>' } };
  terminals.push(native, helper);
  t.after(() => terminals.splice(terminals.indexOf(native), 2));
  const list = new AgentList({}, false);
  const draw = () => {
    controls.clear();
    list.render({ chrome: '#ffffff' }, false);
  };
  draw();
  const row = controls.get('open-pi-child-mac/t1-abc123-mac/t4');
  assert.match(row.tooltip, /reviewer · running · 0% · mac\/t4 · 检查边界条件/);
  assert.equal(controls.get('helper-t1-t4').tooltip, '文献核查 · 核对引文');
  delete parent.labels;
  draw();
  assert.equal(controls.get('helper-mac/t1-mac/t4').tooltip, 'reviewer');
});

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

const { SdkTask, controlTask } = await import('../../mods/gitui/tasks/sdk-task.js');
const focus_handle = () => ({ focus() {} });
const sdk = (n, status = 'running') => ({
  n, status, backend: 'sdk', id: 'worker-' + n, agent: 'reviewer', task: '核对引文 ' + n,
  contextPercent: 0, turns: 4, action: 'read article.md',
});
function sdkParent(t, address, children) {
  const parent = { address, state: 'live', labels: {} };
  terminals.push(parent);
  t.after(() => {
    terminals.splice(terminals.indexOf(parent), 1);
    for (const key of ['dialog', 'options', 'active', 'gitExec']) delete globalThis[key];
    settings.clear();
  });
  const publish = (children, session = 'abc123') =>
    parent.labels['gitui.children'] = JSON.stringify({ session, children });
  publish(children);
  return { parent, publish };
}

test('100 SDK siblings coexist with native helpers, without terminal addresses or positions in the rail', t => {
  const children = Array.from({length: 100}, (_, i) => sdk(i + 1));
  const native = { terminal: 't5', n: 102, agent: 'scout', status: 'running', task: 'Check branch' };
  const { parent, publish } = sdkParent(t, 'mac/t1', [...children, native, sdk(1), { ...sdk(101), backend: undefined }]);
  const child = { address: 'mac/t5', parent: parent.address, state: 'live', status: 'idle', app: 'pi' };
  terminals.push(child);
  t.after(() => terminals.splice(terminals.indexOf(child), 1));
  const list = new AgentList({}, false);
  const draw = (rail = false) => {
    controls.clear();
    list.render({ chrome: '#ffffff' }, rail);
    return [...list.rowAddresses.keys()].filter(id => id.startsWith('sdk-'));
  };
  assert.equal(draw().length, 100);
  assert.equal(controls.get('helper-fold-mac/t1').child, '101');
  assert.match(controls.get('open-pi-child-mac/t1-abc123-mac/t5').tooltip, /scout · running · mac\/t5 · Check branch/);
  assert.equal(list.rowAddresses.get('sdk-mac/t1-abc123-worker-100'), '/tasks 100');
  assert.equal(controls.get('sdk-mac/t1-abc123-worker-1').tooltip, '#1 reviewer · 核对引文 1 · running · read article.md');
  assert.ok(!order.some(address => address.startsWith('sdk-')));
  assert.equal(draw(true).length, 0);
  globalThis.options = {helpers: 'folded'};
  assert.equal(draw().length, 0);
  publish([sdk(1, 'failed')]); // Needs attention, so reveal this child.
  assert.equal(draw().length, 1);
  settings.set('gitui.agents.hiddenSpaces', ['s1']);
  assert.equal(draw().length, 0);
  settings.clear();
  settings.set('gitui.agents.hiddenMachines', ['mac']);
  assert.equal(draw().length, 0);
  settings.clear();
  parent.state = 'finished';
  assert.equal(draw().length, 0);
});

test('right-clicking an SDK manager offers only its own reports, not siblings or the owner', t => {
  const tasks = [sdk(1), { ...sdk(2), parentId: 'worker-1' }, sdk(3)];
  const { publish } = sdkParent(t, 'mac/t1', tasks);
  const list = new AgentList({}, false);
  const draw = () => {
    controls.clear();
    list.render({ chrome: '#ffffff' }, false);
  };
  const rightClick = n => controls.get('sdk-mac/t1-abc123-worker-' + n).container.on_mouse_down({}, { stop_propagation() {} });
  draw();
  rightClick(1);
  assert.equal(globalThis.dialog.kind, 'popup');
  assert.deepEqual(globalThis.dialog.props.sdk, ['mac/t1/abc123/worker-2']);
  assert.deepEqual(globalThis.dialog.props.children, []);
  assert.equal(globalThis.dialog.props.manager.id, 'worker-1');
  settings.set('gitui.agents.closedSdk', globalThis.dialog.props.sdk);
  draw();
  rightClick(2); // Not hidden until Pi confirms the task has ended.
  assert.equal(globalThis.dialog.props.sdkTask.id, 'worker-2');
  tasks[1].status = 'aborted';
  publish(tasks);
  draw();
  assert.equal(controls.has('sdk-mac/t1-abc123-worker-2'), false);
  assert.equal(controls.has('sdk-mac/t1-abc123-worker-3'), true);
  rightClick(1);
  assert.equal(globalThis.dialog.props.sdkTask.id, 'worker-1');
});

test('a pinned nested owner renders each SDK task only once', t => {
  const { parent } = sdkParent(t, 'mac/t1', [sdk(1)]);
  parent.parent = 'mac/t2';
  sdkParent(t, 'mac/t2', [sdk(1)]);
  const set = t.mock.method(controls, 'set');
  new AgentList({}, false).render({ chrome: '#ffffff' }, false);
  const ids = set.mock.calls.map(call => call.arguments[0]).filter(id => id.startsWith('sdk-'));
  assert.deepEqual(ids.sort(), ['sdk-mac/t1-abc123-worker-1', 'sdk-mac/t2-abc123-worker-1']);
});

test('sidebar expands completed members without changing their labels', t => {
  t.after(() => settings.clear());
  const children = Array.from({ length: 8 }, (_, i) => sdk(i + 1, 'completed'));
  const { parent } = sdkParent(t, 'mac/t1', children);
  const label = parent.labels['gitui.children'];
  const list = new AgentList({}, false);
  const draw = () => { controls.clear(); list.render({ chrome: '#ffffff' }, false); };
  const key = `completed-${JSON.stringify(['mac/t1', 'abc123'])}`;
  draw();
  assert.equal(controls.has('sdk-mac/t1-abc123-worker-1'), false);
  assert.equal(controls.has('sdk-mac/t1-abc123-worker-8'), true);
  assert.equal(controls.get(key).child, '已完成 5 · 展开');
  controls.get(key).on_click({}, { notify() {} });
  draw();
  assert.equal(controls.has('sdk-mac/t1-abc123-worker-1'), true);
  assert.equal(controls.get(key).child, '已完成 5 · 收起');
  controls.get(key).on_click({}, { notify() {} });
  draw();
  assert.equal(controls.has('sdk-mac/t1-abc123-worker-1'), false);
  assert.equal(parent.labels['gitui.children'], label);
});

test('a Pi archive collapses only that roster and reopening never reveals archived members', t => {
  t.after(() => settings.clear());
  const children = Array.from({ length: 8 }, (_, i) => ({
    ...sdk(i + 1, 'completed'), memberId: `m${i}`, memberState: 'available', managerId: null, assignable: true,
  }));
  const { parent } = sdkParent(t, 'mac/t1', children);
  const list = new AgentList({}, false);
  const key = `completed-${JSON.stringify(['mac/t1', 'abc123'])}`;
  const draw = () => {
    parent.labels['gitui.children'] = JSON.stringify({ session: 'abc123', children,
      reorg: { version: 1, complete: true, tasks: children.length, members: 0 } });
    controls.clear();
    list.render({ chrome: '#ffffff' }, false);
    return [...controls.keys()].filter(id => id.startsWith('sdk-mac/t1-abc123-')).length;
  };
  assert.equal(draw(), 3);
  controls.get(key).on_click({}, { notify() {} });
  assert.equal(draw(), 8);
  Object.assign(children[0], { memberState: 'archived', assignable: false });
  assert.equal(draw(), 3);
  controls.get(key).on_click({}, { notify() {} });
  assert.equal(draw(), 7);
});

test('SDK inactivity marker clears on progress and never replaces a completed result', t => {
  let now = 2_000_000;
  t.mock.method(Date, 'now', () => now);
  const child = { ...sdk(1), lastActivity: now - 900_001 };
  const result = { ...sdk(53, 'completed'), action: 'Idle', lastActivity: child.lastActivity };
  const { publish } = sdkParent(t, 'mac/t1', [child, result]);
  const list = new AgentList({}, false);
  const draw = () => {
    controls.clear();
    list.render({ chrome: '#ffffff' }, false);
  };
  const row = n => controls.get(`sdk-mac/t1-abc123-worker-${n}`);
  draw();
  assert.equal(row(1).child.row.tooltip, '执行中');
  now += 900_001;
  draw();
  assert.equal(row(1).child.row.tooltip, '长时间无活动');
  assert.doesNotMatch(row(53).tooltip, /Dead Subagent/);
  assert.equal(row(53).child.row.tooltip, '已完成');
  child.lastActivity = now;
  publish([child, result]);
  draw();
  assert.equal(row(1).child.row.tooltip, '执行中');
});

test('a retained SDK failure does not prevent folding a large batch', t => {
  const memory = new Map();
  t.mock.method(localStorage, 'getItem', key => memory.get(key));
  localStorage.setItem = (key, value) => memory.set(key, value);
  t.after(() => { delete localStorage.setItem; });
  sdkParent(t, 'mac/t1', [sdk(1, 'failed'), ...Array.from({ length: 99 }, (_, i) => sdk(i + 2))]);
  const list = new AgentList({}, false);
  const draw = () => {
    controls.clear();
    list.render({ chrome: '#ffffff' }, false);
    return [...list.rowAddresses.keys()].filter(id => id.startsWith('sdk-')).length;
  };
  const toggle = () => controls.get('helper-fold-mac/t1').on_click({}, { stop_propagation() {}, notify() {} });
  assert.equal(draw(), 100);
  toggle();
  assert.equal(draw(), 0);
  assert.equal(controls.get('helper-fold-mac/t1').child, '100');
  toggle();
  assert.equal(draw(), 100);
});

test('SDK chat steers once, ignores stale polls and keeps a rejected draft', async t => {
  globalThis.active = true;
  const task = sdk(1);
  const { publish } = sdkParent(t, 'mac/t1', [task]);
  const calls = [], tasks = [];
  let poll;
  const cx = { focus_handle, notify() {}, spawn(fn) { tasks.push(fn(cx)); }, timer: { every(_, fn) { poll = fn; } } };
  const stale = Promise.withResolvers();
  const response = data => ({ code: 0, stdout: JSON.stringify({ id: task.id, status: 'running', ...data }) });
  globalThis.gitExec = (_, args) => {
    calls.push(args);
    if (calls.length === 2) return stale.promise;
    if (args[3] === 'steer') return response({ ok: true });
    return response({ canSteer: true, chats: [], tools: [] });
  };
  const view = new SdkTask({ sdkTask: { ...task, owner: 'mac/t1', session: 'abc123' } }, cx);
  await tasks[0];
  poll(cx);
  const text = '请换思路；$(echo literal)';
  view.input.set_value(text);
  view.input.submit({}, cx);
  view.input.submit({}, cx);
  await tasks[2];
  await tasks[3];
  assert.deepEqual(calls[2].slice(-5), ['steer', 'abc123', task.id, 't1', JSON.stringify({ text })]);
  assert.equal(calls.length, 4);
  assert.equal(view.input.value(), '');
  stale.resolve(response({ status: 'completed' }));
  await tasks[1];
  assert.equal(view.task.status, 'running');
  publish([task], 'newsession');
  view.input.set_value('不要误发');
  view.input.submit({}, cx);
  await tasks[4];
  assert.match(view.error, /no longer listed/);
  assert.equal(view.input.value(), '不要误发');
  assert.equal(calls.length, 4);
});

test('SDK task controls follow the confirmed flow state; old servers offer no unsafe actions', async t => {
  globalThis.active = true;
  const task = sdk(1);
  sdkParent(t, 'mac/t1', [task]);
  const tasks = [], calls = [];
  const cx = { focus_handle, notify() {}, spawn(fn) { tasks.push(fn(cx)); } };
  let flow = 'running';
  globalThis.gitExec = (_, args) => {
    const action = args[3];
    calls.push(args.slice(3));
    if (action === 'pause') flow = 'paused';
    if (action === 'continue') flow = 'running';
    if (action === 'interrupt') flow = 'interrupting';
    const data = action === 'status' ? { flow, canSteer: true, chats: [], tools: [] } : { ok: true };
    return { code: 0, stdout: JSON.stringify({ id: task.id, status: 'running', ...data }) };
  };
  const view = new SdkTask({ sdkTask: { ...task, owner: 'mac/t1', session: 'abc123' } }, cx);
  const button = name => {
    controls.clear();
    view.render({});
    return controls.get('sdk-' + name);
  };
  const flush = async () => { while (tasks.length) await tasks.shift(); };
  await flush();
  assert.ok(button('composer'));
  assert.equal(button('send').on_click, undefined);
  assert.equal(button('interrupt'), undefined);
  view.input.set_value('  ');
  assert.equal(button('interrupt'), undefined);
  button('pause').on_click({}, cx);
  await flush();
  assert.equal(button('interrupt'), undefined);
  assert.equal(button('pause'), undefined);
  button('continue').on_click({}, cx);
  await flush();
  const text = '停止旧计划';
  view.input.set_value(text);
  assert.equal(typeof button('send').on_click, 'function');
  const interrupt = button('interrupt');
  interrupt.on_click({}, cx);
  interrupt.on_click({}, cx);
  await flush();
  assert.equal(view.input.value(), '');
  assert.deepEqual(calls.filter(c => c[0] !== 'status'), [
    ['pause', 'abc123', task.id, 't1'], ['continue', 'abc123', task.id, 't1'],
    ['interrupt', 'abc123', task.id, 't1', JSON.stringify({ text })],
  ]);
  assert.equal(button('interrupt'), undefined);
  flow = undefined;
  view.request('status', cx);
  await flush();
  assert.equal(button('pause'), undefined);
  assert.equal(button('continue'), undefined);
  assert.equal(button('interrupt'), undefined);
  assert.ok(button('send'));
});

test('completed SDK tasks show the report once, preserving Markdown and the longer preview tail', () => {
  globalThis.active = false;
  const sdkTask = {
    ...sdk(2, 'completed'), task: '整理目录…', answer: '## Completed 目录： ``` a/ b/ ``` 测试通过。',
    chats: [
      { index: 0, role: 'user', text: 'Task: 整理目录并测试' },
      { index: 1, role: 'assistant', text: '正在检查。' },
      { index: 3, role: 'assistant', text: '## Completed\n\n目录：\n```\na/\nb/\n```\n测试…' },
    ],
    tools: [{ index: 2, name: 'bash', command: 'npm test', status: 'done', turn: 1 }],
  };
  const view = new SdkTask({ sdkTask }, { focus_handle });
  controls.clear();
  view.render({});
  assert.equal(controls.get('sdk-prompt').child, '整理目录并测试');
  assert.equal(controls.get('sdk-body').child, '目录：\n```\na/\nb/\n```\n测试通过。');
  assert.equal(controls.get('sdk-body').scrollable, false);
  assert.equal(controls.get('sdk-feed').children.length, 6); // prompt, reply, tools, report, copy, end
  assert.equal(view.chat.feed.last, undefined);
});

test('SDK outline jumps to message and section rows, ignoring headings inside code', () => {
  globalThis.active = false;
  const sdkTask = {
    ...sdk(2, 'completed'),
    answer: '概述\n\n## 修改\n```sh\n# 注释\n## Open issues - 原样保留\n```\n\n## 验证\n通过',
    chats: [{ index: 2, role: 'user', text: '请验证', delivery: 'delivered' }],
    tools: [{ index: 1, name: 'bash', turn: 1, status: 'done' }],
  };
  const view = new SdkTask({ sdkTask }, { focus_handle });
  const timers = new Map();
  const cx = { notify() {}, timer: { after(ms, fn) {
    timers.set(ms, fn);
    return { cancel() { timers.delete(ms); } };
  } } };
  const draw = () => { controls.clear(); view.render({ accent: '#0077ff' }); };
  const click = id => controls.get('sdk-' + id).on_click({}, cx);
  draw();
  controls.get('sdk-outline').on_hover(true, cx);
  draw();
  assert.deepEqual(controls.get('sdk-links').children.map(el => el.row.id),
    ['sdk-jump-0', 'sdk-jump-2', 'sdk-jump-4', 'sdk-jump-5']);
  assert.equal(controls.get('sdk-body-1').child, '## 修改\n```sh\n# 注释\n## Open issues - 原样保留\n```');
  click('fold-1');
  draw();
  const { feed } = view.chat;
  feed.viewport_size = () => ({ height: 120 });
  feed.content_size = () => ({ height: 400 });
  for (let i = 0; i < 6; i++) controls.get(`sdk-row-${i}`).on_size_change({ height: 100 }, cx);
  feed.offset = () => ({ y: 202 });
  controls.get('sdk-feed').on_scroll_wheel({}, cx);
  timers.get(32)(cx);
  assert.equal(view.chat.current, 4);
  click('jump-5');
  assert.equal(view.chat.open, false);
  assert.equal(feed.last, 5);
  draw();
  assert.equal(controls.get('sdk-feed').children[5].row.mb, -120);
  assert.equal(controls.get('sdk-row-5').bg, '#0077ff16');
  timers.get(900)(cx);
  draw();
  assert.equal(controls.get('sdk-row-5').bg, undefined);
  click('search');
  draw();
  click('previous');
  assert.equal(feed.last, 2);
  view.search.set_value('验证');
  view.search.change({}, cx);
  click('next');
  assert.equal(feed.last, 2);
  view.search.submit({}, cx);
  assert.equal(feed.last, 5);
  draw();
  assert.equal(controls.get('sdk-body-2').highlight_range, 3);
  click('top');
  assert.equal(view.chat.feed.last, 0);
  draw();
  click('latest');
  draw();
  assert.equal(view.chat.feed.last, controls.get('sdk-feed').children.length - 1);
  assert.equal(view.chat.current, 5);
  assert.equal(view.chat.rail.last, 3);
});

test('SDK window resize keeps the draft and row, quoting never sends, and failures filter independently', () => {
  globalThis.active = false;
  const sdkTask = {
    ...sdk(1), canSteer: true, flow: 'running',
    chats: [{ index: 1, role: 'assistant', text: '第一行\n第二行' }],
    tools: ['done', 'failed'].map((status, i) => ({ index: i + 2, name: 'bash', command: 'pwd', status })),
  };
  const timers = new Map();
  const cx = { focus_handle, notify() {}, stop_propagation() {}, timer: { after(ms, fn) { timers.set(ms, fn); } } };
  const view = new SdkTask({ sdkTask }, cx);
  const draw = () => { controls.clear(); view.render({}); };
  const click = id => controls.get('sdk-' + id).on_click({}, cx);
  view.input.set_value('原有草稿');
  draw();
  controls.get('sdk-row-1').on_hover(true, cx);
  draw();
  click('quote-1');
  assert.equal(view.input.value(), '原有草稿\n\n> 第一行\n> 第二行\n\n');
  click('failed-1');
  draw();
  assert.equal(controls.has('sdk-command-1'), false);
  assert.equal(controls.has('sdk-command-2'), true);
  click('failed-1');
  draw();
  assert.equal(controls.has('sdk-command-1'), true);
  view.chat.heights = [100, 200, 100];
  view.chat.feed.offset = () => ({ y: 150 });
  view.chat.feed.content_size = () => ({ height: 400 });
  click('expand');
  draw();
  assert.equal(controls.get('sdk-task').max_w, undefined);
  view.chat.heights[1] = 120;
  timers.get(32)(cx);
  assert.deepEqual(view.chat.align, { index: 1, into: 30 });
  click('expand');
  draw();
  assert.equal(controls.get('sdk-task').max_w, 800);
  assert.match(view.input.value(), /^原有草稿/);
  assert.equal(controls.has('sdk-command-1'), true);
});

test('SDK keyboard search closes separately and Markdown export creates a new local file', async t => {
  globalThis.active = false;
  const tasks = [], saves = [];
  globalThis.save = (...args) => saves.push(args);
  globalThis.toast = () => {};
  t.after(() => { delete globalThis.folder; delete globalThis.save; delete globalThis.toast; });
  const cx = { focus_handle, notify() {}, stop_propagation() {}, spawn(fn) { tasks.push(fn(cx)); } };
  const sdkTask = { ...sdk(1, 'completed'), answer: '概述\n\n## 检查\n通过' };
  const view = new SdkTask({ sdkTask }, cx);
  const draw = () => { controls.clear(); view.render({}); };
  const key = keystroke => controls.get('sdk-task').on_key_down({ keystroke }, cx);
  draw();
  key('cmd-f');
  assert.equal(view.searching, true);
  key('escape');
  assert.equal(view.searching, false);
  controls.get('sdk-more').on_click({}, cx);
  draw();
  controls.get('sdk-export').on_click({}, cx);
  await Promise.all(tasks);
  assert.equal(saves.length, 0);
  globalThis.folder = '/chosen';
  controls.get('sdk-export').on_click({}, cx);
  await Promise.all(tasks);
  assert.equal(saves.length, 1);
  const [path, text, expected] = saves[0];
  assert.match(path, /^\/chosen\/task-1-\d+\.md$/);
  assert.equal(text, '# 任务 #1（已加载的消息预览）\n\n## 用户\n\n核对引文 1\n\n## 助手\n\n概述\n\n## 检查\n通过\n');
  assert.equal(expected, null);
});

test('an earlier reply stays before later instructions and tools in the SDK conversation', () => {
  globalThis.active = false;
  const sdkTask = {
    ...sdk(1), answer: '正在检查。',
    chats: [
      { index: 1, role: 'assistant', text: '正在检查。' },
      { index: 3, role: 'user', delivery: 'queued', text: '先检查测试。' },
    ],
    tools: [{ index: 2, name: 'bash', turn: 1, status: 'running' }],
  };
  const view = new SdkTask({ sdkTask }, { focus_handle });
  controls.clear();
  view.render({});
  assert.deepEqual(controls.get('sdk-links').children.map(el => el.row.id),
    ['sdk-jump-0', 'sdk-jump-1', 'sdk-jump-4']);
});

test('SDK rows inspect the correct remote owner and cancel only after explicit confirmation', async t => {
  globalThis.active = true;
  sdkParent(t, 'mac/t1', [sdk(2), sdk(3)]);
  sdkParent(t, 't1', [sdk(2)]);
  const list = new AgentList({}, false);
  const draw = () => {
    controls.clear();
    list.render({ chrome: '#ffffff' }, false);
  };
  draw();
  const row = controls.get('sdk-mac/t1-abc123-worker-2');
  row.container.on_click();
  assert.equal(globalThis.dialog.kind, 'dialog');
  const tasks = [], calls = [], clips = [];
  const cx = { focus_handle, notify() {}, spawn(fn) { tasks.push(fn(cx)); }, write_to_clipboard(s) { clips.push(s); } };
  globalThis.gitExec = (...args) => {
    calls.push(args);
    return { code: 0, stdout: JSON.stringify({
      id: 'worker-2', status: 'running', answer: 'checked', model: 'local/worker',
      toolCount: 1, tools: [{ turn: 1, name: 'bash', command: 'git status\npwd', status: 'done' }],
      chatCount: 2, chats: [{ role: 'user', text: 'check' }, { role: 'assistant', text: 'checked' }],
    }) };
  };
  const view = new SdkTask(globalThis.dialog.props, cx);
  const button = name => {
    controls.clear();
    view.render({});
    return controls.get('sdk-' + name);
  };
  const click = name => button(name).on_click({}, cx);
  await Promise.all(tasks);
  assert.equal(view.task.answer, 'checked');
  assert.equal(button('model').child, 'local/worker');
  view.task.quotaPaused = true;
  assert.match(button('model').child, /额度耗尽/);
  view.task.nextModel = 'backup/worker';
  assert.equal(button('model').child, 'local/worker → backup/worker（待切换）');
  delete view.task.nextModel;
  delete view.task.quotaPaused;
  assert.equal(button('body').child, 'checked');
  assert.equal(button('command-1'), undefined);
  click('fold-1');
  assert.equal(button('command-1').child, 'git status pwd');
  assert.equal(button('command-1').tooltip, 'git status\npwd');
  view.task.tools = Array.from({ length: 9 }, (_, i) => ({ ...view.task.tools[0], index: i + 1 }));
  view.task.toolCount = 9;
  view.task.chats[0].index = 0;
  view.task.chats[1].index = 10;
  assert.equal(button('command-9').child, 'git status pwd');
  click('fold-1');
  assert.equal(button('command-9'), undefined);
  assert.deepEqual(calls[0][1].slice(-4), ['status', 'abc123', 'worker-2', 't1']);
  assert.equal(calls[0][2].on, 'mac');
  assert.equal(button('copy'), undefined);
  assert.equal(button('cancel'), undefined);
  click('more');
  click('copy');
  assert.deepEqual(clips, ['/tasks 2']);
  const report = '## Verdict REQUEST_CHANGES ## By severity ### Major - `a.js:1` — 需修复。 ### Minor / Nit - 无。';
  view.task.answer = report;
  assert.equal(button('body').child, '### Major\n- `a.js:1` — 需修复。');
  assert.equal(button('body-1').child, '### Minor / Nit\n- 无。');
  assert.equal(button('body').raw_html, false);
  click('answer');
  assert.equal(clips.at(-1), report);
  click('cancel');
  assert.equal(calls.length, 1);
  button('menu').on_mouse_down_out({}, cx);
  assert.equal(button('cancel'), undefined);
  click('more');
  assert.equal(button('cancel').child, '取消任务');
  click('cancel');
  assert.equal(button('cancel').child, '确认取消');
  click('cancel');
  await Promise.all(tasks);
  assert.deepEqual(calls[1][1].slice(-4), ['cancel', 'abc123', 'worker-2', 't1']);
  assert.equal(calls[1][2].on, 'mac');
  assert.equal(button('cancel'), undefined);
  draw();
  controls.get('sdk-t1-abc123-worker-2').container.on_mouse_down({}, { stop_propagation() {} });
  await controlTask(globalThis.dialog.props.sdkTask, 'status');
  assert.equal(calls[2][2].on, null);
  assert.deepEqual(calls.map(([cmd]) => cmd), ['sh', 'sh', 'sh']);
});

test('SDK controls reject a stale session, finished task, malformed label or mismatched response', async t => {
  const { parent, publish } = sdkParent(t, 't1', [sdk(7)]);
  let requests = 0;
  globalThis.gitExec = () => {
    requests++;
    return { code: 0, stdout: JSON.stringify(sdk(6)) };
  };
  const task = { ...sdk(7), owner: 't1', session: 'abc123' };
  await assert.rejects(controlTask(task, 'status'), /Invalid reply/);
  publish([sdk(7)], 'reloaded');
  await assert.rejects(controlTask(task, 'cancel'), /no longer listed/);
  publish([sdk(7, 'completed')]);
  await assert.rejects(controlTask(task, 'cancel'), /already ended/);
  const invalid = { ...task, id: '$(false)' };
  publish([invalid]);
  await assert.rejects(controlTask(invalid, 'cancel'), /no longer listed/);
  parent.labels['gitui.children'] = '{';
  await assert.rejects(controlTask(task, 'cancel'), /no longer listed/);
  assert.equal(requests, 1);
});


test('SDK assignment history opens original IDs and ignores stale replies', async t => {
  globalThis.active = true;
  const older = sdk(1, 'completed'), newer = sdk(2);
  sdkParent(t, 'mac/t1', [older, newer]);
  const tasks = [], calls = [], stale = Promise.withResolvers();
  const cx = { focus_handle, notify() {}, spawn(fn) { tasks.push(fn(cx)); } };
  globalThis.gitExec = (_, args) => {
    calls.push(args);
    if (calls.length === 1) return stale.promise;
    return { code: 0, stdout: JSON.stringify({ id: args[5], status: 'completed', answer: 'old answer' }) };
  };
  const assignments = [older, newer].map(task => ({ ...task, owner: 'mac/t1', session: 'abc123' }));
  const view = new SdkTask({ sdkTask: { ...assignments[1], assignments } }, cx);
  controls.clear(); view.render({});
  controls.get('sdk-history-previous').on_click({}, cx);
  await tasks[1];
  assert.equal(view.task.id, older.id);
  assert.equal(view.task.answer, 'old answer');
  assert.equal(calls[1][5], older.id);
  stale.resolve({ code: 0, stdout: JSON.stringify({ id: newer.id, status: 'running', answer: 'stale' }) });
  await tasks[0];
  assert.equal(view.task.answer, 'old answer');
  controls.clear(); view.render({});
  assert.equal(controls.get('sdk-composer'), undefined);
  // Even a stale control callback must not mutate the selected historical task.
  view.request('cancel', cx);
  view.request('steer', cx, false, 'stale message');
  assert.equal(tasks.length, 2);
  assert.equal(calls.length, 2);
  controls.get('sdk-history-next').on_click({}, cx);
  await tasks[2];
  assert.equal(view.key.id, newer.id);
});

test('historical P1 delivery renders read-only and rejects stale control callbacks', async t => {
  globalThis.active = true;
  const old = sdk(1, 'running');
  sdkParent(t, 'mac/t1', [old]);
  const requests = [];
  const cx = { focus_handle, notify() {}, spawn(fn) { requests.push(fn(cx)); } };
  globalThis.gitExec = (_, args) => ({ code: 0, stdout: JSON.stringify({ id: args[5], status: 'running', canSteer: true }) });
  const view = new SdkTask({ sdkTask: { ...old, owner: 'mac/t1', session: 'abc123', historical: true } }, cx);
  await requests[0];
  controls.clear(); view.render({});
  assert.equal(controls.get('sdk-composer'), undefined);
  view.request('cancel', cx);
  view.request('steer', cx, false, 'must not send');
  assert.equal(requests.length, 1);
});
