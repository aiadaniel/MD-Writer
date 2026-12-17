import { defineStore } from 'pinia';
import {
  imagebedCredentialPresent,
  imagebedListPresets,
  imagebedSaveCredential,
  readImagebedConfig,
  writeImagebedConfig,
  type ImageBedConfigFile,
  type ImageBedCredentialSaveResult,
  type ImageBedGlobalConfig,
  type ImageBedProviderConfig,
  type ImageBedPreset,
} from '../services/tauri/imagebed';
import { normalizeTauriError } from '../services/tauri/client';

/** 默认全局配置（与 Rust ImageBedGlobalConfig::default 对应）。 */
export const DEFAULT_IMAGEBED_GLOBAL_CONFIG: ImageBedGlobalConfig = {
  enabled: false,
  keyPrefix: 'md-writer',
  maxSizeMb: 10,
  maxDimension: 2560,
  compressEnabled: false,
  quality: 0.85,
  allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'],
  convertToWebP: false,
  allowLocalEndpoint: false,
};

/** 把任意错误归一化为可读文本。 */
function errorToText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return normalizeTauriError(error).message;
  }
  const normalized = normalizeTauriError(error);
  return normalized.message;
}

/** 保存串行化：失焦自动保存与按钮保存可能并发，串行避免后写覆盖先写。 */
let saveChain: Promise<void> = Promise.resolve();

/** 保存回填：以磁盘返回的配置为准（Rust 会补齐 region / signingService / 模板等
 *  派生字段），但凭据沿用本地输入——Rust 返回时通常已把 secret 剥离。
 *  不回填会让界面停留在空值上，与实际发出的请求不一致。 */
function mergeSavedConfig(
  saved: ImageBedConfigFile,
  local: ImageBedConfigFile,
): ImageBedConfigFile {
  const localById = new Map(local.providers.map((provider) => [provider.id, provider]));
  return {
    ...saved,
    global: { ...DEFAULT_IMAGEBED_GLOBAL_CONFIG, ...saved.global },
    providers: saved.providers.map((provider) => {
      const previous = localById.get(provider.id);
      if (!previous) return provider;

      const next = { ...provider, s3: { ...provider.s3 }, http: { ...provider.http } };
      const secret = previous.s3?.secretAccessKey || provider.s3?.secretAccessKey;
      if (secret) next.s3.secretAccessKey = secret;
      const token = previous.s3?.sessionToken || provider.s3?.sessionToken;
      if (token) next.s3.sessionToken = token;
      // HTTP header 值：Rust 返回时已剥离，本地草稿为准（与 S3 凭据同策略）。
      if (previous.kind === 'http') {
        const draftedByName = new Map(
          previous.http.headers.filter((h) => h.value).map((h) => [h.name, h.value]),
        );
        if (draftedByName.size > 0) {
          next.http = {
            ...next.http,
            headers: next.http.headers.map((h) => {
              const drafted = draftedByName.get(h.name);
              return drafted !== undefined ? { ...h, value: drafted } : h;
            }),
          };
        }
      }
      return next;
    }),
  };
}

/** 图床配置 store：跨组件共享 Provider 配置与预设。
 *  持久化走 Rust 命令（~/.md-writer/imagebed-config.json），本 store 不做写盘节流。 */
export const useImagebedConfigStore = defineStore('imagebedConfig', {
  state: () => ({
    config: {
      configVersion: 2,
      global: { ...DEFAULT_IMAGEBED_GLOBAL_CONFIG },
      providers: [],
    } as ImageBedConfigFile,
    presets: [] as ImageBedPreset[],
    /** 每个 Provider 最近一次凭据写入结果（加密存配置 / 明文降级 / 错误原因）。 */
    credentialStatus: {} as Record<string, ImageBedCredentialSaveResult>,
    isLoaded: false,
    isSaving: false,
    lastError: null as string | null,
  }),

  getters: {
    /** 已启用的 Provider 列表。 */
    enabledProviders: (state): ImageBedProviderConfig[] =>
      state.config.providers.filter((provider) => provider.enabled),

    /** 当前生效的 Provider：用户显式「设为默认」的那个启用实例；
     *  其未设置/已不可用（被删除、停用）时回退到第一个启用的。 */
    activeProvider(): ImageBedProviderConfig | null {
      const defaultId = this.config.global?.defaultProviderId?.trim();
      if (defaultId) {
        const explicit = this.enabledProviders.find((provider) => provider.id === defaultId);
        if (explicit) {
          return explicit;
        }
      }
      return this.enabledProviders[0] ?? null;
    },

    /** 判断某 Provider 是否是用户显式设定的默认。 */
    isDefaultProvider:
      (state) =>
      (id: string): boolean =>
        (state.config.global?.defaultProviderId ?? '').trim() === id,

    /** 图床是否可用：总开关打开 + 存在启用的 Provider。 */
    isImagebedUsable(): boolean {
      return this.config.global?.enabled !== false && this.enabledProviders.length > 0;
    },

    providerById:
      (state) =>
      (id: string): ImageBedProviderConfig | undefined =>
        state.config.providers.find((provider) => provider.id === id),
    presetById:
      (state) =>
      (presetId: string): ImageBedPreset | undefined =>
        state.presets.find((preset) => preset.presetId === presetId),

    /** 某 Provider 最近一次凭据写入状态。 */
    credentialStatusOf:
      (state) =>
      (id: string): ImageBedCredentialSaveResult | null =>
        state.credentialStatus[id] ?? null,
  },

  actions: {
    async load() {
      try {
        const [config, presets] = await Promise.all([readImagebedConfig(), imagebedListPresets()]);
        this.config = {
          ...config,
          global: { ...DEFAULT_IMAGEBED_GLOBAL_CONFIG, ...config.global },
        };
        this.presets = presets;
        this.lastError = null;
      } catch (error) {
        console.error('[ImagebedConfig] 加载图床配置失败:', error);
        this.lastError = errorToText(error);
      }
      this.isLoaded = true;
    },

    /** 整体保存：先落盘配置（Rust 端加密凭据），
     *  再把内存中的凭据逐条交给 Rust 加密写入配置文件。
     *  不覆盖本地 config——Rust 返回值已剥离凭据，整体覆盖会清空 UI 输入框
     *  和用户清空的字段（如 Region）。 */
    async save() {
      const run = saveChain.then(() => this.runSave());
      saveChain = run.catch(() => {
        /* 失败已由 runSave 记录，串行队列继续 */
      });
      return run;
    },

    /** 真正的保存动作：落盘配置 → 逐条写入凭据。 */
    async runSave() {
      this.isSaving = true;
      try {
        const saved = await writeImagebedConfig(this.config);
        // 用磁盘真实值回填：Rust 会补齐 region / signingService / payloadUrlTemplate
        // 等派生字段，不回填会让界面显示空值、与实际请求不符；凭据仍以本地输入为准。
        this.config = mergeSavedConfig(saved, this.config);
        await this.persistCredentials();
        this.lastError = null;
      } catch (error) {
        console.error('[ImagebedConfig] 保存图床配置失败:', error);
        this.lastError = errorToText(error);
        throw error;
      } finally {
        this.isSaving = false;
      }
    },

    /** 把内存中的所有凭据逐条交给 Rust 端加密写入配置文件。 */
    async persistCredentials(): Promise<void> {
      for (const provider of this.config.providers) {
        const secret = provider.s3?.secretAccessKey;
        if (secret) {
          await this.persistCredential(provider.id, 'secretAccessKey', secret);
        }
        const token = provider.s3?.sessionToken;
        if (token) {
          await this.persistCredential(provider.id, 'sessionToken', token);
        }
        // HTTP header 值走 imagebedSaveCredential（key = header 名），
        // 与 S3 凭据同一加密通道。
        if (provider.kind === 'http') {
          for (const header of provider.http.headers) {
            if (header.value.trim()) {
              await this.persistCredential(provider.id, `header:${header.name}`, header.value);
            }
          }
        }
      }
    },

    /** 查询磁盘上是否已有该凭据（重新打开设置面板时用于提示「已保存过」）。 */
    async refreshCredentialStatus(providerId: string, key = 'secretAccessKey'): Promise<void> {
      if (this.credentialStatus[providerId]) return;
      try {
        if (await imagebedCredentialPresent(providerId, key)) {
          this.credentialStatus[providerId] = { key, stored: 'saved', error: null };
        }
      } catch (error) {
        console.warn('[ImagebedConfig] 查询凭据状态失败:', error);
      }
    },

    /** 写入单条凭据，并记录结果供 UI 显示。失败不抛出，由状态展示原因。 */
    async persistCredential(providerId: string, key: string, value: string): Promise<void> {
      try {
        this.credentialStatus[providerId] = await imagebedSaveCredential(providerId, key, value);
      } catch (error) {
        this.credentialStatus[providerId] = {
          key,
          stored: 'plain',
          error: errorToText(error),
        };
      }
    },

    /** 由预设创建新 Provider（S3 或 HTTP 预设）。 */
    addProviderFromPreset(presetId: string, id: string) {
      const preset = this.presets.find((p) => p.presetId === presetId);
      if (!preset) {
        return;
      }
      if (preset.http) {
        this.config.providers.push({
          id,
          presetId,
          name: preset.http.displayName,
          kind: 'http',
          enabled: false,
          s3: {
            presetId: '',
            scheme: '',
            endpoint: '',
            bucket: '',
            region: '',
            accessKeyId: '',
            secretAccessKey: '',
            pathStyle: false,
            signingService: '',
            payloadHashMode: '',
            publicUrlTemplate: '',
            publicDomain: '',
          },
          http: {
            uploadUrl: preset.http.uploadUrl,
            method: 'POST',
            fileField: preset.http.fileField,
            bodyFormat: 'multipart',
            urlJsonPath: preset.http.urlJsonPath,
            headers: [],
            extraFields: [],
          },
        });
        return;
      }
      this.config.providers.push({
        id,
        presetId,
        name: preset.displayName,
        kind: 's3',
        enabled: false,
        s3: {
          presetId,
          scheme: preset.scheme,
          endpoint: preset.endpoint,
          bucket: '',
          region: preset.region,
          accessKeyId: '',
          secretAccessKey: '',
          pathStyle: preset.pathStyle,
          signingService: preset.signingService,
          payloadHashMode: preset.payloadHashMode,
          publicUrlTemplate: preset.publicUrlTemplate,
          publicDomain: '',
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
      });
    },

    updateProvider(id: string, patch: Partial<ImageBedProviderConfig>) {
      const provider = this.config.providers.find((p) => p.id === id);
      if (provider) {
        Object.assign(provider, patch);
      }
    },

    updateProviderS3(id: string, patch: Partial<ImageBedProviderConfig['s3']>) {
      const provider = this.config.providers.find((p) => p.id === id);
      if (provider) {
        provider.s3 = { ...provider.s3, ...patch };
      }
    },

    updateProviderHttp(id: string, patch: Partial<ImageBedProviderConfig['http']>) {
      const provider = this.config.providers.find((p) => p.id === id);
      if (provider) {
        provider.http = { ...provider.http, ...patch };
      }
    },

    removeProvider(id: string) {
      this.config.providers = this.config.providers.filter((p) => p.id !== id);
      if (this.isDefaultProvider(id)) {
        this.config.global = { ...this.config.global, defaultProviderId: undefined };
      }
    },

    /** 「设为默认」：显式指定默认 Provider。传 null/空串表示取消。 */
    setDefaultProvider(id: string | null) {
      this.config.global = {
        ...this.config.global,
        defaultProviderId: id?.trim() ? id.trim() : undefined,
      };
    },

    /** 只剩一个 Provider 时自动把它设为默认，返回是否发生了变更。
     *  用于新增 / 删除 / 加载配置后维持「单图床即默认」的直觉；
     *  只改内存，调用方负责 save 落盘。数量不为 1（0 个或多个）时不干预。 */
    autoDefaultIfSingle(): boolean {
      const providers = this.config.providers;
      if (providers.length !== 1) {
        return false;
      }
      const only = providers[0];
      if (!only || !only.id) {
        return false;
      }
      const current = this.config.global?.defaultProviderId?.trim();
      if (current === only.id) {
        return false;
      }
      this.config.global = { ...this.config.global, defaultProviderId: only.id };
      return true;
    },

    updateGlobal(patch: Partial<ImageBedConfigFile['global']>) {
      this.config.global = { ...this.config.global, ...patch };
    },
  },
});
