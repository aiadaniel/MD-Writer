// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../../../services/tauri/dialog', () => ({
  save: vi.fn(async () => null),
  open: vi.fn(async () => null),
  confirm: vi.fn(async () => true),
}));

import SettingsModal from '../SettingsModal.vue';
import { useSettingsStore } from '../../../stores/settings';

/**
 * 取「最后一个」全屏遮罩：happy-dom 里 Transition 的 leave 动画可能不触发
 * transitionend，上一用例关闭的弹窗会残留在 body，取第一个会命中旧实例。
 */
function lastOverlay(): HTMLElement {
  const overlays = document.body.querySelectorAll('.fixed.inset-0');
  return overlays[overlays.length - 1] as HTMLElement;
}

describe('SettingsModal 点击行为', () => {
  it('点遮罩空白处不关闭，点侧栏/内容区不关闭', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const app = createApp({ render: () => h(SettingsModal) });
    app.use(pinia);
    app.mount(el);
    await nextTick();

    const store = useSettingsStore();
    store.openModal();
    await nextTick();
    expect(store.isModalOpen).toBe(true);

    // 点遮罩空白处：不关闭
    lastOverlay().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(store.isModalOpen).toBe(true);

    // 点侧栏/内容区（settings-shell 内）：不关闭
    const overlay = lastOverlay();
    const shell = overlay.querySelector('.settings-shell') as HTMLElement;
    expect(shell).toBeTruthy();
    shell.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(store.isModalOpen).toBe(true);

    app.unmount();
    el.remove();
  });

  it('点弹窗头部空白区域不关闭，点 × 按钮与 Esc 关闭', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const app = createApp({ render: () => h(SettingsModal) });
    app.use(pinia);
    app.mount(el);
    await nextTick();

    const store = useSettingsStore();
    store.openModal();
    await nextTick();

    const overlay = lastOverlay();

    // 点弹窗头部空白行（shell 之外、dialog 之内）：不关闭
    const header = overlay.querySelector('.settings-modal-header') as HTMLElement;
    expect(header).toBeTruthy();
    header.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(store.isModalOpen).toBe(true);

    // 点 × 按钮：关闭
    const closeBtn = overlay.querySelector('.settings-close-btn') as HTMLElement;
    expect(closeBtn).toBeTruthy();
    closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(store.isModalOpen).toBe(false);

    app.unmount();
    el.remove();
  });

  it('Esc 关闭弹窗', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const app = createApp({ render: () => h(SettingsModal) });
    app.use(pinia);
    app.mount(el);
    await nextTick();

    const store = useSettingsStore();
    store.openModal();
    await nextTick();

    // 遮罩层监听 keydown，Esc 冒泡到遮罩即关闭
    lastOverlay().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await nextTick();
    expect(store.isModalOpen).toBe(false);

    app.unmount();
    el.remove();
  });
});
