import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, layout, notify, openOverlay, panes, run, setShared, shared, terminals } from "herdr";
import { controlTask } from "../discussion/discussion-client.js";
import { isDead, piChildren } from "./pi-children.js";
import { showSdkTask } from "../tasks/task-ui.js";

// Only hide Spaces when it shares a vertical split with Agents.
function spacesPanel(node) {
  const children = node?.children ?? [];
  if (node?.type === "column" && children.some(child => child.id === "agents")) {
    return children.find(child => child.id === "spaces");
  }
  for (const child of children) {
    const panel = spacesPanel(child);
    if (panel) return panel;
  }
}

export function agentControls(t) {
  const button = (id, label, icon, size, action) => h_flex().id(`gitui-agents-${id}`).size(26).flex_none()
    .items_center().justify_center().rounded(7).cursor_pointer()
    .text_color(t.dim).hover(el => el.bg(t.hover).text_color(t.foreground))
    .tooltip(label).accessibility_label(label)
    .on_mouse_down("left", (_, cx) => cx.stop_propagation())
    .on_click(action).child(svg(`mods/${icon}.svg`).size(size).flex_none());

  const grouped = shared("agents.sort") === "grouped";
  const sort = button("sort", grouped ? "Spaces → Agents" : "Agents → Spaces",
    grouped ? "workspace-chrome/layers" : "workspace-chrome/clock", 15,
    () => setShared("agents.sort", grouped ? "priority" : "grouped"));

  // Match the clock's visible diameter: search and zoom have more padding in their SVGs.
  const search = button("search", "Search tabs", "workspace-chrome/search", 19,
    () => run("mod.open", { name: "picker" }));
  const controls = [sort, search];
  const spaces = spacesPanel(layout());
  if (spaces) {
    const label = spaces.hidden ? "Restore Spaces" : "Maximize Agents";
    const icon = spaces.hidden ? "pane/unzoom" : "pane/zoom";
    controls.push(button("zoom", label, icon, 16, () => run("layout.toggle", { id: spaces.id })));
  }
  return h_flex().items_center().children(controls);
}

// Commands reach shown copies only. Tabs takes over when the sidebar is hidden.
function showsAgents(node) {
  return !node.hidden && (node.id === "agents" || node.children?.some(showsAgents));
}

export function paste(cx, list) {
  if (!list && showsAgents(layout())) return;
  const address = list?.rowAddresses?.get(list.hovered);
  if (address) cx.write_to_clipboard(address);
  else if (focused()?.terminal) run("terminal.paste");
}

// Capture the clicked row, not the focused terminal. Remote addresses include the machine.
export function addressMenu(address, manager) {
  return (_event, cx) => {
    if (!address) return;
    cx.stop_propagation();
    openAddressMenu(address, manager);
  };
}

const opening = new Map();
const attach = ["hc", "attach", "--history", "1000"];

// Herdr wraps argv in an interactive shell. Match the target, never the editable tab title.
function attachedHelper({ address, argv }) {
  if (!argv || !attach.every((arg, i) => argv.at(i - attach.length - 1) === arg)) return;
  return address.slice(0, address.lastIndexOf("/") + 1) + argv.at(-1);
}

export function syncHelperViews(all, now) {
  if (!opening.size) return;
  const mounted = new Set(panes().map(p => p.terminal));
  for (const t of all) {
    if (mounted.has(t.address)) opening.delete(attachedHelper(t));
  }
  for (const [address, deadline] of opening) {
    if (now >= deadline) opening.delete(address);
  }
}

// The tab owns only an hc client. Closing it (including Cmd-W) detaches from Pi.
export function openHelper(child, space) {
  const terminal = child.address;
  const all = panes();
  if (all.some(p => p.terminal === terminal)) return run("pane.focus", { terminal });
  const id = terminal.split("/").at(-1);
  if (!child.labels?.["pi.lite.native"] || !/^t[0-9a-z]+$/.test(id) || !space)
    return run("terminal.peek", { terminal });

  const clients = new Set(terminals().filter(t => attachedHelper(t) === terminal).map(t => t.address));
  const view = all.find(p => clients.has(p.terminal));
  if (view) {
    opening.delete(terminal);
    return run("pane.focus", { pane: view.pane });
  }

  // Coalesce clicks until Herdr publishes the attachment. Allow retry after a failed launch.
  const now = Date.now();
  if (opening.get(terminal) > now) return;
  opening.set(terminal, now + 3000);
  run("tab.new", { space, name: `Pi · ${id}`, argv: [...attach, id] });
}

function subagents(address, all) {
  const tree = new Set([address]);
  for (const parent of tree) {
    for (const t of all) {
      if (t.parent === parent && t.state === "live") tree.add(t.address);
    }
  }
  tree.delete(address);
  return [...tree];
}

const closedKey = "gitui.agents.closedSdk";
const taskKey = task => `${task.owner}/${task.session}/${task.id}`;
const active = task => task.status === "pending" || task.status === "running";

// Dismiss results in Agents only. History and resume handles still belong to Pi.
export function sidebarTasks(tasks) {
  if (!tasks.length) return tasks;
  const closed = new Set(shared(closedKey));
  return tasks.filter(task => !task.owner || active(task) || !closed.has(taskKey(task)));
}

function sdkChildren(address, all, manager) {
  const tasks = piChildren(all.get(address), all).filter(task => task.owner === address);
  if (!manager) return tasks;
  if (!tasks.some(t => t.session === manager.session && t.id === manager.id && t.n === manager.n)) return [];
  const branch = new Set([manager.id]);
  return tasks.sort((a, b) => a.n - b.n).filter(task => {
    if (task.session !== manager.session || task.n <= manager.n || !branch.has(task.parentId)) return false;
    branch.add(task.id);
    return true;
  });
}

// Canceling a manager or discussion also stops its live reports or peers.
function deadTargets(tasks, snapshot) {
  const eligible = task => isDead(task) && (!snapshot || snapshot.includes(taskKey(task)));
  const protectedIds = new Set(), protectedRooms = new Set();
  for (const task of tasks) {
    if (!active(task) || eligible(task)) continue;
    if (task.room) protectedRooms.add(task.room);
    protectedIds.add(task.id);
  }
  for (const task of [...tasks].sort((a, b) => b.n - a.n)) {
    if (protectedIds.has(task.id) && task.parentId) protectedIds.add(task.parentId);
  }
  // Native terminals have no atomic inactivity check; killing one can destroy new work.
  return tasks.filter(task => eligible(task) && (!active(task)
    || (!protectedIds.has(task.id) && !protectedRooms.has(task.room)))).map(taskKey);
}

export function openAddressMenu(address, manager) {
  const all = terminals();
  const byAddress = new Map(all.map(t => [t.address, t]));
  const root = byAddress.get(address);
  const parent = !manager && root?.state === "live" ? root.parent : undefined;
  const tab = manager || parent ? null : panes().find(p => p.terminal === address)?.tab;
  const children = manager ? [] : subagents(address, all);
  const tasks = sidebarTasks(sdkChildren(address, byAddress, manager));
  const sdk = tasks.map(taskKey);
  const dead = deadTargets(tasks);
  if (manager && !sdk.length) return showSdkTask(manager);
  // Address rows, Close Subagents and Close Subagents Dead, plus Close Agent and the remote address.
  const rows = 3 + Number(Boolean(parent || tab)) + Number(!manager && address.includes("/"));
  const height = rows * 31 + 10;
  openOverlay({
    mod: "gitui", kind: "popup", width: 202, height,
    props: { hcAddress: address, parent, tab, children, sdk, manager, dead },
  });
}

export function closeSubagents({ hcAddress, children, sdk, manager, dead }, cx, deadOnly = false) {
  const all = terminals();
  // Never include a new child, a replacement session, or the selected agent itself.
  const byAddress = new Map(all.map(t => [t.address, t]));
  const available = sdkChildren(hcAddress, byAddress, manager);
  const live = new Set(subagents(hcAddress, all));
  if (deadOnly) {
    children = [];
    sdk = deadTargets(available, dead);
  }
  for (const terminal of [...children].reverse()) {
    if (live.has(terminal)) run("terminal.kill", { terminal });
  }
  if (!sdk?.length) return;

  const selected = new Set(sdk);
  const tasks = available.filter(task => selected.has(taskKey(task)));
  if (!tasks.length) return;
  const ended = tasks.filter(task => !active(task));
  if (ended.length) hideSdk(ended);
  const running = tasks.filter(active);
  if (running.length) cx.spawn(() => cancelSdk(running, deadOnly), { owner: null });
}

function hideSdk(tasks) {
  const all = terminals(), byAddress = new Map(all.map(t => [t.address, t]));
  const closed = new Set(shared(closedKey));
  for (const task of tasks) closed.add(taskKey(task));
  const current = all.flatMap(t => piChildren(t, byAddress).filter(c => c.owner).map(taskKey));
  setShared(closedKey, current.filter(key => closed.has(key)));
}

async function cancelSdk(running, deadOnly) {
  // Pi cancels a manager's reports and an entire discussion through a single seat.
  const ids = new Set(running.map(task => task.id));
  const rooms = new Set();
  const targets = running.filter(task => {
    if (ids.has(task.parentId) || rooms.has(task.room)) return false;
    if (task.room) rooms.add(task.room);
    return true;
  });
  // Bound remote CLI launches even when the shared SDK pool is full.
  let failed = 0;
  for (let i = 0; i < targets.length; i += 4) {
    const batch = targets.slice(i, i + 4);
    const results = await Promise.allSettled(batch.map(task => controlTask(task, deadOnly ? "cancel-dead" : "cancel")));
    const confirmed = batch.filter((_, index) => results[index].status === "fulfilled");
    const ids = new Set(confirmed.map(task => task.id));
    const confirmedRooms = new Set(confirmed.map(task => task.room).filter(Boolean));
    for (const task of [...running].sort((a, b) => a.n - b.n)) {
      if (ids.has(task.parentId) || (task.room && confirmedRooms.has(task.room))) ids.add(task.id);
    }
    hideSdk(running.filter(task => ids.has(task.id)));
    failed += results.filter(r => r.status === "rejected").length;
  }
  if (failed) notify({ title: "Close Subagents", body: `${failed} 项取消未确认，请核查任务状态。`, level: "error" });
}

export function closeAgent({ hcAddress, parent, tab }) {
  // A helper may have no pane, or share a tab with its parent.
  if (parent) {
    if (terminals().some(t => t.address === hcAddress && t.parent === parent && t.state === "live"))
      run("terminal.kill", { terminal: hcAddress });
  } else if (tab && panes().some(p => p.tab === tab && p.terminal === hcAddress)) {
    run("tab.close", { id: tab });
  }
}
