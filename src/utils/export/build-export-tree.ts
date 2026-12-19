import type { Mark, Node as PMNode } from '@tiptap/pm/model';
import { uniqueHeadingId } from '../heading-id';
import { buildHeadingRefPaths, findHeadingRefPath } from '../heading-ref';
import { emojiFor } from '../emoji-shortcodes';
import type {
  ExportBlock,
  ExportCallout,
  ExportDocument,
  ExportFootnoteBlock,
  ExportAbbreviationBlock,
  ExportFrontmatterValue,
  ExportInline,
  ExportListItem,
  ExportMark,
  ExportMetadata,
  ExportTableCell,
  ExportTableRow,
  ExportTocItem,
} from './model';

export function buildExportTree(doc: PMNode): ExportDocument {
  const metadata = extractMetadata(doc);
  const usedHeadingIds = new Set<string>();
  const blocks = buildBlocks(doc, usedHeadingIds);
  const tocItems = collectTocItems(blocks);
  for (const block of blocks) {
    if (block.kind === 'tocBlock') block.items = tocItems;
  }
  resolveHeadingRefs(blocks);

  return {
    kind: 'document',
    metadata,
    blocks,
  };
}

function collectTocItems(blocks: ExportBlock[]): ExportTocItem[] {
  const items: ExportTocItem[] = [];

  // 与编辑器里的目录保持一致：引用块 / callout / 脚注 / 列表项 / 表格单元格
  // 内嵌的标题也要进目录，否则导出目录会漏项。
  const visit = (list: ExportBlock[]) => {
    for (const block of list) {
      if (block.kind === 'heading') {
        items.push({ id: block.id, level: block.level, text: inlinePlainText(block.inlines) });
      }
      if ('blocks' in block) visit(block.blocks);
      if ('items' in block && block.kind !== 'tocBlock') {
        for (const item of block.items) {
          if ('blocks' in item) visit(item.blocks);
        }
      }
      if (block.kind === 'table') {
        for (const row of block.rows) {
          for (const cell of row.cells) visit(cell.blocks);
        }
      }
    }
  };

  visit(blocks);
  return items;
}

/**
 * 把标题引用 wikilink 解析到导出标题 id，供 HTML / PDF / DOCX 渲染成锚点。
 * 标题路径与 id 都来自同一棵导出树，顺序与 `collectTocItems` 一致。
 */
function resolveHeadingRefs(blocks: ExportBlock[]): void {
  const headings: { pos: number; level: number; text: string; id: string }[] = [];
  const refs: Extract<ExportInline, { kind: 'wikilink' }>[] = [];

  const visit = (list: ExportBlock[]) => {
    for (const block of list) {
      if (block.kind === 'heading') {
        headings.push({
          pos: headings.length,
          level: block.level,
          text: inlinePlainText(block.inlines),
          id: block.id,
        });
      }
      if ('inlines' in block) {
        collectRefs(block.inlines, refs);
      }
      if ('blocks' in block) visit(block.blocks);
      if ('items' in block && block.kind !== 'tocBlock') {
        for (const item of block.items) {
          if ('blocks' in item) visit(item.blocks);
        }
      }
      if (block.kind === 'table') {
        for (const row of block.rows) {
          for (const cell of row.cells) visit(cell.blocks);
        }
      }
    }
  };
  visit(blocks);

  const paths = buildHeadingRefPaths(headings);
  for (const ref of refs) {
    const path = findHeadingRefPath(ref.target, paths);
    if (path) {
      const heading = headings.find((item) => item.pos === path.pos);
      if (heading) ref.headingId = heading.id;
    }
  }
}

function collectRefs(inlines: ExportInline[], refs: Extract<ExportInline, { kind: 'wikilink' }>[]): void {
  for (const inline of inlines) {
    if (inline.kind === 'wikilink') refs.push(inline);
  }
}

function inlinePlainText(inlines: ExportInline[]): string {
  return inlines
    .map((inline) => {
      switch (inline.kind) {
        case 'text':
          return inline.text;
        case 'image':
          return inline.alt;
        case 'mathInline':
          return inline.latex;
        case 'wikilink':
          return inline.alias || inline.target;
        case 'footnoteRef':
          return inline.label;
        case 'emoji':
          return inline.glyph;
        case 'hardBreak':
          return ' ';
      }
    })
    .join('')
    .trim();
}

function extractMetadata(doc: PMNode): ExportMetadata {
  const frontmatterNode = findFrontmatterNode(doc);
  const frontmatterRaw = frontmatterNode?.textContent ?? null;
  const frontmatter = frontmatterRaw ? parseFrontmatter(frontmatterRaw) : {};

  const meta = Object.entries(frontmatter)
    .filter(([key]) => key !== 'title')
    .map(([key, value]) => ({
      name: key,
      content: Array.isArray(value) ? value.join(', ') : value,
    }))
    .filter((entry) => entry.content.trim().length > 0);

  return {
    frontmatterRaw,
    frontmatter,
    title: typeof frontmatter.title === 'string' ? frontmatter.title : '',
    meta,
  };
}

function findFrontmatterNode(doc: PMNode): PMNode | null {
  let frontmatterNode: PMNode | null = null;

  doc.forEach((child) => {
    if (!frontmatterNode && child.type.name === 'frontmatter') {
      frontmatterNode = child;
    }
  });

  return frontmatterNode;
}

function buildBlocks(parent: PMNode, usedHeadingIds: Set<string>): ExportBlock[] {
  const blocks: ExportBlock[] = [];

  parent.forEach((child) => {
    const block = buildBlock(child, usedHeadingIds);
    if (block) {
      blocks.push(block);
    }
  });

  return blocks;
}

function buildBlock(node: PMNode, usedHeadingIds: Set<string>): ExportBlock | null {
  if (node.type.name === 'frontmatter') {
    return null;
  }

  switch (node.type.name) {
    case 'paragraph':
      return { kind: 'paragraph', inlines: buildInlineContent(node) };
    case 'heading':
      return {
        kind: 'heading',
        level: typeof node.attrs.level === 'number' ? node.attrs.level : 1,
        inlines: buildInlineContent(node),
        id: uniqueHeadingId(node.textContent || 'section', usedHeadingIds),
      };
    case 'blockquote':
      return { kind: 'blockquote', blocks: buildBlocks(node, usedHeadingIds) };
    case 'bulletList':
      return buildList(node, usedHeadingIds, 'bulletList');
    case 'orderedList':
      return {
        kind: 'orderedList',
        start: typeof node.attrs.start === 'number' ? node.attrs.start : 1,
        items: buildListItems(node, usedHeadingIds),
      };
    case 'taskList':
      return {
        kind: 'taskList',
        items: buildListItems(node, usedHeadingIds),
      };
    case 'codeBlock':
      return {
        kind: 'codeBlock',
        language: typeof node.attrs.language === 'string' ? node.attrs.language : null,
        code: node.textContent,
      };
    case 'table':
      return {
        kind: 'table',
        rows: buildTableRows(node, usedHeadingIds),
      };
    case 'mathBlock':
      return { kind: 'mathBlock', latex: node.textContent };
    case 'mermaidBlock':
      return { kind: 'mermaidBlock', source: node.textContent };
    case 'callout':
      return {
        kind: 'callout',
        calloutType: typeof node.attrs.type === 'string' ? node.attrs.type : 'note',
        title: typeof node.attrs.title === 'string' ? node.attrs.title : '',
        blocks: buildBlocks(node, usedHeadingIds),
      } satisfies ExportCallout;
    case 'footnoteBlock':
      return {
        kind: 'footnoteBlock',
        label: typeof node.attrs.label === 'string' ? node.attrs.label : '',
        blocks: buildBlocks(node, usedHeadingIds),
      } satisfies ExportFootnoteBlock;
    case 'abbreviationBlock':
      return {
        kind: 'abbreviationBlock',
        label: typeof node.attrs.label === 'string' ? node.attrs.label : '',
        blocks: buildBlocks(node, usedHeadingIds),
      } satisfies ExportAbbreviationBlock;
    case 'tocBlock':
      return { kind: 'tocBlock', items: [] };
    case 'horizontalRule':
      return { kind: 'horizontalRule' };
    default:
      if (node.isTextblock) {
        return { kind: 'paragraph', inlines: buildInlineContent(node) };
      }
      return null;
  }
}

function buildList(node: PMNode, usedHeadingIds: Set<string>, fallbackKind: 'bulletList'): ExportBlock {
  const items = buildListItems(node, usedHeadingIds);
  const isTaskList = items.length > 0 && items.every((item) => typeof item.checked === 'boolean');

  if (isTaskList) {
    return {
      kind: 'taskList',
      items,
    };
  }

  return {
    kind: fallbackKind,
    items,
  };
}

function buildListItems(node: PMNode, usedHeadingIds: Set<string>): ExportListItem[] {
  const items: ExportListItem[] = [];

  node.forEach((child) => {
    if (child.type.name !== 'listItem' && child.type.name !== 'taskItem') {
      return;
    }

    items.push({
      kind: 'listItem',
      checked: child.type.name === 'taskItem' ? Boolean(child.attrs.checked) : undefined,
      blocks: buildBlocks(child, usedHeadingIds),
    });
  });

  return items;
}

function buildTableRows(node: PMNode, usedHeadingIds: Set<string>): ExportTableRow[] {
  const rows: ExportTableRow[] = [];

  // 合并后文档中覆盖格已删除（行变短），导出前按 rowspan/colspan 展开为
  // 矩形网格：覆盖槽位补 covered 占位格，html/wechat 渲染时跳过，docx 用
  // vMerge continue 拼接。
  const rowNodes: PMNode[] = [];
  node.forEach((rowNode) => {
    if (rowNode.type.name === 'tableRow') rowNodes.push(rowNode);
  });
  if (rowNodes.length === 0) return rows;

  const colspanOf = (cell: PMNode) => (cell.attrs.colspan ?? 1) as number;
  const rowspanOf = (cell: PMNode) => (cell.attrs.rowspan ?? 1) as number;
  let width = 0;
  rowNodes[0].forEach((cell) => { width += colspanOf(cell); });

  const pending: Array<{ untilRow: number; from: number; to: number }> = [];
  rowNodes.forEach((rowNode, r) => {
    const coveredSlots = new Set<number>();
    for (const p of pending) {
      if (r > p.untilRow) continue;
      for (let c = p.from; c < p.to; c += 1) coveredSlots.add(c);
    }
    const cells: ExportTableCell[] = [];
    let c = 0;
    rowNode.forEach((cellNode) => {
      while (c < width && coveredSlots.has(c)) {
        cells.push({ kind: 'tableCell', blocks: [], covered: true });
        c += 1;
      }
      if (c >= width) return;
      cells.push({
        kind: cellNode.type.name as 'tableCell' | 'tableHeader',
        blocks: buildBlocks(cellNode, usedHeadingIds),
        colspan: colspanOf(cellNode) > 1 ? colspanOf(cellNode) : undefined,
        rowspan: rowspanOf(cellNode) > 1 ? rowspanOf(cellNode) : undefined,
      });
      if (rowspanOf(cellNode) > 1) {
        pending.push({ untilRow: r + rowspanOf(cellNode) - 1, from: c, to: c + colspanOf(cellNode) });
      }
      c += colspanOf(cellNode);
    });
    // 尾部覆盖槽位
    while (c < width) {
      cells.push({ kind: 'tableCell', blocks: [], covered: true });
      c += 1;
    }
    rows.push({ kind: 'tableRow', cells });
  });

  return rows;
}

function buildInlineContent(parent: PMNode): ExportInline[] {
  const inlines: ExportInline[] = [];

  parent.forEach((child) => {
    if (child.isText) {
      inlines.push({
        kind: 'text',
        text: child.text ?? '',
        marks: buildMarks(child.marks),
      });
      return;
    }

    switch (child.type.name) {
      case 'hardBreak':
        inlines.push({ kind: 'hardBreak', marks: buildMarks(child.marks) });
        return;
      case 'image':
        inlines.push({
          kind: 'image',
          src: typeof child.attrs.src === 'string' ? child.attrs.src : '',
          alt: typeof child.attrs.alt === 'string' ? child.attrs.alt : '',
          title: typeof child.attrs.title === 'string' ? child.attrs.title : null,
          marks: buildMarks(child.marks),
        });
        return;
      case 'mathInline':
        inlines.push({
          kind: 'mathInline',
          latex: typeof child.attrs.latex === 'string' ? child.attrs.latex : '',
          marks: buildMarks(child.marks),
        });
        return;
      case 'wikilink':
        inlines.push({
          kind: 'wikilink',
          target: typeof child.attrs.target === 'string' ? child.attrs.target : '',
          alias: typeof child.attrs.alias === 'string' ? child.attrs.alias : '',
          marks: buildMarks(child.marks),
        });
        return;
      case 'footnoteRef':
        inlines.push({
          kind: 'footnoteRef',
          label: typeof child.attrs.label === 'string' ? child.attrs.label : '',
          marks: buildMarks(child.marks),
        });
        return;
      case 'emoji': {
        const shortcode = typeof child.attrs.shortcode === 'string' ? child.attrs.shortcode : '';
        inlines.push({
          kind: 'emoji',
          shortcode,
          glyph: emojiFor(shortcode) || `:${shortcode}:`,
          marks: buildMarks(child.marks),
        });
        return;
      }
      default:
        if (child.textContent) {
          inlines.push({
            kind: 'text',
            text: child.textContent,
            marks: buildMarks(child.marks),
          });
        }
    }
  });

  return inlines;
}

function buildMarks(marks: readonly Mark[]): ExportMark[] {
  return marks
    .map((mark) => {
      switch (mark.type.name) {
        case 'bold':
          return { kind: 'bold' } as const;
        case 'italic':
          return { kind: 'italic' } as const;
        case 'strike':
          return { kind: 'strike' } as const;
        case 'code':
          return { kind: 'code' } as const;
        case 'highlight':
          return { kind: 'highlight' } as const;
        case 'link':
          return {
            kind: 'link',
            href: typeof mark.attrs.href === 'string' ? mark.attrs.href : '',
            title: typeof mark.attrs.title === 'string' ? mark.attrs.title : null,
          } as const;
        case 'superscript':
          return { kind: 'superscript' } as const;
        case 'subscript':
          return { kind: 'subscript' } as const;
        case 'abbr':
          return {
            kind: 'abbr',
            title: typeof mark.attrs.title === 'string' ? mark.attrs.title : '',
          } as const;
        default:
          return null;
      }
    })
    .filter((mark): mark is ExportMark => mark !== null);
}

function parseFrontmatter(raw: string): Record<string, ExportFrontmatterValue> {
  const result: Record<string, ExportFrontmatterValue> = {};
  let currentListKey: string | null = null;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim() || line.trimStart().startsWith('#')) {
      continue;
    }

    const listMatch = line.match(/^\s*-\s+(.*)$/);
    if (listMatch && currentListKey) {
      const currentValue = result[currentListKey];
      const nextItem = normalizeFrontmatterScalar(listMatch[1]);
      if (Array.isArray(currentValue)) {
        currentValue.push(nextItem);
      } else {
        result[currentListKey] = [nextItem];
      }
      continue;
    }

    currentListKey = null;
    const separatorIndex = line.indexOf(':');
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim().toLowerCase();
    const value = line.slice(separatorIndex + 1).trim();
    if (!key) {
      continue;
    }

    if (!value) {
      result[key] = '';
      currentListKey = key;
      continue;
    }

    const inlineListMatch = value.match(/^\[(.*)\]$/);
    if (inlineListMatch) {
      result[key] = inlineListMatch[1]
        .split(',')
        .map((item) => normalizeFrontmatterScalar(item))
        .filter(Boolean);
      continue;
    }

    result[key] = normalizeFrontmatterScalar(value);
  }

  return result;
}

function normalizeFrontmatterScalar(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, '');
}
