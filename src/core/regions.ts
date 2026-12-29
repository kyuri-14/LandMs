// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Regions the user makes themselves: drawing them, dividing them, making the
// page longer, and keeping a finished division as a layout to use again.

import { newId } from "./tree";
import { createSlot, type LayoutTemplate, type Region } from "./templates";
import { masks } from "./masks";
import type { AxisSize, FrameNode, LayoutNode, SlotSettings } from "./types";

const round = (value: number) => Math.round(value * 100) / 100;

/** A region drawn with the mouse. It gets wider with the page but keeps its distance from the top. */
export function drawnSlot(name: string, box: { x: number; y: number; w: number; h: number }, frame: { w: number; h: number }): FrameNode {
  const region: Region = { name, x: round(box.x), y: round(box.y), w: Math.max(8, round(box.w)), h: Math.max(8, round(box.h)), slot: { shape: "none", radius: 0 } };
  return createSlot(region, frame, { horizontal: "scale", vertical: "top" });
}

/** "区画 1", "区画 2", … — the first number the frame does not use yet. */
export function nextSlotName(frame: FrameNode): string {
  const used = new Set(frame.children.map((child) => child.name));
  let n = 1;
  while (used.has(`区画 ${n}`)) n += 1;
  return `区画 ${n}`;
}

/** Whether a region can be divided: it needs a known place, and must not be turned. */
export function canSplit(slot: FrameNode): boolean {
  return !!slot.slot && !!slot.place && slot.place.w > 0 && slot.place.h > 0 && slot.place.rotation === 0;
}

/** Largest gap that leaves every part at least 8 px. */
export function maxSplitGap(length: number, count: number): number {
  return Math.max(0, Math.floor((length - 8 * count) / Math.max(1, count - 1)));
}

/** Divide a region into equal parts, side by side ("columns") or on top of each other ("rows"). */
export function splitSlot(slot: FrameNode, direction: "columns" | "rows", count: number, gap: number): FrameNode[] {
  if (!canSplit(slot) || count < 2) return [slot];
  const place = { ...slot.place! };
  // Half a circle or star is no circle or star: only plain outlines carry over.
  const settings: SlotSettings = slot.slot!.shape === "rounded" ? { ...slot.slot! } : { shape: "none", radius: 0 };
  delete place.keepRatio;
  const columns = direction === "columns";
  const length = columns ? place.w : place.h;
  const space = Math.min(gap, maxSplitGap(length, count));
  const part = (length - space * (count - 1)) / count;
  return Array.from({ length: count }, (_, index) => {
    const offset = index * (part + space);
    const next = columns ? { ...place, x: round(place.x + offset), w: round(part) } : { ...place, y: round(place.y + offset), h: round(part) };
    return {
      ...slot,
      id: index === 0 ? slot.id : newId("f"),
      name: `${slot.name}-${index + 1}`,
      slot: { ...settings },
      place: next,
      width: { mode: "fixed" as const, value: next.w },
      height: { mode: "fixed" as const, value: next.h },
      children: [],
    };
  });
}

/** Make a free frame taller or shorter without moving or stretching anything in it. */
export function setFreeHeight(frame: FrameNode, height: number): FrameNode {
  const now = frame.height.mode === "fixed" ? frame.height.value : 0;
  const children = frame.children.map((child): LayoutNode => {
    if (!child.place || !child.place.ph) return child;
    const place = { ...child.place };
    // Where the child is drawn now, if the frame changed since it was last edited.
    const from = now || place.ph;
    let size: AxisSize = child.height;
    if (from !== place.ph) {
      const more = from - place.ph;
      if (place.vertical === "bottom") place.y += more;
      if (place.vertical === "center") place.y += more / 2;
      if (place.vertical === "stretch") place.h += more;
      if (place.vertical === "scale") {
        place.y *= from / place.ph;
        if (!place.keepRatio) place.h *= from / place.ph;
      }
      if (size.mode === "fixed") size = { mode: "fixed", value: round(place.h) };
    }
    return { ...child, height: size, place: { ...place, y: round(place.y), h: round(place.h), ph: height } } as LayoutNode;
  });
  return { ...frame, height: { mode: "fixed", value: height }, children };
}

// ---------- the user's own layouts ----------

const LIMIT = 60;

function outlineOf(node: LayoutNode): SlotSettings {
  if (node.kind === "frame") return node.slot ? { ...node.slot } : { shape: "none", radius: 0 };
  if (node.kind === "module") return { shape: node.box?.shape ?? "none", radius: node.box?.radius ?? 0 };
  if (node.shape === "ellipse") return { shape: "ellipse", radius: 0 };
  return { shape: node.mask ?? "none", radius: node.radius };
}

/** The division of a free frame, whether its regions are still empty or already filled. Null when there is nothing to keep. */
export function layoutFromFrame(frame: FrameNode, label: string, w: number, h: number): LayoutTemplate | null {
  const regions = frame.children
    .filter((child) => !child.hidden && child.place && child.place.w > 0 && child.place.h > 0 && !(child.kind === "shape" && child.shape === "line"))
    .map((child): Region => ({ name: child.name, x: child.place!.x, y: child.place!.y, w: child.place!.w, h: child.place!.h, slot: outlineOf(child) }));
  if (!regions.length || !(w > 0) || !(h > 0)) return null;
  return { id: newId("layout"), label: label.trim() || "自分のレイアウト", orientation: "any", cols: 1, rows: 1, margin: 0, gap: 0, cells: [], drawn: { w, h, regions } };
}

/** Read saved layouts; anything damaged is left out. */
export function parseLayouts(text: string | null): LayoutTemplate[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
  return raw.slice(0, LIMIT).flatMap((item): LayoutTemplate[] => {
    const drawn = item?.drawn;
    if (typeof item?.id !== "string" || typeof item.label !== "string" || !number(drawn?.w) || !number(drawn.h) || drawn.w <= 0 || drawn.h <= 0 || !Array.isArray(drawn.regions)) return [];
    const regions = drawn.regions.flatMap((region: Partial<Region> | null): Region[] => {
      if (!region || ![region.x, region.y, region.w, region.h].every(number)) return [];
      const shape = masks.find((mask) => mask.kind === region.slot?.shape)?.kind ?? "none";
      return [{ name: String(region.name ?? "区画"), x: region.x!, y: region.y!, w: region.w!, h: region.h!, slot: { shape, radius: number(region.slot?.radius) ? region.slot!.radius : 0 } }];
    });
    return regions.length ? [{ id: item.id, label: item.label, orientation: "any", cols: 1, rows: 1, margin: 0, gap: 0, cells: [], drawn: { w: drawn.w, h: drawn.h, regions } }] : [];
  });
}
