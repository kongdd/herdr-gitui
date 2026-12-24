import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const controls = new Map();
const nodes = [];
const imageCalls = [];
const painted = [];
let overlaySpec = null;
let closedOverlay = null;
let hostTerminals = [];
let hostAgents = [];
let hostSpaces = [{ id: "s", active: true }];
let popup = { props: {} };
const hostCalls = [], sharedValues = new Map(), storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
};

// Record every chained GPUI builder call, including event handlers, without a window.
globalThis.element = (initial = {}) => {
  const target = { children: [], styles: {}, ...initial };
  nodes.push(target);
  const proxy = new Proxy(target, {
    get(t, key) {
      if (key === "row") return t;
      if (key in t && key !== "children" && key !== "id") return t[key];
      return (...args) => {
        if (key === "when") { if (args[0]) args[1](proxy); return proxy; }
        if (key === "id") {
          t.id = args[0];
          controls.set(args[0], proxy);
          return proxy;
        }
        if (key === "child") { t.children.push(args[0]); return proxy; }
        if (key === "children") { for (const child of args[0] ?? []) t.children.push(child); return proxy; }
        if (key === "on_click") { t.on_click = args[0]; return proxy; }
        if (key === "on_mouse_down") { (t.mouse ??= {})[args[0]] = args[1]; return proxy; }
        if (key === "on_key_down") { t.on_key_down = args[0]; return proxy; }
        if (key === "text_color") { t.tinted = true; t.styles.text_color = args[0]; return proxy; }
        if (key === "tooltip") { t.tooltip = args[0]; return proxy; }
        if (key === "track_scroll") { t.scroll = args[0]; return proxy; }
        if (args.length === 1) t.styles[key] = args[0];
        return proxy;
      };
    },
  });
  return proxy;
};
globalThis.image = path => {
  const node = globalThis.element({ kind: "image", path });
  imageCalls.push(path);
  return node;
};
globalThis.svg = path => globalThis.element({ kind: "svg", path });

function makePath(width = 1) {
  const path = { width, segments: [] };
  const api = {
    move_to(x, y) { path.segments.push(["M", x, y]); return api; },
    line_to(x, y) { path.segments.push(["L", x, y]); return api; },
    curve_to(...args) { path.segments.push(["C", ...args]); return api; },
    cubic_bezier_to(...args) { return api; },
    arc_to(...args) { return api; },
    add_polygon(...args) { return api; },
    close() { path.closed = true; return api; },
    dash_array(values) { path.dash = values; return api; },
    build() { return path; },
  };
  return api;
}
globalThis.PathBuilderMock = { fill: () => makePath(), stroke: width => makePath(width) };
globalThis.window = {
  active: true,
  paint_path: (path, color) => {
    painted.push({ path, color });
    return globalThis.element();
  },
};

class TextState {
  constructor(options = {}) {
    this.initial = options.value ?? "";
    this.placeholder = options.placeholder ?? "";
    this.handlers = {};
    this.focused = false;
  }
  value() { return this.initial; }
  set_value(value) { this.initial = value; }
  set_auto_grow() {}
  on(event, handler) { this.handlers[event] = handler; return true; }
  focus() { this.focused = true; }
  blur() { this.focused = false; }
  release() { return true; }
}
globalThis.TextState = TextState;

globalThis.host = {
  openOverlay: spec => { overlaySpec = spec; return "overlay-1"; },
  closeOverlay: id => { closedOverlay = id; return null; },
  props: () => popup.props,
  theme: () => theme,
  checking: () => false,
  agents: () => hostAgents,
  terminals: () => hostTerminals,
  spaces: () => hostSpaces,
  panes: () => [],
  focused: () => null,
  nextCommand: () => new Promise(() => {}),
  exec: async () => ({ code: 0, stdout: "", stderr: "" }),
  run: (...args) => hostCalls.push(args),
  hc: async () => ({ code: 0, stdout: "", stderr: "" }),
  notify: () => {},
  appHome: () => "/tmp",
  terminalRows: () => null,
  layout: () => ({ hidden: false, children: [] }),
  setShared: (key, value) => sharedValues.set(key, value),
  shared: key => sharedValues.get(key),
  keys: () => [],
  window: () => globalThis.window,
  layoutOptions: () => ({}),
  settings: () => ({ zoom: 1, font_size: 12 }),
  watchFolder: () => ({ cancel() {}, then() {} }),
  readTextFile: async () => null,
  pickFolder: async () => null,
  writeTextFile: async () => {},
  machines: () => [],
  setAgentOrder: () => {},
};

const theme = {
  is_dark: false, background: "#ffffff", chrome: "#f4f4f5", popover: "#ffffff",
  foreground: "#111111", muted: "#666666", dim: "#999999", border: "#dddddd",
  hover: "#eeeeee", selected: "#e0e7ff", accent: "#3263ED", blocked: "#B42318",
  raised: "#e5e5e5", ansi2: "#087B57",
};

const mocks = {
  herdr: `export const { openOverlay, closeOverlay, props, theme, checking, nextCommand, agents, terminals,
    spaces, panes, focused, exec, run, hc, notify, appHome, terminalRows, layout, setShared, shared, keys,
    window, layoutOptions, settings, watchFolder, readTextFile, pickFolder, writeTextFile, machines, setAgentOrder } = globalThis.host;`,
  "gpui-kit": `export class View {} export const div = globalThis.element, svg = globalThis.svg,
    image = globalThis.image, PathBuilder = globalThis.PathBuilderMock,
    Background = { linear_gradient: () => ({}), solid: () => ({}) };`,
  "gpui-base": `export const h_flex = globalThis.element, v_flex = globalThis.element;
    export const InputState = { new: options => new globalThis.TextState(options) };
    export const TextareaState = { new: options => new globalThis.TextState(options) };
    export const Input = { new: state => globalThis.element({ kind: "input", state }) };
    export const Textarea = { new: state => globalThis.element({ kind: "textarea", state }) };
    export const ScrollHandle = { new: () => ({ scroll_to_item(index) { this.last = index; } }) };
    export const Button = { new: () => globalThis.element() };
    export const TextView = { markdown: (_id, text) => globalThis.element().child(text) };
    export const Scrollbar = { vertical: () => globalThis.element() };
    export const v_virtual_list = () => globalThis.element();`,
  "./discussion-client.js": `export const draftSwarm = (...args) => globalThis.draftControl(...args);
    export const controlRoom = (...args) => globalThis.roomControl(...args);
    export const controlMembers = (...args) => globalThis.membersControl(...args);
    export const controlTask = async () => { throw new Error("unused"); };
    export const transferTask = controlTask;
    export const configureControlClient = () => ({ controlRoom: (...args) => globalThis.roomControl(...args), controlTask: (...args) => globalThis.taskControl(...args) });`,
  "./sheet-side/main.js": `export default class { render() { return "side"; } }
    export const formatShortcut = () => "";`,
  "../sheet-side/main.js": `export default class { render() { return "side"; } }
    export const formatShortcut = () => "";`,
  "../discussion/discussion-client.js": `export const draftSwarm = (...args) => globalThis.draftControl(...args);
    export const controlRoom = (...args) => globalThis.roomControl(...args);
    export const controlMembers = (...args) => globalThis.membersControl(...args);
    export const controlTask = async () => { throw new Error("unused"); };
    export const transferTask = controlTask;
    export const configureControlClient = () => ({ controlRoom: (...args) => globalThis.roomControl(...args), controlTask: (...args) => globalThis.taskControl(...args) });`,
};
registerHooks({
  resolve(name, context, next) {
    if (!Object.hasOwn(mocks, name)) return next(name, context);
    return { url: "data:text/javascript," + encodeURIComponent(mocks[name]), shortCircuit: true };
  },
});

const model = await import("../../mods/gitui/discussion/discussion-model.js");
const { default: Discussion } = await import("../../mods/gitui/discussion/discussion.js");
const { default: GitUI } = await import("../../mods/gitui/main.js");
const { closeSubagents, sidebarTasks } = await import("../../mods/gitui/agents/address.js");
const { piChildren } = await import("../../mods/gitui/agents/pi-children.js");

function makeCx() {
  const tasks = [], intervals = [];
  const cx = {
    notify() {},
    stop_propagation() {},
    spawn(fn) { tasks.push(fn(cx)); return { is_done: () => false }; },
    timer: { every(ms, fn) { intervals.push(fn); return { cancel() {} }; }, after() { return { cancel() {} }; } },
    focus_handle: () => ({ focus() {} }),
  };
  const controller = {
    cx,
    async flush() { while (tasks.length) await Promise.all(tasks.splice(0)); },
    async tick() { for (const fn of intervals) fn(cx); await controller.flush(); },
  };
  return controller;
}

function draw(view, cx) {
  controls.clear();
  nodes.length = 0;
  imageCalls.length = 0;
  painted.length = 0;
  return view.render(cx ?? theme);
}

const roles = [
  { seat: 0, name: "主持人", role: "主持", avatar: "chair", model: "", thinkingLevel: "", systemPrompt: "", instructions: "" },
  { seat: 1, name: "李工", role: "水文学家", avatar: "rain", model: "", thinkingLevel: "", systemPrompt: "", instructions: "" },
  { seat: 2, name: "王工", role: "土壤学家", avatar: "soil", model: "", thinkingLevel: "", systemPrompt: "", instructions: "" },
];
const seatTask = { owner: "t1", session: "sess", id: "job-1", room: "room-1", seat: 1, avatar: "rain" };
const message = (id, extra = {}) => ({ id, round: 1, from: 1, kind: "speak", text: `发言 ${id}`, ...extra });
const snapshot = (extra = {}) => ({
  id: "room-1", topic: "流域洪水", state: "running", active: 1, roles, messages: [], more: false, ...extra,
});
const reply = (room, status = "running") => ({ id: "job-1", status, room });

test("model merges paginated messages and derives structure and debate links", () => {
  const messages = [
    { id: 1, round: 1, from: 0, kind: "speak", text: "开场" },
    { id: 2, round: 1, from: 2, kind: "challenge", replyTo: 1, text: "质疑" },
  ];
  assert.deepEqual(model.mergeMessages([messages[0]], [messages[0], messages[1]]).map(m => m.id), [1, 2]);
  assert.equal(model.lastId(messages), 2);
  assert.equal(model.nameOf(roles, -1), "我（用户）");
  assert.equal(model.avatarPath(model.avatarKey(roles[1])), "mods/gitui/assets/avatars/rain.svg");
  const layout = model.seatPositions(roles);
  assert.equal(layout.map.get(0).x, 500);
  assert.ok(layout.map.get(1).y > layout.map.get(0).y);
  assert.deepEqual(model.seatLinks(roles, messages, 2).map(link => link.kind), ["structure", "structure", "challenge"]);
  assert.equal(model.moderateAllowed("paused", "pause"), false);
  assert.equal(model.moderateAllowed("paused", "resume"), true);
});

test("discussion room loads pages, draws avatar seats, merges polling and locates quotes", async () => {
  const calls = [];
  const second = message(2, { from: 2, kind: "reply", replyTo: 1, text: "回应观测" });
  const third = message(3, { from: 0, kind: "summary", text: "总结" });
  globalThis.roomControl = async (task, action, payload) => {
    calls.push({ task, action, payload });
    if (action !== "room") throw new Error("unexpected action");
    if (payload.after === 0) return reply(snapshot({ messages: [message(1)], more: true }));
    if (payload.after === 1) return reply(snapshot({ messages: [second], more: false }));
    if (payload.after === 2) return reply(snapshot({ active: 0, messages: [second, third], more: false }));
    throw new Error("unexpected cursor");
  };
  const ctl = makeCx();
  const view = new Discussion({ discussion: seatTask, overlay: "ov" }, ctl.cx);
  await ctl.flush();
  assert.deepEqual(calls.map(call => call.payload.after), [0, 1]);
  assert.deepEqual(calls[0].task, seatTask);
  assert.equal(calls[0].action, "room");
  draw(view);
  assert.ok(controls.has("discussion-seat-0"));
  assert.ok(controls.has("discussion-seat-1"));
  assert.ok(controls.has("discussion-msg-2"));
  assert.ok(controls.has("discussion-quote-2"));
  assert.ok(imageCalls.includes("mods/gitui/assets/avatars/rain.svg"));
  assert.equal(nodes.find(node => node.kind === "image" && node.path.endsWith("/rain.svg")).tinted, undefined);
  assert.ok(painted.some(item => item.path.width === 1.5 && item.path.segments.length >= 2));
  controls.get("discussion-quote-2").on_click({}, ctl.cx);
  assert.equal(view.highlight, 1);
  assert.equal(view.feed.last, 0);
  view.error = "";
  await ctl.tick();
  assert.equal(calls.at(-1).payload.after, 2);
  draw(view);
  assert.deepEqual(view.messages.map(item => item.id), [1, 2, 3]);
  assert.equal(view.activeSeat, 0);
  assert.ok(controls.has("discussion-msg-3"));
});

test("targeted agree, challenge, quote and reply send validated room payloads", async () => {
  const calls = [];
  globalThis.roomControl = async (task, action, payload) => {
    calls.push({ task, action, payload });
    if (action === "room") return reply(snapshot({ messages: [message(1), message(2, { from: 2 })] }));
    if (action === "say") return { id: "job-1", status: "running", ok: true };
    throw new Error("unexpected action");
  };
  const ctl = makeCx();
  const view = new Discussion({ discussion: seatTask, overlay: "ov" }, ctl.cx);
  await ctl.flush();
  draw(view);
  controls.get("discussion-action-1-agree").on_click({}, ctl.cx);
  assert.deepEqual(view.reply, { replyTo: 1, kind: "agree", to: 1 });
  assert.equal(view.highlight, 1);
  view.input.set_value("同意，需补充上游数据");
  view.input.handlers.change?.({}, ctl.cx);
  draw(view);
  assert.ok(controls.has("discussion-target"));
  controls.get("discussion-send").on_click({}, ctl.cx);
  await ctl.flush();
  assert.deepEqual(calls.find(call => call.action === "say").payload,
    { text: "同意，需补充上游数据", to: 1, replyTo: 1, kind: "agree" });
  assert.equal(calls.find(call => call.action === "say").task.id, "job-1");
  assert.equal(view.input.value(), "");
  assert.equal(view.reply, null);

  draw(view);
  controls.get("discussion-action-2-challenge").on_click({}, ctl.cx);
  view.input.set_value("数据来源是什么？");
  view.input.handlers.submit({}, ctl.cx);
  await ctl.flush();
  assert.deepEqual(calls.filter(call => call.action === "say").at(-1).payload,
    { text: "数据来源是什么？", to: 2, replyTo: 2, kind: "challenge" });

  draw(view);
  controls.get("discussion-action-1-quote").on_click({}, ctl.cx);
  view.input.set_value("引用这段继续追问");
  view.input.handlers.submit({}, ctl.cx);
  await ctl.flush();
  assert.deepEqual(calls.filter(call => call.action === "say").at(-1).payload,
    { text: "引用这段继续追问", replyTo: 1, kind: "reply" });

  const before = calls.length;
  view.input.set_value("   ");
  draw(view);
  controls.get("discussion-send").on_click({}, ctl.cx);
  await ctl.flush();
  assert.equal(calls.length, before);
  assert.match(view.note, /请输入发言内容/);
});

test("right-click seat edits role fields and sends only whitelisted patches", async () => {
  const calls = [];
  let failRole = false;
  globalThis.roomControl = async (task, action, payload) => {
    calls.push({ task, action, payload });
    if (action === "room") return reply(snapshot({ messages: [] }));
    if (action === "role") {
      return failRole ? { id: "job-1", status: "running", error: "seat is locked" }
        : { id: "job-1", status: "running", ok: true };
    }
    throw new Error("unexpected action");
  };
  const ctl = makeCx();
  const view = new Discussion({ discussion: seatTask, overlay: "ov" }, ctl.cx);
  await ctl.flush();
  draw(view);
  controls.get("discussion-seat-1").mouse.right({}, ctl.cx);
  draw(view);
  assert.ok(controls.has("role-save"));
  assert.ok(controls.has("role-avatar-river"));
  view.editor.name.set_value("   ");
  controls.get("role-save").on_click({}, ctl.cx);
  await ctl.flush();
  assert.equal(calls.filter(call => call.action === "role").length, 0);
  assert.match(view.error, /姓名和角色不能为空/);

  view.editor.name.set_value(" 李工 ");
  view.editor.role.set_value(" 水文学专家 ");
  view.editor.model.set_value(" gpt-x ");
  view.editor.thinking.set_value(" high ");
  view.editor.system.set_value("只依据公开资料");
  view.editor.instructions.set_value("优先讨论上游来水");
  draw(view);
  controls.get("role-avatar-river").on_click({}, ctl.cx);
  draw(view);
  controls.get("role-save").on_click({}, ctl.cx);
  await ctl.flush();
  const sent = calls.filter(call => call.action === "role").at(-1);
  assert.deepEqual(sent.task, { ...seatTask, owner: "t1", session: "sess", id: "job-1" });
  assert.deepEqual(sent.payload, {
    seat: 1,
    patch: {
      name: "李工", role: "水文学专家", avatar: "river", model: "gpt-x", thinkingLevel: "high",
      systemPrompt: "只依据公开资料", instructions: "优先讨论上游来水",
    },
  });
  assert.equal(view.editor, null);

  draw(view);
  controls.get("discussion-seat-1").mouse.right({}, ctl.cx);
  failRole = true;
  draw(view);
  view.editor.name.set_value("李工");
  view.editor.role.set_value("水文学专家");
  controls.get("role-save").on_click({}, ctl.cx);
  await ctl.flush();
  assert.match(view.error, /seat is locked/);
  assert.ok(view.editor);
});

test("host controls expose only valid commands and finished rooms stay read-only", async () => {
  const calls = [];
  let state = "running";
  globalThis.roomControl = async (task, action, payload) => {
    calls.push({ action, payload });
    if (action === "room") return reply(snapshot({ state, messages: [] }), state);
    if (action === "moderate") {
      state = payload.command === "pause" ? "paused" : payload.command === "resume" ? "running" : "completed";
      return { id: "job-1", status: state, ok: true };
    }
    throw new Error("unexpected action");
  };
  const ctl = makeCx();
  const view = new Discussion({ discussion: seatTask, overlay: "ov" }, ctl.cx);
  await ctl.flush();
  draw(view);
  assert.ok(controls.has("discussion-mod-pause"));
  assert.ok(controls.has("discussion-mod-finish"));
  assert.ok(!controls.has("discussion-mod-resume"));
  controls.get("discussion-mod-pause").on_click({}, ctl.cx);
  await ctl.flush();
  assert.deepEqual(calls.find(call => call.action === "moderate").payload, { command: "pause" });
  draw(view);
  assert.equal(view.state, "paused");
  assert.ok(controls.has("discussion-mod-resume"));
  assert.ok(!controls.has("discussion-mod-pause"));
  controls.get("discussion-mod-resume").on_click({}, ctl.cx);
  await ctl.flush();
  draw(view);
  controls.get("discussion-mod-finish").on_click({}, ctl.cx);
  await ctl.flush();
  draw(view);
  assert.equal(view.state, "completed");
  assert.ok(!controls.has("discussion-mod-finish"));
  assert.ok(!controls.has("discussion-send"));
  assert.ok(controls.has("discussion-close"));
  controls.get("discussion-seat-1").mouse.right({}, ctl.cx);
  draw(view);
  assert.ok(!controls.has("role-save"));
  assert.ok(controls.has("role-close"));
});

test("another Legion view receives the same team tree and actions without initializing the command chart", async () => {
  sharedValues.clear();
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  const children = [1, 2].map(n => ({ n, id: `id${n}`, backend: "sdk", parentId: n === 2 ? "id1" : undefined,
    agent: "worker", task: "work", status: "running" }));
  hostTerminals = [{ address: "t1", state: "live", labels: {
    "gitui.children": JSON.stringify({ session: "sess", children }),
  } }];
  const { default: Legion } = await import("../../mods/gitui/legion/index.js");
  const view = new Legion({
    render(_t, _cx, { teams, actions }) {
      const [member] = teams[0].children;
      assert.equal(member.task.n, 2);
      return [globalThis.element().id("alternative").child(actions.status(member.task).label)];
    },
  });
  const { cx } = makeCx();
  controls.clear();
  view.render(theme, cx);
  assert.deepEqual(controls.get("alternative").row.children, ["执行中"]);
  assert.ok(controls.has("swarm-archive") && !controls.has("swarm-graph"));
  controls.get("swarm-new").on_click({}, cx);
  controls.clear();
  view.render(theme, cx);
  assert.ok(controls.has("swarm-plan") && !controls.has("alternative"));
});

test("command post shows real reporting lines and folds teams without hiding direct workers", () => {
  sharedValues.clear();
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  const children = [null, null, "id1", "id2", "id1", null].map((parentId, i) => ({
    n: i + 1, id: `id${i + 1}`, backend: "sdk", agent: "worker", parentId,
    member: ["降水", "径流", "甲", "甲", "乙", "校核"][i], status: i === 2 ? "completed" : "running", task: "work",
  }));
  const labels = {};
  const signal = (seq, from, to) => {
    labels["gitui.children"] = JSON.stringify({ session: "sess", children, signals: [[seq, from, to]] });
  };
  hostTerminals = [{ address: "t1", state: "live", labels }];
  popup = { props: { part: "legion" } };
  const view = new GitUI();
  const { cx } = makeCx();
  view.init({}, cx);
  const text = node => typeof node === "string" ? [node] : (node?.row?.children ?? []).flatMap(text);
  const root = () => text(controls.get("root-t1"));
  signal(1, 1, 3);
  draw(view, cx);
  assert.ok(root().includes("指挥所") && root().includes("2 组") && root().includes("6"));
  assert.ok(root().includes("最近下达  #1 → #3"));
  assert.ok(text(controls.get("seat-t1:sess:1")).includes("LEADER"));
  assert.ok(text(controls.get("fold-t1:sess:1")).includes("✓ 1/2"));
  assert.match(controls.get("seat-t1:sess:4").tooltip, /组长 #2 径流 → 甲/);
  controls.get("swarm-groups").on_click({}, cx);
  signal(2, 3, 1);
  draw(view, cx);
  assert.ok(root().includes("最近汇报  #3 → #1") && root().includes("6"));
  for (const n of [1, 2, 6]) assert.ok(controls.has(`seat-t1:sess:${n}`));
  for (const n of [3, 4, 5]) assert.ok(!controls.has(`seat-t1:sess:${n}`));
  controls.get("swarm-groups").on_click({}, cx);
  signal(3, 0, 2);
  draw(view, cx);
  assert.ok(root().includes("最近下达  司令 → #2"));
  controls.get("fold-t1:sess:1").on_click({}, cx);
  draw(view, cx);
  assert.ok(!controls.has("seat-t1:sess:3") && controls.has("seat-t1:sess:4"));
});

test("Legion switches layouts without changing SDK identities or reporting lines", t => {
  const key = "gitui.legion.layout";
  const layouts = { command: "swarm-graph", matrix: "swarm-matrix", tree: "swarm-tree" };
  const previous = [hostSpaces, hostAgents, hostTerminals, popup, overlaySpec];
  const calls = hostCalls.length;
  storage.delete(key);
  sharedValues.clear();
  t.after(() => {
    storage.delete(key);
    sharedValues.clear();
    hostCalls.length = calls;
    [hostSpaces, hostAgents, hostTerminals, popup, overlaySpec] = previous;
  });
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  const children = [null, "job-1", "job-2", "job-1", null].map((parentId, i) => ({
    n: i + 1, id: `job-${i + 1}`, parentId, backend: "sdk", agent: "worker", status: "running", task: "work",
  }));
  hostTerminals = [{ address: "t1", state: "live", labels: {
    "gitui.children": JSON.stringify({ session: "sess", children }),
  } }];
  popup = { props: { part: "legion" } };
  const { cx } = makeCx();
  const mount = () => { const view = new GitUI(); view.init({}, cx); return view; };
  let view = mount();
  const redraw = () => draw(view, cx);
  const click = id => controls.get(id).on_click({}, cx);
  const shown = layout => assert.deepEqual(Object.values(layouts).filter(id => controls.has(id)), [layouts[layout]]);
  const select = layout => {
    click("swarm-layout"); redraw(); click(`layout-${layout}`); redraw();
    assert.equal(storage.get(key), layout);
  };
  const seat = n => `seat-t1:sess:${n}`;
  const visible = (...ns) => assert.deepEqual(children.map(c => c.n).filter(n => controls.has(seat(n))), ns);
  redraw();
  for (const layout of Object.keys(layouts)) {
    if (layout !== "command") select(layout);
    shown(layout);
    visible(1, 2, 3, 4, 5);
    if (layout === "matrix") {
      // Two leaders, two team members, plus the direct-report rail and seat.
      assert.equal(painted.filter(p => p.path.width === 1.5).length, 6);
      const signals = [[1, 0, 1], [2, 2, 3], [3, 3, 2]];
      hostTerminals[0].labels["gitui.children"] = JSON.stringify({ session: "sess", children, signals });
      redraw();
      const pulses = painted.filter(p => p.path.width === 2);
      assert.deepEqual(pulses.map(p => p.color), ["#7056FF", "#7056FF", "#08B799"]);
      const points = p => p.path.segments.map(([, x, y]) => [x, y]);
      assert.deepEqual(points(pulses[1]), points(pulses[2]).reverse());
    }
    const before = hostCalls.length;
    click("root-t1");
    assert.deepEqual(hostCalls.slice(before), [["agent.focus", { terminal: "t1" }]]);
    overlaySpec = null;
    click(seat(3));
    const { owner, session, id, parentId } = overlaySpec.props.sdkTask;
    assert.deepEqual([owner, session, id, parentId], ["t1", "sess", "job-3", "job-2"]);
    controls.get(seat(2)).mouse.right({}, cx);
    assert.deepEqual(overlaySpec.props.sdk, ["t1/sess/job-3"]);
  }
  click("fold-t1:sess:2"); redraw(); visible(1, 2, 4, 5);
  click("fold-t1:sess:2"); redraw(); visible(1, 2, 3, 4, 5);
  click("fold-t1:sess:1"); redraw(); visible(1, 5);
  click("fold-t1:sess:1"); redraw(); visible(1, 2, 3, 4, 5);
  select("command"); shown("command");
  select("tree");
  view = mount(); redraw(); shown("tree");
  storage.set(key, "invalid-layout");
  view = mount(); redraw(); shown("command");
});

test("explicit cleanup hides old completed results from the organization view without canceling them", t => {
  sharedValues.clear();
  t.mock.method(Date, "now", () => 2_000_000);
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  const children = [1, 2].map(n => ({ n, id: `id${n}`, backend: "sdk", agent: "worker",
    status: "completed", task: "work", action: "Idle", lastActivity: Date.now() - 900_001 }));
  hostTerminals = [{ address: "t1", state: "live", labels: {
    "gitui.children": JSON.stringify({ session: "sess", children }),
  } }];
  popup = { props: { part: "legion" } };
  const view = new GitUI();
  view.init({}, makeCx().cx);
  const text = node => typeof node === "string" ? [node] : (node?.row?.children ?? []).flatMap(text);
  draw(view);
  const member = controls.get("seat-t1:sess:1");
  assert.match(member.tooltip, /已完成/);
  assert.equal(member.row.children[0].row.children[0].path, "mods/workspace-chrome/check.svg");
  assert.ok(text(controls.get("root-t1")).includes("2"));
  sharedValues.set("gitui.agents.closedSdk", ["t1/sess/id2"]);
  const all = new Map(hostTerminals.map(t => [t.address, t]));
  const tasks = piChildren(hostTerminals[0], all);
  controls.get("root-t1").mouse.right({}, makeCx().cx);
  closeSubagents(overlaySpec.props, { spawn() { throw new Error("unexpected cancellation"); } }, true);
  assert.deepEqual(sidebarTasks(tasks), []);
  draw(view);
  assert.ok(!controls.has("seat-t1:sess:1"));
  assert.ok(!controls.has("seat-t1:sess:2"));
  assert.ok(text(controls.get("root-t1")).includes("0"));
  assert.equal(piChildren(hostTerminals[0], all).length, 2);
  sharedValues.clear();
});

test("archive suggestions include folded history, never another master, and can be undone", () => {
  sharedValues.clear();
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  const children = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, id: `id${i + 1}`,
    backend: "sdk", agent: "worker", status: "completed", task: "work" }));
  children[5].reusedFrom = 5;
  hostTerminals = ["t1", "t2"].map(address => ({ address, state: "live", labels: {
    "gitui.children": JSON.stringify({ session: "sess", children }),
  } }));
  const cx = makeCx().cx;
  popup = { props: { part: "legion" } };
  const view = new GitUI();
  view.init({}, cx);
  draw(view);
  assert.ok(!controls.has("seat-t1:sess:1"));
  controls.get("swarm-archive").on_click({}, cx);
  draw(view);
  assert.ok(controls.has("archive-t1-sess-id1"));
  assert.ok(!controls.has("archive-t2-sess-id1"));
  assert.ok(!controls.has("archive-t1-sess-id6"));
  controls.get("archive-suggested").on_click({}, cx);
  draw(view);
  assert.equal(sharedValues.get("gitui.agents.archivedSdk").length, 4);
  assert.ok(!controls.has("archive-suggested"));
  controls.get("restore-t1-sess-id1").on_click({}, cx);
  draw(view);
  assert.ok(controls.has("seat-t1:sess:1"));
  sharedValues.clear();
});

test("completed toggle expands and collapses the chart in the same session", () => {
  sharedValues.clear();
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  const children = Array.from({ length: 8 }, (_, i) => ({ n: i + 1, id: `id${i + 1}`,
    backend: "sdk", agent: "worker", status: "completed", task: "work" }));
  hostTerminals = [{ address: "t1", state: "live", labels: {
    "gitui.children": JSON.stringify({ session: "sess", children }),
  } }];
  popup = { props: { part: "legion" } };
  const view = new GitUI();
  view.init({}, makeCx().cx);
  draw(view);
  assert.ok(!controls.has("seat-t1:sess:1"));
  assert.ok(controls.has("seat-t1:sess:8"));
  controls.get("swarm-completed").on_click({}, { notify() {} });
  draw(view);
  assert.ok(controls.has("seat-t1:sess:1"));
  controls.get("swarm-completed").on_click({}, { notify() {} });
  draw(view);
  assert.ok(!controls.has("seat-t1:sess:1"));
  sharedValues.clear();
});

test("organization chart opens the discussion room and main routes the overlay view", async () => {
  overlaySpec = null;
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true, status: "working" }];
  hostTerminals = [{
    address: "t1", state: "live",
    labels: {
      "gitui.children": JSON.stringify({
        session: "sess",
        children: [{
          n: 1, agent: "worker", status: "running", task: "组织洪水讨论", action: "", turns: 0, elapsed: "",
          contextPercent: 0, backend: "sdk", id: "job-1", room: "room-1", seat: 1, avatar: "rain",
        }],
      }),
    },
  }];
  popup = { props: { part: "legion" } };
  const view = new GitUI();
  view.init({}, makeCx().cx);
  draw(view);
  assert.ok(controls.has("seat-t1:sess:1"), [...controls.keys()].join(", "));
  controls.get("seat-t1:sess:1").on_click({}, { notify() {}, stop_propagation() {} });
  assert.equal(overlaySpec?.kind, "dialog");
  assert.equal(overlaySpec?.props?.discussion?.room, "room-1");
  const task = overlaySpec.props.discussion;
  assert.deepEqual([task.owner, task.session, task.id], ["t1", "sess", "job-1"]);

  globalThis.roomControl = async (sentTask, action, payload) => {
    assert.equal(sentTask.id, task.id);
    assert.equal(action, "room");
    assert.deepEqual(payload, { after: 0 });
    return reply(snapshot({ messages: [message(1)] }));
  };
  popup = { props: { discussion: task, overlay: "ov-9" } };
  const ctl = makeCx();
  const dialog = new GitUI();
  dialog.init({}, ctl.cx);
  await ctl.flush();
  assert.ok(dialog.discussion);
  draw(dialog, ctl.cx);
  assert.ok(controls.has("discussion"));
  assert.ok(controls.has("discussion-seat-1"));
  controls.get("discussion-close").on_click({}, ctl.cx);
  assert.equal(closedOverlay, "ov-9");
});


test("Legion button remains available when workspace panels omit it", () => {
  sharedValues.set("workspace.panels", ["files", "changes"]);
  hostSpaces = [{ id: "s", active: true, tabs: [] }];
  popup = { props: { part: "tabs" } };
  hostCalls.length = 0;
  const ctl = makeCx();
  const view = new GitUI();
  view.init({}, ctl.cx);
  draw(view, ctl.cx);
  assert.ok(controls.has("panel-legion"));
  controls.get("panel-legion").on_click({}, ctl.cx);
  assert.deepEqual(hostCalls.slice(-2), [
    ["layout.select", { stack: "panel-body", child: "legion" }],
    ["layout.show", { id: "panel" }],
  ]);
  sharedValues.clear();
});

test("SDK archive collapses available members, preserves standby and permits reopening", () => {
  sharedValues.clear();
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  const children = Array.from({ length: 8 }, (_, i) => ({
    n: i + 1, id: "id" + i, memberId: "m" + i, backend: "sdk", agent: "worker", task: "work",
    status: "completed", memberState: "available", managerId: null, assignable: true,
  }));
  Object.assign(children[0], { memberState: "standby", managerId: "id7" });
  const state = { session: "sess", children, reorg: { version: 1, complete: true, tasks: 8, members: 0 } };
  const publish = () => { hostTerminals = [{ address: "t1", state: "live", labels: {
    "gitui.children": JSON.stringify(state),
  } }]; };
  publish();
  popup = { props: { part: "legion" } };
  const view = new GitUI(), { cx } = makeCx();
  view.init({}, cx);
  const seats = () => {
    draw(view);
    return [...controls.keys()].filter(k => k.startsWith("seat-t1:sess:")).length;
  };
  assert.equal(seats(), 5);
  controls.get("swarm-completed").on_click({}, cx);
  assert.equal(seats(), 8);
  Object.assign(children[1], { memberState: "archived", assignable: false });
  publish();
  assert.equal(seats(), 5);
  controls.get("swarm-completed").on_click({}, cx);
  assert.equal(seats(), 7);
  sharedValues.clear();
});

test("subagents off hides Swarm actions, keeps history and preserves an open draft", () => {
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  const publish = (subagents, children = []) => { hostTerminals = [{ address: "t1", state: "live", labels: {
    "gitui.children": JSON.stringify({ session: "sess", subagents, children }),
  } }]; };
  popup = { props: { part: "legion" } };
  const view = new GitUI(), { cx } = makeCx();
  view.init({}, cx);
  publish(false);
  draw(view);
  assert.ok(!controls.has("swarm-start") && !controls.has("swarm-new"));
  publish(true);
  draw(view);
  controls.get("swarm-new").on_click({}, cx);
  draw(view);
  assert.ok(controls.has("swarm-plan"));
  publish(false, [{ n: 1, id: "job1", backend: "sdk", agent: "worker", status: "running", task: "work" }]);
  draw(view);
  assert.ok(controls.has("seat-t1:sess:1"));
  assert.ok(!controls.has("swarm-submit"));
  publish(true);
  draw(view);
  assert.ok(controls.has("swarm-plan"));
});

test("Legion defaults to adaptive dispatch and retains the optional manual roster", async () => {
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  hostTerminals = [{ address: "t1", state: "live", labels: {
    "gitui.children": JSON.stringify({ session: "sess", draft: true, children: [] }),
  } }];
  popup = { props: { part: "legion" } };
  const ctl = makeCx();
  const view = new GitUI();
  view.init({}, ctl.cx);
  draw(view);
  assert.ok(controls.has("swarm-start"));
  assert.ok(![...controls.keys()].some(id => id.startsWith("seat-") || id.startsWith("fold-")));
  controls.get("swarm-new").on_click({}, ctl.cx);
  draw(view);
  assert.ok(controls.has("swarm-plan"));
  assert.ok(!controls.has("swarm-leaders-1"));
  controls.get("swarm-mode").on_click({}, ctl.cx);
  draw(view);
  assert.ok(nodes.some(node => node.children.includes("4 名负责人 ×（1 + 4 名成员）= 20 名智能体")));
  assert.deepEqual(nodes.filter(node => node.kind === "input").map(node => node.state.value()), ["水文学家", "博士生"]);
  assert.ok(nodes.some(node => node.children.includes("写入司令草稿")));
  const target = nodes.find(node => node.kind === "textarea");
  target.state.set_value("分析洪水风险并提交报告");
  const drafts = [];
  globalThis.draftControl = async (...args) => { drafts.push(args); };
  hostCalls.length = 0;
  controls.get("swarm-submit").on_click({}, ctl.cx);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(drafts.length, 1);
  assert.deepEqual(drafts[0].slice(0, 2), ["t1", "sess"]);
  assert.match(drafts[0][2], /subagent\.tasks/);
  assert.match(drafts[0][2], /4 个顶层任务，agent 均为 leader/);
  assert.match(drafts[0][2], /4 名具名博士生/);
  assert.match(drafts[0][2], /分析洪水风险/);
  assert.deepEqual(hostCalls, [["agent.focus", { terminal: "t1" }]]);
  draw(view);
  assert.ok(controls.has("swarm-graph"));
});

test("Legion uses independent workers when no members are assigned", async () => {
  const { SwarmPlan } = await import("../../mods/gitui/legion/plan.js");
  const plan = new SwarmPlan();
  plan.goal.set_value("分析洪水风险");
  assert.match(plan.instruction(), /worker.*leader.*team.*复用/);
  assert.match(plan.instruction(), /自动复用/);
  assert.doesNotMatch(plan.instruction(), /\d|博士生|水文学家|concurrency/);
  plan.manual = true;
  plan.members = 0;
  assert.match(plan.instruction(), /agent 均为 worker/);
});

test("folding another commander's graph does not alter a saved draft", () => {
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = ["a", "b"].map(address => ({ address, app: "pi", space: "s", focused: address === "a" }));
  const task = (n, parentId) => ({ n, id: `id${n}`, parentId, backend: "sdk", agent: "worker", status: "running", task: "work" });
  hostTerminals = ["a", "b"].map(address => ({ address, state: "live", labels: {
    "gitui.children": JSON.stringify({ session: "s1", draft: true, children: [task(1), task(2, "id1")] }),
  } }));
  popup = { props: { part: "legion" } };
  const ctl = makeCx(), view = new GitUI();
  view.init({}, ctl.cx);
  draw(view);
  controls.get("swarm-new").on_click({}, ctl.cx);
  draw(view);
  nodes.find(node => node.kind === "textarea").state.set_value("保留目标");
  hostAgents[0].focused = false; hostAgents[1].focused = true;
  draw(view);
  assert.ok(controls.has("seat-b:s1:2"));
  controls.get("fold-b:s1:1").on_click({}, ctl.cx);
  draw(view);
  assert.ok(!controls.has("seat-b:s1:2"));
  hostAgents[0].focused = true; hostAgents[1].focused = false;
  draw(view);
  assert.equal(nodes.find(node => node.kind === "textarea").state.value(), "保留目标");
});

test("Legion isolates pending drafts by commander and session, including late success and failure", async () => {
  const terminal = (address, session) => ({ address, state: "live", labels: {
    "gitui.children": JSON.stringify({ session, draft: true, children: [] }),
  } });
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = ["a", "b"].map(address => ({ address, app: "pi", space: "s", focused: address === "a" }));
  hostTerminals = [terminal("a", "a1"), terminal("b", "b1")];
  popup = { props: { part: "legion" } };
  const ctl = makeCx(), view = new GitUI();
  view.init({}, ctl.cx);
  const select = address => { for (const agent of hostAgents) agent.focused = agent.address === address; draw(view); };
  const goal = () => nodes.find(node => node.kind === "textarea")?.state;
  const pending = [];
  globalThis.draftControl = (...args) => new Promise((resolve, reject) => pending.push({ args, resolve, reject }));
  hostCalls.length = 0;
  draw(view);
  controls.get("swarm-new").on_click({}, ctl.cx);
  draw(view);
  goal().set_value("A 的目标");
  controls.get("swarm-submit").on_click({}, ctl.cx);
  select("b");
  controls.get("swarm-new").on_click({}, ctl.cx);
  draw(view);
  goal().set_value("B 的目标");
  pending[0].resolve();
  await new Promise(resolve => setImmediate(resolve));
  draw(view);
  assert.equal(goal().value(), "B 的目标");
  assert.deepEqual(hostCalls, []);
  select("a");
  assert.equal(goal().value(), "A 的目标");
  assert.ok(nodes.some(node => node.children.some(child => typeof child === "string" && child.includes("草稿已写入原司令"))));
  controls.get("swarm-submit").on_click({}, ctl.cx);
  select("b");
  pending[1].reject(new Error("输入框已有内容"));
  await new Promise(resolve => setImmediate(resolve));
  draw(view);
  assert.equal(goal().value(), "B 的目标");
  select("a");
  assert.equal(goal().value(), "A 的目标");
  assert.ok(nodes.some(node => node.children.some(child => typeof child === "string" && child.includes("输入框已有内容"))));
  controls.get("swarm-submit").on_click({}, ctl.cx);
  hostTerminals = [terminal("a", "a2"), terminal("b", "b1")];
  draw(view);
  controls.get("swarm-new").on_click({}, ctl.cx);
  draw(view);
  goal().set_value("新会话目标");
  pending[2].reject(new Error("旧会话消失"));
  await new Promise(resolve => setImmediate(resolve));
  draw(view);
  assert.equal(goal().value(), "新会话目标");
  hostTerminals = [terminal("a", "a1"), terminal("b", "b1")];
  draw(view);
  assert.equal(goal().value(), "A 的目标");
  assert.ok(nodes.some(node => node.children.some(child => typeof child === "string" && child.includes("旧会话消失"))));
  controls.get("swarm-close").on_click({}, ctl.cx);
  draw(view);
  controls.get("swarm-new").on_click({}, ctl.cx);
  draw(view);
  assert.equal(goal().value(), "");
  select("b");
  assert.equal(goal().value(), "B 的目标");
});


test("整编对话框按身份点选并使用原预览确认", async () => {
  const { default: Reorganization } = await import("../../mods/gitui/agents/reorganization.js");
  const calls = [];
  globalThis.membersControl = async (_owner, _session, payload) => {
    calls.push(payload);
    return payload.action === "preview" ? { previewId: "token", complete: true, members: [
      { memberId: "id-a", name: "同名", role: "worker", eligible: true, archived: false },
      { memberId: "id-b", name: "同名", role: "worker", eligible: false, archived: true },
    ] } : { kept: 1, archived: 1, skipped: 0, recalled: 0 };
  };
  const ctl = makeCx(), view = new Reorganization({ reorganization: { owner: "t1", session: "sess" } }, ctl.cx);
  await ctl.flush(); view.render(theme);
  controls.get("reorg-member-id-a").on_click({}, ctl.cx);
  view.render(theme);
  controls.get("reorg-archive").on_click({}, ctl.cx);
  await ctl.flush();
  assert.deepEqual(calls, [{ action: "preview" }, { action: "archive", previewId: "token", memberIds: ["id-a"] }]);
  assert.equal(view.result.archived, 1);
});


test("真实军团及成员菜单进入整编并定位身份", async () => {
  sharedValues.clear();
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  const children = [{ n: 1, id: "job-1", memberId: "member-target", member: "同名", agent: "worker",
    backend: "sdk", status: "completed", task: "交付", memberState: "available", managerId: null, assignable: true }];
  hostTerminals = [{ address: "t1", state: "live", labels: { "gitui.children": JSON.stringify({
    session: "sess", children, reorg: { version: 1, complete: true, tasks: 1, members: 0 },
  }) } }];
  const calls = [];
  globalThis.membersControl = async (owner, session, payload) => {
    calls.push({ owner, session, payload });
    return { previewId: "p", complete: true, members: [
      { memberId: "member-other", name: "同名", role: "worker", eligible: true, archived: false },
      { memberId: "member-target", name: "同名", role: "worker", eligible: true, archived: false, latestTaskId: "job-1" },
    ] };
  };
  const ctl = makeCx();
  const mount = () => { const view = new GitUI(); view.init({}, ctl.cx); return view; };
  popup = { props: { part: "legion" } };
  const legion = mount(); draw(legion, ctl.cx);
  controls.get("swarm-archive").on_click({}, ctl.cx);
  assert.equal(overlaySpec.props.reorganization.session, "sess");
  popup = { props: overlaySpec.props }; const dialog = mount(); await ctl.flush();
  assert.deepEqual(calls[0], { owner: "t1", session: "sess", payload: { action: "preview" } });
  draw(legion, ctl.cx);
  controls.get("root-t1").mouse.right({}, ctl.cx);
  popup = { props: overlaySpec.props }; const menu = mount(); draw(menu, ctl.cx);
  assert.ok(controls.has("copy-address-local"));
  assert.ok(controls.has("close-subagents"));
  controls.get("reorganize-members").on_click({}, ctl.cx);
  assert.equal(overlaySpec.kind, "dialog");
  draw(legion, ctl.cx);
  controls.get("seat-t1:sess:member:member-target").mouse.right({}, ctl.cx);
  popup = { props: overlaySpec.props }; const memberMenu = mount(); draw(memberMenu, ctl.cx);
  assert.ok(controls.has("task-details"));
  controls.get("reorganize-members").on_click({}, ctl.cx);
  assert.equal(overlaySpec.props.reorganization.memberId, "member-target");
  popup = { props: overlaySpec.props }; const memberDialog = mount(); await ctl.flush(); draw(memberDialog, ctl.cx);
  assert.equal(memberDialog.reorganization.selected.size, 0);
  const list = controls.get("reorg-member-member-target").row;
  assert.ok(list.children.some(child => typeof child === "string" && child.includes("member-target")));
  assert.ok(nodes.some(node => node.children.includes("定位成员")));
});


test("军团真实客户端多选召回、交付和刷新，切换及截断时拒绝确认", async () => {
  const { createControlClient } = await import("../../mods/gitui/discussion/discussion-client.js");
  sharedValues.clear(); storage.delete("gitui.legion.layout");
  hostSpaces = [{ id: "s", active: true }];
  hostAgents = [{ address: "t1", app: "pi", space: "s", focused: true }];
  const children = ["a", "b"].map((id, i) => ({ n: i + 1, id: `job-${id}`, memberId: id,
    member: "同名", agent: "worker", backend: "sdk", status: "completed", task: `交付 ${id}`,
    memberState: "archived", managerId: null, assignable: false }));
  const state = { session: "sess", children, members: [], reorg: { version: 1, complete: true, tasks: 2, members: 0 } };
  const terminal = { address: "t1", state: "live", labels: {} };
  hostTerminals = [terminal];
  const publish = () => { terminal.labels["gitui.children"] = JSON.stringify(state); };
  publish();
  const calls = [];
  const client = createControlClient({ terminals: () => hostTerminals, machineOf: () => "local", exec: async (_cmd, args) => {
    const payload = JSON.parse(args.at(-1)); calls.push(payload);
    let result;
    if (payload.action === "preview") result = { previewId: `p${calls.length}`, complete: true, members: children.map(c => ({
      memberId: c.memberId, name: "同名", role: "worker", version: "v", archived: c.memberState === "archived",
      eligible: c.memberState !== "archived", latestTaskId: c.id,
    })) };
    else {
      for (const c of children) if (payload.memberIds.includes(c.memberId)) { c.memberState = "available"; c.assignable = true; }
      publish(); result = { kept: 0, archived: 0, skipped: 0, recalled: payload.memberIds.length };
    }
    return { code: 0, stdout: JSON.stringify({ id: "roster", status: "idle", ok: true, result }) };
  } });
  globalThis.membersControl = client.controlMembers;
  const ctl = makeCx(), mount = () => { const view = new GitUI(); view.init({}, ctl.cx); return view; };
  popup = { props: { part: "legion" } }; const legion = mount(); draw(legion, ctl.cx);
  assert.equal(sidebarTasks(piChildren(terminal, new Map([["t1", terminal]]))).length, 0);
  controls.get("swarm-archive").on_click({}, ctl.cx);
  popup = { props: overlaySpec.props }; const dialog = mount(); await ctl.flush(); draw(dialog, ctl.cx);
  controls.get("reorg-task-a").on_click({}, ctl.cx);
  assert.equal(overlaySpec.props.sdkTask.id, "job-a");
  globalThis.taskControl = async task => ({ id: task.id, status: "completed", answer: "核实后的实际交付" });
  popup = { props: overlaySpec.props }; const delivery = mount(); await ctl.flush(); draw(delivery, ctl.cx);
  assert.ok(nodes.some(n => n.children.some(c => typeof c === "string" && c.includes("核实后的实际交付"))));
  draw(dialog, ctl.cx);
  for (const id of ["a", "b"]) controls.get(`reorg-member-${id}`).on_click({}, ctl.cx);
  draw(dialog, ctl.cx); controls.get("reorg-recall").on_click({}, ctl.cx); await ctl.flush();
  assert.deepEqual(calls[1], { action: "recall", previewId: "p1", memberIds: ["a", "b"] });
  draw(dialog, ctl.cx); assert.ok(nodes.some(n => n.children.some(c => typeof c === "string" && c.includes("召回 2"))));
  assert.equal(sidebarTasks(piChildren(terminal, new Map([["t1", terminal]]))).length, 2);
  draw(legion, ctl.cx); assert.ok(controls.has("seat-t1:sess:member:a") && controls.has("seat-t1:sess:member:b"));
  draw(dialog, ctl.cx); controls.get("reorg-refresh").on_click({}, ctl.cx); await ctl.flush(); draw(dialog, ctl.cx);
  controls.get("reorg-member-a").on_click({}, ctl.cx); draw(dialog, ctl.cx);
  state.membersTruncated = true; publish(); controls.get("reorg-archive").on_click({}, ctl.cx); await ctl.flush();
  assert.equal(calls.length, 3); assert.ok(dialog.reorganization.error);
  state.membersTruncated = false; publish(); draw(dialog, ctl.cx); controls.get("reorg-refresh").on_click({}, ctl.cx);
  await ctl.flush(); draw(dialog, ctl.cx); controls.get("reorg-member-a").on_click({}, ctl.cx); draw(dialog, ctl.cx);
  state.session = "other"; publish(); controls.get("reorg-archive").on_click({}, ctl.cx); await ctl.flush();
  assert.equal(calls.length, 4); assert.match(dialog.reorganization.error, /会话已切换/);
});
