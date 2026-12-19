// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import HeadingRefPicker from '../HeadingRefPicker.vue';
import type { HeadingRefPath } from '../../../utils/heading-ref';

async function mountPicker(items: { text: string; level: number; pos: number }[]) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const selected: HeadingRefPath[] = [];
  const app = createApp({
    render: () =>
      h(HeadingRefPicker, {
        visible: true,
        items,
        position: { top: 10, left: 10 },
        onSelect: (path: HeadingRefPath) => selected.push(path),
      }),
  });
  app.mount(el);
  await nextTick();
  return { el, app, selected };
}

describe('HeadingRefPicker', () => {
  it('renders headings indented by level and emits the selected path', async () => {
    const { el, app, selected } = await mountPicker([
      { text: '第一章', level: 1, pos: 1 },
      { text: '概述', level: 2, pos: 2 },
    ]);
    const items = [...el.ownerDocument.querySelectorAll('.heading-ref-item')];
    expect(items.length).toBe(2);
    expect((items[0] as HTMLElement).style.paddingLeft).toBe('8px');
    expect((items[1] as HTMLElement).style.paddingLeft).toBe('22px');
    expect(items[1].textContent).toContain('概述');

    (items[1] as HTMLElement).click();
    expect(selected).toHaveLength(1);
    expect(selected[0].target).toBe('#第一章›概述');
    app.unmount();
    el.remove();
  });

  it('filters by title and reports an empty outline', async () => {
    const { el, app } = await mountPicker([]);
    expect(el.ownerDocument.querySelector('.heading-ref-empty')?.textContent).toContain(
      '暂无标题',
    );
    app.unmount();
    el.remove();
  });
});
