import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, exec, terminals } from "herdr";
import { piChildren } from "./sheet-side/pi-children.js";
import { machineOf } from "./sheet-side/machines.js";

const terminalId = address => address.split("/").at(-1);
const label = value => typeof value === "string" ? value.slice(0, 4096) : "";
const active = status => status === "pending" || status === "running";

// Never send a slash command to a terminal, or pass label text as shell code.
// Re-check identity after a master reload or a long-lived dialog.
export async function controlTask({ owner, session, id }, verb) {
  const all = new Map(terminals().map(k => [k.address, k]));
  const current = piChildren(all.get(owner), all).find(c => c.owner === owner && c.id === id && c.session === session);
  if (!current || !/^t[0-9a-z]+$/.test(terminalId(owner))) throw new Error("Task is no longer listed.");
  if (verb === "cancel" && !active(current.status)) throw new Error("Task has already ended.");
  const command = 'PATH="$PATH:$HOME/.local/node/bin:$HOME/.local/bin:/opt/homebrew/bin"; exec node "$HOME/.pi/agent/apps/pi-subagents-lite/src/sdk-control.mjs" "$@"';
  const result = await exec("sh", ["-c", command, "gitui", verb, session, id, terminalId(owner)],
    { on: machineOf(owner), timeout: 5000 });
  if (result.code !== 0) throw new Error(label(result.stderr).trim().slice(0, 240) || "Pi task is unavailable.");
  const reply = JSON.parse(result.stdout);
  if (reply?.id !== id || !label(reply.status)) throw new Error("Invalid reply from Pi.");
  return reply;
}

export class SdkTask {
  constructor({ sdkTask, overlay }, cx) {
    this.key = sdkTask;
    this.task = sdkTask;
    this.overlay = overlay;
    if (!checking()) this.request("status", cx);
  }

  request(verb, cx) {
    if (this.busy) return;
    this.confirm = false;
    this.busy = true;
    this.error = "";
    cx.spawn(async cx => {
      try {
        const reply = await controlTask(this.key, verb);
        this.task = { ...this.task, ...reply };
        if (verb === "cancel") this.cancelled = true;
      } catch (e) {
        this.error = String(e.message || e);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  render(t) {
    const { n, agent, status, turns, elapsed, contextPercent, task, action, answer } = this.task;
    const details = [label(status), label(elapsed), Number.isFinite(turns) && `${turns} turns`,
      Number.isFinite(contextPercent) && `${contextPercent}% context`].filter(Boolean).join(" · ");
    const button = (id, title, click, danger) => h_flex().id(`sdk-${id}`).h(28).px(8).rounded(6)
      .items_center().cursor_pointer().hover(el => el.bg(t.hover)).text_color(danger ? t.blocked : t.foreground)
      .child(title).on_click((_e, cx) => { click(cx); cx.notify(); });

    return v_flex().size_full().p(14).gap(8).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().truncate().font_semibold().child(`#${n} ${label(agent) || "Subagent"}`))
        .child(div().text_color(t.dim).child(this.key.owner)))
      .child(div().text_color(t.dim).child(details))
      .child(v_flex().id("sdk-body").flex_1().min_h(0).overflow_y_scroll().gap(8)
        .children([label(task), label(action), label(answer)].filter(Boolean).map(text =>
          div().flex_none().line_height("18px").child(text))))
      .when(this.busy || this.error || this.cancelled || this.confirm, row =>
        row.child(div().truncate().text_color(this.error || this.confirm ? t.blocked : t.dim)
          .child(this.error || (this.busy ? "Contacting Pi…" : this.cancelled ? "Cancellation requested." : `Cancel only task #${n}?`))))
      .child(h_flex().items_center().gap(6).flex_none()
        .child(button("copy", "Copy /tasks", cx => cx.write_to_clipboard(`/tasks ${n}`)))
        .when(!this.busy, row => row.child(button("refresh", "Refresh", cx => this.request("status", cx))))
        .child(div().flex_1())
        .when(!this.busy && !this.error && !this.cancelled && active(status), row =>
          row.child(button("cancel", this.confirm ? "Confirm cancel" : "Cancel task", cx => {
            if (this.confirm) this.request("cancel", cx);
            else this.confirm = true;
          }, true)))
        .child(button("close", "Close", () => closeOverlay(this.overlay))));
  }
}
