// SPDX-License-Identifier: AGPL-3.0-or-later
//
// New websites and the sample, built from waku on pages of a fixed size.

import { builtinByName } from "./builtins";
import { createBlankProject, registerUsedBuiltins } from "./project";
import { createShape } from "./shapes";
import { newId } from "./tree";
import type { FrameNode, LayoutNode, MaskKind, Project, Screen, ShapeNode } from "./types";
import { createPageFrame, createWaku, fillWithModule, windowHeight, type Rect, type Size } from "./waku";

export type SiteSize = { id: string; label: string; w: number; h: number };

export const siteSizes: SiteSize[] = [
  { id: "long", label: "パソコン 縦長", w: 1280, h: 2400 },
  { id: "window", label: "パソコン 1画面", w: 1280, h: 800 },
  { id: "phone", label: "スマホ 縦長", w: 390, h: 2400 },
  { id: "phone-window", label: "スマホ 1画面", w: 390, h: 844 },
];

export function createSitePage(name: string, w: number, h: number): Screen {
  return { id: newId("s"), name, icon: w < 600 ? "mobile" : w < 1000 ? "tablet" : "desktop", canvasWidth: w, canvasHeight: windowHeight(w, h), minWidth: null, maxWidth: null, root: createPageFrame(h, "#f2f0e9") };
}

export function createSiteProject(w = 1280, h = 2400): Project {
  return { ...createBlankProject(), screens: [createSitePage(w < 600 ? "Mobile" : "Desktop", w, h)] };
}

type Look = { shape?: MaskKind; radius?: number; background?: string; color?: string; anchor?: string };

/** A small sample that shows overlapping, waku in waku and outlines. */
export function createSampleProject(): Project {
  const page = (screen: Screen, build: (tools: { waku: (name: string, box: Rect, module: string | null, look?: Look, inner?: (size: Size) => LayoutNode[], frame?: Size) => FrameNode; text: (content: string, x: number, y: number, size: number, frame?: Size) => ShapeNode }) => LayoutNode[]): Screen => {
    const size = { w: screen.canvasWidth, h: screen.root.height.value };
    const waku = (name: string, box: Rect, module: string | null, look: Look = {}, inner?: (size: Size) => LayoutNode[], frame = size): FrameNode => {
      const base = createWaku(name, box, frame, { shape: look.shape ?? "none", radius: look.radius ?? 0 }, frame === size);
      base.anchor = look.anchor ?? "";
      base.style = { ...base.style, background: look.background ?? "transparent", color: look.color ?? "inherit" };
      const filled = module ? fillWithModule(base, builtinByName[module].def) : base;
      return inner ? { ...filled, children: [...filled.children, ...inner({ w: box.w, h: box.h })] } : filled;
    };
    const text = (content: string, x: number, y: number, fontSize: number, frame = size): ShapeNode => {
      const shape = createShape("text", { name: content.split("\n")[0] });
      const lines = content.split("\n");
      return {
        ...shape,
        text: { ...shape.text, content, tag: fontSize > 30 ? "h2" : "p", fontSize, fontWeight: fontSize > 30 ? 800 : 500, lineHeight: fontSize > 30 ? 1.1 : 1.7 },
        place: { x, y, w: Math.round(Math.max(...lines.map((line) => line.length)) * fontSize * 0.6), h: Math.round(lines.length * fontSize * (fontSize > 30 ? 1.1 : 1.7)), rotation: 0, flipX: false, flipY: false, horizontal: "left", vertical: "top", pw: frame.w, ph: frame.h },
      };
    };
    return { ...screen, root: { ...screen.root, children: build({ waku, text }) } };
  };

  const desktop = page({ ...createSitePage("Desktop", 1280, 2000), minWidth: 641 }, ({ waku, text }) => [
    waku("丸い背景", { x: 700, y: 130, w: 460, h: 460 }, null, { shape: "ellipse", background: "#5268ff" }),
    waku("ロゴ", { x: 40, y: 24, w: 330, h: 44 }, "logo"),
    waku("ナビ", { x: 460, y: 30, w: 420, h: 32 }, "nav"),
    waku("見出し", { x: 40, y: 150, w: 700, h: 420 }, "hero"),
    waku("写真", { x: 830, y: 210, w: 390, h: 390 }, "carousel", { shape: "arch" }),
    waku("緑の札", { x: 690, y: 470, w: 200, h: 200 }, null, { shape: "star", background: "#c7ff5e" }),
    waku("サービス", { x: 0, y: 740, w: 1280, h: 560 }, null, { background: "#dfe5d8", anchor: "work" }, (size) => [
      text("Three ways we help", 40, 60, 44, size),
      waku("カード", { x: 40, y: 170, w: 1200, h: 330 }, "cards", {}, undefined, size),
    ]),
    waku("お問い合わせ", { x: 0, y: 1300, w: 1280, h: 560 }, null, { background: "#c7ff5e", anchor: "contact" }, (size) => [
      text("Let’s make\nsomething useful.", 40, 80, 40, size),
      waku("フォーム", { x: 660, y: 70, w: 560, h: 420 }, "form", {}, undefined, size),
    ]),
    waku("フッター", { x: 0, y: 1860, w: 1280, h: 140 }, null, { background: "#17201d", color: "#f2f0e9" }, (size) => [
      waku("SNS", { x: 40, y: 50, w: 400, h: 40 }, "social", {}, undefined, size),
      waku("著作権", { x: 880, y: 50, w: 360, h: 40 }, "copyright", {}, undefined, size),
    ]),
  ]);

  const mobile = page({ ...createSitePage("Mobile", 390, 2400), maxWidth: 640 }, ({ waku, text }) => [
    waku("丸い背景", { x: 130, y: 560, w: 240, h: 240 }, null, { shape: "ellipse", background: "#5268ff" }),
    waku("ロゴ", { x: 20, y: 18, w: 230, h: 44 }, "logo"),
    waku("メニュー", { x: 322, y: 16, w: 48, h: 48 }, "hamburger"),
    waku("見出し", { x: 20, y: 90, w: 350, h: 430 }, "hero"),
    waku("写真", { x: 40, y: 600, w: 260, h: 260 }, "carousel", { shape: "arch" }),
    waku("サービス", { x: 0, y: 910, w: 390, h: 860 }, null, { background: "#dfe5d8", anchor: "work" }, (size) => [
      text("How we help", 20, 40, 34, size),
      waku("カード", { x: 20, y: 110, w: 350, h: 730 }, "cards", {}, undefined, size),
    ]),
    waku("お問い合わせ", { x: 0, y: 1770, w: 390, h: 510 }, null, { background: "#c7ff5e", anchor: "contact" }, (size) => [waku("フォーム", { x: 20, y: 40, w: 350, h: 430 }, "form", {}, undefined, size)]),
    waku("フッター", { x: 0, y: 2280, w: 390, h: 120 }, null, { background: "#17201d", color: "#f2f0e9" }, (size) => [waku("著作権", { x: 20, y: 44, w: 350, h: 32 }, "copyright", {}, undefined, size)]),
  ]);

  return registerUsedBuiltins({
    ...createBlankProject(),
    name: "North Studio",
    head: { title: "NORTH/STUDIO", description: "ブランド、デジタル、空間のデザインスタジオ", lang: "ja", themeColor: "#17201d" },
    screens: [desktop, mobile],
  });
}
