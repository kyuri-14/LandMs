// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How well a module suits a region. The editor draws every candidate at the
// region's real size (editor/measure.ts) and passes the measurements here, so
// imported Foling modules are judged exactly like the built-in ones.

export type FitMeasurement = {
  /** Size the content takes when nothing limits its height (and, for `w`, its width). */
  natural: { w: number; h: number };
  /** The content sticks out when the module is stretched to the region. */
  overflows: boolean;
  /** Share of the region covered by pictures or video (0–1). */
  media: number;
  /** Largest content scale (≤ 1) at which nothing sticks out, or null. */
  scale: number | null;
};

export type Fit = { score: number; label: string; level: "great" | "good" | "loose" | "shrink" | "bad"; scale: number };

export function rateFit(region: { w: number; h: number }, m: FitMeasurement): Fit {
  if (m.overflows) {
    if (m.scale === null) return { score: 0, label: "はみ出す", level: "bad", scale: 1 };
    return { score: Math.round(20 + 35 * m.scale), label: `中身を${Math.round(m.scale * 100)}%に縮小`, level: "shrink", scale: m.scale };
  }
  const width = Math.min(1, m.natural.w / Math.max(1, region.w));
  const height = Math.min(1, m.natural.h / Math.max(1, region.h));
  const coverage = Math.max(m.media, width * height);
  const score = Math.round(40 + 60 * Math.sqrt(Math.min(1, coverage)));
  if (score >= 82) return { score, label: "ぴったり", level: "great", scale: 1 };
  if (score >= 66) return { score, label: "合う", level: "good", scale: 1 };
  return { score, label: "余白が多め", level: "loose", scale: 1 };
}
