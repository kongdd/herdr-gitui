import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

// SDK has no idle signal: pending is queued, not an idle running worker.
export function workerStatus(status, { sdk = false, dead = false } = {}) {
  if (sdk && status === "pending") return { label: "排队中", color: "dim", icon: "clock" };
  if (status === "running" || status === "working") return dead
    ? { label: "长时间无活动", color: "blocked", symbol: "!" }
    : { label: "执行中", color: "working", icon: "spinner", spin: true };
  if (status === "idle") return { label: "待命", color: "dim", icon: "clock" };
  if (status === "done" || status === "completed") return { label: "已完成", color: "done", icon: "check" };
  if (status === "failed" || status === "error") return { label: "失败", color: "blocked", symbol: "!" };
  if (status === "blocked" || status === "partial") return { label: status === "partial" ? "部分完成" : "受阻", color: "blocked", symbol: "!" };
  if (status === "paused") return { label: "已暂停", color: "blocked", icon: "clock" };
  if (status === "aborted" || status === "cancelled") return { label: "已取消", color: "blocked", icon: "x" };
  return { label: status ? `未知状态：${status}` : "状态未知", color: "dim", symbol: "?" };
}

export function workerStatusIcon(t, state) {
  const slot = h_flex().size(16).flex_none().items_center().justify_center().tooltip(state.label);
  if (state.symbol) return slot.child(div().text_size(13).font_semibold().text_color(t[state.color]).child(state.symbol));
  const glyph = svg(`mods/workspace-chrome/${state.icon}.svg`).size(13).flex_none().text_color(t[state.color]);
  return slot.child(state.spin ? glyph.spin(900) : glyph);
}
