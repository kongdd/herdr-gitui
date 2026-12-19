import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completedView } from '../mods/gitui/agents/completed.js';
import { memberRows, taskTree } from '../mods/gitui/agents/pi-children.js';

const sdk = (n, extra = {}) => ({ n, id: `id${n}`, owner: 't1', session: 's1', status: 'completed', ...extra });
const numbers = tasks => memberRows(tasks).map(task => task.n);

test('forty histories, active descendants and reused seats retain context and only three optional successes', () => {
  const history = Array.from({ length: 45 }, (_, i) => sdk(i + 1));
  const tasks = [...history, sdk(46, { parentId: 'id1', status: 'running' }),
    sdk(47, { reusedFrom: 2, status: 'pending' }), sdk(48, { status: 'failed', action: 'Idle' }),
    sdk(49, { status: 'paused', action: 'Idle' }), sdk(50, { status: 'blocked', action: 'Idle' }),
    { n: 51, session: 's1', status: 'running', terminal: 't2' }];
  const result = completedView(tasks);
  const rows = memberRows(result.tasks);
  assert.deepEqual(numbers(result.tasks), [1, 47, 43, 44, 45, 46, 48, 49, 50, 51]);
  assert.equal(result.count, 40);
  assert.equal(taskTree(rows).find(row => row.id === 'id1').reports[0].id, 'id46');
  assert.deepEqual(numbers(completedView(tasks, true).tasks), numbers(tasks));
  assert.equal(completedView(tasks, true).count, result.count);
});

test('four complete teams expand intact without promoting reports to commanders', () => {
  const tasks = [];
  for (let team = 0; team < 4; team++) {
    const n = team * 5 + 1;
    tasks.push(sdk(n), ...Array.from({ length: 4 }, (_, i) => sdk(n + i + 1, { parentId: `id${n}` })));
  }
  const compact = completedView(tasks);
  assert.ok(numbers(compact.tasks).length <= 3);
  assert.equal(compact.count, 20 - numbers(compact.tasks).length);
  const full = taskTree(memberRows(completedView(tasks, true).tasks));
  assert.equal(full.length, 4);
  assert.deepEqual(full.map(team => team.reports.length), [4, 4, 4, 4]);
});

test('reuse history counts as one member and a new task returns automatically', () => {
  const tasks = [sdk(1), sdk(2, { reusedFrom: 1 }), ...[3, 4, 5, 6].map(n => sdk(n))];
  assert.equal(completedView(tasks).count, 2);
  const next = [...tasks, sdk(7, { reusedFrom: 2, status: 'running' })];
  assert.ok(numbers(completedView(next).tasks).includes(7));
  assert.equal(numbers(completedView(next).tasks).includes(1), false);
});
