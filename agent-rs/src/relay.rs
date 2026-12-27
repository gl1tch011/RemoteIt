// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
//! Outbound WebSocket WAN relay client with PIN-bound E2EE and automatic reconnect.

use crate::dispatch::dispatch_command;
use crate::e2ee::E2eeSession;
use crate::state::{AppState, APP_VERSION};
use crate::system_control::os_name;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, Semaphore};
use tokio_tungstenite::{connect_async, tungstenite::Message};

pub fn to_ws_url(http_or_ws_url: &str) -> String {
    let mut url = http_or_ws_url.trim().trim_end_matches('/').to_string();
    if let Some(rest) = url.strip_prefix("https://") {
        url = format!("wss://{}", rest);
    } else if let Some(rest) = url.strip_prefix("http://") {
        url = format!("ws://{}", rest);
    }
    if !url.ends_with("/ws/agent") {
        url.push_str("/ws/agent");
    }
    url
}

pub fn spawn_relay_task(state: Arc<AppState>) {
    if !state.relay_enabled {
        return;
    }
    tokio::spawn(async move {
        relay_loop(state).await;
    });
}

async fn relay_loop(state: Arc<AppState>) {
    let ws_url = to_ws_url(&state.relay_url);
    let mut backoff_ms: u64 = 250;
    let mut reclaim_token = String::new();

    loop {
        *state.relay_state.write().unwrap() = "connecting".to_string();
        match connect_async(&ws_url).await {
            Ok((ws_stream, _)) => {
                backoff_ms = 250;
                let (ws_sink, mut ws_source) = ws_stream.split();
                let sink = Arc::new(Mutex::new(ws_sink));
                let e2ee_sessions: Arc<Mutex<HashMap<String, E2eeSession>>> =
                    Arc::new(Mutex::new(HashMap::new()));
                let sem = Arc::new(Semaphore::new(32));

                // Register agent
                let mut reg = json!({
                    "type": "register",
                    "code": state.get_pin(),
                    "hostname": hostname::get().ok().and_then(|h| h.into_string().ok()).unwrap_or_else(|| "PC".into()),
                    "os": os_name(),
                    "version": APP_VERSION,
                });
                if !reclaim_token.is_empty() {
                    reg["reclaimToken"] = json!(reclaim_token);
                }
                if sink.lock().await.send(Message::Text(reg.to_string().into())).await.is_err() {
                    continue;
                }

                // Keepalive ping task
                let sink_ping = Arc::clone(&sink);
                let ping_task = tokio::spawn(async move {
                    let mut interval = tokio::time::interval(Duration::from_secs(18));
                    interval.tick().await;
                    loop {
                        interval.tick().await;
                        let msg = Message::Text(json!({"type": "ping"}).to_string().into());
                        if sink_ping.lock().await.send(msg).await.is_err() {
                            break;
                        }
                    }
                });

                // Regenerate code watcher task
                let sink_regen = Arc::clone(&sink);
                let state_regen = Arc::clone(&state);
                let sessions_regen = Arc::clone(&e2ee_sessions);
                let regen_task = tokio::spawn(async move {
                    loop {
                        state_regen.regen_notify.notified().await;
                        sessions_regen.lock().await.clear();
                        state_regen.set_wan_devices(Vec::new());
                        let msg = Message::Text(json!({"type": "regenerate"}).to_string().into());
                        if sink_regen.lock().await.send(msg).await.is_err() {
                            break;
                        }
                    }
                });

                while let Some(frame) = ws_source.next().await {
                    let Ok(msg) = frame else {
                        break;
                    };
                    let text = match msg {
                        Message::Text(t) => t.to_string(),
                        Message::Ping(p) => {
                            let _ = sink.lock().await.send(Message::Pong(p)).await;
                            continue;
                        }
                        Message::Close(_) => break,
                        _ => continue,
                    };
                    let Ok(val) = serde_json::from_str::<Value>(&text) else {
                        continue;
                    };
                    let Some(mtype) = val.get("type").and_then(|v| v.as_str()) else {
                        continue;
                    };

                    match mtype {
                        "registered" => {
                            let code = val.get("code").and_then(|v| v.as_str()).unwrap_or("");
                            if let Some(tok) = val.get("reclaimToken").and_then(|v| v.as_str()) {
                                if !tok.trim().is_empty() {
                                    reclaim_token = tok.trim().to_string();
                                }
                            }
                            if code.len() == 6 {
                                state.set_pin(code.to_string());
                            }
                            *state.relay_state.write().unwrap() = "online".to_string();
                            let formatted = val
                                .get("formatted")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| AppState::format_code(code));
                            println!("[WAN Relay] Connected! Pairing Code: {}", formatted);
                        }
                        "clients" => {
                            let devs: Vec<String> = val
                                .get("devices")
                                .and_then(|v| v.as_array())
                                .map(|arr| {
                                    arr.iter()
                                        .filter_map(|d| d.as_str())
                                        .map(|s| s.trim().chars().take(48).collect::<String>())
                                        .filter(|s| !s.is_empty())
                                        .collect()
                                })
                                .unwrap_or_default();
                            state.set_wan_devices(devs);
                        }
                        "cmd" => {
                            let state_c = Arc::clone(&state);
                            let sink_c = Arc::clone(&sink);
                            let sessions_c = Arc::clone(&e2ee_sessions);
                            let sem_c = Arc::clone(&sem);
                            tokio::spawn(async move {
                                let _permit = sem_c.acquire().await;
                                handle_cmd(state_c, sink_c, sessions_c, val).await;
                            });
                        }
                        _ => {}
                    }
                }

                ping_task.abort();
                regen_task.abort();
            }
            Err(err) => {
                eprintln!("[WAN Relay] Disconnected ({}). Reconnecting in {}ms...", err, backoff_ms);
            }
        }

        *state.relay_state.write().unwrap() = "offline".to_string();
        state.set_wan_devices(Vec::new());
        tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
        backoff_ms = (backoff_ms * 2).min(10_000);
    }
}

async fn send_json<S>(sink: &Arc<Mutex<S>>, payload: Value)
where
    S: SinkExt<Message> + Unpin,
{
    let _ = sink.lock().await.send(Message::Text(payload.to_string().into())).await;
}

async fn handle_cmd<S>(
    state: Arc<AppState>,
    sink: Arc<Mutex<S>>,
    sessions: Arc<Mutex<HashMap<String, E2eeSession>>>,
    msg: Value,
) where
    S: SinkExt<Message> + Unpin,
{
    let req_id = msg.get("reqId").cloned().unwrap_or(Value::Null);
    let mut method = msg.get("method").and_then(|v| v.as_str()).unwrap_or("GET").to_string();
    let mut path = msg.get("path").and_then(|v| v.as_str()).unwrap_or("/api/status").to_string();
    let mut body = msg.get("body").cloned();
    let start = Instant::now();

    // 1. E2EE Handshake
    if method.eq_ignore_ascii_case("POST") && path == "/api/e2ee/hello" {
        let Some(obj) = body.as_ref().and_then(|v| v.as_object()) else {
            send_json(&sink, json!({"type": "res", "reqId": req_id, "status": 400, "data": {"detail": "Invalid body"}})).await;
            return;
        };
        let sid: String = obj.get("sid").and_then(|v| v.as_str()).unwrap_or("").chars().take(64).collect();
        let pub_key = obj.get("public_key").and_then(|v| v.as_str()).unwrap_or("");
        let req_v = obj.get("v").and_then(|v| v.as_i64()).unwrap_or(1);
        if sid.is_empty() || pub_key.is_empty() || pub_key.len() > 256 {
            send_json(&sink, json!({"type": "res", "reqId": req_id, "status": 400, "data": {"detail": "Invalid sid or public_key"}})).await;
            return;
        }
        let mut sess = E2eeSession::new();
        let reply = sess.handshake(pub_key, &state.get_pin(), req_v);
        if reply.get("ok").and_then(|v| v.as_bool()) == Some(true) {
            let mut map = sessions.lock().await;
            if map.len() >= 16 && !map.contains_key(&sid) {
                if let Some(first_k) = map.keys().next().cloned() {
                    map.remove(&first_k);
                }
            }
            map.insert(sid, sess);
        }
        send_json(&sink, json!({"type": "res", "reqId": req_id, "status": 200, "data": reply})).await;
        return;
    }

    // 2. E2EE RPC unwrap or downgrade protection
    let mut active_sid: Option<String> = None;
    if method.eq_ignore_ascii_case("POST") && path == "/api/e2ee/rpc" {
        let Some(obj) = body.as_ref().and_then(|v| v.as_object()) else {
            send_json(&sink, json!({"type": "res", "reqId": req_id, "status": 400, "data": {"detail": "Invalid RPC body"}})).await;
            return;
        };
        let sid: String = obj.get("sid").and_then(|v| v.as_str()).unwrap_or("").chars().take(64).collect();
        let iv = obj.get("iv").and_then(|v| v.as_str()).unwrap_or("");
        let ct = obj.get("ct").and_then(|v| v.as_str()).unwrap_or("");

        let inner_res = {
            let map = sessions.lock().await;
            match map.get(&sid) {
                Some(sess) if sess.is_active() => Ok(sess.decrypt_json(iv, ct)),
                _ => Err(()),
            }
        };
        match inner_res {
            Err(()) => {
                send_json(&sink, json!({"type": "res", "reqId": req_id, "status": 401, "data": {"detail": "E2EE session expired"}})).await;
                return;
            }
            Ok(Err(_)) => {
                send_json(&sink, json!({"type": "res", "reqId": req_id, "status": 400, "data": {"detail": "E2EE decryption failed"}})).await;
                return;
            }
            Ok(Ok(inner)) => {
                let Some(inner_obj) = inner.as_object() else {
                    send_json(&sink, json!({"type": "res", "reqId": req_id, "status": 400, "data": {"detail": "Invalid RPC payload"}})).await;
                    return;
                };
                method = inner_obj.get("method").and_then(|v| v.as_str()).unwrap_or("GET").to_string();
                path = inner_obj.get("path").and_then(|v| v.as_str()).unwrap_or("/api/status").to_string();
                body = inner_obj.get("body").cloned();
                active_sid = Some(sid);
            }
        }
    } else if !sessions.lock().await.is_empty() {
        // Prevent downgrade to plaintext once an E2EE session is active
        send_json(&sink, json!({"type": "res", "reqId": req_id, "status": 426, "data": {"detail": "E2EE required for this session"}})).await;
        return;
    }

    // 3. Pair regenerate
    if method.eq_ignore_ascii_case("POST") && path == "/api/pair/regenerate" {
        let out_data = json!({"rotating": true});
        let wrapped = if let Some(ref sid) = active_sid {
            let map = sessions.lock().await;
            if let Some(sess) = map.get(sid) {
                if let Ok(env) = sess.encrypt_json(&json!({"status": 200, "data": out_data})) {
                    json!({"e2ee": true, "iv": env.iv, "ct": env.ct})
                } else {
                    out_data
                }
            } else {
                out_data
            }
        } else {
            out_data
        };
        sessions.lock().await.clear();
        state.set_wan_devices(Vec::new());
        send_json(&sink, json!({"type": "regenerate"})).await;
        send_json(&sink, json!({"type": "res", "reqId": req_id, "status": 200, "data": wrapped})).await;
        return;
    }

    // 4. Execute command on blocking pool
    let state_exec = Arc::clone(&state);
    let m_exec = method.clone();
    let p_exec = path.clone();
    let b_exec = body.clone();
    let (status, data) = tokio::task::spawn_blocking(move || {
        dispatch_command(&state_exec, &m_exec, &p_exec, b_exec.as_ref())
    })
    .await
    .unwrap_or_else(|_| (500, json!({"detail": "Command worker panicked"})));

    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;

    if let Some(ref sid) = active_sid {
        let enc_result = {
            let map = sessions.lock().await;
            map.get(sid)
                .map(|sess| sess.encrypt_json(&json!({"status": status, "data": data})))
        };
        match enc_result {
            Some(Ok(env)) => {
                send_json(
                    &sink,
                    json!({"type": "res", "reqId": req_id, "status": 200, "data": {"e2ee": true, "iv": env.iv, "ct": env.ct}}),
                )
                .await;
            }
            Some(Err(_)) => {
                send_json(
                    &sink,
                    json!({"type": "res", "reqId": req_id, "status": 500, "data": {"detail": "E2EE encryption failed"}}),
                )
                .await;
            }
            None => {
                send_json(
                    &sink,
                    json!({"type": "res", "reqId": req_id, "status": 401, "data": {"detail": "E2EE session expired"}}),
                )
                .await;
            }
        }
    } else {
        send_json(&sink, json!({"type": "res", "reqId": req_id, "status": status, "data": data})).await;
    }

    let is_noisy = path == "/api/laser"
        || path == "/api/draw"
        || (path == "/api/mouse"
            && body.as_ref().and_then(|b| b.get("action")).and_then(|a| a.as_str()) == Some("move"));
    if !is_noisy {
        let tag = if active_sid.is_some() {
            format!("{} [E2EE]", method)
        } else {
            method
        };
        state.record_log(&tag, &path, status, elapsed_ms, "wan-relay");
    }
}
