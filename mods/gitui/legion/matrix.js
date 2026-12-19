import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings } from "herdr";
import { workerStatusIcon } from "../shared/worker-status.js";
import { roles } from "../tasks/task-ui.js";
import { line } from "./elements.js";
import { isLeader } from "./roster.js";
import { matrixLayout } from "./matrix-layout.js";
import { Links } from "./links.js";

const name = task => task.member || (task.room
  ? (task.seat ? `席位 ${task.seat}` : "主持人")
  : roles.get(task.agent)?.[0] ?? task.agent);
const identity = task => `#${task.n} ${name(task)}`;

function seat(t, box, actions) {
  const { node, task, parent, label, x, y, w, h } = box;
  const card = v_flex().absolute().left(x).top(y).w(w).h(h).justify_center();
  if (label) return card.px(3).font_semibold().text_color(t.muted).child(line(label));
  const leader = isLeader(node);
  const upper = parent?.task ? identity(parent.task) : task.parentId ? "未显示" : "司令";
  const state = actions.status(task);
  const number = `${leader ? "组长 " : ""}#${task.n}`;
  card.id(`seat-${node.key}`)
    .rounded(6).px(4).py(2).border_1().border_color(leader ? t.accent : t.border).bg(t.background)
    .tooltip(`${number} ${name(task)} · ${state.label}\n上级：${upper}\n${task.task || task.action || ""}`)
    .child(h_flex().min_w(0).items_center().gap(2).text_size(11)
      .child(line(number).flex_1().font_semibold().text_color(leader ? t.accent : t.muted))
      .child(workerStatusIcon(t, state)))
    .child(line(name(task)).text_size(leader ? 12 : 11));
  if (leader) card.child(line(`上级 ${upper}`).text_size(10).text_color(t.muted));
  if (task.owner || task.terminal) card.cursor_pointer().hover(el => el.bg(t.hover))
    .on_click(() => actions.openMember(node)).on_mouse_down("right", actions.menuMember(node));
  return card;
}

export default class Matrix {
  width = 348;
  links = new Links();

  render(t, cx, model) {
    if (!model.teams.length) return [];
    const graph = matrixLayout(model.master.address, model.teams, this.width);
    const canvas = div().relative().flex_none().w_full().h(graph.height)
      .children(graph.bands.map(({ x, y, h }) => div().absolute().left(x).right(0).top(y).h(h).rounded(6).bg(t.chrome)))
      .children(this.links.render(t, cx, model, graph))
      .children(graph.boxes.map(box => seat(t, box, model.actions)));
    return [v_flex().id("swarm-matrix").flex_1().min_h(0).min_w(0).mx(10).pb(8)
      .overflow_y_scroll().text_size(12).on_size_change(({ width }, cx) => {
        const next = Math.floor(width / settings().zoom);
        if (next > 0 && next !== this.width) { this.width = next; cx.notify(); }
      }).child(canvas)];
  }
}
