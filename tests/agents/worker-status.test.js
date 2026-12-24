import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

function element(initial = {}) {
  const node = { kids: [], calls: {}, ...initial };
  const proxy = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "child") target.kids.push(args[0]);
      else if (key === "children") target.kids.push(...args[0]);
      else if (key === "when") { if (args[0]) args[1](proxy); }
      else target.calls[key] = args;
      return proxy;
    };
  }});
  return proxy;
}
globalThis.testElement = element;
globalThis.testSvg = path => element({ path });
const mocks = {
  "gpui-kit": `export const div = globalThis.testElement, svg = globalThis.testSvg; export const Background = {}, PathBuilder = {};`,
  "gpui-base": `export const h_flex = globalThis.testElement, v_flex = globalThis.testElement, Button = {}, ScrollHandle = {};`,
  herdr: `export const agents = () => globalThis.testAgents ?? [], terminals = () => [], spaces = () => [], panes = () => [], focused = () => null, run = () => {}, settings = () => {}, hc = () => {}, notify = () => {}, shared = () => {}, setAgentOrder = () => {}, window = {}, layoutOptions = () => {}, openOverlay = spec => { globalThis.lastTaskOverlay = spec; };`,
  "../agents/address.js": `export const addressMenu = () => () => {}, openHelper = () => {}, sidebarTasks = x => x, completedTasks = tasks => ({ tasks, count: 0 }), toggleCompleted = () => {}, syncHelperViews = () => {}, archivedTasks = () => [], archiveCandidates = () => [], archiveSelected = () => {}, restoreMember = () => {}, visibleArchiveTasks = () => [];`,
  "../discussion/discussion.js": `export const openDiscussion = () => {};`,
  "./machines.js": `export const hiddenMachines = () => [], hiddenSpaces = () => [], machineOf = () => {};`,
};
registerHooks({ resolve(name, context, next) {
  return Object.hasOwn(mocks, name) ? { url: `data:text/javascript,${encodeURIComponent(mocks[name])}`, shortCircuit: true } : next(name, context);
}});
const { workerStatus, workerStatusIcon } = await import("../../mods/gitui/shared/worker-status.js");
const { AgentList } = await import("../../mods/gitui/sheet-side/agents.js");
const { labelSeats, seat } = await import("../../mods/gitui/legion/command/seats.js");
const { chart } = await import("../../mods/gitui/legion/command/graph.js");
const t = { working: "green", done: "blue", dim: "gray", blocked: "red", background: "white", foreground: "black", input: "gray", muted: "gray" };
const descendants = node => typeof node === "object" && node?.kids ? [node, ...node.kids.flatMap(descendants)] : [];
const actions = {
  status: task => workerStatus(task.status, { sdk: Boolean(task.owner) }),
  openMember: () => {},
  menuMember: () => () => {},
};

test("SDK and native states remain distinct, including exceptional states", () => {
  for (const [status, sdk, label] of [
    ["running", true, "执行中"], ["pending", true, "排队中"], ["completed", true, "已完成"],
    ["idle", false, "待命"], ["working", false, "执行中"], ["done", false, "已完成"],
    ["failed", true, "失败"], ["blocked", false, "受阻"], ["paused", false, "已暂停"],
    ["aborted", true, "已取消"], ["mystery", true, "未知状态：mystery"],
  ]) {
    const state = workerStatus(status, { sdk });
    assert.equal(state.label, label);
    if (status !== "running" && status !== "working") assert.deepEqual(workerStatus(status, { sdk, dead: true }), state);
  }
  assert.equal(workerStatus("running", { sdk: true, dead: true }).label, "长时间无活动");
  const icons = ["running", "idle", "done"].map(s => workerStatusIcon(t, workerStatus(s)));
  assert.deepEqual(icons.map(x => x.kids[0].path), ["mods/workspace-chrome/spinner.svg", "mods/workspace-chrome/clock.svg", "mods/workspace-chrome/check.svg"]);
  assert.deepEqual(icons.map(x => x.kids[0].calls.text_color[0]), ["green", "gray", "blue"]);
  assert.deepEqual(icons[0].kids[0].calls.spin, [900]);
});

test("named leaders are distinguished from same-named workers in both views", () => {
  const list = Object.create(AgentList.prototype);
  list.agentRow = () => element();
  for (const [agent, room, leader] of [["leader", undefined, true], ["worker", undefined, false], ["leader", "room", false]]) {
    const task = { owner: "t1", session: "s", id: "a", n: 1, agent, member: "张三", room, status: "running", task: "任务" };
    const row = list.subRow(t, { address: "t1", space: "s" }, { status: "working", lines: [], progress: task }, null, false);
    const nodes = descendants(row);
    const badge = nodes.find(n => n.kids.includes("组长"));
    assert.equal(Boolean(badge), leader);
    const name = nodes.find(n => n.kids.includes("#1 张三"));
    assert.deepEqual(name.calls.flex_1, []);
    assert.deepEqual(name.calls.min_w, [0]);
    assert.deepEqual(name.calls.truncate, []);
    assert.equal(nodes.some(n => n.calls.tooltip?.[0]?.includes("#1 张三 · 组长")), leader);
    if (leader) {
      assert.deepEqual(badge.calls.flex_none, []);
      assert.deepEqual(badge.calls.bg, ["#934419"]);
      assert.deepEqual(badge.calls.text_color, ["#FFFFFF"]);
    }
    assert.ok(nodes.some(n => n.calls.tooltip?.[0] === "执行中" && n.kids[0]?.path?.endsWith("spinner.svg")));
    assert.ok(row.calls.on_mouse_down);
    globalThis.lastTaskOverlay = null;
    row.calls.on_click[0]();
    assert.equal(globalThis.lastTaskOverlay.props.sdkTask, task);
    const node = { task, key: "a", children: [] };
    const sibling = { task: { ...task, id: "b", n: 2, agent: "worker", room: undefined }, key: "b", children: [] };
    const parent = { task: { ...task, id: "p", n: 3, agent: "leader", room: undefined }, key: "p", children: [node, sibling] };
    for (const width of [256, 800]) {
      for (const teams of [[node, sibling], [parent]]) {
        const boxes = chart("t1", teams, width, new Set()).boxes;
        for (const [key, expectedLeader] of [["a", leader], ["b", false]]) {
          const box = boxes.find(b => b.key === key);
          assert.ok(box);
          if (expectedLeader) assert.equal(box.compact, false);
          const card = seat(t, box, false, () => {}, actions);
          const cardNodes = descendants(card);
          assert.equal(cardNodes.some(n => n.kids.includes("LEADER")), expectedLeader);
          assert.ok(cardNodes.some(n => n.calls.tooltip?.[0] === "执行中"));
          assert.ok(card.calls.on_click);
        }
      }
    }
  }
});

test("sidebar rows and full/compact seats render real state icons and retain interactions", () => {
  const list = Object.create(AgentList.prototype);
  list.agentRow = () => element();
  for (const status of ["running", "pending", "completed", "failed"]) {
    const task = { owner: "t1", session: "s", id: "a", n: 1, agent: "worker", status, task: "任务" };
    const label = workerStatus(status, { sdk: true }).label;
    const row = list.subRow(t, { address: "t1", space: "s" }, { status, lines: [], progress: task }, null, false);
    assert.ok(descendants(row).some(n => n.calls.tooltip?.[0] === label));
    assert.ok(row.calls.on_click);
    if (status === "pending") assert.ok(descendants(row).some(n => n.kids.includes("Queued")));
    for (const compact of [false, true]) {
      const box = { task, key: "a", x: 0, y: 0, w: 90, h: 58, children: [], compact };
      const card = seat(t, box, false, () => {}, actions);
      assert.ok(descendants(card).some(n => n.calls.tooltip?.[0] === label));
      assert.ok(card.calls.on_click);
      const indicator = descendants(card).find(n => n.calls.tooltip?.[0] === label);
      assert.deepEqual(indicator.calls.right, [4]);
      assert.deepEqual(indicator.calls.top, [3]);
    }
  }
});

test("seat delegates status and member interactions only for addressable tasks", () => {
  for (const address of [{ owner: "owner" }, { terminal: "terminal" }, {}]) {
    const task = { ...address, n: 4, agent: "worker", task: "任务" };
    const box = { task, key: "x", x: 0, y: 0, w: 80, h: 44, children: [], compact: true };
    const calls = [];
    const menu = () => calls.push("menu invoked");
    const fake = {
      status: value => { calls.push(["status", value]); return workerStatus("failed", { sdk: true }); },
      openMember: value => calls.push(["open", value]),
      menuMember: value => { calls.push(["menu", value]); return menu; },
    };
    const card = seat(t, box, false, () => {}, fake);
    assert.ok(descendants(card).some(n => n.calls.tooltip?.[0] === "失败"));
    assert.deepEqual(calls[0], ["status", task]);
    if (task.owner || task.terminal) {
      assert.deepEqual(calls[1], ["menu", box]);
      assert.equal(card.calls.on_mouse_down[0], "right");
      assert.equal(card.calls.on_mouse_down[1], menu);
      card.calls.on_click[0]();
      assert.deepEqual(calls[2], ["open", box]);
    } else {
      assert.equal(card.calls.on_click, undefined);
      assert.equal(card.calls.on_mouse_down, undefined);
      assert.equal(calls.length, 1);
    }
  }
});

test("leader progress counts hidden completions and fold control stops propagation", () => {
  const task = { owner: "t", n: 1, agent: "leader", member: "组长甲", status: "running", task: "任务" };
  const box = { task, key: "leader", x: 0, y: 0, w: 180, h: 38, hiddenDone: 2,
    parent: { task: { n: 8, agent: "leader", member: "上级" } },
    children: [{ task: { status: "done" } }, { task: { status: "running" } }] };
  let toggled = 0, stopped = 0, notified = 0;
  const card = seat(t, box, true, () => toggled++, actions);
  assert.match(card.calls.tooltip[0], /组长 #8 上级 → 组长 组长甲/);
  const progress = descendants(card).find(n => n.calls.id?.[0] === "fold-leader");
  assert.ok(progress.kids.includes("✓ 3/4"));
  assert.match(progress.calls.tooltip[0], /展开本组/);
  progress.calls.on_click[0](null, { stop_propagation: () => stopped++, notify: () => notified++ });
  assert.deepEqual([toggled, stopped, notified], [1, 1, 1]);
  const hidden = seat(t, { ...box, children: [] }, false, () => toggled++, actions);
  const hiddenProgress = descendants(hidden).find(n => n.calls.id?.[0] === "fold-leader");
  assert.ok(hiddenProgress.kids.includes("✓ 2/2"));
  assert.equal(hiddenProgress.calls.on_click, undefined);
});

test("narrow compact seats disambiguate labels within each management group", () => {
  const parent = {};
  const boxes = [1, 2].map(n => ({ task: { n, agent: "worker", member: "相同姓名", status: "idle" },
    key: String(n), parent, x: 0, y: 0, w: 24, h: 44, children: [], compact: true }));
  labelSeats(boxes);
  assert.deepEqual(boxes.map(box => box.short), ["#1", "#2"]);
  for (const box of boxes) {
    const card = seat(t, box, false, () => {}, actions);
    assert.ok(descendants(card).some(n => n.kids.includes(box.short)));
    assert.match(card.calls.tooltip[0], /司令/);
  }
});
