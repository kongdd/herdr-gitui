import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const mocks = {
  "gpui-kit": "export const div = globalThis.treeElement, svg = globalThis.treeElement;",
  "gpui-base": "export const h_flex = globalThis.treeElement, v_flex = globalThis.treeElement;",
  herdr: "export const openOverlay = () => {};",
};
globalThis.treeElement = () => {
  const data = { children: [], props: {} };
  const el = new Proxy({}, { get(_, name) {
    if (name === "data") return data;
    return (...args) => {
      if (name === "child") data.children.push(args[0]);
      else if (name === "when") { if (args[0]) args[1](el); }
      else data.props[name] = args.length === 1 ? args[0] : args;
      return el;
    };
  } });
  return el;
};
registerHooks({ resolve(name, context, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, context);
  return { url: `data:text/javascript,${encodeURIComponent(mocks[name])}`, shortCircuit: true };
} });
const { default: Tree } = await import("../../mods/gitui/legion/tree.js");
const { workerStatus } = await import("../../mods/gitui/shared/worker-status.js");

const t = { foreground: "#111111", muted: "#555555", dim: "#888888", blocked: "#AA3311" };
const rows = tree => tree.data.children.map(row => row.data.props.id);
const find = (el, id) => typeof el !== "string" && (el.data.props.id === id ? el : el.data.children
  .map(child => find(child, id)).find(Boolean));
const texts = el => typeof el === "string" ? el : el.data.children.map(texts).join(" ");
const node = (key, n, children = [], task = {}) => ({ key, children, hiddenDone: 0, task: {
  n, owner: "t1", agent: "worker", status: "running", member: key, task: "阅读\n材料", ...task,
} });

function setup(teams) {
  const tree = new Tree();
  const opened = [], menus = [];
  const actions = {
    status: task => workerStatus(task.status),
    openMember: member => opened.push(member),
    menuMember: member => () => menus.push(member),
  };
  const render = (session = "s1") => tree.render(t, null, { session, teams, actions })[0];
  return { render, opened, menus };
}

test("folding uses the node key, leaves other branches intact, and resets on a session change", () => {
  const child = node("a:s1:2", 2);
  const leader = node("a:s1:1", 1, [child]);
  const other = node("b:s1:1", 1, [node("b:s1:2", 2)]);
  const { render, opened, menus } = setup([leader, other]);
  const tree = render();
  assert.equal(tree.data.props.id, "swarm-tree");
  assert.ok(tree.data.props.overflow_y_scroll);
  assert.deepEqual(rows(tree), ["seat-a:s1:1", "seat-a:s1:2", "seat-b:s1:1", "seat-b:s1:2"]);
  const seat = find(tree, "seat-a:s1:1").data.props;
  const fold = find(tree, "fold-a:s1:1").data.props;
  let stopped = false, notifications = 0;
  fold.on_click(null, { stop_propagation: () => { stopped = true; }, notify: () => { notifications++; } });
  if (!stopped) seat.on_click();
  assert.deepEqual(opened, []);
  assert.equal(notifications, 1);
  assert.deepEqual(rows(render()), ["seat-a:s1:1", "seat-b:s1:1", "seat-b:s1:2"]);
  assert.deepEqual(rows(render("s2")), rows(tree));
  seat.on_click();
  const [, menu] = find(tree, "seat-a:s1:2").data.props.on_mouse_down;
  menu();
  assert.deepEqual(opened, [leader]);
  assert.deepEqual(menus, [child]);
});

test("deep rows retain usable width and describe their actual manager and alert state", () => {
  let team = node("leaf", 10, [], { status: "failed" });
  for (let n = 9; n >= 1; n--) team = node(`level-${n}`, n, [team]);
  const tree = setup([team]).render();
  const leaf = find(tree, "seat-leaf");
  const width = el => el.data.children[0].data.props.w;
  assert.equal(width(leaf), width(find(tree, "seat-level-5")));
  assert.ok(width(leaf) <= 65);
  assert.match(texts(leaf), /↑#9 · 阅读 材料/);
  assert.match(texts(leaf), /失败/);
  assert.equal(leaf.data.props.bg, t.blocked + "18");
  assert.match(leaf.data.props.tooltip, /上级：#9 level-9\n阅读\n材料/);
});

test("non-addressable members show status without attaching controls", () => {
  const tree = setup([node("offline", 1, [], { owner: undefined })]).render();
  const seat = find(tree, "seat-offline").data.props;
  assert.equal(seat.on_click, undefined);
  assert.equal(seat.on_mouse_down, undefined);
});

test("an empty roster leaves rendering to the outer view", () => {
  assert.deepEqual(new Tree().render(t, null, { session: "s", teams: [] }), []);
});
