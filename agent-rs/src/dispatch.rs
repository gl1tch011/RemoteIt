// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
//! Unified command dispatcher shared by the WAN WebSocket relay client and HTTP API.

use crate::state::AppState;
use crate::system_control::{DrawCommand, MouseCommand};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde_json::{json, Value};
use std::collections::HashMap;
use url::Url;

fn parse_path_and_query(raw_path: &str) -> (String, HashMap<String, String>) {
    let full = format!("http://localhost{}", if raw_path.starts_with('/') { raw_path.to_string() } else { format!("/{}", raw_path) });
    if let Ok(parsed) = Url::parse(&full) {
        let path = parsed.path().to_string();
        let mut qs = HashMap::new();
        for (k, v) in parsed.query_pairs() {
            qs.entry(k.into_owned()).or_insert_with(|| v.into_owned());
        }
        (path, qs)
    } else {
        (raw_path.to_string(), HashMap::new())
    }
}

pub fn dispatch_command(
    state: &AppState,
    method: &str,
    raw_path: &str,
    body: Option<&Value>,
) -> (u16, Value) {
    let (path, qs) = parse_path_and_query(raw_path);
    let m = method.to_uppercase();
    let empty_obj = json!({});
    let payload = body.filter(|v| v.is_object()).unwrap_or(&empty_obj);
    let ctrl = &state.controller;

    match (m.as_str(), path.as_str()) {
        ("GET", "/api/status") => (200, ctrl.get_status()),
        ("GET", "/api/apps") => (200, json!({"apps": ctrl.list_apps()})),
        ("GET", "/api/apps/installed") => {
            let refresh = qs
                .get("refresh")
                .map(|v| matches!(v.to_lowercase().as_str(), "1" | "true" | "yes"))
                .unwrap_or(false);
            (200, json!({"apps": ctrl.list_installed_apps(refresh)}))
        }
        ("POST", "/api/volume") => {
            let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("up");
            let value = payload.get("value").and_then(|v| v.as_i64()).map(|v| v as i32);
            let step = payload.get("step").and_then(|v| v.as_i64()).unwrap_or(10) as i32;
            match ctrl.set_volume(action, value, step) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("POST", "/api/media") => {
            let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("play_pause");
            match ctrl.media_control(action) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("POST", "/api/open-url") => {
            let url = payload
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("https://www.google.com");
            match ctrl.open_url(url) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("POST", "/api/open-google") => {
            let q = qs
                .get("query")
                .map(|s| s.as_str())
                .or_else(|| payload.get("query").and_then(|v| v.as_str()))
                .unwrap_or("https://www.google.com");
            match ctrl.open_url(q) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("POST", "/api/open-app") => {
            let app_id = payload.get("app_id").and_then(|v| v.as_str()).unwrap_or("");
            match ctrl.open_app(app_id) {
                Ok(v) => (200, v),
                Err((code, msg)) => (code, json!({"detail": msg})),
            }
        }
        ("POST", "/api/power") => {
            let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("lock");
            match ctrl.execute_power(action) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("GET", "/api/power/timer") => (200, ctrl.get_power_timer()),
        ("POST", "/api/power/timer") => {
            let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("shutdown");
            let seconds = payload.get("seconds").and_then(|v| v.as_i64()).unwrap_or(900);
            match ctrl.schedule_power_timer(action, seconds) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("DELETE", "/api/power/timer") => (200, ctrl.cancel_power_timer()),
        ("GET", "/api/screen") => {
            let q_mode = qs.get("q").map(|s| s.to_lowercase()).unwrap_or_else(|| "balanced".into());
            let (mw, qual) = match q_mode.as_str() {
                "fast" => (640u32, 38u8),
                "hd" => (1440u32, 76u8),
                _ => (960u32, 52u8),
            };
            match ctrl.capture_screen_jpeg(mw, qual) {
                Some(bytes) => (
                    200,
                    json!({
                        "content_type": "image/jpeg",
                        "image_base64": B64.encode(bytes),
                    }),
                ),
                None => (503, json!({"detail": "Screen capture unavailable on this machine"})),
            }
        }
        ("GET", "/api/webcam") => {
            let idx = qs.get("index").and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
            match ctrl.capture_webcam_jpeg(idx, 640, 52) {
                Some(bytes) => (
                    200,
                    json!({
                        "content_type": "image/jpeg",
                        "image_base64": B64.encode(bytes),
                    }),
                ),
                None => (503, json!({"detail": "Webcam unavailable on this machine"})),
            }
        }
        ("GET", "/api/logs") => {
            let limit = qs.get("limit").and_then(|s| s.parse::<usize>().ok()).unwrap_or(50);
            (200, json!({"logs": state.get_logs(limit)}))
        }
        ("DELETE", "/api/logs") => {
            state.clear_logs();
            (200, json!({"cleared": true}))
        }
        ("POST", "/api/mouse") => {
            let cmd = MouseCommand {
                action: payload.get("action").and_then(|v| v.as_str()).unwrap_or("click"),
                dx: payload.get("dx").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
                dy: payload.get("dy").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
                x: payload.get("x").and_then(|v| v.as_f64()),
                y: payload.get("y").and_then(|v| v.as_f64()),
                button: payload.get("button").and_then(|v| v.as_str()).unwrap_or("left"),
                delta: payload.get("delta").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
            };
            (200, ctrl.mouse_control(cmd))
        }
        ("POST", "/api/keyboard") => {
            let text = payload.get("text").and_then(|v| v.as_str());
            let key = payload.get("key").and_then(|v| v.as_str());
            let press_enter = payload.get("press_enter").and_then(|v| v.as_bool()).unwrap_or(false);
            (200, ctrl.keyboard_control(text, key, press_enter))
        }
        ("GET", "/api/clipboard") => (200, ctrl.get_clipboard()),
        ("POST", "/api/clipboard") => {
            let text = payload.get("text").and_then(|v| v.as_str()).unwrap_or("");
            (200, ctrl.set_clipboard(text))
        }
        ("POST", "/api/upload") => {
            let filename = payload.get("filename").and_then(|v| v.as_str()).unwrap_or("file.bin");
            let data_b64 = payload.get("data_base64").and_then(|v| v.as_str()).unwrap_or("");
            let open_after = payload.get("open_after").and_then(|v| v.as_bool()).unwrap_or(false);
            let target_dir = payload.get("target_dir").and_then(|v| v.as_str());
            match ctrl.save_uploaded_file(filename, data_b64, open_after, target_dir) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("POST", "/api/upload/chunk") => {
            let upload_id = payload.get("upload_id").and_then(|v| v.as_str()).unwrap_or("");
            let filename = payload.get("filename").and_then(|v| v.as_str()).unwrap_or("file.bin");
            let chunk_index = payload.get("chunk_index").and_then(|v| v.as_i64()).unwrap_or(-1);
            let total_chunks = payload.get("total_chunks").and_then(|v| v.as_i64()).unwrap_or(0);
            let data_b64 = payload.get("data_base64").and_then(|v| v.as_str()).unwrap_or("");
            let open_after = payload.get("open_after").and_then(|v| v.as_bool()).unwrap_or(false);
            let target_dir = payload.get("target_dir").and_then(|v| v.as_str());
            match ctrl.save_upload_chunk(upload_id, filename, chunk_index, total_chunks, data_b64, open_after, target_dir) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("POST", "/api/brightness") => {
            let level = payload.get("level").and_then(|v| v.as_i64()).unwrap_or(70) as i32;
            (200, ctrl.set_brightness(level))
        }
        ("GET", "/api/windows") => (200, json!({"windows": ctrl.list_windows()})),
        ("POST", "/api/windows/action") => {
            let hwnd = payload.get("hwnd").and_then(|v| v.as_i64()).unwrap_or(0);
            let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("focus");
            match ctrl.window_action(hwnd, action) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("POST", "/api/scene") => {
            let scene = payload.get("scene").and_then(|v| v.as_str()).unwrap_or("");
            (200, ctrl.run_scene(scene))
        }
        ("GET", "/api/now-playing") => (200, ctrl.get_now_playing()),
        ("POST", "/api/present") => {
            let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("next");
            (200, ctrl.present_control(action))
        }
        ("POST", "/api/toast") => {
            let message = payload.get("message").and_then(|v| v.as_str()).unwrap_or("");
            let duration = payload.get("duration").and_then(|v| v.as_f64()).unwrap_or(5.0);
            match ctrl.beam_toast(message, duration) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("POST", "/api/laser") => {
            let active = payload.get("active").and_then(|v| v.as_bool()).unwrap_or(false);
            let x = payload.get("x").and_then(|v| v.as_f64());
            let y = payload.get("y").and_then(|v| v.as_f64());
            let color = payload.get("color").and_then(|v| v.as_str()).unwrap_or("#FF3B5C");
            (200, ctrl.set_laser(active, x, y, color))
        }
        ("POST", "/api/blackout") => {
            let active = payload.get("active").and_then(|v| v.as_bool()).unwrap_or(false);
            (200, ctrl.set_blackout(active))
        }
        ("GET", "/api/mixer") => (200, json!({"apps": ctrl.get_mixer()})),
        ("POST", "/api/mixer") => {
            let pid = payload.get("pid").and_then(|v| v.as_i64()).unwrap_or(0);
            let volume = payload.get("volume").and_then(|v| v.as_i64()).map(|v| v as i32);
            let muted = payload.get("muted").and_then(|v| v.as_bool());
            (200, ctrl.set_app_volume(pid, volume, muted))
        }
        ("GET", "/api/audio-devices") => (200, json!({"devices": ctrl.list_audio_devices()})),
        ("POST", "/api/audio-devices") => {
            let id = payload.get("id").and_then(|v| v.as_str()).unwrap_or("");
            match ctrl.set_audio_device(id) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("GET", "/api/monitors") => (
            200,
            json!({"monitors": ctrl.list_monitors(), "active": ctrl.get_monitor_index()}),
        ),
        ("POST", "/api/monitors") => {
            let index = payload.get("index").and_then(|v| v.as_i64()).unwrap_or(1) as usize;
            (200, ctrl.set_monitor(index))
        }
        ("POST", "/api/draw") => {
            let cmd = DrawCommand {
                action: payload.get("action").and_then(|v| v.as_str()).unwrap_or("clear"),
                x0: payload.get("x0").and_then(|v| v.as_f64()).unwrap_or(0.0),
                y0: payload.get("y0").and_then(|v| v.as_f64()).unwrap_or(0.0),
                x1: payload.get("x1").and_then(|v| v.as_f64()).unwrap_or(0.0),
                y1: payload.get("y1").and_then(|v| v.as_f64()).unwrap_or(0.0),
                color: payload.get("color").and_then(|v| v.as_str()).unwrap_or("#76DCB4"),
                width: payload.get("width").and_then(|v| v.as_i64()).unwrap_or(4) as i32,
            };
            match ctrl.draw_control(cmd) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("POST", "/api/pomodoro") => {
            let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("stop");
            let minutes = payload.get("minutes").and_then(|v| v.as_i64()).unwrap_or(25) as i32;
            let label = payload.get("label").and_then(|v| v.as_str()).unwrap_or("FOCUS");
            match ctrl.pomodoro_control(action, minutes, label) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("GET", "/api/shared-file") => (200, ctrl.get_shared_file_meta()),
        ("GET", "/api/shared-file/download") => match ctrl.get_shared_file_data() {
            Some(v) => (200, v),
            None => (404, json!({"detail": "No file currently shared"})),
        },
        ("GET", "/api/shared-file/chunk") => {
            let offset = qs.get("offset").and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
            let length = qs
                .get("length")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(4 * 1024 * 1024);
            match ctrl.get_shared_file_chunk(offset, length) {
                Some(v) => (200, v),
                None => (404, json!({"detail": "No file currently shared"})),
            }
        }
        ("DELETE", "/api/shared-file") => (200, ctrl.clear_shared_file()),
        ("GET", "/api/files/roots") => (200, ctrl.get_file_roots()),
        ("GET", "/api/files/list") => {
            let dir_path = qs.get("path").map(|s| s.as_str()).unwrap_or("");
            let q = qs.get("q").map(|s| s.as_str()).unwrap_or("");
            let show_hidden = qs
                .get("show_hidden")
                .map(|s| matches!(s.to_lowercase().as_str(), "1" | "true" | "yes"))
                .unwrap_or(false);
            let limit = qs.get("limit").and_then(|s| s.parse::<usize>().ok()).unwrap_or(500);
            match ctrl.list_directory(dir_path, q, show_hidden, limit) {
                Ok(v) => (200, v),
                Err((code, msg)) => (code, json!({"detail": msg})),
            }
        }
        ("GET", "/api/files/chunk") => {
            let file_path = qs.get("path").map(|s| s.as_str()).unwrap_or("");
            let offset = qs.get("offset").and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
            let length = qs
                .get("length")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(2 * 1024 * 1024);
            match ctrl.read_file_chunk(file_path, offset, length) {
                Ok(v) => (200, v),
                Err((code, msg)) => (code, json!({"detail": msg})),
            }
        }
        ("POST", "/api/files/open") => {
            let path_s = payload.get("path").and_then(|v| v.as_str()).unwrap_or("");
            match ctrl.open_file_path(path_s) {
                Ok(v) => (200, v),
                Err((code, msg)) => (code, json!({"detail": msg})),
            }
        }
        ("POST", "/api/files/mkdir") => {
            let parent_s = payload.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let name_s = payload.get("name").and_then(|v| v.as_str()).unwrap_or("");
            match ctrl.create_directory(parent_s, name_s) {
                Ok(v) => (200, v),
                Err((code, msg)) => (code, json!({"detail": msg})),
            }
        }
        ("POST", "/api/files/rename") => {
            let path_s = payload.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let new_name = payload.get("new_name").and_then(|v| v.as_str()).unwrap_or("");
            match ctrl.rename_file_path(path_s, new_name) {
                Ok(v) => (200, v),
                Err((code, msg)) => (code, json!({"detail": msg})),
            }
        }
        ("POST", "/api/files/delete") => {
            let path_s = payload.get("path").and_then(|v| v.as_str()).unwrap_or("");
            match ctrl.delete_file_path(path_s) {
                Ok(v) => (200, v),
                Err((code, msg)) => (code, json!({"detail": msg})),
            }
        }
        ("POST", "/api/wol") => {
            let mac = payload.get("mac").and_then(|v| v.as_str()).unwrap_or("");
            match ctrl.send_wol(mac) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        ("POST", "/api/system") => {
            let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("");
            let st = payload.get("state").and_then(|v| v.as_str()).unwrap_or("toggle");
            match ctrl.system_action(action, st) {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"detail": e})),
            }
        }
        _ => (404, json!({"detail": format!("Unknown endpoint {} {}", m, path)})),
    }
}
