// @vitest-environment happy-dom
/**
 * 回归：打开「已解析」文档时，pending 机制不得改写正文、更不得打断事务。
 *
 * 真实故障（打开含目录的长文档 → 文档整篇空白）：
 *   目录条目形如 `- [1. 标题](#ep1)`，解析后是
 *     bulletList > listItem > paragraph(link)
 *   段落的 textContent 以「1. 」开头（链接文本），markdownInput 插件的
 *   pending 检测把它当成「用户刚输入的列表标记」，于是给这个段落再包一层
 *   listItem——列表项里不允许再套 listItem，ProseMirror 打出：
 *
 *     TransformError: Invalid content for node listItem
 *
 *   异常从 appendTransaction 冒泡，整篇替换事务被打回 → 文档保持空白。
 *   同一次打开里，表格单元格的光标修正逻辑还会用 newDoc 的路径去走 oldDoc，
 *   越界抛出：
 *
 *     RangeError: Index N out of range
 *
 * 本文件锁住三条不变量：
 *   1. 打开含目录 / 表格的文档不抛异常，内容一字不少；
 *   2. 目录里的「1. 标题」「# 标题」不被当成列表 / 标题标记改写；
 *   3. 在列表项内继续输入列表标记不再抛 TransformError（不再吞掉输入）。
 *
 * pending 作用域的纯函数级回归见 markdown-input.spec.ts / markdown-input-ime.spec.ts。
 */
import { Editor, getSchema } from '@tiptap/core';
import { ref } from 'vue';
import { describe, expect, it } from 'vitest';

import { createEditorExtensions } from '../../editor-extensions';
import type { SlashMenuController } from '../../editor-extensions';
import type { SlashCommandItem } from '../slash-commands';
import { parseMarkdown } from '../../markdown/parser';

function makeExtensions() {
  return createEditorExtensions({
    slashMenuRef: ref<SlashMenuController | null>(null),
    slashMenuItems: ref<SlashCommandItem[]>([]),
    slashMenuCommand: ref<(item: SlashCommandItem) => void>(() => {}),
  });
}

/**
 * 走「打开文件」的真实路径：先按 Markdown 解析，再整篇替换进编辑器。
 * 整篇替换会触发 appendTransaction 与插件 view 的 update —— 两个 bug 都在这里炸。
 */
function openMarkdown(md: string): Editor {
  const extensions = makeExtensions();
  const schema = getSchema(extensions);
  const parsed = parseMarkdown(schema, md);

  const editor = new Editor({ extensions });
  editor.commands.setContent(parsed.toJSON() as unknown as Record<string, unknown>);
  return editor;
}

/** 逐字符输入（走真实 handleTextInput 路径，input rules 在这里触发）。 */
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

describe('打开已解析文档：pending 机制不得改写正文 / 打断事务', () => {
  it('打开含目录（链接文本以「1. 」开头）的文档：不抛异常，目录原样保留', () => {
    const md = [
      '# 目录',
      '',
      '- [1. 第一集](#ep1) — 描述一',
      '- [2. 第二集](#ep2) — 描述二',
      '',
      '正文段落。',
      '',
    ].join('\n');

    const ed = openMarkdown(md);
    try {
      // 文档非空：整篇替换没有被打回。
      expect(ed.state.doc.textContent.length).toBeGreaterThan(0);
      expect(ed.state.doc.textContent).toContain('第一集');

      // 目录仍是列表：没有被二次包成 listItem（那会抛 TransformError）。
      let listCount = 0;
      ed.state.doc.descendants((node) => {
        if (node.type.name === 'bulletList') listCount += 1;
        return true;
      });
      expect(listCount).toBe(1);

      // 链接 mark 还在。
      let linkCount = 0;
      ed.state.doc.descendants((node) => {
        node.marks.forEach((mark) => {
          if (mark.type.name === 'link') linkCount += 1;
        });
        return true;
      });
      expect(linkCount).toBe(2);
    } finally {
      ed.destroy();
    }
  });

  it('打开含表格的文档：不抛 RangeError，表格内容完整', () => {
    const md = ['| A | B |', '| --- | --- |', '| 1 | 2 |', ''].join('\n');

    const ed = openMarkdown(md);
    try {
      expect(ed.state.doc.textContent).toContain('A');
      expect(ed.state.doc.textContent).toContain('2');

      let tableCount = 0;
      ed.state.doc.descendants((node) => {
        if (node.type.name === 'table') tableCount += 1;
        return true;
      });
      expect(tableCount).toBe(1);
    } finally {
      ed.destroy();
    }
  });

  it('目录里以「# 」开头的链接文本不被当成标题标记改写', () => {
    const md = ['- [# 一级标题](#h1) — 说明', ''].join('\n');

    const ed = openMarkdown(md);
    try {
      // 仍然是列表项里的段落，不是 heading。
      let headingCount = 0;
      ed.state.doc.descendants((node) => {
        if (node.type.name === 'heading') headingCount += 1;
        return true;
      });
      expect(headingCount).toBe(0);
      expect(ed.state.doc.textContent).toContain('# 一级标题');
    } finally {
      ed.destroy();
    }
  });

  it('在列表项内继续输入列表标记：不再抛 TransformError，输入不丢', () => {
    const extensions = makeExtensions();
    const ed = new Editor({ extensions, content: '<p></p>' });
    try {
      typeText(ed, '- 第一项');
      expect(ed.state.doc.firstChild!.type.name).toBe('bulletList');

      // 在列表项内接着敲列表标记：旧实现会抛
      // TransformError: Invalid content for node listItem（这次输入被吞掉）。
      ed.commands.setTextSelection(3);
      expect(() => typeText(ed, '- 第二项')).not.toThrow();

      // 输入没有丢：文字仍在文档里。
      expect(ed.state.doc.textContent).toContain('第二项');
    } finally {
      ed.destroy();
    }
  });
});
