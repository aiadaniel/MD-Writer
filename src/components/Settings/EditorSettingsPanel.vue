<script setup lang="ts">
import SettingsSwitch from './SettingsSwitch.vue';
import SettingsTabWidthSelector from './SettingsTabWidthSelector.vue';

const showLineNumbers = defineModel<boolean>('showLineNumbers', { required: true });
const lineFocus = defineModel<boolean>('lineFocus', { required: true });
const spellCheck = defineModel<boolean>('spellCheck', { required: true });
const autoPair = defineModel<boolean>('autoPair', { required: true });
const typewriterScroll = defineModel<boolean>('typewriterScroll', { required: true });
const outlineExpanded = defineModel<boolean>('outlineExpanded', { required: true });
const showBubbleMenu = defineModel<boolean>('showBubbleMenu', { required: true });
const showTableBubbleMenu = defineModel<boolean>('showTableBubbleMenu', { required: true });
const tabWidth = defineModel<number>('tabWidth', { required: true });
</script>

<template>
  <div class="editor-settings-panel">
    <section class="settings-section-card settings-section-card--hero">
      <div>
        <div class="settings-section-title">编辑器行为</div>
        <p class="settings-section-desc">控制行号、拼写检查和侧边栏大纲等核心编辑体验。</p>
      </div>
      <div class="settings-hero-metrics">
        <div class="settings-hero-chip">Tab：{{ tabWidth }} 空格</div>
        <div class="settings-hero-chip">拼写检查：{{ spellCheck ? '开启' : '关闭' }}</div>
      </div>
    </section>

    <section class="settings-section-card">
      <div class="settings-row">
        <div>
          <label class="settings-row-title">显示行号</label>
          <p class="settings-row-desc">在编辑器左侧显示行号</p>
        </div>
        <SettingsSwitch v-model="showLineNumbers" label="切换显示行号" />
      </div>

      <div class="settings-row">
        <div>
          <label class="settings-row-title">当前行高亮</label>
          <p class="settings-row-desc">编辑时高亮光标所在行；聚焦模式下淡化其余行</p>
        </div>
        <SettingsSwitch v-model="lineFocus" label="切换当前行高亮" />
      </div>

      <div class="settings-row">
        <div>
          <label class="settings-row-title">拼写检查</label>
          <p class="settings-row-desc">启用系统拼写检查</p>
        </div>
        <SettingsSwitch v-model="spellCheck" label="切换拼写检查" />
      </div>

      <div class="settings-row">
        <div>
          <label class="settings-row-title">自动配对括号 / 引号</label>
          <p class="settings-row-desc">
            输入 ( [ { 或引号时自动补全右半，Backspace 一次删除空对。代码块内不生效； 开启后链接 /
            wikilink 等「敲入闭合符即时转换」的语法可能需重开文档才生效。
          </p>
        </div>
        <SettingsSwitch v-model="autoPair" label="切换自动配对括号 / 引号" />
      </div>

      <div class="settings-row">
        <div>
          <label class="settings-row-title">打字机滚动</label>
          <p class="settings-row-desc">
            输入和移动光标时，让当前行始终停在编辑区垂直中线；编辑与源码模式同时生效。
            文档开头与结尾不强行居中，阅读时仍可自由滚动。
          </p>
        </div>
        <SettingsSwitch v-model="typewriterScroll" label="切换打字机滚动" />
      </div>

      <div class="settings-row">
        <div>
          <label class="settings-row-title">大纲默认展开</label>
          <p class="settings-row-desc">启动时自动展开侧边栏大纲</p>
        </div>
        <SettingsSwitch v-model="outlineExpanded" label="切换大纲默认展开" />
      </div>

      <div class="settings-row settings-row--column">
        <div>
          <label class="settings-row-title">Tab 宽度</label>
          <p class="settings-row-desc">控制缩进与代码块、列表的默认对齐宽度。</p>
        </div>
        <SettingsTabWidthSelector v-model="tabWidth" />
      </div>
    </section>

    <section class="settings-section-card">
      <div class="settings-row">
        <div>
          <label class="settings-row-title">内容悬浮菜单</label>
          <p class="settings-row-desc">选中文本或点击光标时，显示加粗、标题、链接等快捷工具条</p>
        </div>
        <SettingsSwitch v-model="showBubbleMenu" label="切换内容悬浮菜单" />
      </div>

      <div class="settings-row">
        <div>
          <label class="settings-row-title">表格悬浮菜单</label>
          <p class="settings-row-desc">光标位于表格单元格内时，显示插入行列、对齐、合并等表格工具条</p>
        </div>
        <SettingsSwitch v-model="showTableBubbleMenu" label="切换表格悬浮菜单" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.editor-settings-panel {
  display: flex;
  flex-direction: column;
  gap: 24px;
}
</style>
