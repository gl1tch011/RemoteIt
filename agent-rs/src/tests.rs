// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
//! Comprehensive unit & integration tests mirroring server/test_server.py.

use crate::api::build_router;
use crate::dispatch::dispatch_command;
use crate::e2ee::E2eeSession;
use crate::network::{build_qr_target, has_lan_network, resolve_connection_mode, score_lan_candidates};
use crate::state::AppState;
use crate::system_control::SystemController;
use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use axum::body::Body;
use axum::http::{Request, StatusCode};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use http_body_util::BodyExt;
use p256::{ecdh::EphemeralSecret, elliptic_curve::sec1::ToEncodedPoint, PublicKey};
use rand::rngs::OsRng;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use tower::ServiceExt;

fn test_state() -> Arc<AppState> {
    let ctrl = Arc::new(SystemController::new(Some(true)));
    Arc::new(AppState::new(ctrl, "123456".to_string(), 8765, String::new()))
}

async fn send_req(
    app: &axum::Router,
    method: &str,
    uri: &str,
    pin: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(p) = pin {
        builder = builder.header("X-RemoteIt-Pin", p);
    }
    let req = if let Some(b) = body {
        builder
            .header("Content-Type", "application/json")
            .body(Body::from(b.to_string()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let val = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, val)
}

#[tokio::test]
async fn test_health_is_public() {
    let app = build_router(test_state());
    let (st, body) = send_req(&app, "GET", "/api/health", None, None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(body["ok"], true);
}

#[tokio::test]
async fn test_rejects_missing_or_wrong_pin() {
    let app = build_router(test_state());
    let (st1, _) = send_req(&app, "GET", "/api/status", None, None).await;
    assert_eq!(st1, StatusCode::UNAUTHORIZED);

    let (st2, _) = send_req(&app, "GET", "/api/status", Some("000000"), None).await;
    assert_eq!(st2, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn test_volume_controls() {
    let app = build_router(test_state());
    let (st, r1) = send_req(&app, "POST", "/api/volume", Some("123456"), Some(json!({"action": "set", "value": 40}))).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(r1, json!({"volume": 40, "muted": false}));

    let (_, r2) = send_req(&app, "POST", "/api/volume", Some("123456"), Some(json!({"action": "up", "step": 15}))).await;
    assert_eq!(r2, json!({"volume": 55, "muted": false}));

    let (_, r3) = send_req(&app, "POST", "/api/volume", Some("123456"), Some(json!({"action": "down", "step": 10}))).await;
    assert_eq!(r3, json!({"volume": 45, "muted": false}));

    let (_, r4) = send_req(&app, "POST", "/api/volume", Some("123456"), Some(json!({"action": "mute"}))).await;
    assert_eq!(r4["muted"], true);
}

#[tokio::test]
async fn test_open_google_and_search() {
    let app = build_router(test_state());
    let (st1, r1) = send_req(&app, "POST", "/api/open-google", Some("123456"), None).await;
    assert_eq!(st1, StatusCode::OK);
    assert_eq!(r1["url"], "https://www.google.com");

    let (st2, r2) = send_req(&app, "POST", "/api/open-url", Some("123456"), Some(json!({"url": "weather baku"}))).await;
    assert_eq!(st2, StatusCode::OK);
    assert!(r2["url"].as_str().unwrap().contains("google.com/search?q=weather+baku"));
}

#[tokio::test]
async fn test_apps_and_installed_apps() {
    let state = test_state();
    let app = build_router(Arc::clone(&state));

    let (st, res) = send_req(&app, "GET", "/api/apps", Some("123456"), None).await;
    assert_eq!(st, StatusCode::OK);
    let ids: Vec<&str> = res["apps"].as_array().unwrap().iter().map(|a| a["id"].as_str().unwrap()).collect();
    assert!(ids.contains(&"google"));
    assert!(ids.contains(&"vscode"));

    let (st_ok, launch) = send_req(&app, "POST", "/api/open-app", Some("123456"), Some(json!({"app_id": "google"}))).await;
    assert_eq!(st_ok, StatusCode::OK);
    assert_eq!(launch["opened"], true);

    let (st_404, _) = send_req(&app, "POST", "/api/open-app", Some("123456"), Some(json!({"app_id": "nope"}))).await;
    assert_eq!(st_404, StatusCode::NOT_FOUND);

    let (st_i, res_i) = send_req(&app, "GET", "/api/apps/installed?refresh=1", Some("123456"), None).await;
    assert_eq!(st_i, StatusCode::OK);
    let first_id = res_i["apps"][0]["id"].as_str().unwrap().to_string();
    assert!(first_id.starts_with("inst:"));

    let (d_st, d_val) = dispatch_command(&state, "GET", "/api/apps/installed?refresh=1", None);
    assert_eq!(d_st, 200);
    assert!(d_val["apps"].as_array().unwrap().iter().any(|a| a["id"] == first_id));
}

#[tokio::test]
async fn test_shutdown_timer_lifecycle() {
    let app = build_router(test_state());
    let (st, data) = send_req(
        &app,
        "POST",
        "/api/power/timer",
        Some("123456"),
        Some(json!({"action": "shutdown", "seconds": 120})),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(data["active"], true);
    assert_eq!(data["action"], "shutdown");
    assert!(data["remaining_seconds"].as_i64().unwrap() > 100);

    let (st2, cancel) = send_req(&app, "DELETE", "/api/power/timer", Some("123456"), None).await;
    assert_eq!(st2, StatusCode::OK);
    assert_eq!(cancel["active"], false);
}

#[tokio::test]
async fn test_pair_regenerate_and_fail_closed_cors() {
    let state = test_state();
    let app = build_router(Arc::clone(&state));

    let (bad, _) = send_req(&app, "POST", "/api/pair", None, Some(json!({"code": "000000"}))).await;
    assert_eq!(bad, StatusCode::UNAUTHORIZED);

    let (ok, val) = send_req(&app, "POST", "/api/pair", None, Some(json!({"code": "123 456"}))).await;
    assert_eq!(ok, StatusCode::OK);
    assert_eq!(val["paired"], true);

    let (reg_st, reg_val) = send_req(&app, "POST", "/api/pair/regenerate", Some("123456"), None).await;
    assert_eq!(reg_st, StatusCode::OK);
    let new_code = reg_val["code"].as_str().unwrap();
    assert_eq!(new_code.len(), 6);

    // Fail-closed on empty PIN
    state.set_pin(String::new());
    let (st_503, _) = send_req(&app, "GET", "/api/status", None, None).await;
    assert_eq!(st_503, StatusCode::SERVICE_UNAVAILABLE);
    state.set_pin("123456".to_string());

    // CORS check
    let ok_req = Request::builder()
        .uri("/api/health")
        .header("Origin", "https://remoteit.app")
        .body(Body::empty())
        .unwrap();
    let ok_res = app.clone().oneshot(ok_req).await.unwrap();
    assert_eq!(
        ok_res.headers().get("access-control-allow-origin").unwrap(),
        "https://remoteit.app"
    );

    let bad_req = Request::builder()
        .uri("/api/health")
        .header("Origin", "https://evil.example")
        .body(Body::empty())
        .unwrap();
    let bad_res = app.clone().oneshot(bad_req).await.unwrap();
    assert!(bad_res.headers().get("access-control-allow-origin").is_none());
}

#[test]
fn test_lan_wan_mode_qr_and_iface_scoring() {
    assert!(has_lan_network(Some("192.168.43.15")));
    assert!(has_lan_network(Some("172.20.10.3")));
    assert!(has_lan_network(Some("10.0.0.12")));
    assert!(!has_lan_network(Some("127.0.0.1")));
    assert!(!has_lan_network(Some("169.254.12.34")));
    assert!(!has_lan_network(Some("0.0.0.0")));

    let mode = resolve_connection_mode(true, false, true, "offline");
    assert_eq!(mode, "lan");
    let qr = build_qr_target(mode, "https://remoteit.app", "http://192.168.43.15:8765", "123456", true, false);
    assert_eq!(
        qr,
        Some(("http://192.168.43.15:8765/?code=123456".into(), "LAN".into(), "192.168.43.15:8765".into()))
    );

    let mode_wan = resolve_connection_mode(true, true, true, "online");
    assert_eq!(mode_wan, "wan");
    let qr_wan = build_qr_target(mode_wan, "https://remoteit.app", "http://192.168.43.15:8765", "123456", true, true);
    assert_eq!(
        qr_wan,
        Some(("https://remoteit.app/?code=123456".into(), "WAN".into(), "remoteit.app".into()))
    );

    let ifaces = vec![
        ("vEthernet (WSL)".to_string(), "172.24.16.1".to_string()),
        ("Wi-Fi".to_string(), "192.168.43.15".to_string()),
        ("Loopback".to_string(), "127.0.0.1".to_string()),
    ];
    assert_eq!(score_lan_candidates(&ifaces, &[]), Some("192.168.43.15".to_string()));
}

#[test]
fn test_e2ee_v2_pin_binding_and_roundtrip() {
    let client_secret = EphemeralSecret::random(&mut OsRng);
    let client_pub_b64 = B64.encode(client_secret.public_key().to_encoded_point(false).as_bytes());

    let mut sess = E2eeSession::new();
    let reply = sess.handshake(&client_pub_b64, "482910", 2);
    assert_eq!(reply["ok"], true);
    assert_eq!(reply["v"], 2);

    let peer_raw = B64.decode(reply["public_key"].as_str().unwrap()).unwrap();
    let peer_pub = PublicKey::from_sec1_bytes(&peer_raw).unwrap();
    let shared = client_secret.diffie_hellman(&peer_pub);

    let mut h_good = Sha256::new();
    h_good.update(&shared.raw_secret_bytes()[..]);
    h_good.update(b"|remoteit|482910");
    let good_key: [u8; 32] = h_good.finalize().into();

    let mut h_bad = Sha256::new();
    h_bad.update(&shared.raw_secret_bytes()[..]);
    h_bad.update(b"|remoteit|000000");
    let bad_key: [u8; 32] = h_bad.finalize().into();

    let env = sess.encrypt_json(&json!({"status": 200, "data": {"ok": true}})).unwrap();
    let iv: [u8; 12] = B64.decode(&env.iv).unwrap().try_into().unwrap();
    let ct = B64.decode(&env.ct).unwrap();
    let nonce = Nonce::from(iv);

    let pt = Aes256Gcm::new_from_slice(&good_key)
        .unwrap()
        .decrypt(&nonce, ct.as_ref())
        .unwrap();
    assert!(String::from_utf8(pt).unwrap().contains("\"ok\":true"));

    assert!(Aes256Gcm::new_from_slice(&bad_key)
        .unwrap()
        .decrypt(&nonce, ct.as_ref())
        .is_err());
}

#[tokio::test]
async fn test_chunked_upload_ordering_and_pactl_parser() {
    let app = build_router(test_state());
    let b1 = B64.encode(b"hello ");
    let b2 = B64.encode(b"world");

    let (st0, _) = send_req(
        &app,
        "POST",
        "/api/upload/chunk",
        Some("123456"),
        Some(json!({"upload_id": "up1", "filename": "note.txt", "chunk_index": 0, "total_chunks": 2, "data_base64": b1})),
    )
    .await;
    assert_eq!(st0, StatusCode::OK);

    // Duplicate chunk 0 rejected
    let (dup, _) = send_req(
        &app,
        "POST",
        "/api/upload/chunk",
        Some("123456"),
        Some(json!({"upload_id": "up1", "filename": "note.txt", "chunk_index": 0, "total_chunks": 2, "data_base64": b1})),
    )
    .await;
    assert_eq!(dup, StatusCode::BAD_REQUEST);

    // Final chunk succeeds
    let (st1, val1) = send_req(
        &app,
        "POST",
        "/api/upload/chunk",
        Some("123456"),
        Some(json!({"upload_id": "up1", "filename": "note.txt", "chunk_index": 1, "total_chunks": 2, "data_base64": b2})),
    )
    .await;
    assert_eq!(st1, StatusCode::OK);
    assert_eq!(val1["done"], true);

    // Linux pactl mixer parser
    let sample = "Sink Input #42\n\tMute: no\n\tVolume: front-left: 52428 /  80% / -5.81 dB\n\tProperties:\n\t\tapplication.name = \"Firefox\"\nSink Input #99\n\tMute: yes\n\tVolume: front-left: 32768 /  50% / -18.06 dB\n\tProperties:\n\t\tapplication.name = \"Spotify\"\n";
    let parsed = SystemController::parse_pactl_mixer(sample);
    assert_eq!(
        parsed,
        vec![
            json!({"pid": 42, "name": "Firefox", "volume": 80, "muted": false}),
            json!({"pid": 99, "name": "Spotify", "volume": 50, "muted": true}),
        ]
    );

    // Stale .part cleanup test
    let td = tempfile::tempdir().unwrap();
    let stale = td.path().join(".remoteit_upload_old123.part");
    std::fs::write(&stale, b"partial").unwrap();
    let removed = SystemController::cleanup_stale_upload_parts(td.path(), -1.0);
    assert_eq!(removed, 1);
    assert!(!stale.exists());
}

#[tokio::test]
async fn test_file_explorer_endpoints() {
    let app = build_router(test_state());

    // Roots endpoint returns shortcuts & drives
    let (st, roots) = send_req(&app, "GET", "/api/files/roots", Some("123456"), None).await;
    assert_eq!(st, StatusCode::OK);
    assert!(roots["drives"].is_array());
    assert!(roots["shortcuts"].is_array());

    // Create temp directory with a test file and list + chunk-read it
    let td = tempfile::tempdir().unwrap();
    let sample_file = td.path().join("hello.txt");
    std::fs::write(&sample_file, b"RemoteIt File Explorer!").unwrap();
    let dir_str = td.path().to_string_lossy().into_owned();
    let file_str = sample_file.to_string_lossy().into_owned();
    let encoded_dir = urlencoding::encode(&dir_str).into_owned();
    let encoded_file = urlencoding::encode(&file_str).into_owned();

    let (st_ls, ls) = send_req(
        &app,
        "GET",
        &format!("/api/files/list?path={}", encoded_dir),
        Some("123456"),
        None,
    )
    .await;
    assert_eq!(st_ls, StatusCode::OK);
    let items = ls["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["name"], "hello.txt");

    // Chunked read
    let (st_ch, ch) = send_req(
        &app,
        "GET",
        &format!("/api/files/chunk?path={}&offset=0&length=8", encoded_file),
        Some("123456"),
        None,
    )
    .await;
    assert_eq!(st_ch, StatusCode::OK);
    assert_eq!(ch["filename"], "hello.txt");
    assert_eq!(ch["length"], 8);
    assert_eq!(ch["eof"], false);
    assert_eq!(B64.decode(ch["data_base64"].as_str().unwrap()).unwrap(), b"RemoteIt");

    // Protected path delete rejected
    let (st_prot, _) = send_req(
        &app,
        "POST",
        "/api/files/delete",
        Some("123456"),
        Some(json!({"path": "/"})),
    )
    .await;
    assert_eq!(st_prot, StatusCode::BAD_REQUEST);

    // Invalid mkdir name rejected
    let (st_bad, _) = send_req(
        &app,
        "POST",
        "/api/files/mkdir",
        Some("123456"),
        Some(json!({"path": td.path().to_string_lossy(), "name": "../escape"})),
    )
    .await;
    assert_eq!(st_bad, StatusCode::BAD_REQUEST);
}

