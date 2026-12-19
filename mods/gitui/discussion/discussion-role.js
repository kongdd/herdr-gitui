import { div, image } from "gpui-kit";
import * as base from "gpui-base";
import { AVATARS, avatarPath } from "./discussion-model.js";

const { h_flex, v_flex, Input, InputState } = base;
// Older host builds and tests expose only Input; prompts fall back to a single-line field.
const Area = base.Textarea ?? Input;
const AreaState = base.TextareaState ?? InputState;

// The editor lives beside the room and owns only retained text state for one seat.
export default class RoleEditor {
  constructor(role) {
    this.seat = role.seat;
    this.avatar = AVATARS.includes(role.avatar) ? role.avatar : role.seat === 0 ? "chair" : "researcher";
    this.name = InputState.new({ placeholder: "姓名", value: role.name ?? "" });
    this.role = InputState.new({ placeholder: "专业角色或视角", value: role.role ?? "" });
    this.model = InputState.new({ placeholder: "留空表示继承", value: role.model ?? "" });
    this.thinking = InputState.new({ placeholder: "留空表示继承", value: role.thinkingLevel ?? "" });
    this.system = AreaState.new({ placeholder: "系统提示词", value: role.systemPrompt ?? "", rows: 3 });
    this.instructions = AreaState.new({ placeholder: "仅本次房间生效的补充说明", value: role.instructions ?? "", rows: 3 });
  }

  // Only the whitelisted role attributes; empty model/thinking level mean inherit.
  patch() {
    return {
      name: this.name.value().trim(),
      role: this.role.value().trim(),
      avatar: this.avatar,
      model: this.model.value().trim(),
      thinkingLevel: this.thinking.value().trim(),
      systemPrompt: this.system.value(),
      instructions: this.instructions.value(),
    };
  }

  render(t, { busy, editable, message, save, close }) {
    const field = (label, state) => v_flex().flex_none().gap(4)
      .child(div().text_size(11).text_color(t.muted).child(label))
      .child(div().h(30).px(8).flex().items_center().rounded(7).border_1().border_color(t.border).bg(t.background)
        .child(editable ? Input.new(state).h_full().w_full().text_size(12).text_color(t.foreground)
          : div().min_w(0).truncate().text_size(12).text_color(t.muted).child(state.value())));
    const area = (label, state) => v_flex().flex_none().gap(4)
      .child(div().text_size(11).text_color(t.muted).child(label))
      .child(div().h(68).px(8).py(6).rounded(7).border_1().border_color(t.border).bg(t.background)
        .child(editable ? Area.new(state).size_full().text_size(12).text_color(t.foreground)
          : div().size_full().overflow_hidden().whitespace_normal().text_size(12).text_color(t.muted).child(state.value())));

    return v_flex().id("discussion-role").w(340).flex_none().h_full().gap(9).p(12)
      .border_l(1).border_color(t.border).bg(t.chrome)
      .child(h_flex().items_center().gap(6).flex_none()
        .child(div().font_semibold().child(`席位 #${this.seat} 角色配置`))
        .child(div().flex_1())
        .child(div().id("role-close").h(24).px(8).flex().items_center().rounded(6).cursor_pointer()
          .text_color(t.muted).hover(el => el.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => close(cx)).child("收起")))
      .child(v_flex().flex_1().min_h(0).overflow_y_scroll().gap(9)
        .child(field("姓名", this.name))
        .child(field("角色", this.role))
        .child(v_flex().flex_none().gap(4)
          .child(div().text_size(11).text_color(t.muted).child("头像"))
          .child(h_flex().flex_wrap().gap(6).children(AVATARS.map(key =>
            div().id(`role-avatar-${key}`).size(42).rounded(9).flex().items_center().justify_center()
              .border_2().border_color(this.avatar === key ? t.accent : t.border).bg(t.background)
              .when(editable, el => el.cursor_pointer().hover(h => h.bg(t.hover)))
              .on_click((_e, cx) => {
                if (!editable) return;
                this.avatar = key;
                cx.notify();
              })
              .tooltip(key).child(image(avatarPath(key)).size(32).flex_none())))))
        .child(field("模型（留空继承）", this.model))
        .child(field("思考深度（留空继承）", this.thinking))
        .child(area("systemPrompt", this.system))
        .child(area("instructions（仅本次房间）", this.instructions)))
      .when(message, el => el.child(div().text_size(11).text_color(t.blocked).whitespace_normal().child(message)))
      .child(div().text_size(10.5).text_color(t.dim).whitespace_normal()
        .child("配置只在本次房间生命周期内生效，不写入永久模板；讨论结束后只读。"))
      .when(editable, el => el.child(h_flex().flex_none().gap(8)
        .child(div().id("role-save").h(30).px(14).flex().items_center().rounded(7).text_size(12)
          .bg(busy ? t.raised : t.accent).text_color(busy ? t.dim : "#FFFFFF")
          .when(!busy, el => el.cursor_pointer().hover(h => h.bg(t.accent + "DA")))
          .on_click((_e, cx) => { if (!busy) save(cx); }).child(busy ? "保存中…" : "保存角色配置"))));
  }
}
