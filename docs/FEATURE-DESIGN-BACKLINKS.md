# 反向链接 + 关系图 — 细化功能设计

> 版本：v1.0 ｜ 日期：2026-12-19 ｜ 目标版本：v2.6.0
>
> 本文只做设计，不改代码。所有「复用点」均来自当前 v2.5.1 源码，路径可在仓库中直接找到。

## 反向链接 + 关系图

### 1. 目标与用户场景

| 场景 | 期望行为 |
| --- | --- |
| 写文章时引用了 `[[概念/向量数据库]]`，想知道谁引用了「向量数据库」 | 打开反链面板，看到引用它的文件与所在行，点击跳到出处 |
| 接手一个别人的笔记库 | 打开关系图，一眼看出哪些笔记是枢纽、哪些是孤儿 |
| 发现 `[[未创建的笔记]]` | 在未解析链接列表里看到它，一键创建目标文件并自动回填链接 |
| 写完一篇笔记 | 在「出链」列表里看到自己引用了哪些笔记，快速核对 |

设计原则：**不侵入现有编辑体验**。反链是右侧面板中的一个新标签页，与「大纲」互斥显示；关系图是独立全窗口视图，不占用三栏布局。

### 2. 现状与复用点

| 已有能力 | 位置 | 设计中的用途 |
| --- | --- | --- |
| wikilink 解析/序列化插件 | `src/components/Editor/tiptap/markdown/plugins/wikilink.ts` | 复用同一套 `[[target\|alias]]` 语法定义，索引扫描用相同正则 |
| wikilink 节点（target / alias 两个属性） | `src/components/Editor/tiptap/extensions/wikilink.ts` | 节点属性就是索引的原始输入 |
| basename → 路径解析器 | `src/services/wikilink-resolver.ts` | 索引构建复用 `buildFromTree()` / `resolve(target, baseDir)` |
| 点击跳转 + 脏文件检查 | `src/components/Editor/tiptap/editor-link-click.ts`、`src/App.vue:336` | 反链条目点击复用 `handleWikilinkOpen()` |
| 工作区文件树 + 变更监听 | `src/composables/useWorkspaceSession.ts` | 索引失效时机：`loadWorkspace()` / `refreshTree()` / `workspaceChanged` |
| 全文搜索的 Rust 扫描 + 缓冲区覆盖 | `src-tauri/src/commands/search.rs`、`src/services/tauri/search.ts` | 参考其「读盘 + 用未保存标签内容覆盖」的架构，新增独立的链接扫描命令 |
| 右侧面板与宽度持久化 | `src/composables/usePanelResize.ts`、`src/stores/settings.ts`（`outlineWidth`） | 右栏改为「大纲 / 反链」标签切换，共用同一宽度 |
| 命令注册表 | `src/commands/registry.ts` | 新增 view 组命令，进入命令面板与快捷键设置 |
| 路径工具 | `src/utils/path.ts` | `resolveFrom()` / `relativePathFrom()` 统一分隔符口径 |

### 3. 数据模型

```ts
// src/stores/links.ts
export interface LinkOccurrence {
  sourcePath: string;        // 源文件绝对路径
  line: number;              // 1-based，用于跳转
  column: number;            // 1-based
  rawTarget: string;         // 原始 target，如 "概念/向量数据库" 或 "./a.md#小节"
  alias: string;             // 显示别名，可空
  resolvedPath: string | null; // 解析结果；null = 未解析
  anchor: string | null;     // # 后面的部分（本期只记录，不跳转，见 §9）
  fromBuffer: boolean;       // 来自未保存缓冲区
  inCodeBlock: boolean;      // 识别到在代码块内（不参与索引）
}

export interface LinkIndex {
  bySource: Map<string, LinkOccurrence[]>;      // 出链
  byTarget: Map<string, LinkOccurrence[]>;      // 入链，key 为 resolvedPath
  unresolved: LinkOccurrence[];                 // 未解析链接，按 rawTarget 聚合展示
  ambiguous: Map<string, string[]>;             // 同名笔记：rawTarget → 候选路径列表
  builtAt: number;
  truncated: boolean;                            // 超过扫描上限
}
```

**关键决策：索引从磁盘扫描，不依赖编辑器实例。** 只有打开的标签在内存里，反链必须覆盖所有笔记。扫描放在 Rust 侧 `src-tauri/src/commands/links.rs`，新增命令 `scan_workspace_links(options)`，参数与 `searchWorkspace` 对齐：`rootPath`、`bufferOverrides`（未保存标签的 `{path, content}`）、`maxFiles`、`maxFileBytes`。返回扁平的 occurrence 列表，前端构建 `bySource` / `byTarget` 映射。

扫描规则：

1. 只扫 `.md` / `.markdown`，跳过 `.images/`、`.md-writer-history/`、隐藏目录、`node_modules`。
2. 复用 `[[...]]` 正则，但**跳过 fenced code block（```）与行内代码**，与 `reference-rewriter.ts` 的口径一致；不想引入 markdown-it，Rust 侧逐行维护 `inFence` 状态即可。
3. 链接出现位置按「行」记录，不做块级定位——跳转用 `setCursorLine(line)`，这条链路已经存在（`src/App.vue:582`）。
4. 大文件按 `maxFileBytes`（默认 2MB）跳过并计入 `truncated`，UI 提示「部分文件未扫描」。
5. 每个文件超 500 个链接时截断该文件，避免单文件毒化索引。

### 4. 解析与歧义处理

现有 `wikilinkResolver` 的 basename 索引是 `Map<basename, path>`，**同名文件后者覆盖前者**。反链场景必须显式处理歧义，否则会给出错误的入链归属。

分级策略（`resolveLinkTarget(rawTarget, sourcePath, index)`）：

1. 路径型 target（`./`、`../`、含 `/`、`/abs`）→ `resolveFrom(dirname(sourcePath), target)`，拆分 `#anchor` 后解析路径部分。
2. basename 型 → 查询候选列表：
   - 候选 1 个 → 直接命中；
   - 多个 → 优先与源文件同目录的，其次路径深度最浅的，最后按路径字典序取第一个；其余候选写入 `ambiguous[rawTarget]`；
   - 0 个 → 记入 `unresolved`。
3. `#anchor` 本身：本期只保存字符串，不做标题跳转（见 §9 后续项）。

扩展现有 resolver 而不是另写一套：给 `WikilinkResolver` 增加 `buildCandidates()` / `resolveWithCandidates()`，`resolve()` 保持旧行为（装饰器和点击跳转不受影响）。

### 5. UI 设计

#### 5.1 反链面板（右栏标签化）

当前右栏是 `SidebarOutlinePanel.vue`，宽度 `settings.outlineWidth`。改为：

```
┌─────────────────────────┐
│ [大纲] [反向链接 (12)]  │  ← 标签条，切换右侧栏内容
├─────────────────────────┤
│ 搜索框：过滤文件/正文    │
│ 入链 (8)          展开▼ │
│  ├ 概念笔记.md  ×2       │
│  │  · 第 12 行 …向量库…  │
│  │  · 第 40 行 …         │
│  └ 读书笔记/2026.md      │
│ 出链 (4)                 │
│ 未解析 (1)               │
│  ├ [[TODO 名称]]  [创建] │
└─────────────────────────┘
```

- 新的 `src/components/Editor/SidebarBacklinksPanel.vue`，props：`currentPath`、`index`；emit：`navigate(path, line)`、`createTarget(rawTarget)`。
- 分组按源文件，条目显示所在行文本（截断 120 字符），命中词高亮。
- 点击条目触发 `handleWikilinkOpen(path)` 后再 `setCursorLine(line)`——需要在 `useDocumentSession.openDocumentWithPrompt()` 增加一个可选 `line` 参数，复用现有 `tab.initialLine` 机制。
- 「未解析」分组每项带「创建笔记」按钮：在源文件同目录（或设置的默认目录）创建 `rawTarget.md`，创建后重建索引；**不自动改写原文**（改写需用户确认，避免误改别人的笔记）。
- 「反向链接」标签上显示入链数量徽章；数量为 0 时显示空状态文案，不隐藏面板。
- 右栏标签的选中态持久化到 `settings.rightPanelTab: 'outline' | 'backlinks'`；`src/stores/settings.ts` 中的 `CURRENT_CONFIG_VERSION` 当前是 **17**，本期升到 **18**（`DEFAULT_SETTINGS.configVersion` 字面值为 6，是历史遗留默认值，不能当作升级起点）。

#### 5.2 关系图（全窗口视图）

独立的 `src/components/Graph/GraphView.vue`，通过命令 `view.openGraph` 打开，占据编辑器主区域（可用的 `TabViewMode` 扩展为 `'graph'`，与普通标签同级；关闭即回到编辑器，避免新增窗口管理复杂度）。

- **渲染**：SVG + 自实现轻量力导向布局（约 150 行：斥力 O(n²) 仅在 n ≤ 200 启用；超过时切换为「同心圆 + 桶排序」静态布局）。初期不引入 d3-force，除非实测卡顿。
- **节点**：笔记文件；大小 = 入链数；颜色 = 所在一级目录（调色板取自当前主题变量）；无入链无出链的节点为「孤儿」，默认隐藏。
- **边**：resolved 链接；自环不画；重复链接合并为一条。
- **交互**：
  - 拖拽节点、滚轮缩放、空白处拖拽平移；双击节点打开笔记；
  - 悬停高亮一跳邻居，其余淡化；显示 tooltip（文件名、入链数、出链数）；
  - 顶部工具栏：搜索框（过滤并聚焦节点）、文件夹下拉筛选、最小连接数滑块、孤儿显示开关、「重新布局」按钮；
  - 右上角的图例与统计（N 节点 / M 条边 / K 个未解析）。
- **规模保护**：超过 500 节点时只画度数最高的 500 个，顶部提示「仅显示前 500 个节点，可用筛选缩小范围」。
- **未解析链接不画边**，但在统计区显示数量，点击可跳到反链面板的「未解析」分组。

### 6. 索引生命周期

| 触发 | 行为 |
| --- | --- |
| `loadWorkspace()` 成功 | 全量扫描，建索引 |
| `refreshTree()`（含 workspaceChanged 事件） | 防抖 800ms 后全量重扫 |
| 标签内容变更（用户编辑、外部重载） | 防抖 1000ms，只更新该标签的 bufferOverride 并重扫；编辑器回写已有 300ms 节流，叠加后不会风暴 |
| 保存成功 | 重扫该文件（去掉 bufferOverride） |
| 重命名 / 移动 | 重建 `wikilinkResolver` 索引 + 全量重扫；见 §9 的 basename 重命名问题 |
| 关闭工作区 | 清空索引 |

实现位置：`src/composables/useLinkIndex.ts`，内部持有 `requestSeq` 做过期响应丢弃（照抄 `stores/search.ts` 的 `lastRequestId` 模式）；扫描在 `spawn_blocking` 中执行，不阻塞 UI。

### 7. 设置项与命令

`Settings` 新增（重新渲染时 `CURRENT_CONFIG_VERSION`: 17 → 18）：

```ts
rightPanelTab: 'outline' | 'backlinks'; // default 'outline'
graphShowOrphans: boolean;              // default false
graphMaxNodes: number;                  // default 500，范围 100–2000
graphNodeSizeScale: number;             // default 1
```

`src/commands/registry.ts` 新增（view 组，`palette: true`）：

| id | 标题 | 建议快捷键 | 说明 |
| --- | --- | --- | --- |
| `view.toggleBacklinks` | 显示/隐藏反向链接 | `Mod-Shift-l` | 右栏切到反链标签；再按切回大纲 |
| `view.openGraph` | 打开关系图 | `Mod-Shift-g` | 主区域打开 graph 视图 |

快捷键默认值写入 `src/commands/registry.ts` 的 `COMMANDS` 定义（`defaultShortcut`），冲突由 `getShortcut(s)` / `checkKeyConflicts` 派生检测；项目里不存在 `src/commands/shortcuts.ts`。落地时已确认 `Mod-Shift-b` 与编辑器内置「引用块」冲突，因此反链改用 `Mod-Shift-l`；`Mod-Shift-g` 无冲突。

### 8. 测试计划

- `src/stores/__tests__/links.spec.ts`：索引构建、双向映射、同名歧义、未解析聚合、脏缓冲区覆盖、过期响应丢弃。
- `src/services/__tests__/link-scanner-parse.spec.ts`：纯函数解析各种 target、`#anchor` 拆分、代码块跳过、别名。
- `src-tauri/src/commands/links.rs` 的 Rust 单测：扫描目录树、跳过隐藏目录、大小上限、编码错误文件降级。
- `src/components/Editor/__tests__/sidebar-backlinks.spec.ts`：分组渲染、空状态、点击回调参数。
- 手工验收：1000 篇笔记的库扫描耗时 < 2s；修改未保存内容后反链立即反映；重命名文件后索引更新。

### 9. 已知边界与后续项

1. **basename 链接在重命名后会断**：`reference-rewriter.ts` 的注释声称「纯 basename 的 wikilink 由索引命中，移动/重命名都不会失效」——这对于**移动**成立，但对**重命名**不成立：`[[Old]]` 指向 `Old.md`，改名成 `New.md` 后 `[[Old]]` 变未解析。本期在反链面板的「未解析」里提供「创建笔记」兜底；后续应在 `renameEntry()` 中扫描所有指向旧 basename 的链接并改写为 `[[New|Old]]`（保留显示文字），作为独立改动，避免和本期混在一起。
2. **`#anchor` 跳转**：需要把标题 pos 映射为行号，依赖编辑器实例或序列化器；本期只记录 anchor 字符串，后续做「打开文件 + 按标题文本定位」。
3. **非 Markdown 文件中的 wikilink**：`.txt` 和代码文件里的 `[[...]]` 不扫描，与现有 resolver 口径一致。
4. **多窗口**：每个窗口独立扫描索引；若两窗口同时编辑同一工作区，靠 workspaceChanged 事件各自刷新，不做跨窗口索引同步。

### 10. 分阶段实施

| 阶段 | 内容 | 可验收结果 |
| --- | --- | --- |
| P0 | Rust `scan_workspace_links` + `links` store + resolver 扩展 | 索引可在 1000 篇库上正确构建，单测通过 |
| P1 | 反链面板（入链 / 出链 / 未解析 / 创建笔记） | 右栏标签切换可用，点击能跳到指定行 |
| P2 | 关系图视图 | 打开、布局、交互、筛选、规模保护可用 |
| P3 | 设置项、命令、快捷键、文档与手工验收 | 与现有设置/命令体系一致 |


---

## 工程约束

1. **先修基线**：当前 `useMenuShortcutsSync.spec.ts` 有 2 个失败测试、`eslint src/` 有 2 个 error、CI 无校验关卡。建议先让 `npm test && npm run lint` 全绿并加 PR 校验 workflow，再开始本功能，否则回归没有拦截。
2. **配置迁移**：`CURRENT_CONFIG_VERSION` 从 17 升到 18（`src/stores/settings.ts:147`），按 `migrateSettings()` 既有分版本写法追加 `if (version < 18) { ... }` 分支；缺省值要兼容旧配置文件。
3. **文档同步**：`README.md` 目前仍写 v1.2.0，`docs/AI-INTEGRATION*.md` 仍写「AI 尚未开工」；发版前一并更新，避免新功能与过期文档并存。
4. **i18n**：所有新增 UI 文案集中在一个模块（如 `src/i18n/strings.ts`），即使本期不做 i18n，也让后续 `POST-IMAGEBED-ROADMAP.md` 的国际化改造只需替换数据源，不用翻遍组件。
5. **测试顺序**：每个阶段的 PR 必须带对应单测；Rust 侧单测纳入 CI（`cargo test`），目前 CI 里没有这一步。
