<p align="center">
  <img src="./public/icon.png" width="160" alt="MD Writer Logo" />
</p>

<h1 align="center">MD Writer</h1>

<p align="center">
  <strong>Tauri 2、Rust ドメインコア、TipTap で構築されたローカルファーストの Markdown エディター</strong>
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

## 主な機能

- WYSIWYG 編集：TipTap / ProseMirror をベースに、コードブロック、テーブル、数式、Mermaid、Callout などをレンダリング状態のまま編集できます。
- ローカルファースト：文書、画像、ワークスペースは既定ではすべてローカルで管理されます。AI を有効にした場合も、必要な会話コンテキストのみが設定したモデル API に送信されます。ドロップした画像は現在の文書と同じ階層の `.images/` に保存されます。
- イメージベッド（任意）：設定で送信先を構成すると、貼り付け／ドロップした画像が直接アップロードされ、公開 URL が挿入されます。文書の保存は不要です。9 つのプリセット（S3 互換 7 種：AWS S3 / Alibaba Cloud OSS / Tencent COS / Huawei OBS / Qiniu Kodo / MinIO / 汎用 S3、HTTP 2 種：PicGo-Server / カスタム HTTP）を内蔵します。認証情報は AES-256-GCM で設定ファイルに暗号化保存され、平文は保存されません。http(s) のみ許可し、ローカル／プライベートアドレスは既定で拒否、リダイレクトも追跡しません。ローカルの MinIO / PicGo-Server を使う場合は「ローカルエンドポイントを許可」を明示的に有効にしてください。
- 保存前スナップショット（文書履歴）：保存のたびに、書き込み前のディスク上の内容を文書と同じ階層の隠しフォルダー `.md-writer-history/` に複製します。「ファイル → バージョン履歴…」から新しい順に一覧・プレビュー・コピーとして保存・現在の文書へ上書き復元ができ、保持件数（既定 30）と保持日数（既定 7）を設定できます。生バイトを保持するため、GB18030 や BOM 付きのファイルも元のエンコーディングのまま復元できます。
- マルチタブ：タブバーで文書を切り替え、ドラッグ並べ替え、ミドルクリックで閉じる、未保存マーカー、すべて保存に対応。各タブは個別のundo履歴・カーソル・スクロール位置を保持し、再起動後も未保存内容を含むセッションを復元します。
- ワークスペース横断全文検索：リテラル／正規表現／単語単位の一致に対応し、未保存バッファをディスク内容より優先。結果はファイル別にグループ化され、行・列へジャンプできます。
- カスタマイズ可能なツールバー：ドラッグ並べ替え、表示／非表示、アイコンサイズ切替、レイアウトのインポート／エクスポートに対応。書式・テーブル用のアプリケーションメニューも各プラットフォームで利用できます。
- デスクトップらしい操作感：複数ウィンドウでの編集、ウィンドウ状態の永続化、ネイティブメニュー、システム印刷に対応しています。
- エクスポート：WeChat 用整形、HTML、Word（.docx）、長画像（PNG）、PDF に対応。長画像と PDF は同一の HTML→Canvas パイプラインで生成し（PDF は A4 に分割してしおりと目次リンクを付与、画像型で文字選択不可）、システム印刷には依存しません。Word の OOXML はフロントエンドで直接組み立てます。
- AI アシスタント（既定では無効）：右下の AI Dock でストリーミング Markdown 返信、生成停止、追跡質問と反復セッションに対応しています。AI の出力は提案として表示され、確認後に文書へ挿入されます。
- AI コマンド：コマンドパレットと選択範囲ツールバーから、全文要約、アウトライン生成、選択範囲の翻訳・解説・推敲・拡張・書き換えを実行できます。送信されるのは必要な選択範囲または現在の文書コンテキストだけです。
- セッションと参照の追跡：セッション履歴をフォルダーと文書別に整理し、ターンごとの参照、選択範囲、Token 使用量を表示します。長い参照は折りたたまれ、思考ブロックは展開して確認できます。
- モデルとデータ管理：Ollama / OpenAI-compatible プリセット、Provider の追加・削除・既定設定、Provider / モデルの切り替えに対応しています。モデル一覧はキャッシュ優先でバックグラウンド同期し、失敗時は旧一覧を保持します。Token 統計と CSV 出力、重複ファイル名や未解決画像参照の検出も利用できます。文書と API キーはローカルに保存され、設定したモデル API にのみ必要なコンテキストが送信されます。

## アーキテクチャ

MD Writer は明確な 3 層構造を採用しています。

- Vue 3 + Pinia + TipTap：UI、エディター体験、コマンドディスパッチを担当します。
- Tauri 2：プラグイン、権限境界、コマンド / イベントブリッジを担当します。
- Rust ドメインコア：文書、ワークスペース、ウィンドウランタイム、watcher の一貫性を担当します。

プロジェクト上の制約：

- フロントエンドのビジネスロジックから `invoke` / `listen` / `emit` を直接呼び出しません。
- 公開 Rust コマンドは構造化 DTO と `AppError` を返します。
- 汎用的なデスクトップ機能は、まず公式 Tauri プラグインの利用を優先します。

詳しいドキュメント：

- [ドキュメント索引](./docs/README.md)
- [アーキテクチャ](./docs/ARCHITECTURE.md)
- [エンジニアリング標準](./docs/ENGINEERING_STANDARDS.md)
- [ロードマップ](./docs/ROADMAP.md)
- [AI 連携](./docs/AI-INTEGRATION-v2.md)：AI アーキテクチャ、Provider 設定、セッションとコンテキストの方針。

## 技術スタック

- デスクトップフレームワーク：Tauri 2
- ネイティブコア：Rust
- フロントエンド：Vue 3 + TypeScript + Pinia + Vite
- エディター：TipTap / ProseMirror
- Markdown：markdown-it + カスタム parser / serializer
- スタイル：Tailwind CSS
- ネイティブプラグイン：store / window-state / dialog / opener / cli

## 開発

```bash
bun install
bun run dev
bun run dev:tauri
bun run build
bun run build:tauri
bun run lint
bun run format
bunx vue-tsc --noEmit
bun run test
cargo check --manifest-path src-tauri/Cargo.toml
```

## 現在のアーキテクチャ上の要点

- 文書保存時の競合検出は Rust の `save_document` に集約されています。
- ワークスペース watcher イベントは `workspace-changed` に正規化されています。
- 起動時オープン、システムからのオープン、複数ウィンドウの保留オープン要求は、共通の `app-open-paths` payload モデルを使います。
- `App.vue` は合成レイヤーに徹し、文書、ワークスペース、ウィンドウのライフサイクルは専用の session composable に分離されています。

## コントリビュート

- Issue と Pull Request は GitHub で歓迎します。
- アーキテクチャや責務境界を変更する前に、`docs/ARCHITECTURE.md` と `docs/ENGINEERING_STANDARDS.md` を読んでください。
- 新しい機能を追加する場合は、既存のプラグインやドメインモジュールで扱えない理由を先に明確にしてください。

## License

MD Writer は [Apache License 2.0](LICENSE) のもとで公開されています。
