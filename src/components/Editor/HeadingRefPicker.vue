<script setup lang="ts">
/** 当前文档目录选择器：供 `/引用` 与工具栏入口复用。 */
import { computed, nextTick, ref, watch } from 'vue';
import { buildHeadingRefPaths, type HeadingRefPath } from '../../utils/heading-ref';

export interface HeadingRefPickerItem {
  text: string;
  level: number;
  pos: number;
}

const props = defineProps<{
  visible: boolean;
  items: HeadingRefPickerItem[];
  /** 弹窗位置（视口坐标，fixed）。 */
  position: { top: number; left: number };
  /** 修复模式：提示語改为「重新选择引用目标」。 */
  repairing?: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'select', path: HeadingRefPath): void;
}>();

const query = ref('');
const selectedIndex = ref(0);
const listRef = ref<HTMLElement | null>(null);

const paths = computed(() =>
  buildHeadingRefPaths(
    props.items.map((item) => ({ pos: item.pos, level: item.level, text: item.text })),
  ),
);
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return paths.value;
  return paths.value.filter((path) => {
    const title = path.segments[path.segments.length - 1].text.toLowerCase();
    return title.includes(q) || path.target.toLowerCase().includes(q);
  });
});

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return;
    query.value = '';
    selectedIndex.value = 0;
    void nextTick(() => listRef.value?.querySelector('input')?.focus());
  },
  { immediate: true },
);
watch(filtered, () => {
  selectedIndex.value = 0;
});

function select(path: HeadingRefPath) {
  emit('select', path);
}

function onKeyDown(event: KeyboardEvent): boolean {
  if (event.key === 'Escape') {
    emit('close');
    return true;
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault();
    const count = filtered.value.length;
    if (count === 0) return true;
    const step = event.key === 'ArrowDown' ? 1 : -1;
    selectedIndex.value = (selectedIndex.value + step + count) % count;
    void nextTick(() => {
      const el = listRef.value?.querySelector('.heading-ref-item--active');
      el?.scrollIntoView({ block: 'nearest' });
    });
    return true;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const path = filtered.value[selectedIndex.value];
    if (path) select(path);
    return true;
  }
  return false;
}

defineExpose({ onKeyDown });
</script>

<template>
  <Teleport to="body">
    <div v-if="visible" class="heading-ref-backdrop" @click="emit('close')"></div>
    <div
      v-if="visible"
      class="heading-ref-picker"
      :style="{ top: position.top + 'px', left: position.left + 'px' }"
      @mousedown.stop
      @click.stop
      @keydown="onKeyDown"
    >
      <div ref="listRef" class="heading-ref-picker-body">
        <input
          v-model="query"
          class="heading-ref-search"
          type="text"
          spellcheck="false"
          placeholder="搜索当前文档标题…"
        />
        <div class="heading-ref-hint">
          {{ repairing ? '重新选择引用目标' : '选择要引用的标题' }}
        </div>
        <div class="heading-ref-list">
          <button
            v-for="(path, index) in filtered"
            :key="path.pos"
            type="button"
            class="heading-ref-item"
            :class="{ 'heading-ref-item--active': index === selectedIndex }"
            :style="{ paddingLeft: 8 + (path.level - 1) * 14 + 'px' }"
            @mouseenter="selectedIndex = index"
            @click="select(path)"
          >
            <span class="heading-ref-level">H{{ path.level }}</span>
            <span class="heading-ref-title">{{ path.text || '（无标题）' }}</span>
          </button>
          <div v-if="filtered.length === 0" class="heading-ref-empty">
            {{ items.length === 0 ? '当前文档暂无标题' : '没有匹配的标题' }}
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.heading-ref-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1099;
  background: transparent;
}
.heading-ref-picker {
  position: fixed;
  z-index: 1100;
  width: 300px;
  max-height: 420px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--bg-color);
  color: var(--text-color);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.22);
  overflow: hidden;
}
.heading-ref-picker-body {
  display: flex;
  flex-direction: column;
  max-height: 420px;
}
.heading-ref-search {
  margin: 8px;
  padding: 7px 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-color);
  color: var(--text-color);
  outline: none;
  font-size: 13px;
}
.heading-ref-search:focus {
  border-color: var(--primary-color);
}
.heading-ref-hint {
  padding: 0 12px 6px;
  font-size: 11px;
  opacity: 0.6;
}
.heading-ref-list {
  overflow-y: auto;
  padding: 4px 6px 8px;
}
.heading-ref-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding-top: 6px;
  padding-bottom: 6px;
  padding-right: 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-align: left;
  font-size: 13px;
}
.heading-ref-item--active {
  background: var(--active-bg);
}
.heading-ref-level {
  flex: none;
  font-size: 10px;
  opacity: 0.55;
  font-family: ui-monospace, monospace;
}
.heading-ref-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.heading-ref-empty {
  padding: 18px 12px;
  text-align: center;
  font-size: 12px;
  opacity: 0.6;
}
</style>
