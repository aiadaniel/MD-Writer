import { describe, expect, it } from 'vitest';
import type { ToolbarLayout } from '../../stores/settings';
import { COMMANDS } from '../../commands/registry';
import { FORMAT_MENU_COMMANDS } from '../../commands/menu-presets';
import {
  resolveGroups,
  moveButton,
  moveButtonAcrossGroups,
  moveGroup,
  addButton,
  removeButton,
  createGroup,
  renameGroup,
  removeGroup,
  exportLayout,
  importLayout,
  resetLayout,
  editableLayout,
  nonEmptyGroups,
  setGroupKind,
  setGroupIcon,
} from '../useToolbarGroups';

describe('useToolbarGroups', () => {
  describe('resolveGroups', () => {
    it('空布局回退默认布局（文件 / 编辑 / 格式，均为平铺）', () => {
      const groups = resolveGroups([]);
      expect(groups.length).toBe(3);
      expect(groups[0].name).toBe('文件');
      expect(groups[0].buttons.length).toBe(4);
      expect(groups[0].kind).toBe('inline');
    });

    it('默认布局不含菜单型分组（格式 / 表格菜单在应用菜单里）', () => {
      const groups = resolveGroups([]);
      expect(groups.map((g) => g.name)).toEqual(['文件', '编辑', '格式']);
      expect(groups.some((g) => g.kind === 'menu')).toBe(false);
    });

    it('默认布局含剪切 / 复制 / 粘贴，且格式组只取高频项', () => {
      const groups = resolveGroups([]);
      const edit = groups.find((g) => g.name === '编辑');
      expect(edit?.buttons.map((b) => b.commandId)).toEqual(
        expect.arrayContaining(['edit.cut', 'edit.copy', 'edit.paste']),
      );
      const format = groups.find((g) => g.name === '格式');
      expect(format?.buttons.map((b) => b.commandId)).toEqual([
        'editor.bold',
        'editor.italic',
        'editor.strike',
        'editor.highlight',
        'editor.code',
        'editor.codeBlock',
        'editor.blockquote',
        'editor.headingRef',
        'editor.heading1',
        'editor.heading2',
        'editor.heading3',
        'editor.paragraph',
      ]);
    });

    it('自定义的菜单型分组按菜单形态解析并带图标', () => {
      const groups = resolveGroups([
        {
          id: 'g-menu',
          name: '格式',
          kind: 'menu',
          icon: 'Aa',
          buttons: FORMAT_MENU_COMMANDS.map((commandId) => ({ commandId })),
        },
      ]);
      const format = groups.find((g) => g.name === '格式');
      expect(format?.kind).toBe('menu');
      expect(format?.icon).toBe('Aa');
      expect(format?.buttons.map((b) => b.commandId)).toContain('editor.heading6');
      expect(format?.buttons.map((b) => b.commandId)).toContain('editor.bulletList');
    });

    it('过滤无效命令引用', () => {
      const layout: ToolbarLayout = [
        { id: 'g1', name: '测试', buttons: [{ commandId: 'file.new' }, { commandId: 'nonexistent' }] },
      ];
      const groups = resolveGroups(layout);
      expect(groups[0].buttons.length).toBe(1);
      expect(groups[0].buttons[0].commandId).toBe('file.new');
    });

    it('按钮携带 title / icon / shortcutDisplay / scope', () => {
      const groups = resolveGroups([]);
      const saveBtn = groups[0].buttons.find((b) => b.commandId === 'file.save');
      expect(saveBtn).toBeDefined();
      expect(saveBtn!.title).toBe('保存文件');
      expect(saveBtn!.icon).toBeDefined();
      expect(saveBtn!.scope).toBe('app');
    });
  });

  describe('moveButton', () => {
    it('组内移动', () => {
      const layout: ToolbarLayout = [
        { id: 'g1', name: 'A', buttons: [{ commandId: 'file.new' }, { commandId: 'file.open' }, { commandId: 'file.save' }] },
      ];
      const next = moveButton(layout, 'g1', 0, 2);
      expect(next[0].buttons.map((b) => b.commandId)).toEqual(['file.open', 'file.save', 'file.new']);
    });
  });

  describe('moveButtonAcrossGroups', () => {
    it('跨组移动', () => {
      const layout: ToolbarLayout = [
        { id: 'g1', name: 'A', buttons: [{ commandId: 'file.new' }, { commandId: 'file.open' }] },
        { id: 'g2', name: 'B', buttons: [{ commandId: 'editor.bold' }] },
      ];
      const next = moveButtonAcrossGroups(layout, 'g1', 0, 'g2', 0);
      expect(next[0].buttons.map((b) => b.commandId)).toEqual(['file.open']);
      expect(next[1].buttons.map((b) => b.commandId)).toEqual(['file.new', 'editor.bold']);
    });
  });

  describe('moveGroup', () => {
    it('分组整体重排', () => {
      const layout: ToolbarLayout = [
        { id: 'g1', name: 'A', buttons: [] },
        { id: 'g2', name: 'B', buttons: [] },
        { id: 'g3', name: 'C', buttons: [] },
      ];
      const next = moveGroup(layout, 0, 2);
      expect(next.map((g) => g.id)).toEqual(['g2', 'g3', 'g1']);
    });
  });

  describe('addButton / removeButton', () => {
    it('添加到指定分组', () => {
      const layout: ToolbarLayout = [{ id: 'g1', name: 'A', buttons: [] }];
      const next = addButton(layout, 'file.new', 'g1');
      expect(next[0].buttons.length).toBe(1);
    });

    it('不重复添加', () => {
      const layout: ToolbarLayout = [{ id: 'g1', name: 'A', buttons: [{ commandId: 'file.new' }] }];
      const next = addButton(layout, 'file.new', 'g1');
      expect(next[0].buttons.length).toBe(1);
    });

    it('移除按钮', () => {
      const layout: ToolbarLayout = [
        { id: 'g1', name: 'A', buttons: [{ commandId: 'file.new' }, { commandId: 'file.open' }] },
      ];
      const next = removeButton(layout, 'file.new');
      expect(next[0].buttons.length).toBe(1);
      expect(next[0].buttons[0].commandId).toBe('file.open');
    });
  });

  describe('createGroup / renameGroup / removeGroup', () => {
    it('新建分组', () => {
      const layout: ToolbarLayout = [{ id: 'g1', name: 'A', buttons: [] }];
      const next = createGroup(layout, '我的分组');
      expect(next.length).toBe(2);
      expect(next[1].name).toBe('我的分组');
      expect(next[1].buttons.length).toBe(0);
    });

    it('重命名分组', () => {
      const layout: ToolbarLayout = [{ id: 'g1', name: 'A', buttons: [] }];
      const next = renameGroup(layout, 'g1', 'B');
      expect(next[0].name).toBe('B');
    });

    it('删除分组：组内按钮一并移除，不迁移到第一个分组', () => {
      const layout: ToolbarLayout = [
        { id: 'g1', name: 'A', buttons: [{ commandId: 'file.new' }] },
        { id: 'g2', name: 'B', buttons: [{ commandId: 'editor.bold' }] },
      ];
      const next = removeGroup(layout, 'g2');
      expect(next.length).toBe(1);
      expect(next[0].buttons.map((b) => b.commandId)).toEqual(['file.new']);
      // 被删分组的命令回到命令库，不出现在任何分组里
      expect(next.flatMap((g) => g.buttons.map((b) => b.commandId))).not.toContain('editor.bold');
    });
  });

  describe('exportLayout / importLayout', () => {
    it('导出再导入往返一致', () => {
      const layout: ToolbarLayout = [
        { id: 'g1', name: 'A', buttons: [{ commandId: 'file.new' }] },
      ];
      const json = exportLayout(layout);
      const imported = importLayout(json);
      expect(imported).toEqual(layout);
    });

    it('非法 JSON 返回 null', () => {
      expect(importLayout('not json')).toBeNull();
      expect(importLayout('{"foo":1}')).toBeNull();
    });
  });

  describe('resetLayout', () => {
    it('恢复默认布局（文件 4 + 编辑 9 + 格式 12，共 25 个按钮）', () => {
      const layout = resetLayout();
      expect(layout.length).toBe(3);
      expect(layout[0].name).toBe('文件');
      expect(layout.reduce((n, g) => n + g.buttons.length, 0)).toBe(25);
      expect(layout.filter((g) => g.kind === 'menu')).toEqual([]);
    });

    it('恢复默认不共享按钮引用（改副本不影响常量）', () => {
      const a = resetLayout();
      a[0].buttons.push({ commandId: 'help.about' });
      expect(resetLayout()[0].buttons.length).toBe(4);
    });
  });

  describe('setGroupKind / setGroupIcon', () => {
    it('切换为菜单型会带上图标，切回平铺会清除 kind/icon', () => {
      const layout: ToolbarLayout = [
        { id: 'g1', name: 'A', buttons: [{ commandId: 'file.new' }] },
      ];
      const asMenu = setGroupKind(layout, 'g1', 'menu');
      expect(asMenu[0].kind).toBe('menu');
      expect(asMenu[0].icon).toBe('▾');

      const back = setGroupKind(asMenu, 'g1', 'inline');
      expect(back[0].kind).toBeUndefined();
      expect(back[0].icon).toBeUndefined();
    });

    it('设置菜单图标', () => {
      const layout: ToolbarLayout = [
        { id: 'g1', name: 'A', kind: 'menu', icon: '▾', buttons: [{ commandId: 'file.new' }] },
      ];
      expect(setGroupIcon(layout, 'g1', 'Aa')[0].icon).toBe('Aa');
    });

    it('editableLayout 保留 kind / icon（否则编辑一次菜单就退化）', () => {
      const base = editableLayout([
        {
          id: 'g-menu',
          name: '我的菜单',
          kind: 'menu',
          icon: '★',
          buttons: [{ commandId: 'file.save' }],
        },
      ]);
      const menuGroup = base.find((g) => g.kind === 'menu');
      expect(menuGroup).toBeDefined();
      expect(menuGroup!.icon).toBe('★');
    });
  });

  describe('editableLayout', () => {
    it('空布局时返回默认布局的可编辑副本', () => {
      const base = editableLayout([]);
      expect(base.length).toBeGreaterThan(0);
      expect(base[0].name).toBe('文件');
    });

    it('返回深拷贝：改副本不影响原布局与默认常量', () => {
      const base = editableLayout([]);
      const before = base[0].buttons[0].commandId;
      base[0].buttons.splice(0, 1);
      base[0].name = '被改过';

      // 再次取基线仍是默认内容
      const again = editableLayout([]);
      expect(again[0].name).toBe('文件');
      expect(again[0].buttons[0].commandId).toBe(before);
    });

    it('删除操作在空布局基线上生效（回归：曾在空数组上操作导致无反应）', () => {
      const base = editableLayout([]);
      const firstButton = base[0].buttons[0].commandId;
      const next = removeButton(base, firstButton);
      const remaining = next.flatMap((g) => g.buttons.map((b) => b.commandId));
      expect(remaining).not.toContain(firstButton);
      expect(next.length).toBe(base.length);
    });

    it('新增操作在空布局基线上能定位到分组（回归）', () => {
      const base = editableLayout([]);
      const groupId = base[0].id;
      const used = new Set(base.flatMap((g) => g.buttons.map((b) => b.commandId)));
      const candidate = COMMANDS.map((c) => c.id).find((id) => !used.has(id));
      expect(candidate).toBeDefined();

      const next = addButton(base, candidate!, groupId);
      const target = next.find((g) => g.id === groupId);
      expect(target!.buttons.some((b) => b.commandId === candidate)).toBe(true);
    });
  });

  describe('nonEmptyGroups', () => {
    it('过滤掉没有按钮的分组', () => {
      const groups = [
        { id: 'a', name: 'A', buttons: [] },
        { id: 'b', name: 'B', buttons: [{ commandId: 'file.new' }] },
      ];
      const filtered = nonEmptyGroups(groups as never);
      expect(filtered.map((g) => g.id)).toEqual(['b']);
    });
  });
});
