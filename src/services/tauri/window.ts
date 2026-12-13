import { getCurrentWindow } from '@tauri-apps/api/window';
import { invokeCommand } from './client';
import { TAURI_COMMANDS } from './command-names';
import type { AppOpenPathsPayload } from './events';

export type NativeWindowTheme = 'light' | 'dark';

function currentWindow() {
  return getCurrentWindow();
}

/** 当前窗口 label（会话按窗口独立存储：`main` / `main-1` …）。 */
export function currentWindowLabel(): string {
  try {
    return currentWindow().label || 'main';
  } catch {
    return 'main';
  }
}

export async function setCurrentWindowTitle(title: string) {
  await currentWindow().setTitle(title);
}

export async function destroyCurrentWindow() {
  await currentWindow().destroy();
}

export async function minimizeCurrentWindow() {
  await currentWindow().minimize();
}

export async function toggleCurrentWindowMaximize() {
  await currentWindow().toggleMaximize();
}

export async function isCurrentWindowFullscreen() {
  return currentWindow().isFullscreen();
}

export async function setCurrentWindowFullscreen(fullscreen: boolean) {
  await currentWindow().setFullscreen(fullscreen);
}

export async function setCurrentWindowTheme(theme: NativeWindowTheme) {
  await currentWindow().setTheme(theme);
}

export async function setCurrentWindowBackgroundColor(color: string) {
  await invokeCommand<void>(TAURI_COMMANDS.setWindowBackgroundColor, { color });
}

export async function openEditorWindow(path?: string) {
  await invokeCommand<void>(TAURI_COMMANDS.openEditorWindow, { path });
}

export async function refreshNativeMenuShortcuts(shortcuts: Record<string, string>) {
  await invokeCommand<void>(TAURI_COMMANDS.refreshNativeMenuShortcuts, { shortcuts });
}

/**
 * 把「表格」菜单各项可用性同步给 macOS 原生菜单（Windows/Linux 无原生菜单，
 * 后端安全空转，前端标题栏菜单同样走自己的置灰逻辑）。
 */
export async function syncTableMenuState(states: Record<string, boolean>) {
  await invokeCommand<void>(TAURI_COMMANDS.syncTableMenuState, { states });
}

export async function revealStartupOpenLog() {
  return invokeCommand<string>(TAURI_COMMANDS.revealStartupOpenLog);
}

export async function consumeStartupOpenRequest() {
  return invokeCommand<AppOpenPathsPayload | null>(TAURI_COMMANDS.consumeStartupOpenRequest);
}

export async function notifyFrontendReady() {
  return invokeCommand<AppOpenPathsPayload | null>(TAURI_COMMANDS.notifyFrontendReady);
}

export async function consumeWindowOpenRequest() {
  return invokeCommand<AppOpenPathsPayload | null>(TAURI_COMMANDS.consumeWindowOpenRequest);
}
