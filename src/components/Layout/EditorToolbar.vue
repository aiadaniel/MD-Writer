<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useSettingsStore } from '../../stores/settings';
import { resolveGroups, moveButton, moveButtonAcrossGroups, editableLayout, nonEmptyGroups } from '../../composables/useToolbarGroups';
import { useHoverTooltip } from '../../composables/useHoverTooltip';
import ToolbarGroup from './ToolbarGroup.vue';
import ToolbarButton from './ToolbarButton.vue';
import ToolbarMenuButton from './ToolbarMenuButton.vue';

defineProps<{
  isSourceMode?: boolean;
  /** 光标是否位于表格内（决定「表格」菜单可用性）。 */
  isInTable?: boolean;
}>();
const emit = defineEmits<{
  (e: 'execute', commandId: string): void;
  (e: 'customize'): void;
  (e: 'hide'): void;
}>();

const settingsStore = useSettingsStore();
const layout = computed(() => settingsStore.settings.toolbarLayout);
const customShortcuts = computed(() => settingsStore.settings.customShortcuts);
const iconSize = computed(() => settingsStore.settings.toolbarIconSize);
const resolvedGroups = computed(() => resolveGroups(layout.value, customShortcuts.value));
/** 空分组不渲染，避免出现连续分隔线 */
const displayGroups = computed(() => nonEmptyGroups(resolvedGroups.value));

// ── 溢出检测 ──────────────────────────────────────────────────
const containerRef = ref<HTMLElement | null>(null);
const groupRefs = ref<Map<string, HTMLElement>>(new Map());
const visibleCount = ref<number>(Infinity);
const isOverflowing = computed(() => visibleCount.value < displayGroups.value.length);

function setGroupRef(id: string, el: unknown) {
  const htmlEl = (el as { $el?: HTMLElement })?.$el ?? (el as HTMLElement | null);
  if (htmlEl) groupRefs.value.set(id, htmlEl);
  else groupRefs.value.delete(id);
}

function measureOverflow() {
  nextTick(() => {
    const container = containerRef.value;
    if (!container) return;
    const containerWidth = container.clientWidth;
    const groups = displayGroups.value;
    let cumulative = 0;
    let count = 0;
    const reserved = 96;
    for (const group of groups) {
      const el = groupRefs.value.get(group.id);
      if (!el) {
        count++;
        continue;
      }
      const width = el.offsetWidth;
      if (cumulative + width > containerWidth - reserved && count > 0) {
        break;
      }
      cumulative += width;
      count++;
    }
    visibleCount.value = count;
  });
}

let resizeObserver: ResizeObserver | null = null;

onMounted(() => {
  resizeObserver = new ResizeObserver(() => measureOverflow());
  if (containerRef.value) resizeObserver.observe(containerRef.value);
  measureOverflow();
});

onUnmounted(() => {
  resizeObserver?.disconnect();
});

watch([displayGroups, layout], () => measureOverflow(), { deep: true });

const visibleGroups = computed(() => displayGroups.value.slice(0, visibleCount.value));
const overflowGroups = computed(() => displayGroups.value.slice(visibleCount.value));

// ── 拖拽排序 ──────────────────────────────────────────────────
function onMoveButton(fromGroupId: string, fromIndex: number, toGroupId: string, toIndex: number) {
  // 基线必须取「可编辑布局」：持久化布局默认是空数组（回退默认布局），
  // 直接对它操作会让拖拽变成 no-op。
  const base = editableLayout(layout.value);
  const newLayout =
    fromGroupId === toGroupId
      ? moveButton(base, fromGroupId, fromIndex, toIndex)
      : moveButtonAcrossGroups(base, fromGroupId, fromIndex, toGroupId, toIndex);
  if (newLayout !== base) {
    settingsStore.updateSetting('toolbarLayout', newLayout);
  }
}

// ── 菜单型分组（格式 / 表格）────────────────────────────────
/** 同时只允许一个菜单展开；由工具栏统一管理，避免多实例各自监听 document。 */
const openMenuId = ref<string | null>(null);

function toggleMenu(groupId: string) {
  openMenuId.value = openMenuId.value === groupId ? null : groupId;
}

function closeMenu() {
  openMenuId.value = null;
}

// ── 辅助按钮的悬停提示（与图标按钮同一套 180ms 气泡）───────────
const auxTip = useHoverTooltip();
const auxTipText = ref('');
const { visible: auxTipVisible, style: auxTipStyle, bubbleRef: auxTipBubble } = auxTip;

/** 函数式 ref：模板里的字符串 ref 在 vue-tsc 下不被计为「使用」。 */
function setAuxTipBubble(el: unknown) {
  auxTipBubble.value = (el as HTMLElement | null) ?? null;
}

function showAuxTip(event: MouseEvent, text: string) {
  auxTipText.value = text;
  auxTip.show(event);
}

// ── 「更多」下拉菜单 ──────────────────────────────────────────
const dropdownOpen = ref(false);
const overflowBtnRef = ref<HTMLElement | null>(null);
const dropdownStyle = ref<Record<string, string>>({});

function toggleDropdown() {
  if (!dropdownOpen.value) {
    // 下拉是 Teleport 到 body 的 fixed 定位元素，必须按按钮位置显式给坐标
    const rect = overflowBtnRef.value?.getBoundingClientRect();
    if (rect) {
      const width = 240;
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
      dropdownStyle.value = { top: `${rect.bottom + 4}px`, left: `${left}px`, width: `${width}px` };
    }
  }
  dropdownOpen.value = !dropdownOpen.value;
}

function closeDropdown() {
  dropdownOpen.value = false;
}

function onDropdownKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    closeMenu();
    if (dropdownOpen.value) closeDropdown();
  }
}

onMounted(() => {
  document.addEventListener('click', closeDropdown);
  // 菜单按钮自身 @click.stop，所以点到别处（含另一个菜单按钮）都会走到这里收起。
  document.addEventListener('click', closeMenu);
  document.addEventListener('keydown', onDropdownKeydown);
});

onUnmounted(() => {
  document.removeEventListener('click', closeDropdown);
  document.removeEventListener('click', closeMenu);
  document.removeEventListener('keydown', onDropdownKeydown);
});

// 阻止下拉内部点击冒泡到 document 导致立即关闭
function onDropdownClickStop(event: MouseEvent) {
  event.stopPropagation();
}
</script>

<template>
  <div
    ref="containerRef"
    class="editor-toolbar"
    :class="{ 'is-large-icons': iconSize === 'large' }"
    data-tauri-no-drag
  >
    <div class="toolbar-groups-row">
      <template v-for="group in visibleGroups" :key="group.id">
        <ToolbarMenuButton
          v-if="group.kind === 'menu'"
          :group="group"
          :is-source-mode="isSourceMode"
          :is-in-table="isInTable"
          :icon-size="iconSize"
          :open="openMenuId === group.id"
          :ref="(el) => setGroupRef(group.id, el)"
          @execute="(id) => emit('execute', id)"
          @toggle="toggleMenu(group.id)"
          @close="closeMenu"
        />
        <ToolbarGroup
          v-else
          :group="group"
          :is-source-mode="isSourceMode"
          :icon-size="iconSize"
          :ref="(el) => setGroupRef(group.id, el)"
          @execute="(id) => emit('execute', id)"
          @move-button="onMoveButton"
        />
      </template>

      <div v-if="isOverflowing" class="toolbar-overflow-divider" />

      <button
        v-if="isOverflowing"
        ref="overflowBtnRef"
        class="toolbar-overflow-btn"
        :class="{ 'is-open': dropdownOpen }"
        aria-label="更多工具"
        @mouseenter="showAuxTip($event, '更多工具')"
        @mouseleave="auxTip.hide"
        @click.stop="toggleDropdown"
      >
        更多 ▾
      </button>
    </div>

    <button
      class="toolbar-customize-btn"
      aria-label="自定义工具栏"
      @mouseenter="showAuxTip($event, '自定义工具栏')"
      @mouseleave="auxTip.hide"
      @click="emit('customize')"
    >
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
        <path d="M3 5h10M3 8h10M3 11h10" stroke-linecap="round" />
      </svg>
    </button>

    <!-- 辅助按钮的气泡提示（Teleport 到 body，避免被工具栏裁剪） -->
    <Teleport to="body">
      <div v-if="auxTipVisible" :ref="setAuxTipBubble" class="toolbar-tooltip" :style="auxTipStyle">
        {{ auxTipText }}
      </div>
    </Teleport>

    <!-- 「更多」下拉：溢出分组按钮 + 隐藏工具栏 + 自定义工具栏 -->
    <Teleport to="body">
      <div
        v-if="dropdownOpen"
        class="toolbar-dropdown"
        :style="dropdownStyle"
        @click="onDropdownClickStop"
      >
        <div v-for="group in overflowGroups" :key="group.id" class="dropdown-group">
          <div class="dropdown-group-label">{{ group.name }}</div>
          <div class="dropdown-group-buttons">
            <ToolbarButton
              v-for="btn in group.buttons"
              :key="btn.commandId"
              :command-id="btn.commandId"
              :title="btn.title"
              :icon="btn.icon"
              :shortcut-display="btn.shortcutDisplay"
              :disabled="(isSourceMode && btn.scope === 'editor') || (btn.group === 'table' && !isInTable)"
              :icon-size="iconSize"
              @execute="(id) => emit('execute', id)"
            />
          </div>
        </div>

        <div class="dropdown-separator" />

        <button class="dropdown-item" @click="closeDropdown(); emit('hide')">
          隐藏工具栏
        </button>
        <button class="dropdown-item" @click="closeDropdown(); emit('customize')">
          自定义工具栏…
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.editor-toolbar {
  display: flex;
  align-items: center;
  height: 36px;
  padding: 0 8px;
  border-bottom: 1px solid var(--border-color);
  background-color: var(--bg-secondary);
  flex-shrink: 0;
  gap: 8px;
}

.toolbar-groups-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.toolbar-overflow-divider {
  width: 1px;
  height: 20px;
  background-color: var(--border-color);
  flex-shrink: 0;
}

.toolbar-overflow-btn {
  height: 26px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--muted-color);
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
  flex-shrink: 0;
}

.toolbar-overflow-btn:hover,
.toolbar-overflow-btn.is-open {
  background-color: var(--hover-bg);
  color: var(--text-color);
}

.toolbar-customize-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--muted-color);
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}

.toolbar-customize-btn:hover {
  background-color: var(--hover-bg);
  color: var(--text-color);
}

.toolbar-customize-btn svg {
  width: 14px;
  height: 14px;
}

/* ── 大图标档：容器与辅助控件同步放大 ───────────────────────── */
.editor-toolbar.is-large-icons {
  height: 54px;
}

.editor-toolbar.is-large-icons .toolbar-overflow-divider {
  height: 30px;
}

.editor-toolbar.is-large-icons .toolbar-overflow-btn {
  height: 39px;
  font-size: 14px;
  padding: 0 14px;
}

.editor-toolbar.is-large-icons .toolbar-customize-btn {
  width: 42px;
  height: 42px;
}

.editor-toolbar.is-large-icons .toolbar-customize-btn svg {
  width: 21px;
  height: 21px;
}
</style>

<style>
/* 下拉菜单 Teleport 到 body，不能用 scoped */
.toolbar-dropdown {
  position: fixed;
  z-index: 1000;
  min-width: 200px;
  max-height: 400px;
  overflow-y: auto;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background-color: var(--bg-color);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
  padding: 6px 0;
}

.toolbar-dropdown .dropdown-group {
  padding: 4px 0;
}

.toolbar-dropdown .dropdown-group-label {
  padding: 2px 14px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-color);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.toolbar-dropdown .dropdown-group-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 4px 10px;
}

.toolbar-dropdown .dropdown-separator {
  height: 1px;
  margin: 4px 0;
  background-color: var(--border-color);
}

.toolbar-dropdown .dropdown-item {
  display: block;
  width: 100%;
  padding: 8px 14px;
  border: none;
  background: transparent;
  color: var(--text-color);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.1s ease;
}

.toolbar-dropdown .dropdown-item:hover {
  background-color: var(--hover-bg);
}
</style>
