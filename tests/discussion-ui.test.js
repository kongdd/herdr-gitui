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
  run: () => {},
  hc: async () => ({ code: 0, stdout: "", stderr: "" }),
  notify: () => {},
  appHome: () => "/tmp",
  terminalRows: () => null,
  layout: () => ({ hidden: false, children: [] }),
  setShared: () => {},
  shared: () => undefined,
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
    export const TextView = { markdown: () => globalThis.element() };
    export const Scrollbar = { vertical: () => globalThis.element() };
    export const v_virtual_list = () => globalThis.element();`,
  "./discussion-client.js": `export const controlRoom = (...args) => globalThis.roomControl(...args);
    export const controlTask = async () => { throw new Error("unused"); };
    export const configureControlClient = () => ({ controlRoom: (...args) => globalThis.roomControl(...args), controlTask: async () => { throw new Error("unused"); } });`,
  "./sheet-side/main.js": `export default class { render() { return "side"; } }
    export const formatShortcut = () => "";`,
  "../sheet-side/main.js": `export default class { render() { return "side"; } }
    export const formatShortcut = () => "";`,
  "../discussion/discussion-client.js": `export const controlRoom = (...args) => globalThis.roomControl(...args);
    export const controlTask = async () => { throw new Error("unused"); };
    export const configureControlClient = () => ({ controlRoom: (...args) => globalThis.roomControl(...args), controlTask: async () => { throw new Error("unused"); } });`,
};
registerHooks({
  resolve(name, context, next) {
    if (!Object.hasOwn(mocks, name)) return next(name, context);
    return { url: "data:text/javascript," + encodeURIComponent(mocks[name]), shortCircuit: true };
  },
});

const model = await import("../mods/gitui/discussion/discussion-model.js");
const { default: Discussion } = await import("../mods/gitui/discussion/discussion.js");
const { default: GitUI } = await import("../mods/gitui/main.js");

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
  controls.get("root-t1").on_click({}, { notify() {}, stop_propagation() {} });
  draw(view);
  controls.get("root-t1").on_click({}, { notify() {}, stop_propagation() {} });
  draw(view);
  assert.ok(controls.has("t1:worker:sess:job-1"));
  assert.ok(controls.has("room-room-1-1"));
  controls.get("t1:worker:sess:job-1").on_click({}, { notify() {}, stop_propagation() {} });
  draw(view);
  assert.ok(controls.has("details-room-t1:worker:job-1"));
  controls.get("details-room-t1:worker:job-1").on_click({}, { notify() {}, stop_propagation() {} });
  assert.equal(overlaySpec?.kind, "dialog");
  assert.equal(overlaySpec?.props?.discussion?.room, "room-1");
  const task = overlaySpec.props.discussion;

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
