pub mod ai;
pub mod config;
pub mod document;
pub mod fonts;
pub mod history;
pub mod image;
pub mod imagebed;
pub mod links;
pub mod search;
pub mod session;
pub mod updater;
pub mod workspace;
pub mod window;

pub use ai::{
    ai_cancel_chat, ai_check_config, ai_chat, ai_cleanup_sessions, ai_complete, ai_delete_session,
    ai_export_usage_csv, ai_get_cached_models, ai_get_cached_models_fetched_at, ai_get_sessions_stats,
    ai_get_usage, ai_get_usage_summary, ai_list_models, ai_list_provider_presets, ai_list_sessions,
    ai_load_session, ai_record_usage, ai_run_tool, ai_save_session, read_ai_config,
    write_ai_config,
};
pub use config::{
    read_app_history_command, read_app_settings_command, write_app_history_command,
    write_app_settings_command,
};
pub use document::{
    authorize_image_asset, import_document_image, open_document, resolve_document_image_path,
    save_document, save_document_image,
};
pub use history::{
    clear_document_history, delete_document_history, list_document_history,
    read_document_history, restore_document_history,
};
pub use image::{fetch_remote_image, read_local_image_data_url};
pub use imagebed::{
    imagebed_credential_present, imagebed_delete, imagebed_delete_provider,
    imagebed_fetch_image, imagebed_list_presets, imagebed_list_records,
    imagebed_read_file_as_base64, imagebed_save_credential, imagebed_test_upload, imagebed_upload,
    read_imagebed_config, write_imagebed_config,
};
pub use links::scan_workspace_links;
pub use search::{cancel_search, search_workspace};
pub use session::{clear_session, read_session, write_session};
pub use updater::check_update;
pub use workspace::{
    create_workspace_entry, list_workspace_entries, move_workspace_entry, read_text_file,
    rename_workspace_entry, trash_workspace_entry, unwatch_workspace, watch_workspace,
    write_binary_file, write_text_file,
};
pub use window::{
    apply_macos_window_background, attach_close_interceptor, consume_window_open_request,
    open_editor_window, reveal_in_finder, set_window_background_color,
};
pub use fonts::list_system_fonts;
