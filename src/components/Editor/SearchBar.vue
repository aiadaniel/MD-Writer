<template>
  <div
    v-show="visible"
    class="search-bar fixed shadow-lg rounded-lg border p-3 z-50 w-[30rem] transition-colors cursor-move"
    :class="barPos === null ? 'top-3 left-1/2 -translate-x-1/2' : ''"
    :style="barStyle"
    @mousedown="onBarMouseDown"
  >
    <!-- 搜索输入行 -->
    <div class="flex items-center gap-2">
      <label class="text-xs text-gray-500 whitespace-nowrap shrink-0">查找</label>
      <div class="relative flex-1 min-w-0">
        <input
          ref="searchInputRef"
          v-model="query"
          type="text"
          placeholder="搜索..."
          class="w-full px-3 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          @input="onQueryChange"
          @keydown.enter.exact.prevent="onFindNext"
          @keydown.shift.enter.prevent="onFindPrev"
          @keydown.esc="onClose"
        />
      </div>

      <!-- 匹配计数 -->
      <span
        class="text-xs min-w-[3rem] text-center"
        :class="regexError ? 'text-red-500 font-medium' : 'text-gray-500'"
      >
        {{ matchText }}
      </span>

      <!-- 上一个/下一个 -->
      <button
        class="p-1.5 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded shrink-0"
        title="上一个 (Shift+Enter)"
        @click="onFindPrev"
      >
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
        </svg>
      </button>
      <button
        class="p-1.5 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded shrink-0"
        title="下一个 (Enter)"
        @click="onFindNext"
      >
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M19 9l-7 7-7-7"
          />
        </svg>
      </button>

      <!-- 大小写敏感 -->
      <button
        :class="[
          'p-1.5 rounded font-medium text-xs whitespace-nowrap shrink-0',
          caseSensitive
            ? 'bg-blue-100 text-blue-600'
            : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100',
        ]"
        title="区分大小写"
        @click="toggleCaseSensitive"
      >
        Aa
      </button>

      <!-- 正则表达式 -->
      <button
        :class="[
          'p-1.5 rounded font-medium text-xs whitespace-nowrap shrink-0',
          useRegex
            ? 'bg-blue-100 text-blue-600'
            : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100',
        ]"
        title="使用正则表达式"
        @click="toggleUseRegex"
      >
        .*
      </button>

      <!-- 关闭 -->
      <button
        class="p-1.5 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded shrink-0"
        title="关闭 (Esc)"
        @click="onClose"
      >
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M6 18L18 6M6 6l12 12"
          />
        </svg>
      </button>
    </div>

    <!-- 替换输入行 -->
    <div v-if="showReplace" class="flex items-center gap-2 mt-2">
      <label class="text-xs text-gray-500 whitespace-nowrap shrink-0">替换</label>
      <input
        ref="replaceInputRef"
        v-model="replacement"
        type="text"
        placeholder="替换为..."
        class="flex-1 min-w-0 px-3 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
        @keydown.enter.prevent="onReplace"
      />
      <button
        class="px-3 py-1.5 text-sm whitespace-nowrap shrink-0 bg-gray-100 text-gray-700 hover:bg-gray-200 rounded"
        title="替换当前"
        @click="onReplace"
      >
        替换
      </button>
      <button
        class="px-3 py-1.5 text-sm whitespace-nowrap shrink-0 bg-blue-500 text-white hover:bg-blue-600 rounded"
        title="全部替换"
        @click="onReplaceAll"
      >
        全部
      </button>
    </div>

    <!-- 切换替换模式 -->
    <button
      v-if="!showReplace"
      class="mt-2 text-xs text-blue-500 hover:text-blue-600 whitespace-nowrap"
      @click="toggleReplace"
    >
      显示替换
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, watch } from 'vue';

const props = defineProps<{
  visible: boolean;
  matchCount: number;
  currentIndex: number;
  regexError: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void;
  (e: 'query', value: string): void;
  (e: 'caseSensitive', value: boolean): void;
  (e: 'useRegex', value: boolean): void;
  (e: 'next'): void;
  (e: 'prev'): void;
  (e: 'replace', value: string): void;
  (e: 'replaceAll', value: string): void;
  (e: 'close'): void;
}>();

const searchInputRef = ref<HTMLInputElement | null>(null);
const replaceInputRef = ref<HTMLInputElement | null>(null);
const query = ref('');
const replacement = ref('');
const caseSensitive = ref(false);
const useRegex = ref(false);
const showReplace = ref(false);

// ── 拖动定位 ──────────────────────────────────────────────
// barPos 为 null 时使用默认样式（顶部居中）；拖动后记录左上角坐标
const barPos = ref<{ x: number; y: number } | null>(null);
let dragOffset = { dx: 0, dy: 0 };

const barStyle = computed(() => {
  const style: Record<string, string> = {
    backgroundColor: 'var(--bg-color)',
    color: 'var(--text-color)',
    borderColor: 'var(--border-color)',
  };
  if (barPos.value) {
    style.left = `${barPos.value.x}px`;
    style.top = `${barPos.value.y}px`;
  }
  return style;
});

/** 面板按下：仅背景区域触发拖动（输入框/按钮/标签不拦截） */
function onBarMouseDown(e: MouseEvent) {
  const target = e.target as HTMLElement;
  if (target.closest('input, button, label')) return;
  const barEl = e.currentTarget as HTMLElement;
  const rect = barEl.getBoundingClientRect();
  dragOffset = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
  e.preventDefault();

  const onMove = (ev: MouseEvent) => {
    barPos.value = {
      x: Math.min(Math.max(0, ev.clientX - dragOffset.dx), window.innerWidth - rect.width),
      y: Math.min(Math.max(0, ev.clientY - dragOffset.dy), window.innerHeight - rect.height),
    };
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

const matchText = computed(() => {
  if (props.regexError) return '正则错误';
  if (!query.value) return '0/0';
  if (props.matchCount === 0) return '无匹配';
  // searchCurrentIndex 为 1 基（1 = 第一个匹配），直接展示即可
  return `${props.currentIndex}/${props.matchCount}`;
});

// 当可见性变化时聚焦输入框
watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      nextTick(() => {
        searchInputRef.value?.focus();
      });
    } else {
      // 关闭时清空，并复位到默认位置
      query.value = '';
      replacement.value = '';
      barPos.value = null;
    }
  },
);

function onQueryChange() {
  emit('query', query.value);
}

function onFindNext() {
  if (props.matchCount > 0) {
    emit('next');
  }
}

function onFindPrev() {
  if (props.matchCount > 0) {
    emit('prev');
  }
}

function toggleCaseSensitive() {
  caseSensitive.value = !caseSensitive.value;
  emit('caseSensitive', caseSensitive.value);
}

function toggleUseRegex() {
  useRegex.value = !useRegex.value;
  emit('useRegex', useRegex.value);
}

function toggleReplace() {
  showReplace.value = true;
  nextTick(() => {
    replaceInputRef.value?.focus();
  });
}

function onReplace() {
  if (props.matchCount > 0 && replacement.value !== undefined) {
    emit('replace', replacement.value);
  }
}

function onReplaceAll() {
  if (props.matchCount > 0 && replacement.value !== undefined) {
    emit('replaceAll', replacement.value);
  }
}

function onClose() {
  emit('close');
}

// 暴露方法供父组件调用
defineExpose({
  setShowReplace: (value: boolean) => {
    showReplace.value = value;
  },
  focus: () => {
    searchInputRef.value?.focus();
  },
});
</script>
