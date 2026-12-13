// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createApp, h } from 'vue';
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
  return { el, executed };
}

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

  it('悬停提示同时给出功能名与快捷键；无快捷键时只有功能名', () => {
    const withShortcut = mount({
      commandId: 'file.save',
      title: '保存文件',
      icon: '💾',
      shortcutDisplay: '⌘S',
    });
    expect(withShortcut.el.querySelector('button')!.getAttribute('title')).toBe('保存文件 (⌘S)');

    const without = mount({ commandId: 'file.new', title: '新建文件', icon: '📄' });
    expect(without.el.querySelector('button')!.getAttribute('title')).toBe('新建文件');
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
