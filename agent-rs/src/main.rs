// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
//! RemoteIt Desktop Agent — Native Rust entry point.

#![cfg_attr(all(target_os = "windows", feature = "gui"), windows_subsystem = "windows")]

mod api;
mod dispatch;
mod e2ee;
#[cfg(feature = "gui")]
mod gui;
mod network;
mod relay;
mod state;
mod system_control;

#[cfg(test)]
mod tests;

use crate::api::build_router;
use crate::network::get_lan_ip;
use crate::relay::spawn_relay_task;
use crate::state::{AppState, APP_VERSION, DEFAULT_RELAY_URL};
use crate::system_control::SystemController;
use std::net::SocketAddr;
use std::sync::Arc;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let headless = args.iter().any(|a| a == "--headless") || !cfg!(feature = "gui");

    let port: u16 = std::env::var("REMOTEIT_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8765);

    let pin = std::env::var("REMOTEIT_PIN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(AppState::generate_pin);

    let relay_env = std::env::var("REMOTEIT_RELAY_URL")
        .unwrap_or_else(|_| DEFAULT_RELAY_URL.to_string())
        .trim()
        .to_string();
    let relay_url = if matches!(relay_env.to_lowercase().as_str(), "off" | "none" | "false" | "0" | "") {
        String::new()
    } else {
        relay_env
    };

    let controller = Arc::new(SystemController::new(None));
    let state = Arc::new(AppState::new(controller, pin.clone(), port, relay_url.clone()));

    let lan_ip = get_lan_ip();
    println!("========================================================");
    println!("  RemoteIt Desktop Agent (Rust) v{}", APP_VERSION);
    if !relay_url.is_empty() {
        println!("  WAN Control : https://remoteit.app");
    }
    println!("  LAN Control : http://{}:{}", lan_ip, port);
    println!("  Pairing Code: {}", AppState::format_code(&pin));
    println!("  Keep this running while controlling your PC.");
    println!("========================================================");

    let state_bg = Arc::clone(&state);
    let server_handle = std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("Failed to build Tokio runtime");
        rt.block_on(async move {
            spawn_relay_task(Arc::clone(&state_bg));
            let router = build_router(Arc::clone(&state_bg));
            let addr = SocketAddr::from(([0, 0, 0, 0], port));
            match tokio::net::TcpListener::bind(addr).await {
                Ok(listener) => {
                    if let Err(err) = axum::serve(
                        listener,
                        router.into_make_service_with_connect_info::<SocketAddr>(),
                    )
                    .await
                    {
                        eprintln!("[Error] HTTP server failed: {}", err);
                    }
                }
                Err(err) => {
                    eprintln!("[Error] Failed to bind port {}: {}", port, err);
                }
            }
        });
    });

    #[cfg(feature = "gui")]
    if !headless {
        if let Err(err) = gui::run_gui(Arc::clone(&state)) {
            eprintln!("[GUI] Failed to launch native window ({}); falling back to headless mode.", err);
            let _ = server_handle.join();
        }
        return;
    }

    let _ = server_handle.join();
}
