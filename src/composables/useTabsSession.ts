import { onUnmounted, ref, watch } from 'vue';
import { useTabsStore } from '../stores/tabs';
import { clearSession, readSession, writeSession } from '../services/tauri/session';
import { currentWindowLabel } from '../services/tauri/window';
import { authorizeImageAsset } from '../services/tauri/document';
import { toAssetUrl } from '../services/tauri/asset';
import { message } from '../services/tauri/dialog';

/**
 * 窗口会话持久化：把「开了哪些标签、当前是哪个、未保存内容与光标」写到
 * `~/.md-writer/sessions/<label>.json`，下次启动原样恢复。
 *
 * 关键设计：
 * - **恢复期间不写盘**：启动时标签先是空白占位，若此时就落盘会把会话覆盖成空的。
 *   所有写入都等 `restoreSession()` 结束、`enabled` 置位之后。
 * - **按浅层标识触发**：只 watch 标签身份/路径/脏标记/活动项/视图/搜索词，
 *   不 watch 内容本身（否则每次击键都要序列化整份文档）。内容与滚动位置
 *   由 15 秒保底定时器和显式 `flushSession()`（保存、关闭标签、关窗口）兜住。
 * - **脏标签的内容必须进会话**：重启后未保存的编辑不能丢，这是会话存在的理由。
 */

interface TabsSessionOptions {
  /** 把指定路径读进指定标签；返回 false 表示文件读不到（已被删除/移动）。 */
  loadTab?: (tabId: string, path: string) => Promise<boolean>;
}

/** 浅层变更后的写盘防抖。 */
const WRITE_DEBOUNCE_MS = 500;

/** 保底写盘间隔：覆盖「只改了内容/滚动了页面」这类不进浅层标识的变化。 */
const PERIODIC_FLUSH_MS = 15_000;

export interface RestoreResult {
  restored: boolean;
  missingFiles: string[];
}

export function useTabsSession(options: TabsSessionOptions = {}) {
  const tabsStore = useTabsStore();
  const windowLabel = currentWindowLabel();

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let periodicTimer: ReturnType<typeof setInterval> | null = null;
  let stopWatcher: (() => void) | null = null;
  let enabled = false;
  let writing = false;
  let pendingWrite = false;
  let lastWrittenSignature = '';

  /**
   * 快照超出上限时的提示（状态栏展示）。
   * 超限的未命名/脏标签只留下路径骨架，重启后拿不到内容，必须让用户看见，
   * 否则「重启恢复」会静默丢掉一段编辑。
   */
  const snapshotWarning = ref<string | null>(null);

  /** 会话快照超限的用户提示文案。 */
  const SNAPSHOT_TRUNCATED_MESSAGE = '部分未保存内容超出会话上限，重启后仅能恢复文件路径';

  /**
   * 浅层标识：任何一项变化都值得重写会话。
   * 不含整份 content（序列化成本高），只带内容长度——打字会让长度变化，
   * 从而在停手 500ms 后落一次盘；等长替换这类边缘情况由保底定时器覆盖。
   */
  function identitySignature(): string {
    const tabs = tabsStore.tabs
      .map(
        (tab) =>
          `${tab.id}\u0001${tab.path ?? ''}\u0001${tab.isDirty ? 1 : 0}\u0001${tab.content.length}\u0001${tab.cursor.line}:${tab.cursor.col}\u0001${tab.view.viewMode}\u0001${tab.view.isSourceMode ? 1 : 0}\u0001${tab.view.imagePath ?? ''}\u0001${tab.search.query}`,
      )
      .join('\u0002');
    return `${tabsStore.activeTabId}\u0003${tabs}`;
  }

  async function writeNow(): Promise<void> {
    if (!enabled) return;
    if (writing) {
      pendingWrite = true;
      return;
    }
    writing = true;
    try {
      lastWrittenSignature = identitySignature();
      const payload = tabsStore.snapshot();
      await writeSession(windowLabel, payload);
      // 写盘成功后再报超限：写失败时进程重启同样拿不到内容，但那是另一个问题
      snapshotWarning.value = payload.truncated ? SNAPSHOT_TRUNCATED_MESSAGE : null;
    } catch (error) {
      // 会话写失败不能影响编辑，只在控制台留痕
      console.error('[session] 写入会话失败:', error);
    } finally {
      writing = false;
      if (pendingWrite) {
        pendingWrite = false;
        void writeNow();
      }
    }
  }

  function scheduleWrite(): void {
    if (!enabled) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (identitySignature() === lastWrittenSignature) return;
      void writeNow();
    }, WRITE_DEBOUNCE_MS);
  }

  function startWatching(): void {
    stopWatcher = watch(
      () => identitySignature(),
      () => scheduleWrite(),
    );
    periodicTimer = setInterval(() => {
      if (identitySignature() === lastWrittenSignature) return;
      void writeNow();
    }, PERIODIC_FLUSH_MS);
  }

  /**
   * 恢复会话。必须在使用窗口打开参数之前调用：先恢复标签，再把启动参数里的文件
   * 叠加打开/激活，顺序反过来会让会话把新开的文件盖掉。
   */
  async function restoreSession(): Promise<RestoreResult> {
    const missingFiles: string[] = [];
    let payload = null;
    try {
      payload = await readSession(windowLabel);
    } catch (error) {
      console.error('[session] 读取会话失败，按空会话启动:', error);
    }

    if (payload && payload.tabs.length > 0) {
      tabsStore.restore(payload);

      // 并行加载所有标签的文件，减少串行 IPC 等待。
      // 每个标签的加载互相独立（读盘 + 更新对应 tab），并行后多标签恢复可显著提速。
      const loadTasks = [...tabsStore.tabs].map(async (tab) => {
        if (tab.view.viewMode === 'image') {
          // asset URL 是运行时授权的，不进会话，恢复后要重新授权
          if (!tab.view.imagePath) return;
          try {
            const authorized = await authorizeImageAsset(tab.view.imagePath);
            tab.view.imagePreviewUrl = toAssetUrl(authorized.path);
          } catch {
            tab.fileDeleted = true;
            missingFiles.push(tab.view.imagePath);
          }
          return;
        }

        // 脏标签用会话里的内容快照，不能从盘读（盘上是旧版本）
        if (!tab.path || tab.hasUserEdit) return;
        const loaded = options.loadTab ? await options.loadTab(tab.id, tab.path) : true;
        if (!loaded) {
          tab.fileDeleted = true;
          missingFiles.push(tab.path);
        }
      });
      await Promise.all(loadTasks);
    }

    // 恢复完成后才允许写盘，避免空白占位覆盖真实会话
    enabled = true;
    lastWrittenSignature = identitySignature();
    startWatching();

    if (missingFiles.length > 0) {
      const preview = missingFiles.slice(0, 3).join('、');
      const suffix = missingFiles.length > 3 ? ` 等 ${missingFiles.length} 个文件` : '';
      await message(
        `${preview}${suffix} 已不在原位置，标签已保留，可用「另存为」把内容写到新位置。`,
        { title: '部分文件无法恢复', kind: 'warning' },
      );
    }

    return { restored: Boolean(payload && payload.tabs.length > 0), missingFiles };
  }

  /** 立即写盘（关闭标签、保存、关闭窗口前调用）。 */
  async function flushSession(): Promise<void> {
    if (!enabled) return;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    await writeNow();
  }

  /** 丢弃本窗口会话（调试/重置用）。 */
  async function resetSession(): Promise<void> {
    enabled = false;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    try {
      await clearSession(windowLabel);
    } catch (error) {
      console.error('[session] 删除会话文件失败:', error);
    }
    enabled = true;
    lastWrittenSignature = identitySignature();
    snapshotWarning.value = null;
  }

  onUnmounted(() => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = null;
    if (periodicTimer) clearInterval(periodicTimer);
    periodicTimer = null;
    stopWatcher?.();
    stopWatcher = null;
    enabled = false;
  });

  return {
    windowLabel,
    restoreSession,
    flushSession,
    resetSession,
    scheduleWrite,
    snapshotWarning,
  };
}
