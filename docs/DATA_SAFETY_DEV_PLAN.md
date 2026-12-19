# 数据安全功能开发规划：备份恢复与版本安全

状态：M1 / M2 / M3 与 S2（T13–T17）已实现并通过自动化验证（2026-12-12），随 v2.4.0 发布  
日期：2026-12-12（发布状态更新于 2026-12-17）  
适用版本：markdown-ed v2.4.0 起  
对齐文档：`docs/ROADMAP.md` P6.5、`docs/ARCHITECTURE.md` §5、`docs/ENGINEERING_STANDARDS.md`

> 实现结果速查：Rust 侧新增 34 个单测，`cargo test` 148 passed / 1 ignored；前端 `vitest` 85 文件 /
> 901 测试全通过；`vue-tsc`、`eslint`、`vite build` 均无错误。相对规划稿共六处偏差：
> S1 两处：① 历史命令由 4 个增至 5 个（补 `delete_document_history`，单份删除不能靠 clear 凑）；
> ② 历史删除优先走回收站，macOS 无「控制 Finder」自动化权限时会退化为直接删除（历史是派生数据，
> 不因回收站失败而向用户报错）。
> S2 四处：① `diff@9` 自带类型，未安装已废弃的 `@types/diff`，项目统一 npm、无 `bun.lock`；
> ② 用 `diffArrays` 比较行数组替代 `diffLines` 文本块；③ CSS Grid 单滚动容器替代双栏独立滚动与 JS
> `scrollTop` 同步；④ 组件测试改为纯函数单测 + Chrome headless 截图（vitest 为 node 环境，无 DOM）。
> T12 与 S2 的三平台手工验收清单分别见 §9、§11.7。

## 1. 目标与范围

本规划只覆盖用户确认的范围：**备份恢复与版本安全**，并在既有架构内交付，兼容现有数据格式和用户体验，支持 macOS / Windows / Linux 三平台。

### 1.1 本次要做的事

- 保存前自动快照磁盘旧内容，形成可按文档查看的历史版本。
- 提供历史列表、只读预览、恢复（默认另存为）、单份删除、整体清空。
- 备份文件带完整性校验值；恢复前校验，损坏版本不可静默恢复到文档中。
- 按份数 / 天数清理旧版本，备份失败不阻断正常保存。
- 修复保存链路上的两个数据安全隐患：Windows `atomic_write` 的非原子窗口、`workspace` 非原子文本写入。
- 隐藏历史目录，避免出现在文件树、全文搜索和 watcher 事件中。
- 文档在文件树内重命名 / 移动时，历史快照跟随迁移到新名字 / 新目录；文档被删除时，其历史快照与校验文件一并删除（走系统回收站）。
- 覆盖式恢复成功后，前端重新读盘并重置编辑器撤销栈、`lastModifiedTime` 与脏标记，避免内存旧内容在下次保存时把恢复结果盖回去。
- 历史列表只返回文件名 / 大小 / 修改时间，摘要校验惰性化（预览或恢复时才校验），打开面板不读取快照内容。

### 1.2 本次明确不做的事

- 不加密备份、不引入密钥管理：用户未选择该功能，且加密会改变备份文件的可移植性和恢复路径；如后续需要，作为独立迭代。
- 不做登录、权限、脱敏、水印。
- 不改变现有 Markdown 文件格式、编码回写规则和 `~/.md-writer/` 配置路径。
- 不做全局备份目录；Diff 视图已按 S2 完成实现（历史版本 ↔ 当前编辑内容并排对比，见 §11），与 S1 一样待三平台手工验收。

### 1.3 成功标准

- 手动 / 自动保存前，磁盘旧内容有可恢复副本；同一内容不重复快照；自动保存按节流策略快照。
- 历史版本可通过 UI 定位、预览、恢复为独立文件；恢复内容逐字节等于快照时的磁盘旧内容。
- 快照被意外损坏 / 截断时，`read` / `restore` 返回明确错误，UI 提示“版本已损坏”，绝不把损坏内容写入当前文档。注意 SHA-256 只用于检测意外损坏与截断，不承诺防篡改（攻击者可同时改写快照与校验文件），对外文案按此口径。
- 清理只删除历史快照，不触碰用户文档；快照写入 / 清理失败不影响主文件保存成功。
- 重命名 / 移动文档后，新路径下能列出原有历史；删除文档后其快照与 `.sha256` 进回收站，迁移 / 删除失败只告警、不影响文件操作本身成功。
- 覆盖式恢复后编辑器内容与磁盘一致、撤销栈为空、标签不脏，连续保存不会把恢复结果覆盖回旧内容。
- 打开历史面板只读目录元信息（文件名 / 大小 / mtime），不读快照内容；预览与恢复时才计算摘要。
- 文件树、搜索、watcher 均不展示 / 不响应历史目录；CI 覆盖 macOS / Windows 构建与测试，Linux 按手工验收清单验证（见 §7.2 与 §8.4）。

## 2. 现状基线（代码事实）

以下结论来自 v2.3.0 代码，开发时需逐一复核。

- 保存链路：`save_document`（`src-tauri/src/commands/document.rs:73-104`）先做 mtime 冲突检测，再 `atomic_write`，返回新的 mtime；前端在 `src/composables/useDocumentSession.ts:257-339` 处理冲突、强制覆盖与另存为。
- 原子写：`document.rs:191-213` 用“临时文件 + `sync_all` + `rename`”；Windows 分支是 `remove_file` 后 `rename`，两步之间有丢失文件的窗口。父目录会按需创建。
- 配置原子写：`src-tauri/src/commands/config.rs:79-85` 是另一套实现，无 `sync_all`、无 Windows 特殊处理；`workspace.rs:239` 的 `write_text_file` 完全非原子。
- 持久化位置：配置、会话、AI 数据统一放在 `~/.md-writer/`（`config.rs:9`），文档是用户自选路径；无数据库。
- 编码：打开时 UTF-8 失败回退 GB18030（`document.rs:22-40`），保存时按 `encoding` 参数编码回字节。快照必须保存**磁盘原始字节**，不经解码 / 编码，才能兼容 GB18030 与 BOM。
- 并发：保存有前端 `saveInProgress` 防重入（`useDocumentSession.ts:244-254`），Rust 侧无跨窗口文件锁；mtime 冲突检测精度受文件系统影响，`force: true` 可绕过。
- 文件树：`list_workspace_entries`（`workspace.rs:42-85`）只按扩展名过滤，未排除隐藏目录；watcher（`state.rs:173-290`）递归监听根目录，未过滤隐藏路径。
- 文件树写操作：`rename_workspace_entry`（`workspace.rs:116`）、`move_workspace_entry`（`workspace.rs:140`）、`trash_workspace_entry`（`workspace.rs:217`）全部在 Rust 完成；前端 `useWorkspaceSession.ts` 的 `migrateEntryPaths` 只改标签路径与折叠状态，不碰磁盘。因此历史迁移 / 清理必须挂在 Rust 这三个命令上，前端无法代劳。
- 命令边界：主数据面 Tauri 调用经 `src/services/tauri/client.ts`，命令名集中在 `command-names.ts`，Rust 在 `lib.rs:342-400` 注册；少量 dialog / opener 插件调用在 `services/tauri/` 其他文件中直接封装。新增命令必须同步这三处及单测。
- 设置：Pinia `settings.ts`，`CURRENT_CONFIG_VERSION = 10`，迁移函数按版本递增（`settings.ts:89-120`）；保存设置面板是 `Settings/SaveSettingsPanel.vue`。
- UI：无组件库，Tailwind + scoped CSS；模态框用 `Teleport to="body"` + `Transition`；通知用 Tauri dialog 与状态栏文本，无 toast；UI 语言为简体中文，无运行时 i18n。
- 测试：Rust 单测在 `src-tauri/src/commands/*.rs` 的 `#[cfg(test)]` 模块；前端 Vitest 4，测试文件为 `src/**/__tests__/**/*.spec.ts`，Tauri 服务测试 mock `invokeCommand`。
- 相关既有计划：`docs/ROADMAP.md` P6.5 已定义 S1（保存前快照 / 历史列表 / 另存为）、S2（Diff / 全局目录 / 设置页）与 Windows 原子写修复；本规划是 S1 的详细化，并将完整性校验提升为 S1 必备。ROADMAP 中列出的 `clear_document_history` 对应本规划的清空命令，删除单份接口额外命名 `delete_document_history`。S2 的 Diff 视图已按用户确认细化于 §11（历史版本 ↔ 当前文档、并排双栏、只读、轻量前端 diff 依赖、独立阶段实施）。

## 3. 威胁模型与设计原则

| 风险 | 设计对策 |
| --- | --- |
| 误编辑 / 自动保存把错误内容固化 | 保存前快照磁盘旧内容；自动保存按 ≥5 分钟节流 |
| 快照写入一半崩溃、快照被手工篡改 | 临时文件 + `sync_all` + `rename`；每条快照附 SHA-256 校验值；读取和恢复时校验 |
| 快照期间主保存失败 | 快照失败只告警不阻断；主文件保存仍按原语义执行 |
| 恢复时把历史错误覆盖到当前文档 | 默认恢复为 `<文件名>.restored-<时间戳>.md`；覆盖当前文档必须二次确认且先保存当前内容 |
| 历史目录污染文件树 / 搜索 / watcher | 目录名以 `.` 开头；`list_workspace_entries`、watcher、全文搜索统一过滤 |
| 历史无限增长占满磁盘 | 默认保留 30 份 / 7 天；保存时清理；设置可调，清理失败只记录 |
| 跨窗口并发保存相互覆盖历史 | Rust 侧按规范化路径加进程内互斥锁；mtime 冲突检测保留；跨进程并发为已知限制 |
| 文件名冲突与路径注入 | 快照文件名只取 `file_name` 并清洗非法字符；历史命令要求绝对路径，路径规范化后比较 |
| 误删历史 | 单份删除 / 清空均走确认；删除只作用于本文档前缀的快照文件 |
| 文档改名 / 移动后历史失联，旧快照被当成陌生文件清理掉 | 重命名 / 移动时同步迁移快照与校验文件的前缀与所在目录；删除文档时一并进回收站 |
| 覆盖恢复后内存仍是旧内容，下一次保存把恢复结果盖回去 | 恢复返回后强制重新读盘，并清空撤销栈、重置 mtime 与脏标记 |
| 打开历史面板时全量读盘哈希导致卡顿 | 列表只读目录元信息；摘要校验延迟到预览 / 恢复 |

设计原则：**先保住旧内容，再写新内容；快照保真用原始字节；备份链路的任何异常都不能让正常保存失败；所有恢复默认非破坏性。**

## 4. 技术方案

### 4.1 存储布局与命名

默认在文档同目录创建隐藏目录 `.md-writer-history/`：

```
<文档目录>/
├── notes.md
└── .md-writer-history/
    ├── notes.20261212-153000.md          # 快照：磁盘旧内容的原始字节
    ├── notes.20261212-153000.md.sha256   #  Digest 字符串（hex）+ 换行
    └── manifest.json                      # 可选索引，见下文
```

命名规则：

- `<清洗后的文件名>.<YYYYMMDD-HHmmss>.<原扩展名或 .md>`；同秒内多次保存追加 `-2`、`-3`。
- **作用域按文档分组**：历史目录是“每个目录一个”，同目录下多个文档共享同一个 `.md-writer-history/`。因此所有历史命令（`list` / `clear` / 清理 / 迁移）都必须先按“快速名 + 点 + 时间戳 + 扩展名”的完整命名规则筛出**本文档前缀**的快照，不允许按目录整体操作。`clear_document_history` 只清本文档前缀，不能等同于清空目录。
- 时间戳统一用 UTC 命名、UI 按本地时区展示；不引入 `chrono` 依赖，使用 `std::time::SystemTime` + 自研 `format_timestamp`（约 30 行）或 `chrono`（若评审接受新增依赖，二选一，写入 ADR）。
- 摘要值由快照写入模块**独立计算并写入**，不使用外部命令读取校验文件反推；清单展示的摘要取自文件计算结果，校验时重新计算并与 `.sha256` 文件内容比对，避免自引用式校验。
- `manifest.json` 记录 `schemaVersion`、`sourcePath`、`createdAtMs`、`size`、`sha256`、`encoding`、`sourceModifiedMs`。**首版以“扫描目录 + 校验文件”为准，manifest 作为 S2 加速索引**；若首版不写 manifest，则所有字段通过文件名、文件元数据与校验文件推导，界面不显示 encoding/mtime 之外的信息。
- 全局备份目录（设置项）保留接口位置但不实现：设置里显示“同目录（默认）”，全局目录选项置灰并标注 S2。

### 4.2 快照触发与去重

在 `save_document` 内、`atomic_write` 之前执行，顺序必须是：

1. 冲突检测（现有逻辑，保持不变）。
2. `fs::read(path)` 读取磁盘旧字节；文件不存在（首次保存 / 另存为）则跳过快照。
3. 计算旧字节 SHA-256；与当前保存新字节的摘要比较，相同则跳过**本次**快照与清理（页面没有变化时不制造副本；后续内容变化时仍照常快照）。
4. 按“手动 / 自动保存”与节流策略决定是否写快照：
   - 手动保存：只要磁盘旧字节存在且与**最新一份快照**的摘要不同就写快照；若与最新快照相同则跳过（防止连续无变化保存产生重复副本）。不能用“旧字节 == 新字节”作为跳过条件——那会恰好在用户误改内容时丢掉可恢复的旧版本。
   - 自动保存：距最新一份快照不足 5 分钟或摘要相同则跳过；前端在调用时传 `reason: "auto" | "manual"`（见 4.4）。
5. 写快照文件与校验文件；写失败记录 `eprintln!` 日志并返回 `snapshotWarning` 给前端，**不阻断**第 6 步。
6. 执行现有 `atomic_write` 写新内容，返回 mtime；若有快照告警，一并返回给 UI 状态栏提示。

注意：快照是“磁盘旧内容”，不是内存新内容；这样即使新内容写坏，历史里仍有可恢复的上一个正确版本。若用户强制覆盖（`force: true`），快照逻辑照常执行——恰恰是这种场景最需要历史。

### 4.3 完整性校验与恢复

- `list_document_history` 只做目录扫描 + 元信息读取，返回按时间倒序的 `DocumentHistoryEntryDto`：`id`（文件名）、`createdAtMs`（由文件名时间戳解析，解析失败回退文件 mtime）、`size`（取自 `fs::metadata`）、`sha256`（**只读 `.sha256` 文件内容，不重算**）、`digestMissing`（校验文件缺失 / 格式非法）。**列表不读快照正文、不计算摘要**，因此 DTO 不再带 `verified` 字段。
- 校验状态惰性化：UI 初始把每条标“未校验”，用户点预览或恢复时才由 `read` / `restore` 触发摘要计算；失败后该条目标“已损坏”并禁用预览 / 恢复。这样打开面板只 stat 目录内 30 个文件，不会因大文件读盘哈希而卡顿。
- `read_document_history(path, id)`：先校验 SHA-256（重算快照与 `.sha256` 比对），再按快照扩展名解码（UTF-8 优先，回退 GB18030，复用 `decode_bytes`），返回文本供只读预览；校验失败返回 `validation_error` 且消息含“版本已损坏”。该校验结果同时回传给 UI 缓存，避免同一面板内重复校验。
- 摘要口径：SHA-256 只用于检测**意外损坏与截断**，不承诺防篡改（同时改写快照与 `.sha256` 的攻击无法被发现）；对外文案与 CHANGELOG 一律按“完整性校验”表述。
- `restore_document_history(path, id, mode, targetPath?)`：
  - `mode: "saveAs"`（默认）：校验后把原始字节写到 `targetPath`；`targetPath` 缺省为同目录 `<名>.restored-<时间戳>.<ext>`，若已存在则追加序号；用 `atomic_write` 落盘，返回新文件路径。前端选择的 `targetPath` 必须位于 `path` 所在文档目录或其子目录内；写入前规范化路径（解析 `.` / `..`、拒绝符号链接越界）并确认父目录存在，否则返回 `validation_error`。
  - `mode: "overwrite"`：前端必须先弹二次确认，并在 Rust 侧要求 `confirmOverwrite: true` 显式布尔参数；服务端再次快照当前磁盘内容后才覆盖，避免恢复操作本身丢失现场。返回 `{ path, lastModifiedMs, snapshotWarning? }`。
  - **覆盖后的前端契约（必须实现，否则数据会被盖回去）**：前端收到 `overwrite` 成功响应后依次执行 ① 调 `loadDocumentIntoTab(tabId, path, false)` 重新读盘（复用外改同步路径，它会更新内容、`lastModifiedTime`、编码与基线）；② 清空该标签的编辑器撤销栈；③ 确认标签不脏。若该文档当前未打开则跳过 ①②③，仅刷新文件树。
  - 校验失败、目标路径在历史目录外但无写权限、目标已存在且未确认 → 返回明确错误，不写任何字节。
- `delete_document_history(path, id)` / `clear_document_history(path)`：只允许删除本文档前缀、且文件名完整匹配快照命名规则的文件；路径越界（`..`、符号链接指向外部）返回 `validation_error`。删除单份时同时删除对应 `.sha256` 文件，任一删除失败整体返回错误且不报告成功。
- 保留策略清理：按份数上限 30 / 天数 7 天，**按本文档前缀分组**执行（同目录其他文档的历史不动），在写快照成功后执行；先校验文件名再删，删除失败只记录日志。清理阈值来自设置，设置读取失败用默认值。

### 4.3.1 历史与文档重命名 / 移动 / 删除的同步

触发点在 Rust `workspace.rs`：前端 `migrateEntryPaths` 只负责把标签路径与折叠状态迁到新路径，不参与后端文件操作，因此历史同步必须做在 Rust 侧、紧跟文件操作成功之后。

- `rename_workspace_entry`（文件重命名）：把旧前缀的快照与 `.sha256` 改名到新前缀。目录重命名不需要处理——历史目录在目录内部，随目录一起走。
- `move_workspace_entry`（文件跨目录移动）：把旧目录 `.md-writer-history/` 中该前缀的快照与校验文件移动到目标目录的 `.md-writer-history/`（不存在则创建），同时改前缀；源历史目录若清空则移除。目录移动不需要处理。
- `trash_workspace_entry`（删除文件）：把本文档前缀的快照与校验文件用 `trash::delete` 一并送入系统回收站（与文档删除语义一致，可从回收站恢复历史）；清空后移除历史目录。删除目录不需要处理。
- 实现落在 `history.rs` 的两个内部函数：`relocate_document_history(old_doc_path, new_doc_path)`、`trash_document_history(doc_path)`，由 `workspace.rs` 在 `fs::rename` / `relocate` / `trash::delete` 成功后调用。
- 失败策略：文件操作已经成功，历史迁移 / 删除失败**不回滚文件操作**（回滚风险更大），只 `eprintln!` 记日志并通过 `workspace` 命令的可选 `historyWarning` 字段回传，前端用状态栏文本提示“历史同步失败：<原因>”。
- 命名冲突：目标目录已存在同前缀快照（同名文件来自不同目录）时，按时间戳冲突规则追加 `-2` / `-3`，绝不覆盖已有快照。
- 已知限制（明示即可，不做处理）：在应用外（Finder / 终端 / git 操作）改名或移动文档时历史不跟随，旧快照留在原目录、新位置没有历史。

### 4.4 Rust 命令与 DTO

新增命令（命名风格沿用 snake_case）：

```rust
#[tauri::command] fn list_document_history(path: String) -> Result<Vec<DocumentHistoryEntryDto>, AppError>;
#[tauri::command] fn read_document_history(path: String, id: String) -> Result<DocumentHistoryReadDto, AppError>;
#[tauri::command] fn restore_document_history(path: String, id: String, mode: String, target_path: Option<String>, confirm_overwrite: bool) -> Result<DocumentRestoreResult, AppError>;
#[tauri::command] fn delete_document_history(path: String, id: String) -> Result<(), AppError>;
#[tauri::command] fn clear_document_history(path: String) -> Result<(), AppError>;
```

`save_document` 扩展参数：`reason: Option<String>`（`"auto" | "manual"`，缺省 `"manual"`），返回 `DocumentSaveResult` 增加可选 `snapshotWarning: Option<String>`。所有 DTO 放 `src-tauri/src/models.rs`，遵循 `#[serde(rename_all = "camelCase")]`。

DTO 字段约定：

- `DocumentHistoryEntryDto`：`id`、`createdAtMs`、`size`、`sha256`、`digestMissing`。**不含 `verified`**——列表不校验，校验状态由前端按“未校验 / 已校验 / 已损坏”自行维护。
- `DocumentHistoryReadDto`：`content`、`sha256`、`encoding`。校验失败一律返回 `Err(validation_error("版本已损坏…"))`，不返回“success + verified:false”这种双态。
- `DocumentRestoreResult`：`path`、`lastModifiedMs`、`snapshotWarning`（覆盖模式下再快照失败时携带）。
- 既有命令签名扩展（供历史同步使用）：
  - `rename_workspace_entry(path, new_name) -> Result<PathResult, AppError>`
  - `move_workspace_entry(source_path, target_dir) -> Result<PathResult, AppError>`
  - `trash_workspace_entry(path) -> Result<WorkspaceTrashResult, AppError>`（原返回 `()`，改为携带 `historyWarning`；前端 `trashWorkspaceEntry` 包装函数同步调整）
  - 三者的返回结构统一增加可选 `historyWarning: Option<String>`；`PathResult` 加字段属于向后兼容变更（前端只用 `path`）。

历史模块新建 `src-tauri/src/commands/history.rs`，放快照、校验、清理、路径安全、迁移（`relocate_document_history` / `trash_document_history`）与平台工具函数；`document.rs` 只在保存前调用 `history::maybe_snapshot(...)`，`workspace.rs` 只在文件操作成功后调用迁移 / 删除函数，保持职责清晰。模块在 `commands/mod.rs` 导出、在 `lib.rs::invoke_handler` 注册。

依赖：新增 `sha2 = "0.10"`（已在 Cargo.lock 中传递存在）用于摘要；时间格式化自研函数；Windows `ReplaceFileW` 如采用则新增 `windows-sys` 目标依赖（Cargo.lock 已有 0.59 版本）。**不引入 zip、keyring、uuid、chrono 等新依赖**，除非评审另有决定。

`atomic_write` 统一：`document.rs` 与 `config.rs` 合并到 `src-tauri/src/fs_utils.rs`（或一个 `atomic_write` 公共模块），统一“临时文件 + `sync_all` + `rename`”；Windows 优先用 `ReplaceFileW` 实现真正原子替换，失败时回退“rename → remove → retry”，但仅当 `replace` 明确返回“目标不存在 / 无法原地替换”类错误且临时文件已成功写入时才回退，绝不无条件先删目标。`write_text_file` 改用同一实现。

### 4.5 前端接入

- `src/services/tauri/command-names.ts`：新增 5 个命令名 + `saveDocument` 的 `reason` 参数。
- `src/services/tauri/document.ts`：新增类型与包装函数；`saveDocument(..., reason?)` 传参；返回类型含 `snapshotWarning`。
- `src/services/tauri/history.ts`（新）：`listDocumentHistory` / `readDocumentHistory` / `restoreDocumentHistory` / `deleteDocumentHistory` / `clearDocumentHistory`。
- `src/composables/useDocumentSession.ts`：`saveTabs`/`persistTab` 增加可选 `reason` 参数并透传到服务层；保存时按调用来源传值（自动保存定时器 → `"auto"`，手动保存 → `"manual"`）；处理 `snapshotWarning` → `updateAutoSaveStatus` 或状态栏文本，不弹模态框。导出流程 `src/composables/useExportActions.ts` 的 `saveDocument` 调用也显式传 `"manual"`，导出 HTML 同样触发旧内容快照。
- `src/commands/registry.ts` + `src-tauri/src/menu.rs`：新增 `file.documentHistory` 命令（“历史版本…”），无默认快捷键；`useCommandDispatcher.ts` 切换到 `handleDocumentHistory`；`src/App.vue` 在 `useCommandDispatcher` 调用处补 `handleDocumentHistory` 回调，负责打开 `HistoryPanel`。
- `src/components/History/HistoryPanel.vue`（新）：`Teleport` 模态框，列表按时间倒序、只读预览（pre 文本）、“另存为恢复”、单份删除、清空、空态；每条的校验状态由前端维护三态（未校验 / 已校验 / 已损坏），初始全部“未校验”，预览或恢复失败后转“已损坏”并禁用这两个入口；复用 Settings 模态框样式类。
- 覆盖式恢复流程（`HistoryPanel` 内）：二次确认 → 调 `restoreDocumentHistory(..., 'overwrite', undefined, true)` → 成功后调 `loadDocumentIntoTab(tabId, path, false)` 重读、`tabsStore.requestHistoryReset(tabId)` 清撤销栈 → 状态栏提示“已恢复到所选版本（原内容已进入历史）”；失败只提示，不改任何状态。
- `src/stores/tabs.ts`：`TabState` 新增 `historyResetToken: number`，新增动作 `requestHistoryReset(tabId)`（自增 token）。`replaceDocument` 保持现有语义不变（它已被外改同步复用，不在此处耦合撤销栈）。
- `src/components/Editor/tiptap/editor-document.ts`：新增 `replaceDocumentAndResetHistory(editor, document)`——用 `EditorState.create({ doc, plugins })` 重建状态后 `view.updateState`，使 `prosemirror-history` 插件状态归零，返回是否执行。与现有 `replaceDocumentWithoutHistory`（`addToHistory: false`，只隔离本次事务、不清旧栈）明确区分，两者不可混用。
- `src/components/Editor/MarkdownEditor.vue`：watch `tab.historyResetToken`，命中时走 `replaceDocumentAndResetHistory`；token 未变化时仍走现有 `applyExternalContent`。
- `src/services/tauri/workspace.ts`：`renameWorkspaceEntry` / `moveWorkspaceEntry` / `trashWorkspaceEntry` 返回类型补 `historyWarning`；`useWorkspaceSession` 在成功后若有告警走状态栏文本提示，不弹模态框。
- `src/components/Settings/SaveSettingsPanel.vue`：新增“版本历史”区——总开关、保留份数（默认 30）、保留天数（默认 7）；全局目录选项置灰标注 S2。
- `src/stores/settings.ts`：新增 3 个字段（`historyEnabled: boolean`、`historyMaxCount: number`、`historyMaxDays: number`；全局目录选项为 S2 占位，不落配置），`configVersion` 从 10 → 11，`migrateSettings` 增加 v11 分支（旧配置补默认值）。持久化仍走 Rust 命令，格式保持 JSON。
- 用户文案全中文；无 i18n 改造。

### 4.6 文件树 / watcher / 搜索隔离

- `workspace.rs::list_workspace_entries`：跳过以 `.` 开头的目录名（全部隐藏目录，不只是历史目录）。
- `state.rs::aggregate_workspace_events`：过滤路径中包含 `.md-writer-history/` 段的事件（Windows 分隔符 `\` 需统一转换后再判断）；避免快照写入触发树刷新。
- `search.rs` 的 `ignore::WalkBuilder` 默认跳过隐藏项；补一条单测确认 `.md-writer-history` 下的文件不被搜到，防止将来改配置后回归。
- 历史目录不通过 `trash_workspace_entry` 删除；前端文件树不对它提供任何入口。

## 5. 任务分解与依赖

任务编号对应第 6 节里程碑。每个任务都包含实现 + 测试 + 文档同步（按 `ENGINEERING_STANDARDS.md`）。

### M1：Rust 核心（T01–T05、T04b）

| ID | 任务 | 依赖 | 主要文件 | 完成条件 |
| --- | --- | --- | --- | --- |
| T01 | 统一原子写工具；修复 Windows 先删后写窗口；`write_text_file` 改原子写 | — | `fs_utils.rs`（新）、`document.rs`、`config.rs`、`workspace.rs` | 现有 Rust 单测全绿；新增 Windows 分支的 cfg 测试或代码审查记录 |
| T02 | 历史模块：目录解析、命名、原始字节快照、SHA-256 校验文件、去重与节流 | T01 | `commands/history.rs`、`models.rs`、`Cargo.toml` | 单测覆盖：首次保存无快照、内容相同跳过、自动保存节流、字节保真、校验文件生成 |
| T03 | 5 个历史命令实现 + 前缀分组作用域 + 路径越界防护 + 保留策略清理 + 列表惰性校验 | T02 | `history.rs`、`lib.rs`、`commands/mod.rs` | 单测覆盖：列出只读元信息（不读正文）/预览与恢复才校验/损坏版本拒绝/同目录他文档历史不受 list、clear、清理影响/另存为恢复/覆盖模式二次确认/删除/清空/越界路径拒绝/清理按份数天数 |
| T04 | `save_document` 接入快照与告警；`reason` 参数与响应字段 | T02 | `document.rs`、`models.rs` | 单测覆盖：快照失败仍保存成功、冲突时无快照、force 保存有快照、返回告警 |
| T04b | 历史与文档重命名 / 移动 / 删除的同步：`relocate_document_history` / `trash_document_history` 接入 `workspace.rs`，`historyWarning` 回传 | T02 | `history.rs`、`workspace.rs`、`models.rs` | 单测覆盖：文件改名后新前缀可列出、旧前缀消失且历史目录内无残留；跨目录移动后历史落在目标目录；删除文件时快照与 `.sha256` 进回收站、空目录被移除；迁移失败不改变文件操作结果并返回告警；目标目录同前缀冲突追加序号 |
| T05 | 隐藏目录：文件树过滤、watcher 事件过滤、搜索排除 | T02 | `workspace.rs`、`state.rs`、`search.rs` | 单测覆盖三处过滤；手工在 macOS 验证树不刷新 |

### M2：前端链路（T06–T10）

| ID | 任务 | 依赖 | 主要文件 | 完成条件 |
| --- | --- | --- | --- | --- |
| T06 | 命令名 + Tauri 服务包装 + 类型定义（含 `workspace` 三个命令的 `historyWarning`） | T03、T04、T04b | `command-names.ts`、`document.ts`、`history.ts`（新）、`workspace.ts`、`useWorkspaceSession.ts` | `document.spec.ts` / `history.spec.ts` / `workspace.spec.ts` mock 测试通过；`historyWarning` 走状态栏不弹框 |
| T07 | 设置字段与迁移 v11 | — | `settings.ts`、`SaveSettingsPanel.vue` | `src/stores/__tests__/settings.spec.ts` 单测通过；旧配置升级不丢项 |
| T08 | 保存链路传 `reason`、处理 `snapshotWarning` | T04、T06 | `useDocumentSession.ts` | 自动保存节流行为可测；保存失败路径不受影响 |
| T09 | 命令注册 + 菜单项 + dispatcher + `App.vue` 接线 | T06 | `registry.ts`、`menu.rs`、`useCommandDispatcher.ts`、`App.vue` | registry 单测通过；菜单点击打开面板 |
| T10 | `HistoryPanel.vue`：列表 / 预览 / 另存为 / 删除 / 清空 / 空态 / 三态校验状态；覆盖恢复后的重读 + 清撤销栈 | T06、T08 | 新组件 + 引用处、`tabs.ts`、`editor-document.ts`、`MarkdownEditor.vue`、`useDocumentSession.ts` | 组件逻辑可测（列表排序、三态切换、禁用态、调用参数）；`replaceDocumentAndResetHistory` 单测断言 `undoDepth === 0` 且内容不被撤销回退；手工交互验收 |

### M3：文档与验收（T11–T12）

| ID | 任务 | 依赖 | 主要文件 | 完成条件 |
| --- | --- | --- | --- | --- |
| T11 | 文档同步 | T01–T10 | `docs/ROADMAP.md`（P6.5 勾选 S1）、`docs/ARCHITECTURE.md`（新增备份恢复数据流）、`CHANGELOG.md`、`README.zh-CN.md`（如面向用户说明） | 与代码一致；无过时描述 |
| T12 | 三平台验收与回归 | T11 | 测试报告 / 验收清单 | 见第 7 节验收清单全部通过 |

关键路径：T01 → T02 → T03/T04 → T06 → T08/T09/T10 → T11 → T12。T04b 与 T03 都只依赖 T02，可并行；T05、T07 可与 M1/M2 并行。T07 只依赖前端设置结构，可与 Rust 侧同时开工。

## 6. 里程碑与排期建议

| 里程碑 | 内容 | 建议工期（1 人） | 出口条件 |
| --- | --- | --- | --- |
| M1 | Rust 核心与数据格式（含历史随文档移动 / 删除同步） | 4–5 天 | `cargo test` 全绿；可用命令行验证快照→校验→恢复、改名 / 移动 / 删除后历史跟随 |
| M2 | 前端设置、菜单、面板与保存链路 | 3.5–4.5 天 | `bun run test` 全绿；开发模式下完整 UI 流程可用（含覆盖恢复后的重读与撤销栈复位） |
| M3 | 打包（macOS / Windows CI + Linux 本地构建）、三平台手工验收、文档收尾 | 2 天 | 验收清单通过；产物可发布 |

建议顺序交付：先 M1 的 T01（消除 Windows 数据丢失窗口），再 T02–T04（备份核心），紧跟 T04b（改名 / 移动 / 删除时历史失联，缺失后补成本更高），再做 UI。若中途需要收缩范围，优先保留 T01–T04 + T04b + T06 + T08，UI 可先只做菜单入口和基础列表，T10 的预览 / 删除放进 S1.1。

## 7. 测试策略与验收清单

### 7.1 自动化测试

Rust（`cargo test`，在 `src-tauri` 下）：

- 快照：首次保存不生成、内容相同不生成、手动强制生成、自动保存 5 分钟节流、二进制 / GB18030 字节保真。
- 列表：只读元信息即可列出（把 `.sha256` 删掉仍能列出并标 `digestMissing`）；同一目录放两个文档，`list` / `clear` / 清理只作用于各自前缀，互不删除对方快照。
- 校验：摘要匹配通过；篡改快照一个字节后 `read` / `restore` 返回错误且不落盘；列表阶段不触发任何正文读取（可用“快照文件改名为不可读权限”验证列表仍成功）。
- 恢复：另存为不碰原文件；目标重名自动序号；覆盖模式缺 `confirmOverwrite` 拒绝；覆盖前再次快照；覆盖返回带新的 `lastModifiedMs`。
- 同步：文件改名后新前缀可列出、旧前缀消失；跨目录移动后快照与校验文件落在目标目录 `.md-writer-history/`，源目录空历史目录被移除；删除文件时快照与 `.sha256` 进回收站；目标目录存在同前缀快照时追加序号不覆盖；迁移失败返回 `historyWarning` 且文件操作仍成功。
- 清理：按份数 30、按天数 7 天；失败不阻断主保存。
- 安全：`id` 含 `..` / 绝对路径 / 非快照文件名的被拒绝；符号链接越界被拒绝（Windows 可用 cfg 跳过或等价测试）；`restore` 的 `targetPath` 位于文档目录外、目标已存在且未确认均被拒绝。
- 原子写：并发读写后文件内容完整；`write_text_file` 落盘可解析。
- 过滤：隐藏目录不出现在 `list_workspace_entries`；watcher 聚合忽略历史目录事件；`ignore::WalkBuilder` 搜索不命中历史目录。

前端（`bun run test`）：

- `history.spec.ts`：5 个包装函数的参数与返回值映射（含 `digestMissing`、`lastModifiedMs`）。
- `document.spec.ts`：`reason` 透传、`snapshotWarning` 解析；`useExportActions` 相关测试确认导出调用显式传 `"manual"`。
- `settings` 迁移：v10 → v11 补默认值，新值不丢。
- `useDocumentSession`：自动保存传 `"auto"`、手动传 `"manual"`、告警走状态栏不弹框。
- `editor-document`：`replaceDocumentAndResetHistory` 后 `undoDepth === 0`，且执行一次撤销不会退回旧内容；`replaceDocumentWithoutHistory` 行为不变。
- `tabs` store：`requestHistoryReset` 自增 token，`replaceDocument` 不连带清撤销栈。
- `HistoryPanel`：三态切换（未校验 → 已校验 / 已损坏）、损坏项禁用预览与恢复、覆盖恢复成功后触发重读与 reset 调用。
- registry / dispatcher：新命令id 在菜单与命令面板可见、可路由。

### 7.2 手工验收清单（三平台各一遍）

- macOS / Windows / Linux 各安装打包产物，打开同一份中文 Markdown（含 GB18030 文件各一）；同一目录再放第二份 md，确认两份历史互不干扰。
- 手动保存 3 次（内容不同）→ 历史面板出现 3 条，时间倒序；条目初始显示“未校验”，点预览后转“已校验”；预览内容与磁盘旧内容一致。
- 开启自动保存（10 秒间隔）连续编辑 2 分钟 → 快照间隔 ≥ 5 分钟；关闭自动保存后手动保存立即产生快照。
- 恢复：默认另存为 → 新文件字节等于所选快照；当前文档未被改动；选择覆盖 + 确认 → 覆盖前旧内容进入历史，编辑器显示恢复后内容，按 Cmd/Ctrl+Z 不会退回恢复前内容，紧接着保存不会把恢复结果盖回；恢复后光标、滚动位置、大纲与折叠状态无残留异常。
- 篡改一份快照（改一字节 / 截断）→ 列表仍正常打开（不预校验），点预览或恢复时提示“版本已损坏”并禁用入口。
- 改名 / 移动 / 删除：重命名文档后旧历史出现在新名字下；拖到别的目录后历史跟着到新目录；删除文档后 `.md-writer-history` 里对应快照与 `.sha256` 进回收站、目录清空后自动移除；用 Finder 在应用外改名后，原目录留下旧快照、新位置无历史（已知降级）。
- 删除单份 / 清空 → 二次确认；历史目录外文件不受影响。
- 保留策略：造 35 份快照 → 保存后剩 ≤30 份且最早 7 天前的被清；清理由失败模拟（只读目录）不阻断保存。
- 文件树 / 搜索 / watcher：历史目录不可见；快照写入不触发树刷新抖动。
- Windows 专项：保存过程中强杀进程 / 模拟 rename 失败 → 目标文档不消失（修复后）。
- 多窗口：两个窗口同时保存同一文件 → mtime 冲突提示正常；历史不串档、不丢最新快照。
- 卸载 / 升级：从 v2.3.0 配置升级 → 设置项有默认值，旧历史目录名兼容（若沿用同名目录）。

## 8. 风险与开放问题

1. **同秒时间戳冲突**：用 `-2` 序号解决；评审时需确认 UI 排序稳定（以文件 mtime 而非文件名为主键）。
2. **跨进程并发**：进程内锁挡不住两个 markdown-ed 实例（当前 single-instance 插件通常只开一个主进程，但多窗口仍共享进程）。若后续支持多实例，需要文件锁（如 `.lock` 文件 + 超时）。
3. **全局备份目录**：本期只留设置占位；S2 实现时需解决“同一目录下多文档同名”的索引与反查问题，因此首版坚持同目录布局。
4. **manifest 取舍**：首版扫描目录 + 校验文件即可恢复；如果评审要求 UI 展示 encoding / sourceModifiedMs，需在 T02 加入 manifest 写入与原子更新，工期 +0.5 天。
5. **备份文件被同步盘上传**：同目录隐藏目录可能被 iCloud / OneDrive 同步；本期不加密（用户未选加密范围），需在 README 提示敏感文档用户谨慎。
6. **Windows ReplaceFileW**：需要 `windows-sys` 目标依赖与 `unsafe` 调用；若评审认为风险过高，可退回“rename 失败后 remove 重试”，但仍不得先删目标。
7. **时间源**：UTC 命名 + 本地展示；若用户手动改系统时钟，同秒冲突序号处理，时间倒序以 mtime 为准。
8. **现有 CI 仅覆盖 macOS / Windows**：`.github/workflows/build.yml:15-27` 的 matrix 没有 Linux；Linux 侧由本地 `cargo test` + 手工验收承担，若要求 CI 三平台需另行加 `ubuntu-latest` job（+0.5 天）。
9. **预览编码与字节保真**：预览文本经 UTF-8/GB18030 解码，带 BOM 的文件在预览里会去掉 BOM；恢复操作始终使用原始字节，因此“逐字节等于快照”只针对恢复结果，不针对预览文本。
10. **清单排序**：`createdAtMs` 以文件名时间戳解析为主、mtime 为辅，避免用户修改快照文件时间后排序错乱。
11. **应用外改名 / 移动**：Finder、`git mv`、其他编辑器改名后历史不跟随，旧前缀快照留在原目录、新位置没有历史，且因前缀不匹配不会被清理策略删除（会长期残留）。本期接受该降级，仅在文档中说明；若要收敛，后续可加“历史目录扫描 + 孤儿条目提示”的维护入口。
12. **删除历史进回收站**：`trash::delete` 逐文件调用，30 份快照会产生 60 个回收站条目，回收站不自动清理，频繁删文档会堆积。若评审倾向硬删除（不可恢复、省空间），只改 `trash_document_history` 内部实现，不影响接口。
13. **撤销栈重建的副作用**：`EditorState.create` 重建状态会让选区、滚动锚点、搜索结果、插件自定义状态一并归零，落地时要恢复光标位置并重算大纲，并确认不破坏 `CustomCodeBlock` nodeView 的生命周期（手工验收里已列覆盖恢复后的滚动与折叠状态检查）。
14. **迁移与 watcher 的耦合**：改名 / 移动会在历史目录内产生一批 rename 事件，虽已被 `.md-writer-history/` 过滤，但 `state.rs` 的过滤必须在迁移写入前后都成立；否则移动大目录时会触发大量树刷新。

## 9. 需求追踪矩阵

| 用户需求 / 约束 | 对应任务 | 验收点 |
| --- | --- | --- |
| 备份恢复与版本安全 | T02–T04、T06、T10 | 快照→预览→另存为恢复闭环；校验损坏拒绝 |
| 历史随文档改名 / 移动 / 删除 | T04b | 改名后新前缀可列出、移动后落在新目录、删除后进回收站 |
| 覆盖恢复后状态一致 | T08、T10 | 重读磁盘 + `undoDepth === 0` + 标签不脏 + 立即保存不盖回 |
| 列表面板不卡顿 | T03、T10 | 列表只读元信息；预览 / 恢复才校验 |
| 兼容现有架构 | T01、T04、T06–T09 | 沿用 Tauri 命令边界 / JSON 配置 / Markdown 编码规则；不新增运行时依赖形态 |
| 跨平台桌面应用 | T01（Windows 原子写）、T05、T12 | 三平台自动化 + 手工验收清单 |
| Diff 视图（S2 已实现） | T13–T17（§11，代码完成） | 历史↔当前并排对比、只读、大文件折叠、三平台手工验收 |
| 文档 + 任务分解交付 | T11、T17 + 本文档 | `docs/ROADMAP.md` P6.5 对齐、任务表可勾选 |

## 10. 评审确认清单（开工前）

- [ ] 摘要算法 SHA-256 + 独立 `.sha256` 文件是否满足“版本安全”预期？是否需要 manifest（增加 0.5 天）？
- [ ] 删除文档时历史快照进回收站（可恢复、但会堆积）还是直接硬删除（省空间、不可恢复）？
- [ ] 应用外改名 / 移动导致历史不跟随，是否接受为已知降级（本期不做孤儿提示）？
- [ ] 保留策略默认值 30 份 / 7 天是否合适？
- [ ] Windows 是否采用 `ReplaceFileW`（推荐）还是“rename 失败后 remove 重试”？
- [ ] 自动保存快照节流 5 分钟是否合适（ROADMAP P6.5 原值）？
- [ ] 设置项新增 4 个并把 `configVersion` 升到 11，是否接受？
- [ ] 是否需要在本期 README 增加“备份不加密、同步盘谨慎”的提示？
- [ ] 是否需要给 `.github/workflows/build.yml` 增加 `ubuntu-latest` 构建 / 测试 job（+0.5 天）？

## 11. S2：历史版本 Diff 视图（已实现，待三平台手工验收）

### 11.1 需求边界（已确认）

- 对比方式：仅**历史版本 ↔ 当前文档**。不做两个历史版本互比，不做历史版本 ↔ 磁盘当前文件。
  选中历史版本后默认进入对比视图，「预览」作为可切回的档位。
- 呈现形式：**并排双栏**（左：历史版本，右：当前文档），窄屏自动退化为上下堆叠，不做切换按钮。
- 只读：Diff 视图不提供“接受更改 / 一键恢复”，恢复仍走 S1 的「另存为恢复」入口，避免误操作。
- 实现路线：**新增轻量前端文本 diff 依赖**，不复用 AI Dock 的行内 diff（见 11.2 的对比结论）。
- 阶段：S2 独立里程碑，T13–T17 已于 2026-12-12 全部实现；代码与自动化验证完成，三平台手工验收按 §11.7 执行。

### 11.2 依赖选型

- 已采用 `diff@9`（jsdiff，BSD-3-Clause）：纯 JS、无原生模块、体积小。9.x 自带类型，`@types/diff` 从 8.0 起已退化为 deprecated stub，实际未安装；许可证说明见 `docs/LICENSE_NOTES.md`。实现用 `diffArrays` 对比行数组，下方 `diffLines` 表述是设计稿原文，以本节偏差说明为准。
- 不复用 `src/components/AI/AiDock.vue:531-556` 的 `diffLines`：它按行号一一对应，插入一行会让后续所有行显示为差异，结果误导性强，且只输出行内单栏格式；保留 AI Dock 现状不动。
- 不使用 Monaco / CodeMirror 的 diff 编辑器：包体过大，与“并排只读预览”的需求不匹配。
- 不使用 Rust 计算后再返回：用户已选前端依赖路线；S1 的 `read_document_history` 已能提供校验后的历史文本，当前文档内容取自 Pinia `tabs` 的 `activeTab.content`，两端都在前端，无需跨进程传输 diff 结果。

### 11.3 数据来源与状态

- 左栏：`read_document_history(path, id)` 返回的历史文本（S1 的列表不预校验，校验在 `read` 时完成；校验失败则“对比”按钮报“版本已损坏”并禁用该条目，不打开 Diff）。
- 右栏：当前文档的**编辑器内容** `tabsStore.activeTab.content`；若面板打开时活动标签与所选历史版本不属于同一路径，禁用“对比”按钮并提示“请先切换到该文档”。
- 为避免编辑中内容变化造成视觉跳动：点击“对比”时把当前内容快照到 `ref`（`structuredClone` 或字符串赋值），本次对比期间不随编辑更新；关闭面板或再次点击“对比”时刷新。
- 未保存的编辑内容也参与对比（这正是“看清我将要覆盖什么”的关键场景）；Diff 视图本身不触发保存。
- 编码说明：历史文本经 UTF-8/GB18030 解码，带 BOM 的文件预览会去 BOM；Diff 只用于阅读，不参与恢复，恢复仍按 S1 使用快照原始字节。

### 11.4 并排渲染算法

1. 先把两侧文本切成行数组（CRLF / LF 统一，末尾单个换行不算新行），再用 `diff.diffArrays(oldLines, newLines)` 得到行记录序列。这样比按含换行符的文本块做 `diffLines` 更干净，也避免末尾换行造成误判。
2. 展开记录为两侧对齐的行对：
   - `added` → `{ left: null, right: value }`
   - `removed` → `{ left: value, right: null }`
   - 连续 `removed` 块后紧跟连续 `added` 块 → 按序号配对成修改行，多余的各自补空行。
   - 未变化行 → `{ left: value, right: value }`。
3. 每行带 `lineNoLeft` / `lineNoRight`（空侧不增长）和 `type`（`same` / `changed` / `added` / `removed`）。
4. 渲染为 CSS Grid 行列表，行底纹沿用 S1 的差异配色（新增绿、删除红、相同灰），行号列固定宽度；左右单元格处于同一 Grid row，折行仍等高，因此共用一个纵向滚动容器，不做 JS `scrollTop` 同步（设计稿原方案已替换）。
5. 显示范围：工具栏提供「仅差异 / 全部内容」档位。初始按体积决定（超过 5000 行或 1 MB 默认仅差异），用户可随时切换；仅差异只渲染差异行及上下文 3 行并提示隐藏行数，统计始终按完整文档计算。

### 11.5 前端改动

| 文件 | 改动 |
| --- | --- |
| `package.json` / `package-lock.json` | 新增 `diff@9` 并锁定版本；未装 `@types/diff`，项目统一 npm、无 `bun.lock` |
| `src/utils/text-diff.ts`（新） | 纯函数：`buildSideBySideDiff(oldText, newText, options): SideBySideDiff`，返回 `rows` / `stats` / `collapsed` / `hiddenSameRows` / `firstChangeIndex`；不依赖 Vue |
| `src/utils/__tests__/text-diff.spec.ts`（新） | 17 个用例：纯新增 / 纯删除 / 修改配对 / 连续块多余侧 / 空文本 / CRLF 与末尾换行 / 行号连续 / 首个差异下标 / 大文件折叠与展开 / `shouldCollapseBySize` 阈值 |
| `src/components/History/HistoryDiffView.vue`（新） | 并排渲染、单滚动容器、「仅差异 / 全部内容」档位、窄屏堆叠 CSS；props: `oldText` / `newText` / `oldLabel` / `newLabel` |
| `src/components/History/HistoryPanel.vue`（S1 产物） | 选中版本默认进对比；保留「预览 / 对比」分段控件；点击时读取历史文本并快照当前内容，挂载 `HistoryDiffView`；与「另存为恢复」「覆盖当前文档」互不触发。列表宽 240px，按钮单行不折行 |
| 组件逻辑测试 | 未新增独立组件测试：vitest 为 node 环境，改由纯函数单测覆盖算法，并用临时 vite 页面 + Chrome headless 截图核对宽屏 / 窄屏 / 深色模式 |

### 11.6 任务分解（S2 独立里程碑，编号延续 T13 起）

| ID | 任务 | 依赖 | 主要文件 | 完成条件 |
| --- | --- | --- | --- | --- |
| T13 | 引入 `diff` 依赖并锁定版本；更新 lockfiles | S1 已验收 | `package.json`、`bun.lock`、`package-lock.json` | `bun install` 三平台可用，构建产物体积无明显异常 |
| T14 | `buildSideBySideDiff` 纯函数 + 单测 | T13 | `text-diff.ts`、`text-diff.spec.ts` | 11.4 列出的全部用例通过 |
| T15 | `HistoryDiffView.vue` 并排视图 + 滚动同步 + 大文件折叠 + 窄屏适配 | T14 | 新组件 | 组件测试通过；手工验证左右同步滚动、窄屏堆叠 |
| T16 | 历史面板接入：对比按钮、路径匹配校验、内容快照、与恢复入口隔离 | T15 + S1 T10 | `HistoryPanel.vue` | 对比按钮只读；错误路径（切走标签 / 损坏版本）有明确提示 |
| T17 | 文档与验收 | T16 | `docs/ROADMAP.md`（P6.5 S2 勾选）、`docs/ARCHITECTURE.md`（Diff 数据流）、`CHANGELOG.md` | 见 11.7 验收清单；回归 S1 全部测试 |

上表 T13–T17 已于 2026-12-12 全部完成。完成条件中 `bun install` / 组件测试两项按实现偏差调整：
项目统一用 npm，且不维护 `bun.lock`；组件层验证改用截图核对（见 11.5）。

### 11.7 S2 验收清单

> 算法相关项已由 `text-diff.spec.ts` 与 headless 截图覆盖；标注「三平台」的项仍需人工执行。

- 选择任一未损坏历史版本 → 默认进入对比：左栏显示该版本内容、右栏显示当前编辑器内容；两侧行号正确。
- 对比工具栏切「仅差异 / 全部内容」：仅差异保留上下文 3 行并提示隐藏行数，全部内容可看到完整文档；统计数字不随档位变化。
- 修改一行 / 插入一行 / 删除一行 / 大幅重排 → 差异高亮准确：插入不再导致整篇误标为差异（对比 AI Dock 旧算法的行为）。
- 左右栏滚动同步；窗口缩窄到单栏宽度时自动上下堆叠，不出现横向溢出。
- 对比期间继续编辑 → Diff 内容不跳动；重新点击“对比”才刷新右栏。
- 未保存内容参与对比；Diff 视图不触发保存，也不影响撤销栈。
- 切走当前标签 / 打开损坏版本 → 对比按钮禁用并提示；无空白或错配内容入栏。
- 历史面板左侧列表收窄后时间戳与状态标签完整；「另存为恢复」「覆盖当前文档」「删除」按钮始终单行不折行。
- 超过 5000 行的文档 → 默认「仅差异」，切到「全部内容」后无卡顿。
- 三平台手工验收：macOS / Windows / Linux 各一遍（沿用 S1 的验收环境）。

### 11.8 S2 风险与开放问题

1. **依赖供应链（已处理）**：已锁定 `diff@9.0.0`，JSdiff 为 BSD-3-Clause，`docs/LICENSE_NOTES.md` 已补第三方许可说明；`@types/diff` 已废弃，不再安装。
2. **大文件性能**：5000 行阈值是初值，验收时按实际卡顿情况调整；必要时在 Web Worker 中计算 diff（工期 +0.5 天）。
3. **并排语义**：连续删除 + 新增块的配对是启发式；评审时需确认“修改行配对”比逐行显示更符合用户预期。
4. **当前内容来源（已处理）**：右栏取编辑器内存内容（`tabsStore`）而非磁盘内容；若用户撤销到与磁盘不同状态，Diff 反映的还是用户所见，符合“对比当前文档”的语义。表头默认标注「当前编辑内容」。
5. **不复用 AI Dock**：AI Dock 的旧 diff 保留不动；未来若要统一算法，可把 `text-diff.ts` 反向提供给 AI Dock，作为独立优化项，不阻塞 S2。
