import { isMac } from './platform';

export interface BuiltinShortcutItem {
  id: string;
  description: string;
  shortcut: string;
}

export interface BuiltinShortcutGroup {
  name: string;
  items: BuiltinShortcutItem[];
}

/**
 * 「帮助 → 快捷键」的补充清单：这些键位由 TipTap 扩展、系统菜单或面板交互
 * 直接实现，不在 `commands/registry.ts` 的可自定义命令里，因此 `getShortcutGroups()`
 * 不会列出它们。只读展示，不参与设置面板的快捷键编辑与冲突检测。
 */
export function getBuiltinShortcutGroups(): BuiltinShortcutGroup[] {
  const editorBuiltins: BuiltinShortcutItem[] = [
    { id: 'builtin.blockquote', description: '引用块（编辑器内置键位）', shortcut: 'Mod-Shift-b' },
    { id: 'builtin.codeBlock', description: '代码块（编辑器内置键位）', shortcut: 'Mod-Alt-c' },
    { id: 'builtin.paragraph', description: '普通段落（编辑器内置键位）', shortcut: 'Mod-Alt-0' },
    { id: 'builtin.horizontalRule', description: '插入分隔线', shortcut: 'Mod-Shift--' },
    { id: 'builtin.indent', description: '行缩进', shortcut: 'Tab' },
    { id: 'builtin.outdent', description: '行反缩进', shortcut: 'Shift-Tab' },
  ];

  // 剪切 / 复制 / 粘贴已升格为命令表里的可自定义命令（edit.cut / edit.copy / edit.paste），
  // 这里不再重复列出，避免帮助弹窗里同一个键位出现两次。
  const systemItems: BuiltinShortcutItem[] = [
    { id: 'system.selectAll', description: '全选', shortcut: 'Mod-a' },
  ];
  if (isMac) {
    systemItems.push(
      { id: 'system.hide', description: '隐藏 MD Writer（系统菜单优先）', shortcut: 'Mod-h' },
      { id: 'system.hideOthers', description: '隐藏其他应用', shortcut: 'Mod-Alt-h' },
    );
  }

  const panelItems: BuiltinShortcutItem[] = [
    { id: 'panel.escape', description: '关闭弹窗 / 退出聚焦模式 / 关闭查找栏', shortcut: 'Escape' },
    { id: 'panel.enter', description: '查找下一个 / 执行命令面板选中项', shortcut: 'Enter' },
    { id: 'panel.shiftEnter', description: '查找上一个', shortcut: 'Shift-Enter' },
    { id: 'panel.arrows', description: '在命令面板、搜索结果中上下选择', shortcut: '↑ / ↓' },
  ];

  return [
    { name: '编辑器内置', items: editorBuiltins },
    { name: '系统菜单', items: systemItems },
    { name: '面板通用按键', items: panelItems },
  ];
}
