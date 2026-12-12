/**
 * 表格单元格合并（Markdown 往返保真）
 *
 * 标准 Markdown 无单元格合并语法。为保证往返保真且**不影响其它 Markdown
 * 编辑器的表格显示**，沿用列宽插件的做法：合并信息以 HTML 注释占位记录在
 * 表格前一行，解析时回填到单元格属性，序列化时写回注释。
 *
 *   <!-- md-writer-merge: 0,0,2,1;1,0,1,2 -->
 *   | A+B | C |
 *   | --- | --- |
 *   | D   | E |
 *   | F   | G |
 *
 * 每个区域 `row,col,colspan,rowspan`（0-based），分号分隔。其它编辑器看到
 * 注释即忽略，表格本身是标准 GFM 矩形表格：合并区域表现为「起始格有内容、
 * 覆盖格为空」，渲染为普通表格，不破坏显示。
 *
 * ProseMirror 侧与官方 mergeCells 一致：起始格带 colspan/rowspan，被覆盖格
 * **从文档中删除**（行变短，渲染由 rowspan 自然跨行）。保留 covered 节点会
 * 让 TableMap 报 missing，被 tableEditing 的 fixTables 判定为畸形表格而改写
 * 文档。解析时 preprocessor 把覆盖格单元格从表格行中删掉，序列化时再按
 * rowspan/colspan 展开为矩形写回。
 */
import type { Schema } from '@tiptap/pm/model';
import type { MarkdownParseState } from '../parser';
import type { MarkdownSyntaxPlugin, Preprocessor } from './index';

export const MERGE_PLACEHOLDER = 'md-writer-merge';
const MERGE_RE = /^[ \t]*<!--\s*md-writer-merge:\s*([0-9,\s;]+?)\s*-->[ \t]*$/i;

/** 一个合并区域：[row, col, colspan, rowspan] */
export type MergeRegion = [number, number, number, number];

interface TableMergeData {
  regions: MergeRegion[][];
  cursor: number;
  row: number;
  col: number;
}

function data(state: MarkdownParseState): TableMergeData {
  if (!state.pluginData.tableMerge) {
    state.pluginData.tableMerge = { regions: [], cursor: -1, row: 0, col: 0 };
  }
  return state.pluginData.tableMerge as TableMergeData;
}

/** 解析合并注释体：`0,0,2,1;1,0,1,2` → 区域数组。非法片段跳过。 */
function parseMergeBody(body: string): MergeRegion[] {
  const regions: MergeRegion[] = [];
  for (const part of body.split(';')) {
    const nums = part.split(',').map((v) => parseInt(v.trim(), 10));
    if (
      nums.length === 4 &&
      nums.every((n) => Number.isFinite(n) && n >= 0) &&
      nums[2] >= 1 &&
      nums[3] >= 1
    ) {
      regions.push([nums[0], nums[1], nums[2], nums[3]]);
    }
  }
  return regions;
}

export function tableMergePreprocessor(schema: Schema): Preprocessor<TableMergeData> | null {
  if (!schema.nodes.tableCell) return null;
  return {
    name: 'tableMerge',
    preprocess({ content }) {
      const regions: MergeRegion[][] = [];
      const lines = content.split('\n').map((line) => {
        const match = MERGE_RE.exec(line);
        if (!match) return line;
        regions.push(parseMergeBody(match[1]));
        return '';
      });
      return { content: lines.join('\n'), data: { regions, cursor: -1, row: 0, col: 0 } };
    },
  };
}

/** 进入一张表格：指向下一组合并区域，行/列号归零（行号 -1，首行 tr_open 时归 0）。 */
export function beginTableMerge(state: MarkdownParseState): void {
  const store = data(state);
  store.cursor += 1;
  store.row = -1;
  store.col = 0;
}

/** 进入新的一行：行号 +1，列号归零。 */
export function nextTableRow(state: MarkdownParseState): void {
  data(state).row += 1;
  data(state).col = 0;
}

/**
 * 当前单元格的合并属性。返回 null 表示无合并（普通格）。
 * 起始格返回 { colspan, rowspan, covered: false }；覆盖格返回
 * { colspan: 1, rowspan: 1, covered: true }——解析时不建节点（行变短）。
 * 调用前 col 已指向当前格；调用后 col +1。
 */
export function nextCellMerge(state: MarkdownParseState): {
  colspan: number;
  rowspan: number;
  covered: boolean;
} | null {
  const store = data(state);
  const r = store.row;
  const c = store.col;
  store.col += 1;

  const regions = store.regions[store.cursor] ?? [];
  // 起始格：区域左上角
  for (const [rr, cc, colspan, rowspan] of regions) {
    if (rr === r && cc === c) {
      return { colspan, rowspan, covered: false };
    }
  }
  // 覆盖格：落在某区域内但非起始格
  for (const [rr, cc, colspan, rowspan] of regions) {
    if (r >= rr && r < rr + rowspan && c >= cc && c < cc + colspan) {
      return { colspan: 1, rowspan: 1, covered: true };
    }
  }
  return null;
}

export function clearTableMerge(state: MarkdownParseState): void {
  data(state).col = 0;
}

/**
 * 生成表格前置合并注释。遍历表格行/单元格，收集所有 colspan>1 或 rowspan>1
 * 的起始格。无合并返回空串。用结构化类型避免依赖具体 PMNode 类型，便于纯函数单测。
 */
export function tableMergeComment(
  rows: Array<Array<{ colspan?: unknown; rowspan?: unknown }>>,
): string {
  const parts: string[] = [];
  rows.forEach((cells, r) => {
    cells.forEach((cell, c) => {
      const colspan =
        typeof cell.colspan === 'number' && cell.colspan > 1 ? cell.colspan : 1;
      const rowspan =
        typeof cell.rowspan === 'number' && cell.rowspan > 1 ? cell.rowspan : 1;
      if (colspan > 1 || rowspan > 1) {
        parts.push(`${r},${c},${colspan},${rowspan}`);
      }
    });
  });
  if (parts.length === 0) return '';
  return `<!-- ${MERGE_PLACEHOLDER}: ${parts.join(';')} -->\n`;
}

export const tableMergeMarkdownPlugin: MarkdownSyntaxPlugin = {
  name: 'tableMerge',
  preprocessor: tableMergePreprocessor,
  /**
   * 覆盖格 token 拦截：th_open/td_open 处理器检测到覆盖格后设置
   * skipCoveredCell 标志，此拦截器跳过覆盖格内的 inline 内容 token，
   * 并在 th_close/td_close 处复位标志（处理器本身也做了同样的跳过，
   * 拦截器兜住 inline，避免文本被加进 row 节点）。
   */
  tokenInterceptor: (schema) => {
    if (!schema.nodes.tableCell) return null;
    return (state, token) => {
      if (!state.pluginData.skipCoveredCell) return false;
      if (token.type === 'th_close' || token.type === 'td_close') {
        state.pluginData.skipCoveredCell = false;
      }
      return true;
    };
  },
};
