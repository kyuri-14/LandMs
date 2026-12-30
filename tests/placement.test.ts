// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "vitest";
import { builtinByName } from "../src/core/builtins";
import { createFrame, createModuleInstance } from "../src/core/project";
import { createShape } from "../src/core/shapes";
import { fitNode, orderIndex } from "../src/editor/placementOps";

describe("moving nodes between flex and free frames", () => {
  const free = createFrame("free");
  const flex = createFrame("column");

  test("a shape dropped into a free frame is centred on the drop point", () => {
    const rect = fitNode(createShape("rect"), free, { frame: { w: 1000, h: 500 }, point: { x: 300, y: 200 } });
    expect(rect.place).toMatchObject({ x: 200, y: 140, w: 200, h: 120, horizontal: "center", vertical: "top", pw: 1000, ph: 500 });
  });

  test("a module of unknown size is placed by its corner until measured", () => {
    const logo = fitNode(createModuleInstance(builtinByName.logo.def), free, { frame: { w: 800, h: 400 }, point: { x: 50, y: 60 }, anchor: "corner" });
    expect(logo.place).toMatchObject({ x: 50, y: 60, w: 0, horizontal: "left" });
  });

  test("fill sizes become fixed in a free frame, placements are dropped in a flex frame", () => {
    const hero = fitNode(createModuleInstance(builtinByName.hero.def), free, { frame: { w: 1000, h: 500 } });
    expect(hero.width).toEqual({ mode: "fixed", value: 600 });
    expect(hero.height.mode).toBe("hug");
    const back = fitNode(hero, flex);
    expect(back.place).toBeUndefined();
  });

  test("stacking order moves", () => {
    expect(orderIndex(1, 4, "forward")).toBe(3);
    expect(orderIndex(3, 4, "forward")).toBeNull();
    expect(orderIndex(1, 4, "backward")).toBe(0);
    expect(orderIndex(1, 4, "front")).toBe(4);
    expect(orderIndex(0, 4, "back")).toBeNull();
  });
});
