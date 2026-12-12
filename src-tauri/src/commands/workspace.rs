use crate::commands::history;
use crate::error::AppError;
use crate::models::{
    PathResult, WorkspaceEntryCreateKind, WorkspaceEntryDto, WorkspaceEntryHandle,
    WorkspaceEntryKind, WorkspaceTrashResult,
};
use crate::state::WorkspaceWatcherState;
use std::fs;
use std::path::Path;
use tauri::State;

const MARKDOWN_EXTENSIONS: [&str; 2] = ["md", "markdown"];
const TEXT_EXTENSIONS: [&str; 1] = ["txt"];
const IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
/// 可打开并做语法高亮的源代码 / 配置文件扩展名。
/// 这里只列举扩展名；对应高亮语言 id 映射在前端 `src/utils/code-language.ts`。
const CODE_EXTENSIONS: &[&str] = &[
    // 系统 / 主流语言
    "rs", "go", "py", "rb", "php", "php3", "php4", "php5", "java", "kt", "kts", "swift", "c", "h",
    "cpp", "cc", "cxx", "hpp", "hh", "cs", "m", "mm", "scala", "sc", "groovy", "gvy", "dart", "lua",
    "r", "pl", "pm", "ex", "exs", "erl", "hs", "ml", "mli", "fs", "fsi", "fsx", "clj", "cljs", "cljc",
    "jl", "nim", "cr", "zig",
    // Web / 前端
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "vue", "svelte", "html", "htm", "xhtml", "css", "scss",
    "sass", "less", "json", "jsonl", "json5", "jsonc", "yaml", "yml", "toml", "xml", "xsl", "svg",
    "graphql", "gql", "webmanifest", "vue",
    // 数据 / 查询 / 配置
    "sql", "mysql", "pgsql", "sqlite", "csv", "tsv", "ini", "conf", "cfg", "properties", "env",
    "dotenv", "tf", "tfvars", "hcl", "proto", "diff", "patch",
    // 脚本 / 运维
    "sh", "bash", "zsh", "fish", "ps1", "psm1", "bat", "cmd", "makefile", "mk", "cmake", "nginx",
    "apache", "dockerfile", "log", "logs",
    // 其它常见
    "tex", "rst", "adb", "v", "sv", "vhd", "asm", "nasm", "tcl", "lisp", "lsp", "rkt", "coffee",
    "inu", "stan", "mercury", "smalltalk", "gms", "ll", "qml", "vala", "ada", "sas", "stata",
];

pub fn is_code_extension(extension: &str) -> bool {
    let lower = extension.to_ascii_lowercase();
    CODE_EXTENSIONS.contains(&lower.as_str())
}

#[tauri::command]
pub fn list_workspace_entries(root_path: String) -> Result<Vec<WorkspaceEntryDto>, AppError> {
    let entries = fs::read_dir(&root_path)?;
    let mut workspace_entries = Vec::new();

    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        let metadata = entry.metadata()?;

        let Some(path_str) = path.to_str() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();

        let kind = if metadata.is_dir() {
            // `.md-writer-history`（文档历史）是应用内部目录，不展示；
            // `.images`（粘贴图片）保留在文件树里，方便查看有哪些图片。
            if name.starts_with('.') && name != ".images" {
                continue;
            }
            WorkspaceEntryKind::Directory
        } else if let Some(kind) = file_kind_from_path(&path) {
            kind
        } else {
            continue;
        };

        workspace_entries.push(WorkspaceEntryDto {
            name,
            path: path_str.to_string(),
            kind,
        });
    }

    workspace_entries.sort_by(|left, right| match (&left.kind, &right.kind) {
        (WorkspaceEntryKind::Directory, WorkspaceEntryKind::Directory)
        | (WorkspaceEntryKind::Markdown, WorkspaceEntryKind::Markdown)
        | (WorkspaceEntryKind::Text, WorkspaceEntryKind::Text)
        | (WorkspaceEntryKind::Image, WorkspaceEntryKind::Image)
        | (WorkspaceEntryKind::Code, WorkspaceEntryKind::Code) => {
            left.name.to_lowercase().cmp(&right.name.to_lowercase())
        }
        (WorkspaceEntryKind::Directory, _) => std::cmp::Ordering::Less,
        (_, WorkspaceEntryKind::Directory) => std::cmp::Ordering::Greater,
        _ => left.name.to_lowercase().cmp(&right.name.to_lowercase()),
    });

    Ok(workspace_entries)
}

#[tauri::command]
pub fn create_workspace_entry(
    parent_path: String,
    kind: WorkspaceEntryCreateKind,
    name: String,
) -> Result<WorkspaceEntryHandle, AppError> {
    validate_workspace_name(&name)?;
    let path = Path::new(&parent_path).join(&name);
    if path.exists() {
        return Err(AppError::validation("目标名称已存在"));
    }

    match kind {
        WorkspaceEntryCreateKind::File => {
            fs::write(&path, [])?;
        }
        WorkspaceEntryCreateKind::Folder => {
            fs::create_dir(&path)?;
        }
    }

    Ok(WorkspaceEntryHandle {
        path: path.to_string_lossy().to_string(),
        kind,
    })
}

#[tauri::command]
pub fn rename_workspace_entry(path: String, new_name: String) -> Result<PathResult, AppError> {
    validate_workspace_name(&new_name)?;
    let current_path = Path::new(&path);
    let parent = current_path
        .parent()
        .ok_or_else(|| AppError::validation("无法获取父目录"))?;
    let next_path = parent.join(new_name);
    if next_path.exists() {
        return Err(AppError::validation("目标名称已存在"));
    }

    // rename 之后旧路径就不存在了，是否文件的判断必须放在前面。
    let was_file = current_path.is_file();
    fs::rename(current_path, &next_path)?;

    // 目录重命名不需要处理历史：历史目录在目录内部，会跟着走。
    let history_warning = if was_file {
        history::relocate_document_history(current_path, &next_path)
            .err()
            .map(|error| format!("历史版本迁移失败：{error}"))
    } else {
        None
    };

    Ok(PathResult {
        path: next_path.to_string_lossy().to_string(),
        history_warning,
    })
}

/// 把条目移动到另一个目录（文件树的「拖动到目录上」）。
///
/// 与 `rename_workspace_entry` 的唯一区别是父目录可变：移动 = 换父目录 + 保持文件名。
/// 目标目录与源所在目录相同时直接返回原路径，不产生任何写操作（避免空移动触发 watcher）。
/// 正文里的相对路径引用（`![](./x.png)`、相对 wikilink）不会随之重写，属已知限制。
#[tauri::command]
pub fn move_workspace_entry(source_path: String, target_dir: String) -> Result<PathResult, AppError> {
    let source = Path::new(&source_path);
    let target = Path::new(&target_dir);

    if !source.exists() {
        return Err(AppError::validation("要移动的文件不存在"));
    }
    if !target.is_dir() {
        return Err(AppError::validation("目标位置不是文件夹"));
    }
    if source.parent() == Some(target) {
        return Ok(PathResult {
            path: source_path,
            history_warning: None,
        });
    }

    // 目录不能被移动到自己或自己的子树里，否则整棵子树会从原位置消失
    if source.is_dir() {
        let canonical_source = fs::canonicalize(source)?;
        let canonical_target = fs::canonicalize(target)?;
        if canonical_target.starts_with(&canonical_source) {
            return Err(AppError::validation("不能把文件夹移动到它自己或它的子文件夹里"));
        }
    }

    let name = source
        .file_name()
        .ok_or_else(|| AppError::validation("无法获取文件名"))?;
    let next_path = target.join(name);
    if next_path.exists() {
        return Err(AppError::validation("目标文件夹里已有同名文件或文件夹"));
    }

    let was_file = source.is_file();
    relocate(source, &next_path)?;

    // 文件跨目录移动时，历史快照跟着搬到新目录并改前缀；目录移动无需处理。
    let history_warning = if was_file {
        history::relocate_document_history(source, &next_path)
            .err()
            .map(|error| format!("历史版本迁移失败：{error}"))
    } else {
        None
    };

    Ok(PathResult {
        path: next_path.to_string_lossy().to_string(),
        history_warning,
    })
}

/// 移动文件或目录：同卷走 `fs::rename`；跨卷（EXDEV）退化为「复制 + 删源」。
fn relocate(source: &Path, target: &Path) -> Result<(), AppError> {
    match fs::rename(source, target) {
        Ok(()) => Ok(()),
        Err(error) if is_cross_device(&error) => {
            if source.is_dir() {
                copy_dir_all(source, target)?;
                fs::remove_dir_all(source)?;
            } else {
                fs::copy(source, target)?;
                fs::remove_file(source)?;
            }
            Ok(())
        }
        Err(error) => Err(AppError::from(error)),
    }
}

/// 跨卷移动时 rename 报 EXDEV，POSIX 与 Windows 的 std 都把它归到 errno 18。
fn is_cross_device(error: &std::io::Error) -> bool {
    error.raw_os_error() == Some(18)
}

fn copy_dir_all(source: &Path, target: &Path) -> Result<(), AppError> {
    fs::create_dir_all(target)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let from = entry.path();
        let to = target.join(entry.file_name());
        if from.is_dir() {
            copy_dir_all(&from, &to)?;
        } else {
            fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn trash_workspace_entry(path: String) -> Result<WorkspaceTrashResult, AppError> {
    let target = Path::new(&path);
    let was_file = target.is_file();

    trash::delete(target).map_err(|error| AppError::Io(error.to_string()))?;

    // 文档已经进回收站了，再清理它的历史：失败只告警，绝不把删除报成失败。
    let history_warning = if was_file {
        history::trash_document_history(target)
    } else {
        None
    };

    Ok(WorkspaceTrashResult { history_warning })
}

#[tauri::command]
pub fn watch_workspace(
    state: State<'_, WorkspaceWatcherState>,
    root_path: String,
) -> Result<(), AppError> {
    state.watch(root_path)
}

#[tauri::command]
pub fn unwatch_workspace(
    state: State<'_, WorkspaceWatcherState>,
    root_path: String,
) -> Result<(), AppError> {
    state.unwatch(root_path)
}

/// 写入任意文本文件（供前端导出配置类小文件使用，如快捷键配置导入 / 导出）。
#[tauri::command]
pub fn write_text_file(path: String, content: String) -> Result<(), AppError> {
    // 走统一原子写：过去这里是裸 `File::create` + `write_all`，
    // 写入中途失败（磁盘满、进程被杀）会把目标文件截断成半截内容。
    crate::fs_utils::atomic_write_text(Path::new(&path), &content)
}

/// 原子写二进制文件（docx / 长图 PNG 等导出）。前端传 base64，避免 IPC 二进制编码问题。
#[tauri::command]
pub fn write_binary_file(path: String, base64: String) -> Result<(), AppError> {
    use base64::{engine::general_purpose, Engine as _};
    let bytes = general_purpose::STANDARD
        .decode(base64.as_bytes())
        .map_err(|error| AppError::validation(format!("二进制数据无效: {}", error)))?;
    crate::fs_utils::atomic_write(Path::new(&path), &bytes)
}

/// 读取任意文本文件（供前端导入配置类小文件使用）。
#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, AppError> {
    Ok(std::fs::read_to_string(&path)?)
}

/// 按扩展名（或特殊文件名）判定条目类型。
/// `pub(crate)`：全文搜索复用它划定扫描范围，保证「可打开」与「可搜索」口径一致。
pub(crate) fn file_kind_from_path(path: &Path) -> Option<WorkspaceEntryKind> {
    // 无扩展名的特殊文件名（Makefile / Dockerfile / CMakeLists.txt 等）
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .map(|value| value.to_lowercase())
        .unwrap_or_default();
    match file_name.as_str() {
        "makefile" | "dockerfile" | "cmakelists.txt" | "gnumakefile" => {
            return Some(WorkspaceEntryKind::Code);
        }
        _ => {}
    }

    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_lowercase())?;

    if MARKDOWN_EXTENSIONS.contains(&extension.as_str()) {
        return Some(WorkspaceEntryKind::Markdown);
    }
    if TEXT_EXTENSIONS.contains(&extension.as_str()) {
        return Some(WorkspaceEntryKind::Text);
    }
    if IMAGE_EXTENSIONS.contains(&extension.as_str()) {
        return Some(WorkspaceEntryKind::Image);
    }
    if is_code_extension(&extension) {
        return Some(WorkspaceEntryKind::Code);
    }

    None
}

fn validate_workspace_name(name: &str) -> Result<(), AppError> {
    if name.trim().is_empty() {
        return Err(AppError::validation("名称不能为空"));
    }
    if name == "." || name == ".." || name.contains('/') || name.contains('\\') {
        return Err(AppError::validation("名称包含非法路径字符"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        create_workspace_entry, is_code_extension, list_workspace_entries, move_workspace_entry,
        read_text_file, rename_workspace_entry, write_text_file,
    };
    use crate::models::{WorkspaceEntryCreateKind, WorkspaceEntryKind};
    use crate::state::WorkspaceWatcherState;
    use notify::{Config, RecommendedWatcher, Watcher};
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::mpsc;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(1);

    fn test_dir() -> PathBuf {
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or(0);
        let seq = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("markdown-ed-workspace-test-{}-{}", millis, seq));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn history_count(path: &PathBuf) -> usize {
        crate::commands::history::list_document_history(path.to_string_lossy().to_string())
            .unwrap()
            .len()
    }

    fn seed_snapshot(doc: &PathBuf) {
        fs::write(doc, b"v1").unwrap();
        crate::commands::history::maybe_snapshot(
            doc,
            b"v2",
            crate::commands::history::SnapshotReason::Manual,
            crate::models::HistoryOptions::default(),
        );
        assert_eq!(history_count(doc), 1);
    }

    #[test]
    fn list_workspace_entries_hides_history_but_keeps_images() {
        let dir = test_dir();
        fs::create_dir_all(dir.join(".md-writer-history")).unwrap();
        fs::create_dir_all(dir.join(".images")).unwrap();
        fs::write(dir.join(".md-writer-history").join("demo.20251212-120000.md"), b"x").unwrap();
        fs::write(dir.join(".images").join("cover.png"), b"x").unwrap();
        fs::write(dir.join("notes.md"), b"# notes").unwrap();

        let entries = list_workspace_entries(dir.to_string_lossy().to_string()).unwrap();

        // `.md-writer-history` 不出现；`.images` 目录出现（文件树懒加载，
        // 里面的图片在展开子目录时再列）
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec![".images", "notes.md"]);
        // 展开 `.images` 子目录：里面的图片正常出现
        let images = list_workspace_entries(dir.join(".images").to_string_lossy().to_string()).unwrap();
        assert_eq!(images.len(), 1);
        assert_eq!(images[0].name, "cover.png");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rename_carries_history_to_new_name() {
        let dir = test_dir();
        let doc = dir.join("notes.md");
        seed_snapshot(&doc);

        let renamed = rename_workspace_entry(
            doc.to_string_lossy().to_string(),
            "renamed.md".to_string(),
        )
        .unwrap();

        assert!(renamed.history_warning.is_none());
        assert_eq!(history_count(&doc), 0);
        let target = PathBuf::from(&renamed.path);
        assert_eq!(history_count(&target), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn move_carries_history_to_target_directory() {
        let dir = test_dir();
        let doc = dir.join("notes.md");
        let sub = dir.join("sub");
        fs::create_dir_all(&sub).unwrap();
        seed_snapshot(&doc);

        let moved = move_workspace_entry(
            doc.to_string_lossy().to_string(),
            sub.to_string_lossy().to_string(),
        )
        .unwrap();

        assert!(moved.history_warning.is_none());
        let target = sub.join("notes.md");
        assert_eq!(history_count(&target), 1);
        // 源目录的历史目录被清理干净
        assert!(!dir.join(".md-writer-history").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn moving_directory_does_not_touch_history_of_inner_files() {
        let dir = test_dir();
        let folder = dir.join("folder");
        let target = dir.join("target");
        fs::create_dir_all(&folder).unwrap();
        fs::create_dir_all(&target).unwrap();
        let doc = folder.join("notes.md");
        seed_snapshot(&doc);

        move_workspace_entry(
            folder.to_string_lossy().to_string(),
            target.to_string_lossy().to_string(),
        )
        .unwrap();

        // 历史目录在文件夹内部，跟着文件夹一起走，无需迁移
        assert_eq!(history_count(&target.join("folder").join("notes.md")), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn list_workspace_entries_filters_to_supported_types() {
        let dir = test_dir();
        fs::write(dir.join("a.md"), b"# demo").unwrap();
        fs::write(dir.join("b.txt"), b"plain").unwrap();
        fs::write(dir.join("c.svg"), b"<svg />").unwrap();
        fs::write(dir.join("skip.pdf"), b"%PDF").unwrap();
        fs::write(dir.join("main.rs"), b"fn main() {}").unwrap();
        fs::write(dir.join("data.json"), b"{}").unwrap();
        fs::write(dir.join("query.sql"), b"select 1;").unwrap();
        fs::create_dir(dir.join("notes")).unwrap();

        let entries = list_workspace_entries(dir.to_string_lossy().to_string()).unwrap();

        assert_eq!(entries.len(), 7);
        assert_eq!(entries[0].kind, WorkspaceEntryKind::Directory);
        assert_eq!(entries[1].kind, WorkspaceEntryKind::Markdown);
        assert_eq!(entries[2].kind, WorkspaceEntryKind::Text);
        assert_eq!(entries[3].kind, WorkspaceEntryKind::Image);
        assert_eq!(entries[4].kind, WorkspaceEntryKind::Code);
        assert_eq!(entries[5].kind, WorkspaceEntryKind::Code);
        assert_eq!(entries[6].kind, WorkspaceEntryKind::Code);

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn is_code_extension_recognizes_source_and_data_files() {
        assert!(is_code_extension("rs"));
        assert!(is_code_extension("RS"));
        assert!(is_code_extension("ts"));
        assert!(is_code_extension("json"));
        assert!(is_code_extension("jsonl"));
        assert!(is_code_extension("sql"));
        assert!(is_code_extension("go"));
        assert!(!is_code_extension("md"));
        assert!(!is_code_extension("txt"));
        assert!(!is_code_extension("pdf"));
    }

    #[test]
    fn create_and_rename_workspace_entries_validate_names() {
        let dir = test_dir();

        let created = create_workspace_entry(
            dir.to_string_lossy().to_string(),
            WorkspaceEntryCreateKind::File,
            "demo.md".to_string(),
        )
        .unwrap();
        assert!(created.path.ends_with("demo.md"));

        let renamed = rename_workspace_entry(created.path, "renamed.md".to_string()).unwrap();
        assert!(renamed.path.ends_with("renamed.md"));

        let invalid = create_workspace_entry(
            dir.to_string_lossy().to_string(),
            WorkspaceEntryCreateKind::Folder,
            "../bad".to_string(),
        );
        assert!(invalid.is_err());

        let _ = fs::remove_dir_all(dir);
    }

    /// 端到端生命周期：创建 → 列举确认出现 → 重命名 → 列举确认旧名消失 →
    /// 再次创建同目录另一文件 → 列举确认共存。全程只走命令层函数，模拟前端真实调用序列。
    #[test]
    fn workspace_entry_lifecycle_create_list_rename_list() {
        let dir = test_dir();
        let root = dir.to_string_lossy().to_string();

        // 1. 创建两个条目（一个文件、一个文件夹）
        let file = create_workspace_entry(root.clone(), WorkspaceEntryCreateKind::File, "notes.md".to_string())
            .unwrap();
        let folder = create_workspace_entry(root.clone(), WorkspaceEntryCreateKind::Folder, "assets".to_string())
            .unwrap();
        assert!(file.path.ends_with("notes.md"));
        assert!(folder.path.ends_with("assets"));

        // 2. 列举：两个新条目都出现，且目录排在文件之前
        let entries = list_workspace_entries(root.clone()).unwrap();
        let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();
        assert!(names.contains(&"assets"));
        assert!(names.contains(&"notes.md"));
        assert!(
            names.iter().position(|name| *name == "assets")
                < names.iter().position(|name| *name == "notes.md")
        );

        // 3. 重命名文件
        let renamed = rename_workspace_entry(file.path.clone(), "journal.md".to_string()).unwrap();
        assert!(renamed.path.ends_with("journal.md"));

        // 4. 列举：旧名消失、新名出现
        let entries = list_workspace_entries(root.clone()).unwrap();
        let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();
        assert!(!names.contains(&"notes.md"));
        assert!(names.contains(&"journal.md"));
        assert!(names.contains(&"assets"));

        // 5. 重命名文件夹同样生效
        let renamed_folder = rename_workspace_entry(folder.path.clone(), "media".to_string()).unwrap();
        assert!(renamed_folder.path.ends_with("media"));

        let entries = list_workspace_entries(root.clone()).unwrap();
        let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();
        assert!(names.contains(&"media"));
        assert!(names.contains(&"journal.md"));

        let _ = fs::remove_dir_all(dir);
    }

    /// 错误路径端到端：创建撞名、重命名撞名、非法名称都返回 Err 而非静默成功。
    #[test]
    fn workspace_entry_error_paths_report_validation_failures() {
        let dir = test_dir();
        let root = dir.to_string_lossy().to_string();

        create_workspace_entry(root.clone(), WorkspaceEntryCreateKind::File, "dup.md".to_string())
            .unwrap();
        // 预先占住另一个名字，制造「重命名撞名」场景
        create_workspace_entry(root.clone(), WorkspaceEntryCreateKind::File, "taken.md".to_string())
            .unwrap();

        // 创建撞名
        let duplicate = create_workspace_entry(root.clone(), WorkspaceEntryCreateKind::File, "dup.md".to_string());
        assert!(duplicate.is_err());

        // 重命名撞名（目标已存在）
        let collision = rename_workspace_entry(
            dir.join("dup.md").to_string_lossy().to_string(),
            "taken.md".to_string(),
        );
        assert!(collision.is_err());

        // 重命名为非法名称（含路径分隔符）
        let invalid = rename_workspace_entry(
            dir.join("dup.md").to_string_lossy().to_string(),
            "../escape.md".to_string(),
        );
        assert!(invalid.is_err());

        // 空名称
        let empty = create_workspace_entry(root.clone(), WorkspaceEntryCreateKind::File, "  ".to_string());
        assert!(empty.is_err());

        let _ = fs::remove_dir_all(dir);
    }

    /// trash 命令端到端：删除后条目从列举结果中消失。
    /// 依赖桌面环境的 trash 后端（无头 CI 上不可用），本地手动运行：
    /// `cargo test -- --ignored`。
    #[test]
    #[ignore = "requires a desktop environment for the trash backend"]
    fn trash_workspace_entry_removes_from_listing() {
        let dir = test_dir();
        let root = dir.to_string_lossy().to_string();

        let created = create_workspace_entry(root.clone(), WorkspaceEntryCreateKind::File, "doomed.md".to_string())
            .unwrap();
        assert!(list_workspace_entries(root.clone())
            .unwrap()
            .iter()
            .any(|entry| entry.path == created.path));

        super::trash_workspace_entry(created.path.clone()).unwrap();

        assert!(!list_workspace_entries(root.clone())
            .unwrap()
            .iter()
            .any(|entry| entry.path == created.path));

        let _ = fs::remove_dir_all(dir);
    }

    /// watch / unwatch 状态机：注册根目录幂等、注销后不再跟踪。
    /// 直接构造 WorkspaceWatcherState（事件循环 emit 段由 state.rs 的聚合测试覆盖）。
    #[test]
    fn watch_state_registers_and_unregisters_roots() {
        let dir = test_dir();
        let root = dir.to_string_lossy().to_string();

        let (tx, rx) = mpsc::channel();
        let watcher = RecommendedWatcher::new(tx, Config::default()).unwrap();
        let state = WorkspaceWatcherState {
            watcher: Mutex::new(watcher),
            watched_roots: Arc::new(Mutex::new(std::collections::HashSet::new())),
        };

        state.watch(root.clone()).unwrap();
        // 重复注册同一根目录是幂等 no-op
        state.watch(root.clone()).unwrap();

        assert!(state
            .watched_roots
            .lock()
            .unwrap()
            .contains(&PathBuf::from(&root)));

        // 注销后根目录从跟踪集合移除；注销未知根目录同样是 no-op
        state.unwatch(root.clone()).unwrap();
        assert!(!state
            .watched_roots
            .lock()
            .unwrap()
            .contains(&PathBuf::from(&root)));
        state.unwatch(root.clone()).unwrap();

        // 丢弃 watcher channel 的接收端，避免 notify 后台线程悬挂
        drop(rx);
        let _ = fs::remove_dir_all(dir);
    }

    /// 端到端事件链：真实 notify watcher 监听临时目录 → 外部写入文件 →
    /// 事件到达 → 按根目录聚合为 WorkspaceChangedPayload（emit 段见 state.rs）。
    /// 注意：macOS 上 FSEvents 回报的是 /private/var/... 规范路径，
    /// 而 std::env::temp_dir() 返回 /var/...（符号链接），故先 canonicalize 统一口径。
    #[test]
    fn notify_event_aggregates_external_writes_under_watched_root() {
        let dir = test_dir();
        let dir = fs::canonicalize(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();

        let (tx, rx) = mpsc::channel();
        let mut watcher = RecommendedWatcher::new(tx, Config::default()).unwrap();
        watcher
            .watch(dir.as_path(), notify::RecursiveMode::Recursive)
            .unwrap();

        // 模拟外部进程写文件（与前端保存路径无关的纯磁盘写入）
        fs::write(dir.join("incoming.md"), b"# hello").unwrap();

        let event = rx
            .recv_timeout(Duration::from_secs(5))
            .expect("watcher should deliver an event within 5s")
            .expect("watcher event should not error");
        assert!(event
            .paths
            .iter()
            .any(|path| path.ends_with("incoming.md")));

        let roots = std::collections::HashSet::from([PathBuf::from(&root)]);
        let payloads =
            crate::state::aggregate_workspace_events(&roots, vec![Ok(event)]);
        assert_eq!(payloads.len(), 1);
        assert_eq!(payloads[0].root_path, root);
        assert!(payloads[0]
            .paths
            .iter()
            .any(|path| path.ends_with("incoming.md")));

        drop(watcher);
        drop(rx);
        let _ = fs::remove_dir_all(dir);
    }

    /// write_text_file / read_text_file 往返：导出 → 导入链路的数据保真。
    #[test]
    fn text_file_roundtrip_preserves_content() {
        let dir = test_dir();
        let path = dir.join("shortcuts.json");

        let payload = r#"{"version":1,"customShortcuts":{"file.save":"Mod-Shift-s"}}"#;
        write_text_file(path.to_string_lossy().to_string(), payload.to_string()).unwrap();

        assert_eq!(read_text_file(path.to_string_lossy().to_string()).unwrap(), payload);

        let _ = fs::remove_dir_all(dir);
    }

    /// 拖动移动的端到端：文件进入子目录 → 原位置消失、目标位置出现、内容不变；
    /// 目录整体下移时子树一起搬走。
    #[test]
    fn move_workspace_entry_relocates_file_and_directory() {
        let dir = test_dir();
        let root = dir.to_string_lossy().to_string();

        create_workspace_entry(root.clone(), WorkspaceEntryCreateKind::File, "notes.md".to_string())
            .unwrap();
        let target = create_workspace_entry(
            root.clone(),
            WorkspaceEntryCreateKind::Folder,
            "test".to_string(),
        )
        .unwrap();
        fs::write(dir.join("notes.md"), b"# hi").unwrap();

        let moved = move_workspace_entry(
            dir.join("notes.md").to_string_lossy().to_string(),
            target.path.clone(),
        )
        .unwrap();

        assert!(moved.path.ends_with("test/notes.md") || moved.path.ends_with("test\\notes.md"));
        assert!(!dir.join("notes.md").exists());
        assert_eq!(fs::read(dir.join("test").join("notes.md")).unwrap(), b"# hi");

        // 目录整体移动：子目录里的文件跟着走
        let nested = create_workspace_entry(
            root.clone(),
            WorkspaceEntryCreateKind::Folder,
            "deep".to_string(),
        )
        .unwrap();
        let moved_dir = move_workspace_entry(target.path.clone(), nested.path.clone()).unwrap();
        assert!(moved_dir.path.ends_with("deep/test") || moved_dir.path.ends_with("deep\\test"));
        assert!(dir.join("deep").join("test").join("notes.md").exists());

        let _ = fs::remove_dir_all(dir);
    }

    /// 非法落点：撞名、目标不是目录、目录移进自己的子树、目标就是原目录（幂等返回）。
    #[test]
    fn move_workspace_entry_rejects_invalid_targets() {
        let dir = test_dir();
        let root = dir.to_string_lossy().to_string();

        let file = create_workspace_entry(
            root.clone(),
            WorkspaceEntryCreateKind::File,
            "a.md".to_string(),
        )
        .unwrap();
        let folder =
            create_workspace_entry(root.clone(), WorkspaceEntryCreateKind::Folder, "box".to_string())
                .unwrap();

        // 目标目录里已有同名文件
        fs::write(dir.join("box").join("a.md"), b"x").unwrap();
        assert!(move_workspace_entry(file.path.clone(), folder.path.clone()).is_err());

        // 目标不是目录
        assert!(move_workspace_entry(file.path.clone(), file.path.clone()).is_err());

        // 目标就是源所在目录：幂等返回原路径，不报错
        let same_dir = move_workspace_entry(file.path.clone(), root.clone()).unwrap();
        assert_eq!(same_dir.path, file.path);

        // 目录移进自己的子目录
        create_workspace_entry(
            folder.path.clone(),
            WorkspaceEntryCreateKind::Folder,
            "inner".to_string(),
        )
        .unwrap();
        assert!(move_workspace_entry(folder.path.clone(), dir.join("box").join("inner").to_string_lossy().to_string()).is_err());

        // 目录移到自己身上
        assert!(move_workspace_entry(folder.path.clone(), folder.path.clone()).is_err());

        let _ = fs::remove_dir_all(dir);
    }
}
