<template>
  <div
    v-show="visible"
    ref="menuRef"
    class="bubble-menu"
    :style="{ left: `${pos.left}px`, top: `${pos.top}px`, transform: 'translate(-50%, -120%)' }"
    @mousedown.prevent
    @click.stop
  >
    <!-- 主工具栏：光标位于表格中时隐藏（表格场景只显示表格工具条）；可被设置关闭 -->
    <div v-if="!inTable && showContentMenu" class="bubble-menu-toolbar">
      <button :class="btnClass(activeMarks.bold)" title="加粗" @click="exec('bold')">
        <span class="font-bold text-lg">B</span>
      </button>
      <button :class="btnClass(activeMarks.italic)" title="斜体" @click="exec('italic')">
        <span class="italic text-lg">I</span>
      </button>
      <button :class="btnClass(activeMarks.code)" title="行内代码" @click="exec('code')">
        <span class="font-mono text-sm">&lt;/&gt;</span>
      </button>
      <button
        :class="btnClass(activeMarks.codeBlock)"
        title="转换为代码块"
        @click="exec('codeBlock')"
      >
        <span class="font-mono text-sm">{ }</span>
      </button>
      <button :class="btnClass(activeMarks.link)" title="链接" @click="toggleLinkInput">
        <span>🔗</span>
      </button>
      <div class="bubble-menu-divider"></div>
      <button class="bubble-menu-heading-btn" title="正文" @click="exec('paragraph')">T</button>
      <button class="bubble-menu-heading-btn" @click="exec('h1')">H1</button>
      <button class="bubble-menu-heading-btn" @click="exec('h2')">H2</button>
      <button class="bubble-menu-heading-btn" @click="exec('h3')">H3</button>
      <button class="bubble-menu-heading-btn" @click="exec('h4')">H4</button>
      <!-- 剪切/复制：选中文本后可用，位于 AI 功能之前 -->
      <div class="bubble-menu-divider"></div>
      <button
        class="bubble-menu-btn"
        title="剪切选区"
        :disabled="!hasSelection"
        @click="exec('cut')"
      >
        ✂
      </button>
      <button
        class="bubble-menu-btn"
        title="复制选区"
        :disabled="!hasSelection"
        @click="exec('copy')"
      >
        ⧉
      </button>
      <!-- AI 命令下拉：未启用 AI 或未配置模型时整组禁用 -->
      <div class="bubble-menu-divider"></div>
      <div ref="aiMenuRef" class="bubble-menu-ai">
        <button
          class="bubble-menu-btn bubble-menu-ai-trigger"
          :class="{ 'bubble-menu-btn--active': aiMenuOpen }"
          :disabled="!aiAvailable"
          :title="aiAvailable ? 'AI 解析选中内容' : aiUnavailableReason || 'AI 不可用'"
          :aria-expanded="aiMenuOpen"
          aria-haspopup="menu"
          @click="toggleAiMenu"
        >
          <span class="bubble-menu-ai-label">AI</span>
          <span class="bubble-menu-ai-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="aiMenuOpen" class="bubble-menu-ai-dropdown" role="menu">
          <button
            v-for="item in aiCommands"
            :key="item.id"
            class="bubble-menu-ai-item"
            role="menuitem"
            type="button"
            :title="item.description"
            @click="runAiCommand(item.id)"
          >
            <CommandIcon class="bubble-menu-ai-item-icon" :icon="item.icon" />
            <span class="bubble-menu-ai-item-text">
              <span class="bubble-menu-ai-item-title">{{ item.title }}</span>
              <span class="bubble-menu-ai-item-desc">{{ item.description }}</span>
            </span>
          </button>
          <p v-if="!hasSelection" class="bubble-menu-ai-hint">请先选中文本再使用 AI 命令</p>
        </div>
      </div>
    </div>

    <!-- 表格工具条（光标位于表格内时显示）；可被设置关闭 -->
    <div v-if="inTable && showTableMenu" class="bubble-menu-toolbar bubble-menu-table-bar">
      <button
        class="bubble-menu-btn"
        title="在左侧插入列"
        :disabled="!can('table.addColumnBefore')"
        @click="exec('table.addColumnBefore')"
      >
        ⇤∣
      </button>
      <button
        class="bubble-menu-btn"
        title="在右侧插入列"
        :disabled="!can('table.addColumnAfter')"
        @click="exec('table.addColumnAfter')"
      >
        ∣⇥
      </button>
      <button
        class="bubble-menu-btn bubble-menu-btn--danger"
        title="删除当前列"
        :disabled="!can('table.deleteColumn')"
        @click="exec('table.deleteColumn')"
      >
        ✕列
      </button>
      <div class="bubble-menu-divider"></div>
      <button
        class="bubble-menu-btn"
        title="在上方插入行"
        :disabled="!can('table.addRowBefore')"
        @click="exec('table.addRowBefore')"
      >
        ↑行
      </button>
      <button
        class="bubble-menu-btn"
        title="在下方插入行"
        :disabled="!can('table.addRowAfter')"
        @click="exec('table.addRowAfter')"
      >
        ↓行
      </button>
      <button
        class="bubble-menu-btn bubble-menu-btn--danger"
        title="删除当前行"
        :disabled="!can('table.deleteRow')"
        @click="exec('table.deleteRow')"
      >
        ✕行
      </button>
      <div class="bubble-menu-divider"></div>
      <button
        class="bubble-menu-btn"
        title="切换表头列"
        :disabled="!can('table.toggleHeaderColumn')"
        @click="exec('table.toggleHeaderColumn')"
      >
        ⤓头列
      </button>
      <button
        class="bubble-menu-btn"
        title="切换表头行"
        :disabled="!can('table.toggleHeaderRow')"
        @click="exec('table.toggleHeaderRow')"
      >
        ⤓头行
      </button>
      <div class="bubble-menu-divider"></div>
      <button
        class="bubble-menu-btn"
        title="列左对齐（:---）"
        :disabled="!can('table.setColumnAlign.left')"
        @click="exec('table.setColumnAlign.left')"
      >
        左齐
      </button>
      <button
        class="bubble-menu-btn"
        title="列居中对齐（:---:）"
        :disabled="!can('table.setColumnAlign.center')"
        @click="exec('table.setColumnAlign.center')"
      >
        中齐
      </button>
      <button
        class="bubble-menu-btn"
        title="列右对齐（---:）"
        :disabled="!can('table.setColumnAlign.right')"
        @click="exec('table.setColumnAlign.right')"
      >
        右齐
      </button>
      <button
        class="bubble-menu-btn"
        title="清除列对齐"
        :disabled="!can('table.setColumnAlign.none')"
        @click="exec('table.setColumnAlign.none')"
      >
        清齐
      </button>
      <div class="bubble-menu-divider"></div>
      <button
        class="bubble-menu-btn"
        title="合并选中的单元格"
        :disabled="!can('table.mergeCells')"
        @click="exec('table.mergeCells')"
      >
        合并
      </button>
      <button
        class="bubble-menu-btn"
        title="拆分当前合并单元格"
        :disabled="!can('table.splitCell')"
        @click="exec('table.splitCell')"
      >
        拆分
      </button>
    </div>

    <!-- 链接输入区 -->
    <div v-if="showLinkInput" class="bubble-menu-link-section">
      <input
        ref="linkInputRef"
        v-model="linkUrl"
        type="url"
        placeholder="输入链接地址..."
        class="bubble-menu-input"
        @keydown.enter="applyLink"
        @keydown.escape="cancelLink"
      />
      <button class="bubble-menu-btn-primary" @click="applyLink">确定</button>
      <button v-if="activeMarks.link" class="bubble-menu-btn-danger" @click="removeLink">
        移除
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, reactive, nextTick, onBeforeUnmount, onMounted } from 'vue';
import type { Editor as TiptapEditor } from '@tiptap/vue-3';
import { BUBBLE_MENU_AI_COMMANDS, canRunTableCommand } from '../tiptap/editor-commands';
import CommandIcon from '../../CommandIcon.vue';
import { useAiConfigStore } from '../../../stores/aiConfig';
import { useSettingsStore } from '../../../stores/settings';

type BubbleMenuActionData = {
  href?: string;
};

type ActiveMarks = {
  bold: boolean;
  italic: boolean;
  code: boolean;
  codeBlock: boolean;
  link: boolean;
};

const props = defineProps<{
  editor: TiptapEditor | null;
  onAction: (type: string, data?: BubbleMenuActionData) => void;
  /** 触发 AI 功能（由上层转发到 App 级 AI 编排）。 */
  onAiAction?: (commandId: string) => void;
}>();

const visible = ref(false);
const pos = reactive({ left: 0, top: 0 });
const inTable = ref(false);
const activeMarks = reactive({
  bold: false,
  italic: false,
  code: false,
  codeBlock: false,
  link: false,
});

// ── AI 命令下拉 ──────────────────────────────────────────────
const aiConfigStore = useAiConfigStore();
const settingsStore = useSettingsStore();
/** 内容悬浮菜单 / 表格悬浮菜单显隐（设置-编辑，缺省显示）。 */
const showContentMenu = computed(() => settingsStore.settings.showBubbleMenu);
const showTableMenu = computed(() => settingsStore.settings.showTableBubbleMenu);
const aiMenuOpen = ref(false);
const aiMenuRef = ref<HTMLElement | null>(null);
const aiCommands = BUBBLE_MENU_AI_COMMANDS;

/** AI 是否可用：总开关打开 + 存在「已启用且配置了默认模型」的 Provider。
 *  不可用时整组 AI 入口禁用，并给出可读原因。 */
const aiAvailable = computed(() => aiConfigStore.isAiUsable);
const aiUnavailableReason = computed(() => aiConfigStore.aiUnavailableReason);

/** 当前是否有实际选中的文本（AI 命令为选区类功能）。
 *  编辑器 state 不是响应式的，故在 update() 时同步到本地 ref，
 *  不在此处直接读 props.editor.state（否则下拉里的提示会停留在旧值）。 */
const hasSelection = ref(false);

function toggleAiMenu() {
  if (!aiAvailable.value) return;
  aiMenuOpen.value = !aiMenuOpen.value;
}

function closeAiMenu() {
  aiMenuOpen.value = false;
}

function runAiCommand(commandId: string) {
  closeAiMenu();
  if (!aiAvailable.value) return;
  props.onAiAction?.(commandId);
}

/** 点击下拉外部区域时收起（工具条本身在 @mousedown.prevent 下，不会失焦）。 */
function onDocumentClick(event: MouseEvent) {
  if (!aiMenuOpen.value) return;
  const target = event.target as Node | null;
  if (aiMenuRef.value && target && !aiMenuRef.value.contains(target)) {
    closeAiMenu();
  }
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick, true);
  // AI 配置可能尚未加载（例如启动后直接选中文字）：加载一次以使禁用判定准确。
  if (!aiConfigStore.isLoaded) {
    void aiConfigStore.load();
  }
});

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick, true);
});

// 表格命令可用性判断（依赖光标位于单元格内）
const can = (commandId: string): boolean => canRunTableCommand(props.editor, commandId);

// 链接输入相关
const showLinkInput = ref(false);
const linkUrl = ref('');
const linkInputRef = ref<HTMLInputElement | null>(null);

const btnClass = (active: boolean) => ['bubble-menu-btn', active ? 'bubble-menu-btn--active' : ''];

const exec = (type: string) => {
  props.onAction(type);
};

// 切换链接输入区
const toggleLinkInput = () => {
  showLinkInput.value = !showLinkInput.value;
  if (showLinkInput.value) {
    nextTick(() => {
      linkInputRef.value?.focus();
    });
  }
};

// 应用链接
const applyLink = () => {
  if (linkUrl.value.trim()) {
    props.onAction('link', { href: linkUrl.value.trim() });
  }
  showLinkInput.value = false;
  linkUrl.value = '';
};

// 移除链接
const removeLink = () => {
  props.onAction('unlink');
  showLinkInput.value = false;
  linkUrl.value = '';
};

// 取消链接输入
const cancelLink = () => {
  showLinkInput.value = false;
  linkUrl.value = '';
};

// 暴露更新方法给插件调用
defineExpose({
  update(
    show: boolean,
    left: number,
    top: number,
    marks: Partial<ActiveMarks>,
    linkHref?: string,
    inTableFlag = false,
  ) {
    inTable.value = inTableFlag;
    // 对应悬浮菜单被设置关闭时整体隐藏，避免残留空浮层。
    visible.value = show && (inTableFlag ? showTableMenu.value : showContentMenu.value);
    pos.left = left;
    pos.top = top;
    Object.assign(activeMarks, marks);

    // 同步「是否有选中文本」：AI 命令是选区类功能，下拉里据此提示。
    const selection = props.editor?.state.selection;
    hasSelection.value = Boolean(selection && !selection.empty && selection.from < selection.to);

    // 工具条隐藏或 AI 变为不可用时收起下拉，避免残留浮层。
    if (!show || !aiAvailable.value) {
      closeAiMenu();
    }

    // 如果已有链接，填充 URL
    if (linkHref) {
      linkUrl.value = linkHref;
    }

    // 关闭链接输入区（除非正在编辑链接）
    if (!marks.link) {
      showLinkInput.value = false;
      linkUrl.value = '';
    }
  },
});
</script>

<style scoped>
.bubble-menu {
  position: fixed;
  z-index: 50;
  display: flex;
  flex-direction: column;
  padding: 4px;
  background-color: var(--popover-bg);
  border: 1px solid var(--popover-border);
  border-radius: var(--radius-md);
  box-shadow: var(--popover-shadow);
  transition: all 0.2s;
}

.bubble-menu-toolbar {
  display: flex;
  align-items: center;
  gap: 4px;
}

.bubble-menu-table-bar {
  flex-wrap: wrap;
}

/* 分隔线只在表格条紧跟主工具栏时绘制：表格场景主工具栏已隐藏，
   不再命中，避免菜单顶部出现多余的横线。 */
.bubble-menu-toolbar + .bubble-menu-table-bar {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--border-light);
}

.bubble-menu-table-bar .bubble-menu-btn {
  width: auto;
  height: 28px;
  padding: 0 6px;
  font-size: 12px;
}

.bubble-menu-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.bubble-menu-btn--danger {
  color: var(--error-color);
}

.bubble-menu-btn--danger:hover:not(:disabled) {
  background-color: var(--error-bg);
}

.bubble-menu-btn {
  display: flex;
  height: 32px;
  width: 32px;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-sm);
  color: var(--text-color);
  background-color: transparent;
  transition: background-color 0.15s;
  cursor: pointer;
  border: none;
}

.bubble-menu-btn:hover {
  background-color: var(--hover-bg);
}

.bubble-menu-btn--active {
  background-color: var(--primary-light);
  color: var(--primary-color);
}

.bubble-menu-divider {
  margin: 0 4px;
  height: 16px;
  width: 1px;
  background-color: var(--border-color);
}

/* ── AI 命令下拉 ── */
.bubble-menu-ai {
  position: relative;
}

.bubble-menu-ai-trigger {
  width: auto;
  gap: 2px;
  padding: 0 8px;
  font-size: 12px;
  font-weight: 600;
}

.bubble-menu-ai-trigger:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.bubble-menu-ai-caret {
  font-size: 9px;
  line-height: 1;
}

.bubble-menu-ai-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  min-width: 232px;
  padding: 4px;
  background-color: var(--popover-bg);
  border: 1px solid var(--popover-border);
  border-radius: var(--radius-md);
  box-shadow: var(--popover-shadow);
}

.bubble-menu-ai-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: none;
  border-radius: var(--radius-sm);
  background-color: transparent;
  color: var(--text-color);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.15s;
}

.bubble-menu-ai-item:hover {
  background-color: var(--hover-bg);
}

.bubble-menu-ai-item-icon {
  flex-shrink: 0;
  font-size: 13px;
  line-height: 1.4;
}

.bubble-menu-ai-item-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.bubble-menu-ai-item-title {
  font-size: 12px;
  font-weight: 600;
}

.bubble-menu-ai-item-desc {
  font-size: 11px;
  opacity: 0.66;
  line-height: 1.35;
}

.bubble-menu-ai-hint {
  margin: 2px 8px 4px;
  font-size: 11px;
  opacity: 0.6;
}

.bubble-menu-heading-btn {
  padding: 4px 8px;
  font-size: 12px;
  border-radius: var(--radius-sm);
  background-color: transparent;
  color: var(--text-color);
  cursor: pointer;
  border: none;
  transition: background-color 0.15s;
}

.bubble-menu-heading-btn:hover {
  background-color: var(--hover-bg);
}

.bubble-menu-link-section {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--border-light);
  display: flex;
  align-items: center;
  gap: 4px;
}

.bubble-menu-input {
  width: 180px;
  padding: 4px 8px;
  font-size: 12px;
  background-color: var(--input-bg);
  border: 1px solid var(--input-border);
  border-radius: var(--radius-sm);
  color: var(--text-color);
  outline: none;
}

.bubble-menu-input:focus {
  border-color: var(--input-focus-border);
  box-shadow: var(--input-focus-shadow);
}

.bubble-menu-input::placeholder {
  color: var(--input-placeholder);
}

.bubble-menu-btn-primary {
  padding: 4px 8px;
  font-size: 12px;
  background-color: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border-radius: var(--radius-sm);
  cursor: pointer;
  border: none;
  transition: background-color 0.15s;
}

.bubble-menu-btn-primary:hover {
  background-color: var(--btn-primary-hover);
}

.bubble-menu-btn-danger {
  padding: 4px 8px;
  font-size: 12px;
  background-color: transparent;
  color: var(--error-color);
  border-radius: var(--radius-sm);
  cursor: pointer;
  border: none;
  transition: background-color 0.15s;
}

.bubble-menu-btn-danger:hover {
  background-color: var(--error-bg);
}
</style>
