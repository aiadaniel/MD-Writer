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
import {
  detectEmptyCellFirstChar,
  fixModelSelectionAfterCommit,
  isEmptyCellParagraph,
  normalizeCellCaret,
  resolveCaretDomPosition,
} from '../extensions/table-cell-caret';

const EMPTY_TABLE_HTML =
  '<table><tbody><tr><th>A</th><th>B</th></tr><tr><td></td><td></td></tr></tbody></table><p>普通段落</p>';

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
  it('oldDoc 与 newDoc 结构不一致（整篇替换）时返回 false，不抛 RangeError', () => {
    const ed = mountEditor();
    const newDoc = ed.state.doc;

    // 打开文件时的「整篇替换」：oldDoc 几乎是空的，newDoc 是完整表格，
    // 同一条路径在 oldDoc 里不存在——按路径取子节点必须用 maybeChild，
    // 否则 child() 会抛 `RangeError: Index N out of range`，把打开动作打断。
    const emptyDoc = ed.state.schema.nodes.doc.create(null, [
      ed.state.schema.nodes.paragraph.create(),
    ]);

    // 光标落在表头单元格「A」的段落末尾。
    let headerPos = -1;
    newDoc.descendants((node, pos) => {
      if (headerPos >= 0) return false;
      if (node.type.name === 'tableHeader' && node.textContent === 'A') {
        headerPos = pos + 2;
        return false;
      }
      return true;
    });
    expect(headerPos).toBeGreaterThan(0);
    const from = headerPos + 1;

    expect(() => detectEmptyCellFirstChar(emptyDoc, newDoc, from)).not.toThrow();
    expect(detectEmptyCellFirstChar(emptyDoc, newDoc, from)).toBe(false);
  });
});

describe('isEmptyCellParagraph 判定', () => {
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

  it('空单元格段落的起点 → true', () => {
    const ed = mountEditor();
    expect(isEmptyCellParagraph(ed.state, firstEmptyCellPos(ed))).toBe(true);
  });

  it('已填入字符后 → false', () => {
    const ed = mountEditor();
    const view = ed.view;
    const cellPos = firstEmptyCellPos(ed);
    view.dispatch(view.state.tr.insertText('X', cellPos));
    expect(isEmptyCellParagraph(ed.state, cellPos)).toBe(false);
  });

  it('普通段落 → false', () => {
    const ed = mountEditor();
    const lastParaPos = ed.state.doc.content.size - 2;
    expect(isEmptyCellParagraph(ed.state, lastParaPos)).toBe(false);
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

describe('normalizeCellCaret 收敛行为', () => {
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

  it('PM 写入元素级选区后，改写为文本节点内部', () => {
    const ed = mountEditor();
    const view = ed.view;
    const cellPos = emptyCellPos(ed);
    ed.commands.setTextSelection(cellPos);
    view.dispatch(view.state.tr.insertText('X', cellPos));

    // 模拟 PM selectionToDOM 的元素级写入（domAtPos 结果）
    const { node, offset } = view.domAtPos(view.state.selection.from);
    const sel = document.getSelection()!;
    const range = document.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    expect(sel.focusNode).toBe(node); // (p, 1) 元素级

    // 改写发生
    expect(normalizeCellCaret(view)).toBe(true);
    expect(sel.focusNode?.nodeType).toBe(3);
    expect(sel.focusOffset).toBe(1);

    // 再次调用：位置已正确，收敛为 no-op（selectionchange 循环一轮即停）
    expect(normalizeCellCaret(view)).toBe(false);
  });

  it('普通段落与空段落不介入', () => {
    const ed = mountEditor();
    const view = ed.view;
    // 文档末尾普通段落（有内容）：光标在其末尾
    const lastParaPos = ed.state.doc.content.size - 2;
    ed.commands.setTextSelection(lastParaPos + 1); // 段落内容末尾
    expect(normalizeCellCaret(view)).toBe(false);

    // 表格内空段落（无文本节点可落）
    const cellPos = emptyCellPos(ed);
    ed.commands.setTextSelection(cellPos);
    expect(normalizeCellCaret(view)).toBe(false);
  });
});

describe('IME 上屏后模型选区修正（实测根因：parentOffset=0）', () => {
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

  it('上屏后模型选区停在段落起点 → 搬到段落末尾', () => {
    const ed = mountEditor();
    const view = ed.view;
    const cellPos = emptyCellPos(ed);
    // 模拟 IME 上屏：文本已插入，但模型选区停在段落起点（真实 WKWebView 行为）
    view.dispatch(view.state.tr.insertText('要', cellPos));
    ed.commands.setTextSelection(cellPos);
    expect(ed.state.selection.from).toBe(cellPos);
    expect(ed.state.selection.$head.parentOffset).toBe(0);

    expect(fixModelSelectionAfterCommit(view)).toBe(true);
    expect(ed.state.selection.from).toBe(cellPos + 1);
    expect(ed.state.selection.$head.parentOffset).toBe(1);

    // 已收敛，再次调用为 no-op
    expect(fixModelSelectionAfterCommit(view)).toBe(false);
  });

  it('普通段落不介入', () => {
    const ed = mountEditor();
    const view = ed.view;
    const lastParaPos = ed.state.doc.content.size - 2;
    view.dispatch(view.state.tr.insertText('要', lastParaPos + 1));
    ed.commands.setTextSelection(lastParaPos + 1);
    expect(fixModelSelectionAfterCommit(view)).toBe(false);
  });
});
