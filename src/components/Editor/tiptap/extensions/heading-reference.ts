/**
 * 标题引用扩展：当前文档标题被改名 / 调层级时，自动同步 wikilink 引用。
 *
 * 思路：
 * - 每个事务后按「旧位置 → 新位置」的 ProseMirror mapping 找到仍存在的标题，
 *   比较其引用路径，得到 `旧路径 → 新路径` 的改名表；
 * - `appendTransaction` 按改名表把文档里所有指向旧路径的 wikilink 节点重写，
 *   同时更新显示别名（仅当别名等于旧标题文字时）；
 * - 重写产生的事务带 applied 标记，不会递归。
 *
 * 不持久化标题 id、不改 heading schema，因此 Markdown round-trip 不受影响。
 */
import { Extension } from '@tiptap/vue-3';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  buildHeadingRefPaths,
  decodeHeadingRefAlias,
  encodeHeadingRefAlias,
  HEADING_REF_SEPARATOR,
  isHeadingRefTarget,
  type HeadingRefPath,
} from '../../../../utils/heading-ref';

export interface HeadingRename {
  oldTarget: string;
  newTarget: string;
  oldText: string;
  newText: string;
}

export interface HeadingRefState {
  /** 当前文档每个标题的引用路径，按位置索引。 */
  paths: HeadingRefPath[];
  /** 本次事务检测到的改名表；appendTransaction 消费。 */
  renames: HeadingRename[];
}

export const headingRefKey = new PluginKey<HeadingRefState>('headingReference');

function pathsAt(doc: PMNode): HeadingRefPath[] {
  const items: { pos: number; level: number; text: string }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      items.push({ pos, level: Number(node.attrs.level) || 1, text: node.textContent });
    }
  });
  return buildHeadingRefPaths(items);
}

function detectRenames(
  previous: HeadingRefPath[],
  next: HeadingRefPath[],
  mapping: Transaction['mapping'],
): HeadingRename[] {
  const nextByPos = new Map(next.map((path) => [path.pos, path]));
  const renames: HeadingRename[] = [];
  for (const old of previous) {
    const mappedPos = mapping.map(old.pos);
    const updated = nextByPos.get(mappedPos);
    if (!updated || updated.target === old.target) continue;
    renames.push({
      oldTarget: old.target,
      newTarget: updated.target,
      oldText: old.text,
      newText: updated.text,
    });
  }
  return renames;
}

/**
 * 找到 target 对应的改名项并算出新路径；保留父级段与同名序号。
 * 同时返回匹配项，供别名同步使用，避免二次查找时前缀重叠选错。
 */
function matchRename(
  target: string,
  renames: readonly HeadingRename[],
): { rename: HeadingRename; newTarget: string } | null {
  // 长路径优先，避免 `#概述` 抢先匹配 `#概述›子标题`
  for (const rename of [...renames].sort((a, b) => b.oldTarget.length - a.oldTarget.length)) {
    if (target === rename.oldTarget) return { rename, newTarget: rename.newTarget };
    if (
      target.startsWith(rename.oldTarget) &&
      target[rename.oldTarget.length] === HEADING_REF_SEPARATOR
    ) {
      const suffix = target.slice(rename.oldTarget.length + HEADING_REF_SEPARATOR.length);
      return {
        rename,
        newTarget: `${rename.newTarget}${HEADING_REF_SEPARATOR}${suffix}`,
      };
    }
  }
  return null;
}

function rewriteRefs(state: EditorState, renames: readonly HeadingRename[]): Transaction | null {
  const wikilinkType = state.schema.nodes.wikilink;
  if (!wikilinkType || renames.length === 0) return null;

  const tr = state.tr;
  state.doc.descendants((node, pos) => {
    if (node.type !== wikilinkType) return;
    const target = node.attrs.target as string;
    if (!isHeadingRefTarget(target)) return;
    const matched = matchRename(target, renames);
    if (!matched) return;
    const { rename, newTarget } = matched;
    let alias = node.attrs.alias as string;
    if (!alias || decodeHeadingRefAlias(alias) === rename.oldText) {
      alias = encodeHeadingRefAlias(rename.newText);
    }
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, target: newTarget, alias });
  });

  if (!tr.docChanged) return null;
  tr.setMeta(headingRefKey, { applied: true });
  return tr;
}

export const HeadingReference = Extension.create({
  name: 'headingReference',

  addProseMirrorPlugins() {
    return [
      new Plugin<HeadingRefState>({
        key: headingRefKey,
        state: {
          init: (_config, state) => ({ paths: pathsAt(state.doc), renames: [] }),
          apply(tr, value, _oldState, newState) {
            const meta = tr.getMeta(headingRefKey) as { applied?: boolean } | undefined;
            if (meta?.applied) {
              return { paths: pathsAt(newState.doc), renames: [] };
            }
            if (!tr.docChanged) return value;
            const next = pathsAt(newState.doc);
            return { paths: next, renames: detectRenames(value.paths, next, tr.mapping) };
          },
        },
        appendTransaction(_transactions, _oldState, newState) {
          const state = headingRefKey.getState(newState);
          if (!state) return null;
          return rewriteRefs(newState, state.renames);
        },
      }),
    ];
  },
});
