import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay, terminals } from "herdr";
import { piChildren } from "./pi-children.js";
import * as client from "../discussion/discussion-client.js";
import { showSdkTask } from "../tasks/task-ui.js";

export function openReorganization(owner, session, memberId) {
  openOverlay({ mod: "gitui", kind: "dialog", width: 560, height: 500, props: { reorganization: { owner, session, memberId } } });
}

export default class Reorganization {
  constructor({ reorganization }, cx) {
    this.key = reorganization;
    this.selected = new Set();
    this.refresh(cx);
  }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    this.preview = null;
    this.selected.clear();
    this.error = "";
    cx.spawn(async cx => {
      try { this.preview = await client.controlMembers(this.key.owner, this.key.session, { action: "preview" }); }
      catch (error) { this.error = String(error?.message || error); }
      finally { this.busy = false; cx.notify(); }
    });
  }

  act(action, cx) {
    if (this.busy || !this.preview?.complete || !this.selected.size) return;
    const memberIds = [...this.selected];
    if (!memberIds.every(id => this.preview.members.some(m => m.memberId === id && (action === "archive" ? m.eligible && !m.archived : m.archived)))) return;
    const previewId = this.preview.previewId;
    this.busy = true;
    this.preview = null;
    this.selected.clear();
    cx.spawn(async cx => {
      try { this.result = await client.controlMembers(this.key.owner, this.key.session, { action, previewId, memberIds }); this.error = ""; }
      catch (error) { this.error = String(error?.message || error); }
      finally { this.busy = false; cx.notify(); }
    });
  }

  render(t) {
    const button = (id, label, action, enabled = true) => div().id(id).px(8).py(4).rounded(6)
      .text_color(enabled ? t.accent : t.muted).when(enabled, el => el.cursor_pointer().on_click((_, cx) => {
        cx.stop_propagation();
        action(cx);
      })).child(label);
    const view = v_flex().size_full().p(12).gap(8).bg(t.popover).text_color(t.foreground)
      .child(`成员整编 · ${this.key.owner} / ${this.key.session}`);
    if (this.error) view.child(div().text_color(t.blocked).child(this.error));
    if (this.busy) view.child("正在请求 Pi…");
    if (this.result) view.child(`保留 ${this.result.kept} · 归档 ${this.result.archived} · 跳过 ${this.result.skipped} · 召回 ${this.result.recalled}`);
    if (this.preview && !this.preview.complete) view.child("名单不完整，禁止确认；请刷新重试。");
    const list = v_flex().flex_1().min_h(0).overflow_y_scroll().gap(3);
    const members = this.preview?.members ?? [];
    const target = members.find(m => m.memberId === this.key.memberId);
    if (this.key.memberId && this.preview && !target) view.child("目标成员不在预览名单中，请核对会话并刷新。");
    const ordered = target ? [target, ...members.filter(m => m !== target)] : members;
    for (const m of ordered) {
      const selectable = m.archived || m.eligible;
      const row = h_flex().id(`reorg-member-${m.memberId}`).items_center().gap(6).px(6).py(4)
        .child(`${this.selected.has(m.memberId) ? "☑" : "☐"} ${m.name} · ${m.role} · ${m.memberId}${m.latestTaskId ? ` / ${m.latestTaskId.slice(0, 12)}` : ""}${m.archived ? " · 已归档" : m.reason ? ` · ${m.reason}` : ""}`);
      if (m === target) row.child(div().text_color(t.accent).child("定位成员"));
      if (selectable && !this.busy && this.preview.complete) row.cursor_pointer().on_click((_, cx) => {
        if (this.selected.has(m.memberId)) this.selected.delete(m.memberId); else this.selected.add(m.memberId);
        cx.notify();
      });
      if (m.latestTaskId) row.child(button(`reorg-task-${m.memberId}`, "交付", () => {
        const all = new Map(terminals().map(item => [item.address, item]));
        const task = piChildren(all.get(this.key.owner), all).find(item => item.session === this.key.session && item.memberId === m.memberId && item.id === m.latestTaskId);
        if (task) showSdkTask(task);
      }));
      list.child(row);
    }
    view.child(list);
    const selected = [...this.selected].map(id => this.preview?.members.find(m => m.memberId === id));
    return view.child(h_flex().gap(8)
      .child(button("reorg-refresh", "刷新预览", cx => this.refresh(cx), !this.busy))
      .child(button("reorg-archive", "确认归档", cx => this.act("archive", cx), !this.busy && !!this.preview?.complete && selected.length > 0 && selected.every(m => m?.eligible && !m.archived)))
      .child(button("reorg-recall", "确认召回", cx => this.act("recall", cx), !this.busy && !!this.preview?.complete && selected.length > 0 && selected.every(m => m?.archived))));
  }
}
