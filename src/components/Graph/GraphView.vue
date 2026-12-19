<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { LinkIndex } from '../../stores/links';
import {
  buildGraphData,
  nodeRadius,
  runForceLayout,
  type GraphNode,
} from '../../utils/graph-layout';
import { basename } from '../../utils/path';

const props = defineProps<{
  index: LinkIndex;
  maxNodes?: number;
  showOrphans?: boolean;
}>();

const emit = defineEmits<{
  (e: 'open', path: string): void;
  (e: 'close'): void;
}>();

const WIDTH = 900;
const HEIGHT = 650;

const search = ref('');
const folderFilter = ref('');
const minDegree = ref(0);
const showOrphansLocal = ref(props.showOrphans ?? false);
const nodes = ref<GraphNode[]>([]);
const edges = ref<{ source: string; target: string }[]>([]);
const unresolvedCount = ref(0);
const truncatedNodes = ref(false);
const hovered = ref<string | null>(null);
const selected = ref<string | null>(null);
const svgRef = ref<SVGSVGElement | null>(null);

const transform = ref({ x: 0, y: 0, scale: 1 });
let panning: { x: number; y: number; originX: number; originY: number } | null = null;
let dragging: { node: GraphNode; dx: number; dy: number } | null = null;

const folderOptions = computed(() => {
  const folders = new Set<string>();
  for (const node of nodes.value) {
    if (node.folder) folders.add(node.folder);
  }
  return [...folders].sort();
});

const visibleNodes = computed(() => {
  const query = search.value.trim().toLowerCase();
  return nodes.value.filter((node) => {
    if (query && !node.label.toLowerCase().includes(query) && !node.path.toLowerCase().includes(query)) {
      return false;
    }
    if (folderFilter.value && node.folder !== folderFilter.value) return false;
    const degree = node.inDegree + node.outDegree;
    if (degree < minDegree.value) return false;
    if (!showOrphansLocal.value && degree === 0) return false;
    return true;
  });
});

const visiblePaths = computed(() => new Set(visibleNodes.value.map((node) => node.path)));
const visibleEdges = computed(() =>
  edges.value.filter(
    (edge) => visiblePaths.value.has(edge.source) && visiblePaths.value.has(edge.target),
  ),
);

const neighbors = computed(() => {
  const active = hovered.value ?? selected.value;
  if (!active) return null;
  const set = new Set<string>([active]);
  for (const edge of edges.value) {
    if (edge.source === active) set.add(edge.target);
    if (edge.target === active) set.add(edge.source);
  }
  return set;
});

function nodeById(path: string): GraphNode | undefined {
  return nodes.value.find((node) => node.path === path);
}

function rebuild() {
  const data = buildGraphData(props.index, { maxNodes: props.maxNodes, width: WIDTH, height: HEIGHT });
  nodes.value = runForceLayout(data, { width: WIDTH, height: HEIGHT });
  edges.value = data.edges;
  unresolvedCount.value = data.unresolvedCount;
  truncatedNodes.value = data.truncatedNodes;
  hovered.value = null;
  selected.value = null;
}

function resetLayout() {
  rebuild();
  transform.value = { x: 0, y: 0, scale: 1 };
}

function focusFirstMatch() {
  const first = visibleNodes.value[0];
  if (!first) return;
  transform.value = {
    x: WIDTH / 2 - first.x,
    y: HEIGHT / 2 - first.y,
    scale: 1.2,
  };
  selected.value = first.path;
}

function svgPoint(event: MouseEvent): { x: number; y: number } {
  const rect = svgRef.value?.getBoundingClientRect();
  if (!rect) return { x: 0, y: 0 };
  return {
    x: ((event.clientX - rect.left) * WIDTH) / rect.width,
    y: ((event.clientY - rect.top) * HEIGHT) / rect.height,
  };
}

function onWheel(event: WheelEvent) {
  event.preventDefault();
  const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
  const next = Math.max(0.3, Math.min(3, transform.value.scale * factor));
  transform.value = { ...transform.value, scale: next };
}

function onPointerDown(event: MouseEvent) {
  const target = event.target as Element;
  const nodePath = target.closest('[data-node-path]')?.getAttribute('data-node-path');
  if (nodePath) {
    const node = nodeById(nodePath);
    if (!node) return;
    const point = svgPoint(event);
    dragging = { node, dx: point.x - node.x, dy: point.y - node.y };
    selected.value = nodePath;
    return;
  }
  panning = {
    x: event.clientX,
    y: event.clientY,
    originX: transform.value.x,
    originY: transform.value.y,
  };
}

function onPointerMove(event: MouseEvent) {
  if (dragging) {
    const point = svgPoint(event);
    dragging.node.x = point.x - dragging.dx;
    dragging.node.y = point.y - dragging.dy;
    return;
  }
  if (panning) {
    transform.value = {
      ...transform.value,
      x: panning.originX + event.clientX - panning.x,
      y: panning.originY + event.clientY - panning.y,
    };
  }
}

function onPointerUp() {
  panning = null;
  dragging = null;
}

function onNodeDoubleClick(path: string) {
  emit('open', path);
}

function opacityFor(path: string): number {
  if (!neighbors.value) return 1;
  return neighbors.value.has(path) ? 1 : 0.15;
}

onMounted(() => {
  rebuild();
  void nextTick();
});

watch(
  () => props.index,
  () => rebuild(),
);
watch(
  () => props.maxNodes,
  () => rebuild(),
);
watch(showOrphansLocal, () => rebuild());
</script>

<template>
  <div class="flex flex-col h-full w-full" style="background-color: var(--bg-color)">
    <div
      class="flex-shrink-0 flex flex-wrap items-center gap-2 px-3 py-2 border-b"
      style="border-color: var(--border-color); color: var(--text-color)"
    >
      <button
        type="button"
        class="px-2 py-1 rounded border"
        style="border-color: var(--border-color)"
        title="关闭关系图"
        @click="emit('close')"
      >
        返回编辑
      </button>
      <input
        v-model="search"
        type="search"
        placeholder="搜索节点…"
        class="px-2 py-1 text-xs rounded border bg-transparent outline-none"
        style="border-color: var(--border-color); color: var(--text-color)"
        @keyup.enter="focusFirstMatch"
      />
      <select
        v-model="folderFilter"
        class="px-2 py-1 text-xs rounded border bg-transparent"
        style="border-color: var(--border-color); color: var(--text-color)"
      >
        <option value="">全部文件夹</option>
        <option v-for="folder in folderOptions" :key="folder" :value="folder">{{ folder }}</option>
      </select>
      <label class="flex items-center gap-1 text-xs">
        最少连接
        <input v-model.number="minDegree" type="number" min="0" max="20" class="w-12 px-1 rounded border bg-transparent" style="border-color: var(--border-color)" />
      </label>
      <label class="flex items-center gap-1 text-xs">
        <input v-model="showOrphansLocal" type="checkbox" />
        孤儿节点
      </label>
      <button
        type="button"
        class="px-2 py-1 rounded border"
        style="border-color: var(--border-color)"
        @click="resetLayout"
      >
        重新布局
      </button>
      <span class="ml-auto text-xs" style="color: var(--muted-color)">
        {{ visibleNodes.length }} 节点 / {{ visibleEdges.length }} 边 · {{ unresolvedCount }} 未解析
      </span>
    </div>

    <div class="relative flex-1 overflow-hidden">
      <svg
        ref="svgRef"
        viewBox="0 0 900 650"
        preserveAspectRatio="xMidYMid meet"
        class="w-full h-full"
        style="cursor: grab"
        @wheel="onWheel"
        @mousedown="onPointerDown"
        @mousemove="onPointerMove"
        @mouseup="onPointerUp"
        @mouseleave="onPointerUp"
      >
        <defs>
          <marker id="graph-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path class="graph-arrow" d="M 0 0 L 10 5 L 0 10 z" />
          </marker>
        </defs>
        <g :transform="`translate(${transform.x}, ${transform.y}) scale(${transform.scale})`">
          <line
            v-for="edge in visibleEdges"
            :key="`${edge.source}→${edge.target}`"
            :x1="nodeById(edge.source)?.x ?? 0"
            :y1="nodeById(edge.source)?.y ?? 0"
            :x2="nodeById(edge.target)?.x ?? 0"
            :y2="nodeById(edge.target)?.y ?? 0"
            class="graph-edge"
            stroke-width="1.6"
            marker-end="url(#graph-arrow)"
            :opacity="neighbors && !(neighbors.has(edge.source) && neighbors.has(edge.target)) ? 0.15 : 1"
          />
          <g
            v-for="node in visibleNodes"
            :key="node.path"
            :data-node-path="node.path"
            :transform="`translate(${node.x}, ${node.y})`"
            :opacity="opacityFor(node.path)"
            style="cursor: pointer"
            @mouseenter="hovered = node.path"
            @mouseleave="hovered = null"
            @dblclick="onNodeDoubleClick(node.path)"
          >
            <circle
              :r="nodeRadius(node)"
              :fill="selected === node.path ? 'var(--primary-color)' : 'var(--tag-bg)'"
              :stroke="selected === node.path ? 'var(--primary-color)' : 'var(--muted-color)'"
              stroke-width="1.5"
            />
            <text
              :y="nodeRadius(node) + 13"
              text-anchor="middle"
              font-size="11"
              fill="var(--text-color)"
            >{{ basename(node.label) }}</text>
            <title>{{ node.label }} · 入链 {{ node.inDegree }} / 出链 {{ node.outDegree }}</title>
          </g>
        </g>
      </svg>
      <p
        v-if="truncatedNodes"
        class="absolute bottom-2 left-3 text-xs"
        style="color: var(--muted-color)"
      >
        仅显示度数最高的 {{ visibleNodes.length }} 个节点，可用筛选缩小范围
      </p>
    </div>
  </div>
</template>

<style scoped>
/* 连线不跟随主题边框色：深色主题下边框色可能接近背景，导致图谱几乎不可见。 */
.graph-edge {
  stroke: #64748b;
}

.graph-arrow {
  fill: #64748b;
}

html.dark .graph-edge {
  stroke: #cbd5e1;
}

html.dark .graph-arrow {
  fill: #cbd5e1;
}
</style>
