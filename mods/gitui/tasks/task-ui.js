import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { openOverlay } from "herdr";

export const roles = new Map([
  ["leader", ["组长", "branch", "#B56130"]],
  ["scout", ["侦察", "search", "#008979"]],
  ["worker", ["执行", "terminal", "#3263ED"]],
  ["reviewer", ["复核", "circle-check", "#8C47D9"]],
]);

export const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

export function avatar(symbol, color, size) {
  return h_flex().size(size).flex_none().rounded(size * 0.3).items_center().justify_center().bg(color)
    .child(icon(symbol, Math.round(size * 0.56)).text_color("#FFFFFF"));
}

export function showSdkTask(task) {
  // The host fixes the overlay size on open. Resize its content, not the live task view.
  openOverlay({ mod: "gitui", kind: "dialog", frame: "none", width: 1, height: 1, props: { sdkTask: task } });
}
