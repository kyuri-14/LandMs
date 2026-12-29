// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Layout templates: a page or section divided into empty regions ("slots").
// Each region is a freely placed frame, so it can still be moved, resized and
// reshaped before or after a module is put into it.

import { px, isFree } from "./layout";
import { createFrame } from "./project";
import type { FolingModuleDef, FrameNode, MaskKind, Placement, SlotSettings } from "./types";

export type Cell = {
  name: string;
  /** Column, row, column span, row span on the template's grid (from 0). */
  at: [number, number, number, number];
  shape?: MaskKind;
  /** Ignore the outer margin (full-bleed photos, header bands). */
  bleed?: boolean;
};

export type LayoutTemplate = {
  id: string;
  label: string;
  orientation: "landscape" | "portrait" | "any";
  cols: number;
  rows: number;
  /** Outer margin and gap as a share of the shorter side. */
  margin: number;
  gap: number;
  cells: Cell[];
  /** A layout the user made: exact regions on a w × h area, used instead of the grid. */
  drawn?: { w: number; h: number; regions: Region[] };
};

export const layoutTemplates: LayoutTemplate[] = [
  { id: "single", label: "1つを大きく", orientation: "any", cols: 1, rows: 1, margin: 0.08, gap: 0, cells: [{ name: "メイン", at: [0, 0, 1, 1] }] },
  { id: "full", label: "余白なし全面", orientation: "any", cols: 1, rows: 1, margin: 0, gap: 0, cells: [{ name: "全面", at: [0, 0, 1, 1] }] },
  // ---- landscape: site sections, slides
  {
    id: "photo-text", label: "写真＋文章", orientation: "landscape", cols: 12, rows: 6, margin: 0.09, gap: 0.05,
    cells: [{ name: "写真", at: [0, 0, 7, 6] }, { name: "見出し", at: [7, 0, 5, 2] }, { name: "本文", at: [7, 2, 5, 3] }, { name: "ボタン", at: [7, 5, 3, 1] }],
  },
  {
    id: "text-circle", label: "文章＋円", orientation: "landscape", cols: 12, rows: 6, margin: 0.09, gap: 0.05,
    cells: [{ name: "見出し", at: [0, 0, 7, 2] }, { name: "本文", at: [0, 2, 6, 3] }, { name: "ボタン", at: [0, 5, 3, 1] }, { name: "円", at: [7, 0, 5, 6], shape: "ellipse" }],
  },
  {
    id: "thirds", label: "3つ並べる", orientation: "landscape", cols: 3, rows: 4, margin: 0.09, gap: 0.05,
    cells: [{ name: "見出し", at: [0, 0, 3, 1] }, { name: "左", at: [0, 1, 1, 3], shape: "rounded" }, { name: "中央", at: [1, 1, 1, 3], shape: "rounded" }, { name: "右", at: [2, 1, 1, 3], shape: "rounded" }],
  },
  {
    id: "bento", label: "大小の組み合わせ", orientation: "landscape", cols: 4, rows: 2, margin: 0.07, gap: 0.035,
    cells: [
      { name: "大", at: [0, 0, 2, 2], shape: "rounded" }, { name: "右上", at: [2, 0, 1, 1], shape: "rounded" }, { name: "右上端", at: [3, 0, 1, 1], shape: "rounded" },
      { name: "右下", at: [2, 1, 2, 1], shape: "rounded" },
    ],
  },
  {
    id: "page-frame", label: "ヘッダー＋2段＋フッター", orientation: "landscape", cols: 12, rows: 10, margin: 0.04, gap: 0.03,
    cells: [{ name: "ロゴ", at: [0, 0, 3, 1] }, { name: "ナビ", at: [6, 0, 6, 1] }, { name: "メイン", at: [0, 1, 8, 8] }, { name: "サイド", at: [8, 1, 4, 8] }, { name: "フッター", at: [0, 9, 12, 1] }],
  },
  {
    id: "circles", label: "円を3つ", orientation: "landscape", cols: 12, rows: 6, margin: 0.09, gap: 0.05,
    cells: [{ name: "左の円", at: [0, 0, 4, 4], shape: "ellipse" }, { name: "中央の円", at: [4, 0, 4, 4], shape: "ellipse" }, { name: "右の円", at: [8, 0, 4, 4], shape: "ellipse" }, { name: "説明", at: [0, 4, 12, 2] }],
  },
  {
    id: "arch-row", label: "アーチの窓", orientation: "landscape", cols: 12, rows: 6, margin: 0.09, gap: 0.05,
    cells: [{ name: "アーチ1", at: [0, 0, 4, 6], shape: "arch" }, { name: "アーチ2", at: [4, 0, 4, 6], shape: "arch" }, { name: "見出し", at: [8, 0, 4, 2] }, { name: "本文", at: [8, 2, 4, 4] }],
  },
  // ---- portrait: book pages, phones
  {
    id: "cover", label: "表紙", orientation: "portrait", cols: 6, rows: 12, margin: 0.09, gap: 0.03,
    cells: [{ name: "タイトル", at: [0, 0, 6, 3] }, { name: "表紙の絵", at: [0, 3, 6, 8] }, { name: "著者名", at: [0, 11, 6, 1] }],
  },
  {
    id: "chapter", label: "見出し＋本文", orientation: "portrait", cols: 6, rows: 12, margin: 0.11, gap: 0.03,
    cells: [{ name: "見出し", at: [0, 0, 6, 2] }, { name: "本文", at: [0, 2, 6, 10] }],
  },
  {
    id: "photo-top", label: "上に写真", orientation: "portrait", cols: 6, rows: 12, margin: 0.09, gap: 0.04,
    cells: [{ name: "写真", at: [0, 0, 6, 6], bleed: true }, { name: "見出し", at: [0, 6, 6, 2] }, { name: "本文", at: [0, 8, 6, 4] }],
  },
  {
    id: "two-columns", label: "2段組", orientation: "portrait", cols: 2, rows: 12, margin: 0.09, gap: 0.05,
    cells: [{ name: "見出し", at: [0, 0, 2, 2] }, { name: "左の段", at: [0, 2, 1, 10] }, { name: "右の段", at: [1, 2, 1, 10] }],
  },
  {
    id: "four-photos", label: "写真4枚", orientation: "portrait", cols: 2, rows: 10, margin: 0.09, gap: 0.03,
    cells: [
      { name: "左上", at: [0, 0, 1, 4] }, { name: "右上", at: [1, 0, 1, 4] }, { name: "左下", at: [0, 4, 1, 4] }, { name: "右下", at: [1, 4, 1, 4] },
      { name: "説明", at: [0, 8, 2, 2] },
    ],
  },
  {
    id: "portrait-circle", label: "円い写真＋文章", orientation: "portrait", cols: 6, rows: 12, margin: 0.1, gap: 0.03,
    cells: [{ name: "円い写真", at: [1, 0, 4, 5], shape: "ellipse" }, { name: "見出し", at: [0, 5, 6, 2] }, { name: "本文", at: [0, 7, 6, 5] }],
  },
];

export type Region = { name: string; x: number; y: number; w: number; h: number; slot: SlotSettings };

const SQUARE: MaskKind[] = ["ellipse"];

/** The regions of a template on a w × h area, in px. */
export function templateRegions(template: LayoutTemplate, w: number, h: number): Region[] {
  if (template.drawn) {
    const sx = w / template.drawn.w;
    const sy = h / template.drawn.h;
    return template.drawn.regions.map((region) => {
      let [x, y, rw, rh] = [region.x * sx, region.y * sy, region.w * sx, region.h * sy];
      // What was round stays round on a page of other proportions.
      if (SQUARE.includes(region.slot.shape) && Math.abs(region.w - region.h) < 1) {
        const side = Math.min(rw, rh);
        x += (rw - side) / 2;
        y += (rh - side) / 2;
        rw = rh = side;
      }
      return { ...region, slot: { ...region.slot }, x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(rw)), h: Math.max(1, Math.round(rh)) };
    });
  }
  const short = Math.min(w, h);
  const margin = Math.round(short * template.margin);
  const gap = Math.round(short * template.gap);
  const colWidth = (w - margin * 2 - gap * (template.cols - 1)) / template.cols;
  const rowHeight = (h - margin * 2 - gap * (template.rows - 1)) / template.rows;
  return template.cells.map((cell) => {
    const [c, r, cs, rs] = cell.at;
    let x = margin + c * (colWidth + gap);
    let y = margin + r * (rowHeight + gap);
    let cw = cs * colWidth + (cs - 1) * gap;
    let ch = rs * rowHeight + (rs - 1) * gap;
    if (cell.bleed) {
      const right = c + cs === template.cols ? w : x + cw;
      const bottom = r + rs === template.rows ? h : y + ch;
      if (c === 0) x = 0;
      if (r === 0) y = 0;
      cw = right - x;
      ch = bottom - y;
    }
    // Circles stay round: centre a square in the region.
    if (cell.shape && SQUARE.includes(cell.shape)) {
      const side = Math.min(cw, ch);
      x += (cw - side) / 2;
      y += (ch - side) / 2;
      cw = side;
      ch = side;
    }
    const round = Math.round;
    return { name: cell.name, x: round(x), y: round(y), w: round(cw), h: round(ch), slot: { shape: cell.shape ?? "none", radius: cell.shape === "rounded" ? Math.max(8, round(short * 0.03)) : 0 } };
  });
}

/** An empty region: a dashed box in the editor, nothing in the exported page. */
export function createSlot(region: Region, frame: { w: number; h: number }, constraints: Pick<Placement, "horizontal" | "vertical"> = { horizontal: "scale", vertical: "scale" }): FrameNode {
  const base = createFrame("column");
  return {
    ...base,
    name: region.name,
    layout: { ...base.layout, gap: 0 },
    width: { mode: "fixed", value: region.w },
    height: { mode: "fixed", value: region.h },
    slot: region.slot,
    place: { x: region.x, y: region.y, w: region.w, h: region.h, rotation: 0, flipX: false, flipY: false, pw: frame.w, ph: frame.h, ...constraints, ...(region.slot.shape === "ellipse" ? { keepRatio: true } : {}) },
  };
}

export function templateSlots(template: LayoutTemplate, w: number, h: number): FrameNode[] {
  return templateRegions(template, w, h).map((region) => createSlot(region, { w, h }));
}

export function regionCount(template: LayoutTemplate): number {
  return template.drawn?.regions.length ?? template.cells.length;
}

/** A free frame of the given size divided by a template. */
export function createTemplateFrame(template: LayoutTemplate, w: number, h: number): FrameNode {
  const frame = createFrame("free", { name: template.label, height: { mode: "fixed", value: Math.round(h) }, children: templateSlots(template, w, h) });
  return frame;
}

/** Templates that suit a w × h area first. */
export function templatesFor(w: number, h: number): LayoutTemplate[] {
  const orientation = h > w ? "portrait" : "landscape";
  const rank = (template: LayoutTemplate) => (template.orientation === orientation ? 0 : template.orientation === "any" ? 1 : 2);
  return [...layoutTemplates].sort((a, b) => rank(a) - rank(b));
}

export function isEmptyFreeFrame(frame: FrameNode): boolean {
  return isFree(frame) && frame.children.length === 0;
}

/** A starting point for making a fitting module in Foling: an empty box of the region's proportions. */
export function slotStarterModule(name: string, w: number, h: number): FolingModuleDef {
  const width = Math.round(w);
  const height = Math.round(h);
  const id = `slot-${width}x${height}`;
  return {
    name: id,
    snapshot: {
      name: "01_div",
      config: { classes: [id] },
      children: [{ name: "01_p", config: { content: `${name}（${width} × ${height}）をここに作る` }, children: [] }],
    },
    css: `/* LandMs の区画「${name.replace(/\*\//g, "")}」（${px(width)} × ${px(height)}）に合わせたひな形 */\n.${id} { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 100%; height: 100%; min-height: ${height}px; padding: 16px; border: 1px dashed currentColor; }`,
  };
}
