import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, layout, notify, openOverlay, panes, run, setShared, shared, terminals } from "herdr";
import { controlTask, transferTask } from "../discussion/discussion-client.js";
import { transferOptions } from "./transfer.js";
import { isDead, isOldResult, memberRows, piChildren, piSnapshot } from "./pi-children.js";
import { archiveCheck, archiveKey, archiveSuggestions, completeSdkSnapshot, closedKey, markedResult, resultKey, taskKey } from "./archive.js";
import { completedView } from "./completed.js";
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

const active = task => task.status === "pending" || task.status === "running";
const cleanupKey = task => active(task) ? taskKey(task) : `${taskKey(task)}/${task.lastActivity ?? "ended"}`;
const canceledKey = task => `${taskKey(task)}/canceling`;
// A cancellation receipt cannot dismiss a successful result from a later run.
const dismissed = (closed, task) => markedResult(closed, task)
  || (task.status !== "completed" && closed.has(canceledKey(task)));
const sameResult = (a, b) => a.n === b.n && resultKey(a) === resultKey(b);

export function archiveCandidates(owner, all, snapshot = piSnapshot(all.get(owner)), tasks) {
  const rows = tasks ?? piChildren(all.get(owner), all, snapshot);
  return archiveSuggestions(snapshot, rows, shared) ?? [];
}

function saveArchive(rows) {
  setShared(archiveKey, [...new Set([...(shared(archiveKey) ?? []), ...rows.map(resultKey)])]);
  const { owner, session } = rows[0];
  setShared(completedKey(owner, session), false);
}

export function archiveSelected(selected) {
  if (!selected.length || selected.some(row => row.reorganization)) return;
  const all = new Map(terminals().map(t => [t.address, t]));
  const key = task => `${resultKey(task)}/${task.n}`;
  const current = new Set(archiveCandidates(selected[0].owner, all).map(key));
  if (!selected.every(row => current.has(key(row)))) {
    notify({ title: "归档成员", body: "成员状态已变化，未归档。请重新核对名单。", level: "error" });
    return;
  }
  saveArchive(selected);
}

export function archivedTasks(tasks) {
  const archived = new Set(shared(archiveKey));
  return memberRows(tasks).filter(task => task.owner && !active(task) && (task.reorganization ? task.memberState === "archived" : markedResult(archived, task)));
}

export function visibleArchiveTasks(tasks) {
  const archived = archivedTasks(tasks);
  tasks = tasks.filter(task => !(task.reorganization && task.memberState === "archived"));
  if (!archived.length) return tasks;
  const hidden = new Set();
  const canArchive = archiveCheck(tasks);
  for (const row of archived) {
    if (row.reorganization || !canArchive(row)) continue;
    for (const n of row.memberHistory ?? [row.n]) hidden.add(JSON.stringify([row.owner, row.session, n]));
  }
  return tasks.filter(task => !hidden.has(JSON.stringify([task.owner, task.session, task.n])));
}

export function archiveMember(selected) {
  if (selected.reorganization) return;
  const all = new Map(terminals().map(t => [t.address, t]));
  const tasks = piChildren(all.get(selected.owner), all);
  const row = memberRows(tasks).find(t => t.owner && sameResult(t, selected));
  if (!completeSdkSnapshot(piSnapshot(all.get(selected.owner)), tasks) || !archiveCheck(tasks)(row)) {
    notify({ title: "归档成员", body: "只能归档已结束且没有下属的独立 SDK 成员。", level: "error" });
    return;
  }
  saveArchive([row]);
}

export function restoreMember(selected) {
  if (selected.reorganization) return;
  const all = new Map(terminals().map(t => [t.address, t]));
  const tasks = piChildren(all.get(selected.owner), all);
  const row = archivedTasks(tasks).find(t => sameResult(t, selected));
  if (!row) return;
  setShared(archiveKey, (shared(archiveKey) ?? []).filter(key => key !== resultKey(row) && key !== taskKey(row)));
}

// Both panels hide dismissed results. History and resume handles still belong to Pi.
export function sidebarTasks(tasks) {
  tasks = visibleArchiveTasks(tasks);
  if (!tasks.length) return tasks;
  const closed = new Set(shared(closedKey));
  const hiddenHistory = new Set();
  for (const row of memberRows(tasks)) {
    if (active(row) || !dismissed(closed, row) || !row.memberHistory) continue;
    for (const n of row.memberHistory) hiddenHistory.add(JSON.stringify([row.owner, row.session, n]));
  }
  return tasks.filter(task => !task.owner || active(task) || (!dismissed(closed, task)
    && !hiddenHistory.has(JSON.stringify([task.owner, task.session, task.n]))));
}

// Expansion belongs to one publisher session, never a global preference.
const completedKey = (owner, session) => `gitui.agents.completedExpanded.${JSON.stringify([owner, session])}`;

export function completedTasks(tasks, snapshot) {
  const row = tasks.find(task => task.owner);
  // An SDK archive can also come from Pi. Expand only for the roster the user saw.
  const archived = snapshot?.reorg && [...snapshot.children, ...(Array.isArray(snapshot.members) ? snapshot.members : [])]
    .filter(m => m?.memberState === "archived" && m.memberId).map(m => m.memberId);
  const expansion = archived?.length ? [...new Set(archived)].sort().join(",") : true;
  const expanded = !!row && shared(completedKey(row.owner, row.session)) === expansion;
  return { ...completedView(tasks, expanded), expanded, expansion, owner: row?.owner, session: row?.session };
}

export function toggleCompleted({ owner, session, expanded, expansion = true }) {
  if (owner && session) setShared(completedKey(owner, session), expanded ? false : expansion);
}

// Dynamic reports are separate jobs. A leader's cleanup only follows static team edges.
const cleanupParent = task => task?.transferred === true ? undefined : task?.parentId;

function reportsByParent(tasks) {
  const reports = new Map();
  for (const task of tasks) {
    const parentId = cleanupParent(task);
    if (!parentId) continue;
    if (!reports.has(parentId)) reports.set(parentId, []);
    reports.get(parentId).push(task);
  }
  return reports;
}

function includeReports(ids, tasks) {
  const reports = reportsByParent(tasks);
  for (const id of ids) for (const task of reports.get(id) ?? []) ids.add(task.id);
  return ids;
}

function leavesFirst(tasks, rows) {
  const reports = reportsByParent(rows);
  const selected = new Set(tasks.map(task => task.id));
  const seen = new Set(), ordered = [];
  function visit(task) {
    if (seen.has(task.id)) return;
    seen.add(task.id);
    for (const report of reports.get(task.id) ?? []) visit(report);
    if (selected.has(task.id)) ordered.push(task);
  }
  for (const task of [...tasks].reverse()) visit(task);
  return ordered;
}

function sdkChildren(address, all, manager) {
  const tasks = piChildren(all.get(address), all).filter(task => task.owner === address);
  if (!manager) return tasks;
  const rows = tasks.filter(task => task.session === manager.session);
  if (manager.owner !== address || !rows.some(t => t.id === manager.id && t.n === manager.n)) return [];
  const branch = includeReports(new Set([manager.id]), rows);
  branch.delete(manager.id);
  return rows.filter(task => branch.has(task.id));
}

// Canceling a manager or discussion also stops its live reports or peers.
function safeTargets(tasks, eligible) {
  const protectedIds = new Set(), protectedRooms = new Set();
  for (const task of tasks) {
    if (!active(task) || eligible(task)) continue;
    if (task.room) protectedRooms.add(task.room);
    protectedIds.add(task.id);
  }
  const byId = new Map(tasks.map(task => [task.id, task]));
  for (const id of protectedIds) {
    const parent = cleanupParent(byId.get(id));
    if (parent) protectedIds.add(parent);
  }
  return tasks.filter(task => eligible(task) && (!active(task)
    || (!protectedIds.has(task.id) && !protectedRooms.has(task.room)))).map(cleanupKey);
}

function deadTargets(tasks, snapshot) {
  // Native terminals have no atomic inactivity check; killing one can destroy new work.
  // This explicit action may also dismiss old results without canceling them.
  const now = Date.now();
  return safeTargets(tasks, task => (!snapshot || snapshot.includes(cleanupKey(task)))
    && (isDead(task, now) || isOldResult(task, now)));
}

export function openAddressMenu(address, manager) {
  const all = terminals();
  const byAddress = new Map(all.map(t => [t.address, t]));
  const root = byAddress.get(address);
  const parent = !manager && root?.state === "live" ? root.parent : undefined;
  const tab = manager || parent ? null : panes().find(p => p.terminal === address)?.tab;
  const children = manager ? [] : subagents(address, all);
  const tasks = sidebarTasks(sdkChildren(address, byAddress, manager));
  const sdk = tasks.map(cleanupKey);
  const dead = deadTargets(tasks);
  const members = manager && piChildren(root, byAddress);
  const current = manager && memberRows(members).find(t => t.session === manager.session
    && t.id === manager.id && t.n === manager.n);
  const snapshot = piSnapshot(root);
  const reorganization = snapshot && Object.hasOwn(snapshot, "reorg") && (!manager || current?.memberId)
    ? { owner: address, session: snapshot.session, memberId: current?.memberId } : undefined;
  const archivable = !reorganization && manager && completeSdkSnapshot(piSnapshot(root), members) && archiveCheck(members)(current);
  const transfer = manager && transferOptions(manager, current, members);
  if (manager && !sdk.length && !archivable && !transfer && !reorganization) return showSdkTask(manager);
  // Address or details row, both cleanup actions, and any rows specific to this member.
  const rows = 3 + Number(Boolean(reorganization)) + Number(Boolean(archivable)) + Number(Boolean(parent || tab)) + Number(!manager && address.includes("/"));
  const transferRows = transfer ? 1 + Number(transfer.expectedParentId !== null) + Math.min(transfer.leaders.length, 5) : 0;
  openOverlay({
    mod: "gitui", kind: "popup", width: transfer ? 278 : 202, height: (rows + transferRows) * 31 + 10,
    props: { hcAddress: address, parent, tab, children, sdk, manager, dead, archivable, transfer, reorganizationMenu: reorganization },
  });
}

export function transferMember(task, payload, cx) {
  cx.spawn(async () => {
    try {
      await transferTask(task, payload);
      notify({ title: "管理权转交", body: "Pi 已确认；组织树将随任务状态更新。", level: "info" });
    } catch (error) {
      notify({ title: "管理权转交", body: error?.message ?? String(error), level: "error" });
    }
  }, { owner: null });
}

export function closeSubagents({ hcAddress, children, sdk, manager, dead }, cx, deadOnly = false) {
  const all = terminals();
  // Never include a new child, a replacement session, or the selected agent itself.
  const byAddress = new Map(all.map(t => [t.address, t]));
  const available = sdkChildren(hcAddress, byAddress, manager);
  const live = new Set(subagents(hcAddress, all));
  if (deadOnly) {
    children = [];
    sdk = deadTargets(available, dead ?? []);
  } else {
    const selected = new Set(sdk);
    sdk = safeTargets(available, task => selected.has(cleanupKey(task)));
  }
  for (const terminal of [...children].reverse()) {
    if (live.has(terminal)) run("terminal.kill", { terminal });
  }
  if (!sdk?.length) return;

  const selected = new Set(sdk);
  const tasks = available.filter(task => selected.has(cleanupKey(task)));
  if (!tasks.length) return;
  const ended = tasks.filter(task => !active(task));
  if (ended.length) hideSdk(ended);
  const running = tasks.filter(active);
  if (running.length) cx.spawn(() => cancelSdk(running, deadOnly, { hcAddress, manager, sdk, available }), { owner: null });
}

function hideSdk(tasks) {
  if (!tasks.length) return;
  const all = terminals(), byAddress = new Map(all.map(t => [t.address, t]));
  const closed = new Set(shared(closedKey));
  for (const task of tasks) closed.add(active(task) ? canceledKey(task) : resultKey(task));
  const current = all.flatMap(t => piChildren(t, byAddress).filter(c => c.owner));
  for (const row of memberRows(current)) {
    if (active(row) || !dismissed(closed, row) || !row.memberHistory) continue;
    for (const task of current) {
      if (task.owner === row.owner && task.session === row.session && row.memberHistory.includes(task.n) && !active(task))
        closed.add(resultKey(task));
    }
  }
  // A missing publisher or a truncated label does not revoke a dismissal.
  setShared(closedKey, [...closed]);
}

async function cancelSdk(running, deadOnly, { hcAddress, manager, sdk, available }) {
  const currentTargets = () => {
    const all = new Map(terminals().map(t => [t.address, t]));
    const tasks = sdkChildren(hcAddress, all, manager);
    const selected = new Set(sdk);
    return new Set(deadOnly ? deadTargets(tasks, sdk) : safeTargets(tasks, task => selected.has(cleanupKey(task))));
  };
  if (deadOnly) {
    let failed = 0;
    // cancel-dead rejects any cancelable descendant, including another dead task.
    for (const task of leavesFirst(running, available)) {
      if (!currentTargets().has(taskKey(task))) continue;
      try {
        await controlTask(task, "cancel-dead");
        hideSdk([task]);
      } catch { failed++; }
    }
    if (failed) notify({ title: "Close Subagents", body: `${failed} 项取消未确认，请核查任务状态。`, level: "error" });
    return;
  }
  // Pi cancels a manager's reports and an entire discussion through a single seat.
  const ids = new Set(running.map(task => task.id));
  const rooms = new Set();
  const targets = running.filter(task => {
    if (ids.has(cleanupParent(task)) || rooms.has(task.room)) return false;
    if (task.room) rooms.add(task.room);
    return true;
  });
  // Bound remote CLI launches even when the shared SDK pool is full.
  let failed = 0;
  for (let i = 0; i < targets.length; i += 4) {
    const safe = currentTargets();
    const batch = targets.slice(i, i + 4).filter(task => safe.has(taskKey(task)));
    const results = await Promise.allSettled(batch.map(task => controlTask(task, "cancel-snapshot",
      running.filter(other => other.owner === task.owner && other.session === task.session).map(other => other.id))));
    const confirmed = batch.filter((_, index) => results[index].status === "fulfilled");
    const ids = new Set(confirmed.map(task => task.id));
    const confirmedRooms = new Set(confirmed.map(task => task.room).filter(Boolean));
    for (const task of running) if (confirmedRooms.has(task.room)) ids.add(task.id);
    includeReports(ids, available);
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
