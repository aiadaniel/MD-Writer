// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import ToolbarButton from '../ToolbarButton.vue';

interface ButtonProps {
  commandId: string;
  title: string;
  icon?: string;
  shortcutDisplay?: string | null;
  iconSize?: 'small' | 'large';
}

function mount(props: ButtonProps) {
  const executed: string[] = [];
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp({
    render: () => h(ToolbarButton, { ...props, onExecute: (id: string) => executed.push(id) }),
  });
  app.mount(el);
  return { el, executed, app };
}

// Teleport 到 body 的气泡不随组件容器卸载消失，逐个用例清干净
afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('ToolbarButton', () => {
  it('只渲染图标，不渲染快捷键文字', () => {
    const { el } = mount({
      commandId: 'file.save',
      title: '保存文件',
      icon: '💾',
      shortcutDisplay: '⌘S',
    });
    expect(el.querySelectorAll('.toolbar-button-icon').length).toBe(1);
    expect(el.querySelector('.toolbar-button-shortcut')).toBeNull();
  });

  it('不用原生 title（延迟不可控），功能名与快捷键放在 aria-label 与自绘气泡里', async () => {
    vi.useFakeTimers();
    const { el } = mount({
      commandId: 'file.save',
      title: '保存文件',
      icon: '💾',
      shortcutDisplay: '⌘S',
    });
    const button = el.querySelector('button')!;
    expect(button.getAttribute('title')).toBeNull();
    expect(button.getAttribute('aria-label')).toBe('保存文件 (⌘S)');

    button.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(200);
    await nextTick();

    const bubble = document.querySelector('.toolbar-tooltip') as HTMLElement | null;
    expect(bubble).not.toBeNull();
    expect(bubble!.textContent).toContain('保存文件');
    expect(bubble!.textContent).toContain('⌘S');
  });

  it('气泡在悬停 180ms 后出现，离开立即消失', async () => {
    vi.useFakeTimers();
    const { el } = mount({ commandId: 'file.new', title: '新建文件', icon: '📄' });
    const button = el.querySelector('button')!;

    button.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(100);
    await nextTick();
    expect(document.querySelector('.toolbar-tooltip')).toBeNull();

    await vi.advanceTimersByTimeAsync(120);
    await nextTick();
    const bubble = document.querySelector('.toolbar-tooltip');
    expect(bubble).not.toBeNull();
    expect(bubble!.textContent).toContain('新建文件');

    button.dispatchEvent(new MouseEvent('mouseleave'));
    await nextTick();
    expect(document.querySelector('.toolbar-tooltip')).toBeNull();
  });

  it('指针快速掠过不弹气泡（延迟内离开即取消）', async () => {
    vi.useFakeTimers();
    const { el } = mount({ commandId: 'file.new', title: '新建文件', icon: '📄' });
    const button = el.querySelector('button')!;

    button.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(60);
    button.dispatchEvent(new MouseEvent('mouseleave'));
    await vi.advanceTimersByTimeAsync(300);
    await nextTick();

    expect(document.querySelector('.toolbar-tooltip')).toBeNull();
  });

  it('iconSize=large 时按钮带大图标 class，小图标不带', () => {
    const large = mount({ commandId: 'file.new', title: '新建文件', icon: '📄', iconSize: 'large' });
    expect(large.el.querySelector('button')!.classList.contains('is-large-icon')).toBe(true);

    const small = mount({ commandId: 'file.new', title: '新建文件', icon: '📄' });
    expect(small.el.querySelector('button')!.classList.contains('is-large-icon')).toBe(false);
  });

  it('点击仍能派发 execute', () => {
    const { el, executed } = mount({ commandId: 'file.save', title: '保存文件', icon: '💾' });
    (el.querySelector('button') as HTMLElement).click();
    expect(executed).toEqual(['file.save']);
  });
});
