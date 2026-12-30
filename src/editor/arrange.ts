// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Lining several things up, spreading them out, and the distances between
// them. Everything works on bounding boxes in one coordinate system and
// returns how far each thing has to move. Pure functions.

export type Bounds = { left: number; top: number; right: number; bottom: number };
export type Item = { id: string; bounds: Bounds };
export type Shift = { dx: number; dy: number };
export type Shifts = Record<string, Shift>;

/** Left, centre, right, top, middle, bottom. */
export type Edge = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
export type Axis = "x" | "y";

export function axisOf(edge: Edge): Axis {
  return edge === "left" || edge === "hcenter" || edge === "right" ? "x" : "y";
}

function span(bounds: Bounds, axis: Axis): [number, number] {
  return axis === "x" ? [bounds.left, bounds.right] : [bounds.top, bounds.bottom];
}

function at(bounds: Bounds, edge: Edge): number {
  const [start, end] = span(bounds, axisOf(edge));
  if (edge === "left" || edge === "top") return start;
  if (edge === "right" || edge === "bottom") return end;
  return (start + end) / 2;
}

const shift = (axis: Axis, by: number): Shift => {
  const value = Math.round(by * 100) / 100 || 0;
  return axis === "x" ? { dx: value, dy: 0 } : { dx: 0, dy: value };
};

export function union(all: Bounds[]): Bounds {
  return {
    left: Math.min(...all.map((bounds) => bounds.left)),
    top: Math.min(...all.map((bounds) => bounds.top)),
    right: Math.max(...all.map((bounds) => bounds.right)),
    bottom: Math.max(...all.map((bounds) => bounds.bottom)),
  };
}

/** Line everything up with an edge or the centre of `to`. */
export function alignItems(items: Item[], edge: Edge, to: Bounds): Shifts {
  return Object.fromEntries(items.map((item) => [item.id, shift(axisOf(edge), at(to, edge) - at(item.bounds, edge))]));
}

/**
 * Equal steps between the same edge (or centre) of neighbours. The outermost
 * two stay, or go to the ends of `within`.
 */
export function distributeItems(items: Item[], edge: Edge, within: Bounds | null = null): Shifts {
  const axis = axisOf(edge);
  const sorted = [...items].sort((a, b) => at(a.bounds, edge) - at(b.bounds, edge));
  if (sorted.length < 2 || (sorted.length < 3 && !within)) return {};
  let first = at(sorted[0].bounds, edge);
  let last = at(sorted[sorted.length - 1].bounds, edge);
  if (within) {
    first += span(within, axis)[0] - span(sorted[0].bounds, axis)[0];
    last += span(within, axis)[1] - span(sorted[sorted.length - 1].bounds, axis)[1];
  }
  const step = (last - first) / (sorted.length - 1);
  return Object.fromEntries(sorted.map((item, index) => [item.id, shift(axis, first + step * index - at(item.bounds, edge))]));
}

/**
 * Equal gaps between neighbours. Without a `gap` the room between the
 * outermost two (or the ends of `within`) is shared out; with one, everything
 * is set exactly that far apart, starting from the key object or the first.
 */
export function spaceItems(items: Item[], axis: Axis, options: { gap?: number; within?: Bounds | null; key?: string } = {}): Shifts {
  const sorted = [...items].sort((a, b) => span(a.bounds, axis)[0] - span(b.bounds, axis)[0] || span(a.bounds, axis)[1] - span(b.bounds, axis)[1]);
  if (sorted.length < 2) return {};
  const sizes = sorted.map((item) => span(item.bounds, axis)[1] - span(item.bounds, axis)[0]);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  let start = span(sorted[0].bounds, axis)[0];
  let gap = options.gap;
  if (gap === undefined) {
    const range = options.within ? span(options.within, axis) : [start, Math.max(...sorted.map((item) => span(item.bounds, axis)[1]))];
    if (sorted.length < 3 && !options.within) return {};
    start = range[0];
    gap = (range[1] - range[0] - total) / (sorted.length - 1);
  } else {
    const fixed = Math.max(0, sorted.findIndex((item) => item.id === options.key));
    start = span(sorted[fixed].bounds, axis)[0] - sizes.slice(0, fixed).reduce((sum, size) => sum + size + gap!, 0);
  }
  const shifts: Shifts = {};
  sorted.forEach((item, index) => {
    shifts[item.id] = shift(axis, start - span(item.bounds, axis)[0]);
    start += sizes[index] + gap!;
  });
  return shifts;
}

// ---------- distances ----------

/** A distance to show: a line along `axis` from `from` to `to`, at `across` on the other axis. */
export type Gap = { axis: Axis; from: number; to: number; across: number };

const overlap = (a: [number, number], b: [number, number]): [number, number] | null => {
  const from = Math.max(a[0], b[0]);
  const to = Math.min(a[1], b[1]);
  return to - from > 0.5 ? [from, to] : null;
};

const other = (axis: Axis): Axis => (axis === "x" ? "y" : "x");
const EPS = 0.5;

/** Distance to the nearest neighbour on each side, or to the edge of the frame when nothing is in between. */
export function gapsAround(box: Bounds, others: Bounds[], frame: Bounds | null): Gap[] {
  const gaps: Gap[] = [];
  for (const axis of ["x", "y"] as Axis[]) {
    const [start, end] = span(box, axis);
    const side = span(box, other(axis));
    for (const after of [false, true]) {
      let best: { distance: number; across: number } | null = null;
      for (const candidate of others) {
        const [from, to] = span(candidate, axis);
        const shared = overlap(side, span(candidate, other(axis)));
        const distance = after ? from - end : start - to;
        if (!shared || distance < -EPS) continue;
        if (!best || distance < best.distance) best = { distance, across: (shared[0] + shared[1]) / 2 };
      }
      if (!best && frame) {
        const [from, to] = span(frame, axis);
        const distance = after ? to - end : start - from;
        if (distance > EPS) best = { distance, across: (side[0] + side[1]) / 2 };
      }
      if (!best || best.distance < EPS) continue;
      gaps.push(after ? { axis, from: end, to: end + best.distance, across: best.across } : { axis, from: start - best.distance, to: start, across: best.across });
    }
  }
  return gaps;
}

/** Distances between two boxes: the space between them, or from edge to edge where they overlap. */
export function gapsBetween(a: Bounds, b: Bounds): Gap[] {
  const gaps: Gap[] = [];
  const apart = (axis: Axis) => {
    const [a0, a1] = span(a, axis);
    const [b0, b1] = span(b, axis);
    return b0 >= a1 - EPS || a0 >= b1 - EPS;
  };
  const separated = (["x", "y"] as Axis[]).filter(apart);
  const add = (axis: Axis, from: number, to: number) => {
    if (Math.abs(to - from) < EPS) return;
    const mine = span(a, other(axis));
    const shared = overlap(mine, span(b, other(axis))) ?? mine;
    gaps.push({ axis, from: Math.min(from, to), to: Math.max(from, to), across: (shared[0] + shared[1]) / 2 });
  };
  if (separated.length) {
    for (const axis of separated) {
      const [a0, a1] = span(a, axis);
      const [b0, b1] = span(b, axis);
      if (b0 >= a1 - EPS) add(axis, a1, b0);
      else add(axis, b1, a0);
    }
    return gaps;
  }
  for (const axis of ["x", "y"] as Axis[]) {
    const [a0, a1] = span(a, axis);
    const [b0, b1] = span(b, axis);
    add(axis, a0, b0);
    add(axis, a1, b1);
  }
  return gaps;
}
