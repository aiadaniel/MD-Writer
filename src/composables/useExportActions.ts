import type { Ref } from 'vue';
import type { Node as PMNode } from '@tiptap/pm/model';
import { writeHtml } from '../services/tauri/clipboard';
import { message, save } from '../services/tauri/dialog';
import {
  fetchRemoteImageData,
  readLocalImageDataUrl,
  resolveDocumentImagePath,
  saveDocument,
} from '../services/tauri/document';
import { writeBinaryFile } from '../services/tauri/workspace';
import { collectImageSources } from '../utils/export/collect-images';

type EditorRefValue = {
  getContent?: () => string;
  getDoc?: () => PMNode | null;
};
type EditorRef = Ref<EditorRefValue | null>;
type ViewModeRef = Ref<'editor' | 'image'>;

type FileStoreLike = {
  currentFile: {
    path: string | null;
    content: string;
  };
};

type SettingsStoreLike = {
  settings: {
    wechatTheme: string;
    exportHtmlTemplate?: string;
    exportImageWidth?: number;
    exportImageScale?: number;
  };
};

export function useExportActions(options: {
  editorRef: EditorRef;
  activeViewMode: ViewModeRef;
  fileStore: FileStoreLike;
  settingsStore: SettingsStoreLike;
}) {
  const { editorRef, activeViewMode, fileStore, settingsStore } = options;

  function getEditorDoc(): PMNode | null {
    if (!editorRef.value || typeof editorRef.value.getDoc !== 'function') {
      return null;
    }

    return editorRef.value.getDoc();
  }

  function getMarkdown(): string {
    if (!editorRef.value) return fileStore.currentFile.content || '';
    if (typeof editorRef.value.getContent === 'function') {
      return editorRef.value.getContent() || '';
    }
    return fileStore.currentFile.content || '';
  }

  function getBaseName(): string {
    return (
      fileStore.currentFile.path
        ?.split(/[/\\]/)
        .pop()
        ?.replace(/\.(md|markdown|txt)$/i, '') || 'document'
    );
  }

  async function exportHtml() {
    if (!editorRef.value || activeViewMode.value !== 'editor') return;
    const doc = getEditorDoc();
    if (!doc) return;
    const { renderEditorDocToHtmlDocument } = await import('../utils/export-renderer');
    const html = await renderEditorDocToHtmlDocument(doc, {
      themeId: settingsStore.settings.wechatTheme,
      fileName: getBaseName(),
      template: settingsStore.settings.exportHtmlTemplate,
    });
    const baseName = getBaseName();
    const selected = await save({
      title: '导出为 HTML',
      defaultPath: `${baseName}.html`,
      filters: [{ name: 'HTML', extensions: ['html'] }],
    });
    if (!selected) return;
    try {
      // 显式 manual：导出到新路径时磁盘旧内容（若用户覆盖了同名文件）也要进历史
      await saveDocument(selected, html, null, true, undefined, 'manual');
    } catch (error) {
      await message(`HTML 导出失败: ${error}`, { title: '错误', kind: 'error' });
    }
  }

  /** 直接生成 PDF 文件，不弹打印对话框、不打印应用窗口。 */
  async function exportPdf() {
    if (!editorRef.value || activeViewMode.value !== 'editor') return;
    const doc = getEditorDoc();
    if (!doc) return;

    try {
      const [{ renderEditorDocToHtmlDocument }, { renderHtmlToCanvasWithAnchors }, { canvasToPdf }] =
        await Promise.all([
          import('../utils/export-renderer'),
          import('../utils/export/html-to-png'),
          import('../utils/export/pdf'),
        ]);
      const html = await renderEditorDocToHtmlDocument(doc, {
        themeId: settingsStore.settings.wechatTheme,
        fileName: getBaseName(),
        template: settingsStore.settings.exportHtmlTemplate,
      });
      const inlined = await inlineHtmlImages(html);
      const { canvas, headings, links } = await renderHtmlToCanvasWithAnchors(inlined, {
        width: settingsStore.settings.exportImageWidth ?? 880,
        scale: settingsStore.settings.exportImageScale ?? 2,
      });
      // 图像型 PDF 没有文本层，导航靠书签大纲 + 目录链接批注
      const bytes = canvasToPdf(canvas, { headings, canvasLinks: links });

      const selected = await save({
        title: '导出为 PDF',
        defaultPath: `${getBaseName()}.pdf`,
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
      });
      if (!selected) return;
      await writeBinaryFile(selected, bytesToBase64(bytes));
    } catch (error) {
      await message(`PDF 导出失败: ${error}`, { title: '错误', kind: 'error' });
    }
  }

  function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    // 分块拼接，避免超大图片在字符串拼接时占用过多临时内存
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  /** 把图片 src 解析成 data URL（本地文件走 Rust，远程走现有 fetch 命令） */
  async function resolveImageDataUrl(src: string): Promise<string | null> {
    if (src.startsWith('data:')) return src;
    if (/^https?:\/\//i.test(src)) {
      try {
        return await fetchRemoteImageData(src);
      } catch {
        return null;
      }
    }
    if (!fileStore.currentFile.path) return null;
    try {
      const { absolutePath } = await resolveDocumentImagePath(fileStore.currentFile.path, src);
      return await readLocalImageDataUrl(absolutePath);
    } catch {
      return null;
    }
  }

  async function exportWord() {
    if (!editorRef.value || activeViewMode.value !== 'editor') return;
    const doc = getEditorDoc();
    if (!doc) return;

    try {
      const exportRenderer = await import('../utils/export-renderer');
      const exportDoc = exportRenderer.buildExportTree(doc);
      const images: Record<string, import('../utils/export-renderer').DocxImageData> = {};
      for (const src of collectImageSources(exportDoc)) {
        const dataUrl = await resolveImageDataUrl(src);
        if (!dataUrl) continue;
        const match = dataUrl.match(/^data:([^;,]+);base64,([\s\S]+)$/);
        if (!match) continue;
        images[src] = { mime: match[1], base64: match[2] };
      }

      const bytes = exportRenderer.renderDocx(exportDoc, { fileName: getBaseName(), images });

      const selected = await save({
        title: '导出为 Word',
        defaultPath: `${getBaseName()}.docx`,
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      });
      if (!selected) return;
      await writeBinaryFile(selected, bytesToBase64(bytes));
    } catch (error) {
      await message(`Word 导出失败: ${error}`, { title: '错误', kind: 'error' });
    }
  }

  /** 把 HTML 中相对 / 远程图片都换成 data URL，避免 foreignObject → canvas 时污染画布 */
  async function inlineHtmlImages(html: string): Promise<string> {
    const sources = Array.from(html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/gi)).map((match) => match[1]);
    let result = html;
    for (const src of Array.from(new Set(sources))) {
      if (src.startsWith('data:')) continue;
      const dataUrl = await resolveImageDataUrl(src);
      if (!dataUrl) continue;
      result = result.split(`src="${src}"`).join(`src="${dataUrl}"`);
    }
    return result;
  }

  async function exportLongImage() {
    if (!editorRef.value || activeViewMode.value !== 'editor') return;
    const doc = getEditorDoc();
    if (!doc) return;

    try {
      const [{ renderEditorDocToHtmlDocument }, { renderHtmlToCanvasWithAnchors, canvasToPngBytes }] =
        await Promise.all([
          import('../utils/export-renderer'),
          import('../utils/export/html-to-png'),
        ]);
      const html = await renderEditorDocToHtmlDocument(doc, {
        themeId: settingsStore.settings.wechatTheme,
        fileName: getBaseName(),
        template: settingsStore.settings.exportHtmlTemplate,
      });
      const inlined = await inlineHtmlImages(html);
      const { canvas } = await renderHtmlToCanvasWithAnchors(inlined, {
        width: settingsStore.settings.exportImageWidth ?? 880,
        scale: settingsStore.settings.exportImageScale ?? 2,
      });
      const bytes = canvasToPngBytes(canvas);

      const selected = await save({
        title: '导出为长图',
        defaultPath: `${getBaseName()}.png`,
        filters: [{ name: 'PNG 图片', extensions: ['png'] }],
      });
      if (!selected) return;
      await writeBinaryFile(selected, bytesToBase64(bytes));
    } catch (error) {
      await message(`长图导出失败: ${error}`, { title: '错误', kind: 'error' });
    }
  }

  async function copyToWechat() {
    if (!editorRef.value || activeViewMode.value !== 'editor') return;
    const doc = getEditorDoc();
    if (!doc) return;
    const { renderEditorDocToWechatFragment } = await import('../utils/export-renderer');
    const result = renderEditorDocToWechatFragment(doc, {
      themeId: settingsStore.settings.wechatTheme,
    });
    try {
      await writeHtml(result.html, result.text || getMarkdown());
      await message('已转换并复制到剪贴板', { title: '完成', kind: 'info' });
    } catch {
      await message('复制失败', { title: '错误', kind: 'error' });
    }
  }

  return {
    exportHtml,
    exportPdf,
    exportWord,
    exportLongImage,
    copyToWechat,
  };
}
