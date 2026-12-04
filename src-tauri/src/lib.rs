// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

mod chat;
mod commands;
mod control;
mod downloads;
mod engine;
mod fullscreen;
mod gateway;
mod hub;
mod images;
mod logs;
mod metrics;
mod models;
mod packs;
mod paths;
mod plugins;
mod settings;
mod sharing;
mod skills;
mod state;
mod text_tools;
mod toolbox;
mod tools;
mod upstream;
mod videos;
mod workspaces;

use std::sync::Arc;

use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};

use crate::paths::Paths;
use crate::state::AppState;

fn install_tray(app: &mut tauri::App, state: Arc<AppState>) {
    let Ok(show) = MenuItemBuilder::with_id("show", "显示 flashCat").build(app) else {
        return;
    };
    let Ok(toggle) = MenuItemBuilder::with_id("toggle", "启动 / 停止默认引擎").build(app)
    else {
        return;
    };
    let Ok(copy) = MenuItemBuilder::with_id("copy", "复制网关地址").build(app) else {
        return;
    };
    let Ok(quit) = MenuItemBuilder::with_id("quit", "退出 flashCat").build(app) else {
        return;
    };
    let Ok(menu) = MenuBuilder::new(app)
        .items(&[&show, &toggle])
        .separator()
        .items(&[&copy, &quit])
        .build()
    else {
        return;
    };
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/128x128.png"))
        .ok()
        .map(|image| image.to_owned());
    let mut builder = TrayIconBuilder::with_id("flashcat-tray")
        .menu(&menu)
        .tooltip("flashCat")
        .show_menu_on_left_click(true);
    if let Some(icon) = icon {
        builder = builder.icon(icon);
    }
    let _ = builder
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "toggle" => {
                let state = state.clone();
                tauri::async_runtime::spawn(async move {
                    let engine = state
                        .config
                        .read()
                        .active_id()
                        .or_else(|| state.config.read().default_id())
                        .unwrap_or_else(|| "splash".into());
                    if state
                        .runtime
                        .view(&engine)
                        .map(|view| view.is_running())
                        .unwrap_or(false)
                    {
                        let _ = state.runtime.stop(&state, &engine).await;
                    } else {
                        let model = state.config.read().config(&engine).last_model;
                        let _ = state.runtime.start(&state, &engine, model).await;
                    }
                });
            }
            "copy" => {
                if let Some(window) = app.get_webview_window("main") {
                    let base = state.gateway.read().base_url.clone();
                    let _ = window.emit("tray://copy-gateway", base);
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "quit" => {
                state.runtime.kill_all_now();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        })
        .build(app);
}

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

            install_tray(app, state.clone());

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
            commands::resolve_tool_approval,
            commands::hub_search,
            commands::hub_repo,
            commands::pack_index,
            commands::pack_tasks,
            commands::check_upstream_updates,
            commands::install_pack,
            commands::cancel_pack_install,
            commands::remove_pack,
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
            commands::draft_options,
            commands::set_draft_assignment,
            commands::download_model,
            commands::download_shared_model,
            commands::delete_shared_model,
            commands::shared_models,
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
            commands::generate_image,
            commands::generate_video,
            commands::stop_message,
            commands::logs,
            commands::clear_logs,
            commands::toolbox_tools,
            commands::update_toolbox_tool,
            commands::create_toolbox_tool,
            commands::toggle_toolbox_tool,
            commands::delete_toolbox_tool,
            commands::restore_toolbox_tools,
            commands::plugins,
            commands::toggle_plugin,
            commands::remove_plugin,
            commands::restore_plugin,
            commands::rescan_plugins,
            commands::removed_plugins,
            commands::skills,
            commands::rescan_skills,
            commands::toggle_skill,
            commands::skill_detail,
            commands::create_skill,
            commands::import_skill,
            commands::remove_skill,
            commands::restore_skill,
            commands::removed_skills,
            commands::workspaces,
            commands::add_workspace,
            commands::choose_workspace,
            commands::remove_workspace,
            commands::pin_workspace,
            commands::gateway_info,
            commands::restart_gateway,
            commands::pick_images,
            commands::image_data_url,
            commands::save_pasted_image,
            commands::paste_image_from_clipboard,
            commands::set_launch_at_login,
            commands::open_path,
            commands::reveal_path,
            commands::fullscreen_mode,
            commands::set_immersive_fullscreen,
            commands::toggle_immersive_fullscreen,
            commands::exit_fullscreen,
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::Focused(true) = event {
                    if let Some(wv) = window.app_handle().get_webview_window("main") {
                        fullscreen::on_focus_gained(&wv);
                    }
                }
            }
        })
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
