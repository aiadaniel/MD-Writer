/**
 * 统一 Markdown 输入引擎
 *
 * 编辑器走纯 WYSIWYG：markdown 标记输入即转换为真实 marks/节点，不以字面文本停留。
 * 行内标记（bold/italic/strike/code/highlight/sup/sub）与标题（heading）的转换，
 * 全部由**这一个**插件、**一份** composition 状态驱动，杜绝多插件抢 composition
 * 状态的竞态（这正是历史上行内标记在 IME 下失效的根因）。
 *
 * 五类转换：
 *
 *   1. 行内标记 —— 路径 A：StarterKit/Highlight/sub-sup/wikilink 各自的原生
 *      input rules 负责非 IME 即时转换；路径 B：本插件在非 composition 的文档变更后、
 *      以及 compositionend 收尾时扫描光标前文本兜底转换（覆盖「标记被 IME 一次性提交」）。
 *
 *   2. 标题（pending heading）—— 输入 `# 文字` 时段落保持 paragraph、用 CSS 装饰
 *      模拟标题外观；等输入稳定（非 composition、settle 之后）再转换为真正的 heading。
 *      绝不在空 heading 上让 IME composition 发生，从根本上规避 readDOMChange 错位。
 *
 *   3. 列表（pending list）—— 同 2：`1. ` / `- ` 后段落保留字面前缀，输入稳定后
 *      才转成真正的 orderedList/bulletList。StarterKit 的列表 input rules 已在
 *      editor-extensions.ts 中清空，否则会立即生成空 listItem，成为 IME 错位的温床。
 *
 *   4. 定义列表（pending definition list）—— 同 2/3：`术语` 之后的 `: 内容` 段落
 *      先保留字面 `: ` 前缀，输入稳定后才一次转成 dl > dt + dd。因 `: ` 是从属标记，
 *      必须向上配最近的术语段落，故用 replaceWith 重建三个节点而非单独 wrap。
 *
 *   5. 块级 —— 数学块（$$）、Mermaid（```mermaid）的 input rules。
 *
 *   6. 代码块围栏（pending code fence）—— 输入 ``` / ~~~ + 空格或回车时，
 *      段落先保留字面前缀（同 heading/list 的 IME 安全策略），输入稳定后
 *      把 prefix 删掉并 setBlockType 成 codeBlock，语言标识写入 language attr。
 *      转换必须走这里而非 CodeBlockLowlight 自带 input rule：后者只有
 *      handleTextInput 一条路径，compositionend 上屏的围栏永远不会触发。
 */
import { Extension, InputRule } from '@tiptap/vue-3';
import { inputRegex as highlightInputRegex } from '@tiptap/extension-highlight';
import {
  starInputRegex as boldStarInputRegex,
  underscoreInputRegex as boldUnderscoreInputRegex,
} from '@tiptap/extension-bold';
import {
  starInputRegex as italicStarInputRegex,
  underscoreInputRegex as italicUnderscoreInputRegex,
} from '@tiptap/extension-italic';
import { inputRegex as strikeInputRegex } from '@tiptap/extension-strike';
import { inputRegexMatch as codeInputRegexMatch } from '@tiptap/extension-code';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import type { MarkType, Node as PMNode, NodeType } from '@tiptap/pm/model';
import { applyAbbrMarks } from './abbreviation';

// 输入法上屏后等待 DOM/composition 稳定再扫描的延迟（毫秒）。
const IME_SETTLE_DELAY_MS = 50;
// 非 IME 文本输入后，等待停顿再把 pending heading 转成真正 heading 的延迟（毫秒）。
const TEXT_SETTLE_DELAY_MS = 300;
const HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const;
const markdownInputPluginKey = new PluginKey<MarkdownInputState>('markdownInput');

type MarkdownInputState = {
  composing: boolean;
  forceCheck: boolean;
  suppressUntil: number;
};

type PendingHeading = {
  level: number;
  paragraphPos: number;
  prefixLength: number;
};

type Matcher =
  RegExp | ((text: string) => { index: number; text: string; replaceWith?: string } | null);

type InlineMarkCandidate = {
  name: string;
  finder: Matcher;
};

type InlineMatch = {
  markType: MarkType;
  fullStart: number;
  fullEnd: number;
  openingStart: number;
  innerStart: number;
  innerText: string;
};

const inlineMarkCandidates: InlineMarkCandidate[] = [
  { name: 'code', finder: codeInputRegexMatch },
  { name: 'bold', finder: boldStarInputRegex },
  { name: 'bold', finder: boldUnderscoreInputRegex },
  { name: 'strike', finder: strikeInputRegex },
  { name: 'highlight', finder: highlightInputRegex },
  { name: 'italic', finder: italicStarInputRegex },
  { name: 'italic', finder: italicUnderscoreInputRegex },
  { name: 'superscript', finder: /\^([^^]+)\^$/ },
  { name: 'subscript', finder: /~([^~]+)~$/ },
];

// ── pending 候选 ──────────────────────────────────────────────
//
// pending 语法（`# `、`1. `、`: `、`[^1]: `、`*[标签]: `、``` `）只可能出现在
// **用户正在编辑的顶层段落**里：输入标记后段落先保留字面前缀，输入稳定后才转成
// 真实节点（见文件头「五类转换」）。
//
// 早前这里是「扫全文档、任意深度的段落」。已解析好的正文同样可能以标记开头，
// 最典型的是目录里的 `[1. 标题](#ep1)`（链接文本以「1. 」开头，段落的
// textContent 同样以「1. 」开头）。把这样的正文当 pending 再包一层 listItem，
// 会打出非法内容：
//
//   TransformError: Invalid content for node listItem
//
// 该异常从 appendTransaction 冒泡后，整篇替换事务被打回，编辑器保持空白：
// 打开文件表现为「文档整篇空白」，编辑时表现为「这次输入被吞掉」。
//
// 因此 pending 候选必须同时满足两条：
//
//   1. **顶层段落**：包 listItem 只有在顶层才合法（列表项 / 表格单元格里包是
//      非法内容，会直接抛 TransformError）；嵌套段落早已被解析器处理过，再改写
//      它们等于破坏正文。
//   2. **前缀是字面文本**：段落的第一个子节点必须是纯文本、且以该前缀开头。
//      目录里的 `[1. 标题](#ep1)` 首个子节点是 link，段落以「1. 」开头只是
//      链接文本的巧合，不是列表标记。
//
// 定义列表 / 脚注 / 缩写本来就在顶层块之间配对（见各自的 findPending*），
// 它们的标记（`: `、`[^label]: `、`*[标签]: `）不会被链接文本伪装成。
type TopLevelBlock = { node: PMNode; pos: number };

/** 收集顶层块（doc 的直接子节点）及其绝对位置。 */
function topLevelBlocks(doc: PMNode): TopLevelBlock[] {
  const blocks: TopLevelBlock[] = [];
  doc.forEach((node, pos) => blocks.push({ node, pos }));
  return blocks;
}

/** 顶层段落——pending 候选只能落在这些段落上。 */
function topLevelParagraphs(doc: PMNode): TopLevelBlock[] {
  return topLevelBlocks(doc).filter((b) => b.node.type.name === 'paragraph');
}

/**
 * 段落开头是否是**字面文本**前缀。
 *
 * 段落的 textContent 会把链接文本也算进去：目录里的 `[1. 标题](#ep1)` 的
 * textContent 以「1. 」开头，但那不是列表标记——段落第一个子节点是 link，
 * 根本不是文本。用首个子节点判定可把两者分开。
 */
function startsWithLiteralPrefix(paragraph: PMNode, prefix: string): boolean {
  const first = paragraph.firstChild;
  if (!first?.isText) return false;
  return (first.text ?? '').startsWith(prefix);
}

// ── 块级 input rules（数学块、Mermaid）──────────────────────────

/** 输入 $$ 并换行时，创建数学公式块 */
function mathBlockInputRule() {
  return new InputRule({
    find: /^\$\$\s$/,
    handler: ({ state, range }) => {
      const mathBlockType = state.schema.nodes.mathBlock;
      if (!mathBlockType) return;
      const tr = state.tr.delete(range.from, range.to);
      tr.replaceSelectionWith(mathBlockType.create());
    },
  });
}

/** 输入 ```mermaid 并换行时，创建 Mermaid 块 */
function mermaidInputRule() {
  return new InputRule({
    find: /^```mermaid\s$/,
    handler: ({ state, range }) => {
      const mermaidBlockType = state.schema.nodes.mermaidBlock;
      if (!mermaidBlockType) return;
      const tr = state.tr.delete(range.from, range.to);
      tr.replaceSelectionWith(mermaidBlockType.create());
    },
  });
}

export const MarkdownInput = Extension.create({
  name: 'markdownInput',

  addInputRules() {
    return [mathBlockInputRule(), mermaidInputRule()];
  },

  addKeyboardShortcuts() {
    return {
      // ```lang + Enter：吃掉回车并把当前段落切成 codeBlock。
      // 放在 keymap 里（而不是只靠 appendTransaction），保证光标留在新建的
      // 代码块内、且不会多出一个空段落。
      Enter: ({ editor }) => {
        const { composing } = markdownInputPluginKey.getState(editor.state) ?? {};
        if (composing) return false;
        const tr = convertCodeFenceOnEnter(editor.state.tr, editor.state);
        if (!tr) return false;
        editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [markdownInputPlugin()];
  },
});

// 测试基建：导出插件工厂、PluginKey 与状态类型，供 IME/输入编排回归测试驱动
// 状态机（用 meta 事务模拟 compositionstart/end、用 fake timers 推进 Date.now/setTimeout）。
// 仅为可测性增加的 additive export，不改变任何运行时行为或分支。
export { markdownInputPlugin, markdownInputPluginKey };
export type { MarkdownInputState };

function markdownInputPlugin(): Plugin<MarkdownInputState> {
  return new Plugin<MarkdownInputState>({
    key: markdownInputPluginKey,

    state: {
      init() {
        return { composing: false, forceCheck: false, suppressUntil: 0 };
      },
      apply(tr, value) {
        const meta = tr.getMeta(markdownInputPluginKey) as Partial<MarkdownInputState> | undefined;
        if (!meta) {
          return { ...value, forceCheck: false };
        }
        return {
          composing: meta.composing ?? value.composing,
          forceCheck: meta.forceCheck ?? false,
          suppressUntil: meta.suppressUntil ?? value.suppressUntil,
        };
      },
    },

    view() {
      let checkTimer: number | null = null;

      function clearCheckTimer() {
        if (checkTimer == null) return;
        window.clearTimeout(checkTimer);
        checkTimer = null;
      }

      function scheduleCheck(view: EditorView, delay: number) {
        clearCheckTimer();
        checkTimer = window.setTimeout(() => {
          checkTimer = null;
          if (view.isDestroyed) return;
          setMarkdownInputState(view, {
            composing: false,
            forceCheck: true,
            suppressUntil: 0,
          });
        }, delay);
      }

      return {
        // 非 IME 文本输入后，pending heading 需要在停顿后转成真正 heading。
        // composition 路径由 compositionend 自己安排 forceCheck，这里只管非 IME。
        update(view, previousState) {
          if (view.state.doc.eq(previousState.doc)) return;

          const pluginState = markdownInputPluginKey.getState(view.state);
          if (pluginState?.composing) {
            clearCheckTimer();
            return;
          }

          if (!findPendingHeading(view.state.doc)) {
            clearCheckTimer();
            return;
          }

          const now = Date.now();
          if (pluginState && pluginState.suppressUntil > now) {
            scheduleCheck(view, pluginState.suppressUntil - now);
            return;
          }

          scheduleCheck(view, TEXT_SETTLE_DELAY_MS);
        },

        destroy() {
          clearCheckTimer();
        },
      };
    },

    props: {
      handleDOMEvents: {
        compositionstart(view) {
          setMarkdownInputState(view, {
            composing: true,
            forceCheck: false,
            suppressUntil: Number.POSITIVE_INFINITY,
          });
          return false;
        },
        compositionend(view) {
          const suppressUntil = Date.now() + IME_SETTLE_DELAY_MS;
          setMarkdownInputState(view, {
            composing: false,
            forceCheck: false,
            suppressUntil,
          });
          // 上屏后等 DOM/composition 稳定，再强制扫描一次（覆盖行内标记与标题）。
          window.setTimeout(() => {
            if (view.isDestroyed) return;
            setMarkdownInputState(view, {
              composing: false,
              forceCheck: true,
              suppressUntil: 0,
            });
          }, IME_SETTLE_DELAY_MS);
          return false;
        },
      },

      decorations(state) {
        return buildPendingHeadingDecorations(state.doc)
          .add(state.doc, buildPendingListDecorations(state.doc))
          .add(state.doc, buildPendingCodeFenceDecorations(state.doc))
          .add(state.doc, buildPendingDeflistDecorations(state.doc))
          .add(state.doc, buildPendingFootnoteDecorations(state.doc))
          .add(state.doc, buildPendingAbbreviationDecorations(state.doc));
      },
    },

    appendTransaction(transactions, oldState, newState) {
      const pluginState = markdownInputPluginKey.getState(newState);
      if (pluginState?.composing) return null;
      if (pluginState && pluginState.suppressUntil > Date.now()) return null;

      const docChanged = transactions.some((tr) => tr.docChanged);
      if (!docChanged && !pluginState?.forceCheck) return null;

      // pending 转换只是「锦上添花」的结构改写：任何一步失败都只应放弃本次转换，
      // 绝不能让异常冒泡打回用户的事务——appendTransaction 抛出的异常会让整个
      // 事务被丢弃（打开文件时整篇替换失败 → 文档整篇空白）。
      try {
        return runPendingConversions(transactions, oldState, newState, pluginState);
      } catch (error) {
        console.error('[markdownInput] pending 转换失败，已放弃本次转换', error);
        return null;
      }
    },
  });
}

/**
 * 按固定顺序跑一遍 pending 转换，返回第一个生效的事务。
 *
 * 顺序有讲究：代码围栏 → 列表 → 定义列表 → 脚注 → 缩写 → 标题 → 行内标记 →
 * 链接 → 缩写 mark 化。定义列表要在脚注/缩写之前（`: ` 前缀更窄，先被认领），
 * 标题要等 forceCheck（避免连续输入时频繁转换），缩写 mark 化要排在最后
 * （前面刚把 `*[标签]: 全称` 转成定义块，这一步才能立刻用上新的定义）。
 */
function runPendingConversions(
  transactions: readonly Transaction[],
  oldState: EditorState,
  newState: EditorState,
  pluginState: MarkdownInputState | undefined,
): Transaction | null {
  const docChanged = transactions.some((tr) => tr.docChanged);

  // 1. 空 heading 被删空 → 退回 pending heading（恢复 `# ` 前缀）。
  if (docChanged) {
    const revert = revertEmptyHeading(newState.tr, newState.doc);
    if (revert) return revert;
  }

  // 1.5 pending code fence → codeBlock：``` / ~~~ + 空格/回车后立即转换；
  //     IME 期间被 composing / suppressUntil 挡住，由 compositionend 的
  //     forceCheck 兜底，保证上屏的围栏整段落在代码块外。
  const codeFence = convertPendingCodeFence(newState.tr, newState.doc);
  if (codeFence) return codeFence;

  // 1.6 pending list → 真列表：`1. ` / `- ` 前缀后已有内容且输入稳定时转换。
  //     非 IME 走 docChanged 即时；IME 期间被 composing / suppressUntil 挡住，
  //     由 compositionend 的 forceCheck 兜底，保证上屏中文全部落在同一个列表项里。
  const list = convertPendingList(newState.tr, newState.doc);
  if (list) return list;

  // 1.7 pending definition list → dl > dt + dd：同为「前缀后有内容即转」，
  //     IME 期间被 composing / suppressUntil 挡住，由 compositionend 的
  //     forceCheck 兜底。pending 期间只有普通 paragraph，不存在空 dt/dd
  //     承载 composition，从根本上规避 readDOMChange 错位。
  const deflist = convertPendingDefinitionList(newState.tr, newState.doc);
  if (deflist) return deflist;

  // 1.8 pending footnote → footnoteBlock：段落先保留 `[^label]: ` 字面前缀，
  //     内容直接在段落里打（IME 安全），前缀后有内容且输入稳定时整体转换。
  const footnote = convertPendingFootnote(newState.tr, newState.doc);
  if (footnote) return footnote;

  // 1.9 pending abbreviation → abbreviationBlock：同 1.8，`*[标签]: ` 前缀后
  //     有内容即整体转换；IME 期间被 composing / suppressUntil 挡住。
  const abbreviation = convertPendingAbbreviation(newState.tr, newState.doc);
  if (abbreviation) return abbreviation;

  // 2. pending heading → 真正 heading：仅在 settle 之后（forceCheck）转换，
  //    避免连续输入时频繁转换、以及空 heading 上的 IME 错位。
  if (pluginState?.forceCheck) {
    const heading = convertPendingHeading(
      newState.tr,
      newState.doc,
      newState.schema.nodes.heading,
    );
    if (heading) return heading;
  }

  // 3. 行内标记：非 composition 文档变更即转换（即时），forceCheck 收尾兜底。
  const marks = convertPendingInlineMarks(newState.tr, newState);
  if (marks) return marks;

  // 4. 链接直输 [文字](url)：带 href attr，单独处理（同一兜底路径，覆盖 IME）。
  const link = convertPendingLink(newState.tr, newState);
  if (link) return link;

  // 5. 缩写引用实时 mark 化：解析链路只在打开/粘贴时包 abbr mark，打字期间
  //    不生效，用户会以为引用没生效。这里在「非 composition 的文档变更」
  //    以及 compositionend 的 forceCheck 收尾时，按当前定义把正文整词补上 /
  //    摘掉 abbr mark（与解析链路共用 findAbbrSpans 的边界规则）。
  if (newState.schema.marks.abbr) {
    const abbr = applyAbbrMarks(transactions, oldState, newState, newState.schema.marks.abbr);
    if (abbr) return abbr;
  }

  return null;
}

function setMarkdownInputState(view: EditorView, state: Partial<MarkdownInputState>) {
  view.dispatch(view.state.tr.setMeta(markdownInputPluginKey, state));
}

// ── 行内标记转换 ──────────────────────────────────────────────

function matchInlineSyntax(
  textBeforeCursor: string,
  markType: MarkType,
  finder: Matcher,
): InlineMatch | null {
  if (typeof finder === 'function') {
    const result = finder(textBeforeCursor);
    if (!result) return null;

    const innerText = result.replaceWith ?? result.text;
    if (!innerText) return null;

    return {
      markType,
      fullStart: result.index,
      fullEnd: result.index + result.text.length,
      openingStart: result.index,
      innerStart: result.index + result.text.indexOf(innerText),
      innerText,
    };
  }

  const result = finder.exec(textBeforeCursor);
  if (!result) return null;

  const innerText = result[result.length - 1];
  if (!innerText) return null;

  const fullStart = result.index ?? textBeforeCursor.length - result[0].length;
  const fullMatch = result[0];
  const leadingOffset = fullMatch.search(/\S/);

  return {
    markType,
    fullStart,
    fullEnd: fullStart + fullMatch.length,
    openingStart: fullStart + Math.max(0, leadingOffset),
    innerStart: fullStart + fullMatch.lastIndexOf(innerText),
    innerText,
  };
}

function findPendingInlineMark(state: EditorState): InlineMatch | null {
  const { selection, schema } = state;
  const { $cursor } = selection as TextSelection;
  if (!$cursor) return null;

  const parent = $cursor.parent;
  if (!parent.isTextblock || parent.type.spec.code) return null;

  const textBeforeCursor = parent.textBetween(0, $cursor.parentOffset, undefined, '￼');
  if (!textBeforeCursor) return null;

  for (const candidate of inlineMarkCandidates) {
    const markType = schema.marks[candidate.name];
    if (!markType) continue;

    const match = matchInlineSyntax(textBeforeCursor, markType, candidate.finder);
    if (match) return match;
  }

  return null;
}

export function convertPendingInlineMarks(tr: Transaction, state: EditorState): Transaction | null {
  const { selection } = state;
  const { $cursor } = selection as TextSelection;
  if (!$cursor) return null;

  const match = findPendingInlineMark(state);
  if (!match) return null;

  const parentStart = $cursor.start();
  const openingStart = parentStart + match.openingStart;
  const innerStart = parentStart + match.innerStart;
  const innerEnd = innerStart + match.innerText.length;
  const closingEnd = parentStart + match.fullEnd;

  if (match.innerText.length === 0) return null;
  if (openingStart > innerStart || innerEnd > closingEnd) return null;

  tr.delete(innerEnd, closingEnd);
  tr.delete(openingStart, innerStart);
  tr.addMark(openingStart, openingStart + match.innerText.length, match.markType.create());
  tr.removeStoredMark(match.markType);

  return tr.steps.length ? tr : null;
}

// ── 链接直输 [文字](url) ───────────────────────────────────────

// 链接文本不含 `]`/换行且非空；URL 不含空白与括号且非空；锚定在光标前文本末尾。
const linkInputRegex = /\[([^\]\n]+)\]\(([^()\s]+)\)$/;

/**
 * 光标前文本以 `[文字](url)` 结尾时，转换为 link mark（href=url）。
 *
 * 与 convertPendingInlineMarks 同构（删闭合、删开头、加 mark），但 link 带 href
 * 属性、结构特殊，故单列。非 IME 即时转换、IME 经 compositionend 的 forceCheck 兜底。
 */
export function convertPendingLink(tr: Transaction, state: EditorState): Transaction | null {
  const linkType = state.schema.marks.link;
  if (!linkType) return null;

  const { $cursor } = state.selection as TextSelection;
  if (!$cursor) return null;

  const parent = $cursor.parent;
  if (!parent.isTextblock || parent.type.spec.code) return null;

  const textBeforeCursor = parent.textBetween(0, $cursor.parentOffset, undefined, '￼');
  const match = linkInputRegex.exec(textBeforeCursor);
  if (!match) return null;

  const linkText = match[1];
  const href = match[2];
  if (!linkText || !href) return null;

  const parentStart = $cursor.start();
  const openBracketPos = parentStart + (textBeforeCursor.length - match[0].length);
  const textStart = openBracketPos + 1;
  const textEnd = textStart + linkText.length;
  const closeEnd = openBracketPos + match[0].length;

  tr.delete(textEnd, closeEnd); // 删 `](url)`
  tr.delete(openBracketPos, textStart); // 删 `[`
  tr.addMark(openBracketPos, openBracketPos + linkText.length, linkType.create({ href }));
  tr.removeStoredMark(linkType);

  return tr.steps.length ? tr : null;
}

// ── 代码块围栏（pending code fence）──────────────────────────────
//
// 输入 ``` / ~~~ + 空格或回车时，段落保留字面前缀（pending），输入稳定后删掉
// 前缀并 setBlockType 为 codeBlock。与 heading/list 同一套 IME 防御：
// composition 期间绝不转成空 codeBlock，避免 readDOMChange 把代码内容丢到块外。
// 语言标识（```js）写入 language attr，与序列化器输出 ```js 保持一致。

type PendingCodeFence = {
  paragraphPos: number;
  prefixLength: number;
  language: string | null;
  /** IME 上屏路径：围栏文本已经存在于文档中，转换时要删掉。 */
  deletePrefix: boolean;
};

// 只认行首的纯围栏（允许前置空白），语言标识限字母/数字/+-_（lowlight 的常见 id）。
// 末尾的 [ \t] 或 \n 表示用户敲了空格或回车；前缀后不能有其他内容。
const codeFenceRegex = /^([ \t]*)(`{3,}|~{3,})([a-zA-Z0-9+#_-]*)[ \t]?\n?$/;
/** 回车触发时，段落里只有裸围栏（分隔符由 Enter 提供，不落在文本里）。 */
const bareCodeFenceRegex = /^([ \t]*)(`{3,}|~{3,})([a-zA-Z0-9+#_-]*)$/;

function matchCodeFence(text: string, bare: boolean) {
  const match = (bare ? bareCodeFenceRegex : codeFenceRegex).exec(text);
  if (!match?.[2]) return null;
  // 空格路径必须等分隔符真正敲进来才转换，否则刚打完 ``` 就会被切成空代码块，
  // 随后敲的空格会留在代码块里（变成 ```\n \n```）。
  if (!bare && !/[ \t\n]$/.test(match[0])) return null;
  return match;
}

/**
 * 找顶层段落里的 pending 代码围栏。
 *
 * 只认顶层段落：嵌套在列表项 / 表格单元里的围栏是已解析正文，改写它会破坏
 * 内容（围栏前缀会被删掉）。
 */
function findPendingCodeFence(doc: PMNode): PendingCodeFence | null {
  if (!doc.type.schema.nodes.codeBlock) return null;

  for (const { node, pos } of topLevelParagraphs(doc)) {
    const match = matchCodeFence(node.textContent, false);
    if (!match) continue;

    // 围栏与语言必须是刚输入的纯文本，不能带 mark（避免误伤行内代码等）。
    if (node.childCount !== 1 || !node.firstChild?.isText) continue;

    // ```mermaid 由专门的 input rule 处理。
    if (match[3]?.toLowerCase() === 'mermaid') continue;

    return {
      paragraphPos: pos,
      prefixLength: match[0].length,
      language: match[3] || null,
      deletePrefix: true,
    };
  }
  return null;
}

/** 删除残留的围栏文本（如有），再把该段落切成 codeBlock。 */
function applyCodeFence(tr: Transaction, doc: PMNode, pos: number, pending: PendingCodeFence) {
  const codeBlockType = doc.type.schema.nodes.codeBlock;
  const contentPos = pos + 1;
  if (pending.deletePrefix && pending.prefixLength > 0) {
    tr.delete(contentPos, contentPos + pending.prefixLength);
  }
  tr.setBlockType(contentPos, contentPos, codeBlockType, { language: pending.language });
  tr.setSelection(TextSelection.near(tr.doc.resolve(pos)));
}

/**
 * 把 pending 的 ` ```lang ` 段落转成 codeBlock。
 * 导出供单测直接驱动；运行时只经 appendTransaction 调用（外层已有 composing /
 * suppressUntil 闸门与 compositionend 的 forceCheck 兜底）。
 */
export function convertPendingCodeFence(tr: Transaction, doc: PMNode): Transaction | null {
  const pending = findPendingCodeFence(doc);
  if (!pending) return null;
  applyCodeFence(tr, doc, pending.paragraphPos, pending);
  return tr.docChanged ? tr : null;
}

/** Enter 键路径：光标段落裸围栏时直接转换并吃掉回车，不生成多余空段落。 */
export function convertCodeFenceOnEnter(tr: Transaction, state: EditorState): Transaction | null {
  const { $cursor } = state.selection as TextSelection;
  if (!$cursor || $cursor.parent.type.name !== 'paragraph') return null;
  if ($cursor.parent.childCount !== 1 || !$cursor.parent.firstChild?.isText) return null;

  const match = matchCodeFence($cursor.parent.textContent, true);
  if (!match || match[3]?.toLowerCase() === 'mermaid') return null;

  const pending: PendingCodeFence = {
    paragraphPos: $cursor.before(),
    prefixLength: match[0].length,
    language: match[3] || null,
    deletePrefix: true,
  };
  applyCodeFence(tr, state.doc, pending.paragraphPos, pending);
  return tr.docChanged ? tr : null;
}

function buildPendingCodeFenceDecorations(doc: PMNode): Decoration[] {
  const decorations: Decoration[] = [];
  for (const { node, pos } of topLevelParagraphs(doc)) {
    const match = matchCodeFence(node.textContent, false);
    if (!match) continue;
    decorations.push(
      Decoration.inline(pos + 1, pos + 1 + match[0].length, {
        class: 'mk-pending-code-fence-prefix',
      }),
    );
    break;
  }
  return decorations;
}

// ── 标题（pending heading）转换 ────────────────────────────────

/**
 * 找顶层段落里的 pending 标题。
 *
 * 只认顶层段落 + 字面前缀：嵌套段落早已被解析器处理过（真 heading），改写它们
 * 等于破坏正文；目录里的 `[# 标题](#a)` 以「# 」开头只是链接文本的巧合。
 */
function findPendingHeading(doc: PMNode): PendingHeading | null {
  for (const { node, pos } of topLevelParagraphs(doc)) {
    const match = /^(#{1,6})\s\S/.exec(node.textContent);
    if (!match) continue;

    // 前缀必须是字面文本，而不是链接文本。
    if (!startsWithLiteralPrefix(node, `${match[1]} `)) continue;

    return {
      level: match[1].length,
      paragraphPos: pos,
      prefixLength: match[1].length + 1,
    };
  }

  return null;
}

/**
 * 空 heading 被删空时，转回 paragraph 并恢复 `# ` 前缀，让 pending 机制重新接管，
 * 规避空 heading 上的 IME composition 错位。
 */
export function revertEmptyHeading(tr: Transaction, doc: PMNode): Transaction | null {
  let result: Transaction | null = null;

  // 只看顶层块：正文里本来就有空标题时，打开文档不应把它改写掉。
  for (const { node, pos } of topLevelBlocks(doc)) {
    if (node.type.name !== 'heading') continue;
    if (node.content.size > 0) continue;

    const level = node.attrs.level as number;
    if (!HEADING_LEVELS.includes(level as (typeof HEADING_LEVELS)[number])) continue;

    const prefix = '#'.repeat(level) + ' ';
    const paragraphType = doc.type.schema.nodes.paragraph;
    if (!paragraphType) continue;

    tr.setBlockType(pos, pos + node.nodeSize, paragraphType);
    tr.insertText(prefix, pos + 1);

    result = tr.docChanged ? tr : null;
    break;
  }

  return result;
}

export function convertPendingHeading(
  tr: Transaction,
  doc: PMNode,
  headingType: NodeType | undefined,
): Transaction | null {
  if (!headingType) return null;

  const pending = findPendingHeading(doc);
  if (!pending || !HEADING_LEVELS.includes(pending.level as (typeof HEADING_LEVELS)[number])) {
    return null;
  }

  const contentPos = pending.paragraphPos + 1;

  tr.delete(contentPos, contentPos + pending.prefixLength);
  tr.setBlockType(contentPos, contentPos, headingType, { level: pending.level });

  return tr.docChanged ? tr : null;
}

function buildPendingHeadingDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];

  for (const { node, pos } of topLevelParagraphs(doc)) {
    const match = /^(#{1,6})\s/.exec(node.textContent);
    if (!match) continue;

    const level = match[1].length;
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        class: `mk-pending-heading mk-pending-heading-${level}`,
        'data-pending-heading-level': `H${level}`,
      }),
    );
    decorations.push(
      Decoration.inline(pos + 1, pos + 1 + match[0].length, {
        class: 'mk-pending-heading-prefix',
      }),
    );

    break;
  }

  return DecorationSet.create(doc, decorations);
}

// ── 列表（pending list）转换 ───────────────────────────────────

// 与 pending heading 同构：输入 `1. ` / `- ` 后段落先保留字面前缀，等「前缀后已有
// 内容」且输入稳定（非 composition，或 compositionend settle 之后）再转成真列表。
// 绝不在刚创建的空 listItem 上让 IME composition 发生。
// 末尾的 (\S) 保证前缀后已有内容：只有 `1. ` 时保持 pending，不生成空列表项。
const orderedListPrefixRegex = /^(\d+)\. (\S)/;
const bulletListPrefixRegex = /^([-+*]) (\S)/;

type PendingList = {
  kind: 'ordered' | 'bullet';
  start: number;
  marker: string;
  /** 字面前缀本身（如 `1. ` / `- `），用于判定它是不是字面文本。 */
  prefix: string;
  paragraphPos: number;
  prefixLength: number;
};

function readPendingListPrefix(text: string): Omit<PendingList, 'paragraphPos'> | null {
  const ordered = orderedListPrefixRegex.exec(text);
  if (ordered) {
    const start = Number(ordered[1]);
    return {
      kind: 'ordered',
      start,
      marker: `${start}.`,
      prefix: `${ordered[1]}. `,
      prefixLength: ordered[1].length + 2,
    };
  }

  const bullet = bulletListPrefixRegex.exec(text);
  if (bullet) {
    return {
      kind: 'bullet',
      start: 1,
      marker: '•',
      prefix: `${bullet[1]} `,
      prefixLength: 2,
    };
  }

  return null;
}

/**
 * 找顶层段落里的 pending 列表前缀。
 *
 * 两条限制缺一不可：
 *   1. 顶层段落——列表项 / 表格单元格里再包一层 listItem 是非法内容，
 *      ProseMirror 会抛 `TransformError: Invalid content for node listItem`；
 *   2. 字面前缀——目录里的 `[1. 标题](#ep1)` 段落的 textContent 以「1. 」
 *      开头，但那只是链接文本，不是列表标记。
 */
function findPendingList(doc: PMNode): PendingList | null {
  let pending: PendingList | null = null;

  for (const { node, pos } of topLevelParagraphs(doc)) {
    const prefix = readPendingListPrefix(node.textContent);
    if (!prefix) continue;

    // 前缀必须是字面文本，而不是链接文本。
    if (!startsWithLiteralPrefix(node, prefix.prefix)) continue;

    pending = { ...prefix, paragraphPos: pos };
    break;
  }

  return pending;
}

/**
 * 把 `1. 内容` / `- 内容` 的 pending 段落转成真列表：删掉字面前缀，再把段落
 * 包成 listItem > orderedList/bulletList。选区由 Transform 自动映射。
 * 导出供单测直接驱动；运行时只经 appendTransaction 调用。
 */
export function convertPendingList(tr: Transaction, doc: PMNode): Transaction | null {
  const pending = findPendingList(doc);
  if (!pending) return null;

  const { paragraphPos, prefixLength, kind, start } = pending;
  const para = doc.nodeAt(paragraphPos);
  if (!para || para.type.name !== 'paragraph') return null;

  const { orderedList, bulletList, listItem } = doc.type.schema.nodes;
  const listType = kind === 'ordered' ? orderedList : bulletList;
  if (!listType || !listItem) return null;

  tr.delete(paragraphPos + 1, paragraphPos + 1 + prefixLength);

  const $from = tr.doc.resolve(paragraphPos);
  const $to = tr.doc.resolve(paragraphPos + para.nodeSize - prefixLength);
  const range = $from.blockRange($to);
  if (!range) return null;

  // Transform.wrap 的 wrappers 从外到内：list → listItem → paragraph。
  tr.wrap(range, [
    { type: listType, attrs: kind === 'ordered' ? { start } : {} },
    { type: listItem },
  ]);

  return tr.docChanged ? tr : null;
}

function buildPendingListDecorations(doc: PMNode): Decoration[] {
  const decorations: Decoration[] = [];

  for (const { node, pos } of topLevelParagraphs(doc)) {
    const prefix = readPendingListPrefix(node.textContent);
    if (!prefix) continue;

    // 前缀必须是字面文本，而不是链接文本。
    if (!startsWithLiteralPrefix(node, prefix.prefix)) continue;

    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        class: 'mk-pending-list',
        'data-pending-list-marker': prefix.marker,
      }),
    );
    decorations.push(
      Decoration.inline(pos + 1, pos + 1 + prefix.prefixLength, {
        class: 'mk-pending-list-prefix',
      }),
    );

    break;
  }

  return decorations;
}

// ── 定义列表（pending definition list）转换 ────────────────────

// `: ` 是从属标记，必须向上配最近的术语段落；末尾 (\S) 保证前缀后已有内容，
// 只有 `: ` 时保持 pending，绝不生成空 dt/dd 让 IME composition 落上去。
const definitionListPrefixRegex = /^: (\S)/;
const definitionListDecorationRegex = /^: /;

type PendingDefinitionList = {
  termPos: number;
  descPos: number;
  prefixLength: number;
};

/**
 * 找相邻的两个顶层 paragraph：前者为术语，后者以 `: ` 开头且前缀后有内容。
 *
 * 只在顶层块之间配对（定义列表是块级结构，引用块 / 表格里的 `: ` 不是定义）。
 */
function findPendingDefinitionList(doc: PMNode): PendingDefinitionList | null {
  if (!doc.type.schema.nodes.definitionList) return null;

  const blocks = topLevelBlocks(doc);
  for (let i = 1; i < blocks.length; i += 1) {
    const prev = blocks[i - 1];
    const cur = blocks[i];
    if (prev.node.type.name !== 'paragraph' || cur.node.type.name !== 'paragraph') continue;
    if (prev.node.textContent.trim().length === 0) continue;
    if (!definitionListPrefixRegex.test(cur.node.textContent)) continue;
    return { termPos: prev.pos, descPos: cur.pos, prefixLength: 2 };
  }

  return null;
}

/**
 * 把 `术语` + `: 定义` 两个 pending 段落转换成 dl > dt + dd。
 *
 * 用一次 replaceWith 重建三个节点，避免连续 wrap 的位置映射出错；选区由
 * Transform 自动映射。dt 的 content 是 inline*，可直接复用术语段落内容；
 * dd 的 content 是 paragraph block*，首块必须是 paragraph。
 *
 * 导出供单测直接驱动；运行时只经 appendTransaction 调用（其外层已有
 * composing / suppressUntil 闸门与 compositionend 的 forceCheck 兜底）。
 */
export function convertPendingDefinitionList(tr: Transaction, doc: PMNode): Transaction | null {
  const pending = findPendingDefinitionList(doc);
  if (!pending) return null;

  const { termPos, descPos, prefixLength } = pending;
  const termPara = doc.nodeAt(termPos);
  const descPara = doc.nodeAt(descPos);
  if (!termPara || !descPara) return null;
  // 前缀必须是刚输入的纯文本；带 mark 或首个 child 非文本时不接管。
  if (!descPara.firstChild?.isText || !descPara.firstChild.text?.startsWith(': ')) return null;

  const { definitionList, definitionTerm, definitionDescription, paragraph } =
    doc.type.schema.nodes;
  if (!definitionList || !definitionTerm || !definitionDescription || !paragraph) return null;

  const descContent = descPara.content.cut(prefixLength);
  if (descContent.size === 0) return null;

  const dt = definitionTerm.create(null, termPara.content);
  const dd = definitionDescription.create(null, paragraph.create(null, descContent));
  const dl = definitionList.create(null, [dt, dd]);

  tr.replaceWith(termPos, descPos + descPara.nodeSize, dl);
  return tr.docChanged ? tr : null;
}

/** 只输入 `: `（还没有内容）时就给出视觉反馈，但 DOM 仍是 paragraph。 */
function buildPendingDeflistDecorations(doc: PMNode): Decoration[] {
  const decorations: Decoration[] = [];
  const blocks = topLevelBlocks(doc);

  for (let i = 1; i < blocks.length; i += 1) {
    const prev = blocks[i - 1];
    const cur = blocks[i];
    if (prev.node.type.name !== 'paragraph' || cur.node.type.name !== 'paragraph') continue;
    if (prev.node.textContent.trim().length === 0) continue;
    const match = definitionListDecorationRegex.exec(cur.node.textContent);
    if (!match) continue;

    decorations.push(
      Decoration.node(prev.pos, prev.pos + prev.node.nodeSize, {
        class: 'mk-pending-deflist-term',
      }),
      Decoration.node(cur.pos, cur.pos + cur.node.nodeSize, {
        class: 'mk-pending-deflist-desc',
      }),
      Decoration.inline(cur.pos + 1, cur.pos + 1 + match[0].length, {
        class: 'mk-pending-deflist-prefix',
      }),
    );
    break;
  }

  return decorations;
}

// ── pending 脚注（[^label]: 定义）────────────────────────────────
//
// 打字路径：输入 `[^1]` 时 footnoteRef 输入规则立即把引用转成原子节点，
// 随后打出的 `: 内容` 留在段落文本里；段落形态为
//   [footnoteRef(label), text(": 内容")]
// 整体在「前缀后有内容且输入稳定」时转成 footnoteBlock（内容段落）。
// 只有 `: ` 还没有内容时保持 pending（仅装饰），绝不生成空脚注块让
// IME composition 落上去——与 deflist 同一约束。

/** 有内容才转换：`[^label]: ` 之后必须紧跟非空白内容 */
const footnoteContentRegex = /^: (\S.*)$/;
/** 只有前缀（可能还没内容）时给视觉反馈 */
const footnotePrefixOnlyRegex = /^: ?$/;

type PendingFootnote = {
  blockPos: number;
  label: string;
  /** 内容相对段落 content（Fragment）的起始 offset */
  contentOffset: number;
  /** 前缀（含 footnoteRef 节点与 `: `）在文档中的结束位置，用于装饰 */
  prefixEnd: number;
};

/**
 * 找顶层段落里的 pending 脚注定义。
 * 形态 A（打字路径）：首 child 是 footnoteRef 节点，第二 child 是 `: 内容` 文本；
 * 形态 B（纯文本路径）：段落文本整体以 `[^label]: 内容` 开头（粘贴等）。
 */
function findPendingFootnote(doc: PMNode): PendingFootnote | null {
  if (!doc.type.schema.nodes.footnoteBlock) return null;

  for (const { node, pos } of topLevelBlocks(doc)) {
    if (node.type.name !== 'paragraph' || node.childCount === 0) continue;

    // 形态 A
    if (node.child(0).type.name === 'footnoteRef' && node.childCount >= 2 && node.child(1).isText) {
      const label = node.child(0).attrs.label as string;
      const text = node.child(1).text ?? '';
      const m = footnoteContentRegex.exec(text);
      if (!m) continue;
      const refSize = node.child(0).nodeSize;
      return {
        blockPos: pos,
        label,
        contentOffset: refSize + m[0].length - m[1].length,
        prefixEnd: pos + 1 + refSize + m[0].length - m[1].length,
      };
    }

    // 形态 B
    const text = node.textContent;
    const m = /^\[\^([^\s\]]+)\]: (\S.*)$/.exec(text);
    if (!m) continue;
    return {
      blockPos: pos,
      label: m[1],
      contentOffset: m[0].length - m[2].length,
      prefixEnd: pos + 1 + m[0].length - m[2].length,
    };
  }

  return null;
}

/**
 * 把 pending 的 `[^label]: 内容` 段落整体转换成 footnoteBlock。
 * 文档里可能同时有多个 pending 定义（如一次粘贴多行），循环转换直到没有。
 * 导出供单测直接驱动；运行时只经 appendTransaction 调用（其外层已有
 * composing / suppressUntil 闸门与 compositionend 的 forceCheck 兜底）。
 */
export function convertPendingFootnote(tr: Transaction, doc: PMNode): Transaction | null {
  const { footnoteBlock, paragraph } = doc.type.schema.nodes;
  if (!footnoteBlock || !paragraph) return null;

  let result: Transaction | null = null;
  // 每次 replaceWith 后文档位置变化，重新查找；上限防御异常结构
  for (let guard = 0; guard < 100; guard += 1) {
    const pending = findPendingFootnote(tr.doc);
    if (!pending) break;

    const para = tr.doc.nodeAt(pending.blockPos);
    if (!para || para.type.name !== 'paragraph') break;
    const content = para.content.cut(pending.contentOffset);
    if (content.size === 0) break;

    const block = footnoteBlock.create({ label: pending.label }, [paragraph.create(null, content)]);
    tr.replaceWith(pending.blockPos, pending.blockPos + para.nodeSize, block);
    result = tr;
  }

  return result;
}

/** 只输入 `[^label]: `（还没有内容）时给前缀视觉反馈，DOM 仍是 paragraph。 */
function buildPendingFootnoteDecorations(doc: PMNode): Decoration[] {
  const decorations: Decoration[] = [];

  for (const { node, pos } of topLevelBlocks(doc)) {
    if (node.type.name !== 'paragraph' || node.childCount === 0) continue;

    // 形态 A：footnoteRef 节点 + `: ` 文本（前缀未跟内容）
    if (node.child(0).type.name === 'footnoteRef') {
      const text = node.childCount >= 2 ? (node.child(1).text ?? '') : '';
      if (!footnotePrefixOnlyRegex.test(text)) continue;
      const refSize = node.child(0).nodeSize;
      // 只装饰 `: ` 文本部分，脚注引用节点保持正常渲染
      decorations.push(
        Decoration.inline(pos + 1 + refSize, pos + 1 + refSize + text.length, {
          class: 'mk-pending-footnote-prefix',
        }),
      );
      break;
    }

    // 形态 B：纯文本前缀
    const match = /^\[\^([^\s\]]+)\]: ?$/.exec(node.textContent);
    if (!match) continue;
    decorations.push(
      Decoration.inline(pos + 1, pos + 1 + match[0].length, {
        class: 'mk-pending-footnote-prefix',
      }),
    );
    break;
  }

  return decorations;
}

// ── pending 缩写定义（*[标签]: 全称）────────────────────────────────
//
// 打字路径：输入 `*[HTML]: Hyper Text Markup Language` 时段落保留字面整行，
// 「前缀后有内容且输入稳定」时整体转成 abbreviationBlock（label attr + 全称段落）。
// 只有 `*[HTML]: `（还没内容）时保持 pending（仅装饰），不生成空定义块让
// IME composition 落上去——与脚注/定义列表同一约束。
// 注意：正文里已打出的整词不会即时包上 abbr mark（mark 化发生在解析/粘贴链路），
// 重新加载或粘贴后生效。
//
// 冒号接受半角 `:` 与全角 `：`，且不要求后面有空格——中文输入法下敲出
// `*[HTML]：全称` / `*[HTML]:全称` 很常见，只认 `": "` 会让这一行一直停在普通段落，
// 保存后（且被转义成 `\*\[HTML\]`）再打开就彻底不是定义了。

/** 有内容才转换：`*[标签]: ` / `*[标签]：` 之后紧跟非空白内容 */
const abbreviationContentRegex = /^\*\[([^[\]]+)\]\s*[:：]\s*(\S.*)$/;
/** 只有前缀（可能还没内容）时给视觉反馈 */
const abbreviationPrefixOnlyRegex = /^\*\[([^[\]]+)\]\s*[:：]\s*$/;

type PendingAbbreviation = {
  blockPos: number;
  label: string;
  /** 全称相对段落 content（Fragment）的起始 offset */
  contentOffset: number;
};

/** 找顶层段落里的 pending 缩写定义（纯文本形态，粘贴等路径同样覆盖）。 */
function findPendingAbbreviation(doc: PMNode): PendingAbbreviation | null {
  if (!doc.type.schema.nodes.abbreviationBlock) return null;

  for (const { node, pos } of topLevelBlocks(doc)) {
    if (node.type.name !== 'paragraph' || node.childCount === 0) continue;
    const m = abbreviationContentRegex.exec(node.textContent);
    if (!m) continue;
    return {
      blockPos: pos,
      label: m[1],
      contentOffset: m[0].length - m[2].length,
    };
  }

  return null;
}

/**
 * 把 pending 的 `*[标签]: 全称` 段落整体转换成 abbreviationBlock。
 * 文档里可能同时有多个 pending 定义（如一次粘贴多行），循环转换直到没有。
 * 导出供单测直接驱动；运行时只经 appendTransaction 调用（其外层已有
 * composing / suppressUntil 闸门与 compositionend 的 forceCheck 兜底）。
 *
 * 选区必须跟着搬进新定义块：转换发生在「前缀后刚打出一个字符」的瞬间，
 * 而 TrailingNode 会在文档末尾常备一个空段落——若光标本来停在那个空段落里，
 * 不搬选区的话后续字符会继续落在块外，全称只剩第一个字母（`*[CSS]: C`
 * 之后 `ascading Style Sheets` 掉到定义块下方）。
 */
export function convertPendingAbbreviation(tr: Transaction, doc: PMNode): Transaction | null {
  const { abbreviationBlock, paragraph } = doc.type.schema.nodes;
  if (!abbreviationBlock || !paragraph) return null;

  let result: Transaction | null = null;
  // 每次 replaceWith 后文档位置变化，重新查找；上限防御异常结构
  for (let guard = 0; guard < 100; guard += 1) {
    const pending = findPendingAbbreviation(tr.doc);
    if (!pending) break;

    const para = tr.doc.nodeAt(pending.blockPos);
    if (!para || para.type.name !== 'paragraph') break;
    const content = para.content.cut(pending.contentOffset);
    if (content.size === 0) break;

    const block = abbreviationBlock.create({ label: pending.label }, [
      paragraph.create(null, content),
    ]);
    tr.replaceWith(pending.blockPos, pending.blockPos + para.nodeSize, block);
    result = tr;

    // 选区原样映射到新块内（replaceWith 已把旧位置映射过来，这里只需
    // 确保落点在定义块里；映射后若跑到块后空段落，则拉回块内末尾）。
    const mapped = tr.selection;
    const blockEnd = pending.blockPos + block.nodeSize;
    if (mapped.from >= blockEnd || mapped.from <= pending.blockPos + 1) {
      const innerEnd = blockEnd - 1;
      tr.setSelection(TextSelection.near(tr.doc.resolve(innerEnd), -1));
    }
  }

  return result;
}

/** 只输入 `*[标签]: `（还没有内容）时给前缀视觉反馈，DOM 仍是 paragraph。 */
function buildPendingAbbreviationDecorations(doc: PMNode): Decoration[] {
  const decorations: Decoration[] = [];

  for (const { node, pos } of topLevelBlocks(doc)) {
    if (node.type.name !== 'paragraph' || node.childCount === 0) continue;
    const match = abbreviationPrefixOnlyRegex.exec(node.textContent);
    if (!match) continue;
    decorations.push(
      Decoration.inline(pos + 1, pos + 1 + match[0].length, {
        class: 'mk-pending-abbreviation-prefix',
      }),
    );
    break;
  }

  return decorations;
}
