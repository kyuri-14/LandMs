// SPDX-License-Identifier: AGPL-3.0-or-later
//
// E-book page list (left panel): thumbnails, add / copy / reorder / delete.

import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { pageTitle } from "../core/book";
import { buildHtflTree } from "../core/htfl";
import type { Project, Screen } from "../core/types";
import { assetResolver, renderWeb } from "../core/web";
import { PageThumb } from "./Picker";

type Props = {
  project: Project;
  current: string;
  onSelect: (id: string) => void;
  onAdd: (copy: boolean) => void;
  onMove: (id: string, to: number) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => void;
};

/** Redrawn only when this page, the modules, the images or the theme change. */
const Thumb = memo(
  function Thumb({ project, screen }: { project: Project; screen: Screen }) {
    const code = useMemo(() => {
      const tree = buildHtflTree(project, { screenIds: [screen.id], singlePage: true, resolveAsset: assetResolver(project) });
      return renderWeb(project, tree, { scripts: false, inline: true });
    }, [project, screen]);
    return <PageThumb code={code} w={screen.canvasWidth} h={screen.canvasHeight} width={132} maxHeight={176} />;
  },
  (before, after) =>
    before.screen === after.screen &&
    before.project.modules === after.project.modules &&
    before.project.assets === after.project.assets &&
    before.project.variables === after.project.variables &&
    before.project.cssReset === after.project.cssReset,
);

export function Pages({ project, current, onSelect, onAdd, onMove, onDelete, onRename }: Props) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const index = project.screens.findIndex((screen) => screen.id === current);
  return (
    <div className="pages">
      <div className="button-row page-actions">
        <button className="ghost-button small" onClick={() => onAdd(false)} title="今のページの次に白いページを追加">
          <Plus size={13} />
          追加
        </button>
        <button className="ghost-button small" onClick={() => onAdd(true)} title="今のページを複製">
          <Copy size={13} />
          複製
        </button>
        <button className="ghost-button small" onClick={() => onMove(current, index - 1)} disabled={index <= 0} title="前へ動かす" aria-label="前へ動かす">
          <ArrowUp size={13} />
        </button>
        <button className="ghost-button small" onClick={() => onMove(current, index + 1)} disabled={index >= project.screens.length - 1} title="後ろへ動かす" aria-label="後ろへ動かす">
          <ArrowDown size={13} />
        </button>
        <button className="ghost-button small" onClick={() => onDelete(current)} disabled={project.screens.length < 2} title="このページを削除" aria-label="このページを削除">
          <Trash2 size={13} />
        </button>
      </div>
      <ol className="page-list">
        {project.screens.map((screen, position) => (
          <li
            key={screen.id}
            className={`${screen.id === current ? "active" : ""} ${over === position && dragged ? "drop" : ""}`}
            draggable
            onDragStart={(event) => {
              setDragged(screen.id);
              event.dataTransfer.setData("text/plain", "landms-page");
              event.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(event) => {
              if (!dragged) return;
              event.preventDefault();
              setOver(position);
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragged) onMove(dragged, position);
              setDragged(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragged(null);
              setOver(null);
            }}
          >
            <button onClick={() => onSelect(screen.id)} aria-label={`${position + 1}ページ目を編集`}>
              <Thumb project={project} screen={screen} />
            </button>
            <label>
              <span>{position + 1}</span>
              <input value={screen.name} placeholder={pageTitle(screen, position)} onChange={(event) => onRename(screen.id, event.target.value)} aria-label={`${position + 1}ページ目の名前（目次に載ります）`} />
            </label>
          </li>
        ))}
      </ol>
      <p className="panel-tip">ドラッグで順番を変えられます。名前は電子書籍の目次になります。</p>
    </div>
  );
}
