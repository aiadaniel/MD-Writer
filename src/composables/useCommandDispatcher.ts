import type { Ref } from 'vue';
import type { CommandSource } from '../commands/registry';
import { getCommand, isAiCommand } from '../commands/registry';
import { openUrl } from '../services/tauri/opener';
import { revealStartupOpenLog } from '../services/tauri/window';
import { readText } from '../services/tauri/clipboard';

type ViewMode = 'editor' | 'image';

export interface EditorCommandApi {
  executeCommand?: (commandId: string) => boolean;
  hasFocus?: () => boolean;
  openSearch?: (showReplace?: boolean) => void;
}

export interface SourceEditorCommandApi {
  openSearch?: (showReplace?: boolean) => void;
  undo?: () => void;
  redo?: () => void;
}

export interface CommandDispatcherOptions {
  editorRef: Ref<EditorCommandApi | null>;
  /** 源码编辑器实例（源码模式下查找/替换走这里） */
  sourceEditorRef?: Ref<SourceEditorCommandApi | null>;
  activeViewMode: Ref<ViewMode>;
  isSourceMode: Ref<boolean>;
  handleNew: () => void | Promise<void>;
  handleOpen: () => void | Promise<void>;
  handleOpenFolder: () => void | Promise<void>;
  handleSave: () => void | Promise<void> | Promise<boolean> | boolean;
  handleSaveAs: () => void | Promise<void> | Promise<boolean> | boolean;
  /** 打开当前文档的历史版本面板。 */
  handleDocumentHistory: () => void | Promise<void>;
  handleOpenNewWindow: (path?: string) => void | Promise<void>;
  exportHtml: () => void | Promise<void>;
  exportPdf: () => void | Promise<void>;
  exportWord: () => void | Promise<void>;
  exportLongImage: () => void | Promise<void>;
  copyToWechat: () => void | Promise<void>;
  toggleSidebar: () => void;
  toggleOutline: () => void;
  toggleSourceMode: () => void;
  toggleToolbar: () => void;
  openSettings: () => void;
  openCommandPalette: () => void;
  openShortcuts: () => void;
  /** 打开「跳转到行」输入框（编辑 / 阅读 / 源码三种模式共用同一入口）。 */
  openGotoLine: () => void;
  /** 打开「插入 / 编辑链接」输入框；源码模式下由实现方直接忽略。 */
  openLinkDialog: () => void;
  /** 打开当前文档目录选择器，插入标题引用。 */
  openHeadingRefPicker: () => void;
  /** 把一段纯文本按 Markdown 结构插入当前视图（编辑 / 阅读 / 源码）。
   *  菜单与命令面板无法同步读取剪贴板，由这里异步读取后调用。 */
  insertPlainText: (text: string) => boolean | Promise<boolean>;
  /** 复制当前选区（Markdown 口径，与编辑器内 ⌘C 一致）；无选区返回 false。 */
  copySelection: () => boolean | Promise<boolean>;
  /** 剪切当前选区：写入剪贴板后删除；无选区返回 false。 */
  cutSelection: () => boolean | Promise<boolean>;
  toggleFocusMode: () => void | Promise<void>;
  showAbout: () => void | Promise<void>;
  toggleFullscreen: () => void | Promise<void>;
  handleQuit: () => void | Promise<void>;
  handleCloseFolder: () => void | Promise<void>;
  /** 关闭当前标签；返回 false 表示用户取消。 */
  handleCloseTab: () => boolean | Promise<boolean>;
  /** 关闭其他标签。 */
  handleCloseOtherTabs: () => void | Promise<void>;
  /** 保存全部脏标签。 */
  handleSaveAll: () => void | Promise<void>;
  /** 切换到下一个 / 上一个标签（循环）。 */
  activateNextTab: () => void;
  activatePreviousTab: () => void;
  /** 按 1-based 序号激活标签；序号越界时忽略。 */
  activateTabByIndex: (index: number) => void;
  openRecentByIndex: (index: number) => void | Promise<void>;
  openRecentFileByIndex: (index: number) => void | Promise<void>;
  clearRecentFolders: () => void | Promise<void>;
  runAiCommand: (commandId: string) => void | Promise<void>;
  /** AI 功能是否可用（总开关 + Provider/模型就绪）。返回 false 时 AI 命令不执行，
   *  与悬浮菜单的禁用判定保持一致，避免快捷键绕过禁用态。 */
  isAiAvailable?: () => boolean;
  /** 打开跨文件全文搜索面板（侧栏搜索页签）。 */
  openWorkspaceSearch: () => void;
  /** 打开图片管理视图（图床上传记录列表）。 */
  openImageManager: () => void;
  /** 切换右栏的大纲 / 反向链接面板。 */
  toggleBacklinks: () => void;
  /** 打开工作区关系图视图。 */
  openGraph: () => void;
}

export function useCommandDispatcher(options: CommandDispatcherOptions) {
  const { editorRef, activeViewMode, isSourceMode } = options;

  function canRunEditorShortcut() {
    if (activeViewMode.value !== 'editor' || isSourceMode.value) {
      return false;
    }
    return editorRef.value?.hasFocus?.() ?? false;
  }

  async function executeCommand(
    commandId: string,
    source: CommandSource = 'menu',
  ): Promise<boolean> {
    // 动态历史菜单项：file.openRecent.<index>（文件夹）与 file.openRecentFile.<index>（文件）
    if (commandId.startsWith('file.openRecentFile.')) {
      const index = Number.parseInt(commandId.slice('file.openRecentFile.'.length), 10);
      if (Number.isInteger(index) && index >= 0) {
        await options.openRecentFileByIndex(index);
        return true;
      }
      return false;
    }
    if (commandId.startsWith('file.openRecent.')) {
      const index = Number.parseInt(commandId.slice('file.openRecent.'.length), 10);
      if (Number.isInteger(index) && index >= 0) {
        await options.openRecentByIndex(index);
        return true;
      }
      return false;
    }

    const command = getCommand(commandId);
    if (!command) {
      return false;
    }

    // tab.jump1..9：命令 id 带序号，统一在这里解析（默认无快捷键，只走菜单/面板）
    if (commandId.startsWith('tab.jump')) {
      const index = Number.parseInt(commandId.slice('tab.jump'.length), 10);
      if (Number.isInteger(index) && index >= 1 && index <= 9) {
        options.activateTabByIndex(index);
        return true;
      }
      return false;
    }

    // ── AI 功能命令：由 App 级 AI 编排处理（展开 Dock / 发起会话）──
    // 必须先于 editor 作用域分支判断：ai.* 多数命令注册为 editor 作用域，
    // 但它们不是编辑器命令链上的动作，交给 executeEditorCommand 只会返回 false。
    if (isAiCommand(commandId)) {
      // AI 未启用 / 未配置 Provider+模型时直接拒绝，与悬浮菜单禁用态一致。
      if (options.isAiAvailable && !options.isAiAvailable()) {
        return false;
      }
      await options.runAiCommand(commandId);
      return true;
    }

    // ── 源码模式下的编辑器命令路由 ──
    // undo/redo 在源码模式下走 textarea 原生能力，其余 editor 命令不适用
    if (isSourceMode.value && activeViewMode.value === 'editor') {
      if (commandId === 'editor.undo') {
        options.sourceEditorRef?.value?.undo?.();
        return true;
      }
      if (commandId === 'editor.redo') {
        options.sourceEditorRef?.value?.redo?.();
        return true;
      }
    }

    if (command.scope === 'editor') {
      if (source === 'shortcut' && !canRunEditorShortcut()) {
        return false;
      }
      return editorRef.value?.executeCommand?.(commandId) ?? false;
    }

    switch (commandId) {
      case 'file.new':
        await options.handleNew();
        return true;
      case 'file.open':
        await options.handleOpen();
        return true;
      case 'file.openFolder':
        await options.handleOpenFolder();
        return true;
      case 'file.save':
        await options.handleSave();
        return true;
      case 'file.saveAs':
        await options.handleSaveAs();
        return true;
      case 'file.documentHistory':
        await options.handleDocumentHistory();
        return true;
      case 'file.newWindow':
        await options.handleOpenNewWindow();
        return true;
      case 'export.html':
        await options.exportHtml();
        return true;
      case 'export.pdf':
        await options.exportPdf();
        return true;
      case 'export.word':
        await options.exportWord();
        return true;
      case 'export.image':
        await options.exportLongImage();
        return true;
      case 'export.wechat':
        await options.copyToWechat();
        return true;
      case 'edit.find':
        if (activeViewMode.value === 'editor') {
          if (isSourceMode.value) {
            options.sourceEditorRef?.value?.openSearch?.(false);
            return true;
          }
          editorRef.value?.openSearch?.(false);
          return true;
        }
        return false;
      case 'edit.replace':
        if (activeViewMode.value === 'editor') {
          if (isSourceMode.value) {
            options.sourceEditorRef?.value?.openSearch?.(true);
            return true;
          }
          editorRef.value?.openSearch?.(true);
          return true;
        }
        return false;
      case 'edit.gotoLine':
        options.openGotoLine();
        return true;
      case 'editor.link':
        // 链接需要地址输入框，属于「选集 + 输入」两步操作，无法在命令链里同步完成。
        if (activeViewMode.value !== 'editor' || isSourceMode.value) {
          return false;
        }
        options.openLinkDialog();
        return true;
      case 'editor.headingRef':
        // 标题引用需要先弹出目录选择，和链接一样走 App 层两步交互。
        if (activeViewMode.value !== 'editor' || isSourceMode.value) {
          return false;
        }
        options.openHeadingRefPicker();
        return true;
      case 'workspace.search':
        options.openWorkspaceSearch();
        return true;
      case 'edit.copy':
        return await options.copySelection();
      case 'edit.cut':
        return await options.cutSelection();
      case 'edit.paste': {
        // 剪贴板插件只提供纯文本读取（无 text/html），因此「粘贴」与「纯文本粘贴」
        // 共用同一插入实现；区别只在入口 —— 前者是工具栏 / 菜单 / 面板，
        // 后者还有 ⌘⇧V 的原生 paste 事件路径（能同步读到 clipboardData）。
        const text = await readText();
        if (!text) {
          return false;
        }
        return await options.insertPlainText(text);
      }
      case 'edit.pastePlainText': {
        const text = await readText();
        if (!text) {
          return false;
        }
        return await options.insertPlainText(text);
      }
      case 'edit.commandPalette':
        options.openCommandPalette();
        return true;
      case 'view.imageManager':
        options.openImageManager();
        return true;
      case 'view.toggleBacklinks':
        options.toggleBacklinks();
        return true;
      case 'view.openGraph':
        options.openGraph();
        return true;
      case 'view.toggleSidebar':
        options.toggleSidebar();
        return true;
      case 'view.showOutline':
        options.toggleOutline();
        return true;
      case 'view.toggleSourceMode':
        options.toggleSourceMode();
        return true;
      case 'view.toggleToolbar':
        options.toggleToolbar();
        return true;
      case 'view.focusMode':
        await options.toggleFocusMode();
        return true;
      case 'view.fullscreen':
        await options.toggleFullscreen();
        return true;
      case 'settings.open':
        options.openSettings();
        return true;
      case 'help.shortcuts':
        options.openShortcuts();
        return true;
      case 'help.about':
        await options.showAbout();
        return true;
      case 'help.github':
        await openUrl('https://github.com/skillful2002/MD-Writer');
        return true;
      case 'help.gitee':
        await openUrl('https://gitee.com/liuzhengguo/MD-Writer');
        return true;
      case 'help.issues':
        await openUrl('https://github.com/skillful2002/MD-Writer/issues');
        return true;
      case 'help.diagnostics':
        await revealStartupOpenLog();
        return true;
      case 'file.closeFolder':
        await options.handleCloseFolder();
        return true;
      case 'file.closeTab':
        // 仅「没有可关的标签」（只剩一个空白未命名标签）时返回 false，让 ⌘W 回退为
        // 关闭窗口（由原生 CloseRequested 拦截）；用户取消关闭标签时返回 true，
        // 否则 ⌘W 会继续落到窗口关闭、又弹一次未保存确认框。
        return await options.handleCloseTab();
      case 'file.closeOtherTabs':
        await options.handleCloseOtherTabs();
        return true;
      case 'file.saveAll':
        await options.handleSaveAll();
        return true;
      case 'tab.next':
        options.activateNextTab();
        return true;
      case 'tab.previous':
        options.activatePreviousTab();
        return true;
      case 'file.clearRecent':
        await options.clearRecentFolders();
        return true;
      case 'app.quit':
        await options.handleQuit();
        return true;
      default:
        return false;
    }
  }

  return {
    executeCommand,
  };
}
