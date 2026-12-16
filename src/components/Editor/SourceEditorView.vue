<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useSettingsStore } from '../../stores/settings';
import { centeredScrollTop } from './typewriter-scroll';
import { useTypewriterScroll } from './use-typewriter-scroll';
import { useSourceSearch } from './useSourceSearch';
import SearchBar from './SearchBar.vue';

const props = defineProps<{
  content: string;
  initialLine?: number | null;
}>();

const emit = defineEmits<{
  (e: 'update-content', content: string): void;
  (e: 'cursor', payload: { line: number; col: number; selectionText: string }): void;
}>();

const settingsStore = useSettingsStore();
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const gutterRef = ref<HTMLElement | null>(null);
const searchBarRef = ref<InstanceType<typeof SearchBar> | null>(null);

// 当前行高亮：用等宽镜像测量光标所在「视觉行」的实际位置。
// textarea 里长行会自动折行，按「逻辑行号 × 行高」推算会每折一行就多偏一行，
// 文档越往下偏差越大；镜像和 textarea 用同一套字体、宽度与换行规则。
const currentLine = ref(1);
const caretMirrorRef = ref<HTMLElement | null>(null);
const mirrorContent = ref('');
const mirrorSplit = ref(0);
const caretVisualTop = ref(16);
const caretVisualHeight = ref(28);
const sourceScrollTop = ref(0);
const sourcePaddingInline = ref(16);
const caretMirrorStyle = ref<Record<string, string>>({});
const highlightStyle = computed<Record<string, string>>(() => ({
  position: 'absolute',
  top: `${caretVisualTop.value - sourceScrollTop.value}px`,
  left: `${sourcePaddingInline.value}px`,
  right: `${sourcePaddingInline.value}px`,
  height: `${caretVisualHeight.value}px`,
}));
// 有选区时隐藏当前行灰底，让选区背景自己显示。
const hasSelection = ref(false);

// ── 查找 / 替换（源码模式）──────────────────────────────────
const {
  isSearchVisible,
  searchMatchCount,
  searchCurrentIndex,
  searchRegexError,
  onSearchQuery,
  onSearchCaseSensitive,
  onSearchUseRegex,
  onSearchNext,
  onSearchPrev,
  onSearchReplace,
  onSearchReplaceAll,
  openSearch,
  closeSearch,
} = useSourceSearch({
  getTextarea: () => textareaRef.value,
  getContent: () => textareaRef.value?.value ?? '',
  onContentChange: (content) => emit('update-content', content),
  onBeforeNavigate: () => typewriter.suppress(420),
  onAfterNavigate: (line: number) => {
    // 搜索跳转用 gotoLine，focus=false 不抢搜索框焦点
    gotoLine(line, undefined, undefined, false);
  },
});

// ── 打字机滚动（源码模式）────────────────────────────────────
// textarea 无法按「任意位置」取矩形，只能按行号 × 行高推算，因此行高必须与
// textarea 的实际计算样式一致（模板里 line-height: 1.75rem / padding: 1rem）。
// 调度、抑制与指针让位与编辑模式共用 use-typewriter-scroll.ts。
const typewriterScrollEnabled = () => settingsStore.settings.typewriterScroll;

const {
  scroller: typewriter,
  attachPointerListeners,
  detachPointerListeners,
} = useTypewriterScroll(
  {
    isEnabled: typewriterScrollEnabled,
    measure: (): { current: number; target: number } | null => {
      const ta = textareaRef.value;
      if (!ta) return null;
      return {
        current: ta.scrollTop,
        target: centeredScrollTop(
          caretVisualTop.value + caretVisualHeight.value / 2,
          ta.clientHeight,
          ta.scrollTop,
          Math.max(0, ta.scrollHeight - ta.clientHeight),
        ),
      };
    },
    apply: (top) => {
      const ta = textareaRef.value;
      if (!ta) return;
      ta.scrollTop = top;
      // textarea 自身的 scroll 事件会同步行号栏与高亮镜像层；
      // 程序化赋值也可能不派发 scroll（部分环境），这里显式同步一次。
      syncScroll();
    },
  },
  {
    isEnabled: typewriterScrollEnabled,
    getElement: () => textareaRef.value,
  },
);

// 打字机滚动开启时给 textarea 补一段下内边距，让最后一行也能滚到中线。
// 行号栏必须补上同样的下内边距，否则两者 scrollHeight 不同，滚到底部时
// scrollTop 各自夹取到不同上限，行号会与正文错位。
// 关闭时同样保持 1rem，与 textarea 原有的下内边距对齐。
const typewriterBottomPad = computed(() =>
  settingsStore.settings.typewriterScroll ? '50vh' : '1rem',
);

const textareaStyle = computed(() => ({
  lineHeight: '1.75rem',
  padding: '1rem',
  paddingBottom: typewriterBottomPad.value,
  color: 'var(--text-color)',
  backgroundColor: 'var(--bg-color)',
}));

// 行号栏：每行一个数字，行高与文本区严格一致以保证对齐
const lineCount = computed(() => Math.max(1, props.content.split('\n').length));
const lineNumbers = computed(() =>
  Array.from({ length: lineCount.value }, (_, i) => i + 1).join('\n'),
);

function handleInput(event: Event) {
  emit('update-content', (event.target as HTMLTextAreaElement).value);
  emitCursor();
}

/** 用镜像节点量出光标所在视觉行的顶部和行高（含折行）。
 *  pos 缺省时读 ta.selectionStart（聚焦时可靠）；跳转时直接传入位置。 */
function measureCaretLine(pos?: number) {
  const ta = textareaRef.value;
  const mirror = caretMirrorRef.value;
  if (!ta || !mirror) return;

  const style = getComputedStyle(ta);
  sourcePaddingInline.value = parseFloat(style.paddingLeft) || 16;
  sourceScrollTop.value = ta.scrollTop;
  const p = pos ?? ta.selectionStart;
  const before = ta.value.slice(0, p);
  currentLine.value = before.split('\n').length;

  // 镜像必须跟 textarea 使用相同的字体、字距、行高、内边距和可用宽度，
  // 且保持 white-space: pre-wrap，折行位置才会与 textarea 完全一致。
  mirror.style.width = `${ta.clientWidth}px`;
  mirror.style.font = style.font;
  mirror.style.fontFamily = style.fontFamily;
  mirror.style.fontSize = style.fontSize;
  mirror.style.fontWeight = style.fontWeight;
  mirror.style.letterSpacing = style.letterSpacing;
  mirror.style.lineHeight = style.lineHeight;
  mirror.style.tabSize = style.tabSize;
  mirror.style.padding = style.padding;
  mirror.style.border = style.border;
  mirror.style.boxSizing = 'border-box';
  caretMirrorStyle.value = { font: style.font, lineHeight: style.lineHeight };

  // 光标行高直接取 textarea 的计算行高：零宽字符的 Range 只有字形高度，
  // 拿来当背景高度会明显偏小。
  caretVisualHeight.value = parseFloat(style.lineHeight) || 28;

  // 用光标前的文本在镜像里插入换行；浏览器的自动折行会一并计入。
  mirrorContent.value = before;
  mirrorSplit.value = before.length;
  requestAnimationFrame(() => {
    const range = document.createRange();
    const node = mirror.firstChild;
    if (!node) return;
    range.setStart(node, Math.min(mirrorSplit.value, node.textContent?.length ?? 0));
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    const mirrorRect = mirror.getBoundingClientRect();
    if (!mirrorRect.height) return;
    // 折叠 Range 的 top 落在字形顶部；行框顶部还要补回上半行距，
    // 否则高亮会贴着文字顶边、下半部分留白偏多。
    const lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 28;
    const leading = Math.max(0, (lineHeight - (rect.height || lineHeight)) / 2);
    caretVisualTop.value = rect.top - mirrorRect.top - leading;
  });
}

// gotoLine 程序化滚动时，@scroll 事件会用过期的 selectionStart 覆盖 currentLine，
// 用标志位跳过这次 scroll 事件里的 measureCaretLine。
let skipScrollMeasure = false;

function onScroll() {
  if (skipScrollMeasure) {
    skipScrollMeasure = false;
    const ta = textareaRef.value;
    if (!ta) return;
    if (gutterRef.value) gutterRef.value.scrollTop = ta.scrollTop;
    sourceScrollTop.value = ta.scrollTop;
    return;
  }
  syncScroll();
}

function syncScroll(pos?: number) {
  const ta = textareaRef.value;
  if (!ta) return;
  if (gutterRef.value) gutterRef.value.scrollTop = ta.scrollTop;
  sourceScrollTop.value = ta.scrollTop;
  measureCaretLine(typeof pos === 'number' ? pos : undefined);
}

function syncSourceMetrics() {
  if (!textareaRef.value) return;
  syncScroll();
}

// textarea 内容会被输入法 / 程序化替换，行号和当前行都以实际 DOM 值为准。
watch(
  () => props.content,
  () => {
    const ta = textareaRef.value;
    if (ta) currentLine.value = ta.value.slice(0, ta.selectionStart).split('\n').length;
  },
);

// Tab 缩进（与所见即所得编辑器同一语义）：
//  - 无选区：在光标处插入「Tab 宽度」个空格；
//  - 有选区：所有涉及行行首插入该数量的空格；
//  - Shift+Tab：行首删除至多该数量的空格；行首无空格则该行不动。
// 接管 Tab 避免浏览器默认把焦点移出文本域。
function handleTabKeydown(event: KeyboardEvent) {
  const ta = textareaRef.value;
  if (!ta || event.key !== 'Tab') return;
  event.preventDefault();

  const width = Math.max(1, Math.floor(settingsStore.settings.tabWidth || 4));
  const value = ta.value;
  const selStart = ta.selectionStart;
  const selEnd = ta.selectionEnd;

  if (selStart === selEnd) {
    ta.setRangeText(' '.repeat(width), selStart, selEnd, 'end');
    emit('update-content', ta.value);
    return;
  }

  const startLine = value.lastIndexOf('\n', selStart - 1) + 1;
  const endLine = value.indexOf('\n', selEnd);
  const end = endLine === -1 ? value.length : endLine;
  const block = value.slice(startLine, end);

  if (event.shiftKey) {
    const dedented = block
      .split('\n')
      .map((line) => {
        const leading = (line.match(/^ */) ?? [''])[0].length;
        return line.slice(Math.min(leading, width));
      })
      .join('\n');
    if (dedented === block) return; // 行首均无空格，不执行任何动作
    ta.setRangeText(dedented, startLine, end, 'end');
    emit('update-content', ta.value);
    ta.setSelectionRange(startLine, startLine + dedented.length);
    return;
  }

  const indented = block
    .split('\n')
    .map((line) => ' '.repeat(width) + line)
    .join('\n');
  ta.setRangeText(indented, startLine, end, 'end');
  emit('update-content', ta.value);
  ta.setSelectionRange(selStart + width, selEnd + width * indented.split('\n').length);
}

function emitCursor() {
  const ta = textareaRef.value;
  if (!ta) return;
  hasSelection.value = ta.selectionStart !== ta.selectionEnd;
  const pos = ta.selectionStart;
  const before = ta.value.slice(0, pos);
  currentLine.value = before.split('\n').length;
  const lastNl = before.lastIndexOf('\n');
  const col = pos - lastNl;
  const selectionText =
    ta.selectionStart !== ta.selectionEnd ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : '';
  emit('cursor', { line: currentLine.value, col, selectionText });
  // 光标移动（点击 / 方向键 / 输入）后立刻重算当前行，不等滚动事件
  measureCaretLine();
  // 打字机滚动启用时再把当前行滚到中线
  typewriter.schedule();
}

let layoutObserver: ResizeObserver | null = null;

onMounted(() => {
  syncSourceMetrics();
  applyInitialCursor();
  attachPointerListeners();
  layoutObserver = new ResizeObserver(syncSourceMetrics);
  if (textareaRef.value) layoutObserver.observe(textareaRef.value);
  window.addEventListener('resize', syncSourceMetrics);
});

onBeforeUnmount(() => {
  detachPointerListeners();
  typewriter.dispose();
  layoutObserver?.disconnect();
  window.removeEventListener('resize', syncSourceMetrics);
});

// 切换到源码模式时，把光标恢复到编辑模式所在的源码行，并滚动该行到可视区
function applyInitialCursor() {
  const ta = textareaRef.value;
  if (!ta) {
    emitCursor();
    return;
  }
  if (props.initialLine && props.initialLine >= 1) {
    typewriter.suppress(320);
    const lines = props.content.split('\n');
    const target = Math.min(props.initialLine - 1, lines.length - 1);
    let offset = 0;
    for (let i = 0; i < target; i++) offset += lines[i].length + 1;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(offset, offset);
    measureCaretLine();
    requestAnimationFrame(() => {
      const maxScroll = Math.max(0, ta.scrollHeight - ta.clientHeight);
      ta.scrollTop = Math.max(
        0,
        Math.min(caretVisualTop.value - caretVisualHeight.value * 2, maxScroll),
      );
      syncScroll();
    });
  }
  emitCursor();
}

// 「跳转到行」（源码模式）：把光标放到目标行，并让该行落在可视区约 40% 高度处。
// 传入 column / matchLen 时直接选中命中词（跨文件搜索结果跳转）；不传则落在行首。
// 行高/内边距从 textarea 计算样式读取，避免与模板里的 1.75rem / 1rem 重复硬编码。
function gotoLine(line: number, column?: number, matchLen?: number, focus = true) {
  const ta = textareaRef.value;
  if (!ta || !line || line < 1) return;
  // 跳转落点由这里决定（40% 高度），打字机滚动让位
  typewriter.suppress(320);
  const lines = props.content.split('\n');
  const target = Math.min(line - 1, lines.length - 1);
  let offset = 0;
  for (let i = 0; i < target; i++) offset += lines[i].length + 1;

  // 列按字符计（与后端口径一致）；用码点数组换算成 code unit 偏移，emoji 不会被切半。
  const targetLine = lines[target] ?? '';
  const charStart = Math.max(0, (column ?? 1) - 1);
  const startPrefix = Array.from(targetLine).slice(0, charStart).join('');
  const hitText =
    matchLen && matchLen > 0
      ? Array.from(targetLine).slice(charStart, charStart + matchLen).join('')
      : '';
  const selectionStart = offset + startPrefix.length;
  const selectionEnd = selectionStart + hitText.length;

  if (focus) ta.focus({ preventScroll: true });
  ta.setSelectionRange(selectionStart, selectionEnd);
  currentLine.value = target + 1;

  const targetOffset = ta.clientHeight * 0.4;
  measureCaretLine(selectionStart);
  requestAnimationFrame(() => {
    skipScrollMeasure = true;
    const maxScroll = Math.max(0, ta.scrollHeight - ta.clientHeight);
    ta.scrollTop = Math.max(0, Math.min(caretVisualTop.value - targetOffset, maxScroll));
    syncScroll(selectionStart);
    // 兜底：scrollTop 未变化时 scroll 事件不触发，用 setTimeout 复位标志
    setTimeout(() => { skipScrollMeasure = false; }, 0);
  });

  emitCursor();
}

// 「纯文本粘贴」（源码模式）：textarea 自身粘贴本就是纯文本，
// 这里供菜单项 / 命令面板在键盘路径之外触发时使用：
// 有选区替换选区，无选区插入到光标处，并把光标移到插入内容之后。
function insertPlainText(text: string) {
  const ta = textareaRef.value;
  if (!ta || !text) return;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  ta.setRangeText(text, start, end, 'end');
  ta.focus({ preventScroll: true });
  emit('update-content', ta.value);
  currentLine.value = ta.value.slice(0, ta.selectionStart).split('\n').length;
  syncScroll();
  emitCursor();
}

/** 当前 textarea 选区文本（工具栏「复制 / 剪切」在源码模式下取用）。 */
function getSelectedText(): string {
  const ta = textareaRef.value;
  if (!ta) return '';
  return ta.value.slice(ta.selectionStart, ta.selectionEnd);
}

/** 删除 textarea 当前选区（工具栏「剪切」）；返回是否真的删除了内容。 */
function deleteSelection(): boolean {
  const ta = textareaRef.value;
  if (!ta) return false;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  if (start === end) return false;
  ta.setRangeText('', start, end, 'end');
  ta.focus({ preventScroll: true });
  emit('update-content', ta.value);
  currentLine.value = ta.value.slice(0, ta.selectionStart).split('\n').length;
  syncScroll();
  emitCursor();
  return true;
}

/** 撤销（源码模式）：textarea 原生 undo，需先聚焦 */
function undo() {
  const ta = textareaRef.value;
  if (!ta) return;
  ta.focus({ preventScroll: true });
  document.execCommand('undo');
  emit('update-content', ta.value);
  currentLine.value = ta.value.slice(0, ta.selectionStart).split('\n').length;
  syncScroll();
  emitCursor();
}

/** 重做（源码模式）：textarea 原生 redo */
function redo() {
  const ta = textareaRef.value;
  if (!ta) return;
  ta.focus({ preventScroll: true });
  document.execCommand('redo');
  emit('update-content', ta.value);
  currentLine.value = ta.value.slice(0, ta.selectionStart).split('\n').length;
  syncScroll();
  emitCursor();
}

defineExpose({
  gotoLine: (line: number, column?: number, matchLen?: number) =>
    gotoLine(line, column, matchLen),
  insertPlainText: (text: string) => insertPlainText(text),
  getSelectedText: () => getSelectedText(),
  deleteSelection: () => deleteSelection(),
  getTotalLines: () => Math.max(1, props.content.split('\n').length),
  getCurrentLine: () => currentLine.value,
  openSearch: (showReplace?: boolean) => {
    openSearch();
    searchBarRef.value?.setShowReplace(showReplace ?? false);
  },
  closeSearch,
  undo,
  redo,
});
</script>

<template>
  <div class="h-full w-full flex" style="background-color: var(--bg-color)">
    <div
      v-if="settingsStore.settings.showLineNumbers"
      ref="gutterRef"
      class="source-gutter select-none overflow-hidden text-right pr-2 font-mono text-[11px]"
      style="
        width: 3.5rem;
        line-height: 1.75rem;
        padding-top: 1rem;
        white-space: pre;
        color: var(--muted-color);
        border-right: 1px solid var(--border-color);
        background-color: var(--sidebar-bg);
        opacity: 0.55;
        flex-shrink: 0;
      "
      :style="{ paddingBottom: typewriterBottomPad }"
    >
      {{ lineNumbers }}
    </div>

    <div class="source-editor-body h-full w-full relative">
      <textarea
        ref="textareaRef"
        class="flex-1 h-full w-full resize-none outline-none font-mono text-sm border-none"
        :style="textareaStyle"
        :value="content"
        :spellcheck="settingsStore.settings.spellCheck"
        placeholder="在此输入 Markdown 源码..."
        @input="handleInput"
        @keydown="handleTabKeydown"
        @scroll="onScroll"
        @click="emitCursor"
        @keyup="emitCursor"
        @select="emitCursor"
      ></textarea>

      <!-- 当前行高亮按镜像量出的视觉行定位，滚动/折行都跟随 textarea -->
      <div
        class="source-line-highlight-layer"
        :class="{ 'has-selection': hasSelection, 'search-active': isSearchVisible }"
        :style="highlightStyle"
      />

      <!-- 不可见的等宽镜像：只用于测量光标所在的视觉行 -->
      <div
        ref="caretMirrorRef"
        class="source-caret-mirror"
        aria-hidden="true"
        :style="caretMirrorStyle"
        v-text="mirrorContent"
      />

      <!-- 查找 / 替换面板 -->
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
  </div>
</template>

<style scoped>
.source-editor-body {
  min-width: 0;
}

/* 当前行高亮：跟随 textarea 的 scrollTop 定位，尺寸直接取计算样式。
 * 用中性灰底，与蓝色选区明显区分，避免选中的文字淹没在当前行底色里。 */
.source-line-highlight-layer {
  overflow: hidden;
  pointer-events: none;
  background-color: rgba(15, 23, 42, 0.045);
  border-radius: 6px;
  z-index: 1;
}

/* 深色模式下高亮提亮，保证在深色背景上的辨识度 */
html.dark .source-line-highlight-layer {
  background-color: rgba(205, 214, 244, 0.07);
}

/* 选区颜色保持蓝色且比当前行更深；::selection 之上的镜像层只画中性色，
 * 两者叠加时选区依然清晰可辨。深色下 textarea 选区偏暗，适度提亮。 */
.source-editor-body textarea::selection {
  background-color: rgba(99, 102, 241, 0.26);
}

html.dark .source-editor-body textarea::selection {
  background-color: rgba(129, 140, 248, 0.42);
}

/* 有选区时隐藏当前行灰底，整行选区的背景交给原生 ::selection。
 * （整行选择时 ::selection 自身已经贯通到 textarea 的可视右缘。） */
.source-line-highlight-layer.has-selection {
  background-color: transparent;
}

html.dark .source-line-highlight-layer.has-selection {
  background-color: transparent;
}

/* 光标测量镜像：与 textarea 同宽同字体同换行规则，铺在编辑区下方不可见。 */
.source-caret-mirror {
  position: absolute;
  top: 0;
  left: 0;
  visibility: hidden;
  pointer-events: none;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: normal;
  z-index: -1;
}

/* 搜索激活时当前行高亮更醒目：蓝色底 */
.source-line-highlight-layer.search-active {
  background-color: rgba(59, 130, 246, 0.12);
}

html.dark .source-line-highlight-layer.search-active {
  background-color: rgba(96, 165, 250, 0.15);
}
</style>
