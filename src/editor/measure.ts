// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Draws modules in a hidden iframe at the size of a region to see how well
// they fit. No scripts run in it.

import { rateFit, type Fit, type FitMeasurement } from "../core/fit";
import { buildHtflTree } from "../core/htfl";
import { DEFAULT_BOX, safeArea } from "../core/masks";
import { createFrame, createModuleInstance, createRoot, withModule } from "../core/project";
import type { AxisSize, FolingModuleDef, ModuleNode, Project, SlotSettings } from "../core/types";
import { assetResolver, renderWeb } from "../core/web";
import { fillSlot } from "./placementOps";

export type PageCode = { css: string; body: string };

export type RegionSize = { w: number; h: number; slot: SlotSettings };

const fixed = (value: number): AxisSize => ({ mode: "fixed", value });
const hug: AxisSize = { mode: "hug", value: 0 };

/** One module alone on a page of the given size, as HTML and CSS. */
function moduleCode(project: Project, def: FolingModuleDef, node: ModuleNode, w: number, h: number): PageCode {
  const registered = withModule(project, def);
  const root = createRoot([node]);
  root.layout = { ...createFrame("free").layout };
  root.style = { ...root.style, background: "transparent" };
  const screen = { id: "fit", name: "fit", icon: "custom" as const, canvasWidth: w, canvasHeight: h, minWidth: null, maxWidth: null, root };
  const single: Project = { ...registered, screens: [screen], book: undefined };
  const tree = buildHtflTree(single, { resolveAsset: assetResolver(project) });
  const code = renderWeb(single, tree, { scripts: false, inline: true });
  return { css: code.css, body: code.body };
}

const at = (w: number, h: number) => ({ x: 0, y: 0, w, h, rotation: 0, flipX: false, flipY: false, horizontal: "left" as const, vertical: "top" as const, pw: w, ph: h });

/** How the module looks once it is put into the region (for thumbnails). */
export function moduleInRegion(project: Project, def: FolingModuleDef, region: RegionSize, scale = 1): PageCode {
  const slot = { ...createFrame("column"), width: fixed(region.w), height: fixed(region.h), slot: region.slot, place: at(region.w, region.h) };
  return moduleCode(project, def, fillSlot(slot, createModuleInstance(def), scale), region.w, region.h);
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
  const area = safeArea(region.slot.shape, region.w, region.h);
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

/** All candidates, best fit first. */
export function rankModules(project: Project, defs: FolingModuleDef[], region: RegionSize, viewport: number): RatedModule[] {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.tabIndex = -1;
  // Modules may use `vw`: measure with the width of the page being edited.
  iframe.style.cssText = `position:fixed;left:-20000px;top:0;width:${viewport}px;height:800px;border:0;visibility:hidden`;
  document.body.appendChild(iframe);
  try {
    const doc = iframe.contentDocument!;
    return defs
      .map((def) => {
        try {
          return { def, fit: rateFit(region, measureModule(doc, project, def, region)) };
        } catch {
          return { def, fit: { score: 0, label: "測れません", level: "bad" as const, scale: 1 } };
        }
      })
      .sort((a, b) => b.fit.score - a.fit.score);
  } finally {
    iframe.remove();
  }
}
