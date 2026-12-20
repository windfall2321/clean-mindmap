# Clean Mindmap

> 纯 Markdown 无损存储的 Obsidian 思维导图插件
> A clean, lossless mind-map view for Obsidian. Your notes stay plain Markdown lists, and the map is only a view of them.

![主视觉封面](docs/images/poster_1_overview.png)

## 为什么做

用过几款 Obsidian 思维导图插件后，我遇到的问题主要有三类：

- **解析不稳**：缩进错位、空行会打乱层级，来回编辑后文件越改越乱。
- **渲染问题**：图片、公式异步加载后压住文字，节点多了平移缩放会卡。
- **导出不可靠**：PNG/PDF 偶尔缺字、丢连线。

所以 Clean Mindmap 的原则是：**笔记本身是唯一数据源，不引入私有格式**。导图只是 Markdown 的一种视图，只读浏览时不会改写原文件，随时可以「查看源码」。

## 核心特性

### 存储与外观

- 纯 Markdown 双向无损解析：只读浏览不改写原文件，随时「查看源码」。
- 配色为莫兰迪暖陶 + 柔金浅灰，图标使用 Obsidian 原生 Lucide 线性图标。
- 浅色 / 深色主题自适应。
- 布局支持右侧直线和经典双侧两种。
- 异步加载的图片、公式完成后自动重排，避免重叠。
- 平移和缩放使用 GPU transform。

![浅色与深色模式对比](docs/images/poster_4_light_dark.png)

### 幕布风浏览

| 功能 | 操作 |
| --- | --- |
| 子树聚焦 + 面包屑 | `Cmd/Ctrl + .` |
| 搜索 | `Cmd/Ctrl + F`，可开启「只看匹配」，其余节点淡化 |
| 层级折叠 | 1 / 2 / 3 级 |
| 缩放 | 默认 80%，`Cmd + 0` 回到根节点 |

![幕布风聚焦与实时搜索](docs/images/poster_2_focus_search.png)

### 编辑与导出

| 功能 | 说明 |
| --- | --- |
| 就地编辑 | 兼容中文输入法 |
| 任务勾选 | 支持 `- [ ]` / `- [x]`。当节点下至少有一个任务，且所有后代任务均已完成时，该节点显示汇总用的半选提示，不改变节点自身的任务状态 |
| 灰色备注 | `Shift + Enter` |
| 拖拽 | 三区拖拽排序（前 / 后 / 作为子节点） |
| 调序与升降级 | `Alt + 方向键` |
| 撤销 / 重做 | 50 步 |
| 导出 | 1× / 2× / 3× PNG、单页 PDF |

![高效编辑与导出](docs/images/poster_3_edit_export.png)

## 使用

在笔记的 frontmatter 中添加：

```yaml
---
mindmap: true
---

- 根节点
  - 子节点 A
    - [ ] 待办
    - [x] 已完成
  - 子节点 B
```

也兼容以下写法：

```yaml
clean-mindmap: true
# 或
mindmap-plugin: basic
```

## 安装

### 手动安装

1. 在 [Releases](../../releases) 页面下载 `main.js`、`manifest.json`、`styles.css`。
2. 放入 `<Vault>/.obsidian/plugins/clean-mindmap/`。
3. 重启 Obsidian，在「设置 → 第三方插件」中启用 **Clean Mindmap**。

## 反馈

这是个人项目，可能还有不少问题。欢迎在 Issues 中反馈，最好附上复现用的 Markdown 片段和 Obsidian 版本。

## 友链 / 社区

- [LINUX DO](https://linux.do/)：感谢社区的交流与反馈。

## License

[MIT License](LICENSE)
