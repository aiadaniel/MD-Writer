import type { Editor as TiptapEditor } from '@tiptap/vue-3';
import type { Node as PMNode } from '@tiptap/pm/model';
import { collapseAllHeadings, expandAllHeadings } from './extensions/heading-fold';

export interface BubbleMenuActionData {
  href?: string;
}

/** 悬浮菜单「AI 解析」下拉中的一条 AI 命令。
 *  均为选区类功能：选中文字后才可用；命令 id 来自 `src/commands/registry.ts`。 */
export interface BubbleMenuAiCommand {
  id: string;
  title: string;
  icon: string;
  description: string;
}

/** 悬浮菜单 AI 下拉的命令清单（主入口「AI 解析」+ 同级选区命令）。
 *  放在此处而不是组件模板里，便于测试与后续增删命令。 */
export const BUBBLE_MENU_AI_COMMANDS: BubbleMenuAiCommand[] = [
  {
    id: 'ai.understand',
    title: 'AI 解析',
    icon: '🔍',
    description: '说明选段在讲什么、关键概念与整体逻辑结构',
  },
  {
    id: 'ai.rewrite',
    title: '润色改写',
    icon: '✍️',
    description: '润色、扩写、改语气，保持原意与 Markdown 格式',
  },
  {
    id: 'ai.translate',
    title: '翻译选区',
    icon: '🌐',
    description: '中英互译，保持 Markdown 结构与术语一致',
  },
];

/**
 * 把当前选区转换为一个围栏代码块。
 *
 * 跨多个段落选择时，各段落按换行合并进同一个代码块，而不是拆成多个代码块，
 * 因此这里直接构造 codeBlock 节点替换整块区间，而不走 toggleCodeBlock()。
 * 选区位于列表、引用等嵌套结构内时，退回内置的 toggleCodeBlock()。
 */
function convertSelectionToCodeBlock(editor: TiptapEditor): boolean {
  const { state } = editor;
  const { from, to, empty } = state.selection;
  const codeBlockType = state.schema.nodes.codeBlock;

  if (!codeBlockType) return false;
  if (empty) return editor.chain().focus().toggleCodeBlock().run();

  const $from = state.doc.resolve(from);
  const $to = state.doc.resolve(to);

  // 只处理顶层块内的选区；嵌套结构交给内置命令
  if ($from.depth !== 1 || $to.depth !== 1) {
    return editor.chain().focus().toggleCodeBlock().run();
  }

  // 选区扩展到首尾所在整块，块间文本以换行分隔后写进单个代码块
  const blockStart = $from.before(1);
  const blockEnd = $to.after(1);
  const text = state.doc.textBetween(blockStart, blockEnd, '\n', ' ');
  const codeBlock = codeBlockType.create(
    null,
    text ? state.schema.text(text) : null,
  );

  editor.view.dispatch(state.tr.replaceWith(blockStart, blockEnd, codeBlock).scrollIntoView());
  return true;
}

type ColumnAlign = 'left' | 'center' | 'right' | null;

/** 光标是否位于表格单元格内（table > row > header/cell）。 */
function isInTableCell(editor: TiptapEditor): boolean {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name;
    if (name === 'tableHeader' || name === 'tableCell') return true;
  }
  return false;
}

/**
 * 设置光标所在**整列**的对齐。
 *
 * Markdown 的对齐是列级语义（由分隔行 `:---` / `:---:` / `---:` 决定），而 TipTap
 * 的 setCellAttribute 只作用于当前单元格。这里遍历表格每一行，把同一列索引的
 * 单元格 align 一起更新，保证编辑器视觉与序列化出的分隔行一致。
 */
function setColumnAlign(editor: TiptapEditor, align: ColumnAlign): boolean {
  const { state } = editor;
  const { $from } = state.selection;

  let tableDepth = -1;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'table') {
      tableDepth = d;
      break;
    }
  }
  if (tableDepth < 0 || $from.depth < tableDepth + 2) return false;

  const tableStart = $from.before(tableDepth);
  const tableNode = $from.node(tableDepth);
  const rowStart = $from.before(tableDepth + 1);
  const rowNode = $from.node(tableDepth + 1);
  const cellPos = $from.before(tableDepth + 2);

  // 当前单元格在所在行内的列索引
  let colIndex = -1;
  let cellIdx = 0;
  let cellOffset = 0;
  rowNode.forEach((cell) => {
    if (colIndex < 0 && rowStart + 1 + cellOffset === cellPos) colIndex = cellIdx;
    cellIdx += 1;
    cellOffset += cell.nodeSize;
  });
  if (colIndex < 0) return false;

  const tr = state.tr;
  let rowOffset = 0;
  tableNode.forEach((row) => {
    let idx = 0;
    let offset = 0;
    row.forEach((cell) => {
      if (idx === colIndex) {
        const pos = tableStart + 1 + rowOffset + 1 + offset;
        tr.setNodeMarkup(pos, undefined, { ...cell.attrs, align });
      }
      idx += 1;
      offset += cell.nodeSize;
    });
    rowOffset += row.nodeSize;
  });

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 选区覆盖的单元格矩形（相对表格的行列范围 + 单元格在 doc 中的位置）。 */
interface CellRect {
  tableStart: number;
  tableDepth: number;
  rowStart: number;
  colStart: number;
  rowEnd: number;
  colEnd: number;
}

/** 计算选区覆盖的单元格矩形；不在表格内或未选中多格时返回 null。 */
function selectedCellRect(editor: TiptapEditor): CellRect | null {
  const { state } = editor;
  const { empty } = state.selection;
  if (empty) return null;

  // CellSelection（鼠标拖选单元格）的 from/to 只覆盖首格内容，每格一个 range；
  // TextSelection 是单 range 覆盖整段。两种选区统一按 ranges 求并集。
  const ranges = state.selection.ranges;

  // SelectionRange 直接携带 ResolvedPos（$from/$to），无需再 resolve
  const $from = ranges[0].$from;
  let tableDepth = -1;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'table') {
      tableDepth = d;
      break;
    }
  }
  if (tableDepth < 0) return null;

  const tableStart = $from.before(tableDepth);
  const tableNode = $from.node(tableDepth);

  let rowStart = Infinity;
  let rowEnd = -Infinity;
  let colStart = Infinity;
  let colEnd = -Infinity;

  // 遍历表格所有行/单元格，收集与任意选区 range 相交的格子行列范围
  let rowIndex = 0;
  let rowOffset = 0;
  tableNode.forEach((rowNode) => {
    let colOffset = 0;
    let colIdx = 0;
    rowNode.forEach((cellNode) => {
      const cellStart = tableStart + 1 + rowOffset + 1 + colOffset;
      const cellEnd = cellStart + cellNode.nodeSize;
      for (const range of ranges) {
        if (cellStart < range.$to.pos && cellEnd > range.$from.pos) {
          rowStart = Math.min(rowStart, rowIndex);
          rowEnd = Math.max(rowEnd, rowIndex);
          colStart = Math.min(colStart, colIdx);
          colEnd = Math.max(colEnd, colIdx);
          break;
        }
      }
      colOffset += cellNode.nodeSize;
      colIdx += 1;
    });
    rowOffset += rowNode.nodeSize;
    rowIndex += 1;
  });

  if (rowStart > rowEnd || colStart > colEnd) return null;
  return { tableStart, tableDepth, rowStart, colStart, rowEnd, colEnd };
}

/**
 * 合并选区覆盖的矩形单元格。
 *
 * 与 prosemirror-tables 官方 mergeCells 一致：被覆盖格**直接从文档中删除**，
 * 起始格 (rowStart, colStart) 设 colspan/rowspan。ProseMirror 表格渲染依赖
 * rowspan 自然跨行，矩形网格由 TableMap 维护；保留 covered 节点会被
 * tableEditing 的 fixTables 判定为畸形表格并改写文档。
 *
 * 实现：先在原 doc 上构建整张新表格节点，再用一次 replaceWith 整体替换，
 * 避免边改边算位置导致偏移。
 */
function mergeSelectedCells(editor: TiptapEditor): boolean {
  const rect = selectedCellRect(editor);
  if (!rect) return false;

  const { state } = editor;
  const { tableStart, rowStart, colStart, rowEnd, colEnd } = rect;
  const colspan = colEnd - colStart + 1;
  const rowspan = rowEnd - rowStart + 1;

  // tableStart 是表格之前的位置，+1 后 resolve 才落在表格节点本身
  const tableNode = state.doc.resolve(tableStart + 1).node();
  if (!tableNode || tableNode.type.name !== 'table') return false;

  // 1) 收集区域内各格文本（按行序），用于拼接进起始格
  const cellTexts: string[] = [];
  let r = 0;
  tableNode.forEach((rowNode) => {
    let c = 0;
    rowNode.forEach((cellNode) => {
      if (r >= rowStart && r <= rowEnd && c >= colStart && c <= colEnd) {
        cellTexts.push(cellNode.textContent);
      }
      c += 1;
    });
    r += 1;
  });
  const mergedText = cellTexts.filter((t) => t.trim().length > 0).join(' ');

  // 2) 构建新表格：起始格带 colspan/rowspan + 合并文本；区域内其它格删除；
  //    区域外原样保留
  const newRows: PMNode[] = [];
  r = 0;
  tableNode.forEach((rowNode) => {
    const newCells: PMNode[] = [];
    let c = 0;
    rowNode.forEach((cellNode) => {
      const inRect = r >= rowStart && r <= rowEnd && c >= colStart && c <= colEnd;
      if (inRect && r === rowStart && c === colStart) {
        newCells.push(
          cellNode.type.create(
            { ...cellNode.attrs, colspan, rowspan },
            mergedText
              ? [state.schema.nodes.paragraph.create(null, [state.schema.text(mergedText)])]
              : [state.schema.nodes.paragraph.create()],
          ),
        );
      } else if (!inRect) {
        // 区域内非起始格：删除（不写入 newCells）
        newCells.push(cellNode);
      }
      c += 1;
    });
    newRows.push(rowNode.type.create(rowNode.attrs, newCells));
    r += 1;
  });

  const newTable = tableNode.type.create(tableNode.attrs, newRows);
  const tr = state.tr.replaceWith(
    tableStart,
    tableStart + tableNode.nodeSize,
    newTable,
  );

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/**
 * 拆分光标所在的合并单元格。
 *
 * 起始格 colspan/rowspan 归 1；因合并时被删除的覆盖格需要**重新插回**文档
 * （否则行变短、TableMap 错位）：colspan 补 (cs-1) 个同排空格，rowspan 在
 * 下方各行的同列位置补空格。拆分后各覆盖格为空。
 */
function splitMergedCell(editor: TiptapEditor): boolean {
  const { state } = editor;
  const { $from } = state.selection;

  let tableDepth = -1;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'table') {
      tableDepth = d;
      break;
    }
  }
  if (tableDepth < 0 || $from.depth < tableDepth + 2) return false;

  const tableStart = $from.before(tableDepth);
  const tableNode = $from.node(tableDepth);
  const cellDepth = tableDepth + 2;
  const cellNode = $from.node(cellDepth);
  if (!cellNode || (cellNode.type.name !== 'tableCell' && cellNode.type.name !== 'tableHeader')) {
    return false;
  }

  const colspan = cellNode.attrs.colspan ?? 1;
  const rowspan = cellNode.attrs.rowspan ?? 1;
  if (colspan <= 1 && rowspan <= 1) return false; // 未合并

  // 定位起始格的（行, 逻辑列）。逻辑列按各格 colspan 累加（合并后行变短，
  // 物理索引不再等于逻辑列）。
  let startRow = -1;
  let startCol = -1;
  for (let ri = 0; ri < tableNode.childCount && startRow < 0; ri += 1) {
    const rowNode = tableNode.child(ri);
    let col = 0;
    for (let ci = 0; ci < rowNode.childCount; ci += 1) {
      const cell = rowNode.child(ci);
      if (cell === cellNode) {
        startRow = ri;
        startCol = col;
        break;
      }
      col += cell.attrs.colspan ?? 1;
    }
  }
  if (startRow < 0) return false;

  // 覆盖格类型：GFM 表头行（第 0 行）用 th，其余用 td
  const makeCell = (text: string, row: number) => {
    const type =
      row === 0 ? state.schema.nodes.tableHeader : state.schema.nodes.tableCell;
    return type.create(null, [
      text ? state.schema.nodes.paragraph.create(null, [state.schema.text(text)]) : state.schema.nodes.paragraph.create(),
    ]);
  };
  // 合并时各格文本以空格拼接，拆分时按同分隔符还原（单空格文本可无损往返）
  const parts = cellNode.textContent.split(' ');
  let partIdx = 1;

  // 重建整张表：区域内起始列插入覆盖格，起始格属性归 1、文本取回第一段
  const newRows: PMNode[] = [];
  for (let r = 0; r < tableNode.childCount; r += 1) {
    const rowNode = tableNode.child(r);
    const newCells: PMNode[] = [];
    let col = 0;
    let inserted = false;
    const inRegion = r >= startRow && r < startRow + rowspan;
    for (let c = 0; c < rowNode.childCount; c += 1) {
      const cell = rowNode.child(c);
      if (inRegion && col === startCol && !inserted) {
        inserted = true;
        if (cell === cellNode) {
          // 起始格：属性归 1，文本取回第一段
          newCells.push(
            cell.type.create(
              { ...cell.attrs, colspan: 1, rowspan: 1 },
              parts[0]
                ? [state.schema.nodes.paragraph.create(null, [state.schema.text(parts[0])])]
                : [state.schema.nodes.paragraph.create()],
            ),
          );
          for (let k = 1; k < colspan; k += 1) newCells.push(makeCell(parts[partIdx++] ?? '', r));
          col += colspan;
        } else {
          for (let k = 0; k < colspan; k += 1) newCells.push(makeCell(parts[partIdx++] ?? '', r));
          newCells.push(cell);
          col += cell.attrs.colspan ?? 1;
        }
      } else {
        newCells.push(cell);
        col += cell.attrs.colspan ?? 1;
      }
    }
    // 整行都被覆盖（物理无单元格）：补插入覆盖格
    if (inRegion && !inserted) {
      for (let k = 0; k < colspan; k += 1) newCells.push(makeCell(parts[partIdx++] ?? '', r));
    }
    newRows.push(rowNode.type.create(rowNode.attrs, newCells));
  }

  const newTable = tableNode.type.create(tableNode.attrs, newRows);
  const tr = state.tr.replaceWith(
    tableStart,
    tableStart + tableNode.nodeSize,
    newTable,
  );
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

export function runBubbleMenuAction(
  editor: TiptapEditor | null,
  type: string,
  data?: BubbleMenuActionData,
) {
  if (!editor) return;
  const chain = editor.chain().focus();

  switch (type) {
    case 'bold':
      chain.toggleBold().run();
      break;
    case 'italic':
      chain.toggleItalic().run();
      break;
    case 'code':
      chain.toggleCode().run();
      break;
    case 'link':
      if (data?.href) {
        chain.setLink({ href: data.href }).run();
      }
      break;
    case 'unlink':
      chain.unsetLink().run();
      break;
    case 'h1':
      chain.toggleHeading({ level: 1 }).run();
      break;
    case 'h2':
      chain.toggleHeading({ level: 2 }).run();
      break;
    case 'h3':
      chain.toggleHeading({ level: 3 }).run();
      break;
    case 'h4':
      chain.toggleHeading({ level: 4 }).run();
      break;
    case 'paragraph':
      chain.setParagraph().run();
      break;
    // 转换为代码块：已在代码块内则还原为段落
    case 'codeBlock':
      if (editor.isActive('codeBlock')) {
        chain.setParagraph().run();
      } else {
        convertSelectionToCodeBlock(editor);
      }
      break;
    // ── 表格列/行操作 ──
    case 'table.addColumnBefore':
      chain.addColumnBefore().run();
      break;
    case 'table.addColumnAfter':
      chain.addColumnAfter().run();
      break;
    case 'table.deleteColumn':
      chain.deleteColumn().run();
      break;
    case 'table.addRowBefore':
      chain.addRowBefore().run();
      break;
    case 'table.addRowAfter':
      chain.addRowAfter().run();
      break;
    case 'table.deleteRow':
      chain.deleteRow().run();
      break;
    case 'table.toggleHeaderColumn':
      chain.toggleHeaderColumn().run();
      break;
    case 'table.toggleHeaderRow':
      chain.toggleHeaderRow().run();
      break;
    // ── 列对齐（Markdown :--- / :---: / ---:）──
    case 'table.setColumnAlign.left':
      setColumnAlign(editor, 'left');
      break;
    case 'table.setColumnAlign.center':
      setColumnAlign(editor, 'center');
      break;
    case 'table.setColumnAlign.right':
      setColumnAlign(editor, 'right');
      break;
    case 'table.setColumnAlign.none':
      setColumnAlign(editor, null);
      break;
    // ── 单元格合并 / 拆分 ──
    case 'table.mergeCells':
      mergeSelectedCells(editor);
      break;
    case 'table.splitCell':
      splitMergedCell(editor);
      break;
  }
}

/**
 * 查询某个表格命令当前是否可执行（光标需位于表格单元格内）。
 * 用于在表格工具条上禁用不可用的按钮。
 */
export function canRunTableCommand(editor: TiptapEditor | null, commandId: string): boolean {
  if (!editor) return false;
  switch (commandId) {
    case 'table.addColumnBefore':
      return editor.can().addColumnBefore();
    case 'table.addColumnAfter':
      return editor.can().addColumnAfter();
    case 'table.deleteColumn':
      return editor.can().deleteColumn();
    case 'table.addRowBefore':
      return editor.can().addRowBefore();
    case 'table.addRowAfter':
      return editor.can().addRowAfter();
    case 'table.deleteRow':
      return editor.can().deleteRow();
    case 'table.toggleHeaderColumn':
      return editor.can().toggleHeaderColumn();
    case 'table.toggleHeaderRow':
      return editor.can().toggleHeaderRow();
    case 'table.setColumnAlign.left':
    case 'table.setColumnAlign.center':
    case 'table.setColumnAlign.right':
    case 'table.setColumnAlign.none':
      return isInTableCell(editor);
    case 'table.mergeCells':
      return !!selectedCellRect(editor);
    case 'table.splitCell': {
      if (!isInTableCell(editor)) return false;
      const { $from } = editor.state.selection;
      for (let d = $from.depth; d > 0; d--) {
        const name = $from.node(d).type.name;
        if (name === 'tableCell' || name === 'tableHeader') {
          const colspan = $from.node(d).attrs.colspan ?? 1;
          const rowspan = $from.node(d).attrs.rowspan ?? 1;
          return colspan > 1 || rowspan > 1;
        }
      }
      return false;
    }
    default:
      return false;
  }
}

export function executeEditorCommand(editor: TiptapEditor | null, commandId: string): boolean {
  if (!editor) {
    return false;
  }

  const chain = editor.chain().focus();

  switch (commandId) {
    case 'editor.undo':
      return editor.commands.undo();
    case 'editor.redo':
      return editor.commands.redo();
    case 'editor.bold':
      return chain.toggleBold().run();
    case 'editor.italic':
      return chain.toggleItalic().run();
    case 'editor.strike':
      return chain.toggleStrike().run();
    case 'editor.highlight':
      return chain.toggleHighlight().run();
    case 'editor.code':
      return chain.toggleCode().run();
    case 'editor.heading1':
      return chain.toggleHeading({ level: 1 }).run();
    case 'editor.heading2':
      return chain.toggleHeading({ level: 2 }).run();
    case 'editor.heading3':
      return chain.toggleHeading({ level: 3 }).run();
    case 'editor.heading4':
      return chain.toggleHeading({ level: 4 }).run();
    case 'editor.heading5':
      return chain.toggleHeading({ level: 5 }).run();
    case 'editor.heading6':
      return chain.toggleHeading({ level: 6 }).run();
    case 'editor.paragraph':
      return chain.setParagraph().run();
    case 'editor.bulletList':
      return chain.toggleBulletList().run();
    case 'editor.orderedList':
      return chain.toggleOrderedList().run();
    case 'editor.taskList':
      return chain.toggleTaskList().run();
    case 'editor.blockquote':
      return chain.toggleBlockquote().run();
    case 'editor.codeBlock':
      return chain.toggleCodeBlock().run();
    case 'editor.foldAll': {
      const tr = collapseAllHeadings(editor.state);
      if (tr) editor.view.dispatch(tr);
      return !!tr;
    }
    case 'editor.unfoldAll': {
      const tr = expandAllHeadings(editor.state);
      if (tr) editor.view.dispatch(tr);
      return !!tr;
    }
    default:
      return false;
  }
}
