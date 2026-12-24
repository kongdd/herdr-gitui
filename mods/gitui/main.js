import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, nextCommand, props, theme } from "herdr";
import { archiveMember, closeAgent, closeSubagents, paste, transferMember } from "./agents/address.js";
import Tabs, { openApp } from "./views/tabs.js";
import Changes from "./views/changes.js";
import Legion from "./legion/index.js";
import Discussion from "./discussion/discussion.js";
import Reorganization, { openReorganization } from "./agents/reorganization.js";
import Menu from "./views/menu.js";
import { SdkTask } from "./tasks/sdk-task.js";
import { showSdkTask } from "./tasks/task-ui.js";
import { friday } from "./audio/friday.js";
import SheetSide from "./sheet-side/main.js";

function agentMenu(t, options) {
  const { hcAddress, parent, tab, overlay, transfer } = options;
  const item = (id, label, action) => {
    const row = h_flex().id(id).h(31).flex_none().px(8).rounded(7).items_center().child(label);
    if (!action) return row.text_color(t.dim).tooltip("没有可关闭的子任务");
    return row.text_color(t.foreground).cursor_pointer().hover(el => el.bg(t.hover))
      .on_click((_event, cx) => {
        closeOverlay(overlay);
        action(cx);
      });
  };

  const copyItem = (id, label, address) => item(id, label, cx => cx.write_to_clipboard(address))
    .justify_between().child(div().text_size(11).text_color(t.muted).child(address));
  const localAddress = hcAddress.slice(hcAddress.lastIndexOf("/") + 1);
  const addressItems = hcAddress.includes("/")
    ? [copyItem("copy-address", "Copy Address", hcAddress), copyItem("copy-address-local", "Copy Address Local", localAddress)]
    : [copyItem("copy-address-local", "Copy Address Local", localAddress)];
  const items = options.manager
    ? [item("task-details", "Task Details", () => showSdkTask(options.manager))]
    : addressItems;
  if (options.reorganizationMenu) items.push(item("reorganize-members", "成员整编", () => openReorganization(options.reorganizationMenu.owner, options.reorganizationMenu.session, options.reorganizationMenu.memberId)));
  if (options.archivable) items.push(item("archive-member", "归档成员", () => archiveMember(options.manager)));
  if (parent || tab) items.push(item("close-agent", "Close Agent", () => closeAgent(options)));
  const hasChildren = options.children?.length || options.sdk?.length;
  items.push(item("close-subagents", "Close Subagents", hasChildren && (cx => closeSubagents(options, cx))));
  const hasDead = options.dead?.length;
  items.push(item("close-dead-subagents", "Close Subagents Dead", hasDead && (cx => closeSubagents(options, cx, true))));
  const menu = v_flex().w_full().p(5).bg(t.popover).text_size(12.8).children(items);
  if (!transfer) return menu;

  const { expectedParentId, leaders } = transfer;
  const move = leaderId => cx => transferMember(options.manager, { leaderId, expectedParentId }, cx);
  menu.size_full().child(h_flex().id("transfer-title").h(31).flex_none().px(8).items_center().text_color(t.dim)
    .child(expectedParentId === null ? "转交管理权" : "改派管理权"));
  if (expectedParentId !== null) menu.child(item("transfer-recall", "收回至司令（Master）", move(null)));
  if (leaders.length) {
    menu.child(v_flex().id("transfer-leaders").flex_1().min_h(0).overflow_y_scroll().children(leaders.map(leader => {
      const label = `组长 #${leader.n}${leader.member ? ` · ${leader.member}` : ""}`;
      return item(`transfer-to-${leader.id}`, div().min_w(0).truncate().child(label), move(leader.id)).tooltip(label);
    })));
  }
  return menu;
}

export default class GitUI extends View {
  init(_, cx) {
    const options = props();
    // Render live tabs and focus at the root; retained child views can keep stale selections.
    if (options?.sdkTask) { this.sdkTask = new SdkTask(options, cx); return; }
    if (options?.reorganization) { this.reorganization = new Reorganization(options, cx); return; }
    if (options?.discussion) { this.discussion = new Discussion(options, cx); return; }
    if (options?.part === "tabs") this.tabs = new Tabs(options, cx);
    else if (options?.part === "changes") this.changes = new Changes(cx);
    else if (options?.part === "legion") this.legion = new Legion();
    else if (options?.target && (options.tab === "tab" || options.tab === "pane")) this.child = cx.new(Menu, options);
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

  async close() {
    if (this.tabs && !this.tabs.menu) await friday.stop();
  }

  render(cx) {
    if (this.sdkTask) return this.sdkTask.render(theme());
    if (this.reorganization) return this.reorganization.render(theme());
    if (this.discussion) return this.discussion.render(theme());
    if (this.tabs) return this.tabs.render(cx);
    if (this.changes) return this.changes.render(cx);
    if (this.legion) return this.legion.render(theme(), cx);
    if (this.child) return this.child;
    if (this.side) return this.side.render();
    const options = props();
    return options?.hcAddress ? agentMenu(theme(), options) : h_flex();
  }
}
