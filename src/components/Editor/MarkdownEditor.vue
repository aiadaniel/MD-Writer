<template>
  <div
    class="editor-shell relative h-full w-full cursor-text transition-colors"
    :class="{ 'editor-line-numbers': settingsStore.settings.showLineNumbers }"
    style="background-color: var(--bg-color)"
    @click="handleContainerClick"
  >
    <!-- 编辑区左上角浮动工具条：收起 / 展开全部标题下的正文 -->
    <div
      v-if="editor && !settingsStore.isFocusMode"
      class="mk-fold-toolbar"
      data-tauri-no-drag
      @click.stop
    >
      <button
        type="button"
        class="mk-fold-toolbar-btn"
        title="收起全部（折叠所有标题）"
        aria-label="收起全部标题"
        @click="collapseAllHeadings()"
      >
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <!-- 收起全部：横线在上，两个箭头向上汇聚 -->
          <path d="M4 5h12" />
          <path d="M7 11l3-2 3 2" />
          <path d="M7 15l3-2 3 2" />
        </svg>
      </button>
      <button
        type="button"
        class="mk-fold-toolbar-btn"
        title="展开全部（展开所有标题）"
        aria-label="展开全部标题"
        @click="expandAllHeadings()"
      >
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <!-- 展开全部：横线在下，两个箭头向下展开 -->
          <path d="M7 5l3 2 3-2" />
          <path d="M7 9l3 2 3-2" />
          <path d="M4 15h12" />
        </svg>
      </button>
    </div>

    <div ref="editorWrapRef" class="mk-editor h-full px-6 py-8 overflow-y-auto outline-none">
      <EditorContent v-if="editor" :editor="editor" />
      <!-- 打字机滚动的尾部留白：让文档最后几行也能滚到垂直中线。
           仅在开关开启时渲染，关闭时保持原有滚动范围。 -->
      <div
        v-if="settingsStore.settings.typewriterScroll"
        class="mk-typewriter-tail"
        aria-hidden="true"
        :style="{ height: typewriterTailHeight + 'px' }"
      />
    </div>

    <BubbleMenuComponent
      ref="bubbleMenuRef"
      :editor="editor"
      :on-action="onBubbleMenuAction"
      :on-ai-action="onBubbleMenuAiAction"
    />
    <SlashMenu ref="slashMenuRef" :items="slashMenuItems" :command="slashMenuCommand" />
    <!-- Emoji 自动补全菜单（输入 `:` 触发），与 slash 菜单独立一套状态 -->
    <SlashMenu ref="emojiMenuRef" :items="emojiMenuItems" :command="emojiMenuCommand" />
    <SearchBar
      ref="searchBarRef"
      :visible="isSearchVisible"
      :match-count="searchMatchCount"
      :current-index="searchCurrentIndex"
      :regex-error="searchRegexError"
      @query="onSearchQuery"
      @case-sensitive="onSearchCaseSensitive"
      @use-regex="onSearchUseRegex"
      @next="onSearchNext"
      @prev="onSearchPrev"
      @replace="onSearchReplace"
      @replace-all="onSearchReplaceAll"
      @close="closeSearch"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, shallowRef, onBeforeUnmount, watch } from 'vue';
import { debounce } from 'lodash-es';
import { Editor as TiptapEditor, EditorContent } from '@tiptap/vue-3';
import { getSchema } from '@tiptap/core';

import { useTabsStore } from '../../stores/tabs';
import { useFoldedHeadingsStore } from '../../stores/foldedHeadings';
import { parseMarkdown } from './tiptap/markdown/parser';
import { serializeMarkdown } from './tiptap/markdown/serializer';
import { serializeSelection } from './tiptap/selection-context';
import type { SlashCommandItem } from './tiptap/extensions/slash-commands';
import {
  executeEditorCommand,
  runBubbleMenuAction,
  tableMenuEnabledState,
  type BubbleMenuActionData,
} from './tiptap/editor-commands';
import { createEditorExtensions, type SlashMenuController } from './tiptap/editor-extensions';
import { refreshLineFocus } from './tiptap/extensions/line-focus';
import {
  extractEditorOutline,
  getEditorWordCount,
  type EditorOutlineItem,
} from './tiptap/editor-metadata';
import {
  getSourceCursor,
  lineColumnToSrcOffset,
  lineToPmPos,
  serializeWithMap,
  srcOffsetToPmPos,
} from './tiptap/markdown/serializer';
import { handleEditorImageDrop, isEditorImageDragOver } from './tiptap/editor-image-drop';
import { insertImageAtCoords } from './tiptap/editor-image-tree-drop';
import { resolveTreeEntryDropEffect } from './tiptap/editor-tree-entry-drop';
import { claimDrop } from '../../utils/drop-paths';
import { dirname } from '../../utils/path';
import { handleEditorImagePaste, isPastedImage } from './tiptap/editor-image-paste';
import { useEditorAppearance } from './tiptap/useEditorAppearance';
import { useEditorSearch } from './tiptap/useEditorSearch';
import { applySpellcheck, resolveSpellcheckAttribute } from './tiptap/editor-spellcheck';
import { handleEditorLinkClick } from './tiptap/editor-link-click';
import { buildHeadingRefPaths, findHeadingRefPath } from '../../utils/heading-ref';
import { setHeadingRefRequest } from './tiptap/extensions/slash-commands';
import {
  handleHistoryShortcut,
  replaceDocumentAndResetHistory,
  replaceDocumentWithoutHistory,
} from './tiptap/editor-document';
import {
  collapseAllHeadings as collapseAllHeadingsTx,
  expandAllHeadings as expandAllHeadingsTx,
  expandHeadingForPos,
} from './tiptap/extensions/heading-fold';
import { useSettingsStore } from '../../stores/settings';
import { writeText } from '../../services/tauri/clipboard';
import { findActiveOutlinePos, findOutlinePosForCursor } from './outline-active';
import { centeredScrollTop } from './typewriter-scroll';
import { useTypewriterScroll } from './use-typewriter-scroll';
import BubbleMenuComponent from './views/BubbleMenu.vue';
import SlashMenu from './views/SlashMenu.vue';
import SearchBar from './SearchBar.vue';
import './tiptap/editor.css';
import 'highlight.js/styles/github.css';
import 'katex/dist/katex.min.css';

type EditorUpdatePayload = {
  wordCount?: number;
  cursor?: { line: number; col: number };
  selectionText?: string;
  outline?: EditorOutlineItem[];
  /** 大纲反向高亮：当前视口顶部对应的标题 pos（编辑器滚动时更新）。 */
  activeOutlinePos?: number | null;
  /** 光标是否位于表格单元格内（顶部「表格」菜单据此启用 / 置灰）。 */
  inTable?: boolean;
  /** 「表格」菜单各项可用性（命令 id → 可执行）；合并 / 拆分按单元格选区状态细分。 */
  tableMenu?: Record<string, boolean>;
};

const props = defineProps<{
  /** 所属标签 id：多实例 keep-alive 下每个实例只读写自己的标签。 */
  tabId: string;
  initialContent?: string;
  initialLine?: number | null;
}>();
const emit = defineEmits<{
  (e: 'update', data: EditorUpdatePayload): void;
  /** 悬浮菜单触发的 AI 命令（id 来自 command registry），由 App 转发给 AI Dock。 */
  (e: 'ai-command', commandId: string): void;
  /** ⌘/Ctrl+单击 wikilink，通知 App 层打开文件（App 负责 dirty 检查）。 */
  (e: 'wikilink-open', path: string): void;
  /** 单击标题引用未找到目标（标题被删/改名），由 App 弹出选择器修复。 */
  (e: 'heading-ref-missing', target: string): void;
  /** `/标题引用` 菜单项触发：请 App 弹出目录选择器。 */
  (e: 'heading-ref-request', anchor: { top: number; left: number }): void;
}>();

const tabsStore = useTabsStore();
const settingsStore = useSettingsStore();
const foldedHeadingsStore = useFoldedHeadingsStore();

/** 取本实例对应的标签；关闭标签的瞬间可能已被移除，调用方需容忍 null。 */
function findTab() {
  return tabsStore.tabs.find((tab) => tab.id === props.tabId) ?? null;
}

/** 折叠状态按文档路径持久化；未命名标签统一用 null（不落盘）。 */
function foldPath(): string | null {
  return findTab()?.path ?? null;
}
// AI ghost text（步骤 18）：启用状态后续由 AI 设置控制（当前先接通链路）。
const aiGhostEnabled = ref(false);
const editorWrapRef = ref<HTMLElement | null>(null);
const bubbleMenuRef = ref<InstanceType<typeof BubbleMenuComponent> | null>(null);
const searchBarRef = ref<InstanceType<typeof SearchBar> | null>(null);
const slashMenuRef = ref<SlashMenuController | null>(null);
const slashMenuItems = ref<SlashCommandItem[]>([]);
const slashMenuCommand = ref<(item: SlashCommandItem) => void>(() => {});
const emojiMenuRef = ref<SlashMenuController | null>(null);
const emojiMenuItems = ref<SlashCommandItem[]>([]);
const emojiMenuCommand = ref<(item: SlashCommandItem) => void>(() => {});
useEditorAppearance();

// 当前行高亮开关变化时无需重建编辑器，强制刷新装饰即可。
watch(
  () => settingsStore.settings.lineFocus,
  () => {
    if (editor.value) refreshLineFocus(editor.value.view);
  },
);

// 拼写检查开关变化时同样无需重建编辑器：`attributes` 只在创建时写入一次，
// 后续切换必须直接改 view.dom，否则要重开文档才生效。
watch(
  () => settingsStore.settings.spellCheck,
  (enabled) => {
    applySpellcheck(editor.value?.view.dom, enabled);
  },
);

// ── 打字机滚动 ────────────────────────────────────────────────
// 开启后，光标所在行始终停在编辑区垂直中线。触发点：选区变化（打字 / 回车 /
// 方向键 / 点击）、文档更新、编辑器获得焦点。调度、抑制与指针让位统一收在
// use-typewriter-scroll.ts（与源码模式共用），这里只负责「量」和「滚」。
//
// 只响应「光标真的动了」的时机，不监听 scroll —— 用户单纯滚动浏览时不会被
// 强行拉回，下一次按键才重新居中。
const typewriterScrollEnabled = () => settingsStore.settings.typewriterScroll;

const {
  scroller: typewriter,
  attachPointerListeners,
  detachPointerListeners,
} = useTypewriterScroll(
  {
    isEnabled: typewriterScrollEnabled,
    measure: () => {
      const ed = editor.value;
      const wrap = editorWrapRef.value;
      if (!ed || !wrap) return null;
      const { from, to } = ed.state.selection;
      const wrapRect = wrap.getBoundingClientRect();
      const coords = ed.view.coordsAtPos(from);
      if (!coords || !Number.isFinite(coords.top)) return null;

      // 选区有多行时以「选区底部」为准，避免长选区把视线拽到顶部；
      // 单行光标取光标自身中线。
      let caretCenter = (coords.top + coords.bottom) / 2 - wrapRect.top;
      if (to > from) {
        const endCoords = ed.view.coordsAtPos(to);
        if (endCoords && Number.isFinite(endCoords.top)) {
          caretCenter = (endCoords.top + endCoords.bottom) / 2 - wrapRect.top;
        }
      }

      const maxScroll = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
      return {
        current: wrap.scrollTop,
        target: centeredScrollTop(caretCenter, wrap.clientHeight, wrap.scrollTop, maxScroll),
      };
    },
    apply: (top) => {
      const wrap = editorWrapRef.value;
      if (!wrap) return;
      wrap.scrollTop = top;
      // 居中会改变视口内容，大纲判定线对应的标题随之变化；主动重算一次，
      // 否则只能等用户下一次滚动才更新高亮（键盘写作时几乎不会触发 scroll）。
      scheduleActiveOutlineUpdate();
    },
  },
  {
    isEnabled: typewriterScrollEnabled,
    getElement: () => editorWrapRef.value,
    // 开启的瞬间就补测一次尾部留白，无需等用户下一次按键
    onEnable: startTypewriterTailTracking,
  },
);

// 尾部留白高度 = 半个可视高度减去下内边距（py-8 的 2rem），保证最后一行恰好
// 能滚到中线、底部又不会多出一截空白。容器是 h-full + overflow-y-auto，
// clientHeight 就是可视高度（不随文档长度变化），ResizeObserver 跟随窗口尺寸。
const TYPEWRITER_EDITOR_BOTTOM_PADDING = 32;
const typewriterTailHeight = ref(0);
let typewriterResizeObserver: ResizeObserver | null = null;

function measureTypewriterTailHeight() {
  const wrap = editorWrapRef.value;
  if (!wrap) return;
  typewriterTailHeight.value = Math.max(
    0,
    Math.round(wrap.clientHeight / 2 - TYPEWRITER_EDITOR_BOTTOM_PADDING),
  );
}

function startTypewriterTailTracking() {
  typewriterResizeObserver?.disconnect();
  typewriterResizeObserver = null;
  if (!settingsStore.settings.typewriterScroll) return;
  measureTypewriterTailHeight();
  const wrap = editorWrapRef.value;
  if (wrap && typeof ResizeObserver !== 'undefined') {
    typewriterResizeObserver = new ResizeObserver(measureTypewriterTailHeight);
    typewriterResizeObserver.observe(wrap);
  }
}

// ── 创建 TipTap Editor ────────────────────────────────────────

const editor = shallowRef<TiptapEditor | null>(null);
/**
 * 编辑区最近一次写回标签的序列化结果。
 * 外部内容监视用它做「是不是自己写出去的内容」的判断，避免每次击键都序列化整篇文档。
 */
let lastSyncedContent = '';
const {
  isSearchVisible,
  searchMatchCount,
  searchCurrentIndex,
  searchRegexError,
  isSearchNavigating,
  onSearchQuery,
  onSearchCaseSensitive,
  onSearchUseRegex,
  onSearchNext,
  onSearchPrev,
  onSearchReplace,
  onSearchReplaceAll,
  openSearch,
  closeSearch,
} = useEditorSearch(editor, {
  // 查找跳转自带 smooth scrollIntoView，期间打字机滚动让位
  onBeforeNavigate: () => typewriter.suppress(420),
});

function createEditor(content: string) {
  if (editor.value) {
    editor.value.destroy();
  }
  // 新编辑器实例 = 文档内容可能整体替换，旧选区范围不再有效。
  lastNonEmptySelection = null;
  // 新文档的大纲位置从头计算，清掉上一文档的缓存避免漏报首次高亮
  lastActiveOutlinePos = null;

  // 标题折叠：按当前文件路径读取/写回持久化状态。新文档（无路径）不持久化。
  const extensions = createEditorExtensions({
    slashMenuRef,
    slashMenuItems,
    slashMenuCommand,
    emojiMenuRef,
    emojiMenuItems,
    emojiMenuCommand,
    aiGhostEnabled: () => aiGhostEnabled.value,
    tabWidth: () => settingsStore.settings.tabWidth,
    lineFocus: () => settingsStore.settings.lineFocus,
    autoPair: () => settingsStore.settings.autoPair,
    // 路径在另存为后会变，这里用取值函数而不是快照值，写回时按最新路径归档
    initialFoldedKeys: () => foldedHeadingsStore.getKeys(foldPath()),
    onFoldedKeysChange: (keys) => foldedHeadingsStore.setKeys(foldPath(), keys),
    aiGhostRequest: async ({ code, offsetInBlock, language, signal }) => {
      const { aiComplete } = await import('../../services/tauri/ai');
      const { useAiConfigStore } = await import('../../stores/aiConfig');
      const aiConfigStore = useAiConfigStore();
      // 与悬浮菜单同一判定：总开关 + 已启用且配置了默认模型的 Provider。
      if (!aiConfigStore.isAiUsable) {
        throw new Error('AI 未启用或未配置模型');
      }
      const provider = aiConfigStore.activeProvider;
      if (!provider?.defaultModelId) {
        throw new Error('AI 未配置');
      }
      signal.aborted = !aiGhostEnabled.value;
      return aiComplete({
        requestId: `ghost-${Date.now()}`,
        providerId: provider.id,
        modelId: provider.defaultModelId,
        feature: 'codeCompletion',
        messages: [
          {
            role: 'user',
            content: `你是代码补全助手。根据以下${language || ''}代码（光标位于 offset=${offsetInBlock} 处），只输出光标处应补全的一行代码，不要解释、不要代码围栏：\n\n\`\`\`\n${code}\n\`\`\``,
          },
        ],
      });
    },
  });

  // 代码模式判断：当前文件是代码文件（language 非空）时，整篇作为单个带语言标识的 code block，
  // 复用 CustomCodeBlock 的 lowlight 高亮与语言切换 UI；否则按 Markdown 解析。
  const codeLanguage = findTab()?.language ?? null;

  // 打开文件时的初始内容必须作为编辑器的「初始文档」提供，而不是建好编辑器后再
  // setContent：setContent 会派发一个替换整篇文档的事务，ProseMirror history 会把
  // 它记成一次可撤销的操作，导致刚打开文件按 Ctrl/Cmd+Z 就把整篇内容清空。
  // 直接用初始 content 构造编辑器，初始文档不进入 undo 历史。
  let initialDoc: Record<string, unknown> | undefined;
  if (content) {
    if (codeLanguage) {
      initialDoc = {
        type: 'doc',
        content: [
          {
            type: 'codeBlock',
            attrs: { language: codeLanguage },
            content: [{ type: 'text', text: content }],
          },
        ],
      };
    } else {
      const schema = getSchema(extensions);
      initialDoc = parseMarkdown(schema, content).toJSON() as unknown as Record<string, unknown>;
    }
  }

  const e = new TiptapEditor({
    extensions,
    ...(initialDoc ? { content: initialDoc } : {}),
    editorProps: {
      attributes: {
        class: 'tiptap-editor',
        // 拼写检查设置此前只存在于设置面板，从未下发到编辑区，开关实际无效。
        spellcheck: resolveSpellcheckAttribute(settingsStore.settings.spellCheck),
      },
      handlePaste: (view, event) => {
        if (!isPastedImage(event)) return false;
        void handleEditorImagePaste(view, event);
        return true;
      },
      // 撤销/重做一律由 ProseMirror 处理并吃掉按键：否则没有可撤销步骤时
      // WebKit 会接管原生 undo，把编辑区恢复到灌入文件内容之前（空白）。
      handleKeyDown: (_view, event) =>
        handleHistoryShortcut(editor.value, event),
    },
    onUpdate: ({ editor: ed }) => {
      debouncedUpdate(ed as unknown as TiptapEditor);
      // 输入同样会移动光标，但 IME / 粘贴路径下选区事件可能滞后一帧，
      // 这里再补一次居中（与选区事件共用同一个 rAF，不会重复滚动）。
      typewriter.schedule();
    },
    onSelectionUpdate: ({ editor: ed }) => {
      updateBubbleMenu(ed as unknown as TiptapEditor);
      emitCursorInfo(ed as unknown as TiptapEditor);
      reportActiveOutlineFromCursor(ed as unknown as TiptapEditor);
      // 光标移动（打字、回车、方向键、点击）后让当前行回到中线。
      // 程序化跳转（大纲、跳行、查找）期间由 suppression 挡掉，不抢滚动落点。
      typewriter.schedule();
    },
    onFocus: () => {
      typewriter.schedule();
    },
  });

  editor.value = e;

  // `/标题引用` 的宿主回调按实例注册：删除 `/查询` 文本后请 App 弹出目录选择器。
  setHeadingRefRequest(e, ({ editor: ed, range }) => {
    const coords = ed.view.coordsAtPos(range.from);
    const anchor = coords
      ? { top: coords.bottom + 4, left: coords.left }
      : { top: 120, left: 120 };
    ed.chain().focus().deleteRange(range).run();
    emit('heading-ref-request', anchor);
  });

  // 同步基线：setContent + appendTransaction 完成后，序列化结果作为 store 基准
  // 避免 parser/serializer round-trip 差异导致误判 dirty
  const baseline = codeLanguage ? e.state.doc.textContent : serializeMarkdown(e.state.doc);

  // 把序列化结果写回标签：content 供视图展示，baseline 作为脏判定基准。
  // 磁盘原文可能因换行/列表标记等归一化差异与编辑器输出不同，只比 baseline
  // 才不会一打开就误判为脏。但脏标签（会话恢复出的未保存修改）不能动基准，
  // 否则脏标记会在挂载瞬间消失。
  tabsStore.syncEditorContent(props.tabId, baseline);
  lastSyncedContent = baseline;

  // 初始内容作为编辑器初始 doc 传入（而非建好后再 setContent），不会派发 onUpdate，
  // 因此大纲/字数不会走 debouncedUpdate 回发。这里主动同步一次，否则打开文档后
  // 右侧目录一直为空，直到用户第一次编辑才出现。
  emit('update', {
    wordCount: getEditorWordCount(e),
    outline: extractEditorOutline(e),
  });
}

// ── 外部内容替换 ──────────────────────────────────────────────
// keep-alive 下编辑器实例不再随标签重建：标签内容被外部改写（重新读盘、
// 另存为后回到原标签、会话恢复）时，必须把新内容灌回 ProseMirror，
// 否则界面仍显示旧文档。判断依据是「内容是否等于自己刚写出去的值」。
function serializedContent(ed: TiptapEditor, isCode: boolean): string {
  return isCode ? ed.state.doc.textContent : serializeMarkdown(ed.state.doc);
}

function applyExternalContent(content: string, resetHistory = false) {
  const ed = editor.value;
  const tab = findTab();
  if (!ed || !tab) return;

  // 打开文件时编辑器往往先以空白文档挂载（标签创建时 content 仍为空，读盘是异步的），
  // 内容随后才灌进来。这次「整篇替换」若记进 undo 历史，用户按一次 Cmd/Ctrl+Z
  // 就会把整篇内容清空成空白——必须让它不进历史（见 replaceDocumentWithoutHistory）。
  // 同时这次替换不算用户编辑，不触发 onUpdate 与脏判定。
  const document = tab.language
    ? {
        type: 'doc',
        content: [
          {
            type: 'codeBlock',
            attrs: { language: tab.language },
            content: content ? [{ type: 'text', text: content }] : [],
          },
        ],
      }
    : parseMarkdown(ed.schema, content).toJSON();

  if (resetHistory) {
    // 历史版本「覆盖恢复」：内容换成快照内容，且撤销栈必须归零，
    // 否则用户按一次 Cmd/Ctrl+Z 就退回恢复前的版本。
    replaceDocumentAndResetHistory(ed, document);
  } else {
    replaceDocumentWithoutHistory(ed, document);
  }

  const baseline = serializedContent(ed, !!tab.language);
  lastSyncedContent = baseline;
  // 只有干净标签才把基准一起对齐（重新读盘、文件被外部修改）；源码模式或
  // 会话恢复带来的未保存改动保留原基准，否则脏状态会被这次替换抹掉。
  tabsStore.syncEditorContent(tab.id, baseline);

  emit('update', { wordCount: getEditorWordCount(ed), outline: extractEditorOutline(ed) });
  scheduleActiveOutlineUpdate();
}

// 覆盖恢复：内容由 replaceDocument 写入、撤销栈由这里重建。
// 两个 watcher 放在同一个 tick 里时按创建顺序执行（内容在前、令牌在后），
// 结果是「内容已是快照内容 + 状态树刚重建」，不会出现内容与撤销栈错位。
watch(
  () => findTab()?.historyResetToken,
  (token, previous) => {
    if (!token || token === previous) return;
    const tab = findTab();
    if (!tab || tab.view.isSourceMode) return;
    applyExternalContent(tab.content, true);
  },
  { flush: 'post' },
);

watch(
  () => findTab()?.content,
  (next) => {
    const ed = editor.value;
    if (!ed || next === undefined || next === lastSyncedContent) return;
    const tab = findTab();
    if (!tab) return;
    // 源码模式期间 textarea 是唯一编辑入口，每次击键都灌回 ProseMirror 代价太大；
    // 等切回富文本时由下面的 isSourceMode 监视统一同步一次。
    if (tab.view.isSourceMode) return;
    // 归一化兜底：序列化器恒补尾部换行，快照内容可能没有
    if (normalized(serializedContent(ed, !!tab.language)) === normalized(next)) {
      lastSyncedContent = next;
      return;
    }
    applyExternalContent(next);
  },
  { flush: 'post' },
);

// 源码 → 富文本：把 textarea 期间累积的内容一次性灌回 ProseMirror。
watch(
  () => findTab()?.view.isSourceMode,
  (isSourceMode) => {
    if (isSourceMode) return;
    const ed = editor.value;
    const tab = findTab();
    if (!ed || !tab) return;
    if (normalized(tab.content) === normalized(serializedContent(ed, !!tab.language))) {
      lastSyncedContent = tab.content;
      return;
    }
    applyExternalContent(tab.content);
  },
  { flush: 'post' },
);

function normalized(content: string): string {
  return content.replace(/\r\n/g, '\n').replace(/\n+$/, '');
}

// ── 更新回调 ──────────────────────────────────────────────────

const debouncedUpdate = debounce((ed: TiptapEditor) => {
  const tab = findTab();
  // 标签已被关闭（关闭瞬间仍可能有一次残留的防抖回调），直接丢弃
  if (!tab) return;
  // 代码模式：整篇即单个 code block，直接用 textContent 作为纯文本写回。
  // 不走 serializeMarkdown（那会把 code block 包成 ``` ``` ``` 围栏，破坏源码）。
  const isCode = !!tab.language;
  const nextContent = isCode ? ed.state.doc.textContent : serializeMarkdown(ed.state.doc);
  // 规范化比较：序列化器总是追加 \n，store 初始值可能是 ''
  const normalizedStored = tab.content.replace(/\n+$/, '');
  const normalizedNew = nextContent.replace(/\n+$/, '');
  if (normalizedNew !== normalizedStored) {
    tabsStore.markUserEdit(tab.id);
    tabsStore.updateContent(tab.id, nextContent);
  }
  // 无论是否有变化都记下，供外部内容监视区分「自己写的」与「被外部改的」
  lastSyncedContent = nextContent;

  const wordCount = getEditorWordCount(ed);
  const outline = extractEditorOutline(ed);

  emit('update', { wordCount, outline });
  // 编辑导致标题位置变化后重新测量当前高亮，避免旧 pos 失效后高亮空窗
  scheduleActiveOutlineUpdate();
}, 300);

function emitCursorInfo(ed: TiptapEditor) {
  const { from } = ed.state.selection;
  const { line, col } = getSourceCursor(ed.state.doc, from);
  const selection = ed.state.selection;
  const selectionText = selection.empty
    ? ''
    : ed.state.doc.textBetween(selection.from, selection.to, '\n');
  rememberSelection(ed);
  emit('update', {
    cursor: { line, col },
    selectionText,
    inTable: ed.isActive('tableCell') || ed.isActive('tableHeader'),
    tableMenu: tableMenuEnabledState(ed),
  });
}

// ── 选区记忆（跨焦点丢失） ───────────────────────────────────
// 打开 AI Dock、点击面板输入框等操作会让编辑器失焦，ProseMirror 在失焦后
// 选区可能被折叠为空（浏览器把 DOM selection 收回到锚点）。此时「@ 引用选区」
// 读不到任何内容。这里记住最后一个非空选区范围，仅在编辑器未聚焦且当前选区
// 为空时回退使用，保证 Dock 里取到的是用户刚才真正选中的内容。
let lastNonEmptySelection: { from: number; to: number } | null = null;

function rememberSelection(ed: TiptapEditor) {
  const { from, to, empty } = ed.state.selection;
  if (!empty && from < to) {
    lastNonEmptySelection = { from, to };
  }
}

/** 取「当前有效选区」：优先实时选区；实时选区已折叠（失焦后 ProseMirror 常把
 *  选区折叠为空）时回退到最近一次非空选区。
 *  注意：不依赖 ed.isFocused 判断——失焦瞬间该标志可能滞后或残留 true，
 *  只要当前没有实际选区且存在记忆范围，就应当使用记忆范围。 */
function resolveSelectionRange(ed: TiptapEditor): { from: number; to: number } | null {
  const { from, to, empty } = ed.state.selection;
  if (!empty && from < to) {
    lastNonEmptySelection = { from, to };
    return { from, to };
  }
  if (lastNonEmptySelection) {
    // 文档可能已变更，位置超界时放弃回退。
    const docSize = ed.state.doc.content.size;
    if (
      lastNonEmptySelection.from <= lastNonEmptySelection.to &&
      lastNonEmptySelection.to <= docSize
    ) {
      return { ...lastNonEmptySelection };
    }
    lastNonEmptySelection = null;
  }
  return null;
}

// ── BubbleMenu ────────────────────────────────────────────────

function updateBubbleMenu(ed: TiptapEditor) {
  // 查找导航（程序化设置选区）期间不弹出悬浮工具条（BubbleMenu）
  if (isSearchNavigating.value) {
    bubbleMenuRef.value?.update(false, 0, 0, {});
    return;
  }
  // 选中图片节点时：浮动工具条对图片无意义，不弹出（图片有自己的缩放手柄与源码编辑）
  if (ed.isActive('image')) {
    bubbleMenuRef.value?.update(false, 0, 0, {});
    return;
  }
  // 选中 wikilink 节点时：浮动工具条对 wikilink 无意义，不弹出
  if (ed.isActive('wikilink')) {
    bubbleMenuRef.value?.update(false, 0, 0, {});
    return;
  }
  // 光标在 wikilink 源码文本中时（⌘/Ctrl+单击进入编辑），也不弹出
  {
    const $cursor = ed.state.selection.$anchor;
    if ($cursor.parent.isTextblock) {
      const childIndex = $cursor.index();
      // 光标停在块末尾（gap position）时 index() === childCount，
      // 此时 child() 会越界抛 RangeError。大纲跳转等程序化选区常落在
      // 标题行尾这种 gap 位置，视为「不在 wikilink 源码里」直接跳过检测。
      if (childIndex < $cursor.parent.childCount) {
        const child = $cursor.parent.child(childIndex);
        if (child?.isText && /^\[\[([^\]|]+)(?:\|([^\]]*))?\]\]$/.test(child.text ?? '')) {
          bubbleMenuRef.value?.update(false, 0, 0, {});
          return;
        }
      }
    }
  }
  const { from, to, empty } = ed.state.selection;

  // 表格内（光标位于单元格中）：即使选区为空也弹出表格工具条
  const inTable = ed.isActive('tableCell') || ed.isActive('tableHeader');

  // 悬浮菜单显隐开关（设置-编辑）：对应菜单关闭时不弹出，避免弹出又消失的闪烁。
  if (inTable ? !settingsStore.settings.showTableBubbleMenu : !settingsStore.settings.showBubbleMenu) {
    bubbleMenuRef.value?.update(false, 0, 0, {});
    return;
  }

  if (empty && !inTable) {
    bubbleMenuRef.value?.update(false, 0, 0, {});
    return;
  }

  // 获取选区坐标（表格内用光标位置；文本选区用起止中点）
  const coords = ed.view.coordsAtPos(from);
  const left = empty ? coords.left : (coords.left + ed.view.coordsAtPos(to).left) / 2;
  const top = coords.top;

  // 检测当前 marks
  const marks = {
    bold: ed.isActive('bold'),
    italic: ed.isActive('italic'),
    code: ed.isActive('code'),
    codeBlock: ed.isActive('codeBlock'),
    link: ed.isActive('link'),
  };

  const linkAttributes = ed.getAttributes('link') as { href?: unknown };
  const linkHref = typeof linkAttributes.href === 'string' ? linkAttributes.href : undefined;

  bubbleMenuRef.value?.update(true, left, top, marks, linkHref, inTable);
}

function onBubbleMenuAction(type: string, data?: BubbleMenuActionData) {
  if (type === 'copy' || type === 'cut') {
    void handleClipboardAction(type);
    return;
  }
  runBubbleMenuAction(editor.value, type, data);
}

/** 悬浮菜单剪切/复制：与原生 Ctrl+C 复制同口径（选区序列化为 Markdown）。
 *  剪切额外删除选区；执行后清空记忆选区，避免后续误引用。 */
async function handleClipboardAction(type: 'copy' | 'cut') {
  const ed = editor.value;
  if (!ed) return;
  const range = resolveSelectionRange(ed);
  if (!range || range.from === range.to) return;

  const markdown = serializeSelection(ed.state.doc, range.from, range.to);
  if (!markdown) return;

  try {
    await writeText(markdown);
  } catch {
    return;
  }

  if (type === 'cut') {
    ed.chain().focus().deleteSelection().run();
    lastNonEmptySelection = null;
  }
}

/** 悬浮菜单「AI 解析」下拉：把命令 id 交给 App 级编排。
 *  不在此处直接调 AI 服务——AI 会话编排与 Dock 展开属于 App 组合职责。 */
function onBubbleMenuAiAction(commandId: string) {
  emit('ai-command', commandId);
}

// ── 容器点击 ──────────────────────────────────────────────────

function handleContainerClick(event: MouseEvent) {
  // 点击编辑器空白区域时聚焦到编辑器末尾
  const target = event.target as HTMLElement;
  if (target === editorWrapRef.value) {
    editor.value?.commands.focus('end');
  }
}

// ── 拖放：图片上传 + 文件引用 ──────────────────────────────────
// 拖放监听挂在编辑区整个包裹层（含内容下方空白）上，而不是 ProseMirror 的内容
// DOM，这样无论是否先点过编辑器、拖到哪个位置都能接收：
//   - 文件树图片拖入 —— 引用已有文件，写入相对路径，不复制到 .images/；
//   - 文件树其它文件拖入 —— 插入指向该文件的相对路径 wikilink；
//   - 文件树目录拖入 —— 不处理（dragover 直接给禁止光标）；
//   - OS 文件拖入 —— 读取图片字节落盘到文档同级 .images/，插入相对路径。
// 非上述拖拽（如编辑器内文本拖动）不拦截，交由 ProseMirror 默认逻辑处理。

function onEditorDragOver(event: DragEvent) {
  const docPath = findTab()?.path ?? null;
  const treeEffect = resolveTreeEntryDropEffect(event, docPath);
  if (treeEffect) {
    // 即使是 'none' 也要 preventDefault，否则光标反馈会被宿主默认行为覆盖
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = treeEffect;
    return;
  }
  if (isEditorImageDragOver(event)) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }
}

function onEditorDrop(event: DragEvent) {
  const view = editor.value?.view;
  if (!view) return;
  // OS 文件拖入时，窗口级原生拖放事件也带着同一批路径。两个通道认领一次拖拽：
  // 已被原生通道处理过就只吃掉事件（防止 webview 导航/ProseMirror 默认处理），
  // 不再重复插图或开标签。文件树内部拖拽没有 files，不参与认领。
  const osFileNames = Array.from(event.dataTransfer?.files ?? []).map((file) => file.name);
  if (osFileNames.length > 0 && claimDrop(osFileNames, 'dom')) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  // 按鼠标放开位置插入，并阻止 ProseMirror 默认处理，避免重复插入。
  // 未被接管（编辑器内文本拖动等）时不 stopPropagation，交回 ProseMirror。
  if (handleEditorImageDrop(view, event, findTab()?.path ?? null)) {
    event.stopPropagation();
  }
}

// ── Wikilink 跳转（带 dirty 检查） ──────────────────────────────

/** ⌘/Ctrl+单击 wikilink：通知 App 层打开文件（App 层负责 dirty 检查与保存确认）。 */
function onWikilinkOpen(resolvedPath: string) {
  emit('wikilink-open', resolvedPath);
}

function onEditorClick(event: MouseEvent) {
  // 传入当前文档目录，让相对路径 wikilink（./notes/a.md）能解析成绝对路径
  const docPath = findTab()?.path ?? null;
  handleEditorLinkClick(
    event,
    onWikilinkOpen,
    docPath ? dirname(docPath) : undefined,
    onHeadingRefJump,
  );
}

/** 单击标题引用：解析到本文档的标题位置则跳转；找不到则上报 App 修复。 */
function onHeadingRefJump(target: string) {
  const ed = editor.value;
  if (!ed) return;
  const paths = buildHeadingRefPaths(
    extractEditorOutline(ed).map((item) => ({ pos: item.pos, level: item.level, text: item.text })),
  );
  const path = findHeadingRefPath(target, paths);
  if (path) {
    scrollToPosition(path.pos);
  } else {
    emit('heading-ref-missing', target);
  }
}

// ── 生命周期 ──────────────────────────────────────────────────

onMounted(() => {
  createEditor(props.initialContent || '');
  const wrap = editorWrapRef.value;
  if (wrap) {
    // 捕获阶段监听，先于 ProseMirror 内层监听处理图片拖放
    wrap.addEventListener('dragover', onEditorDragOver, true);
    wrap.addEventListener('drop', onEditorDrop, true);
    // 大纲反向高亮：滚动容器被动监听 scroll，rAF 节流计算当前标题
    wrap.addEventListener('scroll', scheduleActiveOutlineUpdate, { passive: true });
    // Wikilink 跳转：捕获阶段监听 click，确保在 ProseMirror 处理前拦截
    wrap.addEventListener('click', onEditorClick, true);
  }
  // 打字机滚动的指针状态监听（按下在容器、松开在 window）
  attachPointerListeners();
  // 设置先于挂载生效时 watcher 不会触发，这里补一次尾部留白测量
  startTypewriterTailTracking();
  // 源码/编辑模式切换后，把光标恢复到切换前所在的源码行
  // 同步调用：editor 已在本 onMounted 创建完成，滚动在 scrollToPosition 内部 rAF 异步完成，
  // 避免在 App 端的 nextTick 清空 pendingCursorLine 之后才读取 props.initialLine。
  const initialLine = props.initialLine;
  if (initialLine && initialLine > 0) {
    scrollToLine(initialLine);
  } else {
    // 初次打开文档也要高亮首个标题（scroll 事件此时通常尚未触发）
    scheduleActiveOutlineUpdate();
  }
});

onBeforeUnmount(() => {
  const wrap = editorWrapRef.value;
  if (wrap) {
    wrap.removeEventListener('dragover', onEditorDragOver, true);
    wrap.removeEventListener('drop', onEditorDrop, true);
    wrap.removeEventListener('scroll', scheduleActiveOutlineUpdate);
    wrap.removeEventListener('click', onEditorClick, true);
  }
  detachPointerListeners();
  typewriterResizeObserver?.disconnect();
  typewriterResizeObserver = null;
  if (activeScrollFrame) cancelAnimationFrame(activeScrollFrame);
  typewriter.dispose();
  // 卸载前把防抖里待写入的内容落库，否则「输入后立刻关标签」会丢掉最后 300ms
  debouncedUpdate.flush();
  debouncedUpdate.cancel();
  editor.value?.destroy();
  editor.value = null;
});

// ── 大纲反向高亮 ──────────────────────────────────────────────
// 编辑器滚动时，取视口判定线（容器顶部下方约 4 行）之上最近的标题作为当前标题，
// 通过 update 事件上报给大纲面板高亮。用 rAF 节流，避免高频 scroll 触发布局抖动。

let activeScrollFrame = 0;
let lastActiveOutlinePos: number | null = null;

/** 选区变化（点击标题 / 拖动选区 / 键盘移动光标）时按光标所在章节上报高亮。 */
function reportActiveOutlineFromCursor(ed: TiptapEditor) {
  const activePos = findOutlinePosForCursor(extractEditorOutline(ed), ed.state.selection.from);
  if (activePos !== lastActiveOutlinePos) {
    lastActiveOutlinePos = activePos;
    emit('update', { activeOutlinePos: activePos });
  }
}

function measureAndReportActiveOutline() {
  activeScrollFrame = 0;
  const ed = editor.value;
  const wrap = editorWrapRef.value;
  if (!ed || !wrap) return;

  const headings = extractEditorOutline(ed);
  if (headings.length === 0) {
    if (lastActiveOutlinePos !== null) {
      lastActiveOutlinePos = null;
      emit('update', { activeOutlinePos: null });
    }
    return;
  }

  const wrapTop = wrap.getBoundingClientRect().top;
  const view = ed.view;
  const positioned = headings
    .map((h) => {
      const dom = view.nodeDOM(h.pos);
      if (!(dom instanceof HTMLElement)) return null;
      return { pos: h.pos, top: dom.getBoundingClientRect().top - wrapTop };
    })
    .filter((h): h is { pos: number; top: number } => h !== null);

  if (positioned.length === 0) return;

  const lineHeight = parseFloat(getComputedStyle(view.dom).lineHeight);
  const threshold = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight * 4 : 96;
  const activePos = findActiveOutlinePos(positioned, threshold);
  if (activePos !== lastActiveOutlinePos) {
    lastActiveOutlinePos = activePos;
    emit('update', { activeOutlinePos: activePos });
  }
}

function scheduleActiveOutlineUpdate() {
  if (activeScrollFrame) return;
  activeScrollFrame = requestAnimationFrame(measureAndReportActiveOutline);
}

// 在 doc 中设置光标并滚动到目标位置（靠顶部留 3-4 行）
function scrollToPosition(pos: number) {
  if (!editor.value) return;
  // 大纲定位自带落点（标题靠上），打字机滚动让位，不把刚定位的标题拽回中线。
  typewriter.suppress(320);
  const docSize = editor.value.state.doc.content.size;
  const target = Math.max(0, Math.min(pos, docSize));
  const view = editor.value.view;
  const wrap = editorWrapRef.value;
  if (!wrap) return;

  // 大纲点击：若目标标题被折叠（自身或祖先），先展开，让目标重新可见。
  // 展开会派发事务、改变 DOM，因此后续测量放到下一帧（rAF 内已满足）。
  const expandTr = expandHeadingForPos(editor.value.state, target);
  if (expandTr) view.dispatch(expandTr);

  // 计算标题末尾位置，让光标停在「行尾」而不是行首
  const heading = editor.value.state.doc.resolve(target).nodeAfter;
  const endPos = heading ? Math.min(target + heading.nodeSize - 1, docSize) : target;

  // 关键：必须先聚焦、再设置选区。
  // 从侧栏（大纲 / 文件树）点击时编辑器处于失焦状态，此时直接 setTextSelection
  // 只更新了 ProseMirror 内部 state，并未写入 DOM；随后 focus() 会按浏览器 DOM
  // 里残留的旧光标恢复选区，导致「点了大纲但光标没动」。
  // 先 focus 让编辑器拿到 DOM 焦点，再 setTextSelection，最后在下一帧兜底重设一次，
  // 确保即使 focus 触发了 selectionchange 也不会把新光标冲掉。
  view.dom.focus({ preventScroll: true });
  editor.value.commands.setTextSelection(endPos);

  requestAnimationFrame(() => {
    // 兜底：若聚焦流程把光标挪走，重新写回目标位置。
    if (editor.value && editor.value.state.selection.from !== endPos) {
      editor.value.commands.setTextSelection(endPos);
    }

    let node: HTMLElement | null = view.nodeDOM(target) as HTMLElement | null;
    if (!(node instanceof HTMLElement)) {
      const d = view.domAtPos(target);
      node = d.node instanceof HTMLElement ? d.node : d.node.parentElement;
      while (node && node !== view.dom && !/^H[1-6]$/i.test(node.tagName)) {
        node = node.parentElement;
      }
    }
    if (!(node instanceof HTMLElement) || node === view.dom) return;
    const nodeRect = node.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const delta = nodeRect.top - wrapRect.top;
    const lineHeight = parseFloat(getComputedStyle(view.dom).lineHeight) || nodeRect.height;
    const topMargin = lineHeight * 3.5;
    const maxScroll = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
    wrap.scrollTop = Math.max(0, Math.min(wrap.scrollTop + delta - topMargin, maxScroll));
  });
}

// 把光标定位到「第 line 行」（源码行号），用于源码/编辑模式切换后保持视线
function scrollToLine(line: number) {
  if (!editor.value || !line || line < 1) return;
  typewriter.suppress(320);
  const doc = editor.value.state.doc;
  const map = serializeWithMap(doc);
  const pos = lineToPmPos(map, line);
  const view = editor.value.view;
  const wrap = editorWrapRef.value;
  if (!wrap) return;

  // 光标放在该行首个文本字符处（行首内容位置），而非块末尾。
  // 先聚焦再设选区：失焦状态下 setTextSelection 不写 DOM，focus 会恢复旧光标。
  view.dom.focus({ preventScroll: true });
  editor.value.commands.setTextSelection(pos);

  requestAnimationFrame(() => {
    if (editor.value && editor.value.state.selection.from !== pos) {
      editor.value.commands.setTextSelection(pos);
    }
    // 找到 pos 所在的顶层块级 DOM 元素（其父即为 .ProseMirror）
    const d = view.domAtPos(pos);
    let node: Node | null = d.node;
    if (!(node instanceof HTMLElement)) node = node.parentElement;
    while (node && node.parentElement && node.parentElement !== view.dom) {
      node = node.parentElement;
    }
    if (!(node instanceof HTMLElement) || node.parentElement !== view.dom) return;

    const nodeRect = node.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const delta = nodeRect.top - wrapRect.top;
    const lineHeight = parseFloat(getComputedStyle(view.dom).lineHeight) || nodeRect.height;
    const topMargin = lineHeight * 2.5; // 顶部保留约 2-3 行
    const maxScroll = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
    wrap.scrollTop = Math.max(0, Math.min(wrap.scrollTop + delta - topMargin, maxScroll));
  });
}

// 「跳转到行」：把光标放到指定源码行，并把该行滚动到视口约 40% 高度处。
// 与 scrollToLine 的区别是滚动落点：这里按容器高度比例定位，而不是顶部留固定行数，
// 长文档跳转时视线更容易落在屏幕中部（与 VS Code / Typora 的跳转手感一致）。
function gotoLine(line: number) {
  if (!editor.value || !line || line < 1) return;
  typewriter.suppress(320);
  const doc = editor.value.state.doc;
  const map = serializeWithMap(doc);
  const pos = lineToPmPos(map, line);
  const view = editor.value.view;
  const wrap = editorWrapRef.value;
  if (!wrap) return;

  // 先聚焦再设选区：失焦状态下 setTextSelection 不写 DOM，focus 会恢复旧光标。
  view.dom.focus({ preventScroll: true });
  editor.value.commands.setTextSelection(pos);

  requestAnimationFrame(() => {
    if (editor.value && editor.value.state.selection.from !== pos) {
      editor.value.commands.setTextSelection(pos);
    }
    const d = view.domAtPos(pos);
    let node: Node | null = d.node;
    if (!(node instanceof HTMLElement)) node = node.parentElement;
    while (node && node.parentElement && node.parentElement !== view.dom) {
      node = node.parentElement;
    }
    if (!(node instanceof HTMLElement) || node.parentElement !== view.dom) return;

    const nodeRect = node.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const delta = nodeRect.top - wrapRect.top;
    // 目标行落在可视区 40% 高度处
    const targetOffset = wrap.clientHeight * 0.4;
    const maxScroll = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
    wrap.scrollTop = Math.max(0, Math.min(wrap.scrollTop + delta - targetOffset, maxScroll));
  });
}

// 「搜索结果跳转」：选中命中词本身，并把所在块滚到视口 40% 处。
// 与 gotoLine 共用滚动落点；映射不到精确位置时退回行级定位。
function gotoLineColumn(line: number, column: number, matchLen = 0) {
  if (!editor.value || !line || line < 1) return;
  typewriter.suppress(320);
  const map = serializeWithMap(editor.value.state.doc);
  const charCol = Math.max(1, column);
  const startOffset = lineColumnToSrcOffset(map.markdown, line, charCol);
  const endOffset =
    matchLen > 0
      ? lineColumnToSrcOffset(map.markdown, line, charCol + matchLen)
      : startOffset;

  const from = srcOffsetToPmPos(map, startOffset);
  if (from == null) {
    // 该行没有逐字符映射（引用块 / 表格 / 公式等），只能落在块起始位置
    gotoLine(line);
    return;
  }
  const toRaw = matchLen > 0 ? srcOffsetToPmPos(map, endOffset) : null;
  const to = toRaw != null && toRaw > from ? toRaw : from;

  const view = editor.value.view;
  const wrap = editorWrapRef.value;
  if (!wrap) return;

  view.dom.focus({ preventScroll: true });
  editor.value.commands.setTextSelection({ from, to });

  requestAnimationFrame(() => {
    const d = view.domAtPos(from);
    let node: Node | null = d.node;
    if (!(node instanceof HTMLElement)) node = node.parentElement;
    while (node && node.parentElement && node.parentElement !== view.dom) {
      node = node.parentElement;
    }
    if (!(node instanceof HTMLElement) || node.parentElement !== view.dom) return;

    const nodeRect = node.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const delta = nodeRect.top - wrapRect.top;
    const targetOffset = wrap.clientHeight * 0.4;
    const maxScroll = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
    wrap.scrollTop = Math.max(0, Math.min(wrap.scrollTop + delta - targetOffset, maxScroll));
  });
}

// ── 标题折叠：收起 / 展开全部（模板按钮与外部调用共用）──────────

function collapseAllHeadings() {
  const tr = editor.value ? collapseAllHeadingsTx(editor.value.state) : null;
  if (tr && editor.value) editor.value.view.dispatch(tr);
  return !!tr;
}

function expandAllHeadings() {
  const tr = editor.value ? expandAllHeadingsTx(editor.value.state) : null;
  if (tr && editor.value) editor.value.view.dispatch(tr);
  return !!tr;
}

// ── Expose ────────────────────────────────────────────────────

defineExpose({
  scrollToPos: (pos: number) => scrollToPosition(pos),
  scrollToLine: (line: number) => scrollToLine(line),
  gotoLine: (line: number) => gotoLine(line),
  gotoLineColumn: (line: number, column: number, matchLen?: number) =>
    gotoLineColumn(line, column, matchLen),
  /** 把防抖里待写入的内容立刻落库（保存 / 切标签 / 关闭前调用）。 */
  flushUpdate: () => {
    debouncedUpdate.flush();
  },
  getScrollTop: () => editorWrapRef.value?.scrollTop ?? 0,
  setScrollTop: (top: number) => {
    const wrap = editorWrapRef.value;
    if (!wrap) return;
    wrap.scrollTop = Math.max(0, top);
    scheduleActiveOutlineUpdate();
  },
  /** 标签切换后恢复光标所在源码行（不改变视图模式）。 */
  setCursorLine: (line: number) => scrollToLine(line),
  getContent: () => {
    if (!editor.value) return '';
    return serializeMarkdown(editor.value.state.doc);
  },
  getDoc: () => editor.value?.state.doc ?? null,
  getSelectionMarkdown: () => {
    if (!editor.value) return '';
    // 失焦后选区可能被折叠：回退到最近一次非空选区，避免 AI Dock 里 @ 引用取不到内容。
    const range = resolveSelectionRange(editor.value);
    if (!range) return '';
    // 代码块内选区取「原始代码」（与复制同口径）：serializeFragment 会把切片里的
    // 裸文本包成段落并转义，代码中的 \n、\[ 等字符会带上转义符，因此绕开序列化器。
    return serializeSelection(editor.value.state.doc, range.from, range.to);
  },
  getEditorView: () => editor.value?.view ?? null,
  /** 窗口级拖入图片：在当前光标处插入图片节点（脏状态由 onUpdate 链路处理）。 */
  insertImage: (src: string, alt: string): boolean => {
    const view = editor.value?.view;
    return view ? insertImageAtCoords(view, null, src, alt) : false;
  },
  /** 把一段 Markdown 文本插入编辑器：
   *  - 有选区（含失焦后记忆的选区）→ 替换该选区；
   *  - 无选区 → 在光标处插入。
   *  文本按 Markdown 解析为节点，保留标题/列表/代码块等结构，
   *  而不是作为纯文本插入。返回是否成功插入。 */
  insertMarkdown: async (markdown: string): Promise<boolean> => {
    const ed = editor.value;
    if (!ed || !markdown.trim()) {
      return false;
    }
    const range = resolveSelectionRange(ed);
    const docSize = ed.state.doc.content.size;
    const from = range ? range.from : Math.max(0, Math.min(ed.state.selection.from, docSize));
    const to = range ? range.to : from;

    // 纯文本（无块级语法）走简单插入，避免把普通句子解析成额外段落。
    const hasBlockSyntax = /^(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```|\|)/m.test(markdown);
    if (!hasBlockSyntax) {
      ed.chain().focus().insertContentAt({ from, to }, markdown).run();
    } else {
      const parsed = parseMarkdown(ed.schema, markdown);
      ed.chain().focus().insertContentAt({ from, to }, parsed.content.toJSON()).run();
    }

    // 记忆范围已消费，清除以免影响后续操作。
    lastNonEmptySelection = null;

    // AI 插入属于用户确认的编辑动作，走正常脏状态与保存流程。
    const nextContent = serializeMarkdown(ed.state.doc);
    tabsStore.markUserEdit(props.tabId);
    tabsStore.updateContent(props.tabId, nextContent);
    lastSyncedContent = nextContent;
    return true;
  },
  /** 删除当前选区（含失焦后记忆的选区），供工具栏「剪切」使用。
   *  与 insertMarkdown 同口径：属于用户编辑动作，立即同步落库，避免脏标滞后。 */
  deleteSelection: (): boolean => {
    const ed = editor.value;
    if (!ed) return false;
    const range = resolveSelectionRange(ed);
    if (!range) return false;
    ed.chain().focus().deleteRange({ from: range.from, to: range.to }).run();
    // 记忆范围已消费，清除以免影响后续操作。
    lastNonEmptySelection = null;

    const nextContent = serializeMarkdown(ed.state.doc);
    tabsStore.markUserEdit(props.tabId);
    tabsStore.updateContent(props.tabId, nextContent);
    lastSyncedContent = nextContent;
    return true;
  },
  hasFocus: () => editor.value?.isFocused ?? false,
  /** 当前是否可加链接：必须有选中文字（记忆选区也算）。 */
  canApplyLink: (): boolean => {
    const ed = editor.value;
    if (!ed) return false;
    return resolveSelectionRange(ed) !== null;
  },
  /** 选区所在链接的地址（不在链接内返回 null），用于「编辑链接」时预填。 */
  getActiveLinkHref: (): string | null => {
    const ed = editor.value;
    if (!ed || !ed.isActive('link')) return null;
    const attrs = ed.getAttributes('link') as { href?: unknown };
    return typeof attrs.href === 'string' && attrs.href ? attrs.href : null;
  },
  /** 把（含失焦记忆的）选区包成链接；成功后立即落库，与 deleteSelection 同口径。 */
  applyLink: (href: string): boolean => {
    const ed = editor.value;
    const range = ed ? resolveSelectionRange(ed) : null;
    const url = href.trim();
    if (!ed || !range || !url) return false;

    ed.chain()
      .focus()
      .setTextSelection({ from: range.from, to: range.to })
      .extendMarkRange('link')
      .setLink({ href: url })
      .run();
    lastNonEmptySelection = null;

    const nextContent = serializeMarkdown(ed.state.doc);
    tabsStore.markUserEdit(props.tabId);
    tabsStore.updateContent(props.tabId, nextContent);
    lastSyncedContent = nextContent;
    return true;
  },
  /** 在当前光标 / 选区处插入一个标题引用 wikilink 节点。 */
  insertHeadingRef: (target: string, alias: string): boolean => {
    const ed = editor.value;
    if (!ed || !target || !alias) return false;
    const range = resolveSelectionRange(ed);
    const from = range ? range.from : ed.state.selection.from;
    const to = range ? range.to : from;
    const node = ed.schema.nodes.wikilink.create({ target, alias });
    ed.chain().focus().insertContentAt({ from, to }, node).run();
    lastNonEmptySelection = null;

    const nextContent = serializeMarkdown(ed.state.doc);
    tabsStore.markUserEdit(props.tabId);
    tabsStore.updateContent(props.tabId, nextContent);
    lastSyncedContent = nextContent;
    return true;
  },
  /** 把某个已存在的标题引用修复为新的 target / alias。 */
  repairHeadingRef: (oldTarget: string, target: string, alias: string): boolean => {
    const ed = editor.value;
    if (!ed || !oldTarget || !target || !alias) return false;
    let found = false;
    const tr = ed.state.tr;
    ed.state.doc.descendants((node, pos) => {
      if (found || node.type.name !== 'wikilink') return;
      if (node.attrs.target !== oldTarget) return;
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, target, alias });
      found = true;
    });
    if (!found) return false;
    ed.view.dispatch(tr);

    const nextContent = serializeMarkdown(ed.state.doc);
    tabsStore.markUserEdit(props.tabId);
    tabsStore.updateContent(props.tabId, nextContent);
    lastSyncedContent = nextContent;
    return true;
  },
  /** 移除选区内的链接（保留文字）。 */
  removeLink: (): boolean => {
    const ed = editor.value;
    if (!ed) return false;
    const range = resolveSelectionRange(ed);
    if (range) {
      ed.chain()
        .focus()
        .setTextSelection({ from: range.from, to: range.to })
        .extendMarkRange('link')
        .unsetLink()
        .run();
    } else {
      ed.chain().focus().unsetLink().run();
    }
    lastNonEmptySelection = null;

    const nextContent = serializeMarkdown(ed.state.doc);
    tabsStore.markUserEdit(props.tabId);
    tabsStore.updateContent(props.tabId, nextContent);
    lastSyncedContent = nextContent;
    return true;
  },
  focus: () => {
    editor.value?.commands.focus('end');
  },
  executeCommand: (commandId: string) => executeEditorCommand(editor.value, commandId),
  /** 收起 / 展开全部标题（供外部调用；模板按钮也复用同一实现）。 */
  collapseAllHeadings,
  expandAllHeadings,
  undo: () => editor.value?.commands.undo(),
  redo: () => editor.value?.commands.redo(),
  openSearch: (_showReplace = false) => {
    openSearch();
    searchBarRef.value?.setShowReplace(_showReplace);
  },
  closeSearch,
});
</script>
