import type { Ref } from 'vue';
import StarterKit from '@tiptap/starter-kit';
import { BulletList, OrderedList } from '@tiptap/extension-list';
import Highlight from '@tiptap/extension-highlight';
import Link from '@tiptap/extension-link';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import { CustomCodeBlock } from './extensions/code-block';
import { SemanticHeading } from './extensions/semantic-heading';
import { TabIndent } from './extensions/tab-indent';
import {
  CustomTable,
  CustomTableRow,
  CustomTableHeader,
  CustomTableCell,
} from './extensions/table';
import { TableCellCaretFix } from './extensions/table-cell-caret';
import {
  DefinitionList,
  DefinitionTerm,
  DefinitionDescription,
} from './extensions/definition-list';
import { CustomImage } from './extensions/image';
import { MathBlock } from './extensions/math-block';
import { MathInline } from './extensions/math-inline';
import { MermaidBlock } from './extensions/mermaid-block';
import { createAiGhostTextExtension } from './extensions/ai-ghost-text';
import { Callout } from './extensions/callout';
import { Frontmatter } from './extensions/frontmatter';
import { TableOfContents } from './extensions/toc';
import { Emoji } from './extensions/emoji';
import { EmojiSuggestion, type EmojiMenuController } from './extensions/emoji-suggestion';
import { MarkdownInput } from './extensions/markdown-input';
import { MarkdownPaste } from './extensions/markdown-paste';
import { Superscript, Subscript } from './extensions/sub-sup';
import { Wikilink } from './extensions/wikilink';
import { FootnoteRef, FootnoteBlock } from './extensions/footnote';
import { Abbr, AbbreviationBlock } from './extensions/abbreviation';
import {
  SlashCommands,
  slashCommandItems,
  type SlashCommandItem,
} from './extensions/slash-commands';
import { DragHandle } from './extensions/drag-handle';
import { SearchHighlight } from './extensions/search-highlight';
import { SelectionBackground } from './extensions/selection-background';
import { SourceLineNumbers } from './extensions/source-line-numbers';
import { LineFocus } from './extensions/line-focus';
import { AutoPair } from './extensions/auto-pair';
import { HeadingFold } from './extensions/heading-fold';
import { HeadingReference } from './extensions/heading-reference';

type SlashCommandSuggestionProps = SuggestionProps<SlashCommandItem, SlashCommandItem>;

export interface SlashMenuController {
  show: (position: { top: number; left: number; cursorTop?: number }) => void;
  hide: () => void;
  onKeyDown: (event: KeyboardEvent) => boolean;
}

/**
 * 列表的 Markdown 输入规则改由 MarkdownInput 的 pending list 机制接管。
 *
 * StarterKit 原生 input rule 在输入 `1. ` / `- ` 时会立即创建一个**空的** listItem，
 * 若紧接着开始中文 IME，composition 正好落在这个空文本块上，ProseMirror 的
 * readDOMChange 会把上屏文字解析成新的列表项，出现「1. 拼音」「2. 中文」两个项。
 * 这与历史上「`# ` + 拼音上屏后中文掉到下一行」同源，后者已由 pending heading 修复：
 * 段落先保留 `# ` 字面前缀，等输入稳定后再转成真 heading。
 *
 * 这里清空 input rules（节点、keymap、命令全部保留），让列表也走同一套编排。
 */
const ImeSafeBulletList = BulletList.extend({ addInputRules: () => [] });
const ImeSafeOrderedList = OrderedList.extend({ addInputRules: () => [] });

interface EditorExtensionOptions {
  slashMenuRef: Ref<SlashMenuController | null>;
  slashMenuItems: Ref<SlashCommandItem[]>;
  slashMenuCommand: Ref<(item: SlashCommandItem) => void>;
  /** Emoji 自动补全菜单（输入 `:` 触发），与 slash 菜单分开一套状态；缺省时不注册。 */
  emojiMenuRef?: Ref<EmojiMenuController | null>;
  emojiMenuItems?: Ref<SlashCommandItem[]>;
  emojiMenuCommand?: Ref<(item: SlashCommandItem) => void>;
  /** AI ghost text 补全请求（步骤 18；未启用时不注入扩展）。 */
  aiGhostRequest?: (params: {
    code: string;
    offsetInBlock: number;
    language: string;
    signal: { aborted: boolean };
  }) => Promise<string>;
  /** AI ghost text 是否启用。 */
  aiGhostEnabled?: () => boolean;
  /** 当前 Tab 宽度（空格数），供 TabIndent 运行时读取设置；缺省 4。 */
  tabWidth?: () => number;
  /** 当前行高亮开关（缺省开启）。 */
  lineFocus?: () => boolean;
  /** 自动配对括号 / 引号开关（缺省关闭）。 */
  autoPair?: () => boolean;
  /** 标题折叠初始 key（打开文档时从持久化读取）。 */
  initialFoldedKeys?: () => string[];
  /** 标题折叠状态变化回调（用于持久化）。 */
  onFoldedKeysChange?: (keys: string[]) => void;
}

export function createEditorExtensions(options: EditorExtensionOptions) {
  const { slashMenuRef, slashMenuItems, slashMenuCommand, emojiMenuRef, emojiMenuItems, emojiMenuCommand } = options;

  const extensions = [
    StarterKit.configure({
      // 禁用 StarterKit 内置节点，使用自定义扩展处理 Markdown fidelity 和 IME 行为。
      codeBlock: false,
      link: false,
      heading: false,
      // 列表容器改用下面的 ImeSafe* 版本（清空 input rules）；listItem 与
      // ListKeymap 仍由 StarterKit 提供，Tab/Enter/Backspace 行为不变。
      orderedList: false,
      bulletList: false,
    }),
    ImeSafeOrderedList,
    ImeSafeBulletList,
    // 注册在表格与 AI ghost 之前：表格单元格内与 ghost 补全存在时自行让位。
    TabIndent.configure(options.tabWidth ? { tabWidth: options.tabWidth } : {}),
    SemanticHeading,
    CustomCodeBlock,
    CustomTable,
    CustomTableRow,
    CustomTableHeader,
    CustomTableCell,
    TableCellCaretFix,
    DefinitionList,
    DefinitionTerm,
    DefinitionDescription,
    CustomImage,
    Highlight.configure({ multicolor: false }),
    Link.configure({
      openOnClick: false,
      HTMLAttributes: { class: '' },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({
      placeholder: '开始写作...',
    }),
    MathBlock,
    MathInline,
    MermaidBlock,
    Callout,
    Frontmatter,
    TableOfContents,
    Emoji,
    // Emoji 自动补全：宿主提供菜单 refs 时才注册（测试构造可省略）。
    ...(emojiMenuRef
      ? [
          EmojiSuggestion.configure({
            emojiMenuRef,
            emojiMenuItems,
            emojiMenuCommand,
          }),
        ]
      : []),
    MarkdownInput,
    MarkdownPaste,
    Superscript,
    Subscript,
    Wikilink,
    FootnoteRef,
    FootnoteBlock,
    Abbr,
    AbbreviationBlock,
    SlashCommands.configure({
      suggestion: {
        char: '/',
        startOfLine: false,
        items: ({ query }: { query: string }) => {
          const q = query.toLowerCase();
          return slashCommandItems.filter(
            (item) =>
              item.title.toLowerCase().includes(q) || item.description.toLowerCase().includes(q),
          );
        },
        render: () => ({
          onStart: (props: SlashCommandSuggestionProps) => {
            slashMenuItems.value = props.items;
            slashMenuCommand.value = props.command;
            const rect = props.clientRect?.();
            if (rect) slashMenuRef.value?.show({ top: rect.bottom + 4, left: rect.left, cursorTop: rect.top });
          },
          onUpdate: (props: SlashCommandSuggestionProps) => {
            slashMenuItems.value = props.items;
            slashMenuCommand.value = props.command;
            const rect = props.clientRect?.();
            if (rect) slashMenuRef.value?.show({ top: rect.bottom + 4, left: rect.left, cursorTop: rect.top });
          },
          onKeyDown: (props: SuggestionKeyDownProps) => {
            const { event } = props;
            if (event.key === 'Escape') {
              slashMenuRef.value?.hide();
              return true;
            }
            return slashMenuRef.value?.onKeyDown(event) ?? false;
          },
          onExit: () => {
            slashMenuRef.value?.hide();
          },
        }),
      },
    }),
    DragHandle,
    SearchHighlight,
    SelectionBackground,
    SourceLineNumbers,
    LineFocus.configure({
      isEnabled: options.lineFocus ? () => options.lineFocus!() : () => true,
    }),
    AutoPair.configure({
      isEnabled: options.autoPair ? () => options.autoPair!() : () => false,
    }),
    HeadingFold.configure({
      getInitialKeys: options.initialFoldedKeys ?? (() => []),
      onChange: options.onFoldedKeysChange,
    }),
    HeadingReference,
  ];

  // AI ghost text 代码补全（步骤 18）：仅在显式启用时注入。
  if (options.aiGhostRequest && options.aiGhostEnabled?.()) {
    extensions.push(
      createAiGhostTextExtension({
        requestCompletion: options.aiGhostRequest,
        isEnabled: options.aiGhostEnabled,
      }),
    );
  }

  return extensions;
}
