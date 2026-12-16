/**
 * 统一图片插入调度器：图床开启时走远程上传链路，关闭时委托现有 `.images/` 本地链路。
 *
 * 粘贴路径（editor-image-paste.ts）与编辑器内拖入路径（editor-image-drop.ts）
 * 以及窗口级拖入（App.vue）都通过本模块调度。
 */
import type { EditorView } from '@tiptap/pm/view';

import { useFileStore } from '../../../stores/file';
import { useImagebedConfigStore } from '../../../stores/imagebedConfig';
import { imagebedUpload } from '../../../services/tauri/imagebed';
import { imagebedListRecords } from '../../../services/tauri/imagebed';
import {
  validateImage,
  compressImage,
  type ImageValidationLimits,
  type ImageCompressionOptions,
} from '../../../utils/image-processing';
import {
  buildObjectKey,
  nextAvailableKey,
} from '../../../utils/imagebed-object-key';
import { arrayBufferToBase64, emitImagePasteWarning } from './editor-image-paste';
import { insertImageAtCoords } from './editor-image-tree-drop';
import { encodeImageSize } from './extensions/image';

/** 从 File 提取文件名（粘贴截图无名称时生成 pasted-{timestamp}.{ext}）。 */
function resolveImageFileName(file: File): string {
  const name = file.name?.trim() || '';
  if (name) return name;
  const ext = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1] || 'png';
  return `pasted-${Date.now()}.${ext}`;
}

/** 读取已有索引中的 key 集合（用于同名去重）。 */
async function loadExistingKeys(providerId: string): Promise<Set<string>> {
  try {
    const records = await imagebedListRecords(providerId);
    return new Set(records.map((r) => r.key));
  } catch {
    return new Set();
  }
}

/** 单个图片的完整上传流程：校验 → 压缩 → 生成 key → 上传 → 插入。 */
async function uploadSingleImage(
  file: File,
  view: EditorView,
  event: DragEvent | null,
  providerId: string,
  limits: ImageValidationLimits,
  compression: ImageCompressionOptions,
  documentPath: string | null,
  existingKeys: Set<string>,
  keyPrefix: string,
): Promise<boolean> {
  // 1. 校验
  const validation = validateImage(file, limits);
  if (!validation.valid) {
    emitImagePasteWarning(validation.error || '图片校验失败');
    return false;
  }

  // 2. 压缩（catch 中直接 return，try 后变量必然已赋值）
  let blob: Blob;
  let width: number;
  let height: number;
  let mimeType: string;
  try {
    const result = await compressImage(file, compression);
    blob = result.blob;
    width = result.width;
    height = result.height;
    mimeType = result.mimeType;
  } catch (err) {
    emitImagePasteWarning(`图片压缩失败：${err instanceof Error ? err.message : String(err)}`);
    return false;
  }

  // 3. 生成对象键（前缀取全局配置，用户在设置中改过的 keyPrefix 生效）
  const fileName = resolveImageFileName(file);
  const objectKey = nextAvailableKey(
    existingKeys,
    buildObjectKey(documentPath, fileName, keyPrefix),
  );

  // 4. 上传
  const base64 = await blobToBase64(blob);
  let url: string;
  try {
    const result = await imagebedUpload({
      providerId,
      objectKey,
      fileName,
      mimeType,
      base64,
    });
    url = result.url;
  } catch (err) {
    emitImagePasteWarning(
      `图片上传失败：${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }

  // 5. 插入编辑器（带 #width=&height= fragment）
  const src = encodeImageSize(url, width || null, height || null);
  insertImageAtCoords(view, event, src, fileName.replace(/\.[^.]+$/, ''));
  return true;
}

/** Blob → base64。 */
async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  return arrayBufferToBase64(buffer);
}

/**
 * 统一图片插入入口。
 *
 * @param files     图片文件列表
 * @param view      TipTap 编辑器视图
 * @param event     触发来源的 DragEvent（粘贴时为 null）
 * @returns 是否至少成功插入一张
 */
export async function insertImages(
  files: File[],
  view: EditorView,
  event: DragEvent | null = null,
): Promise<boolean> {
  const imagebed = useImagebedConfigStore();
  const fileStore = useFileStore();

  // 图床未启用 → 委托现有本地链路
  if (!imagebed.isImagebedUsable) {
    return false;
  }

  const provider = imagebed.activeProvider;
  if (!provider) {
    emitImagePasteWarning('图床未配置可用 Provider，请先在设置中添加。');
    return false;
  }

  const global = imagebed.config.global;
  const limits: ImageValidationLimits = {
    allowedMimeTypes: global.allowedMimeTypes,
    maxSizeMb: global.maxSizeMb,
  };
  const compression: ImageCompressionOptions = {
    compressEnabled: global.compressEnabled,
    quality: global.quality,
    maxDimension: global.maxDimension,
    convertToWebP: global.convertToWebP,
  };

  const documentPath = fileStore.currentFile.path ?? null;
  const existingKeys = await loadExistingKeys(provider.id);

  let anySuccess = false;
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    const ok = await uploadSingleImage(
      file, view, event, provider.id,
      limits, compression, documentPath, existingKeys, global.keyPrefix,
    );
    if (ok) anySuccess = true;
  }

  return anySuccess;
}
