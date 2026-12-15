// 系统字体枚举的模块级缓存。
//
// macOS 上 list_system_fonts 要逐个构造 CTFont 读 family 名，首次调用
// 可达数百毫秒。改成 App 启动后台预取一次并缓存，设置面板的字体下拉
// 直接命中缓存，避免打开设置时同步等待 IPC。

import { invokeCommand } from '../services/tauri/client';
import { TAURI_COMMANDS } from '../services/tauri/command-names';

/** 当系统字体枚举失败（例如非 Tauri 环境 / 命令不可用）时的极小白名单。 */
const EMERGENCY_FALLBACK = [
  'system-ui',
  'Menlo',
  'Monaco',
  'PingFang SC',
  'Microsoft YaHei',
  'Consolas',
  'Helvetica Neue',
];

let cachedFonts: string[] | null = null;
let pendingFetch: Promise<string[]> | null = null;

async function fetchSystemFonts(): Promise<string[]> {
  if (cachedFonts) return cachedFonts;
  if (pendingFetch) return pendingFetch;
  pendingFetch = (async () => {
    try {
      const fonts = await invokeCommand<string[]>(TAURI_COMMANDS.listSystemFonts);
      cachedFonts = Array.isArray(fonts) && fonts.length > 0 ? fonts : [...EMERGENCY_FALLBACK];
    } catch {
      cachedFonts = [...EMERGENCY_FALLBACK];
    }
    pendingFetch = null;
    return cachedFonts ?? [...EMERGENCY_FALLBACK];
  })();
  return pendingFetch;
}

/** App 启动时后台预取一次字体枚举（结果缓存，供设置面板直接使用）。 */
export function prefetchSystemFonts(): void {
  void fetchSystemFonts();
}

/** 取系统字体列表：命中缓存立即返回，否则同步等待 IPC 并缓存结果。 */
export async function loadSystemFonts(): Promise<string[]> {
  return fetchSystemFonts();
}
