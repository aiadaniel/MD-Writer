import { isMac } from '../utils/platform';
import { FORMAT_APP_MENU_ITEMS, TABLE_APP_MENU_ITEMS } from './menu-presets';

export type CommandScope = 'app' | 'editor';
export type CommandSource = 'shortcut' | 'menu' | 'palette' | 'titlebar' | 'ui';
export type CommandGroup =
  | 'file'
  | 'edit'
  | 'format'
  | 'heading'
  | 'list'
  | 'block'
  | 'table'
  | 'history'
  | 'view'
  | 'export'
  | 'ai'
  | 'help';
export type MenuSection = 'app' | 'file' | 'edit' | 'view' | 'help';

export interface CommandDefinition {
  id: string;
  title: string;
  description: string;
  icon?: string;
  scope: CommandScope;
  group: CommandGroup;
  defaultShortcut?: string;
  menuSection?: MenuSection;
  palette?: boolean;
}

export interface ShortcutCommand extends CommandDefinition {
  shortcut: string;
}

export const GROUP_LABELS: Record<CommandGroup, string> = {
  file: '文件',
  edit: '编辑',
  format: '格式化',
  heading: '标题',
  list: '列表',
  block: '块级元素',
  table: '表格',
  history: '历史',
  view: '视图',
  export: '导出',
  ai: 'AI',
  help: '帮助',
};

export const COMMANDS: CommandDefinition[] = [
  {
    id: 'file.new',
    title: '新建文件',
    description: '创建一个新的 Markdown 文档',
    icon: 'svg:new',
    scope: 'app',
    group: 'file',
    defaultShortcut: 'Mod-n',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.open',
    title: '打开文件',
    description: '打开现有 Markdown 文件',
    icon: 'svg:open',
    scope: 'app',
    group: 'file',
    defaultShortcut: 'Mod-o',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.openFolder',
    title: '打开文件夹',
    description: '打开侧边栏文件树根目录',
    icon: 'svg:open-folder',
    scope: 'app',
    group: 'file',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.closeFolder',
    title: '关闭文件夹',
    description: '关闭当前工作区文件夹，回到初始状态',
    icon: 'svg:close-folder',
    scope: 'app',
    group: 'file',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.clearRecent',
    title: '清除历史记录',
    description: '清除最近打开的文件夹与文件历史记录',
    icon: 'svg:trash',
    scope: 'app',
    group: 'file',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.save',
    title: '保存文件',
    description: '保存当前文档',
    icon: 'svg:save',
    scope: 'app',
    group: 'file',
    defaultShortcut: 'Mod-s',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.saveAs',
    title: '另存为...',
    description: '将当前文档另存为新文件',
    icon: 'svg:save-as',
    scope: 'app',
    group: 'file',
    defaultShortcut: 'Mod-Shift-s',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.saveAll',
    title: '全部保存',
    description: '保存所有有未保存更改的标签',
    icon: 'svg:save-all',
    scope: 'app',
    group: 'file',
    defaultShortcut: 'Mod-Alt-s',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.documentHistory',
    title: '历史版本...',
    description: '查看并恢复当前文档的历史版本',
    icon: 'svg:history',
    scope: 'app',
    group: 'file',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.closeTab',
    title: '关闭标签',
    description: '关闭当前标签，有未保存更改时先确认',
    icon: 'svg:close-tab',
    scope: 'app',
    group: 'file',
    defaultShortcut: 'Mod-w',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.closeOtherTabs',
    title: '关闭其他标签',
    description: '关闭除当前标签外的所有标签，有未保存更改时逐个确认',
    icon: 'svg:close-other-tabs',
    scope: 'app',
    group: 'file',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'file.newWindow',
    title: '新建窗口',
    description: '打开一个新的编辑窗口',
    icon: 'svg:new-window',
    scope: 'app',
    group: 'file',
    defaultShortcut: 'Mod-Alt-n',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'export.html',
    title: '导出为 HTML',
    description: '导出当前文档为 HTML 文件',
    icon: 'svg:export-html',
    scope: 'app',
    group: 'export',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'export.pdf',
    title: '导出为 PDF',
    description: '导出当前文档为 PDF 文件',
    icon: 'svg:export-pdf',
    scope: 'app',
    group: 'export',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'export.word',
    title: '导出为 Word',
    description: '导出当前文档为 .docx 文件',
    icon: 'svg:export-word',
    scope: 'app',
    group: 'export',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'export.image',
    title: '导出为长图',
    description: '将当前文档导出为单张 PNG 长图',
    icon: 'svg:export-image',
    scope: 'app',
    group: 'export',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'export.wechat',
    title: '微信导出',
    description: '复制为适合微信的 HTML 内容',
    icon: 'svg:export-wechat',
    scope: 'app',
    group: 'export',
    defaultShortcut: 'Mod-e',
    menuSection: 'file',
    palette: true,
  },
  {
    id: 'help.diagnostics',
    title: '打开启动诊断日志',
    description: '在 Finder 中定位冷启动文件打开诊断日志',
    icon: 'svg:diagnostics',
    scope: 'app',
    group: 'help',
    menuSection: 'help',
    palette: true,
  },
  {
    id: 'editor.undo',
    title: '撤销',
    description: '撤销最近一次编辑',
    icon: 'svg:undo',
    scope: 'editor',
    group: 'history',
    defaultShortcut: 'Mod-z',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'editor.redo',
    title: '重做',
    description: '重做刚刚撤销的编辑',
    icon: 'svg:redo',
    scope: 'editor',
    group: 'history',
    defaultShortcut: 'Mod-Shift-z',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'editor.bold',
    title: '粗体',
    description: '切换粗体格式',
    icon: 'svg:bold',
    scope: 'editor',
    group: 'format',
    defaultShortcut: 'Mod-b',
    palette: true,
  },
  {
    id: 'editor.italic',
    title: '斜体',
    description: '切换斜体格式',
    icon: 'svg:italic',
    scope: 'editor',
    group: 'format',
    defaultShortcut: 'Mod-i',
    palette: true,
  },
  {
    id: 'editor.strike',
    title: '删除线',
    description: '切换删除线格式',
    icon: 'svg:strikethrough',
    scope: 'editor',
    group: 'format',
    defaultShortcut: 'Mod-Shift-x',
    palette: true,
  },
  {
    id: 'editor.highlight',
    title: '高亮',
    description: '切换高亮格式',
    icon: 'svg:highlighter',
    scope: 'editor',
    group: 'format',
    defaultShortcut: 'Mod-Shift-h',
    palette: true,
  },
  {
    id: 'editor.code',
    title: '行内代码',
    description: '切换行内代码格式',
    icon: 'svg:inline-code',
    scope: 'editor',
    group: 'format',
    defaultShortcut: 'Mod-`',
    palette: true,
  },
  {
    id: 'editor.link',
    title: '链接',
    description: '把选中的文字设为链接，弹出地址输入框',
    icon: 'svg:link',
    // scope 为 app：需要先弹地址输入框，编辑器命令链只负责写入 link mark。
    scope: 'app',
    group: 'format',
    palette: true,
  },
  {
    id: 'editor.headingRef',
    title: '标题引用',
    description: '插入对当前文档某个标题的引用，点击可跳转',
    icon: 'svg:heading-ref',
    scope: 'app',
    group: 'format',
    palette: true,
  },
  {
    id: 'editor.heading1',
    title: '一级标题',
    description: '切换为一级标题',
    icon: 'svg:heading-1',
    scope: 'editor',
    group: 'heading',
    defaultShortcut: 'Mod-1',
    palette: true,
  },
  {
    id: 'editor.heading2',
    title: '二级标题',
    description: '切换为二级标题',
    icon: 'svg:heading-2',
    scope: 'editor',
    group: 'heading',
    defaultShortcut: 'Mod-2',
    palette: true,
  },
  {
    id: 'editor.heading3',
    title: '三级标题',
    description: '切换为三级标题',
    icon: 'svg:heading-3',
    scope: 'editor',
    group: 'heading',
    defaultShortcut: 'Mod-3',
    palette: true,
  },
  {
    id: 'editor.heading4',
    title: '四级标题',
    description: '切换为四级标题',
    icon: 'svg:heading-4',
    scope: 'editor',
    group: 'heading',
    defaultShortcut: 'Mod-4',
    palette: true,
  },
  {
    id: 'editor.heading5',
    title: '五级标题',
    description: '切换为五级标题',
    icon: 'svg:heading-5',
    scope: 'editor',
    group: 'heading',
    defaultShortcut: 'Mod-5',
    palette: true,
  },
  {
    id: 'editor.heading6',
    title: '六级标题',
    description: '切换为六级标题',
    icon: 'svg:heading-6',
    scope: 'editor',
    group: 'heading',
    defaultShortcut: 'Mod-6',
    palette: true,
  },
  {
    id: 'editor.paragraph',
    title: '普通段落',
    description: '切换为普通段落',
    icon: 'svg:paragraph',
    scope: 'editor',
    group: 'heading',
    defaultShortcut: 'Mod-0',
    palette: true,
  },
  {
    id: 'editor.bulletList',
    title: '无序列表',
    description: '切换无序列表',
    icon: 'svg:bullet-list',
    scope: 'editor',
    group: 'list',
    defaultShortcut: 'Mod-Shift-8',
    palette: true,
  },
  {
    id: 'editor.orderedList',
    title: '有序列表',
    description: '切换有序列表',
    icon: 'svg:ordered-list',
    scope: 'editor',
    group: 'list',
    defaultShortcut: 'Mod-Shift-7',
    palette: true,
  },
  {
    id: 'editor.taskList',
    title: '任务列表',
    description: '切换任务列表',
    icon: 'svg:task-list',
    scope: 'editor',
    group: 'list',
    defaultShortcut: 'Mod-Shift-9',
    palette: true,
  },
  {
    id: 'editor.blockquote',
    title: '引用块',
    description: '切换引用块',
    icon: 'svg:quote',
    scope: 'editor',
    group: 'block',
    defaultShortcut: 'Mod-Shift-q',
    palette: true,
  },
  {
    id: 'editor.codeBlock',
    title: '代码块',
    description: '切换代码块',
    icon: '{ }',
    scope: 'editor',
    group: 'block',
    defaultShortcut: 'Mod-Shift-c',
    palette: true,
  },
  // ── 表格操作 ──────────────────────────────────────────────────
  // 由悬浮菜单与顶部「表格」菜单共用同一批命令 id；执行入口在
  // tiptap/editor-commands.ts 的 runBubbleMenuAction。palette 关闭：这类命令
  // 只在光标位于单元格内才有意义，放进命令面板会制造大量不可执行项。
  {
    id: 'table.addColumnBefore',
    title: '在左侧插入列',
    description: '在当前列左侧插入一列',
    icon: 'svg:table-add-column-before',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.addColumnAfter',
    title: '在右侧插入列',
    description: '在当前列右侧插入一列',
    icon: 'svg:table-add-column-after',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.deleteColumn',
    title: '删除当前列',
    description: '删除光标所在列',
    icon: 'svg:table-delete-column',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.addRowBefore',
    title: '在上方插入行',
    description: '在当前行上方插入一行',
    icon: 'svg:table-add-row-before',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.addRowAfter',
    title: '在下方插入行',
    description: '在当前行下方插入一行',
    icon: 'svg:table-add-row-after',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.deleteRow',
    title: '删除当前行',
    description: '删除光标所在行',
    icon: 'svg:table-delete-row',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.toggleHeaderRow',
    title: '切换表头行',
    description: '把当前行设为 / 取消表头行',
    icon: 'svg:table-header-row',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.toggleHeaderColumn',
    title: '切换表头列',
    description: '把当前列设为 / 取消表头列',
    icon: 'svg:table-header-column',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.setColumnAlign.left',
    title: '列左对齐',
    description: '当前列左对齐（:---）',
    icon: 'svg:align-left',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.setColumnAlign.center',
    title: '列居中对齐',
    description: '当前列居中对齐（:---:）',
    icon: 'svg:align-center',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.setColumnAlign.right',
    title: '列右对齐',
    description: '当前列右对齐（---:）',
    icon: 'svg:align-right',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.setColumnAlign.none',
    title: '清除列对齐',
    description: '当前列恢复默认对齐',
    icon: 'svg:align-clear',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.mergeCells',
    title: '合并单元格',
    description: '把矩形选区内的单元格合并',
    icon: 'svg:table-merge',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'table.splitCell',
    title: '拆分单元格',
    description: '拆分当前合并单元格',
    icon: 'svg:table-split',
    scope: 'editor',
    group: 'table',
    palette: false,
  },
  {
    id: 'edit.find',
    title: '查找',
    description: '打开编辑器内查找',
    icon: 'svg:search',
    scope: 'app',
    group: 'edit',
    defaultShortcut: 'Mod-f',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'edit.replace',
    title: '查找和替换',
    description: '打开编辑器内查找替换',
    icon: 'svg:replace',
    scope: 'app',
    group: 'edit',
    defaultShortcut: 'Mod-h',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'workspace.search',
    title: '在文件中搜索',
    description: '跨文件全文搜索当前文件夹，结果按文件分组显示行号与上下文',
    icon: 'svg:workspace-search',
    scope: 'app',
    group: 'edit',
    defaultShortcut: 'Mod-Shift-f',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'edit.cut',
    title: '剪切',
    description: '把选中内容按 Markdown 写入剪贴板并删除',
    icon: 'svg:cut',
    scope: 'app',
    group: 'edit',
    defaultShortcut: 'Mod-x',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'edit.copy',
    title: '复制',
    description: '把选中内容按 Markdown 写入剪贴板',
    icon: 'svg:copy',
    scope: 'app',
    group: 'edit',
    defaultShortcut: 'Mod-c',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'edit.paste',
    title: '粘贴',
    description: '把剪贴板文本按 Markdown 结构插入光标处',
    icon: 'svg:paste',
    scope: 'app',
    group: 'edit',
    defaultShortcut: 'Mod-v',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'edit.pastePlainText',
    title: '纯文本粘贴',
    description: '按 Markdown 结构解析剪贴板纯文本后插入，丢弃原有格式',
    icon: 'svg:paste-plain',
    scope: 'app',
    group: 'edit',
    defaultShortcut: 'Mod-Shift-v',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'edit.gotoLine',
    title: '跳转到行',
    description: '按行号跳转并把该行滚动到视口约 40% 高度',
    icon: 'svg:goto-line',
    scope: 'app',
    group: 'edit',
    defaultShortcut: 'Mod-g',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'edit.commandPalette',
    title: '命令面板',
    description: '打开命令面板',
    icon: 'svg:command-palette',
    scope: 'app',
    group: 'edit',
    defaultShortcut: 'Mod-k',
    menuSection: 'edit',
    palette: true,
  },
  {
    id: 'view.toggleSidebar',
    title: '文件树',
    description: '显示或隐藏文件树',
    icon: 'svg:sidebar',
    scope: 'app',
    group: 'view',
    defaultShortcut: 'Mod-\\',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'view.showOutline',
    title: '大纲',
    description: '显示或隐藏右侧大纲面板',
    icon: 'svg:outline',
    scope: 'app',
    group: 'view',
    defaultShortcut: 'Mod-Alt-1',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'view.toggleSourceMode',
    title: '源码模式',
    description: '切换源码模式',
    icon: 'svg:source-mode',
    scope: 'app',
    group: 'view',
    defaultShortcut: 'Mod-/',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'view.toggleToolbar',
    title: '显示/隐藏工具栏',
    description: '切换顶部工具栏显示状态',
    icon: 'svg:toggle-toolbar',
    scope: 'app',
    group: 'view',
    defaultShortcut: 'Mod-Shift-t',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'view.focusMode',
    title: '聚焦模式',
    description: '切换聚焦模式（内容区收窄并淡化其余行）',
    icon: '🎯',
    scope: 'app',
    group: 'view',
    defaultShortcut: 'Mod-Shift-d',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'view.fullscreen',
    title: '全屏',
    description: '切换应用全屏显示',
    icon: 'svg:fullscreen',
    scope: 'app',
    group: 'view',
    defaultShortcut: isMac ? 'Mod-Ctrl-f' : 'F11',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'view.imageManager',
    title: '图片管理',
    description: '打开图片管理视图：查看、筛选、删除已上传到图床的图片',
    icon: 'svg:image-manager',
    scope: 'app',
    group: 'view',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'view.toggleBacklinks',
    title: '显示/隐藏反向链接',
    description: '切换右栏的大纲与反向链接面板',
    icon: 'svg:link',
    scope: 'app',
    group: 'view',
    defaultShortcut: 'Mod-Shift-l',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'view.openGraph',
    title: '打开关系图',
    description: '以图谱形式查看工作区笔记之间的引用关系',
    icon: 'svg:link',
    scope: 'app',
    group: 'view',
    defaultShortcut: 'Mod-Shift-g',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'editor.foldAll',
    title: '收起全部标题',
    description: '折叠文档中所有标题下的内容',
    icon: 'svg:fold-all',
    scope: 'editor',
    group: 'view',
    defaultShortcut: 'Mod-Alt-[',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'editor.unfoldAll',
    title: '展开全部标题',
    description: '展开文档中所有已折叠的标题',
    icon: 'svg:unfold-all',
    scope: 'editor',
    group: 'view',
    defaultShortcut: 'Mod-Alt-]',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'settings.open',
    title: '打开设置',
    description: '打开应用设置',
    icon: 'svg:settings',
    scope: 'app',
    group: 'help',
    defaultShortcut: 'Mod-,',
    menuSection: 'app',
    palette: true,
  },
  {
    id: 'tab.next',
    title: '下一个标签',
    description: '切换到右侧相邻的标签',
    icon: 'svg:tab-next',
    scope: 'app',
    group: 'view',
    defaultShortcut: 'Mod-Shift-]',
    menuSection: 'view',
    palette: true,
  },
  {
    id: 'tab.previous',
    title: '上一个标签',
    description: '切换到左侧相邻的标签',
    icon: 'svg:tab-previous',
    scope: 'app',
    group: 'view',
    defaultShortcut: 'Mod-Shift-[',
    menuSection: 'view',
    palette: true,
  },
  /**
   * 按序号切标签：**默认不绑快捷键**。
   * - `Mod-1`…`Mod-6` 已被 editor.heading1..6 占用（同键位只能命中一个命令）；
   * - `Ctrl+数字` 在 eventToKeyString 里被归一为 `Mod+数字`，Windows 上同样撞标题；
   * - `Alt+数字` 在 macOS 会被 Option 改写成 ¡™£¢∞§¶•ª，事件里拿不到数字。
   * 因此只放进菜单与命令面板，用户可在设置里自行绑定（录入组件会提示冲突）。
   */
  ...Array.from({ length: 9 }, (_, index) => ({
    id: `tab.jump${index + 1}`,
    title: `切换到第 ${index + 1} 个标签`,
    description: '按标签栏顺序切换（默认无快捷键）',
    icon: 'svg:tab-jump',
    scope: 'app' as const,
    group: 'view' as const,
    menuSection: 'view' as const,
    palette: true,
  })),
  {
    id: 'help.shortcuts',
    title: '快捷键帮助',
    description: '打开快捷键帮助窗口',
    icon: 'svg:keyboard',
    scope: 'app',
    group: 'help',
    defaultShortcut: 'Mod-Shift-k',
    menuSection: 'help',
    palette: true,
  },
  {
    id: 'help.about',
    title: '关于 MD Writer',
    description: '显示应用版本与项目信息',
    icon: 'svg:info',
    scope: 'app',
    group: 'help',
    menuSection: 'app',
    palette: true,
  },
  {
    id: 'help.github',
    title: '项目主页 (GitHub)',
    description: '打开 GitHub 项目主页',
    icon: 'svg:github',
    scope: 'app',
    group: 'help',
    menuSection: 'help',
  },
  {
    id: 'help.gitee',
    title: '项目主页 (Gitee)',
    description: '打开 Gitee 项目主页',
    icon: 'svg:gitee',
    scope: 'app',
    group: 'help',
    menuSection: 'help',
  },
  {
    id: 'help.issues',
    title: '报告问题',
    description: '打开问题反馈页',
    icon: 'svg:bug',
    scope: 'app',
    group: 'help',
    menuSection: 'help',
  },
  {
    id: 'app.quit',
    title: '退出 MD Writer',
    description: '退出当前应用',
    icon: 'svg:power',
    scope: 'app',
    group: 'help',
    defaultShortcut: 'Mod-q',
    menuSection: 'app',
  },
  // ── AI 功能命令（均创建/复用 AI 会话；入口在 AI Dock 与命令面板） ──
  {
    id: 'ai.summarize',
    title: 'AI 总结全文',
    description: '让 AI 总结当前文档，生成摘要与要点',
    icon: 'svg:sparkles',
    scope: 'editor',
    group: 'ai',
    palette: true,
  },
  {
    id: 'ai.translate',
    title: 'AI 翻译选区',
    description: '中英互译选中内容，保持 Markdown 结构',
    icon: 'svg:translate',
    scope: 'editor',
    group: 'ai',
    palette: true,
  },
  {
    id: 'ai.outline',
    title: 'AI 生成大纲',
    description: '基于全文生成标题大纲与结构建议',
    icon: 'svg:table-of-contents',
    scope: 'editor',
    group: 'ai',
    palette: true,
  },
  {
    id: 'ai.understand',
    title: 'AI 理解选区',
    description: '解释选中内容的含义、关键概念与逻辑结构',
    icon: 'svg:understand',
    scope: 'editor',
    group: 'ai',
    palette: true,
  },
  {
    id: 'ai.rewrite',
    title: 'AI 改写选区',
    description: '润色、扩写、改语气等选区改写（支持迭代）',
    icon: 'svg:rewrite',
    scope: 'editor',
    group: 'ai',
    palette: true,
  },
  {
    id: 'ai.dock',
    title: '打开 AI 助手',
    description: '展开右下角 AI 对话面板',
    icon: 'svg:ai-dock',
    scope: 'app',
    group: 'ai',
    palette: true,
  },
  {
    id: 'ai.audit',
    title: 'AI 整理工作区',
    description: '扫描重复文件名与缺失图片引用，逐项确认处理',
    icon: 'svg:audit',
    scope: 'app',
    group: 'ai',
    palette: true,
  },
];

export const COMMAND_LOOKUP = new Map(COMMANDS.map((command) => [command.id, command]));

/** AI 功能命令集合：这些命令由 App 级 AI 编排处理（展开 Dock / 发起会话），
 *  不走编辑器命令链，即使 scope 为 editor 也不能交给 `executeEditorCommand`。 */
export const AI_COMMAND_IDS: ReadonlySet<string> = new Set(
  COMMANDS.filter((command) => command.group === 'ai').map((command) => command.id),
);

export function isAiCommand(commandId: string): boolean {
  return AI_COMMAND_IDS.has(commandId);
}

export const WINDOW_TITLEBAR_MENUS: Array<{
  id: string;
  label: string;
  items: Array<string | 'separator'>;
}> = [
  {
    id: 'file',
    label: '文件',
    items: [
      'file.new',
      'file.newWindow',
      'file.open',
      'file.openFolder',
      'file.closeFolder',
      'separator',
      'file.save',
      'file.saveAs',
      'file.saveAll',
      'separator',
      'file.closeTab',
      'file.closeOtherTabs',
      'separator',
      'export.html',
      'export.pdf',
      'export.wechat',
      'separator',
      'file.clearRecent',
    ],
  },
  {
    id: 'edit',
    label: '编辑',
    items: [
      'editor.undo',
      'editor.redo',
      'separator',
      'edit.find',
      'edit.replace',
      'edit.pastePlainText',
      'edit.gotoLine',
      'edit.commandPalette',
      'separator',
      'view.imageManager',
    ],
  },
  {
    id: 'view',
    label: '视图',
    items: [
      'view.showOutline',
      'view.toggleSidebar',
      'separator',
      'view.toggleSourceMode',
      'view.toggleToolbar',
      'view.focusMode',
      'separator',
      'tab.previous',
      'tab.next',
      'separator',
      'tab.jump1',
      'tab.jump2',
      'tab.jump3',
      'tab.jump4',
      'tab.jump5',
      'tab.jump6',
      'tab.jump7',
      'tab.jump8',
      'tab.jump9',
      'separator',
      'editor.foldAll',
      'editor.unfoldAll',
      'separator',
      'view.fullscreen',
    ],
  },
  {
    id: 'format',
    label: '格式',
    items: [...FORMAT_APP_MENU_ITEMS],
  },
  {
    id: 'table',
    label: '表格',
    items: [...TABLE_APP_MENU_ITEMS],
  },
  {
    id: 'help',
    label: '帮助',
    items: [
      'help.shortcuts',
      'separator',
      'settings.open',
      'help.about',
      'separator',
      'help.github',
      'help.gitee',
      'help.issues',
    ],
  },
];

export function getCommand(commandId: string): CommandDefinition | undefined {
  return COMMAND_LOOKUP.get(commandId);
}

export function getShortcut(
  command: CommandDefinition,
  customShortcuts: Record<string, string> = {},
): string | null {
  return customShortcuts[command.id] ?? command.defaultShortcut ?? null;
}

export function getShortcutCommands(
  customShortcuts: Record<string, string> = {},
  options: { includePaletteOnly?: boolean } = {},
): ShortcutCommand[] {
  return COMMANDS.filter((command) =>
    options.includePaletteOnly ? command.palette !== false : true,
  )
    .map((command) => {
      const shortcut = getShortcut(command, customShortcuts);
      if (!shortcut) return null;
      return { ...command, shortcut };
    })
    .filter((command): command is ShortcutCommand => command != null);
}

export function getShortcutGroups(customShortcuts: Record<string, string> = {}) {
  const groups = new Map<CommandGroup, ShortcutCommand[]>();

  for (const command of getShortcutCommands(customShortcuts)) {
    const current = groups.get(command.group) ?? [];
    current.push(command);
    groups.set(command.group, current);
  }

  return Array.from(groups.entries()).map(([group, items]) => ({
    group,
    name: GROUP_LABELS[group],
    items,
  }));
}

export function checkKeyConflicts(customShortcuts: Record<string, string> = {}): ShortcutCommand[] {
  const keyCount = new Map<string, number>();
  const conflicts: ShortcutCommand[] = [];

  for (const command of getShortcutCommands(customShortcuts)) {
    const count = keyCount.get(command.shortcut) ?? 0;
    if (count > 0) {
      conflicts.push(command);
    }
    keyCount.set(command.shortcut, count + 1);
  }

  return conflicts;
}

export function eventToKeyString(event: KeyboardEvent): string {
  const parts: string[] = [];

  if (event.metaKey || event.ctrlKey) {
    parts.push('Mod');
  }
  if (event.metaKey && event.ctrlKey) {
    parts.push('Ctrl');
  }
  if (event.shiftKey) {
    parts.push('Shift');
  }
  if (event.altKey) {
    parts.push('Alt');
  }

  let key = event.key;
  if (key === ' ') {
    key = 'Space';
  } else if (key.length === 1) {
    key = key.toLowerCase();
  }

  parts.push(key);
  return parts.join('-');
}

const MAC_MODIFIER_SYMBOLS: Record<string, string> = {
  Mod: '⌘',
  Shift: '⇧',
  Alt: '⌥',
  Ctrl: '⌃',
};

/**
 * 按 token 拆解展示，避免整体 replace('-' → '') 把「主键本身是 -」
 * 的快捷键（如 Mod-Shift-- 水平线）吞成只剩修饰键。
 */
function formatKeyForDisplay(shortcut: string, platform: 'mac' | 'win'): string {
  const tokens = shortcut.split('-');
  // 'Mod-Shift--' 拆成 ['Mod','Shift','','']：末尾两个空 token 表示主键是 '-'。
  const minusKey =
    tokens.length >= 2 &&
    tokens[tokens.length - 1] === '' &&
    tokens[tokens.length - 2] === '';
  const modifierTokens = minusKey ? tokens.slice(0, -2) : tokens.slice(0, -1);
  const key = minusKey ? '-' : (tokens[tokens.length - 1] ?? '');

  if (platform === 'mac') {
    return [...modifierTokens.map((token) => MAC_MODIFIER_SYMBOLS[token] ?? token), key].join('');
  }
  return [...modifierTokens.map((token) => (token === 'Mod' ? 'Ctrl' : token)), key].join('+');
}

export function formatShortcutDisplay(shortcut: string): string {
  return formatKeyForDisplay(shortcut, isMac ? 'mac' : 'win');
}

const TAURI_KEY_ALIASES: Record<string, string> = {
  ',': ',',
  '.': '.',
  '/': '/',
  '\\': '\\',
  '`': '`',
  Space: 'Space',
  Enter: 'Enter',
  Escape: 'Escape',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Tab: 'Tab',
  F11: 'F11',
};

export function toTauriAccelerator(shortcut: string): string {
  const parts = shortcut.split('-');
  const modifiers: string[] = [];
  let key = '';

  for (const part of parts) {
    if (part === 'Mod') {
      modifiers.push('CmdOrCtrl');
    } else if (part === 'Shift') {
      modifiers.push('Shift');
    } else if (part === 'Alt') {
      modifiers.push('Alt');
    } else if (part === 'Ctrl') {
      modifiers.push('Ctrl');
    } else {
      key = TAURI_KEY_ALIASES[part] ?? (part.length === 1 ? part.toUpperCase() : part);
    }
  }

  return key ? [...modifiers, key].join('+') : modifiers.join('+');
}

export function getMenuShortcuts(
  customShortcuts: Record<string, string> = {},
): Record<string, string> {
  return COMMANDS.reduce<Record<string, string>>((acc, command) => {
    if (!command.menuSection) {
      return acc;
    }
    const shortcut = getShortcut(command, customShortcuts);
    if (!shortcut) {
      return acc;
    }
    acc[command.id] = toTauriAccelerator(shortcut);
    return acc;
  }, {});
}

export function findCommandByShortcut(
  event: KeyboardEvent,
  customShortcuts: Record<string, string> = {},
): CommandDefinition | undefined {
  const key = eventToKeyString(event);
  return COMMANDS.find((command) => getShortcut(command, customShortcuts) === key);
}
