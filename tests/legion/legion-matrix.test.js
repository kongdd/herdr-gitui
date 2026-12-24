import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

function element() {
  const node = { kids: [], calls: {} };
  return new Proxy(node, { get(target, key, proxy) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "child") node.kids.push(args[0]);
      else if (key === "children") node.kids.push(...args[0]);
      else node.calls[key] = args;
      return proxy;
    };
  } });
}
globalThis.matrixTestElement = element;
const mocks = {
  "gpui-base": "export const h_flex = globalThis.matrixTestElement, v_flex = h_flex;",
  "gpui-kit": "export const div = globalThis.matrixTestElement, svg = div;",
  herdr: "export const openOverlay = () => {}, settings = () => ({ zoom: 1 });",
};
registerHooks({ resolve(name, context, next) {
  return Object.hasOwn(mocks, name)
    ? { url: `data:text/javascript,${encodeURIComponent(mocks[name])}`, shortCircuit: true }
    : next(name, context);
} });
const { default: Matrix } = await import("../../mods/gitui/legion/matrix.js");
const { matrixLayout } = await import("../../mods/gitui/legion/matrix-layout.js");
const master = { address: "t1" };
const { workerStatus } = await import("../../mods/gitui/shared/worker-status.js");

const node = (key, n, task = {}, children = [], hiddenDone = 0) => ({
  key, address: "t1", children, hiddenDone,
  task: { n, agent: "worker", status: "running", task: "完整任务描述", member: key, ...task },
});
const actions = { status: task => workerStatus(task.status), openMember() {}, menuMember: () => () => {} };
const texts = el => typeof el === "string" ? [el] : el.kids.flatMap(texts);
const id = el => el.calls.id?.[0];

test("matrix gives every leader its own row and keeps only immediate workers alongside it", () => {
  const root = node("甲组负责人", 1, { agent: "leader" }, [
    node("甲组成员", 2), node("分队负责人", 3, {}, [
      node("分队成员", 1), node("末级负责人", 4, { agent: "leader" }, [node("末级成员", 5)]),
    ]), node("甲组主持人", 7, { agent: "leader", room: "room" }),
  ]);
  const teams = [root, node("独立负责人", 8, { agent: "leader" }), node("折叠组负责人", 9, {}, [], 1),
    node("直属成员", 10), node("未挂接成员", 11, { parentId: "absent" })];
  const [matrix] = new Matrix().render({}, null, { master, teams, actions });
  assert.equal(id(matrix), "swarm-matrix");
  assert.ok(matrix.calls.overflow_y_scroll);
  assert.equal(matrix.calls.overflow_x_scroll, undefined);
  const graph = matrixLayout(master.address, teams, 348);
  assert.deepEqual(graph.boxes.map(b => [b.node?.key ?? b.label, b.parent?.node?.key ?? b.parent?.label]), [
    ["甲组负责人", undefined], ["甲组成员", "甲组负责人"], ["甲组主持人", "甲组负责人"],
    ["分队负责人", "甲组负责人"], ["分队成员", "分队负责人"],
    ["末级负责人", "分队负责人"], ["末级成员", "末级负责人"],
    ["独立负责人", undefined], ["折叠组负责人", undefined],
    ["司令直属", undefined], ["直属成员", "司令直属"], ["上级未显示", undefined], ["未挂接成员", "上级未显示"],
  ]);
  assert.equal(graph.boxes[0].parent, graph.root);
  assert.equal(graph.boxes.at(-2).parent, null);
  assert.deepEqual(graph.boxes.at(-1).wire, []);
  assert.ok(texts(matrix).includes("上级 #1 甲组负责人"));
  assert.ok(texts(matrix).includes("上级 #3 分队负责人"));
  assert.ok(texts(matrix).includes("上级 司令"));
  assert.deepEqual(new Matrix().render({}, null, { teams: [], actions }), []);
});

test("wires follow the leader and wrap above the correct seats at both panel widths", () => {
  const members = [1, 2, 3, 4].map(n => node(`组员${n}`, n + 1, { owner: "t1" }));
  const teams = [node("组长", 1, { owner: "t1" }, members)];
  for (const [width, lines] of [[348, 1], [260, 2]]) {
    const { boxes, byNumber, height } = matrixLayout(master.address, teams, width);
    const [leader, ...seats] = boxes;
    assert.equal(new Set(seats.map(b => b.y)).size, lines);
    assert.equal(leader.wire[0][1], 0);
    assert.deepEqual(leader.wire.at(-1), [leader.x, leader.y + leader.h / 2]);
    for (const b of seats) {
      assert.equal(byNumber.get(b.task.n), b);
      assert.ok(b.x + b.w <= width && b.y + b.h <= height);
      assert.deepEqual(b.wire[0], [leader.x + leader.w, leader.y + leader.h / 2]);
      assert.deepEqual(b.wire.at(-1), [b.x + b.w / 2, b.y]);
      assert.ok(b.wire.at(-2)[1] < b.y);
      for (const [i, [x, y]] of b.wire.entries()) {
        if (i) assert.ok(x === b.wire[i - 1][0] || y === b.wire[i - 1][1]);
        assert.ok(!boxes.some(s => x > s.x && x < s.x + s.w && y > s.y && y < s.y + s.h));
      }
    }
  }
});

test("a 160px sidebar can scroll to every matrix seat and wire", () => {
  const teams = [node("组长", 1, {}, [
    node("成员甲", 2), node("成员乙", 3), node("分队长", 4, {}, [node("分队成员", 5)]),
  ])];
  const matrix = new Matrix();
  const render = () => matrix.render({}, null, { master, teams, actions })[0];
  const resize = (view, width) => view.calls.on_size_change[0]({ width }, { notify() {} });
  const wide = render();
  const viewportWidth = 160 - 2 * wide.calls.mx[0];
  resize(wide, viewportWidth);

  const narrow = render();
  const graph = matrixLayout(master.address, teams, viewportWidth);
  const [canvas] = narrow.kids;
  assert.ok(narrow.calls.overflow_x_scroll);
  assert.ok(narrow.calls.overflow_y_scroll);
  assert.equal(graph.width, 162);
  assert.ok(graph.width > viewportWidth);
  assert.deepEqual(canvas.calls.w, [graph.width]);
  assert.deepEqual(canvas.calls.h, [graph.height]);
  assert.deepEqual(canvas.kids.map(id).filter(Boolean),
    ["seat-组长", "seat-成员甲", "seat-成员乙", "seat-分队长", "seat-分队成员"]);
  for (const { x, y, w, h, wire } of graph.boxes) {
    assert.ok(x >= 0 && x + w <= graph.width && y >= 0 && y + h <= graph.height);
    assert.ok(wire.length > 1);
    for (const [x, y] of wire) assert.ok(x >= 0 && x <= graph.width && y >= 0 && y <= graph.height);
  }

  resize(narrow, graph.width);
  const fitted = render();
  assert.equal(fitted.calls.overflow_x_scroll, undefined);
  assert.ok(fitted.kids[0].calls.w_full);
});

test("matrix shows task numbers, full descriptions and status, and delegates available actions", () => {
  const sdk = node("非常长的成员全名", 12, { owner: "t1", status: "failed" });
  const native = node("原生任务", 13, { terminal: "t2" });
  const inert = node("没有终端", 14);
  const calls = [];
  const [matrix] = new Matrix().render({}, null, { master, teams: [sdk, native, inert], actions: {
    status: task => { calls.push(["status", task]); return actions.status(task); },
    openMember: member => calls.push(["open", member]),
    menuMember: member => (event, cx) => calls.push(["menu", member, event, cx]),
  } });
  const [sdkSeat, nativeSeat, inertSeat] = matrix.kids[0].kids.filter(el => id(el)?.startsWith("seat-"));
  assert.deepEqual(calls, [["status", sdk.task], ["status", native.task], ["status", inert.task]]);
  assert.ok(texts(sdkSeat).includes("#12"));
  assert.match(sdkSeat.calls.tooltip[0], /#12 非常长的成员全名 · 失败\n上级：司令\n完整任务描述/);
  assert.deepEqual(sdkSeat.kids[0].kids[1].calls.tooltip, ["失败"]);
  sdkSeat.calls.on_click[0]();
  assert.equal(nativeSeat.calls.on_mouse_down[0], "right");
  nativeSeat.calls.on_mouse_down[1]("event", "cx");
  assert.deepEqual(calls.slice(3), [["open", sdk], ["menu", native, "event", "cx"]]);
  assert.equal(inertSeat.calls.on_click, undefined);
  assert.equal(inertSeat.calls.on_mouse_down, undefined);
});


test("P1 matrix renders current membership and historical deliveries without historical controls", () => {
  const history = node("history", 3, { owner: "t1", id: "old", historical: true, member: "甲" });
  const current = node("current", 4, { owner: "t1", id: "new", member: "甲", memberId: "alice",
    managerId: "leader2", memberState: "standby", standbyReason: "assigned", assignable: true });
  const teams = [node("old-leader", 1, { agent: "leader" }, [history]),
    node("new-leader", 2, { agent: "leader" }, [current])];
  const [matrix] = new Matrix().render({}, null, { master, teams, actions });
  const find = (el, key) => id(el) === key ? el : el.kids.map(k => typeof k === "string" ? null : find(k, key)).find(Boolean);
  const old = find(matrix, "seat-history"), now = find(matrix, "seat-current");
  assert.match(old.calls.tooltip[0], /历史交付（只读）/);
  assert.equal(old.calls.on_mouse_down, undefined);
  assert.ok(old.calls.on_click);
  assert.match(now.calls.tooltip[0], /负责人 leader2 · 本队待命（留队） · 可调配/);
  assert.ok(now.calls.on_mouse_down);
});
