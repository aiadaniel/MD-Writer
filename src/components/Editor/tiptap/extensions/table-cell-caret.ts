/**
 * 表格空单元格首字符光标修复（WebKit / WKWebView）
 *
 * 现象：空表格单元格（`<td><p><br class="ProseMirror-trailingBreak"></p></td>`）
 * 内敲入第一个字符后，WebKit 把光标绘制在字符之前；输入第二个字符后恢复正常。
 *
 * 根因有两层，修复必须同时覆盖：
 *   1. 空段落的 trailingBreak BR 被首字符替换时，WKWebView 可能把 DOM 选区
 *      留在元素节点偏移（`<p>` @1）甚至文本起点，而不是文本节点末尾。
 *      ProseMirror 的 setSelection 用 isEquivalentPosition 判定两者「等价」，
 *      于是跳过重设；prosemirror-view 的 brKludge（#1092）只覆盖「光标紧跟
 *      BR / \n」的场景，首字符恰好把 BR 替换掉，落空该兜底。
 *   2. 即便 DOM 选区对象正确，WebKit 的 caret 绘制仍可能滞后在替换前的
 *      旧位置（#1092 描述的 "cursor visually lags behind its reported
 *      position"）。此时把选区重设到同一位置是 no-op，绘制不会刷新。
 *
 * 修复：检测到「单元格内段落由空变非空、光标落在文本末尾」后，
 *   - 先把 DOM 选区整体清空（removeAllRanges），丢弃滞后的 caret 状态；
 *   - 下一帧把选区重设到**文本节点内部末尾**（不是 domAtPos 的元素节点偏移），
 *     既纠正可能错误的选区，也迫使浏览器按新位置重画光标。
 *
 * Chromium 下选区本来就正确，该过程是无害的短暂空选区 + 重设。
 *
 * 纯函数 detectEmptyCellFirstChar / resolveCaretDomPosition 单独导出，
 * 便于单测覆盖判定分支。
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

export interface DomCaretPosition {
  node: Node;
  offset: number;
}

/**
 * 求「模型光标位置」对应的 DOM 光标位置，且必须是**文本节点内部**的偏移。
 *
 * view.domAtPos(pos) 用的是 domFromPos(pos, 0)，对文本块末尾返回
 * `{ node: 块元素, offset: childIndex }`——这正是浏览器输入首字符后
 * 遗留的 DOM 选区位置，重设到它是 no-op。这里改落到前一个文本节点末尾，
 * 与 prosemirror-view 自身 setSelection(side=-1) 的行为一致。
 */
export function resolveCaretDomPosition(view: EditorView): DomCaretPosition | null {
  const sel = view.state.selection;
  if (!sel.empty || sel.from < 1) return null;
  const { node, offset } = view.domAtPos(sel.from);
  if (node.nodeType === 1 && offset > 0) {
    const prev = node.childNodes[offset - 1];
    if (prev && prev.nodeType === 3) {
      return { node: prev, offset: prev.nodeValue?.length ?? 0 };
    }
  }
  return { node, offset };
}

/** 取宿主文档的真实 Selection（view.root 可能是 ShadowRoot，TS lib 未声明 getSelection）。 */
function getDomSelection(view: EditorView): Selection | null {
  const root = view.root as Document;
  return typeof root.getSelection === 'function' ? root.getSelection() : null;
}

/** 把 DOM 选区强制重设到文本节点内部，逼浏览器重画光标。 */
function forceDomSelection(view: EditorView): void {
  const pos = resolveCaretDomPosition(view);
  if (!pos) return;
  const domSel = getDomSelection(view);
  if (!domSel) return;
  const range = (view.dom.ownerDocument ?? document).createRange();
  range.setStart(pos.node, pos.offset);
  range.collapse(true);
  domSel.removeAllRanges();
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
              if (
                !detectEmptyCellFirstChar(
                  prevState.doc,
                  view.state.doc,
                  view.state.selection.from,
                )
              )
                return;

              // 下一帧：先清空 DOM 选区丢弃滞后的 caret 绘制状态，
              // 再下一帧重设到文本节点内部。分帧避免被浏览器合并成 no-op。
              requestAnimationFrame(() => {
                if (view.isDestroyed) return;
                // IME 组合未结束时选区由组合引擎管理，顺延一帧再介入
                if (view.composing) {
                  requestAnimationFrame(() => {
                    if (!view.isDestroyed) forceDomSelection(view);
                  });
                  return;
                }
                const domSel = getDomSelection(view);
                domSel?.removeAllRanges();
                requestAnimationFrame(() => {
                  if (view.isDestroyed) return;
                  forceDomSelection(view);
                });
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
