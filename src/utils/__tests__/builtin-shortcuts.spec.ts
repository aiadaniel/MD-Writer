import { describe, expect, it } from 'vitest';
import { getBuiltinShortcutGroups } from '../builtin-shortcuts';
import { formatShortcutDisplay } from '../shortcuts';
import { getShortcutCommands } from '../../commands/registry';
import { isMac } from '../platform';

describe('built-in shortcut list', () => {
  it('covers TipTap, system menu and panel keys', () => {
    const groups = getBuiltinShortcutGroups();
    expect(groups.map((group) => group.name)).toEqual([
      '编辑器内置',
      '系统菜单',
      '面板通用按键',
    ]);

    const all = groups.flatMap((group) => group.items);
    const ids = all.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of [
      'builtin.blockquote',
      'builtin.codeBlock',
      'builtin.horizontalRule',
      'system.selectAll',
      'panel.escape',
    ]) {
      expect(ids).toContain(id);
    }
    // 剪切 / 复制 / 粘贴已纳入命令表（可自定义），帮助弹窗只在「编辑」组里列一次。
    for (const id of ['system.cut', 'system.copy', 'system.paste']) {
      expect(ids).not.toContain(id);
    }
  });

  it('lists macOS-only hide shortcuts only on macOS', () => {
    const system = getBuiltinShortcutGroups().find((group) => group.name === '系统菜单');
    const ids = system?.items.map((item) => item.id) ?? [];
    expect(ids.includes('system.hide')).toBe(isMac);
    expect(ids.includes('system.hideOthers')).toBe(isMac);
  });

  it('does not duplicate registry shortcuts (except the macOS hide conflict)', () => {
    const registryKeys = new Set(getShortcutCommands().map((command) => command.shortcut));
    const builtinKeys = getBuiltinShortcutGroups()
      .flatMap((group) => group.items)
      .map((item) => item.shortcut);
    const duplicates = builtinKeys.filter((key) => registryKeys.has(key));
    // macOS 上 ⌘H 同时是「隐藏应用」系统菜单与「查找和替换」命令，帮助里如实并列。
    expect(duplicates).toEqual(isMac ? ['Mod-h'] : []);
  });
});

describe('formatShortcutDisplay', () => {
  it('keeps the minus key visible for Mod-Shift--', () => {
    expect(formatShortcutDisplay('Mod-Shift--')).toBe(isMac ? '⌘⇧-' : 'Ctrl+Shift+-');
  });

  it('keeps ordinary shortcuts unchanged', () => {
    expect(formatShortcutDisplay('Mod-Shift-s')).toBe(isMac ? '⌘⇧s' : 'Ctrl+Shift+s');
    expect(formatShortcutDisplay('Mod-Ctrl-f')).toBe(isMac ? '⌘⌃f' : 'Ctrl+Ctrl+f');
    expect(formatShortcutDisplay('F11')).toBe('F11');
  });
});
