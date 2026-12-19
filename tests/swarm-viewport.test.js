import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chart } from '../mods/gitui/legion/command/graph.js';
import { clippedAtTop } from '../mods/gitui/legion/command/viewport.js';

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
