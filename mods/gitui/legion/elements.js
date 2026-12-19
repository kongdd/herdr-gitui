import { div, svg } from "gpui-kit";

export const asset = (name, size) => svg(`mods/gitui/assets/${name}.svg`).size(size).flex_none();
export const line = text => div().min_w(0).truncate().child(text);
