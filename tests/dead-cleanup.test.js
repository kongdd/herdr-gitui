import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDead, piChildren } from '../mods/gitui/agents/pi-children.js';
import { createControlClient } from '../mods/gitui/discussion/discussion-client.js';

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
  delete child.lastActivity;
  assert.equal(isDead(read()), false);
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
