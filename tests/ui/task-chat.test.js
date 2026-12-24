import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Record what a render describes, and reach a control by its id, without a Herdr window.
const ids = new Map();
function node() {
  const self = { kids: [] };
  const el = new Proxy(self, {
    get(target, key) {
      if (key === "row") return target;
      if (key === "child") return value => (target.kids.push(value), el);
      if (key === "children") return list => (target.kids.push(...list), el);
      if (key === "when") return (condition, branch) => (condition ? branch(el) : el);
      if (key === "id") return name => (target.id = name, ids.set(name, target), el);
      if (key === "on_click" || key === "on_hover" || key === "on_size_change" || key === "on_scroll_wheel")
        return handler => (target[key] = handler, el);
      return (...args) => (target[key] = args.length > 1 ? args : args[0], el);
    },
  });
  return el;
}
globalThis.node = node;
globalThis.handle = () => {
  const handle = {
    y: 0, viewport: 0, content: 0, last: undefined,
    offset: () => ({ x: 0, y: handle.y }),
    viewport_size: () => ({ width: 0, height: handle.viewport }),
    content_size: () => ({ width: 0, height: handle.content }),
    scroll_to_item(index) { handle.last = index; },
  };
  return handle;
};
const stored = new Map();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: key => stored.get(key) ?? null,
  setItem: (key, value) => stored.set(key, String(value)),
} });
const mocks = {
  herdr: "export const settings = () => ({ zoom: 1 }); export const openOverlay = () => {};",
  "gpui-kit": "export const div = globalThis.node, svg = globalThis.node;",
  "gpui-base": `export const h_flex = globalThis.node, v_flex = globalThis.node,
    ScrollHandle = { new: () => globalThis.handle() },
    TextView = { markdown: (id, text) => globalThis.node().id(id).child(text) };`,
};
registerHooks({ resolve(name, ctx, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, ctx);
  return { url: "data:text/javascript," + encodeURIComponent(mocks[name]), shortCircuit: true };
} });
const { TaskChat } = await import("../../mods/gitui/tasks/task-chat.js");

const theme = {
  accent: "#0077ff", chrome: "#eeeeee", foreground: "#000000", muted: "#888888", dim: "#aaaaaa",
  blocked: "#ff0000", border: "#dddddd", popover: "#ffffff", hover: "#f0f0f0", is_dark: false,
};
const copy = () => node();
const timers = new Map();
const cx = { notify() {}, timer: { after(ms, fn) { timers.set(ms, fn); return { cancel: () => timers.delete(ms) }; } } };
const tick = ms => { const run = timers.get(ms); timers.delete(ms); run?.(cx); };

const identity = { owner: "t1", session: "s1", id: "worker-1", n: 1 };
const report = {
  ...identity, status: "completed", task: "整理目录",
  answer: "# 概述\n第一段\n## 修改\n内容\n### 细节\n细节内容",
  chats: [], tools: [],
};
const running = {
  ...identity, id: "worker-2", n: 2, status: "running", task: "跑测试",
  chats: [{ index: 0, role: "user", text: "Task: 跑测试" }, { index: 2, role: "assistant", text: "第一段回复。" }],
  tools: [],
};

// Lay the conversation out: every row reports the height it was given, as GPUI does.
function lay(chat, task, height = 100) {
  ids.clear();
  chat.render(theme, task, copy, false);
  for (let i = 0; i <= chat.end; i++) ids.get(`sdk-row-${i}`)?.on_size_change({ height }, cx);
}
function feed(chat, y, content, viewport = 120) {
  Object.assign(chat.feed, { y, content, viewport });
  ids.get("sdk-feed").on_scroll_wheel({}, cx);
  tick(32);
}

test("tool rows show distinct previews with a full tooltip and tolerate old records", () => {
  const chat = new TaskChat();
  chat.expanded.add(1);
  ids.clear();
  const calls = [
    { name: "ls", args: 'path="src"' }, { name: "ls", args: 'path="test"' },
    { name: "find", args: 'pattern="*.js" path="src"' }, { name: "find", args: 'pattern="*.ts" path="test"' },
    { name: "read", args: 'path="a.js" offset=3 limit=9' },
    { name: "grep", args: 'pattern="hello" path="src" glob="*.js"' },
    { name: "bash", command: "git status\npwd" }, { name: "read" },
    { name: "read", args: "x".repeat(900) },
  ].map((call, i) => ({ ...call, number: i + 1, turn: 1, status: "done" }));
  chat.tools(theme, calls);
  for (let i = 0; i < calls.length; i++) {
    const detail = calls[i].command || calls[i].args;
    const row = ids.get(`sdk-command-${i + 1}`);
    if (!detail) { assert.equal(row, undefined); continue; }
    assert.equal(row.tooltip, detail);
    assert.equal(row.kids[0], detail.replace(/\s+/g, " "));
    assert.ok(Object.hasOwn(row, "truncate"));
  }
});

test("the outline keeps each heading's level and indents its targets once open", () => {
  stored.clear();
  const chat = new TaskChat();
  const draw = () => {
    ids.clear();
    chat.render(theme, report, copy, false);
  };
  draw();
  assert.deepEqual(ids.get("sdk-links").kids.map(el => el.row.id),
    ["sdk-jump-0", "sdk-jump-1", "sdk-jump-2", "sdk-jump-3"]);
  // Folded, every target sits on the same 28px rail so the pointer keeps its place.
  assert.equal(ids.get("sdk-jump-3").pl, 7);
  ids.get("sdk-outline").on_hover(true, cx);
  draw();
  const indent = id => ids.get(`sdk-jump-${id}`).pl;
  assert.equal(indent(0), 7); // the prompt
  assert.equal(indent(1), 7); // #
  assert.equal(indent(2), 18); // ##
  assert.equal(indent(3), 29); // ###
});

test("a reading position is stored per owner, session and task and comes back on reopen", () => {
  stored.clear();
  const chat = new TaskChat();
  lay(chat, report);
  assert.equal(chat.feed.last, undefined); // opening a task scrolls nowhere
  feed(chat, 260, 600);
  tick(300);
  const key = "gitui.tasks.read.t1/s1/worker-1";
  assert.deepEqual(JSON.parse(stored.get(key)), { index: 2, ratio: 0.6 });

  const reopened = new TaskChat();
  Object.assign(reopened.feed, { content: 600, viewport: 120 });
  lay(reopened, report);
  assert.deepEqual(reopened.restore, { index: 2, ratio: 0.6 });
  assert.equal(reopened.feed.last, undefined); // waits for the first layout
  tick(32);
  assert.equal(reopened.feed.last, 2);
  assert.deepEqual(reopened.align, { index: 2, into: 60 });
  lay(reopened, report);
  const spacer = ids.get("sdk-feed").kids[2].row;
  assert.equal(spacer.h, 180); // one viewport, shifted 60px into the item
  assert.equal(spacer.mb, -180); // no space added to the conversation
  assert.equal(reopened.align, undefined);

  for (const other of [{ ...report, owner: "t2" }, { ...report, session: "s2" }, { ...report, id: "worker-9" }]) {
    const stranger = new TaskChat();
    lay(stranger, other);
    assert.equal(stranger.restore, null);
    assert.equal(stranger.feed.last, undefined);
  }
});

test("reopening a task that was read to the end lands on the newest message", () => {
  stored.clear();
  const chat = new TaskChat();
  lay(chat, report);
  feed(chat, 480, 600);
  assert.equal(chat.atBottom(), true);
  tick(300);
  assert.deepEqual(JSON.parse(stored.get("gitui.tasks.read.t1/s1/worker-1")), { bottom: true });

  const reopened = new TaskChat();
  lay(reopened, report);
  assert.equal(reopened.feed.last, reopened.end);
  assert.equal(reopened.follow, false);
});

test("a poll that arrives while the reader is above the end neither scrolls nor loses the position", () => {
  stored.clear();
  const chat = new TaskChat();
  lay(chat, running);
  feed(chat, 0, 600);
  const at = chat.feed.last;
  const task = { ...running, chats: [...running.chats, { index: 4, role: "user", delivery: "delivered", text: "再跑一遍" }] };
  chat.follow = true;
  lay(chat, task, 100);
  assert.equal(chat.feed.last, at); // the scroll the poll asked for was dropped
  assert.equal(chat.unread, true);
  assert.equal(ids.get("sdk-newest").kids[0], "↓ 新消息");
  ids.get("sdk-newest").on_click({}, cx);
  assert.equal(chat.feed.last, chat.end);
  assert.equal(chat.unread, false);
});

test("new messages are marked only below a reader who is above them, and clear at the end", () => {
  stored.clear();
  const chat = new TaskChat();
  lay(chat, running);
  assert.equal(chat.unread, false); // what a task opens with is history, not news
  assert.equal(ids.has("sdk-newest"), false);
  feed(chat, 0, 600);
  const task = { ...running, chats: [...running.chats, { index: 4, role: "user", delivery: "queued", text: "再跑一遍" }] };
  lay(chat, task);
  assert.equal(ids.has("sdk-newest"), true);
  feed(chat, 480, 600);
  assert.equal(chat.unread, false);
  lay(chat, task);
  assert.equal(ids.has("sdk-newest"), false);
});

test("a stored position outlives the placeholder a task opens on and beats the first poll's follow", () => {
  stored.clear();
  stored.set("gitui.tasks.read.t1/s1/worker-1", JSON.stringify({ index: 2, ratio: 0.6 }));
  const chat = new TaskChat();
  Object.assign(chat.feed, { y: 480, content: 600, viewport: 120 }); // the reader was at the end
  lay(chat, { ...identity, status: "pending" }); // no records yet: one placeholder item
  tick(32);
  assert.equal(chat.feed.last, undefined);
  assert.deepEqual(chat.restore, { index: 2, ratio: 0.6 }); // the placeholder did not use it up
  chat.follow = true; // the first status reply of a running task
  lay(chat, report);
  assert.equal(chat.atBottom(), true);
  assert.equal(chat.feed.last, undefined); // the poll did not take the position back
  tick(32);
  assert.equal(chat.feed.last, 2);
  lay(chat, report);
  assert.equal(ids.get("sdk-feed").kids[2].row.h, 180);
});
