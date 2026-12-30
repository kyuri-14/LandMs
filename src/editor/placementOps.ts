// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a node needs to live in its (new) parent, and z-order moves. Pure
// functions.

import { isFree } from "../core/layout";
import { DEFAULT_BOX } from "../core/masks";
import type { AxisSize, FrameNode, LayoutNode, Placement } from "../core/types";
import { placementFromBox, type Box, type Point } from "./transform";

function fixed(value: number): AxisSize {
  return { mode: "fixed", value: Math.round(value * 100) / 100 };
}

/** The size a node will have when it is drawn, if it is known without measuring. */
export function knownSize(node: LayoutNode): { w: number; h: number } {
  const w = node.width.mode === "fixed" ? node.width.value : 0;
  const h = node.kind === "shape" && node.shape === "line" ? Math.max(1, node.strokeWidth) : node.height.mode === "fixed" ? node.height.value : 0;
  return { w, h };
}

export type FitOptions = {
  /** The free frame's inner size. */
  frame?: { w: number; h: number };
  /** Drop / click position in the frame. */
  point?: Point;
  /** "center": the node is centred on the point (drops); "corner": its top-left is the point. */
  anchor?: "center" | "corner";
  /** Measured size (when moving an existing element). */
  size?: { w: number; h: number };
  /** An exact box (drawn with a tool). */
  box?: Box;
};

/**
 * Prepare a node to live in `parent`. Flex frames lay their children out
 * themselves, so a placement is removed; free frames need one, and "fill"
 * sizes (meaningless without a flex parent) become fixed.
 */
export function fitNode<T extends LayoutNode>(node: T, parent: FrameNode, options: FitOptions = {}): T {
  if (!isFree(parent)) {
    if (!node.place) return node;
    const copy = { ...node };
    delete copy.place;
    return copy;
  }
  const frame = options.frame ?? { w: node.place?.pw ?? 0, h: node.place?.ph ?? 0 };
  let { width, height } = node;
  // A module that used to follow its column gets a box, so its text sizes follow the box from now on.
  const boxed = node.kind === "module" && !node.box && node.width.mode === "fill" ? { box: { ...DEFAULT_BOX } } : {};
  const measured = options.size;
  if (width.mode === "fill") width = fixed(measured?.w || (node.kind === "frame" ? 320 : Math.max(200, Math.round(frame.w * 0.6))));
  if (height.mode === "fill") height = node.kind === "frame" ? fixed(measured?.h || 240) : { mode: "hug", value: 0 };
  // A frame that becomes a free child needs a real height to be visible.
  if (node.kind === "frame" && isFree(node) && height.mode === "hug") height = fixed(measured?.h || 320);

  if (options.box) {
    return { ...node, ...boxed, width, height, place: placementFromBox(options.box, frame, node.place) };
  }
  const size = measured ?? knownSize({ ...node, width, height } as LayoutNode);
  const point = options.point ?? { x: frame.w / 2, y: frame.h / 2 };
  const centred = (options.anchor ?? "center") === "center";
  const x = centred && size.w > 0 ? point.x - size.w / 2 : point.x;
  const y = centred && size.h > 0 ? point.y - size.h / 2 : point.y;
  const previous = node.place;
  const place: Placement = {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    w: size.w,
    h: size.h,
    rotation: previous?.rotation ?? 0,
    flipX: previous?.flipX ?? false,
    flipY: previous?.flipY ?? false,
    // Until the size is measured the node is placed by its corner; the canvas
    // switches it to the default "center" constraint once it knows the size.
    horizontal: size.w > 0 ? previous?.horizontal ?? "center" : "left",
    vertical: previous?.vertical ?? "top",
    pw: Math.round(frame.w * 100) / 100,
    ph: Math.round(frame.h * 100) / 100,
  };
  return { ...node, ...boxed, width, height, place };
}

export type OrderMove = "forward" | "backward" | "front" | "back";

/** Change the stacking order of some of a frame's children (back to front). Content stays at the very back. */
export function reorder(children: LayoutNode[], ids: string[], move: OrderMove): LayoutNode[] {
  const chosen = new Set(ids);
  const content = children.filter((child) => child.kind !== "frame" && child.content);
  const list = children.filter((child) => !content.includes(child));
  const picked = list.filter((child) => chosen.has(child.id));
  const rest = list.filter((child) => !chosen.has(child.id));
  if (move === "front") return [...content, ...rest, ...picked];
  if (move === "back") return [...content, ...picked, ...rest];
  // One step past the next thing that is not selected; a group stays together.
  const step = move === "forward" ? -1 : 1;
  for (let i = move === "forward" ? list.length - 2 : 1; i >= 0 && i < list.length; i += step) {
    const next = i - step;
    if (chosen.has(list[i].id) && !chosen.has(list[next].id)) [list[i], list[next]] = [list[next], list[i]];
  }
  return [...content, ...list];
}
