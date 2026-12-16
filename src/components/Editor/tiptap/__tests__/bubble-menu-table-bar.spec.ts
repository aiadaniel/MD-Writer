// @vitest-environment happy-dom
/**
 * 表格悬浮工具条：命令项与图标必须与工具栏「表格」菜单保持一致
 * （同一批 TABLE_MENU_COMMANDS 命令 id、同一份注册表 SVG 图标）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref } from 'vue';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { TABLE_MENU_COMMANDS } from '../../../../commands/menu-presets';
import { getCommand } from '../../../../commands/registry';

vi.mock('../../../../services/tauri/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../services/tauri/ai')>();
  return {
    ...actual,
    readAiConfig: vi.fn(),
    aiListProviderPresets: vi.fn().mockResolvedValue([]),
  };
});

async function mountTableBar(pinia: Pinia) {
  const { useAiConfigStore } = await import('../../../../stores/aiConfig');
  const aiStore = useAiConfigStore();
  aiStore.isLoaded = true;

  const { default: BubbleMenu } = await import('../../views/BubbleMenu.vue');

  let update: ((...args: unknown[]) => void) | null = null;
  const Host = defineComponent({
    setup() {
      const menuRef = ref<{ update: (...args: unknown[]) => void } | null>(null);
      return () =>
        h(
          'div',
          {},
          h(BubbleMenu, {
            ref: (inst: unknown) => {
              menuRef.value = inst as { update: (...args: unknown[]) => void };
              update = menuRef.value?.update ?? null;
            },
            editor: null,
            onAction: vi.fn(),
            onAiAction: vi.fn(),
          }),
        );
    },
  });

  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp(Host);
  app.use(pinia);
  app.mount(host);
  await nextTick();

  return {
    host,
    /** 以「光标位于表格内」显示表格工具条 */
    showTableBar: () => {
      update?.(true, 10, 10, {}, undefined, true);
    },
    unmount: () => {
      app.unmount();
      host.remove();
    },
  };
}

describe('BubbleMenu table bar', () => {
  let pinia: Pinia;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    document.body.innerHTML = '';
  });

  it('覆盖工具栏「表格」菜单的全部命令，顺序一致', async () => {
    const { host, showTableBar, unmount } = await mountTableBar(pinia);
    showTableBar();
    await nextTick();
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.bubble-menu-table-bar button')];

    expect(buttons).toHaveLength(TABLE_MENU_COMMANDS.length);
    expect(buttons.map((button) => button.dataset.commandId)).toEqual([...TABLE_MENU_COMMANDS]);
    unmount();
  });

  it('每个按钮都渲染注册表中的 SVG 图标，不使用字符占位', async () => {
    const { host, showTableBar, unmount } = await mountTableBar(pinia);
    showTableBar();
    await nextTick();
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.bubble-menu-table-bar button')];

    for (const button of buttons) {
      const commandId = button.dataset.commandId!;
      const icon = getCommand(commandId)?.icon;
      expect(icon?.startsWith('svg:'), `${commandId} 应使用注册表 SVG 图标`).toBe(true);
      expect(button.querySelector('.command-icon.is-svg svg')).toBeTruthy();
      expect(button.textContent?.trim()).toBe('');
      expect(button.getAttribute('title')).toBeTruthy();
    }
    unmount();
  });
});
