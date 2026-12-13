<script setup lang="ts">
import { computed } from 'vue';

interface Props {
  commandId: string;
  title: string;
  icon?: string;
  shortcutDisplay?: string | null;
  isDragOver?: boolean;
  disabled?: boolean;
  /** small = 17px，large = 25.5px（1.5 倍） */
  iconSize?: 'small' | 'large';
}

const props = withDefaults(defineProps<Props>(), {
  icon: undefined,
  shortcutDisplay: null,
  isDragOver: false,
  disabled: false,
  iconSize: 'small',
});

defineEmits<{
  (e: 'execute', commandId: string): void;
  (e: 'dragstart', event: DragEvent): void;
  (e: 'dragend'): void;
}>();

/** 工具栏只显示图标；功能名与快捷键放在悬停提示里。 */
const tooltip = computed(() =>
  props.shortcutDisplay ? `${props.title} (${props.shortcutDisplay})` : props.title,
);
</script>

<template>
  <button
    class="toolbar-button"
    :class="{ 'is-drag-over': isDragOver, 'is-disabled': disabled, 'is-large-icon': iconSize === 'large' }"
    :title="tooltip"
    :aria-label="tooltip"
    :data-command-id="commandId"
    :draggable="!disabled"
    @click="!disabled && $emit('execute', commandId)"
    @dragstart="$emit('dragstart', $event)"
    @dragend="$emit('dragend')"
  >
    <span v-if="icon" class="toolbar-button-icon">{{ icon }}</span>
  </button>
</template>

<style scoped>
.toolbar-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  min-width: 28px;
  padding: 0 6px;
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

.toolbar-button:hover {
  background-color: var(--hover-bg);
}

.toolbar-button.is-drag-over {
  background-color: color-mix(in srgb, var(--primary-color) 16%, transparent);
  box-shadow: inset 0 -2px 0 var(--primary-color);
}

.toolbar-button.is-disabled {
  opacity: 0.4;
  cursor: not-allowed;
  pointer-events: none;
}

.toolbar-button-icon {
  font-size: 17px;
  line-height: 1;
  font-weight: 600;
}

/* 大图标档：图标 1.5 倍，按钮与留白同步放大 */
.toolbar-button.is-large-icon {
  height: 42px;
  min-width: 42px;
  padding: 0 9px;
  border-radius: 8px;
}

.toolbar-button.is-large-icon .toolbar-button-icon {
  font-size: 25.5px;
}
</style>
