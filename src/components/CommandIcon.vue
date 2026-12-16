<script setup lang="ts">
import { computed } from 'vue';
import { resolveSvgIcon } from '../commands/command-icons';

/**
 * 命令图标渲染：`svg:<key>` 解析为内联 SVG（来自 command-icons.ts），
 * 其它值按文本/emoji 原样显示。SVG 以 1em 跟随外层字号，颜色由图标自身决定
 * （currentColor 系跟随文字色，品牌彩色系保持官方色）。
 */
const props = defineProps<{ icon?: string }>();

const svg = computed(() => resolveSvgIcon(props.icon));
</script>

<template>
  <span class="command-icon" :class="{ 'is-svg': svg }">
    <!-- eslint-disable-next-line vue/no-v-html -- 内联内容来自本地静态常量 command-icons.ts，不含用户输入 -->
    <span v-if="svg" class="command-icon-svg" aria-hidden="true" v-html="svg"></span>
    <template v-else>{{ icon }}</template>
  </span>
</template>

<style scoped>
.command-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.command-icon-svg {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.command-icon-svg :deep(svg) {
  display: block;
  width: 1em;
  height: 1em;
}
</style>
