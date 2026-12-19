import { describe, expect, it } from 'vitest';
import {
  findWikilinkSourceInText,
  parseWikilinkSource,
} from '../wikilink-source';

describe('parseWikilinkSource', () => {
  it('parses a complete source text', () => {
    expect(parseWikilinkSource('[[目标|显示]]')).toEqual({ target: '目标', alias: '显示' });
    expect(parseWikilinkSource('前缀 [[目标]]')).toBeNull();
  });
});

describe('findWikilinkSourceInText', () => {
  it('finds a wikilink surrounded by other text', () => {
    expect(findWikilinkSourceInText('前缀 [[目标|显示]] 后缀')).toEqual({
      target: '目标',
      alias: '显示',
      from: 3,
      to: 12,
    });
  });

  it('keeps the offsets in unicode characters', () => {
    const result = findWikilinkSourceInText('中文前缀[[笔记]]');
    expect(result?.from).toBe(4);
    expect(result?.to).toBe(10);
  });

  it('returns null for malformed or empty links', () => {
    expect(findWikilinkSourceInText('[[ ]]')).toBeNull();
    expect(findWikilinkSourceInText('[[未闭合')).toBeNull();
    expect(findWikilinkSourceInText('普通文本')).toBeNull();
  });
});
