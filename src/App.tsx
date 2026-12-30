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
  ImagePlus,
  Layers3,
  Maximize,
  MousePointer2,
  Pencil,
  PenTool,
  Plus,
  Redo2,
  Ruler,
  RefreshCw,
  Save,
  Settings2,
  Shapes,
  Slash,
  Square,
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
import { createModuleInstance, withModule } from "./core/project";
import { parseProject, serializeProject } from "./core/projectFile";
import { describeCondition, validateScreens } from "./core/screens";
import { createShape } from "./core/shapes";
import { layoutFromFrame, parseLayouts, splitSlot } from "./core/regions";
import { createSampleProject, createSiteProject } from "./core/site";
import { slotStarterModule, templateSlots, type LayoutTemplate as Template } from "./core/templates";
import { cloneWithNewIds, countEmptySlots, findNode, flattenTree, insertNode, mapNode, mapSnapshot, moveNode, newId, pathTo, removeNode, removeSnapshotChild, updateRoot } from "./core/tree";
import type { FolingModuleDef, FrameNode, LayoutNode, MaskKind, ModuleNode, Project, Screen, SlotSettings } from "./core/types";
import {
  contentOf,
  createPageFrame,
  createWaku,
  fillWithModule,
  innerNodes,
  innerSize,
  isWaku,
  nextWakuName,
  ownerId,
  pageToWaku,
  placeWaku,
  refitChildren,
  setPageSize,
  unifyProject,
  wakuConstraints,
  withContent,
  withoutContent,
} from "./core/waku";
import { buildWeb, singleFileHtml, webFiles } from "./core/web";
import { alignItems, distributeItems, spaceItems, union, type Item, type Shifts } from "./editor/arrange";
import { Canvas, type CanvasHandle, type CreateRequest, type DragPayload, type DropTarget, type TextEdit, type Tool, type TransformCommit } from "./editor/Canvas";
import { CodeDialog, FolingDialog, ScreenDialog, ScreenIcon, SettingsDialog, UpdateDialog, type CodeTab, type UpdateState } from "./editor/Dialogs";
import type { AlignTarget, Arrangement } from "./editor/ArrangeSection";
import { Inspector } from "./editor/Inspector";
import { BookDialog, MaskPicker, NewProjectDialog, TemplateDialog, type NewProjectChoice } from "./editor/LayoutDialogs";
import { Layers, Library } from "./editor/LeftPanel";
import { naturalSize, rankModules } from "./editor/measure";
import { setContent } from "./editor/moduleFields";
import { Pages } from "./editor/Pages";
import { fitNode, reorder, type FitOptions, type OrderMove } from "./editor/placementOps";
import { Preview } from "./editor/Preview";
import { useEditorStore } from "./editor/store";
import { boundsOf, placementFromBox } from "./editor/transform";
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

const GAPS_KEY = "landms:show-gaps";
const LAYOUTS_KEY = "landms:layouts";
const AUTOSAVE_KEY = "landms:autosave";
const AUTO_UPDATE_KEY = "landms:auto-update";
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;

function loadInitialProject(): Project {
  try {
    const saved = window.localStorage.getItem(AUTOSAVE_KEY);
    if (saved) return unifyProject(parseProject(saved));
  } catch {
    // A broken autosave must never keep the editor from starting.
  }
  return createSampleProject();
}

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || !element.tagName) return false;
  return element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName);
}

function safeFileName(name: string): string {
  return name.normalize("NFKC").replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "LandMs";
}

/** Distance of a frame's inside from the page's top left corner. */
function pageOffset(root: FrameNode, id: string): { x: number; y: number } {
  return pathTo(root, id).reduce(
    (sum, step) => {
      const node = findNode(root, step)?.node;
      const border = node?.kind === "frame" ? node.style.borderWidth : 0;
      return { x: sum.x + (node?.place?.x ?? 0) + border, y: sum.y + (node?.place?.y ?? 0) + border };
    },
    { x: 0, y: 0 },
  );
}

/** A node that now belongs to another frame, at the given place in it. */
function settleIn<T extends LayoutNode>(node: T, onPage: boolean, frame: { w: number; h: number }, box: { x: number; y: number; w: number; h: number }): T {
  const place = placementFromBox({ x: box.x, y: box.y, w: box.w, h: box.h, rotation: node.place?.rotation ?? 0 }, frame, node.place);
  return { ...node, place: isWaku(node) ? { ...place, ...wakuConstraints(onPage, node.slot, place) } : place };
}

type Toast = { id: number; message: string; tone: "info" | "error"; action?: { label: string; run: () => void } };

type ToolEntry = { id: string; tool: Tool; outline?: MaskKind; label: string; key: string; icon: typeof Square };

const tools: ToolEntry[] = [
  { id: "select", tool: "select", label: "選ぶ・動かす", key: "V", icon: MousePointer2 },
  { id: "rect", tool: "waku", outline: "none", label: "四角い枠", key: "R", icon: Square },
  { id: "ellipse", tool: "waku", outline: "ellipse", label: "丸い枠（Shift で正円）", key: "O", icon: Circle },
  { id: "pen", tool: "pen", label: "自由な形の枠", key: "P", icon: PenTool },
  { id: "image", tool: "image", label: "写真を入れた枠", key: "I", icon: ImagePlus },
  { id: "text", tool: "text", label: "文字", key: "T", icon: Type },
  { id: "line", tool: "line", label: "線", key: "L", icon: Slash },
];

const toolHints: Partial<Record<Tool, string>> = {
  waku: "ドラッグして枠を描きます。ほかの枠に重ねても、中に描いてもかまいません",
  pen: "クリックで角を打ち、最初の点に戻ると閉じます。押したままなぞっても描けます",
  image: "ドラッグして、写真を入れる枠を描きます",
  text: "クリックした所に文字を書きます",
  line: "ドラッグして線を引きます（Shift でまっすぐ）",
};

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
  const { project, screen, selection, commit, select, selectMany, undo } = store;
  const drag = useRef<DragPayload | null>(null);
  const canvasRef = useRef<CanvasHandle>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [outline, setOutlineTool] = useState<MaskKind>("none");
  const [shapeMenu, setShapeMenu] = useState(false);
  const [alignTo, setAlignTo] = useState<AlignTarget>("selection");
  const [showGaps, setShowGaps] = useState(() => {
    try {
      return window.localStorage.getItem(GAPS_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const [editRequest, setEditRequest] = useState<{ id: string; path: number[] | null } | null>(null);
  const [ownLayouts, setOwnLayouts] = useState<Template[]>(() => {
    try {
      return parseLayouts(window.localStorage.getItem(LAYOUTS_KEY));
    } catch {
      return [];
    }
  });
  const clipboard = useRef<{ nodes: LayoutNode[]; defs: FolingModuleDef[] } | null>(null);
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
  /** What commands act on: content counts as its waku. */
  const activeId = ownerId(screen.root, selection.id);
  /** Everything selected, the first (or key object) first. Only things with the same owner go together. */
  const activeIds = useMemo((): string[] => {
    const parent = activeId ? findNode(screen.root, activeId)?.parent : null;
    if (!activeId) return [];
    return [activeId, ...(selection.others ?? []).filter((id) => id !== activeId && !!parent && findNode(screen.root, id)?.parent?.id === parent.id)];
  }, [activeId, screen.root, selection.others]);
  const many = activeIds.length > 1;
  /** Pages from before 0.7 line their content up; they can be turned into waku. */
  const freePage = isFree(screen.root);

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

  /** Insert a node made elsewhere; in a free frame it gets a placement. */
  const insertAt = useCallback(
    (target: DropTarget, node: LayoutNode, fit: FitOptions = {}) => {
      const parent = findNode(screen.root, target.parentId)?.node;
      const ready =
        parent?.kind === "frame"
          ? fitNode(node, parent, { frame: target.frame ?? (isFree(parent) ? frameSizeOf(parent.id) : undefined), point: target.point, ...fit })
          : node;
      commit((current) => updateRoot(current, screen.id, (root) => insertNode(root, target.parentId, target.index, ready)), { select: { id: ready.id, path: null } });
      return ready;
    },
    [commit, frameSizeOf, screen.id, screen.root],
  );

  // ---------- waku and what is in them ----------

  /** Put a new waku on the page (or inside another one). */
  const addWaku = useCallback(
    (parentId: string, frame: { w: number; h: number }, box: { x: number; y: number; w: number; h: number }, slot: SlotSettings, fill?: (waku: FrameNode) => FrameNode, defs: FolingModuleDef[] = []) => {
      const empty = createWaku(nextWakuName(screen.root), box, frame, slot, parentId === screen.root.id);
      const waku = fill ? fill(empty) : empty;
      commit((current) => updateRoot(defs.reduce(withModule, current), screen.id, (root) => insertNode(root, parentId, Number.MAX_SAFE_INTEGER, waku)), { select: { id: waku.id, path: null } });
      return waku;
    },
    [commit, screen.id, screen.root],
  );

  const placeModule = useCallback(
    (wakuId: string, def: FolingModuleDef, scale: number) => {
      commit((current) => updateRoot(withModule(current, def), screen.id, (root) => mapNode(root, wakuId, (node) => (isWaku(node) ? fillWithModule(node, def, scale) : node))), { select: { id: wakuId, path: null } });
    },
    [commit, screen.id],
  );

  /** Library: into the selected (or pointed at) waku, else into a new waku that suits the module. */
  const addModule = useCallback(
    (name: string, target?: DropTarget) => {
      const def = moduleDefinition(project, name);
      if (!def) return showError(`モジュール「${name}」が見つかりません。`);
      const id = target ? (target.fill || isWaku(findNode(screen.root, target.parentId)?.node) ? target.parentId : null) : many ? null : activeId;
      const waku = id ? findNode(screen.root, id)?.node : null;
      if (isWaku(waku)) {
        const { w, h } = innerSize(waku);
        placeModule(waku.id, def, rankModules(project, [def], { w, h, slot: waku.slot }, screen.canvasWidth)[0].fit.scale);
        return;
      }
      if (!freePage) {
        insertAt(target ?? defaultTarget(), createModuleInstance(def), { anchor: "corner" });
        commit((current) => withModule(current, def));
        return;
      }
      const page = { w: screen.canvasWidth, h: screen.root.height.value };
      const size = naturalSize(project, def, screen.canvasWidth, { w: Math.round(page.w * 0.6), h: Math.round(Math.min(page.h, screen.canvasHeight) * 0.8) });
      const point = target?.point ?? canvasRef.current?.viewCenter() ?? { x: page.w / 2, y: page.h / 2 };
      const inside = (value: number, room: number) => Math.round(Math.max(0, Math.min(room, value)));
      addWaku(screen.root.id, page, { x: inside(point.x - size.w / 2, page.w - size.w), y: inside(point.y - size.h / 2, page.h - size.h), ...size }, { shape: "none", radius: 0 }, (empty) => fillWithModule(empty, def), [def]);
    },
    [activeId, addWaku, commit, defaultTarget, freePage, insertAt, many, placeModule, project, screen, showError],
  );

  const clearContent = useCallback((wakuId: string) => updateNode(wakuId, (node) => (isWaku(node) ? withoutContent(node) : node)), [updateNode]);

  /** Turn an older page (rows and columns) into waku that look the same. */
  const convertPage = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas?.measureFrame(screen.root.id)) return showError("ページを測れませんでした。もう一度お試しください。");
    const converted = pageToWaku(screen, canvas.measureFrame);
    commit((current) => ({ ...current, screens: current.screens.map((item) => (item.id === screen.id ? converted : item)) }), { select: { id: null, path: null } });
    showToast("以前の作り方のページだったので、見た目を保って枠に変えました。「元に戻す」（Ctrl+Z）で取り消せます。", "info", { label: "元に戻す", run: undo });
  }, [commit, screen, showError, showToast, undo]);

  // Older pages become waku as soon as they are shown. Undoing it is respected: each page is tried once.
  const converted = useRef(new Set<string>());
  useEffect(() => {
    if (freePage || mode !== "design" || converted.current.has(screen.id)) return;
    const timer = window.setTimeout(() => {
      converted.current.add(screen.id);
      convertPage();
    }, 400);
    return () => window.clearTimeout(timer);
  }, [convertPage, freePage, mode, screen.id]);

  const cannotDraw = useCallback(() => {
    setTool("select");
    showToast("このページは以前の作り方（自動で並べる）なので、枠を描けません。", "info", { label: "枠に変える", run: convertPage });
  }, [convertPage, showToast]);

  // ---------- layouts ----------

  /** Where a layout goes: into the selected waku, else onto the page. */
  const templateTarget = useMemo(() => {
    const node = activeId ? findNode(screen.root, activeId)?.node : null;
    if (isWaku(node)) return { kind: "waku" as const, id: node.id, ...innerSize(node) };
    const w = screen.canvasWidth;
    const h = freePage ? screen.root.height.value : screen.canvasHeight;
    return { kind: project.book && screen.root.children.length ? ("next-page" as const) : ("page" as const), id: screen.root.id, w, h };
  }, [activeId, freePage, project.book, screen]);

  const openTemplates = () => (freePage ? setTemplateOpen(true) : cannotDraw());

  const applyTemplate = (template: Template) => {
    setTemplateOpen(false);
    const { kind, id, w, h } = templateTarget;
    const waku = templateSlots(template, w, h, kind !== "waku");
    if (kind === "next-page") {
      const added = insertPage(project, screen.id, false);
      commit(() => updateRoot(added.project, added.id, (root) => ({ ...root, children: waku })), { screenId: added.id, select: { id: null, path: null } });
      showToast("このページには中身があるので、次に新しいページを追加しました。");
      return;
    }
    updateNode(id, (node) => ({ ...(node as FrameNode), children: [...(node as FrameNode).children, ...waku] }));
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
    const frame = findNode(screen.root, templateTarget.id)?.node;
    return frame?.kind === "frame" && isFree(frame) ? layoutFromFrame(frame, label, templateTarget.w, templateTarget.h) : null;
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

  const picture = (picked: { src: string; name: string }) => createShape("image", { name: picked.name, image: { src: picked.src, alt: picked.name, fit: "cover" } });

  const placeImage = useCallback(
    async (wakuId: string) => {
      const picked = await addImage();
      if (picked) updateNode(wakuId, (node) => (isWaku(node) ? withContent(node, picture(picked)) : node));
    },
    [addImage, updateNode],
  );

  // ---------- drops and drawing ----------

  const handleDrop = useCallback(
    (target: DropTarget, payload: DragPayload) => {
      if (payload.kind === "module") return addModule(payload.name, target);
      const parent = findNode(screen.root, target.parentId)?.node;
      if (parent?.kind !== "frame") return;
      if (payload.kind === "waku") {
        if (!isFree(parent)) return cannotDraw();
        const size = { w: 240, h: payload.shape === "none" || payload.shape === "rounded" ? 160 : 240 };
        const point = target.point ?? { x: size.w / 2, y: size.h / 2 };
        addWaku(parent.id, target.frame ?? innerSize(parent), { x: point.x - size.w / 2, y: point.y - size.h / 2, ...size }, { shape: payload.shape, radius: payload.shape === "rounded" ? 24 : 0 });
        return;
      }
      const moving = findNode(screen.root, payload.id);
      if (!moving?.parent) return;
      // Content always stays at the very back of its waku.
      const index = Math.max(target.index, contentOf(parent) ? 1 : 0);
      const from = pageOffset(screen.root, moving.parent.id);
      const to = pageOffset(screen.root, parent.id);
      commit(
        (current) =>
          updateRoot(current, screen.id, (root) => {
            const moved = moveNode(root, payload.id, parent.id, index);
            if (moving.parent!.id === parent.id && isFree(parent)) return moved;
            return mapNode(moved, payload.id, (node) => {
              const { place } = node;
              if (!isFree(parent) || !place) return fitNode(node, parent, { frame: target.frame ?? (isFree(parent) ? frameSizeOf(parent.id) : undefined), point: target.point, size: target.size });
              const frame = parent.id === screen.root.id ? { w: screen.canvasWidth, h: parent.height.value } : innerSize(parent);
              // Same place on the page if that is inside the new owner, else as near as possible.
              const near = (value: number, room: number) => Math.max(0, Math.min(Math.max(0, room), value));
              return settleIn(node, parent.id === screen.root.id, frame, { x: near(place.x + from.x - to.x, frame.w - place.w), y: near(place.y + from.y - to.y, frame.h - place.h), w: place.w, h: place.h });
            });
          }),
        { select: { id: payload.id, path: null } },
      );
    },
    [addModule, addWaku, cannotDraw, commit, frameSizeOf, screen],
  );

  const handleCreate = useCallback(
    async ({ tool: drawTool, target, box, points }: CreateRequest) => {
      setTool("select");
      const frame = target.frame!;
      const at = target.point!;
      if (drawTool === "text") {
        const text = createShape("text", box ? { width: { mode: "fixed", value: Math.max(40, Math.round(box.w)) } } : {});
        const point = { x: at.x, y: box ? at.y : at.y - (text.text.fontSize * text.text.lineHeight) / 2 };
        const node = insertAt({ ...target, point }, text, box ? { box: { ...box, h: 0 } } : { anchor: "corner" });
        setEditRequest({ id: node.id, path: null });
        return;
      }
      if (drawTool === "line") {
        const line = createShape("line", box ? { width: { mode: "fixed", value: Math.max(4, Math.round(box.w)) } } : {});
        insertAt(target, line, box ? { box: { ...box, h: line.strokeWidth } } : {});
        return;
      }
      const slot: SlotSettings = drawTool === "pen" ? { shape: "custom", radius: 0, points } : { shape: drawTool === "waku" ? outline : "none", radius: outline === "rounded" ? 24 : 0 };
      if (drawTool === "image") {
        const picked = await addImage();
        if (!picked) return;
        const natural = await imageSize(picked.dataUrl, Math.min(480, frame.w * 0.6));
        addWaku(target.parentId, frame, box ?? { ...at, ...natural }, slot, (empty) => withContent(empty, picture(picked)));
        return;
      }
      // A click without dragging gives a waku of a handy size, centred on the pointer.
      const size = { w: Math.min(240, frame.w), h: Math.min(outline === "none" || outline === "rounded" ? 160 : 240, frame.h) };
      if (box && (box.w < 4 || box.h < 4)) return;
      addWaku(target.parentId, frame, box ?? { x: at.x - size.w / 2, y: at.y - size.h / 2, ...size }, slot);
    },
    [addImage, addWaku, insertAt, outline],
  );

  const handleTransform = useCallback(
    ({ id, place, width, height, reparent }: TransformCommit) => {
      if (reparent) {
        const { point, size, frame } = reparent;
        if (!point || !size || !frame) return;
        commit(
          (current) =>
            updateRoot(current, screen.id, (root) => mapNode(moveNode(root, id, reparent.parentId, reparent.index), id, (node) => settleIn(node, reparent.parentId === root.id, frame, { ...point, ...size }))),
          { select: { id, path: null } },
        );
        return;
      }
      updateNode(id, (node) => {
        if (isWaku(node) && place) return placeWaku(node, place);
        return { ...node, ...(width ? { width } : {}), ...(height ? { height } : {}), ...(place ? { place } : {}) };
      });
    },
    [commit, screen.id, updateNode],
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

  /** Change several nodes in one step. */
  const updateMany = useCallback(
    (ids: string[], change: (node: LayoutNode) => LayoutNode, key?: string) => commit((current) => updateRoot(current, screen.id, (root) => ids.reduce((tree, id) => mapNode(tree, id, change), root)), { key }),
    [commit, screen.id],
  );

  const reorderSelected = useCallback(
    (move: OrderMove) => {
      const parent = activeId ? findNode(screen.root, activeId)?.parent : null;
      if (parent) updateNode(parent.id, (node) => (node.kind === "frame" ? { ...node, children: reorder(node.children, activeIds, move) } : node));
    },
    [activeId, activeIds, screen.root, updateNode],
  );

  // ---------- selecting several things ----------

  const toggleSelect = useCallback(
    (id: string) => {
      if (!activeId || activeId === screen.root.id || id === screen.root.id) return select(id);
      if (activeIds.includes(id)) return selectMany(activeIds.filter((item) => item !== id));
      // Things in different waku: take the ones around them that lie side by side.
      const here = pathTo(screen.root, activeId);
      const there = pathTo(screen.root, id);
      const split = here.findIndex((step, index) => step !== there[index]);
      if (split < 0 || split >= there.length) return select(id);
      if (split === here.length - 1) return selectMany([...activeIds.filter((item) => item !== there[split]), there[split]]);
      selectMany([here[split], there[split]]);
    },
    [activeId, activeIds, screen.root, select, selectMany],
  );

  const selectArea = useCallback(
    (ids: string[], add: boolean) => {
      const onPage = add && activeId && findNode(screen.root, activeId)?.parent?.id === screen.root.id ? activeIds : [];
      selectMany([...new Set([...onPage, ...ids])]);
    },
    [activeId, activeIds, screen.root, selectMany],
  );

  const selectAll = useCallback(() => {
    const parent = (activeId && findNode(screen.root, activeId)?.parent) || screen.root;
    selectMany(innerNodes(parent).filter((node) => !node.hidden).map((node) => node.id));
  }, [activeId, screen.root, selectMany]);

  /** A second click on the key object makes it an ordinary member again, like in Illustrator. */
  const pickKeyObject = useCallback((id: string) => selectMany([id, ...activeIds.filter((item) => item !== id)], !(selection.key && id === activeId)), [activeId, activeIds, selectMany, selection.key]);

  const moveMany = useCallback(
    ({ parentId, frame, boxes }: Parameters<React.ComponentProps<typeof Canvas>["onMoveMany"]>[0]) => {
      const parent = findNode(screen.root, parentId)?.node;
      if (parent?.kind !== "frame") return;
      const stays = boxes.every(({ id }) => parent.children.some((child) => child.id === id));
      // Keep what is in front in front, also in the new owner.
      const order = new Map(flattenTree(screen.root).map((row, index) => [row.node.id, index]));
      const sorted = [...boxes].sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      commit((current) =>
        updateRoot(current, screen.id, (root) =>
          sorted.reduce((tree, { id, box }) => {
            const moved = stays ? tree : moveNode(tree, id, parentId, Number.MAX_SAFE_INTEGER);
            return mapNode(moved, id, (node) => (stays ? { ...node, place: placementFromBox({ ...box, rotation: node.place?.rotation ?? 0 }, frame, node.place) } : settleIn(node, parentId === root.id, frame, box)));
          }, root),
        ),
      );
    },
    [commit, screen.id, screen.root],
  );

  // ---------- lining up ----------

  /** One thing lines up with its page or waku; several with each other unless asked otherwise. */
  const alignTarget: AlignTarget = !many ? "frame" : alignTo === "frame" ? "frame" : selection.key ? "key" : "selection";

  const chooseAlignTarget = (target: AlignTarget) => {
    setAlignTo(target);
    if (many) selectMany(activeIds, target === "key");
  };

  const arrange = useCallback(
    (action: Arrangement) => {
      const parent = activeId ? findNode(screen.root, activeId)?.parent : null;
      const measured = parent && canvasRef.current?.measureFrame(parent.id);
      if (!parent || !measured) return;
      const items = activeIds.flatMap((id): Item[] => {
        const box = measured.children[id];
        const place = findNode(screen.root, id)?.node.place;
        if (!box || !place) return [];
        // The browser draws on a fine grid: use the exact numbers unless the size really differs (text that was edited).
        const exact = (["x", "y", "w", "h"] as const).every((key) => Math.abs(box[key] - place[key]) < 1);
        return [{ id, bounds: boundsOf(exact ? { ...box, x: place.x, y: place.y, w: place.w, h: place.h } : box) }];
      });
      if (!items.length) return;
      const frame = { left: 0, top: 0, right: measured.frame.w, bottom: measured.frame.h };
      const within = alignTarget === "frame" ? frame : null;
      const key = selection.key ? activeId! : undefined;
      let shifts: Shifts;
      if (action.type === "align") {
        const to = within ?? (key ? items.find((item) => item.id === key)?.bounds : null) ?? union(items.map((item) => item.bounds));
        shifts = alignItems(items, action.edge, to);
      } else if (action.type === "distribute") shifts = distributeItems(items, action.edge, within);
      else shifts = spaceItems(items, action.axis, { gap: action.gap, within, key });
      const round = (value: number) => Math.round(value * 100) / 100;
      updateMany(items.map((item) => item.id), (node) => {
        const by = shifts[node.id];
        return by && node.place && (by.dx || by.dy) ? { ...node, place: { ...node.place, x: round(node.place.x + by.dx), y: round(node.place.y + by.dy) } } : node;
      });
    },
    [activeId, activeIds, alignTarget, screen.root, selection.key, updateMany],
  );

  /** Arrow keys: move by 1 px (10 px with Shift). */
  const nudgeSelected = useCallback(
    (dx: number, dy: number) => {
      const ids = activeIds.filter((id) => findNode(screen.root, id)?.node.place);
      if (!ids.length) return false;
      updateMany(ids, (current) => (current.place ? { ...current, place: { ...current.place, x: current.place.x + dx, y: current.place.y + dy } } : current), `nudge-${ids.join()}`);
      return true;
    },
    [activeIds, screen.root, updateMany],
  );

  const deleteSelected = useCallback(() => {
    if (!activeId || activeId === screen.root.id) return;
    // With one element of a module selected, only that element goes.
    if (selection.id && selection.path?.length) {
      const { id, path } = selection;
      commit((current) => updateRoot(current, screen.id, (root) => mapNode(root, id!, (node) => (node.kind === "module" ? { ...node, snapshot: removeSnapshotChild(node.snapshot, path!) } : node))), { select: { id: activeId, path: null } });
      return;
    }
    const parent = findNode(screen.root, activeId)?.parent;
    if (!parent) return;
    commit((current) => updateRoot(current, screen.id, (root) => activeIds.reduce(removeNode, root)), { select: { id: parent.id === screen.root.id ? null : parent.id, path: null } });
  }, [activeId, activeIds, commit, screen.id, screen.root, selection]);

  /** Add copies next to where the originals are; they may lie on top of them. */
  const addCopies = useCallback(
    (sources: LayoutNode[], parent: FrameNode, index: number, defs: FolingModuleDef[] = []) => {
      const onPage = parent.id === screen.root.id;
      const nodes = sources.map((source) => {
        const copy = cloneWithNewIds(source);
        const place = copy.place && isFree(parent) ? { ...copy.place, x: copy.place.x + 16, y: copy.place.y + 16 } : undefined;
        return place ? settleIn(copy, onPage, onPage ? { w: screen.canvasWidth, h: parent.height.value } : innerSize(parent), place) : fitNode(copy, parent, { frame: isFree(parent) ? frameSizeOf(parent.id) : undefined });
      });
      commit((current) => updateRoot(defs.reduce(withModule, current), screen.id, (root) => nodes.reduce<FrameNode>((tree, node, step) => insertNode(tree, parent.id, index + step, node), root)));
      selectMany(nodes.map((node) => node.id));
    },
    [commit, frameSizeOf, screen, selectMany],
  );

  /** The selected nodes from back to front, and where they are. */
  const selectedNodes = useCallback(() => {
    const parent = activeId ? findNode(screen.root, activeId)?.parent : null;
    if (!parent) return null;
    const nodes = parent.children.filter((child) => activeIds.includes(child.id));
    return { parent, nodes, after: parent.children.indexOf(nodes[nodes.length - 1]) + 1 };
  }, [activeId, activeIds, screen.root]);

  const duplicateSelected = useCallback(() => {
    const found = selectedNodes();
    if (found) addCopies(found.nodes.map((node) => ({ ...node, name: `${node.name} のコピー` })), found.parent, found.after);
  }, [addCopies, selectedNodes]);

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
    const found = selectedNodes();
    if (!found) return false;
    clipboard.current = { nodes: found.nodes, defs: found.nodes.flatMap(usedDefs) };
    showToast(`${found.nodes.length > 1 ? `${found.nodes.length} 個` : `「${found.nodes[0].name}」`}をコピーしました。他の画面にも貼り付けられます。`);
    return true;
  }, [selectedNodes, showToast, usedDefs]);

  /** Paste beside the selection (same owner), else onto the page. */
  const paste = useCallback(() => {
    const entry = clipboard.current;
    if (!entry) return;
    const found = selectedNodes();
    const parent = found?.parent ?? screen.root;
    addCopies(entry.nodes, parent, found?.after ?? parent.children.length, entry.defs);
  }, [addCopies, screen.root, selectedNodes]);

  const selectParent = useCallback(() => {
    if (selection.path) return select(activeId, null);
    const parent = activeId ? findNode(screen.root, activeId)?.parent : null;
    if (parent) select(parent.id);
  }, [activeId, screen.root, select, selection.path]);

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
      if (empty) notes.push(`空の枠が ${empty} 個あり、その部分は空白になります。`);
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
      converted.current.clear();
      store.load(unifyProject(parseProject(file.text)), file.path);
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
        store.load(createSampleProject(), null, true);
        return;
      }
      if (choice.kind === "book") store.load(createBookProject(choice, choice.direction, choice.title), null, true);
      else store.load(createSiteProject(choice.w, choice.h), null, true);
      setPanel(choice.kind === "book" ? "pages" : "library");
      setTool("select");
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
      const result = await exportTextFile(`${def.name}.yaml`, moduleFileYaml([def], "# LandMs の枠に合わせたモジュールのひな形。Foling の modules/ に置いて作り込み、LandMs で読み込んでください。"), "yaml", "Foling module");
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
      // A new width cuts the page differently; what is on it stays as it is.
      const fitted = (item: Screen): Screen => (isFree(item.root) && item.canvasWidth !== draft.canvasWidth ? setPageSize(item, draft.canvasWidth, item.root.height.value) : item);
      commit((current) => ({ ...current, screens: current.screens.map((item) => (item.id === draft.id ? { ...draft, root: fitted(item).root } : item)) }));
    } else {
      const source = copyFrom ? project.screens.find((item) => item.id === copyFrom) : null;
      const copy = source ? cloneWithNewIds(source.root) : null;
      const root = copy ? (isFree(copy) ? { ...copy, children: refitChildren(copy.children, draft.canvasWidth, copy.height.value) } : copy) : createPageFrame(draft.canvasHeight, "#f2f0e9");
      commit((current) => ({ ...current, screens: [...current.screens, { ...draft, root }] }), { screenId: draft.id });
    }
    setScreenDialog(null);
  };

  const deleteScreen = (id: string) => {
    commit((current) => ({ ...current, screens: current.screens.filter((item) => item.id !== id) }));
    setScreenDialog(null);
  };

  // ---------- keyboard ----------

  const toggleGaps = useCallback(() => {
    setShowGaps((value) => {
      try {
        window.localStorage.setItem(GAPS_KEY, value ? "off" : "on");
      } catch {
        // ignore
      }
      return !value;
    });
  }, []);

  const pickTool = useCallback(
    (next: Tool, shape: MaskKind = "none") => {
      setShapeMenu(false);
      if (next !== "select" && !freePage && !screen.root.children.some((child) => child.kind === "frame" && isFree(child))) return cannotDraw();
      setOutlineTool(shape);
      setTool(next);
    },
    [cannotDraw, freePage, screen.root],
  );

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
      } else if (mod && key === "a" && mode === "design") {
        event.preventDefault();
        selectAll();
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
      } else if (key === "d" && !mod && !event.altKey && !event.shiftKey) {
        toggleGaps();
      } else if (key === "p" && !mod && !event.altKey && event.shiftKey) {
        setMode((value) => (value === "design" ? "preview" : "design"));
      } else if (!mod && !event.altKey && !event.shiftKey && mode === "design") {
        const entry = tools.find((item) => item.key.toLowerCase() === key);
        if (!entry) return;
        event.preventDefault();
        pickTool(entry.tool, entry.outline);
      }
    },
    [changeZoom, copySelected, deleteSelected, duplicateSelected, fitZoom, mode, nudgeSelected, open, paste, pickTool, reorderSelected, save, selectAll, selectParent, store, toggleGaps, tool],
  );

  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [handleKey]);

  // ---------- render ----------

  const screenIssues = issues.filter((issue) => issue.screenIds.includes(screen.id) || issue.screenIds.length === 0);
  const activeNode = activeId ? findNode(screen.root, activeId)?.node ?? null : null;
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
          <button className={`tool-button ${mode === "preview" ? "active" : ""}`} onClick={() => setMode((value) => (value === "design" ? "preview" : "design"))} title="プレビュー（Shift+P）">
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
              <Shapes size={14} />モジュール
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
                onOpenTemplates={openTemplates}
                target={!many && isWaku(activeNode) ? activeNode.name : null}
                onDrawShape={(shape) => pickTool("waku", shape)}
                project={project}
                drag={drag}
                onAddModule={(name) => addModule(name)}
                onImport={() => setFolingOpen(true)}
                onRemoveImported={removeImported}
              />
            ) : (
              <Layers
                screen={screen}
                selected={activeIds}
                onToggle={toggleSelect}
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
              {!freePage && (
                <div className="issue-banner convert">
                  <span>以前の作り方（自動で並べる）のページです。</span>
                  <button className="link-button" onClick={convertPage}>見た目を保って枠に変える</button>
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
                  {isBook ? `${screen.canvasWidth} × ${screen.canvasHeight}` : `${screen.canvasWidth}${freePage ? ` × ${screen.root.height.value}` : ""}px · ${describeCondition(screen)}`}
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
                outline={outline}
                onCannotDraw={cannotDraw}
                editRequest={editRequest}
                onEditRequestHandled={() => setEditRequest(null)}
                showGaps={showGaps}
                onToggleSelect={toggleSelect}
                onSelectMany={selectArea}
                onKeyObject={pickKeyObject}
                onMoveMany={moveMany}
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
              {tools.map((entry) => {
                const Icon = entry.icon;
                const active = tool === entry.tool && (entry.tool !== "waku" || outline === entry.outline);
                return (
                  <button key={entry.id} className={active ? "active" : ""} onClick={() => pickTool(entry.tool, entry.outline)} title={`${entry.label}（${entry.key}）`} aria-label={entry.label} aria-pressed={active}>
                    <Icon size={17} strokeWidth={1.8} />
                    <kbd>{entry.key}</kbd>
                  </button>
                );
              })}
              <button className={shapeMenu || (tool === "waku" && outline !== "none" && outline !== "ellipse") ? "active" : ""} onClick={() => setShapeMenu((value) => !value)} title="ほかの形の枠" aria-label="ほかの形の枠" aria-expanded={shapeMenu}>
                <Shapes size={17} strokeWidth={1.8} />
              </button>
              {shapeMenu && (
                <div className="shape-menu">
                  <MaskPicker value={tool === "waku" ? outline : "none"} onChange={(shape) => pickTool("waku", shape)} />
                </div>
              )}
            </div>
            {toolHints[tool] && (
              <div className="draw-bar" role="status">
                <span>{toolHints[tool]}</span>
                <button className="ghost-button small" onClick={() => setTool("select")}>
                  やめる
                </button>
              </div>
            )}
            <div className="zoom-control">
              <button className={`gap-toggle ${showGaps ? "active" : ""}`} onClick={toggleGaps} aria-pressed={showGaps} title="選んだものから隣や端までの距離を表示（D）。Alt を押しながらほかの枠を指すと、その枠までの距離を測れます">
                <Ruler size={14} />
                距離
              </button>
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
            onPageSize={(w, h) => commit((current) => (current.book ? resizePages(current, w, h) : { ...current, screens: current.screens.map((item) => (item.id === screen.id ? setPageSize(item, w, h) : item)) }), { key: "page-size" })}
            onReorder={reorderSelected}
            selectedIds={activeIds}
            alignTarget={alignTarget}
            onAlignTarget={chooseAlignTarget}
            onArrange={arrange}
            onPlaceModule={placeModule}
            onClearContent={clearContent}
            onOpenTemplates={openTemplates}
            onSplitSlot={splitRegion}
            onPlaceImage={(id) => void placeImage(id)}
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
          createDraft={() => ({ id: newId("s"), name: `Screen ${project.screens.length + 1}`, icon: "desktop", canvasWidth: 1024, canvasHeight: 768, minWidth: null, maxWidth: null, root: createPageFrame(768, "#f2f0e9") })}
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
          note={
            templateTarget.kind === "waku"
              ? "選んでいる枠の中に、空の枠を並べます。"
              : templateTarget.kind === "next-page"
                ? "次に新しいページを追加して、空の枠を並べます。"
                : "ページの上に、空の枠を並べます。ページの大きさは変わりません。"
          }
          own={ownLayouts}
          savable={currentLayout("")?.drawn?.regions.length ?? 0}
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
