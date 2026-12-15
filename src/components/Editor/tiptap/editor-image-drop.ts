import type { EditorView } from '@tiptap/pm/view';

import { useFileStore } from '../../../stores/file';
import { useImagebedConfigStore } from '../../../stores/imagebedConfig';
import { saveDocumentImage } from '../../../services/tauri/document';
import { arrayBufferToBase64, emitImagePasteWarning } from './editor-image-paste';
import { insertImages } from './editor-image-upload';
import {
  handleEditorTreeImageDrop,
  insertImageAtCoords,
  isTreeImageDrag,
} from './editor-image-tree-drop';
import { handleEditorTreeEntryDrop } from './editor-tree-entry-drop';

const OS_IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'webp',
  'bmp',
]);

function isOsImageFile(file: File): boolean {
  if (file.type?.startsWith('image/')) return true;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return OS_IMAGE_EXTENSIONS.has(ext);
}

function baseNameNoExt(path: string): string {
  const name = path.split(/[\\/]/).pop() || 'image';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * 同步判断拖拽悬停时是否需要允许 drop（阻止默认行为，显示放置光标）。
 * 文件树图片拖拽与 OS 文件拖拽都需要拦截。
 */
export function isEditorImageDragOver(event: DragEvent): boolean {
  if (isTreeImageDrag(event)) return true;
  const types = event.dataTransfer?.types;
  if (types && Array.from(types).includes('Files')) return true;
  return false;
}

/**
 * 统一处理编辑器内的拖放：
 *   0. 文件树非图片节点拖入 —— 生成指向该文件的相对路径 wikilink；
 *   1. 文件树图片拖入 —— 引用已有文件，写入相对路径，不复制到 .images/；
 *   2. OS 文件拖入 —— 读取图片字节落盘到文档同级 .images/，插入相对路径。
 * 返回 true 表示已处理（阻止 ProseMirror 默认处理）。异步落盘在后台执行。
 */
export function handleEditorImageDrop(
  view: EditorView,
  event: DragEvent,
  documentPathOverride?: string | null,
): boolean {
  // 0. 文件树非图片节点（图片会返回 false，继续走下面的插图分支）
  const documentPath = documentPathOverride ?? useFileStore().currentFile.path;
  if (handleEditorTreeEntryDrop(view, event, documentPath)) return true;

  // 1. 文件树拖入（引用已有文件）
  if (handleEditorTreeImageDrop(view, event)) return true;

  // 2. OS 文件拖入
  const files = event.dataTransfer?.files;
  if (!files || files.length === 0) return false;

  event.preventDefault();

  // 图床开启 → 走统一远程上传链路（不需要文档已保存）
  const imagebed = useImagebedConfigStore();
  if (imagebed.isImagebedUsable) {
    void handleOsImageFilesDrop(view, event, documentPath);
    return true;
  }

  // 图床关闭 → 走 .images/ 本地链路（需文档已保存）
  if (!documentPath) {
    emitImagePasteWarning('请先保存文档后再拖入图片，未保存的文档无法将图片保存到本地。');
    return true;
  }

  void handleOsImageFilesDrop(view, event, documentPath);
  return true;
}

async function handleOsImageFilesDrop(
  view: EditorView,
  event: DragEvent,
  documentPath: string | null,
): Promise<void> {
  const files = Array.from(event.dataTransfer?.files ?? []).filter(isOsImageFile);

  // 图床开启 → 走统一远程上传链路（不需要文档已保存）
  const imagebed = useImagebedConfigStore();
  if (imagebed.isImagebedUsable) {
    await insertImages(files, view, event);
    return;
  }

  // 图床关闭 → 走 .images/ 本地链路
  if (!documentPath) return;
  for (const file of files) {
    try {
      const buffer = await file.arrayBuffer();
      const base64 = arrayBufferToBase64(buffer);
      const fileName = file.name?.trim() || `dropped-${Date.now()}.png`;
      const saved = await saveDocumentImage(documentPath, fileName, base64);
      insertImageAtCoords(view, event, saved.relativePath, baseNameNoExt(fileName));
    } catch (err) {
      console.error('Failed to handle dropped image:', err);
      emitImagePasteWarning('图片拖入失败，请重试。');
    }
  }
}
