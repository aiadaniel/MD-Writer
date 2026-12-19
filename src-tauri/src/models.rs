#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentOpenResult {
    pub path: String,
    pub content: String,
    pub last_modified_ms: u64,
    /// 文件实际解码所用的编码名称(如 "utf-8" / "gb18030")。
    /// 当文件并非 UTF-8 时, 前端据此在保存时把内容转回原编码写回, 避免静默改变文件编码。
    pub encoding: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSaveResult {
    pub path: String,
    pub last_modified_ms: u64,
    /// 回写时实际使用的编码名称, 便于前端核对。
    pub encoding: String,
    /// 保存前快照失败时的告警文本：保存本身仍然成功，前端只用状态栏提示。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshot_warning: Option<String>,
}

// ---------------------------------------------------------------------------
// 文档历史（保存前快照）
// ---------------------------------------------------------------------------

/// 前端传入的历史设置；缺省时用内置默认（开启 / 30 份 / 7 天）。
///
/// 由前端传参而不是 Rust 自己去读 `settings.json`：保存是高频路径，
/// 每次多一次配置文件读取不划算，而前端本来就有最新的设置对象。
#[derive(Debug, Clone, Copy, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct HistoryOptions {
    pub enabled: bool,
    pub max_count: u32,
    pub max_days: u32,
}

impl Default for HistoryOptions {
    fn default() -> Self {
        Self {
            enabled: true,
            max_count: 30,
            max_days: 7,
        }
    }
}

/// 历史条目：只有元信息，不含正文，也不含校验结果（校验在预览 / 恢复时才做）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentHistoryEntryDto {
    /// 快照文件名，同时作为后续 read / restore / delete 的 `id`。
    pub id: String,
    pub created_at_ms: u64,
    pub size: u64,
    /// 校验文件里的摘要（hex）。只读文件内容，不重算。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    /// 校验文件缺失或格式非法：UI 提示「缺少校验信息」。
    pub digest_missing: bool,
}

/// 预览结果：已通过校验的历史文本。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentHistoryReadDto {
    pub content: String,
    pub encoding: String,
    pub sha256: String,
}

/// 恢复结果。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentRestoreResult {
    pub path: String,
    pub last_modified_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshot_warning: Option<String>,
}

/// 删除到回收站的返回值：历史清理失败只告警，不算删除失败。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTrashResult {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history_warning: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentImageImportResult {
    pub relative_path: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentImageResolveResult {
    pub absolute_path: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImageAssetAuthorizationResult {
    pub path: String,
}

#[derive(
    Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq, PartialOrd, Ord, Hash,
)]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceChangeKind {
    Create,
    Modify,
    Remove,
    Other,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceChangedPayload {
    pub root_path: String,
    pub kind: WorkspaceChangeKind,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceEntryKind {
    Directory,
    Markdown,
    Text,
    Image,
    Code,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceEntryCreateKind {
    File,
    Folder,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntryDto {
    pub name: String,
    pub path: String,
    pub kind: WorkspaceEntryKind,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntryHandle {
    pub path: String,
    pub kind: WorkspaceEntryCreateKind,
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PathResult {
    pub path: String,
    /// 重命名 / 移动成功后历史同步失败时的告警（文件操作本身已成功）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history_warning: Option<String>,
}

// ---------------------------------------------------------------------------
// 反向链接 / 关系图：工作区 wikilink 扫描
// ---------------------------------------------------------------------------

/// 一次链接扫描的入参。字段与全文搜索保持一致：未保存标签内容覆盖磁盘内容。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkScanOptions {
    /// 前端请求 id，用于丢弃过期响应。
    pub request_id: String,
    pub root_path: String,
    /// 扫描文件数上限，默认 20000。
    #[serde(default)]
    pub max_files: Option<u32>,
    /// 单文件字节上限，默认 2 MiB。
    #[serde(default)]
    pub max_file_bytes: Option<u64>,
    #[serde(default)]
    pub buffer_overrides: Vec<SearchBufferOverride>,
}

/// 单条 wikilink 出现记录。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkOccurrence {
    /// 源文件绝对路径（统一正斜杠）。
    pub source_path: String,
    /// 1-based 行号。
    pub line: u32,
    /// 1-based 字符列。
    pub column: u32,
    /// 原始 target（含 `#anchor` 部分）。
    pub raw_target: String,
    /// 显示别名，可为空。
    pub alias: String,
    /// 命中所在行的文本（截断到 512 字符）。
    pub line_text: String,
    /// 来自未保存缓冲区。
    pub from_buffer: bool,
}

/// 一次链接扫描的响应。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkScanResponse {
    pub request_id: String,
    pub occurrences: Vec<LinkOccurrence>,
    pub scanned_files: u32,
    pub truncated: bool,
    pub skipped_large: u32,
    pub elapsed_ms: u64,
}

// ---------------------------------------------------------------------------
// 跨文件全文搜索
// ---------------------------------------------------------------------------

/// 单个文件的未保存缓冲区覆盖项：命中时优先用该内容取代磁盘内容。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchBufferOverride {
    pub path: String,
    pub content: String,
}

/// 一次搜索的入参。缺省值在 Rust 侧统一兜底，前端不必全传。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    /// 前端生成的请求 id：用于 `cancel_search` 精确取消，避免多窗口互相打断。
    pub request_id: String,
    pub root_path: String,
    pub query: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub use_regex: bool,
    #[serde(default)]
    pub whole_word: bool,
    /// 命中条数上限，默认 500。
    #[serde(default)]
    pub max_results: Option<u32>,
    /// 扫描文件数上限，默认 20000。
    #[serde(default)]
    pub max_files: Option<u32>,
    /// 单文件字节上限，默认 2 MiB。
    #[serde(default)]
    pub max_file_bytes: Option<u64>,
    /// 有未保存改动的标签内容，按路径覆盖磁盘内容。
    #[serde(default)]
    pub buffer_overrides: Vec<SearchBufferOverride>,
}

/// 单条命中。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    /// 1-based 行号。
    pub line: u32,
    /// 1-based 字符列（不是字节列，中文按 1 个字符计），用于跳转定位。
    pub column: u32,
    /// `line_text` 内的 0-based 字符偏移，用于渲染高亮。
    pub match_start: u32,
    /// 命中字符数。
    pub match_len: u32,
    /// 命中所在行文本；超长行以命中为中心截断。
    pub line_text: String,
    /// 该行是否被截断（前后加省略号）。
    pub truncated: bool,
}

/// 单个文件的命中集合。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchFileResult {
    pub path: String,
    /// 相对根目录的路径，用于分组标题。
    pub relative_path: String,
    pub file_name: String,
    /// 该文件命中总数（可能大于 `matches.len()`，因每条上限被截断）。
    pub match_count: u32,
    /// 结果是否来自未保存缓冲区。
    pub from_buffer: bool,
    pub matches: Vec<SearchMatch>,
}

/// 一次搜索的完整响应。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub files: Vec<SearchFileResult>,
    pub total_matches: u32,
    pub total_files: u32,
    pub scanned_files: u32,
    /// 是否触到命中/文件数上限而提前结束。
    pub truncated: bool,
    /// 是否被 `cancel_search` 中断。
    pub cancelled: bool,
    pub elapsed_ms: u64,
    pub skipped_binary: u32,
    pub skipped_large: u32,
    /// 因体积超限被丢弃的未保存缓冲区数量。
    pub overrides_dropped: u32,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AppOpenSource {
    Startup,
    Cli,
    OsOpen,
    SingleInstance,
    NewWindow,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppOpenPathsPayload {
    pub paths: Vec<String>,
    pub source: AppOpenSource,
}

// ---------------------------------------------------------------------------
// AI 领域 DTO（P0 步骤 2 起逐步充实）
// ---------------------------------------------------------------------------

/// 单次 AI 调用的 token 用量。
/// `estimated` 表示本地估算（如 Ollama 未返回 usage 时），界面显示 `~`。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct AiUsage {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prompt_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completion_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub estimated: Option<bool>,
}

/// AI 调用请求（P0 为骨架定义；providerId/modelId 在步骤 4 起接入真实 Provider）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiChatRequest {
    pub request_id: String,
    pub provider_id: String,
    pub model_id: String,
    pub feature: String,
    /// 发送给模型的完整消息列表（最小上下文：首轮选区/代码块/当前文件，迭代轮上一轮结果+新指令）。
    pub messages: Vec<AiChatMessage>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiChatMessage {
    pub role: String,
    pub content: String,
}

/// 流式事件 payload：经 Tauri IPC `Channel` 逐条推送给前端。
/// 流式事件 payload：经 Tauri IPC `Channel` 逐条推送给前端。
/// 不进入领域事件系统（工程标准 §5）。
/// 变体 tag 显式 rename 为小写（delta/usage/step/done/error），字段名
/// camelCase —— 与前端 `AiStreamEvent` 类型逐字段对应。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(tag = "type")]
pub enum AiStreamEvent {
    /// 增量内容。
    #[serde(rename_all = "camelCase", rename = "delta")]
    Delta { request_id: String, content_delta: String },
    /// 增量思考内容（带 thinking/reasoning 的模型，如 DeepSeek R1、Ollama 思考模型）。
    #[serde(rename_all = "camelCase", rename = "reasoning")]
    Reasoning { request_id: String, reasoning_delta: String },
    /// 用量上报（一次调用可多次发送，前端以最后一次为准）。
    #[serde(rename_all = "camelCase", rename = "usage")]
    Usage { request_id: String, usage: AiUsage },
    /// 智能体过程步骤（P2 时间线复用）。
    #[serde(rename_all = "camelCase", rename = "step")]
    Step { request_id: String, step_id: String, title: String },
    /// 流结束。
    #[serde(rename_all = "camelCase", rename = "done")]
    Done { request_id: String },
    /// 流内错误（区别于命令级 AppError：流已建立后的失败）。
    #[serde(rename_all = "camelCase", rename = "error")]
    Error { request_id: String, error: AiErrorPayload },
}

/// 流内错误 payload。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiErrorPayload {
    pub code: String,
    pub message: String,
}

/// `ai_chat` 命令的最终返回（流结束后）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiChatResult {
    pub request_id: String,
    pub status: AiChatStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usage: Option<AiUsage>,
}

#[derive(Debug, Clone, Copy, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AiChatStatus {
    Completed,
    Cancelled,
    Error,
}

/// 配置自检结果（`ai_check_config`）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigCheckResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// 模型列表项（`ai_list_models` 返回：模型 ID + 显示名）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiModelInfo {
    pub id: String,
    pub display_name: String,
}

/// Provider 协议类型。
#[derive(Debug, Clone, Copy, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AiProviderProtocol {
    Ollama,
    OpenAiCompatible,
}

/// 内置 Provider 预设（单一来源，前端设置面板与校验共用）。
/// baseUrl/name 均为默认值、可修改；`custom` 的 baseUrl 必填。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderPreset {
    pub preset_id: String,
    pub display_name: String,
    pub protocol: AiProviderProtocol,
    /// 空字符串表示无默认地址（custom，必须手填）。
    pub default_base_url: String,
    /// 远程 Provider 需要 API Key；Ollama 不需要。
    pub requires_api_key: bool,
}

/// Provider 高级参数（均可缺省，缺省时后端用内置默认）。
/// 含 f64 字段，因此只实现 PartialEq 不实现 Eq。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AiAdvancedParams {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top_p: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frequency_penalty: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub presence_penalty: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headers: Option<Vec<AiHeaderEntry>>,
}

/// HTTP 附加头（有序键值对，保证 JSON 序列化稳定）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiHeaderEntry {
    pub name: String,
    pub value: String,
}

/// 单个 Provider 配置（`ai-config.json` 的 providers 数组项）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderConfig {
    pub id: String,
    pub preset_id: String,
    /// 缺省 = 预设显示名，可改。
    pub name: String,
    /// 缺省 = 预设默认地址，可改；custom 必填。
    pub base_url: String,
    /// API Key（按用户决策直接保存到配置文件；历史字段名 apiKeyRef 保留兼容）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_key_ref: Option<String>,
    pub enabled: bool,
    /// 配置期拉取列表后选定的缺省模型。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_model_id: Option<String>,
    #[serde(default)]
    pub advanced: AiAdvancedParams,
}

/// AI 全局参数（`ai-config.json` 的 global 段）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct AiGlobalConfig {
    /// AI 功能总开关。关闭时悬浮菜单 / AI 助手等所有 AI 入口禁用。
    /// 首次运行（无配置文件）默认关闭：未配置 Provider 前不需要这些入口。
    /// 但旧配置文件缺 `enabled` 字段时按「未关闭」处理（见下面的字段级 default），
    /// 避免升级后把已在使用的 AI 功能凭空关掉。
    #[serde(default = "default_enabled_for_legacy")]
    pub enabled: bool,
    /// 用户显式选定的默认 Provider id（「设为默认」）。
    /// 缺省或指向的 Provider 已删除/未就绪时，前端回退到第一个可用 Provider。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_provider_id: Option<String>,
    pub auto_trigger: bool,
    pub history_rounds: u32,
    pub session_retention_days: u32,
    pub per_request_token_budget: u32,
    pub daily_warning_token_budget: u64,
    pub monthly_warning_token_budget: u64,
}

/// 旧配置缺 `enabled` 字段时的兜底值：视为「未关闭」。
fn default_enabled_for_legacy() -> bool {
    true
}

impl Default for AiGlobalConfig {
    fn default() -> Self {
        Self {
            // 首次运行关闭：没有配置文件时 AI 入口默认禁用。
            enabled: false,
            default_provider_id: None,
            auto_trigger: false,
            history_rounds: 10,
            session_retention_days: 30,
            per_request_token_budget: 8192,
            daily_warning_token_budget: 200_000,
            monthly_warning_token_budget: 2_000_000,
        }
    }
}

/// `~/.md-writer/ai-config.json` 顶层结构。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AiConfigFile {
    /// 配置结构版本（AI 域独立于主设置 configVersion）。
    pub config_version: u32,
    pub global: AiGlobalConfig,
    pub providers: Vec<AiProviderConfig>,
}

impl Default for AiConfigFile {
    fn default() -> Self {
        Self {
            config_version: 1,
            global: AiGlobalConfig::default(),
            providers: Vec::new(),
        }
    }
}

/// 会话内一条消息。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiMessageDto {
    pub id: String,
    pub role: String,
    pub content: String,
    /// 模型的思考过程（思考型模型返回；普通模型为空）。旧会话文件缺字段时兼容。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<String>,
    /// 本轮引用的编辑区选区/文档内容（可能有多轮引用，逐条消息保存）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quoted_content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usage: Option<AiUsage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accepted: Option<bool>,
}

/// 持久化会话（`~/.md-writer/sessions/<id>.json`）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiSessionDto {
    pub id: String,
    pub feature: String,
    pub title: String,
    /// 创建会话时当前编辑文件所在文件夹（用于按文件夹过滤会话历史）。
    /// None 表示旧会话或没有打开文件时创建的会话。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_path: Option<String>,
    /// 创建会话时正在编辑的文档完整路径（历史列表展示用）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub document_path: Option<String>,
    pub provider_id: String,
    pub model_id: String,
    /// 初始上下文（功能触发时的选区/文档内容快照，迭代轮不覆盖）。
    pub source_context: Vec<AiChatMessage>,
    pub messages: Vec<AiMessageDto>,
    /// active / accepted / discarded。
    pub status: String,
    /// 会话累计 token。
    pub total_usage: AiUsage,
    /// 被裁剪轮次的压缩摘要（前端步骤 15 写入；None 保持兼容）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_summary: Option<String>,
    /// Unix 毫秒。
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
}

/// 会话摘要（列表展示用，不含消息体）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiSessionSummary {
    pub id: String,
    pub feature: String,
    pub title: String,
    /// 会话关联的文件夹（供前端按当前编辑文件所在文件夹过滤）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_path: Option<String>,
    /// 会话引用的选区/文档内容预览（供历史列表折叠展示）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection_preview: Option<String>,
    /// 会话引用的选区/文档完整内容（供历史列表展开展示）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quoted_content: Option<String>,
    /// 会话所在文档完整路径（历史列表展示用）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub document_path: Option<String>,
    pub status: String,
    pub updated_at_ms: u64,
}

/// 单次 AI 调用统计记录（`ai-usage.json` 数组项）。
/// 失败/取消也记录；本地估算标 `estimated: true`。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiUsageRecord {
    /// Unix 毫秒。
    pub timestamp_ms: u64,
    /// 本地日期（YYYY-MM-DD，报表按日聚合用）。
    pub date: String,
    pub feature: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    pub provider_id: String,
    pub model_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prompt_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completion_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_tokens: Option<u64>,
    pub estimated: bool,
    pub latency_ms: u64,
    pub success: bool,
}

/// `~/.md-writer/ai-usage.json` 顶层结构（长期保存）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AiUsageFile {
    pub records: Vec<AiUsageRecord>,
}

// ---------------------------------------------------------------------------
// 图床（Image Bed）域 DTO
// ---------------------------------------------------------------------------

/// 图床 Provider 类型。
///
/// HTTP 图床（自定义上传接口 / PicGo-Server 等）在 `d2467c9` 中移除后，
/// 现作为「PicGo 风格自定义上传接口」恢复：multipart POST + 可配置响应
/// 提取。旧配置读取时由迁移逻辑保留（补默认字段、凭据转加密格式）。
#[derive(Debug, Clone, Copy, serde::Serialize, serde::Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ImageBedProviderKind {
    #[default]
    S3,
    Http,
}

/// 图床全局配置（`imagebed-config.json` 的 global 段）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageBedGlobalConfig {
    /// 图床总开关。关闭时所有图片走 `.images/` 本地链路。
    #[serde(default = "default_imagebed_enabled")]
    pub enabled: bool,
    /// 用户显式选定的默认 Provider id。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_provider_id: Option<String>,
    /// 对象键前缀，默认 `md-writer`。
    #[serde(default = "default_key_prefix")]
    pub key_prefix: String,
    /// 单文件大小上限（MB），默认 10。
    #[serde(default = "default_max_size_mb")]
    pub max_size_mb: u32,
    /// 最大边长（px），0 = 不缩放，默认 2560。
    #[serde(default = "default_max_dimension")]
    pub max_dimension: u32,
    /// 是否压缩，默认 false。
    pub compress_enabled: bool,
    /// 压缩质量 0.0–1.0，默认 0.85。
    #[serde(default = "default_quality")]
    pub quality: f64,
    /// 允许的 MIME 类型列表。
    #[serde(default = "default_allowed_mime_types")]
    pub allowed_mime_types: Vec<String>,
    /// 压缩时是否转 WebP（仅 PNG/JPEG），默认 false。
    #[serde(default)]
    pub convert_to_webp: bool,
    /// 是否允许本机/内网图床端点（如本地 MinIO）。默认 false；
    /// 关闭时 Rust 侧拒绝向 localhost / 127/8 / 10/8 / 172.16/12 /
    /// 192.168/16 / 169.254/16 及 IPv6 本地段发请求。
    #[serde(default)]
    pub allow_local_endpoint: bool,
}

fn default_imagebed_enabled() -> bool {
    false
}

fn default_key_prefix() -> String {
    "md-writer".to_string()
}

fn default_max_size_mb() -> u32 {
    10
}

fn default_max_dimension() -> u32 {
    2560
}

fn default_quality() -> f64 {
    0.85
}

fn default_allowed_mime_types() -> Vec<String> {
    vec![
        "image/png".to_string(),
        "image/jpeg".to_string(),
        "image/webp".to_string(),
        "image/gif".to_string(),
        "image/svg+xml".to_string(),
    ]
}

impl Default for ImageBedGlobalConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            default_provider_id: None,
            key_prefix: "md-writer".to_string(),
            max_size_mb: 10,
            max_dimension: 2560,
            compress_enabled: false,
            quality: 0.85,
            allowed_mime_types: vec![
                "image/png".to_string(),
                "image/jpeg".to_string(),
                "image/webp".to_string(),
                "image/gif".to_string(),
                "image/svg+xml".to_string(),
            ],
            convert_to_webp: false,
            allow_local_endpoint: false,
        }
    }
}

/// S3 图床 Provider 配置。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageBedS3Provider {
    pub preset_id: String,
    pub scheme: String,
    pub endpoint: String,
    pub bucket: String,
    pub region: String,
    /// 非密钥，直接存配置文件。
    pub access_key_id: String,
    /// AES-256-GCM 加密后存配置文件（`enc:v1:` 前缀），读取时解密。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secret_access_key: Option<String>,
    /// STS 临时凭据，同样加密存储。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_token: Option<String>,
    pub path_style: bool,
    pub signing_service: String,
    pub payload_hash_mode: String,
    pub public_url_template: String,
    /// 公网下载域名（不含协议，如七牛空间绑定的 CDN/源站域名），模板中可用 `{domain}`。
    pub public_domain: String,
    pub acl: Option<String>,
}

/// HTTP 图床 Provider 配置（自定义上传接口 / PicGo-Server）。
///
/// 凭据形态是请求头（如 `Authorization: Bearer xxx`）：全部 header 值
/// 一律按敏感字段加密存储（`enc:v1:` 前缀），读取时解密为明文。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageBedHttpProvider {
    /// 上传接口地址（绝对 URL，http/https）。
    pub upload_url: String,
    /// HTTP 方法，默认 POST。
    pub method: String,
    /// multipart 表单中文件字段的字段名，默认 `file`；PicGo-Server 2.4.0+ 用 `files`。
    pub file_field: String,
    /// 请求体格式：`multipart`（表单文件）或 `raw`（直接以字节为请求体）。
    pub body_format: String,
    /// 响应中 URL 的提取路径（JSON Pointer 风格，支持数组索引，如 `result/0`、`data.url`）；
    /// 留空表示直接取响应正文第一个 http(s) URL。
    pub url_json_path: String,
    /// 附加请求头（值加密存储）。PicGo-Server 可在此填 `Authorization`（如需鉴权）。
    pub headers: Vec<ImageBedHttpHeader>,
    /// 附加表单字段（非文件），与文件字段一起提交。
    pub extra_fields: Vec<ImageBedHttpExtraField>,
}

/// HTTP 图床的单个请求头。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageBedHttpHeader {
    pub name: String,
    /// 加密存储的敏感值。
    pub value: String,
}

/// HTTP 图床的附加表单字段。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageBedHttpExtraField {
    pub name: String,
    pub value: String,
}

/// HTTP 图床预设（PicGo-Server / 通用自定义）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImageBedHttpPreset {
    pub preset_id: String,
    pub display_name: String,
    pub upload_url: String,
    pub file_field: String,
    pub url_json_path: String,
    /// 预设备注（设置 UI 展示用）。
    pub note: String,
}

/// 单个图床 Provider 配置。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageBedProviderConfig {
    pub id: String,
    pub preset_id: String,
    pub name: String,
    pub kind: ImageBedProviderKind,
    pub enabled: bool,
    pub s3: ImageBedS3Provider,
    /// HTTP 图床配置（kind=http 时生效；kind=s3 时为默认空值）。
    pub http: ImageBedHttpProvider,
}

/// `~/.md-writer/imagebed-config.json` 顶层结构。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageBedConfigFile {
    pub config_version: u32,
    pub global: ImageBedGlobalConfig,
    pub providers: Vec<ImageBedProviderConfig>,
}

impl Default for ImageBedConfigFile {
    fn default() -> Self {
        Self {
            // 2：恢复 HTTP 图床 ProviderKind（字段级迁移，旧配置读取时补默认值）。
            config_version: 2,
            global: ImageBedGlobalConfig::default(),
            providers: Vec::new(),
        }
    }
}

/// 内置 S3 兼容厂商预设。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImageBedPreset {
    pub preset_id: String,
    pub display_name: String,
    pub scheme: String,
    pub endpoint: String,
    pub region: String,
    pub path_style: bool,
    pub signing_service: String,
    pub payload_hash_mode: String,
    pub public_url_template: String,
    /// 预设备注（设置 UI 展示用）。
    pub note: String,
    /// HTTP 图床预设（仅 HTTP 类预设携带；S3 预设为 None，序列化时跳过）。
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub http: Option<ImageBedHttpPreset>,
}

/// 上传请求。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UploadImageRequest {
    pub provider_id: String,
    pub object_key: String,
    pub file_name: String,
    pub mime_type: String,
    pub base64: String,
}

/// 上传结果。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UploadResult {
    pub url: String,
    pub key: String,
    pub provider_id: String,
    pub size: u64,
    pub mime_type: String,
    pub sha256: String,
}

/// 上传记录（`imagebed-index.json` 数组项）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct UploadRecord {
    pub id: String,
    pub provider_id: String,
    pub url: String,
    pub key: String,
    pub file_name: String,
    pub size: u64,
    pub mime_type: String,
    pub sha256: String,
    pub markdown: String,
    pub created_at_ms: u64,
}

/// `~/.md-writer/imagebed-index.json` 顶层结构。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageBedIndexFile {
    pub records: Vec<UploadRecord>,
}

/// 测试上传结果。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImageBedTestResult {
    pub ok: bool,
    pub url: String,
}

/// 删除 Provider 结果。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImageBedDeleteProviderResult {
    pub deleted: bool,
}

/// 单个凭据写入结果。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImageBedCredentialSaveResult {
    /// 凭据键名，如 `secretAccessKey` / `authorization`。
    pub key: String,
    /// 实际落点：`encrypted`（加密存配置文件）或 `saved`（查询得知已存在）。
    pub stored: String,
    /// 钥匙串写入失败时的原因（`stored == "config"` 时非空）。
    pub error: Option<String>,
}

/// 删除图片结果。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImageBedDeleteResult {
    pub remote_deleted: bool,
}
