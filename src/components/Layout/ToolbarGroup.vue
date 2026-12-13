<script setup lang="ts">
import { ref } from 'vue';
import type { ResolvedGroup } from '../../composables/useToolbarGroups';
import ToolbarButton from './ToolbarButton.vue';

const props = defineProps<{
  group: ResolvedGroup;
  isSourceMode?: boolean;
  iconSize?: 'small' | 'large';
}>();

const emit = defineEmits<{
  (e: 'execute', commandId: string): void;
  (e: 'move-button', fromGroupId: string, fromIndex: number, toGroupId: string, toIndex: number): void;
  (e: 'dragend'): void;
}>();

const dragOverIndex = ref<number | null>(null);

function onButtonDragStart(index: number, event: DragEvent) {
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(
      'application/x-toolbar-drag',
      JSON.stringify({ groupId: props.group.id, buttonIndex: index }),
    );
  }
}

function onButtonDragOver(index: number, event: DragEvent) {
  if (!event.dataTransfer) return;
  if (!event.dataTransfer.types.includes('application/x-toolbar-drag')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  dragOverIndex.value = index;
}

function onButtonDrop(index: number, event: DragEvent) {
  event.preventDefault();
  const raw = event.dataTransfer?.getData('application/x-toolbar-drag');
  if (!raw) return;
  try {
    const source = JSON.parse(raw) as { groupId: string; buttonIndex: number };
    emit('move-button', source.groupId, source.buttonIndex, props.group.id, index);
  } catch {
    // ignore malformed drag data
  }
  dragOverIndex.value = null;
}

function onDragEnd() {
  dragOverIndex.value = null;
  emit('dragend');
}
</script>

<template>
  <div class="toolbar-group" :data-group-id="group.id">
    <div class="toolbar-group-buttons">
      <ToolbarButton
        v-for="(btn, index) in group.buttons"
        :key="btn.commandId"
        :command-id="btn.commandId"
        :title="btn.title"
        :icon="btn.icon"
        :shortcut-display="btn.shortcutDisplay"
        :is-drag-over="dragOverIndex === index"
        :disabled="isSourceMode && btn.scope === 'editor'"
        :icon-size="iconSize ?? 'small'"
        @execute="(id) => emit('execute', id)"
        @dragstart="(e) => onButtonDragStart(index, e)"
        @dragend="onDragEnd"
        @dragover="onButtonDragOver(index, $event)"
        @drop="onButtonDrop(index, $event)"
      />
    </div>
  </div>
</template>

<style scoped>
.toolbar-group {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.toolbar-group:not(:first-child) {
  margin-left: 8px;
  padding-left: 8px;
  border-left: 1px solid var(--border-color);
}

.toolbar-group-buttons {
  display: flex;
  align-items: center;
  gap: 2px;
}
</style>
