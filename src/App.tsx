// SPDX-License-Identifier: AGPL-3.0-or-later
//
// LandMs editor shell: top bar, panels, canvas / preview and dialogs.

import {
  Bell,
  BookOpen,
  Braces,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Code2,
  Eye,
  FilePlus2,
  FolderOpen,
  Frame,
  ImagePlus,
  Layers3,
  LayoutTemplate,
  Maximize,
  MousePointer2,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  Save,
  Settings2,
  Shapes,
  Slash,
  Square,
  SquareDashedMousePointer,
  TriangleAlert,
  Type,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createBookProject, insertPage, movePage, pageTitle, resizePages } from "./core/book";
import { builtinByName } from "./core/builtins";
import { epubFiles } from "./core/epub";
import { moduleFileYaml, parseModuleFile } from "./core/foling";
import { buildFolingHtml, buildHtflTree, htflFiles, moduleDefinition } from "./core/htfl";
import { isFree } from "./core/layout";
import { createBlankProject, createFrame, createFreeSiteProject, createModuleInstance, createRoot, createStarterProject, withModule, type FramePreset } from "./core/project";
import { parseProject, serializeProject } from "./core/projectFile";
import { describeCondition, validateScreens } from "./core/screens";
import { createShape } from "./core/shapes";
import { drawnSlot, layoutFromFrame, nextSlotName, parseLayouts, setFreeHeight, splitSlot } from "./core/regions";
import { createTemplateFrame, isEmptyFreeFrame, slotStarterModule, templateSlots, type LayoutTemplate as Template } from "./core/templates";
import { cloneWithNewIds, countEmptySlots, findNode, insertNode, mapNode, mapSnapshot, moveNode, newId, removeNode, updateRoot } from "./core/tree";
import type { FolingModuleDef, FrameNode, LayoutMode, LayoutNode, ModuleNode, Project, Screen, ShapeKind } from "./core/types";
import { buildWeb, singleFileHtml, webFiles } from "./core/web";
import { Canvas, type CanvasHandle, type CreateRequest, type DragPayload, type DropTarget, type TextEdit, type Tool, type TransformCommit } from "./editor/Canvas";
import { CodeDialog, FolingDialog, ScreenDialog, ScreenIcon, SettingsDialog, UpdateDialog, type CodeTab, type UpdateState } from "./editor/Dialogs";
import { Inspector } from "./editor/Inspector";
import { BookDialog, NewProjectDialog, TemplateDialog, type NewProjectChoice } from "./editor/LayoutDialogs";
import { Layers, Library } from "./editor/LeftPanel";
import { rankModules } from "./editor/measure";
import { setContent } from "./editor/moduleFields";
import { Pages } from "./editor/Pages";
import { emptySlot, fillSlot, fitNode, frameToFlex, frameToFree, orderIndex, resizeModule, type FitOptions, type OrderMove } from "./editor/placementOps";
import { Preview } from "./editor/Preview";
import { useEditorStore } from "./editor/store";
import { alignPlacement } from "./editor/transform";
import {
  appVersion,
  checkForUpdate,
  updateErrorMessage,
  exportEpub,
  exportFiles,
  exportTextFile,
  isDesktop,
  notify,
  openProjectFile,
  pickFolingProject,
  pickImage,
  pickModuleFiles,
  revealFolder,
  saveProjectFile,
  type AvailableUpdate,
} from "./platform";

const LAYOUTS_KEY = "landms:layouts";
const AUTOSAVE_KEY = "landms:autosave";
const AUTO_UPDATE_KEY = "landms:auto-update";
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;

function loadInitialProject(): Project {
  try {
    const saved = window.localStorage.getItem(AUTOSAVE_KEY);
    if (saved) return parseProject(saved);
  } catch {
    // A broken autosave must never keep the editor from starting.
  }
  return createStarterProject();
}

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || !element.tagName) return false;
  return element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName);
}

function safeFileName(name: string): string {
  return name.normalize("NFKC").replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "LandMs";
}

type Toast = { id: number; message: string; tone: "info" | "error"; action?: { label: string; run: () => void } };

const tools: Array<{ tool: Tool; label: string; key: string; icon: typeof Square }> = [
  { tool: "select", label: "選択・移動", key: "V", icon: MousePointer2 },
  { tool: "slot", label: "区画を描く", key: "S", icon: SquareDashedMousePointer },
  { tool: "frame", label: "自由配置フレーム", key: "F", icon: Frame },
  { tool: "rect", label: "長方形", key: "R", icon: Square },
  { tool: "ellipse", label: "楕円", key: "O", icon: Circle },
  { tool: "line", label: "線", key: "L", icon: Slash },
  { tool: "text", label: "テキスト", key: "T", icon: Type },
  { tool: "image", label: "画像", key: "I", icon: ImagePlus },
];

const toolKeys: Record<string, Tool> = { v: "select", s: "slot", f: "frame", r: "rect", m: "rect", o: "ellipse", l: "line", t: "text", i: "image" };

/** Natural size of an image (data URL), scaled down to at most `max` px wide. */
function imageSize(src: string, max: number): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const w = image.naturalWidth || 320;
      const h = image.naturalHeight || 200;
      const scale = Math.min(1, max / w);
      resolve({ w: Math.round(w * scale), h: Math.round(h * scale) });
    };
    image.onerror = () => resolve({ w: 320, h: 200 });
    image.src = src;
  });
}

export default function App() {
  const store = useEditorStore(loadInitialProject);
  const { project, screen, selection, commit, select } = store;
  const drag = useRef<DragPayload | null>(null);
  const canvasRef = useRef<CanvasHandle>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [editRequest, setEditRequest] = useState<{ id: string; path: number[] | null } | null>(null);
  const [ownLayouts, setOwnLayouts] = useState<Template[]>(() => {
    try {
      return parseLayouts(window.localStorage.getItem(LAYOUTS_KEY));
    } catch {
      return [];
    }
  });
  const [revealId, setRevealId] = useState<string | null>(null);
  const hintedFlexDraw = useRef(false);
  const clipboard = useRef<{ node: LayoutNode; defs: FolingModuleDef[] } | null>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);

  const [panel, setPanel] = useState<"library" | "layers" | "pages">("library");
  const [mode, setMode] = useState<"design" | "preview">("design");
  const [zoom, setZoom] = useState(0.7);
  const [toast, setToast] = useState<Toast | null>(null);
  const [code, setCode] = useState<{ tab: CodeTab; file?: string } | null>(null);
  const [screenDialog, setScreenDialog] = useState<{ screen: Screen | null } | null>(null);
  const [folingOpen, setFolingOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fileMenu, setFileMenu] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [bookOpen, setBookOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [version, setVersion] = useState("");
  const [updateOpen, setUpdateOpen] = useState(false);
  const [update, setUpdate] = useState<UpdateState>({ status: "idle", message: "" });
  const availableUpdate = useRef<AvailableUpdate | null>(null);
  const [autoUpdate, setAutoUpdate] = useState(() => {
    try {
      return window.localStorage.getItem(AUTO_UPDATE_KEY) !== "off";
    } catch {
      return true;
    }
  });

  const showToast = useCallback((message: string, tone: Toast["tone"] = "info", action?: Toast["action"]) => setToast({ id: Date.now(), message, tone, action }), []);
  const showError = useCallback((message: string) => showToast(message, "error"), [showToast]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast((current) => (current?.id === toast.id ? null : current)), toast.action || toast.message.includes("\n") ? 12000 : 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    void appVersion().then(setVersion);
  }, []);

  // ---------- autosave & title ----------

  const autosaveWarned = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(project));
      } catch {
        if (!autosaveWarned.current) {
          autosaveWarned.current = true;
          showError("自動保存の容量を超えました（画像が多い場合など）。「保存」でファイルに保存してください。");
        }
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [project, showError]);

  useEffect(() => {
    document.title = `${store.dirty ? "• " : ""}${project.name} — LandMs`;
  }, [project.name, store.dirty]);

  // ---------- derived ----------

  const tree = useMemo(() => buildHtflTree(project), [project]);
  const issues = useMemo(() => (project.book ? [] : validateScreens(project.screens)), [project.book, project.screens]);
  const isBook = !!project.book;
  const pageIndex = project.screens.findIndex((item) => item.id === screen.id);

  // ---------- zoom ----------

  const fitZoom = useCallback(() => {
    const width = workspaceRef.current?.clientWidth ?? 1000;
    const height = workspaceRef.current?.clientHeight ?? 800;
    const byWidth = (width - 96) / screen.canvasWidth;
    // A page is looked at as a whole; a site scrolls.
    const fit = isBook ? Math.min(byWidth, (height - 190) / screen.canvasHeight) : byWidth;
    setZoom(Math.max(0.2, Math.min(1, Math.floor(fit * 100) / 100)));
  }, [isBook, screen.canvasHeight, screen.canvasWidth]);
  useEffect(() => {
    fitZoom();
  }, [fitZoom]);
  const changeZoom = useCallback((delta: number) => setZoom((value) => Math.max(0.2, Math.min(2, Math.round((value + delta) * 100) / 100))), []);

  // ---------- tree edits ----------

  const updateNode = useCallback(
    (id: string, change: (node: LayoutNode) => LayoutNode, key?: string) => commit((current) => updateRoot(current, screen.id, (root) => mapNode(root, id, change)), { key }),
    [commit, screen.id],
  );

  /** Where a click-to-add goes: into the selected frame, after the selected module, else into <main>. */
  const defaultTarget = useCallback((): DropTarget => {
    const root = screen.root;
    const location = selection.id ? findNode(root, selection.id) : null;
    if (location?.node.kind === "frame" && location.node.id !== root.id) return { parentId: location.node.id, index: location.node.children.length };
    if (location && location.node.kind !== "frame" && location.parent) return { parentId: location.parent.id, index: location.index + 1 };
    const main = root.children.find((child) => child.kind === "frame" && child.tag === "main");
    return main ? { parentId: main.id, index: (main as typeof root).children.length } : { parentId: root.id, index: root.children.length };
  }, [screen.root, selection.id]);

  /** Inner size of a free frame on the canvas (for placements made without a pointer). */
  const frameSizeOf = useCallback((frameId: string) => canvasRef.current?.measureFrame(frameId)?.frame, []);

  /** Insert a new node; in a free frame it gets a placement (at the drop point, or centred). */
  const insertAt = useCallback(
    (target: DropTarget, node: LayoutNode, def?: FolingModuleDef, fit: FitOptions & { scale?: number } = {}) => {
      const parent = findNode(screen.root, target.parentId)?.node;
      if (parent?.kind === "frame" && parent.slot) {
        const filled = fillSlot(parent, node, fit.scale);
        commit((current) => updateRoot(def ? withModule(current, def) : current, screen.id, (root) => mapNode(root, parent.id, () => filled)), { select: { id: filled.id, path: null } });
        return filled;
      }
      const ready =
        parent?.kind === "frame"
          ? fitNode(node, parent, { frame: target.frame ?? (isFree(parent) ? frameSizeOf(parent.id) : undefined), point: target.point, ...fit })
          : node;
      commit((current) => updateRoot(def ? withModule(current, def) : current, screen.id, (root) => insertNode(root, target.parentId, target.index, ready)), {
        select: { id: ready.id, path: null },
      });
      return ready;
    },
    [commit, frameSizeOf, screen.id, screen.root],
  );

  const addModule = useCallback(
    (name: string, target = defaultTarget()) => {
      const def = moduleDefinition(project, name);
      if (!def) return showError(`モジュール「${name}」が見つかりません。`);
      const parent = findNode(screen.root, target.parentId)?.node;
      if (parent?.kind === "frame" && parent.slot) {
        const w = parent.place?.w ?? parent.width.value;
        const h = parent.place?.h ?? parent.height.value;
        const scale = w > 0 && h > 0 ? rankModules(project, [def], { w, h, slot: parent.slot }, screen.canvasWidth)[0].fit.scale : 1;
        insertAt(target, createModuleInstance(def), def, { scale });
        return;
      }
      // Dropped modules are placed by their corner: their size is only known once drawn.
      insertAt(target, createModuleInstance(def), def, { anchor: "corner" });
    },
    [defaultTarget, insertAt, project, screen.canvasWidth, screen.root, showError],
  );

  /** Put a module into a region, or swap the module that is there for another one. */
  const placeModule = useCallback(
    (nodeId: string, def: FolingModuleDef, scale: number) => {
      const node = findNode(screen.root, nodeId)?.node;
      if (!node) return;
      const slot = node.kind === "frame" && node.slot ? node : emptySlot(node, createFrame("column"));
      const filled = fillSlot(slot, createModuleInstance(def), scale);
      setTool("select");
      commit((current) => updateRoot(withModule(current, def), screen.id, (root) => mapNode(root, nodeId, () => filled)), { select: { id: filled.id, path: null } });
    },
    [commit, screen.id, screen.root],
  );

  const clearToSlot = useCallback(
    (nodeId: string) => {
      const node = findNode(screen.root, nodeId)?.node;
      if (!node) return;
      const slot = emptySlot(node, createFrame("column"));
      commit((current) => updateRoot(current, screen.id, (root) => mapNode(root, nodeId, () => slot)), { select: { id: slot.id, path: null } });
    },
    [commit, screen.id, screen.root],
  );

  // ---------- layout templates ----------

  /** Where a template goes and how much room it gets. */
  const templateTarget = useMemo((): { kind: "fill"; frame: FrameNode; w: number; h: number } | { kind: "page" | "below"; w: number; h: number } | { kind: "insert"; target: DropTarget; w: number; h: number } => {
    const root = screen.root;
    const selected = selection.id ? findNode(root, selection.id) : null;
    const node = selected?.node;
    if (node?.kind === "frame" && node.id !== root.id && (node.slot || isEmptyFreeFrame(node))) {
      const w = node.place?.w || (node.width.mode === "fixed" ? node.width.value : 0) || screen.canvasWidth;
      const h = node.place?.h || (node.height.mode === "fixed" ? node.height.value : 0) || 480;
      return { kind: "fill", frame: node, w, h };
    }
    if (isFree(root)) {
      if (isEmptyFreeFrame(root)) return { kind: "fill", frame: root, w: screen.canvasWidth, h: root.height.mode === "fixed" ? root.height.value : screen.canvasHeight };
      return { kind: project.book ? "page" : "below", w: screen.canvasWidth, h: screen.canvasHeight };
    }
    // Next to the section that holds the selection, never inside a freely placed composition.
    let location = selected;
    let outer: { parent: FrameNode; index: number } | null = null;
    while (location?.parent) {
      if (!isFree(location.parent)) {
        const intoSelf = location === selected && location.node.kind === "frame" && !isFree(location.node) && !location.node.slot;
        outer = intoSelf ? { parent: location.node as FrameNode, index: (location.node as FrameNode).children.length } : { parent: location.parent, index: location.index + 1 };
        if (intoSelf) break;
        if (location.parent.layout.direction === "column") break;
      }
      location = findNode(root, location.parent.id);
    }
    const main = root.children.find((child): child is FrameNode => child.kind === "frame" && child.tag === "main" && !isFree(child));
    const place = outer ?? (main ? { parent: main, index: main.children.length } : { parent: root, index: root.children.length });
    const [, right, , left] = place.parent.layout.padding;
    return { kind: "insert", target: { parentId: place.parent.id, index: place.index }, w: Math.max(200, screen.canvasWidth - left - right), h: Math.round(screen.canvasHeight * 0.75) };
  }, [project.book, screen, selection.id]);

  const applyTemplate = (template: Template, height: number) => {
    setTemplateOpen(false);
    const target = templateTarget;
    const { w } = target;
    if (target.kind === "fill" && !target.frame.slot) {
      const frame = target.frame;
      updateNode(frame.id, (node) => ({ ...(node as FrameNode), children: templateSlots(template, w, target.h) }));
      select(frame.id);
      return;
    }
    if (target.kind === "page") {
      const added = insertPage(project, screen.id, false);
      commit(() => updateRoot(added.project, added.id, (root) => ({ ...root, children: templateSlots(template, w, target.h) })), { screenId: added.id, select: { id: null, path: null } });
      showToast("このページには中身があるので、次に新しいページを追加しました。");
      return;
    }
    const frame = createTemplateFrame(template, w, target.kind === "fill" ? target.h : height);
    if (target.kind === "fill") {
      insertAt({ parentId: target.frame.id, index: 0 }, frame);
      return;
    }
    if (target.kind === "below") {
      const bottom = screen.root.children.reduce((lowest, child) => Math.max(lowest, (child.place?.y ?? 0) + (child.place?.h ?? 0)), 0);
      const rootHeight = Math.max(bottom + height, screen.root.height.value);
      const placed: FrameNode = {
        ...frame,
        width: { mode: "fixed", value: w },
        place: { x: 0, y: bottom, w, h: height, rotation: 0, flipX: false, flipY: false, horizontal: "scale", vertical: "top", pw: w, ph: rootHeight },
      };
      commit((current) => updateRoot(current, screen.id, (root) => {
        const taller = setFreeHeight(root, rootHeight);
        return { ...taller, children: [...taller.children, placed] };
      }), { select: { id: placed.id, path: null } });
      setRevealId(placed.id);
      return;
    }
    if (target.kind === "insert") setRevealId(insertAt(target.target, frame).id);
  };

  /** The free frame the user is working in: the selected one, the one around the selection, or the page. */
  const currentFreeFrame = useMemo((): FrameNode | null => {
    let location = selection.id ? findNode(screen.root, selection.id) : null;
    while (location) {
      if (location.node.kind === "frame" && isFree(location.node)) return location.node;
      location = location.parent ? findNode(screen.root, location.parent.id) : null;
    }
    return isFree(screen.root) ? screen.root : null;
  }, [screen.root, selection.id]);

  // New sections can land far below the visible part of the page: bring them into view once drawn.
  useEffect(() => {
    if (!revealId) return;
    // The page has to grow first, or there is nothing to scroll to.
    const timer = window.setTimeout(() => {
      canvasRef.current?.reveal(revealId);
      setRevealId(null);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [revealId]);

  /** Draw regions by hand. A page that lines its sections up first gets an empty section to draw in. */
  const drawRegions = () => {
    setTemplateOpen(false);
    setMode("design");
    if (!currentFreeFrame && templateTarget.kind === "insert") {
      const area = insertAt(templateTarget.target, createFrame("free", { name: "自分のレイアウト", height: { mode: "fixed", value: templateTarget.h } }));
      setRevealId(area.id);
      showToast("区画を描くための空の枠を追加しました。この中にドラッグして描いてください。");
    }
    setTool("slot");
  };

  const splitRegion = (slotId: string, direction: "columns" | "rows", count: number, gap: number) => {
    const location = findNode(screen.root, slotId);
    if (location?.node.kind !== "frame" || !location.parent) return;
    const parts = splitSlot(location.node, direction, count, gap);
    updateNode(location.parent.id, (node) => ({ ...(node as FrameNode), children: (node as FrameNode).children.flatMap((child) => (child.id === slotId ? parts : [child])) }));
  };

  const storeLayouts = (layouts: Template[]): boolean => {
    try {
      window.localStorage.setItem(LAYOUTS_KEY, JSON.stringify(layouts));
    } catch {
      showError("レイアウトを保存できませんでした。保存できる容量が足りない可能性があります。");
      return false;
    }
    setOwnLayouts(layouts);
    return true;
  };

  const currentLayout = (label: string): Template | null => {
    const frame = currentFreeFrame;
    if (!frame) return null;
    const isRoot = frame.id === screen.root.id;
    const measured = frameSizeOf(frame.id);
    const w = isRoot ? screen.canvasWidth : measured?.w ?? frame.place?.w ?? screen.canvasWidth;
    const h = frame.height.mode === "fixed" ? frame.height.value : measured?.h ?? screen.canvasHeight;
    return layoutFromFrame(frame, label, w, h);
  };

  const saveLayout = (label: string) => {
    const layout = currentLayout(label);
    if (layout && storeLayouts([layout, ...ownLayouts])) showToast(`「${layout.label}」を自分のレイアウトに保存しました。`);
  };

  const removeLayout = (id: string) => {
    const before = ownLayouts;
    const removed = before.find((item) => item.id === id);
    if (removed && storeLayouts(before.filter((item) => item.id !== id))) showToast(`「${removed.label}」を一覧から消しました。`, "info", { label: "元に戻す", run: () => void storeLayouts(before) });
  };

  const addFrame = useCallback((preset: FramePreset, target = defaultTarget()) => insertAt(target, createFrame(preset)), [defaultTarget, insertAt]);

  // ---------- assets ----------

  const addImage = useCallback(async (): Promise<{ src: string; name: string; dataUrl: string } | null> => {
    try {
      const picked = await pickImage();
      if (!picked) return null;
      const used = new Set(Object.values(project.assets).map((asset) => asset.name));
      const dot = picked.name.lastIndexOf(".");
      const base = (dot > 0 ? picked.name.slice(0, dot) : picked.name).normalize("NFKC").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "image";
      const extension = dot > 0 ? picked.name.slice(dot + 1).toLowerCase() : "png";
      let name = `${base}.${extension}`;
      for (let n = 2; used.has(name); n += 1) name = `${base}-${n}.${extension}`;
      const id = newId("a");
      commit((current) => ({ ...current, assets: { ...current.assets, [id]: { id, name, mime: picked.mime, data: picked.data } } }));
      return { src: `images/${name}`, name: dot > 0 ? picked.name.slice(0, dot) : picked.name, dataUrl: `data:${picked.mime};base64,${picked.data}` };
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
      return null;
    }
  }, [commit, project.assets, showError]);

  /** An image shape from a picked file, at its natural proportions. */
  const imageShape = useCallback(
    async (box: { w: number; h: number } | null) => {
      const picked = await addImage();
      if (!picked) return null;
      const natural = box && box.w > 8 && box.h > 8 ? box : null;
      return { picked, natural };
    },
    [addImage],
  );

  const addShape = useCallback(
    async (kind: ShapeKind, target = defaultTarget()) => {
      if (kind === "image") {
        const result = await imageShape(null);
        if (!result) return;
        const dims = await imageSize(result.picked.dataUrl, 480);
        insertAt(
          target,
          createShape("image", {
            name: result.picked.name,
            image: { src: result.picked.src, alt: result.picked.name, fit: "cover" },
            width: { mode: "fixed", value: dims.w },
            height: { mode: "fixed", value: dims.h },
          }),
        );
        return;
      }
      const node = insertAt(target, createShape(kind));
      if (kind === "text") setEditRequest({ id: node.id, path: null });
    },
    [defaultTarget, imageShape, insertAt],
  );

  const moveIntoSlot = useCallback(
    (id: string, slot: FrameNode) => {
      const node = findNode(screen.root, id)?.node;
      if (!node) return;
      const filled = fillSlot(slot, node, node.kind === "module" ? node.box?.scale ?? 1 : 1);
      commit((current) => updateRoot(current, screen.id, (root) => mapNode(removeNode(root, id), slot.id, () => filled)), { select: { id, path: null } });
    },
    [commit, screen.id, screen.root],
  );

  const handleDrop = useCallback(
    (target: DropTarget, payload: DragPayload) => {
      if (payload.kind === "module") addModule(payload.name, target);
      else if (payload.kind === "frame") addFrame(payload.preset as FramePreset, target);
      else if (payload.kind === "shape") void addShape(payload.shape, target);
      else {
        const parent = findNode(screen.root, target.parentId)?.node;
        if (parent?.kind === "frame" && parent.slot) return moveIntoSlot(payload.id, parent);
        commit(
          (current) =>
            updateRoot(current, screen.id, (root) => {
              const moved = moveNode(root, payload.id, target.parentId, target.index);
              if (parent?.kind !== "frame") return moved;
              return mapNode(moved, payload.id, (node) => fitNode(node, parent, { frame: target.frame ?? (isFree(parent) ? frameSizeOf(parent.id) : undefined), point: target.point, size: target.size }));
            }),
          { select: { id: payload.id, path: null } },
        );
      }
    },
    [addFrame, addModule, addShape, commit, frameSizeOf, moveIntoSlot, screen.id, screen.root],
  );

  // ---------- drawing tools ----------

  const handleCreate = useCallback(
    async ({ tool: drawTool, target, box }: CreateRequest) => {
      const parent = findNode(screen.root, target.parentId)?.node;
      // The region tool stays on, so several regions can be drawn in a row.
      if (drawTool !== "slot") setTool("select");
      if (!parent || parent.kind !== "frame") return;
      const free = isFree(parent);
      if (drawTool === "slot") {
        if (!box) {
          // A plain click picks the region under the pointer.
          const at = target.point;
          const hit = at && [...parent.children].reverse().find(({ place }) => place && at.x >= place.x && at.x <= place.x + place.w && at.y >= place.y && at.y <= place.y + place.h);
          if (hit) {
            select(hit.id);
            setTool("select");
          }
          return;
        }
        if (box.w < 8 || box.h < 8) return;
        if (!free) return showToast("ここは中身を順に並べる枠なので、区画を自由に描けません。左の「自分で区切る」を押すと、描ける枠を追加します。");
        const slot = drawnSlot(nextSlotName(parent), box, target.frame ?? { w: screen.canvasWidth, h: parent.height.value });
        commit((current) => updateRoot(current, screen.id, (root) => insertNode(root, parent.id, parent.children.length, slot)), { select: { id: slot.id, path: null } });
        return;
      }
      if (!free && !hintedFlexDraw.current) {
        hintedFlexDraw.current = true;
        showToast("整列（flex）フレームなので、並びの中に追加しました。描いた位置に置くには「自由配置」フレームの中に描いてください（フレームの設定で切り替えられます）。");
      }
      const size = (w: number, h: number) => ({ width: { mode: "fixed" as const, value: Math.max(4, Math.round(w)) }, height: { mode: "fixed" as const, value: Math.max(4, Math.round(h)) } });
      const fit: FitOptions = free && box ? { box } : {};
      if (drawTool === "frame") {
        const frame = createFrame("free", box ? size(box.w, box.h) : free ? size(480, 320) : {});
        insertAt(target, frame, undefined, fit);
        return;
      }
      if (drawTool === "image") {
        const result = await imageShape(box);
        if (!result) return;
        // The asset was added a moment ago, so read the size from the picked data, not from `project`.
        const dims = result.natural ?? (await imageSize(result.picked.dataUrl, free ? Math.min(480, (target.frame?.w ?? 960) * 0.6) : 480));
        const shape = createShape("image", { name: result.picked.name, image: { src: result.picked.src, alt: result.picked.name, fit: "cover" }, ...size(dims.w, dims.h) });
        insertAt(target, shape, undefined, free && box ? { box: { ...box, w: dims.w, h: dims.h } } : {});
        return;
      }
      if (drawTool === "text") {
        const text = createShape("text", box ? { width: { mode: "fixed", value: Math.max(40, Math.round(box.w)) } } : {});
        const point = target.point ? { x: target.point.x, y: target.point.y - (text.text.fontSize * text.text.lineHeight) / 2 } : undefined;
        const node = insertAt({ ...target, point }, text, undefined, free && box ? { box: { ...box, h: 0 } } : { anchor: "corner" });
        setEditRequest({ id: node.id, path: null });
        return;
      }
      if (drawTool === "line") {
        const line = createShape("line", box ? { width: { mode: "fixed", value: Math.max(4, Math.round(box.w)) } } : {});
        insertAt(target, line, undefined, free && box ? { box: { ...box, h: line.strokeWidth } } : {});
        return;
      }
      insertAt(target, createShape(drawTool, box ? size(box.w, box.h) : {}), undefined, fit);
    },
    [commit, imageShape, insertAt, screen.canvasWidth, screen.id, screen.root, select, showToast],
  );

  const handleTransform = useCallback(
    ({ id, place, width, height, reparent }: TransformCommit) => {
      if (reparent) {
        const parent = findNode(screen.root, reparent.parentId)?.node;
        if (parent?.kind === "frame" && parent.slot) return moveIntoSlot(id, parent);
        commit(
          (current) =>
            updateRoot(current, screen.id, (root) => {
              const moved = moveNode(root, id, reparent.parentId, reparent.index);
              if (parent?.kind !== "frame") return moved;
              return mapNode(moved, id, (node) => fitNode(node, parent, { frame: reparent.frame, point: reparent.point, size: reparent.size, anchor: "corner" }));
            }),
          { select: { id, path: null } },
        );
        return;
      }
      updateNode(id, (node) => {
        // A module resized on an artboard follows its box from then on.
        const resized = node.kind === "module" && place && (width || height) ? resizeModule(node, { w: node.place?.w ?? place.w, h: node.place?.h ?? place.h }, width, height) : { ...node, ...(width ? { width } : {}), ...(height ? { height } : {}) };
        return place ? { ...resized, place } : resized;
      });
    },
    [commit, moveIntoSlot, screen.id, screen.root, updateNode],
  );

  const handleEditText = useCallback(
    ({ id, path, text }: TextEdit) => {
      const node = findNode(screen.root, id)?.node;
      if (!node) return;
      if (node.kind === "module" && path) {
        updateNode(id, (current) => ({ ...(current as ModuleNode), snapshot: mapSnapshot((current as ModuleNode).snapshot, path, (target) => setContent(target, text)) }));
        return;
      }
      if (node.kind === "shape" && node.shape === "text") {
        // An emptied text box is removed, like in Illustrator and Figma.
        if (!text.trim()) {
          commit((current) => updateRoot(current, screen.id, (root) => removeNode(root, id)), { select: { id: null, path: null } });
          return;
        }
        updateNode(id, (current) => (current.kind === "shape" ? { ...current, text: { ...current.text, content: text } } : current));
      }
    },
    [commit, screen.id, screen.root, updateNode],
  );

  const handleSettle = useCallback(
    (updates: Array<{ id: string; place: NonNullable<LayoutNode["place"]> }>) =>
      commit(
        (current) => updateRoot(current, screen.id, (root) => updates.reduce((tree, update) => mapNode(tree, update.id, (node) => ({ ...node, place: update.place })), root)),
        { transient: true },
      ),
    [commit, screen.id],
  );

  /** Switch a frame between flex and free layout without moving anything on screen. */
  const setFrameMode = useCallback(
    (frameId: string, layoutMode: LayoutMode) => {
      if (layoutMode === "free") {
        const measurement = canvasRef.current?.measureFrame(frameId);
        if (!measurement) return showError("キャンバスで位置を測れませんでした。もう一度お試しください。");
        updateNode(frameId, (node) => (node.kind === "frame" ? frameToFree(node, measurement) : node));
      } else {
        updateNode(frameId, (node) => (node.kind === "frame" ? frameToFlex(node) : node));
      }
    },
    [showError, updateNode],
  );

  const reorderSelected = useCallback(
    (move: OrderMove) => {
      const id = selection.id;
      const location = id ? findNode(screen.root, id) : null;
      if (!id || !location?.parent) return;
      const index = orderIndex(location.index, location.parent.children.length, move);
      if (index === null) return;
      const parentId = location.parent.id;
      commit((current) => updateRoot(current, screen.id, (root) => moveNode(root, id, parentId, index)));
    },
    [commit, screen.id, screen.root, selection.id],
  );

  const alignSelected = useCallback(
    (edge: Parameters<typeof alignPlacement>[1]) => {
      const id = selection.id;
      const node = id ? findNode(screen.root, id)?.node : null;
      if (!id || !node?.place) return;
      updateNode(id, (current) => (current.place ? { ...current, place: alignPlacement(current.place, edge) } : current));
    },
    [screen.root, selection.id, updateNode],
  );

  /** Arrow keys: move a freely placed element by 1 px (10 px with Shift). */
  const nudgeSelected = useCallback(
    (dx: number, dy: number) => {
      const id = selection.id;
      const node = id ? findNode(screen.root, id)?.node : null;
      if (!id || !node?.place) return false;
      updateNode(id, (current) => (current.place ? { ...current, place: { ...current.place, x: current.place.x + dx, y: current.place.y + dy } } : current), `nudge-${id}`);
      return true;
    },
    [screen.root, selection.id, updateNode],
  );

  const deleteSelected = useCallback(() => {
    const id = selection.id;
    if (!id || id === screen.root.id) return;
    const location = findNode(screen.root, id);
    if (!location?.parent) return;
    const parent = location.parent;
    const next = parent.children[location.index + 1] ?? parent.children[location.index - 1];
    commit((current) => updateRoot(current, screen.id, (root) => removeNode(root, id)), { select: { id: next?.id ?? parent.id, path: null } });
  }, [commit, screen.id, screen.root, selection.id]);

  const duplicateSelected = useCallback(() => {
    const id = selection.id;
    if (!id || id === screen.root.id) return;
    const location = findNode(screen.root, id);
    if (!location?.parent) return;
    const copy = cloneWithNewIds(location.node);
    copy.name = `${location.node.name} のコピー`;
    // In a free frame the copy is offset so it does not hide exactly behind the original.
    if (copy.place) copy.place = { ...copy.place, x: copy.place.x + 16, y: copy.place.y + 16 };
    insertAt({ parentId: location.parent.id, index: location.index + 1 }, copy, undefined, copy.place ? { box: { x: copy.place.x, y: copy.place.y, w: copy.place.w, h: copy.place.h, rotation: copy.place.rotation } } : {});
  }, [insertAt, screen.root, selection.id]);

  const usedDefs = useCallback(
    (node: LayoutNode): FolingModuleDef[] => {
      const defs: FolingModuleDef[] = [];
      const walk = (current: LayoutNode) => {
        if (current.kind === "module") {
          const def = moduleDefinition(project, current.module);
          if (def) defs.push(def);
        } else if (current.kind === "frame") current.children.forEach(walk);
      };
      walk(node);
      return defs;
    },
    [project],
  );

  const copySelected = useCallback(() => {
    const location = selection.id ? findNode(screen.root, selection.id) : null;
    if (!location || location.node.id === screen.root.id) return false;
    clipboard.current = { node: location.node, defs: usedDefs(location.node) };
    showToast(`「${location.node.name}」をコピーしました。他の画面にも貼り付けられます。`);
    return true;
  }, [screen.root, selection.id, showToast, usedDefs]);

  const paste = useCallback(() => {
    const entry = clipboard.current;
    if (!entry) return;
    const target = defaultTarget();
    const parent = findNode(screen.root, target.parentId)?.node;
    const copy = cloneWithNewIds(entry.node);
    // Into a free frame: keep the copied position, nudged so it is visible; elsewhere fitNode lays it out.
    const fit: FitOptions =
      copy.place && parent?.kind === "frame" && isFree(parent)
        ? { box: { x: copy.place.x + 16, y: copy.place.y + 16, w: copy.place.w, h: copy.place.h, rotation: copy.place.rotation } }
        : {};
    const node = parent?.kind === "frame" ? fitNode(copy, parent, { frame: isFree(parent) ? frameSizeOf(parent.id) : undefined, ...fit }) : copy;
    commit(
      (current) => {
        let next = current;
        for (const def of entry.defs) next = withModule(next, def);
        return updateRoot(next, screen.id, (root) => (parent?.kind === "frame" && parent.slot ? mapNode(root, parent.id, () => fillSlot(parent, copy)) : insertNode(root, target.parentId, target.index, node)));
      },
      { select: { id: node.id, path: null } },
    );
  }, [commit, defaultTarget, frameSizeOf, screen.id, screen.root]);

  const selectParent = useCallback(() => {
    if (selection.path?.length) return select(selection.id, null);
    const location = selection.id ? findNode(screen.root, selection.id) : null;
    if (location?.parent) select(location.parent.id);
  }, [screen.root, select, selection.id, selection.path]);

  // ---------- Foling modules ----------

  const registerModules = useCallback(
    (sources: Array<{ name: string; text: string }>, origin: string) => {
      const imported: FolingModuleDef[] = [];
      const failures: string[] = [];
      for (const source of sources) {
        try {
          imported.push(...parseModuleFile(source.text));
        } catch (error) {
          failures.push(`${source.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (imported.length) {
        commit((current) => {
          const modules = { ...current.modules };
          for (const def of imported) {
            // A Foling module may not take the name of a LandMs built-in.
            const name = builtinByName[def.name] ? `${def.name}-foling` : def.name;
            modules[name] = { def: { ...def, name }, source: "imported", origin };
          }
          return { ...current, modules };
        });
        setPanel("library");
      }
      if (failures.length) showError(`読み込めないファイルがありました: ${failures.join(" / ")}`);
      else if (imported.length) showToast(`${imported.length} 件の Foling モジュールを読み込みました。`);
      else showError("モジュールが見つかりませんでした。");
    },
    [commit, showError, showToast],
  );

  const importModuleFiles = useCallback(async () => {
    try {
      const files = await pickModuleFiles();
      if (files.length) registerModules(files, files.map((file) => file.name).join(", "));
    } catch (error) {
      showError(String(error));
    }
  }, [registerModules, showError]);

  const importFolingProject = useCallback(async () => {
    try {
      const picked = await pickFolingProject();
      if (!picked) return;
      if (!picked.files.length) return showError("このフォルダーの modules/ にモジュール（.yaml）がありません。");
      registerModules(picked.files, picked.folder);
    } catch (error) {
      showError(String(error));
    }
  }, [registerModules, showError]);

  const removeImported = useCallback(
    (name: string) => {
      const inUse = project.screens.some((item) => JSON.stringify(item.root).includes(`"module":${JSON.stringify(name)}`));
      if (inUse) return showError(`「${name}」は配置中のため外せません。先にキャンバスから削除してください。`);
      commit((current) => {
        const modules = { ...current.modules };
        delete modules[name];
        return { ...current, modules };
      });
    },
    [commit, project.screens, showError],
  );

  // ---------- export ----------

  const runExport = useCallback(
    async (kind: "web" | "single" | "htfl" | "modules" | "epub", node?: ModuleNode) => {
      const base = safeFileName(project.book ? project.head.title || project.name : project.name);
      const notes: string[] = [];
      const empty = kind === "modules" ? 0 : countEmptySlots(project);
      if (empty) notes.push(`空の区画が ${empty} 個あり、その部分は空白になります。`);
      try {
        let result: string | null = null;
        if (kind === "web") result = await exportFiles(`${base}-web`, webFiles(project));
        if (kind === "htfl") result = await exportFiles(`${base}-htfl`, htflFiles(project, tree));
        if (kind === "epub") {
          const { files, warnings } = epubFiles(project);
          result = await exportEpub(`${base}.epub`, files);
          notes.push(...warnings);
        }
        if (kind === "single") result = await exportTextFile(`${base}.html`, singleFileHtml(project), "html", "HTML");
        if (kind === "modules") {
          const defs = node
            ? [{ ...(moduleDefinition(project, node.module) ?? { name: node.module, css: "" }), snapshot: node.snapshot }]
            : [...tree.modules, ...Object.values(project.modules).filter((entry) => entry.source === "imported" && !tree.modules.some((def) => def.name === entry.def.name)).map((entry) => entry.def)];
          if (!defs.length) return showError("書き出すモジュールがありません。");
          result = await exportTextFile(node ? `${defs[0].name}.yaml` : `${base}-modules.yaml`, moduleFileYaml(defs, "# Foling modules exported from LandMs"), "yaml", "Foling module");
        }
        if (!result) return;
        const folder = result;
        const isFolder = isDesktop && (kind === "web" || kind === "htfl");
        showToast(
          `${kind === "htfl" ? `HTFL プロジェクトを書き出しました: ${result}（Foling の「プロジェクトフォルダを選択」で開けます）` : `書き出しました: ${result}`}${notes.length ? `\n${notes.slice(0, 4).join("\n")}${notes.length > 4 ? `\nほか ${notes.length - 4} 件` : ""}` : ""}`,
          "info",
          isFolder ? { label: "フォルダーを開く", run: () => void revealFolder(folder).catch((error) => showError(String(error))) } : undefined,
        );
      } catch (error) {
        showError(`書き出しに失敗しました: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    [project, showError, showToast, tree],
  );

  // ---------- project files ----------

  const save = useCallback(
    async (saveAs = false) => {
      try {
        const path = await saveProjectFile(serializeProject(project), safeFileName(project.name), saveAs ? null : store.filePath);
        if (path === undefined) return;
        store.markSaved(path);
        showToast(path ? `保存しました: ${path}` : "プロジェクトファイル（.landms）をダウンロードしました。");
      } catch (error) {
        showError(`保存できませんでした: ${String(error)}`);
      }
    },
    [project, showError, showToast, store],
  );

  const open = useCallback(async () => {
    try {
      const file = await openProjectFile();
      if (!file) return;
      store.load(parseProject(file.text), file.path);
      showToast(`「${file.path ?? "プロジェクト"}」を開きました。`);
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
    }
  }, [showError, showToast, store]);

  const newProject = useCallback(
    (choice: NewProjectChoice | "starter") => {
      if (store.dirty && !window.confirm("保存していない変更があります。新しいプロジェクトを作りますか？（今の内容は「元に戻す」では戻せません）")) return;
      setNewOpen(false);
      setMode("design");
      if (choice === "starter") {
        store.load(createStarterProject(), null, true);
        return;
      }
      if (choice.kind === "book") store.load(createBookProject(choice, choice.direction, choice.title), null, true);
      else store.load(choice.kind === "site-free" ? createFreeSiteProject() : createBlankProject(), null, true);
      setPanel(choice.kind === "book" ? "pages" : "library");
      // An empty artboard starts with the question "how should it be divided?".
      setTemplateOpen(choice.kind !== "site-flow");
    },
    [store],
  );

  // ---------- e-book pages ----------

  const addPage = (copy: boolean) => {
    const added = insertPage(project, screen.id, copy);
    commit(() => added.project, { screenId: added.id });
  };

  const goToPage = (index: number) => {
    const next = project.screens[index];
    if (next) store.setScreen(next.id);
  };

  const deletePage = (id: string) => {
    if (project.screens.length < 2) return;
    const index = project.screens.findIndex((item) => item.id === id);
    const next = project.screens[index + 1] ?? project.screens[index - 1];
    commit((current) => ({ ...current, screens: current.screens.filter((item) => item.id !== id) }), { screenId: next.id });
  };

  const exportStarter = async (name: string, w: number, h: number) => {
    const def = slotStarterModule(name, w, h);
    try {
      const result = await exportTextFile(`${def.name}.yaml`, moduleFileYaml([def], "# LandMs の区画に合わせたモジュールのひな形。Foling の modules/ に置いて作り込み、LandMs で読み込んでください。"), "yaml", "Foling module");
      if (result) showToast(`ひな形を書き出しました: ${result}（Foling で中身を作り、「読み込む」で戻せます）`);
    } catch (error) {
      showError(`書き出しに失敗しました: ${String(error)}`);
    }
  };

  // ---------- updates ----------

  const checkUpdates = useCallback(
    async (manual: boolean) => {
      if (!isDesktop) {
        if (manual) {
          setUpdate({ status: "idle", message: "アップデートはデスクトップ版（Tauri）で利用できます。Web版は常に最新のページが読み込まれます。" });
          setUpdateOpen(true);
        }
        return;
      }
      if (manual) setUpdateOpen(true);
      setUpdate({ status: "checking" });
      try {
        const found = await checkForUpdate();
        availableUpdate.current = found;
        if (!found) {
          setUpdate({ status: "idle", message: "LandMs は最新です。" });
          return;
        }
        setUpdate({ status: "available", version: found.version, notes: found.notes });
        if (!manual) {
          await notify("LandMs アップデート", `バージョン ${found.version} を利用できます`);
          showToast(`LandMs ${found.version} を利用できます。`, "info", { label: "詳細", run: () => setUpdateOpen(true) });
        }
      } catch (error) {
        setUpdate({ status: manual ? "error" : "idle", message: updateErrorMessage(error) });
      }
    },
    [showToast],
  );

  const installUpdate = useCallback(async () => {
    const found = availableUpdate.current;
    if (!found) return;
    try {
      window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(project));
    } catch {
      // ignore
    }
    setUpdate({ status: "installing", progress: null });
    try {
      await found.install((progress) => setUpdate({ status: "installing", progress }));
    } catch (error) {
      setUpdate({ status: "error", message: `アップデートに失敗しました: ${String(error)}` });
    }
  }, [project]);

  useEffect(() => {
    if (!isDesktop || !autoUpdate) return;
    const first = window.setTimeout(() => void checkUpdates(false), 3000);
    const interval = window.setInterval(() => void checkUpdates(false), UPDATE_INTERVAL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [autoUpdate, checkUpdates]);

  const setAutoUpdatePreference = (value: boolean) => {
    setAutoUpdate(value);
    try {
      window.localStorage.setItem(AUTO_UPDATE_KEY, value ? "on" : "off");
    } catch {
      // ignore
    }
  };

  // ---------- screens ----------

  const saveScreen = (draft: Screen, copyFrom: string | null) => {
    const exists = project.screens.some((item) => item.id === draft.id);
    if (exists) {
      commit((current) => ({ ...current, screens: current.screens.map((item) => (item.id === draft.id ? { ...draft, root: item.root } : item)) }));
    } else {
      const source = copyFrom ? project.screens.find((item) => item.id === copyFrom) : null;
      const root = source ? cloneWithNewIds(source.root) : createRoot([createFrame("header"), createFrame("main"), createFrame("footer")]);
      commit((current) => ({ ...current, screens: [...current.screens, { ...draft, root }] }), { screenId: draft.id });
    }
    setScreenDialog(null);
  };

  const deleteScreen = (id: string) => {
    commit((current) => ({ ...current, screens: current.screens.filter((item) => item.id !== id) }));
    setScreenDialog(null);
  };

  // ---------- keyboard ----------

  const handleKey = useCallback(
    (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      // Dialogs handle their own keys (Escape); nothing behind them may change.
      if (document.querySelector(".modal-backdrop")) return;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === "z") {
        event.preventDefault();
        if (event.shiftKey) store.redo();
        else store.undo();
      } else if (mod && key === "y") {
        event.preventDefault();
        store.redo();
      } else if (mod && key === "s") {
        event.preventDefault();
        void save(event.shiftKey);
      } else if (mod && key === "o") {
        event.preventDefault();
        void open();
      } else if (mod && key === "d") {
        event.preventDefault();
        duplicateSelected();
      } else if (mod && key === "c") {
        if (copySelected()) event.preventDefault();
      } else if (mod && key === "v") {
        if (clipboard.current) {
          event.preventDefault();
          paste();
        }
      } else if (mod && (key === "=" || key === "+")) {
        event.preventDefault();
        changeZoom(0.1);
      } else if (mod && key === "-") {
        event.preventDefault();
        changeZoom(-0.1);
      } else if (mod && key === "0") {
        event.preventDefault();
        fitZoom();
      } else if (key === "delete" || key === "backspace") {
        if (mode === "design") {
          event.preventDefault();
          deleteSelected();
        }
      } else if (mod && (event.key === "]" || event.key === "}")) {
        event.preventDefault();
        reorderSelected(event.shiftKey ? "front" : "forward");
      } else if (mod && (event.key === "[" || event.key === "{")) {
        event.preventDefault();
        reorderSelected(event.shiftKey ? "back" : "backward");
      } else if (key.startsWith("arrow") && !mod && mode === "design") {
        const step = event.shiftKey ? 10 : 1;
        const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
        const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
        if (nudgeSelected(dx, dy)) event.preventDefault();
      } else if (isBook && (key === "pageup" || key === "pagedown") && mode === "design") {
        event.preventDefault();
        goToPage(pageIndex + (key === "pagedown" ? 1 : -1));
      } else if (key === "escape") {
        if (tool !== "select") setTool("select");
        else selectParent();
      } else if (key === "p" && !mod && !event.altKey && !event.shiftKey) {
        setMode((value) => (value === "design" ? "preview" : "design"));
      } else if (!mod && !event.altKey && toolKeys[key] && mode === "design") {
        event.preventDefault();
        setTool(toolKeys[key]);
      }
    },
    [changeZoom, copySelected, deleteSelected, duplicateSelected, fitZoom, mode, nudgeSelected, open, paste, reorderSelected, save, selectParent, store, tool],
  );

  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [handleKey]);

  // ---------- render ----------

  const screenIssues = issues.filter((issue) => issue.screenIds.includes(screen.id) || issue.screenIds.length === 0);
  const importedCount = Object.values(project.modules).filter((entry) => entry.source === "imported").length;
  const web = useMemo(() => (code ? buildWeb(project) : null), [code, project]);

  return (
    <main className={`app-shell mode-${mode}`}>
      <header className="topbar" data-tauri-drag-region>
        <div className="brand" data-tauri-drag-region>
          <span className="brand-mark" aria-hidden>
            <i />
            <i />
          </span>
          <strong>LandMs</strong>
          <span className="badge">{isDesktop ? "DESKTOP" : "WEB"}</span>
        </div>
        <div className="file-menu">
          <button className="tool-button" onClick={() => setFileMenu((value) => !value)} aria-expanded={fileMenu}>
            ファイル <ChevronDown size={13} />
          </button>
          {fileMenu && (
            <div className="menu" onMouseLeave={() => setFileMenu(false)} onClick={() => setFileMenu(false)}>
              <button onClick={() => setNewOpen(true)}><FilePlus2 size={14} />新規作成…</button>
              <button onClick={() => newProject("starter")}><FilePlus2 size={14} />サンプルを開く</button>
              <button onClick={() => void open()}><FolderOpen size={14} />開く…<kbd>Ctrl+O</kbd></button>
              <button onClick={() => void save(false)}><Save size={14} />保存<kbd>Ctrl+S</kbd></button>
              {isDesktop && <button onClick={() => void save(true)}><Save size={14} />名前を付けて保存…<kbd>Ctrl+Shift+S</kbd></button>}
              <hr />
              {isBook && <button onClick={() => setBookOpen(true)}><Settings2 size={14} />本の設定…</button>}
              {isBook && <button onClick={() => void runExport("epub")}><BookOpen size={14} />電子書籍（EPUB）を書き出す</button>}
              <button onClick={() => void runExport("web")}><Upload size={14} />HTML / CSS / JS を書き出す</button>
              <button onClick={() => void runExport("single")}><Upload size={14} />1ファイルHTMLを書き出す</button>
              <button onClick={() => void runExport("htfl")}><Upload size={14} />HTFL プロジェクトを書き出す</button>
              <button onClick={() => void runExport("modules")}><Upload size={14} />Foling モジュールを書き出す</button>
              <hr />
              <button onClick={() => void checkUpdates(true)}><RefreshCw size={14} />アップデートを確認…</button>
            </div>
          )}
        </div>
        <div className="project-name" data-tauri-drag-region>
          <input value={project.name} onChange={(event) => commit((current) => ({ ...current, name: event.target.value }), { key: "project-name" })} aria-label="プロジェクト名" />
          <span className={`save-state ${store.dirty ? "unsaved" : ""}`}>{store.dirty ? "未保存" : store.filePath ? "保存済み" : "自動保存済み"}</span>
        </div>
        <div className="top-actions">
          <button className="icon-button" onClick={store.undo} disabled={!store.canUndo} title="元に戻す（Ctrl+Z）">
            <Undo2 size={16} />
          </button>
          <button className="icon-button" onClick={store.redo} disabled={!store.canRedo} title="やり直す（Ctrl+Shift+Z）">
            <Redo2 size={16} />
          </button>
          <span className="divider" />
          <button className="tool-button" onClick={() => setFolingOpen(true)}>
            <span className="foling-mark">F</span>Foling
          </button>
          <button className="tool-button" onClick={() => setCode({ tab: "HTML" })}>
            <Code2 size={15} />コード
          </button>
          <button className={`tool-button ${mode === "preview" ? "active" : ""}`} onClick={() => setMode((value) => (value === "design" ? "preview" : "design"))} title="プレビュー（P）">
            {mode === "preview" ? <Pencil size={15} /> : <Eye size={15} />}
            {mode === "preview" ? "編集に戻る" : "プレビュー"}
          </button>
          <button className={`icon-button ${update.status === "available" ? "has-update" : ""}`} onClick={() => (update.status === "available" ? setUpdateOpen(true) : void checkUpdates(true))} title="アップデート">
            <Bell size={16} />
            {update.status === "available" && <i className="dot" />}
          </button>
          <button className="icon-button" onClick={() => setSettingsOpen(true)} title="設定">
            <Settings2 size={16} />
          </button>
          <button className="primary-button" onClick={() => void save(false)}>
            <Save size={14} />保存
          </button>
        </div>
      </header>

      {mode === "design" && (
        <aside className="left-panel">
          <div className="panel-tabs">
            {isBook && (
              <button className={panel === "pages" ? "active" : ""} onClick={() => setPanel("pages")}>
                <BookOpen size={14} />ページ
              </button>
            )}
            <button className={panel === "library" || (panel === "pages" && !isBook) ? "active" : ""} onClick={() => setPanel("library")}>
              <Shapes size={14} />追加
            </button>
            <button className={panel === "layers" ? "active" : ""} onClick={() => setPanel("layers")}>
              <Layers3 size={14} />レイヤー
            </button>
          </div>
          <div className="panel-scroll">
            {panel === "pages" && isBook ? (
              <Pages
                project={project}
                current={screen.id}
                onSelect={(id) => store.setScreen(id)}
                onAdd={addPage}
                onMove={(id, to) => commit((current) => movePage(current, id, to))}
                onDelete={deletePage}
                onRename={(id, name) => commit((current) => ({ ...current, screens: current.screens.map((item) => (item.id === id ? { ...item, name } : item)) }), { key: `page-name-${id}` })}
              />
            ) : panel !== "layers" ? (
              <Library
                onOpenTemplates={() => setTemplateOpen(true)}
                onDrawRegions={drawRegions}
                project={project}
                drag={drag}
                onAddModule={(name) => addModule(name)}
                onAddFrame={(preset) => addFrame(preset)}
                onAddShape={(kind) => void addShape(kind)}
                onImport={() => setFolingOpen(true)}
                onRemoveImported={removeImported}
              />
            ) : (
              <Layers
                screen={screen}
                selection={selection}
                drag={drag}
                onSelect={(id) => select(id)}
                onToggleHidden={(id) => updateNode(id, (node) => ({ ...node, hidden: !node.hidden }))}
                onRename={(id, name) => updateNode(id, (node) => ({ ...node, name }))}
                onDrop={handleDrop}
              />
            )}
          </div>
        </aside>
      )}

      <section className="workspace" ref={workspaceRef}>
        {mode === "design" ? (
          <>
            <div className="canvas-toolbar">
              {isBook ? (
                <div className="page-nav">
                  <button onClick={() => goToPage(pageIndex - 1)} disabled={pageIndex <= 0} title="前のページ（Page Up）" aria-label="前のページ">
                    <ChevronLeft size={15} />
                  </button>
                  <span>
                    <strong>{pageIndex + 1}</strong> / {project.screens.length}
                  </span>
                  <button onClick={() => goToPage(pageIndex + 1)} disabled={pageIndex >= project.screens.length - 1} title="次のページ（Page Down）" aria-label="次のページ">
                    <ChevronRight size={15} />
                  </button>
                  <button onClick={() => addPage(false)} title="次に白いページを追加">
                    <Plus size={14} />ページ
                  </button>
                  <button onClick={() => setBookOpen(true)} title="書名・著者・ページの大きさ">
                    <Settings2 size={14} />本の設定
                  </button>
                  <button className="page-export" onClick={() => void runExport("epub")}>
                    <BookOpen size={14} />EPUB
                  </button>
                </div>
              ) : (
              <div className="screen-tabs">
                {project.screens.map((item) => {
                  const warned = issues.some((issue) => issue.screenIds.includes(item.id));
                  return (
                    <button key={item.id} className={item.id === screen.id ? "active" : ""} onClick={() => store.setScreen(item.id)} onDoubleClick={() => setScreenDialog({ screen: item })} title={`${describeCondition(item)}（ダブルクリックで設定）`}>
                      <ScreenIcon icon={item.icon} />
                      {item.name}
                      <small>{describeCondition(item)}</small>
                      {warned && <TriangleAlert size={12} className="warn-icon" />}
                    </button>
                  );
                })}
                <button className="screen-settings" onClick={() => setScreenDialog({ screen })} title="この画面の設定">
                  <Settings2 size={14} />
                </button>
                <button className="screen-add" onClick={() => setScreenDialog({ screen: null })} title="画面を追加">
                  <Plus size={14} />
                </button>
              </div>
              )}
              {screenIssues.length > 0 && (
                <div className="issue-banner">
                  <TriangleAlert size={14} />
                  <span>{screenIssues[0].message}</span>
                  {screenIssues.length > 1 && <small>ほか {screenIssues.length - 1} 件</small>}
                  <button className="link-button" onClick={() => setScreenDialog({ screen })}>設定を開く</button>
                </div>
              )}
            </div>
            <div className={`canvas-area ${screenIssues.length ? "has-issues" : ""}`} onClick={(event) => event.target === event.currentTarget && select(null)}>
              <div className="canvas-label">
                <span>
                  {isBook ? <BookOpen size={12} /> : <ScreenIcon icon={screen.icon} size={12} />} {isBook ? pageTitle(screen, pageIndex) : screen.name}
                </span>
                <small>
                  {isBook ? `${screen.canvasWidth} × ${screen.canvasHeight}` : `${screen.canvasWidth}px · ${describeCondition(screen)}`}
                </small>
              </div>
              <Canvas
                ref={canvasRef}
                project={project}
                screen={screen}
                zoom={zoom}
                selection={selection}
                drag={drag}
                tool={tool}
                editRequest={editRequest}
                onEditRequestHandled={() => setEditRequest(null)}
                onSelect={(id, path) => select(id, path ?? null)}
                onDrop={handleDrop}
                onCreate={(request) => void handleCreate(request)}
                onTransform={handleTransform}
                onEditText={handleEditText}
                onSettle={handleSettle}
                onKeyDown={handleKey}
                onZoom={changeZoom}
              />
            </div>
            <div className="tool-palette" role="toolbar" aria-label="ツール">
              <button onClick={() => setTemplateOpen(true)} title="レイアウトを決める（自分で区切る・ひな形）">
                <LayoutTemplate size={17} strokeWidth={1.8} />
              </button>
              {tools.map((entry) => {
                const Icon = entry.icon;
                return (
                  <button key={entry.tool} className={tool === entry.tool ? "active" : ""} onClick={() => setTool(entry.tool)} title={`${entry.label}（${entry.key}）`} aria-pressed={tool === entry.tool}>
                    <Icon size={17} strokeWidth={1.8} />
                    <kbd>{entry.key}</kbd>
                  </button>
                );
              })}
            </div>
            {tool === "slot" && (
              <div className="draw-bar" role="status">
                <span>ドラッグして区画を描きます（続けて描けます）</span>
                {isFree(screen.root) && !isBook && (
                  <button className="ghost-button small" onClick={() => updateNode(screen.root.id, (node) => setFreeHeight(node as FrameNode, ((node as FrameNode).height.value || screen.canvasHeight) + 400))}>
                    ページを下に伸ばす
                  </button>
                )}
                <button className="primary-button small" onClick={() => setTool("select")}>
                  描き終える
                </button>
              </div>
            )}
            <div className="zoom-control">
              <button onClick={() => changeZoom(-0.1)} title="縮小（Ctrl+-）">
                <ZoomOut size={14} />
              </button>
              <button className="zoom-value" onClick={() => setZoom(1)} title="100%">
                {Math.round(zoom * 100)}%
              </button>
              <button onClick={() => changeZoom(0.1)} title="拡大（Ctrl++）">
                <ZoomIn size={14} />
              </button>
              <button onClick={fitZoom} title="画面に合わせる（Ctrl+0）">
                <Maximize size={14} />
              </button>
            </div>
          </>
        ) : (
          <Preview project={project} initialWidth={screen.canvasWidth} onError={showError} />
        )}
      </section>

      {mode === "design" && (
        <aside className="right-panel">
          <Inspector
            project={project}
            screen={screen}
            selection={selection}
            tree={tree}
            update={updateNode}
            onSelect={(id, path) => select(id, path ?? null)}
            onDuplicate={duplicateSelected}
            onDelete={deleteSelected}
            onPickImage={async () => (await addImage())?.src ?? null}
            onExportModule={(node) => void runExport("modules", node)}
            onShowCode={(path) => setCode({ tab: "HTFL", file: `${path}/config.yaml` })}
            onError={showError}
            onSetFrameMode={setFrameMode}
            onReorder={reorderSelected}
            onAlign={alignSelected}
            onPlaceModule={placeModule}
            onClearToSlot={clearToSlot}
            onOpenTemplates={() => setTemplateOpen(true)}
            onSplitSlot={splitRegion}
            onPlaceImage={() => void addShape("image")}
            onImportModules={() => setFolingOpen(true)}
            onExportStarter={(name, w, h) => void exportStarter(name, w, h)}
          />
        </aside>
      )}

      {code && web && (
        <CodeDialog
          web={web}
          htfl={htflFiles(project, tree)}
          folingHtml={buildFolingHtml(tree)}
          initialTab={code.tab}
          initialFile={code.file}
          onClose={() => setCode(null)}
          onExport={(kind) => void runExport(kind)}
        />
      )}
      {screenDialog && (
        <ScreenDialog
          project={project}
          screen={screenDialog.screen}
          onClose={() => setScreenDialog(null)}
          onSave={saveScreen}
          onDelete={deleteScreen}
          createDraft={() => ({ id: newId("s"), name: `Screen ${project.screens.length + 1}`, icon: "desktop", canvasWidth: 1024, canvasHeight: 768, minWidth: null, maxWidth: null, root: createRoot() })}
        />
      )}
      {newOpen && <NewProjectDialog onCreate={newProject} onClose={() => setNewOpen(false)} />}
      {bookOpen && project.book && (
        <BookDialog project={project} onChange={(change, key) => commit(change, { key })} onResize={(w, h) => commit((current) => resizePages(current, w, h))} onClose={() => setBookOpen(false)} />
      )}
      {templateOpen && (
        <TemplateDialog
          key={`${templateTarget.w}x${templateTarget.h}`}
          width={templateTarget.w}
          height={templateTarget.h}
          fixedSize={templateTarget.kind === "fill" || templateTarget.kind === "page"}
          note={
            templateTarget.kind === "fill"
              ? "選んだ枠を区画に分けます。区画をクリックすると、合うモジュールを選べます。"
              : templateTarget.kind === "page"
                ? "次に新しいページを追加して、区画に分けます。"
                : "区画に分けた段を追加します。区画をクリックすると、合うモジュールを選べます。"
          }
          own={ownLayouts}
          savable={currentLayout("")?.drawn?.regions.length ?? 0}
          onDraw={drawRegions}
          onSave={saveLayout}
          onRemove={removeLayout}
          onPick={applyTemplate}
          onClose={() => setTemplateOpen(false)}
        />
      )}
      {folingOpen && (
        <FolingDialog
          importedCount={importedCount}
          onClose={() => setFolingOpen(false)}
          onImportFiles={() => void importModuleFiles()}
          onImportProject={() => void importFolingProject()}
          onExportHtfl={() => void runExport("htfl")}
          onExportModules={() => void runExport("modules")}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          project={project}
          version={version}
          autoUpdate={autoUpdate}
          onAutoUpdate={setAutoUpdatePreference}
          onChange={(change, key) => commit(change, { key })}
          onCheckUpdate={() => void checkUpdates(true)}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {updateOpen && <UpdateDialog state={update} version={version} onCheck={() => void checkUpdates(true)} onInstall={() => void installUpdate()} onClose={() => setUpdateOpen(false)} />}

      {toast && (
        <div className={`toast ${toast.tone}`} role="status">
          {toast.tone === "error" ? <TriangleAlert size={15} /> : <Braces size={15} />}
          <span>{toast.message}</span>
          {toast.action && (
            <button
              className="toast-action"
              onClick={() => {
                toast.action?.run();
                setToast(null);
              }}
            >
              {toast.action.label}
            </button>
          )}
          <button className="toast-close" onClick={() => setToast(null)} aria-label="閉じる">
            <X size={14} />
          </button>
        </div>
      )}
    </main>
  );
}
