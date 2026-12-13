/**
 * ProseMirror Document → Markdown 序列化器
 *
 * 将 ProseMirror 文档树转换为 markdown 字符串。
 * 自定义实现以精确控制输出格式，支持 GFM 表格、任务列表等扩展语法。
 */
import type { Node as PMNode, Mark, Fragment as PMFragment } from '@tiptap/pm/model';
import { getPluginNodeSerializers } from './plugins';
import { tableWidthComment } from './plugins/table-width';
import { tableMergeComment } from './plugins/table-merge';

// ── 序列化状态 ────────────────────────────────────���─────────────

export class MarkdownSerializerState {
  output = '';
  private closed: PMNode | null = null;
  private inTightList = false;

  // ── 源码行号 / 位置映射（供编辑器行号栏与状态栏光标使用）──
  /** 当前源码行（1-based），写入换行时自增 */
  lineCount = 1;
  /** 每个顶层块在源码中的起始行（1-based） */
  blockLineStarts: number[] = [];
  /** 每个顶层块的 PM 起始位置（绝对位置，1-based） */
  blockPmStarts: number[] = [];
  /** 当前正在序列化节点的绝对 PM 位置（顶层块从 1 开始） */
  activeAbsPos = 0;
  /** 文本字符 → 源码偏移映射：PM 位置（升序） */
  pmPositions: number[] = [];
  /** 对应的源码字符偏移 */
  srcOffsets: number[] = [];

  /** 统一追加输出并维护行计数 */
  private append(text: string) {
    this.output += text;
    if (text.length) {
      let nl = 0;
      for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) === 10) nl++;
      }
      this.lineCount += nl;
    }
  }

  /** 记录当前顶层块的源码起始行与 PM 起始位置 */
  recordBlockStart(pmStart: number) {
    this.blockLineStarts.push(this.lineCount);
    this.blockPmStarts.push(pmStart);
  }

  /** 写入文本 */
  write(text: string) {
    this.flushClose();
    this.append(text);
  }

  /** 写入一行（末尾加换行） */
  writeLine(text: string) {
    this.write(text + '\n');
  }

  /** 确保输出以换行结尾 */
  ensureNewline() {
    if (this.output.length && !this.output.endsWith('\n')) {
      this.append('\n');
    }
  }

  /** 关闭段落（延迟写入换行，用于列表紧凑模式判断） */
  closeBlock(node: PMNode) {
    this.closed = node;
  }

  flushClose(extra = 0) {
    if (!this.closed) return;
    this.closed = null;
    this.ensureNewline();
    for (let i = 0; i < extra; i++) this.append('\n');
  }

  /** 增加空行分隔 */
  blankLine() {
    this.flushClose();
    this.ensureNewline();
    if (!this.output.endsWith('\n\n')) {
      this.append('\n');
    }
  }

  /** 序列化 inline 内容（position 映射基于当前节点的 activeAbsPos） */
  renderInline(parent: PMNode) {
    const parentContentStart = this.activeAbsPos + 1;
    parent.forEach((child, offset, index) => {
      if (child.isText) {
        this.renderMarks(child, parent, index, true);
        const hasCodeMark = child.marks.some((mark) => mark.type.name === 'code');
        const text = hasCodeMark ? (child.text ?? '') : this.escapeInline(child.text ?? '');
        // 逐字符记录 PM 位置 → 源码偏移
        const base = parentContentStart + offset;
        for (let i = 0; i < text.length; i++) {
          this.pmPositions.push(base + i);
          this.srcOffsets.push(this.output.length);
          this.append(text[i]);
        }
        this.renderMarks(child, parent, index, false);
      } else {
        this.renderMarks(child, parent, index, true);
        this.renderNode(child);
        this.renderMarks(child, parent, index, false);
      }
    });
  }

  private activeMarks: readonly Mark[] = [];

  /** 开启/关闭 marks */
  private renderMarks(node: PMNode, parent: PMNode, index: number, opening: boolean) {
    const marks = node.marks;
    if (opening) {
      // 开启新 marks
      for (const mark of marks) {
        if (!mark.isInSet(this.activeMarks)) {
          this.activeMarks = mark.addToSet(this.activeMarks);
          this.write(this.markDelimiter(mark, true));
        }
      }
    } else {
      const next = this.findNextNonToken(parent, index);
      for (let i = marks.length - 1; i >= 0; i--) {
        const mark = marks[i];
        if (!next || !mark.isInSet(next.marks)) {
          this.activeMarks = mark.removeFromSet(this.activeMarks);
          this.write(this.markDelimiter(mark, false));
        }
      }
    }
  }

  private markDelimiter(mark: Mark, _opening: boolean): string {
    switch (mark.type.name) {
      case 'bold': return '**';
      case 'italic': return '*';
      case 'strike': return '~~';
      case 'code': return '`';
      case 'highlight': return '==';
      case 'superscript': return '^';
      case 'subscript': return '~';
      case 'link':
        if (_opening) return '[';
        return `](${mark.attrs.href}${mark.attrs.title ? ` "${escapeLinkTitle(mark.attrs.title as string)}"` : ''})`;
      default: return '';
    }
  }

  private findNextNonToken(parent: PMNode, index: number): PMNode | null {
    for (let i = index + 1; i < parent.childCount; i++) {
      const child = parent.child(i);
      return child;
    }
    return null;
  }

  private escapeInline(text: string): string {
    return text
      .replace(/\\/g, '\\\\')
      .replace(/([`[\]()*~^=!?|])/g, '\\$1');
  }

  /** 序列化节点 */
  renderNode(node: PMNode, absPos?: number) {
    if (absPos !== undefined) this.activeAbsPos = absPos;
    const handler = nodeSerializers[node.type.name];
    if (handler) {
      handler(this, node);
    } else {
      // 未知节点 → 按文本序列化
      if (node.isTextblock) {
        this.renderInline(node);
        this.closeBlock(node);
      } else {
        this.renderContent(node);
      }
    }
  }

  /** 递归序列化子节点（父子位置由 activeAbsPos 推导，无需额外参数） */
  renderContent(parent: PMNode) {
    const parentAbsPos = this.activeAbsPos;
    parent.forEach((child, offset, index) => {
      if (index > 0) {
        // 块级节点之间插入空行
        if (child.isBlock) {
          this.blankLine();
        }
      }
      const childAbsPos = parentAbsPos + 1 + offset;
      this.activeAbsPos = childAbsPos;
      this.renderNode(child, childAbsPos);
    });
  }

  /** 序列化列表 */
  renderList(node: PMNode, getDelim: (index: number, node: PMNode) => string) {
    const prevTight = this.inTightList;
    this.inTightList = true;
    const listAbsPos = this.activeAbsPos;
    node.forEach((child, offset, index) => {
      if (index > 0) this.ensureNewline();
      const delim = getDelim(index, child);
      this.write(delim);
      const childAbsPos = listAbsPos + 1 + offset;
      this.activeAbsPos = childAbsPos;
      this.renderContent(child);
    });
    this.inTightList = prevTight;
  }

  /**
   * 在独立的子状态中渲染节点并返回源码文本，供插件序列化器逐行加前缀
   * （如定义列表 dd 的 `: ` 首行与 4 空格缩进续行）。
   * textblock 走行内渲染，块容器走块级渲染；尾部空白统一裁掉。
   */
  renderSubNode(node: PMNode): string {
    const inner = new MarkdownSerializerState();
    if (node.isTextblock) inner.renderInline(node);
    else inner.renderContent(node);
    return inner.output.replace(/\s+$/, '');
  }
}

// ── 节点序列化器 ──────────────────���─────────────────────────────

export type NodeSerializer = (state: MarkdownSerializerState, node: PMNode) => void;

const nodeSerializers: Record<string, NodeSerializer> = {
  doc(state, node) {
    state.renderContent(node);
  },

  paragraph(state, node) {
    if (node.childCount === 0) {
      state.write('\u00a0');
      state.closeBlock(node);
      return;
    }

    state.renderInline(node);
    state.closeBlock(node);
  },

  heading(state, node) {
    state.write('#'.repeat(node.attrs.level) + ' ');
    state.renderInline(node);
    state.closeBlock(node);
  },

  blockquote(state, node) {
    // 序列化引用块：逐行添加 > 前缀
    const inner = new MarkdownSerializerState();
    inner.renderContent(node);
    const text = inner.output.replace(/\n$/, '');
    const lines = text.split('\n');
    for (const line of lines) {
      state.writeLine(`> ${line}`);
    }
    state.closeBlock(node);
  },

  bulletList(state, node) {
    state.renderList(node, () => '- ');
  },

  orderedList(state, node) {
    const start = node.attrs.start ?? 1;
    state.renderList(node, (index) => `${start + index}. `);
  },

  listItem(state, node) {
    state.renderContent(node);
  },

  taskList(state, node) {
    state.renderList(node, (_index, child) => {
      const checked = child.attrs.checked;
      return checked ? '- [x] ' : '- [ ] ';
    });
  },

  taskItem(state, node) {
    state.renderContent(node);
  },

  codeBlock(state, node) {
    const lang = node.attrs.language || '';
    state.writeLine('```' + lang);
    // 记录代码内容的 PM→源码位置映射
    const code = node.textContent;
    const base = state.activeAbsPos + 1;
    for (let i = 0; i < code.length; i++) {
      state.pmPositions.push(base + i);
      state.srcOffsets.push(state.output.length);
      state.write(code[i]);
    }
    // 保证关闭围栏独占一行：若代码内容不以换行结尾，补一个换行，
    // 并将该换行映射到最后一个代码字符的 PM 位置（避免 Y.-5``` 这类畸形输出）。
    if (code.length === 0 || !code.endsWith('\n')) {
      state.pmPositions.push(base + Math.max(0, code.length - 1));
      state.srcOffsets.push(state.output.length);
      state.write('\n');
    }
    state.writeLine('```');
    state.closeBlock(node);
  },

  horizontalRule(state, node) {
    state.writeLine('---');
    state.closeBlock(node);
  },

  hardBreak(state) {
    state.write('  \n');
  },

  image(state, node) {
    const alt = node.attrs.alt || '';
    const srcBase = node.attrs.src || '';
    const title = node.attrs.title;
    // 编辑器内宽/高持久化到 URL fragment（#width=N&height=M）：对标准查看器
    // 透明，浏览器请求资源前会剥离 fragment，图片按自然尺寸显示。
    const width = typeof node.attrs.width === 'number' && node.attrs.width > 0
      ? node.attrs.width
      : null;
    const height = typeof node.attrs.height === 'number' && node.attrs.height > 0
      ? node.attrs.height
      : null;
    const fragParts: string[] = [];
    if (width) fragParts.push(`width=${width}`);
    if (height) fragParts.push(`height=${height}`);
    const src = fragParts.length > 0 ? `${srcBase}#${fragParts.join('&')}` : srcBase;
    if (title) {
      state.write(`![${alt}](${src} "${escapeLinkTitle(title as string)}")`);
    } else {
      state.write(`![${alt}](${src})`);
    }
  },

  // ── 表格 ──

  table(state, node) {
    const rows: PMNode[] = [];
    node.forEach((row) => rows.push(row));
    if (rows.length === 0) return;

    // 合并后文档中覆盖格已被删除（行变短），序列化时按 rowspan/colspan
    // 展开为标准 GFM 矩形网格：覆盖槽位输出空单元格，合并信息由前置
    // 注释记录。其它编辑器看到的是普通矩形表格。
    const colspanOf = (cell: PMNode) => (cell.attrs.colspan ?? 1) as number;
    const rowspanOf = (cell: PMNode) => (cell.attrs.rowspan ?? 1) as number;
    let width = 0;
    rows[0].forEach((cell) => { width += colspanOf(cell); });

    interface Slot {
      cell: PMNode | null;
      covered: boolean;
      from: number;
      /** 覆盖槽位：跨行覆盖本格的起始格与其起始列（用于列宽还原） */
      coverCell: PMNode | null;
      coverFrom: number;
    }
    const grid: Slot[][] = [];
    const pending: Array<{ untilRow: number; from: number; to: number; cell: PMNode }> = [];
    for (let r = 0; r < rows.length; r += 1) {
      const slots: Slot[] = Array.from({ length: width }, () => ({ cell: null, covered: false, from: -1, coverCell: null, coverFrom: -1 }));
      for (const p of pending) {
        if (r > p.untilRow) continue;
        for (let c = p.from; c < p.to; c += 1) {
          slots[c] = { cell: null, covered: true, from: -1, coverCell: p.cell, coverFrom: p.from };
        }
      }
      let c = 0;
      rows[r].forEach((cell) => {
        while (c < width && (slots[c].cell !== null || slots[c].covered)) c += 1;
        if (c >= width) return;
        slots[c] = { cell, covered: false, from: c, coverCell: null, coverFrom: -1 };
        // 跨列：后续槽位挂上起始格引用（列宽还原用），输出时仍是空单元格
        for (let k = 1; c + k < width && k < colspanOf(cell); k += 1) {
          slots[c + k] = { cell: null, covered: false, from: -1, coverCell: cell, coverFrom: c };
        }
        if (rowspanOf(cell) > 1) {
          pending.push({ untilRow: r + rowspanOf(cell) - 1, from: c, to: c + colspanOf(cell), cell });
        }
        c += colspanOf(cell);
      });
      grid.push(slots);
    }

    // 列宽占位注释：按网格列取宽度（合并起始格的 colwidth 数组按跨列展开，
    // 覆盖槽位取覆盖格对应列的宽度），只在存在列宽时写出，保证往返保真
    const gridColWidths = grid[0].map((slot, c) => {
      const cell = slot.cell ?? slot.coverCell;
      if (!cell) return 0;
      const from = slot.cell ? slot.from : slot.coverFrom;
      const cw = cell.attrs.colwidth;
      if (!Array.isArray(cw) || typeof cw[0] !== 'number') return 0;
      return (cw as number[])[c - from] ?? 0;
    });
    const widthComment = tableWidthComment(
      [gridColWidths.map((w) => ({ colwidth: w > 0 ? [w] : null }))],
    );
    if (widthComment) state.writeLine(widthComment.trimEnd());

    // 合并占位注释：收集所有 colspan>1 / rowspan>1 的起始格（网格坐标）
    const mergeRows: Array<Array<{ colspan?: number; rowspan?: number }>> = [];
    grid.forEach((slots) => {
      const cells: Array<{ colspan?: number; rowspan?: number }> = [];
      slots.forEach((slot) => {
        if (slot.cell) cells.push({ colspan: slot.cell.attrs.colspan as number | undefined, rowspan: slot.cell.attrs.rowspan as number | undefined });
        else cells.push({ colspan: 1, rowspan: 1 });
      });
      mergeRows.push(cells);
    });
    const mergeComment = tableMergeComment(mergeRows);
    if (mergeComment) state.writeLine(mergeComment.trimEnd());

    // 列对齐是 Markdown 的列级语义，由分隔行 `:---` / `:---:` / `---:` 表达；
    // ProseMirror 无列节点，故存于单元格 align 属性，序列化时读表头行还原。
    const columnAligns: (string | null)[] = [];
    grid[0].forEach((slot) => columnAligns.push((slot.cell?.attrs.align as string) || null));

    // 计算每列最大宽度（覆盖格贡献 0）
    const colWidths: number[] = Array(width).fill(3);
    grid.forEach((slots) => {
      slots.forEach((slot, colIndex) => {
        if (!slot.cell) return;
        colWidths[colIndex] = Math.max(colWidths[colIndex], cellToText(slot.cell).length);
      });
    });

    // 序列化每行（覆盖槽位输出空单元格）
    for (let r = 0; r < grid.length; r += 1) {
      const cells: string[] = [];
      grid[r].forEach((slot, colIndex) => {
        const text = slot.cell ? cellToText(slot.cell) : '';
        cells.push(text.padEnd(colWidths[colIndex]));
      });
      state.writeLine('| ' + cells.join(' | ') + ' |');

      // 在第一行（表头）后插入分隔行；冒号占一个字符，保持与列宽等长
      if (r === 0) {
        const sep = colWidths.map((w, i) => {
          const align = columnAligns[i];
          if (align === 'left') return ':' + '-'.repeat(Math.max(w - 1, 2));
          if (align === 'right') return '-'.repeat(Math.max(w - 1, 2)) + ':';
          if (align === 'center') return ':' + '-'.repeat(Math.max(w - 2, 1)) + ':';
          return '-'.repeat(w);
        });
        state.writeLine('| ' + sep.join(' | ') + ' |');
      }
    }
    state.closeBlock(node);
  },

  tableRow() { /* handled by table */ },
  tableHeader() { /* handled by table */ },
  tableCell() { /* handled by table */ },

  // ── 插件节点 ──

  ...getPluginNodeSerializers(),

};

/** 将表格单元格节点序列化为纯文本（含 inline 标记） */
function cellToText(cell: PMNode): string {
  const s = new MarkdownSerializerState();
  cell.forEach((child) => {
    if (child.type.name === 'paragraph') {
      s.renderInline(child);
    } else {
      s.renderNode(child);
    }
  });
  return s.output.trim().replace(/ {2}\n/g, '<br>').replace(/\n/g, '<br>');
}

function escapeLinkTitle(title: string): string {
  return title.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

// ── 导出 ─────────────────��────────────��───────────────────────

export interface SourceMap {
  /** 序列化后的 Markdown 原文 */
  markdown: string;
  /** 文本字符的 PM 位置（升序） */
  pmPositions: number[];
  /** 对应的源码字符偏移 */
  srcOffsets: number[];
  /** 每个顶层块在源码中的起始行（1-based） */
  blockLineStarts: number[];
  /** 每个顶层块的 PM 起始位置（绝对位置，1-based），供未记录文本位置的块（引用/表格等）回退定位 */
  blockPmStarts: number[];
}

// 按 doc 引用缓存序列化结果，避免每次选区变化都重算
let cachedDoc: PMNode | null = null;
let cachedMap: SourceMap | null = null;

export function serializeWithMap(doc: PMNode): SourceMap {
  if (cachedDoc === doc && cachedMap) return cachedMap;
  const state = new MarkdownSerializerState();
  // 顶层子节点绝对位置 = offset（doc 的有效位置为 -1，故 -1 + 1 + offset = offset）
  doc.forEach((child, offset, index) => {
    if (index > 0) state.blankLine();
    state.recordBlockStart(1 + offset);
    state.renderNode(child, offset);
  });
  let output = state.output;
  // 确保文件以单个换行结尾
  output = output.replace(/\n*$/, '\n');
  const result: SourceMap = {
    markdown: output,
    pmPositions: state.pmPositions,
    srcOffsets: state.srcOffsets,
    blockLineStarts: state.blockLineStarts,
    blockPmStarts: state.blockPmStarts,
  };
  cachedDoc = doc;
  cachedMap = result;
  return result;
}

export function serializeMarkdown(doc: PMNode): string {
  return serializeWithMap(doc).markdown;
}

/** 表格结构节点类型：选区落在表格内部时，片段里可能是孤立的行或单元格，
 *  缺少外层 table，需要包回表格才能序列化。 */
const TABLE_ROW_TYPES = new Set(['tableRow']);
const TABLE_CELL_TYPES = new Set(['tableHeader', 'tableCell']);

/** 序列化文档片段（Slice/Fragment）为 Markdown。
 *  用于选区引用（AI @ 引用、复制选区等）：doc.slice(from, to) 得到的片段
 *  按块逐个渲染，块间以空行分隔。
 *
 *  doc.slice() 得到的片段可能缺少外层容器，直接 renderNode 会产出空串
 *  （导致 @ 引用误判为「没有选中内容」）。这里针对三种情况补齐上下文：
 *  1. 裸行内节点（选区落在段落内部）→ 包回临时 paragraph；
 *  2. 孤立表格行/单元格（选区落在表格内部）→ 包回临时 table；
 *  3. 其他孤立块（如列表项）→ 按文本兜底，保证内容不丢。
 *  位置映射不参与（片段无全局文档位置）。 */
export function serializeFragment(fragment: PMFragment): string {
  const children: PMNode[] = [];
  fragment.forEach((child) => {
    children.push(child);
  });

  const state = new MarkdownSerializerState();
  let inlineBuffer: PMNode[] = [];
  let tableBuffer: PMNode[] = [];
  let renderedBlocks = 0;

  /** 渲染一个块（负责块间空行与计数）。 */
  const renderBlock = (node: PMNode) => {
    if (renderedBlocks > 0) {
      state.blankLine();
    }
    if (TABLE_ROW_TYPES.has(node.type.name) || TABLE_CELL_TYPES.has(node.type.name)) {
      // 孤立表格结构：由调用方先攒进 tableBuffer，不会走到这里。
      state.write(node.textContent);
      state.flushClose();
    } else {
      state.renderNode(node);
    }
    renderedBlocks += 1;
  };

  /** 把累积的行内节点包装成段落渲染出来。 */
  const flushInline = () => {
    if (inlineBuffer.length === 0) {
      return;
    }
    const pending = inlineBuffer;
    inlineBuffer = [];
    const schema = pending[0].type.schema;
    const paragraph = schema.nodes.paragraph?.create(null, pending);
    if (paragraph) {
      renderBlock(paragraph);
    } else {
      // 极端兜底：schema 无 paragraph 时按纯文本输出。
      if (renderedBlocks > 0) state.blankLine();
      state.write(pending.map((node) => node.textContent).join(''));
      state.flushClose();
      renderedBlocks += 1;
    }
  };

  /** 把累积的孤立表格行/单元格包回临时 table 渲染。 */
  const flushTable = () => {
    if (tableBuffer.length === 0) {
      return;
    }
    const pending = tableBuffer;
    tableBuffer = [];
    const schema = pending[0].type.schema;
    const tableType = schema.nodes.table;

    // 单元格无法直接构成表格，需先包成行；行则直接可用。
    const rows: PMNode[] = pending.map((node) => {
      if (TABLE_CELL_TYPES.has(node.type.name)) {
        const rowType = schema.nodes.tableRow;
        return rowType ? rowType.create(null, node) : node;
      }
      return node;
    });
    const table = tableType?.create(null, rows);
    if (table) {
      renderBlock(table);
      return;
    }
    // schema 无 table：逐行按文本输出，至少不丢内容。
    for (const row of pending) {
      const cells: string[] = [];
      row.forEach((cell) => cells.push(cell.textContent.trim()));
      if (cells.length === 0) {
        cells.push(row.textContent.trim());
      }
      if (renderedBlocks > 0) state.blankLine();
      state.write(cells.filter(Boolean).join(' | '));
      state.flushClose();
      renderedBlocks += 1;
    }
  };

  for (const child of children) {
    if (child.isInline) {
      flushTable();
      inlineBuffer.push(child);
      continue;
    }
    if (TABLE_ROW_TYPES.has(child.type.name) || TABLE_CELL_TYPES.has(child.type.name)) {
      flushInline();
      tableBuffer.push(child);
      continue;
    }
    flushInline();
    flushTable();
    renderBlock(child);
  }
  flushInline();
  flushTable();

  state.flushClose();
  return state.output.replace(/\n*$/, '\n');
}

/** 返回每个顶层块在源码中的起始行（1-based） */
export function getBlockLineStarts(doc: PMNode): number[] {
  return serializeWithMap(doc).blockLineStarts;
}

/** 二分查找：不大于 from 的最大 PM 位置对应的源码偏移；无匹配返回 -1 */
function findSrcOffset(pmPos: number[], srcOff: number[], from: number): number {
  let lo = 0;
  let hi = pmPos.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pmPos[mid] <= from) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (ans < 0) return -1;
  return srcOff[ans] + (from - pmPos[ans]);
}

/** 由源码偏移计算 1-based 行/列 */
function offsetToLineCol(markdown: string, srcOffset: number): { line: number; col: number } {
  const before = markdown.slice(0, srcOffset);
  const line = before.split('\n').length;
  const lastNl = before.lastIndexOf('\n');
  const col = srcOffset - lastNl;
  return { line, col };
}

/**
 * 计算光标在源码（.md 文件）中的行/列。
 * 段落、标题、列表、代码块等核心块精确映射；
 * 引用块/标注/公式/表格等未逐一映射的块回退为「块起始行 + 列 1」。
 */
const MAPPED_BLOCK_TYPES = new Set([
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'taskList',
  'codeBlock',
]);

export function getSourceCursor(
  doc: PMNode,
  from: number,
): { line: number; col: number } {
  const { markdown, pmPositions, srcOffsets, blockLineStarts } = serializeWithMap(doc);

  // 定位包含光标的顶层块及其类型
  let blockIndex = 0;
  let blockType = '';
  doc.forEach((node, offset, index) => {
    const start = 1 + offset;
    const end = start + node.nodeSize;
    if (from >= start && from <= end) {
      blockIndex = index;
      blockType = node.type.name;
    }
  });

  if (MAPPED_BLOCK_TYPES.has(blockType)) {
    const srcOffset = findSrcOffset(pmPositions, srcOffsets, from);
    if (srcOffset >= 0) {
      return offsetToLineCol(markdown, srcOffset);
    }
  }

  // 回退：使用包含光标的顶层块的源码起始行
  return { line: blockLineStarts[blockIndex] ?? 1, col: 1 };
}

// 源码「行号」→ pm doc 位置：用于源码/编辑模式切换后，把光标恢复到切换前所在的源码行。
// 优先取「目标行（含）之后第一个有文本映射的字符」对应的 pm 位置（可正确处理带前缀块：
// 标题 `## `、列表 `- `、引用 `> `、代码围栏等，因为映射表只记录文本字符偏移）。
// 若目标行所在块未记录文本位置（引用块/表格等），回退到该块的 PM 起始位置，
// 保证光标落入正确块，与 getSourceCursor 的块起始行回退口径一致。
export function lineToPmPos(map: SourceMap, targetLine: number): number {
  const { markdown, pmPositions, srcOffsets, blockLineStarts, blockPmStarts } = map;
  for (let i = 0; i < srcOffsets.length; i++) {
    if (offsetToLineCol(markdown, srcOffsets[i]).line >= targetLine) {
      return pmPositions[i];
    }
  }
  for (let i = 0; i < blockLineStarts.length; i++) {
    if (blockLineStarts[i] >= targetLine) return blockPmStarts[i];
  }
  return blockPmStarts.length > 0
    ? blockPmStarts[blockPmStarts.length - 1]
    : pmPositions.length > 0
      ? pmPositions[pmPositions.length - 1]
      : 0;
}

/**
 * 源码 1-based 行/列 → 源码偏移（UTF-16 code unit，与 markdown 字符串索引一致）。
 *
 * 列按「字符」计（中文 1 个字符 = 1 列，与后端返回口径一致）；
 * 若该行含 emoji 等代理对，用码点数组换算成 code unit 前缀长度，避免切到半个字符。
 */
export function lineColumnToSrcOffset(
  markdown: string,
  line: number,
  column: number,
): number {
  const lines = markdown.split('\n');
  const targetLine = Math.min(Math.max(1, line), Math.max(1, lines.length));
  let offset = 0;
  for (let i = 0; i < targetLine - 1; i++) {
    offset += lines[i].length + 1;
  }
  const text = lines[targetLine - 1] ?? '';
  const charIndex = Math.max(0, column - 1);
  const prefix = Array.from(text).slice(0, charIndex).join('');
  return offset + prefix.length;
}

/**
 * 源码偏移 → PM 文档位置。
 *
 * 映射表只记录「纯文本字符」的对应关系，标记符号（`## ` / `- ` / 代码围栏）没有独立条目，
 * 因此按「不大于目标的最近映射项 + 偏移差」推算。返回 null 表示该偏移在首个映射点之前，
 * 调用方应回退到行级定位（`lineToPmPos`）。
 */
export function srcOffsetToPmPos(map: SourceMap, srcOffset: number): number | null {
  const { pmPositions, srcOffsets } = map;
  if (pmPositions.length === 0 || srcOffsets.length === 0) return null;

  let lo = 0;
  let hi = srcOffsets.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (srcOffsets[mid] <= srcOffset) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (ans < 0) {
    // 目标落在首个映射字符之前：向前回推，但不超过文档起点
    const delta = srcOffsets[0] - srcOffset;
    return Math.max(1, pmPositions[0] - delta);
  }
  return pmPositions[ans] + (srcOffset - srcOffsets[ans]);
}
