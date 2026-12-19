<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ResolvedOccurrence } from '../../stores/links';
import { basename, dirname } from '../../utils/path';

const props = defineProps<{
  /** 当前文件的入链（谁引用了它） */
  incoming: ResolvedOccurrence[];
  /** 当前文件的出链（它引用了谁） */
  outgoing: ResolvedOccurrence[];
  /** 未解析链接 */
  unresolved: ResolvedOccurrence[];
  /** 当前文件路径，用于决定未解析链接的默认创建目录 */
  currentPath: string | null;
  status: 'idle' | 'scanning' | 'done' | 'error';
  error: string;
  truncated: boolean;
}>();

const emit = defineEmits<{
  /** 文件名 / 说明 / 行号点击：打开对应文件并定位到引用所在行。 */
  (e: 'open-file', path: string, line: number): void;
  (e: 'create-target', rawTarget: string, directory: string): void;
}>();

const filter = ref('');

interface OccurrenceGroup {
  path: string;
  label: string;
  items: ResolvedOccurrence[];
}

const normalizedFilter = computed(() => filter.value.trim().toLowerCase());

function matches(item: ResolvedOccurrence): boolean {
  if (!normalizedFilter.value) return true;
  return (
    item.rawTarget.toLowerCase().includes(normalizedFilter.value) ||
    item.lineText.toLowerCase().includes(normalizedFilter.value) ||
    item.sourcePath.toLowerCase().includes(normalizedFilter.value)
  );
}

function groupBySource(items: ResolvedOccurrence[]): OccurrenceGroup[] {
  const groups = new Map<string, ResolvedOccurrence[]>();
  for (const item of items) {
    if (!matches(item)) continue;
    const list = groups.get(item.sourcePath) ?? [];
    list.push(item);
    groups.set(item.sourcePath, list);
  }
  return [...groups.entries()].map(([path, groupItems]) => ({
    path,
    label: basename(path) || path,
    items: groupItems,
  }));
}

const incomingGroups = computed(() => groupBySource(props.incoming));
const outgoingGroups = computed(() => groupBySource(props.outgoing));
const unresolvedItems = computed(() => props.unresolved.filter(matches));

const collapsedIncoming = ref(false);
const collapsedOutgoing = ref(false);
const collapsedUnresolved = ref(false);

function targetDirectory(item: ResolvedOccurrence): string {
  return item.sourcePath ? dirname(item.sourcePath) : '';
}

function displayTarget(item: ResolvedOccurrence): string {
  return item.alias ? `${item.alias} ← ${item.rawTarget}` : item.rawTarget;
}

/** 入链的文件名与说明都指向来源文件，点击后打开并定位到引用行。 */
function openIncoming(item: ResolvedOccurrence) {
  emit('open-file', item.sourcePath, item.line);
}

/** 出链的说明指向被引用文件；未解析时没有可打开的目标。 */
function openOutgoing(item: ResolvedOccurrence) {
  if (item.resolvedPath) emit('open-file', item.resolvedPath, item.line);
}

function createTarget(item: ResolvedOccurrence) {
  emit('create-target', item.rawTarget, targetDirectory(item));
}

const isEmpty = computed(
  () =>
    incomingGroups.value.length === 0 &&
    outgoingGroups.value.length === 0 &&
    unresolvedItems.value.length === 0,
);
</script>

<template>
  <div class="flex flex-col flex-1 overflow-hidden">
    <div class="px-3 pt-3 pb-2">
      <input
        v-model="filter"
        type="search"
        placeholder="过滤链接或文件…"
        class="w-full px-2 py-1.5 text-xs rounded-md border bg-transparent outline-none"
        style="border-color: var(--border-color); color: var(--text-color)"
      />
    </div>

    <div class="flex-1 overflow-auto px-3 pb-4 text-xs">
      <p
        v-if="status === 'error'"
        class="px-2 py-2"
        style="color: var(--error-color, #e5484d)"
      >
        索引失败：{{ error }}
      </p>
      <p
        v-else-if="isEmpty && status === 'done'"
        class="px-2 py-3 italic"
        style="color: var(--muted-color)"
      >
        没有链接。使用 [[笔记名]] 建立引用。
      </p>

      <!-- 入链 -->
      <section v-if="incomingGroups.length > 0" class="mb-4">
        <button
          type="button"
          class="flex items-center justify-between w-full py-1 font-semibold"
          style="color: var(--text-color)"
          @click="collapsedIncoming = !collapsedIncoming"
        >
          <span>入链 ({{ incoming.length }})</span>
          <span>{{ collapsedIncoming ? '▸' : '▾' }}</span>
        </button>
        <div v-if="!collapsedIncoming">
          <div v-for="group in incomingGroups" :key="group.path" class="mb-2">
            <button
              type="button"
              class="backlink-file-button"
              :title="group.path"
              @click="emit('open-file', group.path, group.items[0]?.line ?? 1)"
            >
              {{ group.label }}
            </button>
            <div
              v-for="item in group.items"
              :key="`${item.sourcePath}:${item.line}:${item.column}`"
              class="flex items-center w-full py-1 pl-2 rounded"
              style="color: var(--text-color)"
            >
              <button
                type="button"
                class="backlink-description-button"
                :title="`打开 ${group.label} 的第 ${item.line} 行`"
                @click="openIncoming(item)"
              >
                {{ displayTarget(item) }}
              </button>
              <button
                type="button"
                class="backlink-line-button"
                :title="`打开 ${group.label} 的第 ${item.line} 行`"
                @click="openIncoming(item)"
              >
                {{ item.line }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- 出链 -->
      <section v-if="outgoingGroups.length > 0" class="mb-4">
        <button
          type="button"
          class="flex items-center justify-between w-full py-1 font-semibold"
          style="color: var(--text-color)"
          @click="collapsedOutgoing = !collapsedOutgoing"
        >
          <span>出链 ({{ outgoing.length }})</span>
          <span>{{ collapsedOutgoing ? '▸' : '▾' }}</span>
        </button>
        <div v-if="!collapsedOutgoing">
          <div v-for="group in outgoingGroups" :key="group.path" class="mb-2">
            <button
              type="button"
              class="backlink-file-button"
              :title="group.path"
              @click="emit('open-file', group.path, group.items[0]?.line ?? 1)"
            >
              {{ group.label }}
            </button>
            <div
              v-for="item in group.items"
              :key="`${item.sourcePath}:${item.line}:${item.column}`"
              class="flex items-center w-full py-1 pl-2 rounded"
              style="color: var(--text-color)"
            >
              <button
                type="button"
                class="backlink-description-button"
                :title="`打开 ${group.label} 的第 ${item.line} 行`"
                @click="openOutgoing(item)"
              >
                {{ displayTarget(item) }}
              </button>
              <button
                type="button"
                class="backlink-line-button"
                :title="`打开 ${group.label} 的第 ${item.line} 行`"
                @click="openOutgoing(item)"
              >
                {{ item.line }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- 未解析 -->
      <section v-if="unresolvedItems.length > 0">
        <button
          type="button"
          class="flex items-center justify-between w-full py-1 font-semibold"
          style="color: var(--text-color)"
          @click="collapsedUnresolved = !collapsedUnresolved"
        >
          <span>未解析 ({{ unresolvedItems.length }})</span>
          <span>{{ collapsedUnresolved ? '▸' : '▾' }}</span>
        </button>
        <div v-if="!collapsedUnresolved">
          <div
            v-for="item in unresolvedItems"
            :key="`${item.sourcePath}:${item.line}:${item.column}`"
            class="flex items-center justify-between py-1 pl-2 rounded"
          >
            <span class="truncate" style="color: var(--muted-color)">{{ displayTarget(item) }}</span>
            <button
              type="button"
              class="ml-2 px-2 py-0.5 rounded border flex-shrink-0"
              style="border-color: var(--border-color); color: var(--primary-color)"
              @click="createTarget(item)"
            >
              创建
            </button>
          </div>
        </div>
      </section>

      <p
        v-if="truncated"
        class="mt-3 px-2 italic"
        style="color: var(--muted-color)"
      >
        部分文件未扫描（超出大小或数量上限）
      </p>
    </div>
  </div>
</template>

<style scoped>
/* 只有文件名与行号本身响应悬停：整行不高亮，避免误以为整行可点击。 */
.backlink-file-button,
.backlink-description-button,
.backlink-line-button {
  border-radius: 4px;
  color: var(--muted-color);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.backlink-description-button {
  min-width: 0;
  padding: 2px 4px;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.backlink-file-button {
  padding: 2px 4px;
  margin-left: -4px;
}

.backlink-line-button {
  margin-left: auto;
  padding: 2px 6px;
  flex-shrink: 0;
}

.backlink-file-button:hover,
.backlink-description-button:hover,
.backlink-line-button:hover {
  background-color: var(--hover-bg);
  color: var(--primary-color);
}
</style>
