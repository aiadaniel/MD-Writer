import { describe, expect, it } from 'vitest';
import { buildEmojiItems } from '../emoji-suggestion';

describe('buildEmojiItems', () => {
  it('returns items for an empty query, grouped by category', () => {
    const items = buildEmojiItems('');
    expect(items.length).toBeGreaterThan(100);
    expect(items.every((item) => item.title.startsWith(':') && item.title.endsWith(':'))).toBe(true);
    expect(new Set(items.map((item) => item.category)).size).toBeGreaterThan(1);
  });

  it('ranks prefix matches before includes matches', () => {
    const items = buildEmojiItems('smile');
    expect(items[0].title).toBe(':smile:');
    expect(items[0].icon).toBe('😄');
    // sweat_smile / smiley 等前缀匹配应排在前面；纯包含的项（如 eyes 含 e）殿后
    const sweatIdx = items.findIndex((item) => item.title === ':sweat_smile:');
    expect(sweatIdx).toBeGreaterThanOrEqual(0);
    expect(items.some((item) => item.title === ':eyes:')).toBe(false);
  });

  it('prefix matches come before includes-only matches', () => {
    const items = buildEmojiItems('e');
    const eyesIdx = items.findIndex((item) => item.title === ':eyes:');
    const heartIdx = items.findIndex((item) => item.title === ':heart:');
    expect(eyesIdx).toBeGreaterThanOrEqual(0);
    expect(heartIdx).toBeGreaterThanOrEqual(0);
    expect(eyesIdx).toBeLessThan(heartIdx);
  });

  it('matches shortcodes with symbols like +1 / -1', () => {
    const items = buildEmojiItems('+1');
    expect(items[0].title).toBe(':+1:');
    expect(items[0].icon).toBe('👍');
  });

  it('returns an empty list for unknown queries', () => {
    expect(buildEmojiItems('zzzz')).toEqual([]);
  });

  it('every item carries an insert command', () => {
    const items = buildEmojiItems('heart');
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(typeof item.command).toBe('function');
    }
  });
});
