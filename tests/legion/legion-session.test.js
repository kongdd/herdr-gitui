import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

let agents = [], terminals = [], spaces = [], focused, agentCalls = 0;
const calls = [];
globalThis.legionTest = {
  agents: () => { agentCalls++; return agents; }, terminals: () => terminals,
  spaces: () => spaces, focused: () => focused,
  run: (...args) => calls.push(["run", ...args]),
  menu: (...args) => (...event) => calls.push(["menu", ...args, ...event]),
  helper: (...args) => calls.push(["helper", ...args]),
  discussion: task => calls.push(["discussion", task]), sdk: task => calls.push(["sdk", task]),
};
const mocks = {
  herdr: "export const { agents, terminals, spaces, focused, run } = globalThis.legionTest;",
  "../agents/address.js": "export const addressMenu = globalThis.legionTest.menu, openHelper = globalThis.legionTest.helper;",
  "../discussion/discussion.js": "export const openDiscussion = globalThis.legionTest.discussion;",
  "../tasks/task-ui.js": "export const showSdkTask = globalThis.legionTest.sdk;",
  "gpui-kit": "export const div = () => {}, svg = () => {};",
  "gpui-base": "export const h_flex = () => {};",
};
registerHooks({ resolve(name, context, next) {
  if (!Object.hasOwn(mocks, name)) return next(name, context);
  return { url: `data:text/javascript,${encodeURIComponent(mocks[name])}`, shortCircuit: true };
} });
const { currentSession, memberActions } = await import("../../mods/gitui/legion/session.js");

test("selects the active root and its snapshot, excluding native helpers", () => {
  spaces = [{ id: "s", active: true }];
  agents = [{ address: "a", space: "s", app: "pi" }, { address: "b", space: "s", program: { key: "pi" } },
    { address: "c", space: "s", app: "pi", focused: true }];
  terminals = [{ address: "b", state: "live", labels: { "gitui.children": JSON.stringify({ session: "one", children: [] }) } },
    { address: "c", labels: { "pi.lite.native": true } }];
  focused = { terminal: "b" };
  const result = currentSession();
  assert.equal(result.master.address, "b");
  assert.deepEqual(result.roots.map(a => a.address), ["a", "b"]);
  assert.equal(result.session, "b:one");
  assert.equal(result.all.get("b"), terminals[0]);
  agents = [];
  assert.equal(currentSession().master, undefined);
});

test("actions preserve routing and use one agent snapshot for statuses", () => {
  const master = { address: "a" };
  agents = [{ address: "t2", status: "idle" }];
  terminals = [{ address: "a", state: "live", labels: { "gitui.children": JSON.stringify({ session: "s1", children: [
    { n: 1, agent: "worker", status: "running", task: "work", terminal: "t2" },
  ] }) } }, { address: "t2", parent: "a", state: "live" }];
  calls.length = 0; agentCalls = 0;
  const actions = memberActions(master, "space");
  const native = { n: 1, terminal: "t2", session: "s1", status: "running" };
  const sdk = { owner: "a", status: "pending" };
  assert.equal(actions.status(native).label, "待命");
  assert.equal(actions.status(sdk).label, "排队中");
  assert.equal(actions.status({ ...sdk, status: "running", lastActivity: 1 }).label, "长时间无活动");
  assert.equal(agentCalls, 1);
  actions.openMaster(); actions.menuMaster("event", "cx");
  actions.openMember({ task: native, address: "a" });
  actions.openMember({ task: sdk });
  const room = { ...sdk, room: "room" };
  actions.openMember({ task: room });
  actions.menuMember({ task: sdk })("event", "cx");
  assert.deepEqual(calls, [["run", "agent.focus", { terminal: "a" }], ["menu", "a", "event", "cx"],
    ["helper", terminals[1], "space"], ["sdk", sdk], ["discussion", room], ["menu", "a", sdk, "event", "cx"]]);
  actions.openMember({ task: { ...native, session: "stale" }, address: "a" });
  assert.equal(calls.length, 6);
});
