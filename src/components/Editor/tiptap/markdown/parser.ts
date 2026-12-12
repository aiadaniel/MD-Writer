/**
 * Markdown → ProseMirror Document 解析器
 *
 * 使用 markdown-it 解析 markdown 文本，转换为 ProseMirror 文档节点。
 * 基于 prosemirror-markdown 的 MarkdownParser 模式，但自定义 token 映射以支持 GFM 扩展。
 */
import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import { Mark } from '@tiptap/pm/model';
import type { Schema, Node as PMNode, MarkType, NodeType } from '@tiptap/pm/model';

// markdown-it 插件
import markdownItTaskLists from 'markdown-it-task-lists';
import markdownItDeflist from 'markdown-it-deflist';
import markdownItMark from 'markdown-it-mark';
import markdownItSub from 'markdown-it-sub';
import markdownItSup from 'markdown-it-sup';
import markdownItTexmath from 'markdown-it-texmath';
import katex from 'katex';
import {
  getPluginFenceHandlers,
  getPluginInlineInterceptors,
  getPluginPreprocessors,
  getPluginTokenHandlers,
  getPluginTokenInterceptors,
} from './plugins';
import {
  beginTableWidths,
  clearTableWidths,
  nextCellWidth,
} from './plugins/table-width';
import {
  beginTableMerge,
  clearTableMerge,
  nextCellMerge,
  nextTableRow,
} from './plugins/table-merge';

// ── markdown-it 实例 ───────────────────────────────────────────

function createMarkdownIt(): MarkdownIt {
  const md = new MarkdownIt('commonmark', { html: false, linkify: false })
    .enable(['table', 'strikethrough']);

  md.use(markdownItTaskLists, { enabled: true, label: false });
  md.use(markdownItDeflist);
  md.use(markdownItMark);
  md.use(markdownItSub);
  md.use(markdownItSup);
  md.use(markdownItTexmath, {
    engine: katex,
    delimiters: 'dollars',
    katexOptions: { throwOnError: false },
  });

  return md;
}

// ── Token → PM 节点映射 ────────────────────────────────────────

interface StackItem {
  type: NodeType;
  attrs: Record<string, unknown>;
  content: PMNode[];
  marks: readonly Mark[];
}

export class MarkdownParseState {
  schema: Schema;
  stack: StackItem[];
  marks: readonly Mark[];
  pluginData: Record<string, unknown>;

  constructor(schema: Schema, pluginData: Record<string, unknown> = {}) {
    this.schema = schema;
    this.stack = [{ type: schema.nodes.doc, attrs: {}, content: [], marks: Mark.none }];
    this.marks = Mark.none;
    this.pluginData = pluginData;
  }

  get top(): StackItem {
    return this.stack[this.stack.length - 1];
  }

  addText(text: string) {
    if (!text) return;
    const top = this.top;
    const nodes = top.content;
    const last = nodes[nodes.length - 1];
    const textNode = this.schema.text(text, this.marks);
    if (last?.isText && Mark.sameSet(last.marks, textNode.marks)) {
      nodes[nodes.length - 1] = this.schema.text(last.text! + text, this.marks);
    } else {
      nodes.push(textNode);
    }
  }

  openMark(markType: MarkType, attrs?: Record<string, unknown>) {
    this.marks = markType.create(attrs).addToSet(this.marks);
  }

  closeMark(markType: MarkType) {
    this.marks = markType.removeFromSet(this.marks);
  }

  openNode(type: NodeType, attrs: Record<string, unknown> = {}) {
    this.stack.push({ type, attrs, content: [], marks: Mark.none });
  }

  closeNode(): PMNode {
    const item = this.stack.pop()!;
    const node = item.type.createAndFill(item.attrs, item.content, this.marks);
    if (!node) {
      // 兜底：创建空段落
      return this.schema.nodes.paragraph.create();
    }
    this.top.content.push(node);
    return node;
  }

  addNode(type: NodeType, attrs: Record<string, unknown> = {}, content?: PMNode[]) {
    const node = type.createAndFill(attrs, content);
    if (node) this.top.content.push(node);
    return node;
  }

  buildDoc(): PMNode {
    while (this.stack.length > 1) this.closeNode();
    return this.top.type.createAndFill(this.top.attrs, this.top.content) || this.schema.nodes.doc.create();
  }
}

// ── Token 处理器 ────────────────────��───────────────────────────

export type TokenHandler = (
  state: MarkdownParseState,
  token: Token,
  tokens: Token[],
  index: number,
) => void;

function getTokenHandlers(schema: Schema): Record<string, TokenHandler> {
  const handlers: Record<string, TokenHandler> = {};
  const fenceHandlers = getPluginFenceHandlers(schema);
  const inlineInterceptors = getPluginInlineInterceptors(schema);

  // ── 块级节点 ──

  handlers.paragraph_open = (state) => {
    state.openNode(schema.nodes.paragraph);
  };
  handlers.paragraph_close = (state) => {
    state.closeNode();
  };

  handlers.heading_open = (state, token) => {
    const level = parseInt(token.tag.slice(1));
    state.openNode(schema.nodes.heading, { level });
  };
  handlers.heading_close = (state) => {
    state.closeNode();
  };

  handlers.blockquote_open = (state) => {
    state.openNode(schema.nodes.blockquote);
  };
  handlers.blockquote_close = (state) => {
    state.closeNode();
  };

  handlers.bullet_list_open = (state) => {
    state.openNode(schema.nodes.bulletList);
  };
  handlers.bullet_list_close = (state) => {
    state.closeNode();
  };

  handlers.ordered_list_open = (state, token) => {
    const start = token.attrGet('start');
    state.openNode(schema.nodes.orderedList, { start: start ? parseInt(start) : 1 });
  };
  handlers.ordered_list_close = (state) => {
    state.closeNode();
  };

  handlers.list_item_open = (state, token) => {
    // 检测是否是任务列表项
    // markdown-it-task-lists 会在 token 的 children 中产生 checkbox
    const isTask = token.attrGet('class')?.includes('task-list-item') ?? false;
    if (isTask) {
      const checked = token.attrGet('class')?.includes('checked') ?? false;
      state.openNode(schema.nodes.taskItem, { checked });
    } else {
      state.openNode(schema.nodes.listItem);
    }
  };
  handlers.list_item_close = (state) => {
    state.closeNode();
  };

  handlers.code_block = (state, token) => {
    state.addNode(schema.nodes.codeBlock, { language: null }, [
      schema.text(token.content.replace(/\n$/, '') || ' '),
    ]);
  };

  handlers.fence = (state, token) => {
    const lang = token.info?.trim()?.toLowerCase() || null;
    const content = token.content.replace(/\n$/, '');

    for (const handler of fenceHandlers) {
      if (handler(state, token, lang, content)) {
        return;
      }
    }

    state.addNode(schema.nodes.codeBlock, { language: lang }, content ? [schema.text(content)] : undefined);
  };

  handlers.hr = (state) => {
    state.addNode(schema.nodes.horizontalRule);
  };

  // ── 表格 ──

  /**
   * markdown-it 给带对齐的表格单元格输出 `style="text-align:left|center|right"`，
   * 分隔行 `| :--- | :---: | ---: |` 会让该列每一个 th/td 都带上对应 style。
   * 把列对齐写到每个单元格的 align 属性上（列级语义由序列化器读表头行还原）。
   */
  const cellAlignAttrs = (token: Token): Record<string, unknown> => {
    const style = token.attrGet('style') || '';
    const match = /text-align\s*:\s*(left|center|right)/.exec(style);
    return match ? { align: match[1] } : {};
  };

  handlers.table_open = (state) => {
    beginTableWidths(state);
    beginTableMerge(state);
    state.openNode(schema.nodes.table);
  };
  handlers.table_close = (state) => {
    clearTableWidths(state);
    clearTableMerge(state);
    state.closeNode();
  };

  handlers.thead_open = () => { /* skip, rows handled directly */ };
  handlers.thead_close = () => {};
  handlers.tbody_open = () => {};
  handlers.tbody_close = () => {};

  handlers.tr_open = (state) => {
    nextTableRow(state);
    state.openNode(schema.nodes.tableRow);
  };
  handlers.tr_close = (state) => {
    // 空行（rowspan 覆盖整行时）不能走 closeNode/createAndFill——它会自动补
    // 一个占位单元格；直接用 create 保留空行（与官方 mergeCells 的行变短一致）
    const item = state.stack.pop()!;
    state.top.content.push(item.type.create(item.attrs, item.content));
  };

  /**
   * 覆盖格（合并区域内非起始格）不建节点：markdown 正文保持标准矩形网格，
   * ProseMirror 文档按官方 mergeCells 语义变短（行变短，渲染由 rowspan 跨行）。
   * 覆盖格内的 inline token 由 tableMerge 插件的 tokenInterceptor 统一跳过。
   */
  const recordCoveredWidth = (state: MarkdownParseState, width: number[] | null) => {
    if (!width || !width.length) return;
    const row = state.top;
    const lastIdx = row.content.length - 1;
    const last = row.content[lastIdx];
    if (
      last &&
      (last.type.name === 'tableHeader' || last.type.name === 'tableCell') &&
      (last.attrs.colspan ?? 1) > 1
    ) {
      // 合并跨列：覆盖格的列宽记到起始格（colwidth 数组按跨列展开，
      // 序列化时按网格列还原，保证往返保真）。节点不可变，重建替换。
      const cw = Array.isArray(last.attrs.colwidth) ? [...last.attrs.colwidth] : [];
      cw.push(width[0]);
      row.content[lastIdx] = last.type.create(
        { ...last.attrs, colwidth: cw },
        last.content,
      );
    }
  };

  handlers.th_open = (state, token) => {
    const width = nextCellWidth(state); // 覆盖格也要消费宽度游标，保持对齐
    const merge = nextCellMerge(state);
    if (merge?.covered) {
      recordCoveredWidth(state, width);
      state.pluginData.skipCoveredCell = true;
      return;
    }
    state.openNode(
      schema.nodes.tableHeader,
      {
        ...cellAlignAttrs(token),
        ...(width ? { colwidth: width } : {}),
        ...(merge ? { colspan: merge.colspan, rowspan: merge.rowspan } : {}),
      },
    );
    state.openNode(schema.nodes.paragraph);
  };
  handlers.th_close = (state) => {
    if (state.pluginData.skipCoveredCell) {
      state.pluginData.skipCoveredCell = false;
      return;
    }
    state.closeNode(); // paragraph
    state.closeNode(); // tableHeader
  };

  handlers.td_open = (state, token) => {
    const width = nextCellWidth(state);
    const merge = nextCellMerge(state);
    if (merge?.covered) {
      recordCoveredWidth(state, width);
      state.pluginData.skipCoveredCell = true;
      return;
    }
    state.openNode(
      schema.nodes.tableCell,
      {
        ...cellAlignAttrs(token),
        ...(width ? { colwidth: width } : {}),
        ...(merge ? { colspan: merge.colspan, rowspan: merge.rowspan } : {}),
      },
    );
    state.openNode(schema.nodes.paragraph);
  };
  handlers.td_close = (state) => {
    if (state.pluginData.skipCoveredCell) {
      state.pluginData.skipCoveredCell = false;
      return;
    }
    state.closeNode(); // paragraph
    state.closeNode(); // tableCell
  };

  // ── 图片 ──

  handlers.image = (state, token) => {
    const rawSrc = token.attrGet('src') || '';
    const alt = token.content || token.children?.map(t => t.content).join('') || '';
    const title = token.attrGet('title') || null;
    // 从 URL fragment 解析编辑器宽/高（#width=N&height=M），剥离后作为真实 src。
    // 标准查看器会忽略 fragment，因此不影响其它渲染器。
    let src = rawSrc;
    let width: number | null = null;
    let height: number | null = null;
    const hashIndex = rawSrc.indexOf('#');
    if (hashIndex >= 0) {
      src = rawSrc.slice(0, hashIndex);
      const fragment = rawSrc.slice(hashIndex + 1);
      const widthMatch = fragment.match(/(?:^|&)width=(\d+)/);
      const heightMatch = fragment.match(/(?:^|&)height=(\d+)/);
      if (widthMatch) width = Number(widthMatch[1]);
      if (heightMatch) height = Number(heightMatch[1]);
    }
    state.addNode(schema.nodes.image, {
      src,
      alt,
      title,
      width: width && width > 0 ? width : null,
      height: height && height > 0 ? height : null,
    });
  };

  // ── 行内标记 ──

  handlers.em_open = (state) => {
    state.openMark(schema.marks.italic);
  };
  handlers.em_close = (state) => {
    state.closeMark(schema.marks.italic);
  };

  handlers.strong_open = (state) => {
    state.openMark(schema.marks.bold);
  };
  handlers.strong_close = (state) => {
    state.closeMark(schema.marks.bold);
  };

  handlers.s_open = (state) => {
    state.openMark(schema.marks.strike);
  };
  handlers.s_close = (state) => {
    state.closeMark(schema.marks.strike);
  };

  handlers.code_inline = (state, token) => {
    state.openMark(schema.marks.code);
    state.addText(token.content);
    state.closeMark(schema.marks.code);
  };

  handlers.link_open = (state, token) => {
    const href = token.attrGet('href') || '';
    const title = token.attrGet('title') || null;
    state.openMark(schema.marks.link, { href, target: null, title });
  };
  handlers.link_close = (state) => {
    state.closeMark(schema.marks.link);
  };

  // highlight (==text==)
  handlers.mark_open = (state) => {
    state.openMark(schema.marks.highlight);
  };
  handlers.mark_close = (state) => {
    state.closeMark(schema.marks.highlight);
  };

  // superscript (^text^)
  if (schema.marks.superscript) {
    handlers.sup_open = (state) => {
      state.openMark(schema.marks.superscript);
    };
    handlers.sup_close = (state) => {
      state.closeMark(schema.marks.superscript);
    };
  }

  // subscript (~text~)
  if (schema.marks.subscript) {
    handlers.sub_open = (state) => {
      state.openMark(schema.marks.subscript);
    };
    handlers.sub_close = (state) => {
      state.closeMark(schema.marks.subscript);
    };
  }

  // ── 文本和硬换行 ──

  handlers.text = (state, token) => {
    state.addText(token.content);
  };

  handlers.inline = (state, token) => {
    if (token.children) {
      for (let i = 0; i < token.children.length; i++) {
        const child = token.children[i];
        // 插件行内占位拦截（如脚注引用注释 → footnoteRef 节点）
        if (inlineInterceptors.some((ic) => ic(state, child))) {
          continue;
        }
        const handler = handlers[child.type];
        if (handler) {
          handler(state, child, token.children!, i);
        } else if (child.type === 'text') {
          state.addText(child.content);
        }
        // 跳过 checkbox input（markdown-it-task-lists 的产物）
      }
    }
  };

  handlers.softbreak = (state) => {
    state.addText('\n');
  };

  handlers.hardbreak = (state) => {
    state.addNode(schema.nodes.hardBreak);
  };

  // ── HTML 块（忽略） ──
  handlers.html_block = () => {};
  handlers.html_inline = (state, token) => {
    // 跳过 task-lists 插件生成的 <input> 标签
    if (token.content.includes('type="checkbox"')) return;
    if (/^<br\s*\/?>$/i.test(token.content.trim())) {
      state.addNode(schema.nodes.hardBreak);
      return;
    }
    state.addText(token.content);
  };

  Object.assign(handlers, getPluginTokenHandlers(schema));

  return handlers;
}

// ── 关闭围栏容错 ────────────────────────────────────────────────
//
// 标准 Markdown 要求结束的 ``` 独占一行（行首起、行尾仅允许空白）。
// 若用户把内容写在了关闭围栏同一行（如 `Y.-5``` `），markdown-it 会认为
// 代码块从未结束，从而吞掉后续所有内容，导致显示/大纲等全部错乱。
// 这里在解析前把行尾的围栏序列拆到独立的一行，使前面的内容作为代码保留。
function normalizeClosingFences(content: string): string {
  // 仅匹配「同一行内」尾部带内容的关闭围栏（空格/制表符可跨，但不能跨行）。
  // 把行尾的围栏序列拆到独立一行，使前面的内容作为代码保留。
  return content.replace(/^(?![ \t]*`{3,})([^\n`]*\S)[ \t]*(`{3,})[ \t]*$/gm, '$1\n$2');
}

// ── 解析入口 ──────────────────────────��──────────────────────────

const md = createMarkdownIt();

export function parseMarkdown(schema: Schema, content: string): PMNode {
  if (!content || !content.trim()) {
    return schema.nodes.doc.create(null, [schema.nodes.paragraph.create()]);
  }

  const pluginData: Record<string, unknown> = {};
  const state = new MarkdownParseState(schema, pluginData);

  const preprocessors = getPluginPreprocessors(schema);
  const preprocessResults = preprocessors.map((preprocessor) => {
    const result = preprocessor.preprocess({ content });
    content = result.content;
    pluginData[preprocessor.name] = result.data;
    return { preprocessor, data: result.data };
  });

  for (const result of preprocessResults) {
    if (result.preprocessor.beforeParse && result.data !== undefined) {
      result.preprocessor.beforeParse(state, result.data);
    }
  }

  // 1. 用 markdown-it 解析主体内容
  content = normalizeClosingFences(content);
  const tokens = md.parse(content, {});
  const handlers = getTokenHandlers(schema);
  const tokenInterceptors = getPluginTokenInterceptors(schema);

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];

    if (tokenInterceptors.some((interceptor) => interceptor(state, token, tokens, i))) {
      continue;
    }

    const handler = handlers[token.type];
    if (handler) {
      handler(state, token, tokens, i);
    }
  }

  return state.buildDoc();
}
