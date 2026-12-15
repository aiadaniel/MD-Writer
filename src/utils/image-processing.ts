/**
 * 图片校验与压缩工具。
 *
 * 处理顺序：校验 →（可选）缩放与转码 →（可选）按目标体积再压缩 → 上传。
 * SVG / GIF 不压缩只校验；canvas 缩放 + 转码（JPEG/WebP）后再上传。
 */

/** 校验参数。 */
export interface ImageValidationLimits {
  /** 允许的 MIME 类型列表。 */
  allowedMimeTypes: string[];
  /** 单文件大小上限（MB）。 */
  maxSizeMb: number;
}

/** 压缩选项。 */
export interface ImageCompressionOptions {
  /** 是否启用压缩。 */
  compressEnabled: boolean;
  /** 压缩质量 0.0–1.0。 */
  quality: number;
  /** 最大边长（px），0 = 不缩放。 */
  maxDimension: number;
  /** 压缩时是否转 WebP（仅 PNG/JPEG）。 */
  convertToWebP: boolean;
}

/** 校验结果。 */
export interface ValidationResult {
  valid: boolean;
  error?: string;
}

/** 压缩结果。 */
export interface CompressionResult {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
}

/** 不压缩/不转换的 MIME 类型。 */
const NO_COMPRESS_MIMES = new Set(['image/svg+xml', 'image/gif']);

/** Canvas 支持的输出 MIME。 */
const CANVAS_MIME: Record<string, string> = {
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/webp': 'image/webp',
};

/**
 * 校验图片文件：MIME 白名单 + 大小上限。
 * SVG / GIF 只校验不压缩。
 */
export function validateImage(file: File, limits: ImageValidationLimits): ValidationResult {
  const mimeOk = limits.allowedMimeTypes.includes(file.type);
  if (!mimeOk) {
    return { valid: false, error: `不支持的图片格式：${file.type || '未知'}` };
  }
  const sizeBytes = file.size;
  const maxBytes = limits.maxSizeMb * 1024 * 1024;
  if (sizeBytes > maxBytes) {
    return {
      valid: false,
      error: `图片过大：${(sizeBytes / 1024 / 1024).toFixed(1)}MB，超过上限 ${limits.maxSizeMb}MB`,
    };
  }
  return { valid: true };
}

/**
 * 压缩图片：canvas 缩放 + 转码。
 * SVG / GIF 直接返回原文件（不压缩）。
 * 压缩失败时抛出明确错误，不静默返回原图。
 */
export async function compressImage(
  file: File,
  options: ImageCompressionOptions,
): Promise<CompressionResult> {
  // SVG / GIF 不压缩
  if (NO_COMPRESS_MIMES.has(file.type)) {
    const buffer = await file.arrayBuffer();
    return {
      blob: new Blob([buffer], { type: file.type }),
      width: 0,
      height: 0,
      mimeType: file.type,
    };
  }

  if (!options.compressEnabled) {
    const buffer = await file.arrayBuffer();
    return {
      blob: new Blob([buffer], { type: file.type }),
      width: 0,
      height: 0,
      mimeType: file.type,
    };
  }

  const img = await loadImage(file);
  let { width, height } = img;

  // 缩放：仅缩小不放大
  if (options.maxDimension > 0) {
    const maxDim = options.maxDimension;
    if (width > maxDim || height > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }
  }

  // 确定输出格式
  const outputMime = options.convertToWebP && CANVAS_MIME[file.type] === 'image/png'
    ? 'image/webp'
    : CANVAS_MIME[file.type] || file.type;

  // 检测透明通道：PNG→JPEG 会丢透明，有透明则保持 PNG/WebP
  if (outputMime === 'image/jpeg' && file.type === 'image/png') {
    const hasAlpha = await hasTransparentPixel(file);
    if (hasAlpha) {
      // 保持 PNG（不转 JPEG）
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建 canvas 上下文');
      ctx.drawImage(img, 0, 0, width, height);
      const blob = await canvasToBlob(canvas, 'image/png', options.quality);
      if (!blob) throw new Error('压缩失败：canvas 导出为空');
      return { blob, width, height, mimeType: 'image/png' };
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 canvas 上下文');
  ctx.drawImage(img, 0, 0, width, height);

  const blob = await canvasToBlob(canvas, outputMime, options.quality);
  if (!blob) throw new Error('压缩失败：canvas 导出为空');

  // 如果压缩后仍超过 maxSizeMb，降低质量重试
  const maxBytes = 10 * 1024 * 1024; // 兜底，调用方应在外层校验
  if (blob.size > maxBytes) {
    const recompressed = await recompressWithLowerQuality(canvas, outputMime, options.quality, maxBytes);
    return { blob: recompressed.blob, width, height, mimeType: recompressed.mimeType };
  }

  return { blob, width, height, mimeType: outputMime };
}

/** 加载图片元素。 */
function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片解码失败'));
    };
    img.src = url;
  });
}

/** canvas 转 Blob。 */
function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => resolve(blob),
      mimeType,
      quality,
    );
  });
}

/** 检测 PNG 是否有透明像素。 */
async function hasTransparentPixel(file: File): Promise<boolean> {
  const img = await loadImage(file);
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.drawImage(img, 0, 0);
  try {
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 3; i < data.data.length; i += 4) {
      if (data.data[i] < 255) return true;
    }
  } catch {
    // CORS 等原因读不到像素，保守起见判定有透明
    return true;
  }
  return false;
}

/** 降低质量重试压缩（最多 3 轮，每轮降 0.1，最低 0.5，再降边长 20%）。 */
async function recompressWithLowerQuality(
  canvas: HTMLCanvasElement,
  mimeType: string,
  startQuality: number,
  maxBytes: number,
): Promise<{ blob: Blob; mimeType: string }> {
  let quality = startQuality;
  let currentCanvas = canvas;
  let currentWidth = canvas.width;
  let currentHeight = canvas.height;

  for (let round = 0; round < 3; round++) {
    quality = Math.max(0.5, quality - 0.1);
    const blob = await canvasToBlob(currentCanvas, mimeType, quality);
    if (blob && blob.size <= maxBytes) {
      return { blob, mimeType };
    }
    // 降边长 20%
    currentWidth = Math.round(currentWidth * 0.8);
    currentHeight = Math.round(currentHeight * 0.8);
    const resized = document.createElement('canvas');
    resized.width = currentWidth;
    resized.height = currentHeight;
    const ctx = resized.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(currentCanvas, 0, 0, currentWidth, currentHeight);
    currentCanvas = resized;
  }

  throw new Error(`压缩后仍超过大小上限（${(maxBytes / 1024 / 1024).toFixed(0)}MB），请使用更小的图片`);
}
