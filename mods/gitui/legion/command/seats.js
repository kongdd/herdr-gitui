import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { currentManager, membershipLabel, seatStatus } from "../../agents/pi-children.js";
import { isLeader } from "../roster.js";
import { compactFontSize, compactLabels } from "./labels.js";
import { workerStatusIcon } from "../../shared/worker-status.js";
import { icon, roles } from "../../tasks/task-ui.js";
import { asset, line } from "../elements.js";

function memberName(task) {
  if (task.room) return task.seat ? `席位 ${task.seat}` : "主持人";
  return task.member || `${roles.get(task.agent)?.[0] ?? task.agent}${task.n ? ` ${task.n}` : ""}`;
}

function badge(task, size, showGlyph) {
  if (task.room) return [showGlyph && asset("legion", size), "#D45792"];
  if (/水文学|hydrolog/i.test(task.member)) return [showGlyph && asset("water", size), "#087CEA"];
  if (/博士生|PhD/i.test(task.member)) return [showGlyph && asset("student", size), "#8651DC"];
  const [, symbol, color] = roles.get(task.agent) ?? [null, "layers", "#B56130"];
  return [showGlyph && icon(symbol, size), color];
}

// Disambiguate names across every row of a team, not across unrelated teams.
export function labelSeats(boxes) {
  const groups = new Map();
  for (const box of boxes) {
    if (!box.compact) continue;
    if (!groups.has(box.parent)) groups.set(box.parent, []);
    groups.get(box.parent).push(box);
  }
  for (const members of groups.values()) {
    const labels = compactLabels(members.map(b => ({ name: memberName(b.task), n: b.task.n, width: b.w })));
    members.forEach((box, i) => { box.short = labels[i]; });
  }
}

export function seat(t, box, folded, toggle, actions) {
  const { task, children, key, compact } = box;
  const leader = isLeader(box);
  const name = memberName(task);
  const short = box.short ?? name;
  const id = task.n ? `#${task.n}` : "";
  const showGlyph = compact ? short === id || box.w >= 42 + id.length * 6 : !leader;
  const [glyph, color] = badge(task, compact ? 14 : 16, showGlyph);
  const worker = seatStatus(task, actions.status);
  const label = worker.label;
  const parent = box.parent?.task;
  const manager = parent ? `组长 ${parent.n ? `#${parent.n} ` : ""}${memberName(parent)}` : task.memberState === "available" ? "共享池" : task.memberInfoInvalid ? "未知" : currentManager(task) ? "上级未显示" : "司令";
  const card = (compact ? v_flex() : h_flex()).id(`seat-${key}`).absolute().left(box.x).top(box.y)
    .w(box.w).h(box.h).rounded(8).px(compact ? 3 : 6).when(!compact, el => el.pr(23))
    .gap(compact ? 2 : 6).items_center().justify_center().border_1().border_color(color + "56").bg(t.background)
    .tooltip(`${manager} → ${leader ? "组长 " : ""}${name}${id ? ` · ${id}` : ""} · ${task.seatOnly ? membershipLabel(task) : label}${task.historical ? " · 历史交付（只读）" : membershipLabel(task) ? ` · ${membershipLabel(task)}` : ""}\n${task.task ?? ""}`)
    .hover(el => el.bg(color + "18").border_color(color));
  if (!task.seatOnly && (task.owner || task.terminal)) card.cursor_pointer().on_click(() => actions.openMember(box));
  if (!task.seatOnly && (task.owner || task.terminal) && !task.historical) card.on_mouse_down("right", actions.menuMember(box));
  card.child(workerStatusIcon(t, worker).absolute().right(4).top(3));
  if (compact) {
    const row = h_flex().w_full().h(18).pr(17).gap(2).items_center().justify_center();
    if (showGlyph) row.child(glyph.text_color(color));
    if (id && short !== id) row.child(line(id).text_size(10).text_color(t.muted));
    return card.child(row).child(line(short).text_size(compactFontSize(short, box.w)).font_semibold());
  }
  if (leader) card.child(v_flex().flex_none().w(42).h(28).rounded(6).items_center().justify_center()
    .bg(color).text_color("#FFFFFF").font_semibold().text_size(9).child("LEADER").child(id));
  else card.child(h_flex().size(26).rounded(6).items_center().justify_center().bg(color)
    .child(glyph.text_color("#FFFFFF")));
  card.child(v_flex().flex_1().min_w(0)
    .child(line(leader ? name : `${id ? `${id}  ` : ""}${name}`).font_semibold().text_size(12))
    .child(line(`${task.historical ? "历史交付 · 只读" : membershipLabel(task) || label} · ${task.task || task.action || ""}`).text_size(10).text_color(t.muted)));
  if (leader) {
    const hidden = box.hiddenDone ?? 0;
    const current = children.filter(child => !child.task.historical);
    const total = current.length + hidden;
    if (!total && !children.length) return card.child(div().text_size(10).text_color(t.muted).child("暂无组员"));
    const done = hidden + current.filter(c => c.task.status === "completed" || c.task.status === "done").length;
    const blocked = current.flatMap(({ task }) => {
      const state = seatStatus(task, actions.status);
      // Paused and cancelled members share the blocked color, not the warning glyph.
      return state.color === "blocked" && state.symbol === "!" ? [`#${task.n} ${memberName(task)} · ${state.label}`] : [];
    });
    const progress = h_flex().id(`fold-${key}`).flex_none().items_center().gap(3).rounded(6).px(5).h(24)
      .bg(color + "1A").text_size(11).child(`✓ ${done}/${total}`);
    if (blocked.length) progress.child(div().text_color(t.blocked).child(`! ${blocked.length}`));
    if (children.length) progress.cursor_pointer().hover(el => el.bg(color + "32"))
      .on_click((_, cx) => { cx.stop_propagation(); toggle(); cx.notify(); })
      .child(icon(folded ? "chevron-right" : "chevron-down", 11));
    const hint = children.length ? `${folded ? "展开" : "收起"}本组` : "展开已完成成员查看";
    const warnings = blocked.length ? ` · 受阻/失败 ${blocked.length}\n${blocked.join("\n")}` : "";
    card.child(progress.tooltip(`直属成员已完成 ${done}/${total} · ${hint}${warnings}`));
  }
  return card;
}

