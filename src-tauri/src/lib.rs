// src-tauri/src/lib.rs
use tauri::Manager;
use tauri_plugin_log::Builder;
use tauri_plugin_log::Target;
use tauri_plugin_log::TargetKind;
use tauri_plugin_window_state::StateFlags;

mod commands;
mod utils;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(debug_assertions)]
            {
                if let Some(main) = app.get_webview_window("main") {
                    main.show().ok();
                }
                if let Some(updater_win) = app.get_webview_window("updater") {
                    updater_win.close().ok();
                }
            }
            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            Builder::new()
                .level(log::LevelFilter::Info)
                .level_for(
                    "tao::platform_impl::platform::event_loop::runner",
                    log::LevelFilter::Error,
                )
                .target(Target::new(TargetKind::Folder {
                    path: utils::get_install_dir().join("logs"),
                    file_name: Some("updater".into()),
                }))
                .build(),
        )
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    StateFlags::SIZE
                        | StateFlags::POSITION
                        | StateFlags::MAXIMIZED,
                )
                .with_filter(|label| label == "main")
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            commands::data::load_owned,
            commands::data::save_owned,
            commands::data::load_custom_drops,
            commands::data::save_custom_drops,
            commands::data::fetch_image_base64,
            commands::data::fetch_json,
            commands::data::get_data_path,
            commands::data::load_primes_image_cache,
            commands::data::save_primes_image_cache,
            commands::data::load_mastery_image_cache,
            commands::data::save_mastery_image_cache,
            commands::data::load_mastery_data_cache,
            commands::data::save_mastery_data_cache,
            commands::data::load_wm_map_cache,
            commands::data::save_wm_map_cache,
            commands::data::load_resurgence_cache,
            commands::data::save_resurgence_cache,
            commands::tasks::load_tasks_cache,
            commands::tasks::save_tasks_cache,
            commands::updater::check_for_updates,
            commands::market::fetch_market_orders_stream,
            commands::oauth::start_oauth_listener,  // NEW
            utils::js_log,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
