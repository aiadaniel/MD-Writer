/**
 * Wikilink 内联节点扩展
 *
 * 编辑交互：
 * - 普通状态：atom 节点，样式化显示
 * - 普通单击：跳转打开文件（由 DOM click handler 处理）
 * - ⌘/Ctrl+单击：替换为源码文本 [[target|alias]]，光标落入可编辑
 * - 光标离开后：自动将匹配 [[...]] 模式的文本还原回 wikilink 节点
 */
import { Node, mergeAttributes, InputRule } from '@tiptap/vue-3';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { TextSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import { findWikilinkSourceInText } from './wikilink-source';

function wikilinkToSource(node: PMNode): string {
  const target = (node.attrs.target as string) || '';
  const alias = (node.attrs.alias as string) || '';
  return alias ? `[[${target}|${alias}]]` : `[[${target}]]`;
}

interface WikilinkEditState {
  /** 是否正在编辑 wikilink 源码文本 */
  editing: boolean;
  /** 光标离开后待还原 */
  shouldRevert: boolean;
}

const editKey = new PluginKey<WikilinkEditState>('wikilinkEdit');

export const Wikilink = Node.create({
  name: 'wikilink',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      target: { default: '' },
      alias: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-wikilink]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const target = node.attrs.target as string;
    const alias = node.attrs.alias as string;
    const display = alias || target;

    const isHeadingRef = target.startsWith('#');
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-wikilink': target,
        class: isHeadingRef ? 'mk-wikilink mk-heading-ref' : 'mk-wikilink',
        title: isHeadingRef ? `${target}（Ctrl/⌘+点击修改）` : target,
      }),
      display,
    ];
  },

  addInputRules() {
    return [
      new InputRule({
        find: /\[\[([^\]|]+)(?:\|([^\]]*))?\]\]$/,
        handler: ({ state, range, match }) => {
          const target = match[1]?.trim() || '';
          const alias = match[2]?.trim() || '';
          if (!target) return;
          const node = this.type.create({ target, alias });
          state.tr.replaceWith(range.from, range.to, node);
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<WikilinkEditState>({
        key: editKey,
        state: {
          init() {
            return { editing: false, shouldRevert: false };
          },
          apply(tr, prev) {
            // handleClick 标记编辑开始
            if (tr.getMeta(editKey)?.startEdit !== undefined) {
              return { editing: true, shouldRevert: false };
            }
            // 还原完成
            if (tr.getMeta(editKey)?.revertDone) {
              return { editing: false, shouldRevert: false };
            }
            // 编辑器失焦：光标已离开，标记待还原。
            if (tr.getMeta(editKey)?.stopEdit) {
              if (!prev.editing) return prev;
              return { editing: false, shouldRevert: true };
            }

            if (!tr.docChanged && !tr.selectionSet) return prev;

            // 正在编辑中，检查光标是否还在 [[...]] 文本内
            if (prev.editing) {
              const $head = tr.selection.$head;
              // 找到光标所在的文本子节点
              let cursorInWikilinkText = false;
              $head.parent.forEach((child, offset) => {
                if (cursorInWikilinkText) return;
                if (child.isText && offset <= $head.parentOffset && offset + child.nodeSize >= $head.parentOffset) {
                  // 光标在这个文本子节点内
                  // 检查该文本节点是否是 [[...]] 的一部分（可能是拆分的多个节点之一）
                  // 简单判断：光标所在文本节点的前后相邻文本拼接后是否匹配 [[...]]
                  // 更简单：直接检查光标是否在一个包含 [[ 或 ]] 的文本附近
                  const text = child.text ?? '';
                  if (text.includes('[[') || text.includes(']]') || text.includes('|')) {
                    cursorInWikilinkText = true;
                  }
                }
              });

              if (cursorInWikilinkText) {
                return prev; // 光标还在编辑中
              }
              // 光标离开了，标记待还原
              return { editing: false, shouldRevert: true };
            }

            return prev;
          },
        },
        props: {
          handleClick(view, pos, event) {
            // 普通单击：跳转，交给 DOM click handler 处理
            if (!event.metaKey && !event.ctrlKey) return false;

            const node = view.state.doc.nodeAt(pos);
            if (!node || node.type.name !== 'wikilink') return false;

            const source = wikilinkToSource(node);
            const tr = view.state.tr.replaceWith(pos, pos + node.nodeSize, view.state.schema.text(source));
            tr.setSelection(TextSelection.near(tr.doc.resolve(pos)));
            tr.setMeta(editKey, { startEdit: pos });
            view.dispatch(tr);
            return true;
          },
          handleDOMEvents: {
            // 点击编辑器外部时不会派发 selection 事务：这里显式标记待还原，
            // 否则源码文本会一直停留在纯文本状态，直到重新打开文档。
            blur(view) {
              const state = editKey.getState(view.state);
              if (!state?.editing) return false;
              const tr = view.state.tr.setMeta(editKey, { stopEdit: true });
              view.dispatch(tr);
              return false;
            },
          },
        },
        appendTransaction(_transactions, _oldState, newState) {
          const ps = editKey.getState(newState);
          if (!ps || !ps.shouldRevert) return null;

          const wikilinkType = newState.schema.nodes.wikilink;
          if (!wikilinkType) return null;

          const tr = newState.tr;
          let found = false;

          // 扫描整个文档，把文本中的 [[...]] 片段还原回 wikilink。
          // Ctrl+单击编辑后，这段文本常与前后文字同处一个 text node，
          // 必须做局部替换，不能要求整个节点恰好等于源码。
          newState.doc.descendants((node, pos, parent) => {
            if (found || !node.isText) return true;
            // 代码块里的 [[...]] 不是链接
            if (parent?.type.spec.code) return true;

            const text = node.text || '';
            const parsed = findWikilinkSourceInText(text);
            if (!parsed) return true;

            const replacement = [];
            if (parsed.from > 0) replacement.push(newState.schema.text(text.slice(0, parsed.from)));
            replacement.push(wikilinkType.create({ target: parsed.target, alias: parsed.alias }));
            if (parsed.to < text.length) replacement.push(newState.schema.text(text.slice(parsed.to)));
            tr.replaceWith(pos, pos + node.nodeSize, replacement);
            found = true;
            return false;
          });

          if (found) {
            tr.setMeta(editKey, { revertDone: true });
          }
          return found ? tr : null;
        },
      }),
    ];
  },
});
