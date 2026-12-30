// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Right panel. For a frame: tag, anchor, layout (flex or free), size and style.
// For a module: size, behaviour (params), content / links of every element
// inside it, and its Foling code (editable YAML). For a shape: fill & stroke,
// type settings, image, link. Children of a free frame get a "配置" section
// (position, size, rotation, flip, constraints, alignment, stacking order).

import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignJustify,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  BringToFront,
  FlipHorizontal2,
  FlipVertical2,
  Italic,
  SendToBack,
  Underline,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpToLine,
  Baseline,
  Braces,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  ImagePlus,
  Link2,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { builtinByName, type ModuleParam } from "../core/builtins";
import { configYaml, parseSnapshotYaml, snapshotYaml } from "../core/foling";
import { moduleDefinition, type HtflTree } from "../core/htfl";
import { DEFAULT_PLACEMENT, isFree, isRowDirection } from "../core/layout";
import { DEFAULT_BOX, hasPageOverlay, isMediaModule, maskByKind } from "../core/masks";
import { frameTags } from "../core/project";
import { canSplit, maxSplitGap } from "../core/regions";
import { contentOf, innerSize, isWaku, ownerId, placeWaku, setOutline, setWakuStyle, type Waku } from "../core/waku";
import { shapeLabels } from "../core/shapes";
import { deepClone, duplicateSnapshotChild, findNode, mapSnapshot, moveSnapshotChild, removeSnapshotChild } from "../core/tree";
import type {
  AlignItems,
  AxisSize,
  FlexDirection,
  FolingModuleDef,
  FolingSnapshot,
  FontFamily,
  FrameNode,
  HConstraint,
  Justify,
  LayoutNode,
  ModuleBox,
  ModuleNode,
  Placement,
  Project,
  Screen,
  ShapeNode,
  SizeMode,
  SlotSettings,
  TextSettings,
  VConstraint,
} from "../core/types";
import { assetResolver } from "../core/web";
import { ColorInput, Field, NumberInput, Section, Segmented, Select, TextInput, Toggle } from "./fields";
import { canHaveContent, EDITABLE_ATTRIBUTES, elementLabel, getParam, previewText, setAttribute, setContent, setParam } from "./moduleFields";
import { AlignButtons, ArrangeSection, type AlignTarget, type Arrangement } from "./ArrangeSection";
import { MaskPicker } from "./LayoutDialogs";
import { ModulePicker } from "./Picker";
import type { OrderMove } from "./placementOps";
import type { Selection } from "./store";

type Props = {
  project: Project;
  screen: Screen;
  selection: Selection;
  tree: HtflTree;
  update: (id: string, change: (node: LayoutNode) => LayoutNode, key?: string) => void;
  onSelect: (id: string, path?: number[] | null) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onPickImage: () => Promise<string | null>;
  onExportModule: (node: ModuleNode) => void;
  onShowCode: (path: string) => void;
  onError: (message: string) => void;
  onPageSize: (w: number, h: number) => void;
  onReorder: (move: OrderMove) => void;
  /** Everything selected; more than one shows only what works for all. */
  selectedIds: string[];
  alignTarget: AlignTarget;
  onAlignTarget: (target: AlignTarget) => void;
  onArrange: (action: Arrangement) => void;
  /** Put a module into a waku, in place of what is there. */
  onPlaceModule: (wakuId: string, def: FolingModuleDef, scale: number) => void;
  /** Take the content out and leave the waku. */
  onClearContent: (wakuId: string) => void;
  onOpenTemplates: () => void;
  /** Divide a region into equal parts. */
  onSplitSlot: (slotId: string, direction: "columns" | "rows", count: number, gap: number) => void;
  onPlaceImage: (wakuId: string) => void;
  onImportModules: () => void;
  onExportStarter: (name: string, w: number, h: number) => void;
};

const directionOptions: Array<{ value: FlexDirection; label: React.ReactNode; title: string }> = [
  { value: "row", label: <ArrowRight size={14} />, title: "横に並べる（row）" },
  { value: "column", label: <ArrowDown size={14} />, title: "縦に並べる（column）" },
  { value: "row-reverse", label: <ArrowLeft size={14} />, title: "右から並べる（row-reverse）" },
  { value: "column-reverse", label: <ArrowUp size={14} />, title: "下から並べる（column-reverse）" },
];

const justifyOptions: Array<{ value: Justify; label: string }> = [
  { value: "flex-start", label: "先頭" },
  { value: "center", label: "中央" },
  { value: "flex-end", label: "末尾" },
  { value: "space-between", label: "両端" },
  { value: "space-around", label: "均等(周囲)" },
  { value: "space-evenly", label: "均等" },
];

const alignOptions: Array<{ value: AlignItems; label: React.ReactNode; title: string }> = [
  { value: "flex-start", label: <AlignStartHorizontal size={14} />, title: "先頭に揃える" },
  { value: "center", label: <AlignCenterHorizontal size={14} />, title: "中央に揃える" },
  { value: "flex-end", label: <AlignEndHorizontal size={14} />, title: "末尾に揃える" },
  { value: "baseline", label: <Baseline size={14} />, title: "文字のベースラインで揃える" },
];

function SizeControl({ label, size, onChange, mainAxis }: { label: string; size: AxisSize; onChange: (size: AxisSize) => void; mainAxis: boolean }) {
  return (
    <Field label={label} hint={mainAxis ? "並び方向の大きさ" : "並びと直交する方向の大きさ"}>
      <div className="size-control">
        <Segmented<SizeMode>
          compact
          value={size.mode}
          onChange={(mode) => onChange({ mode, value: mode === "fixed" && !size.value ? 200 : size.value })}
          options={[
            { value: "fill", label: "塗り", title: mainAxis ? "残りの幅をすべて使う（flex: 1）" : "親いっぱいに伸ばす（stretch）" },
            { value: "hug", label: "内容", title: "中身の大きさに合わせる" },
            { value: "fixed", label: "固定", title: "px で指定" },
          ]}
        />
        <NumberInput value={size.value} disabled={size.mode !== "fixed"} onChange={(value) => onChange({ mode: "fixed", value })} />
      </div>
    </Field>
  );
}


const horizontalOptions: Array<{ value: HConstraint; label: string }> = [
  { value: "left", label: "左を保つ" },
  { value: "center", label: "中央を保つ" },
  { value: "right", label: "右を保つ" },
  { value: "stretch", label: "左右を保って伸縮" },
  { value: "scale", label: "拡大縮小（%）" },
];

const verticalOptions: Array<{ value: VConstraint; label: string }> = [
  { value: "top", label: "上を保つ" },
  { value: "center", label: "中央を保つ" },
  { value: "bottom", label: "下を保つ" },
  { value: "stretch", label: "上下を保って伸縮" },
  { value: "scale", label: "拡大縮小（%）" },
];

function OrderButtons({ onReorder }: { onReorder: (move: OrderMove) => void }) {
  return (
    <Field label="重なり順" hint="Ctrl+] 前面へ / Ctrl+[ 背面へ（Shift で最前面・最背面）">
      <div className="icon-row">
        <button onClick={() => onReorder("front")} title="最前面へ（Ctrl+Shift+]）">
          <BringToFront size={14} />
        </button>
        <button onClick={() => onReorder("forward")} title="前面へ（Ctrl+]）">
          <ArrowUp size={14} />
        </button>
        <button onClick={() => onReorder("backward")} title="背面へ（Ctrl+[）">
          <ArrowDown size={14} />
        </button>
        <button onClick={() => onReorder("back")} title="最背面へ（Ctrl+Shift+[）">
          <SendToBack size={14} />
        </button>
      </div>
    </Field>
  );
}

/** Position, size and transform of a child of a free frame. */
function PlacementSection({ node, props, canTurn = true }: { node: LayoutNode; props: Props; canTurn?: boolean }) {
  const place = node.place ?? DEFAULT_PLACEMENT;
  const id = node.id;
  const isLine = node.kind === "shape" && node.shape === "line";
  const setPlace = (patch: Partial<Placement>, key?: string) =>
    props.update(id, (current) => ({ ...current, place: { ...(current.place ?? DEFAULT_PLACEMENT), ...patch } }), key);
  const setSize = (axis: "w" | "h", value: number) =>
    props.update(
      id,
      (current) => {
        const place = current.place ?? DEFAULT_PLACEMENT;
        const next: AxisSize = { mode: "fixed", value };
        const width = axis === "w" ? next : undefined;
        const height = axis === "h" ? next : undefined;
        if (isWaku(current)) return placeWaku(current, { ...place, [axis]: value });
        return { ...current, ...(width ? { width } : {}), ...(height ? { height } : {}), place: { ...place, [axis]: value } };
      },
      `size-${axis}-${id}`,
    );
  const setAuto = (axis: "w" | "h") =>
    props.update(id, (current) => {
      const place = { ...(current.place ?? DEFAULT_PLACEMENT) };
      // Stretching and scaling set the size themselves; "auto" needs a constraint that leaves it to the content.
      if (axis === "w" && (place.horizontal === "scale" || place.horizontal === "stretch")) place.horizontal = "center";
      if (axis === "h" && (place.vertical === "scale" || place.vertical === "stretch")) place.vertical = "top";
      const hug: AxisSize = { mode: "hug", value: 0 };
      return { ...current, place, ...(axis === "w" ? { width: hug } : { height: hug }) };
    });
  const widthAuto = node.width.mode === "hug";
  const heightAuto = node.height.mode === "hug";
  const allowAuto = node.kind !== "frame" && !(node.kind === "shape" && node.shape !== "text");
  return (
    <Section title="位置と大きさ">
      <div className="xy-grid">
        <label>
          <small>X</small>
          <NumberInput value={Math.round(place.x)} min={-100000} max={100000} onChange={(x) => setPlace({ x }, `x-${id}`)} />
        </label>
        <label>
          <small>Y</small>
          <NumberInput value={Math.round(place.y)} min={-100000} max={100000} onChange={(y) => setPlace({ y }, `y-${id}`)} />
        </label>
        <label>
          <small>幅</small>
          <NumberInput value={Math.round(widthAuto ? place.w : node.width.mode === "fixed" ? node.width.value : place.w)} min={1} onChange={(value) => setSize("w", value)} />
          {allowAuto && (
            <button className={`chip ${widthAuto ? "active" : ""}`} title="中身に合わせる（ポイント文字）" onClick={() => (widthAuto ? setSize("w", Math.max(1, Math.round(place.w))) : setAuto("w"))}>
              自動
            </button>
          )}
        </label>
        {!isLine && (
          <label>
            <small>高さ</small>
            <NumberInput value={Math.round(heightAuto ? place.h : node.height.mode === "fixed" ? node.height.value : place.h)} min={1} onChange={(value) => setSize("h", value)} />
            {allowAuto && (
              <button className={`chip ${heightAuto ? "active" : ""}`} title="中身に合わせる" onClick={() => (heightAuto ? setSize("h", Math.max(1, Math.round(place.h))) : setAuto("h"))}>
                自動
              </button>
            )}
          </label>
        )}
      </div>
      {canTurn && (
        <Field label="回転・反転">
          <div className="inline-pair">
            <NumberInput value={Math.round(place.rotation * 10) / 10} min={-360} max={360} suffix="°" onChange={(rotation) => setPlace({ rotation }, `rotation-${id}`)} />
            <div className="icon-row">
              <button className={place.flipX ? "active" : ""} onClick={() => setPlace({ flipX: !place.flipX })} title="左右に反転">
                <FlipHorizontal2 size={14} />
              </button>
              <button className={place.flipY ? "active" : ""} onClick={() => setPlace({ flipY: !place.flipY })} title="上下に反転">
                <FlipVertical2 size={14} />
              </button>
            </div>
          </div>
        </Field>
      )}
      <Field label="整列" hint="ページ（または入っている枠）の端・中央にそろえます">
        <AlignButtons onArrange={props.onArrange} />
      </Field>
      <OrderButtons onReorder={props.onReorder} />
      <p className="field-help">ドラッグで移動、四隅で大きさ、丸いつまみで回転（Shift で縦横比・15°刻み）。矢印キーで1px（Shift で10px）動きます。Shift を押しながらほかの枠をクリックすると、いっしょに選んで整列できます。</p>
    </Section>
  );
}

/** How a placement follows its page or waku when that has another size. */
function FollowFields({ node, props }: { node: LayoutNode; props: Props }) {
  const place = node.place ?? DEFAULT_PLACEMENT;
  const setPlace = (patch: Partial<Placement>) => props.update(node.id, (current) => ({ ...current, place: { ...(current.place ?? DEFAULT_PLACEMENT), ...patch } }));
  return (
    <>
      <Field label="幅が変わると" hint="見る人の画面の幅が、編集中の幅と違うときの動き">
        <Select value={place.horizontal} options={horizontalOptions} onChange={(horizontal) => setPlace({ horizontal })} />
      </Field>
      {place.horizontal === "scale" && (
        <Field label="縦横比" hint="画面の幅が変わっても形をつぶさない（円は円のまま）">
          <Toggle value={!!place.keepRatio} onChange={(keepRatio) => setPlace({ keepRatio: keepRatio || undefined })} label={place.keepRatio ? "保つ" : "幅だけ変わる"} />
        </Field>
      )}
      <Field label="高さが変わると" hint="入っている枠の高さが変わったときの動き">
        <Select value={place.vertical} options={verticalOptions} onChange={(vertical) => setPlace({ vertical })} />
      </Field>
    </>
  );
}

function Heading({ kind, name, onRename, subtitle }: { kind: string; name: string; onRename: (name: string) => void; subtitle?: string }) {
  return (
    <div className="inspector-heading">
      <span className="selected-type">{kind}</span>
      <input className="name-input" value={name} onChange={(event) => onRename(event.target.value)} aria-label="名前" />
      {subtitle && <small>{subtitle}</small>}
    </div>
  );
}

function QuickActions({ node, isRoot, onDuplicate, onDelete, onToggle, onParent }: { node: LayoutNode; isRoot: boolean; onDuplicate: () => void; onDelete: () => void; onToggle: () => void; onParent: () => void }) {
  if (isRoot) return null;
  return (
    <div className="quick-actions">
      <button onClick={onParent} title="外側の枠（またはページ）を選ぶ（Esc）">
        <ArrowUpToLine size={13} />親
      </button>
      <button onClick={onDuplicate} title="複製（Ctrl+D）">
        <Copy size={13} />複製
      </button>
      <button onClick={onToggle}>{node.hidden ? <><Eye size={13} />表示</> : <><EyeOff size={13} />隠す</>}</button>
      <button className="danger" onClick={onDelete} title="削除（Delete）">
        <Trash2 size={13} />
      </button>
    </div>
  );
}

function CodeSection({ path, config, onShowCode }: { path: string | undefined; config: string; onShowCode: (path: string) => void }) {
  return (
    <Section title="HTFL コード" defaultOpen={false} extra={path ? <button className="link-button" onClick={() => onShowCode(path)}><Braces size={12} />開く</button> : undefined}>
      {path && <code className="htfl-path">{path}/config.yaml</code>}
      <pre className="code-preview">{config}</pre>
    </Section>
  );
}

/** The one inspector for everything on a page: a waku and what is in it. */
function WakuInspector({ frame, parent, props }: { frame: Waku; parent: FrameNode | null; props: Props }) {
  const { slot, style } = frame;
  const content = contentOf(frame);
  const module = content?.kind === "module" ? content : null;
  const image = content?.kind === "shape" ? content : null;
  const [choosing, setChoosing] = useState(false);
  const edit = (change: (frame: Waku) => FrameNode, key?: string) => props.update(frame.id, (node) => (isWaku(node) ? change(node) : node), key);
  const set = (patch: Partial<FrameNode>, key?: string) => edit((node) => ({ ...node, ...patch }), key);
  const setStyle = (patch: Partial<FrameNode["style"]>, key?: string) => edit((node) => setWakuStyle(node, patch), key);
  const setImage = (patch: Partial<ShapeNode["image"]>, key?: string) => props.update(image!.id, (node) => (node.kind === "shape" ? { ...node, image: { ...node.image, ...patch } } : node), key);
  const inner = innerSize(frame);
  const overlay = useMemo(() => {
    const opens = (node: LayoutNode): boolean => (node.kind === "frame" ? node.children.some(opens) : node.kind === "module" && hasPageOverlay(moduleDefinition(props.project, node.module), node.snapshot));
    return opens(frame);
  }, [frame, props.project]);
  const clipped = maskByKind[slot.shape].clip;
  const path = props.tree.paths[frame.id];
  const snapshot = path ? findSnapshot(props.tree, path) : null;
  const label = module ? builtinByName[module.module]?.label ?? module.module : "写真";
  const picker = (
    <ModulePicker
      project={props.project}
      region={{ ...inner, slot }}
      viewport={props.screen.canvasWidth}
      current={module?.module}
      onPick={(def, scale) => {
        props.onPlaceModule(frame.id, def, scale);
        setChoosing(false);
      }}
      onImport={props.onImportModules}
      onExportStarter={() => props.onExportStarter(frame.name, inner.w, inner.h)}
    />
  );
  return (
    <>
      <Heading kind="枠" name={frame.name} onRename={(name) => set({ name }, `name-${frame.id}`)} subtitle={`${Math.round(frame.place?.w ?? 0)} × ${Math.round(frame.place?.h ?? 0)} px`} />
      <QuickActions node={frame} isRoot={false} onDuplicate={props.onDuplicate} onDelete={props.onDelete} onToggle={() => set({ hidden: !frame.hidden })} onParent={() => parent && props.onSelect(parent.id)} />
      <Section title={content ? "中身" : "この枠に合うモジュール"}>
        {content && (
          <div className="waku-content">
            <strong>{label}</strong>
            <button className="ghost-button small" aria-expanded={choosing} onClick={() => setChoosing((value) => !value)}>
              {choosing ? "閉じる" : "入れ替える"}
            </button>
            <button className="ghost-button small" onClick={() => props.onClearContent(frame.id)} title="中身を外して、枠だけ残す">
              外す
            </button>
          </div>
        )}
        {(!content || choosing) && (
          <>
            {picker}
            <button className="ghost-button small" onClick={() => props.onPlaceImage(frame.id)}>
              <ImagePlus size={13} />
              自分の写真を入れる
            </button>
          </>
        )}
        {image && !choosing && (
          <>
            <ImageField value={image.image.src} project={props.project} onPick={props.onPickImage} onChange={(src) => setImage({ src }, `image-${image.id}`)} />
            <Field label="説明" hint="写真が表示できないときや読み上げで使われます">
              <TextInput value={image.image.alt} onChange={(alt) => setImage({ alt }, `alt-${image.id}`)} />
            </Field>
            <Field label="収め方">
              <Select
                value={image.image.fit}
                options={[
                  { value: "cover", label: "枠いっぱいに切り抜く" },
                  { value: "contain", label: "全体を収める" },
                  { value: "fill", label: "引き伸ばす" },
                ]}
                onChange={(fit) => setImage({ fit })}
              />
            </Field>
          </>
        )}
      </Section>
      {module && <ModuleContent module={module} props={props} />}
      <Section title="形">
        <MaskPicker value={slot.shape} allowClip={!overlay} onChange={(shape) => edit((node) => setOutline(node, { shape, radius: node.slot.radius }))} />
        {slot.shape === "custom" && <p className="field-help">自分で描いた形です。別の形を選ぶと置き換わります。</p>}
        {overlay && <p className="field-help">画面全体に開くメニューが入っているので、それが切れない形だけを選べます。</p>}
        {slot.shape === "rounded" && (
          <Field label="角丸">
            <NumberInput value={slot.radius} max={2000} onChange={(radius) => set({ slot: { ...slot, radius } }, `slot-radius-${frame.id}`)} />
          </Field>
        )}
      </Section>
      <PlacementSection node={frame} props={props} canTurn={!overlay} />
      <Section title="色と線">
        <Field label="塗り">
          <ColorInput value={style.background} allowNone="transparent" noneLabel="なし" onChange={(background) => setStyle({ background }, `bg-${frame.id}`)} />
        </Field>
        <Field label="文字色">
          <ColorInput value={style.color} allowNone="inherit" noneLabel="継承" onChange={(color) => setStyle({ color }, `color-${frame.id}`)} />
        </Field>
        {!clipped && (
          <>
            <Field label="線">
              <div className="inline-pair">
                <NumberInput value={style.borderWidth} max={Math.max(0, Math.floor(Math.min(frame.place?.w ?? 0, frame.place?.h ?? 0) / 2) - 1)} onChange={(borderWidth) => setStyle({ borderWidth }, `border-${frame.id}`)} />
                <ColorInput value={style.borderColor} onChange={(borderColor) => setStyle({ borderColor }, `border-color-${frame.id}`)} />
              </div>
            </Field>
            <Field label="影">
              <Segmented<"none" | "soft" | "hard">
                value={style.shadow ?? "none"}
                onChange={(shadow) => setStyle({ shadow })}
                options={[
                  { value: "none", label: "なし" },
                  { value: "soft", label: "ふんわり" },
                  { value: "hard", label: "くっきり" },
                ]}
              />
            </Field>
          </>
        )}
        <Field label="不透明度">
          <NumberInput value={style.opacity ?? 100} min={0} max={100} suffix="%" onChange={(opacity) => setStyle({ opacity }, `opacity-${frame.id}`)} />
        </Field>
      </Section>
      {!content && canSplit(frame) && <SplitSection frame={frame} onSplit={props.onSplitSlot} onOpenTemplates={props.onOpenTemplates} />}
      <Section title="詳しい設定" defaultOpen={false}>
        <FollowFields node={frame} props={props} />
        <Field label="リンク先の名前" hint="ナビのリンクに #名前 と書くと、この枠の場所へ移動します">
          <span className="prefixed-input">
            <span>#</span>
            <input value={frame.anchor} placeholder="例: contact" onChange={(event) => set({ anchor: event.target.value.replace(/[^A-Za-z0-9_-]/g, "") }, `anchor-${frame.id}`)} />
          </span>
        </Field>
        {frame.anchor && <p className="field-help warn">Foling で開いた場合、この名前へのリンクは効きません（Foling 側の仕様）。HTML / CSS / JS 書き出しでは有効です。</p>}
        <Field label="タグ">
          <Select value={frame.tag} options={frameTags} onChange={(tag) => set({ tag })} />
        </Field>
      </Section>
      {module && <ModuleCode module={module} props={props} />}
      <CodeSection path={path} config={snapshot ? configYaml(snapshot.config) : ""} onShowCode={props.onShowCode} />
    </>
  );
}

function PageInspector({ root, props }: { root: FrameNode; props: Props }) {
  const { screen, project } = props;
  const style = (patch: Partial<FrameNode["style"]>, key: string) => props.update(root.id, (node) => ({ ...(node as FrameNode), style: { ...(node as FrameNode).style, ...patch } }), key);
  const path = props.tree.paths[root.id];
  const snapshot = path ? findSnapshot(props.tree, path) : null;
  return (
    <>
      <div className="inspector-heading">
        <span className="selected-type">ページ</span>
        <h2>{screen.name || "ページ"}</h2>
      </div>
      <Section title="ページの大きさ">
        <Field label="幅">
          <NumberInput value={screen.canvasWidth} min={100} max={4000} onChange={(w) => props.onPageSize(w, root.height.value)} />
        </Field>
        <Field label="高さ">
          <NumberInput value={root.height.value} min={100} max={20000} onChange={(h) => props.onPageSize(screen.canvasWidth, h)} />
        </Field>
        <p className="field-help">{project.book ? "すべてのページに同じ大きさが使われます。" : ""}枠を足しても、この大きさは変わりません。大きさを変えても、置いてある枠はそのままです。</p>
      </Section>
      <Section title="色">
        <Field label="背景">
          <ColorInput value={root.style.background} allowNone="transparent" noneLabel="透明" onChange={(background) => style({ background }, "page-bg")} />
        </Field>
        <Field label="文字色">
          <ColorInput value={root.style.color} onChange={(color) => style({ color }, "page-color")} />
        </Field>
      </Section>
      <Section title="枠を並べる">
        <button className="ghost-button small" onClick={props.onOpenTemplates}>
          レイアウトから選ぶ
        </button>
      </Section>
      <CodeSection path={path} config={snapshot ? configYaml(snapshot.config) : ""} onShowCode={props.onShowCode} />
    </>
  );
}

function SplitSection({ frame, onSplit, onOpenTemplates }: { frame: FrameNode; onSplit: Props["onSplitSlot"]; onOpenTemplates: () => void }) {
  const [direction, setDirection] = useState<"columns" | "rows">("columns");
  const [count, setCount] = useState(2);
  const [gap, setGap] = useState(24);
  const length = direction === "columns" ? frame.place!.w : frame.place!.h;
  return (
    <Section title="枠を分ける" defaultOpen={false}>
      <Field label="向き">
        <Segmented<"columns" | "rows">
          value={direction}
          onChange={setDirection}
          options={[
            { value: "columns", label: "左右に" },
            { value: "rows", label: "上下に" },
          ]}
        />
      </Field>
      <Field label="数">
        <NumberInput value={count} min={2} max={12} suffix="個" onChange={(value) => setCount(Math.round(value))} />
      </Field>
      <Field label="すき間">
        <NumberInput value={gap} max={maxSplitGap(length, count)} onChange={setGap} />
      </Field>
      <button className="ghost-button small" onClick={() => onSplit(frame.id, direction, count, gap)}>
        {count} 個に分ける
      </button>
      <button className="ghost-button small" onClick={onOpenTemplates}>
        中にレイアウトを並べる
      </button>
    </Section>
  );
}

/** How a module sits in its waku (or, on older pages, in its own box). */
function BoxSection({ module, outline, props }: { module: ModuleNode; outline: SlotSettings; props: Props }) {
  const box = module.box ?? DEFAULT_BOX;
  const set = (patch: Partial<ModuleBox>, key?: string) =>
    props.update(module.id, (node) => ({ ...(node as ModuleNode), box: { ...((node as ModuleNode).box ?? { ...DEFAULT_BOX, inset: !isMediaModule((node as ModuleNode).snapshot) }), ...patch } }), key);
  return (
    <Section title="中身の見せ方" defaultOpen={false}>
      {outline.shape !== "none" && outline.shape !== "rounded" && (
        <Field label="形からのはみ出し">
          <Toggle value={box.inset} onChange={(inset) => set({ inset })} label={box.inset ? "形の内側に収める（文章向き）" : "形で切り抜く（写真向き）"} />
        </Field>
      )}
      <Field label="中身の大きさ">
        <NumberInput value={Math.round(box.scale * 100)} min={5} max={1000} suffix="%" onChange={(value) => set({ scale: value / 100 }, `box-scale-${module.id}`)} />
      </Field>
      <Field label="ハンドルで変形">
        <Segmented<"flow" | "scale">
          value={box.scaleWithSize ? "scale" : "flow"}
          onChange={(value) => set({ scaleWithSize: value === "scale" })}
          options={[
            { value: "flow", label: "枠だけ", title: "文字の大きさはそのままで、折り返しが変わる" },
            { value: "scale", label: "中身ごと", title: "Illustrator のように文字や余白も一緒に拡大縮小する" },
          ]}
        />
      </Field>
      <Field label="縦の位置">
        <Segmented<ModuleBox["align"]>
          value={box.align}
          onChange={(align) => set({ align })}
          options={[
            { value: "fill", label: "伸ばす" },
            { value: "start", label: "上" },
            { value: "center", label: "中央" },
            { value: "end", label: "下" },
          ]}
        />
      </Field>
      <Field label="内側の余白">
        <NumberInput value={box.padding} max={2000} onChange={(padding) => set({ padding }, `box-padding-${module.id}`)} />
      </Field>
    </Section>
  );
}

/** A module's text, links, pictures and behaviour. */
function ModuleContent({ module, props }: { module: ModuleNode; props: Props }) {
  const builtin = builtinByName[module.module];
  const def = moduleDefinition(props.project, module.module);
  const set = (patch: Partial<ModuleNode>, key?: string) => props.update(module.id, (node) => ({ ...(node as ModuleNode), ...patch }), key);
  const params: ModuleParam[] = builtin
    ? builtin.params
    : Object.keys(module.snapshot.config.attributes ?? {})
        .filter((key) => key.startsWith("data-"))
        .map((key) => ({ kind: "attr" as const, key, label: key.replace(/^data-/, ""), input: "text" as const }));
  const focus = props.selection.id === module.id && props.selection.path ? props.selection.path.join(".") : null;
  const isModified = def ? JSON.stringify(def.snapshot) !== JSON.stringify(module.snapshot) : false;
  const holder = module.content ? findNode(props.screen.root, module.id)?.parent?.slot : undefined;
  return (
    <>
      <Section
        title="文字・リンク"
        extra={
          isModified && def ? (
            <button className="link-button" title="モジュールの初期状態に戻す" onClick={() => set({ snapshot: deepClone(def.snapshot) })}>
              <RotateCcw size={12} />
              初期化
            </button>
          ) : undefined
        }
      >
        <div className="element-tree">
          <ElementRow node={module.snapshot} path={[]} depth={0} module={module} props={props} focus={focus} />
        </div>
        <p className="field-help">枠を選んだあと、中の文字や写真をクリックすると、ここで該当する項目が開きます。文字はダブルクリックで直接書き換えられます。</p>
      </Section>
      {params.length > 0 && (
        <Section title="動き・表示">
          {params.map((param, index) => (
            <ParamField key={index} param={param} root={module.snapshot} onChange={(value) => set({ snapshot: setParam(module.snapshot, param, value) }, `param-${module.id}-${index}`)} />
          ))}
        </Section>
      )}
      <BoxSection module={module} outline={holder ?? { shape: "none", radius: 0 }} props={props} />
    </>
  );
}

function FrameInspector({ frame, parent, isRoot, props }: { frame: FrameNode; parent: FrameNode | null; isRoot: boolean; props: Props }) {
  const set = (patch: Partial<FrameNode>, key?: string) => props.update(frame.id, (node) => ({ ...(node as FrameNode), ...patch }), key);
  const layout = (patch: Partial<FrameNode["layout"]>, key?: string) => set({ layout: { ...frame.layout, ...patch } }, key);
  const style = (patch: Partial<FrameNode["style"]>, key?: string) => set({ style: { ...frame.style, ...patch } }, key);
  const [linkedPadding, setLinkedPadding] = useState(frame.layout.padding.every((value) => value === frame.layout.padding[0]));
  const parentRow = parent ? isRowDirection(parent.layout.direction) : false;
  const path = props.tree.paths[frame.id];
  const snapshot = path ? findSnapshot(props.tree, path) : null;
  const sides = ["上", "右", "下", "左"];
  const placedFreely = !!parent && isFree(parent);

  return (
    <>
      <Heading kind={isRoot ? `SCREEN · ${props.screen.name}` : "FRAME"} name={frame.name} onRename={(name) => set({ name }, `name-${frame.id}`)} />
      <QuickActions node={frame} isRoot={isRoot} onDuplicate={props.onDuplicate} onDelete={props.onDelete} onToggle={() => set({ hidden: !frame.hidden })} onParent={() => parent && props.onSelect(parent.id)} />
      {!isRoot && (
        <Section title="要素">
          <Field label="タグ">
            <Select value={frame.tag} options={frameTags} onChange={(tag) => set({ tag })} />
          </Field>
          <Field label="アンカー" hint="ナビのリンク先 #名前 で、この場所へ移動できます">
            <span className="prefixed-input">
              <span>#</span>
              <input value={frame.anchor} placeholder="例: contact" onChange={(event) => set({ anchor: event.target.value.replace(/[^A-Za-z0-9_-]/g, "") }, `anchor-${frame.id}`)} />
            </span>
          </Field>
          {frame.anchor && <p className="field-help warn">Folingで開いた場合、本文内の id は行番号に置き換わるため、このアンカーは効きません（Foling側の仕様）。HTML / CSS / JS 書き出しでは有効です。</p>}
        </Section>
      )}
      <Section title="レイアウト">
        <Field label="並び方向">
          <Segmented value={frame.layout.direction} options={directionOptions} onChange={(direction) => layout({ direction })} />
        </Field>
        <Field label="主軸の揃え" hint="並び方向にどう配置するか（justify-content）">
          <Select value={frame.layout.justify} options={justifyOptions} onChange={(justify) => layout({ justify })} />
        </Field>
        <Field label="交差の揃え" hint="並びと直交する方向の揃え（align-items）">
          <Segmented value={frame.layout.align} options={alignOptions} onChange={(align) => layout({ align })} />
        </Field>
        <Field label="折り返し">
          <Toggle value={frame.layout.wrap} onChange={(wrap) => layout({ wrap })} label={frame.layout.wrap ? "はみ出したら改行" : "1列に並べる"} />
        </Field>
        <Field label="間隔">
          <NumberInput value={frame.layout.gap} onChange={(gap) => layout({ gap }, `gap-${frame.id}`)} />
        </Field>
        <Field label="内側の余白">
          <div className="padding-control">
            {linkedPadding ? (
              <NumberInput value={frame.layout.padding[0]} onChange={(value) => layout({ padding: [value, value, value, value] }, `padding-${frame.id}`)} />
            ) : (
              <div className="padding-grid">
                {frame.layout.padding.map((value, index) => (
                  <label key={sides[index]}>
                    <small>{sides[index]}</small>
                    <NumberInput
                      value={value}
                      suffix=""
                      onChange={(next) => {
                        const padding = [...frame.layout.padding] as FrameNode["layout"]["padding"];
                        padding[index] = next;
                        layout({ padding }, `padding-${frame.id}-${index}`);
                      }}
                    />
                  </label>
                ))}
              </div>
            )}
            <button className={`chip ${linkedPadding ? "active" : ""}`} onClick={() => setLinkedPadding((value) => !value)} title="上下左右をまとめて指定">
              {linkedPadding ? "一括" : "個別"}
            </button>
          </div>
        </Field>
      </Section>
      {placedFreely ? (
        <PlacementSection node={frame} props={props} />
      ) : (
      <Section title="サイズ">
        {isRoot ? (
          <p className="field-help">画面のルートは常に画面幅いっぱい・1画面分以上の高さです。編集幅は画面の設定で変更できます。</p>
        ) : (
          <>
            <SizeControl label="幅" size={frame.width} mainAxis={parentRow} onChange={(width) => set({ width }, `width-${frame.id}`)} />
            <SizeControl label="高さ" size={frame.height} mainAxis={!parentRow} onChange={(height) => set({ height }, `height-${frame.id}`)} />
          </>
        )}
      </Section>
      )}
      <Section title="スタイル">
        <Field label="背景">
          <ColorInput value={frame.style.background} allowNone="transparent" noneLabel="透明" onChange={(background) => style({ background }, `bg-${frame.id}`)} />
        </Field>
        <Field label="文字色">
          <ColorInput value={frame.style.color} allowNone="inherit" noneLabel="継承" onChange={(color) => style({ color }, `color-${frame.id}`)} />
        </Field>
        <Field label="角丸">
          <NumberInput value={frame.style.radius} onChange={(radius) => style({ radius }, `radius-${frame.id}`)} />
        </Field>
        <Field label="枠線">
          <div className="inline-pair">
            <NumberInput value={frame.style.borderWidth} max={40} onChange={(borderWidth) => style({ borderWidth }, `border-${frame.id}`)} />
            <ColorInput value={frame.style.borderColor} onChange={(borderColor) => style({ borderColor }, `border-color-${frame.id}`)} />
          </div>
        </Field>
        {!isRoot && !placedFreely && (
          <Field label="上部に固定">
            <Toggle value={frame.style.sticky} onChange={(sticky) => style({ sticky })} label={frame.style.sticky ? "スクロールしても表示" : "固定しない"} />
          </Field>
        )}
      </Section>
      <CodeSection path={path} config={snapshot ? configYaml(snapshot.config) : ""} onShowCode={props.onShowCode} />
    </>
  );
}

function findSnapshot(tree: HtflTree, path: string): FolingSnapshot | null {
  const parts = path.split("/").slice(1);
  let current: FolingSnapshot | undefined = tree.html;
  for (const part of parts) {
    current = current?.children.find((child) => child.name === part);
    if (!current) return null;
  }
  return current ?? null;
}

function ParamField({ param, root, onChange }: { param: ModuleParam; root: FolingSnapshot; onChange: (value: string) => void }) {
  const value = getParam(root, param);
  if (param.kind === "attr" && param.input === "boolean") {
    return (
      <Field label={param.label} hint={param.help}>
        <Toggle value={value !== "false" && value !== ""} onChange={(next) => onChange(next ? "true" : "false")} label={value !== "false" && value !== "" ? "オン" : "オフ"} />
      </Field>
    );
  }
  if ((param.kind === "attr" && param.input === "select") || param.kind === "tag" || param.kind === "class" || param.kind === "style") {
    const options = param.options ?? [];
    return (
      <Field label={param.label}>
        <Select value={value} options={options.some((option) => option.value === value) ? options : [...options, { value, label: value }]} onChange={onChange} />
      </Field>
    );
  }
  return (
    <Field label={param.label} hint={param.kind === "attr" ? param.help : undefined}>
      {param.kind === "attr" && param.input === "number" ? (
        <NumberInput value={Number(value) || 0} max={600000} suffix="ms" onChange={(next) => onChange(String(next))} />
      ) : (
        <TextInput value={value} onChange={onChange} />
      )}
      {param.kind === "attr" && param.help && <p className="field-help">{param.help}</p>}
    </Field>
  );
}

function ImageField({ value, project, onChange, onPick }: { value: string; project: Project; onChange: (value: string) => void; onPick: () => Promise<string | null> }) {
  const resolve = useMemo(() => assetResolver(project), [project]);
  const isData = value.startsWith("data:");
  return (
    <div className="image-field">
      <img src={resolve(value)} alt="" />
      <div>
        <button
          className="ghost-button small"
          onClick={async () => {
            const src = await onPick();
            if (src) onChange(src);
          }}
        >
          <ImagePlus size={13} />
          画像を選択
        </button>
        <input className="mono" value={isData ? "" : value} placeholder={isData ? "（サンプル画像）URL を入力" : "https://… または images/…"} onChange={(event) => onChange(event.target.value)} />
      </div>
    </div>
  );
}

function ElementRow({
  node,
  path,
  depth,
  module,
  props,
  focus,
}: {
  node: FolingSnapshot;
  path: number[];
  depth: number;
  module: ModuleNode;
  props: Props;
  focus: string | null;
}) {
  const key = path.join(".");
  const focused = focus === key;
  const [open, setOpen] = useState(depth < 1 || focused);
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) {
      setOpen(true);
      rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [focused]);
  const change = (update: (node: FolingSnapshot) => FolingSnapshot | null, editKey?: string) =>
    props.update(module.id, (current) => ({ ...(current as ModuleNode), snapshot: mapSnapshot((current as ModuleNode).snapshot, path, update) }), editKey);
  const structural = (update: (root: FolingSnapshot) => FolingSnapshot) => props.update(module.id, (current) => ({ ...(current as ModuleNode), snapshot: update((current as ModuleNode).snapshot) }));
  const attributes = EDITABLE_ATTRIBUTES.filter((attribute) => node.config.attributes?.[attribute.key] !== undefined);
  const contentEditable = canHaveContent(node);
  const hasFields = contentEditable || attributes.length > 0;
  const isRoot = path.length === 0;

  return (
    <div className={`element-row depth-${Math.min(depth, 4)}`} ref={rowRef}>
      <div className={`element-head ${focused ? "focused" : ""}`} style={{ paddingLeft: depth * 12 }}>
        <button className="element-toggle" onClick={() => setOpen((value) => !value)} disabled={!hasFields && !node.children.length}>
          {hasFields || node.children.length ? open ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : <span />}
        </button>
        <button className="element-name" onClick={() => props.onSelect(module.id, path)}>
          <strong>{elementLabel(node)}</strong>
          <span>{previewText(node)}</span>
        </button>
        {!isRoot && (
          <span className="element-actions">
            <button title="上へ" onClick={() => structural((root) => moveSnapshotChild(root, path, -1))}>
              <ArrowUp size={11} />
            </button>
            <button title="下へ" onClick={() => structural((root) => moveSnapshotChild(root, path, 1))}>
              <ArrowDown size={11} />
            </button>
            <button title="この要素を複製（項目を増やす）" onClick={() => structural((root) => duplicateSnapshotChild(root, path))}>
              <Copy size={11} />
            </button>
            <button title="この要素を削除" className="danger" onClick={() => structural((root) => removeSnapshotChild(root, path))}>
              <Trash2 size={11} />
            </button>
          </span>
        )}
      </div>
      {open && hasFields && (
        <div className="element-fields" style={{ marginLeft: depth * 12 + 18 }}>
          {contentEditable && (node.config.content !== undefined || node.children.length === 0) && (
            <TextInput value={node.config.content ?? ""} multiline={(node.config.content ?? "").length > 40 || (node.config.content ?? "").includes("\n")} placeholder="テキスト" onChange={(value) => change((current) => setContent(current, value), `content-${module.id}-${key}`)} />
          )}
          {attributes.map((attribute) => (
            <div key={attribute.key} className="attribute-field">
              <small>{attribute.label}</small>
              {attribute.kind === "image" ? (
                <ImageField value={node.config.attributes![attribute.key]} project={props.project} onPick={props.onPickImage} onChange={(value) => change((current) => setAttribute(current, attribute.key, value), `attr-${module.id}-${key}-${attribute.key}`)} />
              ) : attribute.kind === "link" ? (
                <span className="prefixed-input">
                  <Link2 size={12} />
                  <input value={node.config.attributes![attribute.key]} placeholder="https://… / #section / page.html" onChange={(event) => change((current) => setAttribute(current, attribute.key, event.target.value), `attr-${module.id}-${key}-${attribute.key}`)} />
                </span>
              ) : (
                <input value={node.config.attributes![attribute.key]} onChange={(event) => change((current) => setAttribute(current, attribute.key, event.target.value), `attr-${module.id}-${key}-${attribute.key}`)} />
              )}
            </div>
          ))}
        </div>
      )}
      {open && node.children.map((child, index) => <ElementRow key={`${key}.${index}`} node={child} path={[...path, index]} depth={depth + 1} module={module} props={props} focus={focus} />)}
    </div>
  );
}

function ModuleCode({ module, props }: { module: ModuleNode; props: Props }) {
  const source = useMemo(() => snapshotYaml(module.snapshot), [module.snapshot]);
  const [draft, setDraft] = useState(source);
  const [error, setError] = useState("");
  useEffect(() => {
    setDraft(source);
    setError("");
  }, [source]);
  const def = moduleDefinition(props.project, module.module);
  return (
    <Section title="Foling コード" defaultOpen={false} extra={props.tree.paths[module.id] ? <button className="link-button" onClick={() => props.onShowCode(props.tree.paths[module.id])}><Braces size={12} />HTFLで見る</button> : undefined}>
      <p className="field-help">このモジュールの中身（Foling の snapshot 形式）。直接編集して適用できます。</p>
      <textarea className="mono code-editor" spellCheck={false} value={draft} onChange={(event) => setDraft(event.target.value)} rows={12} />
      {error && <p className="field-help error">{error}</p>}
      <div className="button-row">
        <button
          className="ghost-button small"
          disabled={draft === source}
          onClick={() => {
            try {
              const snapshot = parseSnapshotYaml(draft);
              props.update(module.id, (current) => ({ ...(current as ModuleNode), snapshot }));
              setError("");
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : String(caught));
            }
          }}
        >
          適用
        </button>
        <button className="ghost-button small" disabled={draft === source} onClick={() => setDraft(source)}>
          取り消し
        </button>
        <button className="ghost-button small" onClick={() => props.onExportModule(module)}>
          <Download size={13} />
          モジュールとして書き出す
        </button>
      </div>
      {def?.css && (
        <>
          <small className="code-label">モジュールの CSS（classes/ に書き出されます）</small>
          <pre className="code-preview">{def.css}</pre>
        </>
      )}
    </Section>
  );
}

/** A module on an older page that lines its content up. */
function ModuleInspector({ module, parent, props }: { module: ModuleNode; parent: FrameNode | null; props: Props }) {
  const set = (patch: Partial<ModuleNode>, key?: string) => props.update(module.id, (node) => ({ ...(node as ModuleNode), ...patch }), key);
  const parentRow = parent ? isRowDirection(parent.layout.direction) : false;
  return (
    <>
      <Heading kind={`モジュール · ${module.module}`} name={module.name} onRename={(name) => set({ name }, `name-${module.id}`)} />
      <QuickActions node={module} isRoot={false} onDuplicate={props.onDuplicate} onDelete={props.onDelete} onToggle={() => set({ hidden: !module.hidden })} onParent={() => parent && props.onSelect(parent.id)} />
      <Section title="サイズ">
        <SizeControl label="幅" size={module.width} mainAxis={parentRow} onChange={(width) => set({ width }, `width-${module.id}`)} />
        <SizeControl label="高さ" size={module.height} mainAxis={!parentRow} onChange={(height) => set({ height }, `height-${module.id}`)} />
        <OrderButtons onReorder={props.onReorder} />
      </Section>
      <ModuleContent module={module} props={props} />
      <ModuleCode module={module} props={props} />
    </>
  );
}

const fontOptions: Array<{ value: FontFamily; label: string }> = [
  { value: "inherit", label: "ページと同じ" },
  { value: "sans", label: "ゴシック" },
  { value: "serif", label: "明朝" },
  { value: "rounded", label: "丸ゴシック" },
  { value: "mono", label: "等幅" },
];

const weightOptions = [
  { value: "300", label: "細い (300)" },
  { value: "400", label: "標準 (400)" },
  { value: "500", label: "中 (500)" },
  { value: "600", label: "やや太い (600)" },
  { value: "700", label: "太い (700)" },
  { value: "800", label: "極太 (800)" },
  { value: "900", label: "ブラック (900)" },
];

const tagOptions: Array<{ value: TextSettings["tag"]; label: string }> = [
  { value: "p", label: "本文 (p)" },
  { value: "h1", label: "見出し1 (h1)" },
  { value: "h2", label: "見出し2 (h2)" },
  { value: "h3", label: "見出し3 (h3)" },
  { value: "span", label: "テキスト (span)" },
];

function ShapeInspector({ shape, parent, props }: { shape: ShapeNode; parent: FrameNode | null; props: Props }) {
  const set = (patch: Partial<ShapeNode>, key?: string) => props.update(shape.id, (node) => ({ ...(node as ShapeNode), ...patch }), key);
  const text = (patch: Partial<TextSettings>, key?: string) => set({ text: { ...shape.text, ...patch } }, key);
  const parentRow = parent ? isRowDirection(parent.layout.direction) : false;
  const path = props.tree.paths[shape.id];
  const snapshot = path ? findSnapshot(props.tree, path) : null;
  const kind = shape.shape;
  return (
    <>
      <Heading kind={shapeLabels[kind]} name={shape.name} onRename={(name) => set({ name }, `name-${shape.id}`)} subtitle={kind === "text" ? "ダブルクリック（または Enter）でキャンバス上で直接編集" : undefined} />
      <QuickActions node={shape} isRoot={false} onDuplicate={props.onDuplicate} onDelete={props.onDelete} onToggle={() => set({ hidden: !shape.hidden })} onParent={() => parent && props.onSelect(parent.id)} />
      {parent && isFree(parent) ? (
        <PlacementSection node={shape} props={props} />
      ) : (
        <Section title="サイズ">
          <SizeControl label="幅" size={shape.width} mainAxis={parentRow} onChange={(width) => set({ width }, `width-${shape.id}`)} />
          {kind !== "line" && <SizeControl label="高さ" size={shape.height} mainAxis={!parentRow} onChange={(height) => set({ height }, `height-${shape.id}`)} />}
          <OrderButtons onReorder={props.onReorder} />
        </Section>
      )}
      {kind === "text" && (
        <Section title="文字">
          <TextInput value={shape.text.content} multiline onChange={(content) => text({ content }, `text-${shape.id}`)} placeholder="テキスト" />
          <Field label="役割" hint="検索エンジンや読み上げに伝わる意味（見た目は下の設定で決まります）">
            <Select value={shape.text.tag} options={tagOptions} onChange={(tag) => text({ tag })} />
          </Field>
          <Field label="書体">
            <Select value={shape.text.fontFamily} options={fontOptions} onChange={(fontFamily) => text({ fontFamily })} />
          </Field>
          <Field label="サイズ">
            <NumberInput value={shape.text.fontSize} min={1} max={800} onChange={(fontSize) => text({ fontSize }, `font-size-${shape.id}`)} />
          </Field>
          <Field label="太さ">
            <Select value={String(shape.text.fontWeight)} options={weightOptions} onChange={(value) => text({ fontWeight: Number(value) })} />
          </Field>
          <Field label="スタイル">
            <div className="icon-row">
              <button className={shape.text.italic ? "active" : ""} onClick={() => text({ italic: !shape.text.italic })} title="斜体">
                <Italic size={14} />
              </button>
              <button className={shape.text.underline ? "active" : ""} onClick={() => text({ underline: !shape.text.underline })} title="下線">
                <Underline size={14} />
              </button>
            </div>
          </Field>
          <Field label="色">
            <ColorInput value={shape.text.color} allowNone="inherit" noneLabel="継承" onChange={(color) => text({ color }, `text-color-${shape.id}`)} />
          </Field>
          <Field label="揃え">
            <Segmented<TextSettings["align"]>
              value={shape.text.align}
              onChange={(align) => text({ align })}
              options={[
                { value: "left", label: <AlignLeft size={14} />, title: "左揃え" },
                { value: "center", label: <AlignCenter size={14} />, title: "中央揃え" },
                { value: "right", label: <AlignRight size={14} />, title: "右揃え" },
                { value: "justify", label: <AlignJustify size={14} />, title: "均等配置" },
              ]}
            />
          </Field>
          <Field label="文字の向き">
            <Segmented<"horizontal" | "vertical">
              value={shape.text.vertical ? "vertical" : "horizontal"}
              onChange={(value) => {
                const vertical = value === "vertical";
                const place = shape.place;
                // Vertical lines run down the box, so the box needs a height to turn at.
                const height = vertical && place && shape.height.mode === "hug" ? Math.round(Math.max(120, Math.min(place.ph - place.y - 24, Math.max(place.h, 480)))) : null;
                set({
                  text: { ...shape.text, vertical: vertical || undefined },
                  ...(height && place ? { height: { mode: "fixed", value: height }, place: { ...place, h: height } } : {}),
                });
              }}
              options={[
                { value: "horizontal", label: "横書き" },
                { value: "vertical", label: "縦書き" },
              ]}
            />
          </Field>
          <Field label="行間" hint="文字サイズの何倍か">
            <NumberInput value={shape.text.lineHeight} min={0.5} max={5} suffix="倍" onChange={(lineHeight) => text({ lineHeight }, `line-height-${shape.id}`)} />
          </Field>
          <Field label="字間" hint="1/1000 em（InDesign のトラッキングと同じ単位）">
            <NumberInput value={shape.text.letterSpacing} min={-500} max={2000} suffix="" onChange={(letterSpacing) => text({ letterSpacing }, `tracking-${shape.id}`)} />
          </Field>
        </Section>
      )}
      {kind === "image" && (
        <Section title="画像">
          <ImageField value={shape.image.src} project={props.project} onPick={props.onPickImage} onChange={(src) => set({ image: { ...shape.image, src } }, `image-${shape.id}`)} />
          <Field label="代替テキスト" hint="画像が表示できないときや読み上げで使われる説明">
            <TextInput value={shape.image.alt} onChange={(alt) => set({ image: { ...shape.image, alt } }, `alt-${shape.id}`)} />
          </Field>
          <Field label="収め方">
            <Select
              value={shape.image.fit}
              options={[
                { value: "cover", label: "枠いっぱいに切り抜く" },
                { value: "contain", label: "全体を収める" },
                { value: "fill", label: "引き伸ばす" },
              ]}
              onChange={(fit) => set({ image: { ...shape.image, fit } })}
            />
          </Field>
        </Section>
      )}
      <Section title={kind === "line" ? "線" : "塗りと線"}>
        {kind !== "line" && kind !== "image" && (
          <Field label="塗り">
            <ColorInput value={shape.fill} allowNone="transparent" noneLabel="なし" onChange={(fill) => set({ fill }, `fill-${shape.id}`)} />
          </Field>
        )}
        <Field label={kind === "line" ? "色" : "線"}>
          <ColorInput value={shape.stroke} onChange={(stroke) => set({ stroke }, `stroke-${shape.id}`)} />
        </Field>
        <Field label="線の太さ">
          <NumberInput value={shape.strokeWidth} min={kind === "line" ? 1 : 0} max={200} onChange={(strokeWidth) => set({ strokeWidth }, `stroke-width-${shape.id}`)} />
        </Field>
        {(kind === "rect" || kind === "image") && (
          <Field label="形">
            <MaskPicker value={shape.mask ?? "none"} onChange={(mask) => set({ mask: mask === "none" ? undefined : mask, ...(mask === "rounded" && !shape.radius ? { radius: 24 } : {}) })} />
          </Field>
        )}
        {kind !== "ellipse" && (!shape.mask || shape.mask === "rounded") && (
          <Field label="角丸">
            <NumberInput value={shape.radius} max={2000} onChange={(radius) => set({ radius }, `radius-${shape.id}`)} />
          </Field>
        )}
        <Field label="不透明度">
          <NumberInput value={shape.opacity} min={0} max={100} suffix="%" onChange={(opacity) => set({ opacity }, `opacity-${shape.id}`)} />
        </Field>
        <Field label="影">
          <Segmented<ShapeNode["shadow"]>
            value={shape.shadow}
            onChange={(shadow) => set({ shadow })}
            options={[
              { value: "none", label: "なし" },
              { value: "soft", label: "ふんわり" },
              { value: "hard", label: "くっきり" },
            ]}
          />
        </Field>
      </Section>
      {shape.place && (
        <Section title="詳しい設定" defaultOpen={false}>
          <FollowFields node={shape} props={props} />
        </Section>
      )}
      <Section title="リンク">
        <span className="prefixed-input">
          <Link2 size={12} />
          <input value={shape.href} placeholder="https://… / #section（空ならリンクなし）" onChange={(event) => set({ href: event.target.value }, `href-${shape.id}`)} />
        </span>
      </Section>
      <CodeSection path={path} config={snapshot ? configYaml(snapshot.config) : ""} onShowCode={props.onShowCode} />
    </>
  );
}

/** Several things selected together. */
function ManyInspector({ props }: { props: Props }) {
  return (
    <>
      <div className="inspector-heading">
        <span className="selected-type">まとめて選択中</span>
        <h2>{props.selectedIds.length} 個</h2>
      </div>
      <div className="quick-actions">
        <button onClick={props.onDuplicate} title="複製（Ctrl+D）">
          <Copy size={13} />複製
        </button>
        <button className="danger" onClick={props.onDelete} title="削除（Delete）">
          <Trash2 size={13} />
        </button>
      </div>
      <ArrangeSection count={props.selectedIds.length} target={props.alignTarget} onTarget={props.onAlignTarget} onArrange={props.onArrange} />
      <Section title="重なり順">
        <OrderButtons onReorder={props.onReorder} />
      </Section>
    </>
  );
}

export function Inspector(props: Props) {
  const { screen, selection } = props;
  if (props.selectedIds.length > 1) return <ManyInspector props={props} />;
  const id = ownerId(screen.root, selection.id);
  const location = id ? findNode(screen.root, id) : null;
  if (!location) {
    // Nothing selected: the page itself.
    if (isFree(screen.root)) return <PageInspector key={screen.id} root={screen.root} props={props} />;
    return (
      <div className="inspector-empty">
        <p>キャンバスかレイヤーで要素を選ぶと、ここで内容を編集できます。</p>
      </div>
    );
  }
  const { node, parent } = location;
  if (node.id === screen.root.id && isFree(node as FrameNode)) return <PageInspector key={screen.id} root={node as FrameNode} props={props} />;
  if (isWaku(node)) return <WakuInspector key={node.id} frame={node} parent={parent} props={props} />;
  if (node.kind === "frame") return <FrameInspector key={node.id} frame={node} parent={parent} isRoot={node.id === screen.root.id} props={props} />;
  if (node.kind === "shape") return <ShapeInspector key={node.id} shape={node} parent={parent} props={props} />;
  return <ModuleInspector key={node.id} module={node} parent={parent} props={props} />;
}
