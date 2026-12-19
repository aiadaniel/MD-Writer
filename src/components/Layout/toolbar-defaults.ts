import type { ToolbarLayout } from '../../stores/settings';

/**
 * 内置默认工具栏布局（= 用户当前实际使用的布局，逐个命令固化下来）。
 *
 * 结构：文件 / 编辑 / 格式三组平铺图标（4 + 9 + 11 = 24 个按钮）。
 * 表格（行列增删 / 表头 / 对齐 / 合并拆分）与完整格式命令集不在工具栏，
 * 由「格式」「表格」两个应用菜单承载（标题栏 + macOS 原生菜单栏）。
 *
 * 分组顺序与按钮顺序即为「恢复默认」后的结果；
 * 用户自定义 toolbarLayout 为空时回退此布局。
 *
 * 注意：`default-format-inline` 不要改叫 `default-format` —— v16 迁移按该 id
 * 删除 v15 曾自动生成的菜单型分组，复用同名 id 会让语义混淆。
 */
export const DEFAULT_TOOLBAR_LAYOUT: ToolbarLayout = [
  {
    id: 'default-file',
    name: '文件',
    buttons: [
      { commandId: 'file.new' },
      { commandId: 'file.openFolder' },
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
      { commandId: 'edit.gotoLine' },
      { commandId: 'edit.copy' },
      { commandId: 'edit.cut' },
      { commandId: 'edit.paste' },
      { commandId: 'edit.pastePlainText' },
    ],
  },
  {
    id: 'default-format-inline',
    name: '格式',
    buttons: [
      { commandId: 'editor.bold' },
      { commandId: 'editor.italic' },
      { commandId: 'editor.strike' },
      { commandId: 'editor.highlight' },
      { commandId: 'editor.code' },
      { commandId: 'editor.codeBlock' },
      { commandId: 'editor.blockquote' },
      { commandId: 'editor.headingRef' },
      { commandId: 'editor.heading1' },
      { commandId: 'editor.heading2' },
      { commandId: 'editor.heading3' },
      { commandId: 'editor.paragraph' },
    ],
  },
];
