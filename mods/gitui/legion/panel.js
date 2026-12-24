import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run } from "herdr";
import { archiveSelected, restoreMember, toggleCompleted } from "../agents/address.js";
import { openReorganization } from "../agents/reorganization.js";
import { icon } from "../tasks/task-ui.js";
import { asset, line } from "./elements.js";

function layoutChoices(t, layouts, layout, select) {
  return h_flex().id("swarm-layout-options").role("list_box").accessibility_label("军团布局")
    .flex_none().mx(12).mb(6).p(3).gap(3).rounded(8).bg(t.chrome)
    .children(Object.entries(layouts).map(([id, { label }]) => {
      const current = id === layout;
      return h_flex().id(`layout-${id}`).role("list_box_option").aria_selected(current)
        .flex_1().h(26).items_center().justify_center().gap(4).rounded(6).cursor_pointer()
        .hover(el => el.bg(t.hover)).child(label)
        .when(current, el => el.min_w(50).bg(t.hover).text_color(t.accent).font_semibold().child("✓"))
        .on_click((_, cx) => select(id, cx));
    }));
}

function archivePanel(t, archived, candidates) {
  const panel = v_flex().id("swarm-archived").max_h(180).overflow_y_scroll().mx(12).gap(3);
  const row = (task, restore) => h_flex().id(`${restore ? "restore" : "archive"}-${task.owner}-${task.session}-${task.id}`)
    .items_center().gap(8).h(30).flex_none().px(8).rounded(7).cursor_pointer().hover(el => el.bg(t.hover))
    .tooltip(task.task).child(line(`#${task.n} · ${task.member || task.agent}`).flex_1())
    .child(restore ? "恢复" : "归档")
    .on_click((_, cx) => { if (restore) restoreMember(task); else archiveSelected([task]); cx.notify(); });
  if (candidates.length) panel.child(h_flex().h(30).flex_none().items_center().px(8)
    .child(line(`建议归档 ${candidates.length}`).flex_1().font_semibold())
    .child(div().id("archive-suggested").cursor_pointer().text_color(t.accent).child("归档以下成员")
      .tooltip("仅建议已完成、无上下级且未复用的普通成员。组长不列入建议。")
      .on_click((_, cx) => { archiveSelected(candidates); cx.notify(); })))
    .children(candidates.map(task => row(task, false)));
  if (archived.length) panel.child(line(`已归档 ${archived.length}`).px(8).text_color(t.muted))
    .children(archived.map(task => row(task, true)));
  if (!candidates.length && !archived.length) panel.child(line("暂无可归档或恢复的成员").text_color(t.muted));
  return panel;
}

export default class Panel {
  render(t, { session, master, roots, title, completed, archived, candidates, create, layouts, layout, selectLayout, snapshot }) {
    if (session !== this.session) {
      this.session = session;
      this.showArchive = false;
      this.switching = false;
      this.layoutOpen = false;
    }
    if (layout !== this.layout) {
      this.layout = layout;
      this.layoutOpen = false;
    }
    const panel = v_flex().id("legion").size_full().text_size(12).text_color(t.foreground);
    const heading = h_flex().flex_none().items_center().gap(4)
      .child(asset("swarm", 20).text_color(t.accent));
    if (layout === undefined) heading.child(line("AI 军团").text_size(16).font_semibold());
    else heading.id("swarm-layout").role("button").h(28).px(4).rounded(7).cursor_pointer()
      .hover(el => el.bg(t.hover)).when(this.layoutOpen, el => el.bg(t.hover))
      .tooltip("切换 AI 军团布局").accessibility_label(`切换军团布局，当前：${layouts[layout]}`)
      .child(line(layouts[layout].label).text_size(13).font_semibold())
      .child(icon("chevron-down", 10).text_color(t.muted))
      .on_click((_, cx) => { this.layoutOpen = !this.layoutOpen; cx.notify(); });
    const canSwitchMaster = roots.length > 1;
    const pick = h_flex().id("swarm-master").flex_initial().min_w(canSwitchMaster ? 15 : 0).items_center().gap(3)
      .text_color(t.muted).child(line(master.address))
      .tooltip(canSwitchMaster ? `切换司令 · ${master.address}` : master.address);
    if (canSwitchMaster) pick.h(28).cursor_pointer().child(icon("chevron-down", 12))
      .on_click((_, cx) => {
        this.layoutOpen = false;
        this.switching = !this.switching;
        cx.notify();
      });
    const reorg = snapshot && Object.hasOwn(snapshot, "reorg");
    const archivedCount = reorg ? new Set([...(snapshot.children ?? []), ...(snapshot.members ?? [])].filter(m => m?.memberState === "archived" && m.memberId).map(m => m.memberId)).size : archived.length;
    const actions = h_flex().flex_none().max_w_full().ml_auto().items_center().gap(5)
      .child(h_flex().id("swarm-archive").flex_initial().min_w(0).items_center().px(7).h(28).rounded(9).cursor_pointer()
        .hover(el => el.bg(t.hover)).tooltip("查看归档建议，归档或恢复当前司令的成员")
        .child(line(`${reorg ? "整编" : "隐藏"} ${archivedCount}`)).on_click((_, cx) => {
          if (reorg) { openReorganization(master.address, snapshot.session); return; }
          this.layoutOpen = false;
          this.showArchive = !this.showArchive;
          cx.notify();
        }))
      .child(!create ? line("派工已关闭 · /subagents on").text_color(t.muted) : h_flex().id("swarm-new").flex_none().items_center().gap(4).px(10).h(28).rounded(9).cursor_pointer()
        .bg("#5946E6").hover(el => el.bg("#735EFF")).text_color("#FFFFFF").font_semibold()
        .child(icon("plus", 14)).child("编组").on_click((event, cx) => {
          this.layoutOpen = false;
          create(event, cx);
        }));
    // Wrap the actions as a group while leaving room for the commander picker.
    panel.child(h_flex().w_full().flex_none().flex_wrap().items_center().gap(5).px(12).py(7)
      .child(h_flex().flex_1().min_w(112).items_center().gap(5).child(heading).child(pick))
      .child(actions));
    if (this.layoutOpen) panel.child(layoutChoices(t, layouts, layout, (id, cx) => {
      this.layoutOpen = false;
      selectLayout(id);
      cx.notify();
    }));
    if (completed.count) panel.child(h_flex().id("swarm-completed").mx(12).px(8).h(26).flex_none().items_center()
      .rounded(7).cursor_pointer().text_color(t.muted).hover(el => el.bg(t.hover))
      .tooltip("展开或收起已完成成员，不影响任务历史")
      .child(`已完成 ${completed.count} · ${completed.expanded ? "收起" : "展开"}`)
      .on_click((_event, cx) => { toggleCompleted(completed); cx.notify(); }));
    if (this.showArchive) panel.child(archivePanel(t, archived, candidates()));
    if (this.switching) panel.child(v_flex().id("swarm-picker").max_h(180).overflow_y_scroll().mx(12).gap(3)
      .children(roots.map(a => h_flex().id(`pick-${a.address}`).items_center().gap(8).h(31).px(8).rounded(7)
        .cursor_pointer().hover(el => el.bg(t.hover)).child(line(a.address).text_color(t.muted)).child(line(title(a)))
        .on_click((_, cx) => { this.switching = false; run("agent.focus", { terminal: a.address }); cx.notify(); }))));
    return panel;
  }
}
