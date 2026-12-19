// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

const scanMock = vi.fn();
const listenMock = vi.fn(async (_handler: () => void) => () => {});

vi.mock('../../services/tauri/links', () => ({
  scanWorkspaceLinks: (...args: unknown[]) => scanMock(...args),
}));
vi.mock('../../services/tauri/events', () => ({
  listenWorkspaceChanged: (handler: () => void) => listenMock(handler),
}));

import { useLinkIndex } from '../useLinkIndex';
import { useTabsStore, createTab } from '../../stores/tabs';
import { useSettingsStore } from '../../stores/settings';

let app: App | null = null;
let host: HTMLElement | null = null;

function setup() {
  setActivePinia(createPinia());
  scanMock.mockReset();
  scanMock.mockResolvedValue({
    requestId: 'req',
    occurrences: [],
    scannedFiles: 0,
    truncated: false,
    skippedLarge: 0,
    elapsedMs: 0,
  });
  listenMock.mockClear();

  const tabsStore = useTabsStore();
  const tab = createTab({ path: '/ws/A.md', content: '原文' });
  tabsStore.tabs.push(tab);
  tabsStore.activeTabId = tab.id;
  tabsStore.markUserEdit(tab.id);
  tabsStore.updateContent(tab.id, '新增 [[新笔记]]');

  const rootFolder = ref<string | null>('/ws');
  const flushTab = vi.fn();
  let api: ReturnType<typeof useLinkIndex> | null = null;

  const Harness = defineComponent({
    setup() {
      api = useLinkIndex({ rootFolder, flushTab, openDocument: vi.fn() });
      return () => h('div');
    },
  });

  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(Harness);
  app.mount(host);

  return { api: api!, tabsStore, rootFolder, flushTab };
}

describe('useLinkIndex', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    app?.unmount();
    host?.remove();
    app = null;
    host = null;
    vi.useRealTimers();
  });

  it('refreshes with the edited buffer shortly after content changes', async () => {
    const { api, flushTab } = setup();
    // App 监听到活动标签内容变化后调用这里；setup 里内容已在挂载前变更，
    // 因此显式触发一次，等价于真实编辑流程中的 watch 回调。
    api.scheduleAfterEdit();
    vi.advanceTimersByTime(400);
    await Promise.resolve();
    await vi.runAllTimersAsync();

    expect(flushTab).toHaveBeenCalled();
    expect(scanMock).toHaveBeenCalled();
    const calls = scanMock.mock.calls;
    const options = calls[calls.length - 1][0] as {
      bufferOverrides: { path: string; content: string }[];
    };
    expect(options.bufferOverrides).toContainEqual({
      path: '/ws/A.md',
      content: '新增 [[新笔记]]',
    });

    api.setPanelTab('backlinks');
    await nextTick();
  });

  it('refreshes immediately when the backlinks tab is opened', async () => {
    const { api } = setup();
    api.setPanelTab('backlinks');
    await vi.runAllTimersAsync();
    expect(scanMock).toHaveBeenCalled();
  });

  it('keeps the selected panel tab in settings', () => {
    const { api } = setup();
    api.setPanelTab('backlinks');
    expect(useSettingsStore().settings.rightPanelTab).toBe('backlinks');
  });
});
