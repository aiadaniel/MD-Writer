/**
 * 表格单元格光标修复（WebKit / WKWebView）
 *
 * 现象：空表格单元格内用中文输入法敲入第一个字符后，光标被画在字符之前；
 * 英文直接敲、粘贴、普通段落的中文输入都不受影响。
 *
 * ── 根因 ────────────────────────────────────────────────────────────────
 * IME 上屏走 readDOMChange 路径：浏览器把组合文本提交进 DOM 后，ProseMirror
 * 从 DOM 反推模型与选区。表格单元格内最终遗留的 DOM 选区形态会让
 * Safari/WKWebView 把 caret 画到文本之前（普通段落上同样形态能被正确绘制，
 * 所以只有单元格出问题）。compositionend 之后 PM 还有第二轮 readDOMChange
 * （compositionPendingChanges 机制），会把 DOM 选区再写一次——单触发点的
 * 修正总慢一步，这就是前几轮「改了没效果」的机制性根因。
 *
 * ── 修复 ────────────────────────────────────────────────────────────────
 * 多触发器 + 重试链，任何一条路径生效都能收敛：
 *   1. selectionchange（Document 与编辑元素双监听，rAF 节流）：PM 每次写
 *      DOM 选区都会派发，下一帧改写为文本节点内部；
 *   2. compositionend：IME 上屏的确定性终点，其后挂 setTimeout 重试链
 *      （80ms × 8 拍），每拍先检查是否已收敛——PM 的第二轮写入无论多晚
 *      到达，都会被某一拍纠正；
 *   3. 插件 update() 的 doc 变化路径（detectEmptyCellFirstChar 命中）。
 *
 * 改写动作（normalizeCellCaret）只在「表格单元格内、非空段落、当前位置
 * ≠ 目标位置」时执行，天然收敛，不会与 PM 打无限仗。Chromium 下选区本来就
 * 正确，全部退化成一次廉价比对。
 *
 * 纯函数 detectEmptyCellFirstChar / resolveCaretDomPosition /
 * isEmptyCellParagraph / isInTableCell 单独导出，便于单测覆盖判定分支。
 */
import { Extension } from '@tiptap/core';
import { emit } from '@tauri-apps/api/event';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';

const tableCellCaretKey = new PluginKey<boolean>('tableCellCaretFix');

// compositionend 后重试链参数
const RETRY_INTERVAL_MS = 80;
const RETRY_TICKS = 8;
// 诊断开关：定位阶段曾用于经 Tauri 事件把选区形态打进 tauri dev 终端
// （WKWebView 的 console.log 不进终端）；根因确认后已置 false 静默。
const DIAGNOSTIC = false;

function isTableCell(node: PMNode): boolean {
  return node.type.name === 'tableCell' || node.type.name === 'tableHeader';
}

/** pos 所在的文本块是否位于表格单元格内。 */
export function isInTableCell(state: EditorState, pos: number): boolean {
  const $pos = state.doc.resolve(pos);
  if (!$pos.parent.isTextblock) return false;
  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d);
    if (isTableCell(node)) return true;
    if (node.type.name === 'table') return false; // 到表格层还没进单元格
  }
  return false;
}

/** pos 是否正好落在「表格单元格内的空段落」的段落起点。 */
export function isEmptyCellParagraph(state: EditorState, pos: number): boolean {
  const $pos = state.doc.resolve(pos);
  if (!$pos.parent.isTextblock || $pos.parent.content.size !== 0) return false;
  if ($pos.parentOffset !== 0) return false;
  return isInTableCell(state, pos);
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
    if ($pos.node(d).type.name === 'table') break;
  }
  if (!inCell) return false;
  if (para.content.size === 0) return false;
  // 光标必须落在段落内容末尾（首字符刚输入完的典型位置）
  if ($pos.parentOffset !== para.content.size) return false;

  // 在 oldDoc 中按路径取同位置段落，确认它此前是空的。
  // index(d) = 深度 d 的祖先中位于光标之前的子节点数；对 d < depth
  // 而言恰好就是「包含光标的子节点」的索引，因此从 doc 往下走
  // index(0)..index(depth-1) 即得到光标所在段落。
  //
  // 必须用 maybeChild 而不是 child：oldDoc 与 newDoc 的结构未必一致
  // （打开文件时的整篇替换、表格行列变化等），同一条路径在 oldDoc 里可能
  // 根本不存在——child() 会抛 `RangeError: Index N out of range`，
  // 把这次事务（乃至整篇替换）打断，表现为「打开文档整篇空白」。
  const idxs: number[] = [];
  for (let d = 0; d < $pos.depth; d++) idxs.push($pos.index(d));
  let node: PMNode | null = oldDoc;
  for (const idx of idxs) {
    node = node.maybeChild(idx);
    if (!node) return false;
  }
  return node.type.name === para.type.name && node.content.size === 0;
}

export interface DomCaretPosition {
  node: Node;
  offset: number;
}

/**
 * 求「模型光标位置」对应的 DOM 光标位置，且尽量落在**文本节点内部**。
 *
 * view.domAtPos(pos) 用的是 domFromPos(pos, 0)，对文本块末尾返回
 * `{ node: 块元素, offset: childIndex }`——元素级偏移正是 WebKit 画错
 * caret 的形态。这里改落到前一个文本节点末尾，与 prosemirror-view
 * 自身 setSelection(side=-1) 的行为一致。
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

function describeDomSelection(view: EditorView): string {
  const domSel = getDomSelection(view);
  if (!domSel || domSel.rangeCount === 0) return 'none';
  const r = domSel.getRangeAt(0);
  const node = r.startContainer;
  const desc = node.nodeName + (node.nodeType === 3 ? ':' + JSON.stringify(node.nodeValue) : '');
  return `${desc}@${r.startOffset}${r.collapsed ? '' : `→${r.endOffset}`}`;
}

/**
 * 诊断输出：macOS WKWebView 的 console.log 不会进终端，改走 Tauri 事件
 * 通道（lib.rs 侧 println 到 dev 终端）。测试环境无 Tauri 运行时则静默。
 */
function diag(view: EditorView, phase: string, extra: Record<string, unknown>): void {
  if (!DIAGNOSTIC) return;
  if (typeof window === 'undefined' || !(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) return;
  const sel = view.state.selection;
  const payload = {
    phase,
    modelFrom: sel.from,
    parentOffset: sel.from > 0 ? view.state.doc.resolve(sel.from).parentOffset : null,
    domSel: describeDomSelection(view),
    inCell: isInTableCell(view.state, sel.from),
    ...extra,
  };
  try {
    void emit('table-caret-diag', JSON.stringify(payload));
  } catch {
    // 测试环境等无 Tauri 场景忽略
  }
}

/**
 * 把 DOM 光标写进文本节点内部。返回是否真的改写了（已在该位置则为 false）。
 *
 * 只在「表格单元格内、非空段落」上生效：普通段落与空段落一律不碰，
 * 避免与 PM 的正常选区管理互相干扰。
 */
export function normalizeCellCaret(view: EditorView): boolean {
  const sel = view.state.selection;
  if (!sel.empty || sel.from < 1) return false;
  if (!isInTableCell(view.state, sel.from)) return false;
  // 段落必须已有文本（空段落没有文本节点可落，保持 PM 原样）
  const $pos = view.state.doc.resolve(sel.from);
  if ($pos.parent.content.size === 0) return false;

  const target = resolveCaretDomPosition(view);
  if (!target) return false;
  const domSel = getDomSelection(view);
  if (!domSel) return false;

  const current = domSel.rangeCount > 0 ? domSel.getRangeAt(0) : null;
  if (
    current &&
    current.collapsed &&
    current.startContainer === target.node &&
    current.startOffset === target.offset
  ) {
    return false;
  }

  const before = describeDomSelection(view);
  const range = (view.dom.ownerDocument ?? document).createRange();
  range.setStart(target.node, target.offset);
  range.collapse(true);
  domSel.removeAllRanges();
  domSel.addRange(range);

  diag(view, 'rewrite', { modelFrom: sel.from, before });
  return true;
}

/** 光标是否已经落在目标形态（文本节点内部末尾）——重试链的收敛判据。 */
function caretConverged(view: EditorView): boolean {
  const sel = view.state.selection;
  if (!sel.empty || sel.from < 1) return true; // 无光标可修，不算未收敛
  if (!isInTableCell(view.state, sel.from)) return true;
  const $pos = view.state.doc.resolve(sel.from);
  if ($pos.parent.content.size === 0) return true;
  const target = resolveCaretDomPosition(view);
  if (!target) return true;
  const domSel = getDomSelection(view);
  if (!domSel || domSel.rangeCount === 0) return false;
  const r = domSel.getRangeAt(0);
  return r.collapsed && r.startContainer === target.node && r.startOffset === target.offset;
}

/**
 * 让 WebKit 重新计算一次 caret 绘制状态（prosemirror-view #1092：
 * 选区位置正确但 caret 视觉滞后）。caret-color 变化会走样式重算 →
 * caret 重画；只关掉一帧（约 16ms），肉眼不可见。
 */
function invalidateCaretPaint(view: EditorView): void {
  const dom = view.dom as HTMLElement;
  if (dom.style.getPropertyValue('caret-color') === 'transparent') return;
  dom.style.setProperty('caret-color', 'transparent');
  requestAnimationFrame(() => {
    if (view.isDestroyed) return;
    dom.style.removeProperty('caret-color');
  });
}

/**
 * 修正**模型选区**：WKWebView 在表格单元格内 IME 上屏后，浏览器遗留的
 * DOM 选区停在 `(text, 0)`（字符之前），PM 的 readDOMChange 据此把模型
 * 选区解析成段落起点（parentOffset=0）——光标于是画在字符之前。
 * 实测日志（2026-12-13 tauri dev）：compositionend 时 modelFrom=2101
 * parentOffset=0 domSel=#text:"要"@0。DOM 层改写无法治本，必须搬模型选区。
 *
 * 只在「组合起始于空单元格段落」且「上屏后段落已有文本、选区停在起点」
 * 时动手——精确覆盖该 bug 场景，不影响用户在单元格开头的合法选区。
 * 返回是否真的搬动了选区。
 */
export function fixModelSelectionAfterCommit(view: EditorView): boolean {
  const sel = view.state.selection;
  if (!sel.empty || sel.from < 1) return false;
  if (!isInTableCell(view.state, sel.from)) return false;
  const $pos = view.state.doc.resolve(sel.from);
  if ($pos.parent.content.size === 0) return false;
  if ($pos.parentOffset !== 0) return false; // 不在段落起点，无需修正

  const end = $pos.start() + $pos.parent.content.size;
  const target = TextSelection.near(view.state.doc.resolve(end), -1);
  if (target.eq(sel)) return false; // 已在目标位置，收敛
  const tr = view.state.tr.setSelection(target);
  view.dispatch(tr);
  diag(view, 'model-fix', { modelFrom: sel.from, to: end });
  return true;
}

export const TableCellCaretFix = Extension.create({
  name: 'tableCellCaretFix',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: tableCellCaretKey,
        view(editorView: EditorView) {
          let raf = 0;
          let retryTicks = 0;
          let retryTimer = 0;
          /** 本次 IME 组合是否起始于空单元格段落（决定上屏后是否搬模型选区）。 */
          let composingInEmptyCell = false;

          /** compositionstart：记录组合起点是否为空单元格。 */
          const onCompositionStart = () => {
            composingInEmptyCell = isEmptyCellParagraph(
              editorView.state,
              editorView.state.selection.from,
            );
          };
          editorView.dom.addEventListener('compositionstart', onCompositionStart);

          /** selectionchange 节流到一帧一次；改写只在位置不符时发生，天然收敛。 */
          const onSelectionChange = () => {
            if (raf) return;
            raf = requestAnimationFrame(() => {
              raf = 0;
              if (editorView.isDestroyed || editorView.composing) return;
              if (normalizeCellCaret(editorView)) invalidateCaretPaint(editorView);
            });
          };

          // selectionchange 派发在 Document 上（部分实现也派发在焦点编辑元素上），
          // 两个都监听以确保覆盖。
          const root = editorView.root;
          root.addEventListener?.('selectionchange', onSelectionChange);
          editorView.dom.addEventListener('selectionchange', onSelectionChange);

          /**
           * compositionend 后的重试链：PM 的第二轮 readDOMChange 可能晚于
           * 所有同步触发器，逐拍检查收敛状态，纠正最后一拍写入的选区。
           */
          const retryNormalize = () => {
            if (editorView.isDestroyed || editorView.composing) return;
            // 先治本：模型选区若停在起点（IME 遗留），搬到段落末尾
            if (composingInEmptyCell) {
              composingInEmptyCell = !fixModelSelectionAfterCommit(editorView);
            }
            if (caretConverged(editorView)) {
              retryTicks = 0;
              return;
            }
            if (normalizeCellCaret(editorView)) invalidateCaretPaint(editorView);
            retryTicks -= 1;
            if (retryTicks > 0) {
              retryTimer = window.setTimeout(retryNormalize, RETRY_INTERVAL_MS);
            } else {
              retryTicks = 0;
            }
          };

          const onCompositionEnd = () => {
            diag(editorView, 'compositionend', {});
            retryTicks = RETRY_TICKS;
            // 首拍尽快执行，之后按间隔重试
            retryTimer = window.setTimeout(retryNormalize, 0);
          };
          editorView.dom.addEventListener('compositionend', onCompositionEnd);

          return {
            update(view: EditorView, prevState: EditorState) {
              if (view.state.doc.eq(prevState.doc)) return;
              if (
                !detectEmptyCellFirstChar(
                  prevState.doc,
                  view.state.doc,
                  view.state.selection.from,
                )
              ) {
                return;
              }
              requestAnimationFrame(() => {
                if (view.isDestroyed || view.composing) return;
                if (normalizeCellCaret(view)) invalidateCaretPaint(view);
              });
            },
            destroy() {
              if (raf) cancelAnimationFrame(raf);
              if (retryTimer) window.clearTimeout(retryTimer);
              root.removeEventListener?.('selectionchange', onSelectionChange);
              editorView.dom.removeEventListener('selectionchange', onSelectionChange);
              editorView.dom.removeEventListener('compositionend', onCompositionEnd);
              editorView.dom.removeEventListener('compositionstart', onCompositionStart);
            },
          };
        },
      }),
    ];
  },
});
