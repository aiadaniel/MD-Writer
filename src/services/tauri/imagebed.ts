import { TAURI_COMMANDS } from './command-names';
import { invokeCommand, type TauriAppError } from './client';

/**
 * 图床（Image Bed）域 service：唯一的图床 invoke 调用点。
 * 结构化错误统一由 client.ts 的 invokeCommand 映射（TauriAppError）。
 */

/** 图床 Provider 类型（HTTP 图床恢复：自定义上传接口 / PicGo-Server）。 */
export type ImageBedProviderKind = 's3' | 'http';

/** 图床全局配置。 */
export interface ImageBedGlobalConfig {
  enabled: boolean;
  defaultProviderId?: string;
  keyPrefix: string;
  maxSizeMb: number;
  maxDimension: number;
  compressEnabled: boolean;
  quality: number;
  allowedMimeTypes: string[];
  convertToWebP: boolean;
  /** 是否允许本机/内网图床端点（本地 MinIO 等），默认 false。 */
  allowLocalEndpoint: boolean;
}

/** S3 图床 Provider 配置。 */
export interface ImageBedS3Provider {
  presetId: string;
  scheme: string;
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  /**
   * Secret Access Key。落盘时由 Rust 端 AES-256-GCM 加密（`enc:v1:` 前缀），
   * 读取时解密为明文；前端持有的是内存态明文。
   */
  secretAccessKey?: string;
  /** STS 临时凭据，同样加密存储。 */
  sessionToken?: string;
  pathStyle: boolean;
  signingService: string;
  payloadHashMode: string;
  publicUrlTemplate: string;
  /** 公网下载域名（不含协议），模板中可用 `{domain}`，如七牛空间绑定的 CDN/源站域名。 */
  publicDomain?: string;
  acl?: string;
}

/** HTTP 图床的单个请求头（值加密存储，读取时为内存态明文）。 */
export interface ImageBedHttpHeader {
  name: string;
  value: string;
}

/** HTTP 图床的附加表单字段（非文件）。 */
export interface ImageBedHttpExtraField {
  name: string;
  value: string;
}

/** HTTP 图床 Provider 配置（自定义上传接口 / PicGo-Server）。 */
export interface ImageBedHttpProvider {
  /** 上传接口地址（绝对 URL，http/https）。 */
  uploadUrl: string;
  /** HTTP 方法，默认 POST。 */
  method: string;
  /** multipart 表单中文件字段的字段名，默认 `file`；PicGo-Server 2.4.0+ 用 `files`。 */
  fileField: string;
  /** 请求体格式：`multipart`（表单文件）或 `raw`（直接以字节为请求体）。 */
  bodyFormat: string;
  /** 响应中 URL 的提取路径（JSON Pointer 风格，支持数组索引，如 `result/0`、`data.url`）；
   *  留空表示直接取响应正文第一个 http(s) URL。 */
  urlJsonPath: string;
  /** 附加请求头（值加密存储）。PicGo-Server 可在此填 `Authorization`（如需鉴权）。 */
  headers: ImageBedHttpHeader[];
  /** 附加表单字段（非文件）。 */
  extraFields: ImageBedHttpExtraField[];
}

/** 单个图床 Provider 配置。 */
export interface ImageBedProviderConfig {
  id: string;
  presetId: string;
  name: string;
  kind: ImageBedProviderKind;
  enabled: boolean;
  s3: ImageBedS3Provider;
  /** HTTP 图床配置（kind=http 时生效）。 */
  http: ImageBedHttpProvider;
}

/** ~/.md-writer/imagebed-config.json 顶层结构。 */
export interface ImageBedConfigFile {
  configVersion: number;
  global: ImageBedGlobalConfig;
  providers: ImageBedProviderConfig[];
}

/** 内置 S3 兼容厂商预设。 */
export interface ImageBedPreset {
  presetId: string;
  displayName: string;
  scheme: string;
  endpoint: string;
  region: string;
  pathStyle: boolean;
  signingService: string;
  payloadHashMode: string;
  publicUrlTemplate: string;
  note: string;
  /** HTTP 图床预设（仅 HTTP 类预设携带；S3 预设为 undefined）。 */
  http?: ImageBedHttpPreset;
}

/** HTTP 图床预设（PicGo-Server / 通用自定义）。 */
export interface ImageBedHttpPreset {
  presetId: string;
  displayName: string;
  uploadUrl: string;
  fileField: string;
  urlJsonPath: string;
  note: string;
}

/** 上传请求。 */
export interface UploadImageRequest {
  providerId: string;
  objectKey: string;
  fileName: string;
  mimeType: string;
  base64: string;
}

/** 上传结果。 */
export interface UploadResult {
  url: string;
  key: string;
  providerId: string;
  size: number;
  mimeType: string;
  sha256: string;
}

/** 上传记录。 */
export interface UploadRecord {
  id: string;
  providerId: string;
  url: string;
  key: string;
  fileName: string;
  size: number;
  mimeType: string;
  sha256: string;
  markdown: string;
  createdAtMs: number;
}

/** 测试上传结果。 */
export interface ImageBedTestResult {
  ok: boolean;
  url: string;
}

/** 删除 Provider 结果。 */
export interface ImageBedDeleteProviderResult {
  deleted: boolean;
}

/** 单个凭据写入结果。 */
export interface ImageBedCredentialSaveResult {
  key: string;
  /**
   * `encrypted`：已加密写入配置文件；`saved`：查询得知已存在（来源未知）；
   * `plain`：加密失败降级（error 带原因），由前端 fallback 产生。
   */
  stored: 'encrypted' | 'saved' | 'plain';
  error?: string | null;
}

/** 删除图片结果。 */
export interface ImageBedDeleteResult {
  remoteDeleted: boolean;
}

/** 返回内置厂商预设列表。 */
export async function imagebedListPresets(): Promise<ImageBedPreset[]> {
  return invokeCommand<ImageBedPreset[]>(TAURI_COMMANDS.imagebedListPresets);
}

/** 读取图床配置（文件缺失返回默认值）。 */
export async function readImagebedConfig(): Promise<ImageBedConfigFile> {
  return invokeCommand<ImageBedConfigFile>(TAURI_COMMANDS.readImagebedConfig);
}

/** 写入图床配置（Rust 端校验 + 凭据加密后落盘）。 */
export async function writeImagebedConfig(config: ImageBedConfigFile): Promise<ImageBedConfigFile> {
  return invokeCommand<ImageBedConfigFile>(TAURI_COMMANDS.writeImagebedConfig, { config });
}

/** 删除 Provider 实例及其加密凭据。 */
export async function imagebedDeleteProvider(
  providerId: string,
): Promise<ImageBedDeleteProviderResult> {
  return invokeCommand<ImageBedDeleteProviderResult>(TAURI_COMMANDS.imagebedDeleteProvider, {
    providerId,
  });
}

/** 测试上传。 */
export async function imagebedTestUpload(providerId: string): Promise<ImageBedTestResult> {
  return invokeCommand<ImageBedTestResult>(TAURI_COMMANDS.imagebedTestUpload, { providerId });
}

/** 把单个凭据（如 secretAccessKey）加密后写入配置文件。 */
export async function imagebedSaveCredential(
  providerId: string,
  key: string,
  value: string,
): Promise<ImageBedCredentialSaveResult> {
  return invokeCommand<ImageBedCredentialSaveResult>(TAURI_COMMANDS.imagebedSaveCredential, {
    providerId,
    key,
    value,
  });
}

/** 查询某 Provider 是否已保存该凭据（配置文件加密字段）。 */
export async function imagebedCredentialPresent(providerId: string, key: string): Promise<boolean> {
  return invokeCommand<boolean>(TAURI_COMMANDS.imagebedCredentialPresent, { providerId, key });
}

/**
 * 带凭据抓取图床图片（私有桶场景）：Rust 端把 URL 反解成 Provider + 对象键，
 * 用 SigV4 签名 GET 拉回并转 data URL。URL 不属于任何已启用 Provider 时报错。
 */
export async function imagebedFetchImage(url: string): Promise<string> {
  return invokeCommand<string>(TAURI_COMMANDS.imagebedFetchImage, { url });
}

/** 上传图片。 */
export async function imagebedUpload(request: UploadImageRequest): Promise<UploadResult> {
  return invokeCommand<UploadResult>(TAURI_COMMANDS.imagebedUpload, { request });
}

/** 删除图片（远端 + 本地记录）。 */
export async function imagebedDelete(
  providerId: string,
  key: string,
): Promise<ImageBedDeleteResult> {
  return invokeCommand<ImageBedDeleteResult>(TAURI_COMMANDS.imagebedDelete, { providerId, key });
}

/** 列出上传记录（按 createdAtMs 倒序）。 */
export async function imagebedListRecords(providerId?: string): Promise<UploadRecord[]> {
  return invokeCommand<UploadRecord[]>(TAURI_COMMANDS.imagebedListRecords, { providerId });
}

/** 读取本地文件为 base64（窗口级拖入图片时用）。 */
export async function imagebedReadFileAsBase64(filePath: string): Promise<string> {
  return invokeCommand<string>(TAURI_COMMANDS.imagebedReadFileAsBase64, { filePath });
}

/** 供调用方判断命令级错误的类型守卫（re-export 保持 service 层自洽）。 */
export type { TauriAppError };
export { isTauriErrorCode } from './client';
