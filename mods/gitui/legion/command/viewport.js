// The chart uses root-relative coordinates; the scroll area starts at the root's bottom.
// Hide only cards crossing its upper edge. Wires and the chart's extent stay unchanged.
export function clippedAtTop(boxes, rootHeight, offset) {
  const edge = rootHeight + Math.max(0, offset);
  return boxes.filter(box => box.y < edge && box.y + box.h > edge).map(box => box.key);
}
