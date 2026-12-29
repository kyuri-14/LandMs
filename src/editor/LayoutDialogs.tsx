// SPDX-License-Identifier: AGPL-3.0-or-later
// Dialogs for starting a project, choosing a layout template and e-book settings.

import { BookOpen, LayoutTemplate, MonitorSmartphone, Move } from "lucide-react";
import { useState } from "react";
import { pageSizes } from "../core/book";
import { masks } from "../core/masks";
import { templateRegions, templatesFor, type LayoutTemplate as Template } from "../core/templates";
import type { BookSettings, MaskKind, Project } from "../core/types";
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
            borderRadius: region.slot.shape === "ellipse" ? "50%" : region.slot.shape === "arch" ? "50% 50% 0 0 / 40% 40% 0 0" : Math.max(1, region.slot.radius * scale),
          }}
        />
      ))}
    </span>
  );
}

type TemplateDialogProps = {
  width: number;
  height: number;
  /** E-book pages and empty frames have a fixed size already. */
  fixedSize: boolean;
  note: string;
  onPick: (template: Template, height: number) => void;
  onClose: () => void;
};

export function TemplateDialog({ width, height, fixedSize, note, onPick, onClose }: TemplateDialogProps) {
  const [h, setH] = useState(height);
  return (
    <Modal title="レイアウトを選ぶ" subtitle={note} icon={<LayoutTemplate size={18} />} onClose={onClose} wide>
      <div className="template-size">
        <span>大きさ</span>
        <strong>{Math.round(width)}</strong> ×{" "}
        {fixedSize ? <strong>{Math.round(h)} px</strong> : <NumberInput value={Math.round(h)} min={80} max={6000} onChange={setH} />}
      </div>
      <div className="template-grid">
        {templatesFor(width, h).map((template) => (
          <button key={template.id} onClick={() => onPick(template, h)}>
            <TemplatePicture template={template} w={width} h={h} />
            <strong>{template.label}</strong>
            <small>{template.cells.length} 区画</small>
          </button>
        ))}
      </div>
    </Modal>
  );
}

export type NewProjectChoice = { kind: "site-free" | "site-flow" } | { kind: "book"; w: number; h: number; direction: BookSettings["direction"]; title: string };

export function NewProjectDialog({ onCreate, onClose }: { onCreate: (choice: NewProjectChoice) => void; onClose: () => void }) {
  const [kind, setKind] = useState<NewProjectChoice["kind"]>("site-free");
  const [size, setSize] = useState("ebook");
  const [custom, setCustom] = useState({ w: 768, h: 1024 });
  const [direction, setDirection] = useState<BookSettings["direction"]>("ltr");
  const [title, setTitle] = useState("");
  const preset = pageSizes.find((item) => item.id === size);
  const page = preset ?? custom;
  const kinds = [
    { value: "site-free" as const, icon: Move, label: "Webサイト（自由に置く）", text: "Illustrator のように、好きな位置と大きさで置く" },
    { value: "site-flow" as const, icon: MonitorSmartphone, label: "Webサイト（並べて作る）", text: "ヘッダー・本文・フッターを順に並べる。長い文章向き" },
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
            <button className="primary-button" onClick={() => onCreate(kind === "book" ? { kind, w: page.w, h: page.h, direction, title: title.trim() || "Untitled" } : { kind })}>作成</button>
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
      {kind === "book" && (
        <div className="form-grid">
          <Field label="書名">
            <TextInput value={title} placeholder="Untitled" onChange={setTitle} />
          </Field>
          <Field label="ページの大きさ">
            <Select value={size} options={[...pageSizes.map((item) => ({ value: item.id, label: `${item.label}（${item.w} × ${item.h}）` })), { value: "custom", label: "自分で決める" }]} onChange={setSize} />
          </Field>
          {size === "custom" && (
            <Field label="幅・高さ">
              <div className="inline-pair">
                <NumberInput value={custom.w} min={100} max={4000} onChange={(w) => setCustom({ ...custom, w })} />
                <NumberInput value={custom.h} min={100} max={4000} onChange={(h) => setCustom({ ...custom, h })} />
              </div>
            </Field>
          )}
          <DirectionField value={direction} onChange={setDirection} />
        </div>
      )}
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
