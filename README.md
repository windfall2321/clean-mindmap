# Clean Mindmap

Clean Mindmap 是一个 Obsidian 插件，用可编辑的思维导图呈现 Markdown 标题和列表。节点、任务状态和备注保存在当前笔记中。

Clean Mindmap is an Obsidian plugin that turns Markdown headings and lists into an editable mind map. Nodes, task states, and notes are stored in the current note.

## 功能 / Features

- 子树聚焦、面包屑导航、节点搜索和匹配路径高亮 / Subtree focus, breadcrumbs, node search, and match highlighting
- Markdown 任务勾选、节点备注、分支折叠、向右或双向布局 / Markdown checkboxes, node notes, branch folding, and right-facing or two-sided layouts
- 键盘排序与升降级、三区拖拽、撤销和重做 / Keyboard reordering and indenting, three-zone drag and drop, and undo and redo
- 支持导出 PNG 和 PDF / PNG and PDF export

## 安装 / Installation

1. 在 Vault 中创建 `.obsidian/plugins/clean-mindmap/`。如使用自定义配置目录，将 `.obsidian` 替换为该目录。

   Create `.obsidian/plugins/clean-mindmap/` in your vault. If your vault uses a custom configuration folder, substitute it for `.obsidian`.
2. 将 `manifest.json`、`main.js` 和 `styles.css` 放入插件目录。

   Copy `manifest.json`, `main.js`, and `styles.css` into the plugin folder.
3. 重新加载 Obsidian，在「设置 → 第三方插件」中启用 **Clean Mindmap**。

   Reload Obsidian and enable **Clean Mindmap** under **Settings → Community plugins**.
4. 打开一篇 Markdown 笔记，在命令面板运行「切换 Clean Mindmap / Markdown 源码视图」。也可以在笔记属性中添加 `mindmap: true`，使用自动打开。

   Open a Markdown note and run the Clean Mindmap view toggle from the command palette. Set the note property `mindmap: true` to use automatic opening.

## 快捷键 / Shortcuts

| 快捷键 / Key | 操作 / Action |
| --- | --- |
| `Tab` / `Enter` | 新建子节点 / 同级节点 · Add a child / sibling |
| `F2` / `Space` | 编辑节点 · Edit node |
| `Alt` + `Enter` 或 / or `Shift` + `Enter` | 编辑备注 · Edit node note |
| `Cmd/Ctrl` + `Enter` | 切换任务状态 · Cycle task state |
| `Alt` + `↑/↓`、`Alt` + `←/→` | 同级调序、升降级 · Reorder, outdent, or indent |
| `Cmd/Ctrl` + `F` | 搜索节点 · Search nodes |
| `Cmd/Ctrl` + `.`、`Esc` | 聚焦分支、退出聚焦或关闭搜索 · Focus a branch, exit focus, or close search |
| `Cmd/Ctrl` + `0` | 回到根节点并居中 · Return to and center the root |
| `Cmd/Ctrl` + `Z` / `Shift` + `Cmd/Ctrl` + `Z` | 撤销 / 重做 · Undo / redo |
| `?` | 查看全部快捷键 · Show all shortcuts |

## 测试 / Tests

```sh
node -c main.js
node tests/regression.cjs
```

默认使用内置样例。可传入自己的 Markdown 文件做只读回归，例如 `node tests/regression.cjs "/path/to/note.md"`。

Tests use a built-in fixture by default. Pass a Markdown file path to run the round-trip and keyboard-move checks against it in read-only mode.

## 许可证 / License

[MIT](LICENSE)
