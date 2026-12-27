// SPDX-License-Identifier: AGPL-3.0-or-later
// Module boxes, template regions, fit rating.
import { describe, expect, test } from "vitest";
import { builtinByName } from "../src/core/builtins";
import { rateFit } from "../src/core/fit";
import { buildHtflTree } from "../src/core/htfl";
import { boxDeclarations, placementDeclarations } from "../src/core/layout";
import { DEFAULT_BOX, hasPageOverlay, masks } from "../src/core/masks";
import { createFrame, createFreeSiteProject, createModuleInstance, createStarterProject, registerUsedBuiltins } from "../src/core/project";
import { parseProject, serializeProject } from "../src/core/projectFile";
import { createShape } from "../src/core/shapes";
import { layoutTemplates, templateRegions, templateSlots, templatesFor } from "../src/core/templates";
import { countEmptySlots } from "../src/core/tree";
import type { FrameNode, ModuleNode, Placement, Project } from "../src/core/types";
import { buildWeb } from "../src/core/web";
import { emptySlot, fillSlot, resizeModule, setModuleShape } from "../src/editor/placementOps";

const module = (name: string) => createModuleInstance(builtinByName[name].def);
const template = (id: string) => layoutTemplates.find((item) => item.id === id)!;

function siteWith(children: FrameNode["children"]): Project {
  const project = createFreeSiteProject();
  const screen = project.screens[0];
  return registerUsedBuiltins({ ...project, screens: [{ ...screen, root: { ...screen.root, children } }] });
}

describe("layout templates", () => {
  test.each([[1280, 800], [768, 1024], [390, 844]])("regions stay inside a %i × %i area and never overlap", (w, h) => {
    for (const item of layoutTemplates) {
      const regions = templateRegions(item, w, h);
      for (const [index, a] of regions.entries()) {
        expect(a.w > 0 && a.h > 0 && a.x >= 0 && a.y >= 0 && a.x + a.w <= w + 1 && a.y + a.h <= h + 1, `${item.id} ${a.name}`).toBe(true);
        for (const b of regions.slice(index + 1)) {
          const overlap = a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
          expect(overlap, `${item.id}: ${a.name} / ${b.name}`).toBe(false);
        }
      }
    }
  });

  test("circles are round and stay round at other widths", () => {
    const circle = templateSlots(template("text-circle"), 1280, 800).find((slot) => slot.slot?.shape === "ellipse")!;
    expect(circle.place!.w).toBe(circle.place!.h);
    const css = placementDeclarations(circle.place, circle.width, circle.height);
    expect(css).toContain("height: auto;");
    expect(css.some((line) => line.startsWith("aspect-ratio:"))).toBe(true);
  });

  test("templates matching the page's orientation come first", () => {
    expect(templatesFor(768, 1024)[0].orientation).toBe("portrait");
    expect(templatesFor(1280, 800)[0].orientation).toBe("landscape");
  });
});

describe("regions and modules", () => {
  const [slot] = templateSlots(template("circles"), 1280, 800);

  test("a module takes over the region's place, size and outline", () => {
    const photo = fillSlot(slot, module("carousel"));
    expect(photo.place).toEqual(slot.place);
    expect(photo.width).toEqual(slot.width);
    expect(photo.box).toMatchObject({ shape: "ellipse", inset: false, align: "fill" });
    expect(fillSlot(slot, module("text"), 0.8).box).toMatchObject({ inset: true, align: "center", scale: 0.8 });
  });

  test("taking the module out leaves the same region", () => {
    const back = emptySlot(fillSlot(slot, module("faq")), createFrame("column"));
    expect(back.place).toEqual(slot.place);
    expect(back.slot?.shape).toBe("ellipse");
  });

  test("pictures drawn as shapes get the outline too", () => {
    const picture = fillSlot(slot, createShape("image"));
    const web = buildWeb(siteWith([{ ...picture, mask: "star" }]));
    expect(web.css).toContain("clip-path: polygon(");
  });

  test("empty regions are counted and export nothing visible", () => {
    const project = siteWith(templateSlots(template("circles"), 1280, 800));
    expect(countEmptySlots(project)).toBe(4);
    expect(buildWeb(project).body).not.toContain("モジュール");
  });

  test("resizing scales the content only when asked to", () => {
    const flow = resizeModule(module("hero"), { w: 400, h: 300 }, { mode: "fixed", value: 200 }, undefined);
    expect(flow.box?.scale).toBe(1);
    const scaled = resizeModule({ ...module("hero"), box: { ...DEFAULT_BOX, scaleWithSize: true } }, { w: 400, h: 300 }, { mode: "fixed", value: 200 }, undefined);
    expect(scaled.box?.scale).toBe(0.5);
  });

  test("an outline gives an auto-sized module a definite size", () => {
    const place: Placement = { ...slot.place!, w: 180, h: 46 };
    const shaped = setModuleShape({ ...module("button"), place }, "hexagon");
    expect(shaped.width).toEqual({ mode: "fixed", value: 180 });
    expect(shaped.height).toEqual({ mode: "fixed", value: 46 });
  });
});

describe("module boxes in the output", () => {
  test("a module without a box is one element, as before", () => {
    const node = module("hero");
    expect(buildWeb(siteWith([node])).body).not.toContain("lm-box");
  });

  test("a boxed module keeps its Foling tree intact inside the box", () => {
    const node = fillSlot(templateSlots(template("single"), 1280, 800)[0], module("hero"), 0.8);
    const tree = buildHtflTree(siteWith([node]));
    const page = tree.html.children[1].children[0];
    const box = page.children[0];
    expect(box.config.classes).toEqual(["lm-box"]);
    expect(box.children[0].config.classes).toEqual(["lm-hero"]);
    expect(box.children[0].config.css).toContain("zoom: 0.8;");
    expect(tree.paths[node.id]).toBe("HTML/02_body/01_div/01_div");
  });

  test("menus that cover the page are never trapped by transform, clip-path or containment", () => {
    const def = builtinByName.hamburger.def;
    expect(hasPageOverlay(def, def.snapshot)).toBe(true);
    const place: Placement = { ...templateSlots(template("single"), 1280, 800)[0].place!, horizontal: "center", vertical: "center" };
    const node: ModuleNode = { ...createModuleInstance(def), width: { mode: "fixed", value: 60 }, place, box: { ...DEFAULT_BOX, shape: "star" } };
    const css = boxDeclarations(node, node.box!, { mode: "free" }, { overlay: true }).join("\n");
    expect(css).not.toMatch(/transform|clip-path|container-type/);
  });

  test("every outline is valid at any size", () => {
    for (const mask of masks) {
      expect(mask.css.join("")).not.toContain("px,");
      expect(mask.inset[1] + mask.inset[3]).toBeLessThan(100);
      expect(mask.inset[0] + mask.inset[2]).toBeLessThan(100);
    }
  });
});

describe("fit rating", () => {
  const region = { w: 400, h: 300 };
  const fits = { overflows: false, media: 0, scale: null };
  test("full beats empty, and too big needs shrinking", () => {
    const full = rateFit(region, { ...fits, natural: { w: 400, h: 280 } });
    const small = rateFit(region, { ...fits, natural: { w: 120, h: 40 } });
    const big = rateFit(region, { ...fits, natural: { w: 400, h: 500 }, overflows: true, scale: 0.7 });
    const hopeless = rateFit(region, { ...fits, natural: { w: 400, h: 2000 }, overflows: true });
    expect(full.level).toBe("great");
    expect(full.score).toBeGreaterThan(small.score);
    expect(big).toMatchObject({ level: "shrink", scale: 0.7 });
    expect(hopeless.score).toBe(0);
  });
  test("a photo that covers the region fits, whatever its natural height", () => {
    expect(rateFit(region, { ...fits, natural: { w: 400, h: 60 }, media: 0.95 }).level).toBe("great");
  });
});

describe("project files", () => {
  test("boxes, regions, outlines and vertical text survive saving", () => {
    const slots = templateSlots(template("text-circle"), 1280, 800);
    const text = createShape("text");
    const project = siteWith([
      fillSlot(slots[0], module("heading"), 0.9),
      slots[3],
      { ...fillSlot(slots[1], createShape("rect")), mask: "leaf" },
      { ...text, text: { ...text.text, vertical: true }, place: slots[2].place },
    ]);
    expect(parseProject(serializeProject(project))).toEqual(project);
  });

  test("files from older versions get the current built-in modules, imported ones stay as they are", () => {
    const old = createStarterProject();
    old.modules.hero = { def: { ...old.modules.hero.def, css: ".lm-hero { color: red; }" }, source: "builtin" };
    old.modules.mine = { def: { name: "mine", snapshot: { name: "01_div", config: {}, children: [] }, css: ".mine { color: red; }" }, source: "imported" };
    const loaded = parseProject(serializeProject(old));
    expect(loaded.modules.hero.def.css).toBe(builtinByName.hero.def.css);
    expect(loaded.modules.mine.def.css).toBe(".mine { color: red; }");
  });
});
