import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, layout, openOverlay, panes, run, setShared, shared, terminals } from "herdr";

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

export function paste(cx, list) {
  if (!list && showsAgents(layout())) return;
  const address = list?.rowAddresses?.get(list.hovered);
  if (address) cx.write_to_clipboard(address);
  else if (focused()?.terminal) run("terminal.paste");
}

// Capture the clicked row, not the focused terminal. Remote addresses include the machine.
export function addressMenu(address) {
  return (_event, cx) => {
    if (!address) return;
    cx.stop_propagation();
    openAddressMenu(address);
  };
}

const opening = new Map();
const attach = ["hc", "attach", "--history", "1000"];

// Herdr wraps argv in an interactive shell. Match the target, never the editable tab title.
function attachedHelper({ address, argv }) {
  if (!argv || !attach.every((arg, i) => argv.at(i - attach.length - 1) === arg)) return;
  return address.slice(0, address.lastIndexOf("/") + 1) + argv.at(-1);
}

export function syncHelperViews(all, now) {
  if (!opening.size) return;
  const mounted = new Set(panes().map(p => p.terminal));
  for (const t of all) {
    if (mounted.has(t.address)) opening.delete(attachedHelper(t));
  }
  for (const [address, deadline] of opening) {
    if (now >= deadline) opening.delete(address);
  }
}

// The tab owns only an hc client. Closing it (including Cmd-W) detaches from Pi.
export function openHelper(child, space) {
  const terminal = child.address;
  const all = panes();
  if (all.some(p => p.terminal === terminal)) return run("pane.focus", { terminal });
  const id = terminal.split("/").at(-1);
  if (!child.labels?.["pi.lite.native"] || !/^t[0-9a-z]+$/.test(id) || !space)
    return run("terminal.peek", { terminal });

  const clients = new Set(terminals().filter(t => attachedHelper(t) === terminal).map(t => t.address));
  const view = all.find(p => clients.has(p.terminal));
  if (view) {
    opening.delete(terminal);
    return run("pane.focus", { pane: view.pane });
  }

  // Coalesce clicks until Herdr publishes the attachment. Allow retry after a failed launch.
  const now = Date.now();
  if (opening.get(terminal) > now) return;
  opening.set(terminal, now + 3000);
  run("tab.new", { space, name: `Pi · ${id}`, argv: [...attach, id] });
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
