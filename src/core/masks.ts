// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Outlines that boxes can be cut to. Everything is a plain CSS declaration
// (border-radius or clip-path) in percentages, so an outline follows its box
// at any size.

import type { FolingModuleDef, FolingSnapshot, MaskKind, ModuleBox, SlotSettings } from "./types";

export type Mask = {
  kind: MaskKind;
  label: string;
  /** Declarations for the outline ("rounded" depends on the radius). */
  css: string[];
  /** Share of the box lost at each side when content has to stay inside: top, right, bottom, left (%). */
  inset: [number, number, number, number];
  /** Cut with clip-path, which would also cut off pop-ups that leave the box. */
  clip: boolean;
};

const radius = (value: string) => [`border-radius: ${value};`];
const polygon = (points: string) => [`clip-path: polygon(${points});`];

export const masks: Mask[] = [
  { kind: "none", label: "四角", css: [], inset: [0, 0, 0, 0], clip: false },
  { kind: "rounded", label: "角丸", css: [], inset: [0, 0, 0, 0], clip: false },
  { kind: "pill", label: "カプセル", css: radius("9999px"), inset: [4, 10, 4, 10], clip: false },
  { kind: "ellipse", label: "円・楕円", css: radius("50%"), inset: [15, 15, 15, 15], clip: false },
  { kind: "arch", label: "アーチ", css: radius("50% 50% 0 0 / 40% 40% 0 0"), inset: [14, 10, 4, 10], clip: false },
  { kind: "leaf", label: "葉", css: radius("0 50% 0 50%"), inset: [10, 12, 10, 12], clip: false },
  { kind: "blob", label: "しずく", css: radius("63% 37% 54% 46% / 55% 48% 52% 45%"), inset: [15, 15, 15, 15], clip: false },
  { kind: "diamond", label: "ひし形", css: polygon("50% 0, 100% 50%, 50% 100%, 0 50%"), inset: [25, 25, 25, 25], clip: true },
  { kind: "triangle", label: "三角", css: polygon("50% 0, 100% 100%, 0 100%"), inset: [50, 25, 4, 25], clip: true },
  { kind: "hexagon", label: "六角形", css: polygon("25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%"), inset: [15, 18, 15, 18], clip: true },
  { kind: "parallelogram", label: "平行四辺形", css: polygon("15% 0, 100% 0, 85% 100%, 0 100%"), inset: [4, 16, 4, 16], clip: true },
  { kind: "trapezoid", label: "台形", css: polygon("15% 0, 85% 0, 100% 100%, 0 100%"), inset: [4, 16, 4, 16], clip: true },
  { kind: "arrow", label: "矢印", css: polygon("0 0, 80% 0, 100% 50%, 80% 100%, 0 100%"), inset: [4, 20, 4, 4], clip: true },
  {
    kind: "star",
    label: "星",
    css: polygon("50% 0, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%"),
    inset: [35, 32, 32, 32],
    clip: true,
  },
];

/** Every outline that can be stored; "custom" is drawn, not picked from the list. */
export const maskKinds: MaskKind[] = [...masks.map((mask) => mask.kind), "custom"];
export const maskByKind = {
  ...(Object.fromEntries(masks.map((mask) => [mask.kind, mask])) as Record<Exclude<MaskKind, "custom">, Mask>),
  custom: { kind: "custom", label: "自由な形", css: [], inset: [0, 0, 0, 0], clip: true },
} satisfies Record<MaskKind, Mask> as Record<MaskKind, Mask>;

type Points = Array<[number, number]>;

const short = (value: number) => String(Math.round(value * 100) / 100);

function inside(points: Points, x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Largest box (same proportions as the outline's own box) that fits in a drawn outline, as an inset in %. */
function drawnInset(points: Points): Mask["inset"] {
  let best: { x: number; y: number; half: number } = { x: 50, y: 50, half: 0 };
  const fits = (x: number, y: number, half: number) => {
    for (let step = 0; step <= 8; step += 1) {
      const t = -half + (step / 8) * half * 2;
      if (!inside(points, x + t, y - half) || !inside(points, x + t, y + half) || !inside(points, x - half, y + t) || !inside(points, x + half, y + t)) return false;
    }
    return true;
  };
  for (let x = 10; x <= 90; x += 5) {
    for (let y = 10; y <= 90; y += 5) {
      if (!fits(x, y, best.half + 0.5)) continue;
      let half = best.half + 0.5;
      while (half < 50 && fits(x, y, half + 0.5)) half += 0.5;
      best = { x, y, half };
    }
  }
  if (!best.half) return [25, 25, 25, 25];
  const { x, y, half } = best;
  return [y - half, 100 - x - half, 100 - y - half, x - half].map((value) => Math.max(0, Math.round(value * 10) / 10)) as Mask["inset"];
}

const drawn = new Map<string, Mask>();

/** The outline of a waku, whether picked or drawn. */
export function outlineOf(slot: SlotSettings): Mask {
  if (slot.shape !== "custom") return maskByKind[slot.shape];
  const points = slot.points ?? [];
  if (points.length < 3) return maskByKind.none;
  const css = `clip-path: polygon(${points.map(([x, y]) => `${short(x)}% ${short(y)}%`).join(", ")});`;
  let mask = drawn.get(css);
  if (!mask) {
    mask = { ...maskByKind.custom, css: [css], inset: drawnInset(points) };
    if (drawn.size > 200) drawn.clear();
    drawn.set(css, mask);
  }
  return mask;
}

export function outlineDeclarations(slot: SlotSettings): string[] {
  return slot.shape === "custom" ? outlineOf(slot).css : maskDeclarations(slot.shape, slot.radius);
}

export function maskDeclarations(kind: MaskKind | undefined, cornerRadius = 0): string[] {
  if (!kind || kind === "none") return [];
  if (kind === "rounded") return cornerRadius > 0 ? [`border-radius: ${cornerRadius}px;`] : [];
  return maskByKind[kind].css;
}

/** The part of a w × h box where content is safe from being cut off. */
export function safeArea(slot: SlotSettings, w: number, h: number): { w: number; h: number } {
  const [top, right, bottom, left] = outlineOf(slot).inset;
  return { w: (w * (100 - left - right)) / 100, h: (h * (100 - top - bottom)) / 100 };
}

export const DEFAULT_BOX: ModuleBox = {
  shape: "none",
  radius: 0,
  inset: true,
  padding: 0,
  background: "transparent",
  color: "inherit",
  align: "fill",
  scale: 1,
  scaleWithSize: false,
};

function some(node: FolingSnapshot, test: (node: FolingSnapshot) => boolean): boolean {
  return test(node) || node.children.some((child) => some(child, test));
}

const MEDIA_TAG = /^(\d+_)?(img|video|picture|iframe|canvas)$/i;

/** Photos, slideshows, videos: they look right when the outline cuts them, text does not. */
export function isMediaModule(snapshot: FolingSnapshot): boolean {
  return some(snapshot, (node) => MEDIA_TAG.test(node.config.tag ?? node.name));
}

const FIXED = /position\s*:\s*fixed/i;

/**
 * Modules that open something over the whole page (a drawer, a dialog).
 * A transform, clip-path or size container on an ancestor would trap that
 * layer inside the module's own box, so those are avoided for them.
 */
export function hasPageOverlay(def: FolingModuleDef | null, snapshot: FolingSnapshot): boolean {
  return FIXED.test(def?.css ?? "") || some(snapshot, (node) => FIXED.test(node.config.css ?? ""));
}
