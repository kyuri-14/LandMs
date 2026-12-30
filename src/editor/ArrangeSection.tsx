// SPDX-License-Identifier: AGPL-3.0-or-later
// Align panel: line up, distribute, set exact gaps.

import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignHorizontalDistributeEnd,
  AlignHorizontalDistributeStart,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  AlignVerticalDistributeEnd,
  AlignVerticalDistributeStart,
  AlignVerticalSpaceAround,
} from "lucide-react";
import { useState } from "react";
import type { Axis, Edge } from "./arrange";
import { Field, NumberInput, Section, Segmented } from "./fields";

export type AlignTarget = "selection" | "key" | "frame";
export type Arrangement = { type: "align"; edge: Edge } | { type: "distribute"; edge: Edge } | { type: "space"; axis: Axis; gap?: number };

type Entry = { edge: Edge; icon: typeof AlignStartVertical; title: string };

const alignEntries: Entry[] = [
  { edge: "left", icon: AlignStartVertical, title: "左揃え" },
  { edge: "hcenter", icon: AlignCenterVertical, title: "左右の中央揃え" },
  { edge: "right", icon: AlignEndVertical, title: "右揃え" },
  { edge: "top", icon: AlignStartHorizontal, title: "上揃え" },
  { edge: "vcenter", icon: AlignCenterHorizontal, title: "上下の中央揃え" },
  { edge: "bottom", icon: AlignEndHorizontal, title: "下揃え" },
];

const distributeEntries: Entry[] = [
  { edge: "left", icon: AlignHorizontalDistributeStart, title: "左端を等間隔に" },
  { edge: "hcenter", icon: AlignHorizontalDistributeCenter, title: "左右の中央を等間隔に" },
  { edge: "right", icon: AlignHorizontalDistributeEnd, title: "右端を等間隔に" },
  { edge: "top", icon: AlignVerticalDistributeStart, title: "上端を等間隔に" },
  { edge: "vcenter", icon: AlignVerticalDistributeCenter, title: "上下の中央を等間隔に" },
  { edge: "bottom", icon: AlignVerticalDistributeEnd, title: "下端を等間隔に" },
];

export function AlignButtons({ onArrange }: { onArrange: (action: Arrangement) => void }) {
  return (
    <div className="icon-row">
      {alignEntries.map(({ edge, icon: Icon, title }) => (
        <button key={edge} onClick={() => onArrange({ type: "align", edge })} title={title} aria-label={title}>
          <Icon size={14} />
        </button>
      ))}
    </div>
  );
}

export function ArrangeSection({ count, target, onTarget, onArrange }: { count: number; target: AlignTarget; onTarget: (target: AlignTarget) => void; onArrange: (action: Arrangement) => void }) {
  const [gap, setGap] = useState(24);
  // Two things have no room between the outer ones to share out, unless the page gives it.
  const canShare = count > 2 || target === "frame";
  return (
    <>
      <Section title="整列">
        <Field label="基準">
          <Segmented<AlignTarget>
            value={target}
            onChange={onTarget}
            options={[
              { value: "selection", label: "選択範囲", title: "選んだもの全体の端・中央にそろえる" },
              { value: "key", label: "キー", title: "1つを動かさず、ほかをそれにそろえる（キーオブジェクト）" },
              { value: "frame", label: "ページ・枠", title: "ページ、または入っている枠にそろえる" },
            ]}
          />
        </Field>
        <Field label="そろえる">
          <AlignButtons onArrange={onArrange} />
        </Field>
        {target === "key" && <p className="field-help">太い線のものは動きません。選んだものの中から別のものをクリックすると、基準を変えられます。</p>}
      </Section>
      <Section title="等間隔に並べる">
        <Field label="すき間">
          <div className="icon-row">
            <button disabled={!canShare} onClick={() => onArrange({ type: "space", axis: "x" })} title="左右のすき間を等しく" aria-label="左右のすき間を等しく">
              <AlignHorizontalSpaceAround size={14} />
            </button>
            <button disabled={!canShare} onClick={() => onArrange({ type: "space", axis: "y" })} title="上下のすき間を等しく" aria-label="上下のすき間を等しく">
              <AlignVerticalSpaceAround size={14} />
            </button>
          </div>
        </Field>
        <Field label="間隔を指定">
          <div className="inline-pair">
            <NumberInput value={gap} min={-5000} max={5000} onChange={setGap} />
            <div className="icon-row">
              <button onClick={() => onArrange({ type: "space", axis: "x", gap })} title={`左右に ${gap}px あけて並べる`} aria-label="指定した間隔で左右に並べる">
                <AlignHorizontalSpaceAround size={14} />
              </button>
              <button onClick={() => onArrange({ type: "space", axis: "y", gap })} title={`上下に ${gap}px あけて並べる`} aria-label="指定した間隔で上下に並べる">
                <AlignVerticalSpaceAround size={14} />
              </button>
            </div>
          </div>
        </Field>
        <Field label="端・中央">
          <div className="icon-row">
            {distributeEntries.map(({ edge, icon: Icon, title }) => (
              <button key={edge} disabled={!canShare} onClick={() => onArrange({ type: "distribute", edge })} title={title} aria-label={title}>
                <Icon size={14} />
              </button>
            ))}
          </div>
        </Field>
        <p className="field-help">{canShare ? "いちばん端の2つは動かず、間のものが等間隔になります。" : "等間隔にするには3つ以上選びます。2つのときは間隔を指定できます。"}</p>
      </Section>
    </>
  );
}
