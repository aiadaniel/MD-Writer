import { describe, it, expect } from 'vitest';
import {
  sanitizeKeySegment,
  normalizeKeyPrefix,
  documentBaseName,
  buildObjectKey,
  nextAvailableKey,
} from '../imagebed-object-key';

describe('sanitizeKeySegment', () => {
  it('保留中文与空格', () => {
    expect(sanitizeKeySegment('项目计划')).toBe('项目计划');
    expect(sanitizeKeySegment('my document')).toBe('my document');
  });

  it('去掉路径分隔符', () => {
    expect(sanitizeKeySegment('a/b\\c')).toBe('abc');
    expect(sanitizeKeySegment('../etc/passwd')).toBe('etcpasswd');
  });

  it('去掉控制字符', () => {
    expect(sanitizeKeySegment('a\x00b\x1fc')).toBe('abc');
  });

  it('去掉 .. 段', () => {
    expect(sanitizeKeySegment('..')).toBe('');
    expect(sanitizeKeySegment('a..b')).toBe('ab');
  });

  it('空串返回空串', () => {
    expect(sanitizeKeySegment('')).toBe('');
  });
});

describe('normalizeKeyPrefix', () => {
  it('默认值 md-writer', () => {
    expect(normalizeKeyPrefix('')).toBe('md-writer');
    expect(normalizeKeyPrefix('   ')).toBe('md-writer');
  });

  it('去除首尾斜杠', () => {
    expect(normalizeKeyPrefix('/blog/')).toBe('blog');
    expect(normalizeKeyPrefix('  notes/2026  ')).toBe('notes/2026');
  });

  it('允许多级前缀', () => {
    expect(normalizeKeyPrefix('notes/2026')).toBe('notes/2026');
    expect(normalizeKeyPrefix('blog/images/2026')).toBe('blog/images/2026');
  });

  it('过滤空段', () => {
    expect(normalizeKeyPrefix('a//b')).toBe('a/b');
    expect(normalizeKeyPrefix('a/ /b')).toBe('a/b');
  });

  it('禁止 .. 段', () => {
    expect(normalizeKeyPrefix('..')).toBe('md-writer');
    expect(normalizeKeyPrefix('a/../b')).toBe('a/b');
  });
});

describe('documentBaseName', () => {
  it('去掉 .md 后缀', () => {
    expect(documentBaseName('/path/to/文档.md')).toBe('文档');
  });

  it('去掉 .markdown 后缀', () => {
    expect(documentBaseName('/path/to/文档.markdown')).toBe('文档');
  });

  it('无后缀保留原名', () => {
    expect(documentBaseName('/path/to/README')).toBe('README');
  });

  it('未保存文档返回未命名文档', () => {
    expect(documentBaseName(null)).toBe('未命名文档');
    expect(documentBaseName(undefined)).toBe('未命名文档');
    expect(documentBaseName('')).toBe('未命名文档');
  });
});

describe('buildObjectKey', () => {
  it('默认前缀 + 已保存文档', () => {
    expect(buildObjectKey('/path/to/项目计划.md', '架构图.png')).toBe(
      'md-writer/项目计划/架构图.png',
    );
  });

  it('自定义多级前缀', () => {
    expect(buildObjectKey('/path/to/notes.md', 'img.png', 'notes/2026')).toBe(
      'notes/2026/notes/img.png',
    );
  });

  it('未保存文档', () => {
    expect(buildObjectKey(null, 'pasted-123.png')).toBe('md-writer/未命名文档/pasted-123.png');
  });

  it('空文件名回退到 sanitize', () => {
    expect(buildObjectKey('/a/b.md', '')).toBe('md-writer/b/');
  });

  it('特殊字符被清理', () => {
    expect(buildObjectKey('/a/b.md', 'a/b\\c.png')).toBe('md-writer/b/abc.png');
  });
});

describe('nextAvailableKey', () => {
  it('无冲突返回原 key', () => {
    expect(nextAvailableKey(new Set(), 'md-writer/doc/img.png')).toBe('md-writer/doc/img.png');
  });

  it('追加 -2', () => {
    const existing = new Set(['md-writer/doc/img.png']);
    expect(nextAvailableKey(existing, 'md-writer/doc/img.png')).toBe('md-writer/doc/img-2.png');
  });

  it('追加 -3 当 -2 也冲突', () => {
    const existing = new Set(['md-writer/doc/img.png', 'md-writer/doc/img-2.png']);
    expect(nextAvailableKey(existing, 'md-writer/doc/img.png')).toBe('md-writer/doc/img-3.png');
  });

  it('无后缀文件名', () => {
    const existing = new Set(['md-writer/doc/README']);
    expect(nextAvailableKey(existing, 'md-writer/doc/README')).toBe('md-writer/doc/README-2');
  });

  it('100 个同名冲突时返回时间戳', () => {
    const existing = new Set(
      Array.from({ length: 100 }, (_, i) =>
        i === 0 ? 'md-writer/doc/img.png' : `md-writer/doc/img-${i}.png`,
      ),
    );
    const result = nextAvailableKey(existing, 'md-writer/doc/img.png');
    expect(result).toMatch(/^md-writer\/doc\/img-\d+\.png$/);
    expect(result).not.toBe('md-writer/doc/img.png');
  });
});
