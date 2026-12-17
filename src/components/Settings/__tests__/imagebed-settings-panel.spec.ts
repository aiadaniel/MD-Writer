// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import type { ImageBedConfigFile } from '../../../services/tauri/imagebed';

const mocks = vi.hoisted(() => ({
  writeImagebedConfig: vi.fn(),
  imagebedSaveCredential: vi.fn(),
  imagebedTestUpload: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock('../../../services/tauri/dialog', () => ({
  confirm: mocks.confirm,
  message: vi.fn(),
}));

vi.mock('../../../services/tauri/imagebed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/tauri/imagebed')>();
  return {
    ...actual,
    readImagebedConfig: vi.fn(),
    writeImagebedConfig: mocks.writeImagebedConfig,
    imagebedListPresets: vi.fn(),
    imagebedSaveCredential: mocks.imagebedSaveCredential,
    imagebedTestUpload: mocks.imagebedTestUpload,
    imagebedCredentialPresent: vi.fn(async () => false),
  };
});

import ImagebedSettingsPanel from '../ImagebedSettingsPanel.vue';
import { useImagebedConfigStore } from '../../../stores/imagebedConfig';

function mountPanel() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const store = useImagebedConfigStore();
  store.isLoaded = true;
  store.presets = [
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
  ];
  store.addProviderFromPreset('minio', 'minio-1');

  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp(ImagebedSettingsPanel);
  app.use(pinia);
  app.mount(el);
  return { el, store };
}

async function selectProvider(el: HTMLElement) {
  const item = el.querySelector('.imagebed-provider-item') as HTMLElement | null;
  item?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await nextTick();
}

function typeSecret(el: HTMLElement, value: string) {
  const input = el.querySelector('input[type="password"]') as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
  return input;
}

describe('图床设置面板：本地端点开关', () => {
  it('切换「允许本地端点」写入 store 并保存配置', async () => {
    const { el, store } = mountPanel();
    await nextTick();
    const toggle = el.querySelector('[role="switch"][aria-label="允许本地端点"]') as HTMLElement;
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();

    expect(store.config.global.allowLocalEndpoint).toBe(true);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });
});

describe('图床设置面板：七牛云预设提示', () => {
  it('选中七牛 Provider 时明确提示不支持私有桶，并显示下载域名字段', async () => {
    const { el, store } = mountPanel();
    await nextTick();
    store.presets.push({
      presetId: 'qiniu-kodo',
      displayName: '七牛云 Kodo',
      scheme: 'https',
      endpoint: 's3.{region}.qiniucs.com',
      region: 'cn-east-1',
      pathStyle: true,
      signingService: 's3',
      payloadHashMode: 'sha256',
      publicUrlTemplate: 'https://{domain}/{key}',
      note: '仅支持公开读空间',
    });
    store.addProviderFromPreset('qiniu-kodo', 'qiniu-1');
    await nextTick();

    const items = el.querySelectorAll('.imagebed-provider-item');
    (items[items.length - 1] as HTMLElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    await nextTick();

    expect(el.textContent).toContain('不支持私有桶');
    expect(el.textContent).toContain('访问控制必须设为「公开」');
    expect(el.textContent).toContain('下载域名');
    expect(el.querySelector('input[placeholder="img.example.com"]')).toBeTruthy();
  });
});

describe('图床设置面板：AWS S3 预设', () => {
  function mountAwsPanel() {
    const mounted = mountPanel();
    mounted.store.presets.push({
      presetId: 's3-aws',
      displayName: 'AWS S3',
      scheme: 'https',
      endpoint: 's3.{region}.amazonaws.com',
      region: 'us-east-1',
      pathStyle: false,
      signingService: 's3',
      payloadHashMode: 'sha256',
      publicUrlTemplate: 'https://{bucket}.{endpoint}/{key}',
      note: 'AWS 新桶默认开启 Block Public Access 且禁用 ACL',
    });
    mounted.store.addProviderFromPreset('s3-aws', 'aws-1');
    return mounted;
  }

  async function selectLastProvider(el: HTMLElement) {
    const items = el.querySelectorAll('.imagebed-provider-item');
    (items[items.length - 1] as HTMLElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    await nextTick();
  }

  it('提示新桶默认私有与桶策略要求，并显示 AWS 专属 Bucket / Path Style 提示', async () => {
    const { el } = mountAwsPanel();
    await nextTick();
    await selectLastProvider(el);

    expect(el.textContent).toContain('新桶默认私有');
    expect(el.textContent).toContain('Block Public Access');
    expect(el.textContent).toContain('s3:GetObject');
    expect(el.textContent).toContain('全局唯一');
    expect(el.textContent).toContain('虚拟主机风格');
  });

  it('Endpoint 与 Region 在 AWS 标准端点下双向同步', async () => {
    const { el, store } = mountAwsPanel();
    await nextTick();
    await selectLastProvider(el);

    const endpointInput = el.querySelector(
      'input[placeholder="s3.{region}.amazonaws.com"]',
    ) as HTMLInputElement;
    const regionInput = el.querySelector('input[placeholder="us-east-1"]') as HTMLInputElement;
    expect(endpointInput).toBeTruthy();
    expect(regionInput).toBeTruthy();

    endpointInput.value = 's3.eu-west-1.amazonaws.com';
    endpointInput.dispatchEvent(new Event('input'));
    await nextTick();
    expect(store.providerById('aws-1')?.s3.region).toBe('eu-west-1');

    regionInput.value = 'ap-northeast-1';
    regionInput.dispatchEvent(new Event('input'));
    await nextTick();
    expect(store.providerById('aws-1')?.s3.endpoint).toBe('s3.ap-northeast-1.amazonaws.com');
  });
});

describe('图床设置面板：密钥链路', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    mocks.writeImagebedConfig.mockReset();
    mocks.imagebedSaveCredential.mockReset();
    mocks.imagebedTestUpload.mockReset();
    mocks.confirm.mockReset();
    mocks.confirm.mockResolvedValue(true);
    mocks.writeImagebedConfig.mockImplementation(async (config: ImageBedConfigFile) => {
      const copy = JSON.parse(JSON.stringify(config)) as ImageBedConfigFile;
      for (const provider of copy.providers) {
        delete provider.s3.secretAccessKey;
      }
      return copy;
    });
    mocks.imagebedSaveCredential.mockImplementation(
      async (_providerId: string, key: string) => ({ key, stored: 'encrypted', error: null }),
    );
    mocks.imagebedTestUpload.mockResolvedValue({ ok: true, url: 'https://example.com/a.png' });
  });

  it('在密码框输入密钥会写入 store', async () => {
    const { el, store } = mountPanel();
    await nextTick();
    await selectProvider(el);

    typeSecret(el, 'TOP-SECRET');
    await nextTick();

    expect(store.config.providers[0]?.s3.secretAccessKey).toBe('TOP-SECRET');
  });

  it('失焦时自动加密保存到配置文件，并显示成功提示', async () => {
    const { el, store } = mountPanel();
    await nextTick();
    await selectProvider(el);

    const input = typeSecret(el, 'TOP-SECRET');
    input.dispatchEvent(new Event('change'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    expect(mocks.imagebedSaveCredential).toHaveBeenCalledWith(
      'minio-1',
      'secretAccessKey',
      'TOP-SECRET',
    );
    expect(store.credentialStatusOf('minio-1')?.stored).toBe('encrypted');
    expect(el.textContent).toContain('已加密保存到配置文件');
  });

  it('点「测试上传」会先保存配置并携带密钥', async () => {
    const { el } = mountPanel();
    await nextTick();
    await selectProvider(el);

    typeSecret(el, 'TOP-SECRET');
    await nextTick();

    const testBtn = Array.from(el.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('测试上传'),
    ) as HTMLButtonElement | undefined;
    expect(testBtn).toBeTruthy();
    testBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    const sent = mocks.writeImagebedConfig.mock.calls[0]?.[0] as ImageBedConfigFile;
    expect(sent.providers[0]?.s3.secretAccessKey).toBe('TOP-SECRET');
    expect(mocks.imagebedSaveCredential).toHaveBeenCalledWith(
      'minio-1',
      'secretAccessKey',
      'TOP-SECRET',
    );
    expect(el.textContent).toContain('✓ 成功');
  });

  it('保存成功后收起编辑表单，点列表项重新展开', async () => {
    const { el } = mountPanel();
    await nextTick();
    await selectProvider(el);
    expect(el.textContent).toContain('编辑：');

    const saveBtn = Array.from(el.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('保存配置'),
    ) as HTMLButtonElement | undefined;
    expect(saveBtn).toBeTruthy();
    saveBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    expect(el.textContent).not.toContain('编辑：');
    expect(el.querySelector('input[type="password"]')).toBeNull();
    expect(el.textContent).toContain('点击列表项可再次编辑');
    expect(el.textContent).toContain('✓ 已保存');
    // 保存/测试按钮在编辑区内，收起后一并隐藏
    expect(el.textContent).not.toContain('保存配置');
    expect(el.textContent).not.toContain('测试上传');

    await selectProvider(el);
    expect(el.textContent).toContain('编辑：');
    expect(el.textContent).toContain('保存配置');
  });

  it('保存失败时保留编辑表单', async () => {
    mocks.writeImagebedConfig.mockRejectedValueOnce(new Error('磁盘只读'));
    const { el } = mountPanel();
    await nextTick();
    await selectProvider(el);

    const saveBtn = Array.from(el.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('保存配置'),
    ) as HTMLButtonElement | undefined;
    saveBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    expect(el.textContent).toContain('编辑：');
  });

  it('删除前弹确认框：取消不删，确认才删', async () => {
    const { el, store } = mountPanel();
    await nextTick();

    const findDeleteBtn = () =>
      Array.from(el.querySelectorAll('button')).find((btn) =>
        btn.textContent?.trim() === '删除',
      ) as HTMLButtonElement | undefined;

    mocks.confirm.mockResolvedValueOnce(false);
    findDeleteBtn()!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm.mock.calls[0]?.[0]).toContain('MinIO 自建');
    expect(store.config.providers).toHaveLength(1);

    mocks.confirm.mockResolvedValueOnce(true);
    findDeleteBtn()!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
    expect(store.config.providers).toHaveLength(0);
  });

  it('「设为默认」立即落盘，defaultProviderId 写进配置文件', async () => {
    const { el, store } = mountPanel();
    await nextTick();

    const findSetDefaultBtn = () =>
      Array.from(el.querySelectorAll('button')).find((btn) =>
        btn.textContent?.trim() === '设为默认',
      ) as HTMLButtonElement | undefined;

    const btn = findSetDefaultBtn();
    expect(btn).toBeTruthy();
    btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    // 内存状态更新，且立即触发持久化（不能只停在内存，否则重启丢失）
    expect(store.config.global.defaultProviderId).toBe('minio-1');
    expect(mocks.writeImagebedConfig).toHaveBeenCalledTimes(1);
    const persisted = mocks.writeImagebedConfig.mock.calls[0]?.[0] as ImageBedConfigFile;
    expect(persisted.global.defaultProviderId).toBe('minio-1');
  });
});
