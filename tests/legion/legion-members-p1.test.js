import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { readRoster } from "../../mods/gitui/legion/roster.js";
import { piChildren } from "../../mods/gitui/agents/pi-children.js";
import { chart } from "../../mods/gitui/legion/command/graph.js";
import { matrixLayout } from "../../mods/gitui/legion/matrix-layout.js";

const owner = { address: "host/t1", state: "live" };
const all = new Map([[owner.address, owner]]);
const task = (n, id, memberId, extra = {}) => ({ n, id, memberId, backend: "sdk", agent: "worker", status: "completed", task: "交付", ...extra });
const member = (memberId, managerId = null, extra = {}) => ({ memberId, member: memberId, agent: "worker", managerId,
  memberState: managerId ? "standby" : "available", assignable: true, ...extra });
const read = (snapshot, history) => readRoster(owner.address, all, snapshot, undefined, history);
const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.children)]);

test("unassigned members are seats only; assignment retains the identity key", () => {
  const snapshot = { session: "s1", children: [], members: [member("m1"), member("m1"), null, { memberId: "bad" }] };
  const before = read(snapshot);
  assert.equal(before.tasks.length, 0);
  assert.equal(piChildren(owner, all, snapshot).length, 0);
  assert.equal(before.members.length, 1);
  assert.equal(before.members[0].id, undefined);
  assert.equal(before.members[0].n, undefined);
  const after = read({ ...snapshot, children: [task(1, "t1", "m1")] });
  assert.equal(after.members.length, 1);
  assert.equal(after.teams[0].key, before.teams[0].key);
  assert.equal(after.tasks.length, 1);
  assert.notEqual(read({ ...snapshot, session: "s2" }).teams[0].key, before.teams[0].key);
});

test("standby descendants survive completed folding and unknown managers stay detached", () => {
  const snapshot = { session: "s", children: [task(1, "leader", "lead", { agent: "leader" })],
    members: [member("child", "leader"), member("orphan", "missing"), member("pool")] };
  const result = read(snapshot, () => ({ tasks: [], count: 1 }));
  assert.deepEqual(result.teams[0].children.map(node => node.task.memberId), ["child"]);
  assert.equal(flatten(result.teams).length, 4);
  const graph = chart(owner.address, result.teams, 348, new Set());
  const orphan = graph.boxes.find(box => box.task.memberId === "orphan");
  assert.deepEqual(orphan.wire, []);
  assert.equal(graph.byNumber.has(undefined), false);
  assert.equal(matrixLayout(owner.address, result.teams, 348).byNumber.has(undefined), false);
});

test("all three render paths leave taskless members noninteractive", async () => {
  function element() {
    const node = { kids: [], calls: {} };
    return new Proxy(node, { get(target, key, proxy) {
      if (key in target) return target[key];
      return (...args) => {
        if (key === "child") node.kids.push(args[0]);
        else if (key === "children") node.kids.push(...args[0]);
        else if (key === "when") { if (args[0]) args[1](proxy); }
        else node.calls[key] = args;
        return proxy;
      };
    } });
  }
  globalThis.memberTestElement = element;
  const mocks = {
    "gpui-base": "export const h_flex = globalThis.memberTestElement, v_flex = h_flex;",
    "gpui-kit": "export const div = globalThis.memberTestElement, svg = div;",
    herdr: "export const openOverlay = () => {}, settings = () => ({ zoom: 1 });",
  };
  registerHooks({ resolve(name, context, next) {
    return Object.hasOwn(mocks, name) ? { url: `data:text/javascript,${encodeURIComponent(mocks[name])}`, shortCircuit: true } : next(name, context);
  } });
  const { default: Tree } = await import("../../mods/gitui/legion/tree.js");
  const { default: Matrix } = await import("../../mods/gitui/legion/matrix.js");
  const { seat } = await import("../../mods/gitui/legion/command/seats.js");
  const teams = read({ session: "s", children: [], members: [member("甲")] }).teams;
  // Use a valid SDK identifier while retaining the display name.
  const node = read({ session: "s", children: [], members: [{ ...member("m1"), member: "甲" }] }).teams[0];
  assert.equal(teams.length, 0);
  const actions = { status: () => ({ label: "未知", color: "dim", symbol: "?" }), openMember() {}, menuMember() {} };
  const views = [new Tree().render({}, null, { session: "s", teams: [node], actions })[0],
    new Matrix().render({}, null, { master: owner, teams: [node], actions })[0],
    seat({}, { ...node, x: 0, y: 0, w: 100, h: 44, compact: false }, false, () => {}, actions)];
  function walk(el) { return el && typeof el === "object" && el.kids ? [el, ...el.kids.flatMap(walk)] : []; }
  for (const view of views) {
    const nodes = walk(view);
    const card = nodes.find(el => el.calls.id?.[0]?.startsWith("seat-"));
    assert.ok(card);
    assert.equal(card.calls.on_click, undefined);
    assert.equal(card.calls.on_mouse_down, undefined);
    assert.doesNotMatch(JSON.stringify(nodes.map(el => [el.kids.filter(x => typeof x === "string"), el.calls.tooltip])), /#undefined|undefined/);
    assert.match(JSON.stringify(nodes.map(el => el.calls.tooltip)), /共享池/);
  }
});

test("old snapshots and invalid or oversized member lists remain bounded", () => {
  assert.equal(read({ session: "s", children: [] }).members.length, 0);
  const members = Array.from({ length: 150 }, (_, i) => member(`m${i}`));
  assert.equal(read({ session: "s", children: [], members }).members.length, 128);
  assert.equal(read({ session: "s", children: [], members: [member("x", null, { assignable: false })] }).members.length, 0);
});
