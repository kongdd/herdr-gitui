import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const values = new Map();
let terminals = [];
globalThis.archiveHost = {
  shared: key => values.get(key), setShared: (key, value) => values.set(key, value),
  terminals: () => terminals, notify: () => {},
};
const mocks = {
  herdr: `export const { shared, setShared, terminals, notify, focused, layout, openOverlay, panes, run } = globalThis.archiveHost;`,
  'gpui-kit': 'export const svg = () => {};',
  'gpui-base': 'export const h_flex = () => {};',
};
registerHooks({ resolve(name, ctx, next) {
  if (!(name in mocks)) return next(name, ctx);
  return { url: 'data:text/javascript,' + encodeURIComponent(mocks[name]), shortCircuit: true };
} });
const { archiveCandidates, archiveMember, archiveSelected, archivedTasks, completedTasks,
  restoreMember, sidebarTasks, toggleCompleted, visibleArchiveTasks } = await import('../../mods/gitui/agents/address.js');
const { piChildren, memberRows } = await import('../../mods/gitui/agents/pi-children.js');
const { roster } = await import('../../mods/gitui/legion/roster.js');
const sdk = (n, extra = {}) => ({ n, id: `id${n}`, backend: 'sdk', agent: 'worker', status: 'completed', task: 'work', ...extra });
const publish = (children, session = 's1') => {
  terminals = [{ address: 't1', state: 'live', labels: { 'gitui.children': JSON.stringify({ session, children }) } }];
  const all = new Map(terminals.map(t => [t.address, t]));
  return { all, tasks: piChildren(terminals[0], all) };
};

test('archive and restore one member in both views without touching history', () => {
  values.clear();
  const { all, tasks } = publish([sdk(1), sdk(2)]);
  archiveMember(tasks[0]);
  assert.deepEqual(memberRows(sidebarTasks(tasks)).map(t => t.n), [2]);
  assert.deepEqual(roster('t1', all, undefined, visibleArchiveTasks).map(t => t.task.n), [2]);
  assert.deepEqual(archivedTasks(tasks).map(t => t.n), [1]);
  restoreMember(tasks[0]);
  assert.equal(sidebarTasks(tasks).length, 2);
  assert.equal(roster('t1', all, undefined, visibleArchiveTasks).length, 2);
  assert.equal(piChildren(terminals[0], all).length, 2);
});

test('protect reports and nonterminal states, and recheck stale clicks', () => {
  values.clear();
  let { tasks } = publish([sdk(1), sdk(2, { parentId: 'id1', status: 'running' })]);
  archiveMember(tasks[0]);
  archiveMember(tasks[1]);
  assert.equal(archivedTasks(tasks).length, 0);
  ({ tasks } = publish([sdk(1)]));
  const stale = tasks[0];
  publish([sdk(1, { status: 'running' })]);
  archiveMember(stale);
  assert.equal(values.size, 0);
  ({ tasks } = publish([sdk(1)]));
  archiveMember(tasks[0]);
  ({ tasks } = publish([sdk(1), sdk(2, { parentId: 'id1', status: 'running' })]));
  assert.equal(sidebarTasks(tasks).length, 2);
  restoreMember(tasks[0]);
  assert.equal(archivedTasks(tasks).length, 0);
});

test('reuse and another session automatically remain visible', () => {
  values.clear();
  let { tasks } = publish([sdk(1)]);
  archiveMember(tasks[0]);
  ({ tasks } = publish([sdk(1), sdk(2, { reusedFrom: 1, status: 'running' })]));
  assert.deepEqual(memberRows(sidebarTasks(tasks)).map(t => t.n), [2]);
  ({ tasks } = publish([sdk(1)], 's2'));
  assert.equal(sidebarTasks(tasks).length, 1);
});

test('reuse can publish a new completion under the same ID and number', () => {
  values.clear();
  const original = sdk(1, { lastActivity: 10 });
  const { tasks: [selected] } = publish([original]);
  archiveMember(selected);
  const running = publish([{ ...original, status: 'running' }]).tasks;
  assert.deepEqual(archivedTasks(running), []);
  assert.deepEqual(sidebarTasks(running), running);
  const replacement = { ...original, lastActivity: 20, task: 'continued' };
  const { all, tasks } = publish([replacement]);
  assert.deepEqual(archivedTasks(tasks), []);
  assert.deepEqual(sidebarTasks(tasks).map(task => task.task), ['continued']);
  assert.deepEqual(roster('t1', all, undefined, sidebarTasks).map(node => node.task.task), ['continued']);
  archiveMember(selected);
  archiveSelected([selected]);
  assert.deepEqual(archivedTasks(tasks), []);
  archiveMember(tasks[0]);
  restoreMember(selected);
  assert.deepEqual(archivedTasks(tasks), tasks);
  restoreMember(tasks[0]);
  assert.deepEqual(archivedTasks(tasks), []);
});

test('closed results obey owner, session and reuse boundaries in the graph', () => {
  values.clear();
  values.set('gitui.agents.closedSdk', ['t1/s1/id1', 't1/s1/id2']);
  let { all, tasks } = publish([
    sdk(1), sdk(2, { reusedFrom: 1 }), sdk(3, { reusedFrom: 2, status: 'running' }),
    sdk(4, { status: 'running' }),
    { n: 5, agent: 'native', status: 'running', task: 'work' },
  ]);
  const numbers = () => roster('t1', all, undefined, sidebarTasks).map(t => t.task.n);
  assert.deepEqual(memberRows(sidebarTasks(tasks)).map(t => t.n), [3, 4, 5]);
  assert.deepEqual(numbers(), [3, 4, 5]);
  ({ all, tasks } = publish([sdk(1)], 's2'));
  assert.deepEqual(numbers(), [1]);
  const other = { address: 't2', state: 'live', labels: { 'gitui.children': JSON.stringify({ session: 's1', children: [sdk(1)] }) } };
  all.set('t2', other);
  assert.deepEqual(roster('t2', all, undefined, sidebarTasks).map(t => t.task.n), [1]);
  values.clear();
});

test('session expansion is shared by sidebar and graph without restoring closed or archived results', () => {
  values.clear();
  const { all, tasks } = publish(Array.from({ length: 12 }, (_, i) => sdk(i + 1)));
  values.set('gitui.agents.closedSdk', ['t1/s1/id1']);
  archiveMember(tasks[1]);
  const visible = rows => completedTasks(sidebarTasks(rows)).tasks;
  let result = completedTasks(sidebarTasks(tasks));
  assert.equal(result.count, 7);
  assert.deepEqual(memberRows(result.tasks).map(t => t.n), [10, 11, 12]);
  assert.deepEqual(roster('t1', all, undefined, visible).map(t => t.task.n), [10, 11, 12]);
  toggleCompleted(result);
  result = completedTasks(sidebarTasks(tasks));
  assert.equal(result.expanded, true);
  assert.deepEqual(memberRows(result.tasks).map(t => t.n), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(roster('t1', all, undefined, visible).map(t => t.task.n), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const next = publish(Array.from({ length: 5 }, (_, i) => sdk(i + 1)), 's2');
  assert.equal(completedTasks(sidebarTasks(next.tasks)).expanded, false);
  toggleCompleted(result);
  assert.equal(completedTasks(sidebarTasks(tasks)).expanded, false);
  values.clear();
});

test('a local archive collapses expanded history without changing another session', () => {
  values.clear();
  const { tasks } = publish(Array.from({ length: 8 }, (_, i) => sdk(i + 1)));
  toggleCompleted(completedTasks(tasks));
  toggleCompleted({ owner: 't1', session: 'other', expanded: false });
  archiveMember(tasks[0]);
  const folded = completedTasks(sidebarTasks(tasks));
  assert.equal(folded.expanded, false);
  assert.equal(folded.tasks.length, 3);
  assert.equal(completedTasks(tasks.map(t => ({ ...t, session: 'other' }))).expanded, true);
  toggleCompleted(folded);
  assert.equal(completedTasks(sidebarTasks(tasks)).tasks.length, 7);
  values.clear();
});

test('suggest only untouched, successful, standalone SDK members from the full snapshot', () => {
  values.clear();
  const { all, tasks } = publish([
    sdk(1), sdk(2), sdk(3, { reusedFrom: 2 }), sdk(4, { reusedFrom: true }),
    sdk(5), sdk(6, { parentId: 'id5' }), sdk(7, { status: 'running', action: 'Idle' }),
    sdk(8, { protectedFromCleanup: true }), sdk(9, { room: 'r', seat: 0, avatar: 'chair' }),
    sdk(10, { status: 'failed' }), sdk(11, { status: 'aborted' }), sdk(12, { status: 'pending' }),
    sdk(13), sdk(14), sdk(15), { n: 16, agent: 'native', status: 'running', task: 'work' },
  ]);
  values.set('gitui.agents.closedSdk', ['t1/s1/id13', 't1/s1/id6']);
  archiveMember(tasks[13]);
  const selected = archiveCandidates('t1', all);
  assert.deepEqual(selected.map(t => t.n), [1, 15]);
  archiveSelected(selected);
  assert.deepEqual(archivedTasks(tasks).map(t => t.n), [1, 14, 15]);
  assert.deepEqual(archiveCandidates('t1', all), []);
  restoreMember(selected[0]);
  assert.deepEqual(archiveCandidates('t1', all).map(t => t.n), [1]);
  assert.equal(piChildren(terminals[0], all).length, 16);
});

test('exclude an unassigned leader, even on a stale batch click, but allow explicit archive', () => {
  values.clear();
  const initial = publish([sdk(1)]);
  const selected = archiveCandidates('t1', initial.all);
  const { all, tasks } = publish([sdk(1, { agent: 'leader', member: '架构' }), sdk(2, { member: 'leader' })]);
  assert.deepEqual(archiveCandidates('t1', all).map(t => t.n), [2]);
  archiveSelected(selected);
  assert.equal(values.size, 0);
  archiveMember(tasks[0]);
  assert.deepEqual(archivedTasks(tasks).map(t => t.n), [1]);
});

test('batch archive checks the original members again and never adds a new arrival', () => {
  values.clear();
  const initial = publish([sdk(1), sdk(2)]);
  const selected = archiveCandidates('t1', initial.all);
  publish([sdk(1), sdk(2)], 'another');
  archiveSelected(selected);
  assert.equal(values.size, 0);
  publish([sdk(1), sdk(2), sdk(3, { reusedFrom: 1, status: 'running' })]);
  archiveSelected(selected);
  assert.equal(values.size, 0);
  const { tasks } = publish([sdk(1), sdk(2), sdk(3)]);
  archiveSelected(selected);
  assert.deepEqual(archivedTasks(tasks).map(t => t.n), [1, 2]);
});

test('incomplete SDK lists never produce batch candidates', () => {
  values.clear();
  for (const children of [[sdk(1), sdk(2, { id: '' })], Array.from({ length: 128 }, (_, i) => sdk(i + 1))]) {
    const { all } = publish(children);
    assert.deepEqual(archiveCandidates('t1', all), []);
  }
});

test('a full publisher label cannot establish whether reports were omitted', () => {
  values.clear();
  let { tasks } = publish([sdk(1)]);
  archiveMember(tasks[0]);
  ({ tasks } = publish(Array.from({ length: 128 }, (_, i) => sdk(i + 1))));
  assert.equal(sidebarTasks(tasks).length, 128);
  archiveMember(tasks[1]);
  assert.equal(archivedTasks(tasks).length, 1);
});
