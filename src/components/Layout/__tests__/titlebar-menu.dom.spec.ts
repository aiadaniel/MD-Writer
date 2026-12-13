// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../../../utils/platform', () => ({
  isMac: false,
  isWindows: true,
  isLinux: false,
  isModKey: (e: Event) => (e as MouseEvent).ctrlKey,
  formatShortcut: (s: string) => s,
}));

vi.mock('../../../composables/useUpdateChecker', () => ({
  useUpdateChecker: () => ({ hasUpdate: false, info: null }),
}));

const { emitMenuEventMock } = vi.hoisted(() => ({ emitMenuEventMock: vi.fn(async () => {}) }));

vi.mock('../../../services/tauri/events', () => ({
  emitMenuEvent: emitMenuEventMock,
  emitWindowCloseRequested: vi.fn(async () => {}),
}));

vi.mock('../../../services/tauri/window', () => ({
  minimizeCurrentWindow: vi.fn(async () => {}),
  toggleCurrentWindowMaximize: vi.fn(async () => {}),
}));

import TitleBar from '../TitleBar.vue';
import { TABLE_MENU_COMMANDS } from '../../../commands/menu-presets';

function mountTitleBar(props: Record<string, unknown> = {}) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp({
    render: () =>
      h(TitleBar, {
        isSidebarOpen: true,
        isOutlineOpen: true,
        isSourceMode: false,
        fileTitle: 'a.md',
        ...props,
      }),
  });
  app.use(pinia);
  app.mount(el);
  return { el, app };
}

async function openMenu(el: HTMLElement, menuId: string) {
  const trigger = el.querySelector(`[data-menu="${menuId}"]`) as HTMLElement;
  expect(trigger).not.toBeNull();
  trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await nextTick();
}

function itemEl(el: HTMLElement, commandId: string): HTMLElement | null {
  return el.querySelector(`[data-menu-item="${commandId}"]`);
}

const ALL_ENABLED = Object.fromEntries(TABLE_MENU_COMMANDS.map((id) => [id, true]));

describe('TitleBar 菜单（Windows/Linux HTML 菜单）', () => {
  beforeEach(() => {
    emitMenuEventMock.mockClear();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('「格式」「表格」作为顶级菜单出现，且格式项始终可点', async () => {
    const { el } = mountTitleBar();
    expect(el.querySelector('[data-menu="format"]')).not.toBeNull();
    expect(el.querySelector('[data-menu="table"]')).not.toBeNull();

    await openMenu(el, 'format');
    const bold = itemEl(el, 'editor.bold');
    expect(bold?.getAttribute('aria-disabled')).toBe('false');

    bold!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(emitMenuEventMock).toHaveBeenCalledWith('editor.bold');
  });

  it('未上报表格状态时，表格菜单整组置灰且点击不派发', async () => {
    const { el } = mountTitleBar();
    await openMenu(el, 'table');

    for (const id of TABLE_MENU_COMMANDS) {
      expect(itemEl(el, id)?.getAttribute('aria-disabled')).toBe('true');
    }
    // 底部给出为什么是灰的提示
    expect(el.textContent).toContain('光标位于表格内时可用');

    itemEl(el, 'table.addRowAfter')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(emitMenuEventMock).not.toHaveBeenCalled();
  });

  it('合并 / 拆分按上报的单元格选区状态单独置灰', async () => {
    const { el } = mountTitleBar({
      tableMenu: {
        ...ALL_ENABLED,
        'table.mergeCells': false, // 未跨行跨列选中：合并不可用
        'table.splitCell': true, // 当前是合并格：拆分可用
      },
    });
    await openMenu(el, 'table');

    expect(itemEl(el, 'table.mergeCells')?.getAttribute('aria-disabled')).toBe('true');
    expect(itemEl(el, 'table.splitCell')?.getAttribute('aria-disabled')).toBe('false');
    expect(itemEl(el, 'table.addRowAfter')?.getAttribute('aria-disabled')).toBe('false');

    itemEl(el, 'table.mergeCells')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(emitMenuEventMock).not.toHaveBeenCalled();

    itemEl(el, 'table.splitCell')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(emitMenuEventMock).toHaveBeenCalledWith('table.splitCell');
  });

  it('源码模式下表格菜单整组置灰', async () => {
    const { el } = mountTitleBar({ isSourceMode: true, tableMenu: ALL_ENABLED });
    await openMenu(el, 'table');
    expect(itemEl(el, 'table.addRowAfter')?.getAttribute('aria-disabled')).toBe('true');
  });
});
