use crate::events::emit_menu_event;
use std::collections::HashMap;
use std::fs;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};

fn accelerator(
    shortcuts: &HashMap<String, String>,
    command_id: &str,
    default: Option<&str>,
) -> Option<String> {
    shortcuts
        .get(command_id)
        .cloned()
        .or_else(|| default.map(str::to_string))
}

fn build_menu(
    app: &tauri::AppHandle,
    shortcuts: &HashMap<String, String>,
) -> Result<Menu<tauri::Wry>, tauri::Error> {
    let about_accel = accelerator(shortcuts, "help.about", None);
    let settings_accel = accelerator(shortcuts, "settings.open", Some("CmdOrCtrl+,"));
    let quit_accel = accelerator(shortcuts, "app.quit", Some("CmdOrCtrl+Q"));

    let new_accel = accelerator(shortcuts, "file.new", Some("CmdOrCtrl+N"));
    let new_window_accel = accelerator(shortcuts, "file.newWindow", Some("CmdOrCtrl+Alt+N"));
    let open_accel = accelerator(shortcuts, "file.open", Some("CmdOrCtrl+O"));
    let save_accel = accelerator(shortcuts, "file.save", Some("CmdOrCtrl+S"));
    let save_as_accel = accelerator(shortcuts, "file.saveAs", Some("CmdOrCtrl+Shift+S"));
    let save_all_accel = accelerator(shortcuts, "file.saveAll", Some("CmdOrCtrl+Alt+S"));
    let close_tab_accel = accelerator(shortcuts, "file.closeTab", Some("CmdOrCtrl+W"));
    let export_html_accel = accelerator(shortcuts, "export.html", None);
    // 导出 PDF 默认不绑快捷键（低频且耗时）；已有自定义配置时仍沿用 shortcuts 里的值。
    let export_pdf_accel = accelerator(shortcuts, "export.pdf", None);
    let export_wechat_accel = accelerator(shortcuts, "export.wechat", Some("CmdOrCtrl+E"));

    let undo_accel = accelerator(shortcuts, "editor.undo", Some("CmdOrCtrl+Z"));
    let redo_accel = accelerator(shortcuts, "editor.redo", Some("CmdOrCtrl+Shift+Z"));
    let find_accel = accelerator(shortcuts, "edit.find", Some("CmdOrCtrl+F"));
    let replace_accel = accelerator(shortcuts, "edit.replace", Some("CmdOrCtrl+H"));
    let paste_plain_accel = accelerator(shortcuts, "edit.pastePlainText", Some("CmdOrCtrl+Shift+V"));
    let goto_line_accel = accelerator(shortcuts, "edit.gotoLine", Some("CmdOrCtrl+G"));
    let search_workspace_accel =
        accelerator(shortcuts, "workspace.search", Some("CmdOrCtrl+Shift+F"));
    let palette_accel = accelerator(shortcuts, "edit.commandPalette", Some("CmdOrCtrl+K"));

    let toggle_sidebar_accel = accelerator(shortcuts, "view.toggleSidebar", Some("CmdOrCtrl+\\"));
    let show_outline_accel = accelerator(shortcuts, "view.showOutline", Some("CmdOrCtrl+Alt+1"));
    let toggle_source_accel = accelerator(shortcuts, "view.toggleSourceMode", Some("CmdOrCtrl+/"));
    // 聚焦模式让出 ⌘⇧F 给跨文件搜索，改到 ⌘⇧D（distraction-free）。
    let focus_mode_accel = accelerator(shortcuts, "view.focusMode", Some("CmdOrCtrl+Shift+D"));
    let fold_all_accel = accelerator(shortcuts, "editor.foldAll", Some("CmdOrCtrl+Alt+["));
    let unfold_all_accel = accelerator(shortcuts, "editor.unfoldAll", Some("CmdOrCtrl+Alt+]"));
    let fullscreen_accel = accelerator(shortcuts, "view.fullscreen", Some("CmdOrCtrl+Ctrl+F"));
    // 标签切换用浏览器惯例 ⌘⇧[ / ⌘⇧]；不使用 ⌘Tab（系统切应用）与 ⌘数字（撞标题命令）
    let tab_next_accel = accelerator(shortcuts, "tab.next", Some("CmdOrCtrl+Shift+]"));
    let tab_previous_accel = accelerator(shortcuts, "tab.previous", Some("CmdOrCtrl+Shift+["));

    let shortcuts_accel = accelerator(shortcuts, "help.shortcuts", Some("CmdOrCtrl+Shift+K"));

    let app_menu = Submenu::with_items(
        app,
        "MD Writer",
        true,
        &[
            &MenuItem::with_id(
                app,
                "help.about",
                "关于 MD Writer",
                true,
                about_accel.as_deref(),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "settings.open",
                "设置...",
                true,
                settings_accel.as_deref(),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, Some("服务"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "app.hide", "隐藏 MD Writer", true, Some("CmdOrCtrl+H"))?,
            &MenuItem::with_id(
                app,
                "app.hideOthers",
                "隐藏其他",
                true,
                Some("CmdOrCtrl+Alt+H"),
            )?,
            &MenuItem::with_id(app, "app.showAll", "显示全部", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "app.quit",
                "退出 MD Writer",
                true,
                quit_accel.as_deref(),
            )?,
        ],
    )?;

    let recents = read_recent_folders(app);
    let recent_files = read_recent_files(app);
    let menu_limit = read_recent_menu_limit(app);
    let has_recents = !recents.is_empty();
    let has_recent_files = !recent_files.is_empty();
    let mut history_owned: Vec<Box<dyn tauri::menu::IsMenuItem<tauri::Wry>>> = Vec::new();
    if !has_recents && !has_recent_files {
        history_owned.push(Box::new(MenuItem::with_id(app, "file.openRecent.empty", "（无历史记录）", false, None::<&str>)?));
    } else {
        // 最近打开的文件夹
        for (i, (recent_path, recent_name)) in recents.iter().take(menu_limit).enumerate() {
            let label = if recent_name.is_empty() {
                recent_path.clone()
            } else {
                recent_name.clone()
            };
            history_owned.push(Box::new(MenuItem::with_id(app, format!("file.openRecent.{i}"), label, true, None::<&str>)?));
        }
        // 最近打开的文件
        if has_recent_files {
            if has_recents {
                history_owned.push(Box::new(PredefinedMenuItem::separator(app)?));
                history_owned.push(Box::new(MenuItem::with_id(app, "file.openRecentFile.header", "最近打开的文件", false, None::<&str>)?));
            }
            for (i, (file_path, file_name)) in recent_files.iter().take(menu_limit).enumerate() {
                let label = if file_name.is_empty() {
                    file_path.clone()
                } else {
                    file_name.clone()
                };
                history_owned.push(Box::new(MenuItem::with_id(app, format!("file.openRecentFile.{i}"), label, true, None::<&str>)?));
            }
        }
    }
    history_owned.push(Box::new(PredefinedMenuItem::separator(app)?));
    history_owned.push(Box::new(MenuItem::with_id(app, "file.clearRecent", "清除历史记录", has_recents || has_recent_files, None::<&str>)?));
    let history_refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> =
        history_owned.iter().map(|b| b.as_ref()).collect();
    let history_submenu = Submenu::with_items(app, "打开历史记录", true, &history_refs)?;

    let file_new = MenuItem::with_id(app, "file.new", "新建", true, new_accel.as_deref())?;
    let file_new_window = MenuItem::with_id(app, "file.newWindow", "新建窗口", true, new_window_accel.as_deref())?;
    let file_open = MenuItem::with_id(app, "file.open", "打开...", true, open_accel.as_deref())?;
    let file_open_folder = MenuItem::with_id(app, "file.openFolder", "打开文件夹...", true, None::<&str>)?;
    let file_close_folder = MenuItem::with_id(app, "file.closeFolder", "关闭文件夹", true, None::<&str>)?;
    let file_save = MenuItem::with_id(app, "file.save", "保存", true, save_accel.as_deref())?;
    let file_save_as = MenuItem::with_id(app, "file.saveAs", "另存为...", true, save_as_accel.as_deref())?;
    let file_save_all = MenuItem::with_id(app, "file.saveAll", "全部保存", true, save_all_accel.as_deref())?;
    // 无默认加速键：历史版本是低频操作，避免占用快捷键位
    let file_document_history = MenuItem::with_id(app, "file.documentHistory", "历史版本...", true, None::<&str>)?;
    let file_close_tab = MenuItem::with_id(app, "file.closeTab", "关闭标签", true, close_tab_accel.as_deref())?;
    let file_close_other_tabs = MenuItem::with_id(app, "file.closeOtherTabs", "关闭其他标签", true, None::<&str>)?;
    let export_html = MenuItem::with_id(app, "export.html", "导出为 HTML", true, export_html_accel.as_deref())?;
    let export_pdf = MenuItem::with_id(app, "export.pdf", "导出为 PDF...", true, export_pdf_accel.as_deref())?;
    let export_word = MenuItem::with_id(app, "export.word", "导出为 Word...", true, None::<&str>)?;
    let export_image = MenuItem::with_id(app, "export.image", "导出为长图...", true, None::<&str>)?;
    let export_wechat = MenuItem::with_id(app, "export.wechat", "微信导出", true, export_wechat_accel.as_deref())?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let file_items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = vec![
        &file_new,
        &file_new_window,
        &file_open,
        &file_open_folder,
        &history_submenu,
        &file_close_folder,
        &file_close_tab,
        &file_close_other_tabs,
        &sep1,
        &file_save,
        &file_save_as,
        &file_save_all,
        &file_document_history,
        &sep2,
        &export_html,
        &export_pdf,
        &export_word,
        &export_image,
        &export_wechat,
    ];
    let file_menu = Submenu::with_items(app, "文件", true, &file_items)?;

    let edit_menu = Submenu::with_items(
        app,
        "编辑",
        true,
        &[
            &MenuItem::with_id(app, "editor.undo", "撤销", true, undo_accel.as_deref())?,
            &MenuItem::with_id(app, "editor.redo", "重做", true, redo_accel.as_deref())?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some("剪切"))?,
            &PredefinedMenuItem::copy(app, Some("复制"))?,
            &PredefinedMenuItem::paste(app, Some("粘贴"))?,
            &PredefinedMenuItem::select_all(app, Some("全选"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "edit.find", "查找", true, find_accel.as_deref())?,
            &MenuItem::with_id(app, "edit.replace", "替换", true, replace_accel.as_deref())?,
            &MenuItem::with_id(
                app,
                "workspace.search",
                "在文件中搜索",
                true,
                search_workspace_accel.as_deref(),
            )?,
            &MenuItem::with_id(app, "edit.pastePlainText", "纯文本粘贴", true, paste_plain_accel.as_deref())?,
            &MenuItem::with_id(app, "edit.gotoLine", "跳转到行", true, goto_line_accel.as_deref())?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "edit.commandPalette",
                "命令面板",
                true,
                palette_accel.as_deref(),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "view.imageManager", "图片管理", true, None::<&str>)?,
        ],
    )?;

    let view_menu = Submenu::with_items(
        app,
        "视图",
        true,
        &[
            &MenuItem::with_id(
                app,
                "view.showOutline",
                "大纲",
                true,
                show_outline_accel.as_deref(),
            )?,
            &MenuItem::with_id(
                app,
                "view.toggleSidebar",
                "文件树",
                true,
                toggle_sidebar_accel.as_deref(),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &CheckMenuItem::with_id(
                app,
                "view.toggleSourceMode",
                "源码模式",
                true,
                false,
                toggle_source_accel.as_deref(),
            )?,
            &MenuItem::with_id(
                app,
                "view.focusMode",
                "聚焦模式",
                true,
                focus_mode_accel.as_deref(),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "tab.previous",
                "上一个标签",
                true,
                tab_previous_accel.as_deref(),
            )?,
            &MenuItem::with_id(app, "tab.next", "下一个标签", true, tab_next_accel.as_deref())?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "tab.jump1", "切换到第 1 个标签", true, None::<&str>)?,
            &MenuItem::with_id(app, "tab.jump2", "切换到第 2 个标签", true, None::<&str>)?,
            &MenuItem::with_id(app, "tab.jump3", "切换到第 3 个标签", true, None::<&str>)?,
            &MenuItem::with_id(app, "tab.jump4", "切换到第 4 个标签", true, None::<&str>)?,
            &MenuItem::with_id(app, "tab.jump5", "切换到第 5 个标签", true, None::<&str>)?,
            &MenuItem::with_id(app, "tab.jump6", "切换到第 6 个标签", true, None::<&str>)?,
            &MenuItem::with_id(app, "tab.jump7", "切换到第 7 个标签", true, None::<&str>)?,
            &MenuItem::with_id(app, "tab.jump8", "切换到第 8 个标签", true, None::<&str>)?,
            &MenuItem::with_id(app, "tab.jump9", "切换到第 9 个标签", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "editor.foldAll",
                "收起全部标题",
                true,
                fold_all_accel.as_deref(),
            )?,
            &MenuItem::with_id(
                app,
                "editor.unfoldAll",
                "展开全部标题",
                true,
                unfold_all_accel.as_deref(),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "view.fullscreen",
                "全屏",
                true,
                fullscreen_accel.as_deref(),
            )?,
        ],
    )?;

    let format_menu = build_format_menu(app)?;
    let table_menu = build_table_menu(app)?;

    let help_menu = Submenu::with_items(
        app,
        "帮助",
        true,
        &[
            &MenuItem::with_id(
                app,
                "help.shortcuts",
                "快捷键",
                true,
                shortcuts_accel.as_deref(),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "help.github", "项目主页 (GitHub)", true, None::<&str>)?,
            &MenuItem::with_id(app, "help.gitee", "项目主页 (Gitee)", true, None::<&str>)?,
            &MenuItem::with_id(app, "help.issues", "报告问题", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "help.diagnostics",
                "打开启动诊断日志",
                true,
                None::<&str>,
            )?,
        ],
    )?;

    Menu::with_items(
        app,
        &[
            &app_menu,
            &file_menu,
            &edit_menu,
            &view_menu,
            &format_menu,
            &table_menu,
            &help_menu,
        ],
    )
}

/// 「格式」菜单项：命令 id + 中文标签，`None` 表示分隔线。
///
/// 与前端 `commands/menu-presets.ts` 的 `FORMAT_APP_MENU_ITEMS` 一一对应，顺序即展示顺序。
const FORMAT_MENU_ITEMS: &[(&str, &str)] = &[
    ("editor.bold", "粗体"),
    ("editor.italic", "斜体"),
    ("editor.strike", "删除线"),
    ("editor.highlight", "高亮"),
    ("editor.code", "行内代码"),
    ("editor.link", "链接"),
    ("editor.headingRef", "标题引用"),
    ("separator", ""),
    ("editor.heading1", "一级标题"),
    ("editor.heading2", "二级标题"),
    ("editor.heading3", "三级标题"),
    ("editor.heading4", "四级标题"),
    ("editor.heading5", "五级标题"),
    ("editor.heading6", "六级标题"),
    ("editor.paragraph", "普通段落"),
    ("separator", ""),
    ("editor.bulletList", "无序列表"),
    ("editor.orderedList", "有序列表"),
    ("editor.taskList", "任务列表"),
    ("separator", ""),
    ("editor.blockquote", "引用块"),
    ("editor.codeBlock", "代码块"),
];

/// 「表格」菜单项：与 `TABLE_APP_MENU_ITEMS` 对应。
///
/// 不设 accelerator：这些命令没有默认快捷键，绑上去反而会和编辑区内的
/// 键绑定重复触发（菜单事件与 ProseMirror 处理各执行一次）。
const TABLE_MENU_ITEMS: &[(&str, &str)] = &[
    ("table.addColumnBefore", "在左侧插入列"),
    ("table.addColumnAfter", "在右侧插入列"),
    ("table.deleteColumn", "删除当前列"),
    ("separator", ""),
    ("table.addRowBefore", "在上方插入行"),
    ("table.addRowAfter", "在下方插入行"),
    ("table.deleteRow", "删除当前行"),
    ("separator", ""),
    ("table.toggleHeaderRow", "切换表头行"),
    ("table.toggleHeaderColumn", "切换表头列"),
    ("separator", ""),
    ("table.setColumnAlign.left", "列左对齐"),
    ("table.setColumnAlign.center", "列居中对齐"),
    ("table.setColumnAlign.right", "列右对齐"),
    ("table.setColumnAlign.none", "清除列对齐"),
    ("separator", ""),
    ("table.mergeCells", "合并单元格"),
    ("table.splitCell", "拆分单元格"),
];

/// 按 `(id, label)` 清单生成子菜单；`separator` 渲染为分隔线。
fn build_items_submenu(
    app: &tauri::AppHandle,
    title: &str,
    spec: &[(&str, &str)],
    enabled: bool,
) -> Result<Submenu<tauri::Wry>, tauri::Error> {
    let mut owned: Vec<Box<dyn tauri::menu::IsMenuItem<tauri::Wry>>> = Vec::with_capacity(spec.len());
    for (id, label) in spec {
        if *id == "separator" {
            owned.push(Box::new(PredefinedMenuItem::separator(app)?));
        } else {
            owned.push(Box::new(MenuItem::with_id(
                app,
                *id,
                *label,
                enabled,
                None::<&str>,
            )?));
        }
    }
    let refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = owned.iter().map(|i| i.as_ref()).collect();
    Submenu::with_items(app, title, true, &refs)
}

fn build_format_menu(app: &tauri::AppHandle) -> Result<Submenu<tauri::Wry>, tauri::Error> {
    build_items_submenu(app, "格式", FORMAT_MENU_ITEMS, true)
}

fn build_table_menu(app: &tauri::AppHandle) -> Result<Submenu<tauri::Wry>, tauri::Error> {
    // 初始全部置灰：前端挂载后按编辑器光标位置上报真实可用性
    // （光标不在表格内时本来就应当全灰，这里只是把初始态显式化）。
    build_items_submenu(app, "表格", TABLE_MENU_ITEMS, false)
}

/// 递归把「表格」菜单各项设为不可用（不传 states 时用于初始态）。
fn set_states_in_submenu(submenu: &Submenu<tauri::Wry>, states: &HashMap<String, bool>) {
    let Ok(items) = submenu.items() else { return };
    apply_menu_states(items, states);
}

fn apply_menu_states(
    items: Vec<tauri::menu::MenuItemKind<tauri::Wry>>,
    states: &HashMap<String, bool>,
) {
    for item in items {
        match item {
            tauri::menu::MenuItemKind::MenuItem(menu_item) => {
                let id = menu_item.id().as_ref().to_string();
                // 未在 states 中出现的项（如首次同步前）保持默认启用，避免误锁死其它菜单。
                if let Some(enabled) = states.get(&id) {
                    let _ = menu_item.set_enabled(*enabled);
                }
            }
            tauri::menu::MenuItemKind::Submenu(child) => {
                set_states_in_submenu(&child, states);
            }
            _ => {}
        }
    }
}

/// 最近一次前端上报的表格菜单可用性。
///
/// 菜单可能因快捷键设置变化被整体重建（`setup_menu`），重建后的「表格」菜单
/// 是初始全灰态；这里缓存住最后一次结果，重建时立即回填，避免用户不动光标时
/// 菜单一直是灰的。
fn last_table_states() -> &'static std::sync::Mutex<HashMap<String, bool>> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<HashMap<String, bool>>> =
        std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

/// 按前端上报的可用性同步「表格」菜单各项的启用状态。
///
/// 判定源是编辑器（与悬浮菜单的表格工具条同一套 `canRunTableCommand`），
/// 因此「合并 / 拆分」的启用条件与悬浮菜单完全一致。
pub fn sync_table_menu_states(
    app: &tauri::AppHandle,
    states: &HashMap<String, bool>,
) -> Result<(), tauri::Error> {
    if let Ok(mut cache) = last_table_states().lock() {
        *cache = states.clone();
    }
    let Some(menu) = app.menu() else { return Ok(()) };
    apply_menu_states(menu.items()?, states);
    Ok(())
}

fn read_recent_folders(app: &tauri::AppHandle) -> Vec<(String, String)> {
    let history = match crate::commands::config::read_app_history(app) {
        Ok(h) => h,
        Err(_) => return Vec::new(),
    };
    let arr = match history.recent_folders.as_array() {
        Some(a) => a,
        None => return Vec::new(),
    };
    arr.iter()
        .filter_map(|item| {
            let path = item.get("path").and_then(|v| v.as_str())?.to_string();
            let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            Some((path, name))
        })
        .collect()
}

/// 读取历史文件记录（recentFiles），与 read_recent_folders 对称。
/// 这些项会作为「打开历史记录」子菜单中「最近打开的文件」分组展示，
/// 命令 id 形如 file.openRecentFile.<index>。
fn read_recent_files(app: &tauri::AppHandle) -> Vec<(String, String)> {
    let history = match crate::commands::config::read_app_history(app) {
        Ok(h) => h,
        Err(_) => return Vec::new(),
    };
    let arr = match history.recent_files.as_array() {
        Some(a) => a,
        None => return Vec::new(),
    };
    arr.iter()
        .filter_map(|item| {
            let path = item.get("path").and_then(|v| v.as_str())?.to_string();
            let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            Some((path, name))
        })
        .collect()
}

/// 读取设置中「菜单中显示的历史记录条数」(recentFoldersInMenu)，默认 10。
/// 该值同时限制「打开历史记录」子菜单中文件夹与文件两个分组的展示数量。
/// 优先读取新位置 `~/.md-writer/settings.json`；
/// 迁移窗口内（新位置缺失但旧位置存在）兼容读 `app_data_dir/settings.json`。
fn read_recent_menu_limit(app: &tauri::AppHandle) -> usize {
    const DEFAULT_LIMIT: usize = 10;

    let read_limit_from = |path: &std::path::Path| -> Option<usize> {
        let content = fs::read_to_string(path).ok()?;
        let value: serde_json::Value = serde_json::from_str(&content).ok()?;
        value
            .get("settings")
            .and_then(|s| s.get("recentFoldersInMenu"))
            .and_then(|n| n.as_u64())
            .filter(|n| *n >= 1)
            .map(|n| n as usize)
    };

    if let Ok(new_path) = crate::commands::config::app_settings_path() {
        if let Some(limit) = read_limit_from(&new_path) {
            return limit;
        }
    }

    // 迁移窗口兼容：新位置尚未生成时读旧位置。
    if let Some(legacy_path) = crate::commands::config::legacy_settings_path(app) {
        if let Some(limit) = read_limit_from(&legacy_path) {
            return limit;
        }
    }

    DEFAULT_LIMIT
}

pub fn setup_menu(
    app: &tauri::AppHandle,
    shortcuts: &HashMap<String, String>,
) -> Result<(), tauri::Error> {
    let menu = build_menu(app, shortcuts)?;
    app.set_menu(menu)?;
    // 重建会把「表格」菜单打回初始全灰态，用最近一次上报值立即回填。
    // 注意先取出克隆再调 sync（sync 内部会再次加锁，持锁调用会自锁死）。
    let cached = last_table_states()
        .lock()
        .ok()
        .map(|guard| guard.clone())
        .unwrap_or_default();
    if !cached.is_empty() {
        sync_table_menu_states(app, &cached)?;
    }
    Ok(())
}

pub fn attach_menu_events(app: &tauri::AppHandle) {
    app.on_menu_event(move |app, event| {
        let menu_id = event.id().as_ref().to_string();
        match menu_id {
            ref id if id == "app.hide" || id == "app.hideOthers" || id == "app.showAll" => {}
            _ => {
                emit_menu_event(app, menu_id);
            }
        }
    });
}
