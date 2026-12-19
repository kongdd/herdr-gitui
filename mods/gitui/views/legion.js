import { Background, PathBuilder, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, run, spaces, terminals } from "herdr";
import { openHelper } from "../agents/address.js";
import { currentChild, piChildren, sdkState, taskTree } from "../agents/pi-children.js";

import { openDiscussion } from "../discussion/discussion.js";
import { avatar, icon, roles, showSdkTask } from "../tasks/task-ui.js";

const line = text => div().min_w(0).truncate().child(text);
const dot = color => div().size(7).flex_none().rounded_full().bg(color);
const pill = (text, color) => div().px(7).py(2).rounded_full().text_size(11).font_semibold().bg(color).child(text);

function banner(t, agent, open, toggle) {
  const { address, pane, status, title, tasks, text } = agent;
  // GPUI clips painted paths to rectangular bounds, not the container's corner radius.
  const rect = PathBuilder.fill().move_to("4%", 0)
    .line_to("96%", 0).curve_to("100%", "20%", "100%", 0)
    .line_to("100%", "80%").curve_to("96%", "100%", "100%", "100%")
    .line_to("4%", "100%").curve_to(0, "80%", 0, "100%")
    .line_to(0, "20%").curve_to("4%", 0, 0, 0).close().build();
  const gradient = Background.linear_gradient(115, "#162C68", "#6143DA");
  return h_flex().id(`root-${address}`).relative().items_center().gap(10)
    .p(12).cursor_pointer().text_color("#FFFFFF").tooltip(text).on_click((_, cx) => { toggle(); cx.notify(); })
    .child(globalThis.window.paint_path(rect, gradient).absolute().inset_0().size_full())
    .child(h_flex().size(34).flex_none().items_center().justify_center().rounded(10).bg("#FFFFFF24")
      .child(div().font_semibold().text_size(22).child("π")))
    .child(v_flex().flex_1().min_w(0).gap(4)
      .child(h_flex().items_center().gap(6).text_size(11).text_color("#DFE6FF")
        .child(dot(status === "idle" ? "#CCD5EE" : t[status] ?? t.dim))
        .child(line(address)).child(`· ${tasks.length} 名成员`))
      .child(line(text).text_size(14).font_semibold()))
    .child(pill("定位", "#FFFFFF20").id(`focus-${address}`).tooltip(title || address).hover(el => el.bg("#FFFFFF40"))
      .on_click((_, cx) => { cx.stop_propagation(); run("pane.focus", { pane }); }))
    .child(icon(open ? "chevron-down" : "chevron-right", 13));
}

// Each branch owns its elbow and continues the trunk past its expanded descendants.
function branch(color, last, inset, height) {
  const node = v_flex().relative().flex_none().pl(inset * 2);
  if (!last) node.child(div().absolute().left(inset).top(0).bottom(0).w(2).bg(color));
  return node.child(div().absolute().left(inset).top(0).w(inset).h(height)
    .border_l(2).border_b(2).rounded_bl(10).border_color(color));
}

function roleCard(t, role, count, label, symbol, color) {
  return h_flex().h(48).items_center().gap(9).rounded(11).px(9).bg(color + (t.is_dark ? "30" : "11"))
    .child(avatar(symbol, color, 30))
    .child(line(role[0].toUpperCase() + role.slice(1)).font_semibold().text_size(14))
    .child(line(label).text_color(t.muted)).child(div().flex_1())
    .child(pill(String(count), color + "22").text_color(t.is_dark ? t.foreground : color));
}

function seat(t, task, id, active, color, toggle) {
  const text = task.task || task.action;
  const title = task.member ? `${task.member} · ${text}` : text;
  return v_flex().id(id).min_w(0).h(64).justify_center().gap(5).p(8).rounded(9).cursor_pointer().tooltip(title)
    .border_1().border_color(active ? color : color + "50").bg(active ? color + "19" : t.background)
    .hover(el => el.bg(color + "20")).on_click((_, cx) => { toggle(); cx.notify(); })
    .child(h_flex().items_center().gap(5)
      .child(dot(t[sdkState(task.status)] ?? t.dim)).child(div().font_semibold().child(`#${task.n}`))
      .when(task.room, el => el.child(pill(task.seat === 0 ? "主持" : `席${task.seat}`, color + "22")
        .id(`room-${task.room}-${task.seat}`).cursor_pointer().tooltip("进入讨论室")
        .on_click((_e, cx) => { cx.stop_propagation?.(); openDiscussion(task); })))
      .child(line(task.status).text_size(11).text_color(t.muted).flex_1())
      .child(icon(active ? "chevron-down" : "chevron-right", 11).text_color(t.dim)))
    .child(line(title));
}

export default class Legion {
  selected = new Map();

  render(t) {
    const space = spaces().find(s => s.active)?.id;
    const all = new Map(terminals().map(k => [k.address, k]));
    const roots = agents().filter(a => a.space === space && (a.app === "pi" || a.program?.key === "pi")
      && !all.get(a.address)?.labels?.["pi.lite.native"]).map(a => ({
      ...a, tasks: piChildren(all.get(a.address), all),
      text: all.get(a.address)?.labels?.["gitui.task"] || a.pane_name || a.title || a.tab_name || a.address,
    }));
    const panel = v_flex().id("legion").size_full().overflow_y_scroll().overflow_x_scroll().p(12).gap(12).text_size(12).text_color(t.foreground)
      .child(h_flex().items_center().gap(8).py(3)
        .child(svg("mods/gitui/assets/legion.svg").size(21).text_color(t.accent))
        .child(div().font_semibold().text_size(17).child("AI 军团"))
        .child(div().flex_1()).child(pill(`${roots.length} Pi`, t.selected).text_color(t.muted)));
    if (!roots.length) return panel.child(div().text_color(t.dim).child("当前空间没有 Pi 会话"));

    const master = roots.find(a => a.address === this.master) ?? roots.find(a => a.focused)
      ?? roots.find(a => a.tasks.length) ?? roots[0];
    return panel.children(roots.map(a => {
      const open = a === master && this.closed !== a.address;
      const node = v_flex().flex_none().child(banner(t, a, open, () => {
        this.master = a.address;
        this.closed = open ? a.address : null;
      }));
      if (open) node.children(this.groups(t, taskTree(a.tasks), [a.address], all, space));
      return node;
    }));
  }

  groups(t, tasks, path, all, space) {
    const groups = new Map(path.length === 1 ? [...roles.keys()].map(role => [role, []]) : []);
    for (const task of tasks) {
      const role = task.agent || "other";
      if (!groups.has(role)) groups.set(role, []);
      groups.get(role).push(task);
    }
    return [...groups].map(([role, members], i) => {
      const [label, symbol, color] = roles.get(role) ?? ["", "layers", t.accent];
      const node = branch(t.is_dark ? "#646587" : "#ADAFE1", i === groups.size - 1, 18, 37).pt(12)
        .child(roleCard(t, role, members.length, label, symbol, color));
      const key = `${path.at(-1)}:${role}`;
      for (let j = 0; j < members.length; j += 2) {
        const pair = members.slice(j, j + 2);
        const row = branch(color + "99", j + 2 >= members.length, 12, 10).min_w(215);
        let selected;
        row.child(h_flex().items_start().children(pair.map((task, index) => {
          const id = `${key}:${task.session}:${task.id ?? task.n}`;
          const active = this.selected.get(key) === id;
          if (active) selected = task;
          const cell = v_flex().flex_1().min_w(0).relative().pt(18).px(3);
          cell.child(div().absolute().top(8).left(0).w(index === pair.length - 1 ? "50%" : "100%").h(2).bg(color + "99"))
            .child(div().absolute().top(8).left("50%").h(10).w(2).bg(color + "99"))
            .child(seat(t, task, id, active, color, () => {
              if (active) this.selected.delete(key);
              else this.selected.set(key, id);
            }));
          if (active) cell.child(div().ml("50%").w(2).h(12).bg(color));
          return cell;
        })).when(j > 0 && pair.length === 1, el => el.child(div().flex_1().px(3))));
        if (selected) row.children(this.details(t, selected, color, path, all, space));
        node.child(row);
      }
      return node;
    });
  }

  details(t, task, color, path, all, space) {
    const detail = v_flex().p(10).gap(6).rounded(9).border_1().border_color(color).bg(color + "0C")
      .child(div().whitespace_normal().child(task.task));
    const progress = [task.action, task.elapsed].filter(Boolean).join(" · ");
    if (progress) detail.child(line(progress).text_color(t.dim));
    const button = (id, text, click) => pill(text, color).id(id).text_color("#FFFFFF").cursor_pointer().on_click(click);
    const parent = path.at(-1);
    if (task.room) {
      detail.child(button(`details-room-${parent}:${task.agent}:${task.id ?? task.n}`, "进入讨论室", () => openDiscussion(task)));
    }
    if (task.owner) {
      const { reports, ...target } = task;
      detail.child(button(`details-${parent}:${task.agent}`, "任务详情", () => showSdkTask(target)));
      if (reports?.length) return [detail, ...this.groups(t, reports, [...path, `${parent}:${task.id}`], all, space)];
    } else if (task.terminal && !path.includes(task.terminal)) {
      detail.child(button(`open-${task.terminal}`, "打开终端", () => {
        const target = currentChild(parent, task, terminals());
        if (target) openHelper(target, space);
      }));
      const children = piChildren(all.get(task.terminal), all);
      if (children.length) return [detail, ...this.groups(t, taskTree(children), [...path, task.terminal], all, space)];
    }
    return [detail];
  }
}
