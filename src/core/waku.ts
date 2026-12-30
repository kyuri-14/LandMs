// SPDX-License-Identifier: AGPL-3.0-or-later
//
// 枠 (waku): the one thing pages are made of. A waku is an outline placed
// anywhere on the page. It may overlap others, hold other waku, and have one
// piece of content — a Foling module or a picture — that fills it.
//
// In the data model a waku is a free FrameNode with an outline (`slot`); its
// content is the child marked `content`, always first, so inner waku lie on
// top of it. Nothing put on a page changes the page's size.

import { isFree } from "./layout";
import { DEFAULT_BOX, isMediaModule } from "./masks";
import { createFrame, createModuleInstance } from "./project";
import { findNode } from "./tree";
import type { FolingModuleDef, FrameNode, LayoutNode, ModuleBox, ModuleNode, Placement, Project, Screen, ShapeNode, SlotSettings } from "./types";

export type Size = { w: number; h: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Content = ModuleNode | ShapeNode;

const round = (value: number) => Math.round(value * 100) / 100;
const fixed = (value: number) => ({ mode: "fixed" as const, value: round(value) });

export type Waku = FrameNode & { slot: SlotSettings };

export function isWaku(node: LayoutNode | null | undefined): node is Waku {
  return !!node && node.kind === "frame" && !!node.slot && isFree(node);
}

export function contentOf(frame: FrameNode): Content | null {
  const first = frame.children[0];
  return first && first.kind !== "frame" && first.content ? first : null;
}

/** Everything in a waku except its content. */
export function innerNodes(frame: FrameNode): LayoutNode[] {
  return contentOf(frame) ? frame.children.slice(1) : frame.children;
}

/** The node the user means: clicking on content means its waku. */
export function ownerId(root: FrameNode, id: string | null): string | null {
  if (!id) return null;
  const location = findNode(root, id);
  if (!location) return null;
  return location.node.kind !== "frame" && location.node.content && location.parent ? location.parent.id : id;
}

/** Size inside the border, where children are measured from. */
export function innerSize(frame: FrameNode): Size {
  const border = frame.style.borderWidth * 2;
  return { w: Math.max(1, (frame.place?.w ?? 0) - border), h: Math.max(1, (frame.place?.h ?? 0) - border) };
}

/** On the page a waku gets wider with the window; inside another one it follows that one in both directions. */
export function wakuConstraints(onPage: boolean, slot: SlotSettings, box: Size): Pick<Placement, "horizontal" | "vertical" | "keepRatio"> {
  const drawn = slot.shape !== "none" && slot.shape !== "rounded" && slot.shape !== "pill";
  const round = slot.shape !== "ellipse" || Math.abs(box.w - box.h) < 1;
  return { horizontal: "scale", vertical: onPage ? "top" : "scale", ...(drawn && round ? { keepRatio: true } : {}) };
}

export function createWaku(name: string, box: Rect, frame: Size, slot: SlotSettings = { shape: "none", radius: 0 }, onPage = true): FrameNode {
  const base = createFrame("free");
  const w = Math.max(4, round(box.w));
  const h = Math.max(4, round(box.h));
  return {
    ...base,
    name,
    tag: "div",
    width: fixed(w),
    height: fixed(h),
    style: { background: "transparent", color: "inherit", radius: 0, borderWidth: 0, borderColor: "#17201d", sticky: false },
    slot,
    place: { x: round(box.x), y: round(box.y), w, h, rotation: 0, flipX: false, flipY: false, pw: round(frame.w), ph: round(frame.h), ...wakuConstraints(onPage, slot, { w, h }) },
    children: [],
  };
}

export function nextWakuName(root: FrameNode): string {
  const used = new Set<string>();
  const visit = (node: LayoutNode) => {
    used.add(node.name);
    if (node.kind === "frame") node.children.forEach(visit);
  };
  visit(root);
  let n = 1;
  while (used.has(`枠 ${n}`)) n += 1;
  return `枠 ${n}`;
}

function filling(size: Size): Placement {
  return { x: 0, y: 0, w: size.w, h: size.h, rotation: 0, flipX: false, flipY: false, horizontal: "scale", vertical: "scale", pw: size.w, ph: size.h };
}

/** Put content into a waku, in place of what it had. Waku inside it stay. */
export function withContent<T extends Content>(frame: FrameNode, node: T, scale?: number): FrameNode {
  const size = innerSize(frame);
  const content = { ...node, content: true as const, hidden: false, place: filling(size), width: fixed(size.w), height: fixed(size.h) };
  if (content.kind === "module") {
    const media = isMediaModule(content.snapshot);
    const plain = !frame.slot || frame.slot.shape === "none" || frame.slot.shape === "rounded";
    const box: ModuleBox = {
      ...DEFAULT_BOX,
      ...(content.box ?? { inset: !media, align: media || plain ? "fill" : "center" }),
      shape: "none",
      radius: 0,
      ...(scale !== undefined ? { scale } : {}),
    };
    content.box = box;
    // A caption under the photo would leave a flat edge in a circle or a star.
    if (!plain && content.module === "image") content.snapshot = { ...content.snapshot, children: content.snapshot.children.filter((child) => !/figcaption$/.test(child.name)) };
  } else delete content.mask;
  return { ...frame, children: [content, ...innerNodes(frame)] };
}

export function fillWithModule(frame: FrameNode, def: FolingModuleDef, scale = 1): FrameNode {
  return withContent(frame, createModuleInstance(def), scale);
}

export function withoutContent(frame: FrameNode): FrameNode {
  return { ...frame, children: innerNodes(frame) };
}

/** Another outline for a waku. Nothing else about it changes. */
export function setOutline(frame: FrameNode, slot: SlotSettings): FrameNode {
  const next: SlotSettings = { ...slot, radius: slot.shape === "rounded" && !slot.radius ? 24 : slot.radius };
  if (next.shape !== "custom") delete next.points;
  const place = frame.place ? { ...frame.place } : undefined;
  if (place) {
    delete place.keepRatio;
    if (place.horizontal === "scale" && wakuConstraints(true, next, place).keepRatio) place.keepRatio = true;
  }
  const content = contentOf(frame);
  const plain = next.shape === "none" || next.shape === "rounded";
  const children =
    content?.kind === "module" && content.box && !isMediaModule(content.snapshot) && (content.box.align === "fill" || content.box.align === "center")
      ? [{ ...content, box: { ...content.box, align: plain ? ("fill" as const) : ("center" as const) } }, ...innerNodes(frame)]
      : frame.children;
  return { ...frame, slot: next, ...(place ? { place } : {}), children };
}

// ---------- sizes ----------

/** Where a placement ends up when its frame measures w × h: the same rules as the CSS. */
export function refitPlace(place: Placement, w: number, h: number): Placement {
  if (!place.pw || !place.ph || (place.pw === w && place.ph === h)) return place;
  const next = { ...place, pw: round(w), ph: round(h) };
  const sx = w / place.pw;
  const sy = h / place.ph;
  const dx = w - place.pw;
  const dy = h - place.ph;
  const keep = place.horizontal === "scale" && !!place.keepRatio;
  if (place.horizontal === "right") next.x += dx;
  if (place.horizontal === "center") next.x += dx / 2;
  if (place.horizontal === "stretch") next.w += dx;
  if (place.horizontal === "scale") {
    next.x *= sx;
    next.w *= sx;
    if (keep) {
      const width = Math.min(place.w, next.w);
      next.x += (next.w - width) / 2;
      next.w = width;
      next.h *= width / place.w;
    }
  }
  if (place.vertical === "bottom") next.y += dy;
  if (place.vertical === "center") next.y += dy / 2;
  if (place.vertical === "stretch") next.h += dy;
  if (place.vertical === "scale") {
    next.y *= sy;
    if (!keep) next.h *= sy;
  }
  return { ...next, x: round(next.x), y: round(next.y), w: round(next.w), h: round(next.h) };
}

/** Bring the numbers of everything in a frame up to date with the frame's size. */
export function refitChildren(children: LayoutNode[], w: number, h: number): LayoutNode[] {
  return children.map((child) => {
    if (!child.place) return child;
    const place = refitPlace(child.place, w, h);
    if (place === child.place) return child;
    const sized = {
      ...child,
      place,
      ...(child.width.mode === "fixed" ? { width: fixed(place.w) } : {}),
      ...(child.height.mode === "fixed" ? { height: fixed(place.h) } : {}),
    } as LayoutNode;
    if (sized.kind !== "frame" || !isFree(sized)) return sized;
    const inner = innerSize(sized);
    return { ...sized, children: refitChildren(sized.children, inner.w, inner.h) };
  });
}

/** Move / resize / turn a waku; what is inside follows. */
export function placeWaku(frame: FrameNode, place: Placement): FrameNode {
  const next: FrameNode = { ...frame, place, width: fixed(place.w), height: fixed(place.h) };
  const before = frame.place;
  if (before && before.w === place.w && before.h === place.h) return next;
  const inner = innerSize(next);
  next.children = refitChildren(frame.children, inner.w, inner.h);
  const content = contentOf(next);
  if (content?.kind === "module" && content.box?.scaleWithSize && before && before.w > 0 && before.h > 0) {
    const ratio = before.w !== place.w ? place.w / before.w : place.h / before.h;
    const scale = Math.min(10, Math.max(0.05, Math.round(content.box.scale * ratio * 1000) / 1000));
    next.children = [{ ...content, box: { ...content.box, scale } }, ...next.children.slice(1)];
  }
  return next;
}

/** Border width changes the room inside. */
export function setWakuStyle(frame: FrameNode, patch: Partial<FrameNode["style"]>): FrameNode {
  const next = { ...frame, style: { ...frame.style, ...patch } };
  if (next.style.borderWidth === frame.style.borderWidth) return next;
  const inner = innerSize(next);
  return { ...next, children: refitChildren(next.children, inner.w, inner.h) };
}

/** Height of one window on a page of this size (what `100vh` means while editing). */
export function windowHeight(w: number, h: number): number {
  return Math.min(h, w < 600 ? 844 : 800);
}

/** A new page size. Everything stays where it is and as large as it is; the page is only cut differently. */
export function setPageSize(screen: Screen, w: number, h: number): Screen {
  const { root } = screen;
  const now = { w: screen.canvasWidth, h: root.height.mode === "fixed" ? root.height.value : screen.canvasHeight };
  const children = refitChildren(root.children, now.w, now.h).map((child) => (child.place ? ({ ...child, place: { ...child.place, pw: w, ph: h } } as LayoutNode) : child));
  return { ...screen, canvasWidth: w, canvasHeight: windowHeight(w, h), root: { ...root, height: fixed(h), children } };
}

/** Free page of a fixed size with nothing on it. */
export function createPageFrame(h: number, background: string, color = "#17201d"): FrameNode {
  const base = createFrame("free");
  return { ...base, name: "ページ", tag: "div", height: fixed(h), style: { background, color, radius: 0, borderWidth: 0, borderColor: "#17201d", sticky: false, clip: true } };
}

// ---------- older projects ----------

/** A module placed on its own (LandMs 0.6 and earlier) becomes a waku of the same size and look. */
export function wrapModule(module: ModuleNode): FrameNode {
  const place = module.place!;
  const { shape, radius, background, color } = module.box ?? DEFAULT_BOX;
  const frame: FrameNode = {
    ...createWaku(module.name, { x: place.x, y: place.y, w: place.w, h: place.h }, { w: place.pw, h: place.ph }, { shape, radius }),
    hidden: module.hidden,
  };
  frame.place = { ...place };
  frame.style = { ...frame.style, background, color };
  const box: ModuleBox = module.box
    ? { ...module.box, background: "transparent", color: "inherit" }
    : // Its text sizes followed the window; keep them.
      { ...DEFAULT_BOX, inset: false, pageText: true };
  const bare: ModuleNode = { ...module, box };
  return withContent(frame, bare);
}

function unifyFrame(frame: FrameNode): FrameNode {
  const free = isFree(frame);
  let next = frame;
  // Empty regions of older versions were columns.
  if (frame.slot && !free) next = { ...frame, layout: { ...frame.layout, mode: "free" } };
  const children = next.children.map((child): LayoutNode => {
    if (child.kind === "frame") {
      const inner = unifyFrame(child);
      // Free frames on an artboard are waku without an outline.
      return free && isFree(inner) && !inner.slot && inner.place ? { ...inner, slot: { shape: inner.style.radius ? "rounded" : "none", radius: inner.style.radius } } : inner;
    }
    if (free && child.kind === "module" && !child.content && child.place && child.place.w > 0 && child.place.h > 0) return wrapModule(child);
    return child;
  });
  return children.some((child, index) => child !== next.children[index]) ? { ...next, children } : next;
}

/** Bring a project written by any earlier version to the current way of building pages. */
export function unifyProject(project: Project): Project {
  return { ...project, screens: project.screens.map((screen) => ({ ...screen, root: unifyFrame(screen.root) })) };
}

export type MeasureFrame = (id: string) => { frame: Size; outer: Size; children: Record<string, Rect & { rotation: number }> } | null;

/** Turn a page that lines its content up (flex) into a page of waku that look the same. */
export function pageToWaku(screen: Screen, measure: MeasureFrame): Screen {
  const convert = (frame: FrameNode, onPage: boolean): FrameNode => {
    const sizes = measure(frame.id);
    if (!sizes) return frame;
    const children = frame.children.map((child): LayoutNode => {
      const box = sizes.children[child.id];
      if (!box) return child;
      if (child.kind === "shape") {
        const place: Placement = child.place ?? { ...filling(sizes.frame), ...box, flipX: false, flipY: false, horizontal: "center", vertical: "top" };
        return { ...child, place, width: child.width.mode === "fill" ? fixed(box.w) : child.width, height: child.height.mode === "fill" ? fixed(box.h) : child.height };
      }
      if (child.kind === "module") {
        if (child.content) return child;
        const place: Placement = child.place ?? { ...filling(sizes.frame), ...box, flipX: false, flipY: false, horizontal: "scale", vertical: onPage ? "top" : "scale" };
        // Measured widths are whole pixels: one more keeps a line from breaking that just fitted.
        return wrapModule({ ...child, place: child.width.mode === "hug" ? { ...place, w: place.w + 1 } : place });
      }
      const inner = convert(child, false);
      const place: Placement = child.place ?? { ...filling(sizes.frame), ...box, flipX: false, flipY: false, horizontal: "scale", vertical: onPage ? "top" : "scale" };
      return { ...inner, place, width: fixed(place.w), height: fixed(place.h), slot: inner.slot ?? { shape: inner.style.radius ? "rounded" : "none", radius: inner.style.radius }, style: { ...inner.style, sticky: false } };
    });
    return { ...frame, layout: { ...frame.layout, mode: "free", padding: [0, 0, 0, 0] }, children };
  };
  const height = measure(screen.root.id)?.outer.h ?? screen.canvasHeight;
  const root = convert(screen.root, true);
  return { ...screen, root: { ...root, name: "ページ", height: fixed(Math.round(height)), style: { ...root.style, clip: true } } };
}
