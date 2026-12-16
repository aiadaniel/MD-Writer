import { describe, expect, it } from 'vitest';
import {
  COMMANDS,
  WINDOW_TITLEBAR_MENUS,
  checkKeyConflicts,
  getMenuShortcuts,
  getShortcut,
  getShortcutGroups,
  getCommand,
} from '../registry';
import { FORMAT_APP_MENU_ITEMS, TABLE_APP_MENU_ITEMS } from '../menu-presets';
import { resolveSvgIcon } from '../command-icons';

describe('command registry', () => {
  it('resolves custom shortcuts over defaults', () => {
    const command = getCommand('file.save');
    expect(command).toBeDefined();
    expect(getShortcut(command!, { 'file.save': 'Mod-Alt-s' })).toBe('Mod-Alt-s');
  });

  it('groups shortcut commands by registry group', () => {
    const groups = getShortcutGroups();
    expect(groups.some((group) => group.group === 'format')).toBe(true);
    expect(groups.some((group) => group.group === 'file')).toBe(true);
  });

  it('detects shortcut conflicts across app and editor commands', () => {
    const conflicts = checkKeyConflicts({
      'file.save': 'Mod-s',
      'editor.bold': 'Mod-s',
    });
    expect(conflicts.map((command) => command.id)).toContain('editor.bold');
  });

  it('builds tauri menu accelerators from effective shortcuts', () => {
    const shortcuts = getMenuShortcuts({ 'view.showOutline': 'Mod-Alt-1' });
    expect(shortcuts['view.showOutline']).toBe('CmdOrCtrl+Alt+1');
    expect(shortcuts['file.save']).toBe('CmdOrCtrl+S');
  });

  it('keeps PDF export without a default shortcut but honors an imported custom binding', () => {
    expect(getCommand('export.pdf')?.defaultShortcut).toBeUndefined();
    expect(getMenuShortcuts()['export.pdf']).toBeUndefined();
    expect(getMenuShortcuts({ 'export.pdf': 'Mod-Shift-p' })['export.pdf']).toBe('CmdOrCtrl+Shift+P');
  });

  it('所有 svg: 命令图标都指向已内联的开源 SVG（聚焦模式 🎯、代码块 { } 保留字符）', () => {
    for (const command of COMMANDS) {
      if (command.icon?.startsWith('svg:')) {
        expect(resolveSvgIcon(command.icon), `${command.id} 的图标 ${command.icon} 未注册`).toBeTruthy();
      }
    }
    expect(getCommand('view.focusMode')?.icon).toBe('🎯');
    expect(getCommand('editor.codeBlock')?.icon).toBe('{ }');
  });

  it('keeps command ids unique and lookupable', () => {
    const ids = COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const id of ids) {
      expect(getCommand(id)?.id).toBe(id);
    }
  });

  it('keeps titlebar menu entries backed by registered commands', () => {
    const ids = new Set(COMMANDS.map((command) => command.id));

    for (const menu of WINDOW_TITLEBAR_MENUS) {
      for (const item of menu.items) {
        if (item === 'separator') {
          continue;
        }

        expect(ids.has(item)).toBe(true);
      }
    }
  });

  it('keeps menu shortcuts limited to registered menu commands', () => {
    const menuCommandIds = new Set(
      COMMANDS.filter((command) => command.menuSection).map((command) => command.id),
    );
    const shortcutIds = Object.keys(getMenuShortcuts());

    expect(shortcutIds.length).toBeGreaterThan(0);
    for (const id of shortcutIds) {
      expect(menuCommandIds.has(id)).toBe(true);
    }
  });

  it('把「格式」「表格」注册为顶级菜单，项与 menu-presets 一致', () => {
    const format = WINDOW_TITLEBAR_MENUS.find((menu) => menu.id === 'format');
    const table = WINDOW_TITLEBAR_MENUS.find((menu) => menu.id === 'table');
    expect(format?.label).toBe('格式');
    expect(table?.label).toBe('表格');

    const strip = (items: readonly string[]) => items.filter((item) => item !== 'separator');
    expect(strip(format!.items as string[])).toEqual([...FORMAT_APP_MENU_ITEMS].filter((i) => i !== 'separator'));
    expect(strip(table!.items as string[])).toEqual([...TABLE_APP_MENU_ITEMS].filter((i) => i !== 'separator'));

    // 顺序也一致：菜单展示顺序以 presets 为准
    expect(format!.items).toEqual([...FORMAT_APP_MENU_ITEMS]);
    expect(table!.items).toEqual([...TABLE_APP_MENU_ITEMS]);
  });
});

describe('tab commands', () => {
  it('registers the tab command group with menu entries', () => {
    const ids = [
      'file.saveAll',
      'file.closeTab',
      'file.closeOtherTabs',
      'tab.next',
      'tab.previous',
      ...Array.from({ length: 9 }, (_, index) => `tab.jump${index + 1}`),
    ];

    for (const id of ids) {
      const command = getCommand(id);
      expect(command, `${id} should be registered`).toBeDefined();
      expect(command?.palette).toBe(true);
      expect(command?.menuSection).toBeTruthy();
    }

    const viewItems = WINDOW_TITLEBAR_MENUS.find((menu) => menu.id === 'view')?.items ?? [];
    expect(viewItems).toContain('tab.next');
    expect(viewItems).toContain('tab.jump9');
    const fileItems = WINDOW_TITLEBAR_MENUS.find((menu) => menu.id === 'file')?.items ?? [];
    expect(fileItems).toContain('file.closeTab');
    expect(fileItems).toContain('file.saveAll');
  });

  it('never binds tab commands to Mod-<digit> (heading shortcuts own those keys)', () => {
    for (let index = 1; index <= 9; index += 1) {
      const command = getCommand(`tab.jump${index}`);
      expect(command?.defaultShortcut).toBeUndefined();
    }

    // 标签命令不能占用 Mod-数字：那些键已被 editor.headingN 占住，
    // findCommandByShortcut 只返回首个命中项，jump 永远触发不到。
    for (const command of COMMANDS.filter((item) => item.id.startsWith('tab.'))) {
      expect(command.defaultShortcut ?? '').not.toMatch(/^Mod-\d$/);
    }
  });

  it('binds tab switching to bracket shortcuts instead of Mod-Tab', () => {
    expect(getCommand('tab.next')?.defaultShortcut).toBe('Mod-Shift-]');
    expect(getCommand('tab.previous')?.defaultShortcut).toBe('Mod-Shift-[');
    // ⌘W 用于关标签（自建菜单没有 close_window，不会与系统项抢）
    expect(getCommand('file.closeTab')?.defaultShortcut).toBe('Mod-w');
    expect(getCommand('file.saveAll')?.defaultShortcut).toBe('Mod-Alt-s');
  });

  it('introduces no new shortcut conflicts', () => {
    expect(checkKeyConflicts()).toEqual([]);
  });
});

describe('ai command registry', () => {
  const AI_COMMAND_IDS = ['ai.summarize', 'ai.translate', 'ai.outline', 'ai.rewrite', 'ai.understand', 'ai.dock', 'ai.audit'];

  it('registers all ai.* commands with palette visibility', () => {
    for (const id of AI_COMMAND_IDS) {
      const command = getCommand(id);
      expect(command, `${id} should be registered`).toBeDefined();
      expect(command?.group).toBe('ai');
      expect(command?.palette).toBe(true);
    }
  });

  it('keeps selection-scoped ai commands in editor scope', () => {
    for (const id of ['ai.translate', 'ai.rewrite', 'ai.understand', 'ai.outline', 'ai.summarize']) {
      expect(getCommand(id)?.scope).toBe('editor');
    }
    expect(getCommand('ai.dock')?.scope).toBe('app');
  });

  it('assigns no default shortcuts to ai commands (no conflicts with editor)', () => {
    for (const id of AI_COMMAND_IDS) {
      expect(getCommand(id)?.defaultShortcut).toBeUndefined();
    }
  });
});
