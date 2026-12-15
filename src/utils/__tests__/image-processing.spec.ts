import { describe, it, expect } from 'vitest';
import { validateImage } from '../image-processing';

describe('validateImage', () => {
  const limits = {
    allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'],
    maxSizeMb: 10,
  };

  it('白名单格式通过', () => {
    const file = new File([new Uint8Array(100)], 'test.png', { type: 'image/png' });
    expect(validateImage(file, limits)).toEqual({ valid: true });
  });

  it('非白名单格式拒绝', () => {
    const file = new File([new Uint8Array(100)], 'test.bmp', { type: 'image/bmp' });
    const result = validateImage(file, limits);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('不支持的图片格式');
  });

  it('超过大小上限拒绝', () => {
    const file = new File([new Uint8Array(11 * 1024 * 1024)], 'big.png', { type: 'image/png' });
    const result = validateImage(file, limits);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('图片过大');
  });

  it('恰好等于上限通过', () => {
    const file = new File([new Uint8Array(10 * 1024 * 1024)], 'exact.png', { type: 'image/png' });
    expect(validateImage(file, limits)).toEqual({ valid: true });
  });

  it('SVG 通过校验', () => {
    const file = new File(['<svg></svg>'], 'icon.svg', { type: 'image/svg+xml' });
    expect(validateImage(file, limits)).toEqual({ valid: true });
  });

  it('GIF 通过校验', () => {
    const file = new File([new Uint8Array(100)], 'anim.gif', { type: 'image/gif' });
    expect(validateImage(file, limits)).toEqual({ valid: true });
  });

  it('空 MIME 类型拒绝', () => {
    const file = new File([new Uint8Array(100)], 'unknown');
    const result = validateImage(file, limits);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('未知');
  });
});
