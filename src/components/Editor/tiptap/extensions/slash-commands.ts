import { Extension } from '@tiptap/vue-3';
import Suggestion from '@tiptap/suggestion';
import type { SuggestionOptions } from '@tiptap/suggestion';
import type { Editor, Range } from '@tiptap/core';

export interface SlashCommandItem {
  title: string;
  description: string;
  icon: string;
  category: string;
  command: (props: { editor: Editor; range: Range }) => void;
}

/**
 * 标题引用菜单项的宿主回调：删除 `/` 查询文本后弹出目录选择器。
 * 按编辑器实例注册（多标签时每个标签各有自己的编辑器），避免单例互相覆盖。
 */
type HeadingRefRequestHandler = (props: { editor: Editor; range: Range }) => void;
const headingRefRequests = new WeakMap<Editor, HeadingRefRequestHandler>();

export function setHeadingRefRequest(editor: Editor, handler: HeadingRefRequestHandler): void {
  headingRefRequests.set(editor, handler);
}

type SlashCommandSuggestionOptions = Omit<
  SuggestionOptions<SlashCommandItem, SlashCommandItem>,
  'editor'
>;

interface SlashCommandsOptions {
  suggestion: SlashCommandSuggestionOptions;
}

export const slashCommandItems: SlashCommandItem[] = [
  // 基础块
  {
    title: '段落',
    description: '普通文本段落',
    icon: 'svg:paragraph',
    category: '基础',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setParagraph().run();
    },
  },
  {
    title: '标题 1',
    description: '大标题',
    icon: 'svg:heading-1',
    category: '标题',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHeading({ level: 1 }).run();
    },
  },
  {
    title: '标题 2',
    description: '中标题',
    icon: 'svg:heading-2',
    category: '标题',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHeading({ level: 2 }).run();
    },
  },
  {
    title: '标题 3',
    description: '小标题',
    icon: 'svg:heading-3',
    category: '标题',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHeading({ level: 3 }).run();
    },
  },
  // 列表
  {
    title: '无序列表',
    description: '项目符号列表',
    icon: 'svg:bullet-list',
    category: '列表',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleBulletList().run();
    },
  },
  {
    title: '有序列表',
    description: '编号列表',
    icon: 'svg:ordered-list',
    category: '列表',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleOrderedList().run();
    },
  },
  {
    title: '任务列表',
    description: '待办事项清单',
    icon: 'svg:task-list',
    category: '列表',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleTaskList().run();
    },
  },
  // 块元素
  {
    title: '引用',
    description: '块引用',
    icon: 'svg:quote',
    category: '块',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setBlockquote().run();
    },
  },
  {
    title: '代码块',
    description: '语法高亮代码',
    icon: '{ }',
    category: '块',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setCodeBlock().run();
    },
  },
  {
    title: '分割线',
    description: '水平分割线',
    icon: 'svg:horizontal-rule',
    category: '块',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHorizontalRule().run();
    },
  },
  {
    title: '表格',
    description: '3×3 表格',
    icon: 'svg:table',
    category: '块',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range)
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run();
    },
  },
  // 引用
  {
    title: '标题引用',
    description: '引用当前文档中的标题（弹出目录选择）',
    icon: 'svg:heading-ref',
    category: '引用',
    command: ({ editor, range }) => {
      headingRefRequests.get(editor)?.({ editor, range });
    },
  },
  // 高级块
  {
    title: '数学公式',
    description: 'LaTeX 数学公式',
    icon: 'svg:math',
    category: '高级',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range)
        .insertContent({ type: 'mathBlock' })
        .run();
    },
  },
  {
    title: 'Mermaid 图表',
    description: '流程图/时序图',
    icon: 'svg:mermaid',
    category: '高级',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range)
        .insertContent({ type: 'mermaidBlock' })
        .run();
    },
  },
  {
    title: '提示框',
    description: 'Callout 提示块',
    icon: 'svg:callout',
    category: '高级',
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range)
        .insertContent({
          type: 'callout',
          attrs: { type: 'note', title: 'Note' },
          content: [{ type: 'paragraph' }],
        })
        .run();
    },
  },
  {
    title: '脚注',
    description: '脚注定义块，正文用 [^标签] 引用',
    icon: 'svg:footnote',
    category: '高级',
    command: ({ editor, range }) => {
      // 标签按文档已有脚注数量递增，避免重名
      let count = 0;
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'footnoteBlock') count += 1;
        return true;
      });
      editor.chain().focus().deleteRange(range)
        .insertContent({
          type: 'footnoteBlock',
          attrs: { label: String(count + 1) },
          content: [{ type: 'paragraph' }],
        })
        .run();
    },
  },
  // Emoji 不再由 slash 菜单插入固定短码：输入 `:` 会弹出表情列表可选（见 emoji-suggestion.ts）。
  {
    title: '缩写',
    description: '插入 *[标签]: 全称 定义行，敲入全称后转为缩写定义块',
    icon: 'svg:abbreviation',
    category: '高级',
    command: ({ editor, range }) => {
      // 选中文本优先作标签；没有选中时用默认 HTML；敲入全称后由
      // MarkdownInput 的 pending 机制整体转成 abbreviationBlock。
      const selected = editor.state.doc.textBetween(range.from, range.to, ' ').trim();
      const label = selected || 'HTML';
      editor.chain().focus().deleteRange(range).insertContent({ type: 'text', text: `*[${label}]: ` }).run();
    },
  },
];

export const SlashCommands = Extension.create<SlashCommandsOptions>({
  name: 'slashCommands',

  addOptions(): SlashCommandsOptions {
    return {
      suggestion: {
        char: '/',
        startOfLine: false,
        allowedPrefixes: [' ', '\n'],
        items: ({ query }: { query: string }) => {
          const q = query.toLowerCase();
          return slashCommandItems.filter(
            (item) =>
              item.title.toLowerCase().includes(q) ||
              item.description.toLowerCase().includes(q) ||
              item.category.toLowerCase().includes(q),
          );
        },
        command: ({ editor, range, props }) => {
          props.command({ editor, range });
        },
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        editor: this.editor,
        ...this.options.suggestion,
      }),
    ];
  },
});
