import { describe, expect, it } from 'vitest';
import { buildGraphData, nodeRadius, runForceLayout } from '../graph-layout';
import type { LinkIndex } from '../../stores/links';

function makeIndex(patch: Partial<LinkIndex> = {}): LinkIndex {
  return {
    bySource: new Map(),
    byTarget: new Map(),
    unresolved: [],
    ambiguous: new Map(),
    allFiles: [],
    builtAt: 0,
    truncated: false,
    ...patch,
  };
}

describe('buildGraphData', () => {
  it('deduplicates edges between the same files', () => {
    const occurrence = (line: number) => ({
      sourcePath: '/ws/A.md',
      line,
      column: 1,
      rawTarget: 'B',
      alias: '',
      lineText: '[[B]]',
      fromBuffer: false,
      target: 'B',
      anchor: null,
      resolvedPath: '/ws/B.md',
    });
    const data = buildGraphData(
      makeIndex({
        bySource: new Map([['/ws/A.md', [occurrence(1), occurrence(2)]]]),
        byTarget: new Map([['/ws/B.md', [occurrence(1), occurrence(2)]]]),
        allFiles: ['/ws/A.md', '/ws/B.md'],
      }),
    );

    expect(data.nodes).toHaveLength(2);
    expect(data.edges).toEqual([{ source: '/ws/A.md', target: '/ws/B.md' }]);
    expect(data.nodes.find((node) => node.path === '/ws/B.md')?.inDegree).toBe(2);
  });

  it('excludes self loops', () => {
    const data = buildGraphData(
      makeIndex({
        bySource: new Map([
          [
            '/ws/A.md',
            [
              {
                sourcePath: '/ws/A.md',
                line: 1,
                column: 1,
                rawTarget: 'A',
                alias: '',
                lineText: '[[A]]',
                fromBuffer: false,
                target: 'A',
                anchor: null,
                resolvedPath: '/ws/A.md',
              },
            ],
          ],
        ]),
      }),
    );
    expect(data.edges).toHaveLength(0);
  });

  it('caps the visible nodes by highest degree', () => {
    const occurrence = (source: string, target: string) => ({
      sourcePath: source,
      line: 1,
      column: 1,
      rawTarget: target,
      alias: '',
      lineText: '',
      fromBuffer: false,
      target,
      anchor: null,
      resolvedPath: target,
    });
    const data = buildGraphData(
      makeIndex({
        bySource: new Map([['/ws/A.md', [occurrence('/ws/A.md', '/ws/B.md')]]]),
        allFiles: ['/ws/A.md', '/ws/B.md', '/ws/C.md'],
      }),
      { maxNodes: 2 },
    );

    expect(data.nodes.map((node) => node.path)).toEqual(['/ws/A.md', '/ws/B.md']);
    expect(data.truncatedNodes).toBe(true);
  });
});

describe('runForceLayout', () => {
  it('moves nodes away from their initial concentric positions', () => {
    const data = buildGraphData(
      makeIndex({
        allFiles: ['/ws/A.md', '/ws/B.md'],
      }),
    );
    const before = data.nodes.map((node) => ({ x: node.x, y: node.y }));
    const after = runForceLayout(data, { iterations: 20 });
    expect(after.some((node, index) => Math.abs(node.x - before[index].x) > 0.01)).toBe(true);
  });

  it('leaves large graphs untouched', () => {
    const allFiles = Array.from({ length: 201 }, (_, i) => `/ws/${i}.md`);
    const data = buildGraphData(makeIndex({ allFiles }));
    const before = data.nodes.map((node) => node.x);
    runForceLayout(data);
    expect(data.nodes.map((node) => node.x)).toEqual(before);
  });
});

describe('nodeRadius', () => {
  it('grows with in-degree within bounds', () => {
    const base = { path: '/ws/A.md', label: 'A', folder: '/ws', inDegree: 0, outDegree: 0, x: 0, y: 0, vx: 0, vy: 0 };
    expect(nodeRadius(base)).toBe(5);
    expect(nodeRadius({ ...base, inDegree: 100 })).toBe(20);
  });
});
