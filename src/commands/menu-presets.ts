/**
 * 工具栏「菜单型分组」的命令集合。
 *
 * 这些常量同时被两处使用：
 *  - `components/Layout/toolbar-defaults.ts`：内置默认布局
 *  - `stores/settings.ts`：v15 配置迁移重建用户布局
 *
 * 顺序即菜单内的展示顺序（与命令注册表声明顺序保持一致）。
 */

/** 「格式」菜单：行内格式 → 标题 → 列表 → 块级元素。 */
export const FORMAT_MENU_COMMANDS = [
  // 行内格式
  'editor.bold',
  'editor.italic',
  'editor.strike',
  'editor.highlight',
  'editor.code',
  'editor.link',
  'editor.headingRef',
  // 标题
  'editor.heading1',
  'editor.heading2',
  'editor.heading3',
  'editor.heading4',
  'editor.heading5',
  'editor.heading6',
  'editor.paragraph',
  // 列表
  'editor.bulletList',
  'editor.orderedList',
  'editor.taskList',
  // 块级
  'editor.blockquote',
  'editor.codeBlock',
] as const;

/** 「表格」菜单：列操作 → 行操作 → 表头 → 列对齐 → 合并 / 拆分。 */
export const TABLE_MENU_COMMANDS = [
  'table.addColumnBefore',
  'table.addColumnAfter',
  'table.deleteColumn',
  'table.addRowBefore',
  'table.addRowAfter',
  'table.deleteRow',
  'table.toggleHeaderRow',
  'table.toggleHeaderColumn',
  'table.setColumnAlign.left',
  'table.setColumnAlign.center',
  'table.setColumnAlign.right',
  'table.setColumnAlign.none',
  'table.mergeCells',
  'table.splitCell',
] as const;

/** 带分隔线的应用菜单项（`'separator'` 由标题栏 HTML 菜单与原生菜单各自渲染）。 */
export type AppMenuItem = string | 'separator';

/**
 * 应用「格式」菜单项：行内格式 → 标题 → 列表 → 块级元素。
 *
 * 由标题栏 HTML 菜单（Windows/Linux）与 macOS 原生菜单共用，
 * 与工具栏的 `FORMAT_MENU_COMMANDS` 保持同一批命令 id。
 */
export const FORMAT_APP_MENU_ITEMS: readonly AppMenuItem[] = [
  'editor.bold',
  'editor.italic',
  'editor.strike',
  'editor.highlight',
  'editor.code',
  'editor.link',
  'editor.headingRef',
  'separator',
  'editor.heading1',
  'editor.heading2',
  'editor.heading3',
  'editor.heading4',
  'editor.heading5',
  'editor.heading6',
  'editor.paragraph',
  'separator',
  'editor.bulletList',
  'editor.orderedList',
  'editor.taskList',
  'separator',
  'editor.blockquote',
  'editor.codeBlock',
];

/**
 * 应用「表格」菜单项：列操作 → 行操作 → 表头 → 列对齐 → 合并 / 拆分。
 * 光标不在表格内时整组置灰；合并 / 拆分再按单元格选区状态细分。
 */
export const TABLE_APP_MENU_ITEMS: readonly AppMenuItem[] = [
  'table.addColumnBefore',
  'table.addColumnAfter',
  'table.deleteColumn',
  'separator',
  'table.addRowBefore',
  'table.addRowAfter',
  'table.deleteRow',
  'separator',
  'table.toggleHeaderRow',
  'table.toggleHeaderColumn',
  'separator',
  'table.setColumnAlign.left',
  'table.setColumnAlign.center',
  'table.setColumnAlign.right',
  'table.setColumnAlign.none',
  'separator',
  'table.mergeCells',
  'table.splitCell',
];

/** 菜单型分组的固定 id / 名称 / 图标（迁移与默认布局共用，避免拼字符串漂移）。 */
export const FORMAT_MENU_GROUP = { id: 'default-format', name: '格式', icon: 'Aa' } as const;
export const TABLE_MENU_GROUP = { id: 'default-table', name: '表格', icon: '▦' } as const;

/** 归入「格式」菜单的命令组（迁移时据此把散落的按钮收拢）。 */
export const FORMAT_MENU_SOURCE_GROUPS = new Set(['format', 'heading', 'list', 'block']);
