//! 工作区 wikilink 扫描，供反链面板与关系图使用。
//!
//! - 无持久索引：每次实时遍历磁盘，复用全文搜索的 `ignore::WalkBuilder` 口径。
//! - 未保存内容优先：前端把脏标签内容作为 `buffer_overrides` 传入。
//! - 纯函数解析：[[target|alias]] 语法与前端 markdown 插件保持一致。
//! - 跳过代码块内链接：维护 fenced code block（` ``` ` / `~~~`）状态。

use crate::commands::document::decode_bytes;
use crate::error::AppError;
use crate::models::{LinkOccurrence, LinkScanOptions, LinkScanResponse, SearchBufferOverride};
use ignore::WalkBuilder;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

const DEFAULT_MAX_FILES: u32 = 20000;
const DEFAULT_MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_LINKS_PER_FILE: usize = 500;
const MAX_LINE_CHARS: usize = 512;

#[tauri::command]
pub async fn scan_workspace_links(
    options: LinkScanOptions,
) -> Result<LinkScanResponse, AppError> {
    let request_id = options.request_id.clone();
    tauri::async_runtime::spawn_blocking(move || run_scan(&options))
        .await
        .map_err(|error| AppError::Native(format!("链接扫描任务执行失败: {error}")))?
}

fn run_scan(options: &LinkScanOptions) -> Result<LinkScanResponse, AppError> {
    let started = Instant::now();
    let root = PathBuf::from(&options.root_path);
    if !root.is_dir() {
        return Err(AppError::validation("工作区文件夹不存在或不是目录"));
    }

    let max_files = options.max_files.unwrap_or(DEFAULT_MAX_FILES).max(1);
    let max_file_bytes = options
        .max_file_bytes
        .unwrap_or(DEFAULT_MAX_FILE_BYTES)
        .max(1024);
    let overrides: HashMap<PathBuf, &str> = options
        .buffer_overrides
        .iter()
        .filter_map(|item| {
            let path = PathBuf::from(&item.path);
            if canonicalish(&path) == canonicalish(&root) {
                return None;
            }
            Some((path, item.content.as_str()))
        })
        .collect();

    let mut occurrences = Vec::new();
    let mut scanned_files: u32 = 0;
    let mut skipped_large: u32 = 0;
    let mut truncated = false;

    let mut walker = WalkBuilder::new(&root);
    walker.require_git(false).hidden(true).follow_links(false);
    let mut walk = walker.build();

    while let Some(entry) = walk.next() {
        if scanned_files >= max_files {
            truncated = true;
            break;
        }
        let Ok(entry) = entry else { continue };
        if !entry.file_type().map(|kind| kind.is_file()).unwrap_or(false) {
            continue;
        }
        let path = entry.path();
        if !is_markdown(path) {
            continue;
        }

        scanned_files += 1;
        let from_buffer = overrides.contains_key(path);
        let content: &str = if from_buffer {
            overrides[path]
        } else {
            let Ok(metadata) = entry.metadata() else { continue };
            if metadata.len() == 0 {
                continue;
            }
            if metadata.len() > max_file_bytes {
                skipped_large += 1;
                continue;
            }
            let Ok(bytes) = fs::read(path) else { continue };
            if bytes.contains(&0) {
                continue;
            }
            let (text, _) = decode_bytes(&bytes);
            // 临时借用：扫描在本次循环内完成，内容在下面立即解析。
            occurrences.extend(scan_content(&text, &normalize_path(path), from_buffer));
            continue;
        };

        occurrences.extend(scan_content(content, &normalize_path(path), from_buffer));
    }

    Ok(LinkScanResponse {
        request_id: options.request_id.clone(),
        occurrences,
        scanned_files,
        truncated,
        skipped_large,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

fn canonicalish(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/").trim_end_matches('/').to_lowercase()
}

fn is_markdown(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|value| value.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("md" | "markdown")
    )
}

fn normalize_path(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// 解析文本中的 wikilink，跳过代码块与数学公式。
fn scan_content(content: &str, source_path: &str, from_buffer: bool) -> Vec<LinkOccurrence> {
    let mut result = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    let mut in_math_block = false;
    let mut math_block_delimiter_len = 0usize;

    for (line_index, line) in content.lines().enumerate() {
        let trimmed = line.trim_start();

        // 块级公式 $$ ... $$：单独一行开合，内部文本不一定是合法 LaTeX，
        // 编辑器会原样渲染，因此这里整块跳过，避免把 [[...]] 当成 wikilink。
        let dollar_len = trimmed.chars().take_while(|ch| *ch == '$').count();
        if dollar_len >= 2 && trimmed.chars().all(|ch| ch == '$') {
            if in_math_block {
                if dollar_len >= math_block_delimiter_len {
                    in_math_block = false;
                    math_block_delimiter_len = 0;
                }
            } else {
                in_math_block = true;
                math_block_delimiter_len = dollar_len;
            }
            continue;
        }
        if in_math_block {
            continue;
        }

        // 围栏代码块：开合符为连续三个以上的同一种 ` 或 ~。
        // 开行可带 info string；闭行只能是围栏符 + 空白。
        let fence_marker = trimmed.chars().next();
        let fence_len = match fence_marker {
            Some(ch @ ('`' | '~')) => trimmed.chars().take_while(|item| *item == ch).count(),
            _ => 0,
        };
        if fence_len >= 3 {
            let rest: String = trimmed.chars().skip(fence_len).collect();
            match fence {
                Some((open_ch, open_len)) => {
                    if open_ch == fence_marker.unwrap()
                        && fence_len >= open_len
                        && rest.trim().is_empty()
                    {
                        fence = None;
                    }
                }
                None => fence = Some((fence_marker.unwrap(), fence_len)),
            }
            continue;
        }
        if fence.is_some() {
            continue;
        }

        // 行内代码与行内公式都先覆盖成空格：真正外部链接的列号保持不变。
        let scannable = mask_inline_math(&mask_inline_code(line));
        for found in find_links(&scannable) {
            if result.len() >= MAX_LINKS_PER_FILE {
                return result;
            }
            result.push(LinkOccurrence {
                source_path: source_path.to_string(),
                line: (line_index + 1) as u32,
                column: (found.column + 1) as u32,
                raw_target: found.target,
                alias: found.alias,
                line_text: truncate_chars(line, MAX_LINE_CHARS),
                from_buffer,
            });
        }
    }
    result
}

/// 把行内代码 `` `...` `` / `` ``...`` `` 覆盖成等长空格，保留列号。
/// 支持多反引号定界符：闭合符长度必须与开启符一致，未闭合时覆盖到行尾。
fn mask_inline_code(line: &str) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut masked = chars.clone();
    let mut index = 0usize;

    while index < chars.len() {
        if chars[index] == '\\' && index + 1 < chars.len() && chars[index + 1] == '`' {
            // 转义反引号不是定界符，整体保留。
            index += 2;
            continue;
        }
        if chars[index] != '`' {
            index += 1;
            continue;
        }

        let open_len = chars[index..].iter().take_while(|ch| **ch == '`').count();
        let open_start = index;
        let mut close_start = None;
        let mut cursor = index + open_len;
        while cursor < chars.len() {
            if chars[cursor] == '\\' && cursor + 1 < chars.len() && chars[cursor + 1] == '`' {
                cursor += 2;
                continue;
            }
            if chars[cursor] == '`' {
                let run_len = chars[cursor..].iter().take_while(|ch| **ch == '`').count();
                if run_len == open_len {
                    close_start = Some(cursor);
                    break;
                }
                cursor += run_len;
                continue;
            }
            cursor += 1;
        }

        let end = close_start.map(|start| start + open_len).unwrap_or(chars.len());
        for slot in &mut masked[open_start..end] {
            *slot = ' ';
        }
        index = end;
    }

    masked.into_iter().collect()
}

/// 把行内公式 `$...$` 覆盖成等长空格，保留字符位置以便列号仍然准确。
/// 转义的 `\$` 不当作公式边界；未闭合的 `$` 从起点覆盖到行尾。
fn mask_inline_math(line: &str) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut masked = chars.clone();
    let mut in_math = false;
    let mut start = 0usize;

    for (index, ch) in chars.iter().enumerate() {
        if *ch != '$' || (index > 0 && chars[index - 1] == '\\') {
            continue;
        }
        if in_math {
            for slot in &mut masked[start..=index] {
                *slot = ' ';
            }
            in_math = false;
        } else {
            in_math = true;
            start = index;
        }
    }
    if in_math {
        for slot in &mut masked[start..] {
            *slot = ' ';
        }
    }
    masked.into_iter().collect()
}

struct FoundLink {
    column: usize,
    target: String,
    alias: String,
}

/// 逐字符扫描 `[[target|alias]]`：与前端正则不同之处在于这里按字符计列，
/// 中文列号才能与编辑器跳转一致。
fn find_links(line: &str) -> Vec<FoundLink> {
    let chars: Vec<char> = line.chars().collect();
    let mut result = Vec::new();
    let mut i = 0;

    while i + 1 < chars.len() {
        if chars[i] == '[' && chars[i + 1] == '[' {
            // 行内代码已由 mask_inline_code 覆盖，这里不再单独判断反引号。
            // 结束标记占两个字符，搜索范围必须给 `j + 1` 留出位置。
            if let Some(end) = (i + 2..chars.len().saturating_sub(1))
                .find(|&j| chars[j] == ']' && chars[j + 1] == ']')
            {
                let inner: String = chars[i + 2..end].iter().collect();
                if !inner.trim().is_empty() && !inner.contains('[') && !inner.contains(']') {
                    let (target, alias) = match inner.split_once('|') {
                        Some((target, alias)) => (target.trim(), alias.trim()),
                        None => (inner.trim(), ""),
                    };
                    if !target.is_empty() {
                        result.push(FoundLink {
                            column: i,
                            target: target.to_string(),
                            alias: alias.to_string(),
                        });
                    }
                    i = end + 2;
                    continue;
                }
            }
        }
        i += 1;
    }
    result
}

fn truncate_chars(value: &str, max: usize) -> String {
    let chars: Vec<char> = value.chars().collect();
    if chars.len() <= max {
        return value.to_string();
    }
    let mut result: String = chars[..max].iter().collect();
    result.push('…');
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_target_alias_and_column_with_unicode() {
        let found = find_links("中文前缀 [[概念/向量数据库|向量库]] 结尾");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].target, "概念/向量数据库");
        assert_eq!(found[0].alias, "向量库");
        assert_eq!(found[0].column, 5); // 中文按字符计列
    }

    #[test]
    fn skips_fenced_and_inline_code() {
        let content = "[[A]]\n```md\n[[B]]\n```\n`[[C]]`\n[[D]]\n";
        let found = scan_content(content, "/workspace/a.md", false);
        let targets: Vec<&str> = found.iter().map(|item| item.raw_target.as_str()).collect();
        assert_eq!(targets, vec!["A", "D"]);
    }

    #[test]
    fn skips_inline_code_in_the_middle_and_with_multiple_backticks() {
        // 行内代码里的 [[...]] 不算引用；代码前后的真实链接仍要保留。
        let content = "前 [[A]] 中 `代码 [[B]]` 后 [[C]]，双反引号 ``x [[D]] y`` 末 [[E]]\n";
        let found = scan_content(content, "/workspace/a.md", false);
        let targets: Vec<&str> = found.iter().map(|item| item.raw_target.as_str()).collect();
        assert_eq!(targets, vec!["A", "C", "E"]);
    }

    #[test]
    fn code_after_inline_code_is_not_masked() {
        let content = "`代码` 后面 [[真实链接]]\n";
        let found = scan_content(content, "/workspace/a.md", false);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].raw_target, "真实链接");
    }

    #[test]
    fn escaped_backtick_does_not_open_inline_code() {
        let content = "转义 \\` 不是代码 [[笔记]]\n";
        let found = scan_content(content, "/workspace/a.md", false);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].raw_target, "笔记");
    }

    #[test]
    fn unclosed_inline_code_masks_to_end_of_line() {
        let content = "`未闭合的代码 [[甲]] 之后 [[乙]]\n[[下一行]]";
        let found = scan_content(content, "/workspace/a.md", false);
        let targets: Vec<&str> = found.iter().map(|item| item.raw_target.as_str()).collect();
        assert_eq!(targets, vec!["下一行"]);
    }

    #[test]
    fn skips_fence_with_info_string_and_indented_fence() {
        let content = "    ```js\n    const a = [[代码内]];\n    ```\n[[真实]]\n";
        let found = scan_content(content, "/workspace/a.md", false);
        let targets: Vec<&str> = found.iter().map(|item| item.raw_target.as_str()).collect();
        assert_eq!(targets, vec!["真实"]);
    }

    #[test]
    fn skips_triple_backtick_inline_code() {
        let content = "文字 ```[[代码内]]``` 之后 [[真实]]\n";
        let found = scan_content(content, "/workspace/a.md", false);
        let targets: Vec<&str> = found.iter().map(|item| item.raw_target.as_str()).collect();
        assert_eq!(targets, vec!["真实"]);
    }

    #[test]
    fn skips_mermaid_fence() {
        let content = "```mermaid\ngraph TD\nA[[节点]] --> B\n```\n[[真实笔记]]\n";
        let found = scan_content(content, "/workspace/a.md", false);
        let targets: Vec<&str> = found.iter().map(|item| item.raw_target.as_str()).collect();
        assert_eq!(targets, vec!["真实笔记"]);
    }

    #[test]
    fn skips_math_block_and_inline_math() {
        let content = "$$\n[[X]] + y\n$$\n行内 $[[Y]]$ 之后 [[Z]]\n";
        let found = scan_content(content, "/workspace/a.md", false);
        let targets: Vec<&str> = found.iter().map(|item| item.raw_target.as_str()).collect();
        assert_eq!(targets, vec!["Z"]);
    }

    #[test]
    fn escaped_dollar_does_not_mask_links() {
        let content = "价格 \\$5 [[笔记]]\n";
        let found = scan_content(content, "/workspace/a.md", false);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].raw_target, "笔记");
    }

    #[test]
    fn handles_tilde_fence_and_multiple_links_on_line() {
        let content = "~~~\n[[ignored]]\n~~~\n[[one]] and [[two]]\n";
        let found = scan_content(content, "/workspace/a.md", false);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].line, 4);
        assert_eq!(found[1].line, 4);
    }

    #[test]
    fn recognizes_anchor_as_part_of_target() {
        let found = find_links("[[笔记#小节]]");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].target, "笔记#小节");
    }

    #[test]
    fn rejects_empty_and_nested_targets() {
        assert!(find_links("[[]]").is_empty());
        assert!(find_links("[[a[[b]]").is_empty());
        assert!(find_links("[[a]").is_empty());
    }

    #[test]
    fn truncates_long_lines() {
        let line = "x".repeat(600);
        let content = format!("[[A]] {line}");
        let found = scan_content(&content, "/workspace/a.md", false);
        assert_eq!(found[0].line_text.chars().count(), MAX_LINE_CHARS + 1);
    }

    #[test]
    fn normalize_path_uses_forward_slashes() {
        assert_eq!(normalize_path(Path::new("C:\\notes\\a.md")), "C:/notes/a.md");
    }
}
