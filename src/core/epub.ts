// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixed-layout EPUB 3. Every page is one XHTML file with its own CSS (and JS
// when a module on it has a script), rendered from the same element tree as
// all other outputs.

import { pageTitle } from "./book";
import { buildHtflTree, escapeAttr, escapeHtml } from "./htfl";
import type { FrameNode, OutputFile, Project } from "./types";
import { renderWeb } from "./web";

export type EpubResult = { files: OutputFile[]; warnings: string[] };

const MEDIA_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg" };

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function pageName(index: number): string {
  return `page-${String(index + 1).padStart(3, "0")}`;
}

/** Control characters are not allowed in XML at all, not even escaped. */
function xmlSafe(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
}

function anchorsOf(root: FrameNode): string[] {
  const ids: string[] = [];
  const visit = (frame: FrameNode) => {
    if (frame.hidden) return;
    if (frame.anchor.trim()) ids.push(frame.anchor.trim());
    for (const child of frame.children) if (child.kind === "frame") visit(child);
  };
  root.children.forEach((child) => child.kind === "frame" && visit(child));
  return ids;
}

/** The unpacked EPUB. `modified` is the build time (dcterms:modified). */
export function epubFiles(project: Project, modified = new Date()): EpubResult {
  const book = project.book;
  if (!book) throw new Error("電子書籍のプロジェクトではありません。");
  const warnings = new Set<string>();
  const title = project.head.title || project.name || "Untitled";
  const lang = project.head.lang || "ja";
  const files: OutputFile[] = [];
  const items: string[] = [];
  const spine: string[] = [];
  const images = new Map<string, { path: string; id: string }>();

  const manifestImage = (name: string, mime: string, data: string, cover = false) => {
    const path = `images/${name}`;
    const id = `img-${images.size + 1}`;
    files.push({ path: `OEBPS/${path}`, content: data, encoding: "base64" });
    items.push(`<item id="${id}" href="${escapeAttr(encodeURI(path))}" media-type="${mime}"${cover ? ' properties="cover-image"' : ""}/>`);
    return { path, id };
  };

  for (const asset of Object.values(project.assets)) {
    const extension = asset.name.split(".").pop()?.toLowerCase() ?? "";
    const mime = MEDIA_TYPES[extension];
    if (!mime) {
      warnings.add(`画像「${asset.name}」の形式は電子書籍で使えないため、入れていません（PNG / JPEG / GIF / WebP / SVG にしてください）。`);
      continue;
    }
    images.set(`images/${asset.name}`, manifestImage(asset.name, mime, asset.data, asset.id === book.cover));
  }

  /** Sample pictures are data: URLs; reading systems want real files. */
  const resolveAsset = (src: string): string => {
    const key = src.replace(/^\.\//, "");
    const known = images.get(key);
    if (known) return `../${known.path}`;
    const match = /^data:(image\/[a-z+]+)(;[^,]*)?,([\s\S]*)$/i.exec(src);
    if (match && EXTENSIONS[match[1].toLowerCase()]) {
      const mime = match[1].toLowerCase();
      const data = /;base64/i.test(match[2] ?? "") ? match[3] : encodeBase64(decodeURIComponent(match[3]));
      const entry = manifestImage(`embedded-${images.size + 1}.${EXTENSIONS[mime]}`, mime, data);
      images.set(key, entry);
      return `../${entry.path}`;
    }
    if (/^(https?:)?\/\//i.test(src)) warnings.add(`インターネット上の画像は電子書籍に入れられません。画像ファイルを読み込んでください: ${src}`);
    else warnings.add(`画像が見つかりません: ${src.slice(0, 80)}`);
    return "";
  };

  // Where in-book links lead: #page-3 and frame anchors on any page.
  const targets = new Map<string, string>();
  project.screens.forEach((screen, index) => {
    targets.set(`page-${index + 1}`, `${pageName(index)}.xhtml`);
    for (const anchor of anchorsOf(screen.root)) if (!targets.has(anchor)) targets.set(anchor, `${pageName(index)}.xhtml#${anchor}`);
  });
  const fixLinks = (html: string, page: number): string =>
    html.replace(/(<a\b[^>]*?) href="([^"]*)"/g, (_match, before: string, href: string) => {
      if (/^(https?:|mailto:|tel:)/i.test(href)) return `${before} href="${href}"`;
      const target = href.startsWith("#") ? targets.get(href.slice(1)) : undefined;
      if (target) return `${before} href="${target}"`;
      if (href && href !== "#") warnings.add(`${page + 1}ページ: リンク先「${href}」は本の中にないため、リンクを外しました（別のページへは #page-2 のように指定できます）。`);
      return before;
    });

  project.screens.forEach((screen, index) => {
    const name = pageName(index);
    const tree = buildHtflTree(project, { screenIds: [screen.id], singlePage: true, resolveAsset });
    const code = renderWeb(project, tree, { xhtml: true });
    let body = fixLinks(xmlSafe(code.body), index);
    // An image that could not be included must not leave an invalid empty src behind.
    body = body.replace(/<img\b[^>]*? src=""[^>]*?>\n?/g, "");
    // A form without somewhere to send to has no valid action.
    body = body.replace(/(<form\b[^>]*?) action="#?"/g, "$1");
    const properties = [
      ...(code.js || /<(form|input|button|textarea|select)\b/.test(body) ? ["scripted"] : []),
      ...(/<svg\b/.test(body) ? ["svg"] : []),
    ];
    const head = [
      '<meta charset="UTF-8"/>',
      `<title>${escapeHtml(xmlSafe(pageTitle(screen, index)))}</title>`,
      `<meta name="viewport" content="width=${screen.canvasWidth}, height=${screen.canvasHeight}"/>`,
      `<link rel="stylesheet" type="text/css" href="../css/${name}.css"/>`,
    ];
    files.push({
      path: `OEBPS/pages/${name}.xhtml`,
      content: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${escapeAttr(lang)}" xml:lang="${escapeAttr(lang)}">\n<head>\n  ${head.join("\n  ")}\n</head>\n<body>\n${body}${code.js ? `  <script src="../js/${name}.js"></script>\n` : ""}</body>\n</html>\n`,
    });
    files.push({ path: `OEBPS/css/${name}.css`, content: code.css });
    items.push(`<item id="${name}" href="pages/${name}.xhtml" media-type="application/xhtml+xml"${properties.length ? ` properties="${properties.join(" ")}"` : ""}/>`);
    items.push(`<item id="${name}-css" href="css/${name}.css" media-type="text/css"/>`);
    if (code.js) {
      files.push({ path: `OEBPS/js/${name}.js`, content: code.js });
      items.push(`<item id="${name}-js" href="js/${name}.js" media-type="text/javascript"/>`);
    }
    spine.push(`<itemref idref="${name}"/>`);
  });

  const nav = project.screens.map((screen, index) => `      <li><a href="pages/${pageName(index)}.xhtml">${escapeHtml(xmlSafe(pageTitle(screen, index)))}</a></li>`).join("\n");
  files.push({
    path: "OEBPS/nav.xhtml",
    content: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${escapeAttr(lang)}" xml:lang="${escapeAttr(lang)}">\n<head>\n  <meta charset="UTF-8"/>\n  <title>${escapeHtml(xmlSafe(title))}</title>\n</head>\n<body>\n  <nav epub:type="toc" id="toc">\n    <h1>目次</h1>\n    <ol>\n${nav}\n    </ol>\n  </nav>\n</body>\n</html>\n`,
  });

  const text = (value: string) => escapeHtml(xmlSafe(value));
  const metadata = [
    `<dc:identifier id="book-id">${text(book.identifier)}</dc:identifier>`,
    `<dc:title>${text(title)}</dc:title>`,
    `<dc:language>${text(lang)}</dc:language>`,
    ...(book.author ? [`<dc:creator>${text(book.author)}</dc:creator>`] : []),
    ...(book.publisher ? [`<dc:publisher>${text(book.publisher)}</dc:publisher>`] : []),
    ...(project.head.description ? [`<dc:description>${text(project.head.description)}</dc:description>`] : []),
    `<meta property="dcterms:modified">${modified.toISOString().replace(/\.\d+Z$/, "Z")}</meta>`,
    '<meta property="rendition:layout">pre-paginated</meta>',
    '<meta property="rendition:orientation">auto</meta>',
    `<meta property="rendition:spread">${book.spread ? "landscape" : "none"}</meta>`,
  ];
  files.push({
    path: "OEBPS/content.opf",
    content: `<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${escapeAttr(lang)}">\n  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n    ${metadata.join("\n    ")}\n  </metadata>\n  <manifest>\n    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>\n    ${items.join("\n    ")}\n  </manifest>\n  <spine page-progression-direction="${book.direction}">\n    ${spine.join("\n    ")}\n  </spine>\n</package>\n`,
  });
  files.unshift(
    { path: "mimetype", content: "application/epub+zip" },
    {
      path: "META-INF/container.xml",
      content: '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n  <rootfiles>\n    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>\n  </rootfiles>\n</container>\n',
    },
  );
  return { files, warnings: [...warnings] };
}
