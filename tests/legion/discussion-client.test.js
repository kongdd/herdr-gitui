import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { piChildren } from '../../mods/gitui/agents/pi-children.js';
import { configureControlClient, controlRoom, controlTask, createControlClient, draftSwarm } from '../../mods/gitui/discussion/discussion-client.js';

const base = { agent: 'worker', status: 'running', task: '任务', action: '思考', turns: 0, elapsed: '1s' };
const sdkSeat = (n, seat, avatar, room = 'room-1') => ({
  ...base, n, backend: 'sdk', id: `seat-${n}`, room, seat, avatar,
});
const parentOf = children => ({
  address: 'mac/t1', state: 'live',
  labels: { 'gitui.children': JSON.stringify({ session: 'abc123', children }) },
});
const task = { owner: 'mac/t1', session: 'abc123', id: 'seat-1', room: 'room-1', seat: 1, avatar: 'rain' };

function fixture(children = [sdkSeat(1, 1, 'rain')]) {
  const parent = parentOf(children);
  const terminals = [parent];
  const calls = [];
  let respond;
  const client = createControlClient({
    exec: (cmd, args, options) => { calls.push([cmd, args, options]); return respond(cmd, args, options); },
    terminals: () => terminals,
    machineOf: address => address.includes('/') ? address.split('/')[0] : null,
  });
  return { client, parent, calls, respond: fn => { respond = fn; } };
}

const echo = (args, extra = {}) => ({
  code: 0, stdout: JSON.stringify({ id: args[5], status: 'running', ...extra }),
});

test('SDK children keep valid room, seat and avatar metadata', () => {
  const parent = parentOf([
    sdkSeat(1, 0, 'chair'), sdkSeat(2, 1, 'river'),
    sdkSeat(3, 2, 'copilot'), sdkSeat(4, -1, 'soil'), sdkSeat(5, 1.5, 'soil'),
    sdkSeat(6, 0, 'rain', 'room/1'), sdkSeat(7, 0, 'rain', ''),
    { ...sdkSeat(8, 0, 'chair'), avatar: undefined },
    { ...base, n: 9, backend: 'sdk', id: 'plain-9' },
  ]);
  const children = piChildren(parent, new Map([[parent.address, parent]]));
  assert.deepEqual(children.map(child => [child.n, child.room, child.seat, child.avatar]), [
    [1, 'room-1', 0, 'chair'], [2, 'room-1', 1, 'river'],
    ...[3, 4, 5, 6, 7, 8, 9].map(n => [n, undefined, undefined, undefined]),
  ]);
  for (const child of children.slice(2))
    assert.ok(!('room' in child) && !('seat' in child) && !('avatar' in child), `n=${child.n}`);

  const native = { ...base, n: 10, terminal: 't2', room: 'room-1', seat: 1, avatar: 'rain' };
  const nativeParent = parentOf([native]);
  const terminal = { address: 'mac/t2', parent: nativeParent.address, state: 'live' };
  const [child] = piChildren(nativeParent, new Map([[nativeParent.address, nativeParent], [terminal.address, terminal]]));
  assert.equal(child.terminal, 'mac/t2');
  assert.ok(!('room' in child) && !('seat' in child) && !('avatar' in child));
});

test('controlRoom sends all four actions with validated JSON as the fifth argument', async () => {
  const f = fixture();
  const room = { id: 'room-1', topic: '洪峰预报', state: 'running', active: 1, roles: [], messages: [], more: false };
  f.respond((_, args) => echo(args, args[3] === 'room' ? { room } : { ok: true }));

  assert.deepEqual(await f.client.controlRoom(task, 'room', { after: 3 }), { id: 'seat-1', status: 'running', room });
  assert.equal(f.calls.at(-1)[0], 'sh');
  assert.equal(f.calls.at(-1)[1][0], '-c');
  assert.match(f.calls.at(-1)[1][1], /exec node "\$script" "\$@"/);
  assert.deepEqual(f.calls.at(-1)[1].slice(2, 7), ['gitui', 'room', 'abc123', 'seat-1', 't1']);
  assert.equal(f.calls.at(-1)[1].at(-1), '{"after":3}');
  assert.deepEqual(f.calls.at(-1)[2], { on: 'mac', timeout: 5000 });

  const cases = [
    ['role', { seat: 1, patch: {
      name: '河道', role: '汇流专家', avatar: 'river', model: '',
      thinkingLevel: '', systemPrompt: '只看公开记录', instructions: '先核对降雨',
    } }],
    ['say', { text: '请核对 "$HOME $(echo x) `id`" \n第二行', to: 2, replyTo: 4, kind: 'challenge' }],
    ['moderate', { command: 'pause' }],
  ];
  for (const [action, payload] of cases) {
    const before = f.calls.length;
    assert.deepEqual(await f.client.controlRoom(task, action, payload), { id: 'seat-1', status: 'running', ok: true });
    const [cmd, args, options] = f.calls[before];
    assert.equal(cmd, 'sh');
    assert.deepEqual(args.slice(-5), [action, 'abc123', 'seat-1', 't1', JSON.stringify(payload)]);
    assert.deepEqual(options, { on: 'mac', timeout: 5000 });
  }

  const before = f.calls.length;
  await f.client.controlRoom(task, 'room');
  assert.equal(f.calls[before][1].at(-1), '{}');

  const statusBefore = f.calls.length;
  await f.client.controlTask(task, 'status');
  assert.deepEqual(f.calls[statusBefore][1].slice(-4), ['status', 'abc123', 'seat-1', 't1']);
});

test('controlRoom rejects malformed payloads, stale identities and finished write targets', async () => {
  const f = fixture();
  f.respond((_, args) => echo(args));
  const invalid = [
    ['nope', {}, /Unknown discussion action/],
    ['status', {}, /Unknown discussion action/],
    ['room', null, /room must be a JSON object/],
    ['room', [], /room must be a JSON object/],
    ['room', { after: -1 }, /room\.after/],
    ['room', { after: 1.5 }, /room\.after/],
    ['room', { after: '1' }, /room\.after/],
    ['room', { extra: 1 }, /Unknown room field/],
    ['role', { seat: -1, patch: {} }, /role\.seat/],
    ['role', { seat: 1 }, /role\.patch must be a JSON object/],
    ['role', { seat: 1, patch: [] }, /role\.patch must be a JSON object/],
    ['role', { seat: 1, patch: { unknown: 'x' } }, /Unknown role\.patch field/],
    ['role', { seat: 1, patch: { name: 2 } }, /role\.patch\.name must be a string/],
    ['role', { seat: 1, patch: { avatar: 'copilot' } }, /Unknown avatar/],
    ['say', {}, /say\.text/],
    ['say', { text: '   ' }, /say\.text/],
    ['say', { text: 'x', to: -1 }, /say\.to/],
    ['say', { text: 'x', replyTo: 0 }, /say\.replyTo/],
    ['say', { text: 'x', kind: 'summary' }, /Unknown say kind/],
    ['say', { text: 'x', extra: true }, /Unknown say field/],
    ['moderate', {}, /moderate\.command/],
    ['moderate', { command: 'stop' }, /moderate\.command/],
    ['moderate', { command: 'pause', extra: 1 }, /Unknown moderate field/],
  ];
  for (const [action, payload, pattern] of invalid)
    await assert.rejects(f.client.controlRoom(task, action, payload), pattern, `${action} ${JSON.stringify(payload)}`);
  assert.deepEqual(f.calls, []);

  for (const stale of [
    { ...task, session: 'other' }, { ...task, id: 'missing' }, { ...task, owner: 'mac/t2' },
  ]) await assert.rejects(f.client.controlRoom(stale, 'room'), /no longer listed/);
  assert.deepEqual(f.calls, []);

  const broken = fixture();
  broken.respond((_, args) => echo(args));
  broken.parent.labels['gitui.children'] = '{';
  await assert.rejects(broken.client.controlRoom(task, 'room'), /no longer listed/);
  assert.deepEqual(broken.calls, []);

  const ended = fixture([{ ...sdkSeat(1, 1, 'rain'), status: 'completed' }]);
  ended.respond((_, args) => echo(args, { room: { id: 'room-1', messages: [] } }));
  await assert.rejects(ended.client.controlRoom(task, 'say', { text: '迟到的发言' }), /already ended/);
  assert.deepEqual(ended.calls, []);
  assert.deepEqual(await ended.client.controlRoom(task, 'room'), {
    id: 'seat-1', status: 'running', room: { id: 'room-1', messages: [] },
  });
  assert.equal(ended.calls.length, 1);
});

test('controlRoom returns the full reply and surfaces transport and protocol failures', async () => {
  const f = fixture();
  const full = {
    id: 'seat-1', status: 'running',
    room: { id: 'room-1', topic: 't', state: 'running', active: 2, roles: [], messages: [{ id: 1 }], more: true },
  };
  f.respond(() => ({ code: 0, stdout: JSON.stringify(full) }));
  assert.deepEqual(await f.client.controlRoom(task, 'room'), full);

  f.respond(() => ({ code: 1, stderr: '  control refused  ' }));
  await assert.rejects(f.client.controlRoom(task, 'moderate', { command: 'finish' }), /control refused/);

  f.respond(() => ({ code: 1, stderr: '' }));
  await assert.rejects(f.client.controlRoom(task, 'moderate', { command: 'finish' }), /unavailable/);

  f.respond(() => ({ code: 0, stdout: 'not json' }));
  await assert.rejects(f.client.controlRoom(task, 'room'), /Invalid reply/);

  f.respond(() => ({ code: 0, stdout: JSON.stringify({ id: 'other', status: 'running' }) }));
  await assert.rejects(f.client.controlRoom(task, 'room'), /Invalid reply/);

  f.respond(() => ({ code: 0, stdout: JSON.stringify({ id: 'seat-1' }) }));
  await assert.rejects(f.client.controlRoom(task, 'room'), /Invalid reply/);

  const rejected = { id: 'seat-1', status: 'running', error: '房间已结束' };
  f.respond(() => ({ code: 0, stdout: JSON.stringify(rejected) }));
  await assert.rejects(f.client.controlRoom(task, 'say', { text: '迟到的发言' }), error => {
    assert.equal(error.message, '房间已结束');
    assert.deepEqual(error.reply, rejected);
    return true;
  });
});

test('draftSwarm validates the current master session and transports only a draft request', async () => {
  const f = fixture([]);
  f.parent.labels['gitui.children'] = JSON.stringify({ session: 'abc123', children: [], draft: true });
  f.respond((_, args) => echo(args, { status: 'idle', ok: true }));
  const text = '编组 "$HOME $(echo x) `id`"\n第二行';
  await f.client.draftSwarm('mac/t1', 'abc123', text);
  assert.equal(f.calls.length, 1);
  const [cmd, args, options] = f.calls[0];
  assert.equal(cmd, 'sh');
  assert.deepEqual(args.slice(-5), ['draft', 'abc123', 'master', 't1', JSON.stringify({ text })]);
  assert.deepEqual(options, { on: 'mac', timeout: 5000 });

  for (const snapshot of [
    { session: 'next', children: [], draft: true },
    { session: 'abc123', children: [], draft: false },
    { session: 'abc123', children: [] },
  ]) {
    f.parent.labels['gitui.children'] = JSON.stringify(snapshot);
    await assert.rejects(f.client.draftSwarm('mac/t1', 'abc123', text), /会话已切换/);
  }
  f.parent.labels['gitui.children'] = '{';
  await assert.rejects(f.client.draftSwarm('mac/t1', 'abc123', text), /会话已切换/);
  f.parent.labels['gitui.children'] = JSON.stringify({ session: 'abc123', children: [], draft: true });
  f.parent.state = 'closed';
  await assert.rejects(f.client.draftSwarm('mac/t1', 'abc123', text), /会话已切换/);
  f.parent.state = 'live';
  await assert.rejects(f.client.draftSwarm('mac/t2', 'abc123', text), /会话已切换/);
  assert.equal(f.calls.length, 1);

  f.respond(() => ({ code: 1, stderr: 'socket expired' }));
  await assert.rejects(f.client.draftSwarm('mac/t1', 'abc123', text), /socket expired/);
  f.respond(() => ({ code: 0, stdout: JSON.stringify({ id: 'master', status: 'idle', error: '已有草稿' }) }));
  await assert.rejects(f.client.draftSwarm('mac/t1', 'abc123', text), /已有草稿/);
  f.respond(() => ({ code: 0, stdout: JSON.stringify({ id: 'master', status: 'idle' }) }));
  await assert.rejects(f.client.draftSwarm('mac/t1', 'abc123', text), /未确认/);
});

test('a real Node process receives JSON payloads without shell expansion', async t => {
  const home = mkdtempSync(join(tmpdir(), 'gitui-discussion-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const agent = join(home, '.pi/agent');
  const root = join(home, 'local checkout', 'pi-subagents-lite');
  mkdirSync(agent, { recursive: true });
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({ packages: [root] }));
  const folder = join(root, 'src/sdk');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'sdk-control.mjs'), [
    'const [action, session, id, parent, json] = process.argv.slice(2);',
    'const payload = json === undefined ? null : JSON.parse(json);',
    'console.log(JSON.stringify({ id, status: "running", ok: true, echo: { action, session, id, parent, payload } }));',
  ].join('\n'));

  const parent = parentOf([sdkSeat(1, 1, 'rain')]);
  const terminals = [parent];
  const replies = [];
  const exec = (cmd, args) => {
    assert.equal(cmd, 'sh');
    const result = spawnSync('sh', args, { env: { ...process.env, HOME: home, PI_CODING_AGENT_DIR: agent }, encoding: 'utf8' });
    replies.push(JSON.parse(result.stdout));
    return { code: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  configureControlClient({ exec, terminals: () => terminals, machineOf: () => null });

  const text = '请核对 "$HOME $(echo injected) `id`"\n第二行';
  const payload = { text, to: 2, replyTo: 4, kind: 'challenge' };
  const reply = await controlRoom(task, 'say', payload);
  assert.equal(reply.ok, true);
  assert.deepEqual(reply.echo, { action: 'say', session: 'abc123', id: 'seat-1', parent: 't1', payload });
  assert.equal(reply.echo.payload.text, text);

  const status = await controlTask(task, 'status');
  assert.equal(status.echo.action, 'status');
  assert.equal(status.echo.payload, null);

  parent.labels['gitui.children'] = JSON.stringify({ session: 'abc123', children: [], draft: true });
  await draftSwarm('mac/t1', 'abc123', text);
  assert.deepEqual(replies.at(-1).echo, { action: 'draft', session: 'abc123', id: 'master', parent: 't1', payload: { text } });
});
