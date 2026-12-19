// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  findLinkHref,
  handleEditorLinkClick,
  isExternalHref,
  shouldOpenLink,
} from '../editor-link-click';

vi.mock('../../../../services/tauri/opener', () => ({
  openUrl: vi.fn(() => Promise.resolve()),
}));

const { openUrl } = await import('../../../../services/tauri/opener');

function clickOn(url: string, init: { metaKey?: boolean; ctrlKey?: boolean } = {}): boolean {
  const doc = document.implementation.createHTMLDocument('t');
  const anchor = doc.createElement('a');
  anchor.setAttribute('href', url);
  anchor.textContent = 'link';
  doc.body.appendChild(anchor);
  const event = {
    target: anchor,
    metaKey: init.metaKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
  } as unknown as MouseEvent;
  return handleEditorLinkClick(event);
}

describe('isExternalHref', () => {
  it('accepts http, https and mailto', () => {
    expect(isExternalHref('https://example.com')).toBe(true);
    expect(isExternalHref('http://example.com')).toBe(true);
    expect(isExternalHref('mailto:a@b.com')).toBe(true);
  });

  it('rejects anchors, relative paths and unknown schemes', () => {
    expect(isExternalHref('#section')).toBe(false);
    expect(isExternalHref('./note.md')).toBe(false);
    expect(isExternalHref('javascript:alert(1)')).toBe(false);
    expect(isExternalHref('  ')).toBe(false);
  });
});

describe('shouldOpenLink', () => {
  const base = { href: 'https://example.com', metaKey: false, ctrlKey: false };

  it('requires a modifier', () => {
    expect(shouldOpenLink(base)).toBe(false);
    expect(shouldOpenLink({ ...base, metaKey: true })).toBe(true);
    expect(shouldOpenLink({ ...base, ctrlKey: true })).toBe(true);
  });

  it('never opens non-external hrefs, even with a modifier', () => {
    expect(shouldOpenLink({ ...base, href: '#top', metaKey: true })).toBe(false);
  });
});

describe('findLinkHref', () => {
  it('walks up from a nested span to the anchor', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const anchor = doc.createElement('a');
    anchor.setAttribute('href', 'https://example.com/x');
    const span = doc.createElement('span');
    anchor.appendChild(span);

    expect(findLinkHref(span)).toBe('https://example.com/x');
  });

  it('returns null outside of a link or without href', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const plain = doc.createElement('p');
    expect(findLinkHref(plain)).toBeNull();

    const anchor = doc.createElement('a');
    expect(findLinkHref(anchor)).toBeNull();
  });
});

describe('handleEditorLinkClick · wikilink', () => {
  function clickWikilink(target: string, baseDir?: string) {
    const doc = document.implementation.createHTMLDocument('t');
    const span = doc.createElement('span');
    span.setAttribute('data-wikilink', target);
    doc.body.appendChild(span);

    const opened: string[] = [];
    const handled = handleEditorLinkClick(
      { target: span, metaKey: false, ctrlKey: false } as unknown as MouseEvent,
      (path) => {
        opened.push(path);
      },
      baseDir,
    );
    return { handled, opened };
  }

  it('resolves a relative target against the document directory', () => {
    const { handled, opened } = clickWikilink('./notes/a.md', '/ws/blog');
    expect(handled).toBe(true);
    expect(opened).toEqual(['/ws/blog/notes/a.md']);
  });

  it('keeps the raw target when no baseDir is given', () => {
    const { handled, opened } = clickWikilink('./notes/a.md');
    expect(handled).toBe(true);
    expect(opened).toEqual(['./notes/a.md']);
  });
});

describe('handleEditorLinkClick · heading reference', () => {
  function clickHeadingRef(target: string, init: { metaKey?: boolean; ctrlKey?: boolean } = {}) {
    const doc = document.implementation.createHTMLDocument('t');
    const span = doc.createElement('span');
    span.setAttribute('data-wikilink', target);
    doc.body.appendChild(span);
    const jumped: string[] = [];
    const opened: string[] = [];
    const handled = handleEditorLinkClick(
      {
        target: span,
        metaKey: init.metaKey ?? false,
        ctrlKey: init.ctrlKey ?? false,
      } as unknown as MouseEvent,
      (path) => {
        opened.push(path);
      },
      undefined,
      (refTarget) => {
        jumped.push(refTarget);
      },
    );
    return { handled, jumped, opened };
  }

  it('routes a plain click to the heading jump callback', () => {
    const { handled, jumped, opened } = clickHeadingRef('#第一章›概述');
    expect(handled).toBe(true);
    expect(jumped).toEqual(['#第一章›概述']);
    expect(opened).toEqual([]);
  });

  it('leaves modifier clicks to the wikilink source editor', () => {
    const { handled, jumped, opened } = clickHeadingRef('#第一章', { metaKey: true });
    expect(handled).toBe(false);
    expect(jumped).toEqual([]);
    expect(opened).toEqual([]);
  });

  it('still resolves file wikilinks normally', () => {
    const { handled, jumped, opened } = clickHeadingRef('./notes/a.md');
    expect(handled).toBe(true);
    expect(jumped).toEqual([]);
    expect(opened).toEqual(['./notes/a.md']);
  });
});

describe('handleEditorLinkClick', () => {
  afterEach(() => {
    vi.mocked(openUrl).mockClear();
  });

  it('leaves a plain click to ProseMirror so the caret can be placed', () => {
    expect(clickOn('https://example.com')).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
  });

  it('opens with a modifier', () => {
    expect(clickOn('https://example.com', { metaKey: true })).toBe(true);
    expect(openUrl).toHaveBeenCalledWith('https://example.com');
  });

  it('does not hijack a plain click even in reading mode', () => {
    // 本应用阅读模式仍可编辑，普通单击必须保留给光标定位。
    document.documentElement.classList.add('focus-mode');
    try {
      expect(clickOn('https://example.com')).toBe(false);
      expect(openUrl).not.toHaveBeenCalled();
    } finally {
      document.documentElement.classList.remove('focus-mode');
    }
  });
});
