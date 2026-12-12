import { View } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, exec, focused, hc, nextCommand, notify, panes, props, spaces, theme, window } from "herdr";
import { closeAgent, closeSubagents, paste } from "./address.js";
import { location, openProject } from "./repository.js";
import Tabs, { openApp } from "./tabs.js";
import Menu from "./menu.js";
import SheetSide from "./sheet-side/main.js";

function agentMenu(t, options) {
  const { hcAddress, parent, tab, overlay } = options;
  const item = (id, label, action) => h_flex().id(id).h(31).px(8).rounded(7).items_center()
    .text_color(t.foreground).cursor_pointer().hover(el => el.bg(t.hover))
    .on_click((_event, cx) => {
      closeOverlay(overlay);
      action(cx);
    })
    .child(label);

  const items = [item("copy-address", "Copy Address", cx => cx.write_to_clipboard(hcAddress))];
  if (options.children?.length) {
    items.push(item("close-subagents", "Close Subagents", () => closeSubagents(options)));
  }
  if (parent || tab) items.push(item("close-tab", "Close", () => closeAgent(options)));
  return v_flex().w_full().p(5).bg(t.popover).text_size(12.8).children(items);
}

export default class GitUI extends View {
  init(_, cx) {
    const options = props();
    if (options?.part === "tabs") this.child = cx.new(Tabs, options);
    else if (options?.target && (options.tab === "tab" || options.tab === "pane")) this.child = cx.new(Menu, options);
    // Read live focus in the root render; retained child views can keep stale agent selection.
    else if (options?.sidebar === "sheet-side") this.side = new SheetSide(options, cx);
    const list = this.side?.agents;
    const toolbar = options?.part === "tabs" && !options.hidden;
    if (checking() || (!toolbar && !list)) return;
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "paste") paste(cx, list);
        else if (toolbar) openApp(command, cx);
      }
    });
  }

  open(launcher, cx) {
    if (this.busy) return;
    const repo = location(spaces().find(s => s.active), focused(), panes(), window()?.platform);
    this.busy = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        await openProject("gitui", repo, exec, hc, launcher);
      } catch (e) {
        notify({ title: "GitUI", body: String(e.message || e), level: "error" });
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  render() {
    if (this.child) return this.child;
    if (this.side) return this.side.render();
    const t = theme();
    const options = props();
    if (options?.hcAddress) return agentMenu(t, options);
    const button = h_flex().id("open-gitui").items_center().cursor_pointer()
      .h(26).px(8).rounded(6).text_size(12).text_color(t.foreground).bg(t.raised)
      .hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label("Open in GitUI").tooltip("Open in GitUI")
      .on_mouse_down("left", (_, cx) => cx.stop_propagation())
      .on_click((_, cx) => this.open(options?.gitui, cx))
      .child(this.busy ? "Opening…" : "Open in GitUI");
    return h_flex().size_full().items_center().px(8).child(button);
  }
}
