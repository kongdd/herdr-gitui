import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { beforeEach, test } from 'node:test';
import herdrTask from '../../pi/herdr-task.ts';

const tick = () => new Promise(resolve => setImmediate(resolve));

beforeEach(t => {
  const env = process.env;
  process.env = { ...env };
  delete process.env.PI_CLIPBOARD_OSC52;
  t.after(() => { process.env = env; });
});

function agent(id, exec) {
  const handlers = {};
  const previous = process.env.HC_TERMINAL_ID;
  process.env.HC_TERMINAL_ID = id;
  try {
    herdrTask({ on: (event, fn) => { handlers[event] = fn; }, exec });
  } finally {
    if (previous === undefined) delete process.env.HC_TERMINAL_ID;
    else process.env.HC_TERMINAL_ID = previous;
  }
  return handlers;
}

test('Only Herdr TUI sessions enable OSC 52 and respect an explicit opt-out', async () => {
  assert.equal(agent('').session_start, undefined);
  const handlers = agent('t1', () => ({ code: 0 }));
  const ctx = { mode: 'tui', sessionManager: { getBranch: () => [], getSessionName: () => '' } };
  await handlers.session_start({}, { ...ctx, mode: 'print' });
  assert.equal(process.env.PI_CLIPBOARD_OSC52, undefined);
  await handlers.session_start({}, ctx);
  assert.equal(process.env.PI_CLIPBOARD_OSC52, '1');
  process.env.PI_CLIPBOARD_OSC52 = '0';
  await handlers.session_start({ reason: 'reload' }, ctx);
  assert.equal(process.env.PI_CLIPBOARD_OSC52, '0');
});

test('SSH helpers without hc in PATH reuse the per-user executable', async () => {
  const calls = [];
  const handlers = agent('t6x', cmd => {
    calls.push(cmd);
    return cmd === 'hc' ? { code: 1, stderr: 'spawn hc ENOENT' } : { code: 0 };
  });
  for (const text of ['first', 'second']) {
    handlers.input({ text, source: 'interactive' }, { mode: 'tui' });
    await tick();
  }
  const local = `${homedir()}/.local/bin/hc`;
  assert.deepEqual(calls, ['hc', local, local]);
});

test('Slow Herdr writes neither block input nor other terminals, and pending updates coalesce', async () => {
  const slow = Promise.withResolvers();
  const writes = [];
  const exec = (_, [, id, label]) => {
    writes.push([id, label]);
    return writes.length === 1 ? slow.promise : { code: 0 };
  };
  const a = agent('t1', exec), b = agent('t2', exec);
  const send = (target, text) => target.input({ source: 'interactive', text }, { mode: 'tui' });
  assert.equal(send(a, 'first'), undefined);
  await tick();
  assert.equal(send(a, 'middle'), undefined);
  send(a, 'latest');
  send(b, 'other');
  await tick();
  assert.deepEqual(writes, [['t1', 'gitui.task=first'], ['t2', 'gitui.task=other']]);
  slow.resolve({ code: 0 });
  await tick();
  assert.deepEqual(writes.slice(2), [['t1', 'gitui.task=latest']]);
});

test('Pi publishes the latest user text on send, reload and branch switch, clearing on exit', async () => {
  const labels = [];
  const handlers = agent('t7', (cmd, args) => {
    assert.deepEqual([cmd, ...args.slice(0, 2)], ['hc', 'label', 't7']);
    labels.push(args[2]);
    return { code: 0 };
  });
  let name, branch = [];
  const ctx = { mode: 'tui', sessionManager: { getSessionName: () => name, getBranch: () => branch } };
  const user = content => ({ role: 'user', content });
  await handlers.session_start({}, { ...ctx, mode: 'print' });
  assert.deepEqual(labels, []);
  await handlers.session_start({}, ctx);
  const send = (text, streamingBehavior) => handlers.input({ text, source: 'interactive', streamingBehavior }, ctx);
  assert.equal(send('界面调整\n第二行'), undefined);
  await tick();
  send('steering', 'steer');
  await tick();
  send('follow-up', 'followUp');
  send('');
  handlers.input({ text: 'injected', source: 'extension' }, ctx);
  name = 'Sidebar';
  const entry = content => ({ type: 'message', message: user(content) });
  branch = [entry('first')];
  await handlers.session_info_changed({}, ctx);
  await tick();
  assert.deepEqual(labels.slice(1), ['gitui.task=界面调整', 'gitui.task=steering', 'gitui.task=follow-up']);
  await handlers.message_start?.({ message: user('steering') }, ctx);
  branch.push(entry('latest\nsecond line'), entry([{ type: 'image' }]), { type: 'compaction' });
  await handlers.session_start({ reason: 'reload' }, ctx);
  branch = [entry('old'), entry('🟢'.repeat(60))];
  await handlers.session_tree({}, ctx);
  branch = [];
  await handlers.session_tree({}, ctx);
  await handlers.session_shutdown({}, ctx);
  assert.deepEqual(labels, ['', '界面调整', 'steering', 'follow-up', 'latest', '🟢'.repeat(48), 'Sidebar', '']
    .map(s => `gitui.task=${s}`));
});
