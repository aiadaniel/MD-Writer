# 后续功能规划（图床完成后的三个方向）

> 状态：方向一（HTTP 图床 / PicGo）已随 v2.5.1 发布；AWS S3 / 七牛 Kodo 预设同期补齐；本地图标与 i18n 规划中 · 更新：2026-12-17 · 基线版本：v2.5.1
>
> 本文覆盖用户点名的三个方向：恢复 HTTP 图床 / PicGo 协议、本地图标功能、i18n 与多语言支持。图床主体已完成（见 `docs/IMAGEBED-PLAN.md` 与 `docs/IMAGEBED-GUIDE.md`），本文只规划后续增量。

## 0. 当前基线（事实依据）

- 图床：S3 与 HTTP 两类 Provider 并存，共 9 个预设（7 个 S3：AWS S3 / 阿里云 OSS / 腾讯云 COS / 华为 OBS / 七牛 Kodo / MinIO / 通用 S3；2 个 HTTP：PicGo-Server / 自定义 HTTP）。HTTP 预设为 PicGo-Server（`127.0.0.1:36677`，fileField=files，result/0）与通用自定义 HTTP；旧 `kind:"http"` 配置读取时由 `ensure_legacy_http_fields()` 保留并迁移（平铺字段迁入嵌套 http 对象，缺省字段由 `#[serde(default)]` 补齐），不再剔除。配置版本升到 2。
- 依赖：`reqwest 0.12` 已启用 `multipart`（`src-tauri/Cargo.toml:30`）；图床客户端统一 `no_proxy()`（本地端点不走系统代理）+ 禁止重定向（SSRF 防护）。
- 图标：`src/commands/command-icons.ts` 的 `COMMAND_SVG_ICONS` 内联 50+ SVG，`src/components/CommandIcon.vue` 解析 `svg:<key>`，命令与工具栏图标均写死在 `src/commands/registry.ts`；没有图标库管理、搜索或用户覆盖能力。最近改动把命令图标统一为 SVG，仅 `view.focusMode` 残留 emoji。
- i18n：应用无 vue-i18n、无语言切换；多语言只有 README（中/英/日/韩）。`src` 约 5084 行含中文（176 个组件文件），`src-tauri/src` 约 1454 行中文（菜单 `menu.rs` 134 行、命令错误文案分散）；只有 `toLocaleDateString('zh-CN')` 两处 locale 相关调用。

## 1. 方向一：恢复 HTTP 图床 / PicGo 协议 ✅ 已完成

> 2026-12-17 落地：Provider 枚举加回 `Http`；`http_upload` multipart/raw 双格式 + JSON Pointer 提取 + success:false 显式报错 + 响应脱敏；PicGo-Server 与自定义 HTTP 两个预设；旧配置保留迁移；设置面板 HTTP 表单段（上传地址/文件字段名/提取路径/Bearer Token/请求体格式）；图片管理器按能力隐藏删除按钮。SSRF 复用 `validate_request_url()`，`allow_local_endpoint` 统一生效。

### 1.1 价值与判断

值得恢复，但优先级建议排在本地图标之后：它补的是「自定义图床/第三方服务」的兼容性缺口，而当前 5 种 S3 预设已覆盖主流对象存储。恢复时不应照搬旧实现，应复用现在的加密与 SSRF 设施，并收敛为「PicGo 风格自定义上传接口」这一件事。是否恢复 AWS S3 / R2 预设建议分开决策：两者都是标准 S3 协议，删除原因不明（疑似简化维护面），恢复成本低（加回 preset 常量即可），可在同一 PR 处理。

### 1.2 功能范围

1. Provider 枚举加回 `Http`（`src-tauri/src/models.rs:642` 的 `ImageBedProviderKind`），`ImageBedProviderConfig` 改为 `#[serde(default)]` 的可选 `http` 字段，与 `s3` 字段并存；配置版本从 1 升到 2，读取时 `strip_http_providers` 改为「保留并迁移旧 HTTP Provider」（补默认字段、凭据转加密格式）。
2. Rust 侧 `HttpProvider`：`multipart` POST，字段含 `fileField`（默认 `file`）、可选额外表单字段与 headers（敏感 header 值走现有 AES-256-GCM 加密）、响应 URL 提取支持 JSON Pointer（如 `data.url`）与纯文本 URL 两种模式；非 2xx 返回截断错误并脱敏。
3. 复用 `validate_request_url()` 对 `uploadUrl` 做协议白名单与内网拦截；禁止跟随重定向（与现有 S3 client 一致）；`allowLocalEndpoint` 开关同样生效。
4. 设置面板恢复「自定义 HTTP 图床」表单：URL、文件字段名、响应格式预设（通用 JSON / 纯文本 / 常见 PicGo 服务）、额外字段、Bearer Token 输入（失焦加密保存，与现有 S3 凭据流程一致）。
5. 测试：HTTP mock server 覆盖 multipart 字段、JSON Pointer 提取、错误码、SSRF 拦截、加密凭据读写；旧配置迁移单测；前端 service/store 测试。

### 1.3 关键风险

- PicGo 生态没有统一 API 标准（各服务字段名/响应格式不同），「兼容 PicGo」只能通过可配置字段 + 预设模板实现，需在文档里如实说明，避免承诺过度。
- 自定义 URL + 凭据的组合让 SSRF 面扩大，必须复用现有校验而非另写一套；DNS rebinding 风险建议本次一并修（见 §5 技术债）。
- 预计工期 3–5 天（含测试与文档），关键路径在配置迁移与加密凭据复用。

## 2. 方向二：本地图标功能

### 2.1 需求澄清

「本地图标」在当前代码语境下最自然的落点是 **本地 SVG 图标库 + 命令图标可定制**：现有 `COMMAND_SVG_ICONS` 是内置写死的约 50 个 SVG，用户无法替换；做「本地图标」可以把图标资源落到用户目录、允许导入自己的 SVG，并在命令面板/工具栏/斜杠菜单中引用。这与「文档图片资源」是不同概念（后者已有 `.images/` 与图床管理），本规划默认按前者展开。

### 2.2 功能范围（按优先级）

**P0：用户图标覆盖层（最小可用）**

- 新增 `~/.md-writer/icons/` 目录，用户放入 `*.svg`（文件名即 key，如 `my-code.svg`）；应用启动时扫描并在 `resolveSvgIcon` 中优先查找用户目录，同名 key 覆盖内置图标（`src/commands/command-icons.ts`、`src/components/CommandIcon.vue`）。
- 设置页新增「图标管理」子区：列出内置/用户图标、显示预览、导入 SVG（校验：仅 `<svg>` 根元素、禁止 `<script>`/`on*=` 事件属性、禁止外部 `href`、文件大小上限 100KB）、删除用户图标。
- 安全要点：SVG 可能被植入脚本，渲染前必须净化（可用白名单属性过滤的纯前端实现，不引入重量级依赖）；这是本功能的强制项。

**P1：图标选择器与逐命令覆盖**

- 命令面板/设置中提供「更换图标」入口：按命令搜索图标（内置 + 用户），选中后写入 `src/stores/settings.ts` 的 `commandIconOverrides: Record<commandId, string>`（纳入现有 `CURRENT_CONFIG_VERSION` 增量迁移，当前为 17）。
- `registry.ts` 里的 `icon` 保持默认值；渲染时按 `overrides[command.id] ?? command.icon` 解析，工具栏、菜单、斜杠菜单自动生效。
- 重置为默认图标按钮；图标主题随主题切换（SVG 使用 `currentColor` 时可自动适配，导入时提示）。

**P2：图标包（可选）**

- 支持导入图标包（zip 内多个 SVG），按包启用/停用；应用内置几套精选包（lucide 已有来源），可做「图标风格」全局切换。
- 与主题系统联动：`src/themes/` 增加可选 iconPackId 字段，导出/导入主题时携带图标包引用。

### 2.3 验收与安全

- 导入恶意 SVG（脚本、事件属性、外部引用）被拒绝或净化；渲染不执行脚本。
- 覆盖图标重启后保持；切换主题后图标可见；删除用户图标自动回退内置。
- 预计工期：P0 约 2 天，P1 约 2–3 天，P2 约 3 天。

## 3. 方向三：i18n 与多语言支持

### 3.1 目标语言与范围

首批建议：简体中文（现有）、English；第二批：日本語、한국어（README 已有这四个语种，可保持文档与应用一致）。范围必须覆盖五层，否则「切换语言」会半生不熟：

| 层 | 现状 | 改造方式 |
| --- | --- | --- |
| Vue UI 文案 | 约 5084 行中文散落在组件/composable/utils | `vue-i18n` + `t()` 替换；保留复数/插值场景用 `$tc`/具名参数 |
| 命令面板 / 斜杠命令 | `src/commands/registry.ts`、`slash-commands.ts` 标题与描述硬编码 | 注册表字段改 i18n key，或加 `titleKey/descriptionKey` 字段并回退中文 |
| 设置面板 | `src/components/Settings/` 约 20 个文件 | 与 Vue UI 同批处理，术语表统一（Provider、预设、对象键等） |
| Rust 原生菜单 | `src-tauri/src/menu.rs` 134 行中文硬编码 | Rust 侧持有 locale（从配置文件读），菜单构建时用翻译表；切换语言时重建菜单 |
| Rust 错误 / 通知文案 | 散落在 `commands/*.rs`，`AppError` 原样包装 message | 改为结构化错误码（code + params），前端按 code 翻译；过渡期保留 message 作 fallback |

### 3.2 技术方案

- 引入 `vue-i18n`（约 1 个新依赖）；语言文件 `src/i18n/locales/{zh-CN,en-US,ja-JP,ko-KR}.json`，按模块分命名空间（common、settings、editor、commands、imagebed、ai、errors）。
- 新增 `locale` 到 `src/stores/settings.ts`（配置版本 12→13，与图标覆盖字段一起迁移），默认跟随系统语言（`navigator.language`），回退 zh-CN；设置面板加语言选择。
- 翻译键命名规范：`模块.实体.动作`，如 `imagebed.provider.deleteConfirm`；建立术语表（Provider/预设/对象键/图床）保证四个语种一致。
- Rust 菜单：新增 `read_locale` 命令或在 `read_app_settings` 中返回 locale，`menu.rs` 用静态 `HashMap<&str, &'static str>` 翻译；语言切换时调用 `refresh_native_menu`（已有类似快捷键刷新机制 `refresh_native_menu_shortcuts` 可复用）。
- 错误码化：分两步走——第一步前端把已知 `AppError` message 映射到翻译键；第二步逐步把 Rust 错误改为 `AppError::Code(code, params)` 结构化形式（可结合 §3.3 错误码化一起做）。

### 3.3 实施分期与工期

| 阶段 | 内容 | 预估工期 |
| --- | --- | --- |
| I1 基础设施 | vue-i18n、语言文件骨架、locale 设置与迁移、语言切换 UI、Rust locale 读取接口 | 2–3 天 |
| I2 核心界面 | 编辑器/主界面/侧边栏/命令面板文案替换（约 60% 文案量） | 4–6 天 |
| I3 设置与 AI | 设置面板 20 个文件、AI 面板、图床面板文案替换 | 3–4 天 |
| I4 原生菜单与错误 | menu.rs 翻译表、菜单重建、错误码化第一步（前端 message→key 映射） | 3–4 天 |
| I5 第二批语言 | 日语、韩语翻译（可外包/社区协作） | 取决于翻译资源，建议独立排期 |

合计约 12–17 人日（仅中英两语），不含日韩翻译。建议按 PR 分批，避免一次改动 6000+ 行导致回归风险。

### 3.4 质量保障

- 自动化：`i18n` key 完整性测试（扫描 `t('...')` 调用是否在所有 locale 文件中存在；列出未使用 key）； vue-tsc 保证类型安全（可用 TS 字面量类型约束 key）；菜单测试覆盖中英切换。
- 人工：切换语言后走通「打开文档→编辑→命令面板→设置→图床配置→导出」全流程；检查原生菜单、右键菜单、错误提示、日期格式（`toLocaleDateString` 两处改为跟随 locale）。
- 风险：翻译不全导致 fallback 混乱——要求每个 PR 的四语文件同步补齐（哪怕是英文占位）；Rust 文案改造与前端并行时先约定错误码表。

## 4. 方向四：图片管理分页与文档修正（低垂果实）

### 4.1 分页功能设计

现状：`src/components/Editor/ImageManagerView.vue` 的 `filteredRecords`（第 51 行）对全量 `records` 做筛选后直接 `v-for` 渲染（第 320 行），且每张卡片 `@error` 都会触发 `resolveThumbSrc()`（私有桶会做签名 GET）。记录上千条时，DOM 节点数与网络请求数同时线性增长，这是卡顿的根因。单纯「只显示最近 1000 条」只是缓解，不能根治，因此**改为分页**：

- 新增状态 `page = ref(1)`、`PAGE_SIZE = 50`；`pagedRecords = computed(() => filteredRecords.value.slice((page-1)*PAGE_SIZE, page*PAGE_SIZE))`，模板改为 `v-for="record in pagedRecords"`。
- 新增分页控件：上一页/下一页按钮、第 X/Y 页、总记录数；筛选条件（`filterProvider`、`searchQuery`）变化时 `watch` 重置 `page = 1`。
- 缩略图懒加载：`<img loading="lazy">`；把 `resolveThumbSrc(record)` 的触发从所有卡片改为仅当前页可见卡片（配合 `IntersectionObserver` 或先用 `loading="lazy"` + `@error` 按需触发）；翻页时清理 `resolvedSrcs` 中不在当前页的条目，避免内存增长。
- 选中/删除后刷新：当前页若因删除变成空页（如最后一页删光），自动回退到上一页。
- 测试：Vitest 覆盖分页边界（首页/末页/筛选后重置/删除后回退）；空态文案区分「无记录」与「当前页无结果」。
- 后端（Rust `imagebed_list_records`）暂不改，仍返回全量索引；当记录超过 5000 条时再考虑服务端分页（按 `createdAtMs` 游标），本期不引入。
- 预估工期 1 天（含测试）。

### 4.2 roadmap 文案修正

`docs/ROADMAP.md:385` 现写「图床上传：自定义图床系统（S3 兼容存储 + HTTP 图床）」——HTTP 图床恢复后（§1 已完成）该描述重新准确，无需再改。

### 4.3 与 §5 技术债表的关系

本节把原技术债表中的两项升级为独立小任务；其余项（DNS 级 SSRF、错误脱敏、SVG 校验、条件 PUT 等）仍按 §5「技术债」表处理，可与 §1 HTTP 恢复打包进行。

## 5. 与图床实现相关的技术债（建议穿插处理）

这些是上次完成度核对中发现的偏差，不属于新功能，但会影响上述三个方向（尤其 HTTP 恢复与 i18n 错误码化）：

| 项 | 影响 | 建议 |
| --- | --- | --- |
| SSRF 只拦字面量 IP，不解析 DNS（rebinding 风险） | HTTP 图床恢复后风险放大 | 引入 DNS 解析后校验 + 连接层绑定已校验 IP，或至少文档警示 |
| 错误信息无专门脱敏，响应体截断 300 字符 | HTTP 自定义服务可能回显凭据 | 错误构造处统一过滤配置中的敏感值，与 i18n 错误码化一起做 |
| SVG 仍在默认白名单、无 magic number 校验 | 与本地图标功能的 SVG 净化目标冲突 | 两处共用一套 SVG 净化/校验逻辑 |
| 未实现条件 PUT（412）/后缀重试/指数退避 | 同名覆盖风险、失败风暴 | HTTP 恢复前先补 412 语义，避免自定义服务覆盖语义不一致 |
| 索引无显示上限、无分页 | `ImageManagerView.vue:51` 的 `filteredRecords` 全量渲染，每张卡片还可能触发 `fetchImageForDisplay` 缩略图抓取（私有桶签名 GET），记录上千条时 DOM 与网络都会卡顿 | 采用「分页 + 缩略图懒加载」：每页 50 条，`v-for` 只渲染当前页；缩略图使用 `loading="lazy"` 且只对进入视口的卡片调用 `resolveThumbSrc`；翻页时重置已解析缩略图缓存。详见新增的「方向四」 |
| `roadmap.md` 图床条目未反映新增预设 | 文档与实现不一致（HTTP 已恢复、预设增至 9 个） | 已随 v2.5.1 更新 P9 条目为 9 个预设与 HTTP 恢复；此项已闭环 |

## 6. 优先级与建议顺序

1. **先做 §4 的低垂果实**：图片管理分页（1 天）、roadmap 文案修正（10 分钟）、SVG 净化逻辑抽取（0.5–1 天）。
2. **本地图标 P0+P1**：约 4–5 天，贴近用户日常使用，安全边界清晰，且 SVG 净化可复用给图床。
3. **i18n I1–I4**：约 12–17 天，工作量最大，建议作为独立大版本目标；日韩翻译独立排期。

~~HTTP 图床恢复~~（已随 v2.5.1 完成，含 PicGo-Server / 自定义 HTTP 与旧配置迁移）、~~AWS S3 / 七牛 Kodo 预设补齐~~（已随 v2.5.1 完成）从待办中移除。Cloudflare R2 决定不恢复——它是标准 S3 协议，用「通用 S3」手动填写即可。

剩余方向互不阻塞，可按顺序串行，也可由不同开发者并行（i18n 的文件面最大，建议独占一个 PR 序列避免冲突）。
