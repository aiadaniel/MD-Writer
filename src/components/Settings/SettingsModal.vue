<script setup lang="ts">
import { ref, computed, watch, defineAsyncComponent } from 'vue';
import { useSettingsStore } from '../../stores/settings';
import { confirm } from '../../services/tauri/dialog';
// appearance 是默认 tab 且体量小，保持同步导入保证首开零延迟；
// 其余面板（尤其图床 25KB + S3 签名依赖、AI 35KB、工具栏 21KB）改为
// 按需加载：主 bundle 不再携带它们的代码，App 启动与首开设置都不再
// 为它们付出解析成本，切换到对应 tab 时才下载 chunk。
import AppearanceSettingsPanel from './AppearanceSettingsPanel.vue';
const AiSettingsPanel = defineAsyncComponent(() => import('./AiSettingsPanel.vue'));
const EditorSettingsPanel = defineAsyncComponent(() => import('./EditorSettingsPanel.vue'));
const ExportSettingsPanel = defineAsyncComponent(() => import('./ExportSettingsPanel.vue'));
const SaveSettingsPanel = defineAsyncComponent(() => import('./SaveSettingsPanel.vue'));
import SettingsModalFooter from './SettingsModalFooter.vue';
import SettingsModalHeader from './SettingsModalHeader.vue';
import SettingsPageHeader from './SettingsPageHeader.vue';
import SettingsSidebarNav, { type SettingsTabKey } from './SettingsSidebarNav.vue';
const ShortcutSettingsPanel = defineAsyncComponent(() => import('./ShortcutSettingsPanel.vue'));
const ToolbarSettingsPanel = defineAsyncComponent(() => import('./ToolbarSettingsPanel.vue'));
const ImagebedSettingsPanel = defineAsyncComponent(() => import('./ImagebedSettingsPanel.vue'));
import { useShortcutSettings } from './useShortcutSettings';

const settingsStore = useSettingsStore();
// 注意：必须直接绑定到 store 的响应式 settings 对象，不能抓取快照。
// 否则 loadSettingsFromStore 之后 this.settings 被整体替换，这里的 settings
// 仍指向旧对象，切换开关不会写回 store，导致编辑器/大纲等读取失效。
const settings = computed(() => settingsStore.settings);

// 当前选中的设置分组
const activeTab = ref<SettingsTabKey>('appearance');

// 按需挂载：只挂载「访问过」的 tab。首次打开设置时 8 个面板全部同时
// 挂载（含 IPC 加载与大量 DOM 创建）是首开慢的主因；改成切换时才挂载，
// 已挂载的保持 v-show，切换回来不丢状态。
// 集合只增不减：访问过的面板常驻（含隐藏态），二次打开设置零重建。
const mountedTabs = ref<Set<SettingsTabKey>>(new Set(['appearance']));
watch(activeTab, (tab) => {
  if (!mountedTabs.value.has(tab)) {
    mountedTabs.value = new Set(mountedTabs.value).add(tab);
  }
});

// 首开渲染拆帧：首次打开设置时，整棵设置组件树（appearance 面板的
// ~330 个主题卡片节点 + 字体下拉的几百个 option）若与弹窗 Transition
// 挤在同一帧，会造成可感知卡顿。改为弹窗壳（头部/侧栏）先渲染，
// 面板内容在下一帧挂载，体感「秒开」。
// 注意必须用 requestAnimationFrame 而不是 nextTick：nextTick 只是 Vue
// 微任务，仍在同一帧 paint 之前完成，浏览器首帧就把所有内容画出来，
// 拆帧不生效。rAF 回调在下一次 paint 之前执行，弹窗壳先 paint 一帧。
const panelsReady = ref(false);
watch(
  () => settingsStore.isModalOpen,
  (open) => {
    if (open && !panelsReady.value) {
      if (typeof requestAnimationFrame !== 'function') {
        panelsReady.value = true; // 非浏览器环境（单测）直接渲染
        return;
      }
      requestAnimationFrame(() => {
        panelsReady.value = true;
      });
    }
  },
);
const {
  conflictWarning,
  editingId,
  editingKey,
  filterText,
  filteredGroups,
  formatShortcutDisplay,
  isDefaultShortcut,
  isMac,
  resetAllShortcuts,
  resetShortcut,
  startEdit,
  setCaptureInputRef,
  cancelEdit,
  captureKeydown,
  exportShortcuts,
  importShortcuts,
  isGroupCollapsed,
  toggleGroupCollapse,
} = useShortcutSettings(settings.value);

const tabMeta = {
  appearance: {
    title: '外观与主题',
    description: '管理应用主题、字体与排版风格，让界面更贴近你的使用习惯。',
  },
  editor: {
    title: '编辑器偏好',
    description: '调整编辑器行为、显示细节和写作体验相关设置。',
  },
  toolbar: {
    title: '工具栏',
    description: '自定义顶部工具栏的分组、按钮和布局。',
  },
  imagebed: {
    title: '图床',
    description: '配置图床 Provider（S3 兼容存储或自定义 HTTP），管理图片远程上传。',
  },
  ai: {
    title: 'AI 配置',
    description: '配置 AI Provider（本地 Ollama 或远程模型服务）、缺省模型与高级参数。',
  },
  shortcuts: {
    title: '快捷键',
    description: '查看并修改命令快捷键，建立更顺手的操作路径。',
  },
  save: {
    title: '保存策略',
    description: '控制自动保存与文件持久化行为。',
  },
  export: {
    title: '导出',
    description: '设置复制到微信等导出场景的排版风格。',
  },
} as const;

const activeTabMeta = computed(() => tabMeta[activeTab.value]);
const currentThemeName = computed(() => settingsStore.currentTheme?.name ?? '未选择主题');

// 关闭弹窗（仅头部 × 与 Esc 触发；点遮罩/空白处不关闭）
function close() {
  settingsStore.closeModal();
  cancelEdit();
}

// 重置设置
async function handleReset() {
  const confirmed = await confirm('确定要恢复默认设置吗？', {
    title: '恢复默认',
    kind: 'warning',
    okLabel: '恢复',
    cancelLabel: '取消',
  });
  if (confirmed) {
    settingsStore.resetSettings();
  }
}

// 快捷键关闭
function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    close();
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="settingsStore.isModalOpen"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
        tabindex="-1"
        @keydown="onKeyDown"
      >
        <div
          class="rounded-xl shadow-2xl w-[1040px] max-w-[94vw] max-h-[84vh] overflow-hidden flex flex-col"
          style="background-color: var(--bg-color); color: var(--text-color)"
        >
          <!-- 头部 -->
          <SettingsModalHeader @close="close" />

          <!-- 主体（吞点击边界：侧栏 + 内容区，点这里不关闭；其余空白区域关闭） -->
          <div
            class="flex flex-1 overflow-hidden settings-shell"
            @click.stop
          >
            <!-- 侧边导航 -->
            <SettingsSidebarNav v-model="activeTab" />

            <!-- 设置内容 -->
            <div
              class="flex-1 overflow-y-auto settings-content-area"
              style="background-color: var(--bg-secondary)"
            >
              <div v-if="panelsReady" class="settings-content">
                <SettingsPageHeader
                  :title="activeTabMeta.title"
                  :description="activeTabMeta.description"
                  :badge="activeTab === 'appearance' ? `当前主题：${currentThemeName}` : undefined"
                />

                <!-- 外观设置 -->
                <AppearanceSettingsPanel
                  v-if="mountedTabs.has('appearance')"
                  v-show="activeTab === 'appearance'"
                  v-model:font-size="settings.fontSize"
                  v-model:font-family="settings.fontFamily"
                  v-model:line-height="settings.lineHeight"
                  v-model:reading-width="settings.readingWidth"
                  :current-theme-name="currentThemeName"
                />

                <!-- 编辑器设置 -->
                <EditorSettingsPanel
                  v-if="mountedTabs.has('editor')"
                  v-show="activeTab === 'editor'"
                  v-model:show-line-numbers="settings.showLineNumbers"
                  v-model:line-focus="settings.lineFocus"
                  v-model:spell-check="settings.spellCheck"
                  v-model:auto-pair="settings.autoPair"
                  v-model:typewriter-scroll="settings.typewriterScroll"
                  v-model:outline-expanded="settings.outlineExpanded"
                  v-model:show-bubble-menu="settings.showBubbleMenu"
                  v-model:show-table-bubble-menu="settings.showTableBubbleMenu"
                  v-model:tab-width="settings.tabWidth"
                />

                <!-- 工具栏设置 -->
                <ToolbarSettingsPanel
                  v-if="mountedTabs.has('toolbar')"
                  v-show="activeTab === 'toolbar'"
                />

                <!-- AI 配置 -->
                <AiSettingsPanel
                  v-if="mountedTabs.has('ai')"
                  v-show="activeTab === 'ai'"
                />

                <!-- 快捷键设置 -->
                <ShortcutSettingsPanel
                  v-if="mountedTabs.has('shortcuts')"
                  v-show="activeTab === 'shortcuts'"
                  :conflict-warning="conflictWarning"
                  :editing-id="editingId"
                  :editing-key="editingKey"
                  :filter-text="filterText"
                  :format-shortcut-display="formatShortcutDisplay"
                  :is-default-shortcut="isDefaultShortcut"
                  :is-mac="isMac"
                  :set-capture-input-ref="setCaptureInputRef"
                  :shortcut-groups="filteredGroups"
                  :is-group-collapsed="isGroupCollapsed"
                  @export="exportShortcuts"
                  @import="importShortcuts"
                  @filter="(value) => (filterText = value)"
                  @toggle-group="toggleGroupCollapse"
                  @reset-all="resetAllShortcuts"
                  @reset-shortcut="resetShortcut"
                  @start-edit="startEdit"
                  @cancel-edit="cancelEdit"
                  @capture-keydown="captureKeydown"
                />

                <!-- 保存设置 -->
                <SaveSettingsPanel
                  v-if="mountedTabs.has('save')"
                  v-show="activeTab === 'save'"
                  v-model:auto-save="settings.autoSave"
                  v-model:auto-save-interval="settings.autoSaveInterval"
                  v-model:recent-folders-in-sidebar="settings.recentFoldersInSidebar"
                  v-model:recent-folders-in-menu="settings.recentFoldersInMenu"
                  v-model:recent-files-in-sidebar="settings.recentFilesInSidebar"
                  v-model:history-enabled="settings.historyEnabled"
                  v-model:history-max-count="settings.historyMaxCount"
                  v-model:history-max-days="settings.historyMaxDays"
                />

                <!-- 导出设置 -->
                <ExportSettingsPanel
                  v-if="mountedTabs.has('export')"
                  v-show="activeTab === 'export'"
                  v-model:wechat-theme="settings.wechatTheme"
                  v-model:export-html-template="settings.exportHtmlTemplate"
                  v-model:export-image-width="settings.exportImageWidth"
                  v-model:export-image-scale="settings.exportImageScale"
                />

                <!-- 图床设置 -->
                <ImagebedSettingsPanel
                  v-if="mountedTabs.has('imagebed')"
                  v-show="activeTab === 'imagebed'"
                />
              </div>
            </div>
          </div>

          <!-- 底部 -->
          <SettingsModalFooter @reset="handleReset" @close="close" />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.2s ease;
}

.modal-enter-active > div,
.modal-leave-active > div {
  transition:
    transform 0.2s ease,
    opacity 0.2s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.modal-enter-from > div,
.modal-leave-to > div {
  transform: scale(0.95);
  opacity: 0;
}

.settings-shell {
  min-height: 0;
}

.settings-content-area {
  min-width: 0;
}

.settings-content {
  width: min(100%, 760px);
  margin: 0 auto;
  padding: 28px 28px 32px;
}
</style>
