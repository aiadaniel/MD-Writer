<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { TabState } from '../../stores/tabs';

const props = defineProps<{
  tabs: TabState[];
  activeId: string;
}>();

const emit = defineEmits<{
  (e: 'activate', id: string): void;
  (e: 'close', id: string): void;
  (e: 'close-others', id: string): void;
  (e: 'close-right', id: string): void;
  (e: 'close-left', id: string): void;
  (e: 'close-saved'): void;
  (e: 'move', from: number, to: number): void;
  (e: 'new'): void;
}>();

const listRef = ref<HTMLElement | null>(null);
const dragIndex = ref<number | null>(null);
const dragOverIndex = ref<number | null>(null);

/** 标签显示名：图片标签显示图片名，文档标签显示文件名。 */
function tabLabel(tab: TabState): string {
  if (tab.view.viewMode === 'image') {
    return tab.view.imagePath?.split(/[/\\]/).pop() ?? '图片';
  }
  if (!tab.path) return '未命名';
  return tab.path.split(/[/\\]/).pop() ?? tab.path;
}

/** 悬浮提示用完整路径，未保存文档提示「未保存」。 */
function tabTitle(tab: TabState): string {
  const name = tabLabel(tab);
  const location =
    tab.view.viewMode === 'image'
      ? tab.view.imagePath
      : tab.path
        ? tab.path
        : '尚未保存到磁盘';
  return `${name}\n${location ?? ''}`;
}

function onDragStart(index: number, event: DragEvent) {
  dragIndex.value = index;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    // 部分 WebView 只有写入数据后才允许 drop 事件
    event.dataTransfer.setData('text/plain', String(index));
  }
}

function onDragOver(index: number, event: DragEvent) {
  if (dragIndex.value === null) return;
  event.preventDefault();
  dragOverIndex.value = index;
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
}

function onDrop(index: number) {
  const from = dragIndex.value;
  resetDrag();
  if (from === null || from === index) return;
  emit('move', from, index);
}

function resetDrag() {
  dragIndex.value = null;
  dragOverIndex.value = null;
}

// 激活项变化（快捷键跳转、命令面板、关闭标签）后把标签滚入可视区，
// 标签多到溢出时不会出现「切过去了但看不见」。
watch(
  () => props.activeId,
  async (id) => {
    if (!id) return;
    await nextTick();
    const el = listRef.value?.querySelector<HTMLElement>(`[data-tab-id="${id}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  },
  { immediate: true },
);

// ── 右键菜单 ────────────────────────────────────────────────────
// 菜单挂在 body 上（Teleport）：.tab-bar 是横向滚动容器，菜单放里面会被裁掉。
const menu = ref<{ visible: boolean; x: number; y: number; tabId: string | null }>({
  visible: false,
  x: 0,
  y: 0,
  tabId: null,
});
const menuEl = ref<HTMLElement | null>(null);
const menuPos = ref({ left: 0, top: 0 });

/** 被右键的那个标签在数组里的下标，-1 表示菜单没打开。 */
const menuIndex = computed(() => {
  const id = menu.value.tabId;
  return id ? props.tabs.findIndex((tab) => tab.id === id) : -1;
});

const canCloseOthers = computed(() => menuIndex.value >= 0 && props.tabs.length > 1);
const canCloseRight = computed(
  () => menuIndex.value >= 0 && menuIndex.value < props.tabs.length - 1,
);
const canCloseLeft = computed(() => menuIndex.value > 0);
const canCloseSaved = computed(() => props.tabs.some((tab) => !tab.isDirty));

/** 贴边时把菜单拉回视口内，避免右键窗口右下角的标签时菜单被裁掉。 */
function fitMenu(x: number, y: number) {
  const margin = 8;
  const rect = menuEl.value?.getBoundingClientRect();
  const width = rect?.width ?? 160;
  const height = rect?.height ?? 190;
  return {
    left: Math.max(margin, Math.min(x, window.innerWidth - margin - width)),
    top: Math.max(margin, Math.min(y, window.innerHeight - margin - height)),
  };
}

function openMenu(event: MouseEvent, tab: TabState) {
  // 阻止冒泡：document 上的「点别处关闭」监听会立刻把刚打开的菜单关掉
  event.stopPropagation();
  menu.value = { visible: true, x: event.clientX, y: event.clientY, tabId: tab.id };
  menuPos.value = { left: event.clientX, top: event.clientY };
  void nextTick(() => {
    menuPos.value = fitMenu(menu.value.x, menu.value.y);
  });
}

function closeMenu() {
  menu.value.visible = false;
}

type MenuAction = 'close' | 'close-others' | 'close-right' | 'close-left' | 'close-saved';

function runMenuAction(action: MenuAction) {
  const id = menu.value.tabId;
  // 先关菜单再执行：关闭流程会弹确认框，菜单留着会挡在上面
  closeMenu();
  if (action === 'close-saved') {
    emit('close-saved');
    return;
  }
  if (!id) return;
  if (action === 'close') emit('close', id);
  else if (action === 'close-others') emit('close-others', id);
  else if (action === 'close-right') emit('close-right', id);
  else emit('close-left', id);
}

function onMenuKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && menu.value.visible) {
    closeMenu();
  }
}

// 点击别处 / 失焦 / 缩放 / 滚动（含标签栏横向滚动）都关掉菜单，
// 否则菜单会停在已经移位的位置上
onMounted(() => {
  document.addEventListener('click', closeMenu);
  document.addEventListener('keydown', onMenuKeydown);
  window.addEventListener('blur', closeMenu);
  window.addEventListener('resize', closeMenu);
  window.addEventListener('scroll', closeMenu, true);
});

onUnmounted(() => {
  document.removeEventListener('click', closeMenu);
  document.removeEventListener('keydown', onMenuKeydown);
  window.removeEventListener('blur', closeMenu);
  window.removeEventListener('resize', closeMenu);
  window.removeEventListener('scroll', closeMenu, true);
});
</script>

<template>
  <div ref="listRef" class="tab-bar" role="tablist" aria-label="打开的文档">
    <div
      v-for="(tab, index) in tabs"
      :key="tab.id"
      class="tab"
      :class="{
        'is-active': tab.id === activeId,
        'is-dragover': dragOverIndex === index && dragIndex !== index,
      }"
      :data-tab-id="tab.id"
      :title="tabTitle(tab)"
      role="tab"
      :aria-selected="tab.id === activeId"
      draggable="true"
      @click="emit('activate', tab.id)"
      @mousedown.middle.prevent="emit('close', tab.id)"
      @contextmenu.prevent="openMenu($event, tab)"
      @dragstart="onDragStart(index, $event)"
      @dragover="onDragOver(index, $event)"
      @drop="onDrop(index)"
      @dragend="resetDrag"
    >
      <span class="tab-label">{{ tabLabel(tab) }}</span>
      <span v-if="tab.isDirty" class="tab-dot" title="未保存"></span>
      <button
        type="button"
        class="tab-close"
        title="关闭标签"
        aria-label="关闭标签"
        @click.stop="emit('close', tab.id)"
        @mousedown.stop
      >
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4">
          <path d="M3 3l6 6M9 3l-6 6" stroke-linecap="round" />
        </svg>
      </button>
    </div>

    <button type="button" class="tab-new" title="新建文档" aria-label="新建文档" @click="emit('new')">
      <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4">
        <path d="M6 2.5v7M2.5 6h7" stroke-linecap="round" />
      </svg>
    </button>
  </div>

  <Teleport to="body">
    <div
      v-if="menu.visible"
      ref="menuEl"
      class="tab-menu"
      role="menu"
      :style="{ left: `${menuPos.left}px`, top: `${menuPos.top}px` }"
      @click.stop
      @contextmenu.prevent
    >
      <button type="button" class="tab-menu-item" role="menuitem" @click="runMenuAction('close')">
        关闭
      </button>
      <button
        type="button"
        class="tab-menu-item"
        role="menuitem"
        :disabled="!canCloseOthers"
        @click="runMenuAction('close-others')"
      >
        关闭其他
      </button>
      <button
        type="button"
        class="tab-menu-item"
        role="menuitem"
        :disabled="!canCloseRight"
        @click="runMenuAction('close-right')"
      >
        关闭右侧
      </button>
      <button
        type="button"
        class="tab-menu-item"
        role="menuitem"
        :disabled="!canCloseLeft"
        @click="runMenuAction('close-left')"
      >
        关闭左侧
      </button>
      <div class="tab-menu-separator"></div>
      <button
        type="button"
        class="tab-menu-item"
        role="menuitem"
        :disabled="!canCloseSaved"
        @click="runMenuAction('close-saved')"
      >
        关闭已保存
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.tab-bar {
  display: flex;
  align-items: stretch;
  height: 34px;
  flex-shrink: 0;
  overflow-x: auto;
  overflow-y: hidden;
  border-bottom: 1px solid var(--border-color);
  background-color: var(--sidebar-bg);
  /* 隐藏横向滚动条：标签溢出靠滚轮 / 键盘切换 */
  scrollbar-width: none;
}

.tab-bar::-webkit-scrollbar {
  height: 0;
}

.tab {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  min-width: 108px;
  max-width: 200px;
  padding: 0 6px 0 12px;
  border-right: 1px solid var(--border-color);
  font-size: 12px;
  color: var(--muted-color);
  cursor: default;
  user-select: none;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}

.tab:hover {
  color: var(--text-color);
  background-color: color-mix(in srgb, var(--bg-color) 55%, transparent);
}

.tab.is-active {
  color: var(--text-color);
  background-color: var(--bg-color);
  /* 当前标签的高亮线画在底部（紧贴分隔线），不再放顶部 */
  box-shadow: inset 0 -2px 0 var(--primary-color);
}

.tab.is-dragover {
  box-shadow: inset 2px 0 0 var(--primary-color);
}

.tab-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tab-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--primary-color);
}

.tab-close {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  opacity: 0;
  cursor: pointer;
  transition:
    opacity 0.12s ease,
    background-color 0.12s ease;
}

.tab-close svg {
  width: 10px;
  height: 10px;
}

.tab:hover .tab-close,
.tab.is-active .tab-close {
  opacity: 0.55;
}

.tab-close:hover {
  opacity: 1;
  background-color: color-mix(in srgb, var(--text-color) 12%, transparent);
}

.tab-new {
  flex: 0 0 auto;
  align-self: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin: 0 6px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--muted-color);
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}

.tab-new svg {
  width: 11px;
  height: 11px;
}

.tab-new:hover {
  color: var(--text-color);
  background-color: color-mix(in srgb, var(--text-color) 10%, transparent);
}

/* 右键菜单：Teleport 到 body，不受标签栏横向滚动裁剪 */
.tab-menu {
  position: fixed;
  z-index: 1000;
  min-width: 148px;
  padding: 4px 0;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background-color: var(--bg-color);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  font-size: 13px;
  color: var(--text-color);
  user-select: none;
}

.tab-menu-item {
  display: block;
  width: 100%;
  padding: 7px 14px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.1s ease;
}

.tab-menu-item:hover:not(:disabled) {
  background-color: color-mix(in srgb, var(--primary-color) 16%, transparent);
}

.tab-menu-item:disabled {
  color: var(--muted-color);
  opacity: 0.5;
  cursor: default;
}

.tab-menu-separator {
  height: 1px;
  margin: 4px 0;
  background-color: var(--border-color);
}
</style>
