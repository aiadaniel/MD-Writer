# 当前文档标题引用 — 方案与实施计划

> 版本：v1.0 ｜ 日期：2026-12-19 ｜ 目标版本：v2.7.0
>
> 本文只做设计，不改代码。所有「复用点」均来自当前 v2.5.1 源码，路径可在仓库中直接找到。

## 1. 需求与已确认决策

| 需求 | 说明 |
| --- | --- |
| 引用各级标题 | 当前文档的一级～六级标题都可被引用，按层级缩进展示 |
| 两个入口 | `/` 快捷菜单、顶部工具栏；两者都弹出「当前文档目录」分层选择器 |
| 插入引用 | 选择目录项后，在光标处插入对应该标题的引用 |
| 点击跳转 | 普通单击引用 → 滚动到目标标题并展开被折叠的祖先 |
| Ctrl/⌘+点击修改 | 复用现有 wikilink 的源码编辑交互，可改目标或显示文字 |

**已确认的两项决策**：

1. **复用 wikilink 语法**：引用以 `[[目标|别名]]` 形式保存，不新增 Markdown 语法、不新增 ProseMirror 节点类型。
2. **标题改名自动同步**：标题文字变化后，已插入的引用自动更新目标与显示文字，不留死链。

## 2. 现状与复用点

| 已有能力 | 位置 | 对本特性的意义 |
| --- | --- | --- |
| wikilink 节点（target / alias 两个属性） | `src/components/Editor/tiptap/extensions/wikilink.ts` | 引用直接复用该节点；渲染为 `span[data-wikilink]`，无需新节点 |
| wikilink 解析 / 序列化插件 | `src/components/Editor/tiptap/markdown/plugins/wikilink.ts` | `[[...]]` 的 parse/serialize 已闭环，round-trip 测试已覆盖 |
| 普通点击跳转 / Ctrl+点击进入源码编辑 / 失焦自动还原 | `src/components/Editor/tiptap/editor-link-click.ts`、`extensions/wikilink.ts` | 交互需求 4、5 已实现，只需给「标题引用」加一条跳转分支 |
| 标题大纲（level / text / pos） | `tiptap/editor-metadata.ts: extractEditorOutline()` → `App.vue` → `stores/tabs.ts` | 选择器的数据源现成，且已按标签缓存、切换文档自动更新 |
| 标题定位与折叠展开 | `MarkdownEditor.vue: scrollToPosition()`（含 `expandHeadingForPos()`） | 点击引用直接复用，不必另写滚动逻辑 |
| 折叠系统的稳定标题键 | `extensions/fold-model.ts: computeHeadingKeys()` | 参考其「层级+文本+同名序号」口径，但引用不直接复用（见 §4.2） |
| Slash 菜单框架 | `extensions/slash-commands.ts`、`views/SlashMenu.vue` | 新增一个菜单项即可，菜单分组与键盘导航已实现 |
| 命令注册表 + 分发链 | `src/commands/registry.ts`、`composable/useCommandDispatcher.ts` | 工具栏按钮与 `editor.link` 一样注册为 `scope: 'app'` 命令 |
| 工具栏默认布局 + 配置迁移 | `Layout/toolbar-defaults.ts`、`stores/settings.ts`（v13～v18） | 新按钮进默认布局，并为老用户加一次 v19 迁移 |
| 链接对话框的「记住选区 → 弹窗 → 恢复选区」范式 | `App.vue: openLinkDialog()`、`LinkDialog.vue` | 目录选择器照此处理失焦后的选区，避免选择后插错位置 |
| 标题 id 生成（导出用） | `src/utils/heading-id.ts` | 导出场景如需 `<a href="#...">` 可复用（本期可选，见 §7） |

## 3. 引用语法

```
[[#第一章›1.1 概述|1.1 概述]]
  └┬┘ └──────┬──────┘ └──┬───┘
  标记    层级路径       显示别名（标题文字）
```

- `#` 前缀：与文件 wikilink 明确区分。解析器先识别它，不再走 basename 索引；`reference-rewriter.ts` 对 `#` 开头的锚点天然不改写，文件移动/重命名不受影响。
- `›`（U+203A）作为层级分隔符：不可读路径歧义、不会被 `wikilinkResolver.isPathLike()` 当成文件路径，也不会被 Markdown 链接规则特殊处理。
- `|` 后的别名就是标题文字：wikilink 渲染时 `alias || target`，因此显示美观、target 可存结构化路径。
- 编码 / 解码集中在纯模块 `src/utils/heading-ref.ts`：处理标题文字里出现 `›` / `|` / `\` 的转义，以及同名标题的路径序号（如 `概述@2`）。输入框里看到的仍是用户熟悉的 `[[...]]` 源码。

示例：

| 文档标题 | 插入的引用 |
| --- | --- |
| `# 第一章` → `## 1.1 概述` | `[[#第一章›1.1 概述|1.1 概述]]` |
| `## 概述`（第一个） | `[[#概述|概述]]` |
| `## 概述`（第二个同名） | `[[#概述@2|概述]]` |

## 4. 关键设计

### 4.1 选择器入口

| 入口 | 触发 | 菜单项 / 命令 |
| --- | --- | --- |
| `/` 快捷菜单 | 输入 `/引用` 或 `/标题` | 新增 slash 项「标题引用（当前文档）」，分类「引用」 |
| 工具栏 | 点击新按钮 | 新命令 `editor.headingRef`（`scope: 'app'`，`group: 'format'`），同时进「格式」应用菜单和命令面板 |

slash 项本身不执行插入，而是调用宿主回调 `onHeadingRefRequest({ editor, range })`：删除 `/` 查询文本、记住插入位置，然后打开选择器。工具栏走命令分发链，同样落到 `openHeadingRefPicker()`。源码模式下该命令禁用（与 `editor.link` 一致）。

选择器组件 `src/components/Editor/HeadingRefPicker.vue`：

- Teleport 到 body，fixed 定位在触发点附近；空间不足时向上弹出（沿用 `SlashMenu.vue` 的翻转逻辑）。
- 数据来自 `App.vue` 的 `outlineItems`（当前活动标签），按 `level` 缩进，复用 `SidebarOutlinePanel.vue` 的层级视觉。
- 支持搜索过滤、↑↓ 选择、Enter 确认、Esc 关闭、点击选择；选择后回填「记住的位置」。
- 空目录显示「当前文档暂无标题」，并禁用确认。

### 4.2 标题改名自动同步（核心）

**不用 heading id 属性，用「层级路径 + 事务位置映射」做同步**。理由：给 heading 加持久化 id 会改变 Markdown 文本（需要 `{#id}` 之类的语法），直接影响 round-trip 保真与现有折叠键体系，代价远大于收益。

新增扩展 `src/components/Editor/tiptap/extensions/heading-reference.ts`：

1. 插件 state 维护 `Map<pos, { path, text }>`：每个标题在文档中的位置 → 其层级路径与文字。
2. 每次事务 `apply` 用 `tr.mapping.map(pos)` 把旧位置映射到新位置，再读取新位置上的标题节点：
   - 位置仍存在、文字/层级变了 → 记下 `旧路径 → 新路径`；
   - 位置消失（标题被删）→ 只移除记录，不改写引用（引用变成「未找到」，点击时引导重新选择）；
   - 新出现的标题 → 分配新路径。
3. `appendTransaction` 里按「长路径优先」把文档内所有 `headingRef` wikilink 的 target 从旧路径改写为新路径；别名等于旧标题文字时同步改成新文字。
4. 改写时跳过正在源码编辑的 wikilink（`wikilinkEditKey` 标记 editing），避免用户 Ctrl+点击编辑到一半被覆盖；用 `tr.setMeta` 防重入。
5. 位置映射来自 ProseMirror 事务，因此打字、粘贴、撤销、拖拽标题都会自动跟随；不依赖磁盘扫描。

这条链路只改内存中的文档，改动本身走编辑器正常的 `onUpdate` → 序列化 → 脏状态流程，用户撤销一次即可回退整次改名与引用改写。

> 取舍：若标题被外部程序修改（应用未打开），路径文本随文档重新读取而更新，引用里的旧路径不会被自动改写——这种情况下点击引用会进入「未找到 → 重新选择」修复流程。应用内的编辑才是同步覆盖范围。

### 4.3 点击跳转与修复

在 `handleEditorLinkClick()` 里，文件 wikilink 判断之前插入标题引用分支：

1. 识别 `span[data-wikilink]` 的 target 是否以 `#` 开头；
2. 调用 `onHeadingRefJump(target)`（MarkdownEditor 新增回调），按路径在当前文档标题里查找 pos；
3. 找到 → `scrollToPosition(pos)`；未找到 → 打开选择器，选中后把该引用节点替换为新的 target/alias（修复死链）；
4. Ctrl/⌘+点击不做任何拦截，继续交给现有 wikilink 插件进入源码编辑。

### 4.4 数据流向

```
/ 菜单项 ─┐
          ├─► openHeadingRefPicker() ─► HeadingRefPicker.vue（outlineItems 数据源）
工具栏 ───┘                                    │ 选择标题
                                               ▼
                              editor.insertHeadingRef(target, alias)
                                               │ 写入 wikilink 节点 + 立即落库
                                               ▼
                             heading-reference 扩展（改名时自动重写引用）
                                               ▼
                            editor-link-click.ts（点击跳转 / 修复）
```

## 5. 分阶段实施计划

每个阶段的 DoD：`bun run test`、`bun run lint`、`bun run build` 通过；涉及 Markdown 语法的改动补充 round-trip 用例。一次只推进一个阶段，完成后停下确认。

### 阶段 1 — 纯逻辑与语法基础

- 新增 `src/utils/heading-ref.ts`：`encodeRefPath()` / `decodeRefPath()` / `buildHeadingPaths(outline)` / `isHeadingRefTarget()` / `matchHeadingByPath()`，含同名序号与转义。
- 新增 `src/utils/__tests__/heading-ref.spec.ts`，覆盖中文、空格、特殊字符、同名标题、层级路径。
- 扩展 `markdown/__tests__/roundtrip.spec.ts`：`[[#第一章›概述|概述]]` 解析为 wikilink 节点、序列化后原样返回。
- **DoD**：纯函数与 round-trip 全绿，不影响现有文件 wikilink 测试。

### 阶段 2 — 编辑器内交互（跳转 + 自动同步）

- 新增 `extensions/heading-reference.ts` 插件；注册进 `editor-extensions.ts`。
- `editor-link-click.ts` 增加标题引用分支与 `onHeadingRefJump` 回调；`MarkdownEditor.vue` 接线到 `scrollToPosition()`，未找到时发出 `heading-ref-repair` 事件。
- `MarkdownEditor.vue` expose 新增 `insertHeadingRef(target, alias, range?)`：按记忆选区或显式 range 插入节点，并立即序列化落库（与 `applyLink` 同口径）。
- 测试：`tiptap/__tests__/heading-reference.spec.ts`（改名同步、同名标题、撤销、代码块内不改写）、扩展 `editor-link-click.spec.ts`（跳转 / 修复 / Ctrl+点击让位）。
- **DoD**：手写 `[[#...]]` 能点击跳转；改名后引用自动更新；Ctrl+点击仍可编辑源码。

### 阶段 3 — 选择与命令入口

- 新增 `src/components/Editor/HeadingRefPicker.vue`（搜索、键盘导航、层级缩进、定位翻转）。
- `slash-commands.ts` 新增「标题引用（当前文档）」项；`editor-extensions.ts` 增加 `onHeadingRefRequest` 选项并路由；`MarkdownEditor.vue` 接成事件上报。
- `commands/registry.ts` 新增 `editor.headingRef`；`menu-presets.ts` 加入格式菜单；`useCommandDispatcher.ts` 增加 `openHeadingRefPicker` 分支；`Layout/toolbar-defaults.ts` 加入默认布局；`stores/settings.ts` 加 v19 迁移（老用户补按钮）。
- `App.vue` 编排：picker 显隐、锚点坐标、选区快照、插入调用；`useAppEditorState.ts` 的 `AppEditorExpose` 补类型。
- 测试：picker DOM 测试、registry 测试、`useCommandDispatcher.spec.ts` 新命令分支、v19 迁移测试。
- **DoD**：`/引用` 和工具栏按钮都能弹出目录、选择后插入；老用户升级后工具栏出现按钮。

### 阶段 4 — 导出与打磨（可选，视前 3 阶段结果决定）

- HTML / PDF / Word 导出里把标题引用渲染成 `<a href="#slug">`，复用 `utils/heading-id.ts` 的 id 生成规则；长图导出已有 `a[href^="#"]` 处理，可直接受益。
- 引用 hover 提示显示完整层级路径；未解析引用给出浅色下划线提示。
- 更新 `CHANGELOG.md`、`README.zh-CN.md` 与 `docs/ARCHITECTURE.md` 的相关条目。
- **DoD**：导出的 HTML 中引用可点击跳转；文档同步更新。

## 6. 测试策略

| 层次 | 覆盖点 |
| --- | --- |
| 纯函数 | 路径编码/解码、转义、同名序号、按路径查找标题 |
| Markdown round-trip | 标题引用原样往返；与文件 wikilink、代码块共存 |
| ProseMirror 插件 | 改名同步、层级变化、撤销、删除标题、同名标题、编辑中的 wikilink 不被覆盖 |
| 点击行为 | 跳转调用、未找到时修复、Ctrl+点击让位给源码编辑 |
| 组件 / 命令 | picker 搜索与键盘操作；命令分发、工具栏迁移、菜单项存在 |

## 7. 风险与规避

| 风险 | 规避 |
| --- | --- |
| 给 heading 加 id 污染 Markdown | 明确不采用；用层级路径 + 事务位置映射实现同步（§4.2） |
| 用户逐字改名导致引用频繁重写 | 改写合并在 `appendTransaction` 内完成，同一事务一次改完；跳过正在编辑的 wikilink |
| 同名标题定位歧义 | 路径带 `@n` 序号；选择器展示时隐藏序号、只在源码里保留 |
| 标题文字含分隔符 | 统一由 `heading-ref.ts` 转义，不散落在各调用点 |
| 老用户工具栏没有新按钮 | v19 迁移按命令 id 去重插入，不重置用户自定义布局 |
| 插件改写导致撤销栈错位 | 改写与用户编辑在同一事务链；测试覆盖一次撤销回到改名前 |
| 外部程序改标题导致死链 | 点击未解析引用时打开选择器重新绑定，不静默改写磁盘文件 |

## 8. 本期不做

- 不新增独立的 `headingRef` ProseMirror 节点或新的 Markdown 语法。
- 不生成 / 持久化标题 id，不改 heading 节点 schema。
- 不做跨文件的标题引用（需求限定「当前文档」）；跨文件仍用普通 wikilink。
- 源码模式下不提供目录选择器（大纲来自编辑器实例，源码模式下不存在）。
- 不在应用关闭时扫描外部修改并自动改写引用。

---

**下一步**：确认本方案后，从阶段 1（纯逻辑与语法基础）开始实施，每个阶段完成后停下展示结果并等待确认。
