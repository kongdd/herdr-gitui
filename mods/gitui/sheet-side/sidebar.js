import { svg } from "gpui-kit";
import { Button } from "gpui-base";
import { layout, layoutOptions, run, settings, setShared, shared, window } from "herdr";

export const SIDEBAR = { id: "sidebar" };
export const DEFAULT_SIDEBAR_WIDTH = 268;
export const expanded = width => typeof width === "number" && width >= 160;
export const railWidth = () => window()?.platform === "macos" ? 69 : 44;
export const sidebarMode = () => layoutOptions().sidebar_button === "hide" ? "hide" : "rail";
export const sidebarWidthKey = (name = shared("layout")) => JSON.stringify(["sidebar.width", name]);
export const resizeSidebar = px => run("layout.resize", { ...SIDEBAR, px });
// A hidden sidebar leaves the sheet at the window's edge, so a margin takes its place.
// Both changes go out together: one resize for the terminals, not two.
const MARGIN = { id: "sheet-left-margin" };
export const hideSidebar = () => { run("layout.hide", SIDEBAR); run("layout.show", MARGIN); };
export const showSidebar = () => { run("layout.show", SIDEBAR); run("layout.hide", MARGIN); };

// Keep the same window-relative hit target when the button moves between blocks.
export function togglePosition(root, sidebar) {
  const w = window();
  const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights;
  const zoom = settings().zoom;
  // The green light ends 53 pt from the inset; the icon starts 8 px inside its button.
  const x = lights ? Math.max(railWidth(), (lights[0] + 53) / zoom + 4) : 11;
  // Native lights are centered 8 pt below their inset; the tab row centers at 46 - 35/2.
  const dy = lights ? Math.max(14, (lights[1] + 8) / zoom) - 28.5 : 0;
  const width = sidebar?.hidden ? 0 : sidebar?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
  const inTabs = width < x + 28;
  return { inTabs, dy, left: inTabs ? Math.max(0, x - width) : x };
}

export function sidebarButton(t, label, dy) {
  return Button.new("sidebar-toggle").relative().top(dy).size(28).flex_none().flex().items_center().justify_center().rounded(6)
    .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
    .accessibility_label(label).tooltip(label).on_mouse_down("left", (_, cx) => cx.stop_propagation())
    .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15));
}

export function rememberWidth(root, sidebar) {
  if (!sidebar || (!sidebar.hidden && expanded(sidebar.size?.px))) return;
  const key = sidebarWidthKey();
  if (expanded(shared(key))) return;
  const source = root?.cloned_from?.name;
  const inherited = [
    sidebar.size?.px,
    source ? shared(sidebarWidthKey(source)) : null,
    shared("sidebar.width"),
  ].find(expanded);
  if (inherited !== undefined) setShared(key, inherited);
}

export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function toggleSidebar() {
  const root = layout();
  const sidebar = findNode(root, SIDEBAR.id);
  if (!sidebar) return;
  const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
  if (sidebar.hidden || !expanded(width)) {
    rememberWidth(root, sidebar);
    const remembered = shared(sidebarWidthKey());
    resizeSidebar(expanded(width) ? width : expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    if (sidebar.hidden) showSidebar();
    return;
  }
  setShared(sidebarWidthKey(), width);
  if (sidebarMode() === "hide") hideSidebar();
  else resizeSidebar(railWidth());
}
