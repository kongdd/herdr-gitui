// Herdr labels are shared with attached clients. Never publish the full transcript.
function preview(content) {
  const text = typeof content === "string" ? content : content.find(c => c.type === "text")?.text;
  const line = text?.trim().split(/\r?\n/, 1)[0].replace(/\p{Cc}/gu, " ") ?? "";
  return [...line].slice(0, 48).join("");
}

export default function (pi) {
  const id = process.env.HC_TERMINAL_ID;
  if (!/^t[0-9a-z]+$/.test(id)) return;

  // Per terminal: one write in flight, only the newest update waiting.
  let latest, current, queued, writing;
  async function flush() {
    while (queued !== undefined) {
      const title = queued;
      queued = undefined;
      if (title === current) continue;
      try {
        const result = await pi.exec("hc", ["label", id, `gitui.task=${title}`], { timeout: 1500 });
        if (result.code === 0) current = title;
      } catch { /* A missing hc must not interrupt Pi. */ }
    }
    writing = undefined;
  }

  function publish(ctx, title) {
    if (ctx.mode !== "tui") return;
    queued = title;
    return writing ??= Promise.resolve().then(flush);
  }

  function refresh(_, ctx) {
    latest = "";
    const branch = ctx.sessionManager.getBranch();
    for (let i = branch.length - 1; i >= 0; i--) {
      const entry = branch[i];
      if (entry.type !== "message" || entry.message.role !== "user") continue;
      latest = preview(entry.message.content);
      if (latest) break;
    }
    return publish(ctx, latest || preview(ctx.sessionManager.getSessionName() || ""));
  }

  pi.on("session_start", refresh);
  pi.on("session_tree", refresh);
  pi.on("session_info_changed", (event, ctx) => {
    if (!latest) return refresh(event, ctx);
  });
  // message_start can arrive much later, when a queued prompt is consumed.
  pi.on("input", ({ source, text }, ctx) => {
    if (source !== "interactive") return;
    const title = preview(text);
    if (!title) return;
    latest = title;
    publish(ctx, title);
  });
  pi.on("session_shutdown", (_, ctx) => publish(ctx, ""));
}
