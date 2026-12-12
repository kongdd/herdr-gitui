import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, focused, layout, nextCommand, openOverlay, panes, run, setShared, shared, terminals } from "herdr";

// Only hide Spaces when it shares a vertical split with Agents.
function spacesPanel(node) {
  const children = node?.children ?? [];
  if (node?.type === "column" && children.some(child => child.id === "agents")) {
    return children.find(child => child.id === "spaces");
  }
  for (const child of children) {
    const panel = spacesPanel(child);
    if (panel) return panel;
  }
}

export function agentControls(t) {
  const button = (id, label, icon, size, action) => h_flex().id(`gitui-agents-${id}`).size(26).flex_none()
    .items_center().justify_center().rounded(7).cursor_pointer()
    .text_color(t.dim).hover(el => el.bg(t.hover).text_color(t.foreground))
    .tooltip(label).accessibility_label(label)
    .on_mouse_down("left", (_, cx) => cx.stop_propagation())
    .on_click(action).child(svg(`mods/${icon}.svg`).size(size).flex_none());

  const grouped = shared("agents.sort") === "grouped";
  const sort = button("sort", grouped ? "Spaces → Agents" : "Agents → Spaces",
    grouped ? "workspace-chrome/layers" : "workspace-chrome/clock", 15,
    () => setShared("agents.sort", grouped ? "priority" : "grouped"));

  // Match the clock's visible diameter: search and zoom have more padding in their SVGs.
  const search = button("search", "Search tabs", "workspace-chrome/search", 19,
    () => run("mod.open", { name: "picker" }));
  const controls = [sort, search];
  const spaces = spacesPanel(layout());
  if (spaces) {
    const label = spaces.hidden ? "Restore Spaces" : "Maximize Agents";
    const icon = spaces.hidden ? "pane/unzoom" : "pane/zoom";
    controls.push(button("zoom", label, icon, 16, () => run("layout.toggle", { id: spaces.id })));
  }
  return h_flex().items_center().children(controls);
}

// Commands reach shown copies only. Tabs takes over when the sidebar is hidden.
function showsAgents(node) {
  return !node.hidden && (node.id === "agents" || node.children?.some(showsAgents));
}

export function watchPaste(cx, list) {
  if (checking()) return;
  cx.spawn(async cx => {
    for (;;) {
      if (await nextCommand() !== "paste") continue;
      if (!list && showsAgents(layout())) continue;
      const address = list?.rowAddresses?.get(list.hovered);
      if (address) cx.write_to_clipboard(address);
      else if (focused()?.terminal) run("terminal.paste");
    }
  });
}

// Capture the clicked row, not the focused terminal. Remote addresses include the machine.
export function addressMenu(address) {
  return (_event, cx) => {
    if (!address) return;
    cx.stop_propagation();
    openAddressMenu(address);
  };
}

function subagents(address, all) {
  const tree = new Set([address]);
  for (const parent of tree) {
    for (const t of all) {
      if (t.parent === parent && t.state === "live") tree.add(t.address);
    }
  }
  tree.delete(address);
  return [...tree];
}

export function openAddressMenu(address) {
  const all = terminals();
  const parent = all.find(t => t.address === address && t.state === "live")?.parent;
  const tab = parent ? null : panes().find(p => p.terminal === address)?.tab;
  const children = subagents(address, all);
  const height = (parent || tab ? 72 : 41) + (children.length ? 31 : 0);
  openOverlay({
    mod: "gitui", kind: "popup", width: 172, height,
    props: { hcAddress: address, parent, tab, children },
  });
}

export function closeSubagents({ hcAddress, children }) {
  // Close descendants first, including helpers with their own panes. Never close the root tab.
  const live = new Set(subagents(hcAddress, terminals()));
  for (const terminal of [...children].reverse()) {
    if (live.has(terminal)) run("terminal.kill", { terminal });
  }
}

export function closeAgent({ hcAddress, parent, tab }) {
  // A helper may have no pane, or share a tab with its parent.
  if (parent) {
    if (terminals().some(t => t.address === hcAddress && t.parent === parent && t.state === "live"))
      run("terminal.kill", { terminal: hcAddress });
  } else if (tab && panes().some(p => p.tab === tab && p.terminal === hcAddress)) {
    run("tab.close", { id: tab });
  }
}
