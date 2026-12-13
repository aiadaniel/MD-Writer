import type { Ref } from 'vue';
import { onMounted, onUnmounted } from 'vue';
import { eventToKeyString, type CommandDefinition } from '../commands/registry';
import { isRangeInCodeBlock } from '../components/Editor/tiptap/selection-context';

export interface AppDomEditorApi {
  getEditorView?: () => {
    hasFocus: () => boolean;
    dom?: HTMLElement;
    /** ProseMirror EditorState；用于判断选区是否位于代码块内。 */
    state?: {
      selection: { from: number; to: number; empty: boolean };
      doc: {
        resolve: (pos: number) => {
          parent: { type: { name: string; spec?: { code?: boolean } } };
        };
      };
    };
  } | null;
  getSelectionMarkdown?: () => string;
}

export interface AppDomEventsOptions {
  editorRef: Ref<AppDomEditorApi | null>;
  activeViewMode: Ref<'editor' | 'image'>;
  isSourceMode: Ref<boolean>;
  isFullscreenPreview: Ref<boolean>;
  isFocusMode: () => boolean;
  customShortcuts: () => Record<string, string>;
  findCommandByShortcut: (
    event: KeyboardEvent,
    customShortcuts: Record<string, string>,
  ) => CommandDefinition | undefined;
  executeCommand: (commandId: string, source: 'shortcut') => Promise<boolean>;
  clearFullscreenPreview: () => void;
  toggleFocusMode: () => void | Promise<void>;
  showImagePasteWarning: (message: string) => void;
  /** 把一段纯文本按 Markdown 结构插入当前视图（编辑 / 阅读 / 源码）。 */
  insertPlainText: (text: string) => boolean | Promise<boolean>;
}

/** 剪贴板类命令：它们在「可编辑区域内」必须让位给原生行为。 */
const NATIVE_CLIPBOARD_COMMANDS = new Set(['edit.copy', 'edit.cut', 'edit.paste']);

/** 事件目标是否落在可编辑区域（编辑器正文、输入框、任意 contenteditable）。 */
function isEditableTarget(target: HTMLElement | null): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('.tiptap-editor, input, textarea, [contenteditable="true"]'));
}

export function useAppDomEvents(options: AppDomEventsOptions) {
  /** 当前 DOM 选区是否位于编辑器内部（用于排除在 AI 面板等区域拖选后复制）。 */
  function isSelectionInsideEditor(view: { dom?: HTMLElement }): boolean {
    const dom = view.dom;
    if (!dom) {
      return false;
    }
    const selection = document.getSelection();
    if (!selection || selection.rangeCount === 0) {
      return false;
    }
    const { anchorNode, focusNode } = selection;
    if (!anchorNode || !focusNode) {
      return false;
    }
    return dom.contains(anchorNode) && dom.contains(focusNode);
  }

  /** 选区（或光标所在处）是否位于代码块内（判定逻辑与 AI 解析/@ 引用共享，
   *  保证「复制」与「发给 AI」对代码块选区的口径一致）。 */
  function isSelectionInCodeBlock(view: {
    state?: {
      selection: { from: number; to: number; empty: boolean };
      doc: {
        resolve: (pos: number) => {
          parent: { type: { name: string; spec?: { code?: boolean } } };
        };
      };
    };
  }): boolean {
    const state = view.state;
    if (!state) return false;
    return isRangeInCodeBlock(state.doc, state.selection.from, state.selection.to);
  }

  function onCopy(event: ClipboardEvent) {
    if (
      !options.editorRef.value ||
      options.isSourceMode.value ||
      options.activeViewMode.value !== 'editor'
    ) {
      return;
    }

    const view = options.editorRef.value.getEditorView?.();
    if (!view || !view.hasFocus()) return;
    // hasFocus 可能滞后；且 getSelectionMarkdown 会在失焦时回退到记忆选区，
    // 因此必须确认实际 DOM 选区在编辑器内，才接管复制。
    // 否则在 AI 对话面板里拖选文字复制会被错误替换成旧的编辑器选区内容。
    if (!isSelectionInsideEditor(view)) return;

    // 代码块内复制应得到「原始代码」：不套 ``` 围栏、不转义引号/反斜杠等字符。
    // 这里放行给 ProseMirror 的默认复制处理（它取节点文本，天然无转义）。
    if (isSelectionInCodeBlock(view)) return;

    const markdown = options.editorRef.value.getSelectionMarkdown?.() || '';
    if (!markdown) return;
    event.clipboardData?.setData('text/plain', markdown);
    event.preventDefault();
  }

  const handleImagePasteWarning = (event: Event) => {
    const detail = (event as CustomEvent).detail as string | undefined;
    if (detail) {
      options.showImagePasteWarning(detail);
    }
  };

  // ── 纯文本粘贴（Ctrl/Cmd+Shift+V）────────────────────────────
  // keydown 阶段不能 preventDefault，否则原生 paste 事件不会触发、
  // 也就拿不到 clipboardData。这里只「上膛」，真正的插入交给捕获阶段的 paste。
  let plainPasteArmed = false;
  let plainPasteTimer = 0;

  function disarmPlainPaste() {
    plainPasteArmed = false;
    if (plainPasteTimer) {
      window.clearTimeout(plainPasteTimer);
      plainPasteTimer = 0;
    }
  }

  function onPaste(event: ClipboardEvent) {
    if (!plainPasteArmed) return;
    disarmPlainPaste();

    if (options.activeViewMode.value !== 'editor') return;
    // 源码视图的 textarea 原生粘贴本就是纯文本，放行即可。
    if (options.isSourceMode.value) return;

    const target = event.target as HTMLElement | null;
    if (!target?.closest('.tiptap-editor')) return;

    const text = event.clipboardData?.getData('text/plain') ?? '';
    event.preventDefault();
    if (!text) return;
    void options.insertPlainText(text);
  }

  async function handleKeyDown(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-shortcut-capture="true"]')) {
      return;
    }

    const command = options.findCommandByShortcut(event, options.customShortcuts());
    if (command?.id === 'edit.pastePlainText') {
      // 只有默认 Cmd/Ctrl+Shift+V 会产生原生 paste 事件，才能从 clipboardData
      // 同步取到 text/plain。用户若把这个命令改成别的快捷键，就没有对应的
      // paste 事件，必须继续走下面的 dispatcher 路径异步读剪贴板，否则命令失效。
      if (eventToKeyString(event) === 'Mod-Shift-v') {
        // 交给原生 paste：编辑/阅读视图稍后由 onPaste 读取 text/plain，
        // 源码视图直接沿用浏览器默认粘贴。菜单/命令面板路径走 dispatcher。
        disarmPlainPaste();
        if (options.activeViewMode.value === 'editor' && !options.isSourceMode.value) {
          plainPasteArmed = true;
          plainPasteTimer = window.setTimeout(disarmPlainPaste, 800);
        }
        return;
      }
    }

    if (command) {
      if (
        target?.closest('.tiptap-editor') &&
        (command.id === 'editor.undo' || command.id === 'editor.redo')
      ) {
        return;
      }

      // 剪贴板命令只服务「焦点不在可编辑区域」的入口（工具栏 / 菜单 / 面板）。
      // 在编辑器或输入框里必须放行原生 ⌘C / ⌘X / ⌘V —— 富文本、图片粘贴与
      // 输入框自身的剪切板行为都比异步读纯文本完整。
      if (NATIVE_CLIPBOARD_COMMANDS.has(command.id) && isEditableTarget(target)) {
        return;
      }

      const handled = await options.executeCommand(command.id, 'shortcut');
      if (handled) {
        event.preventDefault();
        return;
      }
    }

    if (event.key === 'Escape') {
      if (options.isFullscreenPreview.value) {
        options.clearFullscreenPreview();
      } else if (options.isFocusMode()) {
        await options.toggleFocusMode();
      }
    }
  }

  onMounted(() => {
    document.addEventListener('copy', onCopy);
    document.addEventListener('paste', onPaste, true);
    window.addEventListener('image-paste-warning', handleImagePasteWarning as EventListener);
    window.addEventListener('keydown', handleKeyDown);
  });

  onUnmounted(() => {
    document.removeEventListener('copy', onCopy);
    document.removeEventListener('paste', onPaste, true);
    disarmPlainPaste();
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('image-paste-warning', handleImagePasteWarning as EventListener);
  });

  return {
    handleKeyDown,
    onCopy,
    onPaste,
  };
}
