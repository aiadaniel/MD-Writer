// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import LinkDialog from '../LinkDialog.vue';

interface DialogProps {
  visible: boolean;
  initialUrl?: string;
  canApply?: boolean;
}

function mount(props: DialogProps) {
  const events: string[] = [];
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp({
    render: () =>
      h(LinkDialog, {
        ...props,
        onClose: () => events.push('close'),
        onConfirm: (url: string) => events.push(`confirm:${url}`),
        onRemove: () => events.push('remove'),
      }),
  });
  app.mount(el);
  return { el, events, app };
}

const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('LinkDialog', () => {
  it('打开时聚焦输入框，回车用输入的地址确认', async () => {
    const { events } = mount({ visible: true, canApply: true });
    await nextTick();

    const input = q('.link-input') as HTMLInputElement;
    expect(document.activeElement).toBe(input);

    input.value = 'https://example.com/a';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await nextTick();

    expect(q('.link-error')).toBeNull();
    expect(events).toContain('confirm:https://example.com/a');
  });

  it('地址含空格时提示无效，不发确认', async () => {
    const { events } = mount({ visible: true, canApply: true });
    await nextTick();

    const input = q('.link-input') as HTMLInputElement;
    input.value = 'not a url';
    input.dispatchEvent(new Event('input'));
    (q('.modal-btn-primary') as HTMLElement).click();
    await nextTick();

    expect(q('.link-error')?.textContent).toContain('不能包含空格');
    expect(events).not.toContain('confirm:not a url');
  });

  it('没有可包裹的选区时确定按钮禁用并给出提示', async () => {
    mount({ visible: true, canApply: false });
    await nextTick();

    expect((q('.modal-btn-primary') as HTMLButtonElement).disabled).toBe(true);
    expect(q('.link-error')?.textContent).toContain('请先在正文中选中');
  });

  it('已有链接时预填地址并显示「移除链接」', async () => {
    const { events } = mount({ visible: true, canApply: true, initialUrl: 'https://a.dev' });
    await nextTick();

    expect((q('.link-input') as HTMLInputElement).value).toBe('https://a.dev');
    expect(q('.modal-title')?.textContent).toBe('编辑链接');

    (q('.modal-btn-danger') as HTMLElement).click();
    await nextTick();
    expect(events).toEqual(['remove']);
  });
});
