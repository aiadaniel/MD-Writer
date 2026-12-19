import type { Ref } from 'vue';
import { reactive, ref } from 'vue';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import type { SidebarOutlineItem } from '../components/Editor/SidebarOutlinePanel.vue';

export type OutlineItem = SidebarOutlineItem;

export type AppEditorExpose = {
  scrollToPos: (pos: number) => void;
  openSearch: (showReplace?: boolean) => void;
  /** 按源码行号定位光标，并把该行滚动到视口约 40% 高度处。 */
  gotoLine?: (line: number) => void;
  /** 按源码行列定位并选中命中词（跨文件搜索结果跳转用）。 */
  gotoLineColumn?: (line: number, column: number, matchLen?: number) => void;
  /** 把 300ms 防抖里待写入的内容立刻落库（保存 / 切标签 / 关闭前调用）。 */
  flushUpdate?: () => void;
  getScrollTop?: () => number;
  setScrollTop?: (top: number) => void;
  /** 按源码行号定位光标（不改变视图模式），用于标签切换后的光标恢复。 */
  setCursorLine?: (line: number) => void;
  getContent?: () => string;
  getDoc?: () => PMNode | null;
  getSelectionMarkdown?: () => string;
  /** 插入 Markdown 文本：有选区则替换，无选区则插入到光标处。 */
  insertMarkdown?: (markdown: string) => Promise<boolean>;
  /** 删除当前选区（含失焦后记忆的选区）；工具栏「剪切」使用。 */
  deleteSelection?: () => boolean;
  /** 当前是否有可加链接的选区（「格式 → 链接」据此判断能否执行）。 */
  canApplyLink?: () => boolean;
  /** 选区所在链接地址（不在链接内为 null），用于编辑链接时预填。 */
  getActiveLinkHref?: () => string | null;
  /** 把选区设为链接；成功后立即落库。 */
  applyLink?: (href: string) => boolean;
  /** 移除选区内的链接（保留文字）。 */
  removeLink?: () => boolean;
  /** 在当前光标 / 选区处插入一个当前文档标题引用。 */
  insertHeadingRef?: (target: string, alias: string) => boolean;
  /** 修复一个已失效的标题引用（替换为新 target / alias）。 */
  repairHeadingRef?: (oldTarget: string, target: string, alias: string) => boolean;
  /** 在当前光标处插入图片节点（窗口级拖入图片用）。 */
  insertImage?: (src: string, alt: string) => boolean;
  getEditorView: () => EditorView | null;
  hasFocus?: () => boolean;
  focus: () => void;
  executeCommand?: (commandId: string) => boolean;
  /** 收起全部标题。 */
  collapseAllHeadings?: () => boolean;
  /** 展开全部标题。 */
  expandAllHeadings?: () => boolean;
};

export type AppEditorUpdatePayload = {
  wordCount?: number;
  cursor?: { line: number; col: number };
  selectionText?: string;
  outline?: OutlineItem[];
  /** 大纲反向高亮：当前视口顶部对应的标题 pos。 */
  activeOutlinePos?: number | null;
  /** 光标是否位于表格单元格内（顶部「表格」菜单据此启用 / 置灰）。 */
  inTable?: boolean;
  /** 「表格」菜单各项可用性（命令 id → 可执行）；合并 / 拆分按单元格选区状态细分。 */
  tableMenu?: Record<string, boolean>;
};

/**
 * 编辑器展示态（状态栏 / 大纲面板）。
 *
 * 多标签后编辑器是「每个标签一个实例」，这里不再自己持有活动实例引用，
 * 而是接收外部传入的 `activeEditorRef`（活动标签对应的实例），
 * `stats/outlineItems` 仍是全局展示态，由 App 在切换标签时按标签缓存投影过来。
 */
export function useAppEditorState(externalEditorRef?: Ref<AppEditorExpose | null>) {
  const editorRef = externalEditorRef ?? ref<AppEditorExpose | null>(null);
  const stats = reactive({
    wordCount: 0,
    cursor: { line: 1, col: 1 },
    selectionText: '',
  });
  const outlineItems = ref<OutlineItem[]>([]);
  const activeOutlinePos = ref<number | null>(null);

  function handleEditorUpdate(data: AppEditorUpdatePayload) {
    if (data.wordCount !== undefined) stats.wordCount = data.wordCount;
    if (data.cursor) stats.cursor = data.cursor;
    if (data.selectionText !== undefined) stats.selectionText = data.selectionText;
    if (data.outline) {
      outlineItems.value = data.outline;
      // 切换文档或删除标题后旧 pos 已失效，清掉避免高亮残留；后续滚动会上报新的值
      if (activeOutlinePos.value !== null && !data.outline.some((i) => i.pos === activeOutlinePos.value)) {
        activeOutlinePos.value = null;
      }
    }
    if (data.activeOutlinePos !== undefined) activeOutlinePos.value = data.activeOutlinePos;
  }

  function scrollToHeading(pos: number) {
    activeOutlinePos.value = pos;
    editorRef.value?.scrollToPos(pos);
  }

  return {
    editorRef,
    stats,
    outlineItems,
    activeOutlinePos,
    handleEditorUpdate,
    scrollToHeading,
  };
}
