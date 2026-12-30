// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dividing a waku into equal parts, and keeping an arrangement of waku as a
// layout to use again.

import { newId } from "./tree";
import type { LayoutTemplate, Region } from "./templates";
import { maskKinds } from "./masks";
import { innerNodes } from "./waku";
import type { FrameNode, LayoutNode, SlotSettings } from "./types";

const round = (value: number) => Math.round(value * 100) / 100;

/** Whether a region can be divided: it needs a known place, and must not be turned. */
export function canSplit(slot: FrameNode): boolean {
  return !!slot.slot && !slot.children.length && !!slot.place && slot.place.w > 0 && slot.place.h > 0 && slot.place.rotation === 0;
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
  const regions = innerNodes(frame)
    .filter((child) => !child.hidden && child.place && child.place.w > 0 && child.place.h > 0 && !(child.kind === "shape" && (child.shape === "line" || child.shape === "text")))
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
      const points = region.slot?.points;
      const known = maskKinds.find((kind) => kind === region.slot?.shape) ?? "none";
      const usable = Array.isArray(points) && points.length >= 3 && points.every((point) => Array.isArray(point) && point.length === 2 && point.every(number));
      const shape = known === "custom" && !usable ? "none" : known;
      return [{ name: String(region.name ?? "枠"), x: region.x!, y: region.y!, w: region.w!, h: region.h!, slot: { shape, radius: number(region.slot?.radius) ? region.slot!.radius : 0, ...(shape === "custom" ? { points } : {}) } }];
    });
    return regions.length ? [{ id: item.id, label: item.label, orientation: "any", cols: 1, rows: 1, margin: 0, gap: 0, cells: [], drawn: { w: drawn.w, h: drawn.h, regions } }] : [];
  });
}
