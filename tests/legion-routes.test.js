import assert from 'node:assert/strict';
import { test } from 'node:test';
import { route } from '../mods/gitui/legion/traffic.js';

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
