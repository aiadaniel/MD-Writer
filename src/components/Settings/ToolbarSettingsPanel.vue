<script setup lang="ts">
import { computed, ref } from 'vue';
import CommandIcon from '../CommandIcon.vue';
import { useSettingsStore } from '../../stores/settings';
import {
  resolveGroups,
  addButton,
  removeButton,
  createGroup,
  renameGroup,
  removeGroup,
  exportLayout,
  importLayout,
  resetLayout,
  moveButton,
  moveButtonAcrossGroups,
  editableLayout,
  setGroupKind,
  setGroupIcon,
} from '../../composables/useToolbarGroups';
import { COMMANDS, COMMAND_LOOKUP, GROUP_LABELS, formatShortcutDisplay } from '../../commands/registry';
import type { ToolbarLayout } from '../../stores/settings';
import { save as saveDialog, open as openDialog } from '../../services/tauri/dialog';
import { readTextFile, writeTextFile } from '../../services/tauri/workspace';

const settingsStore = useSettingsStore();
const layout = computed(() => settingsStore.settings.toolbarLayout);
const customShortcuts = computed(() => settingsStore.settings.customShortcuts);

const resolvedGroups = computed(() => resolveGroups(layout.value, customShortcuts.value));

/** 编辑基线：持久化布局为空时，以内置默认布局为起点（否则增删都作用在空数组上）。 */
const baseLayout = computed<ToolbarLayout>(() => editableLayout(layout.value));
/** 命令库快捷添加的落点：第一个分组 */
const firstGroupId = computed(() => baseLayout.value[0]?.id ?? '');

// ── 命令库：尚未加入工具栏的命令 ──────────────────────────────
const usedCommandIds = computed(() => {
  const set = new Set<string>();
  for (const group of resolvedGroups.value) {
    for (const btn of group.buttons) set.add(btn.commandId);
  }
  return set;
});

interface LibraryCommand {
  commandId: string;
  title: string;
  icon: string | undefined;
  shortcutDisplay: string | null;
  groupLabel: string;
}

const libraryCommands = computed<LibraryCommand[]>(() => {
  const result: LibraryCommand[] = [];
  for (const cmd of COMMANDS) {
    if (usedCommandIds.value.has(cmd.id)) continue;
    if (cmd.icon === undefined && cmd.palette === false) continue;
    const shortcut = customShortcuts.value[cmd.id] ?? cmd.defaultShortcut ?? null;
    result.push({
      commandId: cmd.id,
      title: cmd.title,
      icon: cmd.icon,
      shortcutDisplay: shortcut ? formatShortcutDisplay(shortcut) : null,
      groupLabel: GROUP_LABELS[cmd.group] ?? cmd.group,
    });
  }
  return result;
});

// ── 命令库按分组折叠 ──────────────────────────────────────────
const libraryGrouped = computed(() => {
  const map = new Map<string, LibraryCommand[]>();
  for (const cmd of libraryCommands.value) {
    const list = map.get(cmd.groupLabel) ?? [];
    list.push(cmd);
    map.set(cmd.groupLabel, list);
  }
  return Array.from(map.entries()).map(([label, items]) => ({ label, items }));
});

const collapsedGroups = ref<Set<string>>(new Set());

function toggleGroup(label: string) {
  if (collapsedGroups.value.has(label)) collapsedGroups.value.delete(label);
  else collapsedGroups.value.add(label);
}

function isCollapsed(label: string) {
  return collapsedGroups.value.has(label);
}

// ── 操作 ─────────────────────────────────────────────────────
function updateLayout(newLayout: ToolbarLayout) {
  // 写盘前剔除已删除的命令引用，避免配置里留下孤儿项。
  // kind / icon 必须原样带出，否则「菜单型分组」在任何一次编辑后都会退化成平铺。
  const cleaned = newLayout.map((group) => {
    const next: ToolbarLayout[number] = {
      id: group.id,
      name: group.name,
      buttons: group.buttons.filter((btn) => COMMAND_LOOKUP.has(btn.commandId)),
    };
    if (group.kind === 'menu') next.kind = 'menu';
    if (group.icon !== undefined) next.icon = group.icon;
    return next;
  });
  settingsStore.updateSetting('toolbarLayout', cleaned);
}

/** 切换分组渲染形态：平铺按钮行 ↔ 下拉菜单。 */
function handleGroupKindChange(groupId: string, kind: 'inline' | 'menu') {
  updateLayout(setGroupKind(baseLayout.value, groupId, kind));
}

/** 修改菜单型分组按钮的图标（单字符 / 双字符，如 Aa、▦）。 */
function handleGroupIconChange(groupId: string, icon: string) {
  const trimmed = icon.trim();
  if (!trimmed) return;
  updateLayout(setGroupIcon(baseLayout.value, groupId, trimmed.slice(0, 2)));
}

function addCommandToGroup(commandId: string, groupId: string) {
  updateLayout(addButton(baseLayout.value, commandId, groupId));
}

function removeCommandFromGroup(commandId: string) {
  updateLayout(removeButton(baseLayout.value, commandId));
}

function handleCreateGroup() {
  updateLayout(createGroup(baseLayout.value, '新分组'));
}

function handleRenameGroup(groupId: string, currentName: string) {
  const name = currentName.trim();
  if (!name) return;
  updateLayout(renameGroup(baseLayout.value, groupId, name));
}

function handleDeleteGroup(groupId: string) {
  updateLayout(removeGroup(baseLayout.value, groupId));
}

async function handleExport() {
  const filePath = await saveDialog({
    defaultPath: 'md-writer-toolbar-layout.json',
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (!filePath) return;
  await writeTextFile(filePath, exportLayout(layout.value));
}

async function handleImport() {
  const filePath = await openDialog({
    multiple: false,
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (!filePath || Array.isArray(filePath)) return;
  let text: string;
  try {
    text = await readTextFile(filePath as string);
  } catch {
    return;
  }
  const imported = importLayout(text.trim());
  if (!imported) return;
  updateLayout(imported);
}

function handleReset() {
  updateLayout(resetLayout());
}

// ── 拖拽排序（自定义面板内） ──────────────────────────────────
const dragSource = ref<{ groupId: string; buttonIndex: number } | null>(null);
const dragOverTarget = ref<{ groupId: string; buttonIndex: number } | null>(null);

function onDragStart(groupId: string, buttonIndex: number, event: DragEvent) {
  dragSource.value = { groupId, buttonIndex };
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', `${groupId}:${buttonIndex}`);
  }
}

function onDragOver(groupId: string, buttonIndex: number, event: DragEvent) {
  if (!dragSource.value) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  dragOverTarget.value = { groupId, buttonIndex };
}

function onDrop(groupId: string, buttonIndex: number) {
  const source = dragSource.value;
  dragSource.value = null;
  dragOverTarget.value = null;
  if (!source) return;

  if (source.groupId === groupId) {
    const newLayout = moveButton(baseLayout.value, groupId, source.buttonIndex, buttonIndex);
    if (newLayout !== baseLayout.value) updateLayout(newLayout);
  } else {
    const newLayout = moveButtonAcrossGroups(
      baseLayout.value,
      source.groupId,
      source.buttonIndex,
      groupId,
      buttonIndex,
    );
    if (newLayout !== baseLayout.value) updateLayout(newLayout);
  }
}

function onDragEnd() {
  dragSource.value = null;
  dragOverTarget.value = null;
}

// ── 添加命令下拉 ──────────────────────────────────────────────
const addMenuOpen = ref<string | null>(null);

function toggleAddMenu(groupId: string) {
  addMenuOpen.value = addMenuOpen.value === groupId ? null : groupId;
}

function closeAddMenu() {
  addMenuOpen.value = null;
}
</script>

<template>
  <div class="toolbar-settings">
    <label class="ts-visibility-toggle">
      <input v-model="settingsStore.settings.toolbarVisible" type="checkbox" />
      <span>显示顶部工具栏</span>
    </label>

    <div class="ts-icon-size-row">
      <span class="ts-row-label">图标大小</span>
      <label class="ts-radio">
        <input v-model="settingsStore.settings.toolbarIconSize" type="radio" value="small" />
        <span>小图标</span>
      </label>
      <label class="ts-radio">
        <input v-model="settingsStore.settings.toolbarIconSize" type="radio" value="large" />
        <span>大图标（1.5 倍）</span>
      </label>
      <span class="ts-row-hint">工具栏只显示图标，悬停可查看功能与快捷键</span>
    </div>

    <div class="toolbar-settings-header">
      <h3>工具栏布局</h3>
      <div class="toolbar-settings-actions">
        <button class="ts-btn ts-btn-ghost" @click="handleImport">导入布局</button>
        <button class="ts-btn ts-btn-ghost" @click="handleExport">导出布局</button>
        <button class="ts-btn ts-btn-ghost" @click="handleReset">恢复默认</button>
      </div>
    </div>

    <p class="toolbar-settings-hint">
      拖拽按钮可在组内或跨组重新排序。点 × 移除按钮，点分组里的「+ 添加」从命令库添加。
    </p>

    <!-- 当前布局 -->
    <div class="ts-groups">
      <div
        v-for="group in resolvedGroups"
        :key="group.id"
        class="ts-group-card"
      >
        <div class="ts-group-header">
          <input
            :value="group.name"
            class="ts-group-name-input"
            @change="(e) => handleRenameGroup(group.id, (e.target as HTMLInputElement).value)"
            @dblclick="(e) => (e.target as HTMLInputElement).select()"
          />
          <select
            class="ts-group-kind-select"
            :value="group.kind"
            :title="group.kind === 'menu' ? '该分组折叠为一个下拉菜单' : '该分组平铺为一行按钮'"
            @change="(e) => handleGroupKindChange(group.id, (e.target as HTMLSelectElement).value as 'inline' | 'menu')"
          >
            <option value="inline">平铺</option>
            <option value="menu">菜单</option>
          </select>
          <input
            v-if="group.kind === 'menu'"
            class="ts-group-icon-input"
            :value="group.icon ?? '▾'"
            maxlength="2"
            title="菜单按钮图标（1-2 个字符）"
            @change="(e) => handleGroupIconChange(group.id, (e.target as HTMLInputElement).value)"
          />
          <div class="ts-group-actions">
            <button class="ts-icon-btn" title="删除分组" @click="handleDeleteGroup(group.id)">✕</button>
          </div>
        </div>

        <div class="ts-group-buttons">
          <div
            v-for="(btn, index) in group.buttons"
            :key="btn.commandId"
            class="ts-button-wrapper"
          >
            <div
              class="ts-button-chip"
              :class="{ 'is-drag-over': dragOverTarget?.groupId === group.id && dragOverTarget?.buttonIndex === index }"
              draggable="true"
              :title="btn.title + (btn.shortcutDisplay ? ` (${btn.shortcutDisplay})` : '')"
              @dragstart="onDragStart(group.id, index, $event)"
              @dragover="onDragOver(group.id, index, $event)"
              @drop="onDrop(group.id, index)"
              @dragend="onDragEnd"
            >
              <CommandIcon v-if="btn.icon" class="ts-chip-icon" :icon="btn.icon" />
              <span class="ts-chip-label">{{ btn.title }}</span>
            </div>
            <button class="ts-chip-remove" title="移除" type="button" @click="removeCommandFromGroup(btn.commandId)">×</button>
          </div>

          <div class="ts-add-wrapper">
            <button class="ts-add-btn" @click="toggleAddMenu(group.id)">
              + 添加
            </button>

            <!-- 添加命令下拉（绝对定位，锚定在「+ 添加」按钮下方） -->
            <div v-if="addMenuOpen === group.id" class="ts-add-menu" @click.stop>
              <div v-if="libraryCommands.length === 0" class="ts-add-menu-empty">
                所有可用命令已在工具栏中
              </div>
              <div v-for="section in libraryGrouped" :key="section.label" class="ts-add-menu-section">
                <div class="ts-add-menu-label" @click="toggleGroup(section.label)">
                  {{ isCollapsed(section.label) ? '▸' : '▾' }} {{ section.label }}
                </div>
                <div v-show="!isCollapsed(section.label)" class="ts-add-menu-items">
                  <button
                    v-for="cmd in section.items"
                    :key="cmd.commandId"
                    class="ts-add-menu-item"
                    @click="addCommandToGroup(cmd.commandId, group.id); closeAddMenu()"
                  >
                    <CommandIcon v-if="cmd.icon" class="ts-chip-icon" :icon="cmd.icon" />
                    <span>{{ cmd.title }}</span>
                    <span v-if="cmd.shortcutDisplay" class="ts-chip-shortcut">{{ cmd.shortcutDisplay }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <button class="ts-new-group-btn" @click="handleCreateGroup">+ 新建分组</button>
    </div>

    <!-- 命令库：点击任意条目直接加入第一个分组 -->
    <div class="ts-library">
      <h4>命令库（{{ libraryCommands.length }} 个未加入，点击加入第一个分组）</h4>
      <div v-if="libraryCommands.length === 0" class="ts-library-empty">
        所有可用命令都已在工具栏中。
      </div>
      <div v-for="section in libraryGrouped" :key="section.label" class="ts-library-section">
        <div class="ts-library-label" @click="toggleGroup(section.label)">
          {{ isCollapsed(section.label) ? '▸' : '▾' }} {{ section.label }}
        </div>
        <div v-show="!isCollapsed(section.label)" class="ts-library-items">
          <button
            v-for="cmd in section.items"
            :key="cmd.commandId"
            class="ts-library-item"
            type="button"
            title="添加到工具栏"
            @click="addCommandToGroup(cmd.commandId, firstGroupId)"
          >
            <CommandIcon v-if="cmd.icon" class="ts-chip-icon" :icon="cmd.icon" />
            <span class="ts-library-title">{{ cmd.title }}</span>
            <span v-if="cmd.shortcutDisplay" class="ts-chip-shortcut">{{ cmd.shortcutDisplay }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.toolbar-settings {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ts-visibility-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-color);
  cursor: pointer;
  user-select: none;
}

.ts-visibility-toggle input {
  width: 16px;
  height: 16px;
  cursor: pointer;
}

.ts-icon-size-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 13px;
  color: var(--text-color);
}

.ts-row-label {
  font-weight: 600;
}

.ts-radio {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  user-select: none;
}

.ts-radio input {
  width: 14px;
  height: 14px;
  cursor: pointer;
}

.ts-row-hint {
  font-size: 12px;
  color: var(--muted-color);
}

.toolbar-settings-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.toolbar-settings-header h3 {
  font-size: 16px;
  font-weight: 700;
  margin: 0;
}

.toolbar-settings-actions {
  display: flex;
  gap: 8px;
}

.ts-btn {
  padding: 6px 14px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid var(--border-color);
  transition: background-color 0.12s ease;
}

.ts-btn-ghost {
  background: transparent;
  color: var(--text-color);
}

.ts-btn-ghost:hover {
  background: var(--hover-bg);
}

.toolbar-settings-hint {
  font-size: 12px;
  color: var(--muted-color);
  margin: 0;
}

/* ── 分组卡片 ─────────────────────────────────────────────── */
.ts-groups {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ts-group-card {
  position: relative;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 10px 12px;
  background: var(--bg-color);
}

.ts-group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.ts-group-name-input {
  border: none;
  background: transparent;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-color);
  outline: none;
  padding: 2px 4px;
  border-radius: 4px;
  flex: 1;
}

.ts-group-name-input:focus {
  background: var(--hover-bg);
}

.ts-group-kind-select {
  height: 24px;
  padding: 0 6px;
  margin-left: 8px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-secondary);
  color: var(--text-color);
  font-size: 12px;
  cursor: pointer;
}

.ts-group-icon-input {
  width: 40px;
  height: 24px;
  margin-left: 6px;
  padding: 0 4px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-secondary);
  color: var(--text-color);
  font-size: 13px;
  text-align: center;
  outline: none;
}

.ts-group-icon-input:focus {
  border-color: var(--primary-color);
}

.ts-icon-btn {
  border: none;
  background: transparent;
  color: var(--muted-color);
  cursor: pointer;
  font-size: 14px;
  padding: 2px 6px;
  border-radius: 4px;
}

.ts-icon-btn:hover {
  color: #ef4444;
  background: rgba(239, 68, 68, 0.1);
}

.ts-group-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}

.ts-button-wrapper {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.ts-button-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-secondary);
  font-size: 12px;
  color: var(--text-color);
  cursor: grab;
  user-select: none;
  transition: border-color 0.12s ease;
}

.ts-button-chip:hover {
  border-color: var(--primary-color);
}

.ts-button-chip.is-drag-over {
  border-color: var(--primary-color);
  box-shadow: inset 0 -2px 0 var(--primary-color);
}

.ts-chip-icon {
  font-size: 13px;
  line-height: 1;
}

.ts-chip-label {
  white-space: nowrap;
}

.ts-chip-remove {
  border: none;
  background: transparent;
  color: var(--muted-color);
  cursor: pointer;
  font-size: 14px;
  line-height: 1;
  padding: 0 2px;
  border-radius: 3px;
}

.ts-chip-remove:hover {
  color: #ef4444;
}

.ts-add-wrapper {
  position: relative;
}

.ts-add-btn {
  height: 24px;
  padding: 0 10px;
  border: 1px dashed var(--border-color);
  border-radius: 6px;
  background: transparent;
  color: var(--muted-color);
  font-size: 12px;
  cursor: pointer;
}

.ts-add-btn:hover {
  border-color: var(--primary-color);
  color: var(--primary-color);
}

/* ── 添加命令下拉 ──────────────────────────────────────────── */
.ts-add-menu {
  position: absolute;
  left: 0;
  top: 28px;
  z-index: 100;
  min-width: 240px;
  max-width: 360px;
  max-height: 320px;
  overflow-y: auto;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-color);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
  padding: 4px 0;
}

.ts-add-menu-empty {
  padding: 12px;
  color: var(--muted-color);
  font-size: 12px;
  text-align: center;
}

.ts-add-menu-section {
  margin-bottom: 2px;
}

.ts-add-menu-label {
  padding: 4px 12px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-color);
  cursor: pointer;
  user-select: none;
}

.ts-add-menu-items {
  padding: 0 4px 4px;
}

.ts-add-menu-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-color);
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}

.ts-add-menu-item:hover {
  background: var(--hover-bg);
}

/* ── 新建分组 ──────────────────────────────────────────────── */
.ts-new-group-btn {
  align-self: flex-start;
  padding: 8px 16px;
  border: 1px dashed var(--border-color);
  border-radius: 8px;
  background: transparent;
  color: var(--muted-color);
  font-size: 13px;
  cursor: pointer;
}

.ts-new-group-btn:hover {
  border-color: var(--primary-color);
  color: var(--primary-color);
}

/* ── 命令库 ────────────────────────────────────────────────── */
.ts-library {
  border-top: 1px solid var(--border-color);
  padding-top: 16px;
}

.ts-library h4 {
  font-size: 14px;
  font-weight: 600;
  margin: 0 0 10px;
}

.ts-library-empty {
  color: var(--muted-color);
  font-size: 13px;
}

.ts-library-section {
  margin-bottom: 8px;
}

.ts-library-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-color);
  cursor: pointer;
  user-select: none;
  padding: 4px 0;
}

.ts-library-items {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px 0 8px;
}

.ts-library-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-secondary);
  font-size: 12px;
  color: var(--text-color);
  cursor: pointer;
}

.ts-library-item:hover {
  border-color: var(--primary-color);
  background: var(--hover-bg);
}

.ts-library-title {
  white-space: nowrap;
}

.ts-chip-shortcut {
  font-size: 10px;
  color: var(--muted-color);
  font-family: var(--font-mono, monospace);
}
</style>
