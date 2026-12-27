// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "vitest";
import { createBookProject, insertPage, movePage, resizePages } from "../src/core/book";
import { builtinByName } from "../src/core/builtins";
import { epubFiles } from "../src/core/epub";
import { createModuleInstance, createStarterProject, registerUsedBuiltins } from "../src/core/project";
import { parseProject, serializeProject } from "../src/core/projectFile";
import { createShape } from "../src/core/shapes";
import { layoutTemplates, templateSlots } from "../src/core/templates";
import type { LayoutNode, Project } from "../src/core/types";
import { buildWeb } from "../src/core/web";
import { fillSlot } from "../src/editor/placementOps";
import { packEpub } from "../src/platform";

const date = new Date("2026-01-02T03:04:05.678Z");
const slots = templateSlots(layoutTemplates.find((item) => item.id === "cover")!, 768, 1024);
const module = (name: string) => createModuleInstance(builtinByName[name].def);

function book(pages: LayoutNode[][]): Project {
  let project = createBookProject({ w: 768, h: 1024 }, "rtl", "本 <A> & B");
  while (project.screens.length < pages.length) project = insertPage(project, project.screens.at(-1)!.id, false).project;
  return registerUsedBuiltins({ ...project, screens: project.screens.map((screen, index) => ({ ...screen, root: { ...screen.root, children: pages[index] } })) });
}

const read = (project: Project) => {
  const { files, warnings } = epubFiles(project, date);
  return { warnings, files, get: (path: string) => files.find((file) => file.path === path)!.content };
};

describe("pages", () => {
  test("add, copy, move and resize", () => {
    const one = createBookProject({ w: 559, h: 794 }, "ltr");
    const two = insertPage(one, one.screens[0].id, true);
    expect(two.project.screens).toHaveLength(2);
    expect(two.project.screens[1].root.id).not.toBe(one.screens[0].root.id);
    expect(movePage(two.project, two.id, 0).screens[0].id).toBe(two.id);
    expect(movePage(two.project, two.id, 5)).toBe(two.project);
    const big = resizePages(two.project, 794, 1123);
    expect(big.screens.every((screen) => screen.canvasWidth === 794 && screen.root.height.value === 1123)).toBe(true);
  });

  test("the web version shows every page and prints one per sheet", () => {
    const { css, body } = buildWeb(book([[], []]));
    expect(body.match(/class="lm-screen/g)).toHaveLength(2);
    expect(css).toContain("@page { size: 768px 1024px; margin: 0; }");
    expect(css).not.toContain("display: none");
  });

  test("book settings survive saving; sites stay sites", () => {
    const project = book([[fillSlot(slots[0], module("heading"))]]);
    expect(parseProject(serializeProject(project))).toEqual(project);
    expect(parseProject(serializeProject(createStarterProject())).book).toBeUndefined();
  });
});

describe("EPUB", () => {
  test("package lists every file once and every page in order", () => {
    const { files, get } = read(book([[fillSlot(slots[1], module("carousel"))], [fillSlot(slots[1], module("form"))]]));
    expect(files[0]).toEqual({ path: "mimetype", content: "application/epub+zip" });
    const opf = get("OEBPS/content.opf");
    expect(opf).toContain("<dc:title>本 &lt;A&gt; &amp; B</dc:title>");
    expect(opf).toContain('page-progression-direction="rtl"');
    expect(opf).toContain("2026-01-02T03:04:05Z");
    expect(opf).toContain('<meta property="rendition:layout">pre-paginated</meta>');
    expect([...opf.matchAll(/idref="([^"]+)"/g)].map((match) => match[1])).toEqual(["page-001", "page-002"]);
    const listed = [...opf.matchAll(/<item [^>]*href="([^"]+)"/g)].map((match) => match[1]).sort();
    const written = files.map((file) => file.path).filter((path) => path.startsWith("OEBPS/") && !path.endsWith(".opf")).map((path) => path.slice(6)).sort();
    expect(listed).toEqual(written);
    expect(opf).toMatch(/id="page-001"[^>]*properties="scripted"/);
  });

  test("pages are well-formed XHTML with local pictures", () => {
    const { get, warnings } = read(book([[fillSlot(slots[1], module("carousel"))]]));
    const page = get("OEBPS/pages/page-001.xhtml");
    expect(page).toContain('content="width=768, height=1024"');
    expect(page).toMatch(/<img [^>]*src="\.\.\/images\/embedded-1\.svg"[^>]* \/>/);
    expect(page).not.toContain("data:image");
    expect(page).not.toMatch(/ required[ >]/);
    expect(warnings).toEqual([]);
  });

  test("links go to pages of the book; links to nowhere are removed with a warning", () => {
    const link = (href: string) => ({ ...createShape("rect"), href, place: slots[0].place });
    const { get, warnings } = read(book([[link("#page-2"), link("#missing"), link("https://example.com/")], []]));
    const page = get("OEBPS/pages/page-001.xhtml");
    expect(page).toContain('href="page-002.xhtml"');
    expect(page).toContain('href="https://example.com/"');
    expect(page).not.toContain("missing");
    expect(warnings).toHaveLength(1);
  });

  test("online pictures are left out with a warning", () => {
    const shape = createShape("image");
    const { get, warnings } = read(book([[{ ...shape, image: { ...shape.image, src: "https://example.com/a.png" }, place: slots[1].place }]]));
    expect(get("OEBPS/pages/page-001.xhtml")).not.toContain("<img");
    expect(warnings[0]).toContain("https://example.com/a.png");
  });

  test("the archive starts with the uncompressed mimetype", async () => {
    const bytes = await packEpub(read(book([[]])).files);
    const head = new TextDecoder("latin1").decode(bytes.slice(0, 58));
    expect(head.slice(30)).toBe("mimetypeapplication/epub+zip");
  });
});
