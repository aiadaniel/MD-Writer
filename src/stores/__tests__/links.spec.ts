import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { LinkOccurrence, LinkScanResponse } from '../../services/tauri/links';

const scanWorkspaceLinksMock = vi.fn();

vi.mock('../../services/tauri/links', () => ({
  scanWorkspaceLinks: (...args: unknown[]) => scanWorkspaceLinksMock(...args),
}));

import { buildLinkIndex, splitAnchor, useLinksStore } from '../links';
import { wikilinkResolver } from '../../services/wikilink-resolver';

function occurrence(sourcePath: string, rawTarget: string, line = 1): LinkOccurrence {
  return {
    sourcePath,
    line,
    column: 1,
    rawTarget,
    alias: '',
    lineText: `[[${rawTarget}]]`,
    fromBuffer: false,
  };
}

function response(occurrences: LinkOccurrence[], patch: Partial<LinkScanResponse> = {}): LinkScanResponse {
  return {
    requestId: 'req-1',
    occurrences,
    scannedFiles: 1,
    truncated: false,
    skippedLarge: 0,
    elapsedMs: 5,
    ...patch,
  };
}

function setup() {
  setActivePinia(createPinia());
  wikilinkResolver.clear();
  scanWorkspaceLinksMock.mockReset();
  return useLinksStore();
}

describe('splitAnchor', () => {
  it('separates anchor from target', () => {
    expect(splitAnchor('笔记#小节')).toEqual({ target: '笔记', anchor: '小节' });
    expect(splitAnchor('笔记')).toEqual({ target: '笔记', anchor: null });
    expect(splitAnchor('笔记#')).toEqual({ target: '笔记', anchor: null });
  });
});

describe('buildLinkIndex', () => {
  beforeEach(() => {
    wikilinkResolver.clear();
    wikilinkResolver.buildFromTree([
      { is_dir: false, is_md: true, path: '/ws/Target.md', children: null },
      { is_dir: false, is_md: true, path: '/ws/Other.md', children: null },
    ]);
  });

  it('builds outgoing and incoming maps', () => {
    const index = buildLinkIndex([occurrence('/ws/Other.md', 'Target', 7)], false);
    expect(index.bySource.get('/ws/Other.md')).toHaveLength(1);
    expect(index.byTarget.get('/ws/Target.md')).toHaveLength(1);
    expect(index.unresolved).toHaveLength(0);
  });

  it('collects unresolved links', () => {
    const index = buildLinkIndex([occurrence('/ws/Other.md', 'Missing')], false);
    expect(index.unresolved).toHaveLength(1);
    expect(index.unresolved[0].resolvedPath).toBeNull();
  });

  it('records anchor without resolving it', () => {
    const index = buildLinkIndex([occurrence('/ws/Other.md', 'Target#小节')], false);
    expect(index.byTarget.get('/ws/Target.md')?.[0].anchor).toBe('小节');
  });

  it('records ambiguous candidates', () => {
    wikilinkResolver.buildFromTree([
      { is_dir: false, is_md: true, path: '/ws/a/Page.md', children: null },
      { is_dir: false, is_md: true, path: '/ws/b/Page.md', children: null },
    ]);
    const index = buildLinkIndex([occurrence('/ws/a/Other.md', 'Page')], false);
    expect(index.ambiguous.get('Page')).toEqual(['/ws/a/Page.md', '/ws/b/Page.md']);
    expect(index.byTarget.get('/ws/a/Page.md')).toHaveLength(1);
  });
});

describe('useLinksStore', () => {
  it('refreshes index and exposes current file links', async () => {
    const store = setup();
    wikilinkResolver.buildFromTree([
      { is_dir: false, is_md: true, path: '/ws/Target.md', children: null },
    ]);
    scanWorkspaceLinksMock.mockResolvedValue(response([occurrence('/ws/Current.md', 'Target')]));

    await store.refresh({ rootPath: '/ws' });
    store.setCurrentPath('/ws/Current.md');

    expect(store.status).toBe('done');
    expect(store.incoming).toHaveLength(0);
    expect(store.outgoing).toHaveLength(1);
    store.setCurrentPath('/ws/Target.md');
    expect(store.incoming).toHaveLength(1);
  });

  it('ignores stale responses', async () => {
    const store = setup();
    let resolveFirst: ((value: LinkScanResponse) => void) | null = null;
    const first = new Promise<LinkScanResponse>((resolve) => {
      resolveFirst = resolve;
    });
    scanWorkspaceLinksMock.mockReturnValueOnce(first).mockResolvedValueOnce(response([]));

    const stale = store.refresh({ rootPath: '/ws' });
    await store.refresh({ rootPath: '/ws' });
    resolveFirst!(response([occurrence('/ws/Current.md', 'Target')]));
    await stale;

    expect(store.index.bySource.size).toBe(0);
  });

  it('surfaces scan errors', async () => {
    const store = setup();
    scanWorkspaceLinksMock.mockRejectedValue('{"code":"validation_error","message":"目录不存在"}');
    await store.refresh({ rootPath: '/missing' });
    expect(store.status).toBe('error');
    expect(store.error).toBe('目录不存在');
  });
});
