# 顶部工具栏规划（支持分组 + 可自定义 + 可显隐）

更新时间：2026-12-17（已随 v2.4.0 发布；「格式 / 表格」应用菜单与图标统一在 v2.5.1 补齐）

## 需求确认

- 在顶部（TitleBar 之下、TabBar 之上）增加一条工具栏。
- 工具栏按**分组**组织按钮（文件 / 编辑格式 / 标题 / 列表块级 / 视图 / AI）。
- 用户可**自定义**：增删按钮、调整组内顺序、新建分组、重命名分组、拖拽排序。
- 工具栏本身可**显示 / 隐藏**（设置项 + 标题栏按钮 + 快捷键三条入口，隐藏后仍可唤回）。

## 现状与复用点

| 事实 | 来源 | 对本特性的意义 |
|---|---|---|
| 顶部已有 TitleBar（Mac 系统菜单栏，Win/Linux HTML 菜单 + 中央文件名 + 右侧窗口控制） | `src/components/Layout/TitleBar.vue` | 工具栏插在 TitleBar 与 TabBar 之间；窗口控制按钮留在 TitleBar 不动 |
| 66 个命令已注册，含 id / title / icon / group / defaultShortcut / menuSection | `src/commands/registry.ts` | 工具栏按钮直接由命令注册表派生，不重复定义动作 |
| `GROUP_LABELS` 已有 11 个分组中文名 | `src/commands/registry.ts` | 分组标签直接复用 |
| 命令分发链路：registry → `useCommandDispatcher` → App 编排 | `src/composables/useCommandDispatcher.ts` | 工具栏按钮点击与快捷键、菜单、命令面板**完全同源**，不新增动作定义 |
| 设置走 Pinia store + `configVersion` 迁移（如 v10→v12） | `src/stores/settings.ts` | 自定义布局持久化沿用同一套机制 |
| PanelToggleButtons 已有 4 个图标按钮（源码/聚焦/侧栏/大纲） | `src/components/Layout/PanelToggleButtons.vue` | 工具栏显隐按钮样式直接沿用 |
| TabBar 有 HTML5 拖拽范式（dragIndex/dragOverIndex + dataTransfer 兜底） | `src/components/Editor/TabBar.vue` | 工具栏拖拽复刻该模式，Tauri webview 兼容性已验证 |
| 设置面板为侧边导航多页签结构 | `src/components/Settings/SettingsModal.vue` | 新增「工具栏」设置页签 |

## 总体设计

```
命令注册表（COMMANDS，唯一动作源）
        │
        ▼
useToolbarGroups（纯逻辑：默认布局派生 + 持久化布局合并 + 增删排序）
        │
        ▼
EditorToolbar.vue（渲染：分组行 + 拖拽 + 「更多」溢出 + 自定义入口）
        │ 点击 ──► executeCommand(id, 'ui')   ← 与快捷键/菜单/命令面板同一条分发链
        │
        ▼
settings.toolbarLayout（持久化：分组顺序、成员顺序、分组名）
settings.toolbarVisible（持久化：工具栏显隐）
```

**核心原则：工具栏不持有任何业务逻辑。** 所有动作仍由命令注册表定义，工具栏只是「命令的可视化编排层」——这也是「自定义」能成立的前提：增删按钮 = 增删命令引用，不产生第二份动作定义。

## 数据模型

### 设置项（`src/stores/settings.ts`）

```ts
/** 自定义工具栏布局：分组顺序 + 每组按钮顺序；缺失/为空时回退内置默认布局 */
toolbarLayout: ToolbarLayout;
/** 顶部工具栏是否显示（默认显示） */
toolbarVisible: boolean;
```

```ts
export interface ToolbarButtonRef {
  commandId: string;
}
export interface ToolbarGroupDef {
  id: string; // 'default-file' | 用户新建分组 'custom-<ts>'
  name: string;
  /** inline（默认）平铺一排按钮；menu 折叠成一个下拉菜单按钮 */
  kind?: 'inline' | 'menu';
  /** 菜单型分组的按钮图标（如「格式」Aa、「表格」▦） */
  icon?: string;
  buttons: ToolbarButtonRef[];
}
export type ToolbarLayout = ToolbarGroupDef[];
```

- 命令被删除时渲染层过滤孤儿引用；用户把命令移出工具栏不删命令本身。
- `CURRENT_CONFIG_VERSION` 12 → 13 → 14 → 15 → **16**。v13 补 `toolbarVisible` 与空 `toolbarLayout`；v14 补 `toolbarIconSize`；v15 把格式 / 表格类按钮从工具栏摘除；v16 移除 v15 曾追加的菜单型分组（格式 / 表格改由应用菜单承载，见下）。

### 默认布局（纯常量，`src/components/Layout/toolbar-defaults.ts`）

默认布局 = 用户日常用下来的那份布局，三个平铺分组，**不含**菜单型分组：

| 分组 | 形态 | 默认按钮 |
|---|---|---|
| 文件 | inline | 新建 / 打开文件夹 / 保存 / 导出 PDF（4） |
| 编辑 | inline | 撤销 / 重做 / 查找 / 替换 / 跳转行 / 剪切 / 复制 / 粘贴 / 纯文本粘贴（9） |
| 格式 | inline | 粗体 / 斜体 / 删除线 / 高亮 / 行内代码 / 代码块 / 引用 / H1–H3 / 普通段落（11） |

「格式」分组只收高频项，完整命令集（含列表、H4–H6）在应用菜单里，需要的话从命令库拖进工具栏即可。

「格式」「表格」不是工具栏分组，而是**应用菜单**（顶级菜单）：

| 菜单 | 承载内容 | 实现 |
|---|---|---|
| 格式 | 行内格式（含链接）→ 标题 → 列表 → 块级元素（18 项，中间插分隔线） | `menu-presets.ts` 的 `FORMAT_APP_MENU_ITEMS`，Windows/Linux 走 `WINDOW_TITLEBAR_MENUS`，macOS 走 `src-tauri/src/menu.rs` |
| 表格 | 列操作 → 行操作 → 表头 → 列对齐 → 合并 / 拆分（14 项） | `TABLE_APP_MENU_ITEMS` + `TABLE_MENU_ITEMS` |

菜单型分组能力（`kind: 'menu'`）仍保留：用户可自行把某个分组折叠成下拉，`ToolbarMenuButton.vue` 继续支持，但默认布局不用它。

「导出」「帮助」类命令不进默认工具栏（走菜单/面板），但用户可手动加入——**自定义范围 = 全部命令子集**，不设白名单。

### v15 / v16 迁移

- **v15**：把属于 `format | heading | list | block | table` 命令组的按钮从平铺分组摘除，其余分组原样保留；空布局保持为空（继续回退默认）。
- **v16**：删除 id 为 `default-format` / `default-table` 的菜单型分组（v15 曾生成），用户自建的菜单分组不受影响。

### 应用菜单的表格可用态

判定源与悬浮菜单的表格工具条完全一致（`canRunTableCommand`）：

- 光标不在表格内 → 整组置灰（`tableMenuEnabledState` 返回全 false，不逐项跑模拟）。
- **合并**：仅当单元格矩形选区成立（跨行或跨列）时可用。
- **拆分**：仅当当前单元格带 `colspan` / `rowspan` 时可用。
- 链路：`MarkdownEditor` 在 `onSelectionUpdate` 里随 `update` payload 上报 `tableMenu: Record<commandId, boolean>` → `App.vue` 按标签缓存 → 标题栏 HTML 菜单置灰（Windows/Linux），同时 80ms 合并去重后 `sync_table_menu_state` 通知 macOS 原生菜单逐项 `set_enabled`。

## 纯逻辑层：useToolbarGroups

位置：`src/composables/useToolbarGroups.ts`，全部为纯函数（输入 settings.customShortcuts / toolbarLayout，输出渲染结构），可单测。

- `resolveGroups(layout, customShortcuts)`：合并默认布局与持久化布局 → 过滤无效命令引用（命令不存在 / 无图标且不可展示）→ 生成 `{ id, name, buttons: ResolvedButton[] }`，按钮携带 title/icon/快捷键展示串。
- `moveButton(layout, { groupId, fromIndex, toIndex })` / `moveGroup(layout, { from, to })`：拖拽落点换算，返回新布局。
- `addButton(layout, commandId, groupId?)` / `removeButton(layout, commandId)`：出入工具栏。
- `createGroup(layout, name, kind?, icon?)` / `renameGroup(layout, id, name)` / `setGroupKind(layout, id, kind, icon?)` / `setGroupIcon(layout, id, icon)` / `removeGroup(layout, id)`：分组管理，删除分组时组内按钮一并移除（命令不删除，回到命令库可再次添加）。
- `exportLayout` / `importLayout`（JSON 校验，失败整体取消，保留 `kind` / `icon`）。

## 组件结构

```
src/components/Layout/
├── EditorToolbar.vue          # 工具栏根：分组行渲染（按 kind 分派）+ 拖拽编排 + 「更多」溢出 + 自定义入口 + 菜单展开互斥
├── ToolbarGroup.vue           # 平铺分组：按钮序列 + 左侧分隔线（drop 目标）
├── ToolbarMenuButton.vue      # 菜单型分组：图标 + 名称 + ▾，下拉按命令分组分段，表格项按 isInTable 置灰
├── ToolbarButton.vue          # 按钮：仅图标 + tooltip（标题 + 快捷键）+ 拖拽源 + 禁用态 + 大小两档
└── ToolbarCustomizeModal.vue  # 自定义弹窗（当前落在设置面板 ToolbarSettingsPanel.vue）：命令库 + 分组管理 + 导入导出
```

交互细节：

- **拖拽**：组内排序、跨组移动、分组整体重排，复刻 TabBar 的 `dragIndex/dragOverIndex` + `dataTransfer.setData` 兜底；落点显示插入指示线。
- **溢出**：窗口窄时分组合并进「更多 ▾」下拉（分组标题保留，菜单型分组展开其按钮），不发明横向滚动。
- **禁用态**：`editor.scope` 命令在图片标签/源码模式下置灰（分发器已有 `canRunEditorShortcut` 判定，UI 同步呈现）。
- **表格菜单可用态**：编辑器通过 `update` payload 上报 `inTable` 与 `tableMenu`，`App.vue` 按标签缓存；工具栏的自定义菜单分组仍按 `isInTable` 弱化，应用菜单的「表格」组按 `tableMenu` 逐项置灰。
- **快捷键展示**：按钮 tooltip 显示 `formatShortcutDisplay`，与标题栏菜单一致；菜单项右侧同样显示快捷键。
- **「更多」菜单**：除溢出分组外，内含「隐藏工具栏」「自定义工具栏…」入口。

## 显隐控制（可显示 / 可隐藏）

**设置项** `toolbarVisible`（默认 `true`，持久化，重启保持）。

| 入口 | 位置 | 说明 |
|---|---|---|
| 设置开关 | 设置面板「工具栏」页签 | 勾选框「显示顶部工具栏」 |
| 标题栏按钮 | `PanelToggleButtons` 旁新增一个开关按钮 | **永远在 TitleBar**，工具栏隐藏后仍可唤回；图标随状态切换，title 提示「隐藏工具栏 / 显示工具栏」 |
| 工具栏内菜单 | 「更多」下拉 →「隐藏工具栏」 | 从工具栏内部直接关掉 |
| 命令 + 快捷键 | `view.toggleToolbar`，`Mod-Shift-t`（已核对无冲突） | 命令面板可检索 |

**布局规则**（`App.vue`）：

- 工具栏行 `v-if="settings.toolbarVisible && !settingsStore.isFocusMode"`，位于 TitleBar 与 TabBar 之间；隐藏即不渲染，TabBar 自然上移。
- 聚焦模式下强制隐藏（工具栏是编辑干扰项，与 TabBar 现有处理一致）；退出聚焦按设置项恢复。

## 命令与分发改动

`src/commands/registry.ts`：

- 新增 `view.toggleToolbar`（标题「显示/隐藏工具栏」，scope app，group view，menuSection view，palette true，defaultShortcut `Mod-Shift-t`）。
- 挂进 `WINDOW_TITLEBAR_MENUS`「视图」菜单（`view.toggleSourceMode` 附近）。

`src/composables/useCommandDispatcher.ts`：新增 `toggleToolbar` 选项 + case。

`src/App.vue`：

- 传入 `toggleToolbar: () => settingsStore.updateSetting('toolbarVisible', !settings.value.toolbarVisible)`。
- 模板插入 `<EditorToolbar v-if="…" @execute="(id) => executeCommand(id, 'ui')" />`（与命令面板同一条分发链）。

## 设置面板

`src/components/Settings/SettingsModal.vue` 新增页签「工具栏」：

- 开关：显示顶部工具栏（绑 `settings.toolbarVisible`）。
- 按钮：「自定义工具栏…」→ 打开 `ToolbarCustomizeModal`。
- 「恢复默认布局」按钮（二次确认，复用 `confirm` 对话框范式）。

`ToolbarCustomizeModal` 内容：

- 左：当前布局（可拖拽编排，同工具栏拖拽逻辑）。
- 右：命令库（按 registry group 折叠 + 搜索 + 「已添加/未添加」标记），双击或拖入添加。
- 分组管理：新建 / 重命名 / 删除（删除回池不丢命令）。
- 导入 / 导出布局 JSON（走 `save`/`open` 对话框，与快捷键导入导出同范式）。

## 测试

- `src/composables/__tests__/useToolbarGroups.spec.ts`（新增）：默认布局派生、持久化合并、孤儿过滤、组内/跨组移动、增删按钮、分组增删改名、导入导出往返。
- `src/stores/__tests__/settings.spec.ts`（更新）：迁移期望版本 14；v12 旧配置补 `toolbarVisible: true` 与空 `toolbarLayout`，v13 旧配置补 `toolbarIconSize: 'small'`。
- 手动验收清单：拖拽排序 / 组内移动 / 跨组移动 / 新建分组 / 删除分组按钮回命令库 / 窄窗溢出 / 源码模式禁用态 / 三条显隐入口一致性 / 重启持久化 / 旧配置升级不丢设置。
- 回归：`bun run lint && bun run test` 全绿；`bun run build` 类型检查通过。

## 文档同步

- `docs/ROADMAP.md`：P4 新增条目。
- `docs/ARCHITECTURE.md`：组件结构补 `src/components/Layout/` 工具栏族。
- `CHANGELOG.md`：已在 v2.4.0 段记录本特性。
- `AGENTS.md`：What lives where 补一行工具栏说明。

## 实施分期

| 阶段 | 内容 | 产出 |
|---|---|---|
| 1 | 设置项 + v13 迁移 + `view.toggleToolbar` 命令与分发 + 显隐入口（标题栏按钮 + 布局占位） | 显隐可用，布局为空 |
| 2 | `useToolbarGroups` 纯逻辑 + 单测 | 逻辑层完成，可单测验证 |
| 3 | `EditorToolbar` 组件族 + 拖拽 + 溢出 + `App.vue` 接线 | 完整渲染与交互 |
| 4 | 设置面板页签 + `ToolbarCustomizeModal` + 导入导出 | 自定义闭环 |
| 5 | 文档 + CHANGELOG + 全量回归 | 可发布 |

## 风险与对策

| 风险 | 对策 |
|---|---|
| Tauri webview HTML5 拖拽不稳定 | 复刻 TabBar 已验证范式（dataTransfer 兜底）；必要时降级为「编辑模式点击上下移」 |
| 窄窗溢出体验差 | 分组折叠进「更多」下拉，不引入横向滚动 |
| 命令 id 演进导致布局里孤儿引用 | 渲染层过滤 + 自定义弹窗显示「引用失效」提示；导入时校验 |
| 与聚焦模式/源码模式交互 | 聚焦强制隐藏；源码模式仅 `app.scope` 命令可点，editor 命令置灰 |
| 拖拽与点击误触 | 拖拽阈值判定（移动 >4px 才算拖），沿用 TabBar 手感 |
