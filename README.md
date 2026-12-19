<p align="center">
  <img src="./public/icon.png" width="160" alt="MD Writer Logo" />
</p>

<h1 align="center">MD Writer</h1>

<p align="center">
  <strong>A local-first Markdown editor built with Tauri 2, a Rust domain core, and TipTap.</strong>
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

## Overview

**MD Writer** is a cross-platform, AI-capable, local-first Markdown editor. It combines Tauri 2's native desktop boundaries, a Rust domain core, and a TipTap WYSIWYG editor to deliver a stable, fast, and extensible writing experience. All documents, images, and workspaces stay on your machine by default; when AI is enabled, only the necessary conversation context is sent to the model endpoint you configure.

> Current version: **2.6.0**

## Features

- **WYSIWYG editing**: powered by TipTap / ProseMirror, with editable rendered blocks for code, tables, math, Mermaid diagrams, callouts, and more — no constant switching between source and preview.
- **Local-first**: documents, images, and workspaces stay on your machine. Pasted or dropped images are saved into a `.images/` folder next to the document and referenced by relative path.
- **Image bed (optional)**: configure an image host in Settings and pasted or dropped images are uploaded directly, inserting a public URL — no need to save the document first. Nine built-in presets: seven S3-compatible (AWS S3, Aliyun OSS, Tencent COS, Huawei OBS, Qiniu Kodo, MinIO, generic S3) and two HTTP (PicGo-Server, custom HTTP endpoint). Credentials are encrypted with AES-256-GCM into the config file (key derived from the local user directory); the config contains no plaintext. Format validation, compression/resizing, duplicate-name handling, and an image manager are included. Only http(s) endpoints are allowed, local/private addresses are blocked by default, and redirects are not followed; local MinIO / PicGo-Server require explicitly enabling "allow local endpoints".
- **Pre-save snapshots (document history)**: every save first copies the previous on-disk content into a hidden `.md-writer-history/` folder next to the document, so a bad edit can be rolled back. "File → Version History…" lists snapshots newest-first with preview, save-as-copy, and overwrite-current-document restore; retention is configurable by count (default 30) and days (default 7). Snapshots keep raw bytes, so GB18030 or BOM-encoded files restore with their original encoding.
- **Source / editor dual mode**: switching modes preserves the cursor line, and the editor shows source line numbers for precise verification.
- **Tabs**: switch documents from the tab bar with drag-to-reorder, middle-click close, an unsaved marker, and Save All. Each tab keeps its own undo history, cursor, and scroll position, and reopened sessions are restored on restart (including unsaved content).
- **Cross-file full-text search**: literal / regex / whole-word matching across the workspace, with unsaved buffers taking priority over disk content; results are grouped by file with line/column jumping.
- **Customizable toolbar & application menus**: a configurable top toolbar (drag-to-reorder, show/hide, small/large icons, import/export layout) plus dedicated Format and Table application menus on every platform.
- **Table cell merge / split & column widths**: merge a rectangular selection into colspan/rowspan, stored in an HTML comment so standard GFM stays untouched in other editors; column widths are draggable and round-trip safe.
- **Desktop-native experience**: multi-window editing, persisted window state, native menus, and system printing.
- **Export**: WeChat-formatted, HTML, Word (.docx), long-image (PNG), and PDF export. Long image and PDF share one HTML→Canvas pipeline (PDF is sliced into A4 pages with bookmarks and TOC link annotations, image-based with non-selectable text), without relying on system printing; Word OOXML is assembled directly in the frontend.
- **AI assistant (off by default)**: the bottom-right AI Dock supports streaming Markdown replies, stopping generation, follow-up questions, and iterative sessions. AI output is presented as a suggestion and is inserted into the document only after confirmation.
- **AI writing commands**: run summarize, outline, translate selection, explain selection, and polish / expand / rewrite selection from the command palette or the selection toolbar. Only the necessary selection or current-document context is sent.
- **Session history and references**: sessions are grouped by folder and document, with per-turn references, selected-text snippets, and token usage. Long references are collapsed by length, thinking blocks can be expanded, and multiple references remain traceable.
- **Multi-model support**: built-in Ollama and OpenAI-compatible presets, provider add/remove, default provider and default model switching, and cache-first model lists refreshed in the background. If refresh fails, the last known list is kept.
- **AI assistance and data control**: token usage grouped by date/model with CSV export, and workspace audit for duplicate filenames and missing image references with per-item confirmation. Documents and API keys are stored locally (`~/.md-writer/`), and only the configured context is sent to your model endpoint.

## Architecture

MD Writer uses three clear layers:

- **Vue 3 + Pinia + TipTap**: UI, editor interactions, and command dispatch.
- **Tauri 2**: plugins, permission boundaries, and the command/event bridge.
- **Rust domain core**: document, workspace, window runtime, and watcher consistency.

Conventions:

- Frontend business logic does not call `invoke`, `listen`, or `emit` directly.
- Public Rust commands return structured DTOs and `AppError`.
- Common desktop capabilities should use official Tauri plugins first.

## Tech Stack

- Desktop framework: Tauri 2
- Native core: Rust
- Frontend: Vue 3 + TypeScript + Pinia + Vite
- Editor: TipTap / ProseMirror
- Markdown: markdown-it + custom parser / serializer
- Styling: Tailwind CSS
- Native plugins: store / window-state / dialog / opener / cli

## Getting Started

```bash
# The package manager has moved to bun; if bun is not installed locally, replace the bun commands below with npm
bun install
bun run dev          # frontend only
bun run dev:tauri    # frontend + desktop
bun run build
bun run build:tauri
bun run test
cargo check --manifest-path src-tauri/Cargo.toml
```

## Documentation

More design and development conventions live in the `docs/` directory:

- [Architecture](./docs/ARCHITECTURE.md): system layering, runtime topology, domain boundaries, and evolution constraints.
- [Engineering standards](./docs/ENGINEERING_STANDARDS.md): Tauri, Rust, Vue, events, docs, and review constraints.
- [Roadmap](./docs/ROADMAP.md): current stage, completed capabilities, and next steps.
- [AI integration](./docs/AI-INTEGRATION-v2.md): AI architecture, provider configuration, sessions, and context strategy.
- [License notes](./docs/LICENSE_NOTES.md): a brief note on the Apache 2.0 license.
- [Semantic editor model](./docs/SEMANTIC_EDITOR_MODEL.md): invariants and migration direction for the editor document model.

## License

MD Writer is open source under the [Apache License 2.0](LICENSE).
