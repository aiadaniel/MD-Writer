/**
 * 编辑器内链接点击。
 *
 * 处理两类可点击元素：
 * 1. 标准 Markdown 链接 `<a href>` → ⌘/Ctrl+单击交给系统浏览器
 * 2. Wikilink `span[data-wikilink]` → 普通单击按 basename 解析并打开文件
 *
 * 交互取舍：
 * - 标准链接要求 ⌘/Ctrl + 单击，避免抢走「点一下放光标」的高频操作。
 * - Wikilink 是内部导航，普通单击即跳转（Obsidian 风格）；⌘/Ctrl+单击进入源码编辑。
 * - Wikilink 跳转前检查当前文件是否有未保存的更改（单窗口编辑，需先保存）。
 */
import { openUrl } from '../../../services/tauri/opener';
import { wikilinkResolver } from '../../../services/wikilink-resolver';
import { openDocument } from '../../../services/tauri/document';
import { isHeadingRefTarget } from '../../../utils/heading-ref';

/** 只有能交给系统浏览器的协议才外开；`#锚点`、相对路径、javascript: 一律不处理。 */
export function isExternalHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#')) return false;
  return /^(https?:|mailto:)/i.test(trimmed);
}

export interface LinkClickIntent {
  href: string;
  /** macOS ⌘ 键 */
  metaKey: boolean;
  /** Windows/Linux Ctrl 键 */
  ctrlKey: boolean;
}

/** 本次点击是否应该交给系统浏览器打开。 */
export function shouldOpenLink(intent: LinkClickIntent): boolean {
  if (!isExternalHref(intent.href)) return false;
  return intent.metaKey || intent.ctrlKey;
}

/** 从事件目标向上找到最近的 `<a href>`，找不到返回 null。 */
export function findLinkHref(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest('a[href]');
  const href = anchor?.getAttribute('href');
  return href ? href : null;
}

/** 从事件目标向上找到最近的 wikilink span，返回 data-wikilink 值，找不到返回 null。 */
export function findWikilinkTarget(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const span = target.closest('span[data-wikilink]');
  const value = span?.getAttribute('data-wikilink');
  return value ? value : null;
}

/**
 * 处理编辑器内的一次点击。
 *
 * @param onWikilinkOpen wikilink 解析成功后的回调（用于调用方做 dirty 检查、保存确认等）
 * @param baseDir 当前文档所在目录，用于把相对路径 target 解析成绝对路径
 * @returns 是否已接管（true 表示不该再让 ProseMirror 处理该点击）
 */
export function handleEditorLinkClick(
  event: MouseEvent,
  onWikilinkOpen?: (resolvedPath: string) => void | Promise<void>,
  baseDir?: string,
  onHeadingRefJump?: (target: string) => void | Promise<void>,
): boolean {
  // 1. 标准链接：⌘/Ctrl+单击才打开
  const href = findLinkHref(event.target);
  if (href) {
    if (!shouldOpenLink({ href, metaKey: event.metaKey, ctrlKey: event.ctrlKey })) {
      return false;
    }
    void openUrl(href).catch((error: unknown) => {
      console.warn('[Editor] 打开链接失败:', href, error);
    });
    return true;
  }

  // 2. Wikilink：普通单击跳转（⌘/Ctrl+单击由 wikilink 插件 handleClick 接管进入编辑）
  const target = findWikilinkTarget(event.target);
  if (target) {
    // 有修饰键时交给 wikilink 插件的 handleClick 处理编辑
    if (event.metaKey || event.ctrlKey) return false;

    // 当前文档标题引用（#...）：交给编辑器跳转到本文件标题；未找到时由回调修复。
    if (isHeadingRefTarget(target) && onHeadingRefJump) {
      void Promise.resolve(onHeadingRefJump(target));
      return true;
    }

    const resolved = wikilinkResolver.resolve(target, baseDir);
    if (resolved) {
      if (onWikilinkOpen) {
        void Promise.resolve(onWikilinkOpen(resolved));
      } else {
        void openDocument(resolved).catch((error: unknown) => {
          console.warn('[Editor] 打开 wikilink 失败:', target, error);
        });
      }
      return true;
    }
  }

  return false;
}
