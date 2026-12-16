<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import CommandIcon from '../CommandIcon.vue';
import type { ResolvedGroup, ResolvedButton } from '../../composables/useToolbarGroups';
import { GROUP_LABELS } from '../../commands/registry';

const props = defineProps<{
  group: ResolvedGroup;
  /** 是否处于源码模式（源码模式下编辑器类命令不可用）。 */
  isSourceMode?: boolean;
  /** 光标是否位于表格内：表格菜单在表格外整组置灰。 */
  isInTable?: boolean;
  iconSize?: 'small' | 'large';
  /** 菜单是否展开（由父级统一管理，保证同时只开一个）。 */
  open: boolean;
}>();

const emit = defineEmits<{
  (e: 'execute', commandId: string): void;
  (e: 'toggle'): void;
  (e: 'close'): void;
}>();

/** 全部按钮都属于表格命令 → 该菜单需要光标在表格内。 */
const requiresTable = computed(() =>
  props.group.buttons.length > 0 && props.group.buttons.every((btn) => btn.group === 'table'),
);

/** 表格外整组不可用；源码模式下编辑器类命令不可用。 */
function isDisabled(btn: ResolvedButton): boolean {
  if (btn.group === 'table' && !props.isInTable) return true;
  return Boolean(props.isSourceMode && btn.scope === 'editor');
}

const inactive = computed(() => requiresTable.value && !props.isInTable);

const triggerRef = ref<HTMLElement | null>(null);
const dropdownStyle = ref<Record<string, string>>({});

/** 菜单项按命令分组切段：段标题取注册表里的分组中文名。 */
const sections = computed(() => {
  const result: Array<{ label: string; items: ResolvedButton[] }> = [];
  for (const btn of props.group.buttons) {
    const label = GROUP_LABELS[btn.group] ?? props.group.name;
    const last = result[result.length - 1];
    if (last && last.label === label) last.items.push(btn);
    else result.push({ label, items: [btn] });
  }
  return result;
});

/** 展开时按按钮实际位置定位（下拉 Teleport 到 body，必须显式给坐标）。 */
function positionDropdown() {
  const rect = triggerRef.value?.getBoundingClientRect();
  if (!rect) return;
  const width = 232;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
  const maxTop = window.innerHeight - 12;
  // 菜单较高的（格式菜单 17 项）优先贴按钮下方，空间不足时上移避免出屏。
  const estimated = Math.min(props.group.buttons.length * 30 + 24, 420);
  const top = rect.bottom + 4 + estimated > maxTop ? Math.max(8, rect.top - estimated - 4) : rect.bottom + 4;
  dropdownStyle.value = { top: `${top}px`, left: `${left}px`, width: `${width}px` };
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) positionDropdown();
  },
);

function onSelect(btn: ResolvedButton) {
  if (isDisabled(btn)) return;
  emit('execute', btn.commandId);
  emit('close');
}
</script>

<template>
  <div class="toolbar-menu">
    <button
      ref="triggerRef"
      class="toolbar-menu-trigger"
      :class="{ 'is-open': open, 'is-inactive': inactive }"
      :title="group.name"
      :aria-expanded="open"
      aria-haspopup="menu"
      @click.stop="emit('toggle')"
    >
      <CommandIcon class="toolbar-menu-icon" :icon="group.icon ?? '▾'" />
      <span class="toolbar-menu-label">{{ group.name }}</span>
      <span class="toolbar-menu-caret" aria-hidden="true">▾</span>
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        class="toolbar-menu-dropdown"
        :style="dropdownStyle"
        role="menu"
        @click.stop
      >
        <template v-for="(section, sIndex) in sections" :key="section.label + sIndex">
          <div v-if="sIndex > 0" class="toolbar-menu-separator" />
          <div class="toolbar-menu-section-label">{{ section.label }}</div>
          <button
            v-for="btn in section.items"
            :key="btn.commandId"
            class="toolbar-menu-item"
            :class="{ 'is-disabled': isDisabled(btn) }"
            :disabled="isDisabled(btn)"
            :title="btn.shortcutDisplay ? `${btn.title} (${btn.shortcutDisplay})` : btn.title"
            role="menuitem"
            type="button"
            @click="onSelect(btn)"
          >
            <CommandIcon class="toolbar-menu-item-icon" :icon="btn.icon ?? '•'" />
            <span class="toolbar-menu-item-title">{{ btn.title }}</span>
            <span v-if="btn.shortcutDisplay" class="toolbar-menu-item-shortcut">
              {{ btn.shortcutDisplay }}
            </span>
          </button>
        </template>
        <div v-if="inactive" class="toolbar-menu-hint">光标位于表格内时可用</div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.toolbar-menu {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.toolbar-menu-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-color);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}

.toolbar-menu-trigger:hover {
  background-color: var(--hover-bg);
}

.toolbar-menu-trigger.is-open {
  background-color: var(--hover-bg);
  color: var(--primary-color);
}

.toolbar-menu-trigger.is-inactive {
  opacity: 0.55;
}

.toolbar-menu-icon {
  font-size: 17px;
  font-weight: 600;
  line-height: 1;
}

.toolbar-menu-label {
  font-size: 12px;
}

.toolbar-menu-caret {
  font-size: 9px;
  line-height: 1;
  opacity: 0.7;
}

/* 大图标档：与 ToolbarButton 同步放大 */
:global(.editor-toolbar.is-large-icons) .toolbar-menu-trigger {
  height: 42px;
  padding: 0 12px;
  gap: 6px;
}

:global(.editor-toolbar.is-large-icons) .toolbar-menu-icon {
  font-size: 25.5px;
}

:global(.editor-toolbar.is-large-icons) .toolbar-menu-label {
  font-size: 14px;
}
</style>

<style>
/* 下拉 Teleport 到 body，不能用 scoped */
.toolbar-menu-dropdown {
  position: fixed;
  z-index: 1000;
  max-height: 70vh;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background-color: var(--bg-color);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
}

.toolbar-menu-dropdown .toolbar-menu-section-label {
  padding: 6px 10px 2px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-color);
  letter-spacing: 0.04em;
}

.toolbar-menu-dropdown .toolbar-menu-separator {
  height: 1px;
  margin: 4px 6px;
  background-color: var(--border-color);
}

.toolbar-menu-dropdown .toolbar-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-color);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.1s ease;
}

.toolbar-menu-dropdown .toolbar-menu-item:hover:not(.is-disabled) {
  background-color: var(--hover-bg);
}

.toolbar-menu-dropdown .toolbar-menu-item.is-disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.toolbar-menu-dropdown .toolbar-menu-item-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.toolbar-menu-dropdown .toolbar-menu-item-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toolbar-menu-dropdown .toolbar-menu-item-shortcut {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--muted-color);
}

.toolbar-menu-dropdown .toolbar-menu-hint {
  margin: 4px 10px 6px;
  font-size: 11px;
  color: var(--muted-color);
}
</style>
