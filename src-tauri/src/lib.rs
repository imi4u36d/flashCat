// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

mod audio;
mod browser;
mod chat;
mod commands;
mod control;
mod downloads;
mod engine;
mod fullscreen;
mod gateway;
mod hashing;
mod hub;
mod images;
mod learning;
mod logs;
mod memory;
mod metrics;
mod missions;
mod models;
mod packs;
mod paths;
mod permissions;
mod personas;
mod plugins;
mod settings;
mod sharing;
mod skills;
mod state;
mod text_tools;
mod toolbox;
mod tools;
mod tts;
mod upstream;
mod videos;
mod voices;
mod websearch;
mod workspaces;

use std::sync::Arc;

use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};

use crate::paths::Paths;
use crate::state::AppState;

/// `kill` from an installer (or a crash) never runs Tauri's exit event, and
/// engines live in their own process group, so they would survive their parent
/// and be adopted as a second copy by the next launch. Route SIGTERM/SIGINT
/// through the same stop path as the tray menu.
fn install_termination_cleanup(state: Arc<AppState>) {
    tauri::async_runtime::spawn(async move {
        use tokio::signal::unix::{signal, SignalKind};
        let (Ok(mut terminate), Ok(mut interrupt)) = (
            signal(SignalKind::terminate()),
            signal(SignalKind::interrupt()),
        ) else {
            return;
        };
        tokio::select! {
            _ = terminate.recv() => {}
            _ = interrupt.recv() => {}
        }
        state.log_line("app", "info", "收到退出信号，先停止引擎");
        state.runtime.kill_all_now(&state);
        std::process::exit(0);
    });
}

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
                    if state.runtime.engine_running(&engine) {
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
                state.runtime.kill_all_now(&state);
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
            // Before the gateway or the UI can ask for an engine: attach to one
            // that outlived the previous app, or stop leftovers, so this launch
            // never stacks a second server on a new port.
            state.runtime.reconcile(&state);
            install_termination_cleanup(state.clone());
            let port = state.settings.read().value.gateway_port;
            gateway::spawn(state.clone(), port);
            control::spawn(state.clone());
            state.missions.clone().spawn_scheduler(&state);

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
            commands::omlx_model_settings,
            commands::update_omlx_model_settings,
            commands::reset_omlx_model_settings,
            commands::model_settings_fields,
            commands::update_model_settings,
            commands::reset_model_settings,
            commands::engine_recommendations,
            commands::set_default_engine,
            commands::set_image_model,
            commands::synthesize_speech,
            commands::play_speech,
            commands::stop_speech,
            commands::models,
            commands::all_models,
            commands::delete_model,
            commands::draft_options,
            commands::set_draft_assignment,
            commands::download_model,
            commands::download_shared_model,
            commands::repo_installs,
            commands::delete_shared_model,
            commands::shared_models,
            commands::download_tasks,
            commands::pause_download,
            commands::resume_download,
            commands::cancel_download,
            commands::remove_download,
            commands::metrics,
            commands::engine_throughput,
            commands::chat_snapshot,
            commands::new_chat,
            commands::open_chat,
            commands::delete_chat,
            commands::rename_chat,
            commands::pin_chat,
            commands::move_chat,
            commands::set_chat_persona,
            commands::set_chat_voice,
            commands::set_chat_memory,
            commands::set_chat_permission,
            commands::clear_chat,
            commands::send_message,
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
            commands::memories,
            commands::add_memory,
            commands::update_memory,
            commands::delete_memory,
            commands::clear_memories,
            commands::export_memories,
            commands::import_memories,
            commands::extract_thread_memories,
            commands::personas,
            commands::create_persona,
            commands::update_persona,
            commands::duplicate_persona,
            commands::delete_persona,
            commands::restore_builtin_personas,
            commands::reset_persona,
            commands::voices,
            commands::create_voice,
            commands::update_voice,
            commands::duplicate_voice,
            commands::delete_voice,
            commands::restore_builtin_voices,
            commands::reset_voice,
            commands::select_voice,
            commands::save_identity_image,
            commands::set_identity_reference,
            commands::generate_identity_portrait,
            browser::browser_open,
            browser::browser_set_bounds,
            browser::browser_visible,
            browser::browser_state,
            browser::browser_action,
            browser::browser_close,
            commands::mission_list,
            commands::mission_get,
            commands::mission_start,
            commands::mission_wander,
            commands::mission_pause,
            commands::mission_resume,
            commands::mission_stop,
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::Focused(true) => {
                        if let Some(wv) = window.app_handle().get_webview_window("main") {
                            fullscreen::on_focus_gained(&wv);
                        }
                    }
                    // 红色红绿灯只隐藏主窗口收进托盘：应用驻留后台，引擎与网关
                    // 继续运行。真正退出只走托盘「退出」、Cmd+Q、SIGTERM/SIGINT
                    // 或 CLI quit，那条路径才停引擎。
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    _ => {}
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building flashCat");

    app.run(|app_handle, event| {
        match event {
            // 点 Dock 图标唤回应用：窗口收进托盘后没有可见窗口，这里重新显示。
            tauri::RunEvent::Reopen { .. } => {
                if let Some(window) = app_handle.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
                if let Some(state) = app_handle.try_state::<Arc<AppState>>() {
                    state.tts_player.stop(&state);
                    state.runtime.kill_all_now(&state);
                }
            }
            _ => {}
        }
    });
}
