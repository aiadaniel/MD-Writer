import { describe, expect, it } from 'vitest';
import { Schema, type Node as PMNode } from '@tiptap/pm/model';
import { parseMarkdown } from '../parser';
import { serializeMarkdown } from '../serializer';

// 含合并属性的最小 schema（与 compat-schema 一致，去掉 covered：覆盖格在
// 解析时即被删除，ProseMirror 文档保持官方 mergeCells 的「行变短」形态）
function createMergeSchema(): Schema {
  return new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'inline*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
      table: {
        group: 'block', content: 'tableRow+', tableRole: 'table',
        parseDOM: [{ tag: 'table' }], toDOM: () => ['table', ['tbody', 0]],
      },
      tableRow: {
        content: '(tableHeader | tableCell)+', tableRole: 'row',
        parseDOM: [{ tag: 'tr' }], toDOM: () => ['tr', 0],
      },
      tableHeader: {
        content: 'paragraph+', tableRole: 'header_cell', isolating: true,
        attrs: {
          align: { default: null },
          colwidth: { default: null },
          colspan: { default: 1 },
          rowspan: { default: 1 },
        },
        parseDOM: [{ tag: 'th' }], toDOM: () => ['th', 0],
      },
      tableCell: {
        content: 'paragraph+', tableRole: 'cell', isolating: true,
        attrs: {
          align: { default: null },
          colwidth: { default: null },
          colspan: { default: 1 },
          rowspan: { default: 1 },
        },
        parseDOM: [{ tag: 'td' }], toDOM: () => ['td', 0],
      },
      text: { group: 'inline' },
    },
    marks: {},
  });
}

const schema = createMergeSchema();

/** 取表格第 r 行的物理单元格数组 */
function rowCells(table: PMNode, r: number): PMNode[] {
  const cells: PMNode[] = [];
  table.child(r).forEach((cell) => cells.push(cell));
  return cells;
}

describe('表格单元格合并 round-trip', () => {
  it('解析合并注释：起始格 colspan/rowspan，覆盖格被删除（行变短）', () => {
    const md =
      '<!-- md-writer-merge: 0,0,2,1 -->\n' +
      '| A+B | C |\n| --- | --- |\n| D   | E |\n';
    const table = parseMarkdown(schema, md).firstChild!;
    const header = rowCells(table, 0);
    expect(header.length).toBe(1); // 覆盖格 (0,1) 已删除
    expect(header[0].attrs.colspan).toBe(2);
    expect(header[0].attrs.rowspan).toBe(1);
    expect(rowCells(table, 1).length).toBe(2); // 数据行不受影响
  });

  it('rowspan：覆盖格被删除，下方行变短', () => {
    const md =
      '<!-- md-writer-merge: 0,0,1,2 -->\n' +
      '| A |\n| --- |\n| B |\n| C |\n';
    const table = parseMarkdown(schema, md).firstChild!;
    expect(rowCells(table, 0)[0].attrs.rowspan).toBe(2);
    expect(rowCells(table, 1).length).toBe(0); // B 被合并删除
    expect(rowCells(table, 2)[0].textContent).toBe('C');
  });

  it('合并信息往返保真（colspan + rowspan）', () => {
    const md =
      '<!-- md-writer-merge: 0,0,2,1;1,0,1,2 -->\n' +
      '| A+B | C |\n| --- | --- |\n| D   | E |\n| F   | G |\n';
    const out = serializeMarkdown(parseMarkdown(schema, md));
    expect(out).toContain('<!-- md-writer-merge: 0,0,2,1;1,0,1,2 -->');
    const reparsed = parseMarkdown(schema, out).firstChild!;
    expect(rowCells(reparsed, 0)[0].attrs.colspan).toBe(2);
    expect(rowCells(reparsed, 1)[0].attrs.rowspan).toBe(2);
    expect(rowCells(reparsed, 1).length).toBe(2); // D(rs2) + E（E 不在合并区域，保留）
    expect(rowCells(reparsed, 1)[0].attrs.rowspan).toBe(2);
    expect(rowCells(reparsed, 1)[1].textContent).toBe('E');
    expect(rowCells(reparsed, 2)[0].textContent).toBe('G'); // F 被合并删除
  });

  it('普通表格不输出合并注释', () => {
    const md = '| A | B |\n| --- | --- |\n| 1 | 2 |\n';
    const out = serializeMarkdown(parseMarkdown(schema, md));
    expect(out).not.toContain('md-writer-merge');
  });

  it('序列化把 ragged 行展开回标准矩形表格', () => {
    const md =
      '<!-- md-writer-merge: 0,0,2,1 -->\n' +
      '| A+B | C |\n| --- | --- |\n| D   | E |\n';
    const out = serializeMarkdown(parseMarkdown(schema, md));
    const header = out.split('\n').find((l) => l.startsWith('|') && !l.includes('---'))!;
    expect(header.split('|').length).toBe(4); // 前导空 + 3 列 + 尾随空
    // 展开后再次解析：覆盖格重新被删除，结构与首次解析一致
    expect(rowCells(parseMarkdown(schema, out).firstChild!, 0).length).toBe(1);
  });

  it('与列宽注释共存', () => {
    const md =
      '<!-- md-writer-cols: 120,80 -->\n' +
      '<!-- md-writer-merge: 0,0,2,1 -->\n' +
      '| A+B | C |\n| --- | --- |\n| D   | E |\n';
    const doc = parseMarkdown(schema, md);
    const table = doc.firstChild!;
    expect(rowCells(table, 0)[0].attrs.colwidth).toEqual([120, 80]);
    expect(rowCells(table, 0)[0].attrs.colspan).toBe(2);
    const out = serializeMarkdown(doc);
    expect(out).toContain('md-writer-cols: 120,80');
    expect(out).toContain('md-writer-merge: 0,0,2,1');
  });

  it('二次往返稳定', () => {
    const md =
      '<!-- md-writer-merge: 0,0,2,1;1,0,1,2 -->\n' +
      '| A+B | C |\n| --- | --- |\n| D   | E |\n| F   | G |\n';
    const once = serializeMarkdown(parseMarkdown(schema, md));
    const twice = serializeMarkdown(parseMarkdown(schema, once));
    expect(twice).toBe(once);
  });
});
