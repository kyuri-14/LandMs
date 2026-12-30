// SPDX-License-Identifier: AGPL-3.0-or-later
// Dialogs for starting a project, choosing a layout template and e-book settings.

import { BookOpen, LayoutTemplate, MonitorSmartphone, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { pageSizes } from "../core/book";
import { masks, outlineDeclarations } from "../core/masks";
import { siteSizes } from "../core/site";
import { regionCount, templateRegions, templatesFor, type LayoutTemplate as Template } from "../core/templates";
import type { BookSettings, MaskKind, Project, SlotSettings } from "../core/types";
import { Modal } from "./Dialogs";
import { Field, NumberInput, Segmented, Select, TextInput, Toggle } from "./fields";

/** Small swatch of an outline, drawn with the real CSS. */
export function MaskSwatch({ kind }: { kind: MaskKind }) {
  const mask = masks.find((item) => item.kind === kind)!;
  const style: React.CSSProperties = kind === "rounded" ? { borderRadius: 6 } : kind === "pill" ? { width: "72%", aspectRatio: "2 / 1" } : {};
  for (const line of mask.css) {
    const [property, value] = line.replace(/;$/, "").split(/:\s*(.*)/s);
    if (property === "border-radius") style.borderRadius = value;
    if (property === "clip-path") style.clipPath = value;
  }
  return <span className="mask-swatch" style={style} />;
}

export function MaskPicker({ value, onChange, allowClip = true }: { value: MaskKind; onChange: (kind: MaskKind) => void; allowClip?: boolean }) {
  return (
    <div className="mask-grid" role="radiogroup" aria-label="形">
      {masks
        .filter((mask) => allowClip || !mask.clip)
        .map((mask) => (
          <button key={mask.kind} className={mask.kind === value ? "active" : ""} role="radio" aria-checked={mask.kind === value} onClick={() => onChange(mask.kind)} title={mask.label} aria-label={mask.label}>
            <MaskSwatch kind={mask.kind} />
          </button>
        ))}
    </div>
  );
}

function outlineStyle(slot: SlotSettings, scale: number): React.CSSProperties {
  if (slot.shape === "none" || slot.shape === "rounded") return { borderRadius: Math.max(1, slot.radius * scale) };
  const css = outlineDeclarations(slot).join("");
  return { borderRadius: /border-radius:\s*([^;]+)/.exec(css)?.[1], clipPath: /clip-path:\s*([^;]+)/.exec(css)?.[1] };
}

function TemplatePicture({ template, w, h }: { template: Template; w: number; h: number }) {
  const scale = Math.min(150 / w, 130 / h);
  return (
    <span className="template-picture" style={{ width: w * scale, height: h * scale }}>
      {templateRegions(template, w, h).map((region, index) => (
        <i
          key={index}
          style={{
            left: region.x * scale,
            top: region.y * scale,
            width: region.w * scale,
            height: region.h * scale,
            ...outlineStyle(region.slot, scale),
          }}
        />
      ))}
    </span>
  );
}

type TemplateDialogProps = {
  width: number;
  height: number;
  note: string;
  /** Layouts the user saved. */
  own: Template[];
  /** How many regions the current division has (0: nothing to save). */
  savable: number;
  onSave: (label: string) => void;
  onRemove: (id: string) => void;
  onPick: (template: Template) => void;
  onClose: () => void;
};

export function TemplateDialog({ width, height, note, own, savable, onSave, onRemove, onPick, onClose }: TemplateDialogProps) {
  const [label, setLabel] = useState("");
  return (
    <Modal title="レイアウト" subtitle={note} icon={<LayoutTemplate size={18} />} onClose={onClose} wide>
      <h3 className="template-heading">自分のレイアウト</h3>
      {own.length > 0 && (
        <div className="template-grid">
          {own.map((template) => (
            <div key={template.id} className="own-layout">
              <button onClick={() => onPick(template)}>
                <TemplatePicture template={template} w={width} h={height} />
                <strong>{template.label}</strong>
                <small>{regionCount(template)} 枠</small>
              </button>
              <button className="own-remove" onClick={() => onRemove(template.id)} title={`「${template.label}」を一覧から消す`} aria-label={`「${template.label}」を一覧から消す`}>
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
      {savable > 0 ? (
        <form
          className="save-layout"
          onSubmit={(event) => {
            event.preventDefault();
            onSave(label);
            setLabel("");
          }}
        >
          <TextInput value={label} placeholder="名前（例: 商品紹介）" onChange={setLabel} />
          <button className="ghost-button" type="submit">
            <Save size={14} />
            今の並べ方（{savable} 枠）を保存
          </button>
        </form>
      ) : (
        own.length === 0 && <p className="field-help">枠を並べたあとにここを開くと、並べ方に名前を付けて保存し、ほかのページでも使えます。</p>
      )}
      <h3 className="template-heading">ひな形</h3>
      <div className="template-grid">
        {templatesFor(width, height).map((template) => (
          <button key={template.id} onClick={() => onPick(template)}>
            <TemplatePicture template={template} w={width} h={height} />
            <strong>{template.label}</strong>
            <small>{regionCount(template)} 枠</small>
          </button>
        ))}
      </div>
    </Modal>
  );
}

export type NewProjectChoice = { kind: "site"; w: number; h: number } | { kind: "book"; w: number; h: number; direction: BookSettings["direction"]; title: string };

export function NewProjectDialog({ onCreate, onClose }: { onCreate: (choice: NewProjectChoice) => void; onClose: () => void }) {
  const [kind, setKind] = useState<NewProjectChoice["kind"]>("site");
  const [sizes, setSizes] = useState({ site: siteSizes[0].id, book: "ebook" });
  const size = sizes[kind];
  const setSize = (value: string) => setSizes({ ...sizes, [kind]: value });
  const [custom, setCustom] = useState({ w: 768, h: 1024 });
  const [direction, setDirection] = useState<BookSettings["direction"]>("ltr");
  const [title, setTitle] = useState("");
  const presets = kind === "book" ? pageSizes : siteSizes;
  const preset = presets.find((item) => item.id === size);
  const page = preset ?? custom;
  const kinds = [
    { value: "site" as const, icon: MonitorSmartphone, label: "Webサイト", text: "HTML / CSS / JS と Foling 用に書き出す" },
    { value: "book" as const, icon: BookOpen, label: "電子書籍", text: "決まった大きさのページを作り、EPUB で書き出す" },
  ];
  return (
    <Modal
      title="新しく作る"
      onClose={onClose}
      footer={
        <>
          <span />
          <div className="button-row">
            <button className="ghost-button" onClick={onClose}>キャンセル</button>
            <button className="primary-button" onClick={() => onCreate(kind === "book" ? { kind, w: page.w, h: page.h, direction, title: title.trim() || "Untitled" } : { kind, w: page.w, h: page.h })}>作成</button>
          </div>
        </>
      }
    >
      <div className="kind-list" role="radiogroup" aria-label="作るもの">
        {kinds.map((item) => {
          const Icon = item.icon;
          return (
            <button key={item.value} role="radio" aria-checked={kind === item.value} className={kind === item.value ? "active" : ""} onClick={() => setKind(item.value)}>
              <Icon size={19} strokeWidth={1.7} />
              <span>
                <strong>{item.label}</strong>
                <small>{item.text}</small>
              </span>
            </button>
          );
        })}
      </div>
      <div className="form-grid">
        {kind === "book" && (
          <Field label="書名">
            <TextInput value={title} placeholder="Untitled" onChange={setTitle} />
          </Field>
        )}
        <Field label="ページの大きさ">
          <Select value={size} options={[...presets.map((item) => ({ value: item.id, label: `${item.label}（${item.w} × ${item.h}）` })), { value: "custom", label: "自分で決める" }]} onChange={setSize} />
        </Field>
        {size === "custom" && (
          <Field label="幅・高さ">
            <div className="inline-pair">
              <NumberInput value={custom.w} min={100} max={4000} onChange={(w) => setCustom({ ...custom, w })} />
              <NumberInput value={custom.h} min={100} max={20000} onChange={(h) => setCustom({ ...custom, h })} />
            </div>
          </Field>
        )}
        {kind === "book" && <DirectionField value={direction} onChange={setDirection} />}
      </div>
      <p className="field-help">ページは、枠をいくつ置いてもこの大きさのままです。大きさはあとから変えられます。</p>
    </Modal>
  );
}

function DirectionField({ value, onChange }: { value: BookSettings["direction"]; onChange: (value: BookSettings["direction"]) => void }) {
  return (
    <Field label="開く向き" hint="縦書きの本は右開きにします">
      <Segmented<BookSettings["direction"]>
        value={value}
        onChange={onChange}
        options={[
          { value: "ltr", label: "左開き（横書き）" },
          { value: "rtl", label: "右開き（縦書き）" },
        ]}
      />
    </Field>
  );
}

export function BookDialog({
  project,
  onChange,
  onResize,
  onClose,
}: {
  project: Project;
  onChange: (change: (project: Project) => Project, key?: string) => void;
  onResize: (w: number, h: number) => void;
  onClose: () => void;
}) {
  const book = project.book!;
  const page = project.screens[0];
  const set = (patch: Partial<BookSettings>, key?: string) => onChange((current) => ({ ...current, book: { ...current.book!, ...patch } }), key);
  const images = Object.values(project.assets);
  const preset = pageSizes.find((item) => item.w === page.canvasWidth && item.h === page.canvasHeight);
  return (
    <Modal title="本の設定" subtitle="EPUB に書き込まれる情報とページの大きさ" icon={<BookOpen size={18} />} onClose={onClose}>
      <div className="form-grid">
        <Field label="書名">
          <TextInput value={project.head.title} onChange={(title) => onChange((current) => ({ ...current, head: { ...current.head, title } }), "book-title")} />
        </Field>
        <Field label="著者">
          <TextInput value={book.author} onChange={(author) => set({ author }, "book-author")} />
        </Field>
        <Field label="出版者">
          <TextInput value={book.publisher} onChange={(publisher) => set({ publisher }, "book-publisher")} />
        </Field>
        <Field label="ページの大きさ">
          <Select
            value={preset?.id ?? "custom"}
            options={[...pageSizes.map((item) => ({ value: item.id, label: `${item.label}（${item.w} × ${item.h}）` })), { value: "custom", label: `${page.canvasWidth} × ${page.canvasHeight}` }]}
            onChange={(id) => {
              const next = pageSizes.find((item) => item.id === id);
              if (next) onResize(next.w, next.h);
            }}
          />
        </Field>
        <DirectionField value={book.direction} onChange={(direction) => set({ direction })} />
        <Field label="見開き">
          <Toggle value={book.spread} onChange={(spread) => set({ spread })} label={book.spread ? "横向きの画面では2ページ並べる" : "1ページずつ表示"} />
        </Field>
        <Field label="表紙画像" hint="本棚に出る画像。読み込んだ画像から選びます">
          <Select value={book.cover} options={[{ value: "", label: images.length ? "指定しない" : "画像を読み込むと選べます" }, ...images.map((asset) => ({ value: asset.id, label: asset.name }))]} onChange={(cover) => set({ cover })} />
        </Field>
      </div>
      <p className="field-help">大きさを変えても、置いたものの位置と大きさは変わりません。ページからはみ出したものは切れて表示されます。</p>
    </Modal>
  );
}
