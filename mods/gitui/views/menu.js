import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, keys, openOverlay, panes, run, terminals, theme, window } from "herdr";
import { formatShortcut } from "../sheet-side/main.js";

export function openTabMenu(id, space) {
  const candidates = panes().filter(p => p.tab === id && p.terminal);
  const pane = candidates.find(p => p.focused || p.zoomed) ?? candidates.find(p => p.program?.agent) ?? candidates[0];
  openOverlay({ mod: "gitui", kind: "popup", width: 200, height: pane ? 143 : 112,
    props: { tab: "tab", target: { id, space, terminal: pane?.terminal } } });
}

// Herdr replaces the entire terminal menu. Keep its actions scoped to the clicked target.
function items({ tab, target: { terminal, pane, id, space } }) {
  const rows = terminal ? [["Copy Address", "files", "copy", { terminal }]] : [];
  if (tab === "tab") return rows.concat([
    ["Rename", "square-pen", "tab.rename", { id }],
    ["New tab", "plus", "tab.new", { space }],
    ["Close", "x", "tab.close", { id }],
  ]);

  const inTab = panes().some(p => p.pane === pane);
  if (inTab) rows.push(
    ["Rename", "square-pen", "pane.rename", { pane }],
    ["Split right", "panel-right", "pane.split", { direction: "right", pane }],
    ["Split down", "panel-bottom", "pane.split", { direction: "down", pane }],
    ["Zoom", "square", "pane.zoom", { pane }],
  );
  const all = terminals();
  const term = all.find(t => t.address === terminal);
  if (term) {
    const program = term.labels?.["herdr.right-click"] === "program";
    rows.push([program ? "Use Herdr right-click menu" : "Send right-clicks to pane",
      "terminal", "terminal.right_click", { terminal, to: program ? "menu" : "program" }]);
    const parent = term.parent && all.find(t => t.address === term.parent);
    if (parent) rows.push([`Send back to ${parent.name || parent.address}`, "terminal", "terminal.park", { terminal }]);
  }
  if (inTab) rows.push(["Close pane", "x", "pane.close", { pane }]);
  return rows;
}

export default class Menu extends View {
  init(options, cx) {
    this.options = options;
    this.at = 0;
    this.focus = cx.focus_handle();
    this.focus.focus();
  }

  render() {
    const t = theme(), rows = items(this.options);
    const bindings = keys().filter(k => k.section === "global");
    const mac = window()?.platform === "macos";
    const close = () => closeOverlay(this.options.overlay);
    const choose = (i, cx) => {
      if (!rows[i]) return;
      const [, , command, args] = rows[i];
      close();
      if (command === "copy") cx.write_to_clipboard(args.terminal);
      else run(command, args);
    };
    return v_flex().id("menu").track_focus(this.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return close();
        if (e.key === "enter") return choose(this.at, cx);
        if (e.key !== "up" && e.key !== "down") return;
        this.at = (this.at + (e.key === "down" ? 1 : -1) + rows.length) % rows.length;
        cx.notify();
      })
      .children(rows.map(([label, icon, command, args], i) => {
        const key = bindings.find(k => k.action === command || k.action === `${command}:${args.direction}`);
        const hint = command === "copy" ? args.terminal : formatShortcut(key?.keys, mac);
        return v_flex()
          .when(i > 0 && command.endsWith(".close"), el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
          .child(h_flex().id(`mi-${i}`).h(31).px(8).gap(9).rounded(7).items_center().text_color(t.foreground)
            .when(i === this.at, el => el.bg(t.selected)).hover(el => el.bg(t.hover))
            .on_click((_, cx) => choose(i, cx))
            .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14).flex_none().text_color(t.muted))
            .child(div().flex_1().child(label))
            .child(div().text_size(11).text_color(t.dim).child(hint)));
      }));
  }
}
