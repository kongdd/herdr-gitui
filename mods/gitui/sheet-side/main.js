import { agentControls } from "../agents/address.js";
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { checking, keys, layout, run, spaces, theme, window } from "herdr";
import { SpaceList } from "./spaces.js";
import { AgentList, groupedBySpace } from "./agents.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, sidebarMode, rememberWidth, sidebarButton, togglePosition, toggleSidebar } from "./sidebar.js";

export function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

export default class SheetSide {
  constructor(options, cx) {
    if (options.part === "spaces") {
      this.spaces = new SpaceList(cx, !checking());
      this.scroll = ScrollHandle.new();
    } else if (options.part === "agents") this.agents = new AgentList(cx, !checking());
  }

  search(t, mac, width) {
    const hint = formatShortcut(keys().find(k => k.section === "global" && k.action === "app.palette")?.keys, mac);
    return h_flex().id("sheet-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
      .bg(t.hover).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
      .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
      .when(Boolean(hint) && width >= 210, el => el.child(div().flex_none().text_size(11).child(hint)));
  }

  top(t, narrow, mac, width, toggle) {
    const label = narrow ? "Expand sidebar" : sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar";
    // The window buttons take this row's left side, so the search field sits under them.
    // pt(11): the row's middle meets the tab labels' (46 - 35/2), one line across the top.
    return h_flex().size_full().pt(11).pl(toggle.left).pr(8).gap(3).items_center()
      .when(!toggle.inTabs, el => el.child(sidebarButton(t, label, toggle.dy)))
      .when(!narrow && (!mac || window()?.fullscreen), el => el.child(this.search(t, mac, width)));
  }

  revealSpace() {
    if (this.spaces.activeAt >= 0) this.scroll.scroll_to_item(this.spaces.activeAt);
  }

  cancelSpaceDrag(cx) {
    if (this.spaces.pressed === null) return;
    this.spaces.pressed = this.spaces.over = null;
    cx.notify();
  }

  spaceList(t, narrow, mac, width) {
    const searchRow = mac && !narrow && !window()?.fullscreen;
    const allSpaces = spaces();
    const spaceRows = this.spaces.rows(t, narrow, allSpaces);
    const active = allSpaces.find(s => s.active)?.id;
    if (active !== this.revealed || this.spaces.activeAt !== this.revealedAt || this.narrow !== narrow) {
      this.revealed = active;
      this.revealedAt = this.spaces.activeAt;
      this.narrow = narrow;
      this.revealSpace();
    }
    return v_flex().size_full().min_h(0).text_size(13)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") this.cancelSpaceDrag(cx);
      })
      .when(searchRow, el => el.child(h_flex().flex_none().px(8).child(this.search(t, mac, width))))
      .child(h_flex().h(30).flex_none().mt(1).px(narrow ? 0 : 16).items_center().text_color(t.dim)
        .when(narrow, el => el.justify_center())
        .when(!narrow, el => el.text_size(11.5).font_medium().child("Spaces")
          .child(div().flex_1()).child(this.spaces.foldAllButton(t)))
        .child(h_flex().id("sheet-new-space").size(26).items_center().justify_center().rounded(7)
          .hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("New space")
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(15))))
      .child(v_flex().id("sheet-spaces").flex_1().min_h(0).px(narrow ? 0 : 8)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.spaces.activeAt < 0) return;
          this.revealSpace();
          cx.notify();
        })
        .on_mouse_up("left", (_e, cx) => this.cancelSpaceDrag(cx))
        .children(spaceRows));
  }

  // "Agents 12": the window has no status row to count them. Grouped by space, no
  // "Needs you" group says how many need you, so the heading does.
  agentsTitle(t, list) {
    const needs = groupedBySpace() ? list.filter(a => a.status === "blocked").length : 0;
    return h_flex().gap(6).items_center().child("Agents")
      .when(list.length > 0, el => el.child(div().text_color(t.dim).opacity(0.8).child(String(list.length))))
      .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`${needs} ${needs === 1 ? "needs" : "need"} you`)));
  }

  agentList(t, narrow, width) {
    const { list, rows, empty } = this.agents.render(t, narrow, width);
    return v_flex().size_full().min_h(0).text_size(13)
      .when(!narrow, el => el.child(h_flex().h(30).flex_none().px(8).mx(8).mt(6).items_center().justify_between()
        .text_size(11.5).font_medium().text_color(t.dim).child(this.agentsTitle(t, list)).child(agentControls(t))))
      .when(!narrow && empty, el => el.child(div().px(16).text_size(12).line_height("18px").text_color(t.dim)
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .child(div().relative().flex_1().min_h(0)
        .child(v_flex().id("sheet-agents").size_full().px(narrow ? 0 : 8)
          .overflow_y_scroll().children(rows))
        .child(div().absolute().right(0).top(0).bottom(0).w(7).overflow_hidden()
          .child(Scrollbar.vertical("sheet-agents").absolute().inset_0().right(-2).opacity(0.55).mode("scrolling"))))
      .when(narrow, el => el.child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(div().id("sheet-agents-expand").text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip("Expand sidebar")
          .on_click(toggleSidebar).child("»"))));
  }

  render() {
    const t = theme();
    const root = layout();
    const node = findNode(root, SIDEBAR.id);
    const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = !expanded(width);
    if (this.agents) return this.agentList(t, narrow, width);
    const mac = window()?.platform === "macos";
    if (this.spaces) return this.spaceList(t, narrow, mac, width);
    rememberWidth(root, node);
    return this.top(t, narrow, mac, width, togglePosition(root, node))
      .on_size_change((_size, cx) => cx.notify());
  }
}
