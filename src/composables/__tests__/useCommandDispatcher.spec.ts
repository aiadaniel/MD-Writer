import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { COMMANDS } from '../../commands/registry';
import { useCommandDispatcher } from '../useCommandDispatcher';

vi.mock('../../services/tauri/opener', () => ({
  openUrl: vi.fn(),
}));

vi.mock('../../services/tauri/window', () => ({
  revealStartupOpenLog: vi.fn(),
}));

// 菜单 / 命令面板路径没有原生 paste 事件，只能异步读剪贴板；
// 单测里固定给出一段纯文本，验证「读到的内容交给 insertPlainText」。
vi.mock('../../services/tauri/clipboard', () => ({
  readText: vi.fn(async () => '粘贴的文本'),
}));

function createDispatcher() {
  const activeViewMode = ref<'editor' | 'image'>('editor');
  const isSourceMode = ref(false);
  const isSidebarOpen = ref(false);
  const isOutlineOpen = ref(false);

  const editorExecute = vi.fn();
  const hasFocus = vi.fn(() => true);
  const openSearch = vi.fn();
  const handleNew = vi.fn();
  const handleOpen = vi.fn();
  const handleOpenFolder = vi.fn();
  const handleSave = vi.fn();
  const handleSaveAs = vi.fn();
  const handleOpenNewWindow = vi.fn();
  const exportHtml = vi.fn();
  const exportPdf = vi.fn();
  const exportWord = vi.fn();
  const exportLongImage = vi.fn();
  const copyToWechat = vi.fn();
  const toggleSidebar = vi.fn(() => {
    isSidebarOpen.value = !isSidebarOpen.value;
  });
  const toggleOutline = vi.fn(() => {
    isOutlineOpen.value = !isOutlineOpen.value;
  });
  const toggleSourceMode = vi.fn();
  const toggleToolbar = vi.fn();
  const openSettings = vi.fn();
  const openCommandPalette = vi.fn();
  const openShortcuts = vi.fn();
  const openGotoLine = vi.fn();
  const openLinkDialog = vi.fn();
  const openHeadingRefPicker = vi.fn();
  const openWorkspaceSearch = vi.fn();
  const openImageManager = vi.fn();
  const toggleBacklinks = vi.fn();
  const openGraph = vi.fn();
  const insertPlainText = vi.fn(async () => true);
  const copySelection = vi.fn(async () => true);
  const cutSelection = vi.fn(async () => true);
  const toggleFocusMode = vi.fn();
  const showAbout = vi.fn();
  const toggleFullscreen = vi.fn();
  const handleQuit = vi.fn();
  const handleCloseTab = vi.fn(async () => true);
  const handleCloseOtherTabs = vi.fn();
  const handleSaveAll = vi.fn();
  const activateNextTab = vi.fn();
  const activatePreviousTab = vi.fn();
  const activateTabByIndex = vi.fn();

  const dispatcher = useCommandDispatcher({
    editorRef: ref({
      executeCommand: editorExecute,
      hasFocus,
      openSearch,
    }),
    activeViewMode,
    isSourceMode,
    handleNew,
    handleOpen,
    handleOpenFolder,
    handleSave,
    handleSaveAs,
    handleDocumentHistory: vi.fn(),
    handleOpenNewWindow,
    exportHtml,
    exportPdf,
    exportWord,
    exportLongImage,
    copyToWechat,
    toggleSidebar,
    toggleOutline,
    toggleSourceMode,
    toggleToolbar,
    openSettings,
    openCommandPalette,
    openShortcuts,
    openGotoLine,
    openLinkDialog,
    openHeadingRefPicker,
    openWorkspaceSearch,
    openImageManager,
    toggleBacklinks,
    openGraph,
    insertPlainText,
    copySelection,
    cutSelection,
    toggleFocusMode,
    showAbout,
    toggleFullscreen,
    handleQuit,
    handleCloseFolder: vi.fn(),
    handleCloseTab,
    handleCloseOtherTabs,
    handleSaveAll,
    activateNextTab,
    activatePreviousTab,
    activateTabByIndex,
    openRecentByIndex: vi.fn(),
    openRecentFileByIndex: vi.fn(),
    clearRecentFolders: vi.fn(),
    runAiCommand: vi.fn(),
  });

  return {
    dispatcher,
    spies: {
      editorExecute,
      hasFocus,
      openSearch,
      handleNew,
      handleOpen,
      handleOpenFolder,
      handleSave,
      handleSaveAs,
      handleOpenNewWindow,
      exportHtml,
      exportPdf,
      exportWord,
      exportLongImage,
      copyToWechat,
      toggleSidebar,
      toggleOutline,
      toggleSourceMode,
      openSettings,
      openCommandPalette,
      openShortcuts,
      openGotoLine,
      openLinkDialog,
      openHeadingRefPicker,
      openWorkspaceSearch,
      insertPlainText,
      copySelection,
      cutSelection,
      toggleFocusMode,
      showAbout,
      toggleFullscreen,
      handleQuit,
      handleCloseTab,
      handleCloseOtherTabs,
      handleSaveAll,
      activateNextTab,
      activatePreviousTab,
      activateTabByIndex,
    },
    state: {
      activeViewMode,
      isSourceMode,
      isSidebarOpen,
      isOutlineOpen,
    },
  };
}

describe('useCommandDispatcher', () => {
  it('runs app commands through shared handlers', async () => {
    const { dispatcher, spies } = createDispatcher();

    await expect(dispatcher.executeCommand('file.new', 'menu')).resolves.toBe(true);
    expect(spies.handleNew).toHaveBeenCalled();
  });

  it('blocks editor shortcuts when editor is not focused', async () => {
    const { dispatcher, spies } = createDispatcher();
    spies.hasFocus.mockReturnValue(false);

    await expect(dispatcher.executeCommand('editor.bold', 'shortcut')).resolves.toBe(false);
    expect(spies.editorExecute).not.toHaveBeenCalled();
  });

  it('executes editor commands when focus gate passes', async () => {
    const { dispatcher, spies } = createDispatcher();
    spies.editorExecute.mockReturnValue(true);

    await expect(dispatcher.executeCommand('editor.bold', 'shortcut')).resolves.toBe(true);
    expect(spies.editorExecute).toHaveBeenCalledWith('editor.bold');
  });

  it('toggles sidebar and outline panels through shared app command path', async () => {
    const { dispatcher, state } = createDispatcher();

    await expect(dispatcher.executeCommand('view.toggleSidebar', 'palette')).resolves.toBe(true);
    expect(state.isSidebarOpen.value).toBe(true);

    await expect(dispatcher.executeCommand('view.showOutline', 'palette')).resolves.toBe(true);
    expect(state.isOutlineOpen.value).toBe(true);
  });

  it('routes clipboard commands to the shared selection handlers', async () => {
    const { dispatcher, spies } = createDispatcher();

    await expect(dispatcher.executeCommand('edit.copy', 'ui')).resolves.toBe(true);
    expect(spies.copySelection).toHaveBeenCalled();

    await expect(dispatcher.executeCommand('edit.cut', 'ui')).resolves.toBe(true);
    expect(spies.cutSelection).toHaveBeenCalled();

    // 剪贴板插件只有纯文本读取，粘贴走 insertPlainText 的 Markdown 解析插入。
    await expect(dispatcher.executeCommand('edit.paste', 'ui')).resolves.toBe(true);
    expect(spies.insertPlainText).toHaveBeenCalledWith('粘贴的文本');
  });

  it('opens the link dialog in editor mode and refuses it in source mode', async () => {
    const { dispatcher, spies, state } = createDispatcher();
    state.activeViewMode.value = 'editor';
    state.isSourceMode.value = false;

    await expect(dispatcher.executeCommand('editor.link', 'menu')).resolves.toBe(true);
    expect(spies.openLinkDialog).toHaveBeenCalledTimes(1);

    // 源码模式（textarea）没有 link mark 可选，命令直接拒绝，不再弹框
    state.isSourceMode.value = true;
    await expect(dispatcher.executeCommand('editor.link', 'menu')).resolves.toBe(false);
    expect(spies.openLinkDialog).toHaveBeenCalledTimes(1);
  });

  it('opens the heading reference picker in editor mode and refuses it in source mode', async () => {
    const { dispatcher, spies, state } = createDispatcher();
    state.activeViewMode.value = 'editor';
    state.isSourceMode.value = false;

    await expect(dispatcher.executeCommand('editor.headingRef', 'menu')).resolves.toBe(true);
    expect(spies.openHeadingRefPicker).toHaveBeenCalledTimes(1);

    state.isSourceMode.value = true;
    await expect(dispatcher.executeCommand('editor.headingRef', 'menu')).resolves.toBe(false);
    expect(spies.openHeadingRefPicker).toHaveBeenCalledTimes(1);
  });

  it('handles every registered app command', async () => {
    const { dispatcher, spies, state } = createDispatcher();
    state.activeViewMode.value = 'editor';
    state.isSourceMode.value = false;

    const appCommands = COMMANDS.filter((command) => command.scope === 'app');

    for (const command of appCommands) {
      await expect(dispatcher.executeCommand(command.id, 'palette')).resolves.toBe(true);
    }

    expect(spies.handleNew).toHaveBeenCalled();
    expect(spies.handleOpen).toHaveBeenCalled();
    expect(spies.handleOpenFolder).toHaveBeenCalled();
    expect(spies.handleSave).toHaveBeenCalled();
    expect(spies.handleSaveAs).toHaveBeenCalled();
    expect(spies.handleOpenNewWindow).toHaveBeenCalled();
    expect(spies.exportHtml).toHaveBeenCalled();
    expect(spies.exportPdf).toHaveBeenCalled();
    expect(spies.copyToWechat).toHaveBeenCalled();
    expect(spies.openSearch).toHaveBeenCalledWith(false);
    expect(spies.openSearch).toHaveBeenCalledWith(true);
    expect(spies.openCommandPalette).toHaveBeenCalled();
    expect(spies.toggleSidebar).toHaveBeenCalled();
    expect(spies.toggleSourceMode).toHaveBeenCalled();
    expect(spies.toggleFocusMode).toHaveBeenCalled();
    expect(spies.toggleFullscreen).toHaveBeenCalled();
    expect(spies.openSettings).toHaveBeenCalled();
    expect(spies.openShortcuts).toHaveBeenCalled();
    expect(spies.showAbout).toHaveBeenCalled();
    expect(spies.handleQuit).toHaveBeenCalled();
  });

  it('rejects AI commands when AI is unavailable', async () => {
    const runAiCommand = vi.fn();
    const dispatcher = useCommandDispatcher({
      editorRef: ref({ executeCommand: vi.fn(), hasFocus: () => true }),
      activeViewMode: ref<'editor' | 'image'>('editor'),
      isSourceMode: ref(false),
      handleNew: vi.fn(),
      handleOpen: vi.fn(),
      handleOpenFolder: vi.fn(),
      handleSave: vi.fn(),
      handleSaveAs: vi.fn(),
      handleDocumentHistory: vi.fn(),
      handleOpenNewWindow: vi.fn(),
      exportHtml: vi.fn(),
      exportPdf: vi.fn(),
      exportWord: vi.fn(),
      exportLongImage: vi.fn(),
      copyToWechat: vi.fn(),
      toggleSidebar: vi.fn(),
      toggleOutline: vi.fn(),
      toggleSourceMode: vi.fn(),
      toggleToolbar: vi.fn(),
      openSettings: vi.fn(),
      openCommandPalette: vi.fn(),
      openShortcuts: vi.fn(),
      openGotoLine: vi.fn(),
      openLinkDialog: vi.fn(),
      openHeadingRefPicker: vi.fn(),
      openWorkspaceSearch: vi.fn(),
      openImageManager: vi.fn(),
      toggleBacklinks: vi.fn(),
      openGraph: vi.fn(),
      insertPlainText: vi.fn(async () => true),
      copySelection: vi.fn(async () => true),
      cutSelection: vi.fn(async () => true),
      toggleFocusMode: vi.fn(),
      showAbout: vi.fn(),
      toggleFullscreen: vi.fn(),
      handleQuit: vi.fn(),
      handleCloseFolder: vi.fn(),
      handleCloseTab: vi.fn(async () => true),
      handleCloseOtherTabs: vi.fn(),
      handleSaveAll: vi.fn(),
      activateNextTab: vi.fn(),
      activatePreviousTab: vi.fn(),
      activateTabByIndex: vi.fn(),
      openRecentByIndex: vi.fn(),
      openRecentFileByIndex: vi.fn(),
      clearRecentFolders: vi.fn(),
      runAiCommand,
      isAiAvailable: () => false,
    });

    // 禁用态下即使通过快捷键/菜单触发也不得发起 AI 会话。
    await expect(dispatcher.executeCommand('ai.understand', 'shortcut')).resolves.toBe(false);
    expect(runAiCommand).not.toHaveBeenCalled();
  });

  it('runs AI commands when AI is available', async () => {
    const runAiCommand = vi.fn();
    const dispatcher = useCommandDispatcher({
      editorRef: ref({ executeCommand: vi.fn(), hasFocus: () => true }),
      activeViewMode: ref<'editor' | 'image'>('editor'),
      isSourceMode: ref(false),
      handleNew: vi.fn(),
      handleOpen: vi.fn(),
      handleOpenFolder: vi.fn(),
      handleSave: vi.fn(),
      handleSaveAs: vi.fn(),
      handleDocumentHistory: vi.fn(),
      handleOpenNewWindow: vi.fn(),
      exportHtml: vi.fn(),
      exportPdf: vi.fn(),
      exportWord: vi.fn(),
      exportLongImage: vi.fn(),
      copyToWechat: vi.fn(),
      toggleSidebar: vi.fn(),
      toggleOutline: vi.fn(),
      toggleSourceMode: vi.fn(),
      toggleToolbar: vi.fn(),
      openSettings: vi.fn(),
      openCommandPalette: vi.fn(),
      openShortcuts: vi.fn(),
      openGotoLine: vi.fn(),
      openLinkDialog: vi.fn(),
      openHeadingRefPicker: vi.fn(),
      openWorkspaceSearch: vi.fn(),
      openImageManager: vi.fn(),
      toggleBacklinks: vi.fn(),
      openGraph: vi.fn(),
      insertPlainText: vi.fn(async () => true),
      copySelection: vi.fn(async () => true),
      cutSelection: vi.fn(async () => true),
      toggleFocusMode: vi.fn(),
      showAbout: vi.fn(),
      toggleFullscreen: vi.fn(),
      handleQuit: vi.fn(),
      handleCloseFolder: vi.fn(),
      handleCloseTab: vi.fn(async () => true),
      handleCloseOtherTabs: vi.fn(),
      handleSaveAll: vi.fn(),
      activateNextTab: vi.fn(),
      activatePreviousTab: vi.fn(),
      activateTabByIndex: vi.fn(),
      openRecentByIndex: vi.fn(),
      openRecentFileByIndex: vi.fn(),
      clearRecentFolders: vi.fn(),
      runAiCommand,
      isAiAvailable: () => true,
    });

    await expect(dispatcher.executeCommand('ai.understand', 'menu')).resolves.toBe(true);
    expect(runAiCommand).toHaveBeenCalledWith('ai.understand');
  });
});
