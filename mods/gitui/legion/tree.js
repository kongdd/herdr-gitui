import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { workerStatusIcon } from "../shared/worker-status.js";
import { icon, roles } from "../tasks/task-ui.js";
import { line } from "./elements.js";
import { currentManager, membershipLabel, seatStatus } from "../agents/pi-children.js";
import { isLeader } from "./roster.js";

const ROW = 40;
const STEP = 11;
const MAX_INDENT = 4;
const FOLD = 20;
const MID = ROW / 2;
const railX = lane => lane * STEP + FOLD / 2;

function memberName(task) {
  if (task.room) return task.seat ? `席位 ${task.seat}` : "主持人";
  return task.member || roles.get(task.agent)?.[0] || task.agent || "成员";
}

function branches(t, node, depth, guides, last, collapsed, toggle) {
  const lane = Math.min(depth, MAX_INDENT);
  const gutter = div().relative().w(lane * STEP + FOLD).h_full().flex_none();
  const wire = (x, y, w, h) => div().absolute().left(x).top(y).w(w).h(h).bg(t.dim);
  guides.forEach((continues, i) => {
    if (continues) gutter.child(wire(railX(i), 0, 1, ROW));
  });
  if (lane) {
    const x = railX(lane - 1);
    gutter.child(wire(x, 0, 1, last ? MID + 1 : ROW)).child(wire(x, MID, STEP, 1));
  }
  if (!node.children.length) return gutter.child(div().absolute().left(railX(lane) - 2).top(MID - 2)
    .size(5).rounded_full().bg(isLeader(node) ? t.accent : t.muted));
  // Deep levels share the innermost rail; their rows also identify the actual parent.
  if (!collapsed && (lane < MAX_INDENT || last)) {
    gutter.child(wire(railX(Math.min(lane, MAX_INDENT - 1)), MID, 1, MID));
  }
  const hint = `${collapsed ? "展开" : "收起"}直属成员`;
  return gutter.child(h_flex().id(`fold-${node.key}`).absolute().left(lane * STEP).top(MID - FOLD / 2)
    .size(FOLD).items_center().justify_center().rounded(5).bg(t.background).text_color(t.muted)
    .role("disclosure_triangle").accessibility_label(hint).tooltip(hint).cursor_pointer().hover(el => el.bg(t.hover))
    .on_click((_, cx) => { cx.stop_propagation(); toggle(); cx.notify(); })
    .child(icon(collapsed ? "chevron-right" : "chevron-down", 12)));
}

function member(t, node, parent, actions, gutter, compactDepth) {
  const { task } = node;
  const leader = isLeader(node);
  const state = seatStatus(task, actions.status);
  const alert = state.color === "blocked";
  const name = memberName(task);
  const description = task.task?.trim() || task.action?.trim() || "";
  const manager = parent ? `${parent.task.n ? `#${parent.task.n} ` : ""}${memberName(parent.task)}` : task.memberState === "available" ? "共享池" : task.memberInfoInvalid ? "未知" : currentManager(task) ? "未显示" : "司令";
  const label = `${task.n ? `#${task.n} ` : ""}${name}${leader ? " · 组长" : ""} · ${task.seatOnly ? membershipLabel(task) : state.label}`;
  const summary = task.historical ? "历史交付 · 只读" : membershipLabel(task) || `${compactDepth && parent.task.n ? `↑#${parent.task.n} · ` : ""}${description.replace(/\s+/g, " ") || "暂无任务摘要"}`;
  return h_flex().id(`seat-${node.key}`).role("tree_item").accessibility_label(label)
    .w_full().h(ROW).flex_none().min_w(0).items_center().gap(5).pr(5).rounded(6)
    .when(alert, el => el.bg(t.blocked + "18"))
    .tooltip(`${label}\n上级：${manager}${description ? `\n${description}` : ""}`)
    .when(!task.seatOnly && (task.owner || task.terminal), el => el.cursor_pointer().hover(el => el.bg(alert ? t.blocked + "30" : t.hover))
      .on_click(() => actions.openMember(node)).when(!task.historical, row => row.on_mouse_down("right", actions.menuMember(node))))
    .child(gutter)
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(h_flex().min_w(0).items_center().gap(4).text_size(12)
        .when(task.n, el => el.child(div().flex_none().text_color(t.muted).child(`#${task.n}`)))
        .when(leader, el => el.child(div().flex_none().text_size(10).text_color(t.accent).child("组长")))
        .child(line(name).flex_1().font_semibold()))
      .child(line(summary).text_size(11).text_color(t.muted)))
    .child(h_flex().flex_none().items_center().gap(2).text_size(10).text_color(alert ? t.blocked : t.muted)
      .when(alert, el => el.font_semibold()).child(workerStatusIcon(t, state))
      .child(line(state.label).max_w(66)));
}

export default class Tree {
  render(t, _cx, { session, teams, actions }) {
    if (this.session !== session || !this.folded) {
      this.session = session;
      this.folded = new Set();
    }
    if (!teams.length) return [];
    const folded = this.folded;
    const tree = v_flex().id("swarm-tree").role("tree").flex_1().min_h(0).min_w(0)
      .overflow_y_scroll().mt(5).px(8).pb(10).text_color(t.foreground);
    function add(nodes, parent, depth, guides) {
      nodes.forEach((node, i) => {
        const last = i === nodes.length - 1;
        const collapsed = folded.has(node.key);
        const gutter = branches(t, node, depth, guides, last, collapsed, () => {
          if (!folded.delete(node.key)) folded.add(node.key);
        });
        tree.child(member(t, node, parent, actions, gutter, depth > MAX_INDENT));
        if (!collapsed && node.children.length) {
          const next = depth > 0 && depth < MAX_INDENT ? [...guides, !last] : guides;
          add(node.children, node, depth + 1, next);
        }
      });
    }
    add(teams, null, 0, []);
    return [tree];
  }
}
