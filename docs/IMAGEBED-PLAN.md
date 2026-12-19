# 图床功能规划（Image Bed）

> 状态：已实施并发布（v2.5.0 上线，v2.5.1 补齐 HTTP / AWS / 七牛预设）· 更新：2026-12-17
>
> 本文对应 `docs/ROADMAP.md` P9 的「图床上传（PicGo 协议）」长期项，目标是把「必须先保存文档才能插图」的限制变成可选项：图床关闭时行为完全不变，开启后粘贴/拖入图片直接上传并插入远程 URL。落地后的配置说明见 `docs/IMAGEBED-GUIDE.md`；后续增量见 `docs/POST-IMAGEBED-ROADMAP.md`。

## 1. 背景与现状

当前图片插入链路已经梳理清楚：

- 粘贴：`MarkdownEditor.vue` 的 `handlePaste` 同步调用 `isPastedImage()`，实际处理在 `src/components/Editor/tiptap/editor-image-paste.ts`，把图片经 `saveDocumentImage()` 写入文档同级 `.images/`，插入相对路径 `src`。
- 拖入操作系统图片：走 `src/components/Editor/tiptap/editor-image-drop.ts`，同样保存到 `.images/`；从文件树拖入图片则只引用已有文件，不复制（`editor-image-tree-drop.ts`）。应用窗口级拖放由 `src/composables/useAppWindowSession.ts` 处理：Markdown/文本/代码文件打开文档，**图片文件走 `insertImage` 选项**，由 `App.vue` 的 `handleInsertDroppedImage` 经 `importDocumentImage()` 导入 `.images/` 并插入引用——这也是一个真实的插图入口，图床开启后必须纳入统一调度（见 §4.6），否则同一功能会出现「粘贴走远程、窗口拖入走本地」的行为分裂。
- 未保存文档：粘贴与拖入都会拒绝插图，分别提示「请先保存文档后再粘贴图片，未保存的文档无法将图片保存到本地。」和「请先保存文档后再拖入图片，未保存的文档无法将图片保存到本地。」（此为**现状**描述；图床开启后该限制与提示按 §2 目标 6 / §5 PR4 验收矩阵移除——直接上传远程 URL，不再要求保存。）
- 序列化：`![alt](src "title")` 由 `src/components/Editor/tiptap/markdown/serializer.ts` / `parser.ts` 处理；图片宽高以 `#width=&height=` fragment 编码（`extensions/image.ts`）。远程 URL 是合法 `src`，Markdown 语法层无需改动。
- 其他入口：`src/services/tauri/document.ts` 已封装 `importDocumentImage()`（从本地文件导入图片到 `.images/`），当前唯一调用方是 `App.vue` 的 `handleInsertDroppedImage`（窗口级拖入图片文件）；本期不单独接入图床，但后续可作为「本地图片一键上传图床」的入口。除粘贴/拖放外没有菜单、工具栏或命令面板插图入口。
- 配置：主设置 `~/.md-writer/settings.json`（`src/stores/settings.ts`，`CURRENT_CONFIG_VERSION=17`，增量迁移 + 300ms 防抖写盘，Rust 侧 `src-tauri/src/commands/config.rs`）；AI 配置独立存 `~/.md-writer/ai-config.json`（`src/stores/aiConfig.ts` + `src/services/tauri/ai.ts` + `src-tauri/src/commands/ai.rs`）。
- 网络（规划基线，多数已落地）：Rust 侧已有 `reqwest 0.12`（规划时仅 `json`/`stream`，已为 HTTP 图床补上 `multipart`）、`tokio`、`base64`、`sha2`；`image.rs` 只有下载图片，没有上传能力。凭据方案最终改为 AES-256-GCM 加密存配置文件（机器绑定密钥），`keyring` crate 仅保留用于读取并迁移旧版钥匙串凭据，不再作为主存储；`keyring` 3.x 需显式启用平台后端特性（macOS `apple-native` / Windows `windows-native` / Linux `sync-secret-service`），不启用时编译进 `mock` 后端会静默丢凭据。

## 2. 目标与非目标

**本期目标**

1. 支持两类图床 Provider：外部 HTTP 图床服务（PicGo 常见响应格式、可配置，v2.5.1 已恢复）与 S3 兼容对象存储（AWS S3 / 阿里云 OSS / 腾讯云 COS / 华为 OBS / 七牛云 Kodo / MinIO 等，内置逐厂商预设，见 §4.4）。Cloudflare R2 预设在 v2.5.0 前移除——它是标准 S3 协议，可用「通用 S3」手动填写。
2. 多实例配置：新增、编辑、启用/停用、删除、设为默认；设置弹窗新增「图床」分组。
3. 编辑器粘贴/拖入（含窗口级拖入图片文件）走图床上传并插入远程 URL；**未启用图床时保持现状**（保存到文档同级 `.images/`，相对路径引用）。
4. 图片管理界面：已上传图片记录列表，支持按 Provider 筛选、搜索、复制 URL / Markdown、删除（远端 + 本地记录）。
5. 图片处理与限制：格式/大小校验、可选压缩、最大尺寸缩放与格式转换规则（详见 §4.7；本期不做裁剪）。
6. 解决核心痛点：图床开启时，未保存文档也能直接插图。
7. 手动「本地图片一键上传图床」：对当前文件夹内所有文档中的本地图片引用批量上传并替换为远程 URL（显式触发、带预览确认；本地图片文件本身不删除，由用户自行决定何时清理）。

**非目标（本期不做）**

- 本地图床、自定义插件式 Provider SDK、图床间迁移已有图片、批量重新上传历史文档。
- 自动（静默/保存时）替换文档中已有的 `.images/` 引用为远程 URL——仅允许目标 7 的显式手动批量迁移。
- 图片裁剪（cropping）、按 Subject/BBox 的智能裁切、GIF 帧编辑、上传后自动重写 Markdown 中的图片尺寸。

## 3. 总体设计

```
粘贴 / 编辑器内拖入 / 窗口级拖入图片文件
        │
        ▼
统一插入调度器 (editor-image-upload.ts)
   校验 + 压缩 (image-processing.ts)
        │
   ┌────┴─────┐
   │          │
图床启用?   图床未启用
   │          │
   ▼          ▼
imagebedUpload   saveDocumentImage（现有链路）
   │          │
   ▼          ▼
远程 URL      .images/ 相对路径
   │          │
   └────┬─────┘
        ▼
  image 节点 → Markdown 序列化
```

设计原则：

- **图床是显式启用的替代通道**：默认 `enabled: false`；只要图床没开，所有现有行为逐字保留，包括未保存文档的提示语。
- **配置与主设置隔离**：图床配置（不含凭据）放独立文件，不动 `CURRENT_CONFIG_VERSION`（当前 17），避免凭据进入会随主设置迁移/备份的文件；凭据（S3 的 `secretAccessKey`/`sessionToken`、HTTP headers 中的 token）经 AES-256-GCM 加密后统一存配置文件（`enc:v1:` 前缀，密钥由本机用户目录派生），配置文件中不含明文；升级前存系统钥匙串的凭据在读取时自动迁移为加密存储。
- **Rust 负责网络与签名，前端负责交互与图片处理**：与现有 Tauri command 分层一致。
- **能力探测而非假设**：每个 Provider 声明支持的能力（上传 / 删除 / 列表），UI 按能力显示按钮。

## 4. 数据结构与抽象

### 4.1 配置文件

两个新文件放在 `~/.md-writer/`（沿用 ai-config 的位置约定）：

- `imagebed-config.json`：`{ configVersion: 1, global: {...}, providers: [...] }`
  - `global`：`enabled`、`defaultProviderId`、`keyPrefix`（默认 `md-writer`，可自定义）、`maxSizeMb`（默认 10）、`maxDimension`（默认 2560，0 表示不缩放）、`compressEnabled`（默认 false）、`quality`（默认 0.85）、`allowedMimeTypes`
  - `providers[]`：`id`、`presetId`、`name`、`kind`（`http` | `s3`）、`enabled` 及 kind 相关字段
    - HTTP：`uploadUrl`、`method`（默认 POST）、`fileField`（默认 `file`）、`headers: Record<string,string>`（敏感值加密后存配置文件，非敏感 header 直接存配置；敏感 header 由 `sensitiveHeaderKeys: string[]` 显式声明，默认 `["authorization"]`）、`bodyFormat`（`multipart` | `raw`）、`urlJsonPath`（如 `data.url`，空表示取响应正文）
    - S3：`presetId`（指向 §4.4 厂商预设）、`scheme`（`https` | `http`）、`endpoint`、`bucket`、`region`、`accessKeyId`（非密钥，直接存配置文件）、`secretAccessKey`（AES-256-GCM 加密后存配置文件）、`sessionToken`（可选，用于 STS 临时凭据，同样加密存储）、`pathStyle`、`signingService`（V4 签名 service，默认 `s3`）、`payloadHashMode`（`sha256` | `unsigned`，OBS 必须 `unsigned`）、`publicUrlTemplate`、`acl`
    - **凭据字段（实际实现）**：凭据以 AES-256-GCM 密文（`enc:v1:` 前缀）直接存本配置文件，格式不再有独立的 `keyringAccount` 标识（该字段仅旧版钥匙串方案使用，升级前存的凭据读取时自动迁移为加密存储并清理钥匙串条目）。`write_imagebed_config` 接收完整配置（含明文凭据字段），在 Rust 侧加密后从返回配置中剥离凭据只保留密文与非敏感字段。前端读取配置时拿到的已是剥离后的版本，凭据明文仅存在于上传/签名那一刻的 Rust 侧内存中。
    - **凭据字段**：`secretAccessKey`、`sessionToken` 及 HTTP `headers` 中的敏感值以 `enc:v1:` 前缀加密后落盘配置文件；上传时 Rust 端解密为明文供签名/请求使用。
- `imagebed-index.json`：上传记录 `UploadRecord[]`：`id`、`providerId`、`url`、`key`、`fileName`、`size`、`mimeType`、`sha256`、`markdown`、`createdAtMs`。

**对象键（key）命名规范（跨图床统一）**：凡是需要区分目录/桶的图床（S3 兼容、以及支持自定义目录的 HTTP 图床），对象键采用 `{keyPrefix}/{文件名称}/图片文件名称.后缀` 格式。`keyPrefix` 是全局可配置项，默认值 `md-writer`，用户可自行修改（如改为 `blog` 或 `notes/2026`）；未保存文档使用 `{keyPrefix}/未命名文档/`。例如文档 `项目计划.md` 中粘贴 `架构图.png` → 默认 key 为 `md-writer/项目计划/架构图.png`。规则详见 §4.5。

TS 类型放 `src/services/tauri/imagebed.ts`（与 Rust 的 camelCase 字段一一对应），使用显式可选字段的联合类型而不是 `index signature` 兜底；Rust 模型放 `src-tauri/src/models.rs`，沿用 `#[serde(rename_all = "camelCase")]` 和 `#[serde(default)]`。

### 4.2 Provider 抽象（Rust，位于新建 `src-tauri/src/commands/imagebed.rs`）

```rust
trait ImageBedProvider: Send + Sync {
    fn capabilities(&self) -> ProviderCapabilities;   // upload / delete / list
    async fn upload(&self, req: UploadImageRequest) -> Result<UploadResult, AppError>;
    async fn delete(&self, record: &UploadRecord) -> Result<(), AppError> {
        Err(AppError::Validation("该图床不支持删除".into()))
    }
}
```

- `UploadImageRequest { providerId, objectKey, fileName, mimeType, base64 }`；`UploadResult { url, key, providerId, size, mimeType, sha256 }`。`objectKey` 由前端按 §4.5 计算，Rust 校验格式后用于 PUT 路径。注意：样图/尺寸调整后插入的图片 `src` 会带 `#width=&height=` fragment（`image.ts` 的约定），远程 URL 拼接 fragment 时不得破坏查询参数，需回归验证解析路径。
- `list` 不调用远端 API（多数图床没有列举接口），只查本地索引；索引删除需与远端删除在同一命令内完成（远端成功后再删记录，删除能力不支持时只删记录并提示）。
- 命令清单（10 个）：`imagebed_list_presets`、`read_imagebed_config`、`write_imagebed_config`、`imagebed_save_credential`、`imagebed_credential_present`、`imagebed_delete_provider`、`imagebed_test_upload`、`imagebed_upload`、`imagebed_delete`、`imagebed_list_records`（另有 `imagebed_read_file_as_base64` 供窗口级拖入读取文件）。注册需改三处：`src-tauri/src/commands/imagebed.rs` 实现 → `src-tauri/src/commands/mod.rs` 的 `pub use` 导出（否则 `lib.rs:9` 的 `use commands::*` 看不到）→ `src-tauri/src/lib.rs` 的 `generate_handler!`；前端在 `src/services/tauri/command-names.ts` 加常量。自定义命令无需改 capabilities；只有新增菜单项时才改 `menu.rs`。

### 4.3 Provider 实现要点

- HTTP Provider 用 multipart 上传：必须先把 `reqwest` 的 features 从 `["json","stream"]` 扩为 `["json","stream","multipart"]`（当前 Cargo.toml 未启用，直接写 `ReqwestMultipart` 会编译失败）；按 `urlJsonPath` 从 JSON 响应提取 URL（兼容 PicGo 常见 `{data:{url}}` / `{url}` 格式）；非 2xx 返回带状态码和**截断**响应片段的 `AppError::Network`，错误信息中屏蔽密钥。字段名/额外表单字段/headers 均可配置，`bodyFormat=raw` 时直接把字节作为请求体（适用于部分自定义服务）。
- S3 Provider 使用官方 `aws-sigv4` + `aws-credential-types` crate 生成 SigV4 签名后 PUT；`publicUrlTemplate` 支持 `{endpoint}/{bucket}/{key}` / `{bucket}.{endpoint}/{key}` 形式的自定义 CDN 域名；存在 `sessionToken` 时签名自动附加 `x-amz-security-token` 头（支持 STS 临时凭据，但凭据刷新留给后续 PR）。厂商签名差异集中在 preset 的 `signingService` 字段（默认 `s3`）：按腾讯云官方现行文档（[在兼容 S3 的第三方应用中使用 COS 的通用配置](https://www.tencentcloud.com/zh/document/product/436/34688)，2026-02 更新），COS 的 S3 兼容通道 SigV4 service 为 `s3`，`cos` 是 COS 原生 REST API 的 q-sign-* 签名体系，两者不能混用；早期部分社区资料写 `cos`，因团队暂无 COS 测试环境，上线前需以真实 PUT 验证，若 `s3` 签名失败可将 preset 切为 `cos` 重试。**payload hash 模式**需按厂商区分：`aws-sigv4` crate 默认对请求体计算 sha256，华为 OBS 只接受 `UNSIGNED-PAYLOAD` 或 `STREAMING-AWS4-HMAC-SHA256-PAYLOAD`（[OBS FAQ](https://support.huaweicloud.cn/obs_faq/obs_faq_0274.html)），preset 需提供 `payloadHashMode`（`sha256` | `unsigned`），OBS 用 `unsigned`。

### 4.4 各厂商 S3 兼容预设（补齐点）

原先规划只写了「S3 兼容」，没有覆盖国内主流厂商。现增加内置预设表，`imagebed_list_presets` 返回给前端，设置面板「添加图床」时选预设即自动填好以下字段，用户只需填 bucket / AK / SK / 自定义域名。下表为**实际落地**的 7 个 S3 预设（另有 2 个 HTTP 预设见文末），Cloudflare R2 已从预设中移除（用「通用 S3」手动填写）：

| 预设 ID | 厂商 / 服务 | endpoint（不含协议） | region | pathStyle | 签名版本 | 默认公网 URL 模板 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `s3-aws` | AWS S3 | `s3.{region}.amazonaws.com` | 用户填写（如 `us-east-1`） | false（强制） | v4（service=`s3`） | `https://{bucket}.{endpoint}/{key}` | 标准 S3；Region 与标准端点双向同步；新桶默认私有（Block Public Access + ACL 禁用），须配桶策略放行 `s3:GetObject`；409 桶名冲突与上传失败实际地域均有提示 |
| `oss-aliyun` | 阿里云 OSS | `s3.{region}.aliyuncs.com`（S3 兼容端点；如 `s3.oss-cn-hangzhou.aliyuncs.com`） | 如 `oss-cn-hangzhou` | false（**仅支持虚拟主机风格**，path-style 会被拒绝） | v4（service=`s3`；OSS V1 已对新用户关闭） | `https://{bucket}.{endpoint}/{key}` | 必须走 S3 兼容端点才能用 SigV4（[OSS 与 S3 兼容性](https://intl.aliyun.com/help/zh/oss/compatibility-with-amazon-s3)）；**2025-03-20 起新开通用户在内地地域无法用默认外网域名做数据 API，须绑自定义域名（CNAME）**，文档需提示；Bucket 名必须是合法 DNS 名（虚拟主机风格要求） |
| `cos-tencent` | 腾讯云 COS | `cos.{region}.myqcloud.com` | 如 `ap-guangzhou` | false（2024-01-01 后新建桶仅支持虚拟主机风格） | v4（service=`s3`，按官方现行文档；早期资料写 `cos`，需实测确认） | `https://{bucket}-{appId}.cos.{region}.myqcloud.com/{key}` | Bucket 需带 appId 后缀；endpoint 地域必须与桶一致（COS 不做跨地域重定向） |
| `obs-huawei` | 华为 OBS | `obs.{region}.myhuaweicloud.com` | 如 `cn-north-4`（默认） | **false（强制；OBS S3 兼容 API 要求虚拟主机风格，bucket 放 hostname）** | v4（service=`s3`；payload hash 必须 `UNSIGNED-PAYLOAD`） | `https://{bucket}.{endpoint}/{key}` | S3 兼容 API 与原生 API 不要混用；endpoint 不得带桶名（常见签名失败原因）；region 从 endpoint 自动提取；用户旧配置里的 `pathStyle=true` 会被强制修正 |
| `qiniu-kodo` | 七牛云 Kodo | 用户填写（S3 兼容端点 `*.qiniucs.com`） | 如 `cn-east-1` | false | v4（service=`s3`） | `https://{domain}/{key}` | 仅支持公开读空间（私有桶无法回读）；`{domain}` 取自「下载域名」字段，模板异常自动重建；保存时校验下载域名 |
| `minio` | MinIO 自建 | 用户填写（如 `localhost:9000`） | 用户填写（如 `us-east-1`） | true | v4（service=`s3`） | `http://{endpoint}/{bucket}/{key}` | 本地/自建常为 `http`，scheme 可改 |
| `s3-generic` | 通用 S3 兼容 | 用户填写 | 用户填写 | 用户选择 | v4（service 可配） | 用户填写 | 兜底模板，覆盖其他厂商 |

约定与实现要点：

- `endpoint` 一律填**不含协议**的主机名，由 preset 提供 `scheme`（默认 `https`，MinIO 本地可改 `http`）；这样签名时的 Host 头与 URL 组装保持一致，避免重复协议前缀。
- `publicUrlTemplate` 默认模板由 preset 提供，支持占位符 `{bucket}` / `{region}` / `{endpoint}` / `{accountId}` / `{key}`；用户绑定 CDN 后可直接改写模板，例如阿里云图片处理样式 `.../{key}?x-oss-process=image/resize,w_800`。
- 厂商差异集中在 preset 中处理，`S3Provider` 主体只有「按配置组装 URL + SigV4 签名 + PUT」一条路径，避免为每个厂商写分支。
- 区域字符串大小写、是否允许 path-style、是否需要 appId 等由 preset 默认值 + 表单提示表达；配置校验只检查必填项与 URL 格式，不猜测厂商规则。
- 预设列表定义放 Rust：`src-tauri/src/commands/imagebed.rs` 中 `const PRESETS: &[ImageBedPreset]`，纯函数 `preset_by_id()` 便于单测；前端只定义类型，不重复数据。
- 表中 endpoint / 签名 service / path-style / payload hash 等厂商细节截至 2026-12 已按各家官方文档核实（AWS S3、阿里云 OSS、腾讯云 COS、华为 OBS、七牛云 Kodo），来源链接随表列出。**团队对大部分厂商缺少实际测试环境**，无法逐一真实 PUT 验证：有测试环境的厂商（AWS S3、MinIO 本地）做真实上传验证；无环境的厂商（COS、OBS、OSS、Kodo）以官方文档 + SigV4 固定向量测试为准，文档与设置 UI 中明确标注「未实测」，上线后收集用户反馈再修正 preset。
- HTTP 图床（v2.5.1 恢复）另有 2 个预设：`picgo-server`（PicGo 桌面版 2.4.0+ 本地服务，默认 `http://127.0.0.1:36677/upload`，字段 `files`、提取 `result/0`，无删除 API）与 `custom-http`（通用模板，上传地址 / 文件字段名 / 提取路径 / Bearer Token / multipart 或 raw 均可配置）。配置版本随 HTTP 支持升到 2，旧 `kind:"http"` 配置读取时保留并迁移。
- 与 SSO 的关系：本节补齐的是「各厂商对象存储预设」，与 IAM Identity Center / 企业 SSO 无关；后者属于临时凭据获取与刷新（见 §9），本期仍不做，但配置里的 `sessionToken` 字段已为 STS 场景留好位置。

### 4.5 对象键命名与同名策略

格式固定为 `{keyPrefix}/{文件名称}/图片文件名称.后缀`，`keyPrefix` 为全局可配置项，默认 `md-writer`：

- `{keyPrefix}`：可自定义前缀（如 `blog`、`notes/2026`），便于在桶内区分应用/用途并配置生命周期规则。默认 `md-writer`；校验规则：去除首尾 `/`，禁止空段与 `..` 段，允许多级（如 `notes/2026`）；留空时回退到默认值 `md-writer`。修改前缀只影响此后上传的新对象，已有引用不迁移。
- `{文件名称}`：取当前 Markdown 文档的主文件名（去掉 `.md` / `.markdown` 后缀，保留中文与空格）。文档尚未保存时固定用 `未命名文档`；文档重命名后新上传的图片进入新目录，已有引用不迁移（与现有 `.images/` 行为一致）。多个未保存标签页同时上传时都会落到 `未命名文档` 目录，同名冲突由下面的同名处理 + 条件 PUT 的 412 重试兜底，属可接受行为。
- `图片文件名称.后缀`：粘贴板截图用 `pasted-{timestamp}.{ext}`（沿用 `buildImageFileName()` 的兜底规则），拖入文件保留原文件名；后缀一律小写。名称做安全化处理：去掉路径分隔符与控制字符，避免生成 `../` 之类的键段。
- **同名处理**：默认不覆盖——若同名 key 已存在（本地索引中有记录），在文件名后追加 `-2`、`-3`… 再上传。S3 上传用带条件的 PUT（`If-None-Match: *`）兜底并发冲突，收到 `412 PreconditionFailed` 时递增后缀重试（最多 5 次）；不支持条件 PUT 的图床只依赖本地索引去重并说明局限。
- HTTP 图床若服务端自行决定文件名（响应 URL 与请求的 key 不一致），以服务端返回的 URL 为准，但本地索引的 `key` 仍记录我们请求时使用的 key，便于管理界面的「删除」操作。
- 该 key 通过 `UploadImageRequest` 传给 Rust（字段 `objectKey`，由前端按上述规则计算），Rust 再做一次格式校验后用于 S3 的 PUT 路径或 HTTP 图床的 `fileField` 附加字段（预设可声明是否接受自定义文件名）。
- `publicUrlTemplate` 中的 `{key}` 即此完整 key，需做 URL 编码（每个路径段单独编码，中文转 percent-encoding，但保留 `/` 作为层级分隔符）。

### 4.6 前端抽象

- `src/stores/imagebedConfig.ts`：`config` / `presets` / `isLoaded` / `activeProvider` getter（默认实例失效时回退第一个启用实例）、`load()` / `save()` / 增删改实例。仿 `aiConfig.ts` 的 store + service 模式，不做防抖写盘。
- `src/utils/image-processing.ts`：`validateImage(file, limits)` 与 `compressImage(file, options)`。SVG / GIF 不压缩只校验；canvas 缩放 + 转码（JPEG/WebP）后再上传。Rust 侧同时做 base64 解码后的大小上限校验，防 IPC 滥用。
- `src/utils/imagebed-object-key.ts`：`buildObjectKey(documentPath, fileName, keyPrefix)` 按 §4.5 生成 key（第三参数省略时用默认值 `md-writer`），`sanitizeKeySegment()` / `normalizeKeyPrefix()` 做名称与前缀安全化，`nextAvailableKey()` 处理同名后缀。纯函数、便于 Vitest 覆盖。
- `src/components/Editor/tiptap/editor-image-upload.ts`：统一 `insertImages(files, view, clipboardEvent|null)`。粘贴路径由 `editor-image-paste.ts`、编辑器内拖入路径由 `editor-image-drop.ts` 调用；**窗口级拖入图片文件**（`App.vue` 的 `handleInsertDroppedImage`）在图床开启时同样走本调度器上传远程 URL，未开启时保持现有 `importDocumentImage()` 本地导入链路；文件树拖入路径不改。

### 4.7 图片处理规则（压缩 / 格式 / 尺寸）

处理顺序：校验 →（可选）缩放与转码 →（可选）按目标体积再压缩 → 上传。规则如下：

- **校验**：`allowedMimeTypes` 默认 `image/png,image/jpeg,image/webp,image/gif,image/svg+xml`；单文件解码前按 `maxSizeMb`（默认 10）校验；非白名单格式直接报错，不上传。
- **缩放**：`maxDimension`（默认 2560，0=不缩放）仅缩小不放大，保持宽高比；缩放后写回远端 URL 的 `#width=&height=` fragment（沿用 `image.ts` 约定）。
- **压缩**：`compressEnabled=false` 时原样上传；开启时按 `quality`（默认 0.85）编码 JPEG/WebP。若仍超过 `maxSizeMb`，按 quality 每次降 0.1 重试（最低 0.5）再降边长的 20%，最多 3 轮；仍超限则明确报错，不静默上传原图。
- **格式转换**：默认保持原格式；仅在 `compressEnabled=true` 且原格式为 PNG/JPEG 时可选转成 WebP（配置 `convertToWebP`，默认 false，需考虑目标平台兼容性）；GIF/SVG 永不转换/压缩，只校验。
- **不裁剪**：本期不做裁剪（见 §2 非目标）；CMS 侧的「按缩放参数动态裁图」（如 `?x-oss-process=...`）仅作为 `publicUrlTemplate` 的可选模板，不改变上传的原始字节。
- **透明通道**：PNG→JPEG 转换会丢透明，转换前检测 alpha 通道；有透明则保持 PNG/WebP，不转 JPEG。
- **元数据**：压缩后不保留 EXIF（canvas 重绘天然丢弃），文档需说明这对摄影类图片的影响。

### 4.8 API 设计（Tauri 命令契约）

命令清单与注册位置见 §4.2；此处约定输入输出（均为 camelCase，Rust 侧 `#[serde(rename_all="camelCase")]`）：

| 命令 | 入参 | 返回 | 失败语义 |
| --- | --- | --- | --- |
| `imagebed_list_presets` | 无 | `ImageBedPreset[]` | 无失败路径 |
| `read_imagebed_config` | 无 | `ImageBedConfigFile`（缺文件时返回默认值） | IO 错误 → `AppError::Native` |
| `write_imagebed_config` | `ImageBedConfigFile`（含明文凭据字段） | 规范化后的 `ImageBedConfigFile`（凭据已剥离） | 校验失败 → `AppError::Validation`（id 重复、URL 非 http(s)、必填缺失）；凭据加密失败 → `AppError::Native` |
| `imagebed_save_credential` | `{ providerId, key, value }` | `{ key, stored, error? }` | 单条凭据加密后落配置文件；`stored=encrypted` 成功、`stored=plain` 表示加密失败（`error` 带原因），UI 据此提示 |
| `imagebed_credential_present` | `{ providerId, key }` | `boolean` | 重新打开设置面板时判断「是否已存过密钥」，避免用户误以为没保存 |
| `imagebed_delete_provider` | `{ providerId }` | `{ deleted: true }` | 删除 Provider 实例及其加密凭据字段；远端对象不删除 |
| `imagebed_test_upload` | `{ providerId }` | `{ ok: true, url }` | 上传失败 → `AppError::Network`，错误信息含状态码但不含密钥 |
| `imagebed_upload` | `UploadImageRequest`（§4.2） | `UploadResult`（§4.2） | 同上；写索引失败单独告警但不撤销已上传对象 |
| `imagebed_delete` | `{ providerId, key }` | `{ remoteDeleted: boolean }` | 远端失败 → `AppError::Network`；能力不支持时只删本地记录并返回 `remoteDeleted:false` |
| `imagebed_list_records` | `{ providerId?: string }` | `UploadRecord[]`（按 `createdAtMs` 倒序） | 索引缺失 → 返回 `[]` |

约定：所有命令为非阻塞 async（除纯配置读写）；上传中的进度事件本期不实现，UI 以 spinner 表示；多图逐张调用 `imagebed_upload`，由前端汇总结果。索引写入用文件锁串行化，避免多图并发写坏文件。

**凭据写入流程（实际实现）**：凭据统一经 AES-256-GCM 加密后存配置文件，不再写系统钥匙串。前端将完整 `ImageBedConfigFile`（含明文凭据字段）传给 `write_imagebed_config`（或失焦/保存/测试时对单条凭据调 `imagebed_save_credential`）→ Rust 侧校验后，将 `secretAccessKey` / `sessionToken` / 敏感 header 值加密为 `enc:v1:` 前缀密文（机器绑定密钥 = SHA-256(home_dir + 固定盐)）→ 落盘配置只含密文，返回剥离后的配置给前端 → 读取时 `read_imagebed_config` 解密为明文内存态供上传/签名使用，返回前端的配置仍剥离凭据。加密失败时以明文兜底并置 `stored=plain` 提示用户；单字段解密失败不阻塞整体读取。旧版存在钥匙串的凭据读取时自动迁移为加密存储并删除钥匙串条目（keyring crate 仅用于这次迁移）；删除 Provider 时移除配置中的加密凭据字段。

## 5. 分阶段实施（每阶段可独立成 PR）

### PR1：配置层与 Rust 命令骨架

新增 `src/services/tauri/imagebed.ts`、`src/stores/imagebedConfig.ts`、`src-tauri/src/commands/imagebed.rs`；修改 `src-tauri/src/models.rs`、`src-tauri/src/commands/mod.rs`、`src-tauri/src/lib.rs`、`src/services/tauri/command-names.ts`；在 `Cargo.toml` 新增 `aes-gcm` 等加密依赖；`keyring` crate 仅保留用于旧版凭据迁移读取。

验收：缺文件时读回默认配置（`enabled: false`）；写入校验 id 唯一、URL 协议、必填字段并原子写；`write_imagebed_config` 接收含明文凭据的配置，Rust 侧将凭据加密为 `enc:v1:` 密文后返回剥离版本（配置文件中 grep 不到明文 AK/SK）；`imagebed_delete_provider` 删除实例时同步移除配置中的加密凭据；`read_imagebed_config` 返回剥离后的配置；`settings.json` 不受影响。测试：Rust 配置 roundtrip/校验/加密读写/解密失败/删除清理单测、`src/services/tauri/__tests__/imagebed.spec.ts`、`src/stores/__tests__/imagebedConfig.spec.ts`。

### PR2：Provider 上传 / 删除 / 记录

在 `imagebed.rs` 实现 `HttpProvider` 与 `S3Provider`（含 §4.4 七个 S3 预设，HTTP 预设 v2.5.1 补齐）；同时在 `Cargo.toml` 给 `reqwest` 增加 `multipart` feature；完成 §4.2 列出的全部命令注册（含 `mod.rs` 导出）；上传成功写 `imagebed-index.json`。

验收：HTTP provider 用本地 mock server 验证 multipart 字段、JSON Path 提取、错误码、`raw` body 模式；S3 用固定时间/固定密钥的签名向量测试，覆盖 AWS（virtual-hosted）与 MinIO（path-style）两种 URL 组装，并覆盖 OBS 的 `UNSIGNED-PAYLOAD` payload hash 变体；`publicUrlTemplate` 各占位符替换正确（含中文 key 的 percent-encoding 与 `/` 层级保留）；条件 PUT 的 `412` 重试路径有测试；删除后远端与索引一致；密钥不出现在任何错误文本中。真实服务验证限于团队有测试环境的厂商（AWS S3、MinIO 本地），COS/OSS/OBS/Kodo 以固定向量 + 官方文档为准并标注「未实测」。

### PR3：图片校验与压缩

新增 `src/utils/image-processing.ts`、`src/utils/imagebed-object-key.ts` 与测试；图床配置 global 段提供参数。

验收：格式白名单、大小上限、最大边长、质量参数边界均有测试；SVG/GIF 跳过压缩；压缩失败时明确报错而不静默上传原图；对象键生成覆盖中/英文文件名、未保存文档、特殊字符、同名 `-2` 递增与 URL 编码，并覆盖默认前缀、自定义多级前缀（`notes/2026`）与非法前缀回退。

### PR4：编辑器链路改造（核心）

新增 `editor-image-upload.ts`；改写 `editor-image-paste.ts` 与 `editor-image-drop.ts`；`App.vue` 的 `handleInsertDroppedImage`（窗口级拖入图片文件）在图床开启时接入统一调度器，未开启时保持现有 `importDocumentImage()` 链路；`src/composables/useAppWindowSession.ts` 的应用级文件拖放逻辑保持不变（它只负责路径分派，图片分支委托给 `insertImage` 回调）。

验收矩阵：

| 场景 | 期望行为 |
| --- | --- |
| 图床关 + 已保存文档 | 现行 `.images/` 链路，输出相对路径（零回归） |
| 图床关 + 未保存文档 | 保留现行提示语原文「请先保存文档后再粘贴图片，未保存的文档无法将图片保存到本地。」（粘贴/拖入），不插入 |
| 图床开 + 未保存文档 | 直接上传，插入远程 URL，不再要求保存 |
| 图床开 + 上传失败 | 明确错误提示（网络/鉴权/状态码），不插入、不自动回退本地 |
| 文件树拖入图片 | 保持现状（引用已有文件，不受图床影响） |
| 图床开 + 窗口级拖入图片文件 | 与编辑器内拖入一致：上传远程 URL 并插入；图床关时保持现有 `.images/` 导入链路 |

测试：新增 `src/components/Editor/tiptap/__tests__/editor-image-upload.spec.ts` 覆盖上表（含多图逐张上传与部分失败汇总）；补充远程 URL + `#width=&height=` fragment 的 parse/serialize roundtrip 用例；现有 `editor-image-tree-drop.spec.ts` 语义不变。

### PR5：设置 UI 与图片管理界面

修改 `src/components/Settings/SettingsSidebarNav.vue`（`SettingsTabKey` 与 tabs 数组）、`SettingsModal.vue`（`tabMeta` + 面板 `v-show`）；新增 `src/components/Settings/ImagebedSettingsPanel.vue`（仿 `AiSettingsPanel.vue`：总开关、按厂商分组的预设快速添加、实例列表「设为默认/启用/删除」、表单自动填入预设字段、测试上传、压缩参数、对象键前缀 `keyPrefix` 设置）和图片管理视图（建议 `src/components/ImageManager/ImageManagerView.vue`，列表/筛选/搜索/复制/删除）。入口：优先在 `src/commands/registry.ts` + `src/composables/useCommandDispatcher.ts` 注册 `view.imageManager` 命令；若想减少首期改动，可先内嵌在设置面板的子区。

**凭据输入交互**：表单中 `secretAccessKey` / `sessionToken` / 敏感 header 值为密码输入框（`type="password"`），新增/编辑时填写；编辑已有 Provider 时凭据字段显示为 `******`，留空表示不修改（Rust 侧检测到空值则跳过加密更新，保留旧密文）；删除 Provider 时弹确认对话框，提示「将同时清除配置中存储的加密凭据」。`accessKeyId` 为普通文本字段，可回显。

验收：无 Provider 时显示引导；`capabilities` 不支持删除时不显示删除按钮；删除有确认；错误提示复用现有 toast / `image-paste-warning` 风格；多图上传中显示逐张进度（如「第 N/M 张」），失败张汇总为一条警告。

### PR6：文档与路线图

在 `README.zh-CN.md` / `docs/` 增补图床配置说明（含 HTTP 响应格式示例、各厂商 S3 兼容预设配置说明、AES 加密存储凭据的安全说明与 SSO/STS 的范围说明），把 `docs/ROADMAP.md` P9 的条目标记为完成。提交按 conventional commits：`feat(imagebed): ...` / `feat(editor): ...` / `docs: ...`。

### PR7：本地图片一键上传图床（手动批量迁移）

- **入口**：图片管理视图按钮「上传当前文件夹的本地图片」+ 命令面板命令；显式触发，不做静默迁移（与 §2 非目标「自动替换」区分）。仅图床开启时可用。
- **范围**：当前工作区根文件夹内的 Markdown 文档（`.md` / `.markdown`）；仅处理相对路径且本地文件存在的图片引用（主要是 `.images/`），已是远程 URL 的引用跳过。
- **流程**：dry-run 预览（文档数、图片数、总大小）→ 用户确认 → 逐文档读取 → 逐图上传（对象键按 §4.5，以文档主文件名计）→ 上传成功后做**文本级**替换 `src` 为远程 URL（保留 `#width=&height=` fragment，不重排文档其余内容）→ 原子写回。
- **安全边界**：当前打开且 dirty 的文档跳过并汇总提示（避免与编辑器内存内容冲突，改写磁盘会丢未保存编辑）；单图上传失败保留本地引用继续处理；文档写回失败保留原文；**重跑幂等**（已迁移的引用是远程 URL，自然跳过）；应用不删除本地图片文件，是否清理由用户决定。
- **实现**：前端编排即可，**无需新 Rust 命令**——复用 workspace 的 `read_text_file` / `write_text_file` 与 `imagebed_upload`；引用解析仅匹配 `![...](相对路径...)` 且文件存在的情况，不引入完整 Markdown 重解析。
- **验收**：预览数量与实际一致；替换后文档 roundtrip 不变（fragment 保留）；dirty 文档被跳过并有汇总；部分失败时失败张保留本地引用且汇总报告；重跑不产生重复上传；批量进度复用 PR5 的逐张进度形态。

### 里程碑与排期（相对工期，从 PR1 启动算起）

| PR | 预估工期 | 前置依赖 | 可交付验证点 |
| --- | --- | --- | --- |
| PR1 配置层 | 1–2 天 | 无 | 配置读写/校验单测通过，设置文件不污染 `settings.json` |
| PR2 Provider | 3–4 天 | PR1 | HTTP mock + S3 签名向量通过，至少一家真实服务 PUT 成功 |
| PR3 图片处理 | 2 天 | 无（可与 PR2 并行） | 压缩/校验/对象键单测通过 |
| PR4 编辑器链路 | 2–3 天 | PR1、PR3 | §5 验收矩阵全绿，零回归 |
| PR5 UI | 3–4 天 | PR2、PR4 | 手动走通「配置→上传→管理→删除」闭环 |
| PR6 文档 | 0.5 天 | PR1–PR5 | 文档与路线图更新 |
| PR7 批量迁移 | 2 天 | PR2、PR5 | 预览→确认→替换闭环，dirty 跳过，部分失败汇总，重跑幂等 |

合计约 13–17 人日（单人串行约 3–3.5 周）。关键路径：PR1 → PR2 → PR5 → PR7；PR3 可与 PR2 并行。排期为估算，不含各家厂商真实账号申请与联调等待时间。

## 6. 关键决策与取舍

- **S3 签名**：推荐引入 `aws-sigv4` + `aws-credential-types` 官方 crate，不手写 SigV4。手写方案在 canonical URI 编码、payload hash、header 排序上极易出错，且各 S3 兼容厂商路径风格不同；官方 crate 用固定向量测试即可验收。代价是首次引入增加编译时间。
- **密钥存储**：凭据（S3 的 `secretAccessKey`/`sessionToken`、HTTP headers 中的 token）统一用 AES-256-GCM 加密后存 `imagebed-config.json`（`enc:v1:` 前缀，机器绑定密钥），读取时 Rust 侧解密为内存态，不经过前端 IPC 明文传递；凭据不进入 `settings.json`。加密失败以明文兜底并在设置面板明示（`stored=plain`），功能不中断；解密失败视为该凭据未配置并返回明确错误。旧版钥匙串凭据读取时自动迁移为加密存储并清理钥匙串条目。写入后回读校验，避免「接口返回成功但未持久化」的静默丢失。
- **图片处理位置**：前端 canvas 做压缩（无 Rust image crate 依赖、链路与现有 base64 一致），Rust 只做兜底校验。默认 `maxSizeMb=10`，先压缩再过 IPC；GIF/SVG 不压缩。
- **失败不自动回退本地**：回退会造成同一篇文档中相对路径与远程 URL 混用，语义混乱且用户不知情；只在用户显式关闭图床后走 `.images/`。错误提示带原因，图片字节留在剪贴板可重试。
- **未保存文档**：图床开启时不检查 `currentFile.path`（解决 P9 痛点）；关闭时保留现有提示。远程 URL 不依赖文档位置，「另存为」后无需重写引用。远程图片的读取分三条路径：编辑器显示由 `extensions/image.ts` 通过 `fetchRemoteImageData()` 抓取并缓存（带失败降级）；长图 / PDF / Word 由 `useExportActions.ts` 的 `inlineHtmlImages()` 内联；复制到微信 / HTML 导出只把远程 URL 写进 HTML，**不内联**，图片能否显示取决于目标平台是否能访问该 URL（私有桶/CDN 鉴权会失败），需在设置 UI 中提示这一点。
- **并发与竞态**：上传开始时快照 Provider 配置，UI 禁用当前 Provider 的编辑直到在途任务结束；索引写入串行化；多窗口改配置沿用 ai-config 的 last-write-wins 策略，本期不做跨窗口同步。
- **钥匙串读/写失败**：钥匙串可能被锁定（macOS 重启后首次访问）或用户拒绝授权。写入失败时 `imagebed_save_credential` 回退把凭据存进配置文件（`stored=config` + 原因），设置面板明确提示降级，不静默；读取失败时按「钥匙串 → 配置文件」两级查找，两级都无才报「凭据不可用，请检查系统钥匙串访问权限」。`imagebed_test_upload` 同样走此路径，让用户在设置面板即可验证凭据可读。
- **批量迁移是显式动作**：「本地图片一键上传图床」必须 dry-run 预览 + 用户确认后才写文档，且只改写图片引用文本；不做任何静默/保存时自动迁移，与 §2 非目标「自动替换」严格区分。

## 7. 测试策略

- **Vitest**（`vitest.config.ts`：node 环境，仅 `src/**/__tests__/**/*.spec.ts`）：store 状态与增删默认值、service 参数映射、上传调度三分支、校验纯函数。canvas 相关逻辑把参数计算抽成纯函数，DOM 部分用 mock。
- **Rust**（模块内 `#[cfg(test)]`）：配置读写与校验（临时目录）、原子写与 .bak 行为、SigV4 固定向量、HTTP mock server（注意 `no_proxy()` 对 loopback 的处理）、索引并发追加、错误信息脱敏。
- **安全测试**：凭据加密存配置文件（配置文件中不含明文 AK/SK/token，`write_imagebed_config` 返回剥离版本，`imagebed_delete_provider` 移除加密字段）、解密失败返回明确错误不自动回退、错误消息脱敏（AK/SK、header token 不出现在任何返回文本）、SSRF 地址黑名单（含 MinIO 本地例外开关）、MIME 伪装（扩展名与实际字节不符时拒绝）、SVG 默认禁用。
- **人工端到端清单**：粘贴/拖入（保存与未保存、多图、超大图）、图床关闭时的 `.images/` 回归、HTTP 与 S3 各一次真实上传、删除一致性、含远程图片的编辑器显示与三类导出、设置项重载后持久化、配置中的 `keyPrefix` 与缩放/压缩参数确实生效。

## 8. 风险清单

| 风险 | 缓解 |
| --- | --- |
| HTTP 图床响应格式碎片化 | `urlJsonPath` 可配置 + 预设模板；错误响应原样截断展示 |
| S3 兼容厂商差异（path-style、自定义域名、region 为空） | §4.4 内置七个 S3 预设（细节已按官方文档核实）；全部显式配置；固定向量 + 有测试环境的厂商真实验证，无环境厂商标注「未实测」 |
| OSS 新用户（2025-03-20 后开通）内地地域无法用默认外网域名做数据 API | 预设备注与设置 UI 提示：须绑定自定义域名（CNAME）后再用；属厂商策略，应用侧无法绕过 |
| 企业 SSO / IAM 临时凭据过期导致上传失败 | 配置已支持 `sessionToken` 手填 STS 凭据；自动获取与刷新列为后续 PR，凭据过期时给出明确提示 |
| 凭据存储安全性 | 凭据统一 AES-256-GCM 加密后存配置文件（机器绑定密钥，同机同用户可解密、跨机不可解密），配置文件不含明文；代码层不打印凭据，错误信息脱敏 |
| 加密失败 / 解密失败 | 加密失败时 UI 提示降级（`stored=plain`）；解密失败（配置文件被拷到其他机器/用户）时该凭据视为未配置，返回明确错误，其余配置不中断 |
| base64 经 IPC 的大内存开销 | 前端先压缩、默认 10MB 上限、Rust 双端校验 |
| 上传中切换/删除 Provider | 上传时快照配置，UI 临时锁定 |
| 远程 URL 与本地 `.images/` 混用 | 由「图床总开关」单一决策，不做静默回退 |
| 导出链路对远程图片的依赖 | 长图/PDF/Word 复用 `fetchRemoteImageData` 内联；微信/HTML 不内联，私有桶图片可能不显示，UI 明确提示 |
| 图片宽高 fragment 与远程 URL 查询参数冲突 | `image.ts` 的 `#width=&height=` 追加到 URL 末尾，含 query 的 CDN 签名 URL 需回归解析与显示 |
| 批量迁移与打开中（dirty）文档冲突 | 跳过 dirty 文档并汇总提示；文档历史版本可回滚 |
| 批量迁移部分失败留下混合引用 | 单图失败保留本地引用不替换，汇总报告；重跑幂等（远程引用自动跳过） |
| 大文件夹扫描与批量上传耗时 | dry-run 先展示数量；逐文档逐图处理，进度条复用 PR5 形态，不阻塞 UI |

## 9. 权限与安全

- **本地凭据**：凭据（S3 的 `secretAccessKey`/`sessionToken`、HTTP headers 中的 token）统一用 AES-256-GCM 加密后存 `imagebed-config.json`，密文以 `enc:v1:` 前缀标识，机器绑定密钥由 SHA-256(home_dir + 固定盐) 派生——同机同用户可解密、跨机/跨用户不可解密。写入时 Rust 侧加密并返回剥离版本，前端不接触明文落盘；读取时 Rust 侧解密为内存态，不经过前端 IPC 传递明文。加密失败以明文兜底并提示（`stored=plain`，此时配置文件含明文，需用户知晓风险），解密失败视为该凭据未配置并给出明确错误，其余配置不中断。旧版存系统钥匙串的凭据读取时自动迁移为加密存储并删除钥匙串条目（`keyring` crate 仅用于这次迁移）。代码层不打印凭据：`imagebed_*` 命令的错误信息只含状态码与截断响应，且过滤配置中的 header 值；测试覆盖「错误信息脱敏」与「配置文件中不含明文凭据」。
- **权限边界**：新增命令均为自定义 Tauri command，无需扩展 `src-tauri/capabilities/*.json` 的插件权限（已核对现有 capabilities 仅登记 event/window/dialog/opener/window-state/clipboard）。不要给前端传递可签署任意请求的长期凭据代理能力；签名只在 Rust 侧完成。
- **远端权限**：S3 侧重用用户自己的 AK/SK，IAM 策略至少包含 `s3:PutObject` 和 `s3:DeleteObject`（若启用删除）；HTTP 图床用用户签发的 API Token。文档需给出两家代表厂商（AWS、阿里云）的最小权限示例。
- **SSRF 风险**：`uploadUrl`/`endpoint` 由用户自填，仅允许 http(s) 协议并拒绝指向本机/内网地址（排除 localhost、127.0.0.0/8、10/8、172.16/12、192.168/16、169.254/16），避免被诱导向内网发请求；MinIO 本地地址是例外，需用户显式开启「允许本地端点」开关。
- **传输安全**：默认强制 HTTPS，只有显式配置 `scheme: http` 或本地端点开关开启时才允许明文 HTTP；`publicUrlTemplate` 同样只允许 http(s)。
- **内容安全**：上传的字节不经服务端转码前先检查 magic number 与声明的 MIME 一致（防伪装扩展名）；SVG 存在脚本注入风险，默认不在 `allowedMimeTypes` 中启用，启用时上传后仅以 `<img>` 引用而非内联渲染。
- **审计与恢复**：`imagebed-index.json` 记录谁/何时上传（key、size、sha256、createdAtMs），删除远端与索引的操作提供确认对话框；索引无 .bak 备份（对比主设置），需在文档中提示用户勿手动编辑。密钥轮换/吊销完全由用户在厂商侧完成，应用只提供修改配置入口。

## 10. 性能与容量评估

- **单图**：默认上限 10MB，缩放上限 2560px，压缩后典型 200KB–2MB；base64 经 IPC 约为原始字节的 1.33 倍，13MB 字符串量级在 Tauri IPC 可接受，但需在低端机上实测粘贴大图的 UI 阻塞时间。
- **多图**：逐张串行上传（本期不做并发），10 张 2MB 图片约产生 20–60 秒等待（取决于网络）；UI 必须显示队列进度/失败数，避免用户误以为卡死。进度形态：上传中以 toast 或状态条显示「第 N/共 M 张」，全部结束后失败张汇总为一条警告（具体组件在 PR5 定）；后续可加 2–3 并发。
- **索引容量**：`imagebed-index.json` 每条记录约 300–500 字节，1 万条约 3–5MB；读写是整文件重写，超过 1 万条时需评估分页/按 provider 分文件，本期通过「只显示最近 1000 条 + 搜索过滤」约束 UI 开销，但索引文件仍全量读写。
- **远端流量**：对象存储按请求+流量计费，图床场景主要是 PUT 与 GET；需在文档提示公网流量费用；错误重试最多 3 次且带指数退避（1s/2s/4s），避免鉴权错误时风暴。
- **内存**：编辑器已有限制远端图片并发抓取（`extensions/image.ts` 的队列），缓存 TTL 机制复用；图床新插入的远程图片进入同一缓存路径，无需额外实现。

## 11. 验收总览

1. 全新安装默认图床关闭：所有图片相关行为与当前版本逐字一致。
2. 配置一个 HTTP 图床并设为默认，未保存新建文档粘贴截图 → 出现远程 Markdown 图片链接。
3. 从预设添加阿里云 OSS / 腾讯云 COS 等实例，拖入多张图片 → 全部上传成功，默认对象键形如 `md-writer/项目计划/架构图.png`；把 `keyPrefix` 改为自定义值（如 `blog`）后上传，键形如 `blog/项目计划/架构图.png`。图片管理界面可见记录。
4. 复制 URL / Markdown、删除远端与记录、按 Provider 筛选与搜索均可用。
5. 超过大小上限或非白名单格式有明确提示，不产生上传请求；开启压缩后大图尺寸/体积下降且宽高 fragment 正确。
6. 配置文件中无明文凭据（`write_imagebed_config` 返回剥离版本，凭据加密存配置文件，`imagebed_delete_provider` 移除加密字段）；解密失败时上传给出明确提示不自动回退；错误信息、日志中不出现 AK/SK 或 header token；向内网地址配置端点被拒绝（除非显式开启本地端点开关）。
7. `bun run test`、`bun run lint`、`bun run build`、`cargo test` 全部通过。
8. 「本地图片一键上传图床」：预览准确、替换保留 fragment、dirty 文档跳过并汇总、部分失败保留本地引用、重跑不重复上传。
