import type { ToolbarLayout, ToolbarButtonRef, ToolbarGroupDef } from '../stores/settings';
import { COMMAND_LOOKUP, getShortcut, formatShortcutDisplay, type CommandGroup } from '../commands/registry';
import { DEFAULT_TOOLBAR_LAYOUT } from '../components/Layout/toolbar-defaults';

export interface ResolvedButton {
  commandId: string;
  title: string;
  icon: string | undefined;
  shortcutDisplay: string | null;
  scope: 'app' | 'editor';
  /** 命令所属分组，菜单型分组据此在菜单内插入小标题与分隔线。 */
  group: CommandGroup;
}

export interface ResolvedGroup {
  id: string;
  name: string;
  /** inline = 平铺按钮行；menu = 单个下拉菜单按钮。 */
  kind: 'inline' | 'menu';
  /** 菜单型分组的按钮图标。 */
  icon: string | undefined;
  buttons: ResolvedButton[];
}

/**
 * 合并默认布局与持久化布局，过滤无效命令引用（命令不存在 / 无图标且不可展示）。
 * 持久化布局为空时回退内置默认布局。
 */
export function resolveGroups(
  layout: ToolbarLayout,
  customShortcuts: Record<string, string> = {},
): ResolvedGroup[] {
  const source = layout.length > 0 ? layout : DEFAULT_TOOLBAR_LAYOUT;
  const groups: ResolvedGroup[] = [];

  for (const group of source) {
    const buttons: ResolvedButton[] = [];
    for (const ref of group.buttons) {
      const cmd = COMMAND_LOOKUP.get(ref.commandId);
      if (!cmd) continue; // 命令已删除，过滤孤儿引用
      if (cmd.icon === undefined && cmd.palette === false) continue; // 无图标且不可展示
      const shortcut = getShortcut(cmd, customShortcuts);
      buttons.push({
        commandId: cmd.id,
        title: cmd.title,
        icon: cmd.icon,
        shortcutDisplay: shortcut ? formatShortcutDisplay(shortcut) : null,
        scope: cmd.scope,
        group: cmd.group,
      });
    }
    groups.push({
      id: group.id,
      name: group.name,
      kind: group.kind === 'menu' ? 'menu' : 'inline',
      icon: group.icon,
      buttons,
    });
  }

  return groups;
}

/**
 * 返回「可安全编辑」的布局副本：持久化布局为空时（回退默认布局）以内置默认为起点。
 *
 * 所有增删改都必须从这里取基线 —— 直接对持久化布局（默认是空数组）操作，
 * 会让 addButton / removeButton 变成 no-op，表现为「点了没反应」。
 * 同时返回深拷贝：moveButtonAcrossGroups 会就地 splice 入参。
 */
export function editableLayout(layout: ToolbarLayout): ToolbarLayout {
  const source = layout.length > 0 ? layout : DEFAULT_TOOLBAR_LAYOUT;
  return source.map((group) => ({
    id: group.id,
    name: group.name,
    kind: group.kind,
    icon: group.icon,
    buttons: group.buttons.map((btn) => ({ commandId: btn.commandId })),
  }));
}

/** 过滤空分组：避免工具栏出现连续分隔线、下拉里出现空标题。 */
export function nonEmptyGroups(groups: ResolvedGroup[]): ResolvedGroup[] {
  return groups.filter((group) => group.buttons.length > 0);
}

/** 组内移动按钮：fromIndex → toIndex。 */
export function moveButton(
  layout: ToolbarLayout,
  groupId: string,
  fromIndex: number,
  toIndex: number,
): ToolbarLayout {
  const groupIdx = layout.findIndex((g) => g.id === groupId);
  if (groupIdx < 0) return layout;
  const group = layout[groupIdx];
  if (fromIndex < 0 || fromIndex >= group.buttons.length) return layout;
  if (toIndex < 0 || toIndex >= group.buttons.length) return layout;

  const buttons = [...group.buttons];
  const [moved] = buttons.splice(fromIndex, 1);
  buttons.splice(toIndex, 0, moved);

  const next = [...layout];
  next[groupIdx] = { ...group, buttons };
  return next;
}

/** 跨组移动按钮：从 fromGroup 的 fromIndex 移到 toGroup 的 toIndex。 */
export function moveButtonAcrossGroups(
  layout: ToolbarLayout,
  fromGroupId: string,
  fromIndex: number,
  toGroupId: string,
  toIndex: number,
): ToolbarLayout {
  const fromIdx = layout.findIndex((g) => g.id === fromGroupId);
  const toIdx = layout.findIndex((g) => g.id === toGroupId);
  if (fromIdx < 0 || toIdx < 0) return layout;

  const fromGroup = layout[fromIdx];
  if (fromIndex < 0 || fromIndex >= fromGroup.buttons.length) return layout;
  const [moved] = fromGroup.buttons.splice(fromIndex, 1);

  const toGroup = layout[toIdx];
  const insertAt = Math.min(Math.max(toIndex, 0), toGroup.buttons.length);
  toGroup.buttons.splice(insertAt, 0, moved);

  const next = [...layout];
  next[fromIdx] = { ...fromGroup };
  next[toIdx] = { ...toGroup };
  return next;
}

/** 移动分组整体：from → to。 */
export function moveGroup(layout: ToolbarLayout, from: number, to: number): ToolbarLayout {
  if (from < 0 || from >= layout.length) return layout;
  if (to < 0 || to >= layout.length) return layout;
  const [moved] = layout.splice(from, 1);
  layout.splice(to, 0, moved);
  return [...layout];
}

/** 把命令加入工具栏：默认加入第一个分组，或指定分组。 */
export function addButton(
  layout: ToolbarLayout,
  commandId: string,
  groupId?: string,
): ToolbarLayout {
  if (!COMMAND_LOOKUP.has(commandId)) return layout;

  const targetGroupId = groupId ?? layout[0]?.id;
  if (!targetGroupId) return layout;

  const groupIdx = layout.findIndex((g) => g.id === targetGroupId);
  if (groupIdx < 0) return layout;

  // 不重复添加
  const exists = layout.some((g) => g.buttons.some((b) => b.commandId === commandId));
  if (exists) return layout;

  const next = [...layout];
  next[groupIdx] = {
    ...next[groupIdx],
    buttons: [...next[groupIdx].buttons, { commandId }],
  };
  return next;
}

/** 从工具栏移除按钮（命令本身不删除）。 */
export function removeButton(layout: ToolbarLayout, commandId: string): ToolbarLayout {
  const next = layout.map((group) => ({
    ...group,
    buttons: group.buttons.filter((b) => b.commandId !== commandId),
  }));
  return next;
}

/** 新建分组。 */
export function createGroup(
  layout: ToolbarLayout,
  name: string,
  kind: 'inline' | 'menu' = 'inline',
  icon?: string,
): ToolbarLayout {
  const id = `custom-${Date.now()}`;
  const group = { id, name, buttons: [], ...(kind === 'menu' ? { kind, icon: icon ?? '▾' } : {}) };
  return [...layout, group];
}

/** 切换分组渲染形态（平铺 ↔ 菜单）。菜单型需要图标，缺省给 ▾。 */
export function setGroupKind(
  layout: ToolbarLayout,
  id: string,
  kind: 'inline' | 'menu',
  icon?: string,
): ToolbarLayout {
  return layout.map((g) => {
    if (g.id !== id) return g;
    if (kind === 'inline') {
      const next = { ...g };
      delete next.kind;
      delete next.icon;
      return next;
    }
    return { ...g, kind: 'menu', icon: icon ?? g.icon ?? '▾' };
  });
}

/** 设置菜单型分组的按钮图标。 */
export function setGroupIcon(layout: ToolbarLayout, id: string, icon: string): ToolbarLayout {
  return layout.map((g) => (g.id === id ? { ...g, icon } : g));
}

/** 重命名分组。 */
export function renameGroup(layout: ToolbarLayout, id: string, name: string): ToolbarLayout {
  return layout.map((g) => (g.id === id ? { ...g, name } : g));
}

/** 删除分组：组内按钮一并移除，命令本身不删除（回到命令库可再次添加）。 */
export function removeGroup(layout: ToolbarLayout, id: string): ToolbarLayout {
  const removed = layout.find((g) => g.id === id);
  if (!removed) return layout;
  return layout.filter((g) => g.id !== id);
}

/** 导出布局为 JSON 字符串。 */
export function exportLayout(layout: ToolbarLayout): string {
  return JSON.stringify(layout, null, 2);
}

/** 导入布局：校验失败返回 null（整体取消）。 */
export function importLayout(json: string): ToolbarLayout | null {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return null;
    const layout: ToolbarLayout = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') return null;
      const g = item as Record<string, unknown>;
      if (typeof g.id !== 'string' || typeof g.name !== 'string' || !Array.isArray(g.buttons)) return null;
      if (g.kind !== undefined && g.kind !== 'inline' && g.kind !== 'menu') return null;
      if (g.icon !== undefined && typeof g.icon !== 'string') return null;
      const buttons: ToolbarButtonRef[] = [];
      for (const b of g.buttons) {
        if (!b || typeof b !== 'object') return null;
        const ref = b as Record<string, unknown>;
        if (typeof ref.commandId !== 'string') return null;
        buttons.push({ commandId: ref.commandId });
      }
      const group: ToolbarGroupDef = { id: g.id, name: g.name, buttons };
      if (g.kind === 'menu') group.kind = 'menu';
      if (typeof g.icon === 'string') group.icon = g.icon;
      layout.push(group);
    }
    return layout;
  } catch {
    return null;
  }
}

/** 恢复默认布局。 */
export function resetLayout(): ToolbarLayout {
  return DEFAULT_TOOLBAR_LAYOUT.map((g) => ({ ...g, buttons: g.buttons.map((b) => ({ ...b })) }));
}
