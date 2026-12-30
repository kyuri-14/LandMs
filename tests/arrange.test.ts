// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "vitest";
import { alignItems, distributeItems, gapsAround, gapsBetween, spaceItems, union, type Bounds, type Item } from "../src/editor/arrange";

const b = (left: number, top: number, w: number, h: number): Bounds => ({ left, top, right: left + w, bottom: top + h });
const item = (id: string, ...box: [number, number, number, number]): Item => ({ id, bounds: b(...box) });
const moved = (items: Item[], shifts: Record<string, { dx: number; dy: number }>) => items.map(({ id, bounds }) => [bounds.left + (shifts[id]?.dx ?? 0), bounds.top + (shifts[id]?.dy ?? 0)]);
const three = [item("a", 0, 10, 100, 50), item("b", 130, 40, 20, 20), item("c", 300, 0, 100, 100)];

describe("aligning", () => {
  test("to the selection, a key object or the page", () => {
    const all = union(three.map((entry) => entry.bounds));
    expect(moved(three, alignItems(three, "top", all))).toEqual([[0, 0], [130, 0], [300, 0]]);
    expect(moved(three, alignItems(three, "right", all))).toEqual([[300, 10], [380, 40], [300, 0]]);
    expect(moved(three, alignItems(three, "vcenter", three[1].bounds))).toEqual([[0, 25], [130, 40], [300, 0]]);
    expect(moved(three, alignItems(three, "hcenter", b(0, 0, 1000, 500)))).toEqual([[450, 10], [490, 40], [450, 0]]);
  });
});

describe("distributing", () => {
  test("equal steps between edges or centres, the outer two stay", () => {
    expect(moved(three, distributeItems(three, "left"))).toEqual([[0, 10], [150, 40], [300, 0]]);
    expect(moved(three, distributeItems(three, "hcenter"))).toEqual([[0, 10], [190, 40], [300, 0]]);
  });
  test("equal gaps", () => {
    expect(moved(three, spaceItems(three, "x"))).toEqual([[0, 10], [190, 40], [300, 0]]);
    const uneven = [item("a", 0, 0, 50, 10), item("b", 60, 0, 150, 10), item("c", 400, 0, 100, 10)];
    expect(moved(uneven, spaceItems(uneven, "x")).map(([x]) => x)).toEqual([0, 150, 400]);
  });
  test("an exact gap, measured from the key object", () => {
    expect(moved(three, spaceItems(three, "x", { gap: 24 })).map(([x]) => x)).toEqual([0, 124, 168]);
    expect(moved(three, spaceItems(three, "x", { gap: 24, key: "c" })).map(([x]) => x)).toEqual([132, 256, 300]);
    expect(moved(three, spaceItems(three, "x", { gap: 0, key: "b" })).map(([x]) => x)).toEqual([30, 130, 150]);
  });
  test("across the whole page", () => {
    expect(moved(three, spaceItems(three, "x", { within: b(0, 0, 1000, 500) })).map(([x]) => x)).toEqual([0, 490, 900]);
    const two = three.slice(0, 2);
    expect(moved(two, distributeItems(two, "left", b(0, 0, 1000, 500))).map(([x]) => x)).toEqual([0, 980]);
  });
  test("two things have nothing to share out", () => {
    expect(spaceItems(three.slice(0, 2), "x")).toEqual({});
    expect(distributeItems(three.slice(0, 2), "left")).toEqual({});
  });
});

describe("distances", () => {
  const frame = b(0, 0, 1000, 500);
  test("nearest neighbour on each side, else the edge of the frame", () => {
    const gaps = gapsAround(b(200, 200, 100, 100), [b(50, 220, 100, 20), b(0, 210, 20, 20), b(400, 0, 50, 100), b(250, 350, 200, 50)], frame);
    expect(gaps).toEqual([
      { axis: "x", from: 150, to: 200, across: 230 },
      { axis: "x", from: 300, to: 1000, across: 250 },
      { axis: "y", from: 0, to: 200, across: 250 },
      { axis: "y", from: 300, to: 350, across: 275 },
    ]);
  });
  test("things lying on top of it do not count, touching ones have no distance", () => {
    const gaps = gapsAround(b(200, 200, 100, 100), [b(250, 250, 200, 200), b(100, 200, 100, 100)], frame);
    expect(gaps.map(({ axis, from, to }) => [axis, to - from])).toEqual([["x", 700], ["y", 200], ["y", 200]]);
  });
  test("between two boxes", () => {
    expect(gapsBetween(b(0, 0, 100, 100), b(150, 50, 100, 100))).toEqual([{ axis: "x", from: 100, to: 150, across: 75 }]);
    expect(gapsBetween(b(0, 0, 100, 100), b(150, 130, 10, 10)).map(({ axis, from, to }) => [axis, to - from])).toEqual([["x", 50], ["y", 30]]);
    expect(gapsBetween(b(20, 30, 100, 100), b(0, 0, 200, 200)).map(({ axis, from, to }) => [axis, to - from])).toEqual([["x", 20], ["x", 80], ["y", 30], ["y", 70]]);
  });
});
