import { describe, it, expect, beforeEach } from 'vitest';
import { wikilinkResolver } from '../wikilink-resolver';

describe('WikilinkResolver', () => {
  beforeEach(() => {
    wikilinkResolver.clear();
  });

  describe('buildFromTree', () => {
    it('builds index from flat file list', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/My Page.md', children: null },
        { is_dir: false, is_md: true, path: '/root/Other.md', children: null },
        { is_dir: false, is_md: false, path: '/root/image.png', children: null },
      ]);

      expect(wikilinkResolver.size).toBe(2);
    });

    it('recursively collects from nested directories', () => {
      wikilinkResolver.buildFromTree([
        {
          is_dir: true,
          is_md: false,
          path: '/root/sub',
          children: [
            { is_dir: false, is_md: true, path: '/root/sub/Nested.md', children: null },
          ],
        },
        { is_dir: false, is_md: true, path: '/root/Top.md', children: null },
      ]);

      expect(wikilinkResolver.size).toBe(2);
    });

    it('skips non-markdown files', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: false, path: '/root/file.txt', children: null },
        { is_dir: false, is_md: false, path: '/root/code.ts', children: null },
      ]);

      expect(wikilinkResolver.size).toBe(0);
    });
  });

  describe('resolve', () => {
    it('resolves by exact basename match', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/My Page.md', children: null },
      ]);

      expect(wikilinkResolver.resolve('My Page')).toBe('/root/My Page.md');
    });

    it('resolves target with .md extension', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/LLM专题.md', children: null },
      ]);

      expect(wikilinkResolver.resolve('LLM专题.md')).toBe('/root/LLM专题.md');
    });

    it('resolves target with .markdown extension', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/My Page.markdown', children: null },
      ]);

      expect(wikilinkResolver.resolve('My Page.markdown')).toBe('/root/My Page.markdown');
    });

    it('returns null for unmatched basename', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/Existing.md', children: null },
      ]);

      expect(wikilinkResolver.resolve('Missing Page')).toBeNull();
    });

    it('returns null for empty target', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/Page.md', children: null },
      ]);

      expect(wikilinkResolver.resolve('')).toBeNull();
      expect(wikilinkResolver.resolve('   ')).toBeNull();
    });

    it('passes through relative paths', () => {
      expect(wikilinkResolver.resolve('./Other.md')).toBe('./Other.md');
      expect(wikilinkResolver.resolve('../sibling.md')).toBe('../sibling.md');
    });

    it('passes through absolute paths', () => {
      expect(wikilinkResolver.resolve('/absolute/path.md')).toBe('/absolute/path.md');
    });

    it('passes through paths containing slashes', () => {
      expect(wikilinkResolver.resolve('sub/Page.md')).toBe('sub/Page.md');
    });

    it('is case-sensitive for basename matching', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/My Page.md', children: null },
      ]);

      expect(wikilinkResolver.resolve('My Page')).toBe('/root/My Page.md');
      expect(wikilinkResolver.resolve('my page')).toBeNull();
    });

    it('resolves relative targets against baseDir when provided', () => {
      expect(wikilinkResolver.resolve('./a.md', '/ws/blog')).toBe('/ws/blog/a.md');
      expect(wikilinkResolver.resolve('./notes/a.md', '/ws/blog')).toBe('/ws/blog/notes/a.md');
      expect(wikilinkResolver.resolve('../a.md', '/ws/blog')).toBe('/ws/a.md');
      expect(wikilinkResolver.resolve('notes/a.md', '/ws/blog')).toBe('/ws/blog/notes/a.md');
    });

    it('keeps absolute targets untouched even with baseDir', () => {
      expect(wikilinkResolver.resolve('/absolute/path.md', '/ws/blog')).toBe('/absolute/path.md');
    });

    it('still matches basenames when baseDir is provided', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/My Page.md', children: null },
      ]);

      expect(wikilinkResolver.resolve('My Page', '/ws/blog')).toBe('/root/My Page.md');
    });

    it('returns null when index is empty', () => {
      expect(wikilinkResolver.resolve('Any Page')).toBeNull();
    });
  });

  describe('resolveWithCandidates', () => {
    it('keeps the legacy resolve() behavior for duplicate basenames', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/a/Page.md', children: null },
        { is_dir: false, is_md: true, path: '/root/b/Page.md', children: null },
      ]);

      expect(wikilinkResolver.resolve('Page')).toBe('/root/b/Page.md');
      expect(wikilinkResolver.candidatesFor('Page')).toEqual(['/root/a/Page.md', '/root/b/Page.md']);
    });

    it('prefers the candidate in the source directory', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/a/Page.md', children: null },
        { is_dir: false, is_md: true, path: '/root/b/Page.md', children: null },
      ]);

      expect(wikilinkResolver.resolveWithCandidates('Page', '/root/b/Note.md')).toBe(
        '/root/b/Page.md',
      );
    });

    it('falls back to shallowest path for cross-directory duplicates', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/deep/nested/Page.md', children: null },
        { is_dir: false, is_md: true, path: '/root/Page.md', children: null },
      ]);

      expect(wikilinkResolver.resolveWithCandidates('Page', '/root/other/Note.md')).toBe(
        '/root/Page.md',
      );
    });

    it('returns null for unresolved targets', () => {
      expect(wikilinkResolver.resolveWithCandidates('Missing')).toBeNull();
    });
  });

  describe('clear', () => {
    it('clears the index', () => {
      wikilinkResolver.buildFromTree([
        { is_dir: false, is_md: true, path: '/root/Page.md', children: null },
      ]);

      expect(wikilinkResolver.size).toBe(1);

      wikilinkResolver.clear();

      expect(wikilinkResolver.size).toBe(0);
      expect(wikilinkResolver.resolve('Page')).toBeNull();
    });
  });
});
