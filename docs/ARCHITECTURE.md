# MD Writer Architecture

更新时间：2026-12-01

## 1. 系统目标与设计原则

MD Writer 是一个本地优先的 Markdown 编辑器桌面应用。系统目标不是把 Web 应用“塞进壳里”，而是围绕桌面编辑器的核心语义建立明确分层：

- Rust 负责领域状态、一致性、原生能力编排和跨窗口运行时。
- Tauri 负责插件、权限边界、窗口与事件通道。
- Vue 负责视图、交互编排、命令分发和编辑器体验。
- 通用桌面能力优先使用官方插件，业务语义优先收敛到 Rust 领域内核。

核心原则：

- 领域优先：命令和事件使用文档、工作区、窗口等产品语义，不使用“通用文件工具”命名。
- 单向边界：前端不直接越权访问原生能力，所有业务入口收敛到 `src/services/tauri/`。
- 结构化契约：Rust 命令返回 DTO，Rust 错误返回结构化错误对象，事件使用固定 payload。
- 命令单源：菜单、快捷键、命令面板和编辑器动作共享 `src/commands/registry.ts`。
- 根组件降级：`App.vue` 只做组合面，不承载大块领域副作用。

## 2. 运行时拓扑

```text
Vue UI
  ├─ App shell / layout / command routing
  ├─ focused editor / settings / theme components
  ├─ TipTap editor / Markdown plugins / export rendering
  └─ Pinia stores
        │
        ▼
Tauri Shell
  ├─ service-wrapped command invoke bridge
  ├─ service-wrapped event bridge
  ├─ capabilities / permissions
  └─ official plugins
        │
        ▼
Rust Domain Kernel
  ├─ document domain
  ├─ workspace domain
  ├─ window runtime
  ├─ watcher / startup / pending-open state
  └─ structured errors + DTOs
        │
        ▼
Native Plugins / OS APIs
  ├─ plugin-window-state
  ├─ plugin-dialog
  ├─ plugin-opener
  └─ notify / printing / window APIs
```

## 3. 边界定义

### 前端属于什么

- 编辑器渲染、命令分发、工具栏、命令面板和侧边栏交互
- TipTap 文档编辑、导出 UI、主题切换
- 对 Rust DTO 和事件 payload 的消费
- 应用级 UI 状态，例如侧边栏开关、命令面板、源码模式、图片预览
- Markdown parser/serializer 插件调度和 round-trip fidelity 测试

### Rust 属于什么

- 打开/保存文档与冲突检测
- 工作区目录过滤、创建、重命名、回收站删除
- 目录监听、事件聚合和跨窗口运行时状态
- 启动打开文件、多窗口待处理打开请求、原生窗口关闭拦截
- 结构化错误、事件 payload、命令返回 DTO

### 官方插件优先级

以下能力优先走插件，不在业务层重复实现：

- 窗口状态：`plugin-window-state`
- 对话框：`plugin-dialog`
- Reveal / 外链：`plugin-opener`
- CLI 参数：`plugin-cli`

> 设置/历史持久化不走插件：需落盘到用户目录 `~/.md-writer/`（plugin-store
> 路径锚定应用数据目录无法表达），属「插件不能表达业务语义」的例外，
> 由 Rust `commands/config.rs` 领域命令承担。

只有当插件不能表达编辑器业务语义时，才在 Rust 领域层补充逻辑。

## 4. 领域模型

### Document

- `open_document(path)` -> `{ path, content, lastModifiedMs }`
- `save_document(path, content, expectedLastModifiedMs, force)` -> `{ path, lastModifiedMs }`
- `import_document_image(sourcePath, documentPath)` -> `{ relativePath }`
- `resolve_document_image_path(documentPath, relativePath)` -> `{ absolutePath }`

`save_document` 在 Rust 内统一做冲突检测；冲突时返回结构化错误 `code = "document_conflict"`。

### Tabs（多标签）

- 真相源是 `src/stores/tabs.ts` 的 `tabs: TabState[]` + `activeTabId`；`src/stores/file.ts`
  降级为「活动标签投影层」，保留 `currentFile` / `hasUserEdit` 等旧 API 供编辑器、AI、
  导出等既有调用点继续使用，写操作全部落到活动标签
- `TabState` 持有 `content` / `baseline` / `isDirty` / `hasUserEdit` / `cursor` / `scrollTop` /
  `outline` / `wordCount` / `view`（源码模式、图片预览、搜索状态）/ `fileDeleted`
- 脏判定固定为 `hasUserEdit && normalize(content) !== normalize(baseline)`：
  编辑器挂载时会把序列化结果写回 `baseline`（消除 parser/serializer 归一化差异），
  只看内容比较会让刚恢复的脏标签瞬间变干净
- 每条路径只允许一个文档标签（`openOrActivate` 去重）；空白未命名标签会被打开的文件顶替
- 上限 `MAX_OPEN_TABS = 30`，超出时提示先关标签，不做静默驱逐（驱逐会丢未保存内容）
- 关闭协议（`useDocumentSession.requestCloseTab`）有两道防重：
  1. **按标签的重入锁**：同一标签的并发关闭请求复用第一个确认流程，不重复弹框
     （macOS 菜单 `⌘W` accelerator 与前端 keydown 可能同时到达）；
  2. **取消冷却（1s，滑动）**：用户点「取消」后窗口内的重复请求直接按取消处理，
     每次被忽略都把窗口往后推——按住 `⌘W` 或模态框关闭后系统投递积压按键时，
     不会「关掉一个确认框又冒一个」。`closeAllTabs` / `closeOtherTabs` 显式遍历
     传 `ignoreCooldown`，整批关闭不受冷却影响。
  关闭标签后 `⌘W` 语义：仅当只剩一个空白未命名标签时命令返回 false，按键回退给
  原生窗口关闭；用户取消或保存失败时返回 true 吃掉按键，否则会继续触发窗口关闭确认。

### Session（窗口会话）

- 命令：`read_session(label)` -> `payload`、`write_session(label, payload)`、`clear_session(label)`
- 位置 `~/.md-writer/sessions/<label>.json`，`label` 来自窗口，非法字符替换为 `_`
- Rust 侧用 `serde_json::Value` 承载 payload（加字段不必改 Rust），原子写 + 读到损坏 JSON
  返回 `Null`（会话是尽力而为，坏文件不能阻塞启动）
- 前端 `services/tauri/session.ts` 做防御式解析（`parseSession`），
  `composables/useTabsSession.ts` 负责恢复与防抖写入（500ms + 15s 保底 + 关窗口前 flush）
- 会话只存结构、未保存内容与光标/滚动，不存 asset URL 与撤销栈

### Workspace

- `list_workspace_entries(rootPath)` -> `WorkspaceEntry[]`
- `create_workspace_entry(parentPath, kind, name)` -> `{ path, kind }`
- `rename_workspace_entry(path, newName)` -> `{ path }`
- `trash_workspace_entry(path)` -> `void`
- `watch_workspace(rootPath)` / `unwatch_workspace(rootPath)`

目录过滤规则固定在 Rust：

- 目录
- Markdown：`md` / `markdown`
- 文本：`txt`
- 图片：`png` / `jpg` / `jpeg` / `gif` / `webp` / `svg`

### Window

- `open_editor_window(path?)`
- `consume_window_open_request()`
- `consume_startup_open_request()`
- `refresh_native_menu_shortcuts(shortcuts)`
- `print_document`
- `reveal_in_finder`
- `set_window_background_color`

### Events

固定事件集合：

- `menu-event`
- `window-close-requested`
- `app-open-paths` -> `{ paths, source }`
- `workspace-changed` -> `{ rootPath, kind, paths }`

### Settings

- 设置持久化走 Rust `commands/config.rs`（`read_app_settings_command` /
  `write_app_settings_command`），存储于 `~/.md-writer/settings.json`；
  打开历史存储于 `~/.md-writer/history.json`（`read/write_app_history_command`）
- 旧 `app_data_dir` 下设置/历史文件在首次读取时自动迁移（旧文件改名 .bak 保留）
- `settings` store 只管理 UI 配置和主题，不管理文档/工作区/窗口运行时
- AI 域配置独立存储：`~/.md-writer/ai-config.json`（Provider/预设/全局参数）、
  `ai-usage.json`（token 统计）、`model-cache.json`（模型列表缓存）、
  `sessions/`（持久化会话）——均由 Rust 命令管理，前端不直接写盘
- AI 可用性由 `aiConfig` store 统一判定（`isAiUsable`）：`global.enabled`
  总开关打开 **且** 存在「已启用并配置了默认模型」的 Provider。
  悬浮菜单、命令面板与 AI Dock 共用该判定，未满足时 AI 入口禁用而非报错

### 编辑器悬浮菜单（BubbleMenu）

- 选中文本后弹出，普通格式命令直接走 `runBubbleMenuAction`
- 末尾的「AI」下拉列出选区类 AI 命令（清单在
  `tiptap/editor-commands.ts` 的 `BUBBLE_MENU_AI_COMMANDS`），
  点击后 `MarkdownEditor` 只 emit `ai-command`，由 `App.vue`
  经 `executeCommand(id, 'ui')` 转发到 AI 编排——编辑器不直接调 AI 服务
- `ai.*` 命令虽然多数注册为 `editor` 作用域，但由 `useCommandDispatcher`
  以 `isAiCommand()` 提前分流到 AI 编排，不进入编辑器命令链

### 设置面板样式

- 设置页各面板的通用外观（卡片、分组标题、设置项标题与说明文字）统一定义在
  `src/assets/styles/settings.css`，由 `main.ts` 全局导入
- 面板组件只写自己特有的样式；共享类名（`settings-section-card` /
  `settings-row` / `settings-row-title` / `settings-row-desc` 等）不要再在
  scoped 样式里各复制一份——scoped 作用域互不可见，漏复制就会让整块面板失去样式

### Export

- HTML / 微信导出由前端渲染器负责
- PDF 走原生打印能力
- 导出文件写入仍通过 Rust `save_document` 落盘

## 5. 核心数据流

### 打开文件

1. 前端通过 `document.ts` 调用 `open_document(path)`
2. Rust 读取文件并返回内容与 `lastModifiedMs`
3. `MarkdownEditor` 解析 Markdown 为 ProseMirror 文档
4. 编辑器在加载后立即序列化一次，建立“规范化基线”

### 保存文件

1. 前端将当前内容和 `expectedLastModifiedMs` 提交给 `save_document`，并带 `reason`
   （`auto` / `manual`）与历史保留策略 `history`（`enabled` / `maxCount` / `maxDays`）
2. Rust 比较磁盘最新时间和期望值
3. 如果冲突，返回 `document_conflict`
4. 前端提示用户，必要时带 `force: true` 重试
5. 校验通过后，`history::maybe_snapshot` 在写盘**之前**快照磁盘旧内容（见下节）
6. `fs_utils::atomic_write` 落盘：临时文件 + `sync_all` + `rename`
7. 返回 `snapshotWarning`（非空时前端提示“已保存，但…”，保存本身仍算成功）

### 保存前快照与历史恢复

**存储布局**：历史与文档同目录，`.` 开头的隐藏目录 `HISTORY_DIR_NAME = ".md-writer-history"`。
每份快照是 `<stem>.<YYYYMMDD-HHmmss>[-N].<ext>`，同秒写入自动加 `-1` / `-2` 序号；旁边一个同名
`.sha256` 文件只存摘要，不含内容。快照直接复制磁盘旧文件的**原始字节**，不经过 `String`，
所以 GB18030 / 带 BOM 的文件恢复后编码与字节完全一致。

**分区作用域**：一个目录只有一个历史目录，但里面可能混着多份文档的快照。`list` / `clear` /
`cleanup` / `relocate` 全部按 `stem.ext` 前缀筛选，禁止整目录操作——否则清 A 的历史会连带删掉 B 的。

**触发与节流**（`commands/history.rs`）：

1. `save_document` 读到旧内容后算摘要，与磁盘旧文件摘要相同则跳过（重复保存不产生快照）
2. `reason = "auto"` 时，距**最新一份快照**不足 `AUTO_THROTTLE_SECS`（300 秒）则跳过；
   `manual` 不节流，每次保存都留一份
3. 写入走 `SNAPSHOT_LOCK`（全局互斥），避免并发保存产生同名文件
4. 写完按 `maxCount` / `maxDays` 清理，只清当前文档前缀；删单份优先回收站，
   回收站不可用时退化为直接删除（历史是派生数据，不因回收站失败而报错）
5. 任何一步失败只返回 `snapshotWarning`，**绝不阻断保存**

**惰性校验**：`list_document_history` 只 stat 文件并读 `.sha256` 文件内容，不打开正文、不重算摘要，
返回 `id` / `created_at_ms` / `size` / `sha256` / `digest_missing`。前端据此显示三态
（未校验 / 已校验 / 校验失败）。真正比对摘要发生在 `read_document_history` 与
`restore_document_history`，不一致直接拒绝。摘要只用于发现意外损坏与截断，不承诺防篡改。

**恢复的两种落点**：

- 另存为（默认）：写到 `<名>.restored-<时间戳>.<ext>`，重名自动加序号，不碰当前文档
- 覆盖当前文档：要求显式 `confirm_overwrite`，且覆盖**前再快照一次**当前磁盘内容——
  恢复动作本身不能变成新的数据丢失窗口
- 目标路径必须落在文档所在目录内：`canonicalize` 父目录后按路径组件比较，
  不用字符串 `starts_with`（否则 `/a/doc-secret` 会被 `/a/doc` 前缀误放行）

**覆盖恢复后的前端契约**（三步，缺一不可）：

1. 调 `restoreDocumentHistory(id, path, 'overwrite', target, true)`
2. 用返回的 `path` / `lastModifiedMs` 重载标签内容（`reloadDocumentIntoTab`），清 dirty
3. `tabsStore.requestHistoryReset(tabId)` 自增 `historyResetToken`，`MarkdownEditor` 侦听后走
   `replaceDocumentAndResetHistory`：`EditorState.create({ schema, doc, plugins })` 重建状态，
   使 prosemirror-history 归零。少了这步，一次 `undo` 就能把刚恢复的内容撤回成覆盖前的样子。
   注意 `@tiptap/vue-3` 的 `Editor.state` 是防抖 `reactiveState`，重建后必须手动同步
   `reactiveState.value`，否则 `editor.state` 仍指向旧状态

**随文件生命周期同步**（`commands/workspace.rs` 调用 `history::`）：
- 改名 / 移动文件：`relocate_document_history(old, new)` 搬迁该文档的历史目录，失败回 `historyWarning`
- 删除文件：`trash_document_history(doc)` 一并清掉历史，失败同样只回 `historyWarning`
- 移动 / 删除目录：不动目录内部各文档的历史（随目录一起搬走，路径自然对齐）

**隐藏目录的隔离**（缺一处就会漏进用户视野；`.images` 图片目录刻意保留在文件树里）：

- `list_workspace_entries` 跳过 `.` 开头目录，但保留 `.images`（方便查看文档图片）
- watcher 聚合事件时按路径分段判定 `is_history_path` 后丢弃，避免快照写入触发文件树抖动
- 全文搜索 `WalkBuilder` 显式 `.hidden(true)`，历史目录不进搜索结果

**历史版本 Diff**（`src/utils/text-diff.ts` / `src/components/History/HistoryDiffView.vue`）：

- 对比范围固定为「历史版本 ↔ 当前编辑内容」，不做两个历史版本互比，也不比磁盘当前文件。
  选中历史版本后默认进入对比；右栏取 `tabsStore` 的内存内容（含未保存修改），
  那一刻拍成字符串快照，对比期间继续编辑不会跳动。左栏走 `read_document_history`，
  摘要校验失败或活动标签不是该文档时禁用对比入口；Diff 本身不触发保存。
- 算法用 `diffArrays` 比较两侧的行数组：先统一 CRLF / LF，末尾单个换行不算新行；
  连续 `removed` 块后紧跟连续 `added` 块时按顺序配成 `changed` 行，多余的一侧留成
  `removed` / `added`。插入一行不会让后续所有行被误标成差异。
- 渲染用 CSS Grid 把左右单元格放进同一行，长行折行仍自动等高，因此只需一个滚动容器，
  不做 JS `scrollTop` 同步（原设计是双栏独立滚动 + 同步，实装为避免折行偏差改为单容器）。
- 工具栏提供「仅差异 / 全部内容」档位：初始按体积决定（超过 5000 行或 1 MB 字符默认仅差异），
  用户可随时切换。仅差异只保留差异行及前后 3 行上下文，并提示隐藏行数；统计始终按完整文档计算。
  窄屏（< 720px）退化为上下堆叠，相同行只渲染一份，纯增 / 纯删行的空侧直接隐藏。
- Diff 严格只读，没有「接受更改 / 一键恢复」；恢复仍走历史面板原有的「另存为恢复」与
  「覆盖当前文档」。全部计算都在前端完成，不新增 Rust 命令。

### 打开文件夹与目录监听

1. 前端调用 `list_workspace_entries(rootPath)`
2. 前端调用 `watch_workspace(rootPath)`
3. Rust watcher 聚合 `notify` 事件并按 `rootPath + kind` 合并
4. Rust 发送 `workspace-changed`
5. 前端刷新树并决定是否重载当前文档

### 外部文件变更

- 当前文档未修改：前端可直接重新调用 `open_document`
- 当前文档已修改：前端只提示，不自动覆盖编辑状态

### 启动打开与系统打开

- 冷启动请求进入 `StartupOpenRequests`
- 新窗口待打开文件进入 `WindowOpenRequests`
- 已加载窗口在运行期通过 `app-open-paths` 事件接收路径

### 多窗口

- 每个窗口拥有自己的前端状态
- 待处理的新窗口打开请求由 Rust 按窗口 label 存储并消费一次
- 窗口状态持久化由 `plugin-window-state` 负责
- 每个窗口的标签会话按 window label 独立落盘（`sessions/<label>.json`），互不覆盖

### 标签切换与编辑器实例

- **每个访问过的标签保留一个常驻 `MarkdownEditor` 实例**（`v-for` 面板 + `Map<tabId, 实例>`），
  切标签只切可见性（`visibility: hidden` + `inert`），不销毁实例。这是「撤销栈跨标签保留」的
  唯一可行方案：重挂载必然销毁 ProseMirror，undo 历史随之丢失
- 不能用 `display: none` 隐藏：它会让 ProseMirror 的 `coordsAtPos` / `scrollHeight` 失效，
  切回来滚动位置就丢了
- 切换协议（`App.vue` 里对 `activeTabId` 的 watch）：切走前 `flushTab`（落防抖内容）并记
  `scrollTop` → 标记已激活 → 投影字数/光标/大纲 → 首次挂载 `setCursorLine` + `setScrollTop`，
  之后只 `focus()`
- 编辑回写按 `tabId` 定位（`tabs.updateContent(tabId, …)`），迟到事件按标签丢弃
- 图片打开是**独立图片标签**（`createImageTab`，同图去重），不再占用文档标签视图
- 已知限制：源码模式 ↔ 富文本模式互切需要 `setContent` 灌回，那一步会产生新事务，
  撤销不能跨过它（与多标签改造前持平）；同一视图模式内切换标签，撤销栈完整

### 会话恢复

1. `useTabsSession.restoreSession()` 在**窗口打开参数之前**执行：先恢复标签，
   再把启动参数/拖入的文件叠加打开，顺序反过来会让会话覆盖新开文件
2. 恢复期间禁止写盘（`enabled` 未置位），否则启动时的空白占位会把真实会话覆盖成空
3. 有 `path` 且干净的标签从磁盘读内容；脏标签用会话里的内容快照（盘上是旧版本）
4. 文件已丢失：保留标签、标 `fileDeleted`，启动结束后一次性汇总提示，不逐个弹框
5. 恢复期间任何一步失败只跳过该标签，不阻塞启动

## 6. 权限模型

- Capability 只声明窗口真正需要的权限
- 前端业务层禁止直接 `invoke` / `listen` / `emit`
- 原生权限必须先经过 `src/services/tauri/` 封装
- 前端不得直接访问文件系统或自行实现 watcher 语义

## 7. 前端分层

```text
App.vue
  ├─ layout / modal / view composition
  ├─ useDocumentSession()
  ├─ useWorkspaceSession()
  ├─ useAppWindowSession()
  ├─ useTabsSession()
  ├─ useCommandDispatcher()
  ├─ useAppDomEvents()
  ├─ useImagePreview()
  └─ useExportActions()

src/commands/
  ├─ registry.ts      command ids, labels, default shortcuts, menu sections（含 table.* 表格命令）
  └─ menu-presets.ts  工具栏「格式」「表格」菜单的命令集与分组 id / 图标（默认布局与 v15 迁移共用）

src/stores/
  ├─ tabs.ts        multi-tab truth source (TabState / snapshot / restore)
  └─ file.ts        active-tab projection (kept API for legacy call sites)

src/services/tauri/
  ├─ client.ts      structured invoke + error mapping
  ├─ command-names.ts
  ├─ document.ts    document commands
  ├─ workspace.ts   workspace commands
  ├─ window.ts      window/native commands
  ├─ events.ts      typed event subscriptions
  ├─ event-names.ts
  ├─ asset.ts       convertFileSrc
  ├─ webview.ts     webview drag/drop subscriptions
  ├─ dialog.ts      plugin-dialog access
  ├─ clipboard.ts   plugin-clipboard-manager access
  ├─ opener.ts      plugin-opener access
  ├─ os.ts          plugin-os access
  ├─ window-state.ts
  ├─ session.ts     window session commands (~/.md-writer/sessions/)
  └─ config.ts       app settings/history commands (~/.md-writer/)

src/components/Editor/
  ├─ TabBar.vue     tab bar (dirty dot / middle-click close / drag sort / overflow)
  ├─ MarkdownEditor.vue
  ├─ HeadingRefPicker.vue  当前文档标题引用目录（分层缩进 / 搜索 / 键盘导航 / 死链修复）
  ├─ Sidebar.vue + focused sidebar panels/dialogs/menus
  ├─ CommandPalette.vue + focused list/input views
  ├─ ImagePreviewView.vue / SourceEditorView.vue
  └─ tiptap/
      ├─ extensions/
      └─ markdown/
          ├─ parser.ts / serializer.ts
          └─ plugins/

src/components/Settings/
  ├─ SettingsModal.vue
  ├─ ToolbarSettingsPanel.vue  工具栏自定义面板（命令库 / 分组管理 / 平铺↔菜单切换 / 菜单图标 / 导入导出 / 图标大小）
  ├─ focused settings panels and controls
  └─ theme editor / selector components

src/components/Layout/
  ├─ EditorToolbar.vue  顶部工具栏（分组渲染 / 拖拽排序 / 溢出折叠 / 自定义入口 / 菜单展开互斥）
  ├─ ToolbarGroup.vue   工具栏平铺分组（按钮行 + 左侧分隔线 + 拖放目标）
  ├─ ToolbarMenuButton.vue  工具栏菜单型分组（图标 + 名称 + ▾，下拉按命令分组分段，表格项按 isInTable 置灰；默认布局不使用，供用户自定义）
  ├─ ToolbarButton.vue  工具栏按钮（仅图标 + 悬停提示 + draggable + 大小两档）
  ├─ TitleBar.vue / PanelResizer.vue / StatusBar.vue
         （TitleBar 承载 Windows/Linux 的 HTML 菜单栏：文件 / 编辑 / 视图 / 格式 / 表格 / 帮助）

src/components/AI/
  └─ AiDock.vue    AI 对话面板（流式渲染、迭代、工作区整理清单）

src/composables/
  ├─ useAiSession.ts   AI 会话编排（流式消费/迭代上下文/持久化）
  ├─ useAiUsage.ts     AI 用量徽标
  └─ useToolbarGroups.ts  工具栏布局纯逻辑（resolveGroups / editableLayout / nonEmptyGroups / moveButton / setGroupKind / importLayout …）
```

规则：

- `App.vue` 只做组合，不直接接触 Tauri API
- 复杂副作用进入 session 或 feature composable
- 组件通过 props / emits 通信，命令通过统一 dispatcher 执行
- 命令 id 必须来自 command registry
- 新 Markdown 语法必须通过 markdown plugin registry 接入 parser/serializer

## 8. Rust 模块分层

```text
src-tauri/src/
  lib.rs          app bootstrap only
  error.rs        AppError
  models.rs       DTO + event payloads
  state.rs        runtime state + watcher runtime + AI request registry
  events.rs       event names + emit helpers
  menu.rs         native menu definition
  fs_utils.rs     atomic write primitives (temp + sync_all + rename)
  commands/
    document.rs   document commands
    workspace.rs  workspace commands
    window.rs     window/native commands
    image.rs      remote image fetch
    config.rs     app settings/history (~/.md-writer/) + migration
    session.rs    window sessions (~/.md-writer/sessions/)
    history.rs    document snapshot history (.md-writer-history/)
    search.rs     workspace full-text search
    ai.rs         AI commands (chat stream/complete/tools/sessions/usage)
```

规则：

- `lib.rs` 不承载业务实现
- 领域模块优先于“工具模块”
- DTO 和事件 payload 不散落在命令实现里
- 所有写盘一律走 `fs_utils::atomic_write` / `atomic_write_text`，禁止在命令里自己拼
  「写临时文件再 `rename`」或「先 `remove` 再写」——后者在 Windows 上有非原子窗口期

## 9. 维护约束

- 新增领域能力或边界变化，先更新本文件和 `ENGINEERING_STANDARDS.md`
- 新命令必须先判断是否已有官方插件可承担
- 新事件必须进入固定事件文件和类型定义
- 前后端接口变更必须同步更新测试和文档
