<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAppWindowSession } from './composables/useAppWindowSession';
import { useCommandDispatcher } from './composables/useCommandDispatcher';
import { useAppDomEvents } from './composables/useAppDomEvents';
import { useAppEditorState, type AppEditorExpose, type AppEditorUpdatePayload } from './composables/useAppEditorState';
import { useAppUiState } from './composables/useAppUiState';
import { useDocumentSession } from './composables/useDocumentSession';
import { useExportActions } from './composables/useExportActions';
import { useImagePreview } from './composables/useImagePreview';
import { useTabsSession } from './composables/useTabsSession';
import { useMenuEvents } from './composables/useMenuEvents';
import { useMenuShortcutsSync } from './composables/useMenuShortcutsSync';
import { syncTableMenuState } from './services/tauri/window';
import { writeText } from './services/tauri/clipboard';
import { isMac } from './utils/platform';
import { TABLE_MENU_COMMANDS } from './commands/menu-presets';
import { usePanelResize, PANEL_WIDTH_LIMITS } from './composables/usePanelResize';
import { useWorkspaceSession } from './composables/useWorkspaceSession';
import { useLinkIndex } from './composables/useLinkIndex';
const CommandPalette = defineAsyncComponent(() => import('./components/Editor/CommandPalette.vue'));
const ImageFullscreenOverlay = defineAsyncComponent(() => import('./components/Editor/ImageFullscreenOverlay.vue'));
const ImagePreviewView = defineAsyncComponent(() => import('./components/Editor/ImagePreviewView.vue'));
const ShortcutsModal = defineAsyncComponent(() => import('./components/Editor/ShortcutsModal.vue'));
const AboutModal = defineAsyncComponent(() => import('./components/AboutModal.vue'));
const HistoryPanel = defineAsyncComponent(() => import('./components/History/HistoryPanel.vue'));
const ImageManagerView = defineAsyncComponent(() => import('./components/Editor/ImageManagerView.vue'));
import { message as showDialogMessage } from './services/tauri/dialog';
import { importDocumentImage } from './services/tauri/document';
import Sidebar from './components/Editor/Sidebar.vue';
const SourceEditorView = defineAsyncComponent(() => import('./components/Editor/SourceEditorView.vue'));
import TabBar from './components/Editor/TabBar.vue';
import GotoLineDialog from './components/Editor/GotoLineDialog.vue';
import LinkDialog from './components/Editor/LinkDialog.vue';
import HeadingRefPicker from './components/Editor/HeadingRefPicker.vue';
import type { HeadingRefPath } from './utils/heading-ref';
import PanelResizer from './components/Layout/PanelResizer.vue';
import StatusBar from './components/Layout/StatusBar.vue';
import TitleBar from './components/Layout/TitleBar.vue';
import EditorToolbar from './components/Layout/EditorToolbar.vue';
const SettingsModal = defineAsyncComponent(() => import('./components/Settings/SettingsModal.vue'));
import SidebarOutlinePanel from './components/Editor/SidebarOutlinePanel.vue';
import SidebarBacklinksPanel from './components/Editor/SidebarBacklinksPanel.vue';
const GraphView = defineAsyncComponent(() => import('./components/Graph/GraphView.vue'));
import { useFileStore } from './stores/file';
import { useTabsStore, type TabState } from './stores/tabs';
import { useAiUsageBadge } from './composables/useAiUsage';
import { useUpdateChecker } from './composables/useUpdateChecker';
import { useAiConfigStore } from './stores/aiConfig';
import { useSettingsStore } from './stores/settings';
import { useRecentFoldersStore } from './stores/recentFolders';
import { useRecentFilesStore } from './stores/recentFiles';
import { useFoldedHeadingsStore } from './stores/foldedHeadings';
import { useSearchStore } from './stores/search';
import type { SearchBufferOverride } from './services/tauri/search';
import { findCommandByShortcut } from './utils/shortcuts';
import { basename, dirname } from './utils/path';
import { prefetchSystemFonts } from './utils/system-fonts';

const MarkdownEditor = defineAsyncComponent(() => import('./components/Editor/MarkdownEditor.vue'));
const AiDock = defineAsyncComponent(() => import('./components/AI/AiDock.vue'));

// 预加载编辑器组件 chunk：启动后恢复标签时编辑器很快需要渲染，提前拉取避免首次渲染等待。
void import('./components/Editor/MarkdownEditor.vue');

// 阅读模式宽度预设（按窗口宽度比例），供阅读模式浮动切换按钮使用。
const readingWidthPresets = [
  { value: 'narrow' as const, label: '窄 · 窗口宽度的 60%', short: '窄' },
  { value: 'medium' as const, label: '中 · 窗口宽度的 75%', short: '中' },
  { value: 'wide' as const, label: '宽 · 窗口宽度的 95%', short: '宽' },
];

const fileStore = useFileStore();
const tabsStore = useTabsStore();
const settingsStore = useSettingsStore();
const aiConfigStore = useAiConfigStore();
const recentFoldersStore = useRecentFoldersStore();
const recentFilesStore = useRecentFilesStore();
const foldedHeadingsStore = useFoldedHeadingsStore();
const searchStore = useSearchStore();
const { settings, isLoaded } = storeToRefs(settingsStore);

const activeTab = computed<TabState>(() => tabsStore.activeTab);
const activeTabId = computed(() => tabsStore.activeTabId);
const tabList = computed(() => tabsStore.tabs);
const isSourceMode = computed(() => activeTab.value.view.isSourceMode);
const currentFilePath = computed(() => activeTab.value.path);

const recentFoldersForSidebar = computed(() =>
  recentFoldersStore.displayFolders(settings.value.recentFoldersInSidebar),
);
const recentFilesForSidebar = computed(() =>
  recentFilesStore.displayFiles(settings.value.recentFilesInSidebar),
);

// ── 编辑器多实例（每标签一个常驻实例，切标签只切可见性）──────────
// 用 Map 而不是数组：标签顺序会因拖拽变化，id 才是稳定身份。
// Map 本身不是响应式的，实例挂载/卸载时手动 bump version 触发 activeEditorRef 重算。
const editorInstances = new Map<string, AppEditorExpose>();
type SourceEditorExpose = InstanceType<typeof SourceEditorView>;
const sourceInstances = new Map<string, SourceEditorExpose>();
const instanceVersion = ref(0);
/** 首次挂载是异步组件，ref 可能晚于激活，届时补一次光标/滚动恢复。 */
let pendingRestore: { id: string; line: number; scrollTop: number } | null = null;

function applyPendingRestore(id: string) {
  if (!pendingRestore || pendingRestore.id !== id) return;
  const restore = pendingRestore;
  pendingRestore = null;
  void nextTick(() => {
    const instance = editorInstances.get(restore.id);
    instance?.setCursorLine?.(restore.line);
    if (restore.scrollTop > 0) instance?.setScrollTop?.(restore.scrollTop);
  });
}

function bindEditor(id: string, el: unknown) {
  if (el) {
    // 同一实例重复绑定（父组件重渲染会重新触发 ref 回调）时不做任何事：
    // 曾在此无条件 bump instanceVersion，导致「bump → 重渲染 → ref 回调 → 再 bump」
    // 的无限更新循环，Vue 会以 Maximum recursive updates exceeded 中止渲染，
    // 编辑器 DOM 因此永远挂不上（多标签下表现为编辑区空白）。
    if (editorInstances.get(id) === el) {
      return;
    }
    editorInstances.set(id, el as AppEditorExpose);
    applyPendingRestore(id);
  } else {
    if (!editorInstances.has(id)) {
      return;
    }
    editorInstances.delete(id);
  }
  instanceVersion.value += 1;
}

function bindSourceEditor(id: string, el: unknown) {
  if (el) {
    if (sourceInstances.get(id) === el) {
      return;
    }
    sourceInstances.set(id, el as SourceEditorExpose);
  } else {
    if (!sourceInstances.has(id)) {
      return;
    }
    sourceInstances.delete(id);
  }
  instanceVersion.value += 1;
}

/**
 * 每个标签一个「稳定」的 ref 回调。
 * 模板里写内联箭头函数会让 ref 引用每次渲染都变，Vue 于是每次 patch 都重跑
 * ref 回调；配合上面的实例变更通知就会形成无限更新循环。
 */
const editorRefCallbacks = new Map<string, (el: unknown) => void>();
function editorRefFor(id: string) {
  let callback = editorRefCallbacks.get(id);
  if (!callback) {
    callback = (el: unknown) => bindEditor(id, el);
    editorRefCallbacks.set(id, callback);
  }
  return callback;
}

const sourceRefCallbacks = new Map<string, (el: unknown) => void>();
function sourceRefFor(id: string) {
  let callback = sourceRefCallbacks.get(id);
  if (!callback) {
    callback = (el: unknown) => bindSourceEditor(id, el);
    sourceRefCallbacks.set(id, callback);
  }
  return callback;
}

const activeEditorRef = computed<AppEditorExpose | null>(() => {
  void instanceVersion.value;
  return editorInstances.get(tabsStore.activeTabId) ?? null;
});
const activeSourceEditorRef = computed<SourceEditorExpose | null>(() => {
  void instanceVersion.value;
  return sourceInstances.get(tabsStore.activeTabId) ?? null;
});

const { stats, outlineItems, activeOutlinePos, handleEditorUpdate, scrollToHeading } =
  useAppEditorState(activeEditorRef);

const { activeViewMode, imagePreviewUrl, isFullscreenPreview, handleOpenImage, closeFullscreenPreview, resetToEditor } =
  useImagePreview();

/** 把某个标签的缓存展示态投影到全局（状态栏 / 大纲面板）。 */
function projectTabState(tab: TabState) {
  stats.wordCount = tab.wordCount;
  stats.cursor = { ...tab.cursor };
  stats.selectionText = '';
  outlineItems.value = tab.outline;
  activeOutlinePos.value = tab.activeOutlinePos;
}

/**
 * 编辑器上报：先按标签缓存（大纲/字数/光标），只在活动标签上更新全局展示态。
 * 非活动标签的迟到事件只进缓存，不污染状态栏。
 */
/**
 * 各标签「光标是否在表格内」的缓存：顶部「表格」菜单按活动标签取值。
 * 声明放在 handleTabEditorUpdate 之前，避免该函数在首选渲染前被调用时命中 TDZ。
 */
const inTableByTab = reactive<Record<string, boolean>>({});
const activeInTable = computed(() => inTableByTab[tabsStore.activeTabId] ?? false);

/**
 * 各标签「表格菜单各项可用性」缓存（命令 id → 可执行）。
 * 与悬浮菜表格工具条同一判定源，合并 / 拆分随单元格选区状态变化。
 */
const tableMenuByTab = reactive<Record<string, Record<string, boolean>>>({});
const EMPTY_TABLE_MENU: Record<string, boolean> = Object.freeze({}) as Record<string, boolean>;
const activeTableMenu = computed<Record<string, boolean>>(
  () => tableMenuByTab[tabsStore.activeTabId] ?? EMPTY_TABLE_MENU,
);

/**
 * 把表格菜单状态同步给 macOS 原生菜单：选区拖动时 selectionUpdate 很密集，
 * 用「可用性签名去重 + 80ms 合并」压掉无意义的 IPC。
 */
let tableMenuSyncTimer: ReturnType<typeof setTimeout> | null = null;
let lastTableMenuSignature = '';
watch(activeTableMenu, (states) => {
  if (!isMac) return;
  const signature = TABLE_MENU_COMMANDS.map((id) => (states[id] ? '1' : '0')).join('');
  if (signature === lastTableMenuSignature) return;
  lastTableMenuSignature = signature;
  if (tableMenuSyncTimer) clearTimeout(tableMenuSyncTimer);
  tableMenuSyncTimer = setTimeout(() => {
    tableMenuSyncTimer = null;
    void syncTableMenuState({ ...states });
  }, 80);
});

function handleTabEditorUpdate(tabId: string, data: AppEditorUpdatePayload) {
  // 关闭标签的瞬间可能还有一次迟到的上报，标签已不存在则直接丢弃
  if (!tabsStore.tabs.some((tab) => tab.id === tabId)) return;
  tabsStore.updateOutline(tabId, {
    outline: data.outline,
    activeOutlinePos: data.activeOutlinePos,
    wordCount: data.wordCount,
  });
  if (data.cursor) {
    tabsStore.updateCursor(tabId, data.cursor);
  }
  if (data.inTable !== undefined) {
    inTableByTab[tabId] = data.inTable;
  }
  if (data.tableMenu) {
    tableMenuByTab[tabId] = data.tableMenu;
  }
  if (tabId !== tabsStore.activeTabId) return;
  handleEditorUpdate(data);
}

// 源码模式：把文本区的光标位置（行/列）同步到状态栏
function handleSourceCursor(
  tabId: string,
  payload: { line: number; col: number; selectionText: string },
) {
  handleTabEditorUpdate(tabId, {
    cursor: { line: payload.line, col: payload.col },
    selectionText: payload.selectionText,
  });
}

/** 切换标签前把活动编辑器 300ms 防抖里的内容立刻落库。 */
function flushTab(tabId: string) {
  editorInstances.get(tabId)?.flushUpdate?.();
}

const documentSession = useDocumentSession({
  flushTab,
});

/** 窗口会话：恢复上次标签、脏内容与光标；关闭窗口前落盘。 */
const tabsSession = useTabsSession({
  loadTab: (tabId, path) => documentSession.loadDocumentIntoTab(tabId, path, true),
});
/** 会话快照超出上限时，状态栏提示「部分未保存内容不会随重启恢复」。 */
const { snapshotWarning } = tabsSession;

/**
 * 标签激活协议：所有切换都走 tabs.activate，这里统一做
 * ①切走前 flush + 记滚动位置 ②激活后懒挂载 ③投影展示态 ④恢复光标/焦点。
 */
watch(
  () => tabsStore.activeTabId,
  async (id, previousId) => {
    if (previousId) {
      flushTab(previousId);
      const previousEditor = editorInstances.get(previousId);
      // 关闭标签时 previousId 已被移除，只处理仍存在的标签
      if (previousEditor?.getScrollTop && tabsStore.tabs.some((item) => item.id === previousId)) {
        tabsStore.updateScroll(previousId, previousEditor.getScrollTop());
      }
    }

    const tab = tabsStore.tabs.find((item) => item.id === id);
    if (!tab) return;
    const firstActivation = !tab.everActivated;
    tabsStore.markActivated(id);
    await nextTick();

    projectTabState(tabsStore.resolveTab(id));

    if (tab.view.isSourceMode) {
      // 源码视图首次挂载会按 initialLine 定位；之后直接按行号设回
      const sourceEditor = activeSourceEditorRef.value;
      if (sourceEditor) sourceEditor.gotoLine(tab.cursor.line);
      return;
    }

    if (tab.view.viewMode !== 'editor') return;

    const editor = editorInstances.get(id);
    if (editor) {
      if (firstActivation) {
        editor.setCursorLine?.(tab.cursor.line);
        if (tab.scrollTop > 0) editor.setScrollTop?.(tab.scrollTop);
      }
      editor.getEditorView?.()?.focus();
    } else if (firstActivation) {
      pendingRestore = { id, line: tab.cursor.line, scrollTop: tab.scrollTop };
    }
  },
  { immediate: true, flush: 'post' },
);

async function handleOpenFile(path: string, recordAsRecent = true) {
  // recordAsRecent=false 表示来自文件列表（侧栏）的打开：按规则 2，仅编辑保存后才记入历史。
  await documentSession.openDocumentWithPrompt(path, recordAsRecent);
}

/** ⌘/Ctrl+单击 wikilink：走 openDocumentWithPrompt，同路径已有标签时直接激活。 */
function handleWikilinkOpen(path: string) {
  void documentSession.openDocumentWithPrompt(path, true);
}

const workspaceSession = useWorkspaceSession({
  openDocument: handleOpenFile,
  onWorkspaceChanged: documentSession.handleWorkspaceChange,
});
const {
  rootFolder,
  treeNodes,
  flatFiles,
  pendingRenamePath,
  toggleDir,
  refreshTree,
  renameEntry: handleFileRenamed,
  moveEntry: handleFileMoved,
  deleteEntry: handleFileDeletedWrapper,
  handleRenameCompleted,
  revealInFinder: handleRevealInFinder,
} = workspaceSession;
const { autoSaveStatus, externalFileWarning } = documentSession;

const {
  linksStore: linkIndex,
  showBacklinks,
  setPanelTab,
  togglePanelTab,
  scheduleRefresh: scheduleLinkRefresh,
  scheduleAfterEdit: scheduleLinkRefreshAfterEdit,
  createTarget: handleCreateLinkTarget,
  navigate: handleLinkNavigate,
} = useLinkIndex({
  rootFolder,
  flushTab,
  openDocument: handleOpenFile,
});

const isGraphOpen = ref(false);

function openGraph() {
  if (!rootFolder.value) return;
  scheduleLinkRefresh(0);
  isGraphOpen.value = true;
}

function closeGraph() {
  isGraphOpen.value = false;
}

/** 从关系图返回右栏面板：点击「大纲视图 / 反向链接」先关闭关系图再切换标签。 */
function switchPanelTab(tab: 'outline' | 'backlinks') {
  if (isGraphOpen.value) isGraphOpen.value = false;
  setPanelTab(tab);
}

function openGraphNode(path: string) {
  isGraphOpen.value = false;
  void handleOpenFile(path, false);
}

// 反链索引：跟随当前文件与工作区变化刷新。编辑器内容回写有 300ms 节流，
// 这里再叠一层更长的防抖，避免输入过程中反复扫描整库。
watch(
  currentFilePath,
  (path) => {
    linkIndex.setCurrentPath(path ?? null);
    scheduleLinkRefresh(800);
  },
  { immediate: true },
);
watch(rootFolder, () => scheduleLinkRefresh(800));
watch(
  () => activeTab.value.content,
  () => {
    if (showBacklinks.value) scheduleLinkRefreshAfterEdit();
  },
);

// AI Dock 引用（供命令面板 ai.* 命令触发功能）
const aiDockRef = ref<InstanceType<NonNullable<typeof AiDock>> | null>(null);

/** AI 功能命令的 App 级编排：转发给 AiDock（展开面板并触发对应功能）。 */
async function runAiCommand(commandId: string) {
  // AiDock 是异步组件，首次渲染期间 ref 可能尚未就绪：等一帧再转发。
  if (!aiDockRef.value) {
    await nextTick();
  }
  await aiDockRef.value?.runFeature?.(commandId);
}

/** 悬浮菜单 AI 下拉触发的命令：与命令面板走同一条 registry → Dock 链路。 */
function handleEditorAiCommand(commandId: string) {
  void executeCommand(commandId, 'ui');
}

// AI 用量徽标（步骤 17）：加载今日 token，会话变化时自动刷新。
const {
  todayTokens: aiTodayTokens,
  refresh: refreshAiUsage,
  bindAutoRefresh: bindAiUsageRefresh,
} = useAiUsageBadge();
bindAiUsageRefresh();
void refreshAiUsage();

const { exportHtml, exportPdf, exportWord, exportLongImage, copyToWechat } = useExportActions({
  editorRef: activeEditorRef,
  activeViewMode,
  fileStore,
  settingsStore,
});

const { syncMenuShortcuts, stopWatching: stopWatchingMenuShortcuts } = useMenuShortcutsSync({
  customShortcuts: computed(() => settings.value.customShortcuts),
  isLoaded,
});

const {
  isSidebarOpen,
  isOutlineOpen,
  imagePasteWarning,
  isCommandPaletteOpen,
  isShortcutsModalOpen,
  toggleSidebar,
  setSidebarOpen,
  toggleOutline,
  openCommandPalette,
  openShortcutsModal,
  showImagePasteWarning,
} = useAppUiState();

// ── 跨文件全文搜索 ────────────────────────────────────────────
// 面板住在侧栏里（文件树 / 搜索两个页签），App 负责触发搜索与结果跳转：
// 只有这里能拿到 rootFolder、脏标签内容与编辑器实例，store 不该知道这些。
const sidebarTab = ref<'files' | 'search'>('files');
const sidebarRef = ref<InstanceType<typeof Sidebar> | null>(null);
const outlinePanelRef = ref<InstanceType<typeof SidebarOutlinePanel> | null>(null);
const outlineAllExpanded = computed(() => outlinePanelRef.value?.allExpanded ?? true);
const outlineAllCollapsed = computed(() => outlinePanelRef.value?.allCollapsed ?? true);

/** 收集所有脏标签的内容作为覆盖项：搜索读内存优先于磁盘，结果与编辑器一致。 */
function collectSearchOverrides(): SearchBufferOverride[] {
  const overrides: SearchBufferOverride[] = [];
  for (const tab of tabsStore.tabs) {
    if (!tab.path || !tab.isDirty) continue;
    overrides.push({ path: tab.path, content: tab.content });
  }
  return overrides;
}

function scheduleWorkspaceSearch() {
  // 富文本内容提交是 300ms 防抖，先 flush 再收集，否则搜到的是旧文本
  flushTab(tabsStore.activeTabId);
  searchStore.schedule(rootFolder.value, collectSearchOverrides());
}

async function submitWorkspaceSearch() {
  flushTab(tabsStore.activeTabId);
  await searchStore.executeNow(rootFolder.value, collectSearchOverrides());
}

/** 命令入口：保证侧栏可见、搜索页签激活、输入框聚焦。 */
async function openWorkspaceSearch() {
  // 搜索结果显示在侧栏，源码模式与聚焦模式下侧栏是隐藏的，先退出这两种状态
  if (settingsStore.isFocusMode) settingsStore.toggleFocusMode();
  if (isSourceMode.value) await onToggleSource();
  setSidebarOpen(true);
  sidebarTab.value = 'search';
  await nextTick();
  sidebarRef.value?.focusSearchInput();
  if (rootFolder.value && searchStore.query.trim().length >= 2) {
    scheduleWorkspaceSearch();
  }
}

/** Esc / 关闭面板：退回文件页签，焦点自然回到编辑区。 */
function closeWorkspaceSearch() {
  sidebarTab.value = 'files';
}

/**
 * 打开文件并定位到命中处。
 * 已在标签栏里的文件直接激活；新文件走 openDocumentWithPrompt（复用空白标签、读盘）。
 * 定位优先用已挂载的编辑器实例，实例尚未创建时退回 initialLine（首次挂载生效）。
 */
async function handleOpenSearchResult(selection: {
  path: string;
  line: number;
  column: number;
  matchLen: number;
}) {
  const existing = tabsStore.findTabByPath(selection.path);
  if (existing) {
    tabsStore.activate(existing.id);
  } else {
    const opened = await documentSession.openDocumentWithPrompt(selection.path, false);
    if (!opened) return;
  }

  const tab = tabsStore.findTabByPath(selection.path);
  if (!tab) return;

  // 首帧完成懒挂载，第二帧让 v-if 的编辑器实例把 ref 注册进 Map
  await nextTick();
  await nextTick();

  if (tab.view.viewMode !== 'editor') return;
  if (tab.view.isSourceMode) {
    sourceInstances.get(tab.id)?.gotoLine(selection.line, selection.column, selection.matchLen);
    return;
  }

  const editor = editorInstances.get(tab.id);
  if (editor) {
    if (editor.gotoLineColumn) {
      editor.gotoLineColumn(selection.line, selection.column, selection.matchLen);
    } else {
      editor.gotoLine?.(selection.line);
    }
  } else {
    // 实例尚未创建：先记下行号，挂载时落到该行（列级精度留给实例就绪后的下一次点击）
    tabsStore.setInitialLine(tab.id, selection.line);
  }
}

// 查询词变化走防抖；选项变化立即重搜（用户是在表达明确意图）
watch(
  () => searchStore.query,
  () => {
    if (sidebarTab.value !== 'search') return;
    scheduleWorkspaceSearch();
  },
);

watch(
  () => [searchStore.caseSensitive, searchStore.useRegex, searchStore.wholeWord] as const,
  () => {
    if (sidebarTab.value !== 'search') return;
    void submitWorkspaceSearch();
  },
);

// 根目录变化：旧结果全部失效，换目录后按同一关键词重搜
watch(rootFolder, (value, previous) => {
  if (!value) {
    searchStore.reset();
    return;
  }
  if (previous && previous !== value) {
    searchStore.resetResults();
    if (sidebarTab.value === 'search' && searchStore.query.trim().length >= 2) {
      void submitWorkspaceSearch();
    }
  }
});

/** 源码模式是标签级状态：每个标签各记一份，切标签不会串。 */
function toggleSourceMode() {
  tabsStore.setView(tabsStore.activeTabId, { isSourceMode: !isSourceMode.value });
}

// ── 三栏宽度拖动 ──────────────────────────────────────────────
// 宽度在拖动过程中只写本地 ref（每帧更新配置会触发主题重应用，掉帧），
// mouseup / 键盘微调结束时才提交到 settings 持久化。
const panelContainerRef = ref<HTMLElement | null>(null);
const sidebarWidth = ref<number>(PANEL_WIDTH_LIMITS.sidebar.default);
const outlineWidth = ref<number>(PANEL_WIDTH_LIMITS.outline.default);

const { activeSide, startResize, resetWidth, nudgeWidth, refreshLimits } = usePanelResize({
  sidebarWidth,
  outlineWidth,
  containerRef: panelContainerRef,
  onCommit: () => {
    settingsStore.updateSetting('sidebarWidth', sidebarWidth.value);
    settingsStore.updateSetting('outlineWidth', outlineWidth.value);
  },
});

// 配置加载完成 / 恢复默认设置后，把持久化宽度同步回本地值（拖动中不打断），
// 并按当前窗口宽度重新收进「编辑区至少 50%」的约束
watch(
  () => [settings.value.sidebarWidth, settings.value.outlineWidth] as const,
  ([nextSidebarWidth, nextOutlineWidth]) => {
    if (activeSide.value) return;
    sidebarWidth.value = nextSidebarWidth;
    outlineWidth.value = nextOutlineWidth;
    refreshLimits();
  },
  { immediate: true },
);

// 源码 ↔ 编辑互切：记下切换前光标行，挂载/切换后把光标与视线还回去。
// keep-alive 下两个视图都常驻，用 setCursorLine 直接定位，不再依赖重挂载。
async function onToggleSource() {
  // 先 flush 防抖内容，再切视图：否则源码视图可能拿到 300ms 前的旧内容
  flushTab(tabsStore.activeTabId);
  const line = Math.max(1, stats.cursor.line || 1);
  const next = !isSourceMode.value;
  toggleSourceMode();
  await nextTick();
  await nextTick();
  if (next) {
    activeSourceEditorRef.value?.gotoLine(line);
  } else {
    activeEditorRef.value?.setCursorLine?.(line);
  }
}

// 标题栏中央显示的文件名（macOS Overlay 模式下 native titlebar 文本不再可见，
// 需要在 HTML TitleBar 中画文件名替代显示）
const titleBarFileTitle = computed(() => {
  const path = activeTab.value.path;
  if (!path) return '未命名';
  return basename(path) || path;
});

function folderNameFromPath(path: string): string {
  const parts = path.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

async function openWorkspaceByPath(path: string): Promise<boolean> {
  const ok = await workspaceSession.loadWorkspace(path);
  if (ok) {
    isSidebarOpen.value = true;
    await recentFoldersStore.add(path, folderNameFromPath(path));
  }
  return ok;
}

async function handleOpenFolder() {
  const path = await workspaceSession.openWorkspacePicker();
  if (path) {
    isSidebarOpen.value = true;
    await recentFoldersStore.add(path, folderNameFromPath(path));
  }
}

async function openRecentByIndex(index: number) {
  const folder = recentFoldersStore.folders[index];
  if (folder) {
    await openWorkspaceByPath(folder.path);
  }
}

async function openRecentFileByIndex(index: number) {
  const file = recentFilesStore.files[index];
  if (file) {
    await handleOpenFile(file.path);
  }
}

async function clearRecentFolders() {
  await recentFoldersStore.clear();
  await recentFilesStore.clear();
}

/**
 * 关闭文件夹 = 关闭该工作区下的全部标签（脏标签逐个确认）。
 * 用户在某个标签上取消时停止后续关闭，工作区保持打开。
 */
async function handleCloseFolder() {
  if (!(await documentSession.closeAllTabs())) {
    return;
  }
  workspaceSession.closeWorkspace();
  resetToEditor();
  // 关闭文件夹后当前文档已不存在，清空侧栏大纲
  outlineItems.value = [];
  activeOutlinePos.value = null;
}

async function handleOpenNewWindow(path?: string) {
  await windowSession.handleOpenEditorWindow(path);
}

function handleFileCreatedWrapper(name: string, isFolder: boolean, targetDir?: string | null) {
  void workspaceSession.createEntry(name, isFolder, targetDir ?? undefined);
}

/** 标签栏：激活 / 关闭 / 排序 / 新建。 */
function handleTabActivate(id: string) {
  tabsStore.activate(id);
}

async function handleTabClose(id: string) {
  await documentSession.requestCloseTab(id);
}

// 右键菜单的批量关闭：脏标签逐个走与 ⌘W 相同的「保存 / 不保存 / 取消」确认，
// 任一处取消即停止后续关闭
async function handleTabCloseOthers(id: string) {
  await documentSession.closeOtherTabs(id);
}

async function handleTabCloseRight(id: string) {
  await documentSession.closeTabsToRight(id);
}

async function handleTabCloseLeft(id: string) {
  await documentSession.closeTabsToLeft(id);
}

function handleTabCloseSaved() {
  documentSession.closeSavedTabs();
}

function handleTabMove(from: number, to: number) {
  tabsStore.move(from, to);
}

function handleTabNew() {
  void documentSession.handleNewDocument();
}

/** 点击侧栏 + 号：在当前打开文件所在目录新建一个未命名 Markdown 文档。 */
async function handleNewMarkdownFromSidebar() {
  const dir = currentFilePath.value ? dirname(currentFilePath.value) : (rootFolder.value ?? null);
  const created = await documentSession.createNewMarkdown(dir || null);
  if (created) {
    // 等编辑器因新标签挂载完成后聚焦，确保「新建文档」有可见的光标反馈
    await nextTick();
    activeEditorRef.value?.focus();
  }
}

const windowTitle = computed(() => {
  let fileName = '未命名';

  if (activeViewMode.value === 'editor') {
    fileName = activeTab.value.path ? basename(activeTab.value.path) || '未命名' : '未命名';
  } else if (activeViewMode.value === 'image' && imagePreviewUrl.value) {
    fileName = '查看图片';
  }

  return activeTab.value.isDirty ? `${fileName} ●` : fileName;
});

/**
 * 拖入图片文件到窗口任意位置。
 * 图床开启时走远程上传链路（不需要文档已保存）；关闭时走 .images/ 本地链路。
 */
async function handleInsertDroppedImage(path: string) {
  if (activeViewMode.value !== 'editor') {
    showImagePasteWarning('请先切换到文档编辑视图，再拖入图片。');
    return;
  }

  // 图床开启 → 走远程上传链路（动态加载图床模块：主 bundle 不携带图床代码，
  // 启动与设置首开不再为它付出解析成本；首次拖入图片时加载一次后缓存）
  const imagebedModule = await import('./composables/useImagebedDrop');
  if (imagebedModule.isImagebedUsable()) {
    await imagebedModule.handleImagebedDrop(path, {
      showWarning: showImagePasteWarning,
      getDocPath: () => activeTab.value.path ?? null,
      isSourceMode: () => isSourceMode.value,
      insertIntoSource: (text) => activeSourceEditorRef.value?.insertPlainText(text),
      insertIntoEditor: (src, alt) => {
        const ok = activeEditorRef.value?.insertImage?.(src, alt) ?? false;
        if (!ok) {
          showImagePasteWarning('当前视图无法插入图片，请切换到编辑视图后重试。');
        }
        return ok;
      },
    });
    return;
  }

  // 图床关闭 → 走 .images/ 本地链路
  const docPath = activeTab.value.path;
  if (!docPath) {
    showImagePasteWarning('请先保存文档后再拖入图片，未保存的文档无法将图片保存到本地。');
    return;
  }

  try {
    const saved = await importDocumentImage(path, docPath);
    const alt = basename(path).replace(/\.[^.]+$/, '') || 'image';
    if (isSourceMode.value) {
      activeSourceEditorRef.value?.insertPlainText(`![](${saved.relativePath})`);
    } else if (!activeEditorRef.value?.insertImage?.(saved.relativePath, alt)) {
      showImagePasteWarning('当前视图无法插入图片，请切换到编辑视图后重试。');
    }
  } catch (error) {
    console.error('Failed to import dropped image:', error);
    showImagePasteWarning('图片拖入失败，请重试。');
  }
}

const windowSession = useAppWindowSession({
  openDocument: handleOpenFile,
  insertImage: handleInsertDroppedImage,
  openFolder: async (path: string) => {
    await workspaceSession.loadWorkspace(path);
  },
  getDirtyTabs: () => {
    // 判脏之前先 flush：刚打完字时防抖还没回写，isDirty 仍是 false，
    // 会漏掉「退出前确认未保存」这一步。
    for (const tab of tabsStore.tabs) flushTab(tab.id);
    return tabsStore.dirtyTabs.map((tab) => ({
      id: tab.id,
      name: tab.path ? basename(tab.path) || tab.path : '未命名',
    }));
  },
  saveAllDocuments: documentSession.saveAllTabs,
  restoreSession: async () => {
    await tabsSession.restoreSession();
  },
  flushSession: async () => {
    // 先把各标签 300ms 防抖窗口里的输入写回 store，再落盘会话：
    // 否则「刚打完字就退出（选不保存）」，会话快照里存的还是防抖之前的旧内容。
    for (const tab of tabsStore.tabs) flushTab(tab.id);
    await tabsSession.flushSession();
  },
  windowTitle,
});

const isAboutModalOpen = ref(false);
/** 图片管理浮层（编辑菜单 → 图片管理）。 */
const isImageManagerOpen = ref(false);

/** 图片管理浮层打开时 Esc 关闭（window 级监听，浮层内焦点在哪都能退出）。 */
function handleImageManagerKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isImageManagerOpen.value) {
    isImageManagerOpen.value = false;
  }
  if (event.key === 'Escape' && isHeadingRefPickerOpen.value) {
    closeHeadingRefPicker();
  }
}


// ── 历史版本面板 ──────────────────────────────────────────────
const isHistoryPanelOpen = ref(false);

function handleDocumentHistory() {
  if (!currentFilePath.value) {
    void showDialogMessage('当前没有打开文档，无法查看历史版本。', {
      title: '历史版本',
      kind: 'info',
    });
    return;
  }
  isHistoryPanelOpen.value = true;
}

// ── 跳转到行（Ctrl/Cmd+G）─────────────────────────────────────
// 三种模式共用一个输入框：编辑 / 阅读模式走 TipTap 的 gotoLine，
// 源码模式走 textarea 的 gotoLine；行数与当前行按当前模式取。
const isGotoLineOpen = ref(false);

function openGotoLine() {
  isGotoLineOpen.value = true;
}

function closeGotoLine() {
  isGotoLineOpen.value = false;
}

function getGotoLineTotal() {
  if (isSourceMode.value) {
    return activeSourceEditorRef.value?.getTotalLines() ?? 1;
  }
  const content = activeTab.value.content ?? '';
  return Math.max(1, content.split('\n').length);
}

function getGotoLineCurrent() {
  return Math.max(1, stats.cursor.line || 1);
}

function confirmGotoLine(line: number) {
  isGotoLineOpen.value = false;
  if (isSourceMode.value) {
    activeSourceEditorRef.value?.gotoLine(line);
    return;
  }
  activeEditorRef.value?.gotoLine?.(line);
}

// ── 插入 / 编辑链接（「格式 → 链接」与命令面板）───────────────
// 悬浮菜单里那套输入框只在选区可见时出现，菜单入口需要独立对话框；
// 编辑器命令链只负责写入 link mark，地址输入交给这里。
const isLinkDialogOpen = ref(false);
const linkDialogInitialUrl = ref('');
const linkDialogCanApply = ref(false);

function openLinkDialog() {
  if (isSourceMode.value) return;
  linkDialogInitialUrl.value = activeEditorRef.value?.getActiveLinkHref?.() ?? '';
  linkDialogCanApply.value = activeEditorRef.value?.canApplyLink?.() ?? false;
  isLinkDialogOpen.value = true;
}

function closeLinkDialog() {
  isLinkDialogOpen.value = false;
}

function confirmLink(url: string) {
  isLinkDialogOpen.value = false;
  activeEditorRef.value?.applyLink?.(url);
}

function removeLink() {
  isLinkDialogOpen.value = false;
  activeEditorRef.value?.removeLink?.();
}

// ── 当前文档标题引用（目录选择器）─────────────────────────────
const isHeadingRefPickerOpen = ref(false);
const headingRefPickerPos = ref({ top: 0, left: 0 });
/** 修复模式：点击死链时记住原 target，选择后替换该引用节点。 */
const headingRefRepairTarget = ref<string | null>(null);

function openHeadingRefPicker(anchor?: { top: number; left: number }, repairTarget?: string) {
  if (isSourceMode.value) return;
  const left = Math.max(8, Math.min(anchor?.left ?? 120, window.innerWidth - 308));
  const top = Math.max(8, Math.min(anchor?.top ?? 120, window.innerHeight - 430));
  headingRefPickerPos.value = { top, left };
  headingRefRepairTarget.value = repairTarget ?? null;
  isHeadingRefPickerOpen.value = true;
}

function closeHeadingRefPicker() {
  isHeadingRefPickerOpen.value = false;
  headingRefRepairTarget.value = null;
}

function confirmHeadingRef(path: HeadingRefPath) {
  const target = path.target;
  const alias = path.text;
  const repair = headingRefRepairTarget.value;
  closeHeadingRefPicker();
  if (repair) {
    activeEditorRef.value?.repairHeadingRef?.(repair, target, alias);
  } else {
    activeEditorRef.value?.insertHeadingRef?.(target, alias);
  }
}

/** 编辑器上报的死链修复：弹出选择器，选择后替换原引用。 */
function handleHeadingRefMissing(target: string) {
  openHeadingRefPicker(undefined, target);
}

// 源码模式的 textarea 输入都是用户编辑：先写回内容，再补脏状态。
function handleSourceContentUpdate(tabId: string, content: string) {
  tabsStore.markUserEdit(tabId);
  tabsStore.updateContent(tabId, content);
}

// ── 纯文本粘贴（Ctrl/Cmd+Shift+V）──────────────────────────────
// 编辑 / 阅读模式把纯文本按 Markdown 结构解析后插入（复用 insertMarkdown），
// 源码模式直接替换 textarea 选区；脏状态由 handleSourceContentUpdate 统一处理。
async function insertPlainText(text: string): Promise<boolean> {
  if (!text) {
    return false;
  }
  if (isSourceMode.value) {
    const sourceEditor = activeSourceEditorRef.value;
    if (!sourceEditor) {
      return false;
    }
    sourceEditor.insertPlainText(text);
    return true;
  }
  return (await activeEditorRef.value?.insertMarkdown?.(text)) ?? false;
}

// ── 复制 / 剪切（工具栏、菜单、命令面板）────────────────────────
// 编辑器内的 ⌘C / ⌘X 仍走原生路径（useAppDomEvents 的 copy 拦截改写成 Markdown）；
// 这里服务于「焦点不在编辑器」的入口，选区取的是编辑器记忆的最近非空选区。
function getSelectionText(): string {
  if (isSourceMode.value) {
    return activeSourceEditorRef.value?.getSelectedText?.() ?? '';
  }
  if (activeViewMode.value !== 'editor') {
    return '';
  }
  return activeEditorRef.value?.getSelectionMarkdown?.() ?? '';
}

async function copySelection(): Promise<boolean> {
  const text = getSelectionText();
  if (!text) {
    return false;
  }
  try {
    await writeText(text);
  } catch (error) {
    console.warn('复制到剪贴板失败', error);
    return false;
  }
  return true;
}

async function cutSelection(): Promise<boolean> {
  const text = getSelectionText();
  if (!text) {
    return false;
  }
  // 先写剪贴板再删除：写盘失败时不会把内容吃掉。
  try {
    await writeText(text);
  } catch (error) {
    console.warn('剪切写入剪贴板失败', error);
    return false;
  }
  if (isSourceMode.value) {
    return activeSourceEditorRef.value?.deleteSelection?.() ?? false;
  }
  return activeEditorRef.value?.deleteSelection?.() ?? false;
}

function showAbout() {
  isAboutModalOpen.value = true;
}

// 版本更新：启动后延迟静默检查一次，结果通过状态栏 / 标题栏 / 关于对话框呈现。
const { startAutoCheck: startUpdateCheck } = useUpdateChecker();

const { executeCommand } = useCommandDispatcher({
  editorRef: activeEditorRef,
  sourceEditorRef: activeSourceEditorRef,
  activeViewMode,
  isSourceMode,
  handleNew: documentSession.handleNewDocument,
  handleOpen: documentSession.handleOpenDocument,
  handleOpenFolder,
  handleSave: documentSession.saveCurrentDocument,
  handleSaveAs: documentSession.saveCurrentDocumentAs,
  handleDocumentHistory,
  handleOpenNewWindow,
  exportHtml,
  exportPdf,
  exportWord,
  exportLongImage,
  copyToWechat,
  toggleSidebar,
  // 统一走 onToggleSource：快捷键路径也要做 flush + 光标还原
  toggleSourceMode: onToggleSource,
  toggleToolbar: () => settingsStore.updateSetting('toolbarVisible', !settings.value.toolbarVisible),
  openSettings: () => settingsStore.openModal(),
  openImageManager: () => {
    isImageManagerOpen.value = true;
  },
  toggleBacklinks: togglePanelTab,
  openGraph,
  openCommandPalette,
  openShortcuts: openShortcutsModal,
  openGotoLine,
  openLinkDialog,
  openHeadingRefPicker: () => openHeadingRefPicker(),
  openWorkspaceSearch,
  insertPlainText,
  copySelection,
  cutSelection,
  toggleFocusMode: () => settingsStore.toggleFocusMode(),
  toggleOutline,
  showAbout,
  toggleFullscreen: windowSession.toggleFullscreen,
  handleQuit: windowSession.handleQuit,
  handleCloseFolder,
  handleCloseTab: async () => {
    const tab = tabsStore.activeTab;
    // 只剩一个空白未命名标签时拒绝关闭：让 ⌘W 回退为关窗口，避免「按了没反应」
    if (tabsStore.tabs.length === 1 && !tab.path && !tab.hasUserEdit && !tab.content.trim()) {
      return false;
    }
    await documentSession.requestCloseTab(tab.id);
    // 无论用户取消还是保存失败都吃掉这次按键：放行的话 ⌘W 会继续落到窗口关闭，
    // 紧接着弹出「窗口有未保存更改」确认框，表现为「关掉一个框又冒一个框」。
    return true;
  },
  handleCloseOtherTabs: async () => {
    await documentSession.closeOtherTabs(tabsStore.activeTabId);
  },
  handleSaveAll: async () => {
    await documentSession.saveAllTabs();
  },
  activateNextTab: () => {
    tabsStore.activateNext();
  },
  activatePreviousTab: () => {
    tabsStore.activatePrevious();
  },
  // activateByIndex 是 1 基，与 tab.jump1..9 的序号对齐
  activateTabByIndex: (index: number) => {
    tabsStore.activateByIndex(index);
  },
  openRecentByIndex,
  openRecentFileByIndex,
  clearRecentFolders,
  runAiCommand,
  // 配置尚未加载时放行：交给 AI Dock 自己 await load 后给出准确提示，
  // 避免启动瞬间的误拦截（加载完成后即以 isAiUsable 为准）。
  isAiAvailable: () => !aiConfigStore.isLoaded || aiConfigStore.isAiUsable,
});

useAppDomEvents({
  editorRef: activeEditorRef,
  activeViewMode,
  isSourceMode,
  isFullscreenPreview,
  isFocusMode: () => settingsStore.isFocusMode,
  customShortcuts: () => settingsStore.settings.customShortcuts,
  findCommandByShortcut,
  executeCommand,
  clearFullscreenPreview: () => {
    isFullscreenPreview.value = false;
  },
  toggleFocusMode: () => settingsStore.toggleFocusMode(),
  showImagePasteWarning,
  insertPlainText,
});

watch(
  () => [activeTab.value.path, activeViewMode.value] as const,
  ([path, viewMode]) => {
    if (path && viewMode === 'editor') {
      workspaceSession.syncWorkspaceFromDocumentPath(path);
    }
  },
  { immediate: true },
);

// 历史记录（文件夹 / 文件）变化时，去抖重建原生菜单，
// 使「打开历史记录」子菜单即时反映最新记录（否则要等下次启动/快捷键变更才刷新）。
let menuRefreshTimer: ReturnType<typeof setTimeout> | null = null;
watch(
  () => [recentFoldersStore.folders, recentFilesStore.files],
  () => {
    if (!isLoaded.value) return;
    if (menuRefreshTimer) clearTimeout(menuRefreshTimer);
    menuRefreshTimer = setTimeout(() => {
      void syncMenuShortcuts();
    }, 300);
  },
  { deep: true },
);

useMenuEvents(async (commandId) => {
  await executeCommand(commandId, 'menu');
});

onMounted(async () => {
  window.addEventListener('keydown', handleImageManagerKeydown);
  // 字体枚举（macOS 上首次可达数百 ms）后台预取并缓存，
  // 打开设置面板时直接命中，避免首开同步等待 IPC。
  prefetchSystemFonts();
  startUpdateCheck();
  await settingsStore.init();
  // 容器此时已完成首次布局，按真实宽度再收紧一次面板宽度
  refreshLimits();

  // settings 加载完成后，以下任务彼此独立，并行执行减少串行 IPC 等待。
  // workspaceSession.setup 仅注册事件监听；windowSession.setup 恢复会话并打开文件；
  // 三个 store.load 各自读取独立数据源；syncMenuShortcuts 重建原生菜单（macOS）。
  await Promise.all([
    workspaceSession.setup(),
    windowSession.setup(),
    recentFoldersStore.load(),
    recentFilesStore.load(),
    foldedHeadingsStore.load(),
  ]);
  await syncMenuShortcuts();
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleImageManagerKeydown);
  workspaceSession.cleanup();
  windowSession.cleanup();
  stopWatchingMenuShortcuts();
  if (tableMenuSyncTimer) {
    clearTimeout(tableMenuSyncTimer);
    tableMenuSyncTimer = null;
  }
});
</script>

<template>
  <div
    class="h-screen flex flex-col overflow-hidden font-sans select-none"
    :class="{ 'focus-mode': settingsStore.isFocusMode }"
    style="background-color: var(--bg-color); color: var(--text-color)"
  >
    <TitleBar
      :is-sidebar-open="isSidebarOpen"
      :is-outline-open="isOutlineOpen"
      :is-source-mode="isSourceMode"
      :is-focus-mode="settingsStore.isFocusMode"
      :file-title="titleBarFileTitle"
      :table-menu="activeTableMenu"
      @toggle-sidebar="toggleSidebar"
      @toggle-outline="toggleOutline"
      @toggle-source="onToggleSource"
      @toggle-focus="settingsStore.toggleFocusMode()"
      @open-about="showAbout"
    />

    <EditorToolbar
      v-if="settings.toolbarVisible && !settingsStore.isFocusMode"
      :is-source-mode="isSourceMode"
      :is-in-table="activeInTable"
      @execute="(id: string) => executeCommand(id, 'ui')"
      @customize="settingsStore.openModal()"
      @hide="settingsStore.updateSetting('toolbarVisible', false)"
    />

    <div ref="panelContainerRef" class="flex-1 flex overflow-hidden">
      <aside
        v-show="isSidebarOpen && !isSourceMode && !settingsStore.isFocusMode"
        class="flex-shrink-0 overflow-hidden"
        :class="{ 'transition-all duration-300': !activeSide }"
        :style="{ width: sidebarWidth + 'px' }"
      >
        <Sidebar
          ref="sidebarRef"
          :tree-nodes="treeNodes"
          :root-folder="rootFolder"
          :current-file-path="currentFilePath"
          :pending-rename-path="pendingRenamePath"
          :recent-folders="recentFoldersForSidebar"
          :recent-files="recentFilesForSidebar"
          :active-tab="sidebarTab"
          @update-active-tab="sidebarTab = $event"
          @open-search-result="handleOpenSearchResult"
          @search-submit="submitWorkspaceSearch"
          @search-close="closeWorkspaceSearch"
          @open-folder="handleOpenFolder"
          @open-recent="openWorkspaceByPath"
          @open-file="(p) => handleOpenFile(p, false)"
          @open-recent-file="handleOpenFile"
          @open-image="handleOpenImage"
          @toggle-dir="toggleDir"
          @open-file-in-new-window="handleOpenNewWindow"
          @refresh-files="refreshTree"
          @file-renamed="handleFileRenamed"
          @file-moved="handleFileMoved"
          @file-deleted="handleFileDeletedWrapper"
          @file-created="handleFileCreatedWrapper"
          @reveal-in-finder="handleRevealInFinder"
          @rename-completed="handleRenameCompleted"
          @new-markdown="handleNewMarkdownFromSidebar"
          @close-folder="handleCloseFolder"
        />
      </aside>

      <PanelResizer
        v-if="isSidebarOpen && !isSourceMode && !settingsStore.isFocusMode"
        side="sidebar"
        :active="activeSide === 'sidebar'"
        @start="(event) => startResize('sidebar', event)"
        @reset="resetWidth('sidebar')"
        @nudge="(delta) => nudgeWidth('sidebar', delta)"
      />

      <main
        class="flex-1 min-w-0 relative overflow-hidden select-text flex flex-col"
        :class="{ 'focus-mode-editor': settingsStore.isFocusMode }"
      >
        <TabBar
          v-if="!settingsStore.isFocusMode && !isGraphOpen"
          :tabs="tabList"
          :active-id="activeTabId"
          @activate="handleTabActivate"
          @close="handleTabClose"
          @close-others="handleTabCloseOthers"
          @close-right="handleTabCloseRight"
          @close-left="handleTabCloseLeft"
          @close-saved="handleTabCloseSaved"
          @move="handleTabMove"
          @new="handleTabNew"
        />

        <div v-if="isGraphOpen" class="flex-1 min-h-0">
          <GraphView
            :index="linkIndex.index"
            @open="openGraphNode"
            @close="closeGraph"
          />
        </div>

        <div v-else class="tab-panes relative flex-1 min-h-0 overflow-hidden">
          <div
            v-for="tab in tabList"
            :key="tab.id"
            class="tab-pane"
            :class="{ 'is-active': tab.id === activeTabId }"
            :inert="tab.id !== activeTabId || undefined"
            :aria-hidden="tab.id === activeTabId ? undefined : 'true'"
          >
            <!-- 一个标签一个常驻实例：切标签只切可见性，撤销栈/滚动/选区都留在实例里。
                 图片标签不需要编辑器，故仅 viewMode 为 editor 的标签才挂载。 -->
            <MarkdownEditor
              v-if="tab.everActivated && tab.view.viewMode === 'editor'"
              v-show="tab.view.viewMode === 'editor' && !tab.view.isSourceMode"
              :ref="editorRefFor(tab.id)"
              :tab-id="tab.id"
              :initial-content="tab.content"
              :initial-line="tab.initialLine"
              @update="(payload) => handleTabEditorUpdate(tab.id, payload)"
              @ai-command="handleEditorAiCommand"
              @wikilink-open="handleWikilinkOpen"
              @heading-ref-missing="handleHeadingRefMissing"
              @heading-ref-request="openHeadingRefPicker"
            />

            <SourceEditorView
              v-if="tab.everActivated && tab.view.isSourceMode"
              :ref="sourceRefFor(tab.id)"
              :content="tab.content"
              :initial-line="tab.cursor.line"
              @update-content="(content) => handleSourceContentUpdate(tab.id, content)"
              @cursor="(payload) => handleSourceCursor(tab.id, payload)"
            />

            <ImagePreviewView
              v-if="tab.everActivated && tab.view.viewMode === 'image' && tab.view.imagePreviewUrl"
              :image-url="tab.view.imagePreviewUrl"
              @open-fullscreen="isFullscreenPreview = true"
            />
          </div>
        </div>

        <!-- 阅读模式宽度切换：浮动在编辑区右上角（退出阅读模式走标题栏按钮） -->
        <div
          v-if="settingsStore.isFocusMode && activeViewMode === 'editor' && !isSourceMode"
          class="reading-width-switcher"
        >
          <button
            v-for="preset in readingWidthPresets"
            :key="preset.value"
            :class="{ 'is-active': settingsStore.settings.readingWidth === preset.value }"
            :title="preset.label"
            @click="settingsStore.updateSetting('readingWidth', preset.value)"
          >
            {{ preset.short }}
          </button>
        </div>
      </main>

      <PanelResizer
        v-if="isOutlineOpen && !isSourceMode && !settingsStore.isFocusMode"
        side="outline"
        :active="activeSide === 'outline'"
        @start="(event) => startResize('outline', event)"
        @reset="resetWidth('outline')"
        @nudge="(delta) => nudgeWidth('outline', delta)"
      />

      <aside
        v-show="isOutlineOpen && !isSourceMode && !settingsStore.isFocusMode"
        class="flex-shrink-0 flex flex-col border-l overflow-hidden"
        :class="{ 'transition-all duration-300': !activeSide }"
        :style="{
          width: outlineWidth + 'px',
          backgroundColor: 'var(--sidebar-bg)',
          borderColor: 'var(--border-color)',
        }"
      >
        <div
          class="flex-shrink-0 flex items-center gap-1 px-2 pt-2 text-xs"
          style="color: var(--text-color)"
          data-tauri-no-drag
        >
          <button
            type="button"
            class="px-2 py-1 rounded"
            :class="showBacklinks ? '' : 'font-semibold'"
            :style="showBacklinks ? { color: 'var(--muted-color)' } : { background: 'var(--hover-bg)' }"
            @click="switchPanelTab('outline')"
          >
            大纲视图
          </button>
          <template v-if="!showBacklinks">
            <button
              type="button"
              class="panel-header-icon"
              :disabled="outlineAllExpanded"
              :title="outlineAllExpanded ? '大纲已全部展开' : '展开大纲层级'"
              @click="outlinePanelRef?.expandAll()"
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4">
                <path d="M7 7l3 3 3-3" />
                <path d="M7 12l3 3 3-3" />
              </svg>
            </button>
            <button
              type="button"
              class="panel-header-icon"
              :disabled="outlineAllCollapsed"
              :title="outlineAllCollapsed ? '大纲已全部收起' : '收起大纲层级'"
              @click="outlinePanelRef?.collapseAll()"
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4">
                <path d="M7 13l3-3 3 3" />
                <path d="M7 8l3-3 3 3" />
              </svg>
            </button>
          </template>
          <button
            type="button"
            class="ml-auto px-2 py-1 rounded"
            :class="showBacklinks ? 'font-semibold' : ''"
            :style="showBacklinks ? { background: 'var(--hover-bg)' } : { color: 'var(--muted-color)' }"
            @click="switchPanelTab('backlinks')"
          >
            反向链接 ({{ linkIndex.incoming.length }})
          </button>
          <button
            type="button"
            class="ml-auto px-2 py-1 rounded"
            style="color: var(--muted-color)"
            title="打开关系图"
            @click="openGraph"
          >
            关系图
          </button>
        </div>
        <SidebarOutlinePanel
          v-if="!showBacklinks"
          ref="outlinePanelRef"
          :doc-id="activeTabId"
          :items="outlineItems"
          :active-pos="activeOutlinePos"
          @scroll-to="scrollToHeading"
        />
        <SidebarBacklinksPanel
          v-else
          :incoming="linkIndex.incoming"
          :outgoing="linkIndex.outgoing"
          :unresolved="linkIndex.unresolved"
          :current-path="currentFilePath"
          :status="linkIndex.status"
          :error="linkIndex.error"
          :truncated="linkIndex.index.truncated"
          @open-file="handleLinkNavigate"
          @create-target="handleCreateLinkTarget"
        />
      </aside>
    </div>

    <div
      class="statusbar-container transition-opacity duration-300"
      :class="{ 'opacity-0 pointer-events-none': settingsStore.isFocusMode }"
    >
      <StatusBar
        :word-count="stats.wordCount"
        :cursor="stats.cursor"
        :selection-text="stats.selectionText"
        :auto-save-status="autoSaveStatus"
        :image-paste-warning="imagePasteWarning"
        :external-file-warning="externalFileWarning"
        :session-warning="snapshotWarning"
        :ai-today-tokens="aiTodayTokens"
        @open-about="showAbout"
      />
    </div>

    <GotoLineDialog
      :visible="isGotoLineOpen"
      :total-lines="getGotoLineTotal()"
      :current-line="getGotoLineCurrent()"
      @close="closeGotoLine"
      @confirm="confirmGotoLine"
    />

    <LinkDialog
      :visible="isLinkDialogOpen"
      :initial-url="linkDialogInitialUrl"
      :can-apply="linkDialogCanApply"
      @close="closeLinkDialog"
      @confirm="confirmLink"
      @remove="removeLink"
    />

    <HeadingRefPicker
      :visible="isHeadingRefPickerOpen"
      :items="outlineItems"
      :position="headingRefPickerPos"
      :repairing="headingRefRepairTarget !== null"
      @close="closeHeadingRefPicker"
      @select="confirmHeadingRef"
    />

    <SettingsModal />

    <!-- AI Dock（右下角，默认收起为胶囊） -->
    <AiDock
      v-if="activeViewMode === 'editor' && !isSourceMode"
      ref="aiDockRef"
      :editor-ref="activeEditorRef"
      :workspace-root="rootFolder"
      :current-file-path="currentFilePath"
    />

    <ShortcutsModal :visible="isShortcutsModalOpen" @close="isShortcutsModalOpen = false" />

    <HistoryPanel
      v-model:open="isHistoryPanelOpen"
      :path="currentFilePath ?? null"
      :reload-tab="documentSession.loadDocumentIntoTab"
    />

    <AboutModal :visible="isAboutModalOpen" @close="isAboutModalOpen = false" />

    <CommandPalette
      :visible="isCommandPaletteOpen"
      :files="flatFiles"
      :current-folder="rootFolder"
      @close="isCommandPaletteOpen = false"
      @execute="(command) => executeCommand(command.id, 'palette')"
      @open-file="handleOpenFile"
    />

    <ImageFullscreenOverlay
      :visible="isFullscreenPreview && Boolean(imagePreviewUrl)"
      :image-url="imagePreviewUrl || ''"
      @close="closeFullscreenPreview"
    />

    <!-- 图片管理浮层：编辑菜单 / 命令面板触发，Esc 或点击遮罩关闭 -->
    <div
      v-if="isImageManagerOpen"
      class="image-manager-overlay"
      @click.self="isImageManagerOpen = false"
    >
      <div class="image-manager-panel">
        <div class="image-manager-panel-header">
          <span class="image-manager-panel-title">图片管理</span>
          <button
            class="image-manager-panel-close"
            title="关闭 (Esc)"
            @click="isImageManagerOpen = false"
          >
            ✕
          </button>
        </div>
        <ImageManagerView :root-folder="rootFolder" />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 多标签面板：每个标签一个绝对定位层，非活动项用 visibility 隐藏。
 * 不用 display:none —— 那会让 ProseMirror 的坐标/滚动测量全部失效，
 * 切回来要重新测量，滚动位置也会丢。visibility 保留布局，切回即原样。 */
/* 图片管理浮层：遮罩 + 居中面板，点击遮罩或 Esc 关闭 */
.image-manager-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: var(--overlay-scrim, rgba(0, 0, 0, 0.35));
}

.image-manager-panel {
  display: flex;
  flex-direction: column;
  width: min(960px, calc(100vw - 48px));
  height: min(720px, calc(100vh - 48px));
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 14px;
  background-color: var(--bg-color);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.28);
}

.image-manager-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-color);
}

.image-manager-panel-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-color);
}

.image-manager-panel-close {
  border: none;
  border-radius: 8px;
  padding: 4px 10px;
  background: transparent;
  color: var(--muted-color);
  font-size: 13px;
  cursor: pointer;
}

.image-manager-panel-close:hover {
  background-color: var(--hover-bg, rgba(127, 127, 127, 0.12));
  color: var(--text-color);
}

.image-manager-panel :deep(.img-mgr) {
  flex: 1;
  overflow-y: auto;
  height: auto;
  max-width: none;
  margin: 0;
}

.tab-pane {
  position: absolute;
  inset: 0;
}

.tab-pane:not(.is-active) {
  visibility: hidden;
  pointer-events: none;
}

/* 阅读模式宽度切换器：浮动在编辑区右上角 */
.reading-width-switcher {
  position: absolute;
  top: 14px;
  right: 18px;
  z-index: 20;
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background-color: var(--sidebar-bg);
  opacity: 0.65;
  transition: opacity 0.15s ease;
}

.reading-width-switcher:hover {
  opacity: 1;
}

.reading-width-switcher button {
  padding: 3px 10px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--muted-color);
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
  transition:
    background-color 0.15s,
    color 0.15s;
}

.reading-width-switcher button:hover {
  color: var(--text-color);
}

.reading-width-switcher button.is-active {
  background-color: rgba(99, 102, 241, 0.12);
  color: var(--primary-color);
  font-weight: 600;
}

.panel-header-icon {
  display: inline-flex;
  width: 24px;
  height: 24px;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-color);
  opacity: 0.55;
  cursor: pointer;
  transition: background-color 0.15s, opacity 0.15s;
}

.panel-header-icon:hover:not(:disabled) {
  background-color: var(--hover-bg);
  opacity: 1;
}

.panel-header-icon:disabled {
  opacity: 0.25;
  cursor: default;
}
</style>
