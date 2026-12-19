export type ExportRenderTarget = 'html' | 'wechat';
export type ExportFrontmatterValue = string | string[];

export interface ExportMetaTag {
  name: string;
  content: string;
}

export interface ExportMetadata {
  frontmatterRaw: string | null;
  frontmatter: Record<string, ExportFrontmatterValue>;
  title: string;
  meta: ExportMetaTag[];
}

export interface ExportDocument {
  kind: 'document';
  metadata: ExportMetadata;
  blocks: ExportBlock[];
}

export type ExportBlock =
  | ExportParagraph
  | ExportHeading
  | ExportBlockquote
  | ExportList
  | ExportCodeBlock
  | ExportTable
  | ExportMathBlock
  | ExportMermaidBlock
  | ExportCallout
  | ExportFootnoteBlock
  | ExportAbbreviationBlock
  | ExportTocBlock
  | ExportHorizontalRule;

export interface ExportParagraph {
  kind: 'paragraph';
  inlines: ExportInline[];
}

export interface ExportHeading {
  kind: 'heading';
  level: number;
  inlines: ExportInline[];
  /** 稳定的锚点 id（同一文档内重复标题自动追加序号）。 */
  id: string;
}

export interface ExportTocItem {
  id: string;
  level: number;
  text: string;
}

export interface ExportTocBlock {
  kind: 'tocBlock';
  items: ExportTocItem[];
}

export interface ExportBlockquote {
  kind: 'blockquote';
  blocks: ExportBlock[];
}

export interface ExportList {
  kind: 'bulletList' | 'orderedList' | 'taskList';
  start?: number;
  items: ExportListItem[];
}

export interface ExportListItem {
  kind: 'listItem';
  checked?: boolean;
  blocks: ExportBlock[];
}

export interface ExportCodeBlock {
  kind: 'codeBlock';
  language: string | null;
  code: string;
}

export interface ExportTable {
  kind: 'table';
  rows: ExportTableRow[];
}

export interface ExportTableRow {
  kind: 'tableRow';
  cells: ExportTableCell[];
}

export interface ExportTableCell {
  kind: 'tableHeader' | 'tableCell';
  blocks: ExportBlock[];
  /** 合并起始格跨列数（1 = 无合并） */
  colspan?: number;
  /** 合并起始格跨行数（1 = 无合并） */
  rowspan?: number;
  /** 被合并区域覆盖的单元格（导出时跳过 DOM） */
  covered?: boolean;
}

export interface ExportMathBlock {
  kind: 'mathBlock';
  latex: string;
}

export interface ExportMermaidBlock {
  kind: 'mermaidBlock';
  source: string;
}

export interface ExportCallout {
  kind: 'callout';
  calloutType: string;
  title: string;
  blocks: ExportBlock[];
}

export interface ExportFootnoteBlock {
  kind: 'footnoteBlock';
  label: string;
  blocks: ExportBlock[];
}

export interface ExportAbbreviationBlock {
  kind: 'abbreviationBlock';
  label: string;
  blocks: ExportBlock[];
}

export interface ExportHorizontalRule {
  kind: 'horizontalRule';
}

export type ExportInline =
  | ExportText
  | ExportHardBreak
  | ExportImage
  | ExportMathInline
  | ExportWikilink
  | ExportFootnoteRef
  | ExportEmoji;

export interface ExportText {
  kind: 'text';
  text: string;
  marks: ExportMark[];
}

export interface ExportHardBreak {
  kind: 'hardBreak';
  marks: ExportMark[];
}

export interface ExportImage {
  kind: 'image';
  src: string;
  alt: string;
  title: string | null;
  marks: ExportMark[];
}

export interface ExportMathInline {
  kind: 'mathInline';
  latex: string;
  marks: ExportMark[];
}

export interface ExportWikilink {
  kind: 'wikilink';
  target: string;
  alias: string;
  marks: ExportMark[];
  /** 当前文档标题引用解析到的标题 id；有值时导出为可点击锚点。 */
  headingId?: string;
}

export interface ExportFootnoteRef {
  kind: 'footnoteRef';
  label: string;
  marks: ExportMark[];
}

export interface ExportEmoji {
  kind: 'emoji';
  shortcode: string;
  glyph: string;
  marks: ExportMark[];
}

export type ExportMark =
  | { kind: 'bold' }
  | { kind: 'italic' }
  | { kind: 'strike' }
  | { kind: 'code' }
  | { kind: 'highlight' }
  | { kind: 'link'; href: string; title: string | null }
  | { kind: 'superscript' }
  | { kind: 'subscript' }
  | { kind: 'abbr'; title: string };

export interface ExportThemeTokens {
  accent: string;
  accentStrong: string;
  accentSoft: string;
  text: string;
  textMuted: string;
  border: string;
  surface: string;
  surfaceMuted: string;
  codeBackground: string;
  codeForeground: string;
  preBackground: string;
  preForeground: string;
}

export interface ExportRenderOptions {
  themeId?: string;
  fileName?: string | null;
  /** 自定义 HTML 模板（完整文档），支持 {{title}} / {{content}} / {{themeVars}} / {{date}} */
  template?: string | null;
}

export interface WechatRenderResult {
  html: string;
  text: string;
}
