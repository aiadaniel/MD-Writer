import { describe, expect, it } from 'vitest';
import type { ThemeColors } from '../../themes/types';
import { PANEL_WIDTH_LIMITS } from '../../composables/usePanelResize';
import { normalizeSettings } from '../settings';

function createColors(overrides: Partial<ThemeColors> = {}): ThemeColors {
  return {
    primaryColor: '#111111',
    primaryHover: '#222222',
    primaryLight: '#333333',
    bgColor: '#ffffff',
    bgSecondary: '#fafafa',
    textColor: '#000000',
    textSecondary: '#444444',
    mutedColor: '#666666',
    borderColor: '#dddddd',
    borderLight: '#eeeeee',
    sidebarBg: '#f7f7f7',
    sidebarHover: '#f0f0f0',
    codeBg: '#f5f5f5',
    codeBorder: '#d0d0d0',
    hoverBg: '#f8f8f8',
    activeBg: '#ebebeb',
    selectedBg: '#e0e0e0',
    quoteBg: '#f4f4f4',
    tagBg: '#ededed',
    tagColor: '#123456',
    successColor: '#16a34a',
    successBg: '#dcfce7',
    warningColor: '#d97706',
    warningBg: '#fef3c7',
    errorColor: '#dc2626',
    errorBg: '#fee2e2',
    infoColor: '#2563eb',
    infoBg: '#dbeafe',
    shadowSm: '0 1px 2px rgba(0,0,0,0.05)',
    shadowMd: '0 4px 6px rgba(0,0,0,0.1)',
    shadowLg: '0 10px 15px rgba(0,0,0,0.1)',
    shadowXl: '0 20px 25px rgba(0,0,0,0.15)',
    radiusSm: '4px',
    radiusMd: '8px',
    radiusLg: '12px',
    radiusXl: '16px',
    modalBg: '#ffffff',
    modalBorder: '#dddddd',
    modalOverlay: 'rgba(0,0,0,0.4)',
    modalShadow: '0 25px 50px rgba(0,0,0,0.2)',
    inputBg: '#ffffff',
    inputBorder: '#dddddd',
    inputFocusBorder: '#2563eb',
    inputFocusShadow: '0 0 0 3px rgba(37,99,235,0.15)',
    inputPlaceholder: '#9ca3af',
    btnPrimaryBg: '#2563eb',
    btnPrimaryHover: '#1d4ed8',
    btnPrimaryText: '#ffffff',
    btnSecondaryBg: '#f3f4f6',
    btnSecondaryHover: '#e5e7eb',
    btnSecondaryText: '#111827',
    btnGhostBg: 'transparent',
    btnGhostHover: '#f3f4f6',
    popoverBg: '#ffffff',
    popoverBorder: '#dddddd',
    popoverShadow: '0 10px 15px rgba(0,0,0,0.1)',
    calloutNote: '#2563eb',
    calloutNoteBg: '#dbeafe',
    calloutTip: '#059669',
    calloutTipBg: '#d1fae5',
    calloutWarning: '#d97706',
    calloutWarningBg: '#fef3c7',
    calloutDanger: '#dc2626',
    calloutDangerBg: '#fee2e2',
    calloutSuccess: '#16a34a',
    calloutSuccessBg: '#dcfce7',
    calloutQuote: '#6b7280',
    calloutQuoteBg: '#f3f4f6',
    ...overrides,
  };
}

describe('normalizeSettings', () => {
  it('fills missing fields with defaults', () => {
    const normalized = normalizeSettings();

    expect(normalized.activeThemeId).toBe('default-light');
    expect(normalized.autoSave).toBe(false);
    expect(normalized.showLineNumbers).toBe(false);
    expect(normalized.sidebarWidth).toBe(PANEL_WIDTH_LIMITS.sidebar.default);
    expect(normalized.outlineWidth).toBe(PANEL_WIDTH_LIMITS.outline.default);
    expect(normalized.readingWidth).toBe('medium');
    expect(normalized.lineFocus).toBe(true);
    expect(normalized.autoPair).toBe(false);
    expect(normalized.typewriterScroll).toBe(false);
    // v17 新增的悬浮菜单显隐开关：缺省显示
    expect(normalized.showBubbleMenu).toBe(true);
    expect(normalized.showTableBubbleMenu).toBe(true);
    // v11 新增的文档历史字段
    expect(normalized.historyEnabled).toBe(true);
    expect(normalized.historyMaxCount).toBe(30);
    expect(normalized.historyMaxDays).toBe(7);
    // v12 新增的导出设置字段
    expect(normalized.exportHtmlTemplate).toBe('');
    expect(normalized.exportImageWidth).toBe(880);
    expect(normalized.exportImageScale).toBe(2);
    // v13 新增的工具栏字段
    expect(normalized.toolbarVisible).toBe(true);
    expect(normalized.toolbarLayout).toEqual([]);
    // v14 新增的图标大小档位：默认「大图标」(25.5px)
    expect(normalized.toolbarIconSize).toBe('large');
    expect(normalized.configVersion).toBe(19);
  });

  it('v17 迁移：旧配置补悬浮菜单显隐开关，缺省显示', () => {
    const migrated = normalizeSettings({ configVersion: 16 });
    expect(migrated.showBubbleMenu).toBe(true);
    expect(migrated.showTableBubbleMenu).toBe(true);

    // 用户此前显式关闭过：保留其选择
    const kept = normalizeSettings({
      configVersion: 16,
      showBubbleMenu: false,
      showTableBubbleMenu: false,
    });
    expect(kept.showBubbleMenu).toBe(false);
    expect(kept.showTableBubbleMenu).toBe(false);
  });

  it('v18 迁移：右栏标签缺省为大纲，已选择的保留', () => {
    expect(normalizeSettings({ configVersion: 17 }).rightPanelTab).toBe('outline');
    expect(normalizeSettings({ configVersion: 17, rightPanelTab: 'backlinks' }).rightPanelTab).toBe(
      'backlinks',
    );
  });

  it('preserves current-format stored themes and updates config version', () => {
    const normalized = normalizeSettings({
      activeThemeId: 'custom-42',
      customThemes: [
        {
          id: 'custom-42',
          name: 'My Theme',
          type: 'custom',
          appearance: 'dark',
          colors: createColors({ bgColor: '#111827' }),
        },
      ],
      configVersion: 1,
    });

    expect(normalized.activeThemeId).toBe('custom-42');
    expect(normalized.customThemes[0]).toMatchObject({
      id: 'custom-42',
      appearance: 'dark',
    });
    expect(normalized.configVersion).toBe(19);
  });

  it('把旧版聚焦模式的 Mod-Shift-f 让位给全文搜索', () => {
    // v9 及更早：自定义项仍是旧默认键 → 迁移时删掉，回落到新默认 Mod-Shift-d
    const migrated = normalizeSettings({
      configVersion: 9,
      customShortcuts: { 'view.focusMode': 'Mod-Shift-f', 'file.save': 'Mod-Shift-s' },
    });
    expect(migrated.customShortcuts).toEqual({ 'file.save': 'Mod-Shift-s' });

    // 新版本里用户主动把聚焦模式设回该键：属于明确选择，不再被迁移覆盖
    const kept = normalizeSettings({
      configVersion: 11,
      customShortcuts: { 'view.focusMode': 'Mod-Shift-f' },
    });
    expect(kept.customShortcuts).toEqual({ 'view.focusMode': 'Mod-Shift-f' });

    // 用户此前已把聚焦模式改到别的键：保持不动
    const custom = normalizeSettings({
      configVersion: 9,
      customShortcuts: { 'view.focusMode': 'Mod-Shift-l' },
    });
    expect(custom.customShortcuts).toEqual({ 'view.focusMode': 'Mod-Shift-l' });
  });

  it('v13 迁移：旧配置补 toolbarVisible 与空 toolbarLayout', () => {
    const migrated = normalizeSettings({ configVersion: 12 });
    expect(migrated.toolbarVisible).toBe(true);
    expect(migrated.toolbarLayout).toEqual([]);
    expect(migrated.configVersion).toBe(19);
  });

  it('v14 迁移：旧配置补默认大图标，显式选过小图标的保留', () => {
    const migrated = normalizeSettings({ configVersion: 13 });
    expect(migrated.toolbarIconSize).toBe('large');

    const kept = normalizeSettings({ configVersion: 13, toolbarIconSize: 'small' });
    expect(kept.toolbarIconSize).toBe('small');

    const large = normalizeSettings({ configVersion: 13, toolbarIconSize: 'large' });
    expect(large.toolbarIconSize).toBe('large');
  });

  it('v15 / v16 迁移：格式与表格不再占用工具栏，其他地方分组保留', () => {
    const migrated = normalizeSettings({
      configVersion: 14,
      toolbarLayout: [
        {
          id: 'default-file',
          name: '文件',
          buttons: [
            { commandId: 'file.new' },
            { commandId: 'editor.bulletList' },
          ],
        },
        {
          id: 'default-format',
          name: '格式',
          buttons: [{ commandId: 'editor.bold' }, { commandId: 'editor.codeBlock' }],
        },
      ],
    });

    // 文件组保留，但混进去的列表命令被摘除（功能改由「格式」应用菜单承载）
    const file = migrated.toolbarLayout.find((g) => g.id === 'default-file');
    expect(file?.buttons.map((b) => b.commandId)).toEqual(['file.new']);

    // 工具栏里不再出现任何菜单型分组（格式 / 表格都进了应用菜单）
    expect(migrated.toolbarLayout.some((g) => g.kind === 'menu')).toBe(false);
    expect(migrated.toolbarLayout.some((g) => g.id === 'default-format')).toBe(false);
  });

  it('v16 迁移：清掉 v15 曾追加到工具栏的「格式」「表格」菜单分组', () => {
    const migrated = normalizeSettings({
      configVersion: 15,
      toolbarLayout: [
        { id: 'default-file', name: '文件', buttons: [{ commandId: 'file.new' }] },
        {
          id: 'default-format',
          name: '格式',
          kind: 'menu',
          icon: 'Aa',
          buttons: [{ commandId: 'editor.bold' }],
        },
        {
          id: 'default-table',
          name: '表格',
          kind: 'menu',
          icon: '▦',
          buttons: [{ commandId: 'table.mergeCells' }],
        },
        // 用户自建的菜单分组不受迁移影响
        {
          id: 'user-menu',
          name: '我的菜单',
          kind: 'menu',
          icon: '★',
          buttons: [{ commandId: 'file.save' }],
        },
      ],
    });

    expect(migrated.toolbarLayout.map((g) => g.id)).toEqual(['default-file', 'user-menu']);
    expect(migrated.configVersion).toBe(19);
  });

  it('v15 迁移：一直用默认布局（空布局）的用户保持空，回退到新默认', () => {
    const migrated = normalizeSettings({ configVersion: 14, toolbarLayout: [] });
    expect(migrated.toolbarLayout).toEqual([]);
  });

  it('v19 迁移：把标题引用按钮插入已有格式分组，已有时不重复', () => {
    const migrated = normalizeSettings({
      configVersion: 18,
      toolbarLayout: [
        {
          id: 'default-format-inline',
          name: '格式',
          buttons: [
            { commandId: 'editor.blockquote' },
            { commandId: 'editor.heading1' },
          ],
        },
      ],
    });
    expect(migrated.toolbarLayout[0].buttons.map((b) => b.commandId)).toEqual([
      'editor.blockquote',
      'editor.headingRef',
      'editor.heading1',
    ]);

    const already = normalizeSettings({
      configVersion: 18,
      toolbarLayout: [
        {
          id: 'default-format-inline',
          name: '格式',
          buttons: [{ commandId: 'editor.headingRef' }],
        },
      ],
    });
    expect(already.toolbarLayout[0].buttons.map((b) => b.commandId)).toEqual([
      'editor.headingRef',
    ]);
  });
});
