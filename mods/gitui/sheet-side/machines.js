import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { shared, setShared } from "herdr";

const key = "gitui.agents.hiddenMachines";

// Herdr uses null for this computer and prefixes remote addresses with "machine/".
export const machineOf = address => address.includes("/") ? address.split("/")[0] : null;
export const hiddenMachines = () => new Set(shared(key) ?? []);

export function machineEye(t, machine, hidden) {
  const label = `${hidden ? "Show" : "Hide"} agents on ${machine ?? "this computer"}`;
  return h_flex().id(`machine-eye-${machine ?? ""}`).size(18).flex_none().rounded(4)
    .items_center().justify_center().cursor_pointer().tooltip(label).accessibility_label(label)
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      const names = hiddenMachines();
      if (!names.delete(machine)) names.add(machine);
      setShared(key, [...names]);
    })
    .child(svg(`mods/gitui/assets/${hidden ? "eye-off" : "eye"}.svg`).size(14));
}
