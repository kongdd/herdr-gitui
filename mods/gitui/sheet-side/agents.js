import { hiddenMachines, hiddenSpaces, machineOf } from "./machines.js";
import { piChildren, piSnapshot, currentChild, memberRows, memberRowKey, seatNumber, sdkState, isDead, membershipLabel } from "../agents/pi-children.js";
import { addressMenu, completedTasks, openHelper, sidebarTasks, syncHelperViews, toggleCompleted } from "../agents/address.js";
import { showSdkTask } from "../tasks/task-ui.js";
import { sidebarRow } from "../shared/colors.js";
import { workerStatus, workerStatusIcon } from "../shared/worker-status.js";
import { div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, hc, run, notify, shared, setAgentOrder, window, layoutOptions } from "herdr";

const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
const urgency = status => rank[status] ?? 0;
const sections = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
export const groupedBySpace = () => shared("agents.sort") === "grouped";

// Keep the same title rules as the shipped Agents list.
const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

const taskTitle = s => (s ?? "").replace(/^π\s*[-–—]\s*/i, "").trim();

const appName = a => a.app || a.report?.app || a.program?.name || "";
const showApp = (app, title) => app && app.toLowerCase() !== "pi" && app.toLowerCase() !== title.toLowerCase();

function piTask(a, terminal) {
  const report = terminal?.report;
  if ((a.app || a.program?.key) !== "pi" && report?.app !== "pi") return "";
  const name = /^(working|done)$/.test(report?.state) && report.message !== "Compacting context" && report.message;
  return terminal?.labels?.["gitui.task"] || name || clean(a.title).match(/^π - (.+) - .+$/)?.[1];
}

function labelsFor(list, terminalsByAddress) {
  const leads = new Map();
  for (const pane of panes()) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  const labels = new Map();
  const groups = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const lead = many ? a : leads.get(a.tab);
    const program = lead?.program?.name;
    const live = clean(lead?.title);
    const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
    const telling = live && live !== (lead?.terminal ?? lead?.address) && live !== program && !path && !live.includes("@") && live.toLowerCase() !== lead?.program?.key;
    const message = piTask(a, terminalsByAddress.get(a.address));
    const task = message || a.pane_name;
    const fallback = tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name;
    const app = appName(a);
    const label = task || (fallback === a.address ? app : taskTitle(fallback));
    const detail = !task && /^\d+$/.test(label) ? null : label;
    const entry = { label, detail, app, message };
    labels.set(a.address, entry);
    const key = JSON.stringify([a.space, detail && detail !== app ? detail : a.space_name]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  for (const group of groups.values()) {
    if (group.length > 1) group.forEach((entry, i) => { entry.number = `#${i + 1}`; });
  }
  return labels;
}

function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

// Match sheet-side's fixed swatches when Spaces uses letter marks.
const letterColors = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };

function agentTheme(t, token, letters) {
  const color = (letters && letterColors[token]) || t[token] || token;
  return /^#[0-9a-f]{6}$/i.test(color) ? { ...t, spaceColor: color } : t;
}

function deadMark(t) {
  return div().flex_none().text_color(t.blocked).text_size(12).child("☠ Dead")
    .tooltip("Dead Subagent · 超过 15 分钟无活动");
}

function mark(t, status, compact = false) {
  if (status === "blocked") return h_flex().h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
    .bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child(compact ? "!" : "Needs you");
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === "working") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  return status === "done" ? slot.child(div().size(7).rounded_full().bg(t.done)) : slot;
}

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

export class AgentList {
  constructor(cx, persist) {
    this.persist = persist;
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    this.folded = new Set();
    this.pendingPins = new Map();
    this.writingPins = new Set();
    this.restoringPins = new Set();
    try { this.changed = JSON.parse(localStorage.getItem("agents.changed") ?? "{}"); }
    catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};

    if (persist) cx.timer.every(30000, cx => { if (window()?.visible && agents().length) cx.notify(); });
  }

  restorePins(all) {
    const stored = localStorage.getItem("agents.pendingPins");
    if (!stored) return;
    let pins;
    try { pins = JSON.parse(stored); } catch { return; }
    if (!Array.isArray(pins) || !pins.length) return;

    const live = new Map(all.filter(terminal => terminal.state === "live").map(terminal => [terminal.address, terminal]));
    // The core's label is the confirmation, even if the write was sent earlier.
    const pending = pins.filter(address => {
      if (typeof address !== "string" || !address) return false;
      const terminal = live.get(address);
      if (!terminal || terminal.labels?.["herdr.pinned"]) {
        this.restoringPins.delete(address);
        return !terminal;
      }
      if (!this.restoringPins.has(address)) {
        this.restoringPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length !== pins.length) localStorage.setItem("agents.pendingPins", JSON.stringify(pending));
  }

  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    // The feedback can expire while an older request still holds up this one.
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    // Use the same core label as terminal.pin, with a result we can check.
    // Serialize clicks on one row so a slow pin cannot overwrite a newer unpin.
    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(["label", address, `herdr.pinned=${next.pinned ? "1" : ""}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const status = a.status === "done" ? "idle" : a.status;
      const previous = this.changed[a.address];
      if ((previous?.s ?? previous?.status) === status) continue;
      this.changed[a.address] = { s: status, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const addresses = new Set(list.map(a => a.address));
    for (const [address, entry] of Object.entries(this.changed)) {
      if (!addresses.has(address) && now - entry.at > 30 * 86400000) {
        delete this.changed[address];
      }
    }
    // A fold outlives its agent only as long as the agent's age record does.
    if (this.persist) {
      const choices = helperChoices();
      const stale = Object.keys(choices).filter(a => !addresses.has(a) && !(a in this.changed));
      if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    }
    if (this.persist) localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  agentRow(t, id, address, selected, height, message) {
    this.rowAddresses.set(id, address);
    const hovered = this.hovered === id;
    if (message) height += 16;
    const row = h_flex().id(id).relative().h(height).rounded(6).flex_none().items_center().cursor_pointer()
      .when(hovered, el => el.font_bold())
      .on_hover((over, cx) => {
        if (over) this.hovered = id;
        else if (this.hovered === id) this.hovered = null;
        cx.notify();
      });
    const color = t.spaceColor;
    const bar = message ? height - (selected ? 12 : 16) : selected ? 16 : 12;
    return sidebarRow(row, t, selected, color)
      .when(message, el => el.pb(16).child(div().absolute().left(10).right(8).bottom(4).truncate()
        .text_size(11.5).text_color(t.muted).child(message)))
      .when(color, el => el.child(div().absolute().left(3).top((height - bar) / 2)
        .w(hovered ? 4 : selected ? 3 : 2).h(bar).rounded_full().bg(hovered ? color : color + "cc")));
  }

  row(t, a, { label, detail, app, number, message }, members, now, byPriority, folded, forced) {
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const duration = age(now - this.changed[a.address].at);
    const machine = machineOf(a.address);
    const full = byPriority || a.pinned || !!message;
    const title = full ? a.space_name || (message && app) || label : detail ?? (app || label);
    const badge = [showApp(app, title) && app, number].filter(Boolean).join(" ");
    const showDetail = full && detail && detail !== title && detail.toLowerCase() !== app.toLowerCase();
    const helperStatus = members.reduce((top, kid) => urgency(kid.status) > urgency(top) ? kid.status : top, null);
    const id = `agent-${a.address}`;
    return this.agentRow(t, id, a.address, a.focused, 30, showDetail && detail)
      .on_mouse_down("right", addressMenu(a.address))
      .mt(3).pl(10).pr(8).gap(5)
      .tooltip([a.space_name, number, detail !== a.space_name && detail, app, machine].filter(Boolean).join(" · "))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().flex_1().min_w(0).items_center().gap(5)
        .child(div().min_w(0).truncate().text_color(t.foreground)
          .when(this.hovered !== id && (full || a.focused), el => el.font_semibold()).child(title))
        .when(badge, el => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(badge))))
      .when(members.length > 0, el => el.child(h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
        .text_size(11.5).text_color(folded ? t[helperStatus] ?? t.dim : t.dim)
        .when(!forced, btn => btn.h(18).px(3).rounded(4).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(toggle).tooltip(folded ? "Show helpers" : "Hide helpers"))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11))
        .when(folded || members.some(k => !k.terminal), btn => btn.child(String(members.length)))))
      .when(machine, el => el.child(div().max_w(42).flex_none().truncate().text_size(10).text_color(t.dim).child(machine)))
      .when(this.hovered === id, el => el.child(
        h_flex().id(`pin-${a.address}`).w(20).h(18).justify_center().items_center().rounded(4).flex_none().text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(a.pinned ? "Unpin" : "Pin to the top")
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.togglePin(a, cx);
          })
          .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13))))
      .child(div().min_w(20).flex_none().text_right().text_size(10.5).text_color(t.dim).child(duration))
      .when(a.status !== "idle", el => el.child(mark(t, a.status, true)));
  }

  subRow(t, parent, { terminal: k, status, lines, progress }, shown, byPriority) {
    const sdk = !k;
    const app = sdk ? "SDK" : appName(k);
    // Native Pi workers keep --name even while the parent reloads its labels.
    const i = k && /^pi$/i.test(app) ? k.argv?.indexOf("--name") : -1;
    const role = [progress?.member, progress?.agent, k?.name, i >= 0 && k.argv[i + 1], k?.template, sdk ? null : app]
      .find(name => typeof name === "string" && name && !/^pi$/i.test(name));
    const title = taskTitle(role || "Subagent");
    const seat = progress && seatNumber(progress);
    const number = progress?.n && (seat !== progress.n ? `#${seat} → #${progress.n}` : `#${progress.n}`);
    const heading = number ? `${number} ${title}` : title;
    const leader = progress?.agent === "leader" && !progress.room;
    const task = typeof progress?.task === "string" && progress.task;
    const preview = (task || k?.labels?.["gitui.task"] || (k && piTask(k, k)) || "")
      .replace(/^<hc from="[^"]+">\s*|\s*<\/hc>$/g, "");
    const message = preview !== title && preview;
    const percent = progress?.contextPercent;
    const id = sdk ? `sdk-${progress.owner}-${progress.session}-${memberRowKey(progress, progress.seatId ?? progress.id)}` : `helper-${parent.address}-${k.address}`;
    const open = () => sdk
      ? showSdkTask(progress)
      : openHelper(k, parent.space);
    const queued = sdk && progress.status === "pending";
    const dead = sdk && isDead(progress);
    const nativeStatus = status === "idle" && k?.status === "done" ? "done" : status;
    const worker = workerStatus(sdk ? progress.status : nativeStatus, { sdk, dead });
    const membership = sdk && membershipLabel(progress);
    const hint = [heading, leader && "组长", membership, message, dead && "Dead Subagent", sdk && progress.status, sdk && progress.action]
      .filter(value => typeof value === "string" && value).join(" · ");
    return h_flex().mt(3).pl(18).flex_none().items_center().cursor_pointer()
      .on_mouse_down("right", sdk ? addressMenu(progress.owner, progress) : addressMenu(k.address))
      .on_click(open)
      .children(lines.map(line => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .child(this.agentRow(t, id, sdk ? `/tasks ${progress.n}` : k.address, !sdk && k.address === shown, 26, message)
        .flex_1().min_w(0).px(9).gap(5).tooltip(hint)
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(heading))
        .when(leader, el => el.child(div().flex_none().px(4).rounded(4).bg("#934419")
          .text_color("#FFFFFF").text_size(10).font_semibold().tooltip("组长").child("组长")))
        .when(membership, el => el.child(div().flex_none().max_w(90).truncate().text_size(10).text_color(t.dim).tooltip(membership).child(membership)))
        .when(Number.isFinite(percent), el => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(`${percent}%`)))
        .when(showApp(app, title), el => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(app)))
        .when(queued, el => el.child(div().text_size(10.5).text_color(t.dim).child("Queued")))
        .child(workerStatusIcon(t, worker)));
  }

  piRow(t, parent, child, shown, width, depth, space) {
    const { address, terminal, session, agent, status, task, action, turns, elapsed, contextPercent } = child;
    const id = `pi-child-${parent}-${session}-${address}`;
    const open = this.openPiChild === id;
    const tint = t.spaceColor ?? t.accent;
    const indent = 18 + 13 * depth;
    const compact = width - indent < 180;
    const label = compact ? address.slice(address.lastIndexOf("/") + 1) : address;
    const percent = contextPercent === undefined ? "" : `${contextPercent}%`;
    const role = agent.replace(/\s+/g, " ").trim();
    const unavailable = "No Herdr terminal";
    const title = `${terminal ? "Open terminal" : `${unavailable} (progress only)`}: ${role} · ${status}${percent ? ` · ${percent}` : ""} · ${address}`;
    const line = text => div().min_w(0).whitespace_normal().child(text);
    const toggle = cx => {
      this.openPiChild = this.openPiChild === id ? null : id;
      cx.notify();
    };
    if (terminal) this.rowAddresses.set(id, terminal);
    return v_flex().id(id).mt(1).ml(indent).px(6).min_w(0).flex_none().rounded(6)
      .bg(tint + (terminal && terminal === shown ? "30" : open ? "24" : "14")).hover(s => s.bg(tint + "30"))
      .when(terminal, el => el.on_mouse_down("right", addressMenu(terminal)).on_hover((over, cx) => {
        if (over) this.hovered = id;
        else if (this.hovered === id) this.hovered = null;
        cx.notify();
      }))
      .child(h_flex().h(22).flex_none().min_w(0).gap(3).items_center()
        .child(Button.new(`progress-${id}`).size(16).flex_none().flex().items_center().justify_center()
          .tooltip("Toggle progress").accessibility_label("Toggle progress")
          .on_click(({ click_count }, cx) => {
            cx.stop_propagation();
            if (click_count === 1) toggle(cx);
          })
          .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).text_color(t.dim)))
        .child(h_flex().id(`open-${id}`).h_full().flex_1().min_w(0).gap(3).items_center().cursor_pointer()
          .tooltip(terminal && task ? `${title} · ${task}` : title).accessibility_label(title)
          .on_click(({ click_count }, cx) => {
            if (terminal) {
              const target = currentChild(parent, child, terminals());
              if (target) openHelper(target, space);
            } else if (click_count === 1) toggle(cx);
            else if (click_count === 2) notify({ title: unavailable, body: "This Pi member only publishes progress." });
          })
          .child(div().min_w(0).max_w(64).truncate().text_size(12).text_color(t.foreground).child(terminal ? `#${child.n} ${role}` : role))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(label))
          .when(percent, el => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(percent)))
          .child(isDead(child) ? deadMark(t) : compact ? div().size(6).flex_none().rounded_full().bg(status === "running" ? t.working : t.dim).tooltip(status)
            : div().flex_none().text_right().text_size(10.5).text_color(t.muted).child(status))))
      .when(terminal && task && !compact && !open, el => el.child(div().pl(19).pb(4).truncate()
        .text_size(11.5).text_color(t.muted).child(task)))
      .when(open, el => el.child(v_flex().min_w(0).pb(4).gap(2).text_size(11).text_color(t.muted).children([
        line(`Task: ${task || "—"}`),
        line(`Action: ${action || "—"}`),
        line(`${turns} ${turns === 1 ? "turn" : "turns"} · ${elapsed || "—"}`),
      ])));
  }

  render(t, rail, width = Infinity) {
    const now = Date.now();
    const all = agents();
    this.track(all, now);
    const hidden = hiddenMachines();
    const hiddenBySpace = hiddenSpaces();
    // Helper terminals can appear under another space's agent without a space field of their own.
    const excluded = new Set(all.filter(a => hiddenBySpace.has(a.space)).map(a => a.address));
    const visible = a => !hidden.has(machineOf(a.address)) && !excluded.has(a.address);
    const list = all.filter(visible);
    return { list, empty: !all.length, rows: this.rows(t, rail, list, visible, now, width) };
  }

  rows(t, rail, shownAgents, visible, now, width) {
    this.rowAddresses = new Map();
    const all = terminals();
    syncHelperViews(all, now);
    if (this.persist) this.restorePins(all);
    const list = shownAgents.map(agent => {
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return agent;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return agent;
      }
      return { ...agent, pinned: request.pinned };
    });
    const listed = new Map(list.map(a => [a.address, a.status]));
    const terminalsByAddress = new Map(all.map(k => [k.address, k]));
    const native = new Map(), legacy = new Map(), sdkTasks = new Map(), completed = new Map();
    const families = new Map();
    for (const k of all) {
      if (!visible(k)) continue;
      if (!rail) {
        const snapshot = piSnapshot(k);
        const result = completedTasks(sidebarTasks(piChildren(k, terminalsByAddress, snapshot)), snapshot);
        if (result.count) completed.set(k.address, result);
        for (const child of memberRows(result.tasks)) {
          if (child.terminal) native.set(child.terminal, child);
          else {
            const group = child.owner ? sdkTasks : legacy;
            if (!group.has(k.address)) group.set(k.address, []);
            group.get(k.address).push(child);
          }
        }
      }
      if (!k.parent || k.state !== "live") continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    const tree = (parent, lead = []) => {
      const members = families.get(parent) ?? [];
      const sdk = sdkTasks.get(parent) ?? [];
      const rows = members.flatMap((k, i) => {
        const last = !sdk.length && !completed.has(parent) && i === members.length - 1;
        const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
        return [{ terminal: k, status, lines: [...lead, last ? "└" : "├"] }, ...tree(k.address, [...lead, last ? "" : "│"])];
      });
      // SDK tasks are leaves. Never put them into Herdr's terminal order or native controls.
      sdk.forEach((task, i) => rows.push({ status: sdkState(task.status), progress: task,
        lines: [...lead, i === sdk.length - 1 && !completed.has(parent) ? "└" : "├"] }));
      if (completed.has(parent)) rows.push({ status: "idle", completed: completed.get(parent) });
      return rows;
    };
    const helpers = new Map(list.map(a => [a.address, tree(a.address)]));
    const nested = new Set([...helpers.values()].flatMap(ks => ks.filter(k => k.terminal).map(k => k.terminal.address)));
    // Retained SDK results keep their badges without pinning the master in Needs you.
    const status = a => [a.status, ...helpers.get(a.address).map(k =>
      k.status === "done" || (!k.terminal && k.status === "blocked") ? "idle" : k.status)]
      .reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);
    const colors = shared("space.colors") ?? {};
    const letters = layoutOptions().space_marks === "letter";
    const top = list.filter(a => rail || !nested.has(a.address) || (a.pinned && !native.has(a.address))).map(a => ({
      agent: a, state: status(a), theme: agentTheme(t, colors[a.space], letters),
    }));
    // Number duplicates in pane order, before status and pins reorder the rows.
    const titles = labelsFor(top.map(({ agent }) => agent), terminalsByAddress);
    const byPriority = !groupedBySpace();
    if (byPriority) top.sort((a, b) => urgency(b.state) - urgency(a.state)
      || this.changed[b.agent.address].at - this.changed[a.agent.address].at
      || b.agent.seq - a.agent.seq);
    const pinned = top.filter(item => item.agent.pinned);
    const rest = top.filter(item => !item.agent.pinned);

    const ordered = [...pinned, ...rest];
    setAgentOrder(ordered.map(({ agent }) => agent.address));
    // A fixed cell centered in the rail: the rail is wider where window buttons sit above it.
    if (rail) return ordered.map(({ agent: a, theme: t }, i) => h_flex().flex_none().justify_center().child(this.agentRow(t, `agent-${a.address}`, a.address, a.focused, 26)
      .on_mouse_down("right", addressMenu(a.address)).mt(3).w(36).px(1).gap(3)
      .tooltip([...new Set([a.space_name, titles.get(a.address).label])].filter(Boolean).join(" · ")).on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().flex_1().min_w(0).justify_center().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1)))
      .when(a.status !== "idle", el => el.child(mark(t, a.status, true)))));

    const shown = focused()?.agent;
    const drawn = new Set();
    const legacyRows = (t, parent, depth) => (legacy.get(parent) ?? []).flatMap(child => {
      if (drawn.has(child.address)) return [];
      drawn.add(child.address);
      return [this.piRow(t, parent, child, shown, width, depth)];
    });
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    for (const item of rest) {
      const { agent, state } = item;
      const section = state ?? "idle";
      const id = byPriority ? `status-${section}` : `space-${agent.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(item);
      else groups.push({ id, label: byPriority ? sections[section] : agent.space_name, members: [item], state: byPriority ? section : null });
    }
    return groups.flatMap(({ id, label, members, state }, index) => {
      const idle = state === "idle";
      const open = idle ? this.idleOpen : !this.folded.has(id);
      const top = members.reduce((top, { agent }) => urgency(agent.status) > urgency(top) ? agent.status : top, null);
      const header = h_flex().id(`agent-section-${id}`).mt(index ? 9 : 3).h(23).px(8).gap(7).flex_none().items_center().text_size(12)
        .text_color(idle ? t.ansi2 ?? letterColors.ansi2 : t[state] ?? t.dim).child(div().font_bold().truncate().child(label))
        .when(byPriority || !open, el => el.child(h_flex().h(15).min_w(17).px(5).rounded_full().items_center().justify_center()
          .bg(t.selected).text_color(t.muted).text_size(10).child(String(members.length))))
        .rounded(7).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => {
          if (idle) {
            this.idleOpen = !open;
            if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
          } else if (open) this.folded.add(id);
          else this.folded.delete(id);
          cx.notify();
        })
        .child(div().flex_1())
        .when(!open && !byPriority && top && top !== "idle", el => el.child(mark(t, top, true)))
        .when(!open || idle, el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).text_color(t.dim)));
      const choices = helperChoices();
      return [header, ...(open ? members.flatMap(({ agent: a, theme: t }) => {
        const kids = helpers.get(a.address);
        // A live blocked helper needs attention; retained SDK failures can still be folded.
        const forced = kids.some(k => k.terminal && k.status === "blocked");
        const showError = kids.some(k => !k.terminal && k.status === "blocked");
        const folded = !forced && (choices[a.address] ?? (!showError && layoutOptions().helpers === "folded"));
        return [this.row(t, a, titles.get(a.address), kids, now, byPriority, folded, forced),
          ...legacyRows(t, a.address, 0),
          ...(folded ? [] : kids.flatMap(k => {
            if (k.completed) {
              const { owner, session, count, expanded } = k.completed;
              const key = JSON.stringify([owner, session]);
              if (drawn.has(key)) return [];
              drawn.add(key);
              return [h_flex().id(`completed-${key}`).ml(18).px(8).h(25).items_center().cursor_pointer()
                .text_color(t.muted).hover(el => el.bg(t.hover))
                .child(`已完成 ${count} · ${expanded ? "收起" : "展开"}`)
                .on_click((_event, cx) => { toggleCompleted(k.completed); cx.notify(); })];
            }
            if (k.progress) {
              // A pinned owner and its ancestor share the same SDK task objects.
              if (drawn.has(k.progress)) return [];
              drawn.add(k.progress);
              return [this.subRow(t, a, k, shown, byPriority)];
            }
            const { address, parent } = k.terminal;
            const child = native.get(address);
            if (child && drawn.has(address)) return [];
            if (child) drawn.add(address);
            const row = child ? this.piRow(t, parent, child, shown, width, k.lines.length - 1, a.space)
              : this.subRow(t, a, k, shown, byPriority);
            return [row, ...legacyRows(t, address, k.lines.length)];
          }))];
      }) : [])];
    });
  }
}
