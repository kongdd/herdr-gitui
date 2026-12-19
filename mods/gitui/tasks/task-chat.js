import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, TextView } from "gpui-base";
import { settings } from "herdr";
import { icon } from "./task-ui.js";

const label = value => typeof value === "string" ? value.slice(0, 4096) : "";

// Store only the reading position, never the conversation.
const POSITION = "gitui.tasks.read";

function positionKey(task) {
  const id = task?.id ?? task?.n;
  return id == null ? null : `${POSITION}.${task.owner ?? ""}/${task.session ?? ""}/${id}`;
}

function readPosition(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    return saved && typeof saved === "object" ? saved : null;
  } catch {
    return null;
  }
}

function writePosition(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A position is a convenience: an unwritable store leaves the conversation alone.
  }
}

// Pi flattens status previews, but the same messages in history keep Markdown line breaks.
function messages(task) {
  const chats = Array.isArray(task.chats) ? task.chats : [];
  const first = chats[0];
  const last = chats.findLast(row => row.role === "assistant");
  const prompt = label(task.task), answer = label(task.answer);
  const request = label(first?.text).replace(/^Task: /, "");
  const matchesTask = first?.role === "user" && !first.delivery && prompt &&
    (request === prompt || (prompt.endsWith("…") && request.startsWith(prompt.slice(0, -1))));
  const reply = label(last?.text);
  const prefix = reply.replace(/…$/, "").replace(/\n+/g, " ");
  const matchesAnswer = last?.role === "assistant" && prefix &&
    (answer === reply || answer === prefix || (reply.endsWith("…") && answer.startsWith(prefix)));
  const tools = Array.isArray(task.tools) ? task.tools : [];
  const offset = Math.max(0, (task.toolCount ?? tools.length) - tools.length);
  const calls = tools.map((call, i) => ({ ...call, number: offset + i + 1 }));
  const rows = chats.slice(matchesTask ? 1 : 0);
  if (matchesAnswer) {
    const text = answer === reply ? reply : reply.replace(/…$/, "") + answer.slice(prefix.length);
    rows[rows.lastIndexOf(last)] = { ...last, text, answer: true };
  }
  rows.push(...calls);
  rows.sort((a, b) => a.index - b.index);
  if (prompt) rows.unshift({ role: "user", prompt: true, text: matchesTask ? request : prompt });
  if (answer && !matchesAnswer) rows.push({ role: "assistant", text: answer, answer: true });
  return rows;
}

function report(text) {
  text = text.replace(/^## Completed\s+(?=\S)/, "");
  const verdict = text.match(/^## Verdict\s+(APPROVE|REQUEST[ _]CHANGES|NEEDS[ _]DISCUSSION)(?=\s+## |$)/);
  if (verdict) text = text.slice(verdict[0].length).trim().replace(/^## By severity\s+(?=### )/, "");
  if (/^#{1,6} /.test(text) && !text.includes("\n")) {
    text = text.replace(/ (?=#{1,6} )/g, "\n\n")
      .replace(/^(### (?:Blocker|Major|Minor \/ Nit)) - /gm, "$1\n- ")
      .replace(/ (?=- (?:`|\*\*|\[))/g, "\n");
  }
  // A remote worker's preview must not load external images.
  return { verdict: verdict?.[1].replaceAll("_", " "), body: text.replace(/!\[/g, "[") };
}

function decision(t, verdict) {
  const approved = verdict === "APPROVE";
  const color = approved ? (t.is_dark ? "#49D2A0" : "#087B57") : t.is_dark ? "#FFC16B" : "#A14B00";
  const title = approved ? "审查通过" : verdict === "REQUEST CHANGES" ? "需要修改" : "需要讨论";
  return div().rounded(6).px(8).py(3).bg(color + "1A").text_color(color).font_medium().tooltip(verdict).child(title);
}

const actions = new Map([["read", "读取"], ["bash", "执行命令"], ["edit", "编辑"], ["write", "写入"]]);

function toolSummary(calls) {
  const counts = new Map();
  for (const { name } of calls) {
    const action = actions.get(name) ?? "其他工具";
    counts.set(action, (counts.get(action) ?? 0) + 1);
  }
  return [...counts].map(([action, n]) => `${action} ${n} 次`).join(" · ");
}

const toolStates = new Map([["done", "成功"], ["failed", "失败"], ["running", "执行中"]]);

function toolRow(t, call) {
  const { number } = call;
  const detail = call.command || call.args;
  const color = call.status === "failed" ? t.blocked : call.status === "running" ? t.accent : t.muted;
  return h_flex().flex_none().h(30).gap(10).items_center().text_size(12)
    .child(div().w(34).text_color(t.dim).child(`#${number}`))
    .child(div().font_medium().child(label(call.name)))
    .child(div().flex_1().min_w(0).truncate().text_color(t.muted)
      .when(detail, el => el.id(`sdk-command-${number}`).tooltip(detail)
        .child(detail.replace(/\s+/g, " "))))
    .child(div().w(84).text_color(t.muted).child(`第 ${call.turn} 轮`))
    .child(div().w(60).text_color(color).child(toolStates.get(call.status) ?? "未确认"));
}

const deliveries = new Map([["queued", "已排队"], ["delivered", "已送达"], ["missed", "未送达"]]);

function userRow(t, row) {
  return h_flex().flex_none().justify_end().py(10)
    .child(v_flex().max_w("82%").gap(4).rounded(16).px(15).py(10).bg(t.chrome)
      .child(div().when(row.prompt, el => el.id("sdk-prompt")).whitespace_normal().line_height("21px").child(label(row.text)))
      .when(row.delivery, el => el.child(div().text_size(11).text_color(row.delivery === "missed" ? t.blocked : t.muted)
        .child(deliveries.get(row.delivery) ?? "未确认"))));
}

// Only split at top-level block boundaries. A shell comment inside a fence is not a heading.
function sections(text) {
  const parts = [];
  let fence = "";
  for (const line of text.split("\n")) {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    // A truncated report can end in a flattened heading and bullet list.
    const source = fence ? line : line.replace(/^(#{1,3} (?:Open issues|Verification|Files Changed)) - /, "$1\n- ");
    const heading = fence ? null : source.match(/^ {0,3}(#{1,3})\s+(.+)/);
    const title = heading?.[2], level = heading?.[1]?.length ?? 0;
    if (mark && !fence) fence = mark;
    else if (fence && mark?.startsWith(fence) && line.trim() === mark) fence = "";
    if (title || !parts.length) parts.push({ title, level, lines: [] });
    parts.at(-1).lines.push(source);
  }
  return parts;
}

export class TaskChat {
  feed = ScrollHandle.new();
  rail = ScrollHandle.new();
  expanded = new Set();
  failedOnly = new Set();
  heights = [];
  current = 0;
  end = 0;
  seen = null;
  unread = false;
  // Restoration needs measured row heights from the first layout.
  restore = null;
  ready = false;
  key = null;

  select(index) {
    const pos = this.links.findLastIndex(link => link.index <= index);
    this.current = this.links[pos]?.index ?? 0;
    if (pos >= 0) this.rail.scroll_to_item(pos);
  }

  position() {
    const y = this.feed.offset().y;
    if (y > 0 && this.atBottom()) return { bottom: true };
    let index = 0, top = 0;
    while (index < this.end - 1 && top + this.heights[index] <= y + 12) {
      top += this.heights[index];
      index++;
    }
    const height = this.heights[index];
    return { index, ratio: height ? Math.min(1, Math.max(0, (y - top) / height)) : 0 };
  }

  resize(cx) {
    if (!this.ready) return;
    this.restore ??= this.position();
    this.track(cx);
  }

  track(cx) {
    if (this.measuring) return;
    this.measuring = cx.timer.after(32, cx => {
      this.measuring = null;
      if (!this.ready) return;
      if (this.restore) return this.reopen(cx);
      const { index, ratio, bottom } = this.position();
      const old = this.current, unseen = this.unread;
      this.select(bottom ? this.end : index);
      if (bottom) {
        this.seen = this.end;
        this.unread = false;
      }
      this.remember(index, ratio, bottom, cx);
      if (old !== this.current || unseen !== this.unread) cx.notify();
    });
  }

  reopen(cx) {
    if (!this.ready || !this.end) return;
    const { index, ratio, bottom } = this.restore;
    this.restore = null;
    const at = bottom ? this.end : Math.min(index, this.end - 1);
    if (!bottom) this.align = { index: at, into: ratio * (this.heights[at] ?? 0) };
    this.feed.scroll_to_item(at);
    this.select(at);
    cx.notify();
  }

  jump(index, cx) {
    this.open = false;
    this.follow = false;
    this.restore = null;
    this.measuring?.cancel();
    this.measuring = null;
    this.select(index);
    this.align = index > 0 && index < this.end ? { index, into: 0 } : undefined;
    this.highlight = index;
    const bottom = index >= this.end;
    if (bottom) {
      this.seen = this.end;
      this.unread = false;
    }
    this.remember(index, 0, bottom, cx);
    this.feed.scroll_to_item(index);
    this.fade?.cancel();
    this.fade = cx.timer.after(900, cx => {
      this.highlight = undefined;
      cx.notify();
    });
    cx.notify();
  }

  // Debounce wheel gestures: each write replaces the whole store.
  remember(index, ratio, bottom, cx) {
    const key = this.key;
    if (!key || !this.ready) return;
    const value = bottom ? { bottom } : { index, ratio };
    this.saving?.cancel();
    this.saving = cx.timer.after(300, () => {
      this.saving = null;
      writePosition(key, value);
    });
  }

  recall(task) {
    const key = positionKey(task);
    if (key === this.key) return;
    this.key = key;
    this.seen = null;
    this.unread = false;
    this.restore = null;
    const saved = key && readPosition(key);
    if (!saved) return;
    if (saved.bottom) {
      this.follow = true;
      return;
    }
    if (Number.isSafeInteger(saved.index) && saved.index >= 0) {
      const ratio = Number.isFinite(saved.ratio) ? Math.max(0, Math.min(saved.ratio, 1)) : 0;
      this.restore = { index: saved.index, ratio };
    }
  }

  atBottom() {
    return this.feed.offset().y + this.feed.viewport_size().height >= this.feed.content_size().height - 2;
  }

  tools(t, calls) {
    const key = calls[0].number;
    const open = this.expanded.has(key);
    const failures = calls.filter(call => call.status === "failed");
    const filtered = this.failedOnly.has(key) && failures.length > 0;
    const running = calls.some(call => call.status === "running");
    const title = calls.length === 1 ? label(calls[0].name) : toolSummary(calls);
    return v_flex().flex_none()
      .child(h_flex().id(`sdk-fold-${key}`).items_center().gap(6).h(30).cursor_pointer()
        .text_size(12).text_color(t.muted).hover(el => el.text_color(t.foreground))
        .child(icon(open ? "chevron-down" : "chevron-right", 13))
        .child(title)
        .when(failures.length, el => el.child(div().id(`sdk-failed-${key}`).text_color(t.blocked)
          .tooltip(filtered ? "显示全部调用" : "仅查看失败记录")
          .on_click((_, cx) => {
            cx.stop_propagation();
            this.expanded.add(key);
            if (filtered) this.failedOnly.delete(key);
            else this.failedOnly.add(key);
            cx.notify();
          }).child(filtered ? "显示全部" : `${failures.length} 次失败`)))
        .when(running, el => el.child(div().text_color(t.accent).child("执行中")))
        .on_click((_, cx) => {
          this.failedOnly.delete(key);
          if (open) this.expanded.delete(key);
          else this.expanded.add(key);
          cx.notify();
        }))
      .when(open, el => el.child(v_flex().border_l(1).border_color(t.border).ml(6).pl(12)
        .children((filtered ? failures : calls).map(call => toolRow(t, call)))));
  }

  outline(t, links) {
    // Keep each target under the pointer as the outline opens.
    const open = this.open;
    return v_flex().absolute().right(4).top(8).bottom(8).justify_center()
      .child(v_flex().id("sdk-outline").max_h("100%").w(open ? 230 : 28).py(6)
        .when(open, el => el.rounded(12).bg(t.popover).shadow_md())
        .on_hover((over, cx) => { this.open = over; cx.notify(); })
        .child(v_flex().id("sdk-links").min_h(0).overflow_y_scroll().track_scroll(this.rail)
          .children(links.map(({ index, title, user, level }, i) =>
            h_flex().id(`sdk-jump-${index}`).flex_none().h(26).items_center().justify_end()
              .pl(open && level > 1 ? 7 + (level - 1) * 11 : 7).pr(7).gap(8)
              .cursor_pointer().rounded(5).text_color(user ? t.foreground : t.muted)
              .when(index === this.current, el => el.text_color(t.accent).font_medium())
              .hover(el => el.bg(t.hover).text_color(t.accent))
              .when(open, el => el.child(div().flex_1().min_w(0).text_size(12).truncate().child(title)))
              .when(open && index === this.current, el => el.child(div().text_size(10).child(`${i + 1}/${links.length}`)))
              .child(div().w(user ? 14 : 9).h(2).rounded(1).bg(index === this.current ? t.accent : user ? t.muted : t.dim))
              .on_click((_, cx) => this.jump(index, cx))))));
  }

  render(t, task, copy, busy, query = "", actions) {
    const rows = messages(task);
    // Without records the only item is a placeholder, which is not history to trail.
    this.ready = Boolean(task.answer || Array.isArray(task.tools) || Array.isArray(task.chats));
    this.recall(task);
    const items = [], entries = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.number) {
        const start = i;
        while (rows[i + 1]?.number) i++;
        items.push(this.tools(t, rows.slice(start, i + 1)));
      } else if (row.role === "user") {
        entries.push({ index: items.length, text: label(row.text), title: label(row.text), user: true });
        items.push(userRow(t, row));
      } else {
        const { body, verdict } = report(label(row.text));
        const id = row.answer ? "sdk-body" : `sdk-message-${i}`;
        if (verdict) items.push(h_flex().flex_none().child(decision(t, verdict)));
        const parts = sections(body);
        for (const [j, part] of parts.entries()) {
          const text = part.lines.join("\n").trimEnd();
          const title = part.title || (row.answer && parts.length === 1 ? "最新回复" : "");
          entries.push({ index: items.length, title, level: part.level, section: j, text, verdict: !j && verdict });
          const markdown = TextView.markdown(j ? `${id}-${j}` : id, text).raw_html(false).selectable().scrollable(false);
          const hit = query ? text.toLowerCase().indexOf(query) : -1;
          if (hit >= 0) markdown.highlight_range(hit, hit + query.length, t.accent + "42");
          items.push(v_flex().flex_none().py(8).child(markdown.text_size(14)));
        }
        if (row.answer) items.push(h_flex().flex_none().child(copy("answer", "复制原文", label(task.answer))));
      }
    }
    if (task.status === "running" && (task.repeated || task.action))
      items.push(div().flex_none().truncate().text_color(task.repeated ? t.blocked : t.muted)
        .child(task.repeated ? "连续 5 轮重复调用，请核查" : label(task.action)));
    if (!this.ready)
      items.push(div().text_color(t.dim).child(busy ? "正在读取…" : "当前 Pi 未提供记录，请更新后开启新会话。"));

    if (actions) for (const entry of entries) {
      const { index } = entry;
      items[index].relative().on_hover((over, cx) => {
        if (over) this.hovered = index;
        else if (this.hovered === index) this.hovered = null;
        cx.notify();
      }).when(this.hovered === index, el => el.child(actions(entry)));
    }
    this.entries = entries;
    this.links = entries.filter(entry => entry.title);
    return this.conversation(t, items);
  }

  conversation(t, items) {
    this.end = items.length;
    items.push(div().flex_none().h(18));
    const zoom = settings().zoom;
    items.forEach((item, i) => item.id(`sdk-row-${i}`)
      .when(i === this.highlight, el => el.rounded(8).bg(t.accent + "16"))
      .on_size_change(({ height }, cx) => {
        this.heights[i] = height / zoom;
        if (this.highlight == null) this.track(cx);
      }));
    // The initial snapshot isn't a new message.
    if (this.ready && this.seen == null) this.seen = this.end;
    else if (this.seen != null && this.end > this.seen && !this.atBottom()) this.unread = true;
    // A saved reading position takes precedence over the first status update.
    const follow = this.ready && this.follow && !this.restore && this.atBottom();
    if (this.ready) this.follow = false;
    if (follow) {
      this.select(this.end);
      this.feed.scroll_to_item(this.end);
      this.seen = this.end;
      this.unread = false;
    } else if (this.align) {
      // Reveal a viewport-sized target without adding space to the conversation; `into`
      // restores a position part way down a long message.
      const { index, into } = this.align;
      const top = this.heights.slice(0, index).reduce((sum, h) => sum + h, 0);
      const height = Math.min(this.feed.viewport_size().height + into, this.feed.content_size().height - top);
      if (height > 0) items.splice(index, 0, div().flex_none().w(1).h(height).mb(-height));
      this.align = undefined;
    }
    return div().relative().flex_1().min_h(0)
      .child(v_flex().id("sdk-feed").size_full().pl(30).pr(42)
        .on_scroll_wheel((_, cx) => this.track(cx))
        .overflow_y_scroll().track_scroll(this.feed).children(items))
      .when(this.unread && !this.atBottom(), el => el.child(this.newest(t)))
      .when(this.links.length > 1, el => el.child(this.outline(t, this.links)));
  }

  newest(t) {
    return h_flex().id("sdk-newest").absolute().bottom(14).right(46).h(30).px(12)
      .rounded_full().bg(t.popover).border_1().border_color(t.border).shadow_md()
      .items_center().cursor_pointer().text_size(12).text_color(t.accent)
      .hover(el => el.bg(t.hover)).tooltip("回到最新")
      .on_click((_, cx) => this.jump(this.end, cx)).child("↓ 新消息");
  }
}
