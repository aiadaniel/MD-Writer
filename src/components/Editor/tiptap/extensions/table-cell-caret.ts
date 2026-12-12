/**
 * 表格空单元格首字符光标修复（WebKit / WKWebView）
 *
 * 现象：空表格单元格（`<td><p><br></p></td>`）内敲入第一个字符后，WebKit
 * 有时把光标绘制在字符之前——模型选区与 DOM 选区对象其实都正确，只是
 * 绘制滞后错位。ProseMirror 自带的 brKludge 兜底（prosemirror-view
 * #1092）只覆盖「光标紧跟 BR 或 \n」的场景，而首字符输入恰好把 BR 替换
 * 掉，落空。
 *
 * 修复：检测到「表格单元格内段落由空变非空、且光标落在文本末尾」后，
 * 下一帧强制重置 DOM 选区（removeAllRanges + addRange），逼浏览器按
 * 模型位置重新绘制光标。Chromium 下选区本来就正确，该重置是无害空操作。
 *
 * 纯函数 detectEmptyCellFirstChar 单独导出，便于单测覆盖判定分支。
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';

const tableCellCaretKey = new PluginKey<boolean>('tableCellCaretFix');

function isTableCell(node: PMNode): boolean {
  return node.type.name === 'tableCell' || node.type.name === 'tableHeader';
}

/**
 * 判断 newDoc 相对 oldDoc：光标 from 所在的表格单元格内段落是否刚由
 * 空段落填入文本（首字符输入场景）。
 *
 * 条件全部满足才命中：
 *   1. 光标在文本块内、且不在块首；
 *   2. 光标所在段落位于表格单元格内；
 *   3. 段落现在非空，且光标恰好落在段落内容末尾；
 *   4. oldDoc 中同路径的段落为空（确实是「空 → 非空」的首字符输入）。
 */
export function detectEmptyCellFirstChar(
  oldDoc: PMNode,
  newDoc: PMNode,
  from: number,
): boolean {
  const $pos = newDoc.resolve(from);
  if (!$pos.parent.isTextblock || $pos.parentOffset === 0) return false;

  const para = $pos.parent;
  let inCell = false;
  for (let d = $pos.depth; d >= 1; d--) {
    if (isTableCell($pos.node(d))) {
      inCell = true;
      break;
    }
    if ($pos.node(d).type.name === 'table') break; // 到表格层还没进单元格
  }
  if (!inCell) return false;
  if (para.content.size === 0) return false;
  // 光标必须落在段落内容末尾（首字符刚输入完的典型位置）
  if ($pos.parentOffset !== para.content.size) return false;

  // 在 oldDoc 中按路径取同位置段落，确认它此前是空的。
  // index(d) = 深度 d 的祖先中位于光标之前的子节点数；对 d < depth
  // 而言恰好就是「包含光标的子节点」的索引，因此从 doc 往下走
  // index(0)..index(depth-1) 即得到光标所在段落。
  const idxs: number[] = [];
  for (let d = 0; d < $pos.depth; d++) idxs.push($pos.index(d));
  let node: PMNode | null = oldDoc;
  for (const idx of idxs) {
    node = node.child(idx);
    if (!node) return false;
  }
  return node.type.name === para.type.name && node.content.size === 0;
}

/** 强制按模型选区重置 DOM 选区，逼浏览器重画光标。 */
function forceDomSelection(view: EditorView): void {
  const sel = view.state.selection;
  if (!sel.empty || sel.from < 1) return;
  const { node, offset } = view.domAtPos(sel.from);
  if (!node) return;
  const domSel = view.root.getSelection();
  if (!domSel) return;
  domSel.removeAllRanges();
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  domSel.addRange(range);
}

export const TableCellCaretFix = Extension.create({
  name: 'tableCellCaretFix',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: tableCellCaretKey,
        view(editorView: EditorView) {
          let prevDoc = editorView.state.doc;
          return {
            update(view: EditorView, prevState: EditorState) {
              if (view.state.doc.eq(prevDoc)) return;
              prevDoc = view.state.doc;
              // IME 组合期间选区由组合引擎管理，不介入
              if (view.composing) return;
              if (
                !detectEmptyCellFirstChar(
                  prevState.doc,
                  view.state.doc,
                  view.state.selection.from,
                )
              )
                return;
              // 下一帧重置 DOM 选区：此时 ProseMirror 的 DOM 同步已完成
              requestAnimationFrame(() => {
                if (view.isDestroyed) return;
                forceDomSelection(view);
              });
            },
            destroy() {
              /* noop */
            },
          };
        },
      }),
    ];
  },
});
