<template>
  <div
    class="titlebar select-none flex items-center h-9 border-b transition-colors"
    :class="isMac ? 'pl-20 pr-2' : 'pl-2 justify-between'"
    style="
      background-color: var(--bg-color);
      color: var(--text-color);
      border-color: var(--border-color);
    "
    data-tauri-drag-region
  >
    <!-- 左：logo + HTML 菜单（仅 Win/Linux；Mac 走系统菜单栏） -->
    <div v-if="!isMac" class="flex items-center h-full space-x-1">
      <img src="/icon.png" class="w-4 h-4 mr-2" alt="Logo" />

      <div class="flex items-center h-full" data-tauri-no-drag>
        <div
          v-for="menu in menus"
          :key="menu.id"
          class="relative h-full flex items-center px-3 text-xs cursor-default transition-colors hover:bg-black/5"
          :data-menu="menu.id"
          @mouseenter="onMenuHover(menu.id)"
          @mousedown.stop="toggleMenu(menu.id)"
        >
          {{ menu.label }}

          <div
            v-if="activeMenu === menu.id"
            class="absolute top-full left-0 w-48 py-1 rounded-b shadow-lg z-50 max-h-[70vh] overflow-y-auto"
            style="
              background-color: var(--bg-color);
              border: 1px solid var(--border-color);
              border-top: none;
            "
            @mousedown.stop
          >
            <template v-for="(item, idx) in menu.items" :key="idx">
              <div
                v-if="'type' in item && item.type === 'separator'"
                class="my-1 border-t"
                style="border-color: var(--border-color)"
              ></div>
              <div
                v-else-if="'id' in item"
                class="flex items-center justify-between px-3 py-1.5 text-xs cursor-default group"
                :data-menu-item="item.id"
                :class="
                  isMenuDisabled(item.id)
                    ? 'opacity-35 pointer-events-none'
                    : 'hover:bg-blue-600 hover:text-white'
                "
                :aria-disabled="isMenuDisabled(item.id)"
                @click="handleMenuClick(item.id)"
              >
                <span>{{ item.label }}</span>
                <span class="text-[10px] opacity-50 group-hover:opacity-100 ml-4">{{
                  item.shortcut || ''
                }}</span>
              </div>
            </template>
            <div
              v-if="menu.id === 'table' && !hasAnyTableMenuEnabled"
              class="px-3 py-1.5 text-[10px] opacity-50 border-t"
              style="border-color: var(--border-color)"
            >
              光标位于表格内时可用
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 中：文件名（全平台居中，替代原生标题栏文本） -->
    <div class="flex-1 text-center text-xs truncate px-3" data-tauri-no-drag>
      {{ fileTitle || '未命名' }}
    </div>

    <!-- 右：面板切换按钮 + 窗口控制按钮（窗口按钮仅 Win/Linux，Mac 用系统红绿灯） -->
    <div class="flex items-center h-full ml-auto" data-tauri-no-drag>
      <button
        v-if="hasUpdate"
        class="update-indicator"
        type="button"
        :title="`发现新版本 v${updateInfo?.latestVersion}，点击查看`"
        @click="$emit('open-about')"
      >
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M12 4v10m0 0l-3-3m3 3l3-3"
          />
        </svg>
        <span class="update-indicator-dot"></span>
      </button>

      <PanelToggleButtons
        :is-sidebar-open="isSidebarOpen"
        :is-outline-open="isOutlineOpen"
        :is-source-mode="isSourceMode"
        :is-focus-mode="settingsStore.isFocusMode"
        :is-toolbar-visible="settingsStore.settings.toolbarVisible"
        @toggle-sidebar="$emit('toggle-sidebar')"
        @toggle-outline="$emit('toggle-outline')"
        @toggle-source="$emit('toggle-source')"
        @toggle-focus="$emit('toggle-focus')"
        @toggle-toolbar="settingsStore.updateSetting('toolbarVisible', !settingsStore.settings.toolbarVisible)"
      />

      <div v-if="!isMac" class="control-btn hover:bg-black/5" @click="minimize">
        <svg class="w-3 h-3" viewBox="0 0 12 12">
          <rect fill="currentColor" width="10" height="1" x="1" y="6" />
        </svg>
      </div>
      <div v-if="!isMac" class="control-btn hover:bg-black/5" @click="toggleMaximize">
        <svg class="w-3 h-3" viewBox="0 0 12 12">
          <rect
            fill="currentColor"
            width="9"
            height="9"
            x="1.5"
            y="1.5"
            stroke="currentColor"
            stroke-width="1"
            fill-opacity="0"
          />
        </svg>
      </div>
      <div v-if="!isMac" class="control-btn hover:bg-red-500 hover:text-white group" @click="close">
        <svg class="w-3 h-3" viewBox="0 0 12 12">
          <path
            fill="currentColor"
            d="M10.5 1.5l-9 9m0-9l9 9"
            stroke="currentColor"
            stroke-width="1.2"
          />
        </svg>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue';
import {
  WINDOW_TITLEBAR_MENUS,
  getCommand,
  getShortcut,
  type CommandDefinition,
} from '../../commands/registry';
import { formatShortcutDisplay } from '../../utils/shortcuts';
import { TABLE_MENU_COMMANDS } from '../../commands/menu-presets';
import { useSettingsStore } from '../../stores/settings';
import { emitMenuEvent, emitWindowCloseRequested } from '../../services/tauri/events';
import { minimizeCurrentWindow, toggleCurrentWindowMaximize } from '../../services/tauri/window';
import { isMac } from '../../utils/platform';
import { useUpdateChecker } from '../../composables/useUpdateChecker';
import PanelToggleButtons from './PanelToggleButtons.vue';

const activeMenu = ref<string | null>(null);
const isMenuOpen = ref(false);
const settingsStore = useSettingsStore();
const { hasUpdate, info: updateInfo } = useUpdateChecker();

const props = defineProps<{
  isSidebarOpen: boolean;
  isOutlineOpen: boolean;
  isSourceMode: boolean;
  fileTitle?: string;
  /** 「表格」菜单各项可用性（命令 id → 可执行），由活动编辑器上报。 */
  tableMenu?: Record<string, boolean>;
}>();

defineEmits<{
  (e: 'toggle-sidebar'): void;
  (e: 'toggle-outline'): void;
  (e: 'toggle-source'): void;
  (e: 'toggle-focus'): void;
  (e: 'open-about'): void;
}>();

onMounted(() => {
  window.addEventListener('mousedown', closeAllMenus);
});

onUnmounted(() => {
  window.removeEventListener('mousedown', closeAllMenus);
});

const closeAllMenus = () => {
  activeMenu.value = null;
  isMenuOpen.value = false;
};

const toggleMenu = (id: string) => {
  if (activeMenu.value === id) {
    closeAllMenus();
  } else {
    activeMenu.value = id;
    isMenuOpen.value = true;
  }
};

const onMenuHover = (id: string) => {
  if (isMenuOpen.value) {
    activeMenu.value = id;
  }
};

const handleMenuClick = (id: string) => {
  // 置灰项直接忽略（模板已用 pointer-events-none 挡住鼠标，这里兜底快捷键/程序化点击）
  if (isMenuDisabled(id)) return;
  void emitMenuEvent(id);
  closeAllMenus();
};

/**
 * 菜单项是否置灰：只有「表格」菜单按编辑器上报的可用性判定，
 * 与悬浮菜单的表格工具条同源 —— 光标不在表格内时全组不可用，
 * 其中「合并 / 拆分」还随单元格选区状态细分。
 */
function isMenuDisabled(id: string): boolean {
  if (!id.startsWith('table.')) return false;
  // 源码模式下没有表格节点可选，一律置灰（与悬浮菜单在源码模式不出现一致）。
  if (props.isSourceMode) return true;
  return props.tableMenu?.[id] !== true;
}

/** 「表格」菜单是否一项都不可用：用于在菜单底部提示为什么整组是灰的。 */
const hasAnyTableMenuEnabled = computed(() =>
  TABLE_MENU_COMMANDS.some((id) => props.tableMenu?.[id] === true),
);

const minimize = () => void minimizeCurrentWindow();
const toggleMaximize = () => void toggleCurrentWindowMaximize();
const close = () => void emitWindowCloseRequested();

interface MenuItem {
  id: string;
  label: string;
  shortcut?: string;
}

interface MenuSeparator {
  type: 'separator';
}

type MenuItemOrSeparator = MenuItem | MenuSeparator;

interface Menu {
  id: string;
  label: string;
  items: MenuItemOrSeparator[];
}

function toMenuItem(command: CommandDefinition): MenuItem {
  return {
    id: command.id,
    label: command.title,
    shortcut: command.defaultShortcut
      ? formatShortcutDisplay(getShortcut(command, settingsStore.settings.customShortcuts) ?? '')
      : '',
  };
}

const menus = computed<Menu[]>(() =>
  WINDOW_TITLEBAR_MENUS.map((menu) => ({
    id: menu.id,
    label: menu.label,
    items: menu.items.map((item) => {
      if (item === 'separator') {
        return { type: 'separator' as const };
      }
      const command = getCommand(item);
      if (!command) {
        return { type: 'separator' as const };
      }
      return toMenuItem(command);
    }),
  })),
);
</script>

<style scoped>
@reference "../../assets/styles/main.css";

.control-btn {
  @apply w-11 h-full flex items-center justify-center transition-colors duration-150 text-zinc-600;
}

.update-indicator {
  @apply relative w-9 h-full flex items-center justify-center transition-colors duration-150;
  color: var(--primary-color);
}

.update-indicator:hover {
  background-color: var(--hover-bg);
}

.update-indicator-dot {
  position: absolute;
  top: 6px;
  right: 7px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: #ef4444;
}
</style>
