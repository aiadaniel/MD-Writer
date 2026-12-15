<script setup lang="ts">
import { ref, onMounted } from 'vue';
import SettingsFontSelect from './SettingsFontSelect.vue';
import SettingsRangeField from './SettingsRangeField.vue';
import SettingsReadingWidthSelector from './SettingsReadingWidthSelector.vue';
import ThemeEditor from './ThemeEditor.vue';
import ThemeSelector from './ThemeSelector.vue';

defineProps<{
  currentThemeName: string;
}>();

const fontSize = defineModel<number>('fontSize', { required: true });
const fontFamily = defineModel<string>('fontFamily', { required: true });
const lineHeight = defineModel<number>('lineHeight', { required: true });
const readingWidth = defineModel<'narrow' | 'medium' | 'wide'>('readingWidth', {
  required: true,
});

// 重内容（主题卡片 + 字体下拉）延迟到下一帧渲染，先显示占位符，
// 避免首开时一次性创建 ~480 个主题卡片 DOM + 几百个字体 option 与弹窗
// Transition 挤在同一帧。rAF 回调在下一次 paint 之前执行：占位符先 paint
// 一帧可见，重内容在下一帧补上；用 nextTick 无效（微任务仍在同帧 paint 前完成）。
const contentReady = ref(false);
onMounted(() => {
  if (typeof requestAnimationFrame !== 'function') {
    contentReady.value = true; // 非浏览器环境（单测）直接渲染
    return;
  }
  requestAnimationFrame(() => {
    contentReady.value = true;
  });
});
</script>

<template>
  <div class="appearance-settings-panel">
    <section class="settings-section-card settings-section-card--hero">
      <div>
        <div class="settings-section-title">当前主题</div>
        <p class="settings-section-desc">
          主题选择会立即生效。默认先从主题库里挑选风格，只有在需要个性化时再进入高级编辑。
        </p>
      </div>
      <div class="settings-hero-metrics">
        <div class="settings-hero-chip">应用主题：{{ currentThemeName }}</div>
        <div class="settings-hero-chip">字体：{{ fontFamily }}</div>
        <div class="settings-hero-chip">字号：{{ fontSize }}px</div>
      </div>
    </section>

    <section class="settings-section-card">
      <div class="settings-section-heading">
        <div>
          <div class="settings-section-title">主题库</div>
          <p class="settings-section-desc">所有主题默认直接展示，方便快速横向比较。</p>
        </div>
      </div>
      <ThemeSelector v-if="contentReady" />
      <div v-else class="appearance-placeholder">正在加载主题…</div>
    </section>

    <section class="settings-section-card">
      <div class="settings-section-heading">
        <div>
          <div class="settings-section-title">主题定制</div>
          <p class="settings-section-desc">
            复制当前主题后进入高级编辑，调整颜色并另存为新的自定义主题。
          </p>
        </div>
      </div>
      <ThemeEditor />
    </section>

    <section class="settings-section-card">
      <div class="settings-section-heading">
        <div>
          <div class="settings-section-title">排版与阅读</div>
          <p class="settings-section-desc">统一控制字体、字号和行高，保持写作与阅读体验协调。</p>
        </div>
      </div>
      <div class="settings-form-grid">
        <SettingsRangeField
          v-model="fontSize"
          class="settings-form-item"
          label="字体大小"
          :min="12"
          :max="24"
          :step="1"
          value-suffix="px"
          min-label="12px"
          max-label="24px"
        />

        <SettingsFontSelect v-if="contentReady" v-model="fontFamily" class="settings-form-item" />
        <div v-else class="appearance-placeholder">正在加载字体…</div>

        <SettingsRangeField
          v-model="lineHeight"
          class="settings-form-item"
          label="行高"
          :min="1.2"
          :max="2.4"
          :step="0.1"
        />
      </div>

      <div class="settings-row settings-row--column">
        <div>
          <label class="settings-row-title">聚焦模式宽度</label>
          <p class="settings-row-desc">聚焦模式下内容区的宽度预设（窄 600 / 中 740 / 宽 920 px）</p>
        </div>
        <SettingsReadingWidthSelector v-model="readingWidth" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.appearance-settings-panel {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.appearance-placeholder {
  padding: 16px;
  color: var(--muted-color);
  font-size: 13px;
  text-align: center;
}
</style>
