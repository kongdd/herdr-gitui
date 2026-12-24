import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completedView } from '../../mods/gitui/agents/completed.js';
import { chart } from '../../mods/gitui/legion/command/graph.js';
import { headcount, readRoster } from '../../mods/gitui/legion/roster.js';
import { signalSummary } from '../../mods/gitui/legion/signals.js';

const owner = 't1';
const sdk = (n, extra = {}) => ({
  n, id: `id${n}`, backend: 'sdk', agent: 'worker', status: 'running', task: 'work', ...extra,
});
const native = (n, terminal) => ({ n, terminal, agent: 'native', status: 'running', task: 'work' });
const publisher = (address, parent, children) => ({
  address, parent, state: 'live', labels: { 'gitui.children': JSON.stringify({ session: 's1', children }) },
});

test('a reused seat no longer shows the previous task in communication history', () => {
  const children = [sdk(1, { status: 'completed' }), sdk(2, { reusedFrom: 1 })];
  const all = new Map([[owner, publisher(owner, null, children)]]);
  const { members, completed } = readRoster(owner, all, undefined, undefined, completedView);
  assert.equal(completed.tasks.length, 2);
  assert.deepEqual(members.map(task => task.n), [2]);
  const { caption, detail } = signalSummary({ address: owner }, members, [[1, 1, 0], [2, 0, 2]]);
  assert.equal(caption, '最近下达  司令 → #2');
  assert.doesNotMatch(detail, /#1/);
});

test('readRoster shares one decode, visibility and history pass per publisher', () => {
  const calls = { decode: [], visible: [], history: [] };
  const children = [sdk(1), native(2, 't2'), sdk(3), sdk(1, { id: 'duplicate-number' }),
    sdk(4, { id: 'id1' }), native(5, 't2')];
  const snapshot = { session: 's1', get children() { calls.decode.push(owner); return children; } };
  const all = new Map([[owner, { address: owner }]]);
  for (const [address, parent, children] of [
    ['t2', owner, [sdk(1), native(2, 't3')]],
    ['t3', 't2', [sdk(1)]],
  ]) {
    const terminal = publisher(address, parent, children);
    const label = terminal.labels['gitui.children'];
    Object.defineProperty(terminal.labels, 'gitui.children', {
      get() { calls.decode.push(address); return label; },
    });
    all.set(address, terminal);
  }

  const raw = new Map(), visibleRows = new Map(), results = new Map();
  const { tasks, completed, teams } = readRoster(owner, all, snapshot, rows => {
    const address = rows[0].owner;
    calls.visible.push(address);
    raw.set(address, rows);
    const visible = rows.filter(task => task.owner !== owner || task.n !== 3);
    visibleRows.set(address, visible);
    return visible;
  }, rows => {
    const address = rows[0].owner;
    calls.history.push(address);
    assert.equal(rows, visibleRows.get(address));
    const result = completedView(rows);
    results.set(address, result);
    return result;
  });

  // The old entry path ran all three stages twice for the master; now each runs once per address.
  for (const seen of Object.values(calls)) assert.deepEqual(seen, [owner, 't2', 't3']);
  assert.equal(tasks, raw.get(owner));
  assert.deepEqual(tasks.map(task => task.n), [1, 2, 3]);
  assert.equal(completed, results.get(owner));
  assert.deepEqual(completed.tasks.map(task => task.n), [1, 2]);
  assert.deepEqual(teams.map(node => node.task.n), [1, 2]);
  assert.equal(teams[1].children[1].children[0].address, 't3');
  assert.equal(headcount(teams), 5);
});

function team(start) {
  const reports = (number, parentId) => Array.from({ length: 7 }, (_, i) =>
    sdk(number + i, { parentId, status: i < 2 ? 'completed' : 'running' }));
  return [sdk(start), sdk(start + 1, { parentId: `id${start}` }),
    ...reports(start + 2, `id${start}`), ...reports(start + 9, `id${start + 1}`)];
}

function assertNoOverlap(graph) {
  const boxes = [graph.root, ...graph.boxes];
  assert.equal(new Set(graph.boxes.map(box => box.key)).size, graph.boxes.length);
  for (const [i, a] of boxes.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= graph.width && a.y + a.h <= graph.height);
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j];
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y,
        `${a.key} overlaps ${b.key}`);
    }
  }
}

test('128 seats across eight multi-level teams retain direct progress and fit narrow charts after folding', () => {
  const groups = Array.from({ length: 7 }, (_, i) => team(i * 20 + 1));
  const nativeReports = team(141).slice(0, -1); // The terminal itself is the 16th seat in this team.
  const children = [...groups.flat(), native(140, 't2'),
    sdk(17, { parentId: 'id2', reusedFrom: 10 }),
    sdk(18, { parentId: 'id2', reusedFrom: 11, status: 'completed' })];
  const all = new Map([
    [owner, publisher(owner, undefined, children)],
    ['t2', publisher('t2', owner, nativeReports)],
  ]);
  const { completed, teams } = readRoster(owner, all, undefined, undefined, completedView);
  assert.equal(teams.length, 8);
  assert.equal(headcount(teams), 128);
  assert.equal(completed.count, 24);

  const [leader, second] = teams;
  const [deputy] = leader.children;
  assert.deepEqual([leader.hiddenDone, leader.children.length], [2, 6]); // 2/8 direct reports done
  assert.deepEqual([deputy.hiddenDone, deputy.children.length], [1, 6]); // 1/7 direct reports done
  assert.deepEqual(deputy.children.find(node => node.task.n === 17)?.task.memberHistory, [10, 17]);
  assert.ok(deputy.children.every(node => ![10, 11, 18].includes(node.task.n)));
  const foldedKeys = new Set([leader.key, second.children[0].key]);
  for (const width of [256, 280]) {
    const open = chart(owner, teams, width, new Set());
    const folded = chart(owner, teams, width, foldedKeys);
    assert.equal(open.boxes.length, 103); // 24 master successes and one native success hidden
    assert.equal(folded.boxes.length, 86); // 12 visible descendants of the leader, five of the second deputy
    assert.ok(folded.height < open.height);
    for (const graph of [open, folded]) {
      assert.equal(graph.count, 128);
      assert.equal(graph.width, width);
      assertNoOverlap(graph);
    }
  }
});
