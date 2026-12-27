// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
//! Axum HTTP LAN server with PIN authentication, rate limiting, CORS, security headers, and static Web UI.

use crate::dispatch::dispatch_command;
use crate::state::{AppState, APP_VERSION};
use axum::{
    body::Body,
    extract::{ConnectInfo, Request, State},
    http::{header, HeaderName, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{any, get, post},
    Json, Router,
};
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::Instant;
use tower_http::services::{ServeDir, ServeFile};

fn allowed_origin_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$|^https://(www\.)?remoteit\.app$|^https://remoteit-relay\.cloud\.run$",
        )
        .unwrap()
    })
}

pub fn resolve_web_dir() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("web"));
            if let Some(parent) = dir.parent() {
                candidates.push(parent.join("web"));
                if let Some(grand) = parent.parent() {
                    candidates.push(grand.join("web"));
                }
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("web"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join("web"));
        }
    }
    candidates.into_iter().find(|p| p.is_dir())
}

fn client_ip_from_req(req: &Request) -> String {
    req.extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ci| ci.0.ip().to_string())
        .unwrap_or_else(|| "127.0.0.1".to_string())
}

async fn security_cors_and_logging_middleware(
    State(state): State<Arc<AppState>>,
    req: Request,
    next: Next,
) -> Response {
    let start = Instant::now();
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let client_ip = client_ip_from_req(&req);
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let origin_allowed = origin
        .as_deref()
        .map(|o| allowed_origin_re().is_match(o))
        .unwrap_or(false);

    let mut res = if method == Method::OPTIONS {
        Response::builder()
            .status(StatusCode::NO_CONTENT)
            .body(Body::empty())
            .unwrap()
    } else {
        next.run(req).await
    };

    let headers = res.headers_mut();
    headers.entry(HeaderName::from_static("x-content-type-options"))
        .or_insert_with(|| HeaderValue::from_static("nosniff"));
    headers.entry(HeaderName::from_static("x-frame-options"))
        .or_insert_with(|| HeaderValue::from_static("DENY"));
    headers.entry(HeaderName::from_static("referrer-policy"))
        .or_insert_with(|| HeaderValue::from_static("no-referrer"));

    if origin_allowed {
        if let Some(orig) = origin.and_then(|o| HeaderValue::from_str(&o).ok()) {
            headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, orig);
            headers.insert(
                header::ACCESS_CONTROL_ALLOW_METHODS,
                HeaderValue::from_static("GET, POST, DELETE, OPTIONS"),
            );
            headers.insert(
                header::ACCESS_CONTROL_ALLOW_HEADERS,
                HeaderValue::from_static("Content-Type, X-RemoteIt-Pin"),
            );
            headers.insert(header::VARY, HeaderValue::from_static("Origin"));
        }
    }

    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
    if !path.starts_with("/api/logs") && method != Method::OPTIONS {
        state.record_log(method.as_str(), &path, res.status().as_u16(), elapsed_ms, &client_ip);
    }

    res
}

async fn health() -> Json<Value> {
    Json(json!({
        "ok": true,
        "service": "RemoteIt",
        "version": APP_VERSION,
    }))
}

#[derive(Deserialize)]
struct PairRequest {
    code: String,
    device: Option<String>,
}

async fn pair_device(
    State(state): State<Arc<AppState>>,
    req: Request,
) -> Response {
    let ip = client_ip_from_req(&req);
    if let Err((code, msg)) = state.check_lan_rate(&ip) {
        return (StatusCode::from_u16(code).unwrap(), Json(json!({"detail": msg}))).into_response();
    }

    let bytes = match axum::body::to_bytes(req.into_body(), 16 * 1024).await {
        Ok(b) => b,
        Err(_) => return (StatusCode::BAD_REQUEST, Json(json!({"detail": "Invalid body"}))).into_response(),
    };
    let Ok(body) = serde_json::from_slice::<PairRequest>(&bytes) else {
        return (StatusCode::UNPROCESSABLE_ENTITY, Json(json!({"detail": "Invalid pair request"}))).into_response();
    };

    if let Err((code, _)) = state.verify_pin_ct(&body.code) {
        if code == 401 {
            state.record_lan_fail(&ip);
            return (StatusCode::UNAUTHORIZED, Json(json!({"detail": "Incorrect pairing code"}))).into_response();
        }
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"detail": "Pairing code not initialized"}))).into_response();
    }

    state.clear_lan_fail(&ip);
    let dev_name = body
        .device
        .as_deref()
        .map(|s| s.trim().chars().take(48).collect::<String>())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("LAN ({})", ip));
    state.register_lan_device(dev_name);

    let info = state.controller.get_status();
    (
        StatusCode::OK,
        Json(json!({
            "paired": true,
            "hostname": info["hostname"],
            "os": info["os"],
            "version": APP_VERSION,
        })),
    )
        .into_response()
}

fn check_pin_header(state: &AppState, req: &Request) -> Result<(), Response> {
    let ip = client_ip_from_req(req);
    if let Err((code, msg)) = state.check_lan_rate(&ip) {
        return Err((StatusCode::from_u16(code).unwrap(), Json(json!({"detail": msg}))).into_response());
    }
    let submitted = req
        .headers()
        .get("x-remoteit-pin")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    match state.verify_pin_ct(submitted) {
        Ok(()) => {
            state.clear_lan_fail(&ip);
            Ok(())
        }
        Err((401, msg)) => {
            state.record_lan_fail(&ip);
            Err((StatusCode::UNAUTHORIZED, Json(json!({"detail": msg}))).into_response())
        }
        Err((code, msg)) => Err((StatusCode::from_u16(code).unwrap(), Json(json!({"detail": msg}))).into_response()),
    }
}

async fn regenerate_pair_code(State(state): State<Arc<AppState>>, req: Request) -> Response {
    if let Err(resp) = check_pin_header(&state, &req) {
        return resp;
    }
    let code = state.trigger_regenerate();
    let formatted = AppState::format_code(&code);
    if state.relay_enabled {
        Json(json!({"code": code, "formatted": formatted, "rotating": true})).into_response()
    } else {
        Json(json!({"code": code, "formatted": formatted})).into_response()
    }
}

async fn protected_api_handler(State(state): State<Arc<AppState>>, req: Request) -> Response {
    if let Err(resp) = check_pin_header(&state, &req) {
        return resp;
    }

    let method = req.method().as_str().to_string();
    let raw_path = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str().to_string())
        .unwrap_or_else(|| req.uri().path().to_string());
    let path_only = req.uri().path().to_string();

    // Special binary JPEG endpoints for LAN direct browser <img> tags
    if method == "GET" && path_only == "/api/screen" {
        let q_mode = req
            .uri()
            .query()
            .and_then(|q| {
                url::form_urlencoded::parse(q.as_bytes())
                    .find(|(k, _)| k == "q")
                    .map(|(_, v)| v.to_lowercase())
            })
            .unwrap_or_else(|| "balanced".into());
        let (mw, qual) = match q_mode.as_str() {
            "fast" => (640u32, 38u8),
            "hd" => (1440u32, 76u8),
            _ => (960u32, 52u8),
        };
        let ctrl = Arc::clone(&state.controller);
        let frame = tokio::task::spawn_blocking(move || ctrl.capture_screen_jpeg(mw, qual))
            .await
            .ok()
            .flatten();
        return match frame {
            Some(bytes) => Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "image/jpeg")
                .body(Body::from(bytes))
                .unwrap(),
            None => (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({"detail": "Screen capture unavailable in this environment"})),
            )
                .into_response(),
        };
    }

    if method == "GET" && path_only == "/api/webcam" {
        let cam_idx = req
            .uri()
            .query()
            .and_then(|q| {
                url::form_urlencoded::parse(q.as_bytes())
                    .find(|(k, _)| k == "index")
                    .and_then(|(_, v)| v.parse::<u32>().ok())
            })
            .unwrap_or(0);
        let ctrl = Arc::clone(&state.controller);
        let frame = tokio::task::spawn_blocking(move || ctrl.capture_webcam_jpeg(cam_idx, 960, 65))
            .await
            .ok()
            .flatten();
        return match frame {
            Some(bytes) => Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "image/jpeg")
                .body(Body::from(bytes))
                .unwrap(),
            None => (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({"detail": "Webcam unavailable on this machine"})),
            )
                .into_response(),
        };
    }

    // Parse optional JSON body (allow up to 64 MB for chunked/single uploads)
    let body_bytes = match axum::body::to_bytes(req.into_body(), 64 * 1024 * 1024).await {
        Ok(b) => b,
        Err(_) => {
            return (StatusCode::PAYLOAD_TOO_LARGE, Json(json!({"detail": "Payload too large"})))
                .into_response();
        }
    };
    let parsed_body: Option<Value> = if body_bytes.is_empty() {
        None
    } else {
        match serde_json::from_slice(&body_bytes) {
            Ok(v) => Some(v),
            Err(_) => {
                return (StatusCode::BAD_REQUEST, Json(json!({"detail": "Invalid JSON body"})))
                    .into_response();
            }
        }
    };

    let state_exec = Arc::clone(&state);
    let (code, data) = tokio::task::spawn_blocking(move || {
        dispatch_command(&state_exec, &method, &raw_path, parsed_body.as_ref())
    })
    .await
    .unwrap_or_else(|_| (500, json!({"detail": "Internal server error"})));

    (StatusCode::from_u16(code).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), Json(data))
        .into_response()
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let mut app = Router::new()
        .route("/api/health", get(health))
        .route("/api/pair", post(pair_device))
        .route("/api/pair/regenerate", post(regenerate_pair_code))
        .route("/api/{*rest}", any(protected_api_handler));

    if let Some(web_dir) = resolve_web_dir() {
        let privacy = web_dir.join("privacy.html");
        let terms = web_dir.join("terms.html");
        let mobile = web_dir.join("mobile.html");
        if privacy.is_file() {
            app = app.route_service("/privacy", ServeFile::new(privacy));
        }
        if terms.is_file() {
            app = app.route_service("/terms", ServeFile::new(terms));
        }
        if mobile.is_file() {
            app = app.route_service("/remote", ServeFile::new(mobile));
        }
        app = app.fallback_service(ServeDir::new(web_dir).append_index_html_on_directories(true));
    }

    app.layer(middleware::from_fn_with_state(
        Arc::clone(&state),
        security_cors_and_logging_middleware,
    ))
    .with_state(state)
}
