import { div, image, PathBuilder } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { checking, closeOverlay, openOverlay } from "herdr";
import { controlRoom } from "./discussion-client.js";
import {
  KINDS, STATES, avatarKey, avatarPath, isTerminal, lastId, mergeMessages, messageIndex,
  moderateAllowed, nameOf, seatLinks, seatPositions,
} from "./discussion-model.js";
import RoleEditor from "./discussion-role.js";

const SEAT_WIDTH = 148;
const SEAT_HEIGHT = 72;

export function openDiscussion(task) {
  openOverlay({ mod: "gitui", kind: "dialog", width: 1080, height: 800, props: { discussion: task } });
}

const pill = (text, color, ink) => div().px(7).py(2).rounded_full().text_size(11).font_semibold().bg(color).text_color(ink).child(text);

function tone(t, kind) {
  if (kind === "challenge") return t.blocked;
  if (kind === "agree") return t.ansi2 ?? "#087B57";
  if (kind === "summary") return t.accent;
  return t.muted;
}

export default class Discussion {
  constructor({ discussion, overlay }, cx) {
    this.task = { ...discussion };
    this.key = { owner: discussion.owner, session: discussion.session, id: discussion.id };
    this.overlay = overlay;
    this.roomId = discussion.room;
    this.roles = [];
    this.messages = [];
    this.topic = "";
    this.state = null;
    this.activeSeat = null;
    this.more = false;
    this.loading = false;
    this.busy = null;
    this.error = "";
    this.note = "";
    this.highlight = null;
    this.reply = null;
    this.editor = null;
    this.feed = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "公开发言…" });
    this.input.on("change", () => { this.draft = this.input.value(); });
    this.input.on("submit", (_event, cx) => this.say(cx));
    this.draft = "";
    if (!checking()) this.refresh(cx);
    cx.timer?.every(1200, cx => this.poll(cx));
  }

  validateReply(reply) {
    if (!reply || typeof reply !== "object") throw new Error("讨论室响应为空");
    if (reply.id !== undefined && reply.id !== this.key.id) throw new Error("讨论室响应与当前席位不一致");
    if (reply.error) throw new Error(String(reply.error));
    return reply;
  }

  applyRoom(reply) {
    this.validateReply(reply);
    const room = reply.room;
    if (!room || typeof room !== "object" || !Array.isArray(room.roles) || !Array.isArray(room.messages)) {
      throw new Error("讨论室快照格式无效");
    }
    if (this.roomId && room.id && room.id !== this.roomId) throw new Error("讨论室与当前席位不匹配");
    this.roomId = room.id ?? this.roomId;
    this.topic = typeof room.topic === "string" ? room.topic : "";
    this.state = typeof room.state === "string" ? room.state : null;
    this.activeSeat = Number.isSafeInteger(room.active) ? room.active : null;
    this.roles = room.roles.slice().sort((a, b) => a.seat - b.seat);
    this.messages = mergeMessages(this.messages, room.messages);
    this.more = Boolean(room.more);
  }

  async pull() {
    for (let page = 0; page < 20; page++) {
      const after = lastId(this.messages);
      const reply = await controlRoom(this.task, "room", { after });
      this.applyRoom(reply);
      if (!this.more || lastId(this.messages) === after) break;
    }
  }

  refresh(cx, quiet = false) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async cx => {
      try {
        await this.pull();
        if (!quiet) this.error = "";
      } catch (e) {
        this.error = String(e?.message || e);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  poll(cx) {
    if (this.loading || this.busy || isTerminal(this.state)) return;
    this.refresh(cx, true);
  }

  act(cx, action, payload, note) {
    if (this.busy) return;
    this.busy = action;
    this.error = "";
    this.note = "";
    cx.spawn(async cx => {
      try {
        const reply = this.validateReply(await controlRoom(this.task, action, payload));
        if (reply.room) this.applyRoom(reply);
        else if (reply.ok !== true) throw new Error("讨论室响应无效");
        if (action === "role") this.editor = null;
        if (action === "say") {
          this.input.set_value("");
          this.draft = "";
          this.reply = null;
          this.highlight = null;
        }
        this.note = note ?? "";
        await this.pull();
      } catch (e) {
        this.error = String(e?.message || e);
      } finally {
        this.busy = null;
        cx.notify();
      }
    });
  }

  say(cx) {
    if (this.busy || isTerminal(this.state)) return;
    const text = this.input.value().trim();
    if (!text) {
      this.note = "请输入发言内容";
      cx.notify();
      return;
    }
    const payload = { text };
    if (this.reply?.replyTo != null) payload.replyTo = this.reply.replyTo;
    if (this.reply?.to != null) payload.to = this.reply.to;
    if (this.reply?.kind && this.reply.kind !== "speak") payload.kind = this.reply.kind;
    this.act(cx, "say", payload, "已公开发言");
  }

  moderate(cx, command) {
    if (!moderateAllowed(this.state, command) || this.busy) return;
    const notes = {
      pause: "已请求暂停，将在当前发言结束后生效",
      resume: "已请求恢复发言",
      finish: "已请求主持人总结",
    };
    this.act(cx, "moderate", { command }, notes[command]);
  }

  openRole(seat, cx) {
    const role = this.roles.find(item => item.seat === seat);
    if (!role) return;
    this.editor = new RoleEditor(role);
    this.error = "";
    cx.notify();
  }

  saveRole(cx) {
    if (!this.editor || this.busy || isTerminal(this.state)) return;
    const patch = this.editor.patch();
    if (!patch.name || !patch.role) {
      this.error = "姓名和角色不能为空";
      cx.notify();
      return;
    }
    this.act(cx, "role", { seat: this.editor.seat, patch }, `已更新席位 #${this.editor.seat} 的角色配置`);
  }

  targetMessage(message, kind, direct, cx) {
    if (isTerminal(this.state)) return;
    const reply = { replyTo: message.id, kind };
    if (direct && message.from >= 0) reply.to = message.from;
    this.reply = reply;
    this.highlight = message.id;
    this.input.focus?.();
    cx.notify();
  }

  targetSeat(seat, cx) {
    if (isTerminal(this.state)) return;
    this.reply = { to: seat, kind: "speak" };
    this.input.focus?.();
    cx.notify();
  }

  jumpTo(id, cx) {
    const index = messageIndex(this.messages, id);
    if (index < 0) {
      this.note = `引用 #${id} 不在当前记录中`;
      cx.notify();
      return;
    }
    this.highlight = id;
    this.feed.scroll_to_item(index);
    cx.notify();
  }

  clearReply(cx) {
    this.reply = null;
    cx.notify();
  }

  seatDiagram(t) {
    const layout = seatPositions(this.roles);
    const edges = seatLinks(this.roles, this.messages, this.highlight).map(link => {
      const from = layout.map.get(link.from), to = layout.map.get(link.to);
      if (!from || !to) return null;
      const color = link.kind === "structure" ? t.border : tone(t, link.kind);
      const width = link.kind === "structure" ? 1 : link.highlight ? 2.5 : 1.5;
      const path = PathBuilder.stroke(width).move_to(from.x, from.y).line_to(to.x, to.y).build();
      return globalThis.window.paint_path(path, color).absolute().inset_0().size_full();
    }).filter(Boolean);
    return div().relative().w(layout.width).h(layout.height)
      .children(edges)
      .children(this.roles.map(role => this.seatCard(t, role, layout.map.get(role.seat))));
  }

  seatCard(t, role, position) {
    if (!position) return null;
    const active = this.activeSeat === role.seat;
    const editing = this.editor?.seat === role.seat;
    const border = active || editing ? t.accent : t.border;
    return h_flex().id(`discussion-seat-${role.seat}`).absolute()
      .left(Math.round(position.x - SEAT_WIDTH / 2)).top(Math.round(position.y - SEAT_HEIGHT / 2))
      .w(SEAT_WIDTH).h(SEAT_HEIGHT).items_center().gap(8).p(8).rounded(12).flex_none()
      .border_2().border_color(border).bg(active ? t.accent + "1A" : editing ? t.hover : t.background)
      .hover(el => el.bg(t.hover)).tooltip(`${role.name} · ${role.role} · 左键定向发言，右键配置角色`)
      .on_mouse_down("right", (e, cx) => { cx.stop_propagation?.(); this.openRole(role.seat, cx); })
      .on_click((e, cx) => { cx.stop_propagation?.(); this.targetSeat(role.seat, cx); })
      .child(image(avatarPath(avatarKey(role))).size(36).flex_none())
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().items_center().gap(4)
          .when(active, el => el.child(div().size(6).rounded_full().bg(t.accent)))
          .child(div().min_w(0).truncate().font_semibold().text_size(12).child(role.name || `#${role.seat}`))
          .child(div().flex_1())
          .child(div().text_size(10).text_color(t.dim).child(`#${role.seat}`)))
        .child(div().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(role.role || "")));
  }

  messageCard(t, message) {
    const closed = isTerminal(this.state);
    const [label, color] = KINDS.get(message.kind) ?? [message.kind || "发言", t.muted];
    const highlighted = this.highlight === message.id || this.reply?.replyTo === message.id;
    const quoted = message.replyTo != null ? this.messages.find(item => item.id === message.replyTo) : null;
    const action = (id, text, kind, direct) => div().id(`discussion-action-${message.id}-${id}`)
      .h(22).px(6).flex().items_center().rounded(5).text_size(11).text_color(t.muted)
      .cursor_pointer().hover(el => el.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation?.();
        this.targetMessage(message, kind, direct, cx);
      }).child(text);

    return v_flex().id(`discussion-msg-${message.id}`).flex_none().gap(5).p(10).rounded(9)
      .border_1().border_color(highlighted ? t.accent : t.border)
      .bg(highlighted ? t.accent + "12" : message.from === -1 ? t.chrome : t.background)
      .on_click((_e, cx) => {
        this.highlight = message.id;
        cx.notify();
      })
      .child(h_flex().items_center().gap(6).text_size(11.5)
        .child(div().text_color(t.dim).child(`#${message.id}`))
        .when(Number.isFinite(message.round), el => el.child(div().text_color(t.dim).child(`R${message.round}`)))
        .child(div().min_w(0).truncate().font_semibold().text_color(t.foreground).child(nameOf(this.roles, message.from)))
        .when(message.to != null, el => el.child(div().text_color(t.accent).child(`→ ${nameOf(this.roles, message.to)}`)))
        .child(pill(label, color + "1A", t.is_dark ? color : t.foreground))
        .child(div().flex_1())
        .when(!closed, el => el.children([
          action("quote", "引用", "reply", false),
          message.from >= 0 ? action("reply", "回复", "reply", true) : null,
          action("agree", "同意", "agree", true),
          action("challenge", "质疑", "challenge", true),
        ].filter(Boolean))))
      .when(message.replyTo != null, el => el.child(h_flex().id(`discussion-quote-${message.id}`)
        .items_center().gap(5).p(4).rounded(5).bg(t.chrome).cursor_pointer()
        .tooltip(quoted ? `#${quoted.id} ${nameOf(this.roles, quoted.from)}：${quoted.text}` : `引用 #${message.replyTo}`)
        .on_click((_e, cx) => { cx.stop_propagation?.(); this.jumpTo(message.replyTo, cx); })
        .child(div().text_size(11).text_color(t.dim).child("↩"))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.muted)
          .child(quoted ? `#${quoted.id} ${nameOf(this.roles, quoted.from)}：${quoted.text}` : `引用 #${message.replyTo}（不在当前记录中）`))))
      .child(div().whitespace_normal().line_height("19px").child(message.text));
  }

  targetLine(t, cx) {
    if (!this.reply) return null;
    const kind = this.reply.kind && this.reply.kind !== "speak" ? KINDS.get(this.reply.kind)?.[0] : null;
    const parts = [];
    if (kind) parts.push(kind);
    if (this.reply.replyTo != null) parts.push(`#${this.reply.replyTo}`);
    if (this.reply.to != null) parts.push(`致 ${nameOf(this.roles, this.reply.to)}`);
    return h_flex().id("discussion-target").items_center().gap(6).px(8).py(4).rounded(6).bg(t.accent + "14")
      .text_size(11).text_color(t.accent)
      .child(div().min_w(0).truncate().child(parts.join(" · ")))
      .child(div().id("discussion-clear-reply").size(18).flex().items_center().justify_center().rounded(4)
        .cursor_pointer().hover(el => el.bg(t.hover))
        .on_click((_e, cx) => this.clearReply(cx)).child("×"));
  }

  header(t, cx) {
    const closed = isTerminal(this.state);
    const [stateLabel, stateColor] = STATES.get(this.state) ?? [this.state || "读取中", t.muted];
    const button = (id, text, click, color = t.foreground) => div().id(id).h(28).px(10).flex().items_center()
      .justify_center().rounded(7).text_size(12).cursor_pointer().text_color(color)
      .hover(el => el.bg(t.hover)).on_click((_e, cx) => click(cx)).child(text);
    return h_flex().flex_none().items_center().gap(9).px(18).py(11).border_b(1).border_color(t.border)
      .child(div().min_w(0).max_w(480).truncate().font_semibold().text_size(16).tooltip(this.topic || "在线讨论室")
        .child(this.topic || "在线讨论室"))
      .child(pill(stateLabel, stateColor + "1A", stateColor))
      .when(this.activeSeat != null && !closed, el => el.child(div().text_size(11.5).text_color(t.muted)
        .child(`发言中：${nameOf(this.roles, this.activeSeat)}`)))
      .child(div().flex_1())
      .when(this.state === "running", row => row.child(button("discussion-mod-pause", "暂停", cx => this.moderate(cx, "pause"))))
      .when(this.state === "paused", row => row.child(button("discussion-mod-resume", "恢复", cx => this.moderate(cx, "resume"))))
      .when(moderateAllowed(this.state, "finish"), row => row.child(button("discussion-mod-finish", "请主持人总结", cx => this.moderate(cx, "finish"))))
      .child(button("discussion-refresh", "刷新", cx => this.refresh(cx)))
      .child(button("discussion-close", "关闭", () => { if (this.overlay) closeOverlay(this.overlay); }));
  }

  render(t) {
    const closed = isTerminal(this.state);
    const status = this.error || this.note;
    return v_flex().id("discussion").size_full().bg(t.popover).text_color(t.foreground).text_size(13)
      .child(this.header(t))
      .when(status, el => el.child(h_flex().flex_none().px(18).py(5).gap(8)
        .text_size(11.5).text_color(this.error ? t.blocked : t.muted).child(status)))
      .child(v_flex().flex_none().items_center().py(8).border_b(1).border_color(t.border)
        .when(!this.roles.length, el => el.child(div().text_color(t.dim).child(this.loading ? "正在读取讨论室…" : "尚无席位")))
        .when(this.roles.length > 0, el => el.child(this.seatDiagram(t))))
      .child(h_flex().flex_1().min_h(0).min_w(0)
        .child(v_flex().flex_1().min_w(0).min_h(0).child(
          v_flex().id("discussion-feed").size_full().overflow_y_scroll().track_scroll(this.feed).p(14).gap(8)
            .when(!this.messages.length, el => el.child(div().p(10).text_color(t.dim).child("尚无公开发言")))
            .children(this.messages.map(message => this.messageCard(t, message)))))
        .when(Boolean(this.editor), el => el.child(this.editor.render(t, {
          busy: this.busy === "role",
          editable: !closed,
          message: this.error,
          save: cx => this.saveRole(cx),
          close: cx => { this.editor = null; cx.notify(); },
        }))))
      .when(closed, el => el.child(div().flex_none().px(14).py(10).border_t(1).border_color(t.border)
        .text_size(12).text_color(t.dim).child("讨论已结束，仅可查看记录")))
      .when(!closed, el => el.child(v_flex().flex_none().gap(6).px(14).py(10).border_t(1).border_color(t.border)
        .when(Boolean(this.reply), el => el.child(this.targetLine(t)))
        .child(h_flex().items_center().gap(8)
          .child(div().flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8)
            .border_1().border_color(t.border).bg(t.background)
            .child(Input.new(this.input).h_full().w_full().text_size(12).text_color(t.foreground)))
          .child(div().id("discussion-send").h(32).px(14).flex().items_center().rounded(8).text_size(12)
            .bg(this.busy === "say" ? t.raised : t.accent).text_color(this.busy === "say" ? t.dim : "#FFFFFF")
            .cursor_pointer().hover(h => h.bg(t.accent + "DA"))
            .on_click((_e, cx) => this.say(cx))
            .child(this.busy === "say" ? "发送中…" : "发送")))
        .child(div().text_size(10.5).text_color(t.dim).child("取消讨论请在任务详情取消席位；本窗口只支持暂停、恢复与请主持人总结。"))));
  }
}
