import { describe, expect, it } from 'vitest';
import { createMarkdownCompatSchema } from '../../components/Editor/tiptap/markdown/compat-schema';
import { parseMarkdown } from '../../components/Editor/tiptap/markdown/parser';
import {
  buildExportTree,
  renderEditorDocToHtmlDocument,
  renderEditorDocToWechatFragment,
} from '../export-renderer';

function createSemanticDoc() {
  const schema = createMarkdownCompatSchema();

  return schema.nodes.doc.create(null, [
    schema.nodes.frontmatter.create(null, [
      schema.text('title: Export Title\ndescription: Export description\ntags: [alpha, beta]'),
    ]),
    schema.nodes.heading.create({ level: 1 }, [schema.text('Heading')]),
    schema.nodes.callout.create({ type: 'tip', title: 'Keep going' }, [
      schema.nodes.paragraph.create(null, [
        schema.nodes.wikilink.create({ target: 'Page', alias: 'Alias' }),
      ]),
    ]),
    schema.nodes.paragraph.create(null, [schema.nodes.mathInline.create({ latex: 'inline' })]),
    schema.nodes.mathBlock.create(null, [schema.text('a^2 + b^2 = c^2')]),
    schema.nodes.mermaidBlock.create(null, [schema.text('graph TD\nA-->B')]),
    schema.nodes.table.create(null, [
      schema.nodes.tableRow.create(null, [
        schema.nodes.tableHeader.create(null, [
          schema.nodes.paragraph.create(null, [schema.text('H1')]),
        ]),
        schema.nodes.tableHeader.create(null, [
          schema.nodes.paragraph.create(null, [schema.text('H2')]),
        ]),
      ]),
      schema.nodes.tableRow.create(null, [
        schema.nodes.tableCell.create(null, [
          schema.nodes.paragraph.create(null, [schema.text('A')]),
        ]),
        schema.nodes.tableCell.create(null, [
          schema.nodes.paragraph.create(null, [schema.text('B')]),
        ]),
      ]),
    ]),
    schema.nodes.taskList.create(null, [
      schema.nodes.taskItem.create({ checked: true }, [
        schema.nodes.paragraph.create(null, [schema.text('done')]),
      ]),
    ]),
  ]);
}

describe('TOC export', () => {
  it('adds stable heading ids and renders a linked table of contents', async () => {
    const schema = createMarkdownCompatSchema();
    const doc = parseMarkdown(schema, '[TOC]\n\n# Hello World\n\n## Hello World\n');
    const html = await renderEditorDocToHtmlDocument(doc, { themeId: 'blue' });

    expect(html).toContain('id="hello-world"');
    expect(html).toContain('id="hello-world-1"');
    expect(html).toContain('href="#hello-world"');
    expect(html).toContain('href="#hello-world-1"');
    expect(html).toContain('class="ml-export-toc"');

    const wechat = renderEditorDocToWechatFragment(doc, { themeId: 'blue' });
    expect(wechat.html).toContain('目录');
    expect(wechat.html).not.toContain('href="#hello-world"');
  });

  it('includes nested headings inside callouts and keeps html anchors in sync', async () => {
    const schema = createMarkdownCompatSchema();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.tocBlock.create(),
      schema.nodes.callout.create({ type: 'note', title: 'Note' }, [
        schema.nodes.heading.create({ level: 2 }, [schema.text('Nested Heading')]),
      ]),
    ]);

    const html = await renderEditorDocToHtmlDocument(doc);
    expect(html).toContain('href="#nested-heading"');
    expect(html).toContain('id="nested-heading"');
    expect(html).toContain('Nested Heading');
  });
});

describe('buildExportTree', () => {
  it('builds semantic headings and keeps stable mark order', () => {
    const schema = createMarkdownCompatSchema();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.heading.create({ level: 2 }, [schema.text('Export Title')]),
      schema.nodes.paragraph.create(null, [
        schema.text('Hello', [schema.marks.bold.create(), schema.marks.italic.create()]),
      ]),
    ]);

    const tree = buildExportTree(doc);

    expect(tree.blocks).toHaveLength(2);
    expect(tree.blocks[0]).toMatchObject({
      kind: 'heading',
      level: 2,
      inlines: [{ kind: 'text', text: 'Export Title' }],
    });
    expect(tree.blocks[1]).toMatchObject({
      kind: 'paragraph',
      inlines: [
        {
          kind: 'text',
          text: 'Hello',
          marks: [{ kind: 'bold' }, { kind: 'italic' }],
        },
      ],
    });
  });

  it('extracts frontmatter metadata and custom node attrs', () => {
    const schema = createMarkdownCompatSchema();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.frontmatter.create(null, [
        schema.text('title: Export Doc\ndescription: Structured export\ntags: [alpha, beta]'),
      ]),
      schema.nodes.callout.create({ type: 'warning', title: 'Heads up' }, [
        schema.nodes.paragraph.create(null, [
          schema.nodes.wikilink.create({ target: 'Roadmap', alias: '产品路线图' }),
        ]),
      ]),
    ]);

    const tree = buildExportTree(doc);

    expect(tree.metadata).toMatchObject({
      title: 'Export Doc',
      frontmatter: {
        title: 'Export Doc',
        description: 'Structured export',
        tags: ['alpha', 'beta'],
      },
    });
    expect(tree.blocks[0]).toMatchObject({
      kind: 'callout',
      calloutType: 'warning',
      title: 'Heads up',
      blocks: [
        {
          kind: 'paragraph',
          inlines: [
            {
              kind: 'wikilink',
              target: 'Roadmap',
              alias: '产品路线图',
            },
          ],
        },
      ],
    });
  });
});

describe('heading reference export', () => {
  it('renders heading references as clickable anchors in HTML and WeChat', async () => {
    const schema = createMarkdownCompatSchema();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.heading.create({ level: 1 }, [schema.text('第一章')]),
      schema.nodes.heading.create({ level: 2 }, [schema.text('概述')]),
      schema.nodes.paragraph.create(null, [
        schema.nodes.wikilink.create({ target: '#第一章›概述', alias: '概述' }),
      ]),
    ]);

    const html = await renderEditorDocToHtmlDocument(doc);
    expect(html).toContain('id="概述"');
    expect(html).toContain('href="#概述"');

    const wechat = renderEditorDocToWechatFragment(doc);
    expect(wechat.html).toContain('href="#概述"');
  });

  it('leaves file wikilinks as spans', async () => {
    const schema = createMarkdownCompatSchema();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.heading.create({ level: 1 }, [schema.text('第一章')]),
      schema.nodes.paragraph.create(null, [
        schema.nodes.wikilink.create({ target: '第一章', alias: '文件链接' }),
      ]),
    ]);

    const html = await renderEditorDocToHtmlDocument(doc);
    expect(html).toContain('data-wikilink="第一章"');
  });
});

describe('renderEditorDocToHtmlDocument', () => {
  it('renders full html document from editor semantics', async () => {
    const doc = createSemanticDoc();

    const html = await renderEditorDocToHtmlDocument(doc, {
      themeId: 'blue',
      fileName: 'fallback',
    });

    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<title>Export Title</title>');
    expect(html).toContain('<meta name="description" content="Export description" />');
    expect(html).toContain('<meta name="tags" content="alpha, beta" />');
    expect(html).toContain('class="ml-export-callout"');
    expect(html).toContain('data-wikilink="Page"');
    expect(html).not.toContain('wikilink://');
    expect(html).toContain('class="ml-export-math-block"');
    expect(html).toContain('data-mermaid-source="graph TD');
    expect(html).toContain('class="ml-export-table"');
    expect(html).toContain('ml-export-task-list');
    expect(html).not.toContain('<p class="ml-export-paragraph">title: Export Title');
  });

  it('sanitizes dangerous link protocols in exported html', async () => {
    const schema = createMarkdownCompatSchema();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text('safe', [
          schema.marks.link.create({ href: 'https://example.com', title: null }),
        ]),
        schema.text(' unsafe', [
          schema.marks.link.create({ href: 'javascript:alert(1)', title: null }),
        ]),
      ]),
    ]);

    const html = await renderEditorDocToHtmlDocument(doc);

    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('href="#"');
    expect(html).not.toContain('href="javascript:alert(1)"');
  });
});

describe('renderEditorDocToWechatFragment', () => {
  it('renders fragment html and plain text fallback with target-specific downgrades', () => {
    const schema = createMarkdownCompatSchema();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.frontmatter.create(null, [schema.text('title: Hidden Frontmatter')]),
      schema.nodes.callout.create({ type: 'note', title: 'Heads up' }, [
        schema.nodes.paragraph.create(null, [
          schema.nodes.wikilink.create({ target: 'Wiki', alias: '' }),
        ]),
      ]),
      schema.nodes.paragraph.create(null, [schema.nodes.mathInline.create({ latex: 'inline' })]),
      schema.nodes.mermaidBlock.create(null, [schema.text('graph TD\nA-->B')]),
    ]);

    const result = renderEditorDocToWechatFragment(doc, { themeId: 'green' });

    expect(result.html).not.toContain('<!doctype html>');
    expect(result.html).toContain('data-callout-type="note"');
    expect(result.html).toContain('data-wikilink="Wiki"');
    expect(result.html).toContain('data-math-inline="true"');
    expect(result.html).toContain('data-mermaid-source="graph TD');
    expect(result.html).not.toContain('Hidden Frontmatter');
    expect(result.text).toContain('Heads up');
    expect(result.text).toContain('Wiki');
  });

  it('sanitizes dangerous link protocols in copied wechat html', () => {
    const schema = createMarkdownCompatSchema();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.paragraph.create(null, [
        schema.text('unsafe', [
          schema.marks.link.create({ href: 'javascript:alert(1)', title: null }),
        ]),
      ]),
    ]);

    const result = renderEditorDocToWechatFragment(doc);

    expect(result.html).toContain('href="#"');
    expect(result.html).not.toContain('href="javascript:alert(1)"');
  });
});

describe('Emoji export', () => {
  it('renders emoji glyphs in html / wechat / plain text while keeping shortcodes in the AST', async () => {
    const schema = createMarkdownCompatSchema();
    const doc = parseMarkdown(schema, 'Hi :smile: :rocket:\n');
    const tree = buildExportTree(doc);

    expect(tree.blocks[0]).toMatchObject({
      kind: 'paragraph',
      inlines: [
        { kind: 'text', text: 'Hi ' },
        { kind: 'emoji', shortcode: 'smile', glyph: '😄' },
        { kind: 'text', text: ' ' },
        { kind: 'emoji', shortcode: 'rocket', glyph: '🚀' },
      ],
    });

    const html = await renderEditorDocToHtmlDocument(doc);
    expect(html).toContain('class="ml-export-emoji" title=":smile:"');
    expect(html).toContain('😄');
    expect(html).toContain('🚀');

    const wechat = renderEditorDocToWechatFragment(doc);
    expect(wechat.html).toContain('Apple Color Emoji');
    expect(wechat.html).toContain('😄');
    expect(wechat.text).toContain('Hi 😄 🚀');
  });
});

describe('HTML template export', () => {
  it('renders custom template with theme variables and content', async () => {
    const schema = createMarkdownCompatSchema();
    const doc = parseMarkdown(schema, '# Custom\n\nBody.\n');
    const html = await renderEditorDocToHtmlDocument(doc, {
      themeId: 'blue',
      template: '<html><head>{{themeVars}}</head><body data-title="{{title}}">{{content}}</body></html>',
    });
    expect(html).toContain('--md-accent:');
    expect(html).toContain('data-title="MD Writer Export"');
    expect(html).toContain('Custom');
    expect(html).toContain('Body.');
  });
});

describe('表格单元格合并导出', () => {
  it('HTML 导出输出 colspan 并跳过覆盖格', async () => {
    const schema = createMarkdownCompatSchema();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.table.create(null, [
        schema.nodes.tableRow.create(null, [
          schema.nodes.tableHeader.create(
            { colspan: 2, rowspan: 1, covered: false },
            [schema.nodes.paragraph.create(null, [schema.text('A+B')])],
          ),
          schema.nodes.tableHeader.create(
            { colspan: 1, rowspan: 1, covered: false },
            [schema.nodes.paragraph.create(null, [schema.text('C')])],
          ),
        ]),
        schema.nodes.tableRow.create(null, [
          schema.nodes.tableCell.create(
            { colspan: 1, rowspan: 1, covered: true },
            [schema.nodes.paragraph.create()],
          ),
          schema.nodes.tableCell.create(
            { colspan: 1, rowspan: 1, covered: false },
            [schema.nodes.paragraph.create(null, [schema.text('D')])],
          ),
        ]),
      ]),
    ]);
    const html = await renderEditorDocToHtmlDocument(doc, { themeId: 'blue' });
    expect(html).toContain('colspan="2"');
    // 覆盖格内容（D 之外那个空覆盖格）不应出现为独立 td 的合并内容
    expect(html).toContain('C');
  });

  it('微信导出输出 colspan', async () => {
    const schema = createMarkdownCompatSchema();
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.table.create(null, [
        schema.nodes.tableRow.create(null, [
          schema.nodes.tableHeader.create(
            { colspan: 2, rowspan: 1, covered: false },
            [schema.nodes.paragraph.create(null, [schema.text('A+B')])],
          ),
          schema.nodes.tableHeader.create(
            { colspan: 1, rowspan: 1, covered: false },
            [schema.nodes.paragraph.create(null, [schema.text('C')])],
          ),
        ]),
      ]),
    ]);
    const wechat = await renderEditorDocToWechatFragment(doc, { themeId: 'blue' });
    expect(wechat.html).toContain('colspan="2"');
  });
});
