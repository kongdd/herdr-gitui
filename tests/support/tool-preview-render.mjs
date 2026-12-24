// Standalone render fixture: no Herdr process, session or UI is opened.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
const ids = new Map();
function node() {
  const target = { kids: [] };
  const el = new Proxy(target, { get(row, key) {
    if (key === "child") return value => (row.kids.push(value), el);
    if (key === "children") return values => (row.kids.push(...values), el);
    if (key === "when") return (condition, fn) => condition ? fn(el) : el;
    if (key === "id") return value => (ids.set(value, row), el);
    return (...args) => (row[key] = args[0], el);
  } });
  return el;
}
globalThis.node = node;
globalThis.handle = () => ({});
globalThis.localStorage = { getItem: () => null, setItem() {} };
const mocks = {
  herdr: "export const settings = () => ({zoom: 1}); export const openOverlay = () => {};",
  "gpui-kit": "export const div = globalThis.node, svg = globalThis.node;",
  "gpui-base": "export const h_flex = globalThis.node, v_flex = globalThis.node; export const ScrollHandle = {new: () => globalThis.handle()}; export const TextView = {};",
};
registerHooks({ resolve(name, ctx, next) {
  return Object.hasOwn(mocks, name) ? { url: "data:text/javascript," + encodeURIComponent(mocks[name]), shortCircuit: true } : next(name, ctx);
} });
const { TaskChat } = await import("../../mods/gitui/tasks/task-chat.js");
const calls = JSON.parse(process.argv[2]).map((call, i) => ({ ...call, number: i + 1 }));
const chat = new TaskChat();
chat.expanded.add(1);
chat.tools({ accent: "#000000", muted: "#000000", dim: "#000000", blocked: "#000000", foreground: "#000000" }, calls);
for (const call of calls) {
  const detail = call.command || call.args;
  const row = ids.get(`sdk-command-${call.number}`);
  if (!detail) { assert.equal(row, undefined); continue; }
  assert.equal(row.tooltip, detail);
  assert.equal(row.kids[0], detail.replace(/\s+/g, " "));
  assert.ok(Object.hasOwn(row, "truncate"));
}
