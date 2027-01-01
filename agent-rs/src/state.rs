// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
//! Shared application state for the LAN HTTP server, WAN relay client, and Desktop GUI.

use crate::system_control::SystemController;
use chrono::Local;
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use subtle::ConstantTimeEq;
use tokio::sync::Notify;

pub const APP_VERSION: &str = "2.0.0-beta.2";
pub const DEFAULT_RELAY_URL: &str = "https://remoteit-relay.cloud.run";
pub const DEFAULT_SITE_URL: &str = "https://remoteit.app";

const LAN_MAX_FAILS: u32 = 10;
const LAN_WINDOW_SECS: u64 = 60;
const LAN_MAX_FAIL_IPS: usize = 1000;
const MAX_LOGS: usize = 150;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RequestLog {
    pub id: String,
    pub timestamp: String,
    pub method: String,
    pub path: String,
    pub status: u16,
    pub duration_ms: f64,
    pub client: String,
}

pub struct AppState {
    pub controller: Arc<SystemController>,
    pub active_pin: RwLock<String>,
    pub logs: Mutex<VecDeque<RequestLog>>,
    pub lan_fails: Mutex<HashMap<String, (u32, Instant)>>,
    pub relay_state: RwLock<String>,
    pub wan_devices: RwLock<Vec<String>>,
    pub lan_devices: RwLock<Vec<String>>,
    pub regen_notify: Arc<Notify>,
    pub relay_enabled: bool,
    pub relay_url: String,
    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    pub site_url: String,
    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    pub port: u16,
}

impl AppState {
    pub fn new(controller: Arc<SystemController>, pin: String, port: u16, relay_url: String) -> Self {
        let relay_enabled = !relay_url.is_empty();
        let site_url = std::env::var("REMOTEIT_SITE_URL")
            .unwrap_or_else(|_| DEFAULT_SITE_URL.to_string())
            .trim()
            .trim_end_matches('/')
            .to_string();

        Self {
            controller,
            active_pin: RwLock::new(pin),
            logs: Mutex::new(VecDeque::with_capacity(MAX_LOGS)),
            lan_fails: Mutex::new(HashMap::new()),
            relay_state: RwLock::new(if relay_enabled {
                "connecting".to_string()
            } else {
                "disabled".to_string()
            }),
            wan_devices: RwLock::new(Vec::new()),
            lan_devices: RwLock::new(Vec::new()),
            regen_notify: Arc::new(Notify::new()),
            relay_enabled,
            relay_url,
            site_url,
            port,
        }
    }

    pub fn generate_pin() -> String {
        let n: u32 = rand::thread_rng().gen_range(0..1_000_000);
        format!("{:06}", n)
    }

    pub fn format_code(code: &str) -> String {
        let digits: String = code.chars().filter(|c| c.is_ascii_digit()).take(6).collect();
        if digits.len() == 6 {
            format!("{} {}", &digits[..3], &digits[3..])
        } else {
            digits
        }
    }

    pub fn get_pin(&self) -> String {
        self.active_pin.read().unwrap().clone()
    }

    pub fn set_pin(&self, new_pin: String) {
        *self.active_pin.write().unwrap() = new_pin;
    }

    pub fn verify_pin_ct(&self, submitted: &str) -> Result<(), (u16, &'static str)> {
        let active = self.get_pin();
        if active.is_empty() {
            return Err((503, "Pairing code not initialized"));
        }
        let clean: String = submitted.replace(' ', "").trim().to_string();
        if clean.len() == active.len() && bool::from(clean.as_bytes().ct_eq(active.as_bytes())) {
            Ok(())
        } else {
            Err((401, "Invalid or missing pairing code"))
        }
    }

    pub fn check_lan_rate(&self, ip: &str) -> Result<(), (u16, &'static str)> {
        let mut map = self.lan_fails.lock().unwrap();
        if let Some(&(count, reset_at)) = map.get(ip) {
            if Instant::now() > reset_at {
                map.remove(ip);
                return Ok(());
            }
            if count >= LAN_MAX_FAILS {
                return Err((429, "Too many failed attempts. Wait a minute."));
            }
        }
        Ok(())
    }

    pub fn record_lan_fail(&self, ip: &str) {
        let now = Instant::now();
        let mut map = self.lan_fails.lock().unwrap();
        if !map.contains_key(ip) && map.len() >= LAN_MAX_FAIL_IPS {
            map.retain(|_, v| now <= v.1);
            if map.len() >= LAN_MAX_FAIL_IPS {
                if let Some(first_k) = map.keys().next().cloned() {
                    map.remove(&first_k);
                }
            }
        }
        match map.get_mut(ip) {
            Some(entry) if now <= entry.1 => {
                entry.0 += 1;
            }
            _ => {
                map.insert(ip.to_string(), (1, now + Duration::from_secs(LAN_WINDOW_SECS)));
            }
        }
    }

    pub fn clear_lan_fail(&self, ip: &str) {
        self.lan_fails.lock().unwrap().remove(ip);
    }

    pub fn record_log(&self, method: &str, path: &str, status: u16, duration_ms: f64, client: &str) {
        let ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let rand_hex: u16 = rand::thread_rng().gen();
        let entry = RequestLog {
            id: format!("{}-{:04x}", ms, rand_hex),
            timestamp: Local::now().format("%H:%M:%S").to_string(),
            method: method.to_string(),
            path: path.to_string(),
            status,
            duration_ms: (duration_ms * 10.0).round() / 10.0,
            client: client.to_string(),
        };
        let mut logs = self.logs.lock().unwrap();
        logs.push_front(entry);
        while logs.len() > MAX_LOGS {
            logs.pop_back();
        }
    }

    pub fn get_logs(&self, limit: usize) -> Vec<RequestLog> {
        let bounded = limit.clamp(1, MAX_LOGS);
        let logs = self.logs.lock().unwrap();
        logs.iter().take(bounded).cloned().collect()
    }

    pub fn clear_logs(&self) {
        self.logs.lock().unwrap().clear();
    }

    pub fn register_lan_device(&self, name: String) {
        let mut devs = self.lan_devices.write().unwrap();
        if !devs.contains(&name) {
            devs.push(name);
            if devs.len() > 8 {
                devs.remove(0);
            }
        }
    }

    pub fn set_wan_devices(&self, devices: Vec<String>) {
        *self.wan_devices.write().unwrap() = devices;
    }

    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    pub fn all_connected_devices(&self) -> Vec<String> {
        let mut out = self.wan_devices.read().unwrap().clone();
        for d in self.lan_devices.read().unwrap().iter() {
            if !out.contains(d) {
                out.push(d.clone());
            }
        }
        out
    }

    pub fn trigger_regenerate(&self) -> String {
        if self.relay_enabled {
            self.regen_notify.notify_one();
            self.lan_devices.write().unwrap().clear();
            self.get_pin()
        } else {
            let new_pin = Self::generate_pin();
            self.set_pin(new_pin.clone());
            self.lan_devices.write().unwrap().clear();
            new_pin
        }
    }
}
