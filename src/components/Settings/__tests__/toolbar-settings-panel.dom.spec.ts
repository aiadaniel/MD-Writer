// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../../../services/tauri/dialog', () => ({
  save: vi.fn(async () => null),
  open: vi.fn(async () => null),
  confirm: vi.fn(async () => true),
}));
vi.mock('../../../services/tauri/workspace', () => ({
  readTextFile: vi.fn(async () => ''),
  writeTextFile: vi.fn(async () => undefined),
}));

import { useSettingsStore, type ToolbarLayout } from '../../../stores/settings';
import ToolbarSettingsPanel from '../ToolbarSettingsPanel.vue';

async function mountPanel(layout?: ToolbarLayout) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp({ render: () => h(ToolbarSettingsPanel) });
  app.use(pinia);
  app.mount(el);
  await nextTick();
  const store = useSettingsStore();
  if (layout) {
    store.updateSetting('toolbarLayout', layout);
    await nextTick();
  }
  return { el, app, store };
}

/** 菜单型分组测试用的固定布局：一个平铺组 + 一个菜单组。 */
const MENU_GROUP_LAYOUT: ToolbarLayout = [
  { id: 'g-file', name: '文件', buttons: [{ commandId: 'file.new' }] },
  {
    id: 'g-format',
    name: '格式',
    kind: 'menu',
    icon: 'Aa',
    buttons: [{ commandId: 'editor.bold' }, { commandId: 'editor.italic' }],
  },
];

describe('ToolbarSettingsPanel 交互', () => {
  it('默认布局下点 × 能删掉按钮并写入 toolbarLayout', async () => {
    const { el, store } = await mountPanel();
    const chipsBefore = el.querySelectorAll('.ts-chip-remove').length;
    expect(chipsBefore).toBeGreaterThan(0);

    const firstChip = el.querySelectorAll('.ts-button-chip')[0] as HTMLElement;
    const title = firstChip.getAttribute('title') ?? '';

    (el.querySelectorAll('.ts-chip-remove')[0] as HTMLElement).click();
    await nextTick();

    expect(store.settings.toolbarLayout.length).toBeGreaterThan(0);
    const afterTitles = Array.from(el.querySelectorAll('.ts-button-chip')).map(
      (n) => n.getAttribute('title') ?? '',
    );
    expect(afterTitles).not.toContain(title);
    expect(afterTitles.length).toBe(chipsBefore - 1);
  });

  it('点「+ 添加」展开下拉，点菜单项能加入按钮', async () => {
    const { el, store } = await mountPanel();
    const chipsBefore = el.querySelectorAll('.ts-button-chip').length;

    const addBtn = el.querySelector('.ts-add-btn') as HTMLElement;
    addBtn.click();
    await nextTick();

    expect(el.querySelector('.ts-add-menu')).not.toBeNull();

    const item = el.querySelector('.ts-add-menu-item') as HTMLElement;
    expect(item).not.toBeNull();
    const chosenTitle = (item.textContent ?? '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
    item.click();
    await nextTick();

    // 下拉收起 + 按钮数量 +1 + 新命令已落库
    expect(el.querySelector('.ts-add-menu')).toBeNull();
    expect(el.querySelectorAll('.ts-button-chip').length).toBe(chipsBefore + 1);
    const persisted = store.settings.toolbarLayout.flatMap((g) => g.buttons.map((b) => b.commandId));
    const titles = Array.from(el.querySelectorAll('.ts-chip-label')).map((n) => n.textContent ?? '');
    expect(persisted.length).toBeGreaterThan(0);
    expect(titles.some((t) => chosenTitle.includes(t))).toBe(true);
  });

  it('点命令库条目能直接加入工具栏', async () => {
    const { el, store } = await mountPanel();
    const chipsBefore = el.querySelectorAll('.ts-button-chip').length;
    const libItem = el.querySelector('.ts-library-item') as HTMLElement;
    expect(libItem).not.toBeNull();

    libItem.click();
    await nextTick();

    expect(el.querySelectorAll('.ts-button-chip').length).toBe(chipsBefore + 1);
    expect(store.settings.toolbarLayout.flatMap((g) => g.buttons).length).toBe(chipsBefore + 1);
  });

  it('剪切 / 复制 / 粘贴默认就在工具栏，移出后仍可从命令库加回', async () => {
    const { el, store } = await mountPanel();
    // 默认布局 = 文件 4 + 编辑 9 + 格式 11
    expect(el.querySelectorAll('.ts-button-chip').length).toBe(24);
    const labels = Array.from(el.querySelectorAll('.ts-chip-label')).map((n) => n.textContent);
    for (const title of ['剪切', '复制', '粘贴']) {
      expect(labels).toContain(title);
    }

    const copyChip = Array.from(el.querySelectorAll('.ts-chip-label'))
      .find((n) => n.textContent?.trim() === '复制')!
      .closest('.ts-button-chip') as HTMLElement;
    (copyChip.parentElement!.querySelector('.ts-chip-remove') as HTMLElement).click();
    await nextTick();

    expect(store.settings.toolbarLayout.flatMap((g) => g.buttons.map((b) => b.commandId))).not.toContain(
      'edit.copy',
    );
    const libraryTitles = Array.from(el.querySelectorAll('.ts-library-title')).map((n) => n.textContent);
    expect(libraryTitles).toContain('复制');

    const copyItem = Array.from(el.querySelectorAll('.ts-library-title'))
      .find((n) => n.textContent?.trim() === '复制')!
      .closest('.ts-library-item') as HTMLElement;
    copyItem.click();
    await nextTick();
    expect(store.settings.toolbarLayout.flatMap((g) => g.buttons.map((b) => b.commandId))).toContain(
      'edit.copy',
    );
  });

  it('切换图标大小写入 toolbarIconSize（默认大图标，切回小图标）', async () => {
    const { el, store } = await mountPanel();
    expect(store.settings.toolbarIconSize).toBe('large');

    const radios = el.querySelectorAll('.ts-radio input') as NodeListOf<HTMLInputElement>;
    expect(radios.length).toBe(2);
    radios[0].click();
    await nextTick();
    expect(store.settings.toolbarIconSize).toBe('small');
  });

  it('新建分组会追加一个空分组', async () => {
    const { el, store } = await mountPanel();
    const before = el.querySelectorAll('.ts-group-card').length;

    (el.querySelector('.ts-new-group-btn') as HTMLElement).click();
    await nextTick();

    expect(el.querySelectorAll('.ts-group-card').length).toBe(before + 1);
    expect(store.settings.toolbarLayout.length).toBe(before + 1);
  });

  it('把平铺分组切成菜单型后落库并出现图标输入框', async () => {
    const { el, store } = await mountPanel(MENU_GROUP_LAYOUT);
    const select = el.querySelectorAll('.ts-group-kind-select')[0] as HTMLSelectElement;
    expect(select.value).toBe('inline');
    expect(el.querySelectorAll('.ts-group-icon-input').length).toBe(1); // 只有「格式」是菜单

    select.value = 'menu';
    select.dispatchEvent(new Event('change'));
    await nextTick();

    const group = store.settings.toolbarLayout[0];
    expect(group.kind).toBe('menu');
    expect(group.icon).toBeTruthy();
    expect(el.querySelectorAll('.ts-group-icon-input').length).toBe(2);
  });

  it('菜单型分组的图标可改，且之后的增删不会把菜单类型弄丢', async () => {
    const { el, store } = await mountPanel(MENU_GROUP_LAYOUT);
    const iconInputs = el.querySelectorAll('.ts-group-icon-input') as NodeListOf<HTMLInputElement>;
    expect(iconInputs.length).toBe(1);

    iconInputs[0].value = 'Fm';
    iconInputs[0].dispatchEvent(new Event('change'));
    await nextTick();

    const format = store.settings.toolbarLayout.find((g) => g.name === '格式');
    expect(format?.kind).toBe('menu');
    expect(format?.icon).toBe('Fm');

    // 任何后续编辑都必须保留 kind（历史上 updateLayout 只保留 id/name/buttons）
    (el.querySelector('.ts-chip-remove') as HTMLElement).click();
    await nextTick();
    expect(store.settings.toolbarLayout.filter((g) => g.kind === 'menu').length).toBe(1);
  });
});
