// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Draws modules in a hidden iframe at the size of a region to see how well
// they fit. No scripts run in it.

import { rateFit, type Fit, type FitMeasurement } from "../core/fit";
import { buildHtflTree } from "../core/htfl";
import { DEFAULT_BOX, isMediaModule, safeArea } from "../core/masks";
import { createModuleInstance, withModule } from "../core/project";
import type { AxisSize, FolingModuleDef, LayoutNode, Project, SlotSettings } from "../core/types";
import { createPageFrame, createWaku, fillWithModule } from "../core/waku";
import { assetResolver, renderWeb } from "../core/web";

export type PageCode = { css: string; body: string };

export type RegionSize = { w: number; h: number; slot: SlotSettings };

const fixed = (value: number): AxisSize => ({ mode: "fixed", value });
const hug: AxisSize = { mode: "hug", value: 0 };

/** One module alone on a page of the given size, as HTML and CSS. */
function moduleCode(project: Project, def: FolingModuleDef, node: LayoutNode, w: number, h: number): PageCode {
  const registered = withModule(project, def);
  const root = { ...createPageFrame(h, "transparent"), children: [node] };
  const screen = { id: "fit", name: "fit", icon: "custom" as const, canvasWidth: w, canvasHeight: h, minWidth: null, maxWidth: null, root };
  const single: Project = { ...registered, screens: [screen], book: undefined };
  const tree = buildHtflTree(single, { resolveAsset: assetResolver(project) });
  const code = renderWeb(single, tree, { scripts: false, inline: true });
  return { css: code.css, body: code.body };
}

const at = (w: number, h: number) => ({ x: 0, y: 0, w, h, rotation: 0, flipX: false, flipY: false, horizontal: "left" as const, vertical: "top" as const, pw: w, ph: h });

/** How the module looks once it is put into the region (for thumbnails). */
export function moduleInRegion(project: Project, def: FolingModuleDef, region: RegionSize, scale = 1): PageCode {
  const frame = createWaku("枠", { x: 0, y: 0, w: region.w, h: region.h }, region, region.slot);
  return moduleCode(project, def, fillWithModule(frame, def, scale), region.w, region.h);
}

export function writePage(doc: Document, code: PageCode): void {
  if (!doc.getElementById("page")) {
    doc.open();
    doc.write('<!DOCTYPE html><html><head><meta charset="utf-8"><style id="page"></style><style>html,body{overflow:hidden!important;background:transparent!important}.lm-screen{min-height:0!important}</style></head><body></body></html>');
    doc.close();
  }
  doc.getElementById("page")!.textContent = code.css;
  doc.body.innerHTML = code.body;
}

const SCALES = [0.9, 0.8, 0.7, 0.6, 0.5];

function measureModule(doc: Document, project: Project, def: FolingModuleDef, region: RegionSize): FitMeasurement {
  const area = safeArea(region.slot, region.w, region.h);
  const w = Math.max(1, Math.round(area.w));
  const h = Math.max(1, Math.round(area.h));
  const draw = (width: AxisSize, height: AxisSize, scale = 1): HTMLElement => {
    const node = createModuleInstance(def, { width, height, place: at(w, h), box: { ...DEFAULT_BOX, scale } });
    writePage(doc, moduleCode(project, def, node, w, h));
    return doc.querySelector<HTMLElement>(".lm-box")!;
  };
  const sticksOut = (box: HTMLElement) => box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1;

  const naturalWidth = draw(hug, hug).offsetWidth;
  const naturalHeight = draw(fixed(w), hug).offsetHeight;
  const stretched = draw(fixed(w), fixed(h));
  const overflows = sticksOut(stretched);
  let media = 0;
  stretched.querySelectorAll<HTMLElement>("img, video, picture, iframe, canvas").forEach((element) => {
    const rect = element.getBoundingClientRect();
    const width = Math.min(w, rect.right) - Math.max(0, rect.left);
    const height = Math.min(h, rect.bottom) - Math.max(0, rect.top);
    if (width > 0 && height > 0) media += (width * height) / (w * h);
  });
  let scale: number | null = null;
  if (overflows) {
    for (const candidate of SCALES) {
      if (!sticksOut(draw(fixed(w), fixed(h), candidate))) {
        scale = candidate;
        break;
      }
    }
  }
  return { natural: { w: naturalWidth, h: naturalHeight }, overflows, media: Math.min(1, media), scale };
}

export type RatedModule = { def: FolingModuleDef; fit: Fit };

function withHiddenPage<T>(viewport: number, use: (doc: Document) => T): T {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.tabIndex = -1;
  // Modules may use `vw`: measure with the width of the page being edited.
  iframe.style.cssText = `position:fixed;left:-20000px;top:0;width:${viewport}px;height:800px;border:0;visibility:hidden`;
  document.body.appendChild(iframe);
  try {
    return use(iframe.contentDocument!);
  } finally {
    iframe.remove();
  }
}

/** A good size for a new waku that holds this module: as large as the module wants to be, within limits. */
export function naturalSize(project: Project, def: FolingModuleDef, viewport: number, limit: { w: number; h: number }): { w: number; h: number } {
  return withHiddenPage(viewport, (doc) => {
    const draw = (width: AxisSize) => {
      const node = createModuleInstance(def, { width, height: hug, place: at(limit.w, limit.h), box: { ...DEFAULT_BOX } });
      writePage(doc, moduleCode(project, def, node, limit.w, limit.h));
      return doc.querySelector<HTMLElement>(".lm-box")!;
    };
    const w = Math.ceil(Math.min(limit.w, Math.max(40, draw(hug).offsetWidth + 1)));
    const natural = Math.ceil(draw(fixed(w)).offsetHeight);
    const media = isMediaModule(def.snapshot);
    const h = Math.min(limit.h, Math.max(24, media ? Math.max(natural, Math.round(w * 0.6)) : natural));
    return { w, h };
  });
}

/** All candidates, best fit first. */
export function rankModules(project: Project, defs: FolingModuleDef[], region: RegionSize, viewport: number): RatedModule[] {
  return withHiddenPage(viewport, (doc) =>
    defs
      .map((def) => {
        try {
          return { def, fit: rateFit(region, measureModule(doc, project, def, region)) };
        } catch {
          return { def, fit: { score: 0, label: "測れません", level: "bad" as const, scale: 1 } };
        }
      })
      .sort((a, b) => b.fit.score - a.fit.score),
  );
}
