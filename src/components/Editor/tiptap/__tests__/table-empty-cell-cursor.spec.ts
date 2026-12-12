// @vitest-environment happy-dom
/**
 * 复现：表格空单元格输入第一个字符后，光标应落在字符之后。
 */
import { ref } from 'vue';
import { Editor } from '@tiptap/vue-3';
import { afterEach, describe, expect, it } from 'vitest';
import type { Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

import { createEditorExtensions } from '../editor-extensions';
import type { SlashMenuController } from '../editor-extensions';
import type { SlashCommandItem } from '../extensions/slash-commands';
import { detectEmptyCellFirstChar, resolveCaretDomPosition } from '../extensions/table-cell-caret';

const EMPTY_TABLE_HTML =
  '<table><tbody><tr><th>A</th><th>B</th></tr><tr><td></td><td></td></tr></tbody></table>';

let editor: Editor | null = null;
let mount: HTMLElement | null = null;

function mountEditor(): Editor {
  mount = document.createElement('div');
  document.body.appendChild(mount);
  editor = new Editor({
    element: mount,
    extensions: createEditorExtensions({
      slashMenuRef: ref<SlashMenuController | null>(null),
      slashMenuItems: ref<SlashCommandItem[]>([]),
      slashMenuCommand: ref<(item: SlashCommandItem) => void>(() => {}),
    }),
    content: EMPTY_TABLE_HTML,
  });
  return editor;
}

afterEach(() => {
  if (editor && !editor.isDestroyed) editor.destroy();
  editor = null;
  if (mount) mount.remove();
  mount = null;
});

describe('空单元格输入第一个字符的光标位置', () => {
  it('输入后光标应落在字符之后', () => {
    const ed = mountEditor();

    // 找到第二个数据行第一个单元格（空段落）的内容起点
    let cellPos = -1;
    ed.state.doc.descendants((node, pos) => {
      if (cellPos >= 0) return false;
      if (node.type.name === 'tableCell') {
        const para = node.firstChild;
        if (para && para.type.name === 'paragraph' && para.content.size === 0) {
          cellPos = pos + 2; // cell 开标签 + paragraph 开标签
          return false;
        }
      }
      return true;
    });
    expect(cellPos).toBeGreaterThan(0);

    // 设置光标到空单元格内
    ed.commands.focus();
    ed.commands.setTextSelection(cellPos);
    expect(ed.state.selection.from).toBe(cellPos);

    // 模拟真实键盘输入（走 handleTextInput 路径）
    const view = ed.view;
    const from = view.state.selection.from;
    const handled = view.someProp(
      'handleTextInput',
      (
        fn: (
          v: EditorView,
          f: number,
          t: number,
          text: string,
          deflt: () => Transaction,
        ) => boolean | void,
      ) =>
        fn(view, from, from, 'X', () => view.state.tr.insertText('X', from)),
    );
    if (!handled) {
      view.dispatch(view.state.tr.insertText('X', from));
    }

    const after = ed.state.selection.from;
    const cellNode = ed.state.doc.nodeAt(cellPos - 2)!;
    const paraNode = cellNode.firstChild!;

    // 光标应在字符之后
    expect(after).toBe(cellPos + 1);
    expect(paraNode.textContent).toBe('X');
  });
});

describe('detectEmptyCellFirstChar 判定分支', () => {
  /** 把光标放进第一个空单元格段落，返回其内容起点。 */
  function firstEmptyCellPos(ed: Editor): number {
    let cellPos = -1;
    ed.state.doc.descendants((node, pos) => {
      if (cellPos >= 0) return false;
      if (node.type.name === 'tableCell') {
        const para = node.firstChild;
        if (para && para.type.name === 'paragraph' && para.content.size === 0) {
          cellPos = pos + 2;
          return false;
        }
      }
      return true;
    });
    expect(cellPos).toBeGreaterThan(0);
    return cellPos;
  }

  it('单元格内空段落填入首字符、光标在末尾 → true', () => {
    const ed = mountEditor();
    const oldDoc = ed.state.doc;
    const view = ed.view;
    const cellPos = firstEmptyCellPos(ed);
    ed.commands.setTextSelection(cellPos);
    view.dispatch(view.state.tr.insertText('X', cellPos));
    const newDoc = view.state.doc;
    const from = view.state.selection.from;
    expect(from).toBe(cellPos + 1);
    expect(detectEmptyCellFirstChar(oldDoc, newDoc, from)).toBe(true);
  });

  it('光标不在段落末尾 → false', () => {
    const ed = mountEditor();
    const oldDoc = ed.state.doc;
    const view = ed.view;
    const cellPos = firstEmptyCellPos(ed);
    ed.commands.setTextSelection(cellPos);
    view.dispatch(view.state.tr.insertText('XY', cellPos));
    const newDoc = view.state.doc;
    // 光标停在段落中间（首字符之后、第二字符之前）
    expect(detectEmptyCellFirstChar(oldDoc, newDoc, cellPos + 1)).toBe(false);
  });

  it('普通段落（非表格）填入首字符 → false', () => {
    const ed = mountEditor();
    const oldDoc = ed.state.doc;
    const view = ed.view;
    // 在文档末尾段落输入首字符
    const lastParaPos = oldDoc.content.size - 2;
    ed.commands.setTextSelection(lastParaPos);
    view.dispatch(view.state.tr.insertText('X', lastParaPos));
    const newDoc = view.state.doc;
    expect(detectEmptyCellFirstChar(oldDoc, newDoc, view.state.selection.from)).toBe(false);
  });

  it('段落原本非空 → false', () => {
    const ed = mountEditor();
    const oldDoc = ed.state.doc;
    const view = ed.view;
    // 在表头单元格（已有文字 A）里追加字符
    let headerPos = -1;
    oldDoc.descendants((node, pos) => {
      if (headerPos >= 0) return false;
      if (node.type.name === 'tableHeader' && node.textContent === 'A') {
        headerPos = pos + 2;
        return false;
      }
      return true;
    });
    ed.commands.setTextSelection(headerPos + 1);
    view.dispatch(view.state.tr.insertText('B', headerPos + 1));
    const newDoc = view.state.doc;
    expect(detectEmptyCellFirstChar(oldDoc, newDoc, view.state.selection.from)).toBe(false);
  });
});

describe('resolveCaretDomPosition 强制重设目标', () => {
  function emptyCellPos(ed: Editor): number {
    let cellPos = -1;
    ed.state.doc.descendants((node, pos) => {
      if (cellPos >= 0) return false;
      if (node.type.name === 'tableCell') {
        const para = node.firstChild;
        if (para && para.type.name === 'paragraph' && para.content.size === 0) {
          cellPos = pos + 2;
          return false;
        }
      }
      return true;
    });
    expect(cellPos).toBeGreaterThan(0);
    return cellPos;
  }

  it('填入首字符后返回文本节点末尾，而非 domAtPos 的块元素偏移', () => {
    const ed = mountEditor();
    const view = ed.view;
    const cellPos = emptyCellPos(ed);
    ed.commands.setTextSelection(cellPos);
    view.dispatch(view.state.tr.insertText('X', cellPos));

    // domAtPos(side=0) 返回块元素 + childIndex，正是浏览器遗留的选区位置
    const { node: rawNode } = view.domAtPos(view.state.selection.from);
    expect(rawNode.nodeType).toBe(1);

    const pos = resolveCaretDomPosition(view);
    expect(pos).not.toBeNull();
    expect(pos!.node.nodeType).toBe(3);
    expect(pos!.node.nodeValue).toBe('X');
    expect(pos!.offset).toBe(1);

    // 按该位置重设 DOM 选区，应落在文本节点内部末尾
    const sel = document.getSelection()!;
    const range = document.createRange();
    range.setStart(pos!.node, pos!.offset);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    expect(sel.anchorNode).toBe(pos!.node);
    expect(sel.anchorOffset).toBe(1);
  });

  it('非折叠选区 → null', () => {
    const ed = mountEditor();
    const view = ed.view;
    const cellPos = emptyCellPos(ed);
    ed.commands.setTextSelection(cellPos);
    view.dispatch(view.state.tr.insertText('XY', cellPos));
    ed.commands.setTextSelection({ from: cellPos, to: cellPos + 1 });
    expect(resolveCaretDomPosition(view)).toBeNull();
  });
});
