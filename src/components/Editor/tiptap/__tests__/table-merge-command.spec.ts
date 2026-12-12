// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Editor, Node } from '@tiptap/core';
import { CellSelection } from '@tiptap/pm/tables';
import { TextSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  CustomTable,
  CustomTableRow,
  CustomTableHeader,
  CustomTableCell,
} from '../extensions/table';
import { runBubbleMenuAction } from '../editor-commands';

const Doc = Node.create({
  name: 'doc',
  group: 'doc',
  content: 'block+',
});

const Text = Node.create({
  name: 'text',
  group: 'inline',
  parseHTML: [{ tag: 'span' }],
  renderHTML: () => ['span', 0],
});

const Paragraph = Node.create({
  name: 'paragraph',
  group: 'block',
  content: 'inline*',
  parseHTML: [{ tag: 'p' }],
  renderHTML: () => ['p', 0],
});

/** 最小编辑器：doc + 表格扩展，用于验证合并命令的选区行为。 */
function createTableEditor(html: string) {
  const div = document.createElement('div');
  document.body.appendChild(div);
  const editor = new Editor({
    element: div,
    extensions: [
      Doc,
      Text,
      Paragraph,
      CustomTable,
      CustomTableRow,
      CustomTableHeader,
      CustomTableCell,
    ],
    content: html,
  });
  return { editor, div };
}

/** 2×2 表格：<th>A</th><th>B</th> / <td>C</td><td>D</td> */
const TABLE_HTML =
  '<table><tbody><tr><th>A</th><th>B</th></tr><tr><td>C</td><td>D</td></tr></tbody></table>';

/** 收集表格每行单元格摘要：`type(rs,cs):"text"` */
function cellSummary(table: PMNode): string[] {
  const rows: string[] = [];
  table.forEach((row) => {
    const cs: string[] = [];
    row.forEach((c) => cs.push(`${c.type.name}(rs=${c.attrs.rowspan},cs=${c.attrs.colspan}):"${c.textContent}"`));
    rows.push(cs.join(' | '));
  });
  return rows;
}

describe('表格合并命令（真实编辑器）', () => {
  it('CellSelection 拖选两列后点「合并」应生效', () => {
    const { editor, div } = createTableEditor(TABLE_HTML);

    // CellSelection.create 接收单元格边界位置（pointsAtCell：parent 为 row 且有 nodeAfter）
    const cell0 = editor.state.doc.firstChild!.firstChild!.firstChild!;
    const cell0Pos = 2;
    const cell1Pos = cell0Pos + cell0.nodeSize;
    const cellSel = CellSelection.create(editor.state.doc, cell0Pos, cell1Pos);
    editor.view.dispatch(editor.state.tr.setSelection(cellSel));

    runBubbleMenuAction(editor, 'table.mergeCells');

    const newTable = editor.state.doc.firstChild!;
    const rows = cellSummary(newTable);
    // 起始格 colspan=2 合并 A+B；B 格被删除（行变短）
    expect(rows[0]).toBe('tableHeader(rs=1,cs=2):"A B"');
    expect(rows[1]).toBe('tableCell(rs=1,cs=1):"C" | tableCell(rs=1,cs=1):"D"');

    editor.destroy();
    div.remove();
  });

  it('CellSelection 拖选两行后点「合并」应生效（rowspan）', () => {
    const { editor, div } = createTableEditor(TABLE_HTML);

    const row0 = editor.state.doc.firstChild!.firstChild!;
    // 根 doc 子节点从 0 开始：table@0 > row0@1 > cellA@2；row0 结束后 row1 首格 = 1 + row0.nodeSize + 1
    const cellAPos = 2;
    const cellCPos = cellAPos - 1 + row0.nodeSize + 1;
    const cellSel = CellSelection.create(editor.state.doc, cellAPos, cellCPos);
    editor.view.dispatch(editor.state.tr.setSelection(cellSel));

    runBubbleMenuAction(editor, 'table.mergeCells');

    const newTable = editor.state.doc.firstChild!;
    const rows = cellSummary(newTable);
    // 起始格 rowspan=2 合并 A+C；C 格被删除，row1 只剩 D
    expect(rows[0]).toBe('tableHeader(rs=2,cs=1):"A C" | tableHeader(rs=1,cs=1):"B"');
    expect(rows[1]).toBe('tableCell(rs=1,cs=1):"D"');

    editor.destroy();
    div.remove();
  });

  it('TextSelection 跨两格选中文本后点「合并」应生效', () => {
    const { editor, div } = createTableEditor(TABLE_HTML);

    // TextSelection 跨格选中文本（单 range 覆盖 A 格到 B 格的文本）
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 4, 10)),
    );

    runBubbleMenuAction(editor, 'table.mergeCells');

    const newTable = editor.state.doc.firstChild!;
    const rows = cellSummary(newTable);
    expect(rows[0]).toBe('tableHeader(rs=1,cs=2):"A B"');

    editor.destroy();
    div.remove();
  });

  it('拆分 rowspan 合并格：覆盖格重新插回，行恢复矩形', () => {
    const { editor, div } = createTableEditor(TABLE_HTML);

    const row0 = editor.state.doc.firstChild!.firstChild!;
    const cellAPos = 2;
    const cellCPos = cellAPos - 1 + row0.nodeSize + 1;
    editor.view.dispatch(
      editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cellAPos, cellCPos)),
    );
    runBubbleMenuAction(editor, 'table.mergeCells');

    // 光标移回起始格内容末尾再拆分
    const startCell = editor.state.doc.firstChild!.firstChild!.firstChild!;
    const startPos = 2 + 1 + 1; // 进入起始格段落内容
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, startPos, startPos)),
    );
    runBubbleMenuAction(editor, 'table.splitCell');

    const newTable = editor.state.doc.firstChild!;
    const rows = cellSummary(newTable);
    expect(rows[0]).toBe('tableHeader(rs=1,cs=1):"A" | tableHeader(rs=1,cs=1):"B"');
    expect(rows[1]).toBe('tableCell(rs=1,cs=1):"C" | tableCell(rs=1,cs=1):"D"');

    editor.destroy();
    div.remove();
  });
});
