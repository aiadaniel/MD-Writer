import { defineStore } from 'pinia';
import { watch, type WatchStopHandle } from 'vue';
import type { Theme as AppTheme, ThemeId } from '../themes/types';
import { applyTheme, generateThemeId, getAllPresetThemes, getTheme } from '../themes/manager';
import {
  readAppSettings,
  writeAppSettings,
  type AppSettingsContainer,
} from '../services/tauri/config';
import { PANEL_WIDTH_LIMITS } from '../composables/usePanelResize';
import { applyTypographyVars } from '../utils/typography';
import { COMMAND_LOOKUP } from '../commands/registry';
import {
  FORMAT_MENU_GROUP,
  FORMAT_MENU_SOURCE_GROUPS,
  TABLE_MENU_GROUP,
} from '../commands/menu-presets';

export interface Settings {
  /** Current app theme ID */
  activeThemeId: ThemeId;
  /** Custom themes */
  customThemes: AppTheme[];
  /** Font size (px) */
  fontSize: number;
  /** Font family */
  fontFamily: string;
  /** Auto save */
  autoSave: boolean;
  /** Auto save interval in seconds */
  autoSaveInterval: number;
  /** Show line numbers */
  showLineNumbers: boolean;
  /** Tab width */
  tabWidth: number;
  /** Spell check */
  spellCheck: boolean;
  /** 自动配对括号 / 引号（默认关闭，避免与 Markdown 实时语法转换抢输入） */
  autoPair: boolean;
  /** 打字机滚动：光标所在行始终保持在编辑区垂直中线（默认关闭） */
  typewriterScroll: boolean;
  /** Outline expanded by default */
  outlineExpanded: boolean;
  /** 当前行高亮（编辑模式常开；阅读模式下淡化其余行） */
  lineFocus: boolean;
  /** 内容悬浮菜单（加粗 / 标题等文本工具条，默认显示） */
  showBubbleMenu: boolean;
  /** 表格悬浮菜单（插入行列 / 对齐 / 合并等表格工具条，默认显示） */
  showTableBubbleMenu: boolean;
  /** Editor line height */
  lineHeight: number;
  /** 阅读模式（旧称焦点模式）内容区宽度预设：按窗口宽度比例 narrow 60% / medium 75% / wide 95% */
  readingWidth: 'narrow' | 'medium' | 'wide';
  /** Export theme */
  wechatTheme: string;
  /** 自定义 HTML 导出模板（完整文档；空字符串表示内置模板） */
  exportHtmlTemplate: string;
  /** 长图导出宽度（CSS px） */
  exportImageWidth: number;
  /** 长图导出像素密度倍数 */
  exportImageScale: number;
  /** Custom shortcuts */
  customShortcuts: Record<string, string>;
  /** Custom editor CSS */
  customEditorCSS: string;
  /** 左侧文件列表中显示的最近打开文件夹数量 */
  recentFoldersInSidebar: number;
  /** 左侧初始/关闭文件夹后显示的最近打开文件数量 */
  recentFilesInSidebar: number;
  /** 菜单「打开历史记录」中显示的最近打开文件夹数量 */
  recentFoldersInMenu: number;
  /** 是否在保存前备份磁盘旧内容（文档历史版本） */
  historyEnabled: boolean;
  /** 每个文档保留的历史版本份数上限 */
  historyMaxCount: number;
  /** 历史版本保留天数上限 */
  historyMaxDays: number;
  /** 左侧文件列表面板宽度（px） */
  sidebarWidth: number;
  /** 右侧大纲面板宽度（px） */
  outlineWidth: number;
  /** 右栏当前显示的标签页 */
  rightPanelTab: 'outline' | 'backlinks';
  /** Config version */
  configVersion: number;
  /** 自定义工具栏布局：分组顺序 + 每组按钮顺序；空数组回退内置默认布局 */
  toolbarLayout: ToolbarLayout;
  /** 顶部工具栏是否显示（默认显示） */
  toolbarVisible: boolean;
  /** 工具栏图标大小：small = 17px，large = 25.5px（1.5 倍） */
  toolbarIconSize: 'small' | 'large';
}

export interface ToolbarButtonRef {
  commandId: string;
}
export interface ToolbarGroupDef {
  id: string;
  name: string;
  /**
   * 渲染形态：`inline`（默认）平铺一排按钮；`menu` 折叠成一个下拉菜单按钮，
   * 按钮集合即菜单项（格式 / 表格用菜单形态收纳同类命令）。
   */
  kind?: 'inline' | 'menu';
  /** 菜单型分组的按钮图标（inline 分组不用）。 */
  icon?: string;
  buttons: ToolbarButtonRef[];
}
export type ToolbarLayout = ToolbarGroupDef[];
const DEFAULT_SETTINGS: Settings = {
  activeThemeId: 'default-light',
  customThemes: [],
  fontSize: 14,
  fontFamily: 'system-ui',
  autoSave: false,
  autoSaveInterval: 30,
  showLineNumbers: false,
  tabWidth: 4,
  spellCheck: true,
  autoPair: false,
  typewriterScroll: false,
  outlineExpanded: true,
  lineFocus: true,
  showBubbleMenu: true,
  showTableBubbleMenu: true,
  lineHeight: 1.6,
  readingWidth: 'medium',
  wechatTheme: 'blue',
  exportHtmlTemplate: '',
  exportImageWidth: 880,
  exportImageScale: 2,
  customShortcuts: {},
  customEditorCSS: '',
  recentFoldersInSidebar: 10,
  recentFoldersInMenu: 10,
  recentFilesInSidebar: 10,
  historyEnabled: true,
  historyMaxCount: 30,
  historyMaxDays: 7,
  sidebarWidth: PANEL_WIDTH_LIMITS.sidebar.default,
  outlineWidth: PANEL_WIDTH_LIMITS.outline.default,
  rightPanelTab: 'outline',
  toolbarLayout: [],
  toolbarVisible: true,
  // 默认大图标（25.5px，1.5 倍）：这是作者日常使用的档位，小图标可在设置里切回。
  toolbarIconSize: 'large',
  configVersion: 6,
};

const CURRENT_CONFIG_VERSION = 19;
let saveTimeout: ReturnType<typeof setTimeout> | null = null;
let stopSettingsWatcher: WatchStopHandle | null = null;
let stopFocusModeWatcher: WatchStopHandle | null = null;

/**
 * 配置迁移（v10）：`Mod-Shift-f` 从「聚焦模式」让给「在文件中搜索」，
 * 聚焦模式改用默认 `Mod-Shift-d`。
 *
 * 只在旧版本配置上执行一次：用户若在新版本里主动把聚焦模式设回
 * `Mod-Shift-f`，那是他的明确选择，后续加载不再覆盖。
 *
 * 配置迁移（v11）：新增文档历史三项（开关 / 份数 / 天数）。归一化时
 * `DEFAULT_SETTINGS` 已经补齐缺失字段，这里只负责把「用户显式关掉自动保存」
 * 这类旧配置与新增默认值对齐，避免把历史版本功能意外带入老用户。
 *
 * 配置迁移（v12）：新增模板化导出与长图导出设置，均给默认值。
 *
 * 配置迁移（v13）：新增工具栏显隐与自定义布局。老用户补 toolbarVisible: true
 * 与空 toolbarLayout（空 → 回退默认布局）。
 *
 * 配置迁移（v14）：新增工具栏图标大小档位，老用户补 toolbarIconSize: 'small'。
 *
 * 配置迁移（v15）：格式 / 标题 / 列表 / 块级与表格命令不再占用工具栏按钮位，
 * 老用户的持久化布局需要重建 —— 把这些按钮从平铺分组里摘除（命令本身仍在
 * 命令面板与「格式」「表格」菜单里可用）。
 *
 * 配置迁移（v16）：「格式」「表格」定位为应用菜单（标题栏 / macOS 原生菜单栏），
 * 不再作为工具栏的菜单型分组。移除 v15 曾追加到布局里的两个菜单分组，
 * 其余用户自建分组保持不动。
 *
 * 配置迁移（v17）：新增内容悬浮菜单 / 表格悬浮菜单两个显隐开关，默认显示。
 * 归一化时 DEFAULT_SETTINGS 已补齐缺失字段，迁移函数无需额外处理。
 *
 * 配置迁移（v18）：新增右栏标签选择（大纲 / 反向链接），默认大纲。
 *
 * 配置迁移（v19）：新增「标题引用」按钮，按命令 id 去重插入到已有布局；
 * 空布局（回退默认布局）保持为空。
 */
function migrateSettings(stored: Partial<Settings>): Partial<Settings> {
  const version = stored.configVersion ?? 0;
  if (version >= CURRENT_CONFIG_VERSION) return stored;

  const shortcuts = { ...(stored.customShortcuts ?? {}) };
  if (version < 10 && shortcuts['view.focusMode'] === 'Mod-Shift-f') {
    // 删除而非改写：让它回落到 registry 里的新默认值，避免留下与默认值重复的冗余项。
    // 只在 v9 及更早迁移：v10 以后用户主动设回该键属于明确选择，不能被后续迁移再次覆盖。
    delete shortcuts['view.focusMode'];
  }

  const next: Partial<Settings> = { ...stored, customShortcuts: shortcuts };
  if (version < 11) {
    // 老配置没有这三个字段：给默认值（开启 / 30 份 / 7 天）。
    // 显式写出来而不是只依赖默认合并，便于以后翻查「哪一版引入了什么」。
    next.historyEnabled = stored.historyEnabled ?? true;
    next.historyMaxCount = stored.historyMaxCount ?? 30;
    next.historyMaxDays = stored.historyMaxDays ?? 7;
  }
  if (version < 12) {
    next.exportHtmlTemplate = stored.exportHtmlTemplate ?? '';
    next.exportImageWidth = stored.exportImageWidth ?? 880;
    next.exportImageScale = stored.exportImageScale ?? 2;
  }
  if (version < 13) {
    next.toolbarVisible = stored.toolbarVisible ?? true;
    next.toolbarLayout = stored.toolbarLayout ?? [];
  }
  if (version < 14) {
    // 与 DEFAULT_SETTINGS 保持一致：缺字段的老配置也落到「大图标」。
    next.toolbarIconSize = stored.toolbarIconSize === 'small' ? 'small' : 'large';
  }
  if (version < 15) {
    next.toolbarLayout = stripFormatButtonsV15(stored.toolbarLayout ?? []);
  }
  if (version < 16) {
    // v15 曾把格式 / 表格收进工具栏的菜单型分组，v16 改为应用菜单承载，需要清掉。
    next.toolbarLayout = dropToolbarMenuGroupsV16(
      next.toolbarLayout ?? stored.toolbarLayout ?? [],
    );
  }
  if (version < 18) {
    // v18 新增右栏标签选择；缺省值由 DEFAULT_SETTINGS 合并，这里显式写入便于查迁移历史。
    next.rightPanelTab = stored.rightPanelTab ?? 'outline';
  }
  if (version < 19) {
    next.toolbarLayout = addHeadingRefButtonV19(
      next.toolbarLayout ?? stored.toolbarLayout ?? [],
    );
  }
  return next;
}

/**
 * v15 布局重建：把格式类（format / heading / list / block）与表格类按钮从
 * 平铺分组中摘除（这些功能由「格式」「表格」应用菜单承载），其余分组保持原顺序。
 *
 * 空布局（= 一直用内置默认）保持为空，交给 `resolveGroups` 回退到内置默认布局；
 * 有自定义布局的用户，其非格式按钮原样保留，不会被重置丢弃。
 */
function stripFormatButtonsV15(layout: ToolbarLayout): ToolbarLayout {
  if (layout.length === 0) return layout;

  const kept: ToolbarGroupDef[] = [];
  for (const group of layout) {
    // 菜单型分组由 v16 统一清理，这里先原样跳过。
    if (group.kind === 'menu') continue;
    const buttons = group.buttons.filter((btn) => {
      const cmd = COMMAND_LOOKUP.get(btn.commandId);
      if (!cmd) return false;
      return !FORMAT_MENU_SOURCE_GROUPS.has(cmd.group) && cmd.group !== 'table';
    });
    if (buttons.length > 0) {
      kept.push({ id: group.id, name: group.name, buttons });
    }
  }

  return kept;
}

/**
 * v16 迁移：移除工具栏里遗留的「格式」「表格」菜单型分组。
 *
 * 只删按 id 精确匹配的两个内置菜单分组，用户自己新建的菜单分组不受影响。
 */
function dropToolbarMenuGroupsV16(layout: ToolbarLayout): ToolbarLayout {
  if (layout.length === 0) return layout;
  const legacyIds = new Set<string>([FORMAT_MENU_GROUP.id, TABLE_MENU_GROUP.id]);
  return layout.filter((group) => !(group.kind === 'menu' && legacyIds.has(group.id)));
}

/**
 * v19 迁移：把「标题引用」按钮插入已有布局的「格式」分组。
 * 已有该按钮时不重复插入；空布局保持为空（回退内置默认布局）。
 */
function addHeadingRefButtonV19(layout: ToolbarLayout): ToolbarLayout {
  if (layout.length === 0) return layout;
  const COMMAND_ID = 'editor.headingRef';
  if (layout.some((group) => group.buttons.some((btn) => btn.commandId === COMMAND_ID))) {
    return layout;
  }
  const target = layout.find((group) =>
    group.buttons.some((btn) => btn.commandId === 'editor.blockquote'),
  );
  if (!target) return layout;
  return layout.map((group) => {
    if (group.id !== target.id) return group;
    const index = group.buttons.findIndex((btn) => btn.commandId === 'editor.blockquote');
    const buttons = [...group.buttons];
    buttons.splice(index + 1, 0, { commandId: COMMAND_ID });
    return { ...group, buttons };
  });
}

export function normalizeSettings(storedSettings?: Partial<Settings> | null): Settings {
  const merged = { ...DEFAULT_SETTINGS, ...migrateSettings(storedSettings ?? {}) };
  return {
    ...merged,
    customShortcuts: merged.customShortcuts ?? {},
    configVersion: CURRENT_CONFIG_VERSION,
  };
}

interface SettingsStoreState {
  settings: Settings;
  isModalOpen: boolean;
  isFocusMode: boolean;
  isLoaded: boolean;
  presetThemes: AppTheme[];
  allThemes: AppTheme[];
  currentTheme: AppTheme | null;
}

export const useSettingsStore = defineStore('settings', {
  state: (): SettingsStoreState => ({
    settings: normalizeSettings(),
    isModalOpen: false,
    isFocusMode: false,
    isLoaded: false,
    presetThemes: getAllPresetThemes(),
    allThemes: [],
    currentTheme: null,
  }),

  actions: {
    async saveSettingsToStore(newSettings: Settings) {
      if (!this.isLoaded) {
        return;
      }

      if (saveTimeout) {
        clearTimeout(saveTimeout);
      }

      saveTimeout = setTimeout(async () => {
        try {
          await writeAppSettings({
            settings: {
              ...newSettings,
              configVersion: CURRENT_CONFIG_VERSION,
            },
            focusMode: this.isFocusMode,
          });
        } catch (error) {
          console.error('[Settings] 保存配置失败:', error);
        }
      }, 300);
    },

    async loadSettingsFromStore(): Promise<void> {
      let shouldPersistNormalizedState: boolean;

      try {
        const container = await readAppSettings();
        const storedSettings = (container.settings ?? undefined) as Partial<Settings> | undefined;
        const storedFocusMode = container.focusMode;

        if (storedSettings) {
          this.settings = normalizeSettings(storedSettings);
          shouldPersistNormalizedState =
            (storedSettings.configVersion ?? 0) !== CURRENT_CONFIG_VERSION;
          if (storedFocusMode !== undefined) {
            this.isFocusMode = storedFocusMode;
          } else {
            this.isFocusMode = false;
            shouldPersistNormalizedState = true;
          }
        } else {
          this.settings = normalizeSettings();
          this.isFocusMode = false;
          shouldPersistNormalizedState = true;
        }

        if (shouldPersistNormalizedState) {
          await writeAppSettings(this.buildSettingsContainer());
        }
      } catch (error) {
        console.error('[Settings] 加载配置失败:', error);
        this.settings = normalizeSettings();
        this.isFocusMode = false;
        try {
          await writeAppSettings(this.buildSettingsContainer());
        } catch (saveError) {
          console.error('[Settings] 保存配置失败:', saveError);
        }
      }

      this.isLoaded = true;
    },

    buildSettingsContainer(): AppSettingsContainer {
      return {
        settings: {
          ...this.settings,
          configVersion: CURRENT_CONFIG_VERSION,
        },
        focusMode: this.isFocusMode,
      };
    },

    updateAllThemes() {
      this.allThemes = [...this.presetThemes, ...this.settings.customThemes];
    },

    ensureThemeId(themeId: ThemeId): ThemeId {
      const theme = getTheme(themeId, this.settings.customThemes);
      if (theme) {
        return theme.id;
      }

      const fallbackAppearance = this.currentTheme?.appearance ?? 'light';
      const fallbackId = fallbackAppearance === 'dark' ? 'default-dark' : 'default-light';
      return getTheme(fallbackId, this.settings.customThemes)
        ? fallbackId
        : DEFAULT_SETTINGS.activeThemeId;
    },

    /** 把「排版与阅读」设置写成全局 CSS 变量，供编辑器/目录树/大纲/AI Dock 共用。 */
    applyTypography() {
      applyTypographyVars(this.settings);
    },

    applyCurrentTheme(themeId: ThemeId) {
      const resolvedThemeId = this.ensureThemeId(themeId);
      if (resolvedThemeId !== this.settings.activeThemeId) {
        this.settings.activeThemeId = resolvedThemeId;
      }

      const theme = getTheme(resolvedThemeId, this.settings.customThemes);
      if (!theme) {
        return;
      }

      this.currentTheme = theme;
      applyTheme(theme);
    },

    setColorTheme(themeId: ThemeId) {
      this.settings.activeThemeId = themeId;
      this.applyCurrentTheme(themeId);
    },

    addCustomTheme(theme: AppTheme) {
      const nextTheme: AppTheme = {
        ...theme,
        id: theme.id || generateThemeId(),
        type: 'custom',
      };
      this.settings.customThemes.push(nextTheme);
      this.updateAllThemes();
    },

    updateCustomTheme(themeId: ThemeId, updatedTheme: AppTheme) {
      const index = this.settings.customThemes.findIndex((theme) => theme.id === themeId);
      if (index === -1) {
        return;
      }

      this.settings.customThemes[index] = {
        ...updatedTheme,
        id: themeId,
        type: 'custom',
      };
      this.updateAllThemes();

      if (this.settings.activeThemeId === themeId) {
        this.applyCurrentTheme(themeId);
      }
    },

    removeCustomTheme(themeId: ThemeId) {
      const index = this.settings.customThemes.findIndex((theme) => theme.id === themeId);
      if (index === -1) {
        return;
      }

      this.settings.customThemes.splice(index, 1);
      this.updateAllThemes();

      if (this.settings.activeThemeId === themeId) {
        this.setColorTheme(DEFAULT_SETTINGS.activeThemeId);
      }
    },

    startWatchers() {
      if (!stopSettingsWatcher) {
        stopSettingsWatcher = watch(
          () => this.settings,
          (newSettings) => {
            void this.saveSettingsToStore(newSettings);
            this.updateAllThemes();
            this.applyCurrentTheme(newSettings.activeThemeId);
            this.applyTypography();
          },
          { deep: true },
        );
      }

      if (!stopFocusModeWatcher) {
        stopFocusModeWatcher = watch(
          () => this.isFocusMode,
          (value) => {
            if (this.isLoaded) {
              void writeAppSettings(this.buildSettingsContainer()).catch((error) => {
                console.error('[Settings] 保存 focus mode 配置失败:', error);
              });
            }
            this.applyFocusMode(value);
          },
        );
      }
    },

    applyFocusMode(enabled: boolean) {
      document.documentElement.classList.toggle('focus-mode', enabled);
    },

    toggleFocusMode() {
      this.isFocusMode = !this.isFocusMode;
    },

    updateSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
      this.settings[key] = value;
    },

    updateSettings(newSettings: Partial<Settings>) {
      this.settings = normalizeSettings({
        ...this.settings,
        ...newSettings,
      });
    },

    resetSettings() {
      this.settings = normalizeSettings();
    },

    openModal() {
      this.isModalOpen = true;
    },

    closeModal() {
      this.isModalOpen = false;
    },

    initTheme() {
      this.updateAllThemes();
      this.applyCurrentTheme(this.settings.activeThemeId);
      this.applyTypography();
    },

    initFocusMode() {
      this.applyFocusMode(this.isFocusMode);
    },

    async init() {
      await this.loadSettingsFromStore();
      this.startWatchers();
      this.initTheme();
      this.initFocusMode();
    },
  },
});
