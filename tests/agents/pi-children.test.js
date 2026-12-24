import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

let agents, terminals, panes, spaces, order, focus;
const settings = new Map();
const calls = [], notices = [];
const elements = new WeakMap();
globalThis.host = {
  agents: () => agents, terminals: () => terminals, panes: () => panes, spaces: () => spaces, focused: () => focus,
  shared: key => settings.get(key), layoutOptions: () => ({ helpers: settings.get('helpers') }),
  setAgentOrder: addresses => { order = addresses; }, setShared: (key, value) => settings.set(key, value),
  openOverlay: overlay => calls.push(['overlay', overlay]),
  run: (...args) => calls.push(args), hc: (...args) => calls.push(args), notify: notice => notices.push(notice),
};
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null } });
globalThis.element = () => {
  const node = { children: [] };
  const el = new Proxy({}, { get: (_, method) => (value, callback) => {
    if (method === 'when') { if (value) callback(el); }
    else if (method === 'child') node.children.push(value);
    else if (method === 'children') node.children.push(...value);
    else if (method === 'on_mouse_down') node[method] = callback;
    else node[method] = value;
    return el;
  } });
  elements.set(el, node);
  return el;
};
const mocks = {
  herdr: `export const { agents, terminals, panes, spaces, focused, shared, setShared, layoutOptions,
    setAgentOrder, run, hc, window, notify, layout, openOverlay } = globalThis.host;`,
  'gpui-kit': 'export const div = globalThis.element, svg = div;',
  'gpui-base': `export const h_flex = globalThis.element, v_flex = h_flex, Button = { new: id => h_flex().id(id) };`,
};
registerHooks({ resolve(name, ctx, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, ctx);
  return { url: 'data:text/javascript,' + encodeURIComponent(mocks[name]), shortCircuit: true };
} });
const { AgentList } = await import('../../mods/gitui/sheet-side/agents.js');

const child = { n: 2, agent: 'worker', status: 'running', task: 'Read results', action: 'Checking output', turns: 1, elapsed: '3s' };
const label = (children = [child], session = 'session') => JSON.stringify({ session, children });
const terminal = (address, data, parent) => ({ address, parent, state: 'live', status: 'working', labels: { 'gitui.children': data } });
const theme = { chrome: '#eeeeee', accent: '#4321bb', dim: '#777777', working: '#2588dc' };
const nodes = el => elements.has(el) ? [elements.get(el), ...elements.get(el).children.flatMap(nodes)] : [el];
const childRows = rows => rows.flatMap(nodes).filter(n => n.id?.startsWith('pi-child-'));
const text = node => node.children.flatMap(nodes).filter(n => typeof n === 'string');
const progressButton = row => row.children.flatMap(nodes).find(n => n.id === `progress-${row.id}`);
const body = row => row.children.flatMap(nodes).find(n => n.id === `open-${row.id}`);
const click = (node, count = 1, cx = { notify() {} }) => node.on_click({ click_count: count }, cx);
let list;
beforeEach(() => {
  settings.clear();
  calls.length = notices.length = 0;
  spaces = [{ id: 's1', machine: null, tabs: [] }, { id: 'mac/s1', machine: 'mac', tabs: [] }];
  agents = ['t1', 'mac/t1'].map((address, seq) => ({ address, seq, title: address, status: 'working', space: spaces[seq].id }));
  terminals = [terminal('mac/t1', label()), terminal('t1', label())];
  panes = [];
  focus = null;
  list = new AgentList({}, false);
});
const render = (rail = false, width = 268) => list.render(theme, rail, width).rows;

test('Pi children are tinted and placed under the exact local or remote master', () => {
  settings.set('space.colors', { 'mac/s1': '#123456' });
  const rows = render().filter(el => elements.get(el).id);
  assert.deepEqual(rows.map(el => elements.get(el).id), [
    'agent-section-status-working', 'agent-mac/t1', 'pi-child-mac/t1-session-mac/t1#2', 'agent-t1', 'pi-child-t1-session-t1#2',
  ]);
  const [remote, local] = childRows(rows);
  assert.ok(remote.ml > 10);
  assert.equal(remote.bg, '#12345614');
  assert.equal(remote.children.length, 1);
  assert.equal(local.children.length, 1);
  assert.deepEqual(text(remote), ['worker', 'mac/t1#2', 'running']);
  assert.deepEqual(text(local), ['worker', 't1#2', 'running']);
  assert.ok(Object.hasOwn(elements.get(body(remote).children.at(-1)), 'text_right'));
  assert.match(body(remote).tooltip, /^No Herdr terminal \(progress only\):/);
  assert.deepEqual(order, ['mac/t1', 't1']);
  assert.deepEqual([...list.rowAddresses.values()], order);
  assert.deepEqual(childRows(render(true)), []);
  settings.set('gitui.agents.hiddenMachines', ['mac']);
  assert.deepEqual(childRows(render()).map(row => row.id), [local.id]);
});

test('Pi children show only valid context percentages on the single line', () => {
  const values = [[32, '32%'], [0, '0%'], [100, '100%'], [-1], [101], [32.5], ['32'], [null]];
  for (const [contextPercent, percent] of values) {
    terminals[0].labels['gitui.children'] = label([{ ...child, contextPercent }]);
    const [row] = childRows(render());
    assert.equal(row.children.length, 1);
    assert.deepEqual(text(row), ['worker', 'mac/t1#2', percent, 'running'].filter(Boolean), String(contextPercent));
  }
});

test('narrow rows keep the role and terminal ID beside a status dot', () => {
  agents[0].address = terminals[1].address = 't33';
  terminals[0].labels['gitui.children'] = label([{ ...child, agent: 'reviewer', terminal: 't34', contextPercent: 32 }]);
  terminals[1].labels['gitui.children'] = label([{ ...child, n: 14, agent: 'scout', status: 'pending' }]);
  terminals.push(terminal('mac/t34', null, 'mac/t1'));
  const [remote, local] = childRows(render(false, 160));
  assert.deepEqual(text(remote), ['#2 reviewer', 't34', '32%']);
  assert.deepEqual(text(local), ['scout', 't33#14']);
  assert.match(body(remote).accessibility_label, /32% · mac\/t34$/);
  assert.ok(progressButton(remote));
  for (const [row, status, color] of [[remote, 'running', theme.working], [local, 'pending', theme.dim]]) {
    assert.equal(row.children.length, 1);
    const dot = elements.get(body(row).children.at(-1));
    assert.equal(dot.size, 6);
    assert.equal(dot.tooltip, status);
    assert.equal(dot.bg, color);
  }
});

test('Pi child clicks only toggle inline live progress; a new session starts collapsed', () => {
  let paints = 0;
  const cx = { notify() { paints++; } };
  const row = () => childRows(render())[0];
  const toggle = () => click(body(row()), 1, cx);
  assert.equal(row().on_mouse_down, undefined);
  toggle();
  assert.equal(row().children.length, 2);
  assert.deepEqual(text(row()), ['worker', 'mac/t1#2', 'running',
    'Task: Read results', 'Action: Checking output', '1 turn · 3s']);
  assert.ok(!text(childRows(render())[1]).includes('Task: Read results'));
  terminals[0].labels['gitui.children'] = label([{ ...child, action: 'Finished', turns: 4 }]);
  assert.deepEqual(text(row()).slice(-2), ['Action: Finished', '4 turns · 3s']);
  toggle();
  assert.ok(!text(row()).includes('Action: Finished'));
  toggle();
  terminals[0].labels['gitui.children'] = label([child], 'next');
  assert.deepEqual(text(row()), ['worker', 'mac/t1#2', 'running']);
  assert.equal(paints, 3);
  assert.deepEqual(calls, []);
});

test('native Pi rows replace helper and top-level duplicates, even when pinned', () => {
  terminals[0].labels['gitui.children'] = label([{ ...child, terminal: 't2' }]);
  terminals.push(terminal('mac/t2', label([{ ...child, terminal: 't3' }]), 'mac/t1'), terminal('mac/t3', null, 'mac/t2'));
  agents.push({ ...agents[1], address: 'mac/t2', pinned: true });
  const rows = render();
  const [remote, nested, local] = childRows(rows);
  assert.deepEqual(text(remote), ['#2 worker', 'mac/t2', 'running', child.task]);
  assert.deepEqual(text(nested), ['#2 worker', 'mac/t3', 'running', child.task]);
  assert.deepEqual(text(local), ['worker', 't1#2', 'running']);
  assert.ok(remote.ml < nested.ml);
  const ids = rows.flatMap(nodes).map(n => n.id);
  for (const id of ['helper-mac/t1-mac/t2', 'helper-mac/t1-mac/t3', 'agent-mac/t2']) assert.ok(!ids.includes(id));
  assert.deepEqual(order, ['mac/t1', 't1']);
  assert.deepEqual([...list.rowAddresses.values()], ['mac/t1', 'mac/t2', 'mac/t3', 't1']);
});

test('native GPUI double-click opens the existing remote terminal once; single-click still focuses it', () => {
  terminals[0].labels['gitui.children'] = label([{ ...child, terminal: 't2' }]);
  const target = terminal('mac/t2', null, 'mac/t1');
  target.labels['pi.lite.native'] = '1';
  terminals.push(target, terminal('t2', null, 't1'));
  panes.push({ pane: 'mac/p1', terminal: 'mac/t1' }, { pane: 'p2', terminal: 't2' });
  const row = () => childRows(render())[0];
  click(body(row()), 1);
  click(body(row()), 2);
  assert.deepEqual(calls, [
    ['tab.new', { space: 'mac/s1', name: 'Pi · t2', argv: ['hc', 'attach', '--history', '1000', 't2'] }],
  ]);
  assert.deepEqual(text(row()), ['#2 worker', 'mac/t2', 'running', child.task]);
  panes.push({ pane: 'mac/p2', terminal: 'mac/t2' });
  click(body(row()), 1);
  click(body(row()), 2);
  assert.deepEqual(calls.slice(1), [
    ['pane.focus', { terminal: 'mac/t2' }], ['pane.focus', { terminal: 'mac/t2' }],
  ]);
  const stale = body(row());
  target.state = 'finished';
  click(stale, 2);
  assert.equal(calls.length, 3);
  assert.deepEqual(childRows(render()).map(n => n.id), ['pi-child-t1-session-t1#2']);
});

test('native count 2 works independently; the arrow never opens a terminal', () => {
  terminals[0].labels['gitui.children'] = label([{ ...child, terminal: 't2' }]);
  terminals.push(terminal('mac/t2', null, 'mac/t1'));
  panes.push({ pane: 'mac/p1', terminal: 'mac/t1' });
  const row = () => childRows(render())[0];
  const cx = { notify() {}, stop_propagation() { this.stopped = true; } };
  assert.equal(row().on_click, undefined);
  click(progressButton(row()), 1, cx);
  click(progressButton(row()), 2, cx);
  assert.ok(cx.stopped);
  assert.ok(text(row()).includes('Task: Read results'));
  assert.deepEqual(calls, []);
  click(body(row()), 2);
  assert.deepEqual(calls, [
    ['terminal.peek', { terminal: 'mac/t2' }],
  ]);
});

test('legacy double-click explains that no terminal exists; terminal states never produce progress rows', () => {
  const terminalStates = ['completed', 'partial', 'failed', 'aborted', 'skipped', 'done', 'canceled'];
  terminals[0].labels['gitui.children'] = label([
    { ...child, agent: 'legacy\nworker', history: true, chat: true },
    ...terminalStates.map((status, i) => ({ ...child, n: i + 3, status })),
    { ...child, n: 99, terminal: 't2', status: 'completed' },
  ]);
  terminals.push(terminal('mac/t2', null, 'mac/t1'));
  panes.push({ pane: 'mac/p2', terminal: 'mac/t2' });
  const [legacy, local] = childRows(render());
  assert.deepEqual(childRows(render()).map(n => n.id), [legacy.id, local.id]);
  assert.equal(legacy.children.length, 1);
  assert.deepEqual(text(legacy), ['legacy worker', 'mac/t1#2', 'running']);
  click(body(legacy), 1);
  click(body(legacy), 2);
  assert.ok(text(childRows(render())[0]).includes('Task: Read results'));
  assert.equal(notices[0]?.title, 'No Herdr terminal');
  assert.ok(![...list.rowAddresses.values()].includes('mac/t1#2'));
  terminals[0].labels['gitui.children'] = label([{ ...child, status: 'completed' }]);
  assert.deepEqual(childRows(render()).map(n => n.id), [local.id]);
  assert.deepEqual(calls, []);
});

test('Malformed snapshots and entries do not hide valid children or alter real helpers', () => {
  terminals[0].labels['gitui.children'] = 'broken JSON';
  terminals[1].labels['gitui.children'] = label([null, { ...child, n: '1' }, { ...child, action: [] }, child, child]);
  terminals.push(terminal('t2', label(), 't1'));
  const rows = render();
  assert.deepEqual(rows.slice(-4).map(el => nodes(el).find(n => n.id)?.id), [
    'agent-t1', 'pi-child-t1-session-t1#2', 'helper-t1-t2', 'pi-child-t2-session-t2#2',
  ]);
  settings.set('helpers', 'folded');
  assert.deepEqual(childRows(render()).map(n => n.id), ['pi-child-t1-session-t1#2']);
  terminals[1].labels['gitui.children'] = label([child], '');
  assert.deepEqual(childRows(render()), []);
});

const sdkTask = (n, extra = {}) => ({ ...child, n, id: `id${n}`, backend: 'sdk', status: 'completed', member: `member${n}`, ...extra });
const sdkRows = rows => rows.flatMap(nodes).filter(n => n.id?.startsWith('sdk-'));

test('reused SDK members keep their row and badge while controls use the latest task', () => {
  const initial = [sdkTask(1), sdkTask(2), sdkTask(3)];
  terminals[0].labels['gitui.children'] = label(initial);
  let rows = sdkRows(render());
  const ids = rows.map(row => row.id);
  assert.equal(ids.length, 3);
  terminals[0].labels['gitui.children'] = label([...initial,
    sdkTask(4, { reusedFrom: 1, member: 'Alice', status: 'running' }), sdkTask(5),
    sdkTask(6, { reusedFrom: 2, member: 'Bob', status: 'running' })]);
  const rendered = render();
  rows = sdkRows(rendered);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.slice(0, 3).map(row => row.id), ids);
  assert.ok(text(rows[0]).includes('#1 → #4 Alice'));
  assert.ok(text(rows[1]).includes('#2 → #6 Bob'));
  assert.equal(list.rowAddresses.get(ids[0]), '/tasks 4');
  const wrappers = rendered.flatMap(nodes).filter(n => n.on_click && n.children?.some(c => elements.get(c)?.id === ids[0]));
  assert.equal(wrappers.length, 1);
  click(wrappers[0]);
  assert.equal(calls.at(-1)[1].props.sdkTask.id, 'id4');
  wrappers[0].on_mouse_down({}, { stop_propagation() {} });
  assert.equal(calls.at(-1)[1].props.sdkTask.id, 'id4');
  assert.equal(calls.at(-1)[1].props.sdkTask.n, 4);
  const badge = rendered.flatMap(nodes).find(n => n.id === 'helper-fold-mac/t1');
  assert.ok(text(badge).includes('4'));
});

test('a multi-step reuse chain keeps one rendered entry and opens its latest task', () => {
  terminals[0].labels['gitui.children'] = label([sdkTask(1), sdkTask(4, { reusedFrom: 1 }),
    sdkTask(6, { reusedFrom: 1, member: 'Alice', status: 'running' })]);
  const rendered = render();
  const [row] = sdkRows(rendered);
  assert.equal(sdkRows(rendered).length, 1);
  assert.ok(text(row).includes('#1 → #6 Alice'));
  assert.equal(list.rowAddresses.get(row.id), '/tasks 6');
  const wrapper = rendered.flatMap(nodes).find(n => n.on_click && n.children?.some(c => elements.get(c)?.id === row.id));
  click(wrapper);
  assert.equal(calls.at(-1)[1].props.sdkTask.id, 'id6');
});

test('closed reused rows hide older history even if the latest record disappears', async () => {
  const { closeSubagents, sidebarTasks } = await import('../../mods/gitui/agents/address.js');
  const { piChildren } = await import('../../mods/gitui/agents/pi-children.js');
  const children = [sdkTask(1), sdkTask(4, { reusedFrom: 1 })];
  terminals[0].labels['gitui.children'] = label(children);
  const current = () => piChildren(terminals[0], new Map(terminals.map(t => [t.address, t])));
  closeSubagents({ hcAddress: 'mac/t1', children: [], sdk: ['mac/t1/session/id4/ended'] }, {});
  assert.deepEqual(sidebarTasks(current()), []);
  terminals[0].labels['gitui.children'] = label([children[0]]);
  assert.deepEqual(sidebarTasks(current()), []);
});

test('a result that just finished stays visible until an explicit cleanup of old results', async t => {
  const { closeSubagents, openAddressMenu } = await import('../../mods/gitui/agents/address.js');
  let now = 2_000_000;
  t.mock.method(Date, 'now', () => now);
  const child = sdkTask(53, { status: 'running', lastActivity: now - 900_001 });
  const publish = () => { terminals[1].labels['gitui.children'] = label([child]); };
  const menu = () => {
    openAddressMenu('t1');
    return calls.at(-1)[1].props;
  };
  const close = props => closeSubagents(props, { spawn() { assert.fail('unexpected cancellation'); } }, true);
  const row = () => sdkRows(render())[0];
  publish();
  const stale = menu();
  assert.deepEqual(stale.dead, ['t1/session/id53']);
  Object.assign(child, { status: 'completed', action: 'Idle', lastActivity: now });
  publish();
  close(stale);
  assert.ok(row());
  now += 900_001;
  assert.ok(row());
  close({ hcAddress: 't1' });
  assert.ok(row());
  close(menu());
  assert.equal(row(), undefined);
  assert.equal(terminals[1].labels['gitui.children'], label([child]));
});

test('SDK member identity is validated and legacy reuse cannot cross identities', async () => {
  const { memberRows, piChildren } = await import('../../mods/gitui/agents/pi-children.js');
  const children = [sdkTask(1, { memberId: 'alice' }), sdkTask(2, { memberId: 'bob', reusedFrom: 1 }),
    sdkTask(3, { memberId: 'bad identity' })];
  terminals[0].labels['gitui.children'] = label(children);
  const tasks = piChildren(terminals[0], new Map(terminals.map(t => [t.address, t])));
  assert.equal(tasks[0].memberId, 'alice');
  assert.equal(tasks[1].memberId, 'bob');
  assert.equal(tasks[2].memberId, undefined);
  assert.deepEqual(memberRows(tasks).map(t => t.n), [1, 2, 3]);
});

test('reuse requires a known source and never crosses session or owner, active tasks or report branches', async () => {
  const { memberRows } = await import('../../mods/gitui/agents/pi-children.js');
  const task = (n, extra = {}) => ({ ...sdkTask(n), owner: 't1', session: 's', ...extra });
  assert.deepEqual(memberRows([task(1), task(4, { reusedFrom: true })]).map(t => t.n), [1, 4]);
  assert.equal(memberRows([task(1), task(4, { reusedFrom: 1, session: 'other' })]).length, 2);
  assert.equal(memberRows([task(1), task(4, { reusedFrom: 1, owner: 't2' })]).length, 2);
  assert.equal(memberRows([task(1, { status: 'running' }), task(4, { reusedFrom: 1 })]).length, 2);
  assert.equal(memberRows([task(1), task(2, { parentId: 'id1', status: 'running' }), task(4, { reusedFrom: 1 })]).length, 3);
  const chain = memberRows([task(1), task(4, { reusedFrom: 1 }), task(6, { reusedFrom: 4 })]);
  assert.deepEqual(chain.map(t => [t.n, t.reusedFrom]), [[6, 1]]);
});


test('stable identities collapse assignments while preserving manager aliases and conflicts', async () => {
  const { memberRows, taskTree } = await import('../../mods/gitui/agents/pi-children.js');
  const task = (n, extra = {}) => ({ n, id: `id${n}`, owner: 't1', session: 's', status: 'completed', ...extra });
  const rows = memberRows([task(1, { memberId: 'manager' }), task(2, { memberId: 'worker', parentId: 'id1', status: 'running' }),
    task(3, { memberId: 'manager' }), task(4, { memberId: 'manager' }), task(5, { memberId: 'manager', session: 'other' }),
    task(6, { memberId: 'someone', reusedFrom: 1 }), task(7, { memberId: 'busy', status: 'running' }),
    task(8, { memberId: 'busy', status: 'running' }), task(9), task(10)]);
  const manager = rows.find(row => row.id === 'id4');
  assert.deepEqual(manager.memberHistory, [1, 3, 4]);
  assert.deepEqual(manager.assignments.map(row => row.id), ['id1', 'id3', 'id4']);
  assert.equal(taskTree(rows).find(row => row.id === 'id4').reports[0].parentId, 'id1');
  assert.equal(rows.filter(row => row.memberId === 'busy').length, 2);
  assert.equal(rows.filter(row => row.memberId === 'manager').length, 2);
  assert.ok(rows.some(row => row.id === 'id6'));
  assert.ok(rows.some(row => row.id === 'id9') && rows.some(row => row.id === 'id10'));
});


test('distinct identities never inherit a legacy seat number', async () => {
  const { memberRows, seatNumber } = await import('../../mods/gitui/agents/pi-children.js');
  const task = (n, extra = {}) => ({ ...sdkTask(n), owner: 't1', session: 's', ...extra });
  const rows = memberRows([task(1, { memberId: 'alice' }), task(2, { memberId: 'bob', reusedFrom: 1 })]);
  assert.deepEqual(rows.map(seatNumber), [1, 2]);
});


test('member row keys use identity, survive truncated history and distinguish concurrent seats', async () => {
  const { memberRows, memberRowKey } = await import('../../mods/gitui/agents/pi-children.js');
  const task = (n, extra = {}) => ({ ...sdkTask(n), owner: 't1', session: 's', ...extra });
  const rows = memberRows([task(1, { memberId: 'alice' }), task(2, { memberId: 'bob', reusedFrom: 1 })]);
  assert.notEqual(memberRowKey(rows[0], rows[0].n), memberRowKey(rows[1], rows[1].n));
  assert.equal(memberRowKey(rows[1], rows[1].n), memberRowKey(memberRows([task(2, { memberId: 'bob', reusedFrom: 1 })])[0], 2));
  const concurrent = memberRows([task(3, { memberId: 'alice', status: 'running' }), task(4, { memberId: 'alice', status: 'running' })]);
  assert.notEqual(memberRowKey(concurrent[0], 3), memberRowKey(concurrent[1], 4));
});

test('P1 sidebar renders affiliation, rejects invalid tuples and opens the current assignment', async () => {
  const { memberRows, memberInfo, piChildren, taskTree } = await import('../../mods/gitui/agents/pi-children.js');
  assert.equal(memberInfo({ memberId: 'boss', managerId: 'id1', memberState: 'standby', assignable: false }).assignable, false);
  assert.deepEqual(memberInfo({ memberId: 'boss', managerId: null, memberState: 'standby', assignable: false }), {});
  const children = [sdkTask(1, { agent: 'leader' }), sdkTask(2, { agent: 'leader' }),
    sdkTask(3, { memberId: 'alice', parentId: 'id1', managerId: 'id2', memberState: 'standby', standbyReason: 'assigned', assignable: true }),
    sdkTask(4, { status: 'failed', memberId: 'alice', parentId: 'id2', managerId: 'id2', memberState: 'standby', standbyReason: 'assigned', assignable: true }),
    sdkTask(5, { status: 'failed', memberId: 'bob', managerId: null, memberState: 'available', standbyReason: 'released', assignable: true }),
    sdkTask(6, { memberId: 'bad', managerId: null, memberState: 'busy', assignable: true })];
  terminals[0].labels['gitui.children'] = label(children);
  const tasks = piChildren(terminals[0], new Map(terminals.map(t => [t.address, t])));
  assert.equal(tasks[5].memberState, undefined);
  const tree = taskTree(memberRows(tasks));
  assert.equal(tree.find(t => t.id === 'id2').reports[0].id, 'id4');
  const history = tree.find(t => t.id === 'id1').reports[0];
  assert.equal(history.id, 'id3');
  assert.equal(history.historical, true);
  const rendered = render();
  const row = sdkRows(rendered).find(n => text(n).some(s => s.includes('member4')));
  assert.ok(text(row).some(s => s.includes('负责人 id2 · 本队待命（留队） · 可调配')));
  const wrapper = rendered.flatMap(nodes).find(n => n.on_click && n.children?.some(c => elements.get(c)?.id === row.id));
  click(wrapper);
  assert.equal(calls.at(-1)[1].props.sdkTask.id, 'id4');
  assert.ok(sdkRows(rendered).some(n => text(n).some(s => s.includes('共享池 · 共享待命（已释放）'))));
});

test('P1 never merges an identified member with an unidentified legacy checkpoint', async () => {
  const { memberRows } = await import('../../mods/gitui/agents/pi-children.js');
  const task = (n, extra = {}) => ({ ...sdkTask(n), owner: 't1', session: 's', ...extra });
  assert.equal(memberRows([task(1), task(2, { memberId: 'alice', reusedFrom: 1 })]).length, 2);
  assert.equal(memberRows([task(1, { memberId: 'alice' }), task(2, { reusedFrom: 1 })]).length, 2);
});
