import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDead, isOldResult, piChildren } from '../mods/gitui/agents/pi-children.js';
import { createControlClient } from '../mods/gitui/discussion/discussion-client.js';

test('only running tasks can be inactive; only ended SDK results can be dismissed as old', () => {
  const now = 2_000_000;
  const task = { owner: 't1', action: 'Idle', lastActivity: now - 900_001 };
  for (const status of ['completed', 'failed', 'aborted', 'partial', 'skipped']) {
    const result = { ...task, status };
    assert.equal(isDead(result, now), false, status);
    assert.equal(isOldResult(result, now), true, status);
    assert.equal(isOldResult({ ...result, protectedFromCleanup: true }, now), false, status);
    assert.equal(isOldResult({ ...result, lastActivity: now - 900_000 }, now), false, status);
  }
  for (const status of ['pending', 'idle', 'waiting', 'paused', 'blocked', 'unknown']) {
    assert.equal(isDead({ ...task, status }, now), false, status);
    assert.equal(isOldResult({ ...task, status }, now), false, status);
  }
  assert.equal(isOldResult({ ...task, owner: undefined, status: 'completed' }, now), false);
  assert.equal(isDead({ ...task, status: 'running' }, now), true);
  assert.equal(isOldResult({ ...task, status: 'running' }, now), false);
  assert.equal(isDead({ ...task, status: 'running', lastActivity: now - 900_000 }, now), false);
});

test('remote inactivity uses local observations and honors cleanup protection', t => {
  let now = 2_000_000;
  t.mock.method(Date, 'now', () => now);
  const child = { n: 1, id: 'job', agent: 'worker', task: 'work', status: 'running', backend: 'sdk', lastActivity: 1 };
  const owner = { address: 'remote/t1', state: 'live', labels: {} };
  const all = new Map([[owner.address, owner]]);
  const read = () => {
    owner.labels['gitui.children'] = JSON.stringify({ session: 'session', children: [child] });
    return piChildren(owner, all)[0];
  };
  assert.equal(isDead(read()), false);
  now += 900_001;
  assert.equal(isDead(read()), true);
  child.protectedFromCleanup = true;
  assert.equal(isDead(read()), false);
  now += 900_001;
  assert.equal(isDead(read()), false);
  child.protectedFromCleanup = false;
  assert.equal(isDead(read()), false);
  now += 900_001;
  assert.equal(isDead(read()), true);
  child.lastActivity = 2;
  assert.equal(isDead(read()), false);
  child.status = 'completed';
  child.action = 'Idle';
  assert.equal(isOldResult(read()), false);
  now += 900_001;
  assert.equal(isOldResult(read()), true);
  assert.equal(isDead(read()), false);
  delete child.lastActivity;
  assert.equal(isOldResult(read()), false);
});

test('snapshot cancellation requires explicit confirmation and never falls back', async () => {
  const owner = { address: 't1', state: 'live', labels: { 'gitui.children': JSON.stringify({ session: 'session', children: [
    { n: 1, id: 'job', agent: 'worker', task: 'work', status: 'running', backend: 'sdk' },
  ] }) } };
  const calls = [];
  const client = createControlClient({ terminals: () => [owner], machineOf: () => '', exec: async (_, args) => {
    calls.push(args.slice(3));
    return { code: 0, stdout: JSON.stringify({ id: 'job', status: 'canceling' }) };
  } });
  await assert.rejects(client.controlTask({ owner: 't1', session: 'session', id: 'job' }, 'cancel-snapshot', ['job']), /未确认/);
  assert.deepEqual(calls, [['cancel-snapshot', 'session', 'job', 't1', '{"ids":["job"]}']]);
});

test('cancel-dead uses the same transport and reports refusal without fallback', async () => {
  const child = { n: 1, id: 'job', agent: 'worker', task: 'work', status: 'running', backend: 'sdk' };
  const owner = { address: 'remote/t1', state: 'live', labels: {
    'gitui.children': JSON.stringify({ session: 'session', children: [child] }),
  } };
  const calls = [];
  let fail = false;
  const client = createControlClient({ terminals: () => [owner], machineOf: () => 'remote', exec: async (cmd, args, options) => {
    calls.push([cmd, args.slice(3), options.on]);
    return fail ? { code: 1, stderr: 'not dead' } : { code: 0, stdout: JSON.stringify({ id: 'job', status: 'canceling' }) };
  } });
  const task = { owner: owner.address, session: 'session', id: 'job' };
  assert.equal((await client.controlTask(task, 'cancel-dead')).status, 'canceling');
  fail = true;
  await assert.rejects(client.controlTask(task, 'cancel-dead'), /not dead/);
  assert.deepEqual(calls, [
    ['sh', ['cancel-dead', 'session', 'job', 't1'], 'remote'],
    ['sh', ['cancel-dead', 'session', 'job', 't1'], 'remote'],
  ]);
});
