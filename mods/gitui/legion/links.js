import * as gpui from "gpui-kit";
import { signalDirection } from "./signals.js";
import { position, route, Traffic, trafficProgress } from "./traffic.js";

function wire(points, color, width) {
  const path = gpui.PathBuilder.stroke(width).move_to(...points[0]);
  for (const point of points.slice(1)) path.line_to(...point);
  return globalThis.window.paint_path(path.build(), color).absolute().inset_0().size_full();
}

function pulse(path, progress, color) {
  const [x, y] = position(path, progress);
  const dot = (size, color) => gpui.div().size(size).flex_none().rounded_full().bg(color)
    .absolute().left(x - size / 2).top(y - size / 2);
  return [wire(path, color + "30", 7), wire(path, color, 2),
    dot(16, color + "49"), dot(9, color), dot(4, "#FFFFFF")];
}

export class Links {
  traffic = new Traffic();

  render(t, cx, { session, master, signals }, { boxes, byNumber }) {
    const now = Date.now();
    const events = this.traffic.update(master?.address, { session, signals }, now);
    const elements = [];
    let animating = false;
    if (typeof gpui.PathBuilder?.stroke === "function" && typeof globalThis.window?.paint_path === "function") {
      const base = t.is_dark ? "#626396" : "#AAA9DC";
      for (const box of boxes) {
        if (box.wire?.length > 1) elements.push(wire(box.wire, base, 1.5));
      }
      for (const event of events) {
        const a = byNumber.get(event.from), b = byNumber.get(event.to);
        if (!a || !b) continue;
        const path = route(a, b);
        if (path.length < 2) continue;
        const direction = signalDirection(a.task, b.task);
        const color = direction === "汇报" ? "#08B799" : direction === "下达" ? "#7056FF" : "#E59A32";
        elements.push(...pulse(path, trafficProgress(event, now), color));
        animating = true;
      }
    }
    if (!animating) {
      this.frame?.cancel?.();
      this.frame = null;
    } else if (!this.frame) {
      this.frame = cx?.timer?.after?.(32, cx => { this.frame = null; cx?.notify?.(); });
    }
    return elements;
  }
}
