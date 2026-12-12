/**
 * Emoji 自动补全：输入 `:` 弹出表情列表（复用 SlashMenu 渲染），
 * 继续输入按短码过滤，↑↓ 选择、回车或点击插入 emoji 节点。
 * 底层 Markdown 仍是 `:shortcode:`，与 Emoji 节点 / InputRule 往返保真。
 */
import { Extension } from '@tiptap/vue-3';
import type { Editor } from '@tiptap/core';
import Suggestion from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import type { Ref } from 'vue';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import { EMOJI_SHORTCODES } from '../../../../utils/emoji-shortcodes';
import type { SlashCommandItem } from './slash-commands';

export type EmojiMenuController = {
  show: (position: { top: number; left: number; cursorTop?: number }) => void;
  hide: () => void;
  onKeyDown: (event: KeyboardEvent) => boolean;
};

interface EmojiSuggestionOptions {
  emojiMenuRef: Ref<EmojiMenuController | null>;
  emojiMenuItems: Ref<SlashCommandItem[]>;
  emojiMenuCommand: Ref<(item: SlashCommandItem) => void>;
}

type EmojiSuggestionProps = SuggestionProps<SlashCommandItem, SlashCommandItem>;

// 必须与 slash 菜单的 Suggestion 实例区分开：@tiptap/suggestion 默认 key 是
// 全局共享的 "suggestion"，两个扩展各注册一个实例时 ProseMirror 会抛
// "Adding different instances of a keyed plugin" 并打断编辑器状态应用。
const EMOJI_SUGGESTION_PLUGIN_KEY = new PluginKey('emojiSuggestion');

const FACE_CODES = new Set([
  'smile', 'grinning', 'grin', 'joy', 'rofl', 'smiley', 'sweat_smile', 'laughing',
  'wink', 'blush', 'heart_eyes', 'kissing_heart', 'thinking', 'neutral_face',
  'expressionless', 'no_expression', 'smirk', 'unamused', 'pensive', 'worried',
  'confused', 'disappointed', 'cry', 'sob', 'angry', 'rage', 'tired_face',
  'sleeping', 'relieved', 'comedian', 'nerd_face', 'sunglasses', 'cowboy',
  'lying_face', 'shushing_face', 'hand_over_mouth', 'smiling_face_with_tear',
  'melting_face', 'saluting_face', 'face_holding_back_tears', 'eyes',
]);

const HAND_CODES = new Set([
  'thumbsup', '+1', 'thumbsdown', '-1', 'ok_hand', 'clamping', 'wave',
  'raised_hands', 'pray', 'clap', 'muscle', 'fist', 'v', 'point_up',
]);

const HEART_CODES = new Set([
  'heart', 'blue_heart', 'green_heart', 'yellow_heart', 'purple_heart',
  'broken_heart', 'sparkling_heart',
]);

const ANIMAL_CODES = new Set([
  'dog', 'cat', 'mouse', 'fox_face', 'panda_face', 'tiger', 'lion', 'cow',
  'pig', 'frog', 'monkey_face', 'chicken', 'penguin', 'bird', 'fish',
  'whale', 'dolphin', 'bug', 'butterfly', 'snail', 'bee', 'ant', 'robot',
  'alien', 'ghost', 'skull', 'poop',
]);

function categoryOf(code: string): string {
  if (HEART_CODES.has(code)) return '爱心';
  if (HAND_CODES.has(code)) return '手势';
  if (ANIMAL_CODES.has(code)) return '动物';
  if (FACE_CODES.has(code)) return '表情';
  return '物品与符号';
}

/** 按短码生成菜单项：前缀匹配优先，其余按包含匹配，再按短码字母序。 */
export function buildEmojiItems(query: string): SlashCommandItem[] {
  const q = query.toLowerCase();
  const prefix: { code: string; glyph: string }[] = [];
  const includes: { code: string; glyph: string }[] = [];

  for (const [code, glyph] of Object.entries(EMOJI_SHORTCODES)) {
    const lower = code.toLowerCase();
    if (lower.startsWith(q)) prefix.push({ code, glyph });
    else if (lower.includes(q)) includes.push({ code, glyph });
  }
  prefix.sort((a, b) => a.code.localeCompare(b.code));
  includes.sort((a, b) => a.code.localeCompare(b.code));

  return [...prefix, ...includes].map(({ code, glyph }) => ({
    title: `:${code}:`,
    description: code,
    icon: glyph,
    category: categoryOf(code),
    command: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({ type: 'emoji', attrs: { shortcode: code } })
        .run();
    },
  }));
}

export const EmojiSuggestion = Extension.create<EmojiSuggestionOptions>({
  name: 'emojiSuggestion',

  addOptions(): EmojiSuggestionOptions {
    return {
      emojiMenuRef: { value: null } as unknown as Ref<EmojiMenuController | null>,
      emojiMenuItems: { value: [] } as unknown as Ref<SlashCommandItem[]>,
      emojiMenuCommand: { value: () => {} } as unknown as Ref<(item: SlashCommandItem) => void>,
    };
  },

  addProseMirrorPlugins() {
    const { emojiMenuRef, emojiMenuItems, emojiMenuCommand } = this.options;

    const showMenu = (props: EmojiSuggestionProps) => {
      if (props.items.length === 0) {
        emojiMenuRef.value?.hide();
        return;
      }
      emojiMenuItems.value = props.items;
      emojiMenuCommand.value = props.command;
      const rect = props.clientRect?.();
      if (rect) {
        emojiMenuRef.value?.show({ top: rect.bottom + 4, left: rect.left, cursorTop: rect.top });
      }
    };

    return [
      Suggestion({
        pluginKey: EMOJI_SUGGESTION_PLUGIN_KEY,
        editor: this.editor,
        char: ':',
        startOfLine: false,
        // 只允许在空白/行首触发：避免 12:30、http://、定义列表 `]:` 等误弹。
        allowedPrefixes: [' ', '\n'],
        items: ({ editor, query }: { editor: Editor; query: string }) => {
          if (editor.isActive('codeBlock') || editor.isActive('code')) return [];
          return buildEmojiItems(query);
        },
        render: () => ({
          onStart: showMenu,
          onUpdate: showMenu,
          onKeyDown: (props: SuggestionKeyDownProps) => {
            const { event } = props;
            if (event.key === 'Escape') {
              emojiMenuRef.value?.hide();
              return true;
            }
            return emojiMenuRef.value?.onKeyDown(event) ?? false;
          },
          onExit: () => {
            emojiMenuRef.value?.hide();
          },
        }),
      }),
    ];
  },
});
