import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { ImageBedConfigFile, ImageBedPreset } from '../../services/tauri/imagebed';

const mocks = vi.hoisted(() => ({
  readImagebedConfig: vi.fn(),
  writeImagebedConfig: vi.fn(),
  imagebedListPresets: vi.fn(),
  imagebedSaveCredential: vi.fn(),
}));

vi.mock('../../services/tauri/imagebed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/tauri/imagebed')>();
  return {
    ...actual,
    readImagebedConfig: mocks.readImagebedConfig,
    writeImagebedConfig: mocks.writeImagebedConfig,
    imagebedListPresets: mocks.imagebedListPresets,
    imagebedSaveCredential: mocks.imagebedSaveCredential,
  };
});

const PRESETS: ImageBedPreset[] = [
  {
    presetId: 'minio',
    displayName: 'MinIO 自建',
    scheme: 'http',
    endpoint: 'localhost:9000',
    region: 'us-east-1',
    pathStyle: true,
    signingService: 's3',
    payloadHashMode: 'sha256',
    publicUrlTemplate: '{scheme}://{endpoint}/{bucket}/{key}',
    note: '',
  },
  {
    presetId: 'picgo-server',
    displayName: 'PicGo-Server（本地）',
    scheme: 'http',
    endpoint: '',
    region: '',
    pathStyle: false,
    signingService: '',
    payloadHashMode: '',
    publicUrlTemplate: '',
    note: '',
    http: {
      presetId: 'picgo-server',
      displayName: 'PicGo-Server（本地）',
      uploadUrl: 'http://127.0.0.1:36677/upload',
      fileField: 'files',
      urlJsonPath: 'result/0',
      note: '',
    },
  },
];

function emptyConfig(): ImageBedConfigFile {
  return {
    configVersion: 1,
    global: {
      enabled: false,
      keyPrefix: 'md-writer',
      maxSizeMb: 10,
      maxDimension: 2560,
      compressEnabled: false,
      quality: 0.85,
      allowedMimeTypes: ['image/png'],
      convertToWebP: false,
      allowLocalEndpoint: false,
    },
    providers: [],
  };
}

describe('imagebedConfig store: 凭据保存链路', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.readImagebedConfig.mockReset();
    mocks.writeImagebedConfig.mockReset();
    mocks.imagebedListPresets.mockReset();
    mocks.readImagebedConfig.mockResolvedValue(emptyConfig());
    mocks.imagebedListPresets.mockResolvedValue(PRESETS);
    mocks.imagebedSaveCredential.mockImplementation(
      async (_providerId: string, key: string, _value: string) => {
        return { key, stored: 'encrypted' as const, error: null };
      },
    );
    // 模拟 Rust write_imagebed_config：剥离凭据 + 补齐派生字段（与真实实现一致）
    mocks.writeImagebedConfig.mockImplementation(async (config: ImageBedConfigFile) => {
      const result = JSON.parse(JSON.stringify(config)) as ImageBedConfigFile;
      for (const provider of result.providers) {
        if (provider.kind !== 's3') continue;
        delete provider.s3.secretAccessKey;
        delete provider.s3.sessionToken;
        provider.s3.signingService ||= 's3';
        provider.s3.payloadHashMode ||= 'sha256';
        provider.s3.region ||= 'us-east-1';
        const template = (provider.s3.publicUrlTemplate ?? '').trim();
        if (!template || /\s/.test(template)) {
          provider.s3.publicUrlTemplate = provider.s3.pathStyle
            ? '{scheme}://{endpoint}/{bucket}/{key}'
            : '{scheme}://{bucket}.{endpoint}/{key}';
        }
      }
      // HTTP header 值由 Rust 加密落盘后剥离（与 S3 secret 同策略）
      for (const provider of result.providers) {
        if (provider.kind !== 'http') continue;
        for (const header of provider.http.headers) {
          header.value = '';
        }
      }
      return result;
    });
  });

  it('用户输入的 secretAccessKey 必须传给 Rust 端', async () => {
    const { useImagebedConfigStore } = await import('../imagebedConfig');
    const store = useImagebedConfigStore();
    await store.load();

    store.addProviderFromPreset('minio', 'minio-1');
    store.updateProviderS3('minio-1', {
      endpoint: 'minio.chmrc.cn',
      scheme: 'https',
      bucket: 'md-writer',
      accessKeyId: 'chmdc',
      secretAccessKey: 'TOP-SECRET',
    });

    await store.save();

    const sent = mocks.writeImagebedConfig.mock.calls[0]?.[0] as ImageBedConfigFile;
    expect(sent.providers[0]?.s3.secretAccessKey).toBe('TOP-SECRET');
  });

  it('保存后本地状态仍保留用户输入的 secret（不因 Rust 剥离而清空）', async () => {
    const { useImagebedConfigStore } = await import('../imagebedConfig');
    const store = useImagebedConfigStore();
    await store.load();

    store.addProviderFromPreset('minio', 'minio-1');
    store.updateProviderS3('minio-1', { secretAccessKey: 'TOP-SECRET' });
    await store.save();

    expect(store.config.providers[0]?.s3.secretAccessKey).toBe('TOP-SECRET');
  });

  it('保存时把 secret 额外写一次钥匙串命令，并记录写入状态', async () => {
    const { useImagebedConfigStore } = await import('../imagebedConfig');
    const store = useImagebedConfigStore();
    await store.load();

    store.addProviderFromPreset('minio', 'minio-1');
    store.updateProviderS3('minio-1', { secretAccessKey: 'TOP-SECRET' });
    await store.save();

    expect(mocks.imagebedSaveCredential).toHaveBeenCalledWith(
      'minio-1',
      'secretAccessKey',
      'TOP-SECRET',
    );
    expect(store.credentialStatusOf('minio-1')).toEqual({
      key: 'secretAccessKey',
      stored: 'encrypted',
      error: null,
    });
  });

  it('保存后以磁盘真实字段为准：空 Region 由 Rust 补齐并反映到界面', async () => {
    const { useImagebedConfigStore } = await import('../imagebedConfig');
    const store = useImagebedConfigStore();
    await store.load();

    store.addProviderFromPreset('minio', 'minio-1');
    store.updateProviderS3('minio-1', { region: '', secretAccessKey: 'K' });
    await store.save();

    // 空 region 会让 SigV4 作用域失效，Rust 会补默认值；界面必须显示实际生效值
    expect(store.config.providers[0]?.s3.region).toBe('us-east-1');
  });

  it('坏的公网 URL 模板保存后被修正为可用模板', async () => {
    const { useImagebedConfigStore } = await import('../imagebedConfig');
    const store = useImagebedConfigStore();
    await store.load();

    store.addProviderFromPreset('minio', 'minio-1');
    store.updateProviderS3('minio-1', {
      endpoint: 'minio2.chmrc.cn',
      bucket: 'md-writer',
      pathStyle: true,
      publicUrlTemplate: 'https://{bucket} {region} {key} ',
      secretAccessKey: 'K',
    });
    await store.save();

    expect(store.config.providers[0]?.s3.publicUrlTemplate).toBe(
      '{scheme}://{endpoint}/{bucket}/{key}',
    );
  });

  it('由 picgo-server 预设创建的 Provider 是 HTTP kind，预设字段自动填入', async () => {
    const { useImagebedConfigStore } = await import('../imagebedConfig');
    const store = useImagebedConfigStore();
    await store.load();

    store.addProviderFromPreset('picgo-server', 'picgo-1');
    const provider = store.config.providers[0];
    expect(provider?.kind).toBe('http');
    expect(provider?.http.uploadUrl).toBe('http://127.0.0.1:36677/upload');
    expect(provider?.http.fileField).toBe('files');
    expect(provider?.http.urlJsonPath).toBe('result/0');
    expect(provider?.http.bodyFormat).toBe('multipart');
  });

  it('HTTP header 值加密写入并保留本地草稿（保存后不清空输入框）', async () => {
    const { useImagebedConfigStore } = await import('../imagebedConfig');
    const store = useImagebedConfigStore();
    await store.load();

    store.addProviderFromPreset('picgo-server', 'picgo-1');
    store.updateProviderHttp('picgo-1', {
      headers: [{ name: 'Authorization', value: 'Bearer picgo-token' }],
    });
    await store.save();

    // header 值走 header:Authorization 凭据通道
    expect(mocks.imagebedSaveCredential).toHaveBeenCalledWith(
      'picgo-1',
      'header:Authorization',
      'Bearer picgo-token',
    );
    // 本地状态保留草稿（Rust 返回时已剥离）
    expect(store.config.providers[0]?.http.headers[0]?.value).toBe('Bearer picgo-token');
  });
});

describe('imagebedConfig store: 单 Provider 自动设为默认', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.readImagebedConfig.mockReset();
    mocks.writeImagebedConfig.mockReset();
    mocks.imagebedListPresets.mockReset();
    mocks.readImagebedConfig.mockResolvedValue(emptyConfig());
    mocks.imagebedListPresets.mockResolvedValue(PRESETS);
  });

  async function freshStore() {
    const { useImagebedConfigStore } = await import('../imagebedConfig');
    const store = useImagebedConfigStore();
    await store.load();
    return store;
  }

  it('只有一个 Provider 且未设默认时，自动设为默认并返回 true', async () => {
    const store = await freshStore();
    store.addProviderFromPreset('minio', 'minio-1');

    expect(store.autoDefaultIfSingle()).toBe(true);
    expect(store.config.global.defaultProviderId).toBe('minio-1');
  });

  it('已是默认时不重复变更，返回 false', async () => {
    const store = await freshStore();
    store.addProviderFromPreset('minio', 'minio-1');
    store.setDefaultProvider('minio-1');

    expect(store.autoDefaultIfSingle()).toBe(false);
    expect(store.config.global.defaultProviderId).toBe('minio-1');
  });

  it('多个 Provider 或 0 个 Provider 时不干预', async () => {
    const store = await freshStore();
    expect(store.autoDefaultIfSingle()).toBe(false); // 0 个

    store.addProviderFromPreset('minio', 'minio-1');
    store.addProviderFromPreset('picgo-server', 'picgo-1');
    expect(store.autoDefaultIfSingle()).toBe(false); // 2 个
    expect(store.config.global.defaultProviderId).toBeUndefined();
  });

  it('删除到只剩一个且原默认被清空时，自动补设为剩余那个', async () => {
    const store = await freshStore();
    store.addProviderFromPreset('minio', 'minio-1');
    store.addProviderFromPreset('picgo-server', 'picgo-1');
    store.setDefaultProvider('minio-1');

    store.removeProvider('minio-1'); // 删掉原默认，removeProvider 会清空 defaultProviderId
    expect(store.config.global.defaultProviderId).toBeUndefined();

    expect(store.autoDefaultIfSingle()).toBe(true);
    expect(store.config.global.defaultProviderId).toBe('picgo-1');
  });
});
