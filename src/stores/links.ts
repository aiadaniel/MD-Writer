import { defineStore } from 'pinia';
import { normalizeTauriError } from '../services/tauri/client';
import {
  scanWorkspaceLinks,
  type LinkOccurrence,
  type LinkScanOptions,
} from '../services/tauri/links';
import type { SearchBufferOverride } from '../services/tauri/search';
import { wikilinkResolver } from '../services/wikilink-resolver';

export type { LinkOccurrence };

/** 去掉 target 的 `#anchor` 部分，本期只记录 anchor，不参与解析。 */
export function splitAnchor(rawTarget: string): { target: string; anchor: string | null } {
  const index = rawTarget.indexOf('#');
  if (index < 0) return { target: rawTarget, anchor: null };
  return {
    target: rawTarget.slice(0, index),
    anchor: rawTarget.slice(index + 1) || null,
  };
}

export interface ResolvedOccurrence extends LinkOccurrence {
  target: string;
  anchor: string | null;
  resolvedPath: string | null;
}

export interface LinkIndex {
  bySource: Map<string, ResolvedOccurrence[]>;
  byTarget: Map<string, ResolvedOccurrence[]>;
  unresolved: ResolvedOccurrence[];
  ambiguous: Map<string, string[]>;
  /** 工作区内全部 markdown 文件（含孤儿节点），用于关系图。 */
  allFiles: string[];
  builtAt: number;
  truncated: boolean;
}

export const EMPTY_LINK_INDEX: LinkIndex = {
  bySource: new Map(),
  byTarget: new Map(),
  unresolved: [],
  ambiguous: new Map(),
  allFiles: [],
  builtAt: 0,
  truncated: false,
};

/**
 * 用已有文件树构建索引求解结果。
 * 解析口径与反链一致：同名优先同目录，其次浅层路径。
 */
export function buildLinkIndex(
  occurrences: LinkOccurrence[],
  truncated: boolean,
  builtAt = Date.now(),
): LinkIndex {
  const bySource = new Map<string, ResolvedOccurrence[]>();
  const byTarget = new Map<string, ResolvedOccurrence[]>();
  const unresolved: ResolvedOccurrence[] = [];
  const ambiguous = new Map<string, string[]>();

  for (const occurrence of occurrences) {
    const { target, anchor } = splitAnchor(occurrence.rawTarget);
    const candidates = wikilinkResolver.candidatesFor(target);
    const resolvedPath = wikilinkResolver.resolveWithCandidates(target, occurrence.sourcePath);
    if (candidates.length > 1) {
      ambiguous.set(occurrence.rawTarget, candidates);
    }
    const resolved: ResolvedOccurrence = {
      ...occurrence,
      target,
      anchor,
      resolvedPath,
    };

    const fromList = bySource.get(occurrence.sourcePath) ?? [];
    fromList.push(resolved);
    bySource.set(occurrence.sourcePath, fromList);

    if (resolvedPath === null) {
      unresolved.push(resolved);
      continue;
    }
    const toList = byTarget.get(resolvedPath) ?? [];
    toList.push(resolved);
    byTarget.set(resolvedPath, toList);
  }

  return { bySource, byTarget, unresolved, ambiguous, allFiles: wikilinkResolver.allPaths(), builtAt, truncated };
}

interface LinksStoreState {
  index: LinkIndex;
  status: 'idle' | 'scanning' | 'done' | 'error';
  error: string;
  rootPath: string | null;
  /** 当前聚焦文件，决定反链面板展示谁的入链/出链。 */
  currentPath: string | null;
  lastRequestId: string | null;
}

let requestSeq = 0;
function nextRequestId(): string {
  requestSeq += 1;
  return `links-${Date.now()}-${requestSeq}`;
}

export const useLinksStore = defineStore('links', {
  state: (): LinksStoreState => ({
    index: EMPTY_LINK_INDEX,
    status: 'idle',
    error: '',
    rootPath: null,
    currentPath: null,
    lastRequestId: null,
  }),

  getters: {
    incoming(state): ResolvedOccurrence[] {
      return state.currentPath ? state.index.byTarget.get(state.currentPath) ?? [] : [];
    },
    outgoing(state): ResolvedOccurrence[] {
      return state.currentPath ? state.index.bySource.get(state.currentPath) ?? [] : [];
    },
    unresolved(state): ResolvedOccurrence[] {
      return state.index.unresolved;
    },
  },

  actions: {
    clear() {
      this.index = EMPTY_LINK_INDEX;
      this.status = 'idle';
      this.error = '';
      this.rootPath = null;
    },

    /** 直接替换索引（供测试与本地增量更新使用）。 */
    setIndex(index: LinkIndex) {
      this.index = index;
      this.status = 'done';
      this.error = '';
    },

    setCurrentPath(path: string | null) {
      this.currentPath = path;
    },

    /**
     * 扫描工作区索引。请求 id 只会向前推进，过期响应直接丢弃。
     */
    async refresh(options: Omit<LinkScanOptions, 'requestId'> & { rootPath: string }) {
      const requestId = nextRequestId();
      this.lastRequestId = requestId;
      this.rootPath = options.rootPath;
      this.status = 'scanning';

      const overrides: SearchBufferOverride[] = options.bufferOverrides ?? [];
      try {
        const response = await scanWorkspaceLinks({
          requestId,
          rootPath: options.rootPath,
          maxFiles: options.maxFiles,
          maxFileBytes: options.maxFileBytes,
          bufferOverrides: overrides,
        });
        if (this.lastRequestId !== requestId) return;
        this.setIndex(buildLinkIndex(response.occurrences, response.truncated));
      } catch (error) {
        if (this.lastRequestId !== requestId) return;
        this.status = 'error';
        this.error = normalizeTauriError(error).message;
        this.index = EMPTY_LINK_INDEX;
      }
    },
  },
});
