import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { shared, setShared } from "herdr";

const machineKey = "gitui.agents.hiddenMachines";
const spaceKey = "gitui.agents.hiddenSpaces";
const hiddenIds = key => new Set(shared(key) ?? []);

// Herdr uses null for this computer and prefixes remote addresses with "machine/".
export const machineOf = address => address.includes("/") ? address.split("/")[0] : null;
export const hiddenMachines = () => hiddenIds(machineKey);
export const hiddenSpaces = () => hiddenIds(spaceKey);

export const machineEye = (t, machine, hidden) =>
  eye(t, machineKey, machine, hidden, `machine-eye-${machine ?? ""}`, `on ${machine ?? "this computer"}`);
export const spaceEye = (t, space, hidden) =>
  eye(t, spaceKey, space.id, hidden, `space-eye-${space.id}`, `in ${space.name}`);

function eye(t, key, id, hidden, control, where) {
  const label = `${hidden ? "Show" : "Hide"} agents ${where}`;
  return h_flex().id(control).size(18).flex_none().rounded(4)
    .items_center().justify_center().cursor_pointer().tooltip(label).accessibility_label(label)
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      const ids = hiddenIds(key);
      if (!ids.delete(id)) ids.add(id);
      setShared(key, [...ids]);
    })
    .child(svg(`mods/gitui/assets/${hidden ? "eye-off" : "eye"}.svg`).size(14));
}
