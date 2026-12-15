import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeCommandMock = vi.hoisted(() => vi.fn());
const imagebedFetchMock = vi.hoisted(() => vi.fn());

vi.mock('../client', () => ({
  invokeCommand: invokeCommandMock,
}));

vi.mock('../imagebed', () => ({
  imagebedFetchImage: imagebedFetchMock,
}));

describe('fetchImageForDisplay', () => {
  beforeEach(() => {
    invokeCommandMock.mockReset();
    imagebedFetchMock.mockReset();
  });

  it('公开 URL 匿名抓取成功时不走图床凭据', async () => {
    invokeCommandMock.mockResolvedValueOnce('data:image/png;base64,AAA');

    const { fetchImageForDisplay } = await import('../document');
    await expect(fetchImageForDisplay('https://cdn.example.com/a.png')).resolves.toBe(
      'data:image/png;base64,AAA',
    );
    expect(imagebedFetchMock).not.toHaveBeenCalled();
  });

  it('匿名抓取失败（私有桶 403）时回退到带凭据的图床抓取', async () => {
    invokeCommandMock.mockRejectedValueOnce(new Error('HTTP 错误: 403'));
    imagebedFetchMock.mockResolvedValueOnce('data:image/png;base64,BBB');

    const { fetchImageForDisplay } = await import('../document');
    await expect(
      fetchImageForDisplay('https://minio2.example.com/bucket/key/a.png'),
    ).resolves.toBe('data:image/png;base64,BBB');
    expect(imagebedFetchMock).toHaveBeenCalledWith('https://minio2.example.com/bucket/key/a.png');
  });

  it('两条链路都失败时返回原始 src 由调用方降级', async () => {
    invokeCommandMock.mockRejectedValueOnce(new Error('HTTP 错误: 403'));
    imagebedFetchMock.mockRejectedValueOnce(new Error('该 URL 不属于任何已启用的图床 Provider'));

    const { fetchImageForDisplay } = await import('../document');
    await expect(
      fetchImageForDisplay('https://example.com/c.png'),
    ).resolves.toBe('https://example.com/c.png');
  });
});
