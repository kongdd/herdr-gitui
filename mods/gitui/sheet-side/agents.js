import { hiddenMachines, machineOf } from "./machines.js";
import { addressMenu } from "../address.js";
import { inkOn, mix } from "../colors.js";
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, hc, run, shared, setAgentOrder, window, layoutOptions } from "herdr";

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

function labelsFor(list, all) {
  const terminalsByAddress = new Map(all.map(k => [k.address, k]));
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
    const task = piTask(a, terminalsByAddress.get(a.address)) || a.pane_name;
    const fallback = tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name;
    const app = appName(a);
    const label = task || (fallback === a.address ? app : taskTitle(fallback));
    const detail = !task && /^\d+$/.test(label) ? null : label;
    const entry = { label, detail, app };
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

  agentRow(t, id, address, selected, height) {
    this.rowAddresses.set(id, address);
    const hovered = this.hovered === id;
    const row = h_flex().id(id).relative().h(height).rounded(6).flex_none().items_center().cursor_pointer()
      .when(hovered, el => el.font_bold())
      .on_hover((over, cx) => {
        if (over) this.hovered = id;
        else if (this.hovered === id) this.hovered = null;
        cx.notify();
      });
    const color = t.spaceColor;
    const bar = selected ? 16 : 12;
    if (inkOn(t.chrome) === "#000000") {
      row.bg(selected ? "#d6e8ff" : "#ffffff").when(!selected, el => el.hover(s => s.bg("#e9eff6")));
    } else {
      const tint = color ? mix(t.foreground, color, 0.18) : t.foreground;
      row.bg(tint + (selected ? "2a" : "12")).when(!selected, el => el.hover(s => s.bg(tint + "1c")));
    }
    return row
      .when(color, el => el.child(div().absolute().left(3).top((height - bar) / 2)
        .w(hovered ? 4 : selected ? 3 : 2).h(bar).rounded_full().bg(hovered ? color : color + "cc")));
  }

  row(t, a, { label, detail, app, number }, members, now, byPriority, folded, forced) {
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const duration = age(now - this.changed[a.address].at);
    const machine = machineOf(a.address);
    const full = byPriority || a.pinned;
    const title = full ? a.space_name || label : detail ?? (app || label);
    const badge = [showApp(app, title) && app, number].filter(Boolean).join(" ");
    const showDetail = full && detail && detail !== title && detail.toLowerCase() !== app.toLowerCase();
    const stacked = showDetail && (title + badge + detail).replace(/[^\x00-\x7f]/g, "xx").length > 16;
    const helperStatus = members.reduce((top, kid) => urgency(kid.status) > urgency(top) ? kid.status : top, null);
    const id = `agent-${a.address}`;
    return this.agentRow(t, id, a.address, a.focused, stacked ? 46 : 30).on_mouse_down("right", addressMenu(a.address))
      .mt(3).pl(10).pr(8).gap(5)
      .when(stacked, el => el.pb(16).child(div().absolute().left(10).right(8).bottom(4).truncate()
        .text_size(11.5).text_color(t.muted).child(detail)))
      .tooltip([a.space_name, number, detail !== a.space_name && detail, app, machine].filter(Boolean).join(" · "))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().flex_1().min_w(0).items_center().gap(5)
        .child(div().min_w(0).truncate().text_color(t.foreground)
          .when(this.hovered !== id && (full || a.focused), el => el.font_semibold()).child(title))
        .when(badge, el => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(badge)))
        .when(showDetail && !stacked, el => el.child(div().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(detail))))
      .when(members.length > 0, el => el.child(h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
        .text_size(11.5).text_color(folded ? t[helperStatus] ?? t.dim : t.dim)
        .when(!forced, btn => btn.h(18).px(3).rounded(4).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(toggle).tooltip(folded ? "Show helpers" : "Hide helpers"))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11))
        .when(folded, btn => btn.child(String(members.length)))))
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

  subRow(t, parent, { terminal: k, status, lines }, shown, listed, byPriority) {
    const app = appName(k);
    const title = taskTitle(k.name || k.template || app || "Agent");
    return h_flex().mt(3).pl(18).flex_none().items_center().cursor_pointer()
      .on_mouse_down("right", addressMenu(k.address))
      .on_click(() => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address }))
      .children(lines.map(line => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .child(this.agentRow(t, `helper-${parent}-${k.address}`, k.address, k.address === shown, 26).flex_1().min_w(0).px(9).gap(5)
        .child(div().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted)
          .child(title))
        .when(showApp(app, title), el => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(app)))
        .when(status !== "idle", el => el.child(div().flex_1()).child(mark(t, status, byPriority))));
  }

  render(t, rail) {
    const now = Date.now();
    const all = agents();
    this.track(all, now);
    const hidden = hiddenMachines();
    const visible = a => !hidden.has(machineOf(a.address));
    const list = all.filter(visible);
    return { list, empty: !all.length, rows: this.rows(t, rail, list, visible, now) };
  }

  rows(t, rail, shownAgents, visible, now) {
    this.rowAddresses = new Map();
    const all = terminals();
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
    const families = new Map();
    for (const k of all) {
      if (!k.parent || k.state !== "live" || !visible(k)) continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    const tree = (parent, lead = []) => {
      const members = families.get(parent) ?? [];
      return members.flatMap((k, i) => {
        const last = i === members.length - 1;
        const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
        return [{ terminal: k, status, lines: [...lead, last ? "└" : "├"] }, ...tree(k.address, [...lead, last ? "" : "│"])];
      });
    };
    const helpers = new Map(list.map(a => [a.address, tree(a.address)]));
    const nested = new Set([...helpers.values()].flatMap(ks => ks.map(k => k.terminal.address)));
    const status = a => [a.status, ...helpers.get(a.address).map(k => k.status === "done" ? "idle" : k.status)]
      .reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);
    const colors = shared("space.colors") ?? {};
    const letters = layoutOptions().space_marks === "letter";
    const top = list.filter(a => rail || a.pinned || !nested.has(a.address)).map(a => ({
      agent: a, state: status(a), theme: agentTheme(t, colors[a.space], letters),
    }));
    // Number duplicates in pane order, before status and pins reorder the rows.
    const titles = labelsFor(top.map(({ agent }) => agent), all);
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
        const forced = kids.some(k => k.status === "blocked");
        // Until the person chooses, the layout's option decides; a helper that needs you always shows.
        const folded = (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced;
        return [this.row(t, a, titles.get(a.address), kids, now, byPriority, folded, forced),
          ...(folded ? [] : kids.map(k => this.subRow(t, a.address, k, shown, listed, byPriority)))];
      }) : [])];
    });
  }
}
