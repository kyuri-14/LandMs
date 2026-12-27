// SPDX-License-Identifier: AGPL-3.0-or-later
//
// E-book projects: every screen is one page of a fixed size.

import { createBlankProject, createFrame, createRoot } from "./project";
import { cloneWithNewIds, newBookId, newId } from "./tree";
import type { BookSettings, FrameNode, Project, Screen } from "./types";

export type PageSize = { id: string; label: string; w: number; h: number };

/** 96 px = 1 inch, so paper sizes keep their real size when printed. */
export const pageSizes: PageSize[] = [
  { id: "ebook", label: "電子書籍 3:4", w: 768, h: 1024 },
  { id: "phone", label: "スマホ 9:16", w: 540, h: 960 },
  { id: "b6", label: "B6", w: 484, h: 688 },
  { id: "a5", label: "A5", w: 559, h: 794 },
  { id: "a4", label: "A4", w: 794, h: 1123 },
  { id: "square", label: "正方形", w: 800, h: 800 },
  { id: "slide", label: "横長 16:9", w: 1280, h: 720 },
];

export function createBookSettings(direction: BookSettings["direction"] = "ltr"): BookSettings {
  return { identifier: newBookId(), author: "", publisher: "", direction, spread: false, cover: "" };
}

/** A free-layout root of exactly one page. */
export function createPageRoot(h: number): FrameNode {
  const root = createRoot();
  const free = createFrame("free");
  return {
    ...root,
    name: "ページ",
    layout: free.layout,
    height: { mode: "fixed", value: h },
    style: { ...root.style, background: "#ffffff", clip: true },
  };
}

export function createPage(w: number, h: number, name: string): Screen {
  return { id: newId("s"), name, icon: "custom", canvasWidth: w, canvasHeight: h, minWidth: null, maxWidth: null, root: createPageRoot(h) };
}

export function createBookProject(size: { w: number; h: number }, direction: BookSettings["direction"], title = "Untitled"): Project {
  const blank = createBlankProject();
  return {
    ...blank,
    name: title,
    head: { ...blank.head, title },
    variables: { ...blank.variables, colorPaper: "#ffffff" },
    screens: [createPage(size.w, size.h, "表紙")],
    book: createBookSettings(direction),
  };
}

export function pageTitle(screen: Screen, index: number): string {
  return screen.name.trim() || `${index + 1}ページ`;
}

/** Add a blank page (or a copy of `source`) after the page with `afterId`. */
export function insertPage(project: Project, afterId: string, copy: boolean): { project: Project; id: string } {
  const index = Math.max(0, project.screens.findIndex((screen) => screen.id === afterId));
  const current = project.screens[index];
  const page = createPage(current.canvasWidth, current.canvasHeight, "");
  if (copy) {
    page.root = cloneWithNewIds(current.root);
    page.name = current.name ? `${current.name} のコピー` : "";
  }
  const screens = [...project.screens.slice(0, index + 1), page, ...project.screens.slice(index + 1)];
  return { project: { ...project, screens }, id: page.id };
}

export function movePage(project: Project, id: string, to: number): Project {
  const from = project.screens.findIndex((screen) => screen.id === id);
  if (from < 0 || to < 0 || to >= project.screens.length || to === from) return project;
  const screens = [...project.screens];
  const [page] = screens.splice(from, 1);
  screens.splice(to, 0, page);
  return { ...project, screens };
}

/** Give every page a new size. Contents keep their position and size. */
export function resizePages(project: Project, w: number, h: number): Project {
  return {
    ...project,
    screens: project.screens.map((screen) => ({
      ...screen,
      canvasWidth: w,
      canvasHeight: h,
      root: screen.root.layout.mode === "free" ? { ...screen.root, height: { mode: "fixed" as const, value: h } } : screen.root,
    })),
  };
}
