mod commands;
mod error;
mod events;
mod fs_utils;
#[cfg(target_os = "macos")]
mod macos_drag_drop;
mod menu;
mod models;
mod state;

use commands::*;
use events::emit_app_open_paths;
use models::{AppOpenPathsPayload, AppOpenSource};
use state::{
    LoadedWindows, SearchCancelState, StartupOpenRequests, WindowOpenRequests,
    WorkspaceWatcherState,
};
use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Listener;
use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

static EARLY_OPEN_REQUEST: Mutex<Option<AppOpenPathsPayload>> = Mutex::new(None);

#[tauri::command]
fn consume_startup_open_request(
    state: tauri::State<'_, StartupOpenRequests>,
) -> Result<Option<AppOpenPathsPayload>, error::AppError> {
    let payload = state.take()?;
    append_startup_log(None, format!("consume_startup_open_request: {:?}", payload));
    Ok(payload)
}

#[tauri::command]
fn notify_frontend_ready(
    loaded_windows: tauri::State<'_, LoadedWindows>,
    startup_requests: tauri::State<'_, StartupOpenRequests>,
    window: tauri::WebviewWindow,
) -> Result<Option<AppOpenPathsPayload>, error::AppError> {
    loaded_windows.mark_loaded(window.label().to_string())?;
    let payload = startup_requests.take()?;
    append_startup_log(
        Some(&window.app_handle()),
        format!(
            "notify_frontend_ready: label={}, payload={:?}",
            window.label(),
            payload
        ),
    );
    Ok(payload)
}

#[tauri::command]
fn refresh_native_menu_shortcuts(
    app: tauri::AppHandle,
    shortcuts: HashMap<String, String>,
) -> Result<(), error::AppError> {
    // 仅 macOS 拥有原生菜单栏，需要按自定义快捷键重建。
    // Windows/Linux 使用自定义 TitleBar 中的 HTML 菜单（直接读取设置中的快捷键），
    // 无原生菜单，此处安全空转，避免重建失败或重新叠加原生菜单。
    #[cfg(target_os = "macos")]
    {
        menu::setup_menu(&app, &shortcuts).map_err(error::AppError::from)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = shortcuts;
        Ok(())
    }
}

/// 同步「表格」菜单各项的启用状态（仅 macOS 有原生菜单，其它平台安全空转）。
///
/// 前端在活动编辑器的表格可用性变化时调用（80ms 合并 + 签名去重），
/// 判定源与悬浮菜单的表格工具条一致。
#[tauri::command]
fn sync_table_menu_state(
    app: tauri::AppHandle,
    states: HashMap<String, bool>,
) -> Result<(), error::AppError> {
    #[cfg(target_os = "macos")]
    {
        menu::sync_table_menu_states(&app, &states).map_err(error::AppError::from)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, states);
        Ok(())
    }
}

#[tauri::command]
fn reveal_startup_open_log(app: tauri::AppHandle) -> Result<String, error::AppError> {
    use tauri_plugin_opener::OpenerExt;

    append_startup_log(Some(&app), "reveal_startup_open_log");
    let path = startup_log_path(Some(&app));
    let path = path.to_string_lossy().to_string();
    app.opener()
        .reveal_item_in_dir(path.clone())
        .map_err(|error| error::AppError::Native(error.to_string()))?;
    Ok(path)
}

fn supported_open_path(path: &Path) -> bool {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase);

    match extension.as_deref() {
        Some("md" | "markdown" | "txt") => true,
        Some(ext) => crate::commands::workspace::is_code_extension(ext),
        None => {
            // 无扩展名的特殊文件名（Makefile / Dockerfile 等）
            let file_name = path
                .file_name()
                .and_then(|value| value.to_str())
                .map(|value| value.to_ascii_lowercase())
                .unwrap_or_default();
            matches!(file_name.as_str(), "makefile" | "dockerfile" | "cmakelists.txt")
        }
    }
}

fn startup_log_path(app: Option<&tauri::AppHandle>) -> PathBuf {
    app.and_then(|handle| handle.path().app_log_dir().ok())
        .unwrap_or_else(std::env::temp_dir)
        .join("startup-open.log")
}

fn append_startup_log(app: Option<&tauri::AppHandle>, message: impl AsRef<str>) {
    let path = startup_log_path(app);
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let timestamp_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default();

    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "[{}] {}", timestamp_ms, message.as_ref());
    }
}

fn normalize_open_path(value: &str, cwd: Option<&str>) -> Option<String> {
    if value.starts_with('-') {
        return None;
    }

    let path = PathBuf::from(value);
    if !supported_open_path(&path) {
        return None;
    }

    let path = if path.is_absolute() {
        path
    } else if let Some(cwd) = cwd {
        PathBuf::from(cwd).join(path)
    } else {
        path
    };
    path.to_str().map(|value| value.to_string())
}

fn open_paths_from_args<I, S>(args: I, cwd: Option<&str>) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .filter_map(|arg| normalize_open_path(arg.as_ref(), cwd))
        .collect()
}

fn store_early_open_request(payload: AppOpenPathsPayload) {
    let Ok(mut pending) = EARLY_OPEN_REQUEST.lock() else {
        return;
    };

    if let Some(existing) = pending.as_mut() {
        for path in payload.paths {
            if !existing.paths.iter().any(|existing_path| existing_path == &path) {
                existing.paths.push(path);
            }
        }
        return;
    }

    *pending = Some(payload);
}

fn take_early_open_request() -> Option<AppOpenPathsPayload> {
    EARLY_OPEN_REQUEST.lock().ok().and_then(|mut pending| pending.take())
}

fn dispatch_or_store_open_request(app: &tauri::AppHandle, payload: AppOpenPathsPayload) {
    append_startup_log(
        Some(app),
        format!("dispatch_or_store_open_request: {:?}", payload),
    );

    let has_loaded_window = app
        .try_state::<LoadedWindows>()
        .and_then(|state| state.has_loaded_window().ok())
        .unwrap_or(false);

    if has_loaded_window {
        append_startup_log(Some(app), "frontend loaded, emitting app-open-paths");
        emit_app_open_paths(app, payload);
    } else if let Some(state) = app.try_state::<StartupOpenRequests>() {
        append_startup_log(Some(app), "frontend not loaded, storing startup request");
        let _ = state.replace(payload);
    } else {
        append_startup_log(
            Some(app),
            "startup state not initialized, storing early request",
        );
        store_early_open_request(payload);
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            append_startup_log(
                Some(app),
                format!("single-instance args={:?}, cwd={}", args, cwd),
            );
            let paths = open_paths_from_args(args, Some(&cwd));
            if !paths.is_empty() {
                dispatch_or_store_open_request(
                    app,
                    AppOpenPathsPayload {
                        paths,
                        source: AppOpenSource::SingleInstance,
                    },
                );
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_cli::init())
        // plugin-store 已废弃：全部配置迁移至 ~/.md-writer/（Rust 命令管理）。
        // 保留依赖直至 P2 收尾验证（见 AI-INTEGRATION-v2.md 步骤 21），
        // 此处不再注册插件。
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    StateFlags::SIZE
                        | StateFlags::POSITION
                        | StateFlags::MAXIMIZED
                        | StateFlags::FULLSCREEN,
                )
                .map_label(|label| {
                    if label.starts_with("main-") {
                        "secondary"
                    } else {
                        label
                    }
                })
                .build(),
        )
        .setup(|app| {
            #[cfg(target_os = "macos")]
            macos_drag_drop::set_app_handle(&app.handle());
            app.manage(StartupOpenRequests::default());
            app.manage(WindowOpenRequests::default());
            app.manage(LoadedWindows::default());
            app.manage(crate::state::AiActiveRequests::default());
            app.manage(WorkspaceWatcherState::new(&app.handle())?);
            app.manage(SearchCancelState::default());

            {
                if let Some(payload) = take_early_open_request() {
                    append_startup_log(
                        Some(&app.handle()),
                        format!("setup recovered early open request={:?}", payload),
                    );
                    if let Some(state) = app.try_state::<StartupOpenRequests>() {
                        let _ = state.replace(payload);
                    }
                }

                let raw_args = std::env::args().collect::<Vec<_>>();
                append_startup_log(
                    Some(&app.handle()),
                    format!("setup raw args={:?}", raw_args),
                );

                let raw_paths = open_paths_from_args(raw_args.iter().skip(1), None);
                if !raw_paths.is_empty() {
                    append_startup_log(
                        Some(&app.handle()),
                        format!("startup paths from raw args={:?}", raw_paths),
                    );
                    if let Some(state) = app.try_state::<StartupOpenRequests>() {
                        let _ = state.replace(AppOpenPathsPayload {
                            paths: raw_paths,
                            source: AppOpenSource::Cli,
                        });
                    }
                }

                use tauri_plugin_cli::CliExt;
                if let Ok(matches) = app.cli().matches() {
                    if let Some(file_arg) = matches.args.get("file") {
                        if let Some(file_path) = file_arg.value.as_str() {
                            append_startup_log(
                                Some(&app.handle()),
                                format!("startup cli file arg={}", file_path),
                            );
                            if let Some(file_path) = normalize_open_path(file_path, None) {
                                if let Some(state) = app.try_state::<StartupOpenRequests>() {
                                    let _ = state.replace(AppOpenPathsPayload {
                                        paths: vec![file_path],
                                        source: AppOpenSource::Cli,
                                    });
                                }
                            } else if let Some(state) = app.try_state::<StartupOpenRequests>() {
                                let _ = state.replace(AppOpenPathsPayload {
                                    paths: vec![file_path.to_string()],
                                    source: AppOpenSource::Cli,
                                });
                            };
                        }
                    }
                }
            }

            // 仅 macOS 使用系统级原生菜单栏（菜单显示在系统顶部菜单条）。
            // Windows/Linux 关闭原生窗口装饰（set_decorations(false)），改用自定义
            // TitleBar.vue 作为唯一顶栏：内含 HTML 菜单 + 居中文件名 + 面板切换图标
            // 按钮 + 窗口控制按钮。避免「原生菜单 + 自定义标题栏」叠加出现的重复一行。
            #[cfg(target_os = "macos")]
            {
                menu::setup_menu(&app.handle(), &HashMap::new()).map_err(error::AppError::from)?;
                menu::attach_menu_events(&app.handle());
            }

            // 诊断通道：table-cell-caret 插件经 Tauri 事件把 WKWebView 内的
            // 选区形态发到这里（macOS WKWebView 的 console.log 不会进终端）。
            {
                let app_handle = app.handle();
                let _ = app_handle.listen("table-caret-diag", move |event| {
                    println!("[table-cell-caret] {}", event.payload());
                });
            }

            if let Some(main_window) = app.get_webview_window("main") {
                #[cfg(any(target_os = "windows", target_os = "linux"))]
                main_window
                    .set_decorations(false)
                    .map_err(error::AppError::from)?;

                #[cfg(target_os = "macos")]
                {
                    apply_macos_window_background(&main_window, "#ffffff")?;
                    // 分流 WKWebView 的拖放：文件拖入发事件，应用内 HTML5 拖放仍走原生实现。
                    if let Err(error) =
                        main_window.with_webview(|webview| macos_drag_drop::install(&webview, "main"))
                    {
                        eprintln!("[drag-drop] failed to install macOS drag-drop split: {error}");
                    }
                }

                #[cfg(debug_assertions)]
                if std::env::var_os("MARKDOWN_ED_OPEN_DEVTOOLS").is_some() {
                    main_window.open_devtools();
                }

                attach_close_interceptor(&main_window);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_document,
            save_document,
            list_document_history,
            read_document_history,
            restore_document_history,
            delete_document_history,
            clear_document_history,
            list_workspace_entries,
            create_workspace_entry,
            rename_workspace_entry,
            move_workspace_entry,
            trash_workspace_entry,
            watch_workspace,
            unwatch_workspace,
            search_workspace,
            cancel_search,
            scan_workspace_links,
            read_text_file,
            write_text_file,
            write_binary_file,
            import_document_image,
            save_document_image,
            resolve_document_image_path,
            authorize_image_asset,
            fetch_remote_image,
            read_local_image_data_url,
            open_editor_window,
            consume_window_open_request,
            consume_startup_open_request,
            notify_frontend_ready,
            refresh_native_menu_shortcuts,
            sync_table_menu_state,
            reveal_startup_open_log,
            reveal_in_finder,
            set_window_background_color,
            list_system_fonts,
            check_update,
            read_app_settings_command,
            write_app_settings_command,
            read_app_history_command,
            write_app_history_command,
            read_session,
            write_session,
            clear_session,
            ai_chat,
            ai_cancel_chat,
            ai_check_config,
            ai_list_models,
            ai_complete,
            ai_list_provider_presets,
            read_ai_config,
            write_ai_config,
            ai_save_session,
            ai_load_session,
            ai_list_sessions,
            ai_delete_session,
            ai_record_usage,
            ai_get_usage,
            ai_get_cached_models,
            ai_get_cached_models_fetched_at,
            ai_get_usage_summary,
            ai_export_usage_csv,
            ai_run_tool,
            ai_get_sessions_stats,
            ai_cleanup_sessions,
            imagebed_list_presets,
            read_imagebed_config,
            write_imagebed_config,
            imagebed_delete_provider,
            imagebed_test_upload,
            imagebed_upload,
            imagebed_delete,
            imagebed_list_records,
            imagebed_read_file_as_base64,
            imagebed_save_credential,
            imagebed_credential_present,
            imagebed_fetch_image,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app_handle, event| {
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = &event {
                append_startup_log(
                    Some(app_handle),
                    format!("RunEvent::Opened urls={:?}", urls),
                );
                let paths = urls
                    .iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .filter_map(|path| path.to_str().map(|value| value.to_string()))
                    .collect::<Vec<_>>();

                if !paths.is_empty() {
                    dispatch_or_store_open_request(
                        app_handle,
                        AppOpenPathsPayload {
                            paths,
                            source: AppOpenSource::OsOpen,
                        },
                    );
                }
            }
        });
}
