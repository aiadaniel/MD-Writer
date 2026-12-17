// @vitest-environment happy-dom
/**
 * 统一图片插入调度器（editor-image-upload.ts）测试。
 *
 * 覆盖 PR4 验收矩阵：图床开/关分支、未保存文档直传、上传失败不自动回退本地、
 * 多图逐张上传与部分失败汇总、同名去重、自定义 keyPrefix、
 * 远程 URL + #width=&height= fragment 拼接（含带 query 参数的 CDN 签名 URL）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const mocks = vi.hoisted(() => ({
  imagebedUpload: vi.fn(),
  imagebedListRecords: vi.fn(),
  insertImageAtCoords: vi.fn(),
  validateImage: vi.fn(),
  compressImage: vi.fn(),
}));

vi.mock('../../../../services/tauri/imagebed', () => ({
  imagebedUpload: mocks.imagebedUpload,
  imagebedListRecords: mocks.imagebedListRecords,
}));

vi.mock('../../../../utils/image-processing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../utils/image-processing')>();
  return {
    ...actual,
    validateImage: mocks.validateImage,
    compressImage: mocks.compressImage,
  };
});

vi.mock('../editor-image-tree-drop', () => ({
  insertImageAtCoords: mocks.insertImageAtCoords,
}));

import { insertImages } from '../editor-image-upload';
import { useImagebedConfigStore } from '../../../../stores/imagebedConfig';
import { useFileStore } from '../../../../stores/file';

const ALLOWED_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];

/** 捕获 image-paste-warning 事件的回调列表。 */
function captureWarnings(): string[] {
  const warnings: string[] = [];
  const handler = (event: Event) => {
    warnings.push((event as CustomEvent<string>).detail);
  };
  window.addEventListener('image-paste-warning', handler);
  return warnings;
}

function makeImageFile(name: string, type = 'image/png', size = 1024): File {
  return new File([new Uint8Array(size)], name, { type });
}

/** 初始化图床 store：总开关、Provider 列表与全局参数。 */
function setupImagebed(
  options: {
    enabled?: boolean;
    providerIds?: string[];
    keyPrefix?: string;
  } = {},
): void {
  const store = useImagebedConfigStore();
  const providerIds = options.providerIds ?? ['minio-1'];
  store.config = {
    configVersion: 2,
    global: {
      enabled: options.enabled ?? true,
      keyPrefix: options.keyPrefix ?? 'md-writer',
      maxSizeMb: 10,
      maxDimension: 2560,
      compressEnabled: true,
      quality: 0.85,
      allowedMimeTypes: ALLOWED_MIMES,
      convertToWebP: false,
      allowLocalEndpoint: false,
      defaultProviderId: providerIds[0],
    },
    providers: providerIds.map((id) => ({
      id,
      presetId: 'minio',
      name: 'MinIO',
      kind: 's3' as const,
      enabled: true,
      s3: {
        presetId: 'minio',
        scheme: 'http',
        endpoint: 'localhost:9000',
        bucket: 'test',
        region: 'us-east-1',
        accessKeyId: 'AK',
        secretAccessKey: '',
        pathStyle: true,
        signingService: 's3',
        payloadHashMode: 'sha256',
        publicUrlTemplate: '{scheme}://{endpoint}/{bucket}/{key}',
      },
      http: {
        uploadUrl: '',
        method: 'POST',
        fileField: 'file',
        bodyFormat: 'multipart',
        urlJsonPath: '',
        headers: [],
        extraFields: [],
      },
    })),
  };
}

/** 设置当前文档路径（null 表示未保存）。 */
function setDocumentPath(path: string | null): void {
  useFileStore().currentFile.path = path;
}

/** 默认的校验/压缩 mock 行为：校验通过 + 压缩返回 800×600。 */
function defaultImageProcessingMocks(): void {
  mocks.validateImage.mockImplementation(() => ({ valid: true }));
  mocks.compressImage.mockImplementation(async () => ({
    blob: new Blob([new Uint8Array(2048)], { type: 'image/png' }),
    width: 800,
    height: 600,
    mimeType: 'image/png',
  }));
}

/** 默认上传 mock：URL 按对象键拼出。 */
function defaultUploadMock(): void {
  mocks.imagebedUpload.mockImplementation(async (request: { objectKey: string }) => ({
    url: `https://cdn.example.com/${request.objectKey}`,
    key: request.objectKey,
    providerId: 'minio-1',
    size: 2048,
    mimeType: 'image/png',
    sha256: 'a'.repeat(64),
  }));
}

describe('insertImages 统一调度器', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.imagebedUpload.mockReset();
    mocks.imagebedListRecords.mockReset();
    mocks.insertImageAtCoords.mockReset();
    mocks.validateImage.mockReset();
    mocks.compressImage.mockReset();
    mocks.insertImageAtCoords.mockReturnValue(true);
    mocks.imagebedListRecords.mockResolvedValue([]);
    defaultImageProcessingMocks();
    defaultUploadMock();
  });

  it('图床未启用：返回 false，不上传不插入（本地链路由调用方处理）', async () => {
    setupImagebed({ enabled: false });
    setDocumentPath('/docs/项目计划.md');

    const warnings = captureWarnings();
    const ok = await insertImages([makeImageFile('a.png')], {} as never, null);

    expect(ok).toBe(false);
    expect(mocks.imagebedUpload).not.toHaveBeenCalled();
    expect(mocks.insertImageAtCoords).not.toHaveBeenCalled();
    expect(warnings).toHaveLength(0);
  });

  it('总开关开但所有 Provider 停用：返回 false，不上传', async () => {
    setupImagebed({ providerIds: ['minio-1'] });
    // 停用唯一 Provider → isImagebedUsable 为假，调度器直接返回 false，
    // 本地链路由调用方（paste/drop）处理；「未配置 Provider」警告分支为防御性兜底。
    useImagebedConfigStore().config.providers[0]!.enabled = false;
    setDocumentPath('/docs/项目计划.md');

    const ok = await insertImages([makeImageFile('a.png')], {} as never, null);

    expect(ok).toBe(false);
    expect(mocks.imagebedUpload).not.toHaveBeenCalled();
  });

  it('图床开 + 未保存文档：直接上传，对象键落在「未命名文档」目录', async () => {
    setupImagebed();
    setDocumentPath(null);

    const ok = await insertImages([makeImageFile('架构图.png')], {} as never, null);

    expect(ok).toBe(true);
    expect(mocks.imagebedUpload).toHaveBeenCalledTimes(1);
    expect(mocks.imagebedUpload.mock.calls[0]?.[0].objectKey).toBe(
      'md-writer/未命名文档/架构图.png',
    );
  });

  it('图床开 + 已保存文档：对象键为 {keyPrefix}/{文档名}/{文件名}', async () => {
    setupImagebed();
    setDocumentPath('/docs/项目计划.md');

    await insertImages([makeImageFile('架构图.png')], {} as never, null);

    expect(mocks.imagebedUpload.mock.calls[0]?.[0].objectKey).toBe('md-writer/项目计划/架构图.png');
  });

  it('自定义 keyPrefix 生效', async () => {
    setupImagebed({ keyPrefix: 'blog' });
    setDocumentPath('/docs/项目计划.md');

    await insertImages([makeImageFile('架构图.png')], {} as never, null);

    expect(mocks.imagebedUpload.mock.calls[0]?.[0].objectKey).toBe('blog/项目计划/架构图.png');
  });

  it('索引已有同名 key：自动追加 -2', async () => {
    setupImagebed();
    setDocumentPath('/docs/项目计划.md');
    mocks.imagebedListRecords.mockResolvedValue([
      { key: 'md-writer/项目计划/架构图.png' } as never,
    ]);

    await insertImages([makeImageFile('架构图.png')], {} as never, null);

    expect(mocks.imagebedUpload.mock.calls[0]?.[0].objectKey).toBe(
      'md-writer/项目计划/架构图-2.png',
    );
  });

  it('上传失败：明确警告、不插入、不自动回退本地', async () => {
    setupImagebed();
    setDocumentPath(null);
    mocks.imagebedUpload.mockRejectedValue(new Error('403 Forbidden'));

    const warnings = captureWarnings();
    const ok = await insertImages([makeImageFile('a.png')], {} as never, null);

    expect(ok).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('图片上传失败');
    expect(warnings[0]).toContain('403 Forbidden');
    expect(mocks.insertImageAtCoords).not.toHaveBeenCalled();
  });

  it('校验失败（格式不在白名单）：不上传不插入', async () => {
    setupImagebed();
    setDocumentPath('/docs/项目计划.md');
    mocks.validateImage.mockImplementation(() => ({
      valid: false,
      error: '不支持的图片格式：image/bmp',
    }));

    const warnings = captureWarnings();
    const ok = await insertImages([makeImageFile('x.bmp', 'image/bmp')], {} as never, null);

    expect(ok).toBe(false);
    expect(warnings).toContain('不支持的图片格式：image/bmp');
    expect(mocks.imagebedUpload).not.toHaveBeenCalled();
    expect(mocks.insertImageAtCoords).not.toHaveBeenCalled();
  });

  it('校验失败（超过大小上限）：不上传不插入', async () => {
    setupImagebed();
    setDocumentPath('/docs/项目计划.md');
    mocks.validateImage.mockImplementation(() => ({
      valid: false,
      error: '图片过大：12.0MB，超过上限 10MB',
    }));

    const warnings = captureWarnings();
    const ok = await insertImages([makeImageFile('big.png')], {} as never, null);

    expect(ok).toBe(false);
    expect(warnings).toContain('图片过大：12.0MB，超过上限 10MB');
    expect(mocks.imagebedUpload).not.toHaveBeenCalled();
  });

  it('多图逐张上传：部分失败汇总为一条警告，成功张正常插入', async () => {
    setupImagebed();
    setDocumentPath('/docs/项目计划.md');
    const files = [makeImageFile('a.png'), makeImageFile('b.png'), makeImageFile('c.png')];
    mocks.imagebedUpload
      .mockResolvedValueOnce({ url: 'https://cdn.example.com/a', key: 'k-a' } as never)
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ url: 'https://cdn.example.com/c', key: 'k-c' } as never);

    const warnings = captureWarnings();
    const ok = await insertImages(files, {} as never, null);

    expect(ok).toBe(true);
    expect(mocks.imagebedUpload).toHaveBeenCalledTimes(3);
    expect(mocks.insertImageAtCoords).toHaveBeenCalledTimes(2);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('图片上传失败');
    expect(warnings[0]).toContain('network down');
  });

  it('多图全部失败：返回 false，逐张警告', async () => {
    setupImagebed();
    setDocumentPath('/docs/项目计划.md');
    mocks.imagebedUpload.mockRejectedValue(new Error('auth failed'));

    const warnings = captureWarnings();
    const ok = await insertImages(
      [makeImageFile('a.png'), makeImageFile('b.png')],
      {} as never,
      null,
    );

    expect(ok).toBe(false);
    expect(mocks.imagebedUpload).toHaveBeenCalledTimes(2);
    expect(mocks.insertImageAtCoords).not.toHaveBeenCalled();
    expect(warnings).toHaveLength(2);
  });

  it('非图片文件被跳过', async () => {
    setupImagebed();
    setDocumentPath('/docs/项目计划.md');

    const ok = await insertImages(
      [new File(['hello'], 'note.txt', { type: 'text/plain' })],
      {} as never,
      null,
    );

    expect(ok).toBe(false);
    expect(mocks.imagebedUpload).not.toHaveBeenCalled();
  });

  it('压缩失败：明确报错，不静默上传原图', async () => {
    setupImagebed();
    setDocumentPath('/docs/项目计划.md');
    mocks.compressImage.mockRejectedValue(new Error('图片解码失败'));

    const warnings = captureWarnings();
    const ok = await insertImages([makeImageFile('broken.png')], {} as never, null);

    expect(ok).toBe(false);
    expect(warnings).toContain('图片压缩失败：图片解码失败');
    expect(mocks.imagebedUpload).not.toHaveBeenCalled();
  });

  it('插入的 src 带 #width=&height= fragment，且不破坏 CDN query 参数', async () => {
    setupImagebed();
    setDocumentPath(null);
    mocks.imagebedUpload.mockImplementation(async () => ({
      url: 'https://cdn.example.com/img.png?sig=abc123&exp=999',
      key: 'md-writer/未命名文档/a.png',
      providerId: 'minio-1',
      size: 2048,
      mimeType: 'image/png',
      sha256: 'a'.repeat(64),
    }));

    await insertImages([makeImageFile('a.png')], {} as never, null);

    const src = mocks.insertImageAtCoords.mock.calls[0]?.[2] as string;
    expect(src).toBe('https://cdn.example.com/img.png?sig=abc123&exp=999#width=800&height=600');
    // fragment 在 URL 末尾，query 参数保持原样
    expect(src.indexOf('?sig=abc123')).toBeGreaterThan(-1);
    expect(src.indexOf('#width=800&height=600')).toBeGreaterThan(src.indexOf('?sig=abc123'));
  });

  it('无尺寸信息时插入的 src 不加 fragment', async () => {
    setupImagebed();
    setDocumentPath(null);
    mocks.compressImage.mockImplementation(async () => ({
      blob: new Blob([new Uint8Array(2048)], { type: 'image/png' }),
      width: 0,
      height: 0,
      mimeType: 'image/png',
    }));
    defaultUploadMock();

    await insertImages([makeImageFile('a.png')], {} as never, null);

    const src = mocks.insertImageAtCoords.mock.calls[0]?.[2] as string;
    // 宽高无效时不追加 fragment，src 与远端返回的 URL 一致（编码形态由 Rust 侧决定）
    expect(src).toBe('https://cdn.example.com/md-writer/未命名文档/a.png');
    expect(src).not.toContain('#width');
  });

  it('索引读取失败不阻塞上传', async () => {
    setupImagebed();
    setDocumentPath('/docs/项目计划.md');
    mocks.imagebedListRecords.mockRejectedValue(new Error('index unreadable'));

    const ok = await insertImages([makeImageFile('a.png')], {} as never, null);

    expect(ok).toBe(true);
    expect(mocks.imagebedUpload).toHaveBeenCalledTimes(1);
  });
});
