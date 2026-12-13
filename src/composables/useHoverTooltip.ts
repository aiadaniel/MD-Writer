import { nextTick, onBeforeUnmount, ref } from 'vue';

/**
 * 悬停提示（TIP）的通用逻辑：自绘气泡，不用原生 `title`。
 *
 * 为什么不用 `title`：WebKit 的原生提示延迟约 1 秒且无法配置，工具栏这种密集
 * 图标区显得迟钝。这里改成 180ms 弹出、指针离开立即消失。
 *
 * 用法：
 * ```vue
 * const tip = useHoverTooltip();
 * <button @mouseenter="tip.show" @mouseleave="tip.hide">…
 * <Teleport to="body">
 *   <div v-if="tip.visible.value" ref="tip.bubbleRef" class="…" :style="tip.style.value">文案</div>
 * </Teleport>
 * ```
 */
export const TOOLTIP_DELAY_MS = 180;
const TOOLTIP_GAP = 6;
const TOOLTIP_MARGIN = 8;

export function useHoverTooltip(delay = TOOLTIP_DELAY_MS) {
  const visible = ref(false);
  const style = ref<Record<string, string>>({ top: '0px', left: '0px', opacity: '0' });
  const bubbleRef = ref<HTMLElement | null>(null);
  let timer: number | undefined;

  function clearTimer() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function hide() {
    clearTimer();
    visible.value = false;
  }

  /** 以锚点元素定位气泡：默认贴其下沿，下方空间不足时翻到上方，水平方向夹在视口内。 */
  function position(target: HTMLElement) {
    const bubble = bubbleRef.value;
    const rect = target.getBoundingClientRect();
    const width = bubble?.offsetWidth ?? 0;
    const height = bubble?.offsetHeight ?? 0;

    const centered = rect.left + rect.width / 2 - width / 2;
    const maxLeft = Math.max(TOOLTIP_MARGIN, window.innerWidth - width - TOOLTIP_MARGIN);
    const left = Math.min(Math.max(TOOLTIP_MARGIN, centered), maxLeft);

    let top = rect.bottom + TOOLTIP_GAP;
    if (top + height > window.innerHeight - TOOLTIP_MARGIN) {
      top = rect.top - height - TOOLTIP_GAP;
    }

    style.value = {
      top: `${Math.round(Math.max(TOOLTIP_MARGIN, top))}px`,
      left: `${Math.round(left)}px`,
      opacity: '1',
    };
  }

  function show(event: MouseEvent) {
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;
    clearTimer();
    // 指针快速掠过时不弹提示，只在停住片刻后出现
    timer = window.setTimeout(async () => {
      visible.value = true;
      await nextTick();
      position(target);
    }, delay);
  }

  onBeforeUnmount(clearTimer);

  return { visible, style, bubbleRef, show, hide };
}
