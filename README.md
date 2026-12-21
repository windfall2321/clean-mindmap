# Clean Mindmap

**纯 Markdown 无损存储的 Obsidian 思维导图插件。**
*A clean, lossless mind-map view for Obsidian. Your notes stay plain Markdown lists, and the map is only a view of them.*

![Clean Mindmap 主视觉](docs/images/poster_1_overview.png)

Clean Mindmap 把 Obsidian 里普通的 Markdown 无序列表渲染成可浏览、可编辑的思维导图。它不引入私有格式，也不使用额外的数据文件，笔记本身就是唯一的数据源。只读浏览时不会改写原文件，随时可以「查看源码」。

适合这些场景：

- 用 Markdown 列表整理知识大纲、读书笔记、项目拆解和会议纪要，希望能用导图的方式浏览。
- 想要幕布式的聚焦与搜索体验，同时数据仍然是纯文本，能用 Git 管理，也能被其他工具读取。
- 需要把导图导出成清晰的 PNG 或 PDF，用于分享或归档。

## 核心特性

### 无损存储与克制外观

- **纯 Markdown 双向无损解析**：不改变你的文件结构，只读浏览不写回。
- **配色与图标**：莫兰迪暖陶 + 柔金浅灰配色，使用 Obsidian 原生 Lucide 线性图标。
- **主题与布局**：浅色 / 深色自适应，支持右侧直线布局和经典双侧布局。
- **渲染稳定**：异步加载的图片和公式完成后会自动重排，避免与文字重叠；平移和缩放使用 GPU transform。

![浅色与深色模式自适应](docs/images/poster_4_light_dark.png)

### 幕布风浏览

- **子树聚焦**：`Cmd/Ctrl + .` 聚焦到当前子树，顶部面包屑可逐级返回。
- **实时搜索**：`Cmd/Ctrl + F` 打开搜索，「只看匹配」会淡化其余节点。
- **层级折叠**：一键折叠到 1 / 2 / 3 级。
- **缩放**：默认 80% 缩放，`Cmd + 0` 回到根节点。

![幕布风聚焦与实时搜索](docs/images/poster_2_focus_search.png)

### 高效编辑与导出

- **输入法兼容**：就地编辑完整支持中文输入法。
- **任务勾选**：支持 `- [ ]` / `- [x]`；所有子任务全部完成时，父节点自动显示半选汇总提示。
- **灰色备注**：`Shift + Enter` 为节点添加弱化显示的备注。
- **拖拽与调序**：三区拖拽排序，`Alt + 方向键` 调序、升降级。
- **撤销重做**：50 步。
- **导出**：1× / 2× / 3× 高清 PNG 与单页 PDF。

![高效编辑与导出](docs/images/poster_3_edit_export.png)

## 快速上手

在笔记的 frontmatter 中加入 `mindmap: true`，这篇笔记就会以导图形式打开：

```markdown
---
mindmap: true
---

- Clean Mindmap
  - 存储
    - 纯 Markdown，双向无损
  - 浏览
    - [x] 子树聚焦
    - [ ] 实时搜索
```

以下两种写法同样有效：

```yaml
clean-mindmap: true
```

```yaml
mindmap-plugin: basic
```

## 常用快捷键

| 操作 | 快捷键 |
| --- | --- |
| 就地编辑 | 双击节点 / `F2` |
| 新增子节点 / 同级节点 | `Tab` / `Enter` |
| 切换任务完成状态 | `Cmd/Ctrl + Enter` |
| 添加灰色备注 | `Shift + Enter` |
| 调序 / 升降级 | `Alt + 方向键` |
| 子树聚焦 | `Cmd/Ctrl + .` |
| 搜索 | `Cmd/Ctrl + F` |
| 回到根节点 | `Cmd + 0` |
| 撤销 / 重做 | `Cmd/Ctrl + Z` / `Cmd/Ctrl + Shift + Z` |

## 安装

1. 在 [Releases](../../releases) 页面下载最新版本的 `main.js`、`manifest.json`、`styles.css`。
2. 将三个文件放入 `<Vault>/.obsidian/plugins/clean-mindmap/`。
3. 重启 Obsidian，在「设置 → 第三方插件」中启用 **Clean Mindmap**。

## 参与

欢迎试用。如果你有想法或遇到问题，请到 [Issues](../../issues) 留言，附上最小的 Markdown 示例和 Obsidian 版本会更容易定位。也欢迎通过 Pull Request 一起改进。

## 致谢

- 感谢L站在我使用ai的路上的帮助 [LINUX DO](https://linux.do/)：https://linux.do/

## License

[MIT License](LICENSE)
