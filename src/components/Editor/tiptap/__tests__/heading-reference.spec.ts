// @vitest-environment happy-dom
/**
 * 标题引用同步回归：标题改名 / 调层级时，wikilink 引用自动更新。
 */
import { ref } from 'vue';
import { Editor } from '@tiptap/vue-3';
import { afterEach, describe, expect, it } from 'vitest';

import { createEditorExtensions } from '../editor-extensions';
import type { SlashMenuController } from '../editor-extensions';
import type { SlashCommandItem } from '../extensions/slash-commands';
import { parseMarkdown } from '../markdown/parser';
import { serializeMarkdown } from '../markdown/serializer';
import { replaceDocumentWithoutHistory } from '../editor-document';

let editor: Editor | null = null;
let mount: HTMLElement | null = null;

function mountEditor(markdown: string): Editor {
  mount = document.createElement('div');
  document.body.appendChild(mount);
  editor = new Editor({
    element: mount,
    extensions: createEditorExtensions({
      slashMenuRef: ref<SlashMenuController | null>(null),
      slashMenuItems: ref<SlashCommandItem[]>([]),
      slashMenuCommand: ref<(item: SlashCommandItem) => void>(() => {}),
    }),
    content: '<p></p>',
  });
  replaceDocumentWithoutHistory(editor, parseMarkdown(editor.schema, markdown).toJSON());
  return editor;
}

function wikilinkTargets(ed: Editor): string[] {
  const result: string[] = [];
  ed.state.doc.descendants((node) => {
    if (node.type.name === 'wikilink') result.push(node.attrs.target as string);
  });
  return result;
}

afterEach(() => {
  if (editor && !editor.isDestroyed) editor.destroy();
  editor = null;
  if (mount) mount.remove();
  mount = null;
});

describe('heading reference auto-sync', () => {
  it('renames a heading and updates the reference target and alias', () => {
    const ed = mountEditor('# 旧标题\n\n正文 [[#旧标题|旧标题]]\n');
    expect(wikilinkTargets(ed)).toEqual(['#旧标题']);

    // 找到第一个 heading 并把 "旧标题" 三字替换为 "新标题"
    let headingFrom = -1;
    let headingTo = -1;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && headingFrom < 0) {
        headingFrom = pos + 1;
        headingTo = pos + node.nodeSize - 1;
      }
    });
    const tr = ed.state.tr.replaceWith(
      headingFrom,
      headingTo,
      ed.schema.text('新标题'),
    );
    ed.view.dispatch(tr);

    expect(wikilinkTargets(ed)).toEqual(['#新标题']);
    expect(serializeMarkdown(ed.state.doc)).toContain('[[#新标题|新标题]]');
  });

  it('keeps child references in sync when a parent heading is renamed', () => {
    const ed = mountEditor('# 第一章\n\n## 概述\n\n[[#第一章›概述|概述]]\n');
    expect(wikilinkTargets(ed)).toEqual(['#第一章›概述']);

    let headingFrom = -1;
    let headingTo = -1;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && headingFrom < 0) {
        headingFrom = pos + 1;
        headingTo = pos + node.nodeSize - 1;
      }
    });
    ed.view.dispatch(ed.state.tr.replaceWith(headingFrom, headingTo, ed.schema.text('第二章')));

    expect(wikilinkTargets(ed)).toEqual(['#第二章›概述']);
  });

  it('does not rewrite an unrelated file wikilink', () => {
    const ed = mountEditor('# 第一章\n\n[[第一章|文件链接]]\n');
    expect(wikilinkTargets(ed)).toEqual(['第一章']);

    let headingFrom = -1;
    let headingTo = -1;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && headingFrom < 0) {
        headingFrom = pos + 1;
        headingTo = pos + node.nodeSize - 1;
      }
    });
    ed.view.dispatch(ed.state.tr.replaceWith(headingFrom, headingTo, ed.schema.text('第二章')));

    expect(wikilinkTargets(ed)).toEqual(['第一章']);
  });

  it('rewrites a child reference when a parent heading is renamed first', () => {
    const ed = mountEditor('# 第一章\n\n## 概述\n\n[[#第一章›概述|概述]]\n');
    // 同时改两个标题：父标题换名，子标题保持不变，验证前缀匹配不串位
    let firstHeading: { from: number; to: number } | null = null;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && !firstHeading) {
        firstHeading = { from: pos + 1, to: pos + node.nodeSize - 1 };
      }
    });
    const h = firstHeading!;
    ed.view.dispatch(ed.state.tr.replaceWith(h.from, h.to, ed.schema.text('第二章')));
    expect(wikilinkTargets(ed)).toEqual(['#第二章›概述']);
  });

  it('one undo restores both the heading and the reference', () => {
    const ed = mountEditor('# 旧标题\n\n[[#旧标题|旧标题]]\n');
    let headingFrom = -1;
    let headingTo = -1;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && headingFrom < 0) {
        headingFrom = pos + 1;
        headingTo = pos + node.nodeSize - 1;
      }
    });
    ed.view.dispatch(ed.state.tr.replaceWith(headingFrom, headingTo, ed.schema.text('新标题')));
    expect(wikilinkTargets(ed)).toEqual(['#新标题']);

    ed.commands.undo();
    expect(wikilinkTargets(ed)).toEqual(['#旧标题']);
  });
});
