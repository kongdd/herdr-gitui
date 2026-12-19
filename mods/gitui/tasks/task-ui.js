import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { openOverlay } from "herdr";

export const roles = new Map([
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
  openOverlay({ mod: "gitui", kind: "dialog", width: 720, height: 560, props: { sdkTask: task } });
}
