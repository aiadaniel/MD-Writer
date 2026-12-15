<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import { useImagebedConfigStore } from '../../stores/imagebedConfig';
import { imagebedListRecords, imagebedDelete } from '../../services/tauri/imagebed';
import type { UploadRecord } from '../../services/tauri/imagebed';

const store = useImagebedConfigStore();
const records = ref<UploadRecord[]>([]);
const isLoading = ref(false);
const filterProvider = ref<string>('');
const deletingKey = ref<string | null>(null);
const errorMessage = ref<string | null>(null);

const providerOptions = computed(() => {
  const opts: Array<{ value: string; label: string }> = [{ value: '', label: '全部' }];
  for (const p of store.enabledProviders) {
    opts.push({ value: p.id, label: p.name });
  }
  return opts;
});

const filteredRecords = computed(() => {
  if (!filterProvider.value) return records.value;
  return records.value.filter((r) => r.providerId === filterProvider.value);
});

onMounted(async () => {
  if (!store.isLoaded) {
    await store.load();
  }
  await refresh();
});

async function refresh() {
  isLoading.value = true;
  try {
    records.value = await imagebedListRecords();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err);
  } finally {
    isLoading.value = false;
  }
}

async function handleDelete(record: UploadRecord) {
  const provider = store.providerById(record.providerId);
  if (!provider || provider.kind !== 's3') return;

  deletingKey.value = record.key;
  try {
    await imagebedDelete(record.providerId, record.key);
    await refresh();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : String(err);
  } finally {
    deletingKey.value = null;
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

    <div v-if="isLoading" class="img-mgr-loading">加载中...</div>

    <div v-else-if="filteredRecords.length === 0" class="img-mgr-empty">
      暂无上传记录
    </div>

    <div v-else class="img-mgr-grid">
      <div v-for="record in filteredRecords" :key="record.id" class="img-mgr-card">
        <img :src="record.url" :alt="record.fileName" class="img-mgr-thumb" />
        <div class="img-mgr-info">
          <div class="img-mgr-name" :title="record.fileName">{{ record.fileName }}</div>
          <div class="img-mgr-meta">
            {{ formatSize(record.size) }} · {{ formatDate(record.createdAtMs) }}
          </div>
          <div class="img-mgr-url" :title="record.url">{{ record.url }}</div>
        </div>
        <button
          v-if="store.providerById(record.providerId)?.kind === 's3'"
          class="img-mgr-btn img-mgr-btn-danger"
          :disabled="deletingKey === record.key"
          @click="handleDelete(record)"
        >
          {{ deletingKey === record.key ? '删除中...' : '删除' }}
        </button>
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
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
}

.img-mgr-header h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}

.img-mgr-controls {
  display: flex;
  gap: 8px;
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

.img-mgr-card > button {
  margin: 0 12px 12px;
  padding: 6px 12px;
  border: 1px solid #ef4444;
  border-radius: 8px;
  background: transparent;
  color: #ef4444;
  font-size: 12px;
  cursor: pointer;
  align-self: flex-start;
}

.img-mgr-card > button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
