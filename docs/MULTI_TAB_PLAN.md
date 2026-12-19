# 多标签页功能开发规划

> **已被 `docs/MULTI_TAB_DEV_PLAN.md` 取代实施**（2026-12-12）。本文保留为背景调研与现状盘点。
> 主要差异：第 2.2 节的「单实例 + 重挂载」方案已废弃，改为**多实例 keep-alive**（用户要求撤销栈跨标签保留）；
> `tab.jump1..9` 的 `Mod-1`…`Mod-9` 与一级～六级标题快捷键冲突，改为默认不绑键；
> 「关闭文件夹」需关闭全部标签。以新文档为准。

状态：已实施并随 v2.4.0 发布（多标签页以 `docs/MULTI_TAB_DEV_PLAN.md` 为准）；本文保留为背景调研与现状盘点，对应 `docs/ROADMAP.md` P7「文档组织」。
范围：多**文档**标签页；每个标签独立维护路径/内容/脏标记、光标与滚动位置、大纲与视图状态；标签顺序和活动标签在重启后恢复，未保存内容不丢失。

## 1. 背景与现状约束

当前应用是严格的单文档模型，打开新文件会替换当前文档并先弹「放弃更改」确认：

- `src/stores/file.ts:3-22` 只有一个 `currentFile: FileState` 和一个全局 `hasUserEdit`；`setContent` 仅在 `hasUserEdit` 为真时标脏（`file.ts:50-56`）。
- `src/App.vue:547` 用 `:key="fileStore.currentFile.path || 'new-' + newDocSeq"` 让 `MarkdownEditor` 在切换文档时重挂载；`MarkdownEditor.vue:674-690` 卸载时会 `debouncedUpdate.cancel()`，300ms 内的未落库编辑会被丢弃，滚动位置、搜索框、撤销栈也一并丢失。
- `MarkdownEditor.vue:153-160` 只接收 `initialContent` / `initialLine`，回写内容走 `fileStore.currentFile`（417、434-441 行），`update` 事件不携带文档标识。
- `useAppEditorState.ts:37-74` 的 `editorRef` / `stats` / `outlineItems` 是全局单实例；`useAppUiState.ts` 的 `isSourceMode` 与 `useImagePreview.ts` 的 `activeViewMode` 也是全局单值。
- 保存、自动保存、冲突检测、外部变更同步都只针对 `currentFile.path`（`useDocumentSession.ts:214-245,293-365`）。
- 窗口关闭只检查并保存一个脏文档（`useAppWindowSession.ts:74-98`），启动/拖入多路径只取 `paths[0]`（`useAppWindowSession.ts:66-72`）。
- 命令、菜单、快捷键全链路以“当前文档”为前提：`useCommandDispatcher.ts:16-52,110-210`、`commands/registry.ts`、`src-tauri/src/menu.rs:135-162`，目前没有关闭标签、切换标签命令，也没有 `Mod-w` 绑定。
- 持久化设施：主设置经 `stores/settings.ts` 300ms 防抖写入 `write_app_settings_command`（Rust 侧 `serde_json::Value`，加字段无需改 Rust）；`history.json` 是有类型的容器（`services/tauri/history-store.ts:21-26`），新增字段**必须**同步改 Rust `AppHistoryContainer`。按工程标准，运行时状态不应塞进 settings store（`ENGINEERING_STANDARDS.md:115`）。
- 折叠标题状态按路径持久化在 `history.json`（`stores/foldedHeadings.ts`），未保存文档（path 为 null）不持久化；这是多标签下需要单独处理的特例。

## 2. 总体设计决策

1. **新建 `src/stores/tabs.ts` 作为唯一文档真相源**，`tabs: TabState[]`（数组顺序即标签顺序）+ `activeTabId`。`src/stores/file.ts` 降级为「活动标签的投影层」：保留 `currentFile` / `hasUserEdit` 的现有读写 API，内部委托给 tabs store，使编辑器、AI、导出等几十处调用点无需一次性重写；后续再逐步迁移到直接读取 `activeTab`。投影层的 `setContent` / `markUserEdit` / `setFile` / `markSaved` / `reset` 全部作用于活动标签，防止旧代码误改全局状态。
2. **同一时刻只挂载一个编辑器实例**，切换标签时先 flush 待写回内容、保存快照，再用 tab id 作为 `:key` 重挂载，挂载后恢复光标、滚动、视图状态。这样避免多个 ProseMirror 实例的内存与焦点竞争；代价是**撤销栈不跨切换保留**（本期明确记为已知限制，若后续需要再做 keep-alive 隐藏编辑器方案）。
3. **状态快照与 UI 状态解耦**：文档内容/脏标记/编码/mtime 属于标签；折叠标题沿用路径键持久化；搜索框内容、撤销栈属于编辑器实例，可在切换时只保存搜索关键词/替换词，其余不承诺恢复。
4. **所有文件操作以 tabId 为参数**，但这层通过「默认取 activeTabId」兼容现有零参调用。重复打开同一路径时激活已有标签并可选从磁盘刷新，不重复建标签。

## 3. 状态模型

建议的 `TabState`（`src/stores/tabs.ts`）：

| 字段 | 说明 |
| --- | --- |
| `id` | 稳定 UUID；未保存文档 save-as 后 id 不变，只改 path |
| `path: string \| null` | null 表示未命名缓冲区；`suggestedDir` 按标签保存 |
| `content` | 当前编辑器内容（序列化后的 Markdown） |
| `baseline` | 载入/上次保存时的内容，用于精确判断脏状态，替代全局 `hasUserEdit` 猜测 |
| `isDirty` / `hasUserEdit` | 保留兼容字段；新逻辑优先用 `content !== baseline` |
| `lastModifiedTime` / `language` / `encoding` / `encodingResolved` | 从原 `FileState` 平移，按标签独立 |
| `cursor: { line, col }` / `scrollTop` | 切换标签时保存、恢复 |
| `outline: OutlineItem[]` / `activeOutlinePos` / `wordCount` | 按标签缓存，避免切换后大纲面板空白闪烁 |
| `view: { isSourceMode, viewMode, imagePreviewUrl? }` | 从全局 UI 状态下沉到标签；图片预览属于标签 |
| `search: { query, replace, useRegex, caseSensitive }` | 可选恢复项，与 `useEditorSearch` 对齐后落地 |
| `loading` | 该标签是否正在读盘，防止切换竞态覆盖内容 |

Store actions 至少包含：`openOrActivate(path)`、`createUntitled(dir)`、`close(id)`（返回是否取消）、`activate(id)`、`move(from, to)`、`updateContent(id, content)`、`markSaved(id, mtime)`、`updateCursor(id, cursor)`、`updateScroll(id, top)`、`updateOutline(id, payload)`、`setView(id, patch)`、`markEncodingResolved(id, encoding)`、`resolvePath(id, oldPath, newPath)`、`dropPath(path)`、`snapshot()` / `restore(session)`。

不变量（写单测锁定）：id 唯一；同一 `path` 最多一个标签；活动标签关闭后自动选中相邻标签，全部关闭时保持一个空白“未命名”标签；`isDirty` 与 `content !== baseline` 一致；活动 tabId 永远有效。

## 4. 编辑器切换协议（核心风险点）

- `MarkdownEditor.vue` 新增 props：`initialScrollTop`、`initialSearchState`；`initialLine` 继续复用。
- 新增 `defineExpose`：`flushUpdate()`（调用 `debouncedUpdate.flush()`）、`getScrollTop()` / `setScrollTop(top)`、`getSearchState()`。切换前由 App/标签编排层调用 `flushUpdate()` → 读取滚动/搜索 → 写入标签快照 → 再改 `activeTabId`；顺序不能颠倒，否则卸载时 `cancel()` 会丢编辑。
- `update` 事件 payload 增加 `tabId`（或由包裹组件注入），`handleEditorUpdate` 忽略非活动标签的迟到事件，防止重挂载竞态污染当前标签。
- 编辑器挂载后 `nextTick` 恢复 `scrollTop` 与搜索状态；`pendingCursorLine` 改为按标签存取，源码模式/阅读模式互切仍复用现有逻辑。
- 折叠标题：`heading-fold.ts` 以路径为 key 恢复；未命名标签的折叠状态补一个按 tabId 的内存态，save-as 时迁移到新路径；本期只需保证切换不丢，不强制跨重启恢复未命名缓冲区的折叠。

## 5. 文件操作、保存与窗口生命周期

- 打开：侧栏/命令面板/最近文件/wikilink/拖入文件 → `tabs.openOrActivate(path)`；只在目标标签非脏或用户确认后才用磁盘内容刷新；一次拖入多个路径依次建标签（替换 `paths[0]` 限制）。
- 关闭：`requestCloseTab(id)` 只检查该标签是否脏，弹「保存 / 放弃 / 取消」；`file.saveAll`、`file.closeOtherTabs` 按同样规则逐个处理。
- 保存：`saveTab(id)` 复用 `persistDocument` 的编码询问与 mtime 冲突检测，防重入锁从全局改为按 tabId；save-as 成功后把 tab 的 path/suggestedDir/baseline 更新并通知最近文件与工作区。
- 自动保存：定时器扫描**所有** `isDirty && path` 的标签逐个保存，状态提示聚合为「已自动保存 N 个文件」。
- 工作区变更：`handleWorkspaceChange` 的 `payload.paths` 与所有标签 path 求交；`remove` 时把命中标签标记为「文件已删除」（保留缓冲区并提示，不静默重置）；`modify` 时只对未脏标签重载。应用内重命名/删除由 `useWorkspaceSession.ts:196-219` 改为遍历全部标签调用 `resolvePath` / `dropPath`。注意外部 rename 在 watcher 中表现为 remove+create，不能可靠推断新路径，需在 UI 上提示用户重新打开。
- 窗口关闭/退出：`useAppWindowSession` 的 options 改为 `getDirtyTabs()` / `saveAll()`；关闭时列出所有脏标签名，提供「全部保存 / 全部放弃 / 取消」；保存失败一律阻止销毁窗口。启动打开请求不再只取第一个路径。
- AI Dock / 导出 / 标题栏：改用活动 tabId 对应的 path 与 editorRef；标题显示活动标签的「文件名●」，窗口标题同理。

## 6. UI 与命令集成

- 新增 `src/components/Editor/TabBar.vue`，放在 `TitleBar` 与三栏工作区之间：每项显示文件名（未命名标签显示“未命名”）、脏标记圆点、关闭按钮；支持中键关闭、拖拽排序、横向溢出滚动；聚焦模式可隐藏标签栏以保持沉浸。
- 命令与入口（全部先注册到 `src/commands/registry.ts`，再同步 `src-tauri/src/menu.rs` 文件菜单、`WINDOW_TITLEBAR_MENUS`、`useCommandDispatcher.ts` 的 switch）：
  - `file.closeTab`（默认 `Mod-w`）、`file.closeOtherTabs`、`file.saveAll`（`Mod-Alt-s`）
  - `tab.next`（`Mod-Tab`）、`tab.previous`（`Mod-Shift-Tab`）、`tab.jump1`…`tab.jump9`（`Mod-1`…`Mod-9`）
- 快捷键约束：`Mod-w` 在 macOS 习惯上是关窗口，需在 `useAppDomEvents.ts` 拦截并在 `useAppWindowSession` 区分「关标签」与「关窗口」；`registry.spec.ts:48-72` 的菜单/快捷键归属约束必须继续通过。
- `CommandPalette` 文件模式打开文件时走新的 `openOrActivate`；可增加「标签」模式搜索已打开标签（可选，P3）。

## 7. 会话持久化（重启恢复）

- 不复用 settings store；新增 Rust 领域模块 `src-tauri/src/commands/session.rs`，将会话写到配置目录下的 `sessions/<window-label>.json`（main 与 main-N 各自独立，避免多窗口互相覆盖），命令：`read_session` / `write_session`，DTO 与错误沿用 `AppError`（`ENGINEERING_STANDARDS.md:18-28`）；前端经 `src/services/tauri/session.ts` 封装并配契约测试。
- 写入内容：窗口内 tabs 的顺序、activeTabId、每个标签的 `{ id, path, cursor, scrollTop, view, 折叠/搜索状态 }`。**只有 path 为 null 或 isDirty 的标签才写入 content 快照**（已有磁盘文件的内容仍以磁盘为准），并保存快照对应的 mtime/编码，用于重启时识别「磁盘已被外部改动」。
- 恢复流程：`settingsStore.init()` 之后、编辑器初次渲染之前读取会话；有 path 的标签重新 `openDocument` 校验存在性：存在且 mtime 未变 → 恢复，`isDirty` 标签用会话快照覆盖并保留脏标记；mtime 变化 → 只恢复标签骨架并提示用户内容已变更；文件丢失 → 转成未保存缓冲区并提示。无快照的普通标签按磁盘内容载入。恢复失败不能阻塞启动。
- 写入时机：标签状态变化后 500ms 防抖；窗口关闭拦截里 `await writeSession()` 后再 destroy；切换标签的快照先落内存再走防抖，保证退出瞬间不丢。

## 8. 分阶段实施与验收

**阶段 0：状态模型与兼容层（先合入，用户不可见）**
- 新建 tabs store + file store 投影 + 单测；接入活动标签切换但不改 UI。
- 验收：现有全部测试与构建通过，打开文件/新建/保存/自动保存行为不变。

**阶段 1：标签栏与切换（核心体验）**
- TabBar、切换协议（flush/快照/恢复）、大纲与状态栏按标签缓存、视图模式下沉。
- 验收：多文档来回切换后内容、光标、滚动、大纲、源码/阅读模式不串不乱；300ms 内输入立即切标签不丢字。

**阶段 2：完整文件生命周期**
- 关闭/关闭其他/全部保存、save-as 保持 tabId、重命名/删除/外部变更遍历所有标签、启动多路径全开。
- 验收：脏标签关闭有确认；外部删除不静默丢缓冲区；两个标签指向同一路径时打开只激活一个。

**阶段 3：持久化与窗口生命周期**
- session Rust/TS 链路、窗口关闭多脏标签确认、崩溃/重启恢复。
- 验收：打开 A、B 并修改 B 不保存，重启后顺序/活动项/光标/未保存内容全部恢复；多窗口会话互不覆盖。

**阶段 4：命令、菜单、快捷键与文档收尾**
- registry / 原生菜单 / HTML 标题栏菜单 / 快捷键设置、命令面板标签模式（可选）、文档同步。
- 验收：lint、build、test 全绿；`ARCHITECTURE.md`、`ENGINEERING_STANDARDS.md`、`README*` 与 `ROADMAP.md` P7 条目同步更新。

## 9. 测试清单

- tabs store 单测：去重、排序、关闭活动项、脏状态与 baseline、投影层读写一致性。
- 切换协议单测：flush 后再快照、迟到 update 被忽略、光标/滚动恢复。
- session 服务契约测试：错误映射、payload 解析；Rust 侧 session 读写与旧文件兼容测试。
- session composable 测试：打开/保存主路径、关闭与冲突分支、多脏标签窗口关闭。
- workspace 多标签测试：rename/delete/watch 命中多个标签。
- registry contract 测试：新命令唯一性、菜单归属、快捷键归属。
- 端到端人工回归：macOS 原生菜单与 Win/Linux HTML 标题栏都要走一遍新建→打开→切换→保存→关闭→重启恢复。

## 10. 风险与待定项

- 撤销栈不跨标签保留（本期接受）；若用户强需求，阶段 1 后改为 keep-alive 多编辑器实例方案，成本和内存占用显著上升。
- 大量未保存缓冲区会让 session 文件变大；设置单缓冲区上限（例如 2MB）与总 session 上限，超出只保留路径骨架并提示。
- 自动保存开启时多标签并发保存与 mtime 冲突：保存队列按标签串行，冲突对话框一次只问一个标签。
- 外部 rename 无法可靠映射新路径，恢复策略以「保留缓冲区 + 提示」为准，不做猜测性重写。
- 实施前应确认：是否需要「同路径多视图」（同一文件开两个标签分别看不同位置）。当前设计按路径去重，若需要则标签身份改为 path+视图序号。
