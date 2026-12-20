// @vitest-environment happy-dom
/**
 * 代码块围栏输入链路回归：空格、回车与 IME 上屏三条路径。
 *
 * 锁住两条不变量：
 *   1. ` ``` ` / `~~~ ` / ` ```js ` 在输入稳定后立即转成 codeBlock，
 *      围栏与语言标记不残留在代码内容里；
 *   2. 围栏由 IME 一次性上屏时，composition 期间不转换（避免空代码块上的
 *      readDOMChange 错位），settle 后仍能转换，且内容不丢失。
 */
import { ref } from 'vue';
import { Editor } from '@tiptap/vue-3';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createEditorExtensions } from '../editor-extensions';
import type { SlashMenuController } from '../editor-extensions';
import type { SlashCommandItem } from '../extensions/slash-commands';

let editor: Editor | null = null;
let mount: HTMLElement | null = null;

function mountEditor(content = '<p></p>') {
  mount = document.createElement('div');
  document.body.appendChild(mount);
  editor = new Editor({
    element: mount,
    extensions: createEditorExtensions({
      slashMenuRef: ref<SlashMenuController | null>(null),
      slashMenuItems: ref<SlashCommandItem[]>([]),
      slashMenuCommand: ref<(item: SlashCommandItem) => void>(() => {}),
    }),
    content,
  });
  return editor;
}

/** 走真实的 handleTextInput 路径（input rules 会在这里触发）。 */
function typeText(ed: Editor, text: string) {
  const view = ed.view;
  for (const ch of text) {
    const from = view.state.selection.from;
    const handled = view.someProp('handleTextInput', (fn) =>
      fn(view, from, from, ch, () => view.state.tr.insertText(ch, from)),
    );
    if (!handled) view.dispatch(view.state.tr.insertText(ch, from));
  }
}

function pressEnter(ed: Editor) {
  const view = ed.view;
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  return view.someProp('handleKeyDown', (fn) => fn(view, event));
}

function contentBlocks(ed: Editor) {
  const blocks: Array<{ type: string; text: string; language: string | null }> = [];
  ed.state.doc.forEach((node) => {
    if (node.type.name === 'paragraph' && node.content.size === 0) return;
    blocks.push({
      type: node.type.name,
      text: node.textContent,
      language: (node.attrs.language as string | null) ?? null,
    });
  });
  return blocks;
}

afterEach(() => {
  if (editor && !editor.isDestroyed) editor.destroy();
  editor = null;
  if (mount) mount.remove();
  mount = null;
  vi.useRealTimers();
});

describe('代码块围栏输入链路', () => {
  it('输入 ``` + 空格立即转成 codeBlock，围栏不残留', () => {
    const ed = mountEditor();
    typeText(ed, '``` ');
    expect(contentBlocks(ed)).toEqual([{ type: 'codeBlock', text: '', language: null }]);
  });

  it('输入 ~~~ + 空格也能转成 codeBlock', () => {
    const ed = mountEditor();
    typeText(ed, '~~~ ');
    expect(contentBlocks(ed)).toEqual([{ type: 'codeBlock', text: '', language: null }]);
  });

  it('带语言标识的 ```js + 空格写入 language，不留字面标记', () => {
    const ed = mountEditor();
    typeText(ed, '```js ');
    expect(contentBlocks(ed)).toEqual([{ type: 'codeBlock', text: '', language: 'js' }]);
  });

  it('只打完 ``` 还没敲空格时保持段落，不会提前变空代码块', () => {
    const ed = mountEditor();
    typeText(ed, '```');
    expect(contentBlocks(ed)).toEqual([{ type: 'paragraph', text: '```', language: null }]);
  });

  it('``` + 回车转成 codeBlock，且不留多余空段落或换行', () => {
    const ed = mountEditor();
    typeText(ed, '```');
    expect(pressEnter(ed)).toBe(true);
    expect(contentBlocks(ed)).toEqual([{ type: 'codeBlock', text: '', language: null }]);
  });

  it('文章中段输入围栏，只转换当前段落', () => {
    const ed = mountEditor('<h1>Title</h1><p></p>');
    ed.commands.setTextSelection(ed.state.doc.content.size - 1);
    typeText(ed, '``` ');
    expect(contentBlocks(ed)).toEqual([
      { type: 'heading', text: 'Title', language: null },
      { type: 'codeBlock', text: '', language: null },
    ]);
  });

  it('IME 上屏 ``` + 空格：composition 中不转，settle 后转成空代码块', () => {
    vi.useFakeTimers();
    const ed = mountEditor();
    const view = ed.view;

    view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    view.dispatch(view.state.tr.insertText('```', view.state.selection.from));
    view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '```' }));
    const from = view.state.selection.from;
    const handled = view.someProp('handleTextInput', (fn) =>
      fn(view, from, from, ' ', () => view.state.tr.insertText(' ', from)),
    );
    if (!handled) view.dispatch(view.state.tr.insertText(' ', from));

    // 抑制窗内保持 pending 段落，围栏文本仍在段落里。
    expect(contentBlocks(ed)).toEqual([{ type: 'paragraph', text: '``` ', language: null }]);

    vi.advanceTimersByTime(80);
    expect(contentBlocks(ed)).toEqual([{ type: 'codeBlock', text: '', language: null }]);
  });
});
