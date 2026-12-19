/**
 * 关系图数据与布局的纯函数。
 *
 * 索引只提供 occurrence 列表；这里负责：
 * 1. 聚合成节点 / 边（去重、统计度数）
 * 2. 小图跑轻量力导向，大图退回同心圆静态布局
 * 逻辑不依赖 DOM，便于单测。
 */

import type { LinkIndex } from '../stores/links';
import { basename, dirname } from './path';

export interface GraphNode {
  path: string;
  label: string;
  folder: string;
  inDegree: number;
  outDegree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  unresolvedCount: number;
  truncatedNodes: boolean;
}

export interface LayoutOptions {
  maxNodes?: number;
  width?: number;
  height?: number;
  iterations?: number;
}

const DEFAULT_MAX_NODES = 500;

/** 稳定的伪随机序号：同一份数据每次打开布局一致。 */
function hashIndex(value: string, modulus: number): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash % modulus;
}

export function buildGraphData(index: LinkIndex, options: LayoutOptions = {}): GraphData {
  const maxNodes = Math.max(1, options.maxNodes ?? DEFAULT_MAX_NODES);
  const degree = new Map<string, { in: number; out: number }>();
  const forPath = (path: string) => {
    const entry = degree.get(path) ?? { in: 0, out: 0 };
    degree.set(path, entry);
    return entry;
  };

  const edgeSet = new Set<string>();
  const edges: GraphEdge[] = [];
  for (const [source, occurrences] of index.bySource) {
    forPath(source);
    for (const occurrence of occurrences) {
      const target = occurrence.resolvedPath;
      if (!target || target === source) continue;
      forPath(target).in += 1;
      forPath(source).out += 1;
      const key = `${source}\u0000${target}`;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      edges.push({ source, target });
    }
  }
  for (const path of index.allFiles) forPath(path);

  const allPaths = [...degree.keys()];
  let visiblePaths = allPaths;
  let truncatedNodes = false;
  if (allPaths.length > maxNodes) {
    visiblePaths = [...allPaths]
      .sort((a, b) => {
        const aScore = degree.get(a)!.in + degree.get(a)!.out;
        const bScore = degree.get(b)!.in + degree.get(b)!.out;
        return bScore - aScore || a.localeCompare(b);
      })
      .slice(0, maxNodes);
    truncatedNodes = true;
  }
  const visible = new Set(visiblePaths);
  const width = options.width ?? 900;
  const height = options.height ?? 650;
  const orbits = Math.max(1, Math.ceil(Math.sqrt(visiblePaths.length)));

  const nodes: GraphNode[] = visiblePaths.map((path, indexInList) => {
    const info = degree.get(path)!;
    const angle = (indexInList / visiblePaths.length) * Math.PI * 2;
    const orbit = Math.floor(indexInList / orbits) + 1;
    const radius = Math.min(width, height) * 0.1 * orbit;
    return {
      path,
      label: basename(path) || path,
      folder: dirname(path),
      inDegree: info.in,
      outDegree: info.out,
      x: width / 2 + Math.cos(angle) * radius,
      y: height / 2 + Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
    };
  });

  return {
    nodes,
    edges: edges.filter((edge) => visible.has(edge.source) && visible.has(edge.target)),
    unresolvedCount: index.unresolved.length,
    truncatedNodes,
  };
}

/**
 * 轻量力导向布局：斥力 + 弹簧 + 向心力。
 * n ≤ 200 用 O(n²)；更大的图保持 buildGraphData 的同心圆布局。
 */
export function runForceLayout(data: GraphData, options: LayoutOptions = {}): GraphNode[] {
  const nodes = data.nodes;
  if (nodes.length === 0) return nodes;
  if (nodes.length > 200) return nodes;

  const width = options.width ?? 900;
  const height = options.height ?? 650;
  const iterations = options.iterations ?? 120;
  const centerX = width / 2;
  const centerY = height / 2;
  const byPath = new Map(nodes.map((node) => [node.path, node]));

  for (let step = 0; step < iterations; step += 1) {
    const cooling = 1 - step / iterations;

    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distance = Math.hypot(dx, dy);
        if (distance < 1) {
          dx = hashIndex(a.path, 17) - 8;
          dy = hashIndex(b.path, 17) - 8;
          distance = Math.max(1, Math.hypot(dx, dy));
        }
        const force = 900 / (distance * distance);
        const fx = (dx / distance) * force;
        const fy = (dy / distance) * force;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    for (const edge of data.edges) {
      const a = byPath.get(edge.source);
      const b = byPath.get(edge.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const force = (distance - 110) * 0.02;
      const fx = (dx / distance) * force;
      const fy = (dy / distance) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    for (const node of nodes) {
      node.vx += (centerX - node.x) * 0.006;
      node.vy += (centerY - node.y) * 0.006;
      node.vx *= 0.8;
      node.vy *= 0.8;
      node.x += node.vx * cooling;
      node.y += node.vy * cooling;
    }
  }

  return nodes;
}

export function nodeRadius(node: GraphNode, scale = 1): number {
  return Math.max(5, Math.min(20, (5 + Math.sqrt(node.inDegree) * 3) * scale));
}
