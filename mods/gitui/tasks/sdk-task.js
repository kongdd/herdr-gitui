import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, TextareaState } from "gpui-base";
import { composer } from "./task-composer.js";
import { TaskChat } from "./task-chat.js";
import { checking, closeOverlay, exec, notify, pickFolder, terminals, writeTextFile } from "herdr";
import { configureControlClient } from "../discussion/discussion-client.js";
import { avatar, icon, roles } from "./task-ui.js";
import { memberInfo, membershipLabel } from "../agents/pi-children.js";
import { machineOf } from "../sheet-side/machines.js";

const label = value => typeof value === "string" ? value.slice(0, 4096) : "";
const active = status => status === "pending" || status === "running";
const control = configureControlClient({
  exec: (...args) => exec(...args),
  terminals: () => terminals(),
  machineOf,
});

export async function controlTask(task, verb, text) {
  return control.controlTask(task, verb, text);
}

export async function controlRoom(task, action, payload = {}) {
  return control.controlRoom(task, action, payload);
}

async function exportChat(n, entries) {
  try {
    const folder = await pickFolder({ prompt: "导出 Markdown" });
    if (!folder) return;
    const path = `${folder}/task-${Number(n)}-${Date.now()}.md`;
    const lines = [`# 任务 #${n}（已加载的消息预览）`];
    for (const entry of entries) {
      if (!entry.section) lines.push(entry.user ? "## 用户" : "## 助手");
      if (entry.verdict) lines.push(`**${entry.verdict}**`);
      lines.push(entry.text);
    }
    await writeTextFile(path, lines.join("\n\n") + "\n", null);
    notify({ title: "对话已导出", body: path, level: "success" });
  } catch (e) {
    notify({ title: "导出失败", body: String(e.message || e), level: "error" });
  }
}

const states = new Map([
  ["completed", "已完成"], ["running", "执行中"], ["pending", "等待中"],
  ["failed", "失败"], ["blocked", "受阻"], ["partial", "部分完成"],
  ["aborted", "已中止"], ["cancelled", "已取消"], ["skipped", "已跳过"],
]);

function header(t, task, owner) {
  const { agent, n, status, elapsed, turns, contextPercent } = task;
  const role = label(agent) || "Subagent";
  const current = label(task.model) || "未上报";
  const model = task.nextModel ? `${current} → ${label(task.nextModel)}（待切换）`
    : task.quotaPaused ? `${current}（额度耗尽，等待换模）` : current;
  const [, symbol, color] = roles.get(role) ?? ["", "layers", t.accent];
  const tint = status === "completed" ? (t.is_dark ? "#49D2A0" : "#087B57")
    : active(status) ? t.accent : t.blocked;
  const percent = Math.min(100, Math.max(0, Math.round(contextPercent)));
  const meta = [owner, elapsed, Number.isFinite(turns) && `${turns} 轮`].filter(Boolean).join("  ·  ");

  return h_flex().flex_1().min_w(0).items_center().gap(8).tooltip(meta)
    .child(avatar(symbol, color, 26))
    .child(div().min_w(0).truncate().font_semibold().text_size(15).child(role[0].toUpperCase() + role.slice(1)))
    .child(div().text_color(t.dim).child(`#${n}`))
    .child(div().flex_none().text_size(12).text_color(tint).child(states.get(status) ?? label(status)))
    .child(div().id("sdk-model").flex_1().min_w(0).truncate().text_size(12).text_color(t.muted)
      .tooltip(`${model} · ${meta}`).child(model))
    .when(Number.isFinite(contextPercent), el => el.child(div().flex_none().text_size(12)
      .text_color(percent >= 90 ? t.blocked : t.muted).tooltip(`上下文占用 ${percent}%`).child(`${percent}%`)));
}

export class SdkTask {
  chat = new TaskChat();
  revision = 0;

  constructor({ sdkTask, overlay }, cx) {
    this.assignments = sdkTask.assignments ?? [sdkTask];
    this.assignment = this.assignments.length - 1;
    this.key = sdkTask;
    this.task = sdkTask;
    this.overlay = overlay;
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.input = TextareaState.new({ placeholder: "补充指令…" });
    this.input.set_auto_grow(1, 5);
    this.input.on("change", (_, cx) => cx.notify());
    this.input.on("submit", (_, cx) => this.send(cx));
    this.search = InputState.new({ placeholder: "搜索对话，留空时跳转到上一个或下一个提问" });
    this.search.on("change", (_, cx) => { this.match = undefined; cx.notify(); });
    this.search.on("submit", (e, cx) => this.find(e.shift ? -1 : 1, cx));
    if (checking()) return;
    this.request("status", cx);
    cx.timer?.every(2500, cx => {
      if (active(this.task.status) && !this.busy && !this.polling && !this.confirm && !this.error)
        this.request("status", cx, true);
    });
  }

  selectAssignment(index, cx) {
    if (index < 0 || index >= this.assignments.length || index === this.assignment) return;
    ++this.revision;
    this.assignment = index;
    this.key = this.task = this.assignments[index];
    this.chat = new TaskChat();
    this.input.set_value("");
    this.busy = this.polling = this.cancelled = this.confirm = this.more = false;
    this.error = this.pollError = "";
    this.copied = this.match = undefined;
    this.request("status", cx);
  }

  send(cx, verb = "steer") {
    const text = this.input.value().trim();
    if (this.key.historical || this.assignment !== this.assignments.length - 1 || this.busy || !text || !this.task.canSteer || this.task.status !== "running") return;
    if (verb === "interrupt" && this.task.flow !== "running") return;
    this.request(verb, cx, false, text);
    cx.notify();
  }

  request(verb, cx, poll = false, text) {
    if (this.busy || (verb !== "status" && (this.key.historical || this.assignment !== this.assignments.length - 1))) return;
    // A foreground action supersedes an in-flight poll, never the other way around.
    const revision = ++this.revision;
    const key = this.key;
    this.polling = poll;
    this.busy = !poll;
    if (!poll) {
      this.confirm = false;
      this.copied = null;
      this.error = this.pollError = "";
    }
    cx.spawn(async cx => {
      try {
        const reply = await controlTask(key, verb, text);
        if (revision !== this.revision) return;
        if (verb !== "status" && verb !== "cancel") {
          if (text && this.input.value().trim() === text) this.input.set_value("");
          this.busy = false;
          this.request("status", cx);
          return;
        }
        if (verb === "cancel") this.cancelled = true;
        this.pollError = "";
        const old = this.task;
        const { managerId, memberState, standbyReason, assignable, memberId, ...status } = reply;
        const membership = memberId === old.memberId
          ? memberInfo({ managerId, memberState, standbyReason, assignable, memberId }) : {};
        this.task = { ...old, ...status, ...membership, ...(membership.memberState ? { memberInfoInvalid: false } : {}), flow: reply.flow };
        const message = old.chatCount !== this.task.chatCount || old.answer !== this.task.answer;
        if (active(old.status) && (message || old.toolCount !== this.task.toolCount)) {
          this.chat.follow = this.chat.atBottom();
          if (message && this.chat.ready && !this.chat.follow) this.chat.unread = true;
        }
      } catch (e) {
        if (revision !== this.revision) return;
        const message = String(e.message || e);
        if (poll) this.pollError = message;
        else this.error = message;
      } finally {
        if (revision === this.revision) {
          this.busy = this.polling = false;
          cx.notify();
        }
      }
    });
  }

  toggleSize(cx) {
    this.chat.resize(cx);
    this.expanded = !this.expanded;
  }

  searchMode(open, cx) {
    this.searching = open;
    this.match = undefined;
    if (open) this.search.focus();
    else this.focus.focus();
    cx.notify();
  }

  onKey({ keystroke }, cx) {
    if (keystroke === "cmd-f" || keystroke === "ctrl-f") this.searchMode(true, cx);
    else if (keystroke === "escape" && this.searching) this.searchMode(false, cx);
    else return;
    cx.stop_propagation();
  }

  get query() {
    return this.searching ? this.search.value().trim().toLowerCase() : "";
  }

  matches() {
    const query = this.query;
    return this.chat.entries.filter(entry => query ? entry.text.toLowerCase().includes(query) : entry.user);
  }

  find(step, cx) {
    const matches = this.matches();
    if (!matches.length) return;
    const from = this.match ?? (this.query ? -1 : this.chat.current);
    const target = step > 0 ? matches.find(entry => entry.index > from) ?? matches[0]
      : matches.findLast(entry => entry.index < from) ?? matches.at(-1);
    this.match = target.index;
    this.chat.jump(target.index, cx);
  }

  render(t) {
    return h_flex().size_full().items_center().justify_center().child(this.panel(t));
  }

  panel(t) {
    const { n, status } = this.task;
    const button = (id, title, click, color = t.foreground) => h_flex().id(`sdk-${id}`).h(30).px(10).rounded(7)
      .items_center().justify_center().cursor_pointer().text_color(color).hover(el => el.bg(t.hover))
      .child(title).on_click((_, cx) => { click(cx); cx.notify(); });
    const copy = (id, title, value) => button(id, this.copied === id ? "已复制" : title, cx => {
      cx.write_to_clipboard(value);
      this.copied = id;
    }, t.accent);
    const limited = this.task.toolCount > this.task.tools?.length || this.task.chatCount > this.task.chats?.length;
    const current = !this.key.historical && this.assignment === this.assignments.length - 1;
    const controllable = current && active(status) && !this.busy && !this.error && !this.cancelled;
    const flow = !this.cancelled && status === "running" && !this.task.quotaPaused && this.task.flow;
    const state = { pausing: "等待当前轮结束后暂停", paused: "已暂停，保留会话和并发名额", interrupting: "已请求打断，等待旧操作退出" }[flow];
    const note = this.error || this.pollError || (this.busy ? "正在连接 Pi…" : this.cancelled ? "已请求取消" :
      this.confirm ? (this.task.room ? "结束整场讨论？" : `取消任务 #${n} 及其下属任务？`) :
      this.task.quotaPaused ? `请在主 Pi 输入 /taskmodel ${n} provider/model 切换模型` : state || (limited ? "仅显示最近的记录" : ""));

    const canSteer = current && status === "running" && this.task.canSteer && !this.cancelled;
    const actions = ({ index, text }) => h_flex().absolute().right(0).top(0).bg(t.popover).rounded(7).shadow_sm()
      .text_size(11).items_center()
      .child(copy(`copy-${index}`, "复制", text).h(24))
      .when(canSteer, row => row.child(button(`quote-${index}`, "引用", () => {
        const draft = this.input.value();
        this.input.set_value((draft ? draft + "\n\n" : "") + text.replace(/^/gm, "> ") + "\n\n");
        this.input.focus();
      }).h(24).tooltip("引用到输入框，不会自动发送")));
    const chat = this.chat.render(t, this.task, copy, this.busy, this.query, actions);
    const matches = this.searching ? this.matches() : [];
    const position = matches.findIndex(entry => entry.index === this.match) + 1;
    return v_flex().id("sdk-task").relative().size_full().bg(t.popover).text_color(t.foreground).text_size(13)
      .when(!this.expanded, el => el.max_w(800).max_h(640).rounded(12).shadow_md().overflow_hidden()
        .on_mouse_down_out(() => closeOverlay(this.overlay)))
      .track_focus(this.focus).on_key_down((e, cx) => this.onKey(e, cx))
      .child(h_flex().flex_none().items_center().gap(3).pl(20).pr(12).py(8).border_b(1).border_color(t.border)
        .child(header(t, this.task, this.key.owner))
        .when(controllable && flow === "running", row =>
          row.child(button("pause", "暂停", cx => this.request("pause", cx), t.muted)))
        .when(controllable && (flow === "paused" || flow === "pausing"), row =>
          row.child(button("continue", flow === "paused" ? "继续" : "撤回暂停", cx => this.request("continue", cx))))
        .child(button("search", icon("search", 15), cx => this.searchMode(!this.searching, cx),
          this.searching ? t.accent : t.muted).tooltip("搜索对话 / 跳转提问"))
        .child(button("top", "↑", cx => this.chat.jump(0, cx), t.muted).tooltip("回到顶部"))
        .child(button("latest", "↓", cx => this.chat.jump(this.chat.end, cx), t.muted).tooltip("回到最新"))
        .child(button("expand", this.expanded ? "↙" : "↗", cx => this.toggleSize(cx), t.muted)
          .tooltip(this.expanded ? "还原窗口" : "放大阅读"))
        .child(button("more", "···", () => { this.more = !this.more; }).tooltip("更多操作"))
        .child(button("close", "×", () => closeOverlay(this.overlay)).text_size(18).tooltip("关闭")))
      .when(membershipLabel(this.task) || !current, el => el.child(div().px(20).py(4).text_size(11).text_color(t.muted)
        .child(!current ? "历史交付 · 只读" : membershipLabel(this.task))))
      .when(this.assignments.length > 1, el => el.child(h_flex().id("sdk-history").flex_none().items_center().gap(8).px(20).py(4)
        .when(this.assignment > 0, row => row.child(button("history-previous", "上一次", cx => this.selectAssignment(this.assignment - 1, cx))))
        .child(div().text_color(t.muted).child(`${this.assignment + 1} / ${this.assignments.length} · #${n} · ${states.get(status) ?? label(status)}${current ? "" : " · 只读"}`))
        .when(!current, row => row.child(button("history-next", "下一次", cx => this.selectAssignment(this.assignment + 1, cx))))))
      .when(this.searching, el => el.child(h_flex().flex_none().items_center().px(20).py(4).gap(6).bg(t.chrome)
        .child(Input.new(this.search).flex_1().h(30))
        .child(div().text_color(t.muted).child(position ? `${position} / ${matches.length}` : `${matches.length} 项`))
        .child(button("previous", "↑", cx => this.find(-1, cx)).tooltip("上一处"))
        .child(button("next", "↓", cx => this.find(1, cx)).tooltip("下一处"))))
      .child(v_flex().flex_1().min_h(0).w_full().max_w(1040).self_center()
        .child(chat)
        .when(note, el => el.child(div().flex_none().px(30).py(6).truncate().tooltip(note)
          .text_color(this.error || this.confirm ? t.blocked : t.muted).child(note)))
        .when(canSteer, el => el.child(composer(t, this.input, {
          busy: this.busy, flow, send: (cx, verb) => this.send(cx, verb),
        }))))
      .when(this.more, el => el.child(v_flex().id("sdk-menu").absolute().top(42).right(44).p(5)
        .rounded(10).bg(t.popover).shadow_md()
        .on_mouse_down_out((_, cx) => { this.more = this.confirm = false; cx.notify(); })
        .child(copy("copy", `复制 /tasks ${n}`, `/tasks ${n}`))
        .when(this.chat.entries.length, row => row.child(button("export", "导出当前对话…", cx => {
          this.more = false;
          const entries = this.chat.entries;
          cx.spawn(() => exportChat(n, entries));
        }).tooltip("仅导出已加载的消息预览，不含工具记录")))
        .when(!this.busy, row => row.child(button("refresh", "刷新", cx => {
          this.more = false;
          this.request("status", cx);
        })))
        .when(controllable, row => row.child(button("cancel", this.confirm ? "确认取消" : "取消任务", cx => {
          if (!this.confirm) { this.confirm = true; return; }
          this.more = false;
          this.request("cancel", cx);
        }, t.blocked)))));
  }
}
