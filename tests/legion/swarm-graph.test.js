import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roster, isLeader, headcount } from '../../mods/gitui/legion/roster.js';
import { chart } from '../../mods/gitui/legion/command/graph.js';
import { route, position, Traffic, trafficProgress } from '../../mods/gitui/legion/traffic.js';
import { compactFontSize, compactLabels } from '../../mods/gitui/legion/command/labels.js';
import { completedView } from '../../mods/gitui/agents/completed.js';

const owner = 't1';
const sdk = (n, parentId, extra = {}) => ({
  n, id: `id${n}`, backend: 'sdk', agent: 'worker', member: 'same name',
  status: 'running', task: 'work', ...(parentId && { parentId }), ...extra,
});
const terminal = (address, children = [], parent, session = 'session') => ({
  address, parent, state: 'live', labels: { 'gitui.children': JSON.stringify({ session, children }) },
});
const tree = () => {
  const children = [];
  for (let i = 0; i < 4; i++) {
    const n = i * 5 + 1;
    children.push(sdk(n), ...Array.from({ length: 4 }, (_, j) => sdk(n + j + 1, `id${n}`)));
  }
  const all = new Map([[owner, terminal(owner, children)]]);
  return roster(owner, all);
};
const layout = (width = 500, folded = new Set()) => chart(owner, tree(), width, folded);
const snapshot = (session, signals) => ({ session, signals });

function assertNoOverlap(boxes) {
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y,
      `${a.key} overlaps ${b.key}`);
  }
}

test('4×4 SDK tree preserves same-named members and distinct identities', () => {
  const teams = tree();
  assert.equal(teams.length, 4);
  assert.ok(teams.every(isLeader));
  assert.equal(headcount(teams), 20);
  assert.deepEqual(teams.map(t => t.children.length), [4, 4, 4, 4]);
  const graph = layout();
  assert.equal(graph.boxes.length, 20);
  assert.equal(new Set(graph.boxes.map(b => b.key)).size, 20);
  assert.ok(graph.boxes.every(b => b.task.member === 'same name'));
  for (const box of graph.boxes) assert.equal(graph.byNumber.get(box.task.n), box);
});

test('four teams fit one member row each at the minimum panel width, even after folding', () => {
  const teams = tree();
  const width = 280 - 2 * 12;
  const graph = chart(owner, teams, width, new Set());
  assert.equal(graph.count, 20);
  assert.equal(graph.width, width);
  assert.ok(graph.height <= 480);
  for (const leader of graph.leaders) {
    const box = graph.byNumber.get(leader.task.n);
    const reports = graph.boxes.filter(b => b.parent === box);
    assert.equal(reports.length, 4);
    assert.equal(new Set(reports.map(b => b.y)).size, 1);
    assert.ok(reports.every(b => b.compact && b.y + b.h <= box.bottom));
  }
  const folded = chart(owner, teams, width, new Set(teams.map(t => t.key)));
  assert.equal(folded.boxes.length, 4);
  assert.equal(folded.count, 20);
  assert.ok(folded.height <= 260);
});

test('direct members stay under master after grouping; hidden successes still count for their leader', () => {
  const children = [sdk(1), sdk(2), sdk(3), sdk(4, null, { agent: 'leader' }),
    ...[5, 6, 7, 8, 9].map(n => sdk(n, 'id2', { status: 'completed' }))];
  const all = new Map([[owner, terminal(owner, children)]]);
  const teams = roster(owner, all, undefined, undefined, completedView);
  const graph = chart(owner, teams, 256, new Set());
  assert.deepEqual(graph.leaders.map(t => t.task.n), [2, 4]);
  assert.equal(graph.count, 9);
  assert.equal(headcount(teams), 9);
  assert.equal(graph.byNumber.get(2).hiddenDone, 2);
  assert.equal(graph.byNumber.get(2).children.length, 3);
  for (const n of [1, 3]) {
    const box = graph.byNumber.get(n);
    assert.equal(box.parent, graph.root);
    assert.ok(box.compact && box.y > graph.byNumber.get(4).y);
    assert.deepEqual(route(graph.root, box), box.wire);
  }
});

test('interleaved 4×4 teams and concurrent members fit narrow graph viewports', () => {
  const groups = [
    [15, '水文学家·降水与极端天气长期变化研究', [21, 34, 35, 36]],
    [16, '水文学家·径流形成与流域演变机制研究', [26, 27, 28, 29]],
    [17, '水文学家·蒸散发与陆气相互作用研究', [22, 23, 24, 25]],
    [18, '水文学家·蓄水变化与地下水资源研究', [30, 31, 32, 33]],
  ];
  const members = groups.flatMap(([manager, name, reports]) => [
    sdk(manager, null, { member: name, status: 'completed' }),
    ...reports.map((n, i) => sdk(n, `id${manager}`, {
      member: `${name}博士生${'甲乙丙丁'[i]}长期观测研究`, status: 'completed',
    })),
  ]);
  const others = [2, 3, 4, 9, 10, 11, 12, 14, 19, 20].map(n => sdk(n));
  const children = [...members, ...others].sort((a, b) => a.n - b.n);
  const teams = roster(owner, new Map([[owner, terminal(owner, children)]]));
  assert.equal(teams.length, 14);
  for (const [manager, , reports] of groups) {
    const team = teams.find(t => t.task.n === manager);
    assert.deepEqual(team.children.map(c => c.task.n), reports);
  }
  for (const width of [280, 368]) {
    const graph = chart(owner, teams, width, new Set());
    assert.equal(graph.width, width);
    assert.equal(graph.boxes.length, 30);
    assertNoOverlap([graph.root, ...graph.boxes]);
    for (const box of graph.boxes) {
      assert.ok(box.x >= 0 && box.x + box.w <= width && box.y + box.h <= graph.height);
      assert.ok(box.wire.every(([x, y]) => x >= 0 && x <= width && y >= 0 && y <= graph.height));
    }
    for (const [manager, , reports] of groups) for (const n of reports) {
      const boss = graph.byNumber.get(manager), report = graph.byNumber.get(n);
      assert.equal(report.parent, boss);
      assert.deepEqual(route(boss, report), report.wire);
      assert.deepEqual(route(report, boss), [...report.wire].reverse());
      assert.ok(report.task.member.includes('博士生'));
    }
  }
});

test('compact names remain distinct at 280 and 368 without losing full names', () => {
  const names = ['降水博士生甲', '降水博士生乙', '降水博士生丙', '降水博士生丁'];
  const children = [sdk(1), ...names.map((member, i) => sdk(i + 2, 'id1', { member }))];
  const teams = roster(owner, new Map([[owner, terminal(owner, children)]]));
  for (const width of [280, 368]) {
    const boxes = chart(owner, teams, width, new Set()).boxes.filter(b => b.compact);
    const labels = compactLabels(boxes.map(b => ({ name: b.task.member, n: b.task.n, width: b.w })));
    assert.equal(new Set(labels).size, 4);
    labels.forEach((label, i) => {
      assert.ok(label.endsWith(`博士生${'甲乙丙丁'[i]}`));
      assert.equal(boxes[i].task.member, names[i]);
      assert.ok(Array.from(label).length * compactFontSize(label, boxes[i].w) <= boxes[i].w - 10);
    });
  }
});

test('compact labels handle unrelated names, repeated suffixes and number collisions', () => {
  const labels = (names, width = 65) => compactLabels(names.map((name, i) => ({ name, n: i + 1, width })));
  assert.deepEqual(labels(['完全不同的张三', '没有共同前缀李四']), ['不同的张三', '同前缀李四']);
  assert.deepEqual(labels(['第一位博士生甲', '另一位博士生甲']), ['#1', '#2']);
  assert.deepEqual(labels(['#2', '重复名字', '重复名字']), ['#1', '#2', '#3']);
  assert.deepEqual(labels(['很长的名字', '另一长名字'], 20), ['#1', '#2']);
  assert.deepEqual(labels(['中文姓名', 'another'], 124), ['中文姓名', 'another']);
  const number = '#9007199254740991';
  assert.ok(number.length * compactFontSize(number, 65) <= 55);
});

test('layouts do not overlap at multiple widths and folding hides only descendants', () => {
  for (const width of [160, 320, 600, 1200]) {
    const graph = layout(width);
    assertNoOverlap([graph.root, ...graph.boxes]);
    for (const box of graph.boxes) {
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= graph.width && box.y + box.h <= graph.height);
    }
  }
  const teams = tree();
  const graph = chart(owner, teams, 400, new Set([teams[1].key]));
  assert.equal(graph.boxes.length, 16);
  assert.ok(graph.boxes.some(b => b.key === teams[1].key));
  assert.ok(teams[1].children.every(child => !graph.boxes.some(b => b.key === child.key)));
  assertNoOverlap([graph.root, ...graph.boxes]);
});

test('roster reuses seats but retains managers with live reports', () => {
  const children = [sdk(1, null, { status: 'completed' }), sdk(2, null, { status: 'completed' })];
  const all = new Map([[owner, terminal(owner, children)]]);
  const before = roster(owner, all);
  all.set(owner, terminal(owner, [...children, sdk(4, null, { reusedFrom: 1 }), sdk(6, null, { reusedFrom: 2 })]));
  const after = roster(owner, all);
  assert.deepEqual(after.map(t => t.task.n), [4, 6]);
  assert.deepEqual(after.map(t => t.key), before.map(t => t.key));
  all.set(owner, terminal(owner, [children[0], sdk(2, 'id1'), sdk(4, null, { reusedFrom: 1 })]));
  const withReport = roster(owner, all);
  assert.deepEqual(withReport.map(t => t.task.n), [1, 4]);
  assert.equal(withReport[0].children[0].task.n, 2);
});

test('native branches keep repeated task numbers separate from master SDK signal numbers', () => {
  const native = { n: 1, agent: 'native', status: 'running', task: 'work', terminal: 't2' };
  const all = new Map([
    [owner, terminal(owner, [native, sdk(2)])],
    ['t2', terminal('t2', [sdk(2), sdk(3, 'id2')], owner)],
  ]);
  const teams = roster(owner, all);
  assert.equal(teams[0].children[0].address, 't2');
  const graph = chart(owner, teams, 500, new Set());
  assert.equal(graph.boxes.length, 4);
  assert.equal(new Set(graph.boxes.map(b => b.key)).size, 4);
  assert.equal(graph.byNumber.get(2).address, owner);
  assert.equal(graph.byNumber.has(3), false);
});

test('real signals route up, down and between siblings along their wires', () => {
  const graph = layout();
  const traffic = new Traffic();
  traffic.update(owner, snapshot('session', []), 0);
  const events = traffic.update(owner, snapshot('session', [[1, 0, 2], [2, 2, 0], [3, 2, 3]]), 10);
  assert.deepEqual(events.map(({ from, to }) => [from, to]), [[0, 2], [2, 0], [2, 3]]);
  const [root, a, b] = [graph.root, graph.byNumber.get(2), graph.byNumber.get(3)];
  assert.deepEqual(route(a, root), [...route(root, a)].reverse());
  assert.deepEqual(route(root, a), [...a.parent.wire, ...a.wire]);
  const sibling = route(a, b);
  assert.deepEqual(sibling[0], a.wire.at(-1));
  assert.deepEqual(sibling.at(-1), b.wire.at(-1));
  assert.deepEqual(sibling, [...route(b, a)].reverse());
});

test('deep routes join at the nearest common ancestor in both directions', () => {
  const children = [sdk(1), sdk(2, 'id1'), sdk(3, 'id2'), sdk(4, 'id1'), sdk(5, 'id4'), sdk(6)];
  const all = new Map([[owner, terminal(owner, children)]]);
  const graph = chart(owner, roster(owner, all), 500, new Set());
  const [a, b, c, d, e, other] = [1, 2, 3, 4, 5, 6].map(n => graph.byNumber.get(n));
  const up = [...c.wire].reverse().concat([...b.wire].reverse());
  assert.deepEqual(route(c, a), up);
  assert.deepEqual(route(a, c), [...up].reverse());
  const cross = route(c, e);
  assert.deepEqual(cross, [...c.wire].reverse().concat(route(b, d), e.wire));
  assert.deepEqual(route(e, c), [...cross].reverse());
  assert.ok(!cross.some(([, y]) => y === graph.root.h));
  assert.deepEqual(route(c, other), [...route(other, c)].reverse());
});

test('position follows distance along a polyline, including zero-length segments', () => {
  const path = [[0, 0], [0, 0], [3, 0], [3, 4]];
  assert.deepEqual(position(path, 0), [0, 0]);
  assert.deepEqual(position(path, 3 / 7), [3, 0]);
  assert.deepEqual(position(path, 5 / 7), [3, 2]);
  assert.deepEqual(position(path, 1), [3, 4]);
});

test('traffic baselines on initial open and owner or session switch, without replay', () => {
  const traffic = new Traffic();
  const initial = snapshot('s1', [[1, 0, 1], [2, 1, 0]]);
  assert.deepEqual(traffic.update(owner, initial, 0), []);
  assert.deepEqual(traffic.update(owner, initial, 1), []);
  assert.equal(traffic.update(owner, snapshot('s1', [...initial.signals, [3, 0, 1]]), 2).length, 1);
  assert.deepEqual(traffic.update(owner, snapshot('s2', [[1, 1, 0]]), 3), []);
  assert.deepEqual(traffic.update(owner, snapshot('s2', [[1, 1, 0]]), 4), []);
  assert.deepEqual(traffic.update('t2', snapshot('s2', [[1, 1, 0]]), 5), []);
  assert.equal(traffic.update('t2', snapshot('s2', [[1, 1, 0], [2, 0, 1]]), 6).length, 1);
});

test('duplicate and malformed rows and signals are ignored without losing valid ones', () => {
  const valid = sdk(1);
  const all = new Map([[owner, terminal(owner, [null, valid, valid, sdk(2, null, { id: 'id1' }), sdk('bad'), sdk(3)])]]);
  assert.deepEqual(roster(owner, all).map(t => t.task.n), [1, 3]);
  const traffic = new Traffic();
  traffic.update(owner, snapshot('s', []), 0);
  const signals = [null, [], [1, 0, 1], [1, 0, 1], [2, -1, 0], [2, 1, 1], [2, 0, '1'], [2, 1, 0], [3, 0, 1, 2]];
  assert.deepEqual(traffic.update(owner, snapshot('s', signals), 5).map(e => [e.from, e.to]), [[0, 1], [1, 0]]);
  assert.equal(traffic.update(owner, snapshot('s', signals), 6).length, 2);
});

test('master signals traverse three times in either direction without replaying snapshots', () => {
  const traffic = new Traffic();
  traffic.update(owner, snapshot('s', []), 0);
  const signals = snapshot('s', [[1, 0, 1], [2, 2, 0], [3, 1, 2]]);
  const events = traffic.update(owner, signals, 100);
  assert.deepEqual(events.map(e => [e.from, e.to]), [[0, 1], [2, 0], [1, 2]]);
  const [outbound, inbound, peer] = events;
  for (const elapsed of [0, 275, 1099, 1100, 1375, 2199, 2200, 2475, 3299]) {
    const active = traffic.update(owner, signals, 100 + elapsed);
    assert.equal(active[0], outbound);
    assert.equal(active[1], inbound);
    assert.equal(trafficProgress(outbound, 100 + elapsed), (elapsed % 1100) / 1100);
    assert.equal(trafficProgress(inbound, 100 + elapsed), (elapsed % 1100) / 1100);
    assert.equal(active.includes(peer), elapsed < 1100);
    if (elapsed < 1100) assert.equal(trafficProgress(peer, 100 + elapsed), elapsed / 1100);
  }
  assert.deepEqual(traffic.update(owner, signals, 3400), []);
  assert.deepEqual(traffic.update(owner, signals, 4500), []);
});

test('concurrent signals retain independent start times', () => {
  const traffic = new Traffic();
  traffic.update(owner, snapshot('s', []), 0);
  const first = [1, 0, 1], second = [2, 2, 0];
  const [a] = traffic.update(owner, snapshot('s', [first]), 100);
  const [, b] = traffic.update(owner, snapshot('s', [first, second]), 650);
  assert.equal(trafficProgress(a, 1200), 0);
  assert.equal(trafficProgress(b, 1200), 0.5);
  assert.deepEqual(traffic.update(owner, snapshot('s', [first, second]), 3400), [b]);
  assert.deepEqual(traffic.update(owner, snapshot('s', [first, second]), 3950), []);
});

test('traffic animation expires and stays stopped until a new signal', () => {
  const traffic = new Traffic();
  traffic.update(owner, snapshot('s', []), 0);
  const current = snapshot('s', [[1, 0, 1]]);
  assert.equal(traffic.update(owner, current, 10).length, 1);
  assert.deepEqual(traffic.update(owner, current, 10_000), []);
  assert.deepEqual(traffic.update(owner, current, 20_000), []);
  assert.equal(traffic.update(owner, snapshot('s', [[1, 0, 1], [2, 1, 0]]), 20_001).length, 1);
});
