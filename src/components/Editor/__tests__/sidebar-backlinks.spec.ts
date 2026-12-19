// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, reactive, type App } from 'vue';
import SidebarBacklinksPanel from '../SidebarBacklinksPanel.vue';
import type { ResolvedOccurrence } from '../../../stores/links';

let app: App | null = null;
let host: HTMLElement | null = null;

function occurrence(sourcePath: string, rawTarget: string, line: number): ResolvedOccurrence {
  return {
    sourcePath,
    line,
    column: 1,
    rawTarget,
    alias: '',
    lineText: `正文里有 [[${rawTarget}]] 的引用`,
    fromBuffer: false,
    target: rawTarget,
    anchor: null,
    resolvedPath: rawTarget === 'Target' ? '/ws/Target.md' : null,
  };
}

function mountPanel(props: {
  incoming: ResolvedOccurrence[];
  outgoing: ResolvedOccurrence[];
  unresolved: ResolvedOccurrence[];
  status?: 'idle' | 'scanning' | 'done' | 'error';
  error?: string;
  truncated?: boolean;
  handlers?: {
    openFile?: (path: string, line: number) => void;
    createTarget?: (rawTarget: string, directory: string) => void;
  };
}) {
  const state = reactive({
    incoming: props.incoming,
    outgoing: props.outgoing,
    unresolved: props.unresolved,
    currentPath: '/ws/Target.md',
    status: props.status ?? 'done',
    error: props.error ?? '',
    truncated: props.truncated ?? false,
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp({
    render: () =>
      h(SidebarBacklinksPanel, {
        ...state,
        'onOpenFile': props.handlers?.openFile,
        'onCreateTarget': props.handlers?.createTarget,
      }),
  });
  app.mount(host);
  return { state, host };
}

function buttons(container: HTMLElement, text: string): HTMLButtonElement[] {
  return [...container.querySelectorAll('button')].filter((button) =>
    button.textContent?.includes(text),
  ) as HTMLButtonElement[];
}

describe('SidebarBacklinksPanel', () => {
  beforeEach(() => {
    host = null;
    app = null;
  });

  afterEach(() => {
    app?.unmount();
    host?.remove();
  });

  it('opens the source file at the referenced line from file name, description and line number', async () => {
    const openFile = vi.fn();
    const { host: container } = mountPanel({
      incoming: [occurrence('/ws/Source.md', 'Target', 12)],
      outgoing: [],
      unresolved: [],
      handlers: { openFile },
    });
    await nextTick();

    expect(container?.textContent).toContain('入链 (1)');
    expect(container?.textContent).toContain('Target');
    // 不再显示来源行全文
    expect(container?.textContent).not.toContain('正文里有');
    buttons(container!, '12')[0].click();
    buttons(container!, 'Source.md')[0].click();
    buttons(container!, 'Target')[0].click();

    expect(openFile).toHaveBeenCalledTimes(3);
    expect(openFile).toHaveBeenCalledWith('/ws/Source.md', 12);
  });

  it('offers creation for unresolved links', async () => {
    const createTarget = vi.fn();
    const { host: container } = mountPanel({
      incoming: [],
      outgoing: [],
      unresolved: [occurrence('/ws/Source.md', 'Missing', 3)],
      handlers: { createTarget },
    });
    await nextTick();

    expect(container?.textContent).toContain('未解析 (1)');
    buttons(container!, '创建')[0].click();
    expect(createTarget).toHaveBeenCalledWith('Missing', '/ws');
  });

  it('shows empty state when index is done', async () => {
    const { host: container } = mountPanel({ incoming: [], outgoing: [], unresolved: [] });
    await nextTick();
    expect(container?.textContent).toContain('没有链接');
  });

  it('filters by keyword', async () => {
    const { state, host: container } = mountPanel({
      incoming: [
        occurrence('/ws/Source.md', 'Target', 1),
        occurrence('/ws/Other.md', 'Other', 2),
      ],
      outgoing: [],
      unresolved: [],
    });
    const input = container!.querySelector('input')!;
    input.value = 'Other';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    expect(state.incoming).toHaveLength(2);
    expect(container?.textContent).not.toContain('Target');
    expect(container?.textContent).toContain('Other');
  });
});
