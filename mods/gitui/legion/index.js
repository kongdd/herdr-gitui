import { div } from "gpui-kit";
import { archiveCandidates, archivedTasks, completedTasks, sidebarTasks } from "../agents/address.js";
import { currentSession, memberActions } from "./session.js";
import { readRoster } from "./roster.js";
import { signalSummary } from "./signals.js";
import { compactHeader } from "./compact.js";
import { SwarmPlan } from "./plan.js";
import Panel from "./panel.js";
import Command from "./command/index.js";
import Matrix from "./matrix.js";
import Tree from "./tree.js";

const layouts = {
  command: { label: "指挥所", View: Command },
  matrix: { label: "矩阵", View: Matrix, header: compactHeader },
  tree: { label: "组织树", View: Tree, header: compactHeader },
};
const layoutKey = "gitui.legion.layout";

function savedLayout() {
  try {
    const id = localStorage.getItem(layoutKey);
    if (Object.hasOwn(layouts, id)) return id;
  } catch { /* Storage may be unavailable in a preview. */ }
  return "command";
}

export default class Legion {
  panel = new Panel();
  plans = new Map();

  constructor(view) {
    if (!view) this.layout = savedLayout();
    this.view = view ?? new layouts[this.layout].View();
  }

  selectLayout(id) {
    if (!Object.hasOwn(layouts, id) || this.layout === id) return;
    this.layout = id;
    this.view = new layouts[id].View();
    try { localStorage.setItem(layoutKey, id); } catch { /* Keep the in-memory choice. */ }
  }

  render(t, cx) {
    const { space, all, live, roots, master, snapshot, session } = currentSession();
    const enabled = snapshot?.subagents !== false;
    const plan = enabled ? this.plans.get(session) : undefined;
    this.activePlan = plan;
    if (!master) return div().id("legion").p(16).text_size(12).text_color(t.muted).child("当前空间没有 Pi 会话");
    if (plan) {
      // A late draft receipt must never close another commander's editor.
      const active = () => this.activePlan === plan && currentSession().session === session;
      return plan.render(t, master, snapshot, cx => {
        if (!active()) return;
        this.plans.delete(session);
        this.activePlan = null;
        cx.notify();
      }, active);
    }
    const create = enabled ? (_, cx) => {
      if (this.plans.size >= 32) {
        const oldest = [...this.plans].find(([, draft]) => !draft.busy);
        if (!oldest) return;
        this.plans.delete(oldest[0]);
      }
      this.plans.set(session, new SwarmPlan());
      cx.notify();
    } : undefined;
    const title = a => all.get(a.address)?.labels?.["gitui.task"] || a.pane_name || a.title || a.tab_name || a.address;
    const { tasks, completed, members, teams } = readRoster(master.address, all, snapshot, sidebarTasks, completedTasks);
    const panel = this.panel.render(t, {
      session, master, roots, title, completed, create, archived: archivedTasks(tasks),
      snapshot, candidates: () => archiveCandidates(master.address, all, snapshot, tasks),
      layouts, layout: this.layout, selectLayout: id => this.selectLayout(id),
    });
    if (snapshot?.membersTruncated === true) panel.child(div().mx(12).text_color(t.muted).child("成员名单已截断，仅显示部分成员"));
    const signals = snapshot?.signals;
    const model = {
      session, master, title: title(master), teams, tasks: members, create, signals,
      actions: memberActions(master, space, live), ...signalSummary(master, members, signals),
    };
    const header = layouts[this.layout]?.header;
    if (header) panel.child(header(t, model));
    return panel.children(this.view.render(t, cx, model));
  }
}
