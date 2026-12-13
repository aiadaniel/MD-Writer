import type { ToolbarLayout } from '../../stores/settings';

/**
 * 内置默认工具栏布局。
 *
 * 结构：文件 / 编辑两组高频平铺按钮。
 * 格式（行内格式 / 标题 / 列表 / 块级）与表格（行列增删 / 表头 / 对齐 / 合并拆分）
 * 不放在工具栏，而是作为「格式」「表格」两个应用菜单，由标题栏（Windows/Linux）
 * 与 macOS 原生菜单栏承载。
 *
 * 分组顺序与按钮顺序即为「恢复默认」后的结果；
 * 用户自定义 toolbarLayout 为空时回退此布局。
 */
export const DEFAULT_TOOLBAR_LAYOUT: ToolbarLayout = [
  {
    id: 'default-file',
    name: '文件',
    buttons: [
      { commandId: 'file.new' },
      { commandId: 'file.open' },
      { commandId: 'file.save' },
      { commandId: 'export.pdf' },
    ],
  },
  {
    id: 'default-edit',
    name: '编辑',
    buttons: [
      { commandId: 'editor.undo' },
      { commandId: 'editor.redo' },
      { commandId: 'edit.find' },
      { commandId: 'edit.replace' },
      { commandId: 'edit.pastePlainText' },
      { commandId: 'edit.gotoLine' },
    ],
  },
];
