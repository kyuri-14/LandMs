// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "vitest";
import { createFrame } from "../src/core/project";
import { builtinByName } from "../src/core/builtins";
import { canSplit, layoutFromFrame, parseLayouts, splitSlot } from "../src/core/regions";
import { templateRegions, templateSlots } from "../src/core/templates";
import type { FrameNode } from "../src/core/types";
import { createWaku, fillWithModule } from "../src/core/waku";
import { snapPoint } from "../src/editor/transform";

const page = { w: 1000, h: 800 };
const slot = createWaku("区画 1", { x: 100, y: 50, w: 600, h: 300 }, page);
const free = (children: FrameNode["children"]) => createFrame("free", { height: { mode: "fixed", value: page.h }, children });

describe("dividing waku", () => {
  test("dividing fills the same area, with equal parts and gaps", () => {
    const parts = splitSlot(slot, "columns", 3, 30);
    expect(parts.map((part) => [part.place!.x, part.place!.w])).toEqual([[100, 180], [310, 180], [520, 180]]);
    expect(new Set(parts.map((part) => part.id)).size).toBe(3);
    const rows = splitSlot(slot, "rows", 2, 20);
    expect(rows.map((part) => [part.place!.y, part.place!.h, part.height.value])).toEqual([[50, 140, 140], [210, 140, 140]]);
  });

  test("a gap that is too wide is reduced, a turned region is not divided", () => {
    expect(splitSlot(slot, "columns", 12, 5000).every((part) => part.place!.w >= 8)).toBe(true);
    expect(canSplit({ ...slot, place: { ...slot.place!, rotation: 20 } })).toBe(false);
  });

  test("dividing a circle gives plain regions", () => {
    const circle: FrameNode = { ...slot, slot: { shape: "ellipse", radius: 0 }, place: { ...slot.place!, keepRatio: true } };
    const [part] = splitSlot(circle, "columns", 2, 0);
    expect(part.slot!.shape).toBe("none");
    expect(part.place!.keepRatio).toBeUndefined();
  });
});

describe("the user's own layouts", () => {
  const circle: FrameNode = { ...createWaku("円", { x: 700, y: 400, w: 200, h: 200 }, page), slot: { shape: "ellipse", radius: 0 } };

  test("saved from empty and filled regions alike, and restored exactly", () => {
    const filled = fillWithModule(circle, builtinByName.carousel.def);
    const layout = layoutFromFrame(free([slot, filled]), " 商品紹介 ", page.w, page.h)!;
    expect(layout.label).toBe("商品紹介");
    const [restored] = parseLayouts(JSON.stringify([layout]));
    expect(restored).toEqual(layout);
    expect(templateRegions(restored, page.w, page.h).map(({ x, y, w, h, slot: { shape } }) => [x, y, w, h, shape])).toEqual([[100, 50, 600, 300, "none"], [700, 400, 200, 200, "ellipse"]]);
    expect(templateSlots(restored, page.w, page.h).every((node) => node.slot && node.children.length === 0)).toBe(true);
  });

  test("fits other page sizes, circles stay round", () => {
    const layout = layoutFromFrame(free([slot, circle]), "", page.w, page.h)!;
    const [box, round] = templateRegions(layout, 500, 1600);
    expect([box.x, box.y, box.w, box.h]).toEqual([50, 100, 300, 600]);
    expect(round.w).toBe(round.h);
  });

  test("nothing to save, damaged data", () => {
    expect(layoutFromFrame(free([]), "x", 100, 100)).toBeNull();
    expect(parseLayouts(null)).toEqual([]);
    expect(parseLayouts("{oops")).toEqual([]);
    expect(parseLayouts('[1,{"id":"a","label":"b","drawn":{"w":0,"h":1,"regions":[]}},{"id":"a","label":"b","drawn":{"w":10,"h":10,"regions":[{"x":"no"}]}}]')).toEqual([]);
  });
});

test("the corner of a drawn box snaps to nearby edges only", () => {
  expect(snapPoint({ x: 103, y: 300 }, { x: [0, 100], y: [0] }, 6)).toEqual({ point: { x: 100, y: 300 }, guideX: 100, guideY: null });
});
