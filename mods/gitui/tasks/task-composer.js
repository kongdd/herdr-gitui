import { svg } from "gpui-kit";
import { h_flex, Textarea } from "gpui-base";

// Reserve the interrupt slot so typing doesn't change the wrap width.
export function composer(t, input, { busy, flow, send }) {
  const ready = !busy && Boolean(input.value().trim());
  const interrupt = ready && flow === "running";

  return h_flex().id("sdk-composer").flex_none().items_end().gap(6).mx(30).mt(6).mb(20)
    .pl(18).pr(8).py(8).rounded(26).border_1().border_color(t.border).bg(t.popover).shadow_sm()
    .child(Textarea.new(input).flex_1().min_w(0).py(8).text_size(14).text_color(t.foreground))
    .child(h_flex().size(36).flex_none().rounded_full().items_center().justify_center()
      .when(interrupt, el => el.id("sdk-interrupt").bg(t.chrome).cursor_pointer().hover(h => h.bg(t.hover))
        .tooltip("打断当前操作，立即发送新指令").on_click((_, cx) => send(cx, "interrupt"))
        .child(svg("mods/gitui/assets/stop.svg").size(16).text_color(t.foreground))))
    .child(h_flex().id("sdk-send").size(36).flex_none().rounded_full().items_center().justify_center()
      .bg(ready ? t.foreground : t.chrome).tooltip("追加指令，下一轮生效")
      .when(ready, el => el.cursor_pointer().hover(h => h.opacity(0.8))
        .on_click((_, cx) => send(cx, "steer")))
      .child(svg("mods/gitui/assets/arrow-up.svg").size(20).text_color(ready ? t.popover : t.dim)));
}
