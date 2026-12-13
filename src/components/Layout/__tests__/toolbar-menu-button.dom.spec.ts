// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import ToolbarMenuButton from '../ToolbarMenuButton.vue';
import type { ResolvedGroup } from '../../../composables/useToolbarGroups';

function makeGroup(): ResolvedGroup {
  const mk = (commandId: string, title: string, group: 'table' | 'format') => ({
    commandId,
    title,
    icon: '·',
    shortcutDisplay: null,
    scope: 'editor' as const,
    group,
  });
  return {
    id: 'default-table',
    name: '表格',
    kind: 'menu',
    icon: '▦',
    buttons: [
      mk('table.addColumnBefore', '在左侧插入列', 'table'),
      mk('table.deleteColumn', '删除当前列', 'table'),
      mk('table.mergeCells', '合并单元格', 'table'),
    ],
  };
}

function mount(group: ResolvedGroup, isInTable: boolean, open = true) {
  const executed: string[] = [];
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp({
    render: () =>
      h(ToolbarMenuButton, {
        group,
        isInTable,
        open,
        onExecute: (id: string) => executed.push(id),
      }),
  });
  app.mount(el);
  return { el, executed, app };
}

/** 下拉 Teleport 到 body，用例之间必须整体清理，否则 document 里会累积上一个菜单。 */
afterEach(() => {
  document.body.innerHTML = '';
});

describe('ToolbarMenuButton', () => {
  it('渲染为单个菜单按钮（图标 + 名称 + 箭头），不平铺按钮', () => {
    const { el } = mount(makeGroup(), true);
    expect(el.querySelectorAll('.toolbar-menu-trigger').length).toBe(1);
    expect(el.querySelectorAll('.toolbar-button').length).toBe(0);
    expect(el.querySelector('.toolbar-menu-label')!.textContent).toBe('表格');
  });

  it('光标不在表格内：菜单项全部禁用并给出提示', async () => {
    const { el } = mount(makeGroup(), false);
    await nextTick();
    const items = document.querySelectorAll('.toolbar-menu-item');
    expect(items.length).toBe(3);
    for (const item of Array.from(items)) {
      expect((item as HTMLButtonElement).disabled).toBe(true);
    }
    expect(document.querySelector('.toolbar-menu-hint')?.textContent).toContain('表格内');
    el.remove();
  });

  it('光标位于表格内：菜单项可用，点击派发命令并请求关闭', async () => {
    const { el, executed } = mount(makeGroup(), true);
    await nextTick();
    const items = document.querySelectorAll<HTMLButtonElement>('.toolbar-menu-item');
    expect(items.length).toBe(3);
    expect(items[0].disabled).toBe(false);
    items[0].click();
    expect(executed).toEqual(['table.addColumnBefore']);
    el.remove();
  });

  it('菜单内按命令分组显示段标题', async () => {
    const { el } = mount(makeGroup(), true);
    await nextTick();
    const labels = Array.from(document.querySelectorAll('.toolbar-menu-section-label')).map(
      (n) => n.textContent?.trim(),
    );
    expect(labels).toEqual(['表格']);
    el.remove();
  });
});
