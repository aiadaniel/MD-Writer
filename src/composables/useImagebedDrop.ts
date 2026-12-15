/**
 * 图床拖拽上传链路（独立模块，App.vue 动态 import）。
 *
 * 为什么单独成模块：图床服务（S3 签名等）与配置 store 体积不小，
 * App.vue 静态导入会把它们打进主 bundle，拖慢启动与设置首开。
 * 改为「拖入图片时才加载」，主 bundle 不再携带图床代码。
 */

import { useImagebedConfigStore } from '../stores/imagebedConfig';
import { imagebedReadFileAsBase64, imagebedUpload } from '../services/tauri/imagebed';
import { basename } from '../utils/path';

export interface ImagebedDropContext {
  showWarning: (message: string) => void;
  getDocPath: () => string | null;
  isSourceMode: () => boolean;
  insertIntoSource: (text: string) => void;
  /** 返回 false 表示插入失败，由调用方统一提示。 */
  insertIntoEditor: (src: string, alt: string) => boolean;
}

/** 图床是否可用：总开关打开 + 存在启用的 Provider。 */
export function isImagebedUsable(): boolean {
  return useImagebedConfigStore().isImagebedUsable;
}

/** 获取本地文件大小（字节）。 */
async function getFileSize(path: string): Promise<number> {
  try {
    const base64 = await imagebedReadFileAsBase64(path);
    // base64 长度 × 3/4 ≈ 原始字节数
    return Math.round(base64.length * 3 / 4);
  } catch {
    return 0;
  }
}

/** 生成图床对象键。 */
function buildImageBedKey(docPath: string | null, fileName: string, keyPrefix: string): string {
  const prefix = keyPrefix.trim().replace(/^\/+|\/+$/g, '') || 'md-writer';
  const docName = docPath
    ? (docPath.split(/[\\/]/).pop() || '未命名文档').replace(/\.(md|markdown)$/, '')
    : '未命名文档';
  const safeName = fileName.replace(/[\/\\]/g, '').replace(/\.\./g, '').trim();
  return `${prefix}/${docName}/${safeName}`;
}

/** 图床开启时：读取文件 → 上传 → 插入远程 URL。 */
export async function handleImagebedDrop(path: string, ctx: ImagebedDropContext): Promise<void> {
  const imagebed = useImagebedConfigStore();
  const provider = imagebed.activeProvider;
  if (!provider) {
    ctx.showWarning('图床未配置可用 Provider，请先在设置中添加。');
    return;
  }

  const global = imagebed.config.global;
  const docPath = ctx.getDocPath();
  const fileName = basename(path) || `dropped-${Date.now()}.png`;
  const ext = path.split('.').pop()?.toLowerCase() || 'png';
  const mimeType = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
    : ext === 'gif' ? 'image/gif'
    : ext === 'svg' ? 'image/svg+xml'
    : ext === 'webp' ? 'image/webp'
    : 'image/png';

  // 校验
  const maxBytes = global.maxSizeMb * 1024 * 1024;
  const fileSize = await getFileSize(path);
  if (fileSize > maxBytes) {
    ctx.showWarning(`图片过大：超过上限 ${global.maxSizeMb}MB`);
    return;
  }
  if (!global.allowedMimeTypes.includes(mimeType)) {
    ctx.showWarning(`不支持的图片格式：${mimeType}`);
    return;
  }

  try {
    const base64 = await imagebedReadFileAsBase64(path);
    const objectKey = buildImageBedKey(docPath, fileName, global.keyPrefix);
    const result = await imagebedUpload({
      providerId: provider.id,
      objectKey,
      fileName,
      mimeType,
      base64,
    });
    const src = result.url;
    const alt = fileName.replace(/\.[^.]+$/, '');
    if (ctx.isSourceMode()) {
      ctx.insertIntoSource(`![](${src})`);
    } else if (!ctx.insertIntoEditor(src, alt)) {
      ctx.showWarning('当前视图无法插入图片，请切换到编辑视图后重试。');
    }
  } catch (error) {
    console.error('Failed to upload dropped image to image bed:', error);
    ctx.showWarning(`图片上传失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
