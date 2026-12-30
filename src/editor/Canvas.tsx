// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The design canvas. The active screen is rendered as real HTML inside an
// iframe (so module CSS, `position: fixed`, `vw` units etc. behave exactly as
// on the exported site), scaled by the zoom level. No page scripts run here;
// the editor drives the iframe document directly from this window.
//
// Two ways of arranging things, as in Figma:
//   • flex frames:  click to select, drag & drop to insert / reorder,
//                   drag the right / bottom handle to set a fixed size
//   • free frames:  Illustrator / InDesign style — draw shapes and text with
//                   the tools, drag to move (with smart guides), eight handles
//                   to resize (Shift keeps proportions, Alt from the centre),
//                   the round handle to rotate (Shift snaps to 15°)
// Double-click text (a text shape, or text inside a module) to edit it in place.
//
// While the pointer is down, the element is moved directly in the iframe for a
// smooth preview; the change is committed once, on release (one undo step).

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type MutableRefObject } from "react";
import { buildHtflTree } from "../core/htfl";
import { isFree, isRowDirection } from "../core/layout";
import { outlineDeclarations } from "../core/masks";
import { findNode, isDescendant, pathTo, snapshotAt } from "../core/tree";
import type { AxisSize, FrameNode, LayoutNode, MaskKind, Placement, Project, Screen } from "../core/types";
import { contentOf, isWaku, ownerId } from "../core/waku";
import { assetResolver, renderWeb } from "../core/web";
import { gapsAround, gapsBetween, union, type Bounds, type Gap } from "./arrange";
import type { Selection } from "./store";
import {
  boundsOf,
  dragRect,
  HANDLE_DIRECTIONS,
  lineBox,
  placementFromBox,
  resizeBox,
  rotateBox,
  settlePlacement,
  snapBounds,
  simplifyOutline,
  snapPoint,
  snapTargets,
  type Box,
  type Handle,
  type Point,
  type SnapTargets,
} from "./transform";

/** "waku" and "image" drag out a waku, "pen" draws one of any outline. */
export type Tool = "select" | "waku" | "pen" | "text" | "line" | "image";

export type DragPayload =
  | { kind: "module"; name: string }
  | { kind: "waku"; shape: MaskKind }
  | { kind: "move"; id: string };

export type DropTarget = {
  parentId: string;
  index: number;
  /** Put the module into this waku instead of beside its children. */
  fill?: true;
  /** Free frames: the pointer position in the frame's coordinates. */
  point?: Point;
  /** Free frames: the frame's inner size at the time of the drop. */
  frame?: { w: number; h: number };
  /** Moves: the dragged element's current size. */
  size?: { w: number; h: number };
};

export type CreateRequest = {
  tool: Exclude<Tool, "select">;
  target: DropTarget;
  /** The dragged-out box in the target frame's coordinates, or null for a click. */
  box: Box | null;
  /** Pen: the corners, in % of the box. */
  points?: Array<[number, number]>;
};

export type TransformCommit = {
  id: string;
  place?: Placement;
  width?: AxisSize;
  height?: AxisSize;
  /** Dropped onto a different frame. */
  reparent?: DropTarget;
};

export type TextEdit = { id: string; path: number[] | null; text: string };

export type CanvasHandle = {
  /** Scroll an element into view. False while it is not drawn yet. */
  reveal: (id: string) => boolean;
  /** Sizes of a frame and its children, for switching it to free layout without moving anything. */
  /** The page position in the middle of what can be seen. */
  viewCenter: () => Point;
  measureFrame: (frameId: string) => { frame: { w: number; h: number }; outer: { w: number; h: number }; children: Record<string, Box> } | null;
};

type Props = {
  project: Project;
  screen: Screen;
  zoom: number;
  selection: Selection;
  drag: MutableRefObject<DragPayload | null>;
  tool: Tool;
  /** Outline the "waku" tool draws. */
  outline: MaskKind;
  /** Drawing was tried on a page that lines its content up. */
  onCannotDraw: () => void;
  /** Start editing this text once it is on the canvas (e.g. right after the text tool created it). */
  editRequest: { id: string; path: number[] | null } | null;
  onEditRequestHandled: () => void;
  /** Show the distances around the selection. */
  showGaps: boolean;
  onSelect: (id: string | null, path?: number[] | null) => void;
  /** Shift + click. */
  onToggleSelect: (id: string) => void;
  /** Dragged a box around several things. */
  onSelectMany: (ids: string[], add: boolean) => void;
  /** A click on one of several selected things makes it the key object. */
  onKeyObject: (id: string) => void;
  onMoveMany: (move: { parentId: string; frame: { w: number; h: number }; boxes: Array<{ id: string; box: Box }> }) => void;
  onDrop: (target: DropTarget, payload: DragPayload) => void;
  onCreate: (request: CreateRequest) => void;
  onTransform: (commit: TransformCommit) => void;
  onEditText: (edit: TextEdit) => void;
  /** Fill in placements whose size was not known yet (not an undo step). */
  onSettle: (updates: Array<{ id: string; place: Placement }>) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onZoom: (delta: number) => void;
};

const EDITOR_CSS = `
html, body { overflow: hidden !important; }
body { -webkit-user-select: none; user-select: none; }
.lm-screen { min-height: var(--lm-canvas-height) !important; }
[data-lm-empty] { min-height: 72px; min-width: 72px; outline: 1px dashed rgba(82, 104, 255, .55); outline-offset: -1px;
  background-image: repeating-linear-gradient(45deg, rgba(82, 104, 255, .07) 0 6px, transparent 6px 12px); }
.lm-screen[data-lm-empty] { background-image: none; }
.lm-screen[data-lm-empty]::after { content: "左の道具で、ここに枠を描いてください"; position: absolute; top: calc(var(--lm-canvas-height) * .42); left: 0; right: 0; color: #7b837d; font: 500 calc(14px / var(--lm-zoom, 1))/1.6 system-ui, sans-serif; text-align: center; }
[data-lm-slot][data-lm-empty] { min-width: 0; min-height: 0; display: grid; place-items: center; overflow: hidden; }
[data-lm-slot][data-lm-empty]:not([data-lm-plain]) { background-image: none; outline: none; }
[data-lm-slot][data-lm-empty][data-lm-plain]::after { content: "空の枠"; color: #3f51d8; font: 600 calc(12px / var(--lm-zoom, 1))/1.4 system-ui, sans-serif; text-align: center; }
[data-lm-layout="free"]:not([data-lm-slot]), [data-lm-slot][data-lm-plain]:not(:has(> [data-lm-kind="module"], > img)) { outline: calc(1px / var(--lm-zoom, 1)) dashed rgba(82, 104, 255, .45); outline-offset: -1px; }
[data-lm-node] a, [data-lm-node] button, [data-lm-node] summary, [data-lm-node] label { cursor: default; }
[data-lm-node] input, [data-lm-node] textarea { pointer-events: none; }
[data-lm-free] { cursor: move; }
[data-lm-free] img, [data-lm-free] a { -webkit-user-drag: none; }
[data-lm-editing] { -webkit-user-select: text !important; user-select: text !important; cursor: text !important; outline: calc(1.5px / var(--lm-zoom, 1)) solid #ff7a59 !important; outline-offset: 2px; }
html[data-lm-tool] * { cursor: crosshair !important; }
html[data-lm-tool="text"] * { cursor: text !important; }
#__lm_overlay { position: absolute; top: 0; left: 0; width: 0; height: 0; pointer-events: none; z-index: 2147483647; }
#__lm_overlay div { position: absolute; box-sizing: border-box; }
#__lm_overlay svg { position: absolute; top: 0; left: 0; width: 1px; height: 1px; overflow: visible; }
#__lm_overlay svg path { fill: rgba(82, 104, 255, .14); stroke: #5268ff; stroke-width: calc(1.5px / var(--lm-zoom, 1)); stroke-linejoin: round; }
#__lm_overlay svg circle { fill: #fff; stroke: #5268ff; stroke-width: calc(1.5px / var(--lm-zoom, 1)); }
#__lm_overlay .hover { outline: calc(1px / var(--lm-zoom, 1)) solid #5268ff; }
#__lm_overlay .hover-frame { outline: calc(1px / var(--lm-zoom, 1)) dashed #5268ff; }
#__lm_overlay .element { outline: calc(1.5px / var(--lm-zoom, 1)) dashed #ff7a59; outline-offset: 1px; }
#__lm_overlay .into { outline: calc(2px / var(--lm-zoom, 1)) dashed #5268ff; background: rgba(82, 104, 255, .08); }
#__lm_overlay .line { background: #5268ff; box-shadow: 0 0 0 1px #fff; border-radius: 2px; }
#__lm_overlay .box { outline: calc(1.5px / var(--lm-zoom, 1)) solid #5268ff; transform-origin: 50% 50%; }
#__lm_overlay .box .h { width: calc(10px / var(--lm-zoom, 1)); height: calc(10px / var(--lm-zoom, 1)); margin: calc(-5px / var(--lm-zoom, 1)) 0 0 calc(-5px / var(--lm-zoom, 1));
  border: calc(1.5px / var(--lm-zoom, 1)) solid #5268ff; background: #fff; border-radius: 2px; pointer-events: auto; }
#__lm_overlay .box .h[data-handle="nw"], #__lm_overlay .box .h[data-handle="se"] { cursor: nwse-resize; }
#__lm_overlay .box .h[data-handle="ne"], #__lm_overlay .box .h[data-handle="sw"] { cursor: nesw-resize; }
#__lm_overlay .box .h[data-handle="n"], #__lm_overlay .box .h[data-handle="s"] { cursor: ns-resize; }
#__lm_overlay .box .h[data-handle="e"], #__lm_overlay .box .h[data-handle="w"] { cursor: ew-resize; }
#__lm_overlay .box .h.rot { border-radius: 50%; cursor: grab; top: calc(-26px / var(--lm-zoom, 1)); left: 50%; }
#__lm_overlay .box .stem { left: 50%; top: calc(-21px / var(--lm-zoom, 1)); width: 0; height: calc(21px / var(--lm-zoom, 1));
  border-left: calc(1.5px / var(--lm-zoom, 1)) solid #5268ff; }
#__lm_overlay .draw { outline: calc(1.5px / var(--lm-zoom, 1)) solid #5268ff; background: rgba(82, 104, 255, .12); transform-origin: 50% 50%; }
#__lm_overlay .guide-x { width: 0; border-left: calc(1px / var(--lm-zoom, 1)) solid #ff2fb3; }
#__lm_overlay .guide-y { height: 0; border-top: calc(1px / var(--lm-zoom, 1)) solid #ff2fb3; }
#__lm_overlay .label, #__lm_overlay .measure { padding: 0.15em 0.55em; background: #5268ff; color: #fff;
  font: 600 calc(11px / var(--lm-zoom, 1))/1.4 system-ui, sans-serif; white-space: nowrap; }
#__lm_overlay .label { transform: translateY(-100%); border-radius: 3px 3px 0 0; }
#__lm_overlay .label.below { transform: none; border-radius: 0 0 3px 3px; }
#__lm_overlay .extras { left: 0; top: 0; width: 0; height: 0; }
#__lm_overlay .member { outline: calc(1.5px / var(--lm-zoom, 1)) solid #5268ff; }
#__lm_overlay .member.key { outline-width: calc(3.5px / var(--lm-zoom, 1)); }
#__lm_overlay .gap { background: #e0218a; }
#__lm_overlay .gap-x { height: calc(1px / var(--lm-zoom, 1)) !important; }
#__lm_overlay .gap-y { width: calc(1px / var(--lm-zoom, 1)) !important; }
#__lm_overlay .gap::before, #__lm_overlay .gap::after { content: ""; position: absolute; background: #e0218a; }
#__lm_overlay .gap-x::before, #__lm_overlay .gap-x::after { top: calc(-3px / var(--lm-zoom, 1)); width: calc(1px / var(--lm-zoom, 1)); height: calc(7px / var(--lm-zoom, 1)); }
#__lm_overlay .gap-x::before { left: 0; } #__lm_overlay .gap-x::after { right: 0; }
#__lm_overlay .gap-y::before, #__lm_overlay .gap-y::after { left: calc(-3px / var(--lm-zoom, 1)); height: calc(1px / var(--lm-zoom, 1)); width: calc(7px / var(--lm-zoom, 1)); }
#__lm_overlay .gap-y::before { top: 0; } #__lm_overlay .gap-y::after { bottom: 0; }
#__lm_overlay .gap-label span { position: absolute; transform: translate(-50%, -50%); padding: 0 .4em; border-radius: 3px; background: #e0218a; color: #fff; font: 600 calc(10.5px / var(--lm-zoom, 1))/1.5 system-ui, sans-serif; white-space: nowrap; }
#__lm_overlay .measure { border-radius: 3px; background: #17201d; transform: translate(-50%, 0); }
#__lm_drag_image { position: fixed; top: -100px; left: -100px; padding: 4px 9px; border-radius: 4px; background: #5268ff; color: #fff;
  font: 600 12px system-ui, sans-serif; }
`;

const OVERLAY_HTML =
  '<svg><path></path><g></g></svg><div class="hover"></div><div class="element"></div><div class="into"></div><div class="line"></div><div class="draw"></div>' +
  '<div class="guide-x"></div><div class="guide-y"></div>' +
  '<div class="box"><div class="stem"></div>' +
  (["nw", "n", "ne", "e", "se", "s", "sw", "w"] as Handle[]).map((handle) => `<div class="h" data-handle="${handle}"></div>`).join("") +
  '<div class="h rot" data-handle="rot"></div></div><div class="label"></div><div class="extras"></div><div class="measure"></div>';

const HANDLE_POSITION: Record<Handle, [string, string]> = {
  nw: ["0", "0"],
  n: ["50%", "0"],
  ne: ["100%", "0"],
  e: ["100%", "50%"],
  se: ["100%", "100%"],
  s: ["50%", "100%"],
  sw: ["0", "100%"],
  w: ["0", "50%"],
};

type Rect = { left: number; top: number; width: number; height: number };

function rectOf(element: Element): Rect {
  const rect = element.getBoundingClientRect();
  const view = element.ownerDocument.defaultView;
  return { left: rect.left + (view?.scrollX ?? 0), top: rect.top + (view?.scrollY ?? 0), width: rect.width, height: rect.height };
}

function place(div: HTMLDivElement, rect: Rect | null) {
  if (!rect) {
    div.style.display = "none";
    return;
  }
  div.style.display = "block";
  div.style.left = `${rect.left}px`;
  div.style.top = `${rect.top}px`;
  div.style.width = `${rect.width}px`;
  div.style.height = `${rect.height}px`;
}

function nodeElement(doc: Document, id: string): HTMLElement | null {
  return doc.querySelector<HTMLElement>(`[data-lm-node="${CSS.escape(id)}"]`);
}

/** Around everything a drag moves, when the thing under the pointer is at `box`. */
function groupBounds(move: Extract<Interaction, { kind: "move" }>, box: Box) {
  const dx = box.x - move.start.x;
  const dy = box.y - move.start.y;
  return union([boundsOf(box), ...move.group.map(({ start }) => boundsOf({ ...start, x: start.x + dx, y: start.y + dy }))]);
}

/** A frame's padding box (where absolutely placed children are measured from), in document coordinates. */
function frameGeometry(element: HTMLElement): { x: number; y: number; w: number; h: number } {
  const rect = rectOf(element);
  return { x: rect.left + element.clientLeft, y: rect.top + element.clientTop, w: element.clientWidth, h: element.clientHeight };
}

/** The unrotated layout box of an element in its frame's coordinates. */
function layoutBox(element: HTMLElement, frame: { x: number; y: number }, rotation: number): Box {
  const rect = rectOf(element);
  const cx = rect.left + rect.width / 2 - frame.x;
  const cy = rect.top + rect.height / 2 - frame.y;
  const w = element.offsetWidth;
  const h = element.offsetHeight;
  return { x: cx - w / 2, y: cy - h / 2, w, h, rotation };
}

/** Where a drag starts. The browser draws on a fine grid, so the stored numbers are used when they agree with it. */
function startBox(element: HTMLElement, frame: { x: number; y: number }, node: LayoutNode | undefined): Box {
  const drawn = layoutBox(element, frame, rotationOf(node));
  const place = node?.place;
  const exact = !!place && (["x", "y", "w", "h"] as const).every((key) => Math.abs(drawn[key] - place[key]) < 1);
  return exact ? { x: place.x, y: place.y, w: place.w, h: place.h, rotation: drawn.rotation } : drawn;
}

function rotationOf(node: LayoutNode | undefined): number {
  return node?.place?.rotation ?? 0;
}

function parentFrameElement(element: HTMLElement): HTMLElement | null {
  return element.parentElement?.closest<HTMLElement>("[data-lm-node]") ?? null;
}

type Holder = { frame: FrameNode; element: HTMLElement; depth: number };

/** Free frames that can take what is drawn or moved: visible, not turned, and not part of `exclude`. */
function holders(doc: Document, root: FrameNode, exclude: string[] = []): Holder[] {
  const list: Holder[] = [];
  const visit = (frame: FrameNode, depth: number) => {
    if (exclude.includes(frame.id) || frame.hidden || frame.place?.rotation || frame.place?.flipX || frame.place?.flipY) return;
    if (isFree(frame)) {
      const element = nodeElement(doc, frame.id);
      if (element) list.push({ frame, element, depth });
    }
    for (const child of frame.children) if (child.kind === "frame") visit(child, depth + 1);
  };
  visit(root, 0);
  return list;
}

/** The innermost frame that holds the whole rectangle; of several on top of each other, the front one. */
function holderOf(list: Holder[], rect: Rect, root: FrameNode): Holder | null {
  let best: Holder | null = null;
  for (const item of list) {
    if (item.frame.id === root.id) {
      best ??= item;
      continue;
    }
    const outer = rectOf(item.element);
    const holds =
      rect.left >= outer.left - 1 && rect.top >= outer.top - 1 && rect.left + rect.width <= outer.left + outer.width + 1 && rect.top + rect.height <= outer.top + outer.height + 1;
    if (holds && (!best || item.depth >= best.depth)) best = item;
  }
  return best;
}

/** A turned (rotated or mirrored) waku is handled as one piece: this is the outermost one around a node. */
function turnedAround(root: FrameNode, id: string): string | null {
  for (const step of pathTo(root, id).slice(1, -1)) {
    const place = findNode(root, step)?.node.place;
    if (place && (place.rotation || place.flipX || place.flipY)) return step;
  }
  return null;
}

/** Where a drop at (x, y) would land, and the indicator to draw for it. */
function computeDrop(doc: Document, root: FrameNode, x: number, y: number, payload: DragPayload, zoom: number): { target: DropTarget; line: Rect | null; into: Rect | null } {
  const movingId = payload.kind === "move" ? payload.id : null;
  const movingElement = movingId ? nodeElement(doc, movingId) : null;
  const size = movingElement ? { w: movingElement.offsetWidth, h: movingElement.offsetHeight } : undefined;

  const freeTarget = (frame: FrameNode, frameElement: HTMLElement) => {
    const geometry = frameGeometry(frameElement);
    return {
      target: { parentId: frame.id, index: frame.children.length, point: { x: x - geometry.x, y: y - geometry.y }, frame: { w: geometry.w, h: geometry.h }, size },
      line: null,
      into: rectOf(frameElement),
    };
  };
  const appendToRoot = (): { target: DropTarget; line: Rect | null; into: Rect | null } => {
    const rootEl = nodeElement(doc, root.id);
    if (rootEl && isFree(root)) return freeTarget(root, rootEl);
    return { target: { parentId: root.id, index: root.children.length, size }, line: null, into: rootEl ? rectOf(rootEl) : null };
  };

  // A module dropped on a waku goes into it; dropped beside every waku it gets a new one.
  if (payload.kind === "module") {
    const over = (doc.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-lm-slot]");
    if (over) return { target: { parentId: over.dataset.lmNode!, index: 0, fill: true }, line: null, into: rectOf(over) };
  }
  if (payload.kind !== "move") {
    const holder = holderOf(holders(doc, root), { left: x, top: y, width: 0, height: 0 }, root);
    if (holder) return freeTarget(holder.frame, holder.element);
  }

  let element = (doc.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-lm-node]") ?? null;
  // Never drop a node into itself: climb out of the dragged subtree.
  while (element && movingId) {
    const id = element.dataset.lmNode!;
    if (id !== movingId && !isDescendant(root, movingId, id)) break;
    element = parentFrameElement(element);
  }
  if (!element) return appendToRoot();
  const location = findNode(root, element.dataset.lmNode!);
  if (!location) return appendToRoot();

  const edge = 8 / zoom;
  const rect = element.getBoundingClientRect();
  const besideInParent = (): { target: DropTarget; line: Rect | null; into: Rect | null } | null => {
    const parent = location.parent;
    if (!parent) return null;
    const parentEl = nodeElement(doc, parent.id);
    if (isFree(parent) && parentEl) return freeTarget(parent, parentEl);
    const row = isRowDirection(parent.layout.direction);
    const reverse = parent.layout.direction.endsWith("reverse");
    const before = row ? x < rect.left + rect.width / 2 : y < rect.top + rect.height / 2;
    const index = location.index + (before !== reverse ? 0 : 1);
    const r = rectOf(element!);
    // `before` is visual (left / top of the element), which is where the line goes.
    const line = row
      ? { left: (before ? r.left : r.left + r.width) - 2, top: r.top, width: 4, height: r.height }
      : { left: r.left, top: (before ? r.top : r.top + r.height) - 2, width: r.width, height: 4 };
    return { target: { parentId: parent.id, index, size }, line, into: parentEl ? rectOf(parentEl) : null };
  };

  if (location.node.kind !== "frame") return besideInParent() ?? appendToRoot();

  const frame = location.node;
  const nearEdge =
    location.parent &&
    !isFree(location.parent) &&
    (isRowDirection(location.parent.layout.direction) ? x < rect.left + edge || x > rect.right - edge : y < rect.top + edge || y > rect.bottom - edge);
  if (nearEdge) {
    const beside = besideInParent();
    if (beside) return beside;
  }
  if (isFree(frame)) return freeTarget(frame, element);

  // Inside a flex frame: find the gap between children closest to the pointer.
  const row = isRowDirection(frame.layout.direction);
  const reverse = frame.layout.direction.endsWith("reverse");
  let index = frame.children.length;
  let lineRect: Rect | null = null;
  let lastVisible: HTMLElement | null = null;
  for (let i = 0; i < frame.children.length; i += 1) {
    const child = nodeElement(doc, frame.children[i].id);
    if (!child || frame.children[i].id === movingId) continue;
    const childRect = child.getBoundingClientRect();
    lastVisible = child;
    let before: boolean;
    if (row) {
      if (y < childRect.top) before = true;
      else if (y > childRect.bottom) before = false;
      else before = reverse ? x > childRect.left + childRect.width / 2 : x < childRect.left + childRect.width / 2;
    } else {
      before = reverse ? y > childRect.top + childRect.height / 2 : y < childRect.top + childRect.height / 2;
    }
    if (before) {
      index = i;
      const r = rectOf(child);
      lineRect = row
        ? { left: (reverse ? r.left + r.width : r.left) - 2, top: r.top, width: 4, height: r.height }
        : { left: r.left, top: (reverse ? r.top + r.height : r.top) - 2, width: r.width, height: 4 };
      break;
    }
  }
  if (!lineRect && lastVisible) {
    const r = rectOf(lastVisible);
    lineRect = row
      ? { left: (reverse ? r.left : r.left + r.width) - 2, top: r.top, width: 4, height: r.height }
      : { left: r.left, top: (reverse ? r.top : r.top + r.height) - 2, width: r.width, height: 4 };
  }
  return { target: { parentId: frame.id, index, size }, line: lineRect, into: rectOf(element) };
}

type Interaction =
  | {
      kind: "move";
      id: string;
      element: HTMLElement;
      frame: { x: number; y: number; w: number; h: number };
      start: Box;
      pointer: Point;
      targets: SnapTargets;
      moved: boolean;
      last: Box;
      /** Selected things that move along. */
      group: Array<{ id: string; element: HTMLElement; start: Box }>;
    }
  | { kind: "marquee"; start: Point; current: Point; add: boolean }
  | {
      kind: "resize";
      id: string;
      element: HTMLElement;
      frame: { x: number; y: number; w: number; h: number };
      start: Box;
      pointer: Point;
      handle: Handle;
      targets: SnapTargets;
      last: Box;
      changedHeight: boolean;
    }
  | { kind: "rotate"; id: string; element: HTMLElement; frame: { x: number; y: number; w: number; h: number }; start: Box; pointer: Point; last: Box }
  | { kind: "flex-resize"; id: string; element: HTMLElement; handle: Handle; pointer: Point; startW: number; startH: number; w: number; h: number }
  | { kind: "draw"; tool: Exclude<Tool, "select" | "pen">; frame: { x: number; y: number; w: number; h: number }; start: Point; current: Point; shift: boolean; alt: boolean; targets: SnapTargets | null };

type Editing = { id: string; path: number[] | null; element: HTMLElement; original: string };

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas(props, ref) {
  const { project, screen, zoom, selection, drag, tool, editRequest } = props;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(screen.canvasHeight);
  const [ready, setReady] = useState(0);
  const hoverRef = useRef<string | null>(null);
  const interactionRef = useRef<Interaction | null>(null);
  const editingRef = useRef<Editing | null>(null);
  const suppressClickRef = useRef(false);
  /** What was selected when the button went down. */
  const pressedRef = useRef<string | null>(null);
  const penRef = useRef<Point[]>([]);
  /** Alt is held: measure to what is under the pointer. */
  const altRef = useRef(false);
  const latest = useRef(props);
  latest.current = props;

  const rendered = useMemo(() => {
    const tree = buildHtflTree(project, { screenIds: [screen.id], annotate: true, singlePage: true, resolveAsset: assetResolver(project) });
    const code = renderWeb(project, tree, { scripts: false, inline: true });
    return { body: code.body, css: code.css };
  }, [project, screen.id]);

  const locate = (id: string) => findNode(latest.current.screen.root, id);
  const isFreeChild = (id: string): boolean => {
    const parent = locate(id)?.parent;
    return !!parent && isFree(parent);
  };

  // ---------- overlays ----------

  /** Outlines of everything that is selected together, and the distances. */
  const drawExtras = (doc: Document, overlay: HTMLElement, selectedId: string | null, turned: boolean) => {
    const target = overlay.querySelector<HTMLDivElement>(".extras")!;
    const { selection: current, showGaps, zoom: z } = latest.current;
    const interaction = interactionRef.current;
    const parts: string[] = [];
    const box = (kind: string, left: number, top: number, width: number, height: number, text = "") =>
      parts.push(`<div class="${kind}" style="left:${left}px;top:${top}px;width:${Math.max(0, width)}px;height:${Math.max(0, height)}px">${text}</div>`);
    const element = selectedId ? nodeElement(doc, selectedId) : null;
    const others = selectedId ? (current.others ?? []).map((id) => nodeElement(doc, id)).filter((item): item is HTMLElement => !!item) : [];
    if (element && !editingRef.current) {
      const toBounds = (rect: Rect): Bounds => ({ left: rect.left, top: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height });
      const selected = [element, ...others];
      const rects = selected.map((item) => toBounds(rectOf(item)));
      if (others.length) rects.forEach((rect, index) => box(index === 0 && current.key ? "member key" : "member", rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top));

      const gaps: Gap[] = [];
      const parentEl = parentFrameElement(element);
      const still = !interaction || interaction.kind === "move" || interaction.kind === "resize";
      const free = element.hasAttribute("data-lm-free") && parentEl && !turned;
      const hovered = altRef.current && !interaction && hoverRef.current && !selected.some((item) => item.dataset.lmNode === hoverRef.current) ? nodeElement(doc, hoverRef.current) : null;
      const all = union(rects);
      if (hovered) gaps.push(...gapsBetween(all, toBounds(rectOf(hovered))));
      else if (still && free && (showGaps || altRef.current)) {
        const frame = frameGeometry(parentEl);
        const neighbours = childBounds(parentEl, { x: 0, y: 0 }, selected);
        gaps.push(...gapsAround(all, neighbours, { left: frame.x, top: frame.y, right: frame.x + frame.w, bottom: frame.y + frame.h }));
        // Between the selected things: every space once.
        if (others.length) rects.forEach((rect, index) => gaps.push(...gapsAround(rect, rects.filter((_, i) => i !== index), null).filter((gap) => (gap.axis === "x" ? gap.from >= rect.right - 0.5 : gap.from >= rect.bottom - 0.5))));
      }
      for (const gap of gaps) {
        const length = gap.to - gap.from;
        const text = String(Math.round(length * 10) / 10);
        const middle = (gap.from + gap.to) / 2;
        if (gap.axis === "x") {
          box("gap gap-x", gap.from, gap.across, length, 0);
          box("gap-label", middle, gap.across, 0, 0, `<span>${text}</span>`);
        } else {
          box("gap gap-y", gap.across, gap.from, 0, length);
          box("gap-label", gap.across, middle, 0, 0, `<span>${text}</span>`);
        }
      }
    }
    target.style.display = "block";
    target.style.setProperty("--px", `${1 / z}px`);
    const html = parts.join("");
    if (target.innerHTML !== html) target.innerHTML = html;
  };

  const overlays = useCallback(() => {
    const doc = iframeRef.current?.contentDocument;
    const overlay = doc?.getElementById("__lm_overlay");
    if (!doc || !overlay) return;
    const get = (name: string) => overlay.querySelector<HTMLDivElement>(`.${name}`)!;
    const { selection: current, screen: activeScreen, zoom: z } = latest.current;
    const interaction = interactionRef.current;
    const box = get("box");
    const label = get("label");
    const owner = ownerId(activeScreen.root, current.id);
    const selectedId = owner && owner !== activeScreen.root.id ? owner : null;
    const selected = selectedId ? nodeElement(doc, selectedId) : null;
    const location = selectedId ? findNode(activeScreen.root, selectedId) : null;
    const editing = editingRef.current;

    // Inside a turned waku the handles would not follow the pointer: only show where it is.
    const turned = selectedId ? turnedAround(activeScreen.root, selectedId) !== null : false;
    if (selected && location && !(editing && editing.id === selectedId && !editing.path) && interaction?.kind !== "draw") {
      const free = !!location.parent && isFree(location.parent);
      let geometry: { left: number; top: number; w: number; h: number; rotation: number };
      if (free && !turned) {
        const frameEl = parentFrameElement(selected);
        const frame = frameEl ? frameGeometry(frameEl) : { x: 0, y: 0, w: 0, h: 0 };
        const live = interaction && "last" in interaction && interaction.id === selectedId ? interaction.last : null;
        const b = live ?? layoutBox(selected, frame, rotationOf(location.node));
        geometry = { left: frame.x + b.x, top: frame.y + b.y, w: b.w, h: b.h, rotation: b.rotation };
      } else {
        const r = rectOf(selected);
        geometry = { left: r.left, top: r.top, w: r.width, h: r.height, rotation: 0 };
      }
      box.style.display = "block";
      box.style.left = `${geometry.left}px`;
      box.style.top = `${geometry.top}px`;
      box.style.width = `${geometry.w}px`;
      box.style.height = `${geometry.h}px`;
      box.style.transform = geometry.rotation ? `rotate(${geometry.rotation}deg)` : "none";
      const node = location.node;
      const handles: Array<Handle | "rot"> = turned || current.others?.length
        ? []
        : free
          ? node.kind === "shape" && node.shape === "line"
            ? ["e", "w", "rot"]
            : ["nw", "n", "ne", "e", "se", "s", "sw", "w", "rot"]
          : node.kind === "shape" && node.shape === "line"
            ? ["e"]
            : ["e", "s", "se"];
      box.querySelectorAll<HTMLDivElement>(".h").forEach((handle) => {
        const name = handle.dataset.handle as Handle | "rot";
        handle.style.display = handles.includes(name) && !interaction ? "block" : "none";
        if (name !== "rot") {
          const [left, top] = HANDLE_POSITION[name];
          handle.style.left = left;
          handle.style.top = top;
        }
      });
      get("stem").style.display = handles.includes("rot") && !interaction ? "block" : "none";
      const aabb = rectOf(selected);
      label.textContent = node.name;
      label.classList.toggle("below", aabb.top < 22 / z);
      label.style.display = interaction ? "none" : "block";
      label.style.left = `${aabb.left}px`;
      label.style.top = `${aabb.top}px`;
    } else {
      box.style.display = "none";
      label.style.display = "none";
    }

    const inner = current.id && current.path?.length ? doc.querySelector(`[data-lm-el="${CSS.escape(`${current.id}:${current.path.join(".")}`)}"]`) : null;
    place(get("element"), inner && !interaction ? rectOf(inner) : null);
    drawExtras(doc, overlay, selectedId, turned);
    const hoverId = hoverRef.current;
    const hovered = hoverId && hoverId !== owner && !interaction ? nodeElement(doc, hoverId) : null;
    const hoverBox = get("hover");
    hoverBox.className = hovered?.dataset.lmKind === "frame" ? "hover hover-frame" : "hover";
    place(hoverBox, hovered ? rectOf(hovered) : null);
  }, []);

  const showGuides = (frame: { x: number; y: number; w: number; h: number } | null, guideX: number | null, guideY: number | null) => {
    const overlay = iframeRef.current?.contentDocument?.getElementById("__lm_overlay");
    if (!overlay) return;
    const gx = overlay.querySelector<HTMLDivElement>(".guide-x")!;
    const gy = overlay.querySelector<HTMLDivElement>(".guide-y")!;
    if (frame && guideX !== null) place(gx, { left: frame.x + guideX, top: frame.y, width: 0, height: frame.h });
    else gx.style.display = "none";
    if (frame && guideY !== null) place(gy, { left: frame.x, top: frame.y + guideY, width: frame.w, height: 0 });
    else gy.style.display = "none";
  };

  const showMeasure = (text: string | null, at?: Point) => {
    const measure = iframeRef.current?.contentDocument?.getElementById("__lm_overlay")?.querySelector<HTMLDivElement>(".measure");
    if (!measure) return;
    if (!text || !at) {
      measure.style.display = "none";
      return;
    }
    measure.textContent = text;
    measure.style.display = "block";
    measure.style.left = `${at.x}px`;
    measure.style.top = `${at.y}px`;
  };

  const measureHeight = useCallback(() => {
    const doc = iframeRef.current?.contentDocument;
    const root = doc?.querySelector(".lm-screen");
    if (!root) return;
    const next = Math.max(latest.current.screen.canvasHeight, Math.ceil(root.getBoundingClientRect().height));
    setHeight((current) => (current === next ? current : next));
    overlays();
  }, [overlays]);

  // ---------- live transform ----------

  const applyBox = (element: HTMLElement, box: Box, node: LayoutNode | undefined) => {
    const flipX = node?.place?.flipX;
    const flipY = node?.place?.flipY;
    element.style.position = "absolute";
    element.style.left = `${box.x}px`;
    element.style.top = `${box.y}px`;
    element.style.right = "auto";
    element.style.bottom = "auto";
    element.style.width = `${box.w}px`;
    element.style.height = `${box.h}px`;
    element.style.maxWidth = "none";
    element.style.aspectRatio = "auto";
    const transforms = [];
    if (box.rotation) transforms.push(`rotate(${box.rotation}deg)`);
    if (flipX || flipY) transforms.push(`scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`);
    element.style.transform = transforms.join(" ") || "none";
  };

  const siblingBounds = (element: HTMLElement, frame: { x: number; y: number }) => (element.parentElement ? childBounds(element.parentElement, frame, [element]) : []);

  const childBounds = (parent: HTMLElement, frame: { x: number; y: number }, exclude: HTMLElement[]) => {
    return Array.from(parent.children)
      .filter((child): child is HTMLElement => !exclude.includes(child as HTMLElement) && child instanceof (parent.ownerDocument.defaultView as typeof window).HTMLElement && child.hasAttribute("data-lm-node"))
      .map((child) => {
        const r = rectOf(child);
        return { left: r.left - frame.x, top: r.top - frame.y, right: r.left + r.width - frame.x, bottom: r.top + r.height - frame.y };
      });
  };

  // ---------- text editing ----------

  const finishEditing = useCallback((commit: boolean) => {
    const editing = editingRef.current;
    if (!editing) return;
    editingRef.current = null;
    const text = editing.element.innerText.replace(/\r/g, "").replace(/\n$/, "");
    editing.element.removeAttribute("contenteditable");
    editing.element.removeAttribute("data-lm-editing");
    editing.element.ownerDocument.getSelection()?.removeAllRanges();
    if (commit && text !== editing.original) latest.current.onEditText({ id: editing.id, path: editing.path, text });
    overlays();
  }, [overlays]);

  const startEditing = useCallback(
    (id: string, path: number[] | null) => {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) return;
      finishEditing(true);
      const nodeEl = nodeElement(doc, id);
      const element = path
        ? doc.querySelector<HTMLElement>(`[data-lm-el="${CSS.escape(`${id}:${path.join(".")}`)}"]`)
        : nodeEl?.matches("[data-lm-text]")
          ? nodeEl
          : nodeEl?.querySelector<HTMLElement>("[data-lm-text]") ?? null;
      if (!element) return;
      try {
        element.contentEditable = "plaintext-only";
      } catch {
        element.contentEditable = "true";
      }
      if (element.contentEditable !== "plaintext-only") element.contentEditable = "true";
      element.setAttribute("data-lm-editing", "");
      const original = element.innerText.replace(/\r/g, "").replace(/\n$/, "");
      editingRef.current = { id, path, element, original };
      element.focus();
      const range = doc.createRange();
      range.selectNodeContents(element);
      const selectionApi = doc.getSelection();
      selectionApi?.removeAllRanges();
      selectionApi?.addRange(range);
      element.addEventListener("blur", () => finishEditing(true), { once: true });
      element.addEventListener("keydown", (event) => {
        if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
          event.preventDefault();
          // Escape ends the typing only; it must not also move the selection to the parent.
          event.stopPropagation();
          element.blur();
        }
      });
      overlays();
    },
    [finishEditing, overlays],
  );

  /** Text inside a module can be edited in place when it is a plain text leaf. */
  const editableModuleText = (id: string, path: number[]): boolean => {
    const node = locate(id)?.node;
    if (!node || node.kind !== "module") return false;
    const target = snapshotAt(node.snapshot, path);
    return !!target && target.children.length === 0 && typeof target.config.content === "string";
  };

  // ---------- document setup ----------

  const setup = useCallback(() => {
    const iframe = iframeRef.current;
    const doc = iframe?.contentDocument;
    if (!iframe || !doc || doc.getElementById("__lm_page")) return;
    doc.open();
    doc.write('<!DOCTYPE html><html><head><meta charset="utf-8"><style id="__lm_page"></style><style id="__lm_editor"></style></head><body></body></html>');
    doc.close();
    doc.getElementById("__lm_editor")!.textContent = EDITOR_CSS;
    const overlay = doc.createElement("div");
    overlay.id = "__lm_overlay";
    overlay.innerHTML = OVERLAY_HTML;
    doc.documentElement.appendChild(overlay);
    overlay.querySelectorAll<HTMLDivElement>(":scope > div").forEach((div) => (div.style.display = "none"));

    const indicator = (into: Rect | null, line: Rect | null) => {
      place(overlay.querySelector<HTMLDivElement>(".into")!, into);
      place(overlay.querySelector<HTMLDivElement>(".line")!, line);
    };
    const pointerIn = (event: PointerEvent | MouseEvent, frame: { x: number; y: number }): Point => ({ x: event.clientX - frame.x, y: event.clientY - frame.y });

    /** A box as a rectangle on the page; with a move, everything that moves along included. */
    const docRect = (frame: { x: number; y: number }, box: Box, move?: Extract<Interaction, { kind: "move" }>): Rect => {
      const bounds = move ? groupBounds(move, box) : boundsOf(box);
      return { left: frame.x + bounds.left, top: frame.y + bounds.top, width: bounds.right - bounds.left, height: bounds.bottom - bounds.top };
    };

    /** The node a press on `id` is about: content counts as its waku, parts of a turned waku as the whole. */
    const handledId = (id: string): string => {
      const { root } = latest.current.screen;
      const owner = ownerId(root, id) ?? id;
      return turnedAround(root, owner) ?? owner;
    };

    /** Hand a drawn thing over, measured from the innermost frame that holds all of it. */
    const create = (tool: CreateRequest["tool"], rect: Rect, box: Box | null, points?: CreateRequest["points"]) => {
      const { root } = latest.current.screen;
      const into = holderOf(holders(doc, root), rect, root) ?? holderOf(holders(doc, root), { left: rect.left, top: rect.top, width: 0, height: 0 }, root);
      if (!into) return latest.current.onCannotDraw();
      const geometry = frameGeometry(into.element);
      latest.current.onCreate({
        tool,
        target: { parentId: into.frame.id, index: into.frame.children.length, point: { x: rect.left - geometry.x, y: rect.top - geometry.y }, frame: { w: geometry.w, h: geometry.h } },
        box: box ? { ...box, x: box.x - geometry.x, y: box.y - geometry.y } : null,
        points,
      });
    };

    // ---------- pen: corners by clicking, or any outline by dragging ----------

    let penFree = 0;
    const penDraw = (next: Point | null) => {
      const svg = overlay.querySelector("svg")!;
      const points = penRef.current;
      const z = latest.current.zoom;
      const line = next && points.length ? [...points, next] : points;
      svg.querySelector("path")!.setAttribute("d", line.map((point, index) => `${index ? "L" : "M"}${point.x} ${point.y}`).join(" "));
      svg.querySelector("g")!.innerHTML = penFree ? "" : points.map((point, index) => `<circle cx="${point.x}" cy="${point.y}" r="${(index ? 3 : 5) / z}"></circle>`).join("");
    };
    const penFinish = () => {
      const z = latest.current.zoom;
      const points = simplifyOutline(penRef.current, (penFree ? 1.5 : 0.5) / z);
      penRef.current = [];
      penFree = 0;
      penDraw(null);
      if (points.length < 3) return;
      const left = Math.min(...points.map((point) => point.x));
      const top = Math.min(...points.map((point) => point.y));
      const width = Math.max(...points.map((point) => point.x)) - left;
      const height = Math.max(...points.map((point) => point.y)) - top;
      if (width < 8 || height < 8) return;
      const share = (value: number) => Math.round(value * 100) / 100;
      create("pen", { left, top, width, height }, { x: left, y: top, w: width, h: height, rotation: 0 }, points.map((point) => [share(((point.x - left) / width) * 100), share(((point.y - top) / height) * 100)]));
    };
    const penDown = (point: Point) => {
      const { root } = latest.current.screen;
      if (!holderOf(holders(doc, root), { left: point.x, top: point.y, width: 0, height: 0 }, root)) return latest.current.onCannotDraw();
      const points = penRef.current;
      suppressClickRef.current = true;
      penFree = 0;
      if (points.length >= 3 && Math.hypot(points[0].x - point.x, points[0].y - point.y) < 10 / latest.current.zoom) return penFinish();
      penRef.current = [...points, point];
      penDraw(null);
    };
    const penMove = (point: Point, pressed: boolean) => {
      const last = penRef.current[penRef.current.length - 1];
      if (pressed && last && Math.hypot(last.x - point.x, last.y - point.y) > 5 / latest.current.zoom) {
        penFree += 1;
        penRef.current = [...penRef.current, point];
        penDraw(null);
      } else if (!pressed) penDraw(point);
    };
    const penUp = () => {
      if (latest.current.tool !== "pen") return;
      if (penFree >= 6) penFinish();
      else penFree = 0;
    };

    doc.addEventListener("submit", (event) => event.preventDefault(), true);

    doc.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0) return;
        const target = event.target as HTMLElement;
        const editing = editingRef.current;
        if (editing && editing.element.contains(target)) return;
        // Keyboard shortcuts must reach the canvas, not a field left focused in a panel.
        (window.document.activeElement as HTMLElement | null)?.blur?.();
        iframe.contentWindow?.focus();
        if (editing) finishEditing(true);
        const { tool: activeTool, screen: activeScreen, zoom: z } = latest.current;
        const root = activeScreen.root;

        suppressClickRef.current = false;
        if (activeTool === "pen") {
          event.preventDefault();
          penDown({ x: event.clientX, y: event.clientY });
          (target as Element).setPointerCapture?.(event.pointerId);
          return;
        }
        if (activeTool !== "select") {
          event.preventDefault();
          const under = holderOf(holders(doc, root), { left: event.clientX, top: event.clientY, width: 0, height: 0 }, root);
          if (!under) return latest.current.onCannotDraw();
          const frame = frameGeometry(under.element);
          // Drawn boxes line up with the frame and with what is already there; text and lines go where the pointer is.
          const targets = activeTool !== "text" && activeTool !== "line" ? snapTargets(frame, childBounds(under.element, frame, [])) : null;
          const start = snapPoint(pointerIn(event, frame), event.ctrlKey || event.metaKey ? null : targets, 6 / z).point;
          interactionRef.current = { kind: "draw", tool: activeTool, frame, start, current: start, shift: event.shiftKey, alt: event.altKey, targets };
          (target as Element).setPointerCapture?.(event.pointerId);
          overlays();
          return;
        }

        const handleEl = target.closest<HTMLElement>("[data-handle]");
        const selectedId = ownerId(root, latest.current.selection.id);
        const together = selectedId ? [selectedId, ...(latest.current.selection.others ?? [])] : [];
        pressedRef.current = selectedId;
        if (handleEl && selectedId) {
          event.preventDefault();
          event.stopPropagation();
          const element = nodeElement(doc, selectedId);
          const location = locate(selectedId);
          if (!element || !location) return;
          const handle = handleEl.dataset.handle as Handle | "rot";
          handleEl.setPointerCapture?.(event.pointerId);
          if (location.parent && isFree(location.parent)) {
            const frameEl = parentFrameElement(element);
            if (!frameEl) return;
            const frame = frameGeometry(frameEl);
            const start = startBox(element, frame, location.node);
            const pointer = pointerIn(event, frame);
            element.style.pointerEvents = "none";
            if (handle === "rot") interactionRef.current = { kind: "rotate", id: selectedId, element, frame, start, pointer, last: start };
            else
              interactionRef.current = {
                kind: "resize",
                id: selectedId,
                element,
                frame,
                start,
                pointer,
                handle,
                targets: snapTargets(frame, siblingBounds(element, frame)),
                last: start,
                changedHeight: HANDLE_DIRECTIONS[handle][1] !== 0,
              };
          } else if (handle !== "rot") {
            interactionRef.current = {
              kind: "flex-resize",
              id: selectedId,
              element,
              handle,
              pointer: { x: event.clientX, y: event.clientY },
              startW: element.offsetWidth,
              startH: element.offsetHeight,
              w: element.offsetWidth,
              h: element.offsetHeight,
            };
          }
          overlays();
          return;
        }

        // Select tool on an element: free children are moved with the pointer.
        const nodeEl = target.closest<HTMLElement>("[data-lm-node]");
        if (!nodeEl) return;
        const pressed = handledId(nodeEl.dataset.lmNode!);
        if (event.shiftKey) {
          event.preventDefault();
          suppressClickRef.current = true;
          if (pressed !== root.id) return latest.current.onToggleSelect(pressed);
        }
        if (pressed === root.id && isFree(root)) {
          // Empty page: drag a box around things to select them.
          event.preventDefault();
          const point = { x: event.clientX, y: event.clientY };
          interactionRef.current = { kind: "marquee", start: point, current: point, add: event.shiftKey };
          target.setPointerCapture?.(event.pointerId);
          return;
        }
        let moveId: string | null = null;
        const member = together.length > 1 ? together.find((id) => nodeElement(doc, id)?.contains(target)) : undefined;
        if (member) moveId = member;
        else if (selectedId && !turnedAround(root, selectedId) && selectedId !== root.id && isFreeChild(selectedId) && nodeElement(doc, selectedId)?.contains(target)) moveId = selectedId;
        if (!moveId && isFreeChild(pressed)) moveId = pressed;
        if (!moveId) return;
        event.preventDefault();
        const element = nodeElement(doc, moveId)!;
        const frameEl = parentFrameElement(element);
        const location = locate(moveId);
        if (!frameEl || !location) return;
        const frame = frameGeometry(frameEl);
        const start = startBox(element, frame, location.node);
        const group = member
          ? together.filter((id) => id !== member).flatMap((id) => {
              const item = nodeElement(doc, id);
              return item && item.parentElement === element.parentElement ? [{ id, element: item, start: startBox(item, frame, locate(id)?.node) }] : [];
            })
          : [];
        if (!member && moveId !== selectedId) latest.current.onSelect(moveId, null);
        interactionRef.current = {
          kind: "move",
          id: moveId,
          element,
          frame,
          start,
          pointer: pointerIn(event, frame),
          targets: snapTargets(frame, childBounds(frameEl, frame, [element, ...group.map((item) => item.element)])),
          moved: false,
          last: start,
          group,
        };
        element.setPointerCapture?.(event.pointerId);
      },
      true,
    );

    doc.addEventListener("pointermove", (event) => {
      const interaction = interactionRef.current;
      const { zoom: z, tool: activeTool } = latest.current;
      if (!interaction) {
        // Hover: the element under the pointer, or (with a drawing tool) the frame that will receive the shape.
        if (activeTool === "pen") return penMove({ x: event.clientX, y: event.clientY }, (event.buttons & 1) === 1);
        if (activeTool !== "select") return;
        const node = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-lm-node]");
        const id = node ? handledId(node.dataset.lmNode!) : null;
        if (id !== hoverRef.current || altRef.current !== event.altKey) {
          altRef.current = event.altKey;
          hoverRef.current = id;
          overlays();
        }
        return;
      }
      altRef.current = event.altKey;
      if (interaction.kind === "marquee") {
        interaction.current = { x: event.clientX, y: event.clientY };
        const drawn = dragRect(interaction.start, interaction.current);
        const draw = overlay.querySelector<HTMLDivElement>(".draw")!;
        place(draw, { left: drawn.x, top: drawn.y, width: drawn.w, height: drawn.h });
        draw.style.borderRadius = "0";
        draw.style.clipPath = draw.style.transform = "none";
        return;
      }
      const snapOff = event.ctrlKey || event.metaKey;
      const threshold = 6 / z;
      if (interaction.kind === "draw") {
        const snapped = snapPoint(pointerIn(event, interaction.frame), snapOff || event.shiftKey || event.altKey ? null : interaction.targets, threshold);
        interaction.current = snapped.point;
        showGuides(interaction.frame, snapped.guideX, snapped.guideY);
        interaction.shift = event.shiftKey;
        interaction.alt = event.altKey;
        const { start, current, frame } = interaction;
        const drawn = interaction.tool === "line" ? lineBox(start, current, 2, event.shiftKey) : dragRect(start, current, event.shiftKey, event.altKey);
        const draw = overlay.querySelector<HTMLDivElement>(".draw")!;
        place(draw, { left: frame.x + drawn.x, top: frame.y + drawn.y, width: drawn.w, height: Math.max(drawn.h, 1 / z) });
        const outline = interaction.tool === "waku" ? outlineDeclarations({ shape: latest.current.outline, radius: 24 }).join("") : "";
        draw.style.borderRadius = /border-radius:([^;]+)/.exec(outline)?.[1] ?? "0";
        draw.style.clipPath = /clip-path:([^;]+)/.exec(outline)?.[1] ?? "none";
        draw.style.transform = drawn.rotation ? `rotate(${drawn.rotation}deg)` : "none";
        showMeasure(interaction.tool === "line" ? `${Math.round(drawn.w)}px  ${Math.round(drawn.rotation)}°` : `${Math.round(drawn.w)} × ${Math.round(drawn.h)}`, {
          x: frame.x + drawn.x + drawn.w / 2,
          y: frame.y + drawn.y + drawn.h + 8 / z,
        });
        return;
      }
      if (interaction.kind === "flex-resize") {
        const [hx, hy] = HANDLE_DIRECTIONS[interaction.handle];
        interaction.w = Math.max(1, Math.round(interaction.startW + hx * (event.clientX - interaction.pointer.x)));
        interaction.h = Math.max(1, Math.round(interaction.startH + hy * (event.clientY - interaction.pointer.y)));
        if (hx) {
          interaction.element.style.width = `${interaction.w}px`;
          interaction.element.style.flex = "0 0 auto";
          interaction.element.style.maxWidth = "none";
        }
        if (hy) {
          interaction.element.style.height = `${interaction.h}px`;
          interaction.element.style.alignSelf = "auto";
        }
        const r = rectOf(interaction.element);
        showMeasure(`${hx ? interaction.w : "–"} × ${hy ? interaction.h : "–"}`, { x: r.left + r.width / 2, y: r.top + r.height + 8 / z });
        overlays();
        return;
      }
      const node = locate(interaction.id)?.node;
      const pointer = pointerIn(event, interaction.frame);
      const dx = pointer.x - interaction.pointer.x;
      const dy = pointer.y - interaction.pointer.y;
      let next: Box;
      let guideX: number | null = null;
      let guideY: number | null = null;
      if (interaction.kind === "move") {
        if (!interaction.moved && Math.hypot(dx, dy) < 3 / z) return;
        if (!interaction.moved) {
          interaction.moved = true;
          interaction.element.style.pointerEvents = "none";
          interaction.group.forEach((item) => (item.element.style.pointerEvents = "none"));
        }
        let mx = dx;
        let my = dy;
        if (event.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) my = 0;
          else mx = 0;
        }
        next = { ...interaction.start, x: interaction.start.x + mx, y: interaction.start.y + my };
        if (!snapOff) {
          const snap = snapBounds(groupBounds(interaction, next), interaction.targets, threshold);
          next = { ...next, x: next.x + snap.dx, y: next.y + snap.dy };
          guideX = snap.guideX;
          guideY = snap.guideY;
        }
        // Whole pixels, except along an axis that did not move or lines up with something.
        if (mx && guideX === null) next.x = Math.round(next.x);
        if (my && guideY === null) next.y = Math.round(next.y);
        const into = holderOf(holders(doc, latest.current.screen.root, [interaction.id, ...interaction.group.map((item) => item.id)]), docRect(interaction.frame, next, interaction), latest.current.screen.root);
        const parentId = locate(interaction.id)?.parent?.id;
        indicator(into && into.frame.id !== parentId ? rectOf(into.element) : null, null);
        showMeasure(`X ${Math.round(next.x)}  Y ${Math.round(next.y)}`, { x: interaction.frame.x + next.x + next.w / 2, y: interaction.frame.y + next.y + next.h + 8 / z });
      } else if (interaction.kind === "resize") {
        // Images keep their proportions on corner handles unless Shift is held; everything else only with Shift.
        const isImage = node?.kind === "shape" && node.shape === "image";
        const content = isWaku(node) ? contentOf(node) : null;
        const corner = interaction.handle.length === 2;
        const scalesContent = content?.kind === "module" && !!content.box?.scaleWithSize;
        const keepRatio = (isImage || scalesContent) && corner ? !event.shiftKey : event.shiftKey;
        next = resizeBox(interaction.start, interaction.handle, dx, dy, { keepRatio, fromCenter: event.altKey });
        if (!snapOff && interaction.start.rotation === 0 && !event.altKey && !keepRatio) {
          const [hx, hy] = HANDLE_DIRECTIONS[interaction.handle];
          const b = boundsOf(next);
          const edgeX = hx > 0 ? b.right : hx < 0 ? b.left : null;
          const edgeY = hy > 0 ? b.bottom : hy < 0 ? b.top : null;
          const snapX = edgeX === null ? null : snapBounds({ left: edgeX, right: edgeX, top: 0, bottom: 0 }, { x: interaction.targets.x, y: [] }, threshold);
          const snapY = edgeY === null ? null : snapBounds({ top: edgeY, bottom: edgeY, left: 0, right: 0 }, { x: [], y: interaction.targets.y }, threshold);
          if (snapX?.guideX != null) {
            if (hx > 0) next = { ...next, w: next.w + snapX.dx };
            else next = { ...next, x: next.x + snapX.dx, w: next.w - snapX.dx };
            guideX = snapX.guideX;
          }
          if (snapY?.guideY != null) {
            if (hy > 0) next = { ...next, h: next.h + snapY.dy };
            else next = { ...next, y: next.y + snapY.dy, h: next.h - snapY.dy };
            guideY = snapY.guideY;
          }
        }
        if (interaction.start.rotation === 0 && !keepRatio) {
          const [hx, hy] = HANDLE_DIRECTIONS[interaction.handle];
          const edges = boundsOf(next);
          if (hx && guideX === null) next = { ...next, x: hx < 0 || event.altKey ? Math.round(edges.left) : next.x, w: (hx > 0 || event.altKey ? Math.round(edges.right) : edges.right) - (hx < 0 || event.altKey ? Math.round(edges.left) : edges.left) };
          if (hy && guideY === null) next = { ...next, y: hy < 0 || event.altKey ? Math.round(edges.top) : next.y, h: (hy > 0 || event.altKey ? Math.round(edges.bottom) : edges.bottom) - (hy < 0 || event.altKey ? Math.round(edges.top) : edges.top) };
        }
        showMeasure(`${Math.round(next.w)} × ${Math.round(next.h)}`, { x: interaction.frame.x + next.x + next.w / 2, y: interaction.frame.y + next.y + next.h + 8 / z });
      } else {
        const rotation = rotateBox(interaction.start, interaction.pointer, pointer, event.shiftKey);
        next = { ...interaction.start, rotation };
        showMeasure(`${Math.round(rotation)}°`, { x: interaction.frame.x + next.x + next.w / 2, y: interaction.frame.y + next.y + next.h + 8 / z });
      }
      interaction.last = next;
      applyBox(interaction.element, next, node);
      if (interaction.kind === "move") {
        for (const item of interaction.group) applyBox(item.element, { ...item.start, x: item.start.x + next.x - interaction.start.x, y: item.start.y + next.y - interaction.start.y }, locate(item.id)?.node);
      }
      const content = interaction.kind === "resize" && isWaku(node) ? contentOf(node) : null;
      if (interaction.kind === "resize" && content?.kind === "module" && content.box?.scaleWithSize) {
        const inner = nodeElement(doc, content.id)?.firstElementChild as HTMLElement | null | undefined;
        const { start } = interaction;
        const ratio = next.w !== start.w ? next.w / Math.max(1, start.w) : next.h / Math.max(1, start.h);
        inner?.style.setProperty("zoom", String(content.box.scale * ratio));
      }
      showGuides(interaction.frame, guideX, guideY);
      overlays();
    });

    const endInteraction = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      if (!interaction) return;
      interactionRef.current = null;
      showGuides(null, null, null);
      showMeasure(null);
      indicator(null, null);
      overlay.querySelector<HTMLDivElement>(".draw")!.style.display = "none";
      const commit = latest.current.onTransform;
      if (interaction.kind === "marquee") {
        const { start, current, add } = interaction;
        if (event.type === "pointercancel" || Math.hypot(current.x - start.x, current.y - start.y) < 3 / latest.current.zoom) return overlays();
        suppressClickRef.current = true;
        const area = boundsOf(dragRect(start, current));
        const hit = latest.current.screen.root.children.filter((child) => {
          const element = child.hidden ? null : nodeElement(doc, child.id);
          if (!element) return false;
          const rect = rectOf(element);
          return rect.left < area.right && rect.left + rect.width > area.left && rect.top < area.bottom && rect.top + rect.height > area.top;
        });
        latest.current.onSelectMany(hit.map((child) => child.id), add);
        return overlays();
      }
      if (interaction.kind === "draw") {
        suppressClickRef.current = true;
        if (event.type === "pointercancel") return overlays();
        const { start, current, tool: drawTool, frame } = interaction;
        const moved = Math.hypot(current.x - start.x, current.y - start.y) > 3 / latest.current.zoom;
        const box = moved ? (drawTool === "line" ? lineBox(start, current, 2, interaction.shift) : dragRect(start, current, interaction.shift, interaction.alt)) : null;
        create(drawTool, box ? docRect(frame, box) : { left: frame.x + start.x, top: frame.y + start.y, width: 0, height: 0 }, box ? { ...box, x: box.x + frame.x, y: box.y + frame.y } : null);
        return;
      }
      if (interaction.kind === "flex-resize") {
        suppressClickRef.current = true;
        const [hx, hy] = HANDLE_DIRECTIONS[interaction.handle];
        commit({
          id: interaction.id,
          ...(hx ? { width: { mode: "fixed", value: interaction.w } as AxisSize } : {}),
          ...(hy ? { height: { mode: "fixed", value: interaction.h } as AxisSize } : {}),
        });
        return;
      }
      interaction.element.style.pointerEvents = "";
      const location = locate(interaction.id);
      const node = location?.node;
      if (interaction.kind === "move") {
        interaction.group.forEach((item) => (item.element.style.pointerEvents = ""));
        if (!interaction.moved) return overlays();
        suppressClickRef.current = true;
        const { root } = latest.current.screen;
        let last = interaction.last;
        const into = holderOf(holders(doc, root, [interaction.id, ...interaction.group.map((item) => item.id)]), docRect(interaction.frame, last, interaction), root);
        if (into?.frame.id === root.id) {
          // Never lose something outside the page: a corner always stays in reach.
          const page = frameGeometry(into.element);
          const edge = 24;
          const left = Math.min(page.x + page.w - edge, Math.max(page.x + edge - last.w, interaction.frame.x + last.x));
          const top = Math.min(page.y + page.h - edge, Math.max(page.y + edge - last.h, interaction.frame.y + last.y));
          last = { ...last, x: left - interaction.frame.x, y: top - interaction.frame.y };
        }
        if (interaction.group.length && location?.parent) {
          const stays = !into || into.frame.id === location.parent.id;
          const geometry = stays ? interaction.frame : frameGeometry(into.element);
          const by = { x: last.x - interaction.start.x + interaction.frame.x - geometry.x, y: last.y - interaction.start.y + interaction.frame.y - geometry.y };
          latest.current.onMoveMany({
            parentId: stays ? location.parent.id : into.frame.id,
            frame: { w: geometry.w, h: geometry.h },
            boxes: [{ id: interaction.id, start: interaction.start }, ...interaction.group].map(({ id, start }) => ({ id, box: { ...start, x: start.x + by.x, y: start.y + by.y } })),
          });
          return;
        }
        if (into && location?.parent && into.frame.id !== location.parent.id) {
          // Now (or no longer) inside another waku: same place on the page, new owner.
          const geometry = frameGeometry(into.element);
          commit({
            id: interaction.id,
            reparent: {
              parentId: into.frame.id,
              index: into.frame.children.length,
              point: { x: interaction.frame.x + last.x - geometry.x, y: interaction.frame.y + last.y - geometry.y },
              frame: { w: geometry.w, h: geometry.h },
              size: { w: last.w, h: last.h },
            },
          });
          return;
        }
        commit({ id: interaction.id, place: placementFromBox(last, interaction.frame, node?.place) });
        return;
      }
      suppressClickRef.current = true;
      const previous = node?.place;
      const placement = placementFromBox(interaction.last, interaction.frame, previous);
      if (interaction.kind === "rotate") {
        commit({ id: interaction.id, place: placement });
        return;
      }
      const isLine = node?.kind === "shape" && node.shape === "line";
      commit({
        id: interaction.id,
        place: placement,
        ...({ width: { mode: "fixed", value: Math.round(interaction.last.w * 100) / 100 } as AxisSize }),
        ...(interaction.changedHeight && !isLine ? { height: { mode: "fixed", value: Math.round(interaction.last.h * 100) / 100 } as AxisSize } : {}),
      });
    };
    doc.addEventListener("pointerup", endInteraction);
    doc.addEventListener("pointerup", () => penUp());
    doc.addEventListener("pointercancel", endInteraction);

    // A press captures the pointer for its waku, and the click then names the waku: look what is really there.
    const under = (event: MouseEvent) => (event.detail ? (doc.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null) : (event.target as HTMLElement | null));

    doc.addEventListener(
      "click",
      (event) => {
        const editing = editingRef.current;
        if (editing && editing.element.contains(under(event))) return;
        event.preventDefault();
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        if (latest.current.tool !== "select") return;
        const target = under(event);
        if (target?.closest("[data-handle]")) return;
        const { others, id: first } = latest.current.selection;
        const member = others?.length ? [first!, ...others].find((id) => nodeElement(doc, id)?.contains(target)) : undefined;
        if (member) return latest.current.onKeyObject(member);
        const inner = target?.closest<HTMLElement>("[data-lm-el]");
        if (inner) {
          const [id, path] = inner.dataset.lmEl!.split(":");
          const owner = handledId(id);
          // The first click takes the waku, the next one goes into its content.
          if (pressedRef.current === owner) latest.current.onSelect(id, path ? path.split(".").map(Number) : []);
          else latest.current.onSelect(owner, null);
          return;
        }
        const node = target?.closest<HTMLElement>("[data-lm-node]");
        latest.current.onSelect(node ? handledId(node.dataset.lmNode!) : latest.current.screen.root.id, null);
      },
      true,
    );
    doc.addEventListener(
      "dblclick",
      (event) => {
        const editing = editingRef.current;
        if (editing && editing.element.contains(under(event))) return;
        event.preventDefault();
        if (latest.current.tool === "pen") return penFinish();
        if (latest.current.tool !== "select") return;
        const target = under(event);
        const inner = target?.closest<HTMLElement>("[data-lm-el]");
        if (inner) {
          const [id, rawPath] = inner.dataset.lmEl!.split(":");
          const path = rawPath ? rawPath.split(".").map(Number) : [];
          if (editableModuleText(id, path)) {
            latest.current.onSelect(id, path);
            startEditing(id, path);
          }
          return;
        }
        const shape = target?.closest<HTMLElement>('[data-lm-shape="text"]');
        if (shape?.dataset.lmNode) {
          latest.current.onSelect(shape.dataset.lmNode, null);
          startEditing(shape.dataset.lmNode, null);
        }
      },
      true,
    );
    doc.addEventListener("mouseleave", () => {
      hoverRef.current = null;
      if (latest.current.tool !== "select") indicator(null, null);
      overlays();
    });
    doc.addEventListener("keydown", (event) => {
      if (event.key === "Alt" && latest.current.selection.id && latest.current.tool === "select") {
        // Alone, Alt would open the window menu on Windows.
        event.preventDefault();
        altRef.current = true;
        overlays();
        return;
      }
      // Enter on a selected text shape starts editing it (like Figma).
      const { selection: current, tool: activeTool } = latest.current;
      if (activeTool === "pen" && penRef.current.length && !event.isComposing) {
        if (event.key === "Enter") {
          event.preventDefault();
          return penFinish();
        }
        if (event.key === "Backspace" || event.key === "Delete") {
          event.preventDefault();
          penRef.current = penRef.current.slice(0, -1);
          return penDraw(null);
        }
      }
      if (event.key === "Enter" && !editingRef.current && activeTool === "select" && current.id && !current.path) {
        const node = locate(current.id)?.node;
        if (node?.kind === "shape" && node.shape === "text") {
          event.preventDefault();
          startEditing(current.id, null);
          return;
        }
      }
      latest.current.onKeyDown(event);
    });
    doc.addEventListener("keyup", (event) => {
      if (event.key !== "Alt" || !altRef.current) return;
      event.preventDefault();
      altRef.current = false;
      overlays();
    });
    doc.defaultView?.addEventListener("blur", () => {
      altRef.current = false;
      overlays();
    });
    doc.addEventListener(
      "wheel",
      (event) => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        latest.current.onZoom(event.deltaY < 0 ? 0.1 : -0.1);
      },
      { passive: false },
    );

    doc.addEventListener("dragstart", (event) => {
      const target = event.target instanceof doc.defaultView!.Element ? (event.target as HTMLElement) : null;
      const { selection: current, screen: activeScreen } = latest.current;
      if (latest.current.tool !== "select" || editingRef.current || target?.closest("[data-lm-free], [data-handle]")) {
        event.preventDefault();
        return;
      }
      const insideSelected = current.id && current.id !== activeScreen.root.id && target?.closest(`[data-lm-node="${CSS.escape(current.id)}"]`);
      const node = insideSelected ? current.id : target?.closest<HTMLElement>("[data-lm-node]")?.dataset.lmNode;
      if (!node || node === activeScreen.root.id || isFreeChild(node)) {
        event.preventDefault();
        return;
      }
      drag.current = { kind: "move", id: node };
      event.dataTransfer?.setData("text/plain", "landms");
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      const location = locate(node);
      const ghost = doc.createElement("div");
      ghost.id = "__lm_drag_image";
      ghost.textContent = location?.node.name ?? "";
      doc.documentElement.appendChild(ghost);
      event.dataTransfer?.setDragImage(ghost, 12, 12);
      window.setTimeout(() => ghost.remove(), 0);
    });
    doc.addEventListener("dragover", (event) => {
      const payload = drag.current;
      if (!payload) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = payload.kind === "move" ? "move" : "copy";
      const { line, into } = computeDrop(doc, latest.current.screen.root, event.clientX, event.clientY, payload, latest.current.zoom);
      indicator(into, line);
    });
    doc.addEventListener("dragleave", (event) => {
      if (!event.relatedTarget) indicator(null, null);
    });
    doc.addEventListener("drop", (event) => {
      const payload = drag.current;
      indicator(null, null);
      if (!payload) return;
      event.preventDefault();
      const { target } = computeDrop(doc, latest.current.screen.root, event.clientX, event.clientY, payload, latest.current.zoom);
      drag.current = null;
      latest.current.onDrop(target, payload);
    });
    doc.addEventListener("dragend", () => {
      drag.current = null;
      indicator(null, null);
    });
    // Images and fonts change the layout after they load.
    doc.addEventListener("load", () => measureHeight(), true);
    setReady((value) => value + 1);
    // The handlers read everything through `latest`, so they are bound once per document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, measureHeight, overlays, finishEditing, startEditing]);

  useEffect(() => {
    setup();
  }, [setup]);

  // Push the rendered page into the iframe without reloading it.
  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc || !doc.getElementById("__lm_page")) return;
    // The edited element is about to be replaced: keep what was typed.
    if (editingRef.current) finishEditing(true);
    doc.getElementById("__lm_page")!.textContent = rendered.css;
    doc.documentElement.lang = project.head.lang || "ja";
    doc.documentElement.style.setProperty("--lm-canvas-height", `${screen.canvasHeight}px`);
    doc.body.innerHTML = rendered.body;
    doc.querySelectorAll<HTMLElement>("[data-lm-node]").forEach((element) => {
      if (element.dataset.lmNode !== screen.root.id && !element.hasAttribute("data-lm-free")) element.draggable = true;
    });
    measureHeight();

    // Placements created before their element could be measured (text, dropped modules) get their real size now.
    // Text that is about to be edited settles once the typing is done.
    const updates: Array<{ id: string; place: Placement }> = [];
    const pendingEdit = latest.current.editRequest?.id;
    doc.querySelectorAll<HTMLElement>("[data-lm-free]").forEach((element) => {
      const id = element.dataset.lmNode;
      const location = id ? findNode(screen.root, id) : null;
      const frameEl = parentFrameElement(element);
      if (!id || id === pendingEdit || !location || !frameEl) return;
      const current = location.node.place;
      if (current && current.w > 0 && current.h > 0 && current.pw > 0 && current.ph > 0) return;
      const frame = frameGeometry(frameEl);
      let settled = current
        ? settlePlacement({ ...current, pw: current.pw || frame.w, ph: current.ph || frame.h }, element.offsetWidth, element.offsetHeight)
        : placementFromBox(layoutBox(element, frame, 0), frame);
      // New elements are placed by their top-left corner ("left") until their size is known;
      // then they get the default "center" constraint without moving.
      if (current && current.w === 0 && current.horizontal === "left") settled = { ...settled, horizontal: "center" };
      if (settled.w > 0 && settled.h > 0) updates.push({ id, place: settled });
    });
    if (updates.length) latest.current.onSettle(updates);

    const root = doc.querySelector(".lm-screen");
    const view = doc.defaultView;
    if (!root || !view || !("ResizeObserver" in view)) return;
    const observer = new (view as typeof window).ResizeObserver(() => measureHeight());
    observer.observe(root);
    return () => observer.disconnect();
  }, [rendered, ready, screen.canvasHeight, screen.root, project.head.lang, measureHeight, finishEditing]);

  useEffect(() => {
    iframeRef.current?.contentDocument?.documentElement.style.setProperty("--lm-zoom", String(zoom));
    overlays();
  }, [zoom, ready, overlays]);

  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    if (tool === "select") delete doc.documentElement.dataset.lmTool;
    else doc.documentElement.dataset.lmTool = tool;
    const overlay = doc.getElementById("__lm_overlay");
    const into = overlay?.querySelector<HTMLDivElement>(".into");
    if (into) into.style.display = "none";
    penRef.current = [];
    overlay?.querySelector("svg path")?.setAttribute("d", "");
    overlay?.querySelector("svg g")?.replaceChildren();
    overlays();
  }, [tool, ready, overlays]);

  useEffect(() => {
    overlays();
  }, [selection, props.showGaps, overlays]);

  useEffect(() => {
    if (!editRequest) return;
    startEditing(editRequest.id, editRequest.path);
    props.onEditRequestHandled();
    // Runs after the page with the new text has been pushed into the iframe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest, rendered, startEditing]);

  useImperativeHandle(
    ref,
    () => ({
      reveal: (id: string) => {
        const iframe = iframeRef.current;
        const element = iframe?.contentDocument ? nodeElement(iframe.contentDocument, id) : null;
        if (!iframe || !element) return false;
        let area = iframe.parentElement;
        while (area && !(area.scrollHeight > area.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(area).overflowY))) area = area.parentElement;
        if (!area) return true;
        const page = iframe.getBoundingClientRect();
        const view = area.getBoundingClientRect();
        const rect = element.getBoundingClientRect();
        const scale = iframe.offsetWidth ? page.width / iframe.offsetWidth : 1;
        const top = page.top + rect.top * scale - view.top;
        const height = rect.height * scale;
        if (top < 0 || top + height > view.height) area.scrollTop += top - Math.max(110, (view.height - height) / 2);
        return true;
      },
      viewCenter: () => {
        const iframe = iframeRef.current;
        const fallback = { x: latest.current.screen.canvasWidth / 2, y: latest.current.screen.canvasHeight / 2 };
        let area = iframe?.parentElement ?? null;
        while (area && !/auto|scroll/.test(getComputedStyle(area).overflowY)) area = area.parentElement;
        if (!iframe || !area) return fallback;
        const page = iframe.getBoundingClientRect();
        const view = area.getBoundingClientRect();
        const scale = iframe.offsetWidth ? page.width / iframe.offsetWidth : 1;
        const middle = (from: number, to: number, start: number) => ((from + to) / 2 - start) / scale;
        return {
          x: middle(Math.max(page.left, view.left), Math.min(page.right, view.right), page.left),
          y: middle(Math.max(page.top, view.top), Math.min(page.bottom, view.bottom), page.top),
        };
      },
      measureFrame: (frameId: string) => {
        const doc = iframeRef.current?.contentDocument;
        const frameEl = doc ? nodeElement(doc, frameId) : null;
        const location = findNode(latest.current.screen.root, frameId);
        if (!doc || !frameEl || !location || location.node.kind !== "frame") return null;
        const frame = frameGeometry(frameEl);
        const children: Record<string, Box> = {};
        for (const child of location.node.children) {
          const element = nodeElement(doc, child.id);
          if (element) children[child.id] = layoutBox(element, frame, rotationOf(child));
        }
        return { frame: { w: frame.w, h: frame.h }, outer: { w: frameEl.offsetWidth, h: frameEl.offsetHeight }, children };
      },
    }),
    [],
  );

  return (
    <div className="canvas-frame" style={{ width: screen.canvasWidth * zoom, height: height * zoom }}>
      <iframe
        ref={iframeRef}
        title={`${screen.name} canvas`}
        className="canvas-iframe"
        onLoad={setup}
        style={{ width: screen.canvasWidth, height, transform: `scale(${zoom})` }}
      />
    </div>
  );
});
