// SPDX-License-Identifier: AGPL-3.0-or-later
//
// "Which module goes here?" — every module drawn in the selected region, best
// fit first. Also the small still-page frame used for page thumbnails.

import { FileInput, PackagePlus, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { builtinByName, builtinModules } from "../core/builtins";
import type { FolingModuleDef, Project } from "../core/types";
import { moduleInRegion, rankModules, writePage, type PageCode, type RatedModule, type RegionSize } from "./measure";

/** A still, non-interactive picture of a page: real HTML in a scaled iframe. */
export function PageThumb({ code, w, h, width, maxHeight }: { code: PageCode; w: number; h: number; width: number; maxHeight: number }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const scale = Math.min(width / w, maxHeight / h);
  useEffect(() => {
    const doc = ref.current?.contentDocument;
    if (doc) writePage(doc, code);
  }, [code]);
  return (
    <span className="page-thumb" style={{ width: w * scale, height: h * scale }}>
      <iframe ref={ref} title="" aria-hidden tabIndex={-1} style={{ width: w, height: h, transform: `scale(${scale})` }} />
    </span>
  );
}

const SHOWN = 6;

function Candidate({ project, region, item, current, onPick }: { project: Project; region: RegionSize; item: RatedModule; current: boolean; onPick: (def: FolingModuleDef, scale: number) => void }) {
  const code = useMemo(() => moduleInRegion(project, item.def, region, item.fit.scale), [project, item, region]);
  const label = builtinByName[item.def.name]?.label ?? item.def.name;
  return (
    <button className={`fit-card ${current ? "active" : ""}`} aria-pressed={current} onClick={() => onPick(item.def, item.fit.scale)} title={`「${label}」をこの枠に入れる`}>
      <PageThumb code={code} w={region.w} h={region.h} width={124} maxHeight={96} />
      <strong>{label}</strong>
      <small className={`fit-${item.fit.level}`}>{item.fit.label}</small>
    </button>
  );
}

type Props = {
  project: Project;
  region: RegionSize;
  viewport: number;
  /** Module that is in the waku now. */
  current?: string;
  onPick: (def: FolingModuleDef, scale: number) => void;
  onImport: () => void;
  onExportStarter: () => void;
};

export function ModulePicker({ project, region, viewport, current, onPick, onImport, onExportStarter }: Props) {
  const { w, h } = region;
  // The same numbers mean the same region: do not measure again for a new object.
  const outline = JSON.stringify(region.slot);
  const stable = useMemo<RegionSize>(() => ({ w, h, slot: JSON.parse(outline) as RegionSize["slot"] }), [w, h, outline]);
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const [ranked, setRanked] = useState<RatedModule[] | null>(null);
  const defs = useMemo(
    () => [
      ...builtinModules.filter((module) => module.def.name !== "spacer").map((module) => module.def),
      ...Object.values(project.modules).filter((entry) => entry.source === "imported").map((entry) => entry.def),
    ],
    [project.modules],
  );
  const latest = useRef(project);
  latest.current = project;

  useEffect(() => {
    setRanked(null);
    // Let the panel appear first, and measure once when a handle is dragged or a number typed.
    const timer = window.setTimeout(() => setRanked(rankModules(latest.current, defs, stable, viewport)), 60);
    return () => window.clearTimeout(timer);
  }, [defs, stable, viewport]);

  const q = query.trim().toLowerCase();
  const found = (ranked ?? []).filter(({ def }) => {
    const builtin = builtinByName[def.name];
    return !q || `${def.name}${builtin?.label ?? ""}${builtin?.description ?? ""}`.toLowerCase().includes(q);
  });
  const shown = all || q ? found : found.slice(0, SHOWN);

  return (
    <div className="module-picker">
      <label className="search-box">
        <Search size={13} />
        <input value={query} placeholder="モジュールを探す" onChange={(event) => setQuery(event.target.value)} />
      </label>
      {ranked === null ? (
        <p className="field-help">この枠に合うか確かめています…</p>
      ) : (
        <div className="fit-grid">
          {shown.map((item) => (
            <Candidate key={item.def.name} project={project} region={stable} item={item} current={item.def.name === current} onPick={onPick} />
          ))}
        </div>
      )}
      {ranked && !found.length && <p className="field-help">「{query}」に当てはまるモジュールはありません。</p>}
      {ranked && !q && found.length > SHOWN && (
        <button className="link-button" onClick={() => setAll((value) => !value)}>
          {all ? "合うものだけ表示" : `すべて表示（${found.length}）`}
        </button>
      )}
      <div className="picker-foot">
        <p className="field-help">合うものがないときは、Foling で作って読み込めます。</p>
        <div className="button-row">
          <button className="ghost-button small" onClick={onExportStarter} title="この枠の大きさに合わせた、Foling 用の空のモジュールを書き出します">
            <PackagePlus size={13} />
            ひな形を書き出す
          </button>
          <button className="ghost-button small" onClick={onImport}>
            <FileInput size={13} />
            読み込む
          </button>
        </div>
      </div>
    </div>
  );
}
