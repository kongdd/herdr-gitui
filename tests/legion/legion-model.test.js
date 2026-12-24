import assert from "node:assert/strict";
import { test } from "node:test";
import { signalRows, signalSummary } from "../../mods/gitui/legion/signals.js";
import { route } from '../../mods/gitui/legion/traffic.js';
import { chart } from '../../mods/gitui/legion/command/graph.js';
import { clippedAtTop } from '../../mods/gitui/legion/command/viewport.js';

const master = { address: "t1", title: "水文项目" };
const task = (n, member, parentId, extra) => ({ owner: master.address, id: `id${n}`, n, member, parentId, ...extra });
const tasks = [
  task(1, "降水"), task(2, "径流"), task(3, "甲", "id1", { status: "completed" }),
  task(4, "甲", "id2"), task(5, "乙", "id1"),
];

test("keeps the short caption and names both parties and their teams, newest first", () => {
  const signals = [[1, 0, 2], [2, 2, 4], [3, 1, 3], [4, 3, 1]];
  assert.deepEqual(signalSummary(master, tasks, signals), {
    caption: "最近汇报  #3 → #1",
    detail: [
      "汇报  降水 #1 / 甲 #3 → 降水 #1",
      "下达  降水 #1 → 降水 #1 / 甲 #3",
      "下达  径流 #2 → 径流 #2 / 甲 #4",
      "下达  司令（水文项目） → 径流 #2",
    ].join("\n"),
  });
  assert.equal(signalSummary(master, tasks, signals.slice(0, 1)).caption, "最近下达  司令 → #2");
  assert.equal(signalSummary(master, tasks, signals.slice(0, 3)).caption, "最近下达  #1 → #3");
});

test("shows lateral signals by direction without inventing a message type", () => {
  assert.deepEqual(signalSummary(master, tasks, [[1, 5, 3]]), {
    caption: "最近联络  #5 → #3",
    detail: "联络  降水 #1 / 乙 #5 → 降水 #1 / 甲 #3",
  });
});

test("ignores hidden or absent endpoints and never joins numbers or managers across owners", () => {
  const rows = [tasks[2], task(1, "外部组长", undefined, { owner: "t2" }), task(4, "外部成员", "id1", { owner: "t2" })];
  assert.deepEqual(signalSummary(master, rows, [[1, 3, 0], [2, 0, 4], [3, 3, 1], [4, 0, 9]]), {
    caption: "最近汇报  #3 → 司令",
    detail: "汇报  甲 #3 → 司令（水文项目）",
  });
  assert.deepEqual(signalSummary(master, rows, [[1, 0, 4]]), { caption: "", detail: "" });
  assert.deepEqual(signalSummary(master, tasks), { caption: "", detail: "" });
});

test("validates the publisher tuples and bounds the retained and displayed history", () => {
  const rows = [null, [0, 0, 1], [1, 0, 1], [1, 1, 0], [2, 1, 1], [2, -1, 1],
    [2, 1, "0"], [2, 1, Number.MAX_SAFE_INTEGER + 1], [2, 1], [2, 1, 0, 1], [, 0, 1], [2, 1, 0]];
  assert.deepEqual(signalRows(rows), [[1, 0, 1], [2, 1, 0]]);
  const signals = Array.from({ length: 27 }, (_, i) => [i + 1, 0, 1]);
  assert.equal(signalRows(signals).length, 24);
  assert.equal(signalRows(signals)[0][0], 4);
  assert.equal(signalSummary(master, tasks, signals).detail.split("\n").length, 5);
});

const leader = { x: 4, y: 4, w: 88, h: 52 };
const right = leader.x + leader.w, middle = leader.y + leader.h / 2, trunk = right + 5;
const member = (x, y) => ({
  parent: leader, wire: [[right, middle], [trunk, middle], [trunk, y - 6], [x, y - 6], [x, y]],
});
const first = member(128, 18), beside = member(188, 18);
const secondRow = member(128, 74), thirdRow = member(128, 118);
const bottomPort = leader.x + 6;
const subgroup = { parent: leader, wire: [[bottomPort, leader.y + leader.h], [bottomPort, 138], [24, 138]] };

function assertRoute(from, to, expected) {
  const path = route(from, to);
  assert.deepEqual(path, expected);
  assert.deepEqual(route(to, from), [...path].reverse());
  for (let i = 1; i < path.length; i++) {
    assert.ok(path[i][0] === path[i - 1][0] || path[i][1] === path[i - 1][1]);
  }
}

test('matrix leaders reach members from the right and lower leaders from the bottom', () => {
  assertRoute(leader, first, [[92, 30], [97, 30], [97, 12], [128, 12], [128, 18]]);
  assertRoute(leader, thirdRow, [[92, 30], [97, 30], [97, 112], [128, 112], [128, 118]]);
  assertRoute(leader, subgroup, [[10, 56], [10, 138], [24, 138]]);
});

test('matrix members in the same or wrapped rows join at the actual shared fork', () => {
  assertRoute(first, beside, [[128, 18], [128, 12], [188, 12], [188, 18]]);
  assertRoute(first, secondRow, [[128, 18], [128, 12], [97, 12], [97, 30], [97, 68], [128, 68], [128, 74]]);
  assertRoute(secondRow, thirdRow, [[128, 74], [128, 68], [97, 68], [97, 112], [128, 112], [128, 118]]);
});

test('matrix siblings on different ports connect through the common parent card', () => {
  assertRoute(first, subgroup, [
    [128, 18], [128, 12], [97, 12], [97, 30], [92, 30], [10, 30], [10, 56], [10, 138], [24, 138],
  ]);
});

test('routes skip missing wires and disconnected seats safely', () => {
  const hidden = { parent: leader };
  const behindHidden = { parent: hidden, wire: [[0, 0], [1, 0]] };
  assert.deepEqual(route(leader, hidden), []);
  assert.deepEqual(route(behindHidden, first), []);
  assert.deepEqual(route(first, behindHidden), []);
  assert.deepEqual(route(first, {}), []);
  assert.deepEqual(route(undefined, subgroup), []);
});
const node = (key, children = []) => ({ key, address: 'master', task: { n: Number(key), owner: 'master' }, children });
const teams = Array.from({ length: 4 }, (_, i) => node(String(i * 5 + 1),
  Array.from({ length: 4 }, (_, j) => node(String(i * 5 + j + 2)))));

test('only cards crossing the actual upper viewport edge are removed', () => {
  for (const width of [240, 500]) {
    const graph = chart('master', teams, width, new Set());
    for (const box of graph.boxes) {
      const start = box.y - graph.root.h;
      assert.ok(!clippedAtTop(graph.boxes, graph.root.h, start).includes(box.key));
      assert.ok(clippedAtTop(graph.boxes, graph.root.h, start + box.h / 2).includes(box.key));
      assert.ok(!clippedAtTop(graph.boxes, graph.root.h, start + box.h).includes(box.key));
    }
    for (const viewportHeight of [180, 340, 700]) {
      const offset = Math.max(0, graph.height - graph.root.h + 14 - viewportHeight);
      const hidden = clippedAtTop(graph.boxes, graph.root.h, offset);
      const last = graph.boxes.at(-1);
      assert.ok(!hidden.includes(last.key) || viewportHeight < last.h);
    }
  }
});

test('reflow after folding or removing a team uses current positions, not stale rows', () => {
  const original = chart('master', teams, 340, new Set());
  const folded = chart('master', teams, 340, new Set([teams[0].key]));
  const removed = chart('master', teams.slice(1), 340, new Set());
  const offset = original.boxes[4].y - original.root.h + 10;
  for (const graph of [folded, removed]) {
    const hidden = clippedAtTop(graph.boxes, graph.root.h, offset);
    const edge = graph.root.h + offset;
    assert.deepEqual(hidden, graph.boxes.filter(box => box.y < edge && edge < box.y + box.h).map(box => box.key));
  }
});
