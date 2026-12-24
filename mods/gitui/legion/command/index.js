import { Background, PathBuilder, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { settings } from "herdr";
import { icon } from "../../tasks/task-ui.js";
import { chart, stem } from "./graph.js";
import { labelSeats, seat } from "./seats.js";
import { clippedAtTop } from "./viewport.js";
import { asset, line } from "../elements.js";
import { Links } from "../links.js";

const dot = color => div().size(7).flex_none().rounded_full().bg(color);

function groupButton(leaders, folded, scroll) {
  if (!leaders.length) return;
  const button = h_flex().id("swarm-groups").flex_none().items_center().gap(3)
    .h(26).px(6).rounded(7).bg("#FFFFFF22").child(`${leaders.length} 组`);
  const teams = leaders.filter(node => node.children.length);
  if (!teams.length) return button;
  const collapse = teams.some(node => !folded.has(node.key));
  return button.cursor_pointer().hover(el => el.bg("#FFFFFF38"))
    .tooltip(collapse ? "收起各组，只看指挥层和直属成员" : "展开各组")
    .child(icon(collapse ? "chevron-down" : "chevron-right", 11))
    .on_click((_, cx) => {
      cx.stop_propagation();
      for (const team of teams) {
        if (collapse) folded.add(team.key);
        else folded.delete(team.key);
      }
      scroll.scroll_to_item(0);
      cx.notify();
    });
}

function command(graph, { master, title, caption, detail, actions }, groups) {
  const { address, status } = master;
  const { h } = graph.root;
  const rect = PathBuilder.fill().move_to(12, 0).line_to("95%", 0).curve_to("100%", 12, "100%", 0)
    .line_to("100%", h - 12).curve_to("95%", h, "100%", h).line_to(12, h).curve_to(0, h - 12, 0, h)
    .line_to(0, 12).curve_to(12, 0, 0, 0).close().build();
  const gradient = Background.linear_gradient(115, "#111C45", "#5331C8");
  const hint = `${title} · 点击与司令对话，右键管理团队`;
  return h_flex().id(`root-${address}`).relative().h(h).w_full().min_w(0).items_center().px(10).gap(8)
    .text_color("#FFFFFF").cursor_pointer().tooltip(detail ? `${hint}\n\n${detail}` : hint)
    .on_click(actions.openMaster).on_mouse_down("right", actions.menuMaster)
    .child(globalThis.window.paint_path(rect, gradient).absolute().inset_0().size_full())
    .child(h_flex().size(32).flex_none().items_center().justify_center().rounded(10).bg("#BBFDF0")
      .child(asset("master", 21).text_color("#192657")))
    .child(v_flex().flex_1().min_w(0).gap(3)
      .child(h_flex().min_w(0).items_center().gap(5).font_semibold().text_size(15).child("指挥所")
        .child(div().text_size(10).text_color("#BCBFFB").child("MASTER"))
        .child(dot(status === "working" ? "#63FFE0" : status === "blocked" ? "#FFB75F" : "#C9C1FF")))
      .child(line(caption || title).text_size(11).text_color("#E4E5FF")))
    .when(groups, el => el.child(groups))
    .child(h_flex().flex_none().items_center().gap(2).font_semibold()
      .child(String(graph.count)).child(div().text_size(10).child("人")));
}

export default class Command {
  width = 340;
  folded = new Set();
  links = new Links();
  scroll = ScrollHandle.new();

  render(t, cx, model) {
    const { session, master, teams, create, actions } = model;
    if (this.session !== session) {
      this.session = session;
      this.folded.clear();
      this.scroll.scroll_to_item(0);
    }
    const graph = chart(master.address, teams, this.width, this.folded);
    const layout = JSON.stringify([session, graph.width, graph.boxes.map(({ key, x, y, w, h }) => [key, x, y, w, h])]);
    const reconcile = cx => {
      this.scrollTimer?.cancel();
      this.scrollTimer = cx?.timer?.after(120, cx => {
        this.scrollTimer = null;
        const hidden = clippedAtTop(graph.boxes, graph.root.h, this.scroll.offset().y);
        if (JSON.stringify(hidden) !== JSON.stringify(this.clipped)) {
          this.clipped = hidden;
          cx.notify();
        }
      });
    };
    if (layout !== this.scrollLayout) {
      this.scrollLayout = layout;
      this.clipped = [];
      reconcile(cx);
    }

    // Keep chart coordinates intact while removing the root's height from the scrollable content.
    const canvas = div().relative().flex_none().w(graph.width).h(graph.height - graph.root.h);
    const drawing = div().absolute().left(0).top(-graph.root.h).w(graph.width).h(graph.height);
    for (const box of graph.boxes) {
      if (box.bottom && box.parent === graph.root) drawing.child(div().absolute().left(box.x).top(box.y)
        .w(box.w).h(box.bottom - box.y).rounded(8).bg(t.is_dark ? "#9893FF14" : "#6155D510"));
    }
    if (graph.directLabel) drawing.child(div().absolute().left(2 * stem).top(graph.directLabel.y)
      .text_color(t.muted).text_size(11).font_semibold().child(`${graph.directLabel.detached ? "其他成员" : "直属成员"} · ${graph.directLabel.count}`));
    drawing.children(this.links.render(t, cx, model, graph));
    labelSeats(graph.boxes);
    for (const box of graph.boxes) {
      if (this.clipped.includes(box.key)) continue;
      const folded = this.folded.has(box.key);
      drawing.child(seat(t, box, folded, () => {
        if (folded) this.folded.delete(box.key);
        else this.folded.add(box.key);
      }, actions));
    }
    canvas.child(drawing);
    const view = v_flex().id("swarm-graph").size_full().overflow_x_scroll().overflow_y_scroll()
      .track_scroll(this.scroll).on_scroll_wheel((_, cx) => reconcile(cx))
      .on_size_change(({ width }, cx) => {
        reconcile(cx);
        const next = Math.floor(width / settings().zoom);
        if (next > 0 && next !== this.width) { this.width = next; cx.notify(); }
      }).child(div().h(0).flex_none()).child(canvas);
    if (create && !teams.length) view.child(v_flex().items_center()
      .child(div().w(2).h(28).bg("#8C79E6"))
      .child(h_flex().id("swarm-start").items_center().gap(6).h(34).rounded_full().px(16).cursor_pointer()
        .border_1().border_color("#8C79E6").bg("#805AF61A").hover(el => el.bg("#805AF634"))
        .child(icon("plus", 15)).child("组建第一支小队").on_click(create))
      .child(line("也可点击司令，直接对话派发任务").mt(11).text_color(t.muted)));
    const viewport = div().relative().flex_1().min_h(0).mx(12).overflow_hidden().child(view.pb(14));
    // A short fixed stem keeps the pinned root visually connected while branches scroll.
    if (teams.length) viewport.child(div().absolute().left(stem - 1).top(0).w(2).h(6)
      .bg(t.is_dark ? "#626396" : "#AAA9DC"));
    const groups = groupButton(graph.leaders, this.folded, this.scroll);
    return [div().mx(12).flex_none().child(command(graph, model, groups)), viewport];
  }
}
