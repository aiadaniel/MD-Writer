<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';

const props = defineProps<{
  visible: boolean;
  /** 已有链接地址：编辑既有链接时预填，非空时显示「移除链接」。 */
  initialUrl?: string;
  /** 当前是否有可包裹的选区；无选区时无法加链接（光标处没有可附加的文字）。 */
  canApply?: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'confirm', url: string): void;
  (e: 'remove'): void;
}>();

const inputRef = ref<HTMLInputElement | null>(null);
const draft = ref('');
const error = ref('');

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return;
    draft.value = props.initialUrl ?? '';
    error.value = '';
    void nextTick(() => {
      const input = inputRef.value;
      if (!input) return;
      input.focus();
      input.select();
    });
  },
  // 首次挂载就 visible 也要预填（对话框通常由 false→true 打开，但不依赖这个前提）
  { immediate: true },
);

/**
 * 宽松校验：允许 https / http / mailto / 站内相对路径 / #锚点，
 * 不强制补协议（Markdown 里 `./a.md`、`#标题` 都是合法链接目标）。
 */
function normalize(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  // 只挡会破坏 Markdown 链接语法的空括号与换行
  if (/[\s\n]/.test(text)) return null;
  return text;
}

function confirm() {
  if (!props.canApply) {
    error.value = '请先在正文中选中要加链接的文字';
    return;
  }
  const url = normalize(draft.value);
  if (!url) {
    error.value = '请输入有效的链接地址（不能包含空格或换行）';
    return;
  }
  emit('confirm', url);
}

function remove() {
  emit('remove');
}

function close() {
  emit('close');
}

function onInput() {
  error.value = '';
}

function onOverlayClick(e: MouseEvent) {
  if (e.target === e.currentTarget) {
    close();
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation();
    close();
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="visible"
        class="modal-overlay"
        tabindex="-1"
        @click="onOverlayClick"
        @keydown="onKeyDown"
      >
        <div class="modal-container" @click.stop>
          <div class="modal-header">
            <span class="modal-title">{{ initialUrl ? '编辑链接' : '插入链接' }}</span>
            <button class="modal-close-btn" title="关闭" @click="close">
              <svg
                class="modal-close-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div class="modal-body">
            <input
              ref="inputRef"
              v-model="draft"
              class="link-input"
              type="text"
              spellcheck="false"
              placeholder="https://example.com"
              data-shortcut-capture="true"
              @input="onInput"
              @keydown.enter.prevent="confirm"
            />
            <p v-if="error" class="link-error">{{ error }}</p>
            <p v-else-if="!canApply" class="link-error">请先在正文中选中要加链接的文字</p>
            <p v-else class="link-hint">
              选中文字会成为链接文本；回车确定，Esc 取消
            </p>
          </div>

          <div class="modal-footer">
            <button v-if="initialUrl" class="modal-btn-danger" @click="remove">移除链接</button>
            <span class="modal-footer-spacer" />
            <button class="modal-btn-ghost" @click="close">取消</button>
            <button class="modal-btn-primary" :disabled="!canApply" @click="confirm">确定</button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 18vh;
  background-color: var(--modal-overlay);
  backdrop-filter: blur(4px);
}

.modal-container {
  background-color: var(--modal-bg);
  border: 1px solid var(--modal-border);
  border-radius: var(--radius-xl);
  box-shadow: var(--modal-shadow);
  width: 420px;
  overflow: hidden;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px;
  border-bottom: 1px solid var(--border-color);
}

.modal-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-color);
}

.modal-close-btn {
  padding: 4px;
  border-radius: var(--radius-md);
  background-color: transparent;
  border: none;
  cursor: pointer;
}

.modal-close-btn:hover {
  background-color: var(--hover-bg);
}

.modal-close-icon {
  width: 18px;
  height: 18px;
  color: var(--muted-color);
}

.modal-body {
  padding: 20px;
}

.link-input {
  width: 100%;
  height: 38px;
  padding: 0 12px;
  font-size: 14px;
  font-family: var(--font-mono);
  color: var(--text-color);
  background-color: var(--input-bg);
  border: 1px solid var(--input-border);
  border-radius: var(--radius-md);
  outline: none;
}

.link-input:focus {
  border-color: var(--input-focus-border);
}

.link-hint,
.link-error {
  margin-top: 10px;
  font-size: 12px;
  color: var(--muted-color);
}

.link-error {
  color: var(--error-color);
}

.modal-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 14px 20px;
  border-top: 1px solid var(--border-color);
  background-color: var(--bg-secondary);
}

.modal-footer-spacer {
  flex: 1;
}

.modal-btn-ghost,
.modal-btn-primary,
.modal-btn-danger {
  padding: 7px 18px;
  font-size: 13px;
  border-radius: var(--radius-md);
  cursor: pointer;
  border: 1px solid transparent;
}

.modal-btn-ghost {
  color: var(--text-secondary);
  background-color: transparent;
  border-color: var(--border-color);
}

.modal-btn-ghost:hover {
  background-color: var(--hover-bg);
}

.modal-btn-danger {
  color: var(--error-color);
  background-color: transparent;
  border-color: var(--border-color);
}

.modal-btn-danger:hover {
  background-color: var(--hover-bg);
}

.modal-btn-primary {
  font-weight: 500;
  color: var(--btn-primary-text);
  background-color: var(--btn-primary-bg);
  border: none;
}

.modal-btn-primary:hover {
  background-color: var(--btn-primary-hover);
}

.modal-btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.18s ease;
}

.modal-enter-active > .modal-container,
.modal-leave-active > .modal-container {
  transition:
    transform 0.18s ease,
    opacity 0.18s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.modal-enter-from > .modal-container,
.modal-leave-to > .modal-container {
  transform: scale(0.96);
  opacity: 0;
}
</style>
