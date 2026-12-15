import { invokeCommand } from './client';
import { TAURI_COMMANDS } from './command-names';
import { imagebedFetchImage } from './imagebed';
import type { HistoryOptions, SaveReason } from './history';

export interface DocumentOpenResult {
  path: string;
  content: string;
  lastModifiedMs: number;
  /** 文件实际解码所用的编码名称(如 "utf-8" / "gb18030") */
  encoding: string;
}

export interface DocumentSaveResult {
  path: string;
  lastModifiedMs: number;
  /** 回写时实际使用的编码名称 */
  encoding: string;
  /** 保存前快照失败时的告警：保存本身已经成功，只需状态栏提示。 */
  snapshotWarning?: string;
}

export interface DocumentImageImportResult {
  relativePath: string;
}

export interface DocumentImageResolveResult {
  absolutePath: string;
}

export interface ImageAssetAuthorizationResult {
  path: string;
}

export async function openDocument(path: string) {
  return invokeCommand<DocumentOpenResult>(TAURI_COMMANDS.openDocument, { path });
}

export async function saveDocument(
  path: string,
  content: string,
  expectedLastModifiedMs?: number | null,
  force = false,
  encoding?: string,
  reason?: SaveReason,
  history?: HistoryOptions,
) {
  return invokeCommand<DocumentSaveResult>(TAURI_COMMANDS.saveDocument, {
    path,
    content,
    expectedLastModifiedMs,
    force,
    encoding,
    // 缺省 manual：后端据此决定是否套用自动保存的 5 分钟节流
    reason: reason ?? 'manual',
    history,
  });
}

export async function importDocumentImage(sourcePath: string, documentPath: string) {
  return invokeCommand<DocumentImageImportResult>(TAURI_COMMANDS.importDocumentImage, {
    sourcePath,
    documentPath,
  });
}

export async function saveDocumentImage(
  documentPath: string,
  fileName: string,
  base64Data: string,
) {
  return invokeCommand<DocumentImageImportResult>(TAURI_COMMANDS.saveDocumentImage, {
    documentPath,
    fileName,
    data: base64Data,
  });
}

export async function resolveDocumentImagePath(documentPath: string, relativePath: string) {
  return invokeCommand<DocumentImageResolveResult>(TAURI_COMMANDS.resolveDocumentImagePath, {
    documentPath,
    relativePath,
  });
}

export async function authorizeImageAsset(path: string) {
  return invokeCommand<ImageAssetAuthorizationResult>(TAURI_COMMANDS.authorizeImageAsset, { path });
}

export async function fetchRemoteImageData(url: string) {
  return invokeCommand<string>(TAURI_COMMANDS.fetchRemoteImage, { url });
}

/**
 * 图片显示 / 内联用的统一抓取入口：先匿名抓取（公开桶直接成功）；
 * 失败（私有桶 403 等）时回退到带图床凭据的签名抓取；仍失败返回原始 src，
 * 由调用方降级处理（编辑器显示 broken 占位 / 导出跳过该图）。
 */
export async function fetchImageForDisplay(src: string): Promise<string> {
  try {
    return await fetchRemoteImageData(src);
  } catch {
    try {
      return await imagebedFetchImage(src);
    } catch {
      return src;
    }
  }
}

export async function readLocalImageDataUrl(path: string) {
  return invokeCommand<string>(TAURI_COMMANDS.readLocalImageDataUrl, { path });
}
