/**
 * 表格扩展配置
 *
 * 使用 TipTap 官方表格扩展，支持：
 * - 可编辑单元格
 * - Tab/Shift+Tab 单元格导航
 * - 表头行
 * - 列对齐（align 属性，对应 Markdown 分隔行的 :--- / :---: / ---:）
 */
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';

/**
 * 单元格列对齐属性。Markdown 的对齐是**列级**语义（由分隔行决定），但 ProseMirror
 * 没有列节点，因此把对齐存到该列每个单元格上；序列化时读表头行还原分隔行标记。
 * DOM 侧用 `data-align` 承载，避免与 `text-align` 内联样式互相干扰。
 */
const cellAlignAttribute = {
  default: null,
  parseHTML: (element: HTMLElement) => element.getAttribute('data-align'),
  renderHTML: (attributes: Record<string, unknown>) =>
    attributes.align ? { 'data-align': String(attributes.align) } : {},
};

/**
 * 单元格合并属性。Markdown 无合并语法，合并信息由 markdown 插件序列化成
 * 前置注释 `<!-- md-writer-merge: ... -->` 保真往返：
 * - `colspan` / `rowspan`：TipTap TableCell 自带（默认 1），起始格 > 1 表示
 *   合并起点；被覆盖格在合并时从文档删除（官方 mergeCells 语义），渲染由
 *   rowspan 自然跨行，不需要 covered 标记。
 */
const cellMergeAttributes = {
  colspan: { default: 1 },
  rowspan: { default: 1 },
};

export const CustomTable = Table.configure({
  // 列宽拖拽：Tiptap 将每列宽度写入单元格 colwidth 属性；
  // markdown 无列宽语法，宽度由 markdown 插件序列化成占位注释，保证往返保真。
  resizable: true,
  handleWidth: 5,
  cellMinWidth: 50,
  renderWrapper: true,
  HTMLAttributes: {
    class: 'mk-table',
  },
});

export const CustomTableRow = TableRow.configure({
  HTMLAttributes: {},
});

export const CustomTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      align: cellAlignAttribute,
      ...cellMergeAttributes,
    };
  },
});

export const CustomTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      align: cellAlignAttribute,
      ...cellMergeAttributes,
    };
  },
});
