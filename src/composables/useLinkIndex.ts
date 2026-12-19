import { computed, onUnmounted, type Ref } from 'vue';
import { useLinksStore } from '../stores/links';
import { useSettingsStore } from '../stores/settings';
import { useTabsStore } from '../stores/tabs';
import { createWorkspaceEntry } from '../services/tauri/workspace';
import { listenWorkspaceChanged } from '../services/tauri/events';
import { basename } from '../utils/path';

const WORKSPACE_DEBOUNCE_MS = 800;
/** 编辑器内容回写已有 300ms 防抖，这里只再留一小段合并窗口。 */
const EDIT_DEBOUNCE_MS = 400;

export interface UseLinkIndexOptions {
  rootFolder: Ref<string | null>;
  flushTab: (tabId: string) => void;
  openDocument: (path: string) => void | Promise<void>;
}

/**
 * 反链索引的生命周期编排。
 *
 * 只有 App 层知道工作区根目录、脏标签内容与文件打开入口，所以调度放这里；
 * links store 只负责保存索引与丢弃过期响应。
 */
export function useLinkIndex(options: UseLinkIndexOptions) {
  const linksStore = useLinksStore();
  const settingsStore = useSettingsStore();
  const tabsStore = useTabsStore();

  let workspaceTimer: ReturnType<typeof setTimeout> | null = null;
  let editTimer: ReturnType<typeof setTimeout> | null = null;

  function collectOverrides() {
    return tabsStore.tabs
      .filter((tab) => tab.path && tab.isDirty)
      .map((tab) => ({ path: tab.path!, content: tab.content }));
  }

  function scheduleRefresh(delay: number) {
    const root = options.rootFolder.value;
    if (!root) {
      linksStore.clear();
      return;
    }
    if (workspaceTimer !== null) clearTimeout(workspaceTimer);
    workspaceTimer = setTimeout(() => {
      workspaceTimer = null;
      void linksStore.refresh({ rootPath: root, bufferOverrides: collectOverrides() });
    }, delay);
  }

  /**
   * 编辑内容变化：先 flush 编辑器内 300ms 防抖，再合并一次短窗口后立即重扫。
   * 注意这里不能嵌套第二层长防抖——否则用户刚输入 [[链接]] 时反链面板
   * 会长时间停留在旧索引，看起来像「新增引用没生效」。
   */
  function scheduleAfterEdit() {
    options.flushTab(tabsStore.activeTabId);
    if (editTimer !== null) clearTimeout(editTimer);
    editTimer = setTimeout(() => {
      editTimer = null;
      scheduleRefresh(0);
    }, EDIT_DEBOUNCE_MS);
  }

  /** 工作区文件树变化：防抖后重扫。 */
  function onWorkspaceChanged() {
    scheduleRefresh(WORKSPACE_DEBOUNCE_MS);
  }

  let stopListening: (() => void) | null = null;
  void listenWorkspaceChanged(() => {
    onWorkspaceChanged();
  }).then((stop) => {
    stopListening = stop;
  });

  const currentPath = computed(() => tabsStore.activeTab?.path ?? null);
  const showBacklinks = computed(() => settingsStore.settings.rightPanelTab === 'backlinks');

  function setPanelTab(tab: 'outline' | 'backlinks') {
    settingsStore.updateSetting('rightPanelTab', tab);
    if (tab === 'backlinks') scheduleRefresh(0);
  }

  function togglePanelTab() {
    setPanelTab(showBacklinks.value ? 'outline' : 'backlinks');
  }

  /**
   * 为未解析链接创建笔记。创建的仍是普通 .md 文件，随后打开；
   * 不自动改写原文，避免误改用户正在编辑的内容。
   */
  async function createTarget(rawTarget: string, directory: string) {
    const root = options.rootFolder.value;
    if (!root) return;
    const target = rawTarget.split('#')[0].trim();
    if (!target) return;
    let name = target.replace(/\\/g, '/').split('/').pop()?.trim() || target;
    if (!/\.markdown?$/i.test(name)) name += '.md';
    const parent = directory || root;
    try {
      const created = await createWorkspaceEntry(parent, 'file', name);
      await options.openDocument(created.path);
      scheduleRefresh(WORKSPACE_DEBOUNCE_MS);
    } catch {
      // 文件名非法 / 同名已存在时由后端返回错误；这里静默失败，由用户在文件树里确认。
    }
  }

  function navigate(path: string, line: number) {
    void options.openDocument(path);
    // 行定位留给已有搜索结果跳转链路：这里只记录初始行，实例挂载后生效。
    const tab = tabsStore.findTabByPath(path);
    if (tab) tabsStore.setInitialLine(tab.id, line);
  }

  onUnmounted(() => {
    if (workspaceTimer !== null) clearTimeout(workspaceTimer);
    if (editTimer !== null) clearTimeout(editTimer);
    stopListening?.();
  });

  return {
    linksStore,
    showBacklinks,
    currentPath,
    setPanelTab,
    togglePanelTab,
    scheduleRefresh,
    scheduleAfterEdit,
    onWorkspaceChanged,
    createTarget,
    navigate,
    basename,
  };
}
