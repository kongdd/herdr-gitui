import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle, TextView } from "gpui-base";
import { checking, closeOverlay, exec, terminals } from "herdr";
import { configureControlClient } from "../discussion/discussion-client.js";
import { avatar, icon, roles } from "./task-ui.js";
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

const states = new Map([
  ["completed", "已完成"], ["running", "执行中"], ["pending", "等待中"],
  ["failed", "失败"], ["blocked", "受阻"], ["partial", "部分完成"],
  ["aborted", "已中止"], ["cancelled", "已取消"], ["skipped", "已跳过"],
]);

// Pi's SDK preview flattens newlines. Restore section markers for display, never for copying.
function report(text) {
  const verdict = text.match(/^## Verdict\s+(APPROVE|REQUEST[ _]CHANGES|NEEDS[ _]DISCUSSION)(?=\s+## |$)/);
  if (verdict) text = text.slice(verdict[0].length).trim().replace(/^## By severity\s+(?=### )/, "");
  if (/^#{1,6} /.test(text) && !text.includes("\n")) {
    text = text.replace(/ (?=#{1,6} )/g, "\n\n")
      .replace(/^(### (?:Blocker|Major|Minor \/ Nit)) - /gm, "$1\n- ")
      .replace(/ (?=- (?:`|\*\*|\[))/g, "\n");
  }
  // A remote worker's preview must not load external images.
  return { verdict: verdict?.[1].replaceAll("_", " "), body: text.replace(/!\[/g, "[") };
}

function decision(t, verdict) {
  const approved = verdict === "APPROVE";
  const color = approved ? (t.is_dark ? "#49D2A0" : "#087B57") : t.is_dark ? "#FFC16B" : "#A14B00";
  const title = approved ? "审查通过" : verdict === "REQUEST CHANGES" ? "需要修改" : "需要讨论";
  return div().rounded(6).px(8).py(3).bg(color + "1A").text_color(color).font_medium().tooltip(verdict).child(title);
}

function header(t, task, owner) {
  const { agent, n, status, elapsed, turns, contextPercent } = task;
  const role = label(agent) || "Subagent";
  const current = label(task.model) || "未上报";
  const model = task.nextModel ? `${current} → ${label(task.nextModel)}（待切换）`
    : task.quotaPaused ? `${current}（额度耗尽，等待换模）` : current;
  const [, symbol, color] = roles.get(role) ?? ["", "layers", t.accent];
  const tint = status === "completed" ? (t.is_dark ? "#49D2A0" : "#087B57")
    : active(status) ? t.accent : t.blocked;
  const metric = (name, text) => h_flex().items_center().gap(5).child(icon(name, 14)).child(text);
  const percent = Math.min(100, Math.max(0, Math.round(contextPercent)));

  return h_flex().flex_none().items_center().gap(13).px(20).py(16).bg(color + "0D")
    .child(avatar(symbol, color, 46))
    .child(v_flex().flex_1().min_w(0).gap(6)
      .child(h_flex().items_center().gap(9)
        .child(div().min_w(0).truncate().font_semibold().text_size(18).child(role[0].toUpperCase() + role.slice(1)))
        .child(div().text_color(t.dim).child(`#${n}`))
        .child(h_flex().items_center().gap(5).rounded_full().px(8).py(3).bg(tint + "19").text_color(tint)
          .child(div().size(6).rounded_full().bg(tint)).child(states.get(status) ?? label(status)))
        .child(div().id("sdk-model").flex_1().min_w(0).truncate().text_color(t.muted).tooltip(model).child(model)))
      .child(h_flex().items_center().gap(16).text_color(t.muted).text_size(12)
        .child(metric("terminal", owner))
        .when(label(elapsed), el => el.child(metric("clock", elapsed)))
        .when(Number.isFinite(turns), el => el.child(metric("layers", `${turns} 轮`)))))
    .when(Number.isFinite(contextPercent), el => el.child(v_flex().w(112).gap(7)
      .child(h_flex().items_center().text_size(12)
        .child(div().flex_1().text_color(t.muted).child("上下文")).child(`${percent}%`))
      .child(div().h(5).rounded_full().bg(color + "26")
        .child(div().h_full().rounded_full().w(`${percent}%`).bg(percent >= 90 ? t.blocked : color)))));
}

const toolStates = new Map([["done", "成功"], ["failed", "失败"], ["running", "执行中"]]);

function toolRow(t, call, number) {
  const color = call.status === "failed" ? t.blocked : call.status === "running" ? t.accent : t.muted;
  return h_flex().flex_none().h(35).px(10).gap(10).items_center().rounded(6).bg(number % 2 ? t.chrome : t.popover)
    .child(div().w(44).text_color(t.dim).child(`#${number}`))
    .child(div().font_medium().child(label(call.name)))
    .child(div().flex_1().min_w(0).truncate().text_color(t.muted)
      .when(call.command, el => el.id(`sdk-command-${number}`).tooltip(call.command)
        .child(call.command.replace(/\s+/g, " "))))
    .child(div().w(84).text_color(t.muted).child(`第 ${call.turn} 轮`))
    .child(div().w(60).text_color(color).child(toolStates.get(call.status) ?? "未确认"));
}

const deliveries = new Map([["queued", "已排队"], ["delivered", "已送达"], ["missed", "未送达"]]);

function chatRow(t, message) {
  const user = message.role === "user";
  return v_flex().flex_none().rounded(10).p(12).gap(6).my(4).bg(user ? t.accent + "0D" : t.chrome)
    .child(h_flex().items_center().gap(7).text_size(12)
      .child(div().font_semibold().text_color(user ? t.accent : t.foreground)
        .child(message.delivery ? "我的指令" : user ? "用户" : "助手"))
      .when(message.delivery, el => el.child(div().text_color(message.delivery === "missed" ? t.blocked : t.muted)
        .child(deliveries.get(message.delivery) ?? "未确认"))))
    .child(div().whitespace_normal().line_height("20px").child(label(message.text)));
}

const visibleCalls = 6;

function timeline(task, expanded) {
  const tools = Array.isArray(task.tools) ? task.tools : [];
  const offset = Math.max(0, (task.toolCount ?? tools.length) - tools.length);
  const calls = tools.map((call, i) => ({ ...call, number: offset + i + 1 }));
  const rows = [...(Array.isArray(task.chats) ? task.chats : []), ...calls]
    .sort((a, b) => a.index - b.index);
  const result = [];
  for (let i = 0; i < rows.length;) {
    if (!rows[i].number) {
      result.push(rows[i++]);
      continue;
    }
    const start = i;
    while (i < rows.length && rows[i].number) i++;
    const key = String(rows[start].number);
    const open = expanded.has(key);
    const extra = i - start - visibleCalls;
    result.push(...rows.slice(start, open ? i : Math.min(i, start + visibleCalls)));
    if (extra > 0) result.push({ key, open, extra });
  }
  return result;
}

export class SdkTask {
  expanded = new Set();
  revision = 0;

  constructor({ sdkTask, overlay }, cx) {
    this.key = sdkTask;
    this.task = sdkTask;
    this.overlay = overlay;
    this.feed = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "补充指令，下一轮生效。Enter 发送" });
    this.input.on("submit", (_, cx) => this.send(cx));
    if (checking()) return;
    this.request("status", cx);
    cx.timer?.every(2500, cx => {
      if (active(this.task.status) && !this.busy && !this.polling && !this.confirm && !this.error)
        this.request("status", cx, true);
    });
  }

  send(cx, verb = "steer") {
    const text = this.input.value().trim();
    if (this.busy || !text || !this.task.canSteer || this.task.status !== "running") return;
    if (verb === "interrupt" && this.task.flow !== "running") return;
    this.request(verb, cx, false, text);
    cx.notify();
  }

  request(verb, cx, poll = false, text) {
    if (this.busy) return;
    // A foreground action supersedes an in-flight poll, never the other way around.
    const revision = ++this.revision;
    this.polling = poll;
    this.busy = !poll;
    if (!poll) {
      this.confirm = false;
      this.copied = null;
      this.error = this.pollError = "";
    }
    cx.spawn(async cx => {
      try {
        const reply = await controlTask(this.key, verb, text);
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
        this.task = { ...old, ...reply, flow: reply.flow };
        if (old.chatCount !== reply.chatCount || old.toolCount !== reply.toolCount) {
          const end = this.feed.offset().y + this.feed.viewport_size().height;
          if (end >= this.feed.content_size().height - 2) this.follow();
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

  follow() {
    const count = timeline(this.task, this.expanded).length;
    if (count) this.feed.scroll_to_item(count - 1);
  }

  history(t, button) {
    const { task } = this;
    const list = v_flex().id("sdk-timeline").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.feed);
    if (!Array.isArray(task.tools) && !Array.isArray(task.chats)) return list.child(div().text_color(t.dim)
      .child(this.busy ? "正在读取…" : "当前 Pi 未提供记录，请更新后开启新会话。"));
    const rows = timeline(task, this.expanded);
    if (!rows.length) return list.child(div().text_color(t.dim).child("暂无记录"));
    return list.children(rows.map(row => {
      if (!row.extra) return row.number ? toolRow(t, row, row.number) : chatRow(t, row);
      const title = row.open ? "收起工具调用" : `展开其余 ${row.extra} 条工具调用`;
      return button(`fold-${row.key}`, title, () => {
        if (row.open) this.expanded.delete(row.key);
        else this.expanded.add(row.key);
      }, t.accent).flex_none();
    }));
  }

  render(t) {
    const { n, status, task, action, answer } = this.task;
    const text = label(answer);
    const { verdict, body } = report(text);
    const button = (id, title, click, color = t.foreground) => h_flex().id(`sdk-${id}`).h(30).px(10).rounded(7)
      .items_center().justify_center().cursor_pointer().text_color(color).hover(el => el.bg(t.hover))
      .child(title).on_click((_, cx) => { click(cx); cx.notify(); });
    const copy = (id, title, value) => button(id, this.copied === id ? "已复制" : title, cx => {
      cx.write_to_clipboard(value);
      this.copied = id;
    }, t.accent);
    const limited = this.task.toolCount > this.task.tools?.length || this.task.chatCount > this.task.chats?.length;
    const flow = !this.cancelled && status === "running" && !this.task.quotaPaused && this.task.flow;
    const state = { pausing: "等待当前轮结束后暂停", paused: "已暂停，保留会话和并发名额", interrupting: "已请求打断，等待旧操作退出" }[flow];
    const note = this.error || this.pollError || (this.busy ? "正在连接 Pi…" : this.cancelled ? "已请求取消" :
      this.confirm ? (this.task.room ? "结束整场讨论？" : `取消任务 #${n} 及其下属任务？`) :
      this.task.quotaPaused ? `请在主 Pi 输入 /taskmodel ${n} provider/model 切换模型` : state || (limited ? "仅显示最近的记录" : ""));

    return v_flex().size_full().bg(t.popover).text_color(t.foreground).text_size(13)
      .child(header(t, this.task, this.key.owner))
      .child(v_flex().flex_1().min_h(0).px(20).py(12).gap(10)
        .child(v_flex().flex_none().gap(6).p(12).rounded(10).bg(t.chrome)
          .child(div().font_semibold().child("任务"))
          .child(div().id("sdk-prompt").max_h(80).overflow_y_scroll().line_height("20px").child(label(task))))
        .child(h_flex().flex_none().items_center().gap(10)
          .child(div().font_semibold().text_size(15).child(active(status) ? "最新回复" : "执行结果"))
          .when(verdict, el => el.child(decision(t, verdict)))
          .child(div().flex_1())
          .when(text, el => el.child(copy("answer", "复制原文", text))))
        .when(text, el => el.child(div().flex_none().h(120).overflow_hidden()
          .child(TextView.markdown("sdk-body", body || verdict).raw_html(false).selectable().scrollable().size_full())))
        .when(!text, el => el.child(div().text_color(t.dim).child(this.busy ? "正在读取…" : "暂无回复")))
        .child(h_flex().flex_none().items_center().gap(10)
          .child(div().font_semibold().text_size(15).child("任务过程"))
          .child(div().flex_1())
          .when(active(status), el => el.child(div().min_w(0).truncate().text_color(this.task.repeated ? t.blocked : t.muted)
            .child(this.task.repeated ? "连续 5 轮重复调用，请核查" : label(action)))))
        .child(this.history(t, button)))
      .when(status === "running" && this.task.canSteer, el =>
        el.child(h_flex().flex_none().items_center().gap(8).px(20).pb(12)
          .child(div().flex_1().min_w(0).h(36).rounded(9).px(10).border_1().border_color(t.border)
            .child(Input.new(this.input).size_full().text_size(13).text_color(t.foreground)))
          .when(!this.busy && flow === "running", row =>
            row.child(button("interrupt", "打断并发送", cx => this.send(cx, "interrupt"), t.blocked)))
          .child(button("send", "追加指令", cx => this.send(cx), "#FFFFFF").bg(t.accent).hover(el => el.bg(t.accent + "DA")))))
      .when(note, el => el.child(div().px(20).pb(8).truncate().tooltip(note)
        .text_color(this.error || this.confirm ? t.blocked : t.muted).child(note)))
      .child(h_flex().items_center().gap(6).flex_none().px(14).py(10).border_t(1).border_color(t.border)
        .child(copy("copy", `复制 /tasks ${n}`, `/tasks ${n}`))
        .when(!this.busy, row => row.child(button("refresh", "刷新", cx => this.request("status", cx))))
        .child(div().flex_1())
        .when(!this.busy && !this.error && flow === "running", row =>
          row.child(button("pause", "暂停", cx => this.request("pause", cx))))
        .when(!this.busy && !this.error && (flow === "paused" || flow === "pausing"), row =>
          row.child(button("continue", flow === "paused" ? "继续" : "撤回暂停", cx => this.request("continue", cx))))
        .when(!this.busy && !this.error && !this.cancelled && active(status), row =>
          row.child(button("cancel", this.confirm ? "确认取消" : "取消任务", cx => {
            if (this.confirm) this.request("cancel", cx);
            else this.confirm = true;
          }, t.blocked)))
        .child(button("close", "关闭", () => closeOverlay(this.overlay), "#FFFFFF")
          .w(76).bg(t.accent).hover(el => el.bg(t.accent + "DA"))));
  }
}
