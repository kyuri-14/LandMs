// SPDX-License-Identifier: AGPL-3.0-or-later
// The one way pages are built: waku that overlap, nest and hold one module or picture.
import { describe, expect, test } from "vitest";
import { builtinByName } from "../src/core/builtins";
import { resizePages, createBookProject } from "../src/core/book";
import { buildHtflTree } from "../src/core/htfl";
import { DEFAULT_BOX, outlineOf } from "../src/core/masks";
import { createFrame, createModuleInstance, createStarterProject, registerUsedBuiltins } from "../src/core/project";
import { parseProject, serializeProject } from "../src/core/projectFile";
import { createShape } from "../src/core/shapes";
import { createSampleProject, createSiteProject } from "../src/core/site";
import { countEmptySlots } from "../src/core/tree";
import type { FrameNode, LayoutNode, ModuleNode, Placement, Project } from "../src/core/types";
import {
  contentOf,
  createWaku,
  fillWithModule,
  innerNodes,
  isWaku,
  nextWakuName,
  ownerId,
  pageToWaku,
  placeWaku,
  refitPlace,
  setOutline,
  setPageSize,
  setWakuStyle,
  unifyProject,
  withContent,
  withoutContent,
} from "../src/core/waku";
import { buildWeb } from "../src/core/web";
import { simplifyOutline } from "../src/editor/transform";

const page = { w: 1000, h: 800 };
const def = (name: string) => builtinByName[name].def;
const waku = (x: number, y: number, w: number, h: number, name = "枠") => createWaku(name, { x, y, w, h }, page);
const inside = (outer: FrameNode, x: number, y: number, w: number, h: number) => createWaku("中", { x, y, w, h }, { w: outer.place!.w, h: outer.place!.h }, { shape: "none", radius: 0 }, false);

function siteWith(children: LayoutNode[]): Project {
  const project = createSiteProject(page.w, page.h);
  const [screen] = project.screens;
  return registerUsedBuiltins({ ...project, screens: [{ ...screen, root: { ...screen.root, children } }] });
}

describe("content", () => {
  test("a module fills the waku; swapping and removing it leaves the waku and what is in it", () => {
    const outer = waku(100, 50, 600, 400);
    const small = inside(outer, 20, 20, 100, 100);
    const filled = fillWithModule({ ...outer, children: [small] }, def("carousel"));
    expect(contentOf(filled)).toMatchObject({ kind: "module", module: "carousel", content: true });
    expect(innerNodes(filled)).toEqual([small]);
    const swapped = fillWithModule(filled, def("faq"), 0.7);
    expect(contentOf(swapped)).toMatchObject({ module: "faq", box: { scale: 0.7, inset: true, align: "fill" } });
    expect(swapped.children).toHaveLength(2);
    expect(withoutContent(swapped)).toMatchObject({ id: outer.id, place: outer.place, children: [small] });
  });

  test("clicking content means its waku", () => {
    const filled = fillWithModule(waku(0, 0, 100, 100), def("logo"));
    const { root } = siteWith([filled]).screens[0];
    expect(ownerId(root, filled.children[0].id)).toBe(filled.id);
    expect(ownerId(root, filled.id)).toBe(filled.id);
    expect(ownerId(root, "gone")).toBeNull();
  });

  test("text stays inside the outline, pictures are cut by it", () => {
    const circle = setOutline(waku(0, 0, 300, 300), { shape: "ellipse", radius: 0 });
    const css = (name: string) => buildWeb(siteWith([fillWithModule(circle, def(name))])).css;
    expect(css("faq")).toContain("grid-template-columns: 15% minmax(0, 1fr) 15%");
    expect(css("carousel")).not.toContain("15% minmax");
    expect(css("carousel")).toContain("border-radius: 50%");
  });

  test("a picture fills the waku too", () => {
    const filled = withContent(waku(0, 0, 300, 200), createShape("image"));
    const { css } = buildWeb(siteWith([filled]));
    expect(css).toMatch(/object-fit: cover;[^}]*width: 100%;\s*height: 100%;/);
  });

  test("changing the outline keeps everything else", () => {
    const filled = fillWithModule(waku(10, 20, 300, 300), def("text"));
    const star = setOutline(filled, { shape: "star", radius: 0 });
    expect(star.place).toMatchObject({ x: 10, y: 20, w: 300, h: 300, keepRatio: true });
    expect(contentOf(star)).toMatchObject({ box: { align: "center" } });
    expect(setOutline(star, { shape: "none", radius: 0 }).place!.keepRatio).toBeUndefined();
  });
});

describe("the page never changes size", () => {
  test("whatever is put on it", () => {
    const one = buildWeb(siteWith([waku(0, 0, 100, 100)])).css;
    const many = buildWeb(siteWith([waku(0, 0, 100, 100), fillWithModule(waku(200, 700, 600, 900), def("form")), waku(900, 780, 500, 500)])).css;
    const height = (css: string) => /\.lms-desktop \{[^}]*?\n\s*height: (\d+)px/.exec(css)?.[1];
    expect(height(one)).toBe("800");
    expect(height(many)).toBe("800");
    expect(many).toMatch(/\.lms-desktop \{[^}]*overflow: hidden/);
  });

  test("a new page size leaves waku where they are", () => {
    const nested = waku(100, 50, 600, 300);
    nested.children = [inside(nested, 30, 40, 200, 100)];
    const screen = siteWith([nested]).screens[0];
    const next = setPageSize(screen, 1400, 2000);
    expect(next).toMatchObject({ canvasWidth: 1400, root: { height: { value: 2000 } } });
    const [moved] = next.root.children as FrameNode[];
    expect(moved.place).toMatchObject({ x: 100, y: 50, w: 600, h: 300, pw: 1400, ph: 2000 });
    expect(moved.children).toEqual(nested.children);
    const book = createBookProject({ w: 768, h: 1024 }, "ltr");
    book.screens[0].root.children = [createWaku("a", { x: 10, y: 10, w: 50, h: 50 }, { w: 768, h: 1024 })];
    expect(resizePages(book, 500, 500).screens[0].root.children[0].place).toMatchObject({ x: 10, y: 10, w: 50, h: 50, pw: 500, ph: 500 });
  });
});

describe("waku in waku", () => {
  test("follow the outer one when it is resized, and stay put when it is moved", () => {
    const outer = waku(0, 0, 400, 200);
    outer.children = [inside(outer, 40, 20, 100, 50)];
    const bigger = placeWaku(outer, { ...outer.place!, w: 800, h: 300 });
    expect(bigger.children[0].place).toMatchObject({ x: 80, y: 30, w: 200, h: 75, pw: 800, ph: 300 });
    expect(bigger.children[0].width).toEqual({ mode: "fixed", value: 200 });
    expect(placeWaku(outer, { ...outer.place!, x: 99 }).children).toBe(outer.children);
  });

  test("a border takes its room from the inside", () => {
    const outer = waku(0, 0, 400, 200);
    outer.children = [inside(outer, 0, 0, 400, 200)];
    expect(setWakuStyle(outer, { borderWidth: 10 }).children[0].place).toMatchObject({ w: 380, h: 180, pw: 380, ph: 180 });
    expect(setWakuStyle(outer, { background: "#fff" }).children).toBe(outer.children);
  });

  test("content scales with the waku only when asked to", () => {
    const filled = fillWithModule(waku(0, 0, 400, 200), def("hero"));
    const half = { ...filled.place!, w: 200, h: 100 };
    expect(contentOf(placeWaku(filled, half))).toMatchObject({ box: { scale: 1 } });
    const content = contentOf(filled) as ModuleNode;
    const scaling = { ...filled, children: [{ ...content, box: { ...content.box!, scaleWithSize: true } }] };
    expect(contentOf(placeWaku(scaling, half))).toMatchObject({ box: { scale: 0.5 } });
  });

  test("numbers follow the same rules as the CSS", () => {
    const base: Placement = { ...waku(100, 100, 200, 100).place!, horizontal: "left", vertical: "top" };
    const fit = (patch: Partial<Placement>) => refitPlace({ ...base, ...patch }, 2000, 400);
    expect(fit({ horizontal: "right", vertical: "bottom" })).toMatchObject({ x: 1100, y: -300, w: 200, h: 100 });
    expect(fit({ horizontal: "center", vertical: "center" })).toMatchObject({ x: 600, y: -100 });
    expect(fit({ horizontal: "stretch" })).toMatchObject({ x: 100, w: 1200 });
    expect(fit({ horizontal: "scale", vertical: "scale" })).toMatchObject({ x: 200, y: 50, w: 400, h: 50 });
    expect(fit({ horizontal: "scale", keepRatio: true })).toMatchObject({ x: 300, w: 200, h: 100 });
  });

  test("a page-wide menu is not trapped by the waku around it", () => {
    const outer = setOutline(waku(0, 0, 400, 200), { shape: "hexagon", radius: 0 });
    outer.children = [fillWithModule(inside(outer, 10, 10, 60, 60), def("hamburger"))];
    const tree = buildHtflTree(siteWith([outer]));
    const css = tree.html.children[1].children[0].children[0].config.css!;
    expect(css).not.toMatch(/clip-path|transform/);
  });
});

describe("drawn outlines", () => {
  test("text goes into the widest place of the outline", () => {
    const triangle = outlineOf({ shape: "custom", radius: 0, points: [[0, 0], [100, 0], [0, 100]] });
    expect(triangle.css[0]).toBe("clip-path: polygon(0% 0%, 100% 0%, 0% 100%);");
    const [top, right, bottom, left] = triangle.inset;
    expect(top + bottom).toBeLessThan(60);
    // The corner of the text box nearest the slanted side is still inside.
    expect(100 - right + (100 - bottom)).toBeLessThanOrEqual(101);
    expect(left).toBeLessThan(10);
  });

  test("needless corners are dropped, the real ones stay", () => {
    const square = [];
    for (let i = 0; i < 100; i += 5) square.push({ x: i, y: 0 });
    for (let i = 0; i < 100; i += 5) square.push({ x: 100, y: i });
    for (let i = 100; i > 0; i -= 5) square.push({ x: i, y: 100 });
    for (let i = 100; i > 0; i -= 5) square.push({ x: 0, y: i });
    expect(simplifyOutline(square, 1.5)).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]);
  });
});

describe("files and older projects", () => {
  test("everything survives saving", () => {
    const nested = fillWithModule(waku(10, 10, 500, 500), def("hero"), 0.8);
    nested.children.push(withContent(setOutline(inside(nested, 5, 5, 90, 90), { shape: "custom", radius: 0, points: [[0, 0], [100, 50], [0, 100]] }), createShape("image")));
    nested.style = { ...nested.style, opacity: 60, shadow: "hard" };
    const project = siteWith([nested]);
    expect(parseProject(serializeProject(project))).toEqual(project);
    expect(unifyProject(project)).toEqual(project);
    const sample = createSampleProject();
    expect(unifyProject(parseProject(serializeProject(sample)))).toEqual(sample);
  });

  test("0.6 pages: placed modules and empty regions become waku that look the same", () => {
    const place = waku(100, 50, 300, 300).place!;
    const fixed = { mode: "fixed" as const, value: 300 };
    const boxed: ModuleNode = { ...createModuleInstance(def("carousel")), place, width: fixed, height: fixed, box: { ...DEFAULT_BOX, shape: "ellipse", inset: false, background: "#abcdef", scale: 0.9 } };
    const bare: ModuleNode = { ...createModuleInstance(def("hero")), place: { ...place, rotation: 12 } };
    const slot: FrameNode = { ...createFrame("column"), place, width: fixed, height: fixed, slot: { shape: "rounded", radius: 9 } };
    const [a, b, c] = unifyProject(siteWith([boxed, bare, slot])).screens[0].root.children;
    expect(isWaku(a) && isWaku(b) && isWaku(c)).toBe(true);
    expect(a).toMatchObject({ slot: { shape: "ellipse" }, place, style: { background: "#abcdef" }, children: [{ id: boxed.id, box: { scale: 0.9, background: "transparent" } }] });
    expect(b).toMatchObject({ place: { rotation: 12 }, children: [{ box: { pageText: true } }] });
    expect(c).toMatchObject({ slot: { shape: "rounded", radius: 9 }, children: [] });
  });

  test("pages that line their content up stay as they are until they are converted", () => {
    const old = createStarterProject();
    const kept = unifyProject(old).screens[0].root;
    expect(kept.layout.mode).toBeUndefined();
    const sizes = (frame: FrameNode): ReturnType<Parameters<typeof pageToWaku>[1]> => ({
      frame: { w: 1280, h: 500 },
      outer: { w: 1280, h: 500 },
      children: Object.fromEntries(frame.children.map((child, index) => [child.id, { x: 0, y: index * 100, w: 1280, h: 100, rotation: 0 }])),
    });
    const byId = new Map<string, FrameNode>();
    const visit = (node: LayoutNode) => {
      if (node.kind !== "frame") return;
      byId.set(node.id, node);
      node.children.forEach(visit);
    };
    visit(old.screens[0].root);
    const { root } = pageToWaku(old.screens[0], (id) => sizes(byId.get(id)!));
    expect(root).toMatchObject({ layout: { mode: "free" }, height: { mode: "fixed", value: 500 } });
    const check = (node: LayoutNode) => {
      if (node.kind === "module") expect(node.content).toBe(true);
      if (node.kind === "frame") {
        expect(isWaku(node)).toBe(true);
        node.children.forEach(check);
      }
    };
    root.children.forEach(check);
  });
});

test("names count up; empty waku are counted only when nothing of them shows", () => {
  const coloured = waku(0, 0, 10, 10, "枠 1");
  coloured.style = { ...coloured.style, background: "#fff" };
  const project = siteWith([coloured, waku(0, 0, 10, 10, "枠 2"), fillWithModule(waku(0, 0, 10, 10, "x"), def("logo"))]);
  expect(nextWakuName(project.screens[0].root)).toBe("枠 3");
  expect(countEmptySlots(project)).toBe(1);
});
