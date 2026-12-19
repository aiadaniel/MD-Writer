<p align="center">
  <img src="./public/icon.png" width="160" alt="MD Writer Logo" />
</p>

<h1 align="center">MD Writer</h1>

<p align="center">
  <strong>本地优先的 Markdown 编辑器 · 基于 Tauri 2、Rust 领域内核与 TipTap</strong>
</p>

<p align="center">
  <a href="./README.md">English</a>
  ·
  <a href="./README.zh-CN.md">简体中文</a>
  ·
  <a href="./README.ja-JP.md">日本語</a>
  ·
  <a href="./README.ko-KR.md">한국어</a>
</p>

<p align="center">
  <a href="https://github.com/skillful2002/MD-Writer/releases">
    <img src="https://img.shields.io/github/v/release/skillful2002/MD-Writer?style=flat-square&color=blue" alt="Version" />
  </a>
  <a href="https://gitee.com/liuzhengguo/MD-Writer">
    <img src="https://img.shields.io/badge/Gitee-liuzhengguo-red?style=flat-square&logo=gitee" alt="Gitee" />
  </a>
  <a href="https://github.com/skillful2002/MD-Writer/blob/main/LICENSE">
    <img src="https://img.shields.io/badge/License-Apache--2.0-green?style=flat-square" alt="Apache-2.0" />
  </a>
</p>

## 项目简介

**MD Writer**是一款跨平台、支持 AI 功能、本地优先的 Markdown 编辑器。它用 Tauri 2 的桌面原生边界、Rust 领域内核与 TipTap 所见即所得编辑器，提供稳定、快速、可扩展的写作体验。内置按需启用的 AI 助手，覆盖 AI 对话、总结 / 大纲 / 翻译 / 改写、会话历史与引用追溯、多 Provider / 模型接入、Token 统计与工作区整理，让写作、阅读与知识整理在同一界面内完成。所有文档、图片与工作区数据默认保存在你自己的机器上。

> 当前版本：**2.6.0**

## 核心特性

- **所见即所得编辑**：基于 TipTap / ProseMirror，代码块、表格、数学公式、Mermaid 图表、Callout 等都在渲染态直接编辑，无需在源码与预览之间反复切换。
- **本地优先**：文档、图片与工作区全部留在本地；粘贴或拖拽的图片自动保存到文档同级的 `.images/` 目录，使用相对路径引用。
- **图床上传（可选）**：在设置中配置图床后，粘贴或拖入的图片直接上传到远程并插入公网 URL，不再要求先保存文档。内置 9 个预设——7 个 S3 兼容存储（AWS S3 / 阿里云 OSS / 腾讯云 COS / 华为 OBS / 七牛云 Kodo / MinIO / 通用 S3）与 2 个 HTTP 图床（PicGo-Server / 自定义接口）。凭据经 AES-256-GCM 加密后存配置文件（密钥由本机用户目录派生，同机同用户可解密），配置文件中不含明文凭据。支持格式校验、压缩缩放、同名去重与图片管理。安全上仅允许 http(s) 端点、默认拒绝本机/内网地址且不跟随重定向；本地 MinIO / PicGo-Server 等需在设置中显式开启「允许本地端点」。
- **保存前快照（文档历史）**：每次保存前把磁盘上的旧内容存一份到文档同级的 `.md-writer-history/` 隐藏目录，误改可以回退。「文件 → 历史版本…」可按时间倒序查看、预览、另存为副本或覆盖当前文档；保留份数（默认 30）与天数（默认 7）可调。快照保留原始字节，GB18030 / 带 BOM 的文件恢复后编码不变。
- **源码 / 编辑双模式**：两种模式切换时保持光标所在行，编辑器带源码行号，方便精确核对 Markdown 原文。
- **当前文档标题引用**：用 `/标题引用`、工具栏按钮或「格式 → 标题引用」弹出当前文档的分层目录，选择后插入 `[[#章节›标题|标题]]` 引用；点击跳转、Ctrl/⌘+点击修改，标题改名后引用自动同步，导出时保留可点击锚点。
- **反向链接与关系图**：右栏可切换大纲与反向链接，查看谁引用了当前笔记、当前笔记引用了谁，以及哪些 `[[链接]]` 尚未创建；支持一键创建缺失笔记并跳转到引用所在行。关系图视图按引用关系展示工作区笔记，支持筛选、缩放、拖拽与双击打开。
- **多标签页**：标签栏切换文档，支持拖拽排序、中键关闭、未保存标记与「全部保存」；每个标签保留独立的撤销栈、光标与滚动位置，重启后恢复上次打开的文件（含未保存内容）。
- **多窗口桌面体验**：支持新窗口打开文档、窗口状态持久化、原生菜单与系统打印。
- **导出能力**：支持微信排版、HTML、Word（.docx）、长图（PNG）与 PDF 导出。长图与 PDF 由同一条 HTML→Canvas 链生成（PDF 按 A4 切片自拼、带书签与目录链接，图像型、文字不可选），不依赖系统打印；Word 直接在前端拼装 OOXML。
- **AI 助手（默认关闭，按需启用）**：右下角 AI Dock 支持流式 Markdown 回复、停止生成、多轮追问与可迭代会话；AI 输出先作为建议展示，确认后再插入文档。
- **AI 写作与理解命令**：命令面板与选区悬浮菜单可发起总结全文、生成大纲、翻译选区、解释选区、润色 / 扩写 / 改写选区；调用时只携带必要的选区或当前文档上下文。
- **AI 会话与引用追溯**：会话历史按文件夹和所属文档整理，逐轮展示引用内容、选区摘要与 Token 使用；长引用按长度折叠，思考过程可展开查看，多次引用也能完整追溯。
- **多模型接入**：内置 Ollama 与 OpenAI-compatible 预设，支持 Provider 增删、设为默认、切换默认 Provider / 模型；模型列表缓存优先、后台同步，刷新失败时沿用旧列表。
- **AI 辅助与数据管理**：Token 统计按日期 / 模型分组并可导出 CSV；工作区整理可扫描重复文件名与缺失图片引用，逐项确认处理。文档与 API Key 保存在本地，仅向你配置的模型接口发送必要上下文。

## 技术架构

MD Writer 采用清晰的三层边界：

- **Vue 3 + Pinia + TipTap**：UI、编辑器交互与命令分发。
- **Tauri 2**：插件、权限边界与命令 / 事件桥接。
- **Rust 领域内核**：文档、工作区、窗口运行时与文件监听一致性。

约定约束：

- 前端业务层不直接调用 `invoke` / `listen` / `emit`。
- Rust 对外命令统一返回结构化 DTO 与 `AppError`。
- 通用桌面能力优先使用官方 Tauri 插件。

## 技术栈

- 桌面框架：Tauri 2
- 原生内核：Rust
- 前端：Vue 3 + TypeScript + Pinia + Vite
- 编辑器：TipTap / ProseMirror
- Markdown：markdown-it + 自定义 parser / serializer
- 样式：Tailwind CSS
- 原生插件：store / window-state / dialog / opener / cli

## 快速开始

```bash
# 包管理器已迁移到 bun；若本地未安装 bun，可将下方 bun 命令替换为 npm
bun install
bun run dev          # 仅启动前端
bun run dev:tauri    # 前端 + 桌面端
bun run build
bun run build:tauri
bun run test
cargo check --manifest-path src-tauri/Cargo.toml
```

## 文档

更完整的设计与开发约定见 `docs/` 目录：

- [架构说明](./docs/ARCHITECTURE.md)：系统分层、运行时拓扑、领域边界和演进约束。
- [工程标准](./docs/ENGINEERING_STANDARDS.md)：Tauri、Rust、Vue、事件、文档和 Review 约束。
- [路线图](./docs/ROADMAP.md)：当前阶段、已完成能力和后续计划。
- [AI 集成说明](./docs/AI-INTEGRATION-v2.md)：AI 架构、Provider 配置、会话与上下文策略。
- [许可证说明](./docs/LICENSE_NOTES.md)：Apache 2.0 许可的简要说明。
- [语义编辑模型](./docs/SEMANTIC_EDITOR_MODEL.md)：编辑器文档模型重构的不变量和迁移方向。

## 许可证

MD Writer 基于 [Apache License 2.0](LICENSE) 开源。
