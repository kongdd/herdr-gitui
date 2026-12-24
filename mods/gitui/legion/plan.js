import { div } from "gpui-kit";
import * as base from "gpui-base";
import { run, terminals } from "herdr";
import { piSnapshot } from "../agents/pi-children.js";
import { draftSwarm } from "../discussion/discussion-client.js";
import { asset } from "./elements.js";

const { h_flex, v_flex, Input, InputState } = base;
const Area = base.Textarea ?? Input;
const AreaState = base.TextareaState ?? InputState;

export class SwarmPlan {
  constructor() {
    this.manual = false;
    this.leaders = 4;
    this.members = 4;
    this.leaderRole = InputState.new({ value: "水文学家", placeholder: "一级职业" });
    this.memberRole = InputState.new({ value: "博士生", placeholder: "二级职业" });
    this.goal = AreaState.new({ placeholder: "描述任务目标、范围和预期成果", rows: 3 });
    this.busy = false;
    this.message = "";
  }

  instruction() {
    const goal = this.goal.value().trim();
    if (!goal) throw new Error("请填写任务目标。");
    if (!this.manual) {
      return `任务目标：${goal}\n简单任务交给 worker，复杂任务交给 leader 并通过 team 授权分工。优先复用合适的空闲成员，按需扩编，不预设人数。完成后验收、释放成员并汇总结果。`;
    }
    const leader = this.leaderRole.value().trim();
    const member = this.memberRole.value().trim();
    if (!leader || (this.members && !member)) throw new Error("请填写职业名称。");
    const agent = this.members ? "leader" : "worker";
    const team = this.members
      ? `每个一级任务的 team 配置 ${this.members} 名具名${member}（组内名称唯一），在 task 中要求负责人逐一派工并汇总成果。`
      : "各一级任务不配置下属，由各负责人独立完成并汇报。";
    return `任务目标：${goal}\n请使用 SDK 的 subagent.tasks 并行执行：创建 ${this.leaders} 个顶层任务，agent 均为 ${agent}，name 使用具名${leader}。${team}\n请合理拆分任务、明确交付物并综合各负责人结果；不要设置过低的 concurrency，不使用 discussion。`;
  }

  render(t, master, snapshot, close, active) {
    const address = master.address;
    const session = snapshot?.session;
    const total = this.leaders * (1 + this.members);
    const adjust = (kind, delta, cx) => {
      if (this.busy) return;
      const leaders = this.leaders + (kind === "leaders" ? delta : 0);
      const members = this.members + (kind === "members" ? delta : 0);
      if (leaders < 1 || leaders > 32 || members < 0 || members > 32 || leaders * (1 + members) > 128) return;
      this.leaders = leaders;
      this.members = members;
      this.message = "";
      cx.notify();
    };
    const counter = (kind, value) => h_flex().items_center().gap(4)
      .children([-1, 1].map((delta, i) => {
        const button = div().id(`swarm-${kind}-${delta}`).size(26).flex().items_center().justify_center()
          .rounded(7).bg(t.raised).text_color(t.foreground).child(delta < 0 ? "−" : "+")
          .on_click((_e, cx) => adjust(kind, delta, cx));
        if (!this.busy) button.cursor_pointer().hover(el => el.bg(t.hover));
        return i === 0 ? [button, div().w(24).text_center().font_semibold().child(String(value))] : [button];
      }).flat());
    const role = (title, glyph, state, kind, count, color) => v_flex().gap(6).p(9).rounded(10)
      .border_1().border_color(t.border).bg(t.background)
      .child(h_flex().items_center().gap(7)
        .child(div().size(30).flex().items_center().justify_center().rounded(9).bg(color + "20")
          .child(asset(glyph, 18).text_color(color)))
        .child(div().flex_1().min_w(0).font_semibold().child(title))
        .child(counter(kind, count)))
      .child(div().h(29).px(8).flex().items_center().rounded(7).border_1().border_color(t.border).bg(t.chrome)
        .child(this.busy ? div().truncate().child(state.value())
          : Input.new(state).h_full().w_full().text_size(12).text_color(t.foreground)));
    const submit = async cx => {
      if (this.busy) return;
      let text;
      try { text = this.instruction(); } catch (error) { this.message = error.message; cx.notify(); return; }
      this.message = "";
      if (snapshot?.draft !== true) {
        cx.write_to_clipboard(text);
        run("agent.focus", { terminal: address });
        close(cx);
        return;
      }
      this.busy = true;
      cx.notify();
      try {
        await draftSwarm(address, session, text);
        const current = piSnapshot(terminals().find(terminal => terminal.address === address));
        if (active() && current?.session === session) {
          run("agent.focus", { terminal: address });
          close(cx);
        } else {
          this.message = "草稿已写入原司令会话；当前会话已切换，编组内容仍保留。";
        }
      } catch (error) {
        this.message = `写入失败：${error.message ?? String(error)}。编组内容已保留，请检查司令输入框后重试。`;
      } finally {
        this.busy = false;
        cx.notify();
      }
    };

    return v_flex().id("swarm-plan").min_w(0).size_full().gap(10).p(12).text_size(12).text_color(t.foreground)
      .child(h_flex().items_center().gap(8)
        .child(asset("legion", 20).text_color(t.accent))
        .child(div().flex_1().min_w(0).font_semibold().text_size(16).child("编组 AI 军团"))
        .child(div().id("swarm-close").px(7).py(4).rounded(6).text_color(t.muted)
          .cursor_pointer().hover(h => h.bg(t.hover))
          .on_click((_e, cx) => close(cx)).child("关闭")))
      .child(v_flex().flex_1().min_h(0).overflow_y_scroll().gap(9)
        .child(h_flex().items_center().gap(8)
          .child(div().flex_1().font_semibold().child(this.manual ? "手动编组" : "按需编组"))
          .child(div().id("swarm-mode").px(8).py(4).rounded(7).text_color(t.accent)
            .child(this.manual ? "改为按需编组" : "手动指定人数")
            .when(!this.busy, el => el.cursor_pointer().hover(h => h.bg(t.hover)).on_click((_, cx) => {
              this.manual = !this.manual;
              this.message = "";
              cx.notify();
            }))))
        .when(!this.manual, el => el.child(div().text_color(t.muted).whitespace_normal()
          .child("简单任务交给 Worker，复杂任务由 Leader 组织团队。优先复用空闲成员，按需扩编。")))
        .when(this.manual, el => el
          .child(role("一级 · 负责人", "water", this.leaderRole, "leaders", this.leaders, "#388BD9"))
          .child(role("二级 · 每组成员", "student", this.memberRole, "members", this.members, "#8A6AD5"))
          .child(div().p(9).rounded(9).bg(t.is_dark ? "#233752" : "#EAF3FC")
            .text_color(t.is_dark ? "#CBE4FF" : "#28577E").whitespace_normal()
            .child(`${this.leaders} 名负责人 ×（1 + ${this.members} 名成员）= ${total} 名智能体`))
          .child(div().text_size(11).text_color(t.dim).whitespace_normal().child("最多 128 名智能体；每级团队最多 32 人。二级可设为 0。")))
        .child(div().font_semibold().child("任务目标"))
        .child(div().h(76).px(8).py(6).rounded(8).border_1().border_color(t.border).bg(t.background)
          .child(this.busy ? div().whitespace_normal().child(this.goal.value())
            : Area.new(this.goal).size_full().text_size(12).text_color(t.foreground)))
        .when(this.message, el => el.child(div().text_color(t.blocked).whitespace_normal().child(this.message))))
      .child(div().text_size(11).text_color(t.muted).whitespace_normal()
        .child(snapshot?.draft === true ? "仅写入空的司令输入框，不会立即派发。" : "当前不支持写入草稿，复制后请在司令输入框手动粘贴。"))
      .child(div().id("swarm-submit").h(36).flex_none().flex().items_center().justify_center().rounded(9)
        .bg(this.busy ? t.raised : t.accent).text_color(this.busy ? t.dim : "#FFFFFF").font_semibold()
        .when(!this.busy, el => el.cursor_pointer().hover(h => h.bg(t.accent + "DA")))
        .on_click((_e, cx) => { void submit(cx); })
        .child(this.busy ? "正在写入草稿…" : snapshot?.draft === true ? "写入司令草稿" : "复制指令并前往司令"));
  }
}
