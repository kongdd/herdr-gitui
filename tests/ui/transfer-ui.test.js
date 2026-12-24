import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { completedView } from '../../mods/gitui/agents/completed.js';
import { piChildren, taskTree } from '../../mods/gitui/agents/pi-children.js';
import { configureControlClient, createControlClient } from '../../mods/gitui/discussion/discussion-client.js';
import { startSdkControl } from '../../pi-subagents-lite/src/sdk/sdk-control.mjs';

function element() {
  const row = { children: [] };
  return new Proxy(row, {
    get(target, key, el) {
      if (key === 'row') return target;
      return value => {
        if (key === 'child') row.children.push(value);
        else if (key === 'children') row.children.push(...value);
        else row[key] = value ?? true;
        return el;
      };
    },
  });
}

let popup, terminals;
const calls = [], settings = new Map();
const host = {
  terminals: () => terminals, panes: () => [], theme: () => ({}), props: () => popup.props,
  openOverlay: options => { popup = options; }, closeOverlay: () => calls.push('close-overlay'),
  notify: message => calls.push(message), run: (...args) => calls.push(['run', ...args]),
  shared: key => settings.get(key), setShared: (key, value) => settings.set(key, value),
  showSdkTask: task => { popup = { props: { sdkTask: task } }; }, element,
};
globalThis.transferTest = host;
const mocks = {
  'gpui-kit': 'export class View {} export const div = globalThis.transferTest.element, svg = div;',
  'gpui-base': 'export const h_flex = globalThis.transferTest.element, v_flex = h_flex;',
  herdr: `export const { terminals, panes, theme, props, openOverlay, closeOverlay, notify, run, shared, setShared } = globalThis.transferTest;
    export const focused = () => null, layout = () => ({}), checking = () => false, nextCommand = () => undefined;`,
  './views/tabs.js': 'export default class {} export const openApp = () => {};',
  './views/changes.js': 'export default class {};',
  './legion/index.js': 'export default class {};',
  './discussion/discussion.js': 'export default class {};',
  './views/menu.js': 'export default class {};',
  './tasks/sdk-task.js': 'export class SdkTask {}',
  './tasks/task-ui.js': 'export const showSdkTask = globalThis.transferTest.showSdkTask;',
  '../tasks/task-ui.js': 'export const showSdkTask = globalThis.transferTest.showSdkTask;',
  './audio/friday.js': 'export const friday = {};',
  './sheet-side/main.js': 'export default class {};',
};
registerHooks({ resolve(name, context, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, context);
  return { url: 'data:text/javascript,' + encodeURIComponent(mocks[name]), shortCircuit: true };
} });
const { openAddressMenu } = await import('../../mods/gitui/agents/address.js');
const { default: GitUI } = await import('../../mods/gitui/main.js');

const sdk = (n, id, extra) => ({ n, id, agent: 'worker', backend: 'sdk', status: 'running', task: 'work', ...extra });
const worker = (extra = {}) => sdk(2, 'worker-real', { transferable: true, ...extra });
const leader = (n, id, extra) => sdk(n, id, { agent: 'leader', acceptsTransfers: true, ...extra });
const leaderA = leader(20, 'leader-a', { member: '水文组' });
const leaderB = leader(21, 'leader-b');
const labelKey = 'gitui.children';
const publish = (owner, children, session = 'same-session') => {
  owner.labels[labelKey] = JSON.stringify({ session, children });
};
const ownerOf = (children, address = 'mac/t1', session) => {
  const owner = { address, state: 'live', labels: {} };
  publish(owner, children, session);
  return owner;
};
const taskRows = owner => piChildren(owner, new Map([[owner.address, owner]]));
const reply = (id, body) => ({ code: 0, stdout: JSON.stringify({ id, status: 'running', ...body }) });
const walk = el => el?.row ? [el.row, ...el.row.children.flatMap(walk)] : [];

function fixture(children = [worker(), leaderA, leaderB]) {
  const owner = ownerOf(children);
  terminals = [owner];
  settings.clear();
  calls.length = 0;
  const requests = [];
  let respond = args => reply(args[5], { ok: true });
  const deps = {
    terminals: () => terminals,
    machineOf: address => address.split('/')[0],
    exec(cmd, args, options) { requests.push({ cmd, args, options }); return respond(args); },
  };
  const client = configureControlClient(deps);
  const menu = id => {
    const task = taskRows(owner).find(row => row.id === id);
    openAddressMenu(owner.address, task);
    return new Map(walk(new GitUI().render()).map(row => [row.id, row]));
  };
  const click = async row => {
    assert.equal(typeof row?.on_click, 'function');
    const pending = [];
    row.on_click(null, { spawn(fn, options) {
      assert.deepEqual(options, { owner: null });
      pending.push(fn());
    } });
    await Promise.all(pending);
  };
  return { owner, client, requests, menu, click, respond: fn => { respond = fn; } };
}

function assertTransfer(request, session, id, payload) {
  assert.equal(request.cmd, 'sh');
  assert.deepEqual(request.args.slice(-5), ['transfer', session, id, 't1', JSON.stringify(payload)]);
  assert.deepEqual(request.options, { on: 'mac', timeout: 5000 });
}

test('member popup transfers, reassigns, and recalls by actual task ID without input or focus changes', async () => {
  const f = fixture();
  terminals.push(ownerOf([leader(22, 'foreign')], 'other/t1'));
  let menu = f.menu('worker-real');
  assert.ok(menu.get('task-details') && menu.get('close-subagents') && menu.get('close-dead-subagents'));
  assert.equal(menu.get('transfer-to-leader-a').tooltip, '组长 #20 · 水文组');
  assert.ok(!menu.has('transfer-recall') && !menu.has('transfer-to-foreign'));
  assert.equal(popup.width, 278);
  assert.equal(popup.height, 196);

  for (const [current, next, button] of [
    [null, leaderA, 'transfer-to-leader-a'],
    [leaderA.id, leaderB, 'transfer-to-leader-b'],
    [leaderB.id, null, 'transfer-recall'],
  ]) {
    const before = f.owner.labels[labelKey];
    f.respond(args => reply(args[5], { ok: true, target: 2, leader: next?.n ?? null }));
    await f.click(menu.get(button));
    assertTransfer(f.requests.at(-1), 'same-session', 'worker-real', { leaderId: next?.id ?? null, expectedParentId: current });
    assert.equal(calls.at(-1).level, 'info');
    assert.equal(f.owner.labels[labelKey], before);
    assert.equal(settings.size, 0);
    publish(f.owner, [worker(next ? { parentId: next.id, transferred: true } : {}), leaderA, leaderB]);
    const tree = taskTree(taskRows(f.owner));
    const row = next ? tree.find(task => task.id === next.id).reports[0] : tree.find(task => task.id === 'worker-real');
    assert.equal(row.id, 'worker-real');
    assert.equal(row.n, 2);
    menu = f.menu('worker-real');
    if (next) assert.ok(!menu.has('transfer-to-' + next.id));
  }
  assert.equal(f.requests.length, 3);
  assert.equal(calls.filter(call => call === 'close-overlay').length, 3);
  assert.ok(!calls.some(Array.isArray));
});

test('popup requires explicit capabilities on both sides and bounds long menus without losing actions', () => {
  const f = fixture([
    worker(), leaderA,
    leader(3, 'outdated', { acceptsTransfers: undefined }),
    leader(4, 'pending', { status: 'pending' }),
    leader(5, 'room', { room: 'topic', seat: 0, avatar: 'chair' }),
    sdk(6, 'fake-leader', { acceptsTransfers: true }),
    leader(7, 'invalid-flag', { acceptsTransfers: 'true' }),
    sdk(8, 'static', { parentId: leaderA.id }),
    sdk(9, 'old-worker'), worker({ n: 10, id: 'pending-worker', status: 'pending' }),
    worker({ n: 11, id: 'room-worker', room: 'topic', seat: 1, avatar: 'soil' }),
    worker({ n: 12, id: 'finished', status: 'completed' }),
    worker({ n: 13, id: 'leader-source', agent: 'leader' }),
    worker({ n: 14, id: 'scout-source', agent: 'scout' }),
    { n: 15, id: 'native', agent: 'worker', task: 'native', status: 'running', transferable: true },
    ...Array.from({ length: 12 }, (_, i) => leader(30 + i, `more-${i}`)),
  ]);
  for (const id of ['static', 'old-worker', 'pending-worker', 'room-worker', 'finished', 'leader-source'])
    assert.ok(!f.menu(id).has('transfer-title'), id);
  assert.ok(f.menu('finished').has('archive-member'));
  assert.ok(f.menu('scout-source').has('transfer-title'));
  assert.equal(taskRows(f.owner).find(row => row.n === 15).transferable, undefined);
  const menu = f.menu('worker-real');
  assert.ok(menu.has('close-subagents') && menu.has('close-dead-subagents'));
  const list = menu.get('transfer-leaders');
  assert.equal(list.overflow_y_scroll, true);
  assert.equal(popup.height, 289);
  assert.deepEqual(list.children.map(el => el.row.id), ['transfer-to-leader-a',
    ...Array.from({ length: 12 }, (_, i) => `transfer-to-more-${i}`)]);
});

test('an old transfer click is rejected after reparenting, leader departure or a session switch', async () => {
  const f = fixture();
  for (const [next, session] of [
    [[worker({ parentId: leaderB.id, transferred: true }), leaderA, leaderB], 'same-session'],
    [[worker(), { ...leaderA, status: 'completed' }, leaderB], 'same-session'],
    [[worker(), { ...leaderA, acceptsTransfers: false }, leaderB], 'same-session'],
    [[worker(), leaderA, leaderB], 'reloaded-session'],
  ]) {
    publish(f.owner, [worker(), leaderA, leaderB]);
    const choice = f.menu('worker-real').get('transfer-to-leader-a');
    publish(f.owner, next, session);
    await f.click(choice);
    assert.equal(calls.at(-1).level, 'error');
  }
  publish(f.owner, [worker(), leaderA, leaderB]);
  const choice = f.menu('worker-real').get('transfer-to-leader-a');
  // The terminal cache can retain the SDK label after the owner is lost.
  f.owner.state = 'exited';
  await f.click(choice);
  assert.equal(calls.at(-1).level, 'error');
  assert.equal(f.requests.length, 0);
});

test('transport requires exact payload and response; server refusal and older services never report success', async () => {
  const f = fixture();
  const choice = f.menu('worker-real').get('transfer-to-leader-a');
  const task = taskRows(f.owner)[0];
  const payload = { leaderId: leaderA.id, expectedParentId: null };
  const before = f.owner.labels[labelKey];
  for (const invalid of [null, {}, { ...payload, extra: true }, { ...payload, leaderId: 20 },
    { ...payload, leaderId: task.id }, { ...payload, leaderId: null }, { ...payload, leaderId: 'foreign' },
    Object.create(payload), { ...payload, expectedParentId: 'leader-b' }])
    await assert.rejects(f.client.transferTask(task, invalid), Error);
  assert.equal(f.requests.length, 0);

  const failures = [
    [() => ({ code: 1, stderr: 'socket unavailable' }), /socket unavailable/],
    [args => reply(args[5], { error: '拒绝静态团队转交' }), /拒绝静态团队转交/],
    [args => reply(args[5]), /未确认/],
    [args => reply(args[5], { ok: true, target: 2 }), /未确认/],
    [args => reply(args[5], { ok: true, target: 2, leader: null }), /未确认/],
    [args => reply(args[5], { ok: true, target: 3, leader: 20 }), /未确认/],
    [args => reply(args[5], { ok: true, target: 2, leader: '20' }), /未确认/],
    [args => reply(args[5], { ok: false, target: 2, leader: 20 }), /未确认/],
    [() => reply('another-task', { ok: true, target: 2, leader: 20 }), /Invalid reply/],
  ];
  for (const [respond, message] of failures) {
    f.respond(respond);
    await f.click(choice);
    assert.equal(calls.at(-1).level, 'error');
    assert.match(calls.at(-1).body, message);
  }
  assert.equal(f.owner.labels[labelKey], before);
  assert.ok(!calls.some(call => call.level === 'info' || Array.isArray(call)));
});

test('manager cleanup follows actual static parent edges but does not cancel dynamically assigned jobs', async () => {
  const manager = leader(20, 'manager');
  const dynamic = worker({ parentId: manager.id, transferred: true });
  const staticParent = sdk(8, 'sub-leader', { parentId: manager.id });
  const staticChild = sdk(5, 'report', { parentId: staticParent.id });
  const staticLeaf = sdk(1, 'leaf', { parentId: staticChild.id });
  const children = [staticLeaf, dynamic, staticChild, staticParent, manager];
  const f = fixture(children);
  const action = f.menu(manager.id).get('close-subagents');
  const key = id => `mac/t1/same-session/${id}`;
  assert.deepEqual(popup.props.sdk, [key('leaf'), key('report'), key('sub-leader')]);

  publish(f.owner, [...children, sdk(9, 'new-report', { parentId: staticLeaf.id })]);
  await f.click(action);
  assert.equal(f.requests.length, 0); // New unselected report protects its entire branch.

  publish(f.owner, children);
  f.respond(args => {
    assert.deepEqual(args.slice(3, 7), ['cancel-snapshot', 'same-session', 'sub-leader', 't1']);
    assert.deepEqual(JSON.parse(args[7]), { ids: ['leaf', 'report', 'sub-leader'] });
    publish(f.owner, [staticLeaf, staticChild, staticParent].map(task => ({ ...task, status: 'aborted' })).concat(dynamic, manager));
    return reply(args[5], { ok: true });
  });
  await f.click(action);
  assert.equal(f.requests.length, 1);
  f.menu();
  assert.deepEqual(popup.props.sdk, [key('worker-real'), key('manager')]);
});

test('inactive cleanup visits leaves before ancestors even across an ended intermediary', async () => {
  const old = Date.now() - 901_000;
  const parent = leader(20, 'manager', { lastActivity: old });
  const middle = sdk(8, 'middle', { parentId: parent.id, status: 'completed' });
  const leaf = sdk(2, 'leaf', { parentId: middle.id, lastActivity: old });
  const f = fixture([leaf, middle, parent]);
  f.owner.address = 't1';
  const action = f.menu().get('close-dead-subagents');
  f.respond(args => {
    assert.equal(args[3], 'cancel-dead');
    if (args[5] === leaf.id) publish(f.owner, [{ ...leaf, status: 'aborted' }, middle, parent]);
    return reply(args[5]);
  });
  await f.click(action);
  assert.deepEqual(f.requests.map(({ args }) => args[5]), [leaf.id, parent.id]);
});

test('completed filtering keeps a newer manager of an active earlier worker', () => {
  const manager = leader(6, 'manager', { status: 'completed' });
  const owner = ownerOf([
    worker({ parentId: manager.id, transferred: true }), manager,
    ...Array.from({ length: 4 }, (_, i) => sdk(7 + i, `done-${i}`, { status: 'completed' })),
  ]);
  const current = completedView(taskRows(owner));
  const root = taskTree(current.tasks).find(row => row.id === manager.id);
  assert.equal(root.reports[0].id, 'worker-real');
  assert.equal(current.count, 1);
});

test('client and real CLI agree over an isolated SDK socket with no running Pi instance', async t => {
  const session = `transfer-test-${randomUUID()}`;
  const owner = ownerOf([worker(), leaderA], 't1', session);
  const home = await mkdtemp(join(tmpdir(), 'gitui-transfer-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const agent = join(home, 'agent');
  const core = fileURLToPath(new URL('../../pi-subagents-lite', import.meta.url));
  await mkdir(agent);
  await writeFile(join(agent, 'settings.json'), JSON.stringify({ packages: [core] }));
  const received = [];
  const server = await startSdkControl(session, 't1', request => {
    received.push(request);
    return { status: 'running', ok: true, target: 2, leader: 20 };
  });
  t.after(() => server.close());
  const client = createControlClient({ terminals: () => [owner], machineOf: () => null,
    exec: (cmd, args) => new Promise(resolve => {
      execFile(cmd, args, { env: { ...process.env, PI_CODING_AGENT_DIR: agent, HOME: home }, timeout: 5000 },
        (error, stdout, stderr) => resolve({ code: error ? 1 : 0, stdout, stderr }));
    }),
  });
  const payload = { leaderId: leaderA.id, expectedParentId: null };
  const task = taskRows(owner)[0];
  assert.deepEqual(await client.transferTask(task, payload), { id: task.id, status: 'running', ok: true, target: 2, leader: 20 });
  assert.deepEqual(received, [{ action: 'transfer', id: task.id, payload }]);
  await server.close();
  await assert.rejects(client.transferTask(task, payload), /未确认转交/);
});
