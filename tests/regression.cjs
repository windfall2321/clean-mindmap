const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

class Element {
  constructor() {
    this.children = [];
    this.classes = new Set();
    this.listeners = new Map();
    this.attributes = new Map();
    this.dataset = {};
    this.style = {
      setProperty(name, value) { this[name] = value; },
      removeProperty(name) { delete this[name]; },
    };
    this.clientWidth = 800;
    this.clientHeight = 600;
    this.offsetWidth = 28;
    this.offsetHeight = 28;
    this.value = "";
    this.isConnected = true;
  }
  createEl(tag, options = {}) {
    const el = new Element();
    el.tag = tag;
    el.classes = new Set((options.cls || "").split(" ").filter(Boolean));
    el.textContent = options.text || "";
    this.children.push(el);
    el.parentElement = this;
    return el;
  }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  addClass(...classes) { classes.forEach((cls) => this.classes.add(cls)); }
  removeClass(...classes) { classes.forEach((cls) => this.classes.delete(cls)); }
  hasClass(cls) { return this.classes.has(cls); }
  toggleClass(cls, on) { on ? this.addClass(cls) : this.removeClass(cls); }
  setAttribute(key, val) { this.attributes.set(key, val); }
  addEventListener(name, fn) { this.listeners.set(name, fn); }
  removeEventListener(name) { this.listeners.delete(name); }
  empty() { this.children.splice(0).forEach((el) => el.remove()); }
  focus() {}
  select() {}
  remove() {
    this.isConnected = false;
    const index = this.parentElement?.children.indexOf(this);
    if (index >= 0) this.parentElement.children.splice(index, 1);
    this.empty();
  }
  querySelector(selector) {
    for (const child of this.children) {
      if (child.hasClass(selector.slice(1))) return child;
      const match = child.querySelector(selector);
      if (match) return match;
    }
    return null;
  }
  showModal() { this.open = true; }
  close() {
    this.open = false;
    this.listeners.get("close")?.();
  }
  closest(selector) {
    return selector === ".cmm-node" && this.hasClass("cmm-node") ? this : null;
  }
  getBoundingClientRect() { return { top: 0, left: 0, right: 800, bottom: 600, height: 100 }; }
}

class ItemView {
  constructor(leaf) {
    this.leaf = leaf;
    this.contentEl = new Element();
  }
  addChild() {}
  removeChild() {}
}
const rendered = [];
const window = new Element();
Object.assign(window, { setTimeout: (fn, delay) => {
  const timer = setTimeout(fn, delay);
  if (delay >= 2500) timer.unref();
  return timer;
}, clearTimeout, requestAnimationFrame: () => {} });
let hit = null;
const document = { body: new Element(), elementFromPoint: () => hit };
const obsidian = {
  Plugin: class {},
  ItemView,
  PluginSettingTab: class {},
  Component: class {},
  Notice: class {},
  setIcon: () => {},
  MarkdownRenderer: {
    render(app, text, element) {
      rendered.push({ text, element });
      return Promise.resolve();
    },
  },
};
const code = fs.readFileSync(path.resolve(__dirname, "../main.js"), "utf8");
const context = { require: (id) => {
  assert.equal(id, "obsidian");
  return obsidian;
}, module: { exports: {} }, window, document, console };
vm.runInNewContext(code, context);
const {
  CleanMindmapView, DEFAULT_SETTINGS, parseMarkdownToTree: parse,
  serializeTreeToMarkdown: serialize, markdownTreeSignature: signature, getAncestorPath,
  findMatchingNodes, buildFilterVisibleSet, planKeyboardMove, planNodeDrop, getDropZone,
} = context.module.exports._internals;

const fixture = "# Root\n\n## Branch A\n- needle one\n    - Nested\n- Peer\n\n## Branch B\n- needle two\n";
const ids = (nodes) => Array.from(nodes, (node) => node.id);
const titles = (node) => Array.from(node.children, (child) => child.text);

async function makeView(markdown = fixture) {
  const settings = { ...DEFAULT_SETTINGS };
  const settingsWrites = [];
  const view = new CleanMindmapView({ updateHeader() {} }, {
    settings,
    async saveSettings() { settingsWrites.push({ ...settings }); },
    syncAllToolbars() { view.applyToolbarState(); },
  });
  const parsed = parse(markdown);
  view.root = parsed.root;
  view.frontmatter = parsed.frontmatter;
  view.selectedId = view.root.id;
  view.file = { path: "test.md", basename: "test" };
  view.nodesLayerEl = new Element();
  view.navigationEl = new Element();
  view.topRowEl = view.navigationEl.createDiv();
  view.buildBreadcrumb();
  view.buildSearchBar();
  view.buildToolbar();
  view.buildZoomBar();
  view.bindKeyboardEvents();
  view.relayout = () => {};
  view.focusNodeInView = (id) => { view.lastJump = id; };
  view.focusRootNode = () => {};
  const writes = [];
  let diskContent = markdown;
  view.app = { workspace: { getLeavesOfType: () => [{ view }] }, vault: {
    read: async () => diskContent,
    process: async (_file, update) => {
      const value = update(diskContent);
      writes.push(value);
      diskContent = value;
    },
  } };
  view._lastSavedContent = markdown;
  await view.renderAll();
  return { view, writes, settingsWrites, writeExternally(value) { diskContent = value; } };
}

function assertTreeRoundTrip(root, frontmatter = "") {
  const output = serialize(frontmatter, root);
  const restored = parse(output);
  assert.equal(signature(restored.root), signature(root));
  assert.equal(serialize(restored.frontmatter, restored.root), output);
  return output;
}

const regressionNotePath = process.argv[2];

test("Markdown remains byte-identical through repeated parsing and serialization", () => {
  const before = regressionNotePath ? fs.readFileSync(regressionNotePath) : Buffer.from(fixture);
  const first = parse(before.toString("utf8"));
  const roundTrip = assertTreeRoundTrip(first.root, first.frontmatter);
  assert.deepEqual(Buffer.from(roundTrip), before);

  const sample = parse(fixture);
  sample.root.children[0].task = "x";
  const output = assertTreeRoundTrip(sample.root, sample.frontmatter);
  assert.equal(output.replace("- [x] ## ", "## "), fixture);
  if (regressionNotePath) assert.deepEqual(fs.readFileSync(regressionNotePath), before);
});

test("ancestor paths, case-insensitive scope, and filtered paths", () => {
  const { root } = parse(fixture);
  const [a, b] = root.children;
  const [first, peer] = a.children;
  const nested = first.children[0];
  assert.deepEqual(ids(getAncestorPath(root, nested.id)), [root.id, a.id, first.id, nested.id]);
  assert.deepEqual(ids(getAncestorPath(a, b.id)), []);
  assert.deepEqual(Array.from(findMatchingNodes(a, " NEEDLE ")), [first.id]);
  const matches = findMatchingNodes(root, "needle");
  assert.deepEqual(Array.from(matches), [first.id, b.children[0].id]);
  const visible = buildFilterVisibleSet(root, new Set(matches));
  assert.equal(visible.has(a.id), true);
  assert.equal(visible.has(peer.id), false);
  assert.equal(visible.has(nested.id), false);
  assert.deepEqual(Array.from(buildFilterVisibleSet(a, new Set())), [a.id]);
});

test("search reveals folded matches temporarily, wraps, scopes, and clears pending input", async () => {
  const { view } = await makeView();
  const [a, b] = view.root.children;
  a.collapsed = true;
  b.collapsed = true;
  await view.runSearch("needle");
  assert.equal(view.nodeEls.has(a.children[0].id), true);
  assert.equal(a.collapsed, true);
  view.stepSearchMatch(-1);
  assert.equal(view.selectedId, b.children[0].id);
  view.stepSearchMatch(1);
  assert.equal(view.selectedId, a.children[0].id);
  view.searchFilterMode = true;
  await view.renderAll();
  assert.equal(view.nodeEls.get(a.children[1].id).el.hasClass("cmm-search-dimmed"), true);
  assert.equal(view.nodeEls.get(a.id).el.hasClass("cmm-search-dimmed"), false);
  assert.equal(view.nodeEls.get(a.children[0].id).el.hasClass("cmm-search-dimmed"), false);
  assert.equal(view.searchCountEl.textContent, "1 / 2");
  await view.zoomInToNode(b.id);
  assert.deepEqual(Array.from(view.searchMatches), [b.children[0].id]);
  assert.equal(view.nodeEls.has(a.id), false);
  await view.exitFocusMode();
  assert.equal(view.searchMatches.length, 2);
  view.searchInputEl.value = "stale";
  view.searchInputEl.listeners.get("input")();
  await view.closeSearchBar();
  assert.equal(view._searchTimer, null);
  await new Promise((resolve) => setTimeout(resolve, 135));
  assert.equal(view.searchQuery, "");
  assert.equal(view.searchMatches.length, 0);
  assert.equal(view.nodeEls.has(a.children[0].id), false);
});

test("focused root blocks outward navigation and deletion, edits save the whole tree", async () => {
  const { view, writes } = await makeView();
  const [a, b] = view.root.children;
  const [first] = a.children;
  await view.zoomInToNode(first.id);
  view.navigateByArrow("ArrowLeft");
  assert.equal(view.selectedId, first.id);
  await view.deleteSelectedNode();
  assert.equal(writes.length, 0);
  await view.zoomOutOneLevel();
  assert.equal(view.getDisplayRoot(), a);
  await view.addSiblingNode();
  assert.equal(a.children.length, 3);
  assert.equal(view.root.children.length, 2);
  assert.ok(writes[0].includes(b.text));
  await view.undo();
  assert.equal(view.getDisplayRoot().id, a.id);
  assert.equal(view.getDisplayRoot().children.length, 2);
  assert.equal(writes.at(-1), fixture);
  await view.redo();
  assert.equal(view.getDisplayRoot().children.length, 3);
});

test("tasks and notes round-trip with heading tasks, callouts, code, and native highlight", async () => {
  const markdown = "# Root\n> root note\n\n## Branch\n- [ ] ==Todo==\n   > first\n   > second\n    - [x] Done\n- > [!tip] Callout\n   > body remains Markdown\n\n   > separate note\n- Code\n   ~~~md\n   > example\n   - [x] inside code\n   ~~~\n- [X] Legacy\n";
  const { view, writes } = await makeView(markdown);
  const [branch] = view.root.children;
  const [todo, callout, code, legacy] = branch.children;
  assert.equal(view.root.note, "root note");
  assert.equal(todo.text, "==Todo==");
  assert.equal(todo.task, " ");
  assert.equal(todo.note, "first\nsecond");
  assert.equal(todo.children[0].task, "x");
  assert.equal(legacy.task, "X");
  assert.equal(callout.text, "> [!tip] Callout\n> body remains Markdown");
  assert.equal(callout.note, "separate note");
  assert.match(code.text, /> example\n- \[x\] inside code/);
  assertTreeRoundTrip(view.root);
  const taskEl = view.nodeEls.get(todo.id).el;
  const checkbox = taskEl.children[0].children[0];
  assert.equal(checkbox.attributes.get("aria-checked"), "mixed");
  assert.equal(checkbox.querySelector(".cmm-icon").dataset.icon, "minus");
  await view.toggleTask(todo.id);
  assert.match(writes.at(-1), /- \[x\] ==Todo==/);
  await view.toggleTask(todo.id);
  assert.match(writes.at(-1), /- ==Todo==/);
  await view.toggleTask(todo.id);
  assert.match(writes.at(-1), /- \[ \] ==Todo==/);
  await view.toggleTask(branch.id);
  assert.match(assertTreeRoundTrip(view.root), /- \[ \] ## Branch/);
  await view.toggleTask(view.root.id);
  assert.match(assertTreeRoundTrip(view.root), /- \[ \] # Root/);
  await view.undo();
  assert.equal(view.root.task, null);
  await view.redo();
  assert.equal(view.root.task, " ");
});

test("Shift+Enter opens the note editor, commits Markdown, and respects visibility", async () => {
  const { view, writes } = await makeView();
  const node = view.root.children[0].children[0];
  view.selectNode(node.id);
  let prevented = false;
  view.contentEl.listeners.get("keydown")({
    key: "Enter", shiftKey: true, preventDefault: () => { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.equal(view.editingNote, true);
  const noteEl = view.nodeEls.get(node.id).el.children.find((el) => el.hasClass("cmm-node-note"));
  noteEl.children[0].value = "a **note**\nsecond line";
  await view.finishEditing();
  assert.equal(node.note, "a **note**\nsecond line");
  assert.match(writes.at(-1), /   > a \*\*note\*\*\n   > second line/);
  assertTreeRoundTrip(view.root);
  view.plugin.settings.showNotes = false;
  await view.renderAll();
  assert.equal(view.nodeEls.get(node.id).el.children.some((el) => el.hasClass("cmm-node-note")), false);
  await view.undo();
  assert.equal(writes.at(-1), fixture);
  await view.redo();
  assert.match(writes.at(-1), /second line/);
});

test("keyboard reorder, indent and outdent all survive serialization and history", async () => {
  const { view, writes } = await makeView();
  const root = view.root;
  const [a, b] = root.children;
  const [first, peer] = a.children;
  const nested = first.children[0];
  assert.equal(planKeyboardMove(a, "ArrowLeft", root), null);
  assert.equal(planKeyboardMove(nested, "ArrowLeft", first), null);
  assert.equal(planKeyboardMove(first, "ArrowUp", root), null);
  assert.equal(planKeyboardMove(peer, "ArrowDown", root), null);
  await view.moveNode(planKeyboardMove(first, "ArrowDown", root));
  assert.deepEqual(titles(a), ["Peer", "needle one"]);
  assertTreeRoundTrip(view.root);
  await view.moveNode(planKeyboardMove(first, "ArrowUp", root));
  assert.deepEqual(titles(a), ["needle one", "Peer"]);
  await view.moveNode(planKeyboardMove(peer, "ArrowRight", root));
  assert.deepEqual(titles(first), ["Nested", "Peer"]);
  assertTreeRoundTrip(view.root);
  await view.moveNode(planKeyboardMove(peer, "ArrowLeft", root));
  assert.deepEqual(titles(a), ["needle one", "Peer"]);
  await view.moveNode(planKeyboardMove(b, "ArrowRight", root));
  assert.equal(b.parent, a);
  assertTreeRoundTrip(view.root);
  await view.undo();
  assert.deepEqual(titles(view.root), ["Branch A", "Branch B"]);
  assert.equal(writes.at(-1), fixture);
  await view.redo();
  assert.deepEqual(titles(view.root), ["Branch A"]);
});

test("three drag zones insert at the right index, reject cycles/no-ops and support undo/redo", async () => {
  assert.deepEqual([0, 25, 74, 75, 100].map((y) => getDropZone(y, { top: 0, height: 100 })),
    ["before", "inside", "inside", "after", "after"]);
  const { view, writes } = await makeView();
  const root = view.root;
  const [a, b] = root.children;
  const [first, peer] = a.children;
  const two = b.children[0];
  assert.equal(planNodeDrop(first, peer, "before", root), null);
  assert.equal(planNodeDrop(first, first, "inside", root), null);
  assert.equal(planNodeDrop(first, first.children[0], "after", root), null);
  assert.equal(planNodeDrop(peer, a, "inside", a), null);
  await view.moveNode(planNodeDrop(two, first, "before", root));
  assert.deepEqual(titles(a), ["needle two", "needle one", "Peer"]);
  await view.moveNode(planNodeDrop(two, peer, "after", root));
  assert.deepEqual(titles(a), ["needle one", "Peer", "needle two"]);
  await view.moveNode(planNodeDrop(two, first, "inside", root));
  assert.deepEqual(titles(first), ["Nested", "needle two"]);
  await view.moveNode(planNodeDrop(two, root, "after", root));
  assert.deepEqual(titles(root), ["Branch A", "Branch B", "needle two"]);
  assertTreeRoundTrip(view.root);
  assert.equal(planNodeDrop(two, root, "before", root), null);
  assert.equal(writes.length, 4);
  await view.undo();
  assert.equal(view.root.children[0].children[0].children[1].id, two.id);
  await view.redo();
  assert.equal(view.root.children.at(-1).id, two.id);
});

test("drag updates zone on the same element and cancels without writing", async () => {
  const { view, writes } = await makeView();
  const [a, b] = view.root.children;
  const source = a.children[0];
  const target = b.children[0];
  const pointer = (clientY) => ({ clientX: 30, clientY, pointerId: 1, stopPropagation() {} });
  hit = view.nodeEls.get(target.id).el;
  view.startNodeDrag(pointer(0), source, view.nodeEls.get(source.id).el);
  window.listeners.get("pointermove")(pointer(15));
  assert.equal(hit.hasClass("cmm-drop-before"), true);
  window.listeners.get("pointermove")(pointer(55));
  assert.equal(hit.hasClass("cmm-drop-before"), false);
  assert.equal(hit.hasClass("cmm-drop-inside"), true);
  const valid = hit;
  hit = view.nodeEls.get(source.children[0].id).el;
  window.listeners.get("pointermove")(pointer(60));
  assert.equal(valid.hasClass("cmm-drop-inside"), false);
  assert.equal(hit.hasClass("cmm-drop-inside"), false);
  assert.equal(view.contentEl.hasClass("cmm-invalid-drop"), true);
  hit = valid;
  window.listeners.get("pointercancel")(pointer(90));
  assert.equal(hit.hasClass("cmm-drop-inside"), false);
  assert.equal(view.contentEl.hasClass("cmm-invalid-drop"), false);
  assert.equal(writes.length, 0);
  view.startNodeDrag(pointer(0), source, view.nodeEls.get(source.id).el);
  window.listeners.get("pointermove")(pointer(55));
  const move = view.moveNode.bind(view);
  let done;
  view.moveNode = (plan) => { done = move(plan); };
  window.listeners.get("pointerup")(pointer(90));
  await done;
  assert.deepEqual(titles(b), ["needle two", "needle one"]);
  assert.equal(writes.length, 1);
});

test("all legal keyboard moves preserve the Markdown tree after reopening", (t) => {
  const markdown = regressionNotePath ? fs.readFileSync(regressionNotePath, "utf8") : fixture;
  const flatten = (node) => [node, ...node.children.flatMap(flatten)];
  const count = flatten(parse(markdown).root).length;
  let exercised = 0;
  for (let index = 1; index < count; index++) {
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      const { root, frontmatter } = parse(markdown);
      const node = flatten(root)[index];
      const plan = planKeyboardMove(node, key, root);
      if (!plan) continue;
      plan.oldParent.children.splice(plan.oldIndex, 1);
      plan.parent.children.splice(plan.index, 0, node);
      node.parent = plan.parent;
      assertTreeRoundTrip(root, frontmatter);
      exercised++;
    }
  }
  if (!regressionNotePath) assert.ok(exercised > 0);
  t.diagnostic(`Verified ${exercised} legal moves`);
});

test("notes that resemble callouts, empty tasks, and CRLF survive edits", async () => {
  const { view } = await makeView("# Root\r\n\r\n## Branch\r\n- [ ] \r\n- Plain");
  const [branch] = view.root.children;
  const [task, plain] = branch.children;
  assert.equal(task.task, " ");
  assert.equal(task.text, "");
  await view.toggleTask(task.id);
  plain.note = "[!tip] literal note text\n\n  indented note";
  const output = assertTreeRoundTrip(view.root);
  assert.equal(/(?<!\r)\n/.test(output), false);
  assert.equal(output.endsWith("\n"), false);
  assert.match(output, /- \[x\] \r\n/);
  assert.match(output, /> \\\[!tip\] literal note text/);
});

test("saving with a stale view keeps the updated Markdown and refreshes the tree", async () => {
  const { view, writes, writeExternally } = await makeView();
  const updated = fixture.replace("needle one", "Edited elsewhere");
  const oldNode = view.root.children[0].children[0];
  writeExternally(updated);
  await view.toggleTask(oldNode.id);
  assert.equal(writes.length, 0);
  assert.equal(view.undoStack.length, 0);
  assert.equal(view.root.children[0].children[0].text, "Edited elsewhere");
  assert.equal(view.root.children[0].children[0].task, null);
});

test("modifiers in an editable control do not invoke diagram mutations", async () => {
  const { view, writes } = await makeView();
  const keydown = view.contentEl.listeners.get("keydown");
  const target = { closest: () => true };
  const preventDefault = () => assert.fail("Input shortcut was intercepted");
  keydown({ key: "Enter", ctrlKey: true, target, preventDefault });
  keydown({ key: "ArrowDown", altKey: true, target, preventDefault });
  assert.equal(writes.length, 0);
});

const dispatch = (element, name, props = {}) => element.listeners.get(name)?.({
  target: element, preventDefault() {}, stopPropagation() {}, ...props,
});

test("search temporarily replaces the toolbar and preserves the saved collapse and position", async () => {
  const { view, settingsWrites } = await makeView();
  const { settings } = view.plugin;
  settings.toolbarPos = { x: 60, y: 100 };
  view.applyToolbarState();
  assert.equal(view.toolbarEl.hasClass("cmm-positioned"), true);
  await view.openSearchBar();
  assert.equal(view.toolbarEl.hasClass("cmm-positioned"), false);
  assert.equal(view.toolbarEl.hasClass("cmm-search-proxy"), true);
  assert.equal(view.toolbarToggleEl.hasClass("cmm-indicator"), true);
  await view.runSearch("missing [literal]");
  assert.equal(view.searchCountEl.textContent, "无匹配");
  assert.equal(view.searchCountEl.hasClass("cmm-no-match"), true);
  await dispatch(view.toolbarToggleEl, "click");
  assert.equal(view.toolbarEl.hasClass("cmm-search-proxy"), false);
  assert.equal(view.toolbarEl.hasClass("cmm-collapsed"), false);
  assert.equal(view.toolbarEl.hasClass("cmm-positioned"), true);
  assert.equal(view.searchCountEl.textContent, "");
  assert.equal(settingsWrites.length, 0);
  await dispatch(view.toolbarToggleEl, "click");
  assert.equal(settings.toolbarCollapsed, true);
  await view.openSearchBar();
  await view.closeSearchBar();
  assert.equal(view.toolbarEl.hasClass("cmm-collapsed"), true);
  await view.resetToolbarPosition();
  assert.equal(settings.toolbarPos, null);
  assert.equal(settings.toolbarCollapsed, true);
});

test("toolbar menus expose their commands, layer status, and shortcut dialog", async () => {
  const { view } = await makeView();
  view.centerView = () => {};
  await dispatch(view.levelBtn, "click");
  const { menu } = view.openMenu;
  assert.deepEqual(menu.children.map((item) => item.children[0].textContent), [
    "展开到 1 级", "展开到 2 级", "展开到 3 级", "全部展开", "全部折叠",
  ]);
  dispatch(menu.children[1], "click");
  assert.equal(view.levelBtn.querySelector(".cmm-control-label").textContent, "层级 2");
  assert.equal(view.openMenu, null);
  dispatch(view.levelBtn, "click");
  dispatch(view.openMenu.menu.children[4], "click");
  assert.equal(view.nodeEls.size, 1);
  assert.equal(view.levelBtn.querySelector(".cmm-control-label").textContent, "层级 · 折叠");
  await view.runSearch("needle");
  assert.ok(view.nodeEls.size > 1);
  await view.closeSearchBar();
  assert.equal(view.nodeEls.size, 1);
  dispatch(view.contentEl, "keydown", { key: "?" });
  assert.equal(view.shortcutsEl.open, true);
  assert.equal(view.shortcutsEl.attributes.get("aria-label"), "键盘快捷键");
  view.shortcutsEl.close();
  assert.equal(view.shortcutsEl, null);
});

test("breadcrumb collapses intermediate levels and Cmd+0 returns to the global root", async () => {
  const { view } = await makeView();
  const [branch] = view.root.children;
  const target = branch.children[0].children[0];
  await view.zoomInToNode(target.id);
  const [wide, narrow, close] = view.breadcrumbEl.children;
  const label = (el) => el.textContent || el.dataset.icon || el.querySelector(".cmm-icon")?.dataset.icon;
  assert.deepEqual(wide.children.map(label), ["Root", "chevron-right", "ellipsis", "chevron-right", "Nested"]);
  assert.deepEqual(narrow.children.map(label), ["chevron-left", "needle one", "chevron-right", "Nested"]);
  assert.equal(close.querySelector(".cmm-icon").dataset.icon, "x");
  assert.equal(close.title, "退出聚焦（Esc）");
  dispatch(wide.children[2], "click");
  assert.equal(view.breadcrumbEl.children[0].children[2].textContent, "Branch A");
  let centered = false;
  view.focusRootNode = (center) => { if (center) centered = true; };
  dispatch(view.contentEl, "keydown", { key: "0", metaKey: true });
  await new Promise(setImmediate);
  assert.equal(view.focusRootId, null);
  assert.equal(centered, true);
});

test("note indicator, Alt+Enter, and one-time onboarding use saved settings", async () => {
  const { view, settingsWrites } = await makeView("# Root\n- Plain\n   > A note\n- Second\n");
  const [first, second] = view.root.children;
  view.selectNode(first.id, true);
  assert.equal(view.notesBtn.hasClass("cmm-indicator"), true);
  assert.equal(view.toastEl.children[0].textContent, "Tab 新建子节点 · Enter 新建同级 · ? 查看全部快捷键");
  view.selectNode(second.id, true);
  assert.equal(view.notesBtn.hasClass("cmm-indicator"), false);
  assert.equal(settingsWrites.filter((settings) => settings.hasSeenOnboarding).length, 1);
  view.selectNode(first.id);
  await view.toggleNotes();
  assert.equal(view.plugin.settings.showNotes, false);
  assert.equal(view.notesBtn.hasClass("cmm-indicator"), true);
  assert.equal(view.nodeEls.get(first.id).el.querySelector(".cmm-node-note"), null);
  dispatch(view.contentEl, "keydown", { key: "Enter", altKey: true });
  assert.equal(view.editingId, first.id);
  assert.equal(view.editingNote, true);
  assert.equal(view.nodeEls.get(first.id).el.querySelector(".cmm-editor").value, "A note");
});

test("completed descendants add a visual-only parent indicator, including folded descendants", async () => {
  const markdown = "# Root\n- Group\n    - Nested\n        - [x] Done\n    - [ ] Pending\n";
  const { view, writes } = await makeView(markdown);
  const [group] = view.root.children;
  const [nested, pending] = group.children;
  nested.collapsed = true;
  await view.renderAll();
  assert.equal(view.nodeEls.get(group.id).el.querySelector(".cmm-task-summary"), null);
  assert.ok(view.nodeEls.get(nested.id).el.querySelector(".cmm-task-summary"));
  await view.toggleTask(pending.id);
  const summary = view.nodeEls.get(group.id).el.querySelector(".cmm-task-summary");
  assert.equal(summary.querySelector(".cmm-icon").dataset.icon, "minus");
  assert.equal(group.task, null);
  assert.equal(view.root.task, null);
  assert.equal(writes.at(-1), markdown.replace("- [ ] Pending", "- [x] Pending"));
  await view.undo();
  assert.equal(view.nodeEls.get(group.id).el.querySelector(".cmm-task-summary"), null);
});

test("empty notes show guidance and delete feedback can undo the exact change", async () => {
  const empty = await makeView("---\nmindmap: true\n---\n\n");
  assert.equal(empty.view.nodeEls.size, 0);
  assert.equal(empty.view.emptyStateEl.children[1].textContent, "-");
  assert.equal(empty.writes.length, 0);
  await empty.view.addChildNode();
  assert.equal(empty.view.emptyStateEl, null);

  const { view, writes } = await makeView();
  const target = view.root.children[0].children[1];
  view.selectNode(target.id);
  await view.deleteSelectedNode();
  assert.equal(view.toastEl.children[0].textContent, "已删除节点");
  assert.equal(view.toastEl.children[1].textContent, "撤销");
  dispatch(view.toastEl.children[1], "click");
  await new Promise(setImmediate);
  assert.equal(view.nodeEls.has(target.id), true);
  assert.equal(writes.at(-1), fixture);
});

test("collapsed toolbar drag remembers its location and ignores the release click", async () => {
  const { view, settingsWrites } = await makeView();
  const toggle = view.toolbarToggleEl;
  await dispatch(toggle, "click");
  dispatch(toggle, "pointerdown", { button: 0, clientX: 0, clientY: 0, pointerId: 7 });
  dispatch(window, "pointermove", { clientX: 82, clientY: 49, pointerId: 7 });
  await dispatch(window, "pointerup", { clientX: 82, clientY: 49, pointerId: 7 });
  assert.equal(view.plugin.settings.toolbarPos.x, 82);
  assert.equal(view.plugin.settings.toolbarPos.y, 49);
  assert.equal(settingsWrites.at(-1).toolbarPos.y, 49);
  await dispatch(toggle, "click");
  assert.equal(view.plugin.settings.toolbarCollapsed, true);
  await dispatch(toggle, "pointerdown", { button: 0, clientX: 82, clientY: 49, pointerId: 7 });
  dispatch(window, "pointermove", { clientX: 150, clientY: 80, pointerId: 7 });
  dispatch(window, "pointercancel", { pointerId: 7 });
  assert.equal(view.plugin.settings.toolbarPos.x, 82);
});

test("export quality preserves numeric and legacy string settings", async () => {
  const plugin = new context.module.exports();
  for (const [input, expected] of [[1, 1], [2, 2], ["3", 3], [null, 2], ["unknown", 2]]) {
    plugin.loadData = async () => ({ exportScale: input });
    await plugin.loadSettings();
    assert.equal(plugin.settings.exportScale, expected);
  }
});

test("toolbar and search use labeled Lucide icon spans across display states", async () => {
  const { view } = await makeView();
  const icons = (el) => [el.dataset.icon, ...el.children.flatMap(icons)].filter(Boolean);
  assert.deepEqual(icons(view.toolbarEl), [
    "grip-vertical", "crosshair", "chevron-down", "search", "sticky-note",
    "layers", "chevron-down", "eye", "chevron-down", "download", "chevron-down", "ellipsis", "chevron-left",
  ]);
  assert.deepEqual(icons(view.searchBarEl), ["chevron-up", "chevron-down", "x"]);
  assert.equal(view.notesBtn.attributes.get("aria-label"), "备注（Alt+Enter）");
  assert.equal(view.notesBtn.querySelector(".cmm-icon").attributes.get("aria-hidden"), "true");
  await view.openSearchBar();
  assert.deepEqual(icons(view.toolbarToggleEl), ["sliders-horizontal"]);
  await view.closeSearchBar();
  assert.deepEqual(icons(view.toolbarToggleEl), ["chevron-left"]);
});

test("root paths and descendant strokes use different weights and theme palettes", async () => {
  const { view } = await makeView("# Root\n\n## Branch\n- Card\n    - Nested\n");
  const edges = new Element();
  let dark = false;
  edges.ownerDocument = {
    createElementNS: (_namespace, tag) => Object.assign(new Element(), { tag }),
    body: { classList: { contains: () => dark } },
  };
  view.contentEl.ownerDocument = edges.ownerDocument;
  Object.defineProperty(edges, "firstChild", { get: () => edges.children[0] });
  edges.appendChild = (el) => edges.children.push(el);
  edges.removeChild = () => edges.children.shift();
  view.edgesSvg = edges;
  const info = [...view.nodeEls.values()];
  for (const [index, node] of info.entries()) {
    Object.assign(node, { x: 62 * index, y: 30 * index, w: 40, h: 20 });
  }
  info.at(-1).dimmed = true;
  const strokes = () => edges.children.map((el) =>
    [el.tag, ...["stroke-width", "stroke", "opacity"].map((key) => el.attributes.get(key))]
  );
  view.renderEdges();
  assert.deepEqual(strokes(), [
    ["path", "2", "#c7cbd4", "1"],
    ["path", "1.25", "#d6d9e0", "1"], ["line", "1.25", "#d6d9e0", "1"],
    ["path", "1.25", "#d6d9e0", "0.25"], ["line", "1.25", "#d6d9e0", "0.25"],
  ]);
  dark = true;
  view.renderEdges();
  assert.deepEqual(strokes().map((entry) => entry[2]), ["#555962", "#484c54", "#484c54", "#484c54", "#484c54"]);
});
