import assert from 'node:assert/strict';
import { test } from 'node:test';
import { piChildren, currentChild, taskTree } from '../../mods/gitui/agents/pi-children.js';

const member = { n: 1, agent: 'worker', task: 'Inspect', status: 'running', terminal: 't20' };
const live = (address, parent) => ({ address, parent, state: 'live' });
const label = (parent, children, session = 'one') => {
  parent.labels = { 'gitui.children': JSON.stringify({ session, children }) };
  return parent;
};
const byAddress = (...terminals) => new Map(terminals.map(k => [k.address, k]));

test('resolve a bare child ID only on its parent machine and only with an exact live parent', () => {
  const local = label(live('t1'), [member]);
  const remote = label(live('mac/t1'), [member]);
  const localChild = live('t20', 't1');
  const remoteChild = live('mac/t20', 'mac/t1');
  const all = byAddress(local, remote, localChild, remoteChild);
  assert.equal(piChildren(local, all)[0].address, 't20');
  assert.equal(piChildren(remote, all)[0].address, 'mac/t20');
  remoteChild.parent = 't1';
  assert.deepEqual(piChildren(remote, all), []);
  remoteChild.parent = 'mac/t2';
  assert.deepEqual(piChildren(remote, all), []);
  remoteChild.parent = remote.address;
  remoteChild.state = 'finished';
  assert.deepEqual(piChildren(remote, all), []);
  all.delete(remoteChild.address);
  assert.deepEqual(piChildren(remote, all), []);
});

test('SDK reports belong to the same terminal and session, independent of task number', () => {
  const manager = { id: 'a', owner: 'mac/t1', session: 'first', n: 2 };
  const child = { ...manager, id: 'b', parentId: 'a', n: 3 };
  const tasks = [child, manager];
  assert.deepEqual(taskTree(tasks), [{ ...manager, reports: [child] }]);
  assert.equal(manager.reports, undefined);
  assert.deepEqual(taskTree([child]), [child]); // A capped label may omit an ancestor.
  const transferred = { ...child, n: 1, transferred: true };
  const other = { ...manager, session: 'second' };
  assert.deepEqual(taskTree([transferred, manager, other]), [{ ...manager, reports: [transferred] }, other]);
  for (const changed of [{ owner: 't1' }, { session: 'second' }, { parentId: 'b' }]) {
    const rows = [manager, { ...child, ...changed }];
    assert.deepEqual(taskTree(rows), rows);
  }
});

test('malformed management cycles leave their members accessible', () => {
  const a = { id: 'a', owner: 't1', session: 'first', n: 3, parentId: 'b' };
  const b = { ...a, id: 'b', n: 2, parentId: 'a' };
  const report = { ...a, id: 'c', n: 1, parentId: 'a' };
  assert.deepEqual(taskTree([a, b, report]), [{ ...a, reports: [report] }, b]);
});

test('skip stale and malformed records; only legacy entries can lack a real address', () => {
  const { terminal: _, ...legacy } = member;
  const parent = label(live('mac/t1'), [
    { ...legacy, status: 'completed' }, { ...member, status: 'failed' },
    ...['mac/t20', '', 't20\n', null, 20].map(terminal => ({ ...member, terminal })),
    { ...member, n: 0 }, null, { ...legacy, n: 2, status: 'pending' },
    member, { ...member, n: 3 }, { ...legacy, n: 1 },
  ]);
  const all = byAddress(parent, live('mac/t20', parent.address));
  assert.deepEqual(piChildren(parent, all).map(k => [k.n, k.address, k.terminal]), [
    [2, 'mac/t1#2', undefined], [1, 'mac/t20', 'mac/t20'],
  ]);
  parent.state = 'finished';
  assert.deepEqual(piChildren(parent, all), []);
});

test('reject clicks after a session change, task completion or terminal exit', () => {
  const parent = label(live('mac/t2'), [member]);
  const target = live('mac/t20', parent.address);
  const child = piChildren(parent, byAddress(parent, target))[0];
  const resolve = () => currentChild(parent.address, child, [parent, target]);
  assert.equal(resolve(), target);
  label(parent, [member], 'next');
  assert.equal(resolve(), undefined);
  label(parent, [{ ...member, status: 'completed' }]);
  assert.equal(resolve(), undefined);
  label(parent, [member]);
  target.state = 'finished';
  assert.equal(resolve(), undefined);
});
