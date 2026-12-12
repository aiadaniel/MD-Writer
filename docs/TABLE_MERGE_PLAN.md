# 表格单元格合并（Cell Merge）设计与实现

> 参照「列宽拖拽」（`md-writer-cols`）的实现方式：用 HTML 注释占位记录非标准
> Markdown 信息，保证往返保真，且**不影响其它 Markdown 编辑器的表格显示**。

## 1. 目标与约束

- 支持在编辑器里把矩形选区内的单元格合并（colspan / rowspan），并可拆分。
- 标准 Markdown 无合并语法，因此合并信息**不写入表格正文**，而是以注释占位
  记录在表格前一行。其它编辑器看到注释即忽略，表格本身是标准 GFM 表格：
  合并区域渲染为「起始格有内容、覆盖格为空」的普通表格，不破坏显示。

## 2. 数据模型（ProseMirror 侧）

保持**矩形网格**：所有行单元格数一致。单元格新增属性（`extensions/table.ts`）：

| 属性 | 默认 | 含义 |
| --- | --- | --- |
| `colspan` | 1 | 起始格跨列数 |
| `rowspan` | 1 | 起始格跨行数 |
| `covered` | false | 被合并区域覆盖的格子，DOM 侧隐藏 |

- 起始格：`colspan>1` 或 `rowspan>1`，内容 = 各格文本拼接。
- 覆盖格：`covered=true`，内容清空，渲染时 `display:none`。
- 这样 TipTap 的表格命令（增删行列）与序列化器都假设矩形，不会崩。

## 3. Markdown 存储格式

```
<!-- md-writer-merge: 0,0,2,1;1,0,1,2 -->
| A+B | C |
| --- | --- |
| D   | E |
| F   | G |
```

- 每个区域 `row,col,colspan,rowspan`（0-based），分号分隔。
- 与列宽注释 `<!-- md-writer-cols: ... -->` 共存，顺序：cols 在前、merge 在后。
- 覆盖格在正文里输出空单元格，保证列数与注释一致。

## 4. 数据层（解析 / 序列化）

插件 `markdown/plugins/table-merge.ts`，与 `table-width.ts` 同构：

- **预处理** `tableMergePreprocessor`：正则摘掉 `md-writer-merge` 注释，解析区域列表存入
  `state.pluginData.tableMerge`。
- **解析** `parser.ts`：`table_open` → `beginTableMerge`（cursor+1, row=-1）；
  `tr_open` → `nextTableRow`（row+1, col=0）；`th_open`/`td_open` → `nextCellMerge`
  按 (row,col) 判定起始格 / 覆盖格，回填 `colspan/rowspan/covered`。
- **序列化** `serializer.ts` `table()`：遍历收集所有 `colspan>1||rowspan>1` 的起始格，
  生成 `tableMergeComment`；覆盖格强制空文本。

## 5. 渲染与交互（ProseMirror 插件）

`extensions/table-merge-view.ts`：

- **渲染**：`buildMergeDecorations` 用 `Decoration.node` 给 `covered` 单元格加
  `display:none`；起始格的 `colspan/rowspan` 由 TipTap `renderHTML` 自然输出。
- **交互**：`filterTransaction` 拦截把光标/选区落进覆盖格的事务。

## 6. 编辑命令

`editor-commands.ts`：

- `table.mergeCells`：`selectedCellRect` 计算选区矩形 → 起始格设 colspan/rowspan +
  拼接文本，覆盖格 `covered=true` 并清空。
- `table.splitCell`：光标所在起始格 colspan/rowspan 归 1，覆盖格 `covered=false`。
- `canRunTableCommand` 接入两命令可用性。
- 悬浮菜单 `BubbleMenu.vue` 表格工具条新增「合并 / 拆分」按钮。

## 7. 导出链路

- `model.ts` `ExportTableCell` 增 `colspan/rowspan/covered`。
- `build-export-tree.ts` 收集属性。
- `html.ts` / `wechat.ts`：覆盖格跳过 DOM，起始格输出 `colspan/rowspan`。
- `docx.ts`：`gridSpan`（colspan）、`vMerge restart/continue`（rowspan）。

## 8. 测试

- `__tests__/table-merge.spec.ts`：解析 / 往返 / 普通表格不输出注释 / 与列宽共存 /
  二次往返稳定。
- `export-renderer.spec.ts`：HTML / 微信导出输出 `colspan` 并跳过覆盖格。

## 9. 已知限制

- 拆分后覆盖格内容不还原（合并时已清空），拆分后各格为空。
- 合并表格上执行 TipTap 增删列命令可能破坏合并区域（未做联动保护）。
- 覆盖格仅靠 `filterTransaction` 拦截键盘导航，极端情况仍可能进入。
