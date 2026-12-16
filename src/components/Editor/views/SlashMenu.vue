<template>
  <div
    v-show="visible"
    ref="menuRef"
    class="mk-slash-menu"
    :style="{ top: position.top + 'px', left: position.left + 'px' }"
  >
    <div class="mk-slash-menu-scroll">
      <template v-for="(group, gIdx) in groupedItems" :key="gIdx">
        <div class="mk-slash-menu-group">{{ group.category }}</div>
        <div
          v-for="(item, idx) in group.items"
          :key="item.title"
          class="mk-slash-menu-item"
          :class="{ 'mk-slash-menu-item--active': flatIndex(gIdx, idx) === selectedIndex }"
          @mouseenter="selectedIndex = flatIndex(gIdx, idx)"
          @click="selectItem(flatIndex(gIdx, idx))"
        >
          <CommandIcon class="mk-slash-menu-icon" :icon="item.icon" />
          <div class="mk-slash-menu-text">
            <div class="mk-slash-menu-title">{{ item.title }}</div>
            <div class="mk-slash-menu-desc">{{ item.description }}</div>
          </div>
        </div>
      </template>
      <div v-if="items.length === 0" class="mk-slash-menu-empty">没有匹配的命令</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue';
import CommandIcon from '../../CommandIcon.vue';
import type { SlashCommandItem } from '../tiptap/extensions/slash-commands';

const props = defineProps<{
  items: SlashCommandItem[];
  command: (item: SlashCommandItem) => void;
}>();

const visible = ref(false);
const position = ref({ top: 0, left: 0 });
const selectedIndex = ref(0);
const menuRef = ref<HTMLElement>();
const direction = ref<'down' | 'up'>('down');

const groupedItems = computed(() => {
  const groups: { category: string; items: SlashCommandItem[] }[] = [];
  const map = new Map<string, SlashCommandItem[]>();
  for (const item of props.items) {
    if (!map.has(item.category)) map.set(item.category, []);
    map.get(item.category)!.push(item);
  }
  for (const [category, items] of map) {
    groups.push({ category, items });
  }
  // 向上弹出时反转组和组内顺序，使视觉上最接近光标的项在底部
  if (direction.value === 'up') {
    groups.reverse();
    for (const group of groups) {
      group.items.reverse();
    }
  }
  return groups;
});

function flatIndex(groupIdx: number, itemIdx: number): number {
  let count = 0;
  for (let i = 0; i < groupIdx; i++) {
    count += groupedItems.value[i].items.length;
  }
  return count + itemIdx;
}

const flatItems = computed(() => {
  const result: SlashCommandItem[] = [];
  for (const group of groupedItems.value) {
    result.push(...group.items);
  }
  return result;
});

watch(() => props.items, () => {
  selectedIndex.value = 0;
});

function selectItem(index: number) {
  const item = flatItems.value[index];
  if (item) props.command(item);
}

function onKeyDown(event: KeyboardEvent): boolean {
  if (event.key === 'ArrowUp') {
    selectedIndex.value = (selectedIndex.value - 1 + flatItems.value.length) % flatItems.value.length;
    scrollToSelected();
    return true;
  }
  if (event.key === 'ArrowDown') {
    selectedIndex.value = (selectedIndex.value + 1) % flatItems.value.length;
    scrollToSelected();
    return true;
  }
  if (event.key === 'Enter') {
    selectItem(selectedIndex.value);
    return true;
  }
  return false;
}

function scrollToSelected() {
  nextTick(() => {
    const el = menuRef.value?.querySelector('.mk-slash-menu-item--active');
    el?.scrollIntoView({ block: 'nearest' });
  });
}

function show(pos: { top: number; left: number; cursorTop?: number }) {
  // 先临时显示以测量菜单高度
  direction.value = 'down';
  visible.value = true;
  position.value = { top: pos.top, left: pos.left };
  selectedIndex.value = 0;

  nextTick(() => {
    const menuEl = menuRef.value;
    if (!menuEl) return;

    const menuHeight = menuEl.offsetHeight;
    const viewportHeight = window.innerHeight;
    const spaceBelow = viewportHeight - pos.top;

    // 向下空间不足且上方有足够空间时，改为向上弹出
    if (spaceBelow < menuHeight + 4 && pos.cursorTop !== undefined && pos.cursorTop > menuHeight + 4) {
      direction.value = 'up';
      position.value = { top: pos.cursorTop - menuHeight - 4, left: pos.left };
      // 向上弹出时滚动到最下面，让最接近光标的项可见
      const scrollEl = menuEl.querySelector('.mk-slash-menu-scroll');
      if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
    }
  });
}

function hide() {
  visible.value = false;
}

defineExpose({ show, hide, onKeyDown });
</script>
