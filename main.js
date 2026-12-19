const {
  Plugin,
  ItemView,
  PluginSettingTab,
  Setting,
  Notice,
  MarkdownRenderer,
  Component,
  TFile,
  requestUrl,
  setIcon,
} = require("obsidian");

const VIEW_TYPE_CLEAN_MINDMAP = "clean-mindmap-view";

const DEFAULT_SETTINGS = {
  autoOpenFrontmatter: true,
  headLevel: 2,
  layoutMode: "right", // "right" | "both"
  defaultZoom: 0.8,
  autoFoldOnOpen: true,
  autoFoldLevel: 2,
  autoFoldMinNodes: 30,
  showToolbar: true,
  toolbarCollapsed: false,
  toolbarPos: null,
  exportScale: 2,
  showNotes: true,
  hasSeenOnboarding: false,
};

let _uidSeq = 1;
function genId() {
  return "n" + (_uidSeq++) + "_" + Math.random().toString(36).slice(2, 7);
}

/* =========================================================================
 * 1. Lossless Markdown <-> Tree Parser & Serializer
 * ========================================================================= */

function splitFrontmatter(md) {
  const m = String(md || "").match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
  if (!m) return { frontmatter: "", body: String(md || "") };
  return { frontmatter: m[0], body: String(md || "").slice(m[0].length) };
}

function taskPrefix(text) {
  const match = text.match(/^\[([ xX])\](?:[ \t]+|$)/);
  return match
    ? { task: match[1], text: text.slice(match[0].length) }
    : { task: null, text };
}

function parseNoteLine(line) {
  return line.trimStart().replace(/^>[ \t]?/, "").replace(/^\\(?=\\*\[!)/, "");
}

function fenceMarker(text) {
  return text.match(/^(`{3,}|~{3,})(.*)$/);
}

function closesFence(marker, fence) {
  return marker && marker[1][0] === fence[0] &&
    marker[1].length >= fence.length && !marker[2].trim();
}

function createNode(text, parent = null, task = null) {
  return { id: genId(), text, note: "", task, collapsed: false, children: [], parent };
}

function parseListBlock(lines) {
  const rootChildren = [];
  const stack = [];
  let fence = null;
  let codeBaseIndent = 0;
  let lastNode = null;
  let lastIndent = -1;
  let inCallout = false;
  let quoteSeparated = false;
  let noteLines = [];

  const ensureNode = (text, indent, raw, task = null, kind = "list") => {
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1]?.node || null;
    const node = createNode(text, parent, task);
    node.source = { kind, indent, lines: [raw] };
    (parent ? parent.children : rootChildren).push(node);
    stack.push({ indent, node });
    lastNode = node;
    lastIndent = indent;
    inCallout = /^>\s*\[!/.test(text);
    quoteSeparated = false;
    noteLines = [];
    return node;
  };
  const appendText = (text) => {
    lastNode.text += (lastNode.text ? "\n" : "") + text;
  };

  for (const raw of lines) {
    const expanded = raw.replace(/^[ \t]+/, (prefix) => prefix.replace(/\t/g, "    "));
    const trimmed = expanded.trim();
    const indent = expanded.length - expanded.trimStart().length;
    const marker = fenceMarker(trimmed);
    if (fence) {
      lastNode.source.lines.push(raw);
      const stripped = expanded.startsWith(" ".repeat(codeBaseIndent))
        ? expanded.slice(codeBaseIndent)
        : expanded;
      appendText(closesFence(marker, fence) ? trimmed : stripped);
      if (closesFence(marker, fence)) fence = null;
      continue;
    }
    if (!trimmed) {
      if (lastNode) lastNode.source.lines.push(raw);
      quoteSeparated = true;
      continue;
    }

    const list = expanded.match(/^([ \t]*)([-+*]|\d+[.)])(?:[ \t]+(.*))?$/);
    const isContinuation = lastNode && indent - lastIndent === 3;
    if (list && (!isContinuation || lastNode.source.kind === "block")) {
      const { task, text } = taskPrefix((list[3] || "").trim());
      ensureNode(text, indent, raw, task);
      const opening = fenceMarker(text);
      if (opening) {
        fence = opening[1];
        codeBaseIndent = indent + 3;
      }
      continue;
    }
    if (!isContinuation && /^#{1,6}\s+/.test(trimmed)) {
      ensureNode(trimmed, indent, raw, null, "block");
      continue;
    }
    if (!lastNode) {
      ensureNode(trimmed, indent, raw, null, "block");
      if (marker) {
        fence = marker[1];
        codeBaseIndent = indent;
      }
      continue;
    }
    lastNode.source.lines.push(raw);
    if (marker) {
      fence = marker[1];
      codeBaseIndent = Math.min(indent, lastIndent + 3);
      appendText(trimmed);
      inCallout = false;
    } else if (trimmed.startsWith(">")) {
      if (quoteSeparated) inCallout = false;
      inCallout ||= /^>\s*\[!/.test(trimmed);
      if (!inCallout && /^>(?:[ \t]|$)/.test(trimmed)) {
        noteLines.push(parseNoteLine(expanded));
        lastNode.note = noteLines.join("\n");
      } else {
        appendText(trimmed);
      }
    } else {
      appendText(isContinuation ? expanded.slice(lastIndent + 3) : trimmed);
      inCallout = false;
    }
    quoteSeparated = false;
  }
  return rootChildren;
}

function parseMarkdownToTree(md, fallbackTitle = "Mindmap", headLevel = 2) {
  const { frontmatter, body } = splitFrontmatter(md);
  const rawLines = body.split(/\r?\n/);
  if (rawLines[rawLines.length - 1] === "") rawLines.pop();
  const sections = [];
  let current = { level: 0, title: null, lines: [] };
  let fence = null;

  for (const line of rawLines) {
    const marker = fenceMarker(line.trim().replace(/^[-+*]\s+(?:\[[ xX]\]\s+)?/, ""));
    if (fence) {
      if (closesFence(fenceMarker(line.trim()), fence)) fence = null;
    } else {
      if (marker) fence = marker[1];
      const heading = line.match(/^(?:- \[([ xX])\] )?(#{1,6})(?:[ \t]+(.*)|$)/);
      if (heading && heading[2].length <= headLevel) {
        sections.push(current);
        current = {
          level: heading[2].length,
          title: (heading[3] || "").trim(),
          task: heading[1] ?? null,
          raw: line,
          lines: [],
        };
        continue;
      }
    }
    current.lines.push(line);
  }
  sections.push(current);

  const preamble = sections.shift().lines;
  const h1Count = sections.filter((section) => section.level === 1).length;
  const virtual = h1Count !== 1 || sections[0]?.level !== 1 || preamble.some((line) => line.trim());
  let root = virtual ? createNode(fallbackTitle) : null;
  const headings = root ? [{ level: 0, node: root }] : [];
  const attachList = (parent, list) => {
    for (const child of list) {
      child.parent = parent;
      parent.children.push(child);
    }
  };
  if (virtual) attachList(root, parseListBlock(preamble));

  for (const section of sections) {
    const node = createNode(section.title, null, section.task);
    node.source = { kind: "heading", indent: 0, level: section.level, lines: [section.raw] };
    // A heading can own note lines immediately below its title.
    const notes = [];
    while (section.lines.length) {
      const line = section.lines[0];
      if (/^>(?:[ \t]|$)/.test(line) && !/^>\s*\[!/.test(line)) {
        notes.push(parseNoteLine(line));
      } else if (/^ {3}(?:[^ \t]|$)/.test(line)) {
        node.text += "\n" + line.slice(3);
      } else if (line.trim()) {
        break;
      }
      node.source.lines.push(section.lines.shift());
    }
    node.note = notes.join("\n");
    attachList(node, parseListBlock(section.lines));
    if (!root) {
      root = node;
    } else {
      while (headings.length > 1 && headings[headings.length - 1].level >= section.level) {
        headings.pop();
      }
      const parent = headings[headings.length - 1].node;
      node.parent = parent;
      parent.children.push(node);
    }
    headings.push({ level: section.level, node });
  }

  const saveSourceState = (node) => {
    if (node.source) {
      Object.assign(node.source, {
        text: node.text, note: node.note, task: node.task, parentId: node.parent?.id,
        childIds: node.children.map((child) => child.id),
      });
    }
    for (const child of node.children) saveSourceState(child);
  };
  saveSourceState(root);
  root.documentSource = {
    frontmatter, body, preamble: preamble.filter((line) => !line.trim()),
    newline: body.includes("\r\n") || !body && frontmatter.includes("\r\n") ? "\r\n" : "\n",
    signature: markdownTreeSignature(root),
  };
  return { frontmatter, root };
}

function markdownTreeSignature(root) {
  const content = (node) => [node.text, node.note || "", node.task ?? null, node.children.map(content)];
  return JSON.stringify(content(root));
}

function serializeTreeToMarkdown(frontmatter, root, headLevel = 2) {
  const original = root.documentSource;
  if (original?.frontmatter === frontmatter && original.signature === markdownTreeSignature(root)) {
    return frontmatter + original.body;
  }

  const lines = [];
  const taskMarker = (task) => task == null ? "" : `[${task}] `;
  const addNotes = (note, pad) => {
    if (!note) return;
    for (const line of note.split("\n")) {
      const escaped = /^(?:\\)*\[!/.test(line) ? "\\" + line : line;
      lines.push(`${pad}> ${escaped}`);
    }
  };
  const walk = (node, kind, level, indent) => {
    const source = node.source;
    const pad = " ".repeat(indent);
    if (kind === "heading" && lines.length && lines[lines.length - 1].trim()) lines.push("");
    const taskChanged = source?.task !== (node.task ?? null);
    const reusable = source?.kind === kind && source.text === node.text &&
      source.note === (node.note || "") && (kind !== "heading" || level === source.level);
    if (reusable) {
      const delta = indent - source.indent;
      for (let index = 0; index < source.lines.length; index++) {
        let raw = source.lines[index];
        if (index === 0 && taskChanged && kind === "heading") {
          raw = (node.task == null ? "" : "- " + taskMarker(node.task)) +
            raw.replace(/^- \[([ xX])\] /, "");
        } else if (index === 0 && taskChanged && kind === "list") {
          const prefix = raw.match(/^([ \t]*)(?:[-+*]|\d+[.)])[ \t]*/);
          if (prefix) {
            const content = raw.slice(prefix[0].length).replace(/^\[[ xX]\](?:[ \t]+|$)/, "");
            const separator = node.task != null && !indent && /^#{1,6}(?:\s|$)/.test(content) ? " " : "";
            raw = prefix[1] + "-" + (node.task == null && !content ? "" : " " + taskMarker(node.task) + separator + content);
          }
        }
        if (!delta || !raw.trim()) lines.push(raw);
        else if (delta > 0) lines.push(" ".repeat(delta) + raw);
        else {
          const expanded = raw.replace(/^[ \t]+/, (prefix) => prefix.replace(/\t/g, "    "));
          lines.push(expanded.slice(Math.min(-delta, expanded.length - expanded.trimStart().length)));
        }
      }
    } else if (kind === "heading") {
      // Preserve heading hierarchy for task headings with an ordinary Markdown task marker.
      const [title, ...rest] = (node.text || "").split("\n");
      const heading = "#".repeat(level) + " " + title;
      lines.push(node.task == null ? heading : "- " + taskMarker(node.task) + heading);
      for (const line of rest) lines.push("   " + line);
      addNotes(node.note, "");
    } else {
      const [first, ...rest] = (node.text || "").split("\n");
      const separator = node.task != null && !indent && /^#{1,6}(?:\s|$)/.test(first) ? " " : "";
      lines.push(pad + (node.task == null && !first ? "-" : "- " + taskMarker(node.task) + separator + first));
      for (const line of rest) lines.push(pad + "   " + line);
      if (node.note && [first, ...rest].some((line) => /^>\s*\[!/.test(line))) {
        lines.push("");
      }
      addNotes(node.note, pad + "   ");
    }

    // A list sibling following a heading would be parsed as its child. Only a
    // suffix of siblings can use headings, with the rest stored as list nodes.
    let headingStart = node.children.length;
    if (kind === "heading" && level < headLevel) {
      while (headingStart > 0) {
        const child = node.children[headingStart - 1];
        if (child.text.includes("\n") || child.source?.kind === "list" ||
            child.source?.kind === "block") break;
        headingStart--;
      }
    }
    const oldOffset = source?.indent || 0;
    const defaultIndent = kind === "list" || kind === "block" ? indent + 4 : 0;
    const matchesOriginalIndent = (child) => source?.kind === kind &&
      child.source?.parentId === node.id && child.source?.kind === "list";
    const originalSibling = node.children.slice(0, headingStart).find(matchesOriginalIndent);
    const sharedIndent = originalSibling ? indent + originalSibling.source.indent - oldOffset : defaultIndent;
    const sameChildren = source?.childIds.length === node.children.length &&
      node.children.every((child, index) => child.id === source.childIds[index]);
    node.children.forEach((child, index) => {
      const childKind = index >= headingStart ? "heading" :
        child.source?.kind === "block" && kind === "heading" && child.task == null ? "block" : "list";
      const childIndent = childKind !== "list" ? 0 : sameChildren && matchesOriginalIndent(child)
        ? indent + child.source.indent - oldOffset : sharedIndent;
      walk(child, childKind, level + 1, childIndent);
    });
  };

  const newline = original?.newline || "\n";
  if (original?.preamble.length) lines.push(...original.preamble);
  else if (frontmatter) lines.push("");
  walk(root, "heading", 1, 0);
  const prefix = frontmatter && !frontmatter.endsWith("\n") ? frontmatter + newline : frontmatter;
  const ending = !original?.body || original.body.endsWith("\n") ? newline : "";
  return prefix + lines.join(newline) + ending;
}

/* =========================================================================
 * 2. Tree Utilities
 * ========================================================================= */

function getNodeLevel(node) {
  let lv = 0;
  let cur = node.parent;
  while (cur) {
    lv++;
    cur = cur.parent;
  }
  return lv;
}

function countAllNodes(node) {
  let n = 1;
  for (const ch of node.children) n += countAllNodes(ch);
  return n;
}

function countDescendants(node) {
  return countAllNodes(node) - 1;
}

function isDescendant(ancestor, target) {
  let cur = target;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parent;
  }
  return false;
}

function snapshotTree(node) {
  return {
    id: node.id,
    text: node.text,
    note: node.note,
    task: node.task,
    source: node.source,
    documentSource: node.documentSource,
    collapsed: Boolean(node.collapsed),
    children: node.children.map(snapshotTree),
  };
}

function restoreTree(snap, parent = null) {
  const node = {
    id: snap.id || genId(),
    text: snap.text || "",
    note: snap.note || "",
    task: snap.task ?? null,
    source: snap.source,
    documentSource: snap.documentSource,
    collapsed: Boolean(snap.collapsed),
    children: [],
    parent,
  };
  node.children = (snap.children || []).map((c) => restoreTree(c, node));
  return node;
}

function findNodeById(root, id) {
  if (!root) return null;
  if (root.id === id) return root;
  for (const ch of root.children) {
    const found = findNodeById(ch, id);
    if (found) return found;
  }
  return null;
}

function getAncestorPath(root, targetId) {
  if (!root) return [];
  const path = [];
  const dfs = (node) => {
    path.push(node);
    if (node.id === targetId) return true;
    for (const ch of node.children) {
      if (dfs(ch)) return true;
    }
    path.pop();
    return false;
  };
  return dfs(root) ? path : [];
}

function findMatchingNodes(scopeRoot, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!scopeRoot || !q) return [];
  const matches = [];
  const walk = (node) => {
    if ([node.text, node.note].some((value) => (value || "").toLowerCase().includes(q))) {
      matches.push(node.id);
    }
    for (const ch of node.children) walk(ch);
  };
  walk(scopeRoot);
  return matches;
}

function buildFilterVisibleSet(scopeRoot, matchedIds) {
  const visible = new Set();
  if (!scopeRoot) return visible;
  visible.add(scopeRoot.id);
  if (!matchedIds.size) return visible;
  const walk = (node) => {
    let keep = matchedIds.has(node.id);
    for (const ch of node.children) {
      if (walk(ch)) keep = true;
    }
    if (keep) visible.add(node.id);
    return keep;
  };
  walk(scopeRoot);
  return visible;
}

function planNodeMove(node, parent, insertionIndex, scopeRoot) {
  if (!node?.parent || !parent || !scopeRoot || node === scopeRoot ||
      !isDescendant(scopeRoot, node) || !isDescendant(scopeRoot, parent) ||
      isDescendant(node, parent)) return null;
  const oldParent = node.parent;
  const oldIndex = oldParent.children.indexOf(node);
  if (oldIndex < 0 || insertionIndex < 0 || insertionIndex > parent.children.length) return null;
  const index = oldParent === parent && oldIndex < insertionIndex ? insertionIndex - 1 : insertionIndex;
  if (oldParent === parent && oldIndex === index) return null;
  return { node, oldParent, oldIndex, parent, index };
}

function planKeyboardMove(node, key, scopeRoot) {
  const parent = node?.parent;
  if (!parent) return null;
  const index = parent.children.indexOf(node);
  switch (key) {
    case "ArrowUp":
      return planNodeMove(node, parent, index - 1, scopeRoot);
    case "ArrowDown":
      return planNodeMove(node, parent, index + 2, scopeRoot);
    case "ArrowRight": {
      const previous = parent.children[index - 1];
      return previous ? planNodeMove(node, previous, previous.children.length, scopeRoot) : null;
    }
    case "ArrowLeft": {
      const grandparent = parent.parent;
      return grandparent
        ? planNodeMove(node, grandparent, grandparent.children.indexOf(parent) + 1, scopeRoot)
        : null;
    }
    default:
      return null;
  }
}

function getDropZone(y, rect) {
  const fraction = rect.height ? (y - rect.top) / rect.height : 0.5;
  if (fraction < 0.25) return "before";
  if (fraction >= 0.75) return "after";
  return "inside";
}

function planNodeDrop(node, target, zone, scopeRoot) {
  if (!target || isDescendant(node, target)) return null;
  if (zone === "inside" || target === scopeRoot || !target.parent) {
    return planNodeMove(node, target, target.children.length, scopeRoot);
  }
  const siblings = target.parent.children;
  const index = siblings.indexOf(target) + (zone === "after" ? 1 : 0);
  return planNodeMove(node, target.parent, index, scopeRoot);
}

function getCompletedTaskParents(root) {
  const completeParents = new Set();
  const walk = (node) => {
    let taskCount = 0;
    let completeCount = 0;
    for (const child of node.children) {
      const counts = walk(child);
      taskCount += counts.taskCount;
      completeCount += counts.completeCount;
    }
    if (taskCount > 0 && taskCount === completeCount) completeParents.add(node.id);
    if (node.task != null) {
      taskCount++;
      if (node.task.toLowerCase() === "x") completeCount++;
    }
    return { taskCount, completeCount };
  };
  walk(root);
  return completeParents;
}

function highlightSearchText(container, pattern) {
  const doc = container.ownerDocument;
  if (!doc || !pattern) return;
  const walker = doc.createTreeWalker(container, 4); // NodeFilter.SHOW_TEXT
  const matches = [];
  while (walker.nextNode()) {
    const text = walker.currentNode;
    if (text.parentElement?.closest("svg, math, textarea, .math")) continue;
    const ranges = Array.from(text.data.matchAll(pattern));
    if (ranges.length) matches.push({ text, ranges });
  }
  for (const { text, ranges } of matches) {
    const fragment = doc.createDocumentFragment();
    let offset = 0;
    for (const match of ranges) {
      fragment.append(text.data.slice(offset, match.index));
      const mark = doc.createElement("mark");
      mark.className = "cmm-search-text";
      mark.textContent = match[0];
      fragment.appendChild(mark);
      offset = match.index + match[0].length;
    }
    fragment.append(text.data.slice(offset));
    text.replaceWith(fragment);
  }
}

function hasFrontmatterTrigger(app, file) {
  if (!file) return false;
  const cache = app.metadataCache.getFileCache(file);
  const fm = cache?.frontmatter;
  if (!fm) return false;
  if (fm["mindmap"] === true || fm["mindmap"] === "true") return true;
  if (fm["clean-mindmap"] === true || fm["clean-mindmap"] === "true") return true;
  if (fm["mindmap-plugin"] === "basic") return true;
  return false;
}

/* =========================================================================
 * 3. PNG / PDF Export Helpers
 * ========================================================================= */

const EXPORT_STYLE_PROPS = [
  "position", "top", "left", "right", "bottom", "z-index",
  "width", "height", "max-width", "min-width", "min-height",
  "font-family", "font-size", "font-weight", "font-style",
  "line-height", "letter-spacing", "color", "white-space",
  "word-break", "overflow-wrap", "text-align", "text-decoration",
  "padding", "margin", "box-sizing", "background-color", "background-image",
  "border", "border-radius", "display", "flex-direction",
  "align-items", "justify-content", "gap", "vertical-align",
  "list-style-type", "box-shadow", "opacity", "overflow",
  "text-overflow", "-webkit-line-clamp", "-webkit-box-orient",
  "fill", "stroke", "stroke-width",
];

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function urlToDataUrl(url) {
  if (/^https?:\/\//i.test(url) && typeof requestUrl === "function") {
    const res = await requestUrl({ url });
    if (res.status >= 200 && res.status < 300) {
      const ct = (res.headers && (res.headers["content-type"] || res.headers["Content-Type"])) || "image/png";
      return `data:${ct.split(";")[0].trim()};base64,${arrayBufferToBase64(res.arrayBuffer)}`;
    }
    throw new Error(`HTTP ${res.status}`);
  }
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const blob = await resp.blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function svgStringToDataUrl(svgStr) {
  // Strip illegal XML 1.0 control characters
  const cleaned = svgStr.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  const blob = new Blob([cleaned], { type: "image/svg+xml;charset=utf-8" });
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function inlineCloneSubtree(liveEl, cloneEl) {
  const liveList = [liveEl, ...liveEl.querySelectorAll("*")];
  const cloneList = [cloneEl, ...cloneEl.querySelectorAll("*")];
  const n = Math.min(liveList.length, cloneList.length);
  for (let i = 0; i < n; i++) {
    const le = liveList[i];
    const ce = cloneList[i];
    if (!ce.style || le.tagName !== ce.tagName) continue;
    const cs = window.getComputedStyle(le);
    for (const p of EXPORT_STYLE_PROPS) {
      ce.style.setProperty(p, cs.getPropertyValue(p));
    }
    if (ce.tagName === "IMG") {
      const src = ce.getAttribute("src");
      if (src && !src.startsWith("data:")) {
        try {
          ce.setAttribute("src", await urlToDataUrl(src));
        } catch (_) {
          // keep original
        }
      }
    }
  }
}

function buildSinglePagePdfFromJpeg(jpegBytes, imgWidthPx, imgHeightPx) {
  const ptW = Math.max(72, Math.round(imgWidthPx * 0.75));
  const ptH = Math.max(72, Math.round(imgHeightPx * 0.75));
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let byteLen = 0;

  const pushBytes = (u8) => {
    chunks.push(u8);
    byteLen += u8.length;
  };
  const pushStr = (s) => pushBytes(encoder.encode(s));
  const startObj = (id) => {
    offsets[id] = byteLen;
    pushStr(`${id} 0 obj\n`);
  };
  const endObj = () => pushStr("\nendobj\n");

  pushStr("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  startObj(1);
  pushStr("<< /Type /Catalog /Pages 2 0 R >>");
  endObj();
  startObj(2);
  pushStr("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  endObj();
  startObj(3);
  pushStr(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`
  );
  endObj();
  startObj(4);
  pushStr(
    `<< /Type /XObject /Subtype /Image /Width ${imgWidthPx} /Height ${imgHeightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr("\nendstream");
  endObj();
  const content = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = encoder.encode(content);
  startObj(5);
  pushStr(`<< /Length ${contentBytes.length} >>\nstream\n`);
  pushBytes(contentBytes);
  pushStr("endstream");
  endObj();

  const xrefStart = byteLen;
  pushStr("xref\n0 6\n0000000000 65535 f \n");
  for (let i = 1; i <= 5; i++) {
    pushStr(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  const out = new Uint8Array(byteLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/* =========================================================================
 * 4. CleanMindmapView (ItemView)
 * ========================================================================= */

class CleanMindmapView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.file = null;
    this.frontmatter = "";
    this.root = null;
    this.focusRootId = null;
    this.selectedId = null;
    this.editingId = null;
    this.editingNote = false;
    this.finishEditing = null;
    this._writing = false;
    this._loadSeq = 0;
    this.searchQuery = "";
    this.searchFilterMode = false;
    this.searchMatches = [];
    this.searchIndex = -1;
    this._searchTimer = null;
    this.undoStack = [];
    this.redoStack = [];
    this.nodeEls = new Map(); // id -> { el, node, x, y, w, h, side }
    this.renderComponent = null;
    this.panX = 80;
    this.panY = 80;
    this.scale = plugin.settings.defaultZoom || 0.8;
    this.layoutMode = plugin.settings.layoutMode || "right";
    this._relayoutTimer = null;
    this._writePromise = null;
    this._lastSavedContent = null;
    this._renderSeq = 0;
    this._activeCleanup = null;
    this._resizeObserver = null;
    this._hasCenteredOnce = false;
    this.activeFoldLevel = null;
    this.foldedViewRootId = null;
    this.breadcrumbExpanded = false;
  }

  getViewType() {
    return VIEW_TYPE_CLEAN_MINDMAP;
  }

  getDisplayText() {
    return this.file ? this.file.basename : "Clean Mindmap";
  }

  getIcon() {
    return "git-fork";
  }

  async setState(state, result) {
    await super.setState(state, result);
    if (state?.file) {
      const f = this.app.vault.getAbstractFileByPath(state.file);
      if (f instanceof TFile) {
        await this.loadFile(f);
      }
    }
  }

  getState() {
    return { file: this.file?.path || null };
  }

  async onOpen() {
    this.addAction("file-text", "查看源码", () => this.switchToMarkdown());

    const rootEl = this.contentEl;
    rootEl.empty();
    rootEl.addClass("cmm-view");
    rootEl.setAttribute("tabindex", "0");

    this.viewportEl = rootEl.createDiv({ cls: "cmm-viewport" });
    this.stageEl = this.viewportEl.createDiv({ cls: "cmm-stage" });

    this.edgesSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.edgesSvg.setAttribute("class", "cmm-edges-svg");
    this.stageEl.appendChild(this.edgesSvg);

    this.nodesLayerEl = this.stageEl.createDiv({ cls: "cmm-nodes-layer" });

    this._resizeObserver = new ResizeObserver(() => {
      this.positionToolbar();
      this.scheduleRelayout();
    });
    this.nodesLayerEl.addEventListener("load", () => this.scheduleRelayout(), true);

    this.bindViewportEvents();
    this.bindKeyboardEvents();
    this.navigationEl = rootEl.createDiv({ cls: "cmm-navigation" });
    this.topRowEl = this.navigationEl.createDiv({ cls: "cmm-top-row" });
    this.buildSearchBar();
    this.buildToolbar();
    this.buildBreadcrumb();
    this.buildZoomBar();
    this._resizeObserver.observe(rootEl);
    const ownerDoc = rootEl.ownerDocument || document;
    this.registerDomEvent(ownerDoc, "pointerdown", (e) => {
      if (this.openMenu && !this.openMenu.menu.parentElement.contains(e.target)) this.closeMenu();
    });

    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        this.renderEdges();
      })
    );

    this.registerEvent(
      this.app.vault.on("modify", async (file) => {
        if (file !== this.file) return;
        const sequence = this._loadSeq;
        if (this._writePromise) await this._writePromise.catch(() => {});
        const diskContent = await this.app.vault.read(file);
        if (sequence !== this._loadSeq || diskContent === this._lastSavedContent) return;
        await this.loadFile(file, true, diskContent);
      })
    );
  }

  async onClose() {
    if (this._relayoutTimer) window.clearTimeout(this._relayoutTimer);
    this._loadSeq++;
    this._renderSeq++;
    this.cancelSearchTimer();
    this.dismissToast();
    this.closeMenu();
    this.toolbarDragCleanup?.();
    this.shortcutsEl?.close();
    if (this._activeCleanup) {
      this._activeCleanup();
      this._activeCleanup = null;
    }
    if (this._resizeObserver) this._resizeObserver.disconnect();
    if (this.renderComponent) {
      this.removeChild(this.renderComponent);
      this.renderComponent = null;
    }
  }

  async loadFile(file, preserveView = false, diskContent) {
    const seq = ++this._loadSeq;
    const content = diskContent ?? await this.app.vault.read(file);
    if (seq !== this._loadSeq) return;
    this.cancelSearchTimer();
    this.file = file;
    this._lastSavedContent = content;
    const parsed = parseMarkdownToTree(content, file.basename, this.plugin.settings.headLevel);
    this.frontmatter = parsed.frontmatter;
    this.root = parsed.root;
    this.undoStack = [];
    this.redoStack = [];
    this.editingId = null;
    this.focusRootId = null;
    this.activeFoldLevel = null;
    this.foldedViewRootId = null;
    this.breadcrumbExpanded = false;
    this.selectedId = this.root.id;

    if (!preserveView) {
      this._hasCenteredOnce = false;
      this.searchQuery = "";
      this.searchFilterMode = false;
      this.searchMatches = [];
      this.searchIndex = -1;
      if (this.searchBarEl) this.searchBarEl.removeClass("cmm-open");
      this.navigationEl?.removeClass("cmm-searching");
      if (this.searchInputEl) this.searchInputEl.value = "";
      if (this.searchFilterBtn) this.searchFilterBtn.removeClass("cmm-active");
      if (
        this.plugin.settings.autoFoldOnOpen &&
        countAllNodes(this.root) > this.plugin.settings.autoFoldMinNodes
      ) {
        this.applyLevelFold(this.plugin.settings.autoFoldLevel, true);
      }
    } else if (this.searchInputEl) {
      this.searchQuery = this.searchInputEl.value;
    }

    await this.renderAll();
    if (seq !== this._loadSeq) return;
    if (!preserveView || !this._hasCenteredOnce) {
      window.requestAnimationFrame(() => {
        if (seq !== this._loadSeq) return;
        this.relayout();
        this.scale = this.plugin.settings.defaultZoom || 0.8;
        this.focusRootNode();
        this._hasCenteredOnce = true;
      });
    }
    this.leaf.updateHeader();
  }

  async saveToFile() {
    const file = this.file;
    if (!file || !this.root) return;
    const md = serializeTreeToMarkdown(this.frontmatter, this.root, this.plugin.settings.headLevel);
    const expected = this._lastSavedContent;
    if (md === expected) return;
    const { vault } = this.app;
    const update = (diskContent) => {
      if (diskContent !== expected) {
        const error = new Error("Note changed since it was loaded");
        error.name = "MindmapWriteConflict";
        throw error;
      }
      return md;
    };
    if (typeof vault.process === "function") {
      await vault.process(file, update);
    } else {
      // Obsidian 1.0 does not have Vault.process().
      await vault.modify(file, update(await vault.read(file)));
    }
    if (file === this.file && this._lastSavedContent === expected) this._lastSavedContent = md;
  }

  async switchToMarkdown() {
    if (this.finishEditing) await this.finishEditing();
    if (!this.file) return;
    const leaf = this.leaf;
    this.plugin.bypassLeafPaths.set(leaf, this.file.path);
    await leaf.setViewState({
      type: "markdown",
      state: { file: this.file.path },
    });
    this.plugin.ensureMarkdownReturnButton(leaf);
  }

  /* ---- Mutations + Undo / Redo ---- */

  async commitMutation(mutator, feedback = "") {
    if (!this.root || this._writing) return false;
    const before = snapshotTree(this.root);
    const selected = this.selectedId;
    const nextSelected = mutator();
    if (nextSelected) this.selectedId = nextSelected;
    if (!await this.persistMutation(before, selected)) return false;

    this.undoStack.push(before);
    if (this.undoStack.length > 50) this.undoStack.shift();
    this.redoStack = [];
    if (this.toastUndoSnapshot) this.dismissToast();
    await this.renderAll();
    if (feedback && this.undoStack.at(-1) === before) this.showToast(feedback, before);
    return true;
  }

  async persistMutation(before, selected) {
    const sequence = this._loadSeq;
    const file = this.file;
    this._writing = true;
    try {
      this._writePromise = this.saveToFile();
      await this._writePromise;
      return sequence === this._loadSeq;
    } catch (error) {
      if (sequence !== this._loadSeq) return false;
      this.root = restoreTree(before);
      this.selectedId = selected;
      this.editingId = null;
      if (error.name === "MindmapWriteConflict") {
        await this.loadFile(file, true);
        new Notice("笔记已在其他位置更新，已重新加载");
      } else {
        await this.renderAll();
        console.error("Clean Mindmap could not save the note", error);
        new Notice("保存失败，已恢复导图");
      }
      return false;
    } finally {
      this._writePromise = null;
      this._writing = false;
    }
  }

  async restoreHistory(from, to, emptyMessage, message) {
    if (!this.root || this._writing) return;
    if (!from.length) {
      this.showToast(emptyMessage);
      return;
    }
    const before = snapshotTree(this.root);
    const selected = this.selectedId;
    const path = getAncestorPath(this.root, this.focusRootId).map((node) => node.id);
    this.root = restoreTree(from[from.length - 1]);
    this.editingId = null;
    if (!await this.persistMutation(before, selected)) return;

    from.pop();
    to.push(before);
    if (this.focusRootId && !findNodeById(this.root, this.focusRootId)) {
      this.focusRootId = path.reverse().find((id) => id !== this.root.id && findNodeById(this.root, id)) || null;
    }
    await this.renderAll();
    this.showToast(message);
  }

  undo() {
    return this.restoreHistory(this.undoStack, this.redoStack, "没有可撤销的操作", "已撤销");
  }

  redo() {
    return this.restoreHistory(this.redoStack, this.undoStack, "没有可重做的操作", "已重做");
  }

  /* ---- Rendering & Layout ---- */

  updateStageTransform() {
    this.stageEl.style.transform = `translate3d(${this.panX}px, ${this.panY}px, 0) scale(${this.scale})`;
    if (this.zoomPctEl) {
      this.zoomPctEl.querySelector(".cmm-control-label").textContent = `${Math.round(this.scale * 100)}%`;
    }
  }

  zoomTo(nextScale, anchorX = null, anchorY = null) {
    const clamped = Math.max(0.15, Math.min(3, nextScale));
    const vpW = this.viewportEl.clientWidth || 800;
    const vpH = this.viewportEl.clientHeight || 600;
    const ax = anchorX !== null ? anchorX : vpW / 2;
    const ay = anchorY !== null ? anchorY : vpH / 2;
    const ratio = clamped / this.scale;
    this.panX = ax - (ax - this.panX) * ratio;
    this.panY = ay - (ay - this.panY) * ratio;
    this.scale = clamped;
    this.updateStageTransform();
  }

  getDisplayRoot() {
    if (!this.root) return null;
    if (this.focusRootId) {
      const focused = findNodeById(this.root, this.focusRootId);
      if (focused && focused !== this.root) return focused;
      this.focusRootId = null;
    }
    return this.root;
  }

  buildBreadcrumb() {
    if (this.breadcrumbEl) this.breadcrumbEl.remove();
    this.breadcrumbEl = this.navigationEl.createDiv({ cls: "cmm-breadcrumb cmm-popover" });
    this.breadcrumbEl.addEventListener("pointerdown", (e) => e.stopPropagation());
  }

  renderBreadcrumb() {
    const bar = this.breadcrumbEl;
    if (!bar) return;
    const path = this.focusRootId ? getAncestorPath(this.root, this.focusRootId) : [];
    bar.empty();
    bar.toggleClass("cmm-open", path.length > 1);
    if (path.length < 2) return;

    const addPath = (container, nodes, narrow = false) => {
      if (narrow) this.appendIcon(container, "chevron-left", "cmm-crumb-sep");
      nodes.forEach((node, index) => {
        if (index > 0) this.appendIcon(container, "chevron-right", "cmm-crumb-sep");
        if (!node) {
          const more = this.makeControl(container, "", "展开完整路径", () => {
            this.breadcrumbExpanded = true;
            this.renderBreadcrumb();
            this.breadcrumbEl.querySelector(".cmm-crumb-current")?.focus();
          }, "cmm-crumb-item", { icon: "ellipsis" });
          more.setAttribute("aria-expanded", "false");
          return;
        }
        const label = (node.text || "节点").split("\n")[0].replace(/[#*`=\[\]]/g, "").trim() || "节点";
        if (index === nodes.length - 1) {
          const current = container.createSpan({ cls: "cmm-crumb-item cmm-crumb-current", text: label });
          current.title = label;
          current.setAttribute("aria-current", "location");
          current.setAttribute("tabindex", "-1");
        } else {
          this.makeControl(container, label, label, () => this.zoomInToNode(node.id), "cmm-crumb-item");
        }
      });
    };

    const full = bar.createDiv({ cls: "cmm-crumb-path cmm-wide-only" });
    addPath(full, path.length > 3 && !this.breadcrumbExpanded ? [path[0], null, path.at(-1)] : path);
    const compact = bar.createDiv({ cls: "cmm-crumb-path cmm-narrow-only" });
    addPath(compact, path.slice(-2), true);
    this.makeControl(bar, "", "退出聚焦（Esc）", () => this.exitFocusMode(), "cmm-crumb-exit", { icon: "x" });
  }

  async zoomInToNode(nodeId) {
    if (this.finishEditing) await this.finishEditing();
    if (!this.root || !nodeId) return;
    const target = findNodeById(this.root, nodeId);
    if (!target) return;
    if (target === this.root) {
      await this.exitFocusMode();
      return;
    }
    this.focusRootId = target.id;
    this.breadcrumbExpanded = false;
    this.activeFoldLevel = null;
    this.foldedViewRootId = null;
    this.selectedId = target.id;
    await this.renderAll();
    this.focusRootNode();
    this.contentEl.focus();
    this.showToast(`已聚焦 · ${(target.text || "节点").split("\n")[0].slice(0, 24)}`);
  }

  async zoomOutOneLevel() {
    if (!this.root || !this.focusRootId) return;
    const focused = findNodeById(this.root, this.focusRootId);
    if (!focused || !focused.parent || focused.parent === this.root) {
      await this.exitFocusMode();
    } else {
      await this.zoomInToNode(focused.parent.id);
    }
  }

  async exitFocusMode() {
    if (!this.focusRootId) return;
    const prevId = this.focusRootId;
    this.focusRootId = null;
    this.breadcrumbExpanded = false;
    this.activeFoldLevel = null;
    this.foldedViewRootId = null;
    this.selectedId = prevId;
    await this.renderAll();
    this.focusRootNode();
    this.contentEl.focus();
    this.showToast("已退出聚焦");
  }

  buildSearchBar() {
    if (this.searchBarEl) this.searchBarEl.remove();
    const bar = (this.topRowEl || this.navigationEl).createDiv({ cls: "cmm-search-bar cmm-popover" });
    this.searchBarEl = bar;
    bar.addEventListener("pointerdown", (e) => e.stopPropagation());
    bar.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        this.closeSearchBar();
      }
    });

    const input = bar.createEl("input", {
      cls: "cmm-search-input",
      type: "text",
      placeholder: "搜索节点…",
    });
    this.searchInputEl = input;
    input.setAttribute("aria-label", "搜索节点");

    const countEl = bar.createSpan({ cls: "cmm-search-count" });
    countEl.setAttribute("role", "status");
    this.searchCountEl = countEl;

    this.makeControl(bar, "", "上一个匹配（Shift+Enter）", () => this.stepSearchMatch(-1),
      "cmm-search-btn cmm-icon-btn", { icon: "chevron-up" });
    this.makeControl(bar, "", "下一个匹配（Enter）", () => this.stepSearchMatch(1),
      "cmm-search-btn cmm-icon-btn", { icon: "chevron-down" });

    const filterBtn = bar.createEl("button", { cls: "cmm-search-btn", text: "只看匹配" });
    filterBtn.type = "button";
    filterBtn.title = "淡化无关分支";
    this.searchFilterBtn = filterBtn;
    filterBtn.setAttribute("aria-pressed", "false");
    filterBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      this.searchFilterMode = !this.searchFilterMode;
      await this.runSearch(input.value, false);
      if (this.searchMatches.length > 0 && this.searchIndex >= 0) {
        this.focusNodeInView(this.searchMatches[this.searchIndex]);
      }
    });

    this.makeControl(bar, "", "关闭搜索（Esc）", () => this.closeSearchBar(),
      "cmm-search-btn cmm-icon-btn", { icon: "x" });

    input.addEventListener("input", () => {
      this.cancelSearchTimer();
      this._searchTimer = window.setTimeout(() => {
        this._searchTimer = null;
        this.runSearch(input.value, true);
      }, 120);
    });

    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (this.searchQuery !== input.value) {
          this.runSearch(input.value, true, e.shiftKey ? -1 : 0);
        } else {
          this.stepSearchMatch(e.shiftKey ? -1 : 1);
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.closeSearchBar();
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key === "0") {
        e.preventDefault();
        this.returnToRoot();
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        input.select();
      }
    });
  }

  cancelSearchTimer() {
    if (this._searchTimer !== null) window.clearTimeout(this._searchTimer);
    this._searchTimer = null;
  }

  async openSearchBar() {
    if (this.finishEditing) await this.finishEditing();
    if (!this.searchBarEl) return;
    this.closeMenu();
    this.searchBarEl.addClass("cmm-open");
    this.navigationEl?.addClass("cmm-searching");
    this.applyToolbarState();
    if (this.searchInputEl) {
      this.searchInputEl.focus();
      this.searchInputEl.select();
    }
  }

  async closeSearchBar() {
    this.cancelSearchTimer();
    if (this.searchBarEl) this.searchBarEl.removeClass("cmm-open");
    this.navigationEl?.removeClass("cmm-searching");
    this.applyToolbarState();
    const hadState = Boolean(this.searchQuery || this.searchFilterMode || this.searchMatches.length);
    this.searchQuery = "";
    this.searchFilterMode = false;
    this.searchMatches = [];
    this.searchIndex = -1;
    if (this.searchInputEl) this.searchInputEl.value = "";
    this.searchFilterBtn?.removeClass("cmm-active");
    this.searchFilterBtn?.setAttribute("aria-pressed", "false");
    this.updateSearchCount();
    if (hadState) await this.renderAll();
    this.contentEl.focus();
  }

  updateSearchCount() {
    if (!this.searchCountEl) return;
    const noMatch = Boolean(this.searchQuery.trim() && !this.searchMatches.length);
    this.searchCountEl.toggleClass("cmm-no-match", noMatch);
    this.searchCountEl.textContent = this.searchMatches.length
      ? `${this.searchIndex + 1} / ${this.searchMatches.length}`
      : noMatch ? "无匹配" : "";
  }

  refreshSearch(displayRoot) {
    const currentId = this.searchMatches[this.searchIndex];
    this.searchMatches = findMatchingNodes(displayRoot, this.searchQuery);
    const index = this.searchMatches.indexOf(currentId);
    this.searchIndex = index >= 0 ? index : this.searchMatches.length ? 0 : -1;
    this.searchFilterBtn?.toggleClass("cmm-active", this.searchFilterMode);
    this.searchFilterBtn?.setAttribute("aria-pressed", String(this.searchFilterMode));
    this.updateSearchCount();
  }

  async runSearch(query, jump = true, initialIndex = 0) {
    this.cancelSearchTimer();
    const nextQuery = String(query || "");
    if (nextQuery !== this.searchQuery) {
      this.searchMatches = [];
      this.searchIndex = -1;
    }
    this.searchQuery = nextQuery;
    const rendering = this.renderAll();
    const seq = this._renderSeq;
    await rendering;
    if (jump && seq === this._renderSeq && this.searchMatches.length) {
      this.stepSearchMatch(initialIndex - this.searchIndex);
    }
  }

  stepSearchMatch(delta) {
    if (!this.searchMatches.length) return;
    const count = this.searchMatches.length;
    this.searchIndex = ((this.searchIndex + delta) % count + count) % count;
    const targetId = this.searchMatches[this.searchIndex];
    this.updateSearchCount();
    for (const [nid, info] of this.nodeEls.entries()) {
      info.el.toggleClass("cmm-search-current", nid === targetId);
    }
    this.selectNode(targetId);
    this.focusNodeInView(targetId);
  }

  focusRootNode(center = false) {
    const displayRoot = this.getDisplayRoot();
    if (!displayRoot) return;
    const info = this.nodeEls.get(displayRoot.id);
    if (!info) return;
    this.selectNode(displayRoot.id);
    const vpW = this.viewportEl.clientWidth || 800;
    const vpH = this.viewportEl.clientHeight || 600;
    const targetX = !center && this.layoutMode === "right" ? vpW * 0.22 : vpW * 0.5;
    this.panX = Math.round(targetX - (info.x + info.w / 2) * this.scale);
    this.panY = Math.round(vpH * 0.5 - (info.y + info.h / 2) * this.scale);
    this.updateStageTransform();
  }

  async returnToRoot() {
    if (this.finishEditing) await this.finishEditing();
    if (this.focusRootId) await this.exitFocusMode();
    this.focusRootNode(true);
    this.contentEl.focus();
  }

  buildZoomBar() {
    this.zoomBarEl?.remove();
    const bar = this.contentEl.createDiv({ cls: "cmm-zoom-bar cmm-popover" });
    this.zoomBarEl = bar;
    this.makeControl(bar, "", "缩小", () => this.zoomTo(this.scale / 1.15), "cmm-btn cmm-icon-btn", { icon: "minus" });
    this.zoomPctEl = this.makeMenu(bar, `${Math.round(this.scale * 100)}%`, "缩放比例", () => [
      ...[0.5, 0.75, 0.8, 1, 1.25, 1.5, 2].map((scale) => ({
        label: `${Math.round(scale * 100)}%`, action: () => this.zoomTo(scale),
      })),
      { label: "适配全图", action: () => this.centerView() },
      { label: "回到根节点", key: "⌘0", action: () => this.returnToRoot() },
    ], "cmm-menu-group cmm-zoom-menu-group", { caret: true });
    this.zoomPctEl.addClass("cmm-zoom-pct");
    this.makeControl(bar, "", "放大", () => this.zoomTo(this.scale * 1.15), "cmm-btn cmm-icon-btn", { icon: "plus" });
    bar.createDiv({ cls: "cmm-sep cmm-wide-only" });
    this.makeControl(bar, "回到根节点", "回到根节点并居中（⌘0）", () => this.returnToRoot(), "cmm-btn cmm-wide-only");
  }

  scheduleRelayout() {
    if (this._relayoutTimer) window.clearTimeout(this._relayoutTimer);
    this._relayoutTimer = window.setTimeout(() => {
      this._relayoutTimer = null;
      this.relayout();
    }, 60);
  }

  async renderAll() {
    const displayRoot = this.getDisplayRoot();
    if (!displayRoot) return;
    const seq = ++this._renderSeq;
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver.observe(this.contentEl);
    }
    if (this.renderComponent) {
      this.removeChild(this.renderComponent);
    }
    this.renderComponent = new Component();
    this.addChild(this.renderComponent);
    this._activeCleanup?.();
    this.nodesLayerEl.empty();
    this.nodeEls.clear();

    this.refreshSearch(displayRoot);
    const matchedSet = new Set(this.searchMatches);
    const currentMatchId =
      this.searchIndex >= 0 && this.searchIndex < this.searchMatches.length
        ? this.searchMatches[this.searchIndex]
        : null;
    const reveal = new Set(matchedSet);
    if (this.editingId) reveal.add(this.editingId);
    const searchVisible = buildFilterVisibleSet(displayRoot, reveal);
    const relevant = this.searchFilterMode && this.searchQuery.trim() ? searchVisible : null;
    const query = this.searchQuery.trim();
    const pattern = query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu") : null;
    const completedParents = getCompletedTaskParents(displayRoot);
    const hasRevealedChild = (node) => node.children.some((child) => searchVisible.has(child.id));
    const isCollapsed = (node) => (node === displayRoot ? this.foldedViewRootId === node.id : node.collapsed) &&
      !hasRevealedChild(node);
    const path = getAncestorPath(displayRoot, this.selectedId);
    if (!path.length || path.slice(0, -1).some(isCollapsed)) {
      this.selectedId = currentMatchId || displayRoot.id;
    }
    this.finishEditing = null;
    const empty = displayRoot === this.root && !displayRoot.source && !displayRoot.children.length &&
      !displayRoot.note && displayRoot.task == null && !this.editingId;
    this.renderEmptyState(empty);
    if (empty) {
      this.renderBreadcrumb();
      this.applyToolbarState();
      if (this.edgesSvg) this.renderEdges();
      return;
    }

    const renderPromises = [];

    const buildNodeEl = (node, level, side) => {
      const el = this.nodesLayerEl.createDiv({ cls: "cmm-node" });
      el.dataset.id = node.id;
      el.dataset.level = level <= 2 ? String(level) : "deep";
      if (node.id === this.selectedId) el.addClass("cmm-selected");
      if (matchedSet.has(node.id)) el.addClass("cmm-search-match");
      if (node.id === currentMatchId) el.addClass("cmm-search-current");
      const collapsed = isCollapsed(node);
      const dimmed = Boolean(relevant && !relevant.has(node.id));
      el.toggleClass("cmm-search-dimmed", dimmed);
      const row = el.createDiv({ cls: "cmm-node-row" });
      const checked = node.task?.toLowerCase() === "x";
      const mixed = completedParents.has(node.id);
      el.toggleClass("cmm-task-done", checked);
      if (node.task == null && mixed) {
        const summary = row.createSpan({ cls: "cmm-task-checkbox cmm-task-summary" });
        this.appendIcon(summary, "minus");
        summary.title = "子任务已全部完成";
        summary.setAttribute("role", "img");
        summary.setAttribute("aria-label", summary.title);
      } else if (node.task != null) {
        const checkbox = row.createEl("button", { cls: "cmm-task-checkbox" });
        checkbox.type = "button";
        checkbox.setAttribute("role", "checkbox");
        checkbox.setAttribute("aria-checked", mixed ? "mixed" : String(checked));
        checkbox.setAttribute("aria-label", checked ? "标为未完成" : "标为已完成");
        checkbox.title = mixed ? "子任务已全部完成" : checked ? "标为未完成" : "标为已完成";
        if (mixed || checked) this.appendIcon(checkbox, mixed ? "minus" : "check");
        checkbox.addEventListener("pointerdown", (e) => e.stopPropagation());
        checkbox.addEventListener("click", (e) => {
          e.stopPropagation();
          this.toggleTask(node.id, checked ? " " : "x");
          this.contentEl.focus();
        });
      }

      const contentEl = row.createDiv({ cls: "cmm-node-content" });
      const noteEl = (this.plugin.settings.showNotes && node.note) || (this.editingId === node.id && this.editingNote)
        ? el.createDiv({ cls: "cmm-node-note" })
        : null;
      const renderMarkdown = (text, target) => {
        renderPromises.push(Promise.resolve(MarkdownRenderer.render(
          this.app, text, target, this.file?.path || "", this.renderComponent
        )).then(() => {
          if (seq === this._renderSeq && matchedSet.has(node.id)) highlightSearchText(target, pattern);
        }));
      };

      if (this.editingId !== node.id || this.editingNote) renderMarkdown(node.text || " ", contentEl);
      if (noteEl && node.note && (this.editingId !== node.id || !this.editingNote)) {
        const preview = noteEl.createDiv({ cls: "cmm-note-preview" });
        renderMarkdown(node.note, preview);
        if (this.editingId !== node.id) {
          noteEl.title = "编辑备注（Alt+Enter）";
          noteEl.setAttribute("role", "button");
          noteEl.setAttribute("tabindex", "0");
          noteEl.setAttribute("aria-label", noteEl.title);
          noteEl.addEventListener("pointerdown", (e) => e.stopPropagation());
          noteEl.addEventListener("click", (e) => {
            if (e.target.closest("a")) return;
            e.stopPropagation();
            this.startEditing(node.id, true);
          });
          noteEl.addEventListener("keydown", (e) => {
            if (e.target !== noteEl || e.metaKey || e.ctrlKey || !["Enter", " "].includes(e.key) ||
                (e.altKey && e.key !== "Enter")) return;
            e.stopPropagation();
            e.preventDefault();
            this.startEditing(node.id, true);
          });
        }
      }
      if (this.editingId === node.id) {
        const field = this.editingNote ? "note" : "text";
        const ta = (this.editingNote ? noteEl : contentEl).createEl("textarea", { cls: "cmm-editor" });
        ta.setAttribute("aria-label", this.editingNote ? "编辑备注" : "编辑节点");
        ta.placeholder = this.editingNote ? "节点备注" : "";
        ta.value = node[field] || "";
        ta.rows = Math.max(1, Math.min(8, ta.value.split("\n").length));
        let settled = false;
        let committing;
        const commitEdit = () => committing ||= (async () => {
          if (settled || this.editingId !== node.id || !ta.isConnected || seq !== this._renderSeq) return;
          settled = true;
          const val = field === "note" ? ta.value : ta.value.trim();
          this.editingId = null;
          if (val !== (node[field] || "")) {
            await this.commitMutation(() => {
              node[field] = val;
              return node.id;
            });
          } else {
            await this.renderAll();
          }
          this.contentEl.focus();
        })();
        this.finishEditing = commitEdit;
        const cancelEdit = async () => {
          if (settled) return;
          settled = true;
          this.editingId = null;
          await this.renderAll();
          this.contentEl.focus();
        };
        ta.addEventListener("pointerdown", (e) => e.stopPropagation());
        ta.addEventListener("mousedown", (e) => e.stopPropagation());
        ta.addEventListener("keydown", (e) => {
          e.stopPropagation();
          if (e.isComposing || e.keyCode === 229) return;
          if (e.altKey || e.metaKey || e.ctrlKey) return;
          if (e.key === "Tab") {
            e.preventDefault();
            return;
          }
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            commitEdit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancelEdit();
          }
        });
        ta.addEventListener("blur", () => {
          if (this.editingId === node.id) commitEdit();
        });
        window.requestAnimationFrame(() => {
          if (!ta.isConnected || seq !== this._renderSeq) return;
          ta.focus();
          ta.select();
        });
      }

      // Collapse badge (when collapsed) or hover collapse dot (when expanded)
      if (node.children.length > 0 && (collapsed || level > 0) && !hasRevealedChild(node)) {
        if (collapsed) {
          const cnt = countDescendants(node);
          const badge = el.createSpan({
            cls: "cmm-collapse-badge",
            text: cnt > 99 ? "99+" : String(cnt),
          });
          badge.title = `展开 ${cnt} 个子节点`;
          badge.addEventListener("pointerdown", (e) => e.stopPropagation());
          badge.addEventListener("click", (e) => {
            e.stopPropagation();
            node.collapsed = false;
            this.activeFoldLevel = null;
            if (this.foldedViewRootId === node.id) this.foldedViewRootId = null;
            this.renderAll();
          });
        } else {
          const dot = el.createSpan({ cls: "cmm-collapse-dot" });
          this.appendIcon(dot, "minus");
          dot.title = "折叠该分支";
          dot.addEventListener("pointerdown", (e) => e.stopPropagation());
          dot.addEventListener("click", (e) => {
            e.stopPropagation();
            node.collapsed = true;
            this.activeFoldLevel = null;
            this.renderAll();
          });
        }
      }

      // Node pointer interactions: select, double-click edit, drag-to-reparent
      el.addEventListener("click", (e) => {
        if (e.target.closest("a, button, input, textarea")) return; // let internal/external links work
        e.stopPropagation();
        this.selectNode(node.id, true);
        this.contentEl.focus();
      });

      el.addEventListener("dblclick", (e) => {
        if (e.target.closest("a, button, input, textarea, .cmm-node-note")) return;
        e.stopPropagation();
        this.startEditing(node.id);
      });

      if (level > 0) {
        el.addEventListener("pointerdown", (e) => {
          if (e.button !== 0 || this.editingId || this._writing) return;
          if (e.target.closest("a, button, input, textarea, .cmm-collapse-badge, .cmm-collapse-dot")) return;
          this.startNodeDrag(e, node, el);
        });
      }

      this._resizeObserver?.observe(el);
      this.nodeEls.set(node.id, { el, node, level, side, collapsed, dimmed, x: 0, y: 0, w: 0, h: 0 });

      if (!collapsed) {
        node.children.forEach((child, index) => {
          const childSide = level === 0 ? (this.layoutMode === "both" && index % 2 ? "left" : "right") : side;
          buildNodeEl(child, level + 1, childSide);
        });
      }
    };

    buildNodeEl(displayRoot, 0, "right");
    this.renderBreadcrumb();
    this.applyToolbarState();

    await Promise.allSettled(renderPromises);
    if (seq !== this._renderSeq) return;
    this.relayout();
  }

  renderEmptyState(empty) {
    if (!empty) {
      this.emptyStateEl?.remove();
      this.emptyStateEl = null;
    } else if (!this.emptyStateEl) {
      const hint = this.contentEl.createDiv({ cls: "cmm-empty-state" });
      hint.createSpan({ text: "还没有内容。在笔记里用 " });
      hint.createEl("code", { text: "-" });
      hint.createSpan({ text: " 列表写几行，思维导图会自动生成。" });
      this.emptyStateEl = hint;
    }
  }

  relayout() {
    const displayRoot = this.getDisplayRoot();
    if (!displayRoot || !this.nodeEls.size) return;

    // 1. Measure real DOM dimensions
    for (const info of this.nodeEls.values()) {
      info.w = Math.max(28, Math.ceil(info.el.offsetWidth));
      info.h = Math.max(24, Math.ceil(info.el.offsetHeight));
    }

    const H_GAP_ROOT = 64;
    const H_GAP_DEEP = 52;
    const V_GAP_L1 = 24;
    const V_GAP_DEEP = 16;

    const subHeights = new Map();
    const calcHeight = (node, level) => {
      const info = this.nodeEls.get(node.id);
      if (!info) return 0;
      if (info.collapsed || !node.children.length) {
        subHeights.set(node.id, info.h);
        return info.h;
      }
      const gap = level === 0 ? V_GAP_L1 : V_GAP_DEEP;
      let sum = 0;
      let count = 0;
      for (const ch of node.children) {
        if (!this.nodeEls.has(ch.id)) continue;
        sum += calcHeight(ch, level + 1);
        count++;
      }
      if (count > 1) sum += gap * (count - 1);
      const total = Math.max(info.h, sum);
      subHeights.set(node.id, total);
      return total;
    };

    const rootInfo = this.nodeEls.get(displayRoot.id);
    if (!rootInfo) return;
    const rightChildren = [];
    const leftChildren = [];
    if (!rootInfo.collapsed) {
      for (const ch of displayRoot.children) {
        const ci = this.nodeEls.get(ch.id);
        if (!ci) continue;
        if (ci.side === "left") leftChildren.push(ch);
        else rightChildren.push(ch);
      }
    }

    const sumSide = (list) => {
      if (!list.length) return 0;
      let s = 0;
      for (const ch of list) s += calcHeight(ch, 1);
      return s + V_GAP_L1 * (list.length - 1);
    };

    const rightTotalH = sumSide(rightChildren);
    const leftTotalH = sumSide(leftChildren);
    const canvasMidY = Math.max(rootInfo.h, rightTotalH, leftTotalH) / 2 + 60;

    rootInfo.x = leftChildren.length ? 800 : 80;
    rootInfo.y = canvasMidY - rootInfo.h / 2;

    const placeBranch = (node, x, topY, side, level) => {
      const info = this.nodeEls.get(node.id);
      if (!info) return;
      const mySubH = subHeights.get(node.id) || info.h;
      info.x = side === "right" ? x : x - info.w;
      info.y = topY + (mySubH - info.h) / 2;

      if (info.collapsed || !node.children.length) return;
      const gap = V_GAP_DEEP;
      let childrenSum = 0;
      const vis = node.children.filter((c) => this.nodeEls.has(c.id));
      for (const c of vis) childrenSum += subHeights.get(c.id) || 0;
      if (vis.length > 1) childrenSum += gap * (vis.length - 1);

      let curY = topY + (mySubH - childrenSum) / 2;
      const nextX = side === "right" ? info.x + info.w + H_GAP_DEEP : info.x - H_GAP_DEEP;
      for (const c of vis) {
        const chH = subHeights.get(c.id) || 0;
        placeBranch(c, nextX, curY, side, level + 1);
        curY += chH + gap;
      }
    };

    let ry = canvasMidY - rightTotalH / 2;
    for (const ch of rightChildren) {
      const chH = subHeights.get(ch.id) || 0;
      placeBranch(ch, rootInfo.x + rootInfo.w + H_GAP_ROOT, ry, "right", 1);
      ry += chH + V_GAP_L1;
    }

    let ly = canvasMidY - leftTotalH / 2;
    for (const ch of leftChildren) {
      const chH = subHeights.get(ch.id) || 0;
      placeBranch(ch, rootInfo.x - H_GAP_ROOT, ly, "left", 1);
      ly += chH + V_GAP_L1;
    }

    // Shift all coordinates so minX >= 60 and minY >= 60
    let minX = Infinity;
    let minY = Infinity;
    for (const info of this.nodeEls.values()) {
      if (info.x < minX) minX = info.x;
      if (info.y < minY) minY = info.y;
    }
    const shiftX = 60 - minX;
    const shiftY = 60 - minY;
    for (const info of this.nodeEls.values()) {
      info.x = Math.round(info.x + shiftX);
      info.y = Math.round(info.y + shiftY);
      info.el.style.left = `${info.x}px`;
      info.el.style.top = `${info.y}px`;

      // Position collapse badge/dot precisely at the underline or vertical center
      const badge = info.el.querySelector(".cmm-collapse-badge, .cmm-collapse-dot");
      if (badge) {
        const isRight = info.side !== "left";
        const isL1 = info.level === 1;
        const halfH = badge.offsetHeight / 2;
        badge.style.left = isRight ? `${info.w + 4}px` : "";
        badge.style.right = isRight ? "" : `${info.w + 4}px`;
        badge.style.top = isL1 ? `${Math.round(info.h / 2 - halfH)}px` : `${info.h - halfH}px`;
      }
    }

    this.renderEdges();
  }

  renderEdges() {
    while (this.edgesSvg.firstChild) this.edgesSvg.removeChild(this.edgesSvg.firstChild);
    const dark = this.isDarkTheme();
    const primary = { stroke: dark ? "#555962" : "#c7cbd4", width: "2" };
    const secondary = { stroke: dark ? "#484c54" : "#d6d9e0", width: "1.25" };
    const radius = 10;
    const addEdge = (tag, attrs, style, opacity) => {
      const edge = this.edgesSvg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [name, value] of Object.entries(attrs)) edge.setAttribute(name, String(value));
      edge.setAttribute("fill", "none");
      edge.setAttribute("stroke", style.stroke);
      edge.setAttribute("stroke-width", style.width);
      edge.setAttribute("stroke-linecap", "round");
      edge.setAttribute("stroke-linejoin", "round");
      edge.setAttribute("opacity", opacity);
      this.edgesSvg.appendChild(edge);
    };

    for (const info of this.nodeEls.values()) {
      const { node, level } = info;
      if (info.collapsed || !node.children.length) continue;

      for (const ch of node.children) {
        const ci = this.nodeEls.get(ch.id);
        if (!ci) continue;

        const right = ci.side !== "left";
        const dir = right ? 1 : -1;
        const sx = right ? info.x + info.w : info.x;
        const sy = level <= 1 ? info.y + info.h / 2 : info.y + info.h;
        const ex = right ? ci.x : ci.x + ci.w;
        const ey = level === 0 ? ci.y + ci.h / 2 : ci.y + ci.h;

        const opacity = ci.dimmed ? "0.25" : "1";
        const style = level === 0 ? primary : secondary;
        const midx = sx + (ex - sx) * 0.45;
        const dy = ey - sy;

        let d = `M${sx} ${sy} H${ex}`;
        if (Math.abs(dy) >= 1) {
          const sgn = dy > 0 ? 1 : -1;
          const r = Math.max(
            0,
            Math.min(radius, Math.abs(dy) / 2, Math.abs(midx - sx), Math.abs(ex - midx))
          );
          d = `M${sx} ${sy} H${midx - dir * r} Q${midx} ${sy} ${midx} ${sy + sgn * r} ` +
            `V${ey - sgn * r} Q${midx} ${ey} ${midx + dir * r} ${ey} H${ex}`;
        }
        addEdge("path", { d }, style, opacity);

        // Level >= 2 nodes get the clean horizontal underline
        if (ci.level >= 2) {
          addEdge("line", { x1: ci.x, y1: ey, x2: ci.x + ci.w, y2: ey }, secondary, opacity);
        }
      }
    }
  }

  isDarkTheme() {
    return Boolean(this.contentEl.closest(".theme-dark") ||
      (this.contentEl.ownerDocument || document).body.classList.contains("theme-dark"));
  }

  getContentBounds() {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const info of this.nodeEls.values()) {
      minX = Math.min(minX, info.x - 34);
      minY = Math.min(minY, info.y);
      maxX = Math.max(maxX, info.x + info.w + 34);
      maxY = Math.max(maxY, info.y + info.h + 8);
    }
    if (!Number.isFinite(minX)) return { minX: 0, minY: 0, width: 400, height: 300 };
    return { minX, minY, width: maxX - minX, height: maxY - minY };
  }

  centerView() {
    const vpW = this.viewportEl.clientWidth || 800;
    const vpH = this.viewportEl.clientHeight || 600;
    const b = this.getContentBounds();
    const fitScale = Math.min(1, (vpW - 80) / Math.max(1, b.width), (vpH - 100) / Math.max(1, b.height));
    this.scale = Math.max(0.25, Math.min(1, fitScale));
    this.panX = Math.round((vpW - b.width * this.scale) / 2 - b.minX * this.scale);
    this.panY = Math.round((vpH - b.height * this.scale) / 2 - b.minY * this.scale);
    this.updateStageTransform();
  }

  focusNodeInView(nodeId) {
    const info = this.nodeEls.get(nodeId);
    if (!info) return;
    const vpW = this.viewportEl.clientWidth || 800;
    const vpH = this.viewportEl.clientHeight || 600;
    this.panX = Math.round(vpW * 0.35 - (info.x + info.w / 2) * this.scale);
    this.panY = Math.round(vpH * 0.5 - (info.y + info.h / 2) * this.scale);
    this.updateStageTransform();
  }

  /* ---- Selection, Editing, Drag-to-Reparent ---- */

  selectNode(id, userInitiated = false) {
    if (!this.nodeEls.has(id)) return;
    this.selectedId = id;
    for (const [nid, info] of this.nodeEls.entries()) {
      info.el.toggleClass("cmm-selected", nid === id);
    }
    this.applyToolbarState();
    if (userInitiated && !this.plugin.settings.hasSeenOnboarding) {
      this.plugin.settings.hasSeenOnboarding = true;
      this.plugin.saveSettings().catch((error) => console.error("Clean Mindmap: onboarding", error));
      this.showToast("Tab 新建子节点 · Enter 新建同级 · ? 查看全部快捷键");
    }
  }

  startEditing(id, note = false) {
    if (!this.nodeEls.has(id) || this._writing || this.editingId) return;
    this.cancelSearchTimer();
    this.selectedId = id;
    this.editingId = id;
    this.editingNote = note;
    this.renderAll();
  }

  async addChildNode() {
    const parent = this.nodeEls.get(this.selectedId)?.node || this.getDisplayRoot();
    if (!parent) return;
    const child = createNode("新节点", parent);
    await this.commitMutation(() => {
      parent.collapsed = false;
      this.activeFoldLevel = null;
      if (this.foldedViewRootId === parent.id) this.foldedViewRootId = null;
      parent.children.push(child);
      this.editingId = child.id;
      this.editingNote = false;
      return child.id;
    });
  }

  async addSiblingNode() {
    const node = this.nodeEls.get(this.selectedId)?.node;
    if (!node?.parent || node === this.getDisplayRoot()) {
      await this.addChildNode();
      return;
    }
    const parent = node.parent;
    const sibling = createNode("新节点", parent);
    await this.commitMutation(() => {
      parent.children.splice(parent.children.indexOf(node) + 1, 0, sibling);
      this.editingId = sibling.id;
      this.editingNote = false;
      return sibling.id;
    });
  }

  async deleteSelectedNode() {
    const node = this.nodeEls.get(this.selectedId)?.node;
    if (!node?.parent || node === this.getDisplayRoot()) {
      this.showToast("当前根节点不能删除");
      return;
    }
    await this.commitMutation(() => {
      const parent = node.parent;
      const index = parent.children.indexOf(node);
      parent.children.splice(index, 1);
      const next = parent.children[index] || parent.children[index - 1] || parent;
      return next.id;
    }, "已删除节点");
  }

  toggleTask(id, nextTask) {
    const node = this.nodeEls.get(id)?.node;
    if (!node || this.editingId) return;
    return this.commitMutation(() => {
      node.task = nextTask !== undefined ? nextTask :
        node.task == null ? " " : node.task === " " ? "x" : null;
      return id;
    });
  }

  moveNode(plan) {
    if (!plan) return;
    const { node, oldParent, oldIndex, parent, index } = plan;
    return this.commitMutation(() => {
      oldParent.children.splice(oldIndex, 1);
      parent.children.splice(index, 0, node);
      node.parent = parent;
      parent.collapsed = false;
      this.activeFoldLevel = null;
      return node.id;
    }, "已移动节点");
  }

  startNodeDrag(e, dragNode, sourceEl) {
    e.stopPropagation();
    this._activeCleanup?.();
    const { clientX: startX, clientY: startY, pointerId } = e;
    let ghostEl = null;
    let target = null;

    const clearTarget = () => {
      if (target) target.el.removeClass(`cmm-drop-${target.zone}`);
      target = null;
    };
    const getTarget = (event) => {
      const hit = document.elementFromPoint(event.clientX, event.clientY);
      const el = hit?.closest?.(".cmm-node");
      const info = this.nodeEls.get(el?.dataset.id);
      if (!info || info.el !== el) return null;
      const scope = this.getDisplayRoot();
      const zone = info.node === scope ? "inside" : getDropZone(event.clientY, el.getBoundingClientRect());
      const plan = planNodeDrop(dragNode, info.node, zone, scope);
      return { el, zone, plan };
    };
    const onMove = (event) => {
      if (event.pointerId !== pointerId) return;
      if (!ghostEl && Math.hypot(event.clientX - startX, event.clientY - startY) > 8) {
        sourceEl.addClass("cmm-dragging-source");
        ghostEl = document.body.createDiv({
          cls: "cmm-drag-ghost",
          text: (dragNode.text || "节点").split("\n")[0].slice(0, 32),
        });
      }
      if (!ghostEl) return;
      ghostEl.style.left = `${event.clientX + 14}px`;
      ghostEl.style.top = `${event.clientY + 14}px`;
      const hit = getTarget(event);
      const next = hit?.plan ? hit : null;
      this.contentEl.toggleClass("cmm-invalid-drop", Boolean(hit && !hit.plan));
      if (next?.el === target?.el && next?.zone === target?.zone) return;
      clearTarget();
      target = next;
      if (target) target.el.addClass(`cmm-drop-${target.zone}`);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      sourceEl.removeClass("cmm-dragging-source");
      this.contentEl.removeClass("cmm-invalid-drop");
      ghostEl?.remove();
      clearTarget();
      if (this._activeCleanup === cleanup) this._activeCleanup = null;
    };
    const onUp = (event) => {
      if (event.pointerId !== pointerId) return;
      const plan = ghostEl && getTarget(event)?.plan;
      cleanup();
      this.moveNode(plan);
    };
    const onCancel = (event) => {
      if (event.pointerId === pointerId) cleanup();
    };

    this._activeCleanup = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  /* ---- Mubu-Style Folding ---- */

  applyLevelFold(maxLevel, silent = false) {
    const root = this.getDisplayRoot();
    if (!root) return;
    this.activeFoldLevel = maxLevel;
    this.foldedViewRootId = maxLevel === 0 ? root.id : null;
    const walk = (node, lv) => {
      if (node.children.length > 0 && lv > 0) {
        node.collapsed = lv >= maxLevel;
      }
      for (const ch of node.children) walk(ch, lv + 1);
    };
    walk(root, 0);
    if (!silent) {
      this.renderAll().then(() => this.centerView());
      this.showToast(maxLevel === 0 ? "已全部折叠" : `已展开到 ${maxLevel} 级`);
    }
  }

  expandAll() {
    const root = this.getDisplayRoot();
    if (!root) return;
    this.activeFoldLevel = null;
    this.foldedViewRootId = null;
    const walk = (n) => {
      n.collapsed = false;
      for (const ch of n.children) walk(ch);
    };
    walk(root);
    this.renderAll().then(() => this.centerView());
    this.showToast("已全部展开");
  }

  focusSiblingBranch() {
    const node = findNodeById(this.root, this.selectedId);
    if (!node) {
      this.showToast("请选择一个节点");
      return;
    }
    if (!node.parent || node === this.getDisplayRoot()) {
      this.showToast("根节点没有同级分支");
      return;
    }
    let count = 0;
    for (const sib of node.parent.children) {
      if (sib !== node && sib.children.length > 0 && !sib.collapsed) {
        sib.collapsed = true;
        count++;
      }
    }
    if (node.children.length > 0) node.collapsed = false;
    this.renderAll().then(() => this.focusNodeInView(node.id));
    this.activeFoldLevel = null;
    this.showToast(count > 0 ? `已折叠 ${count} 个同级分支` : "其他同级分支已折叠");
  }

  /* ---- Viewport Pan & Zoom ---- */

  bindViewportEvents() {
    this.viewportEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      if (e.target.closest(".cmm-node, .cmm-toolbar, .cmm-zoom-bar, .cmm-breadcrumb, .cmm-search-bar")) return;
      this.contentEl.focus();
      const startX = e.clientX;
      const startY = e.clientY;
      const origPanX = this.panX;
      const origPanY = this.panY;
      this.viewportEl.addClass("cmm-panning");

      const onMove = (me) => {
        this.panX = origPanX + (me.clientX - startX);
        this.panY = origPanY + (me.clientY - startY);
        this.updateStageTransform();
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        this.viewportEl.removeClass("cmm-panning");
        if (this._activeCleanup === onUp) this._activeCleanup = null;
      };
      this._activeCleanup = onUp;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });

    this.viewportEl.addEventListener("dblclick", (e) => {
      if (e.target.closest(".cmm-node, .cmm-toolbar, .cmm-zoom-bar, .cmm-breadcrumb, .cmm-search-bar")) return;
      this.centerView();
    });

    this.viewportEl.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const rect = this.viewportEl.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const factor = Math.exp(-e.deltaY * 0.0025);
          const nextScale = Math.max(0.15, Math.min(3, this.scale * factor));
          const ratio = nextScale / this.scale;
          this.panX = mx - (mx - this.panX) * ratio;
          this.panY = my - (my - this.panY) * ratio;
          this.scale = nextScale;
          this.updateStageTransform();
        } else {
          this.panX -= e.deltaX;
          this.panY -= e.deltaY;
          this.updateStageTransform();
        }
      },
      { passive: false }
    );
  }

  bindKeyboardEvents() {
    this.contentEl.addEventListener("keydown", (e) => {
      if (this.shortcutsEl?.open || this.editingId || e.isComposing || e.keyCode === 229) return;
      if (e.target?.closest?.("input, textarea, select, [contenteditable]")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        this.openSearchBar();
        return;
      }
      if (!mod && !e.altKey && e.key === "Escape") {
        if (this.closeMenu(true)) {
          e.preventDefault();
        } else if (this.searchBarEl?.hasClass("cmm-open")) {
          e.preventDefault();
          this.closeSearchBar();
        } else if (this.focusRootId) {
          e.preventDefault();
          this.exitFocusMode();
        }
        return;
      }
      if (mod && !e.altKey && e.key === "0") {
        e.preventDefault();
        this.returnToRoot();
        return;
      }
      if (!mod && !e.altKey && e.key === "?") {
        e.preventDefault();
        this.openShortcuts();
        return;
      }
      if (e.target?.closest?.("button, a") || this._writing) return;
      if (!mod && e.altKey && !e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        this.startEditing(this.selectedId, true);
        return;
      }
      if (mod && !e.altKey && e.key === ".") {
        e.preventDefault();
        if (this.selectedId === this.focusRootId) this.zoomOutOneLevel();
        else this.focusSelectedBranch();
        return;
      }
      if (mod && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
        return;
      }
      if (mod && !e.altKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        this.redo();
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        this.toggleTask(this.selectedId);
        return;
      }

      const arrows = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
      if (!mod && e.altKey && !e.shiftKey && arrows.includes(e.key)) {
        e.preventDefault();
        const node = this.nodeEls.get(this.selectedId)?.node;
        this.moveNode(planKeyboardMove(node, e.key, this.getDisplayRoot()));
        return;
      }
      if (mod || e.altKey) return;

      if (e.key === "Tab") {
        e.preventDefault();
        this.addChildNode();
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) this.startEditing(this.selectedId, true);
        else this.addSiblingNode();
      } else if (e.key === "F2" || e.key === " ") {
        e.preventDefault();
        if (this.selectedId) this.startEditing(this.selectedId);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        this.deleteSelectedNode();
      } else if (e.key === "." || e.key === "/") {
        const info = this.nodeEls.get(this.selectedId);
        if (info && info.level > 0 && info.node.children.length) {
          e.preventDefault();
          info.node.collapsed = !info.collapsed;
          this.activeFoldLevel = null;
          this.renderAll();
        }
      } else if (arrows.includes(e.key)) {
        e.preventDefault();
        this.navigateByArrow(e.key);
      }
    });
  }

  navigateByArrow(key) {
    const root = this.getDisplayRoot();
    const info = this.nodeEls.get(this.selectedId) || this.nodeEls.get(root?.id);
    if (!info) return;
    const cur = info.node;
    const isLeftSide = info.side === "left" && cur !== root;

    const goParent = () => {
      if (cur !== root && cur.parent) this.selectNode(cur.parent.id, true);
    };
    const goChild = (preferSide = null) => {
      if (!cur.children.length) return;
      const pick = () => {
        const visible = cur.children.filter((child) => this.nodeEls.has(child.id));
        const preferred = preferSide && visible.find((child) => this.nodeEls.get(child.id).side === preferSide);
        if (preferred || visible.length) this.selectNode((preferred || visible[0]).id, true);
      };
      if (info.collapsed) {
        cur.collapsed = false;
        this.activeFoldLevel = null;
        if (this.foldedViewRootId === cur.id) this.foldedViewRootId = null;
        this.renderAll().then(pick);
      } else {
        pick();
      }
    };

    if (key === "ArrowLeft") {
      if (cur === root && this.layoutMode === "both") goChild("left");
      else if (isLeftSide) goChild();
      else goParent();
    } else if (key === "ArrowRight") {
      if (cur === root) goChild("right");
      else if (isLeftSide) goParent();
      else goChild();
    } else if (cur !== root && cur.parent) {
      const siblings = cur.parent.children.filter((sibling) => {
        const siblingInfo = this.nodeEls.get(sibling.id);
        return siblingInfo && siblingInfo.side === info.side;
      });
      const next = siblings[siblings.indexOf(cur) + (key === "ArrowUp" ? -1 : 1)];
      if (next) this.selectNode(next.id, true);
    }
  }

  /* ---- Draggable & Collapsible Floating Toolbar ---- */

  clampToolbarPos(bar, host, x, y) {
    const margin = 8;
    const maxX = Math.max(margin, host.clientWidth - bar.offsetWidth - margin);
    const maxY = Math.max(margin, host.clientHeight - bar.offsetHeight - margin);
    return {
      x: Math.min(Math.max(margin, x), maxX),
      y: Math.min(Math.max(margin, y), maxY),
    };
  }

  appendIcon(parent, name, cls = "") {
    const span = parent.createSpan({ cls: cls ? `cmm-icon ${cls}` : "cmm-icon" });
    span.setAttribute("aria-hidden", "true");
    this.updateIcon(span, name);
    return span;
  }

  updateIcon(span, name) {
    if (span.dataset.icon === name) return;
    setIcon(span, name);
    span.dataset.icon = name;
  }

  makeControl(parent, label, title, action, cls = "cmm-btn", { icon, caret } = {}) {
    const hasIcon = icon || caret;
    const button = parent.createEl("button", { cls, text: hasIcon ? "" : label });
    if (icon) this.appendIcon(button, icon);
    if (hasIcon && label) button.createSpan({ cls: "cmm-control-label", text: label });
    if (caret) this.appendIcon(button, "chevron-down", "cmm-control-caret");
    button.type = "button";
    if (title) {
      button.title = title;
      button.setAttribute("aria-label", title);
    }
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      action(event);
    });
    return button;
  }

  closeMenu(restoreFocus = false) {
    if (!this.openMenu) return false;
    const { menu, button } = this.openMenu;
    menu.removeClass("cmm-open");
    button.setAttribute("aria-expanded", "false");
    this.openMenu = null;
    if (restoreFocus) button.focus();
    return true;
  }

  makeMenu(parent, label, title, getItems, cls = "cmm-menu-group", icons) {
    const group = parent.createDiv({ cls });
    const menu = group.createDiv({ cls: "cmm-popover cmm-menu" });
    let items = [];
    const button = this.makeControl(group, label, title, () => {
      if (this.openMenu?.menu === menu) {
        this.closeMenu(true);
        return;
      }
      this.closeMenu();
      menu.empty();
      items = getItems().map(({ label: text, key, action, disabled }) => {
        const item = this.makeControl(menu, "", "", () => {
          this.closeMenu();
          this.contentEl.focus();
          action();
        }, "cmm-menu-item");
        item.disabled = Boolean(disabled);
        item.setAttribute("role", "menuitem");
        item.createSpan({ text });
        if (key) item.createEl("kbd", { text: key });
        return item;
      }).filter((item) => !item.disabled);
      this.openMenu = { menu, button };
      button.setAttribute("aria-expanded", "true");
      menu.addClass("cmm-open");
      const bounds = this.contentEl.getBoundingClientRect();
      menu.style.translate = "";
      menu.style.bottom = "";
      menu.style.top = "";
      let rect = menu.getBoundingClientRect();
      if (rect.bottom > bounds.bottom - 8 && button.getBoundingClientRect().top - bounds.top > rect.height + 8) {
        menu.style.top = "auto";
        menu.style.bottom = "calc(100% + 5px)";
        rect = menu.getBoundingClientRect();
      }
      const shift = Math.max(0, bounds.left + 8 - rect.left) - Math.max(0, rect.right - bounds.right + 8);
      if (shift) menu.style.translate = `${shift}px`;
      items[0]?.focus();
    }, "cmm-btn", icons);
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-haspopup", "menu");
    menu.setAttribute("role", "menu");
    menu.addEventListener("keydown", (e) => {
      const index = items.indexOf(e.target);
      if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key) && items.length) {
        e.preventDefault();
        e.stopPropagation();
        const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 :
          (index + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
        items[next]?.focus();
      }
    });
    return button;
  }

  focusSelectedBranch() {
    const node = this.nodeEls.get(this.selectedId)?.node;
    if (!node || node === this.root) {
      this.showToast("请选择要聚焦的分支");
      return;
    }
    if (node !== this.getDisplayRoot()) return this.zoomInToNode(node.id);
    this.focusRootNode();
    this.contentEl.focus();
  }

  async resetToolbarPosition() {
    this.plugin.settings.toolbarPos = null;
    await this.plugin.saveSettings();
    this.plugin.syncAllToolbars();
    this.showToast("已重置工具栏位置");
  }

  async toggleNotes() {
    if (this.finishEditing) await this.finishEditing();
    this.plugin.settings.showNotes = !this.plugin.settings.showNotes;
    await this.plugin.saveSettings();
    this.plugin.syncAllToolbars();
    await Promise.all(this.app.workspace.getLeavesOfType(VIEW_TYPE_CLEAN_MINDMAP).map(({ view }) =>
      view.editingId ? undefined : view.renderAll()
    ));
    this.contentEl.focus();
  }

  async toggleLayout() {
    this.layoutMode = this.layoutMode === "right" ? "both" : "right";
    this.plugin.settings.layoutMode = this.layoutMode;
    await this.plugin.saveSettings();
    await this.renderAll();
    this.centerView();
  }

  applyToolbarState() {
    const bar = this.toolbarEl;
    if (!bar) return;
    const searching = this.searchBarEl?.hasClass("cmm-open");
    const collapsed = Boolean(this.plugin.settings.toolbarCollapsed || searching);
    bar.toggleClass("cmm-collapsed", collapsed);
    bar.toggleClass("cmm-search-proxy", Boolean(searching));
    bar.toggleClass("cmm-has-focus", Boolean(this.focusRootId));
    const toggle = this.toolbarToggleEl;
    this.updateIcon(toggle.querySelector(".cmm-icon"), collapsed ? "sliders-horizontal" : "chevron-left");
    toggle.title = searching ? "关闭搜索（Esc）" : collapsed ? "展开工具栏" : "收起工具栏";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.toggleClass("cmm-indicator", collapsed && Boolean(this.focusRootId || searching));

    const hasNote = Boolean(this.nodeEls.get(this.selectedId)?.node.note);
    this.notesBtn.toggleClass("cmm-indicator", hasNote);
    this.notesBtn.setAttribute("aria-pressed", String(this.plugin.settings.showNotes));
    const level = this.activeFoldLevel;
    const label = level === 0 ? "层级 · 折叠" : level > 0 ? `层级 ${level}` : "层级";
    this.levelBtn.querySelector(".cmm-control-label").textContent = label;
    this.levelBtn.setAttribute("aria-label", label);

    this.positionToolbar();
  }

  positionToolbar() {
    const bar = this.toolbarEl;
    if (!bar || bar.hasClass("cmm-dragging")) return;
    const host = this.contentEl;
    const pos = this.plugin.settings.toolbarPos;
    if (!bar.hasClass("cmm-search-proxy") && Number.isFinite(pos?.x) && Number.isFinite(pos?.y)) {
      bar.addClass("cmm-positioned");
      const c = this.clampToolbarPos(bar, host, pos.x, pos.y);
      const hostRect = host.getBoundingClientRect();
      const navRect = this.navigationEl.getBoundingClientRect();
      bar.style.left = `${c.x - (navRect.left - hostRect.left)}px`;
      bar.style.top = `${c.y - (navRect.top - hostRect.top)}px`;
      const previewWidth = host.clientWidth < 640 ? 145 : 420;
      bar.toggleClass("cmm-preview-left", c.x + previewWidth > host.clientWidth - 8 && c.x > host.clientWidth / 2);
      bar.toggleClass("cmm-preview-up", c.y + 74 > host.clientHeight);
      bar.style.setProperty("--cmm-preview-shift", `${Math.min(0, host.clientWidth - c.x - previewWidth - 8)}px`);
    } else {
      bar.removeClass("cmm-positioned", "cmm-preview-left", "cmm-preview-up");
      bar.style.removeProperty("--cmm-preview-shift");
      bar.style.left = "";
      bar.style.top = "";
    }
  }

  buildToolbar() {
    if (this.toolbarEl) this.toolbarEl.remove();
    if (!this.plugin.settings.showToolbar) return;
    const host = this.contentEl;
    const bar = this.topRowEl.createDiv({ cls: "cmm-toolbar cmm-popover" });
    this.toolbarEl = bar;
    let suppressToggleClick = false;

    const startDrag = (e, fromToggle) => {
      if (e.button !== 0 || bar.hasClass("cmm-search-proxy")) return;
      this.toolbarDragCleanup?.();
      this.closeMenu();
      if (fromToggle) suppressToggleClick = false;
      else e.preventDefault();
      const hostRect = host.getBoundingClientRect();
      const navRect = this.navigationEl.getBoundingClientRect();
      const rect = bar.getBoundingClientRect();
      const start = { x: rect.left - hostRect.left, y: rect.top - hostRect.top };
      const dx = navRect.left - hostRect.left;
      const dy = navRect.top - hostRect.top;
      let latest = null;

      const onMove = (event) => {
        if (event.pointerId !== e.pointerId) return;
        const x = event.clientX - e.clientX;
        const y = event.clientY - e.clientY;
        if (!latest && Math.hypot(x, y) <= 4) return;
        bar.addClass("cmm-positioned", "cmm-dragging");
        latest = this.clampToolbarPos(bar, host, start.x + x, start.y + y);
        bar.style.left = `${latest.x - dx}px`;
        bar.style.top = `${latest.y - dy}px`;
      };
      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        bar.removeClass("cmm-dragging");
        this.toolbarDragCleanup = null;
      };
      const onUp = async (event) => {
        if (event.pointerId !== e.pointerId) return;
        cleanup();
        if (!latest) return;
        suppressToggleClick = fromToggle;
        this.plugin.settings.toolbarPos = latest;
        this.plugin.syncAllToolbars();
        await this.plugin.saveSettings();
      };
      const onCancel = (event) => {
        if (event.pointerId !== e.pointerId) return;
        cleanup();
        this.positionToolbar();
      };
      this.toolbarDragCleanup = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
    };

    const handle = bar.createSpan({ cls: "cmm-drag-handle" });
    this.appendIcon(handle, "grip-vertical");
    handle.title = "拖动工具栏";
    handle.addEventListener("pointerdown", (e) => startDrag(e, false));
    handle.addEventListener("dblclick", () => this.resetToolbarPosition());

    const actions = bar.createDiv({ cls: "cmm-toolbar-actions" });
    const focusItems = () => [
      { label: "聚焦此分支", key: "⌘.", action: () => this.focusSelectedBranch(), disabled: !this.selectedId || this.selectedId === this.root?.id },
      { label: "聚焦同级", action: () => this.focusSiblingBranch() },
      { label: "退出聚焦", key: "Esc", action: () => this.exitFocusMode(), disabled: !this.focusRootId },
    ];
    const levelItems = () => [
      ...[1, 2, 3].map((level) => ({ label: `展开到 ${level} 级`, action: () => this.applyLevelFold(level) })),
      { label: "全部展开", action: () => this.expandAll() },
      { label: "全部折叠", action: () => this.applyLevelFold(0) },
    ];
    const viewItems = () => [
      { label: "适配全图", action: () => this.centerView() },
      { label: this.layoutMode === "right" ? "双向布局" : "向右布局", action: () => this.toggleLayout() },
      { label: "查看源码", action: () => this.switchToMarkdown() },
      { label: "键盘快捷键…", key: "?", action: () => this.openShortcuts() },
    ];
    const exportItems = () => [
      { label: "导出 PNG", action: () => this.exportImage("png") },
      { label: "导出 PDF", action: () => this.exportImage("pdf") },
    ];

    const focusGroup = actions.createDiv({ cls: "cmm-focus-split" });
    this.makeControl(focusGroup, "聚焦", "聚焦此分支（⌘.）", () => this.focusSelectedBranch(),
      "cmm-btn cmm-focus-btn", { icon: "crosshair" });
    this.makeMenu(focusGroup, "", "聚焦选项", focusItems, "cmm-menu-group cmm-wide-only", { icon: "chevron-down" });
    this.makeControl(actions, "", "搜索（⌘F）", () => this.openSearchBar(),
      "cmm-btn cmm-icon-btn", { icon: "search" });
    this.notesBtn = this.makeControl(actions, "", "备注（Alt+Enter）", () => this.toggleNotes(),
      "cmm-btn cmm-icon-btn cmm-notes-toggle cmm-wide-only", { icon: "sticky-note" });

    actions.createDiv({ cls: "cmm-sep cmm-wide-only" });
    this.levelBtn = this.makeMenu(actions, "层级", "层级", levelItems, "cmm-menu-group cmm-wide-only",
      { icon: "layers", caret: true });
    this.makeMenu(actions, "视图", "视图", viewItems, "cmm-menu-group cmm-wide-only",
      { icon: "eye", caret: true });
    actions.createDiv({ cls: "cmm-sep cmm-wide-only" });
    this.makeMenu(actions, "导出", "导出", exportItems, "cmm-menu-group cmm-wide-only",
      { icon: "download", caret: true });
    this.makeMenu(actions, "", "更多", () => [
      ...focusItems().slice(1),
      { label: this.plugin.settings.showNotes ? "隐藏备注" : "显示备注", key: "Alt+Enter", action: () => this.toggleNotes() },
      ...levelItems(), ...viewItems(), ...exportItems(),
    ], "cmm-menu-group cmm-narrow-only", { icon: "ellipsis" });

    this.toolbarToggleEl = this.makeControl(bar, "", "收起工具栏", async () => {
      if (suppressToggleClick) {
        suppressToggleClick = false;
        return;
      }
      if (bar.hasClass("cmm-search-proxy")) return this.closeSearchBar();
      this.closeMenu();
      this.plugin.settings.toolbarCollapsed = !this.plugin.settings.toolbarCollapsed;
      this.plugin.syncAllToolbars();
      await this.plugin.saveSettings();
    }, "cmm-btn cmm-toggle-btn", { icon: "chevron-left" });
    this.toolbarToggleEl.addEventListener("pointerdown", (e) => {
      if (bar.hasClass("cmm-collapsed")) startDrag(e, true);
    });

    this.applyToolbarState();
  }

  showToast(text, undoSnapshot = null) {
    this.dismissToast();
    const toast = this.contentEl.createDiv({ cls: "cmm-toast" });
    this.toastEl = toast;
    toast.createSpan({ text }).setAttribute("role", "status");
    if (undoSnapshot) {
      this.makeControl(toast, "撤销", "撤销（⌘Z）", () => {
        if (this.undoStack.at(-1) === undoSnapshot) this.undo();
      }, "cmm-toast-undo");
    }
    this.toastUndoSnapshot = undoSnapshot;
    this.toastTimer = window.setTimeout(() => this.dismissToast(), 2500);
  }

  dismissToast() {
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = null;
    this.toastEl?.remove();
    this.toastEl = null;
    this.toastUndoSnapshot = null;
  }

  openShortcuts() {
    this.closeMenu();
    if (this.shortcutsEl?.open) return;
    const ownerDoc = this.contentEl.ownerDocument || document;
    const previous = ownerDoc.activeElement;
    const dialog = this.contentEl.createEl("dialog", { cls: "cmm-popover cmm-shortcuts" });
    this.shortcutsEl = dialog;
    dialog.setAttribute("aria-label", "键盘快捷键");
    const heading = dialog.createDiv({ cls: "cmm-shortcuts-heading" });
    heading.createEl("h2", { text: "键盘快捷键" });
    this.makeControl(heading, "", "关闭（Esc）", () => dialog.close(), "cmm-btn cmm-icon-btn", { icon: "x" });
    const list = dialog.createEl("dl", { cls: "cmm-shortcuts-list" });
    const shortcuts = [
      ["新建子节点", "Tab"], ["新建同级", "Enter"], ["编辑节点", "F2 / 空格"],
      ["编辑备注", "Alt+Enter / Shift+Enter"], ["切换任务状态", "⌘Enter"],
      ["选择节点", "↑ ↓ ← →"], ["同级移动", "Alt+↑ / ↓"], ["升降级", "Alt+← / →"],
      ["折叠或展开分支", "."], ["删除节点", "Delete"], ["撤销 / 重做", "⌘Z / ⇧⌘Z"],
      ["聚焦此分支", "⌘."], ["退出聚焦 / 关闭搜索", "Esc"], ["搜索", "⌘F"],
      ["上一个 / 下一个匹配", "Shift+Enter / Enter"], ["回到根节点并居中", "⌘0"],
      ["键盘快捷键", "?"],
    ];
    for (const [label, keys] of shortcuts) {
      list.createEl("dt", { text: label });
      list.createEl("dd").createEl("kbd", { text: keys });
    }
    dialog.createEl("p", { cls: "cmm-shortcuts-hint", text: "Windows 和 Linux 使用 Ctrl 代替 ⌘" });
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => {
      this.shortcutsEl = null;
      dialog.remove();
      if (previous?.isConnected) previous.focus();
    });
    dialog.showModal();
  }

  /* ---- High-Res PNG / PDF Export ---- */

  async exportImage(format) {
    if (!this.root || !this.nodeEls.size) {
      this.showToast("导图为空，无法导出");
      return;
    }
    if (this.finishEditing) await this.finishEditing();
    if (this._writing) return;
    this.showToast(`正在导出 ${format.toUpperCase()}…`);
    try {
      const b = this.getContentBounds();
      const pad = 56;
      const vx = Math.floor(b.minX - pad);
      const vy = Math.floor(b.minY - pad);
      const vw = Math.ceil(b.width + pad * 2);
      const vh = Math.ceil(b.height + pad * 2);

      const isDark = this.isDarkTheme();
      const viewStyle = window.getComputedStyle(this.contentEl);
      const computedBg = viewStyle.backgroundColor;
      const bgColor =
        computedBg && computedBg !== "rgba(0, 0, 0, 0)" && computedBg !== "transparent"
          ? computedBg
          : isDark
          ? "#1e1e1e"
          : "#fcfbfa";

      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      svg.setAttribute("xmlns:xhtml", "http://www.w3.org/1999/xhtml");
      svg.setAttribute("viewBox", `${vx} ${vy} ${vw} ${vh}`);
      svg.setAttribute("width", String(vw));
      svg.setAttribute("height", String(vh));

      // Inline global MathJax SVG glyph cache so math formulas render in standalone SVG
      const mjxCache = document.getElementById("MJX-SVG-global-cache");
      if (mjxCache) {
        const defs = mjxCache.querySelector("defs");
        if (defs) svg.appendChild(defs.cloneNode(true));
      }

      const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      bg.setAttribute("x", String(vx));
      bg.setAttribute("y", String(vy));
      bg.setAttribute("width", String(vw));
      bg.setAttribute("height", String(vh));
      bg.setAttribute("fill", bgColor);
      svg.appendChild(bg);

      // Export the same stroke colors and widths as the current theme.
      this.renderEdges();
      const edgesClone = this.edgesSvg.cloneNode(true);
      const gEdges = document.createElementNS("http://www.w3.org/2000/svg", "g");
      while (edgesClone.firstChild) gEdges.appendChild(edgesClone.firstChild);
      svg.appendChild(gEdges);

      // Clone every visible node into foreignObject with fully inlined computed styles
      const sidePad = 40;
      for (const info of this.nodeEls.values()) {
        const fo = document.createElementNS("http://www.w3.org/2000/svg", "foreignObject");
        fo.setAttribute("x", String(info.x - sidePad));
        fo.setAttribute("y", String(info.y));
        fo.setAttribute("width", String(info.w + sidePad * 2 + 12));
        fo.setAttribute("height", String(info.h + 20));
        fo.setAttribute("overflow", "visible");

        const wrapper = document.createElement("div");
        wrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
        wrapper.style.position = "relative";
        wrapper.style.paddingLeft = `${sidePad}px`;
        wrapper.style.width = `${info.w + sidePad}px`;
        wrapper.style.height = `${info.h}px`;
        wrapper.style.boxSizing = "border-box";

        const nodeClone = info.el.cloneNode(true);
        nodeClone.classList.remove("cmm-selected", "cmm-search-match", "cmm-search-current",
          "cmm-drop-before", "cmm-drop-inside", "cmm-drop-after", "cmm-dragging-source", "cmm-search-dimmed");
        // Inline styles BEFORE removing .cmm-collapse-dot so DOM index mapping stays 1:1
        await inlineCloneSubtree(info.el, nodeClone);
        nodeClone.querySelectorAll(".cmm-collapse-dot").forEach((d) => d.remove());
        nodeClone.style.position = "relative";
        nodeClone.style.left = "0px";
        nodeClone.style.top = "0px";
        nodeClone.style.width = `${info.w}px`;
        nodeClone.style.outline = "none";
        nodeClone.style.opacity = info.dimmed ? "0.25" : "1";
        nodeClone.style.boxShadow = info.level === 0 ? viewStyle.getPropertyValue("--cmm-root-shadow") :
          info.level === 1 ? viewStyle.getPropertyValue("--cmm-card-shadow") : "none";

        wrapper.appendChild(nodeClone);
        fo.appendChild(wrapper);
        svg.appendChild(fo);
      }

      const svgStr = new XMLSerializer().serializeToString(svg);
      const svgDataUrl = await svgStringToDataUrl(svgStr);
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("SVG 渲染失败"));
        image.src = svgDataUrl;
      });

      const preferred = this.plugin.settings.exportScale || 2;
      const maxDim = 16000;
      const maxArea = 100 * 1000 * 1000;
      const scale = Math.max(
        0.1,
        Math.min(preferred, maxDim / Math.max(vw, vh), Math.sqrt(maxArea / (vw * vh)))
      );

      const canvas = document.createElement("canvas");
      canvas.width = Math.round(vw * scale);
      canvas.height = Math.round(vh * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("画布创建失败");
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, vw, vh);

      const baseName = this.file ? this.file.basename : "mindmap";
      const folder =
        this.file?.parent?.path && this.file.parent.path !== "/"
          ? `${this.file.parent.path}/`
          : "";
      const outPath = `${folder}${baseName}.${format}`;

      let buffer;
      if (format === "png") {
        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob((bl) => (bl ? resolve(bl) : reject(new Error("PNG 编码失败"))), "image/png");
        });
        buffer = await blob.arrayBuffer();
      } else {
        const jpegDataUrl = canvas.toDataURL("image/jpeg", 0.93);
        if (!jpegDataUrl || !jpegDataUrl.startsWith("data:image/jpeg;base64,")) {
          throw new Error("画布过大，JPEG 编码失败，请尝试调低导出倍率或折叠部分分支");
        }
        const base64 = jpegDataUrl.slice("data:image/jpeg;base64,".length);
        if (!base64.length) throw new Error("JPEG 数据为空");
        const bin = atob(base64);
        const jpegBytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) jpegBytes[i] = bin.charCodeAt(i);
        buffer = buildSinglePagePdfFromJpeg(jpegBytes, canvas.width, canvas.height).buffer;
      }

      await this.app.vault.adapter.writeBinary(outPath, buffer);
      this.showToast(`已导出 · ${outPath}`);
    } catch (err) {
      console.error("[Clean Mindmap] Export failed:", err);
      this.showToast(`导出失败 · ${err?.message || err}`);
    }
  }
}

/* =========================================================================
 * 5. Settings Tab
 * ========================================================================= */

class CleanMindmapSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    const { settings } = this.plugin;
    containerEl.empty();
    const update = (key, value) => {
      settings[key] = value;
      return this.plugin.saveSettings();
    };
    const setting = (name, desc) => new Setting(containerEl).setName(name).setDesc(desc);
    const section = (name) => containerEl.createEl("h2", { text: name });
    const toggle = (name, desc, key) => setting(name, desc).addToggle((control) =>
      control.setValue(settings[key]).onChange((value) => update(key, value))
    );
    const select = (name, desc, key, options, convert = String) =>
      setting(name, desc).addDropdown((control) => {
        for (const [value, label] of options) control.addOption(String(value), label);
        control.setValue(String(settings[key])).onChange((value) => update(key, convert(value)));
      });

    section("打开方式");
    toggle("带标记的笔记默认以导图打开", "识别笔记属性中的 mindmap、clean-mindmap 或 mindmap-plugin 标记", "autoOpenFrontmatter");

    section("显示");
    select("默认布局", "应用到新打开的导图", "layoutMode", [["right", "向右布局"], ["both", "双向布局"]]);
    select("初始缩放", "打开导图时使用的缩放比例", "defaultZoom",
      [60, 70, 80, 90, 100].map((percent) => [percent / 100, `${percent}%`]), Number);
    toggle("大导图自动折叠", "打开超过节点数阈值的导图时折叠深层分支", "autoFoldOnOpen");
    select("折叠后展开到", "自动折叠时保留可见的层级", "autoFoldLevel",
      [1, 2, 3].map((level) => [level, `第 ${level} 级`]), Number);
    setting("超过多少个节点时折叠", "输入自动折叠的节点数阈值")
      .addText((control) => control.setValue(String(settings.autoFoldMinNodes)).onChange((value) => {
        if (/^\d+$/.test(value.trim()) && Number.isSafeInteger(Number(value))) {
          return update("autoFoldMinNodes", Number(value));
        }
      }));
    setting("重置工具栏位置", "将工具栏移回顶部中央")
      .addButton((button) => button.setButtonText("重置位置").onClick(async () => {
        const view = this.plugin.getActiveMindmapView();
        if (view) {
          await view.resetToolbarPosition();
        } else {
          await update("toolbarPos", null);
          this.plugin.syncAllToolbars();
          new Notice("已重置工具栏位置");
        }
      }));

    section("导出");
    select("导出清晰度", "倍率越高，导出的 PNG 或 PDF 越清晰，文件也越大", "exportScale",
      [[1, "标准 1×"], [2, "高清 2×"], [3, "超清 3×"]], Number);
  }
}

/* =========================================================================
 * 6. Main Plugin Entry
 * ========================================================================= */

class CleanMindmapPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.bypassLeafPaths = new WeakMap();

    this.registerView(VIEW_TYPE_CLEAN_MINDMAP, (leaf) => new CleanMindmapView(leaf, this));
    this.addSettingTab(new CleanMindmapSettingTab(this.app, this));

    this.addCommand({
      id: "toggle-clean-mindmap-view",
      name: "切换 Clean Mindmap / Markdown 源码视图",
      callback: () => this.toggleActiveLeafView(),
    });

    this.addCommand({
      id: "focus-sibling-branch",
      name: "折叠其他同级分支（专注当前分支）",
      checkCallback: (checking) => {
        const view = this.getActiveMindmapView();
        if (!view) return false;
        if (!checking) view.focusSiblingBranch();
        return true;
      },
    });

    this.addCommand({
      id: "focus-subtree",
      name: "聚焦当前选中子树（Zoom In）",
      checkCallback: (checking) => {
        const view = this.getActiveMindmapView();
        if (!view || !view.selectedId) return false;
        if (!checking) view.zoomInToNode(view.selectedId);
        return true;
      },
    });

    this.addCommand({
      id: "search-mindmap",
      name: "在当前思维导图中搜索节点",
      checkCallback: (checking) => {
        const view = this.getActiveMindmapView();
        if (!view) return false;
        if (!checking) view.openSearchBar();
        return true;
      },
    });

    this.addCommand({
      id: "export-png",
      name: "导出思维导图为 PNG",
      checkCallback: (checking) => {
        const view = this.getActiveMindmapView();
        if (!view) return false;
        if (!checking) view.exportImage("png");
        return true;
      },
    });

    this.addCommand({
      id: "export-pdf",
      name: "导出思维导图为 PDF",
      checkCallback: (checking) => {
        const view = this.getActiveMindmapView();
        if (!view) return false;
        if (!checking) view.exportImage("pdf");
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        this.maybeAutoOpenMindmap(leaf);
        this.ensureMarkdownReturnButton(leaf);
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-open", () => {
        const leaf = this.app.workspace.activeLeaf;
        this.maybeAutoOpenMindmap(leaf);
        this.ensureMarkdownReturnButton(leaf);
      })
    );

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.syncAllToolbars();
        this.refreshAllMarkdownReturnButtons();
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFile && file.extension === "md") {
          menu.addItem((item) => {
            item
              .setTitle("以 Clean Mindmap 思维导图打开")
              .setIcon("git-fork")
              .onClick(async () => {
                const leaf = this.app.workspace.activeLeaf || this.app.workspace.getLeaf(false);
                if (!leaf) return;
                this.bypassLeafPaths.delete(leaf);
                await leaf.setViewState({
                  type: VIEW_TYPE_CLEAN_MINDMAP,
                  state: { file: file.path },
                });
              });
          });
        }
      })
    );
  }

  onunload() {
    document.querySelectorAll(".cmm-return-btn").forEach((el) => el.remove());
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_CLEAN_MINDMAP);
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    const exportScale = Number(this.settings.exportScale);
    this.settings.exportScale = [1, 2, 3].includes(exportScale) ? exportScale : DEFAULT_SETTINGS.exportScale;
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  getActiveMindmapView() {
    const leaf = this.app.workspace.activeLeaf;
    if (leaf?.view?.getViewType?.() === VIEW_TYPE_CLEAN_MINDMAP) return leaf.view;
    return null;
  }

  syncAllToolbars() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CLEAN_MINDMAP)) {
      if (leaf.view && typeof leaf.view.applyToolbarState === "function") {
        leaf.view.applyToolbarState();
      }
    }
  }

  refreshAllMarkdownReturnButtons() {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      this.ensureMarkdownReturnButton(leaf);
    }
  }

  ensureMarkdownReturnButton(leaf) {
    if (!leaf || !leaf.view || leaf.view.getViewType?.() !== "markdown") return;
    const host = leaf.view.containerEl;
    if (!host) return;
    const file = leaf.view.file;
    const existing = host.querySelector(".cmm-return-btn");
    if (!file || (!hasFrontmatterTrigger(this.app, file) && this.bypassLeafPaths.get(leaf) !== file.path)) {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cmm-return-btn";
    btn.textContent = "返回导图";
    btn.title = "返回导图";
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const currentFile = leaf.view?.file;
      if (!currentFile) return;
      this.bypassLeafPaths.delete(leaf);
      await leaf.setViewState({
        type: VIEW_TYPE_CLEAN_MINDMAP,
        state: { file: currentFile.path },
      });
    });
    host.appendChild(btn);
  }

  async maybeAutoOpenMindmap(leaf) {
    if (!this.settings.autoOpenFrontmatter || !leaf || !leaf.view) return;
    if (leaf.view.getViewType?.() !== "markdown") return;
    const file = leaf.view.file;
    if (!file) return;
    if (this.bypassLeafPaths.get(leaf) === file.path) return;
    if (!hasFrontmatterTrigger(this.app, file)) return;

    await leaf.setViewState({
      type: VIEW_TYPE_CLEAN_MINDMAP,
      state: { file: file.path },
    });
  }

  async toggleActiveLeafView() {
    const leaf = this.app.workspace.activeLeaf;
    if (!leaf || !leaf.view) return;
    const type = leaf.view.getViewType?.();
    if (type === VIEW_TYPE_CLEAN_MINDMAP) {
      await leaf.view.switchToMarkdown();
    } else if (type === "markdown" && leaf.view.file) {
      this.bypassLeafPaths.delete(leaf);
      await leaf.setViewState({
        type: VIEW_TYPE_CLEAN_MINDMAP,
        state: { file: leaf.view.file.path },
      });
    } else {
      new Notice("请在 Markdown 笔记或导图视图中使用此命令");
    }
  }
}

module.exports = CleanMindmapPlugin;
module.exports._internals = {
  parseMarkdownToTree,
  serializeTreeToMarkdown,
  snapshotTree,
  restoreTree,
  countAllNodes,
  isDescendant,
  getAncestorPath,
  findMatchingNodes,
  buildFilterVisibleSet,
  markdownTreeSignature,
  planKeyboardMove,
  planNodeDrop,
  getDropZone,
  CleanMindmapView,
  DEFAULT_SETTINGS,
};
