// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';
import { TOOLTIP_DELAY_MS, useHoverTooltip } from '../useHoverTooltip';

/** 最小宿主组件：一个锚点按钮 + 一个 Teleport 前的气泡。 */
function mountHost() {
  const el = document.createElement('div');
  document.body.appendChild(el);

  const Host = defineComponent({
    setup() {
      const { visible, style, bubbleRef, show, hide } = useHoverTooltip();
      return () =>
        h('div', [
          h('button', { id: 'anchor', onMouseenter: show, onMouseleave: hide }, 'anchor'),
          visible.value
            ? h('div', { id: 'bubble', ref: bubbleRef, style: style.value }, '提示文案')
            : null,
        ]);
    },
  });

  const app = createApp(Host);
  app.mount(el);
  return {
    el,
    anchor: el.querySelector('#anchor') as HTMLElement,
    bubble: () => el.querySelector('#bubble') as HTMLElement | null,
  };
}

/** happy-dom 不做布局计算，这里给锚点一个确定的矩形。 */
function stubRect(anchor: HTMLElement, rect: { top: number; bottom: number; left: number; width: number }) {
  anchor.getBoundingClientRect = () =>
    ({
      ...rect,
      height: rect.bottom - rect.top,
      right: rect.left + rect.width,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }) as DOMRect;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('useHoverTooltip', () => {
  it('延迟到点才显示，指针离开立即隐藏', async () => {
    vi.useFakeTimers();
    const { anchor, bubble } = mountHost();

    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(TOOLTIP_DELAY_MS - 40);
    await nextTick();
    expect(bubble()).toBeNull();

    await vi.advanceTimersByTimeAsync(60);
    await nextTick();
    expect(bubble()).not.toBeNull();

    anchor.dispatchEvent(new MouseEvent('mouseleave'));
    await nextTick();
    expect(bubble()).toBeNull();
  });

  it('延迟内离开则不显示', async () => {
    vi.useFakeTimers();
    const { anchor, bubble } = mountHost();

    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(50);
    anchor.dispatchEvent(new MouseEvent('mouseleave'));
    await vi.advanceTimersByTimeAsync(400);
    await nextTick();

    expect(bubble()).toBeNull();
  });

  it('气泡贴在锚点下方 6px，并在显示后置为可见', async () => {
    vi.useFakeTimers();
    const { anchor, bubble } = mountHost();
    stubRect(anchor, { top: 0, bottom: 28, left: 400, width: 20 });

    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(TOOLTIP_DELAY_MS + 20);
    await nextTick();

    const el = bubble()!;
    expect(el.style.top).toBe('34px');
    expect(el.style.left).toBe('410px'); // happy-dom 下气泡宽度为 0，居中即锚点中心
    expect(el.style.opacity).toBe('1');
  });

  it('下方空间不足时气泡翻到锚点上方', async () => {
    vi.useFakeTimers();
    const { anchor, bubble } = mountHost();
    const bottom = window.innerHeight - 4;
    stubRect(anchor, { top: bottom - 28, bottom, left: 100, width: 20 });

    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(TOOLTIP_DELAY_MS + 20);
    await nextTick();

    // 高度按 0 计：top - 0 - 6
    expect(bubble()!.style.top).toBe(`${bottom - 28 - 6}px`);
  });
});
