import { describe, expect, it } from 'vitest';
import {
  buildHeadingRefPaths,
  decodeHeadingRefAlias,
  decodeHeadingRefPath,
  encodeHeadingRefAlias,
  encodeHeadingRefPath,
  findHeadingRefPath,
  isHeadingRefTarget,
} from '../heading-ref';

describe('heading reference path utils', () => {
  it('detects heading ref targets', () => {
    expect(isHeadingRefTarget('#第一章')).toBe(true);
    expect(isHeadingRefTarget('#')).toBe(false);
    expect(isHeadingRefTarget('Roadmap')).toBe(false);
    expect(isHeadingRefTarget('./a.md#x')).toBe(false);
  });

  it('round-trips a simple hierarchical path', () => {
    const segments = [
      { text: '第一章', occurrence: 1 },
      { text: '1.1 概述', occurrence: 1 },
    ];
    const target = encodeHeadingRefPath(segments);
    expect(target).toBe('#第一章›1.1 概述');
    expect(decodeHeadingRefPath(target)).toEqual(segments);
  });

  it('escapes pipe, bracket, percent, separator, backslash and at sign', () => {
    const segments = [
      { text: 'A|B]C%D', occurrence: 1 },
      { text: 'x›y\\z@1', occurrence: 2 },
    ];
    const target = encodeHeadingRefPath(segments);
    expect(target).not.toContain('|');
    expect(target).not.toContain(']');
    expect(decodeHeadingRefPath(target)).toEqual(segments);
  });

  it('does not treat an escaped @ or a non-numeric @ as an occurrence marker', () => {
    const segments = [{ text: '邮箱@示例', occurrence: 1 }];
    expect(decodeHeadingRefPath(encodeHeadingRefPath(segments))).toEqual(segments);
    expect(decodeHeadingRefPath('#版本@v1')).toEqual([{ text: '版本@v1', occurrence: 1 }]);
  });

  it('rejects malformed occurrence markers', () => {
    expect(decodeHeadingRefPath('#概述@0')).toBeNull();
    // @-1 不符合「@数字」格式，按普通文字保留（标题里可以合法包含 @-）
    expect(decodeHeadingRefPath('#概述@-1')).toEqual([{ text: '概述@-1', occurrence: 1 }]);
  });

  it('round-trips aliases', () => {
    expect(encodeHeadingRefAlias('A|B]C')).toBe('A%7CB%5DC');
    expect(decodeHeadingRefAlias(encodeHeadingRefAlias('100% | ok'))).toBe('100% | ok');
  });

  it('builds paths with indentation hierarchy and duplicate numbering', () => {
    const paths = buildHeadingRefPaths([
      { pos: 1, level: 1, text: '第一章' },
      { pos: 2, level: 2, text: '概述' },
      { pos: 3, level: 2, text: '概述' },
      { pos: 4, level: 1, text: '第二章' },
      { pos: 5, level: 2, text: '概述' },
    ]);

    expect(paths.map((path) => path.target)).toEqual([
      '#第一章',
      '#第一章›概述',
      '#第一章›概述@2',
      '#第二章',
      '#第二章›概述',
    ]);
    expect(paths.map((path) => path.segments.length)).toEqual([1, 2, 2, 1, 2]);
  });

  it('finds a heading by full path and falls back when hierarchy changed', () => {
    const paths = buildHeadingRefPaths([
      { pos: 1, level: 1, text: '第一章' },
      { pos: 2, level: 2, text: '概述' },
    ]);

    expect(findHeadingRefPath('#第一章›概述', paths)?.pos).toBe(2);
    // 标题被提升层级后，完整路径失配，但末段文字仍可定位
    expect(findHeadingRefPath('#旧章节›概述', paths)?.pos).toBe(2);
    expect(findHeadingRefPath('#不存在的标题', paths)).toBeNull();
  });
});
