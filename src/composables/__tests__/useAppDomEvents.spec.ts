// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { ref } from 'vue';
import { Editor, getSchema } from '@tiptap/core';
import { useAppDomEvents, type AppDomEditorApi } from '../useAppDomEvents';
import { createEditorExtensions } from '../../components/Editor/tiptap/editor-extensions';
import { parseMarkdown } from '../../components/Editor/tiptap/markdown/parser';

/**
 * onCopy 回归：编辑器选区复制默认走 Markdown 序列化（保留标题/列表等语法）。
 * 但代码块内复制必须是「原始代码」——不套 ``` 围栏、不转义引号/反斜杠，
 * 交由 ProseMirror 默认复制处理（其取节点文本，天然无转义）。
 */
describe('useAppDomEvents.onCopy', () => {
  it('lets native copy handle selections inside a code block (no fence, no escaping)', () => {
    const extensions = createEditorExtensions({
      slashMenuRef: ref(null),
      slashMenuItems: ref([]),
      slashMenuCommand: ref(() => {}),
    });
    const doc = parseMarkdown(getSchema(extensions), '```json\n{\n  "msg": "hi"\n}\n```\n');
    const editor = new Editor({ extensions, content: doc.toJSON() as never });
    const view = editor.view;
    vi.spyOn(view, 'hasFocus').mockReturnValue(true);

    // 找到 codeBlock 节点内的位置并把光标放进去。
    let codePos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'codeBlock') {
        codePos = pos + 1;
        return false;
      }
      return true;
    });
    expect(codePos).toBeGreaterThan(0);
    editor.commands.setTextSelection(codePos);

    const editorRef = ref<AppDomEditorApi | null>({
      getEditorView: () => view,
      getSelectionMarkdown: () => '```json\n{\\n  \\"msg\\": \\"hi\\"\\n}\\n```\n',
    });

    const { onCopy } = useAppDomEvents({
      editorRef,
      activeViewMode: ref('editor'),
      isSourceMode: ref(false),
      isFullscreenPreview: ref(false),
      isFocusMode: () => false,
      customShortcuts: () => ({}),
      findCommandByShortcut: () => undefined,
      executeCommand: async () => false,
      clearFullscreenPreview: () => {},
      toggleFocusMode: () => {},
      showImagePasteWarning: () => {},
      insertPlainText: async () => true,
    });

    // 构造一个落在编辑器 DOM 内的选区，让 isSelectionInsideEditor 通过。
    const textNode = view.dom.querySelector('code')?.firstChild ?? view.dom.firstChild;
    const range = document.createRange();
    range.selectNodeContents(textNode as Node);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    const preventDefault = vi.fn();
    const setData = vi.fn();
    const event = { clipboardData: { setData }, preventDefault } as unknown as ClipboardEvent;

    onCopy(event);

    // 代码块内复制应放行：既不 preventDefault，也不写入自定义 Markdown。
    expect(preventDefault).not.toHaveBeenCalled();
    expect(setData).not.toHaveBeenCalled();
    editor.destroy();
  });

  it('still serializes normal text selections to markdown', () => {
    const extensions = createEditorExtensions({
      slashMenuRef: ref(null),
      slashMenuItems: ref([]),
      slashMenuCommand: ref(() => {}),
    });
    const doc = parseMarkdown(getSchema(extensions), '# 标题\n\n普通 **加粗** 文本\n');
    const editor = new Editor({ extensions, content: doc.toJSON() as never });
    const view = editor.view;
    vi.spyOn(view, 'hasFocus').mockReturnValue(true);
    editor.commands.setTextSelection({ from: 1, to: doc.content.size });

    const editorRef = ref<AppDomEditorApi | null>({
      getEditorView: () => view,
      getSelectionMarkdown: () => '# 标题\n\n普通 **加粗** 文本\n',
    });

    const { onCopy } = useAppDomEvents({
      editorRef,
      activeViewMode: ref('editor'),
      isSourceMode: ref(false),
      isFullscreenPreview: ref(false),
      isFocusMode: () => false,
      customShortcuts: () => ({}),
      findCommandByShortcut: () => undefined,
      executeCommand: async () => false,
      clearFullscreenPreview: () => {},
      toggleFocusMode: () => {},
      showImagePasteWarning: () => {},
      insertPlainText: async () => true,
    });

    const textNode = view.dom.querySelector('h1')?.firstChild ?? view.dom.firstChild;
    const range = document.createRange();
    range.selectNodeContents(textNode as Node);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    const preventDefault = vi.fn();
    const setData = vi.fn();
    onCopy({ clipboardData: { setData }, preventDefault } as unknown as ClipboardEvent);

    expect(preventDefault).toHaveBeenCalled();
    expect(setData).toHaveBeenCalledWith('text/plain', '# 标题\n\n普通 **加粗** 文本\n');
    editor.destroy();
  });
});

/**
 * 纯文本粘贴（Ctrl/Cmd+Shift+V）回归：
 * keydown 阶段不能 preventDefault（否则原生 paste 不会触发、拿不到 clipboardData），
 * 只能「上膛」；由捕获阶段的 paste 处理器读 text/plain 后交给 insertPlainText。
 */
describe('useAppDomEvents plain-text paste', () => {
  function setup(
    options: {
      isSourceMode?: boolean;
      executeCommand?: (commandId: string, source: 'shortcut') => Promise<boolean>;
      commandId?: string;
    } = {},
  ) {
    const insertPlainText = vi.fn(async () => true);
    const isSourceMode = ref(options.isSourceMode ?? false);
    const command = { id: options.commandId ?? 'edit.pastePlainText' } as never;
    const executeCommand = options.executeCommand ?? vi.fn(async () => false);

    const api = useAppDomEvents({
      editorRef: ref(null),
      activeViewMode: ref<'editor' | 'image'>('editor'),
      isSourceMode,
      isFullscreenPreview: ref(false),
      isFocusMode: () => false,
      customShortcuts: () => ({}),
      findCommandByShortcut: () => command,
      executeCommand,
      clearFullscreenPreview: () => {},
      toggleFocusMode: () => {},
      showImagePasteWarning: () => {},
      insertPlainText,
    });
    return { api, insertPlainText, executeCommand, isSourceMode };
  }

  // 编辑器 DOM 带有 .tiptap-editor，paste 处理器据此判断事件来自编辑器内部。
  function createEditorContainer() {
    const container = document.createElement('div');
    container.className = 'tiptap-editor';
    document.body.appendChild(container);
    return container;
  }

  function fakePasteEvent(text: string, target: EventTarget) {
    const preventDefault = vi.fn();
    const event = {
      clipboardData: { getData: vi.fn((type: string) => (type === 'text/plain' ? text : '')) },
      preventDefault,
      target,
    } as unknown as ClipboardEvent;
    return { event, preventDefault };
  }

  it('inserts plain text read from clipboard after the shortcut arms paste', async () => {
    const { api, insertPlainText } = setup();
    const container = createEditorContainer();
    const keydown = {
      key: 'v',
      metaKey: true,
      shiftKey: true,
      ctrlKey: false,
      altKey: false,
      target: container,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent;

    await api.handleKeyDown(keydown);
    // 交给原生 paste：不得在 keydown 阶段拦掉默认行为。
    expect(keydown.preventDefault).not.toHaveBeenCalled();

    const { event, preventDefault } = fakePasteEvent('# 标题\n\n- 列表项', container);
    api.onPaste(event);

    expect(preventDefault).toHaveBeenCalled();
    expect(insertPlainText).toHaveBeenCalledWith('# 标题\n\n- 列表项');
  });

  it('ignores ordinary paste that was not armed by the shortcut', () => {
    const { api, insertPlainText } = setup();
    const { event, preventDefault } = fakePasteEvent('普通粘贴', createEditorContainer());

    api.onPaste(event);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(insertPlainText).not.toHaveBeenCalled();
  });

  it('lets the source textarea handle plain-text paste natively', async () => {
    const { api, insertPlainText } = setup({ isSourceMode: true });
    const container = createEditorContainer();
    const keydown = {
      key: 'v',
      metaKey: true,
      shiftKey: true,
      ctrlKey: false,
      altKey: false,
      target: container,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent;

    await api.handleKeyDown(keydown);
    api.onPaste(fakePasteEvent('code', container).event);

    expect(insertPlainText).not.toHaveBeenCalled();
  });

  it('falls back to the command dispatcher for a customized shortcut', async () => {
    const executeCommand = vi.fn(async () => true);
    const { api, insertPlainText } = setup({ executeCommand });
    const container = createEditorContainer();
    const keydown = {
      key: 'v',
      metaKey: true,
      shiftKey: false,
      ctrlKey: false,
      altKey: true,
      target: container,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent;

    await api.handleKeyDown(keydown);

    expect(keydown.preventDefault).toHaveBeenCalled();
    expect(executeCommand).toHaveBeenCalledWith('edit.pastePlainText', 'shortcut');
    api.onPaste(fakePasteEvent('text', container).event);
    expect(insertPlainText).not.toHaveBeenCalled();
  });
});

/**
 * 剪贴板快捷键（⌘C / ⌘X / ⌘V）回归：
 * 可编辑区域内必须让位给原生行为（富文本、图片粘贴、输入框自身的剪贴板语义），
 * 只有焦点不在编辑器 / 输入框时（例如刚点过工具栏按钮）才由命令接管。
 */
describe('useAppDomEvents clipboard shortcuts', () => {
  function dispatch(commandId: string, key: string, target: HTMLElement) {
    const executeCommand = vi.fn(async () => true);
    const api = useAppDomEvents({
      editorRef: ref(null),
      activeViewMode: ref<'editor' | 'image'>('editor'),
      isSourceMode: ref(false),
      isFullscreenPreview: ref(false),
      isFocusMode: () => false,
      customShortcuts: () => ({}),
      findCommandByShortcut: () => ({ id: commandId }) as never,
      executeCommand,
      clearFullscreenPreview: () => {},
      toggleFocusMode: () => {},
      showImagePasteWarning: () => {},
      insertPlainText: async () => true,
    });
    const event = {
      key,
      metaKey: true,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      target,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent;
    return { api, event, executeCommand };
  }

  it('lets native copy handle selections inside the editor', async () => {
    const container = document.createElement('div');
    container.className = 'tiptap-editor';
    document.body.appendChild(container);

    const { api, event, executeCommand } = dispatch('edit.copy', 'c', container);
    await api.handleKeyDown(event);

    expect(executeCommand).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('lets native cut/paste handle events from text inputs', async () => {
    const input = document.createElement('input');
    document.body.appendChild(input);

    const cut = dispatch('edit.cut', 'x', input);
    await cut.api.handleKeyDown(cut.event);
    expect(cut.executeCommand).not.toHaveBeenCalled();
    expect(cut.event.preventDefault).not.toHaveBeenCalled();

    const paste = dispatch('edit.paste', 'v', input);
    await paste.api.handleKeyDown(paste.event);
    expect(paste.executeCommand).not.toHaveBeenCalled();
    expect(paste.event.preventDefault).not.toHaveBeenCalled();
  });

  it('runs the clipboard command when focus is outside editable areas', async () => {
    const button = document.createElement('button');
    document.body.appendChild(button);

    const { api, event, executeCommand } = dispatch('edit.copy', 'c', button);
    await api.handleKeyDown(event);

    expect(executeCommand).toHaveBeenCalledWith('edit.copy', 'shortcut');
    expect(event.preventDefault).toHaveBeenCalled();
  });
});
