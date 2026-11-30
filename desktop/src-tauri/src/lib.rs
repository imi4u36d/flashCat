// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

mod chat;
mod commands;
mod control;
mod downloads;
mod engine;
mod gateway;
mod logs;
mod metrics;
mod models;
mod paths;
mod plugins;
mod settings;
mod state;
mod workspaces;

use std::sync::Arc;

use tauri::Manager;

use crate::paths::Paths;
use crate::state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let paths = Paths::discover();
            let _ = paths.ensure();
            let state = AppState::new(app.handle().clone(), paths);
            app.manage(state.clone());

            state.log_line(
                "app",
                "info",
                &format!("flashCat desktop {} 启动", env!("CARGO_PKG_VERSION")),
            );
            let port = state.settings.read().value.gateway_port;
            gateway::spawn(state.clone(), port);
            control::spawn(state.clone());

            let auto = state.engine_launch_candidates();
            if !auto.is_empty() {
                let state = state.clone();
                tauri::async_runtime::spawn(async move {
                    for (engine, model) in auto {
                        if let Err(error) = state.runtime.start(&state, &engine, model).await {
                            state.log_line(
                                "app",
                                "warning",
                                &format!("自动启动 {engine} 失败：{error}"),
                            );
                        }
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::log_js,
            commands::bootstrap,
            commands::refresh,
            commands::app_info,
            commands::hardware_info,
            commands::update_settings,
            commands::engines,
            commands::refresh_packs,
            commands::start_engine,
            commands::stop_engine,
            commands::restart_engine,
            commands::activate_engine,
            commands::switch_model,
            commands::update_engine_config,
            commands::set_engine_tuning,
            commands::engine_recommendations,
            commands::set_default_engine,
            commands::models,
            commands::all_models,
            commands::delete_model,
            commands::download_model,
            commands::download_tasks,
            commands::pause_download,
            commands::resume_download,
            commands::cancel_download,
            commands::remove_download,
            commands::metrics,
            commands::chat_snapshot,
            commands::new_chat,
            commands::open_chat,
            commands::delete_chat,
            commands::rename_chat,
            commands::pin_chat,
            commands::move_chat,
            commands::clear_chat,
            commands::send_message,
            commands::stop_message,
            commands::logs,
            commands::clear_logs,
            commands::plugins,
            commands::toggle_plugin,
            commands::remove_plugin,
            commands::restore_plugin,
            commands::rescan_plugins,
            commands::removed_plugins,
            commands::workspaces,
            commands::add_workspace,
            commands::choose_workspace,
            commands::remove_workspace,
            commands::pin_workspace,
            commands::gateway_info,
            commands::restart_gateway,
            commands::pick_images,
            commands::image_data_url,
            commands::set_launch_at_login,
            commands::open_path,
            commands::reveal_path,
        ])
        .build(tauri::generate_context!())
        .expect("error while building flashCat");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<Arc<AppState>>() {
                state.runtime.kill_all_now();
            }
        }
    });
}
