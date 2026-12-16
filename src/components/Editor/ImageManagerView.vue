<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import { useImagebedConfigStore } from '../../stores/imagebedConfig';
import { useTabsStore } from '../../stores/tabs';
import { imagebedListRecords, imagebedDelete } from '../../services/tauri/imagebed';
import { fetchImageForDisplay } from '../../services/tauri/document';
import { listWorkspaceEntries, readTextFile, writeTextFile } from '../../services/tauri/workspace';
import { confirm } from '../../services/tauri/dialog';
import { writeText } from '../../services/tauri/clipboard';
import { basename } from '../../utils/path';
import type { UploadRecord } from '../../services/tauri/imagebed';

/** 引用该图片的文档（openTabId 有值 = 已打开标签，走内存更新）。 */
interface RefDoc {
  name: string;
  path: string | null;
  openTabId?: string;
}

const props = defineProps<{ rootFolder?: string | null }>();

const store = useImagebedConfigStore();
const tabsStore = useTabsStore();
const records = ref<UploadRecord[]>([]);
const isLoading = ref(false);
const filterProvider = ref<string>('');
const searchQuery = ref('');
const deletingKey = ref<string | null>(null);
/** 正在做删除前引用扫描的记录 key（与 deletingKey 分开，避免按钮文案混淆）。 */
const scanningKey = ref<string | null>(null);
const errorMessage = ref<string | null>(null);
/** 操作成功后的中性提示（如引用清理结果）。 */
const noticeMessage = ref<string | null>(null);
/** 刚复制成功的按钮标识（`记录id:动作`），只点亮被点的那个按钮。 */
const copiedKey = ref<string | null>(null);
/** 缩略图实际可用的显示地址（私有桶经签名抓取后的 data URL）。 */
const resolvedSrcs = ref<Record<string, string>>({});
/** 正在抓取的记录 id，避免并发重复请求。 */
const fetchingIds = ref<Set<string>>(new Set());
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

const providerOptions = computed(() => {
  const opts: Array<{ value: string; label: string }> = [{ value: '', label: '全部' }];
  for (const p of store.enabledProviders) {
    opts.push({ value: p.id, label: p.name });
  }
  return opts;
});

/** Provider 筛选 + 关键词搜索（文件名 / URL / 对象键，不区分大小写）。 */
const filteredRecords = computed(() => {
  const byProvider = filterProvider.value
    ? records.value.filter((r) => r.providerId === filterProvider.value)
    : records.value;
  const query = searchQuery.value.trim().toLowerCase();
  if (!query) return byProvider;
  return byProvider.filter((r) =>
    [r.fileName, r.url, r.key].some((field) => field.toLowerCase().includes(query)),
  );
});

onMounted(async () => {
  if (!store.isLoaded) {
    await store.load();
  }
  await refresh();
});

async function refresh() {
  isLoading.value = true;
  errorMessage.value = null;
  noticeMessage.value = null;
  resolvedSrcs.value = {};
  fetchingIds.value = new Set();
  try {
    records.value = await imagebedListRecords();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err);
  } finally {
    isLoading.value = false;
  }
}

/** 单次扫描最多读取的 Markdown 文件数（与文件树移动重写一致的大仓库保护）。 */
const MAX_SCAN_FILES = 600;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 从文档正文中删除指向 url 的图片引用：
 * 整行只有图片的整行删除；行内嵌在文字中的只删图片语法。
 */
function stripImageReferences(content: string, url: string): string {
  const imageAnywhere = new RegExp(
    `!\\[[^\\]]*\\]\\(${escapeRegExp(url)}(?:\\s+"[^"]*")?\\)`,
    'g',
  );
  const lineIsImageOnly = new RegExp(
    `^\\s*!\\[[^\\]]*\\]\\(${escapeRegExp(url)}(?:\\s+"[^"]*")?\\)\\s*$`,
  );
  const kept: string[] = [];
  for (const line of content.split('\n')) {
    if (lineIsImageOnly.test(line)) continue;
    kept.push(line.replace(imageAnywhere, ''));
  }
  return kept.join('\n');
}

/**
 * 扫描工作区中引用该 URL 的文档（已打开标签的内存内容优先，再扫磁盘 Markdown）。
 * 隐藏目录跳过；读取失败跳过；同一路径只记一次（打开优先）。
 */
async function scanReferences(url: string): Promise<RefDoc[]> {
  const docs = new Map<string, RefDoc>();
  // 已打开标签：内存内容可能比磁盘新（含未保存编辑）
  for (const tab of tabsStore.tabs) {
    if (tab.content.includes(url)) {
      docs.set(tab.path ?? `untitled:${tab.id}`, {
        name: tab.path ? basename(tab.path) : '未命名文档',
        path: tab.path,
        openTabId: tab.id,
      });
    }
  }
  const root = props.rootFolder;
  if (!root) return [...docs.values()];

  const queue: string[] = [root];
  let scanned = 0;
  while (queue.length > 0 && scanned < MAX_SCAN_FILES) {
    const dir = queue.shift() as string;
    let entries;
    try {
      entries = await listWorkspaceEntries(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.kind === 'directory') {
        if (!entry.name.startsWith('.')) queue.push(entry.path);
        continue;
      }
      if (entry.kind !== 'markdown') continue;
      scanned += 1;
      if (docs.has(entry.path)) continue;
      try {
        if ((await readTextFile(entry.path)).includes(url)) {
          docs.set(entry.path, { name: basename(entry.path), path: entry.path });
        }
      } catch {
        // 非 UTF-8 / 权限问题：跳过，不阻塞删除确认
      }
    }
  }
  return [...docs.values()];
}

/** 删除远端后，从引用文档中移除图片引用：打开的走内存（标脏可撤销），其余改写磁盘。 */
async function stripReferences(url: string, docs: RefDoc[]): Promise<string> {
  let updated = 0;
  const failed: string[] = [];
  for (const doc of docs) {
    try {
      if (doc.openTabId) {
        const tab = tabsStore.resolveTab(doc.openTabId);
        const next = stripImageReferences(tab.content, url);
        if (next !== tab.content) {
          tabsStore.updateContent(doc.openTabId, next);
          updated += 1;
        }
        continue;
      }
      if (!doc.path) continue;
      const content = await readTextFile(doc.path);
      const next = stripImageReferences(content, url);
      if (next !== content) {
        await writeTextFile(doc.path, next);
        updated += 1;
      }
    } catch {
      failed.push(doc.name);
    }
  }
  const parts = [`已从 ${updated} 个文档删除引用`];
  if (failed.length > 0) parts.push(`失败：${failed.join('、')}`);
  return parts.join('；');
}

async function handleDelete(record: UploadRecord) {
  const provider = store.providerById(record.providerId);
  if (!provider || provider.kind !== 's3') return;

  scanningKey.value = record.key;
  /** 引用该图片的文档名（扫描失败时回退为空数组，按无引用处理）。 */
  const references = await scanReferences(record.url).catch(() => []);
  scanningKey.value = null;

  const refText = references.length
    ? `\n该图片被 ${references.length} 个文档引用：${references.map((r) => r.name).join('、')}\n删除后这些引用将失效。`
    : '\n当前工作区没有文档引用该图片。';
  const confirmed = await confirm(
    `确定删除图片「${record.fileName}」吗？\n将同时删除远端对象与本地记录，不可恢复。${refText}`,
    {
      title: '删除确认',
      okLabel: '删除',
      cancelLabel: '取消',
    },
  );
  if (!confirmed) {
    return;
  }

  deletingKey.value = record.key;
  try {
    await imagebedDelete(record.providerId, record.key);
    await refresh();

    // 远端已删：再问一次是否连带清理文档引用
    if (references.length > 0) {
      const stripConfirmed = await confirm(
        `远端图片已删除。\n是否同时从 ${references.length} 个文档中删除该图片引用？\n${references
          .map((r) => r.name)
          .join('、')}\n引用删除后文档会标记为已修改（可撤销）。`,
        {
          title: '删除引用',
          okLabel: '删除引用',
          cancelLabel: '保留引用',
        },
      );
      if (stripConfirmed) {
        noticeMessage.value = await stripReferences(record.url, references);
      }
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err);
  } finally {
    deletingKey.value = null;
  }
}

/** 缩略图加载失败（多为私有桶匿名 403）：回退到带凭据的签名抓取。 */
async function resolveThumbSrc(record: UploadRecord) {
  if (fetchingIds.value.has(record.id)) return;
  fetchingIds.value.add(record.id);
  try {
    const src = await fetchImageForDisplay(record.url);
    if (src !== record.url) {
      resolvedSrcs.value = { ...resolvedSrcs.value, [record.id]: src };
    } else {
      // 签名抓取也失败：标记彻底失败，避免每次重渲染再打一次请求
      resolvedSrcs.value = { ...resolvedSrcs.value, [record.id]: '' };
    }
  } catch {
    resolvedSrcs.value = { ...resolvedSrcs.value, [record.id]: '' };
  } finally {
    fetchingIds.value.delete(record.id);
  }
}

/** 复制文本到剪贴板，按钮短暂显示「已复制」。 */
async function copyText(text: string, recordId: string, action: string) {
  try {
    await writeText(text);
    copiedKey.value = `${recordId}:${action}`;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedKey.value = null;
    }, 1500);
  } catch (err) {
    errorMessage.value = `复制失败：${err instanceof Error ? err.message : String(err)}`;
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN');
}
</script>

<template>
  <div class="img-mgr">
    <div class="img-mgr-header">
      <h2>图片管理</h2>
    </div>

    <div class="img-mgr-toolbar">
      <input
        v-model="searchQuery"
        class="img-mgr-search"
        type="text"
        placeholder="搜索文件名 / URL / 对象键"
      />
      <div class="img-mgr-controls">
        <select v-model="filterProvider" class="img-mgr-select">
          <option v-for="opt in providerOptions" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
        <button class="img-mgr-btn" @click="refresh">刷新</button>
      </div>
    </div>

    <div v-if="errorMessage" class="img-mgr-error">{{ errorMessage }}</div>
    <div v-if="noticeMessage" class="img-mgr-notice">{{ noticeMessage }}</div>

    <div v-if="isLoading" class="img-mgr-loading">加载中...</div>

    <div v-else-if="filteredRecords.length === 0" class="img-mgr-empty">
      {{ searchQuery.trim() || filterProvider ? '没有匹配的记录' : '暂无上传记录' }}
    </div>

    <div v-else class="img-mgr-grid">
      <div v-for="record in filteredRecords" :key="record.id" class="img-mgr-card">
        <img
          v-if="resolvedSrcs[record.id] !== ''"
          :src="resolvedSrcs[record.id] ?? record.url"
          :alt="record.fileName"
          class="img-mgr-thumb"
          @error="resolveThumbSrc(record)"
        />
        <div v-else class="img-mgr-thumb img-mgr-thumb-broken" :title="record.url">
          <span>图片无法加载</span>
          <button class="img-mgr-btn img-mgr-retry" @click="resolveThumbSrc(record)">
            重试
          </button>
        </div>
        <div class="img-mgr-info">
          <div class="img-mgr-name" :title="record.fileName">{{ record.fileName }}</div>
          <div class="img-mgr-meta">
            {{ formatSize(record.size) }} · {{ formatDate(record.createdAtMs) }}
          </div>
          <div class="img-mgr-url" :title="record.url">{{ record.url }}</div>
        </div>
        <div class="img-mgr-actions">
          <button
            class="img-mgr-btn"
            :class="{ 'img-mgr-btn-success': copiedKey === `${record.id}:url` }"
            title="复制图片 URL"
            @click="copyText(record.url, record.id, 'url')"
          >
            {{ copiedKey === `${record.id}:url` ? '✓ 已复制' : '复制 URL' }}
          </button>
          <button
            class="img-mgr-btn"
            :class="{ 'img-mgr-btn-success': copiedKey === `${record.id}:md` }"
            title="复制 Markdown 引用"
            @click="copyText(record.markdown, record.id, 'md')"
          >
            {{ copiedKey === `${record.id}:md` ? '✓ 已复制' : '复制 MD' }}
          </button>
          <button
            v-if="store.providerById(record.providerId)?.kind === 's3'"
            class="img-mgr-btn img-mgr-btn-danger"
            :disabled="deletingKey === record.key || scanningKey === record.key"
            @click="handleDelete(record)"
          >
            {{
              scanningKey === record.key
                ? '扫描中...'
                : deletingKey === record.key
                  ? '删除中...'
                  : '删除'
            }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.img-mgr {
  padding: 20px;
  max-width: 900px;
  margin: 0 auto;
}

.img-mgr-header {
  margin-bottom: 12px;
}

.img-mgr-header h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}

.img-mgr-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
}

.img-mgr-search {
  flex: 1;
  min-width: 0;
  padding: 6px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-color);
  color: var(--text-color);
  font-size: 13px;
}

.img-mgr-search:focus {
  outline: none;
  border-color: var(--primary-color, #6366f1);
}

.img-mgr-controls {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.img-mgr-select,
.img-mgr-btn {
  padding: 6px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-color);
  color: var(--text-color);
  font-size: 13px;
  cursor: pointer;
}

.img-mgr-btn:hover {
  background: var(--hover-bg);
}

.img-mgr-btn-danger {
  color: #ef4444;
  border-color: #ef4444;
}

.img-mgr-error {
  padding: 10px 14px;
  background: rgba(239, 68, 68, 0.1);
  color: #ef4444;
  border-radius: 8px;
  font-size: 13px;
  margin-bottom: 12px;
}

.img-mgr-notice {
  padding: 10px 14px;
  background: rgba(34, 197, 94, 0.1);
  color: #22c55e;
  border-radius: 8px;
  font-size: 13px;
  margin-bottom: 12px;
}

.img-mgr-loading,
.img-mgr-empty {
  padding: 40px;
  text-align: center;
  color: var(--muted-color);
  font-size: 14px;
}

.img-mgr-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 16px;
}

.img-mgr-card {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  overflow: hidden;
  background: var(--bg-color);
}

.img-mgr-thumb {
  width: 100%;
  height: 140px;
  object-fit: cover;
  background: var(--bg-secondary);
}

.img-mgr-thumb-broken {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--muted-color);
  font-size: 12px;
}

.img-mgr-retry {
  padding: 3px 10px;
  font-size: 11px;
}

.img-mgr-info {
  padding: 10px 12px;
  flex: 1;
}

.img-mgr-name {
  font-weight: 600;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.img-mgr-meta {
  font-size: 11px;
  color: var(--muted-color);
  margin-top: 2px;
}

.img-mgr-url {
  font-size: 11px;
  color: var(--muted-color);
  margin-top: 4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.img-mgr-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px 12px;
}

.img-mgr-actions .img-mgr-btn {
  padding: 4px 10px;
  font-size: 12px;
}

.img-mgr-btn-success {
  color: #22c55e;
  border-color: #22c55e;
}

.img-mgr-card > button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
