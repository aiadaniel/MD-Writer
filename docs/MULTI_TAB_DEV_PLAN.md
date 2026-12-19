# 多标签页开发计划（可执行版）

状态：已实施并随 v2.4.0 发布（P0–P4 全部完成；手工验收随版本发布完成）
关系：本文是 `docs/MULTI_TAB_PLAN.md` 的可执行版本，**在架构决策上取代其第 2.2 节**。
对应路线图：`docs/ROADMAP.md` P7「文档组织 → 多标签页」。

## 实施进度

| 阶段 | 状态 | 落地内容 |
| --- | --- | --- |
| P0 状态模型与投影层 | ✅ 2026-12-12 | 新增 `src/stores/tabs.ts`（TabState / actions / 不变量 / snapshot / restore）、`src/stores/__tests__/tabs.spec.ts`（38 例）；`src/stores/file.ts` 改为活动标签投影层；`MarkdownEditor` 挂载时把序列化结果同步为 `baseline`。全量 `test` 697 通过，`lint` / `build` 全绿 |
| P1 标签栏 + keep-alive | ✅ 2026-12-12（随 v2.4.0 发布） | 新增 `TabBar.vue`（脏点 / 中键关 / 拖拽排序 / 溢出滚动 / `+` 新建）；`App.vue` 编辑器区改 `v-for` 标签面板 + `visibility/inert` 隐藏，实例存 `Map<tabId, AppEditorExpose>` 并派生 `activeEditorRef`；`MarkdownEditor` 加 `tabId` prop、读写 `tabs`、新增 `flushUpdate/getScrollTop/setScrollTop/setCursorLine`，卸载前 flush；`isSourceMode` 下沉到标签；`useImagePreview` 改标签级视图态；`useAppEditorState` 接受外部 editorRef；`useAppUiState` 移除 `isSourceMode` |
| P2 文件生命周期 | ✅ 2026-12-12 | 随 P1 落地：`openDocumentWithPrompt` 同路径去重 / 脏标签不刷新 / 空白标签顶替；`requestCloseTab`（脏标签三按钮确认）、`closeOtherTabs`、`closeAllTabs`（关闭文件夹）、`saveAllTabs`、`saveTab`（按标签防重入）；自动保存扫全量脏标签；`handleWorkspaceChange` 多标签、删除保留缓冲区、外部修改只重载干净标签；窗口关闭按多脏标签确认；启动与拖入多路径全开；`renameEntry` → `tabs.resolvePath`（含目录内标签）、`deleteEntry` → `tabs.dropPath`。补完：**独立图片标签**（`useImagePreview` 改 `createImageTab`、同图去重、超限提示，图片标签不挂载编辑器实例）、**foldedHeadings 路径迁移**（`migratePath`，另存为与重命名都搬） |
| P3 会话持久化 | ✅ 2026-12-12 | Rust `commands/session.rs`（`read_session` / `write_session` / `clear_session`，`~/.md-writer/sessions/<label>.json`，label 消毒、原子写、损坏 JSON 返回 Null，9 个单测）；`services/tauri/session.ts`（`parseSession` 防御式解析 + 8 个契约测试）；`composables/useTabsSession.ts`（恢复顺序先于启动参数、恢复期禁写、脏标签用快照、缺文件标 `fileDeleted` 并汇总提示、500ms 防抖 + 15s 保底 + 关窗口前 flush，7 个单测）；`useAppWindowSession` 接入 `restoreSession` / `flushSession` |
| P4 命令 / 菜单 / 文档 | ✅ 2026-12-12 | registry 新增 `file.saveAll`(⌘⌥S) / `file.closeTab`(⌘W) / `file.closeOtherTabs` / `tab.next`(⌘⇧]) / `tab.previous`(⌘⇧[) / `tab.jump1..9`（无默认快捷键）；`WINDOW_TITLEBAR_MENUS` 与原生 `menu.rs` 同步（`⌘W` 语义：只剩一个空白标签时返回 false 让 ⌘W 回退关窗口）；dispatcher 新增分支与 jump 序号解析；`registry.spec.ts` 补唯一性/菜单归属/无 Mod-数字冲突断言；`ARCHITECTURE.md`（Tabs / Session / 标签切换与编辑器实例 / 会话恢复 / 已知限制）、`ROADMAP.md` P7 勾选、中英 README 功能列表 |


相对原规划的实质变更（经代码核对与需求确认）：

| 项 | 原规划 | 本计划 | 原因 |
| --- | --- | --- | --- |
| 编辑器实例 | 同一时刻只挂载一个，用 tab id 作 `:key` 重挂载 | **每个标签一个常驻实例（keep-alive 多实例）** | 用户要求撤销栈跨标签保留；重挂载必然销毁 ProseMirror，undo 历史随之丢失 |
| `tab.jump1..9` | `Mod-1`…`Mod-9` | **默认不绑快捷键**，只进菜单与命令面板 | `Mod-1`…`Mod-6` 已被 `editor.heading1..6` 占用；`Alt+数字` 在 macOS 会被 Option 改成 `¡™£¢∞§¶•ª` 等字符，`event.key` 拿不到数字 |
| `tab.next/previous` | `Mod-Tab` / `Mod-Shift-Tab` | `Mod-Shift-[` / `Mod-Shift-]` | `eventToKeyString` 把 ctrl/meta 都归一为 `Mod`，`Mod-Tab` 在 macOS 被系统切应用占用 |
| 关闭文件夹 | 未定义 | **关闭全部标签**（脏的逐个确认） | 用户确认；与「关闭文件夹 = 退出该工作区」语义一致 |
| 会话文件路径 | `app_config_dir()/sessions/` | `~/.md-writer/sessions/<label>.json` | 项目配置根统一在 `~/.md-writer/`（`src-tauri/src/commands/config.rs:9`），不用 Tauri 的 app_config_dir |
| 脏状态判定 | 「优先用 `content !== baseline`」 | `hasUserEdit && norm(content) !== norm(baseline)` | 编辑器挂载即把序列化结果写回 baseline（`MarkdownEditor.vue:415-417`），单用内容比较会让重启恢复的脏标签瞬间变干净 |

---

## 0. 目标与范围

本期做**多文档标签页**：

- 每个标签独立维护路径、内容、脏标记、光标、滚动位置、大纲与视图状态。
- 标签顺序与活动标签在重启后恢复；未保存内容不丢失。
- 撤销栈在标签间切换时保留（同一视图模式内）。
- 同一路径只允许一个标签，重复打开时激活已有标签。

不做：跨文件全文搜索、标签分组、标签固定（pin）、同路径多视图。

---

## 1. 现状核对（代码事实）

| 能力 | 现状 | 位置 |
| --- | --- | --- |
| 文档状态 | 单文档 `currentFile` + 全局 `hasUserEdit` | `src/stores/file.ts:16-22` |
| 脏标记 | `setContent` 仅在 `hasUserEdit` 为真时标脏 | `src/stores/file.ts:50-56` |
| 编辑器重挂载 | `:key="path \|\| 'new-' + newDocSeq"` | `src/App.vue:547` |
| 卸载丢编辑 | `onBeforeUnmount` 里 `debouncedUpdate.cancel()` | `src/components/Editor/MarkdownEditor.vue:674-690` |
| 挂载即写基线 | `createEditor` 末尾 `fileStore.setContent(baseline)` | `MarkdownEditor.vue:411-417` |
| 编辑回写 | `debouncedUpdate` 写 `fileStore`，300ms 防抖 | `MarkdownEditor.vue:430-449` |
| 全局单实例状态 | `editorRef` / `stats` / `outlineItems` | `src/composables/useAppEditorState.ts:37-45` |
| 全局视图状态 | `isSourceMode`、`activeViewMode`、`imagePreviewUrl` | `useAppUiState.ts:8-9`、`useImagePreview.ts:10-12` |
| 打开即替换 | 先弹「放弃更改」再 `setFile` | `useDocumentSession.ts:107-121` |
| 保存防重入 | 全局 `saveInProgress` 布尔 | `useDocumentSession.ts:35,201-212` |
| 自动保存 | 只扫当前文档 | `useDocumentSession.ts:345-365` |
| 工作区变更 | 只比对 `currentFile.path` | `useDocumentSession.ts:293-319` |
| 重命名/删除 | 直接改/重置 `currentFile` | `useWorkspaceSession.ts:196-219` |
| 关闭文件夹 | `fileStore.reset()` | `src/App.vue:259-266` |
| 窗口关闭 | 只检查一个脏文档 | `useAppWindowSession.ts:74-98` |
| 启动/拖入 | 只取 `paths[0]` | `useAppWindowSession.ts:66-72` |
| 命令面板/菜单 | 无标签相关命令，无 `Mod-w` | `src/commands/registry.ts`、`src-tauri/src/menu.rs:135-158` |
| 原生菜单 | 自建菜单，**无 `PredefinedMenuItem::close_window`** | `menu.rs:363-364`（`app.set_menu`） |
| 折叠标题持久化 | 按路径存 `history.json`，未保存文档不存 | `src/stores/foldedHeadings.ts:31-45` |
| 测试环境 | `environment: 'node'`，`happy-dom` 已在 devDeps | `vitest.config.ts`、`package.json` |

---

## 2. 架构决策

**D1｜多实例 keep-alive。** 每个访问过的标签保留一个 `MarkdownEditor` 实例，切标签只切换可见性，不销毁。内存换体验，是「撤销栈跨标签」的唯一可行路径。

**D2｜隐藏用 `visibility` 而非 `display:none`。** `display:none` 会让 ProseMirror 的 `coordsAtPos` / `scrollHeight` 失效、滚动位置丢失；`visibility:hidden` 保留布局与 DOM 选区。配合 `inert` 阻止隐藏编辑器被 Tab 键聚焦或进入读屏。

**D3｜`tabs.ts` 是唯一真相源，`file.ts` 降级为活动标签的投影层。** 保留 `currentFile` / `hasUserEdit` 的现有读写 API 供编辑器、AI、导出等几十处调用点继续使用，避免一次性重写；投影层的写操作全部落到活动标签。

**D4｜视图状态下沉到标签。** `isSourceMode` / `viewMode` / 图片预览归各标签；`App.vue` 模板通过 computed 代理读取活动标签，避免把几十处判断改成 `activeTab.xxx`。

**D5｜会话独立存储，不进 settings。** 运行时状态不入 settings（`ENGINEERING_STANDARDS.md:115`），新建 `sessions/<label>.json`，Rust 侧用 `serde_json::Value` 承载（与 `AppSettingsContainer` 同策略，加字段不必改 Rust）。

---

## 3. 状态模型

### 3.1 `TabState`（`src/stores/tabs.ts`）

```ts
export interface TabState {
  id: string;                     // 稳定 UUID，save-as 不变
  path: string | null;            // null = 未命名缓冲区
  suggestedDir: string | null;    // 未命名标签首次另存的默认目录（原 fileStore 全局字段下沉）
  content: string;                // 当前内容（Markdown 序列化结果）
  baseline: string;               // 上次保存/载入后编辑器序列化的内容，用于内容比对
  hasUserEdit: boolean;           // 用户是否编辑过（脏判定的必要条件，进会话快照）
  lastModifiedTime: number | null;
  language: string | null;
  encoding: string;
  encodingResolved: boolean;
  cursor: { line: number; col: number };
  scrollTop: number;
  outline: OutlineItem[];         // 按标签缓存，避免切换时大纲空白闪烁
  activeOutlinePos: number | null;
  wordCount: number;
  search: { query: string; replace: string; useRegex: boolean; caseSensitive: boolean };
  view: {
    isSourceMode: boolean;
    viewMode: 'editor' | 'image';
    imagePath: string | null;     // 图片标签的原图路径（imagePreviewUrl 由授权结果生成）
    imagePreviewUrl: string | null;
  };
  everActivated: boolean;         // 懒挂载标记：从未激活过则暂不创建编辑器实例
  loading: boolean;               // 读盘进行中，防切换竞态覆盖内容
}
```

### 3.2 脏判定与不变量

```ts
const norm = (s: string) => s.replace(/\r\n/g, '\n').replace(/\n+$/, '');
// baseline 由编辑器挂载/保存后写入，是「已落盘或已确认」的内容基准
isDirty = hasUserEdit && norm(content) !== norm(baseline);
```

`hasUserEdit` 必须写入会话快照，否则重启恢复后脏标签无法还原。

不变量（单测锁定）：

1. `id` 唯一；`path` 非空时全局唯一。
2. `activeTabId` 永远指向存在的标签。
3. 关闭活动标签后优先激活右邻，无右邻取左邻。
4. 标签全部关闭时自动保留一个空白「未命名」标签。
5. `isDirty` 与上式一致；`markSaved` 会同时把 `baseline` 置为当前 `content` 并清 `hasUserEdit`。
6. `view.viewMode === 'image'` 时 `content` 恒为 `''`、`isDirty` 恒为 `false`。

### 3.3 actions

```ts
ensurePathTab(path): { id, created }          // 已达到 MAX_OPEN_TABS 时返回 { id: '', created: false }
createUntitled(dir: string | null): string
createImageTab(path, imageUrl): string
activate(id): void
activateByPath(path): string | null
activateByIndex(index): string | null         // 1 基，对应 tab.jump1..9
activateNext(): string
activatePrevious(): string
move(from: number, to: number): void
updateContent(id, content): void
setBaseline(id, content): void
markUserEdit(id?): void
markSaved(id, mtime): void
replaceDocument(id, doc): void                // 整份文档替换（打开/外部重载/另存）
resetTab(id, suggestedDir?): void
updateCursor(id, cursor): void
updateScroll(id, top): void
updateOutline(id, payload): void
updateSearch(id, patch): void
setView(id, patch): void
markActivated(id): void
setLoading(id, loading): void
markEncodingResolved(id, encoding): void
resolvePath(id, newPath): void                // 目标路径已占用时并入对方标签
dropPath(path): string[]                      // 外部删除：标记 fileDeleted，保留缓冲区
removeTab(id): void                           // 纯状态操作，脏确认在 composable 的 requestCloseTab
closeAll(): void                              // 纯状态操作，逐个脏确认在 composable（P2）
snapshot(): TabSessionPayload
restore(payload): void
```

> store 层刻意不做任何对话框与磁盘 I/O，脏确认/读盘/保存都在 composable 层组合，
> 这样全部不变量都能在 node 环境的单测里跑完。


### 3.4 `file.ts` 投影层语义

保留全部现有 API，内部委托活动标签：

| API | 新语义 |
| --- | --- |
| `currentFile`（getter） | 活动标签的只读投影（`path/content/isDirty/lastModifiedTime/language/encoding/encodingResolved`） |
| `hasUserEdit` | 活动标签的 `hasUserEdit` |
| `setContent(content)` | `tabs.updateContent(activeId, content)` |
| `markUserEdit()` | 置 `hasUserEdit = true` |
| `setFile(...)` | 仅用于「替换活动标签的整份文档」（外部重载、另存为后） |
| `markSaved(mtime)` | `tabs.markSaved(activeId, mtime)` |
| `reset()` | 重置活动标签为空白（关闭文件夹不再走这里，改走 `closeAll`） |
| `suggestedDir` | 活动标签的 `suggestedDir` |
| `isLoading` | 保留全局（跨标签读盘状态聚合） |

原则：新代码一律直接读 `tabs`；`file.ts` 只服务存量调用点，后续逐步迁移。

---

## 4. 编辑器多实例协议（核心）

### 4.1 DOM 结构（替换 `App.vue:545-569`）

```vue
<main class="flex-1 min-w-0 relative overflow-hidden select-text">
  <div
    v-for="tab in tabStore.tabs"
    :key="tab.id"
    class="tab-pane"
    :class="{ 'is-active': tab.id === tabStore.activeTabId }"
    :inert="tab.id !== tabStore.activeTabId || undefined"
  >
    <MarkdownEditor
      v-if="tab.everActivated"
      v-show="tab.view.viewMode === 'editor' && !tab.view.isSourceMode"
      :ref="(el) => bindEditor(tab.id, el)"
      :tab-id="tab.id"
      :initial-content="tab.content"
      :initial-line="tab.initialLine"
      @update="(payload) => handleEditorUpdate(tab.id, payload)"
      @ai-command="handleEditorAiCommand"
      @wikilink-open="handleWikilinkOpen"
    />
    <SourceEditorView
      v-if="tab.everActivated"
      v-show="tab.view.isSourceMode"
      :ref="(el) => bindSourceEditor(tab.id, el)"
      :content="tab.content"
      @update-content="(c) => updateTabContent(tab.id, c)"
      @cursor="(p) => handleSourceCursor(tab.id, p)"
    />
    <ImagePreviewView
      v-if="tab.everActivated && tab.view.viewMode === 'image' && tab.view.imagePreviewUrl"
      :image-url="tab.view.imagePreviewUrl"
      @open-fullscreen="openFullscreenPreview(tab.id)"
    />
  </div>
</main>
```

```css
.tab-pane { position: absolute; inset: 0; }
.tab-pane:not(.is-active) { visibility: hidden; pointer-events: none; }
```

要点：

- `everActivated` 懒挂载：恢复 10 个标签时不会一次性建 10 个 ProseMirror 实例，首次点开才创建，之后再不被销毁。
- `initialContent` 只在首次挂载读一次；恢复的脏标签用会话快照内容挂载。
- 关闭标签 = 从数组移除 = 组件 `onBeforeUnmount` = 实例销毁、内存释放。

### 4.2 引用与事件路由

```ts
const editorInstances = new Map<string, AppEditorExpose>();
function bindEditor(id: string, el: AppEditorExpose | null) {
  if (el) editorInstances.set(id, el);
  else editorInstances.delete(id);
}
const activeEditorRef = computed(() => editorInstances.get(tabStore.activeTabId) ?? null);
```

`activeEditorRef` 替换 `App.vue:548` 的 `ref="editorRef"`，并作为 `editorRef` 传入 `useAppEditorState` / `useAppDomEvents` / `useExportActions` / `AiDock` 的 `:editor-ref`（这几处只读 `.value`，签名不变）。

事件带 `tabId`：

- `MarkdownEditor` 新增 prop `tabId`，`update` 事件 payload 增加 `tabId`。
- App 侧 `handleEditorUpdate(tabId, payload)`：非活动标签直接丢弃（防迟到事件污染），活动标签写入 `tabs.updateOutline/updateCursor/wordCount`，并同步 `useAppEditorState` 的展示态。
- 编辑器内部写回改为 `tabs.updateContent(props.tabId, next)` / `tabs.setBaseline(props.tabId, baseline)`，不再碰 `fileStore`（`MarkdownEditor.vue:417,433-441`）。

### 4.3 切换协议

有 keep-alive 后**不再需要**「快照→重挂载→恢复」这一套。切换动作收敛为：

1. `await activeEditorRef.value?.flushUpdate()` —— 把 300ms 防抖里的内容立刻落进标签，保证脏标记与会话快照即时（**仍保留**，否则切走后迟到的 debounce 才写，状态栏会短暂显示"未保存"为旧值）。
2. `tabs.updateScroll(activeId, editor.getScrollTop())`、`tabs.updateCursor(activeId, stats.cursor)` —— 供会话持久化用，DOM 侧的滚动位置本身已经被保留。
3. `tabs.activate(nextId)`。
4. `nextTick()` → `tabStore.markActivated(nextId)` → 若目标标签首次激活，实例挂载后由 `initialLine` 恢复光标；否则直接 `activeEditorRef.value?.focus()` 并把光标按 `tab.cursor` 设回（`setCursorLine(line, col)`）。

### 4.4 新增 `defineExpose`

```ts
flushUpdate(): void          // debouncedUpdate.flush()
getScrollTop(): number
setScrollTop(top: number): void
setCursorLine(line: number, col?: number): void   // 替代“重挂载 + initialLine”
getSearchState(): TabSearchState
restoreSearchState(s: TabSearchState): void
```

`pendingCursorLine`（`App.vue:200-207`）与「源码→编辑」切换改为调用 `setCursorLine`，不再依赖重挂载。

### 4.5 撤销栈边界

- **保证**：同一视图模式下切换标签，撤销/重做历史完整（A 输入 → 切 B → 切回 A → `⌘Z` 逐步撤销 A 的输入，且不会撤到 B 的内容）。
- **不保证**：源码模式 ↔ 富文本模式互切。textarea 的改动要通过 `setContent` 灌回 ProseMirror，那一步产生新事务，撤销跨不过去。与现状持平（现状是直接重挂载、全丢），不劣化。
- `everActivated` 标签内，折叠状态、搜索关键词、选区记忆均随实例保留；跨重启只恢复 `search` 关键词，不恢复撤销栈。

### 4.6 图片标签

侧栏打开图片（`useImagePreview.handleOpenImage`）从「占用当前文档视图」改为**新建/激活图片标签**：

- `createImageTab(path)`：`content = ''`、`isDirty = false`、`view.viewMode = 'image'`、`view.imagePath = path`。
- 图片标签上除「关闭标签 / 切换标签」外的文档命令一律不可用（沿用 `activeViewMode === 'image'` 的既有判断）。
- `AiDock` 的 `v-if` 改为读活动标签 `view.viewMode === 'editor'`。

---

## 5. 文件生命周期

### 5.1 打开 / 激活

入口全部改为 `tabs.openOrActivate(path)`：侧栏文件树、最近文件、命令面板、wikilink、拖入、启动参数、菜单「打开」。

- `openDocumentWithPrompt` 不再检查"当前文档脏"（这是多标签的核心收益），只在**目标标签已脏**时提示（策略：脏标签直接激活，不从盘刷新，避免覆盖未保存内容）。
- 目标标签存在且非脏：可选从盘刷新（沿用 `lastModifiedTime` 比对），失败则保留原内容并提示。
- 同一路径去重：激活已有标签并把它滚入可视区。
- 一次拖入多个路径：依次 `openOrActivate`（替换 `useAppWindowSession.ts:66-72` 的 `paths[0]` 限制）。

### 5.2 关闭

统一走 `requestCloseTab(id)`：

```
非脏 / 未命名且空 → 直接关
脏 → 三按钮对话框（保存 / 不保存 / 取消，复用 useAppWindowSession.confirmUnsavedChanges）
  保存 → saveTab(id)，失败则中止关闭
取消 → 返回 false
关闭后：右邻优先激活；全部关闭 → 新建空白未命名标签
```

`file.closeOtherTabs` 逐个走同一规则；`closeTabsUnderFolder(root)` 供「关闭文件夹」使用。

**关闭文件夹（`App.vue:259-266`）**：`await tabs.closeAll()` → 成功则清工作区、`outlineItems = []`、`resetToEditor()`；若用户在某个脏标签上取消，停止后续关闭，已关的保持关闭。

### 5.3 保存 / 全部保存 / 另存为

- `saveTab(id)`：复用 `persistDocument` 的编码询问与 mtime 冲突检测；`saveInProgress` 从全局布尔改为 `Map<tabId, boolean>` 防重入；成功后 `tabs.markSaved(id, mtime)`、记最近文件。
- 保存前先 `flushTab(id)`（活动标签用 `editor.flushUpdate()`，非活动标签内容已在 debounce 落库，直接可用）。
- `file.saveAll`：先 flush 活动标签，再按标签顺序串行保存所有 `isDirty && path` 的标签；无 path 的脏标签逐个走另存为；冲突对话框一次只问一个。
- `saveCurrentDocumentAs`：保持 `tab.id` 不变，只更新 `path` / `suggestedDir` / `baseline` / `lastModifiedTime`；同步最近文件与工作区；折叠状态按新路径迁移。

### 5.4 自动保存

`useDocumentSession.ts:345-365` 改为：

```ts
setInterval(async () => {
  await flushTab(activeTabId);
  const targets = tabs.tabs.filter(t => t.isDirty && t.path);
  for (const t of targets) await saveTab(t.id);       // 串行，避免 mtime 竞争
  if (targets.length) updateAutoSaveStatus(
    targets.length === 1 ? '已自动保存' : `已自动保存 ${targets.length} 个文件`
  );
}, interval);
```

### 5.5 外部变更 / 重命名 / 删除

- `handleWorkspaceChange`（`useDocumentSession.ts:293-319`）：`payload.paths` 与**所有**标签 path 求交。
  - `remove`：命中标签标记 `fileDeleted`，保留缓冲区，状态栏提示"文件已在外部删除"，**不静默 reset**。
  - `modify/create`：仅对未脏标签重载，脏标签提示"检测到外部修改，保存时会再次确认"。
- 应用内重命名（`useWorkspaceSession.ts:196-206`）：遍历标签 `tabs.resolvePath(old, new)`，不再直接改 `currentFile.path`；折叠状态按新旧路径迁移。
- 应用内删除（`useWorkspaceSession.ts:208-219`）：`tabs.dropPath(path)` 返回命中标签，置 `fileDeleted` 并提示，不重置内容。
- 外部 rename 在 watcher 表现为 remove+create，无法可靠推断新路径：保持"保留缓冲区 + 提示用户重新打开"。

### 5.6 窗口关闭 / 退出

`useAppWindowSession` 的 options 改为：

```ts
getDirtyTabs: () => { id: string; name: string }[];
saveAllTabs: () => Promise<boolean>;
```

关闭流程：

1. `dirty = getDirtyTabs()`；空则直接走会话写入 + `destroy`。
2. 非空：对话框列文件名（超过 3 个显示"等 N 个"），三按钮「全部保存 / 全部放弃 / 取消」。
3. `全部保存` → `saveAllTabs()`，任一失败即中止销毁窗口。
4. `await writeSession()` 后再 `saveAllWindowState()` + `destroyCurrentWindow()`（`useAppWindowSession.ts:93-94` 前后）。

`closeInProgress` 互斥保留（`⌘Q` 与 `CloseRequested` 双路径）。

---

## 6. 会话持久化

### 6.1 Rust 侧（新增 `src-tauri/src/commands/session.rs`）

```rust
/// 会话目录：~/.md-writer/sessions/<window-label>.json
pub fn app_session_path(label: &str) -> Result<PathBuf, AppError> {
    let label = sanitize_label(label);              // 仅 [A-Za-z0-9._-]，非法字符替换为 '_'
    let home = dirs::home_dir()
        .ok_or_else(|| AppError::Native("无法确定用户主目录，会话目录不可用".into()))?;
    Ok(home.join(APP_CONFIG_DIR_NAME).join("sessions").join(format!("{label}.json")))
}

#[tauri::command] pub fn read_session(label: String) -> Result<serde_json::Value, AppError>;
#[tauri::command] pub fn write_session(label: String, payload: serde_json::Value) -> Result<(), AppError>;
```

- 复用 `config.rs` 的 `APP_CONFIG_DIR_NAME`、`atomic_write`、`ensure_dir`，不另建目录约定。
- 用 `serde_json::Value` 承载 payload：加字段无需改 Rust，反序列化容错由前端负责（与 `AppSettingsContainer` 同策略）。
- 读到损坏 JSON：返回 `Ok(Value::Null)` 并让前端走默认空会话，**不阻塞启动**。
- 注册进 `commands/mod.rs` 的 `pub use` 与 `lib.rs` 的 `invoke_handler`。

### 6.2 TS 侧（新增 `src/services/tauri/session.ts`）

- `readSession(label)` / `writeSession(label, payload)`，label 从 `getCurrentWindow().label` 取（`src/services/tauri/window.ts` 已有 `currentWindow()`）。
- 新增 `TAURI_COMMANDS.readSession / writeSession`（`command-names.ts`）。
- 导出 `parseSession(value: unknown): SessionPayload | null`：逐字段防御式解析（脏数据不能炸启动）。
- 契约测试：错误映射、缺字段、多余字段、非法 tabs 数组都返回 `null` 而非抛错。

### 6.3 payload

```ts
interface SessionPayload {
  version: 1;
  activeTabId: string;
  tabs: Array<{
    id: string;
    path: string | null;
    cursor: { line: number; col: number };
    scrollTop: number;
    hasUserEdit: boolean;
    view: { isSourceMode: boolean; viewMode: 'editor' | 'image'; imagePath: string | null };
    search: { query: string; replace: string; useRegex: boolean; caseSensitive: boolean };
    /** 仅 path 为 null 或 hasUserEdit 为真时写入 */
    snapshot?: {
      content: string;
      baseline: string;
      lastModifiedTime: number | null;
      encoding: string;
      encodingResolved: boolean;
    };
  }>;
}
```

上限：单标签快照 2MB、总快照 20MB；超限只保留路径骨架并在状态栏提示"部分未保存内容超出会话上限"。

### 6.4 恢复流程

`settingsStore.init()` 之后、首次渲染编辑器之前：

1. `readSession(label)` → `parseSession` 失败则建一个空白标签正常启动。
2. 逐标签处理：
   - `path == null`：用快照内容建标签，`hasUserEdit` 按快照还原。
   - `path != null`：`openDocument(path)` 校验存在性——
     - 存在且 `mtime` 与快照一致：用会话内容（若有）恢复，保留脏标记；
     - `mtime` 变化：恢复标签骨架 + 磁盘内容，状态栏提示"文件已被外部修改"；
     - 文件丢失：转未保存缓冲区（`path = null`），提示。
   - 无快照的普通标签：按磁盘内容载入，`everActivated = false`。
3. `activeTabId` 无效则回退首个标签。
4. 任一步失败只跳过该标签，**不阻塞启动**。

### 6.5 写入时机

- 标签结构（顺序/活动项/路径/脏标记）变化后 500ms 防抖。
- 内容变化不 deep watch 整个 `tabs`（大字符串遍历开销），由 `updateContent` 显式调度同一防抖。
- 窗口关闭拦截里 `await writeSession()` 后再 `destroy`。
- `visibilitychange` / `beforeunload` 兜底再写一次（Tauri `destroy` 前已覆盖，作为防御）。

---

## 7. UI：标签栏

新增 `src/components/Editor/TabBar.vue`，插在 `TitleBar`（`App.vue:487-498`）与 `panelContainerRef`（`App.vue:500`）之间。

| 特性 | 说明 |
| --- | --- |
| 项内容 | 文件名（未命名为「未命名」）+ 脏点 `●` + 关闭按钮（hover 显示，脏时始终显示） |
| 交互 | 左键激活、中键关闭、`×` 关闭、拖拽排序（HTML5 draggable，不引第三方库） |
| 溢出 | 横向滚动 + 激活标签自动 `scrollIntoView({ inline: 'nearest' })` |
| 上下文菜单 | 关闭 / 关闭其他 / 关闭全部 / 在 Finder 中显示 / 复制路径 |
| 聚焦模式 | 隐藏标签栏（保持沉浸），切换标签靠快捷键与命令面板 |
| 主题 | 只用 `var(--sidebar-bg)` / `var(--border-color)` / `var(--text-color)` / `var(--muted-color)` |
| macOS Overlay | 标签栏在 TitleBar 之下，不需要 traffic light 留白；但高度与 `TitleBar.vue` 的 `pl-20` 视觉对齐需实测 |

`SidebarOutlinePanel` 的 `:doc-id`（`App.vue:608`）改为 `tab.id`，`getGotoLineTotal` 继续读投影层 `currentFile.content`。

---

## 8. 命令 / 菜单 / 快捷键

### 8.1 新增命令（`src/commands/registry.ts`）

| id | 标题 | 默认快捷键 | menuSection | 备注 |
| --- | --- | --- | --- | --- |
| `file.closeTab` | 关闭标签 | `Mod-w` | file | 自建菜单无 `close_window`，不会与系统 ⌘W 抢；关窗口走红绿灯 / `⌘Q` |
| `file.closeOtherTabs` | 关闭其他标签 | — | file | 逐个脏确认 |
| `file.saveAll` | 全部保存 | `Mod-Alt-s` | file | 与 `file.save`(Mod-s)、`file.saveAs`(Mod-Shift-s) 不冲突 |
| `tab.next` | 下一个标签 | `Mod-Shift-]` | view | 浏览器惯例，macOS 可读 |
| `tab.previous` | 上一个标签 | `Mod-Shift-[` | view | 同上 |
| `tab.jump1`…`tab.jump9` | 切换到第 1…9 个标签 | **无** | view | 见 8.3 |

`group` 统一用 `file`（jump 用 `view`），`palette: true`。

### 8.2 落地位置（四处同步）

1. `registry.ts` 的 `COMMANDS`。
2. `registry.ts` 的 `WINDOW_TITLEBAR_MENUS.file` / `view` 项。
3. `useCommandDispatcher.ts:110-210` 的 switch 分支（调用 `requestCloseTab` / `closeOthers` / `saveAllTabs` / `activateNext` / `activatePrevious` / `activateByIndex`）。
4. `src-tauri/src/menu.rs`：文件菜单加三项（`Mod-w`、`Mod-Alt-s`），视图菜单加 `tab.next/previous` 与 9 个 jump 项（无加速键）。命令 id 与前端字符串必须完全一致。

`useMenuShortcutsSync` 会把新命令的加速键下发给原生菜单，`ShortcutsModal` / 设置页通过 `getShortcutGroups()` 自动出现，无需额外改动。

### 8.3 快捷键约束（必须遵守）

- **`tab.jump1..9` 不设默认快捷键**：`Mod-1`…`Mod-6` 已被 `editor.heading1..6`（`registry.ts:250-311`）占用；`Ctrl+数字` 在 `eventToKeyString` 里会被归一成 `Mod+数字`，Windows 上同样撞标题；`Alt+数字` 在 macOS 被 Option 改成 `¡™£¢∞§¶•ª`，`event.key` 拿不到数字（`registry.ts:760-785` 只读 `event.key`）。只进菜单与命令面板。
- 用户若在设置里给 jump 绑了 `Alt+数字`：快捷键录入组件对 macOS 给出提示（同一坑），不静默吞掉。
- `Mod-Shift-[` / `]` 需实测 Tauri accelerator 解析（`toTauriAccelerator` 对单字符原样透传）；若原生菜单构建报错，回退 `Mod-PageUp` / `Mod-PageDown`（需在 `TAURI_KEY_ALIASES` 补 `PageUp`/`PageDown`）。

### 8.4 `⌘W` 语义

`useAppDomEvents.handleKeyDown` 命中 `file.closeTab` → `executeCommand` 返回 true → `preventDefault()`。若当前只有一个空白未命名标签，`requestCloseTab` 返回 false 并让命令返回 false，此时 `⌘W` 回退为关窗口（由原生 CloseRequested 拦截处理），避免"按了没反应"。

---

## 9. 分阶段任务与验收

### P0：状态模型与投影层（用户不可见）

任务：

1. 新建 `src/stores/tabs.ts`（TabState / actions / 不变量 / `snapshot` / `restore`）。
2. `src/stores/file.ts` 改为投影层（getter + 委托）。
3. `src/stores/__tests__/tabs.spec.ts`：去重、排序、关闭活动项、脏判定与 baseline、投影层读写一致性、closeAll 不变量。
4. 接入活动标签激活，但**不接 UI**。

验收：`npm run test`、`npm run lint`、`npm run build` 全绿；新建/打开/保存/自动保存行为与现状完全一致（人工回归 3 个场景）。

### P1：标签栏 + 多实例 keep-alive

任务：

1. `TabBar.vue` + App 布局插入。
2. `App.vue` 编辑器区改 `v-for` 面板结构（4.1），`editorRef` → `activeEditorRef`（4.2）。
3. `MarkdownEditor.vue`：`tabId` prop、`update` 带 tabId、写回改 `tabs`、新增 `defineExpose`（4.4）。
4. `useAppUiState` / `useImagePreview` 的视图状态下沉，App 模板改 computed 代理（4.6）。
5. 大纲/字数/光标按标签缓存（`useAppEditorState` 接受外部 ref，新增按标签写入）。
6. 折叠标题：未命名标签补按 tabId 的内存态，save-as 时迁移到路径键（`foldedHeadings.ts` 新增 `getMemoryKeys/setMemoryKeys`）。

验收：

- 5 个文档来回切换，内容、光标、滚动、大纲、源码/阅读模式互不串扰。
- **A 输入 → 切 B 编辑 → 切回 A → `⌘Z` 逐步撤销 A 的输入，且不影响 B**。
- 输入后立刻切标签不丢字（flush 生效）。
- 10 个标签常驻时切换无白屏、无重排抖动；内存增幅可接受（手工观察活动监视器）。

### P2：完整文件生命周期

任务：

1. `requestCloseTab` / `closeOthers` / `closeAll`；关闭文件夹改为 closeAll（`App.vue:259-266`）。
2. `saveTab` / `saveAllTabs`；`saveInProgress` 改按标签；save-as 保 tabId。
3. 自动保存扫全量（5.4）。
4. `handleWorkspaceChange` 多标签（5.5）、`renameEntry` / `deleteEntry` 改 `resolvePath` / `dropPath`（`useWorkspaceSession.ts:196-219`）。
5. 窗口关闭多脏标签（5.6）、启动与拖入多路径全开（`useAppWindowSession.ts:66-72`）。
6. 图片标签（4.6）。

验收：

- 脏标签关闭有确认，取消后标签保留且内容不变。
- 外部删除不静默丢缓冲区；两个标签指向同一路径时只激活一个。
- 拖入 3 个文件一次开出 3 个标签。
- 关闭文件夹后只剩一个空白未命名标签，且用户在脏标签取消时停止关闭。

### P3：会话持久化

任务：

1. `src-tauri/src/commands/session.rs` + `mod.rs` / `lib.rs` 注册；Rust 单测覆盖路径拼接、label 消毒、损坏 JSON 容错、原子写。
2. `services/tauri/session.ts` + `parseSession` + 契约测试；`command-names.ts` 加两项。
3. `useTabsSession` composable：恢复流程（6.4）、500ms 防抖写入（6.5）、关闭前 `await writeSession()`。
4. 会话上限（2MB / 20MB）。

验收：

- 打开 A、B，改 B 不保存，重启后顺序、活动项、光标、未保存内容全部恢复。
- 删掉磁盘上的 A 再重启：A 变成未保存缓冲区并提示，启动不卡住。
- 两个窗口（`main` / `main-1`）各自会话互不覆盖。
- 手工写坏一个 session 文件，启动正常且会话为空。

### P4：命令、菜单、快捷键与文档

任务：

1. registry 6 组命令 + 四处同步（8.2）。
2. `menu.rs` 文件/视图菜单项；`⌘W` 单标签回退关窗口（8.4）。
3. 命令面板可选「标签」模式（P5，可砍）。
4. 文档：`ARCHITECTURE.md`（新增 tabs store 与多实例协议、删掉"撤销栈不跨标签"限制）、`ENGINEERING_STANDARDS.md`（如需新增会话目录约定）、`ROADMAP.md` P7 勾选、`README*` 功能列表、`CHANGELOG.md`。

验收：`npm run lint` / `test` / `build` 全绿；`registry.spec.ts` 唯一性、菜单归属、快捷键归属约束继续通过；macOS 原生菜单与 Win/Linux HTML 标题栏各走一遍「新建 → 打开 → 切换 → 保存 → 关闭 → 重启恢复」。

### P5（可选，单独评估）

- 命令面板「标签」搜索模式。
- 撤销栈跨"源码 ↔ 富文本"切换（需要自定义 history 合并策略，成本高）。
- 同路径多视图（标签身份改 `path + 视图序号`，与去重不变量冲突，需重新设计）。

---

## 10. 测试清单

| 类型 | 文件 | 覆盖 |
| --- | --- | --- |
| store 单测 | `src/stores/__tests__/tabs.spec.ts` | 去重/排序/关闭活动项/脏判定/投影层一致性/closeAll 不变量 |
| store 单测 | 同上 | `snapshot`/`restore` 往返、超限裁剪、脏标签 hasUserEdit 保留 |
| 服务契约 | `src/services/tauri/__tests__/session.spec.ts` | `parseSession` 防御式解析、错误映射、缺字段/脏数组 |
| composable | `src/composables/__tests__/useTabsSession.spec.ts` | 恢复分支（存在/变更/丢失）、关闭前写入、多脏标签确认 |
| composable | `src/composables/__tests__/useWorkspaceSession.spec.ts` | rename/delete 命中多个标签 |
| 组件 | `src/components/Editor/__tests__/TabBar.spec.ts` | 渲染项、脏点、中键关闭、拖拽排序（文件头加 `// @vitest-environment happy-dom`） |
| registry | `src/commands/__tests__/registry.spec.ts` | 新命令唯一、菜单归属、快捷键归属、无 `Mod-数字` 冲突 |
| Rust | `src-tauri/src/commands/session.rs` 内联 `mod tests` | 路径拼接、label 消毒、损坏 JSON、原子写 |
| 人工回归 | — | macOS 原生菜单 + Win/Linux HTML 标题栏各一遍全流程 |

---

## 11. 风险与边界

| 风险 | 处置 |
| --- | --- |
| 多实例内存占用（每实例 2–5MB） | `MAX_OPEN_TABS = 30` 上限，超出提示先关标签；不静默驱逐（会丢未保存内容） |
| `visibility:hidden` 仍参与布局，标签多时切换有布局开销 | 只保留已访问标签；`contain: layout paint` 包裹 pane；实测 10 标签无感知 |
| 隐藏编辑器被误聚焦 | `inert` + `pointer-events: none`，激活时显式 `focus()` |
| 迟到的 debounce 写错标签 | 写回一律带 `tabId`；App 侧 `handleEditorUpdate` 丢弃非活动标签事件 |
| 源码↔富文本撤销不连续 | 明确列为已知限制（4.5），与现状持平 |
| 大量未保存缓冲区撑大会话文件 | 单标签 2MB / 总量 20MB 上限，超出只留骨架 |
| 自动保存并发与 mtime 冲突 | 按标签串行保存，冲突对话框一次只问一个 |
| 外部 rename 无法映射新路径 | 保留缓冲区 + 提示重新打开，不做猜测性重写 |
| 关闭文件夹时用户取消 | 停止后续关闭，已关的保持关闭，不静默提交 |
| Tauri accelerator 不支持 `[`/`]` | P4 实测；失败回退 `Mod-PageUp/PageDown` |

---

## 12. 变更文件清单

新增：

- `src/stores/tabs.ts`
- `src/components/Editor/TabBar.vue`
- `src/services/tauri/session.ts`
- `src/composables/useTabsSession.ts`
- `src-tauri/src/commands/session.rs`
- 测试：`src/stores/__tests__/tabs.spec.ts`、`src/services/tauri/__tests__/session.spec.ts`、`src/composables/__tests__/useTabsSession.spec.ts`、`src/components/Editor/__tests__/TabBar.spec.ts`

修改：

- `src/stores/file.ts`（投影层）
- `src/App.vue`（面板结构、activeEditorRef、TabBar、closeAll、多标签窗口会话 options）
- `src/components/Editor/MarkdownEditor.vue`（tabId、写回、defineExpose）
- `src/composables/useAppEditorState.ts`、`useAppUiState.ts`、`useImagePreview.ts`
- `src/composables/useDocumentSession.ts`、`useWorkspaceSession.ts`、`useAppWindowSession.ts`、`useCommandDispatcher.ts`、`useAppDomEvents.ts`（如需）
- `src/commands/registry.ts`、`src/commands/__tests__/registry.spec.ts`
- `src/services/tauri/command-names.ts`
- `src/stores/foldedHeadings.ts`（未命名标签内存态）
- `src-tauri/src/commands/mod.rs`、`src-tauri/src/lib.rs`、`src-tauri/src/menu.rs`
- `docs/ARCHITECTURE.md`、`docs/ROADMAP.md`、`README*`、`CHANGELOG.md`

---

## 13. 提交拆分

1. `feat(tabs): 新增标签 store 与 file 投影层`（P0，含单测）
2. `feat(tabs): 标签栏与编辑器多实例 keep-alive`（P1）
3. `feat(tabs): 标签关闭、全部保存与关闭文件夹语义`（P2）
4. `feat(tabs): 会话持久化与窗口关闭多标签确认`（P3）
5. `feat(tabs): 标签命令、菜单与快捷键`（P4）
6. `docs(tabs): 多标签架构与路线图同步`（P4 文档）
