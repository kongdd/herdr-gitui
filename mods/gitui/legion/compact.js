import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { asset, line } from "./elements.js";
import { headcount, isLeader } from "./roster.js";

// Keep the active commander and last instruction visible while the list scrolls.
export function compactHeader(t, { master, title, caption, detail, teams, actions, create }) {
  const root = h_flex().id(`root-${master.address}`).flex_none().items_center().gap(7).px(8).h(42)
    .rounded(8).bg(t.raised).hover(el => el.bg(t.hover)).cursor_pointer()
    .tooltip([title, detail, "点击与司令对话，右键管理团队"].filter(Boolean).join("\n"))
    .on_click(actions.openMaster).on_mouse_down("right", actions.menuMaster)
    .child(asset("master", 20).text_color(t.accent))
    .child(v_flex().flex_1().min_w(0)
      .child(line(`司令 · ${title}`).font_semibold())
      .child(line(caption || "MASTER").text_size(10).text_color(t.muted)))
    .child(div().flex_none().text_size(11).child(`${teams.filter(isLeader).length} 组 · ${headcount(teams)} 人`));
  const header = v_flex().mx(10).flex_none().child(root);
  if (create && !teams.length) header.child(div().id("swarm-start").mt(12).py(7).text_center().rounded(7)
    .cursor_pointer().text_color(t.accent).hover(el => el.bg(t.hover)).child("＋ 组建第一支小队").on_click(create));
  return header;
}
