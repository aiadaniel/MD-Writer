# MD Writer Roadmap

更新时间：2026-12-17（对应版本 v2.5.1，已发布；v2.3.0 / v2.4.0 的多标签页、全文搜索、文件树拖动、数据安全、导出、图床等均已随版本发布）

## 项目定位

MD Writer 是一款跨平台 Markdown 编辑器，目标是用桌面原生边界和结构化编辑器内核，提供稳定、快速、可扩展的本地优先写作体验。

## 已完成阶段

### P0：架构基线重建 ✅

- [x] Rust 领域内核边界明确为 document / workspace / window
- [x] 统一 `AppError`、DTO、运行时 state 和事件模型
- [x] `App.vue` 降级为组合面，文档/工作区/窗口逻辑下沉为 session composable
- [x] README / ARCHITECTURE / 工程标准文档同步收敛

### P1：核心编辑器能力 ✅

- [x] TipTap 编辑器框架搭建
- [x] Markdown 解析与序列化
- [x] 标题、列表、引用、任务列表、表格、代码块、图片
- [x] 搜索替换、命令面板、快捷键、大纲、侧边栏
- [x] 文件脏状态与规范化基线

### P2：高级块与写作增强 ✅

- [x] KaTeX 数学公式
- [x] Mermaid 图表
- [x] Callout
- [x] Frontmatter
- [x] Wikilink
- [x] 上标 / 下标
- [x] Slash 命令
- [x] 块级拖拽

### P3：桌面运行时收敛 ✅

- [x] 工作区 watcher 聚合和统一 payload
- [x] 文档保存冲突检测移入 Rust
- [x] 启动打开 / 系统打开 / 新窗口待处理打开请求统一
- [x] 多窗口状态持久化
- [x] 目录树过滤规则固定在 Rust

### P5：AI 能力集成 ✅（2026-11-30 完成）

- [x] 多模型 Provider 配置（8 预设，本地 Ollama + OpenAI-compatible 远程）
- [x] AI Dock 对话面板（流式渲染 Markdown、迭代会话、版本 Diff）
- [x] 功能命令（总结/翻译/大纲/改写）+ 命令面板入口
- [x] AI 代码补全 ghost text（代码块内，Tab 接受 / Esc 放弃）
- [x] 智能体只读工具白名单（列表/统计/读头/工作区整理扫描）
- [x] Token 用量统计与按日/模型报表 + CSV 导出 + 状态栏徽标
- [x] 数据管理（会话空间统计、按期清理、二次确认）
- [x] 配置统一 `~/.md-writer/`（主设置/历史/AI 配置分文件，Rust 管理）
- [x] 选区悬浮菜单「AI 解析」下拉（复用理解选区/改写/翻译）；
      新增 `global.enabled` AI 总开关，未启用或未配置模型时 AI 入口禁用

### P5.5：编辑手感（v2.1.0 补齐）✅

- [x] 查找替换增强：正则模式、大小写敏感、结果计数、上一个/下一个、面板可拖动定位
- [x] 阅读模式三档宽度（窄 60vw / 中 75vw / 宽 95vw）与当前行聚焦
- [x] 代码块行号显示与一键复制
- [x] Tab 键缩进语义修复
- [x] 选区悬浮菜单剪切 / 复制
- [x] 选区整行背景高亮、代码块当前行高亮（fixed 定位，跟随滚动）
- [x] 状态栏：行/列、选区字数、总字数、预计阅读时长、保存状态、AI token、新版本徽标
- [x] 更新检查（GitHub / Gitee 版本比对，24h 间隔，可忽略版本、可关闭自动检查）

## 进行中

### P4：产品完善（v2.1.0 后原地复活，重新定级）

原 P4 的五项在 v2.0 / v2.1 期间已被部分消化，逐项重估后不再是同一优先级：

- [x] 快捷键自定义体验 — 已具备冲突检测（`useShortcutSettings.ts` `conflictWarning`）、
      单项 / 全部重置、录制态高亮；`src/commands/registry.ts` 已注册 66 个命令
  - [x] 快捷键面板搜索过滤、分组折叠、配置导入 / 导出（2026-12-12 完成）
      搜索命中描述 / 标题 / 命令 id，空分组整组隐藏，搜索期间强制展开；
      分组头点击折叠（▸/▾ + 计数徽标）；导入走「解析校验 → 冲突检测 → 整体取消或合并」
      （`utils/shortcut-io.ts` 纯逻辑 + 单测），导出为带版本号的 JSON 文件，
      读写经 Rust 新增 `read_text_file` / `write_text_file` 命令
- [x] 顶部工具栏（2026-12-12 完成，12-13 定稿）：`EditorToolbar.vue` + `ToolbarGroup.vue` +
      `ToolbarMenuButton.vue` + `ToolbarButton.vue` 组件族，默认布局为「文件 / 编辑」两个
      平铺分组；按钮只显示图标，悬停提示功能名与快捷键；
      设置可选小图标 / 大图标（1.5 倍，工具栏高度联动）。支持拖拽排序（`moveButton` /
      `moveButtonAcrossGroups` 纯函数 + 单测）、显隐切换（`view.toggleToolbar` 命令 +
      `Mod-Shift-t`）、窄窗口溢出折叠（ResizeObserver 检测 + 「更多 ▾」按钮）、设置面板
      「工具栏」标签页自定义布局（`ToolbarSettingsPanel.vue`：命令库浏览、分组增删改、
      平铺↔菜单切换、导入 / 导出 JSON、恢复默认）。
- [x] 「格式」「表格」应用菜单（2026-12-13）：「格式」收纳行内格式 / 标题 / 列表 / 块级
      共 17 项，「表格」收纳 14 项表格操作，位列「视图」与「帮助」之间；Windows / Linux
      走标题栏 HTML 菜单（`WINDOW_TITLEBAR_MENUS`），macOS 走原生菜单栏
      （`src-tauri/src/menu.rs`）。光标不在表格内时表格整组置灰，合并 / 拆分再按单元格
      选区状态细分（与悬浮菜单同一 `canRunTableCommand` 判定源），macOS 侧经
      `sync_table_menu_state` 逐项 `set_enabled`。
      布局、显隐与图标大小持久化到 `settings.json`（`configVersion` 升至 16）。
- [ ] 导出能力增强（Word / 模板化导出）→ 移入 P8
- [x] 流程图或可视块级编辑 — Mermaid 已支持双击进入源码编辑（`mermaid-block.ts` textarea 编辑区）
  - [ ] 剩余：图形化拖拽式节点编辑（低优先级，投入产出比差）
- [x] 更完整的工作区行为测试与 Rust 单元测试 — Rust 侧 105 个 `#[test]`（10 个模块），
      前端 81 个 spec（813 个用例）
  - [x] `workspace.rs` 端到端场景（2026-12-12 完成）：创建 → 列举 → 重命名 → 列举
      全生命周期链、创建 / 重命名撞名与非法名称错误路径、watch / unwatch 注册幂等、
      真实 notify watcher 事件聚合（macOS 符号链接路径已 canonicalize 统一口径）、
      `read_text_file` / `write_text_file` 往返；trash 依赖桌面环境标 `#[ignore]`
- [x] 更细粒度的 capability 收敛与原生能力审计 — 已收敛为 `main-window` / `secondary-window`
      两份 capability，权限按需裁剪

## 后续规划（v2.2 起）

排序原则：先修「成本极低但明显硌手」的缺口，再补「每天都要用一次」的结构性能力，
最后才做内容形态与导出这类锦上添花项。

### P6：编辑体验补齐（低成本、高确定）✅ 全部完成

- [x] 拼写检查真正接线（2026-12-09 完成，批次 0）
      `src/components/Editor/tiptap/editor-spellcheck.ts` 统一「设置 → `spellcheck` 属性」映射，
      编辑器创建时写入 `editorProps.attributes`，运行期切换由 `MarkdownEditor.vue` 的 watch
      直接改 `view.dom`（`attributes` 只在创建时生效），源码模式 textarea 同步绑定
- [x] 编辑器内链接可直接打开（2026-12-09 完成，批次 0）
      `src/components/Editor/tiptap/editor-link-click.ts`：⌘/Ctrl+单击经
      `services/tauri/opener.ts` 交给系统浏览器；仅放行 `http(s)`/`mailto`，锚点与相对路径不拦截。
      普通单击仍留给光标定位——本应用的阅读模式只是放宽留白，编辑器始终可编辑
- [x] 定义列表接入（2026-12-10 完成）：`markdown-it-deflist` 按
      `markdown/plugins/deflist.ts` 插件模式接入（dl/dt/dd 三个节点 + 6 个 token handler
      + 3 个序列化器），`compat-schema.ts` 与真实 Editor 扩展
      `extensions/definition-list.ts` 同步注册；支持一术语多定义（平级 dd）、dd 内块级
      缩进续行、行内标记与完整往返。同日补输入期实时转换：`markdown-input.ts` 新增
      pending definition list 编排，`: ` 段落先保留字面前缀并用 CSS 装饰模拟外观，
      前缀后有内容且输入稳定时才一次 replaceWith 重建 dl > dt + dd；复用同一份
      composition 状态机（composing / suppressUntil 闸门 + compositionend 的
      forceCheck 兜底），组合输入期间不建任何空 dt/dd。Enter 续行 / 空 dd 跳出留待后续
  - [x] 缩写接入（2026-12-11 完成）：`markdown-it-abbr` 按
        `markdown/plugins/abbr.ts` 插件模式接入（preprocessor 摘除定义行 + 占位注释对、
        inline interceptor 整词包 abbr mark、token interceptor 占位段落建 abbreviationBlock、
        nodeSerializer 序列化定义行与缩进续行），`compat-schema.ts` 与真实 Editor 扩展
        `extensions/abbreviation.ts` 同步注册；支持多定义首个生效、围栏内定义按代码、
        CJK 紧邻不匹配、空全称不识别，往返保真。
        输入链路复用 pending 机制（`markdown-input.ts`），敲入 `*[label]: ` 后继续输入
        全称即整体转成 abbreviationBlock，组合输入期间不建空块。斜杠命令「缩写」可插入
        定义行。导出链（model / build-export-tree / html / wechat / utils）同步适配。
        同日修复「保存重开后全部变正文」：定义行兼容 `*[x]:全称`（无空格）与
        `*[x]：全称`（全角冒号）、CRLF 换行；块尾 Enter 跳出定义块（此前正文会被
        吞进全称）；连续定义转换后把选区搬进新块（此前只剩首字母）；正文引用改为
        编辑期实时 mark 化（`applyAbbrMarks` 挂在 `MarkdownInput` 的 appendTransaction
        上，复用 IME 闸门）；整词匹配抽为 `markdown/abbr-match.ts` 供解析与编辑共用，
        紧邻标签（`HTML,CSS`）不再漏标。
- [x] 转到行（Ctrl/Cmd+G）— 编辑 / 阅读 / 源码三模式共用 `GotoLineDialog.vue`，
      TipTap 与 textarea 分别把目标行滚到视口约 40% 处
- [x] 打字机滚动（2026-12-11 完成）：光标所在行始终停在编辑区垂直中线，编辑模式
      （TipTap）与源码模式（textarea）同时生效。几何换算抽为 `typewriter-scroll.ts`
      纯函数（`centeredScrollTop` / `centeredScrollTopForLine`），调度 / 抑制 / 指针让位
      统一收在 `use-typewriter-scroll.ts`，两种模式共用同一套编排。
      触发点只有「光标真的动了」：选区变化、文档更新、编辑器获得焦点，**不监听 scroll**
      —— 用户滚动浏览时不会被强行拉回，下一次按键才重新居中。以下场景主动让位：
      程序化跳转（大纲定位 / 跳转到行 / 查找跳转，时间窗抑制 320–420ms）、鼠标按下期间
      （拖选松开后补一次居中；拖滚动条不改选区，完全不动）。
      文档末尾渲染半屏高的尾部留白（按容器 `clientHeight` 实测，ResizeObserver 跟随），
      否则最后几行永远到不了中线；源码模式给 textarea / 行号栏 / 高亮镜像层同步补同样的
      下内边距，避免三者 scrollHeight 不一致导致行号错位。设置项 `typewriterScroll`
      默认关闭（configVersion 8→9），「设置 → 编辑器」可开启。
      修复过程中发现并修正一处坐标口径错误：行号推算的是内容坐标，不能当视口坐标喂给
      `centeredScrollTop`，否则 scrollTop 非 0 时会反复滚动。
- [x] 自动配对括号 / 引号（2026-12-11 完成）：`extensions/auto-pair.ts` 接管
      `()` `[]` `{}` 与 `"` `'` 的输入——左半自动补右半、光标居中，右半遇已存在则跳过，
      Backspace 在空对中间一次删两半，选区上输入左括号则整体包裹并保持选中。
      刻意排除 Markdown 行内定界符（`` ` `` `*` `_` `~` `^` `=` `|`），避免抢在
      markdown-input / input rules 之前吞掉闭合符；代码块 / Mermaid / 数学块 / Frontmatter
      / 行内 code mark 内一律不配对；IME 组合期间不介入。设置项 `autoPair` 默认关闭
      （开启后链接 / wikilink 等「敲入闭合符即时转换」的语法可能需重开文档才成型）。
- [x] 纯文本粘贴（Ctrl/Cmd+Shift+V）— 默认快捷键走原生 paste 事件读取 `text/plain`，
      自定义快捷键 / 菜单 / 命令面板走 dispatcher 异步读取剪贴板；源码模式沿用 textarea 原生粘贴，
      编辑 / 阅读模式复用 `insertMarkdown` 按 Markdown 结构插入

### P6.5：数据安全（保存前快照 / 文档历史）

背景：`src-tauri/src/commands/document.rs:188` 的 `atomic_write` 已是「临时文件 + `sync_all` +
`rename`」，macOS / Linux 上不会写出半截文件，但**覆盖即销毁**旧内容——没有 `.bak`、没有快照、
没有恢复入口。`autoSave` 默认关闭、间隔 30 秒（`src/stores/settings.ts:64`），一旦开启，误改会在
30 秒内被写盘固化。另外 Windows 分支是 `remove_file` 后再 `rename`，两步之间留有非原子窗口期。
结论：自动备份与 P9 原「文档历史版本」是同一件事，合并为这一项，优先级提到多标签页之前。

- [x] S1 保存前快照 + 历史列表 + 另存为 + 覆盖恢复（2026-12-12 完成：代码与自动化验证通过，三平台手工验收待做）
  - 存储：文档同目录 `.md-writer-history/<stem>.<YYYYMMDD-HHmmss>[-N].<ext>`，同秒写入自动加 `-1`
    `-2` 序号；每份快照旁写一个同名 `.sha256`（SHA-256 只用于发现意外损坏与截断，不承诺防篡改）。
    快照保存磁盘旧文件的**原始字节**，不经过 `String` 转换，GB18030 / BOM 文件恢复后编码不变。
    隐藏目录按文档前缀分区，`list` / `clear` / `cleanup` / `relocate` 一律按 `stem.ext` 过滤，
    不会误伤同目录其它文档的历史。
  - 触发：`save_document` 内、原子写之前快照**磁盘上的旧内容**（不是内存新内容）；
    新旧内容相同则跳过；自动保存按「距最新快照 ≥ 5 分钟」节流（`AUTO_THROTTLE_SECS = 300`），
    手动保存不节流。快照失败只回一条 `snapshot_warning`，保存本身照常成功。
  - 命令：`list_document_history` / `read_document_history` / `restore_document_history` /
    `delete_document_history` / `clear_document_history`。列表只返回 `id` / 时间 / 大小 /
    `sha256`（缺失时置 `digest_missing`），**不读正文、不重算校验**——校验推迟到预览或恢复时。
    `restore` 支持另存为（`<名>.restored-<时间戳>.<ext>`，重名自动加序号）与覆盖当前文档两种；
    覆盖需显式 `confirm_overwrite`，且覆盖前再快照一次，避免恢复本身变成新的数据丢失点。
    另存为 / 覆盖目标必须落在文档所在目录内（`canonicalize` 父目录 + 路径组件比较，防
    `/a/doc-secret` 这类前缀误放行）。
  - 前端：菜单「文件 → 历史版本…」（无默认快捷键）+ 命令面板 `file.documentHistory` +
    `src/components/History/HistoryPanel.vue`：列表按时间倒序、三态校验标记
    （未校验 / 已校验 / 校验失败）、只读预览、另存为、单份删除、清空、空态提示。
    覆盖恢复成功后由面板回调 `reloadDocumentIntoTab` 重载内容，并通过
    `tabsStore.requestHistoryReset` 让编辑器重建 `EditorState` 以清空撤销栈，
    mtime 与 dirty 一并归零（不重建状态的话，一次 `undo` 就能把刚恢复的内容撤掉）。
  - 设置：`保留历史版本` 开关 + 保留份数（默认 30，5–100）+ 保留天数（默认 7，1–90），
    `configVersion` 升到 11 并带迁移默认值；备份位置当前固定同目录，全局目录仍待做。
  - 清理：保存后按份数 / 天数清理旧快照，只清当前文档前缀；删单份优先走回收站，
    回收站不可用时退化为直接删除（历史是派生数据，不能因为回收站失败就报错）。
  - 配套：`list_workspace_entries` 跳过 `.` 开头目录但保留 `.images`（后改：图片目录要可见）；watcher 事件按路径
    分段判定 `is_history_path` 后丢弃，避免快照写入触发文件树抖动；全文搜索 `WalkBuilder`
    显式 `.hidden(true)`，历史目录不进搜索结果；改名 / 移动时 `relocate_document_history`
    搬迁历史目录，删除文件时 `trash_document_history` 一并清掉，失败只回 `history_warning`。
- [x] S2 历史版本 Diff 视图（2026-12-12 完成：代码与自动化验证通过，三平台手工验收待做）
  - 依赖：`diff@9`（jsdiff，BSD-3-Clause）。**不装 `@types/diff`**——它从 8.0 起已退化为
    stub 并标记 deprecated，jsdiff 9 自带类型。计划原写的 `npm i -D @types/diff` 据此作废。
  - 对比范围只有一种：**历史版本 ↔ 当前编辑内容**。不做两个历史版本互比，也不比磁盘当前文件。
  - 右栏取 `tabsStore` 里的内存内容（含未保存修改），选中历史版本即快照成字符串并进入对比，
    对比期间继续编辑不会跳动；重新点「对比」才刷新。
  - 算法：`src/utils/text-diff.ts` 的 `buildSideBySideDiff` 先按行切分再用 `diffArrays`
    求最短编辑脚本，然后把「连续删除块 + 紧跟的连续新增块」按序号两两配成 `changed` 行，
    多出来的一侧留成 `removed` / `added`。插入一行不再导致后续所有行被误标（对比 AI Dock
    内联旧算法的行为）。
  - 行尾归一化：CRLF 统一成 LF，末尾换行符不算多出一行（但再多一个换行就是真实空行）。
    历史快照是磁盘原始字节、当前内容来自编辑器序列化，不做这层归一化会整篇标红。
  - 视图：`src/components/History/HistoryDiffView.vue`，CSS Grid 同一 row 内左右单元格
    **高度自动一致**，长行折行也不会错位，因此只需一个滚动容器，不用 JS 同步两侧 scrollTop。
    行号列固定宽度、新增绿底 `--success-bg` / 删除红底 `--error-bg`、空缺侧淡底。
    窄屏（< 720px）退化为上下两段：相同行只渲染一份，纯新增 / 纯删除行的空侧直接隐藏。
  - 显示范围：工具栏提供「仅差异 / 全部内容」档位，仅差异时保留差异行前后各 3 行上下文并
    提示隐藏行数；初始档位按体积决定（超过 5000 行或 1 MB 默认仅差异）。统计始终按完整文档计算。
  - 入口：选中历史版本后默认进入对比；历史面板顶部保留「预览 / 对比」分段控件可回退。
    对比严格只读，不提供「接受更改」，恢复仍走原有的「另存为恢复」「覆盖当前文档」两个按钮。
    活动标签不存在（文档已关闭）或版本损坏时按钮禁用并提示。
    左侧列表宽 240px，按钮统一 `white-space: nowrap` + `flex-shrink: 0`，窄面板由元信息截断让位。
  - 测试：`src/utils/__tests__/text-diff.spec.ts` 17 个用例覆盖纯新增 / 纯删除 / 修改配对 /
    连续块多余侧 / 空文本 / CRLF 与末尾换行 / 行号连续 / 首个差异下标 / 大文件折叠与展开 /
    `shouldCollapseBySize` 阈值。布局另用临时 vite 页面 + Chrome headless 截图核对过宽屏、
    窄屏、窄面板与深色模式。
- [ ] S2 其余增强：全局备份目录索引、历史版本 Diff 视图的「忽略空白」开关
- [x] 顺手修 Windows `atomic_write` 窗口期（2026-12-12 完成）：新增 `src-tauri/src/fs_utils.rs`
      `atomic_write` / `atomic_write_text` 统一实现，写临时文件 + `sync_all` + `rename`，
      去掉 Windows「先 `remove_file` 再 `rename`」那段非原子窗口；`rename` 失败时清理临时文件
      并返回带中文提示的 `Io` 错误。`commands/document.rs`、`commands/workspace.rs`、
      `commands/config.rs` 的写盘全部改走它。
- [x] 测试（2026-12-12 完成）：Rust 侧新增 34 个单测覆盖快照生成 / 只读磁盘旧内容 / 内容去重 /
      自动节流与手动不节流 / 同秒序号 / GB18030 字节保真 / 列表只读元信息 / 前缀隔离 /
      篡改与缺校验拒绝 / 另存为重名与越界 / 覆盖确认 / 删除清空隔离 / 保留清理 / 改名移动迁移 /
      隐藏目录不进文件树与搜索 / watcher 忽略；前端补 `history.spec.ts`、
      `replaceDocumentAndResetHistory`、`requestHistoryReset` 与设置迁移断言；
      S2 另补 `text-diff.spec.ts` 17 个用例与 `shouldCollapseBySize` 阈值断言。
      最终自动化：`cargo test` 148 passed / 1 ignored，`vitest` 85 文件 / 904 测试通过。

### P7：文档组织（当前与 Typora 差距最大的一块）✅ 基本完成（剩尾项）

- [x] 多标签页（2026-12-12 完成，代码完成、待手工验收）：`src/stores/tabs.ts` 落为唯一真相源
      （`tabs[] + activeTabId`），`src/stores/file.ts` 降级为「活动标签投影层」，
      保留 `currentFile` / `hasUserEdit` 等旧 API 不动。标签栏 `TabBar.vue` 支持拖拽排序、
      中键关闭、未保存标记、`+` 新建与溢出横向滚动。编辑器改为**每个标签一个常驻实例**
      （`v-for` 面板 + `visibility:hidden` + `inert`），切标签不销毁实例，撤销栈/光标/滚动
      随标签保留（`display:none` 会让 ProseMirror 测量失效，故不用）。关闭标签、关闭其他、
      全部保存走统一的三按钮确认；关闭文件夹 = 关闭全部标签；图片打开为独立图片标签。
      窗口会话持久化到 `~/.md-writer/sessions/<window label>.json`（Rust `session.rs` 原子写，
      读到损坏 JSON 按空会话启动），重启恢复标签顺序、活动项、光标与未保存内容。
      命令与菜单新增 `file.closeTab`(⌘W) / `file.closeOtherTabs` / `file.saveAll`(⌘⌥S) /
      `tab.next`(⌘⇧]) / `tab.previous`(⌘⇧[) 与 `tab.jump1..9`（默认无快捷键：
      ⌘数字撞标题命令，⌥数字在 macOS 被 Option 改写成特殊字符）。
- [x] 跨文件全文搜索（2026-12-12 完成）：Rust 新增 `search_workspace` /
      `cancel_search`（`commands/search.rs`，14 个测试，含 CJK 列号口径、GBK 编码文件可搜、
      二进制 / 大文件跳过与结果上限）；前端服务层 + `stores/search.ts` 状态管理
      （防抖 300ms、少于 2 字符不搜、扁平化命中与上下导航）；`WorkspaceSearchPanel.vue`
      按文件分组、显示行列号、命中统计（文件数 / 命中数 / 耗时 / 上限提示），
      侧栏入口接线，点击命中按行列定位并选中内容。
      已知边界：命中上下文片段预览未做。
- [x] 标题折叠（2026-12-11 完成）：`extensions/heading-fold.ts` 在标题左侧 gutter
      渲染折叠按钮（默认「▾ H1」，折叠后「▸ H1」），点击折叠该标题「管辖区间」内的
      全部块（到下一个同级或更高级标题为止），只保留标题。几何计算抽为 `fold-model.ts`
      纯函数（章节切分 / 稳定 key / 隐藏区间合并 / 可见性 / 修剪）并配 16 个单测。
      隐藏用 Decoration + `display:none`，不改文档、不影响序列化；嵌套折叠合并为连续
      区间，被外层覆盖的标题按钮随内容隐藏；折叠时若光标落在隐藏区，选区收回到标题。
      折叠状态按「层级+文本+同名序号」的稳定 key 保存，增删其它段落不漂移；
      按文件路径持久化到 `~/.md-writer/history.json` 的 `foldedHeadings` 字段
      （`AppHistoryContainer` 新增该字段，serde default 兼容旧文件）。
      大纲面板标题栏提供「收起正文 / 展开正文」按钮（与大纲树的层级展开/收起区分，
      中间以分隔线隔开），命令 `editor.foldAll` / `editor.unfoldAll` 进入视图菜单与
      命令面板（快捷键 `Mod-Alt-[` / `Mod-Alt-]`）。点击大纲条目时，若目标标题被自身或
      祖先折叠覆盖，先自动展开使其可见（`expandHeadingForPos`），再滚动定位，光标落在
      该标题行末尾。
      大纲点击光标定位修复：`scrollToPosition` 改为「先聚焦再设选区」并下一帧兜底，
      解决失焦态下 `setTextSelection` 不写 DOM、`focus()` 恢复旧光标的问题（`scrollToLine` /
      `gotoLine` 同修）；深色模式下当前行高亮 `html.dark .mk-line-focus` 提亮到 0.22 透明度。
- [x] 大纲反向高亮（2026-12-10 完成）：编辑器滚动容器 rAF 节流采样各标题 DOM 顶部，
      取判定线（容器顶下方约 4 行）之上最近的标题作为 active；选区变化（点击标题 / 移动光标）
      另按「光标所在或之前最近的标题」上报，两条路径共用缓存、后发生者生效。
      经 `useAppEditorState` 上报；`SidebarOutlinePanel.vue` 加 active 高亮、自动展开激活项祖先
      并把它滚到面板可视区。判定与祖先展开抽为 `outline-active.ts` 纯函数并配 16 个单测
- [x] 文件树拖到编辑区插入引用（2026-12-12 完成）：拖拽源只写一种 MIME
      （`application/x-markdowned-tree-entry`，载荷 `{path, kind}`），语义由**落点**决定；
      非图片节点拖入生成 `[[<相对文档目录的路径>|<去扩展名文件名>]]`（同目录强制带 `./`，
      否则会被 resolver 当 basename 查索引）；图片仍走原有相对路径插图；目录与「当前文档自己」
      在 dragover 阶段给禁止光标、drop 只吃掉默认行为。配套：`resolveFrom()` 把相对 target
      拼成绝对路径，`wikilinkResolver.resolve(target, baseDir)` 与点击链路同步传入文档目录。
- [x] 文件树拖到目录节点移动（2026-12-12 完成）：`move_workspace_entry(source, target_dir)`
      （同目录幂等返回、撞名报错、目录防拖进自身子树、跨卷 EXDEV 走 copy+remove）；
      拖拽落点判定 `canMoveInto()` 在 dragover 阶段给合法/禁止光标与整行高亮，
      **文件行也是落点（落到该文件所在文件夹）**，避免只能瞄准目录行；
      标签路径与标题折叠记录按前缀整棵迁移。
- [x] 文件树内拖动移动（剩余部分，2026-12-12 完成）：
      **拖到列表空白区域 = 移回工作区根目录**（节点行吃掉自己的拖拽事件，含非法落点，
      所以冒泡到面板的一定是空白处；搜索结果是扁平视图不接拖放）；
      **移动后自动重写正文相对引用**：`services/reference-rewriter.ts` 纯函数，
      同时处理「文档自己换目录」与「别的文档指向被移动文件」两种失效，
      跳过代码块 / 行内代码 / 锚点 / 外链 / 绝对路径 / basename 型 wikilink。
      已打开文档改内存缓冲并标脏（可复核、可撤销）；未打开的 Markdown 就地重写
      （`services/reference-rewriter-io.ts`，隐藏目录跳过、单次上限 600 个文件、
      读不出就跳过不回写）。仍不处理：`.txt` / 代码文件里的路径。

### P8：内容形态与导出（2026-12-12 完成主体，三平台手工验收待做）

先修导出 BUG：原「导出 PDF」直接对主窗口调用 `WebviewWindow.print()`，打印的是整个应用 UI
（含 TAB 标签），正文丢失。最终方案**完全不走打印**：按当前编辑器内容渲染正文 HTML →
`html2canvas` 绘制成一张长 canvas → `utils/export/pdf.ts` 按 A4 内容区切片，每页一张 JPEG
图像 XObject 自拼 PDF → 保存对话框直接落盘（`write_binary_file`）。跨平台版式一致、
不依赖系统打印驱动与 CJK 字体嵌入，代价是文字层不可选中 / 搜索（图像型 PDF）。
独立打印窗口方案（`print-N` / `open_print_window` / `consume_print_document`）已整体移除，
`print_document` 命令及相关 Rust state / models / 前端 `print-window.ts` 一并清理。
HTML / 微信导出链路未受影响。

PDF 导航：`utils/export/pdf.ts` 生成 `/Outlines` 书签树（UTF-16BE 中文标题、层级不跳级、
`/PageMode /UseOutlines` 打开即显示），并为文档里 `[TOC]` 的条目生成 `/Subtype /Link`
批注，目录文字可点击跳转；标题锚点由 `html-to-png.ts` 的 `measureContent()` 在离屏 DOM
里量出，再按切片页高换算成 PDF 页与 `FitH` 坐标。图像型 PDF 因此也能快速定位。

画布排版修正（用户截图反馈）：一级标题下划线贴字、二级标题竖线偏上，根因是
html2canvas 的 CJK 基线偏移 + 克隆 iframe 视口与真实视口不一致。现让 `windowWidth`
取 `window.innerWidth` 保证两次布局一致，关闭 CSS 边框后由 `drawHeadingDecorations()`
直接在画布上检测标题文字墨迹范围，再据此画下划线（墨迹下方 0.22em）与竖线（与墨迹居中、
高度约等于字高），不再硬编码字体补偿值。

- [x] `[TOC]` 支持 + 导出 HTML 标题锚点 id（2026-12-12 完成）
      `markdown/plugins/toc.ts` 用前置注释替换独占一行的 `[TOC]`，token 拦截生成 `tocBlock`，
      序列化写回 `[TOC]`；`extensions/toc.ts` 渲染可点击目录并跳转标题。
      导出侧 `utils/heading-id.ts` 生成锚点（重名自动加序号），`buildExportTree` 产出 `tocBlock`，
      HTML / 微信 renderer 同步输出目录与 `id`；序列化器保留原始短码文本，往返保真。
- [x] Word（docx）导出（2026-12-12 完成）
      `src/utils/export/docx.ts` 复用 `buildExportTree` 的 AST，直接用已有 `fflate` 手工拼 OOXML
      ZIP 包（不新增第三方 docx 库）：段落 / 标题 / 列表 / 引用 / 代码块 / 表格 / 图片 / 目录，
      本地图片由 Rust `read_local_image_data_url` 读入后内嵌，写盘走 `write_binary_file`（base64 +
      原子写）。菜单、命令面板与快捷键体系新增 `export.word`。
- [x] 长图导出（2026-12-12 完成，2026-12-12 修复渲染失败）
      `src/utils/export/html-to-png.ts`：导出 HTML → 内联图片为 data URL → `html2canvas`
      遍历离屏 DOM 绘制 → Canvas → PNG。原 SVG `foreignObject` 方案在 WKWebView 里报
      「长图渲染失败」，根因是 foreignObject 内容必须为合法 XHTML（正文含 `&nbsp;`、`<br>`
      等 HTML 语法），且 WKWebView 对「SVG 作为图片加载时渲染 foreignObject」支持不完整。
      `html2canvas` 为 MIT，附带 `css-line-break` / `text-segmentation` 两个 MIT 小依赖。
      宽度与清晰度倍数可在「设置 → 导出」配置，写盘复用 `write_binary_file`。命令 `export.image`。
- [x] 导出模板化（2026-12-12 完成）
      `ExportRenderOptions.template` + 「设置 → 导出」自定义 HTML 模板，支持
      `{{title}}` / `{{content}}` / `{{themeVars}}` / `{{date}}` / `{{metaTags}}` /
      `{{defaultStyles}}` 占位；主题 token 以 CSS 变量注入，打印样式含 `@page A4`。
- [x] 表格增强（2026-12-12 完成列宽部分）
  - [x] 列对齐（2026-12-10 完成）：单元格 `align` 属性 + 解析/序列化 `:---` / `:---:` / `---:`，
        悬浮表格工具条加左齐 / 中齐 / 右齐 / 清齐四个按钮，命令按整列同步更新所有行
  - [x] 列宽可拖拽（2026-12-12 完成）：`resizable: true` + Tiptap `colwidth` 属性；
        因标准 Markdown 无列宽语法，用表格前置注释 `<!-- md-writer-cols: 120,80,90 -->`
        记录列宽（`markdown/plugins/table-width.ts`），解析回填、序列化写回，往返保真。
        拖拽手柄样式在 `editor.css`。
  - 合并单元格方案待定：候选 ① 前置注释记录 colspan/rowspan 矩阵（与列宽同思路，
    改动最小、纯 Markdown 可读，但注释会随增删行/列失效需容错）；
    ② 用 HTML `<table>` 替代 Markdown 表格（可读性差、与现有 AST 冲突）；
    ③ 扩展 GFM 语法（无标准，兼容性差）。倾向 ①，需先定义增删行列的重算规则。
- [x] Emoji 短码（2026-12-12 完成）：`utils/emoji-shortcodes.ts` 常用短码表 +
      `markdown/plugins/emoji.ts` 行内拦截（atom 节点，Markdown 始终保留 `:shortcode:` 字面文本）
      + `extensions/emoji.ts` 的 InputRule（敲完闭合冒号立即替换）＋斜杠命令「Emoji」。
      导出链 `model / build-export-tree / html / wechat / docx / utils` 同步输出字形；
      Markdown 往返保真。注意行内拦截器未命中时**不能**提前写文本，否则解析器会重复写入。
- 自动化验证：`cargo test` 148 passed / 1 ignored；`vitest` 91 文件 / 932 用例通过；
  `npm run build`、`npm run lint`、`cargo check` 均通过。另用与 Tauri 相同 CSP 的 headless
  Chrome 实测长图 canvas → PNG 与 PDF 生成，像素级核对竖线/文字中心与下划线间距，
  产物经 `sips` 渲染为 595×842 PNG、xref 偏移逐个复核，4 个中文书签与 4 个目录链接批注解析正确；
  docx 用 ZIP + XML 解析验证结构。
- 剩余：Tauri 应用内手工验收（PDF 保存对话框、Word 真实打开效果、长图导出）。

### P9：长期方向

- [x] 图床上传（v2.5.0 上线、v2.5.1 补齐）：自定义图床系统，解决「必须先保存文档才能插图」的限制。共 9 个内置预设——7 个 S3 兼容（AWS S3 / 阿里云 OSS / 腾讯云 COS / 华为 OBS / 七牛云 Kodo / MinIO / 通用 S3）+ 2 个 HTTP（PicGo-Server / 自定义接口）；凭据 AES-256-GCM 加密存配置文件。详见 `docs/IMAGEBED-PLAN.md`、`docs/IMAGEBED-GUIDE.md`。
- 文档历史版本 → 已并入 P6.5（保存前快照 / 文档历史），不再单列
- [ ] 更强的插件化或扩展点设计
- [ ] 更稳定的多窗口协同体验
- [ ] 更完整的文档资源管理能力
