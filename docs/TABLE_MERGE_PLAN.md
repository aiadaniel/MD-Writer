# 表格单元格合并（Cell Merge）设计与实现

> 参照「列宽拖拽」（`md-writer-cols`）的实现方式：用 HTML 注释占位记录非标准
> Markdown 信息，保证往返保真，且**不影响其它 Markdown 编辑器的表格显示**。

## 1. 目标与约束

- 支持在编辑器里把矩形选区内的单元格合并（colspan / rowspan），并可拆分。
- 标准 Markdown 无合并语法，因此合并信息**不写入表格正文**，而是以注释占位
  记录在表格前一行。其它编辑器看到注释即忽略，表格本身是标准 GFM 表格：
  合并区域渲染为「起始格有内容、覆盖格为空」的普通表格，不破坏显示。

## 2. 数据模型（ProseMirror 侧）

采用 TipTap 官方 `mergeCells` 语义：覆盖格**从文档中删除**（行变短），渲染由
`rowspan` 自然跨行。单元格属性（`extensions/table.ts`）：

| 属性 | 默认 | 含义 |
| --- | --- | --- |
| `colspan` | 1 | 起始格跨列数 |
| `rowspan` | 1 | 起始格跨行数 |

- 起始格：`colspan>1` 或 `rowspan>1`，内容 = 各格文本以 `\u0000` 拼接。
- 覆盖格：解析时不建节点（行变短），序列化时按 rowspan/colspan 展开为矩形网格。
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
  按 (row,col) 判定起始格 / 覆盖格，覆盖格不建节点（行变短），`tokenInterceptor`
  跳过覆盖格内的 inline 内容。
- **序列化** `serializer.ts` `table()`：遍历收集所有 `colspan>1||rowspan>1` 的起始格，
  生成 `tableMergeComment`；覆盖格强制空文本。

## 5. 渲染与交互

> **已废弃**：原计划用 `Decoration.node` 隐藏覆盖格 + `filterTransaction` 拦截光标。
> 因实际采用「删除覆盖格」方案（§2），文档中不存在 covered 节点，此插件不需要。
> 覆盖格的渲染由浏览器 `rowspan` 自然跨行完成。

## 6. 编辑命令

`editor-commands.ts`：

- `table.mergeCells`：`selectedCellRect` 计算选区矩形（TextSelection 校验矩形完整性）
  → 起始格设 colspan/rowspan + 拼接文本（`\u0000` 分隔），覆盖格从文档删除。
- `table.splitCell`：光标所在起始格 colspan/rowspan 归 1，覆盖格重新插回文档。
  文本按 `\u0000` 分隔还原；覆盖格类型按各行现有单元格判定（支持多行表头）。
- `autoSplitMerges`：增删列/行前自动拆分与目标列/行相交的合并区域。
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
- 增删列/行已实现自动拆分相交的合并区域（`autoSplitMerges`），但极复杂的嵌套
  合并场景仍需手动拆分后操作。
- 合并文本用 `\u0000`（NUL）作分隔符，若用户内容含 NUL 字符（极罕见）仍可能冲突。
