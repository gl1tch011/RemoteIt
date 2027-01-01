// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
//! Cross-platform OS control engine for RemoteIt (Windows, macOS, Linux).

use crate::network::get_lan_ip;
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use rand::RngCore;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::UdpSocket;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::{ProcessesToUpdate, System};

pub fn os_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "Windows"
    } else if cfg!(target_os = "macos") {
        "Darwin"
    } else {
        "Linux"
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DefaultApp {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub icon: &'static str,
    pub url: Option<&'static str>,
}

const DEFAULT_APPS: &[DefaultApp] = &[
    DefaultApp { id: "google", name: "Google", category: "Web", icon: "globe", url: Some("https://www.google.com") },
    DefaultApp { id: "youtube", name: "YouTube", category: "Media", icon: "play-circle", url: Some("https://www.youtube.com") },
    DefaultApp { id: "chrome", name: "Chrome", category: "Web", icon: "compass", url: None },
    DefaultApp { id: "vscode", name: "VS Code", category: "Dev", icon: "code", url: None },
    DefaultApp { id: "terminal", name: "Terminal", category: "Dev", icon: "terminal", url: None },
    DefaultApp { id: "spotify", name: "Spotify", category: "Media", icon: "music", url: None },
    DefaultApp { id: "discord", name: "Discord", category: "Social", icon: "message-square", url: None },
    DefaultApp { id: "calculator", name: "Calculator", category: "Tools", icon: "hash", url: None },
    DefaultApp { id: "notes", name: "Notepad / Notes", category: "Tools", icon: "file-text", url: None },
    DefaultApp { id: "files", name: "Files", category: "Tools", icon: "folder", url: None },
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledApp {
    pub id: String,
    pub name: String,
    pub category: String,
    pub target: String,
    pub kind: String,
}

#[derive(Debug, Clone, Default)]
struct PowerTimerState {
    action: Option<String>,
    total_seconds: i64,
    ends_at: Option<f64>,
    generation: u64,
}

#[derive(Debug, Clone, Copy)]
pub struct MouseCommand<'a> {
    pub action: &'a str,
    pub dx: i32,
    pub dy: i32,
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub x: Option<f64>,
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub y: Option<f64>,
    pub button: &'a str,
    pub delta: i32,
}

#[derive(Debug, Clone, Copy)]
pub struct DrawCommand<'a> {
    pub action: &'a str,
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
    pub color: &'a str,
    pub width: i32,
}

impl PowerTimerState {
    fn to_json(&self) -> Value {
        let now = unix_now_f64();
        let rem = self
            .ends_at
            .map(|e| ((e - now).round() as i64).max(0))
            .unwrap_or(0);
        let active = self.action.is_some() && rem > 0;
        json!({
            "active": active,
            "action": if active { self.action.clone() } else { None },
            "total_seconds": if active { self.total_seconds } else { 0 },
            "remaining_seconds": if active { rem } else { 0 },
            "ends_at": if active { self.ends_at } else { None },
        })
    }
}

#[derive(Debug, Clone)]
struct UploadTracker {
    next: i64,
    bytes: usize,
    total: i64,
}

#[derive(Debug, Clone)]
struct SharedFile {
    id: String,
    filename: String,
    size: u64,
    data: Option<Vec<u8>>,
    path: Option<PathBuf>,
}

#[derive(Debug, Clone)]
struct PomodoroState {
    active: bool,
    label: String,
    ends_at: f64,
}

struct ControllerInner {
    volume: i32,
    muted: bool,
    brightness: Option<i32>,
    blackout: bool,
    monitor_index: usize,
    timer: PowerTimerState,
    pomodoro: Option<PomodoroState>,
    shared_file: Option<SharedFile>,
    installed_apps: HashMap<String, InstalledApp>,
    installed_cache_ts: f64,
    custom_apps: HashMap<String, InstalledApp>,
    upload_chunks: HashMap<String, UploadTracker>,
    sys: System,
    overlay_events: Vec<Value>,
}

pub struct SystemController {
    pub dry_run: bool,
    started_at: Instant,
    inner: Mutex<ControllerInner>,
}

fn unix_now_f64() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

fn norm_app_key(name: &str) -> String {
    name.to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect()
}

fn hash_id(prefix: &str, target: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(target.as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest.iter().take(6).map(|b| format!("{:02x}", b)).collect();
    format!("{}:{}", prefix, hex)
}

fn custom_apps_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".remoteit")
        .join("deck_apps.json")
}

fn sanitize_filename(filename: &str) -> String {
    let base = Path::new(filename)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file.bin");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ' ' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c| c == ' ' || c == '.').to_string();
    if trimmed.is_empty() {
        "remoteit_file.bin".to_string()
    } else {
        trimmed
    }
}

fn is_safe_open_ext(name: &str) -> bool {
    let ext = Path::new(name)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{}", s.to_lowercase()))
        .unwrap_or_default();
    matches!(
        ext.as_str(),
        ".png" | ".jpg" | ".jpeg" | ".gif" | ".webp" | ".bmp"
            | ".pdf" | ".txt" | ".md" | ".csv" | ".json"
            | ".mp3" | ".wav" | ".ogg" | ".flac" | ".m4a"
            | ".mp4" | ".webm" | ".mkv" | ".mov"
    )
}

fn run_quiet(program: &str, args: &[&str]) -> bool {
    let mut cmd = Command::new(program);
    cmd.args(args).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd.spawn().is_ok()
}

fn run_sync(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(program);
    cmd.args(args).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn match_daily_app(raw_name: &str) -> Option<(&'static str, &'static str)> {
    static RULES: OnceLock<Vec<(Regex, &'static str, &'static str)>> = OnceLock::new();
    let rules = RULES.get_or_init(|| {
        vec![
            (Regex::new(r"(?i)^google chrome$|^chrome$").unwrap(), "Google Chrome", "Web"),
            (Regex::new(r"(?i)^microsoft edge$|^edge$").unwrap(), "Microsoft Edge", "Web"),
            (Regex::new(r"(?i)^firefox$|^mozilla firefox$").unwrap(), "Firefox", "Web"),
            (Regex::new(r"(?i)^brave$|^brave browser$").unwrap(), "Brave", "Web"),
            (Regex::new(r"(?i)^spotify$").unwrap(), "Spotify", "Media"),
            (Regex::new(r"(?i)^vlc").unwrap(), "VLC", "Media"),
            (Regex::new(r"(?i)^obs studio$|^obs$").unwrap(), "OBS Studio", "Media"),
            (Regex::new(r"(?i)^discord$").unwrap(), "Discord", "Social"),
            (Regex::new(r"(?i)^telegram").unwrap(), "Telegram", "Social"),
            (Regex::new(r"(?i)^whatsapp").unwrap(), "WhatsApp", "Social"),
            (Regex::new(r"(?i)^slack$").unwrap(), "Slack", "Social"),
            (Regex::new(r"(?i)^zoom").unwrap(), "Zoom", "Social"),
            (Regex::new(r"(?i)^visual studio code$|^vs ?code$").unwrap(), "VS Code", "Dev"),
            (Regex::new(r"(?i)^cursor$").unwrap(), "Cursor", "Dev"),
            (Regex::new(r"(?i)^windows terminal$|^terminal$").unwrap(), "Terminal", "Dev"),
            (Regex::new(r"(?i)^notion$").unwrap(), "Notion", "Tools"),
            (Regex::new(r"(?i)^obsidian$").unwrap(), "Obsidian", "Tools"),
            (Regex::new(r"(?i)^figma$").unwrap(), "Figma", "Design"),
            (Regex::new(r"(?i)^blender$").unwrap(), "Blender", "Design"),
            (Regex::new(r"(?i)^steam$").unwrap(), "Steam", "Games"),
            (Regex::new(r"(?i)^epic games").unwrap(), "Epic Games", "Games"),
            (Regex::new(r"(?i)^minecraft").unwrap(), "Minecraft", "Games"),
            (Regex::new(r"(?i)^calculator$").unwrap(), "Calculator", "Tools"),
            (Regex::new(r"(?i)^notepad$").unwrap(), "Notepad", "Tools"),
        ]
    });
    let clean = raw_name.split_whitespace().collect::<Vec<_>>().join(" ");
    for (re, label, cat) in rules {
        if re.is_match(&clean) {
            return Some((label, cat));
        }
    }
    None
}

impl SystemController {
    pub fn new(dry_run: Option<bool>) -> Self {
        let is_dry = dry_run.unwrap_or_else(|| {
            std::env::var("REMOTEIT_DRY_RUN").map(|v| v == "1").unwrap_or(false)
        });
        let mut sys = System::new();
        if !is_dry {
            sys.refresh_cpu_usage();
            sys.refresh_memory();
        }
        let mut custom_apps = HashMap::new();
        if !is_dry {
            let p = custom_apps_path();
            if let Ok(raw) = fs::read_to_string(&p) {
                if let Ok(items) = serde_json::from_str::<Vec<Value>>(&raw) {
                    for item in items.into_iter().take(60) {
                        let target = item.get("target").and_then(|v| v.as_str()).unwrap_or("").trim();
                        let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
                        if target.is_empty() || name.is_empty() {
                            continue;
                        }
                        let cid = item
                            .get("id")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| hash_id("custom", target));
                        let cat = item
                            .get("category")
                            .and_then(|v| v.as_str())
                            .unwrap_or("Custom")
                            .chars()
                            .take(24)
                            .collect();
                        custom_apps.insert(
                            cid.clone(),
                            InstalledApp {
                                id: cid,
                                name: name.chars().take(48).collect(),
                                category: cat,
                                target: target.to_string(),
                                kind: "custom".to_string(),
                            },
                        );
                    }
                }
            }
        }

        Self {
            dry_run: is_dry,
            started_at: Instant::now(),
            inner: Mutex::new(ControllerInner {
                volume: 60,
                muted: false,
                brightness: None,
                blackout: false,
                monitor_index: 1,
                timer: PowerTimerState::default(),
                pomodoro: None,
                shared_file: None,
                installed_apps: HashMap::new(),
                installed_cache_ts: 0.0,
                custom_apps,
                upload_chunks: HashMap::new(),
                sys,
                overlay_events: Vec::new(),
            }),
        }
    }

    #[allow(dead_code)]
    pub fn take_overlay_events(&self) -> Vec<Value> {
        let mut g = self.inner.lock().unwrap();
        std::mem::take(&mut g.overlay_events)
    }

    fn emit_overlay(&self, ev: Value) {
        if !self.dry_run {
            let mut g = self.inner.lock().unwrap();
            g.overlay_events.push(ev);
            if g.overlay_events.len() > 64 {
                g.overlay_events.remove(0);
            }
        }
    }

    // --- Custom Deck Apps ---

    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    pub fn list_custom_apps(&self) -> Vec<InstalledApp> {
        let g = self.inner.lock().unwrap();
        g.custom_apps.values().cloned().collect()
    }

    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    pub fn add_custom_app(&self, target_path: &str, name: Option<&str>) -> Result<InstalledApp, String> {
        let target = target_path.trim();
        if target.is_empty() {
            return Err("App path is required".to_string());
        }
        let stem = Path::new(target)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("App");
        let clean_name: String = name
            .unwrap_or(stem)
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(48)
            .collect();
        let entry = InstalledApp {
            id: hash_id("custom", target),
            name: if clean_name.is_empty() { "App".into() } else { clean_name },
            category: "Custom".into(),
            target: target.to_string(),
            kind: "custom".into(),
        };
        let mut g = self.inner.lock().unwrap();
        g.custom_apps.insert(entry.id.clone(), entry.clone());
        g.installed_cache_ts = 0.0;
        Self::save_custom_apps_locked(&g.custom_apps);
        Ok(entry)
    }

    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    pub fn remove_custom_app(&self, app_id: &str) -> bool {
        let mut g = self.inner.lock().unwrap();
        let removed = g.custom_apps.remove(app_id).is_some();
        g.installed_cache_ts = 0.0;
        Self::save_custom_apps_locked(&g.custom_apps);
        removed
    }

    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    fn save_custom_apps_locked(map: &HashMap<String, InstalledApp>) {
        let p = custom_apps_path();
        if let Some(parent) = p.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let data: Vec<Value> = map
            .values()
            .map(|a| json!({"id": a.id, "name": a.name, "category": a.category, "target": a.target}))
            .collect();
        if let Ok(s) = serde_json::to_string_pretty(&data) {
            let _ = fs::write(p, s);
        }
    }

    // --- Apps ---

    pub fn list_apps(&self) -> Vec<Value> {
        DEFAULT_APPS
            .iter()
            .map(|a| {
                json!({
                    "id": a.id,
                    "name": a.name,
                    "category": a.category,
                    "icon": a.icon,
                    "url": a.url,
                })
            })
            .collect()
    }

    fn scan_installed_apps(&self) -> Vec<InstalledApp> {
        if self.dry_run {
            return vec![
                InstalledApp { id: hash_id("inst", "dry:steam"), name: "Steam".into(), category: "Games".into(), target: "dry:steam".into(), kind: "dry_run".into() },
                InstalledApp { id: hash_id("inst", "dry:obs"), name: "OBS Studio".into(), category: "Media".into(), target: "dry:obs".into(), kind: "dry_run".into() },
                InstalledApp { id: hash_id("inst", "dry:telegram"), name: "Telegram".into(), category: "Social".into(), target: "dry:telegram".into(), kind: "dry_run".into() },
                InstalledApp { id: hash_id("inst", "dry:figma"), name: "Figma".into(), category: "Design".into(), target: "dry:figma".into(), kind: "dry_run".into() },
            ];
        }

        let mut found: HashMap<String, InstalledApp> = HashMap::new();
        let mut add = |raw_name: &str, target: String, kind: &str| {
            if found.len() >= 80 {
                return;
            }
            if let Some((clean, cat)) = match_daily_app(raw_name) {
                let key = norm_app_key(clean);
                if !key.is_empty() && !found.contains_key(&key) {
                    found.insert(
                        key,
                        InstalledApp {
                            id: hash_id("inst", &target),
                            name: clean.to_string(),
                            category: cat.to_string(),
                            target,
                            kind: kind.to_string(),
                        },
                    );
                }
            }
        };

        #[cfg(target_os = "windows")]
        {
            let mut roots = Vec::new();
            if let Ok(ad) = std::env::var("APPDATA") {
                roots.push(PathBuf::from(ad).join(r"Microsoft\Windows\Start Menu\Programs"));
            }
            let pd = std::env::var("PROGRAMDATA").unwrap_or_else(|_| r"C:\ProgramData".into());
            roots.push(PathBuf::from(pd).join(r"Microsoft\Windows\Start Menu\Programs"));
            if let Ok(up) = std::env::var("USERPROFILE") {
                roots.push(PathBuf::from(up).join("Desktop"));
            }
            for root in roots {
                let mut stack = vec![root];
                while let Some(dir) = stack.pop() {
                    let Ok(entries) = fs::read_dir(&dir) else { continue };
                    for entry in entries.flatten() {
                        let p = entry.path();
                        if p.is_dir() {
                            stack.push(p);
                        } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                            if ext.eq_ignore_ascii_case("lnk") || ext.eq_ignore_ascii_case("url") {
                                if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                                    add(stem, p.to_string_lossy().into_owned(), "win_startfile");
                                }
                            }
                        }
                    }
                }
            }
        }

        #[cfg(target_os = "macos")]
        {
            let mut roots = vec![PathBuf::from("/Applications")];
            if let Some(h) = dirs::home_dir() {
                roots.push(h.join("Applications"));
            }
            for root in roots {
                if let Ok(entries) = fs::read_dir(root) {
                    for entry in entries.flatten() {
                        let p = entry.path();
                        if p.extension().and_then(|e| e.to_str()) == Some("app") {
                            if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                                add(stem, p.to_string_lossy().into_owned(), "mac_app");
                            }
                        }
                    }
                }
            }
        }

        #[cfg(target_os = "linux")]
        {
            let mut roots = vec![
                PathBuf::from("/usr/share/applications"),
                PathBuf::from("/usr/local/share/applications"),
            ];
            if let Some(h) = dirs::home_dir() {
                roots.push(h.join(".local/share/applications"));
            }
            for root in roots {
                let Ok(entries) = fs::read_dir(root) else { continue };
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.extension().and_then(|e| e.to_str()) != Some("desktop") {
                        continue;
                    }
                    let Ok(text) = fs::read_to_string(&p) else { continue };
                    let mut in_main = false;
                    let mut app_name = String::new();
                    let mut hidden = false;
                    for line in text.lines() {
                        let s = line.trim();
                        if s.starts_with('[') {
                            in_main = s == "[Desktop Entry]";
                            continue;
                        }
                        if !in_main {
                            continue;
                        }
                        if let Some((k, v)) = s.split_once('=') {
                            if k == "Name" && app_name.is_empty() {
                                app_name = v.trim().to_string();
                            } else if (k == "NoDisplay" || k == "Hidden") && v.trim().eq_ignore_ascii_case("true") {
                                hidden = true;
                            }
                        }
                    }
                    if !hidden && !app_name.is_empty() {
                        if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                            add(&app_name, stem.to_string(), "linux_desktop");
                        }
                    }
                }
            }
        }

        let mut list: Vec<InstalledApp> = found.into_values().collect();
        list.sort_by_key(|a| a.name.to_lowercase());
        list
    }

    pub fn list_installed_apps(&self, refresh: bool) -> Vec<Value> {
        let now = unix_now_f64();
        let (mut custom, mut installed, running_keys) = {
            let mut g = self.inner.lock().unwrap();
            if refresh || g.installed_apps.is_empty() || (now - g.installed_cache_ts > 60.0) {
                let scanned = self.scan_installed_apps();
                g.installed_apps = scanned.into_iter().map(|a| (a.id.clone(), a)).collect();
                g.installed_cache_ts = now;
            }
            let mut rkeys = HashSet::new();
            if !self.dry_run {
                g.sys.refresh_processes(ProcessesToUpdate::All, true);
                for proc_info in g.sys.processes().values() {
                    let pname = proc_info.name().to_string_lossy();
                    let stem = pname.strip_suffix(".exe").or_else(|| pname.strip_suffix(".EXE")).unwrap_or(&pname);
                    let nk = norm_app_key(stem);
                    if nk.len() >= 3 {
                        rkeys.insert(nk);
                    }
                }
            }
            (
                g.custom_apps.values().cloned().collect::<Vec<_>>(),
                g.installed_apps.values().cloned().collect::<Vec<_>>(),
                rkeys,
            )
        };
        custom.sort_by_key(|a| a.name.to_lowercase());
        installed.sort_by_key(|a| a.name.to_lowercase());

        let mut out = Vec::new();
        let mut seen = HashSet::new();
        for app in custom.into_iter().chain(installed) {
            let nk = norm_app_key(&app.name);
            if !seen.insert(nk.clone()) {
                continue;
            }
            let is_running = !running_keys.is_empty()
                && !nk.is_empty()
                && (running_keys.contains(&nk)
                    || running_keys
                        .iter()
                        .any(|rk| rk.len() >= 4 && nk.len() >= 4 && (rk.contains(&nk) || nk.contains(rk))));
            out.push(json!({
                "id": app.id,
                "name": app.name,
                "category": app.category,
                "source": if app.kind == "custom" { "custom" } else { "installed" },
                "running": is_running,
            }));
        }
        out
    }

    pub fn open_url(&self, url: &str) -> Result<Value, String> {
        static SCHEME_RE: OnceLock<Regex> = OnceLock::new();
        let scheme_re = SCHEME_RE.get_or_init(|| Regex::new(r"^[a-zA-Z][a-zA-Z0-9+.-]*:").unwrap());

        let mut cleaned: String = url.trim().chars().take(2048).collect();
        if cleaned.is_empty() {
            cleaned = "https://www.google.com".to_string();
        } else if scheme_re.is_match(&cleaned) {
            let scheme = cleaned.split(':').next().unwrap_or("").to_lowercase();
            if scheme != "http" && scheme != "https" {
                return Err(format!("Unsupported URL scheme: {}", scheme));
            }
        } else if cleaned.contains(' ') || !cleaned.contains('.') {
            cleaned = format!("https://www.google.com/search?q={}", urlencoding::encode(&cleaned).replace("%20", "+"));
        } else {
            cleaned = format!("https://{}", cleaned);
        }

        if !self.dry_run {
            let _ = open::that(&cleaned);
        }
        Ok(json!({"url": cleaned, "opened": true}))
    }

    pub fn open_app(&self, app_id: &str) -> Result<Value, (u16, String)> {
        if app_id.starts_with("custom:") {
            let cust = self.inner.lock().unwrap().custom_apps.get(app_id).cloned();
            let Some(cust) = cust else {
                return Err((404, format!("Unknown custom app id: {}", app_id)));
            };
            if !self.dry_run {
                open::that(&cust.target).map_err(|e| (500, format!("Failed to launch {}: {}", cust.name, e)))?;
            }
            return Ok(json!({"app_id": cust.id, "name": cust.name, "opened": true}));
        }

        if app_id.starts_with("inst:") {
            let mut inst = self.inner.lock().unwrap().installed_apps.get(app_id).cloned();
            if inst.is_none() {
                self.list_installed_apps(false);
                inst = self.inner.lock().unwrap().installed_apps.get(app_id).cloned();
            }
            let Some(inst) = inst else {
                return Err((404, format!("Unknown app id: {}", app_id)));
            };
            if self.dry_run || inst.kind == "dry_run" {
                return Ok(json!({"app_id": inst.id, "name": inst.name, "opened": true}));
            }
            match inst.kind.as_str() {
                "win_startfile" => {
                    open::that(&inst.target).map_err(|e| (500, format!("Failed to launch {}: {}", inst.name, e)))?;
                }
                "mac_app" => {
                    if !run_quiet("open", &["-a", &inst.target]) {
                        return Err((500, format!("Failed to launch {}", inst.name)));
                    }
                }
                "linux_desktop" => {
                    if !run_quiet("gtk-launch", &[&inst.target]) {
                        return Err((500, format!("Failed to launch {}", inst.name)));
                    }
                }
                _ => return Err((500, format!("Unsupported launch kind for {}", inst.name))),
            }
            return Ok(json!({"app_id": inst.id, "name": inst.name, "opened": true}));
        }

        let Some(app) = DEFAULT_APPS.iter().find(|a| a.id == app_id) else {
            return Err((404, format!("Unknown app id: {}", app_id)));
        };
        if let Some(url) = app.url {
            let _ = self.open_url(url);
            return Ok(json!({"app_id": app.id, "name": app.name, "opened": true}));
        }
        if !self.dry_run {
            #[cfg(target_os = "windows")]
            let launched = match app.id {
                "chrome" => run_quiet("cmd", &["/c", "start", "", "chrome"]),
                "vscode" => run_quiet("cmd", &["/c", "start", "", "code"]),
                "terminal" => run_quiet("cmd", &["/c", "start", "", "wt"]),
                "spotify" => run_quiet("cmd", &["/c", "start", "", "spotify"]),
                "discord" => run_quiet("cmd", &["/c", "start", "", "discord"]),
                "calculator" => run_quiet("calc", &[]),
                "notes" => run_quiet("notepad", &[]),
                "files" => run_quiet("explorer", &[]),
                _ => false,
            };
            #[cfg(target_os = "macos")]
            let launched = match app.id {
                "chrome" => run_quiet("open", &["-a", "Google Chrome"]),
                "vscode" => run_quiet("open", &["-a", "Visual Studio Code"]),
                "terminal" => run_quiet("open", &["-a", "Terminal"]),
                "spotify" => run_quiet("open", &["-a", "Spotify"]),
                "discord" => run_quiet("open", &["-a", "Discord"]),
                "calculator" => run_quiet("open", &["-a", "Calculator"]),
                "notes" => run_quiet("open", &["-a", "Notes"]),
                "files" => run_quiet("open", &["."]),
                _ => false,
            };
            #[cfg(target_os = "linux")]
            let launched = match app.id {
                "chrome" => run_quiet("google-chrome", &[]),
                "vscode" => run_quiet("code", &[]),
                "terminal" => run_quiet("x-terminal-emulator", &[]),
                "spotify" => run_quiet("spotify", &[]),
                "discord" => run_quiet("discord", &[]),
                "calculator" => run_quiet("gnome-calculator", &[]),
                "notes" => run_quiet("gedit", &[]),
                "files" => run_quiet("xdg-open", &["."]),
                _ => false,
            };
            if !launched {
                return Err((500, format!("Failed to launch {}", app.name)));
            }
        }
        Ok(json!({"app_id": app.id, "name": app.name, "opened": true}))
    }

    // --- Volume & Media ---

    pub fn set_volume(&self, action: &str, value: Option<i32>, step: i32) -> Result<Value, String> {
        let step = step.clamp(1, 50);
        let (vol, muted) = {
            let mut g = self.inner.lock().unwrap();
            match action {
                "up" => {
                    g.volume = (g.volume + step).min(100);
                    g.muted = false;
                }
                "down" => {
                    g.volume = (g.volume - step).max(0);
                }
                "mute" => {
                    g.muted = !g.muted;
                }
                "set" => {
                    let v = value.ok_or_else(|| "value is required when action='set'".to_string())?;
                    g.volume = v.clamp(0, 100);
                    if g.volume > 0 {
                        g.muted = false;
                    }
                }
                _ => return Err(format!("Unsupported volume action: {}", action)),
            }
            (g.volume, g.muted)
        };

        if !self.dry_run {
            self.apply_os_volume(vol, muted, action);
        }
        Ok(json!({"volume": vol, "muted": muted}))
    }

    fn apply_os_volume(&self, level: i32, muted: bool, action: &str) {
        #[cfg(target_os = "linux")]
        {
            let _ = action;
            let pct = format!("{}%", level);
            if run_sync("pactl", &["set-sink-volume", "@DEFAULT_SINK@", &pct]).is_some() {
                let _ = run_sync("pactl", &["set-sink-mute", "@DEFAULT_SINK@", if muted { "1" } else { "0" }]);
            } else {
                let _ = run_sync("amixer", &["-q", "sset", "Master", &pct]);
                let _ = run_sync("amixer", &["-q", "sset", "Master", if muted { "mute" } else { "unmute" }]);
            }
        }
        #[cfg(target_os = "macos")]
        {
            let _ = action;
            let script = format!("set volume output volume {} output muted {}", level, if muted { "true" } else { "false" });
            let _ = run_sync("osascript", &["-e", &script]);
        }
        #[cfg(target_os = "windows")]
        {
            if !win_set_master_volume(level, muted) {
                match action {
                    "mute" => win_tap_key(0xAD, 1, true),
                    "up" => win_tap_key(0xAF, 5, true),
                    "down" => win_tap_key(0xAE, 5, true),
                    _ => {}
                }
            }
        }
    }

    pub fn media_control(&self, action: &str) -> Result<Value, String> {
        if !matches!(action, "play_pause" | "next" | "prev") {
            return Err(format!("Unsupported media action: {}", action));
        }
        if !self.dry_run {
            #[cfg(target_os = "linux")]
            {
                let cmd = match action {
                    "play_pause" => "play-pause",
                    "next" => "next",
                    _ => "previous",
                };
                run_quiet("playerctl", &[cmd]);
            }
            #[cfg(target_os = "macos")]
            {
                let script = match action {
                    "play_pause" => r#"tell application "Music" to playpause"#,
                    "next" => r#"tell application "Music" to next track"#,
                    _ => r#"tell application "Music" to previous track"#,
                };
                run_quiet("osascript", &["-e", script]);
            }
            #[cfg(target_os = "windows")]
            {
                let vk = match action {
                    "play_pause" => 0xB3,
                    "next" => 0xB0,
                    _ => 0xB1,
                };
                win_tap_key(vk, 1, true);
            }
        }
        Ok(json!({"action": action, "executed": true}))
    }

    // --- Power & Timer ---

    pub fn execute_power(&self, action: &str) -> Result<Value, String> {
        if !matches!(action, "lock" | "sleep" | "restart" | "shutdown") {
            return Err(format!("Unsupported power action: {}", action));
        }
        if !self.dry_run {
            #[cfg(target_os = "windows")]
            match action {
                "shutdown" => { run_quiet("shutdown", &["/s", "/t", "0"]); }
                "restart" => { run_quiet("shutdown", &["/r", "/t", "0"]); }
                "sleep" => {
                    unsafe {
                        let _ = windows::Win32::System::Power::SetSuspendState(false, false, false);
                    }
                }
                "lock" => {
                    unsafe {
                        let _ = windows::Win32::System::Shutdown::LockWorkStation();
                    }
                }
                _ => {}
            }
            #[cfg(target_os = "macos")]
            match action {
                "shutdown" => { run_quiet("osascript", &["-e", r#"tell app "System Events" to shut down"#]); }
                "restart" => { run_quiet("osascript", &["-e", r#"tell app "System Events" to restart"#]); }
                "sleep" => { run_quiet("pmset", &["sleepnow"]); }
                "lock" => { run_quiet("pmset", &["displaysleepnow"]); }
                _ => {}
            }
            #[cfg(target_os = "linux")]
            match action {
                "shutdown" => { run_quiet("systemctl", &["poweroff"]); }
                "restart" => { run_quiet("systemctl", &["reboot"]); }
                "sleep" => { run_quiet("systemctl", &["suspend"]); }
                "lock" if !run_quiet("loginctl", &["lock-session"]) => {
                    run_quiet("xdg-screensaver", &["lock"]);
                }
                _ => {}
            }
        }
        Ok(json!({"action": action, "executed": true, "dry_run": self.dry_run}))
    }

    pub fn schedule_power_timer(self: &Arc<Self>, action: &str, seconds: i64) -> Result<Value, String> {
        if !matches!(action, "shutdown" | "restart" | "sleep") {
            return Err(format!("Unsupported timer action: {}", action));
        }
        if !(5..=86400).contains(&seconds) {
            return Err("Timer must be between 5 and 86400 seconds".to_string());
        }
        let (gen, out) = {
            let mut g = self.inner.lock().unwrap();
            g.timer.generation = g.timer.generation.wrapping_add(1);
            let gen = g.timer.generation;
            g.timer.action = Some(action.to_string());
            g.timer.total_seconds = seconds;
            g.timer.ends_at = Some(unix_now_f64() + seconds as f64);
            (gen, g.timer.to_json())
        };

        let ctrl = Arc::clone(self);
        let act = action.to_string();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(seconds as u64));
            let should_fire = {
                let mut g = ctrl.inner.lock().unwrap();
                if g.timer.generation == gen && g.timer.action.is_some() {
                    g.timer.action = None;
                    g.timer.total_seconds = 0;
                    g.timer.ends_at = None;
                    true
                } else {
                    false
                }
            };
            if should_fire {
                let _ = ctrl.execute_power(&act);
            }
        });

        Ok(out)
    }

    pub fn cancel_power_timer(&self) -> Value {
        let mut g = self.inner.lock().unwrap();
        g.timer.generation = g.timer.generation.wrapping_add(1);
        g.timer.action = None;
        g.timer.total_seconds = 0;
        g.timer.ends_at = None;
        g.timer.to_json()
    }

    pub fn get_power_timer(&self) -> Value {
        self.inner.lock().unwrap().timer.to_json()
    }

    // --- Status ---

    pub fn get_status(&self) -> Value {
        let (cpu_percent, memory_percent, vol, muted, bright, blackout, timer_info, pomo_info, mon_idx) = {
            let mut g = self.inner.lock().unwrap();
            let (cpu, mem) = if self.dry_run {
                (0.0, 0.0)
            } else {
                g.sys.refresh_cpu_usage();
                g.sys.refresh_memory();
                let cpu = g.sys.global_cpu_usage() as f64;
                let total = g.sys.total_memory().max(1) as f64;
                let used = g.sys.used_memory() as f64;
                ((cpu * 10.0).round() / 10.0, ((used / total) * 1000.0).round() / 10.0)
            };
            let now = unix_now_f64();
            let pomo_info = if let Some(ref p) = g.pomodoro {
                let rem = (p.ends_at - now).round() as i64;
                if p.active && rem > 0 {
                    json!({"active": true, "label": p.label, "remaining_seconds": rem})
                } else {
                    g.pomodoro = None;
                    json!({"active": false, "label": "", "remaining_seconds": 0})
                }
            } else {
                json!({"active": false, "label": "", "remaining_seconds": 0})
            };
            (
                cpu,
                mem,
                g.volume,
                g.muted,
                g.brightness,
                g.blackout,
                g.timer.to_json(),
                pomo_info,
                g.monitor_index,
            )
        };

        let host = hostname::get()
            .ok()
            .and_then(|h| h.into_string().ok())
            .unwrap_or_else(|| "PC".to_string());

        json!({
            "hostname": host,
            "os": os_name(),
            "os_release": System::os_version().unwrap_or_default(),
            "ip": get_lan_ip(),
            "dry_run": self.dry_run,
            "uptime_seconds": self.started_at.elapsed().as_secs(),
            "cpu_percent": cpu_percent,
            "cpu_temp": Value::Null,
            "gpu_name": Value::Null,
            "gpu_percent": Value::Null,
            "gpu_temp": Value::Null,
            "memory_percent": memory_percent,
            "battery_percent": Value::Null,
            "volume": vol,
            "muted": muted,
            "brightness": bright,
            "blackout": blackout,
            "now_playing": self.get_now_playing(),
            "power_timer": timer_info,
            "pomodoro": pomo_info,
            "monitor_index": mon_idx,
            "monitor_count": 1,
            "shared_file": self.get_shared_file_meta(),
        })
    }

    // --- Screen & Webcam Capture ---

    pub fn capture_screen_jpeg(&self, max_width: u32, quality: u8) -> Option<Vec<u8>> {
        if self.dry_run {
            return None;
        }
        #[cfg(target_os = "linux")]
        {
            let tmp = std::env::temp_dir().join(format!("remoteit_scr_{}.png", std::process::id()));
            let tmp_s = tmp.to_string_lossy().into_owned();
            let ok = run_sync("grim", &[&tmp_s]).is_some()
                || run_sync("gnome-screenshot", &["-f", &tmp_s]).is_some()
                || run_sync("scrot", &["-o", &tmp_s]).is_some();
            if ok && tmp.is_file() {
                let res = encode_image_file_to_jpeg(&tmp, max_width, quality);
                let _ = fs::remove_file(&tmp);
                return res;
            }
        }
        #[cfg(target_os = "macos")]
        {
            let tmp = std::env::temp_dir().join(format!("remoteit_scr_{}.png", std::process::id()));
            let tmp_s = tmp.to_string_lossy().into_owned();
            if run_sync("screencapture", &["-x", &tmp_s]).is_some() && tmp.is_file() {
                let res = encode_image_file_to_jpeg(&tmp, max_width, quality);
                let _ = fs::remove_file(&tmp);
                return res;
            }
        }
        #[cfg(target_os = "windows")]
        {
            let tmp = std::env::temp_dir().join(format!("remoteit_scr_{}.png", std::process::id()));
            let tmp_s = tmp.to_string_lossy().replace('\'', "''");
            let ps = format!(
                "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; \
                 $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; \
                 $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height); \
                 $g = [System.Drawing.Graphics]::FromImage($bmp); \
                 $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); \
                 $bmp.Save('{}', [System.Drawing.Imaging.ImageFormat]::Png); \
                 $g.Dispose(); $bmp.Dispose()",
                tmp_s
            );
            if run_sync("powershell", &["-NoProfile", "-Command", &ps]).is_some() && tmp.is_file() {
                let res = encode_image_file_to_jpeg(&tmp, max_width, quality);
                let _ = fs::remove_file(&tmp);
                return res;
            }
        }
        None
    }

    pub fn capture_webcam_jpeg(&self, camera_index: u32, max_width: u32, _quality: u8) -> Option<Vec<u8>> {
        if self.dry_run {
            return None;
        }
        let idx = camera_index.min(4);
        let scale = format!("scale='min({},iw)':-1", max_width);
        #[cfg(target_os = "linux")]
        {
            let dev = format!("/dev/video{}", idx);
            if Path::new(&dev).exists() {
                let out = Command::new("ffmpeg")
                    .args(["-y", "-f", "video4linux2", "-i", &dev, "-frames:v", "1", "-vf", &scale, "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"])
                    .stderr(Stdio::null())
                    .output()
                    .ok()?;
                if out.stdout.starts_with(&[0xff, 0xd8]) {
                    return Some(out.stdout);
                }
            }
        }
        #[cfg(target_os = "macos")]
        {
            let idx_s = idx.to_string();
            let out = Command::new("ffmpeg")
                .args(["-y", "-f", "avfoundation", "-framerate", "30", "-i", &idx_s, "-frames:v", "1", "-vf", &scale, "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"])
                .stderr(Stdio::null())
                .output()
                .ok()?;
            if out.stdout.starts_with(&[0xff, 0xd8]) {
                return Some(out.stdout);
            }
        }
        let _ = (idx, scale);
        None
    }

    // --- Mouse & Keyboard ---

    pub fn mouse_control(&self, cmd: MouseCommand<'_>) -> Value {
        if !self.dry_run {
            #[cfg(target_os = "linux")]
            {
                let btn = match cmd.button {
                    "right" => "3",
                    "middle" => "2",
                    _ => "1",
                };
                match cmd.action {
                    "move" => { run_quiet("xdotool", &["mousemove_relative", "--", &cmd.dx.to_string(), &cmd.dy.to_string()]); }
                    "click" => { run_quiet("xdotool", &["click", btn]); }
                    "double_click" => { run_quiet("xdotool", &["click", "--repeat", "2", btn]); }
                    "scroll" => {
                        let dir = if cmd.delta >= 0 { "4" } else { "5" };
                        run_quiet("xdotool", &["click", dir]);
                    }
                    _ => {}
                }
            }
            #[cfg(target_os = "windows")]
            {
                win_mouse_control(cmd);
            }
        }
        json!({"ok": true, "action": cmd.action})
    }

    pub fn keyboard_control(&self, text: Option<&str>, key: Option<&str>, press_enter: bool) -> Value {
        if !self.dry_run {
            #[cfg(target_os = "linux")]
            {
                if let Some(t) = text {
                    if !t.is_empty() {
                        run_quiet("xdotool", &["type", "--clearmodifiers", t]);
                    }
                }
                if let Some(k) = key {
                    if !k.is_empty() {
                        run_quiet("xdotool", &["key", k]);
                    }
                }
                if press_enter {
                    run_quiet("xdotool", &["key", "Return"]);
                }
            }
            #[cfg(target_os = "windows")]
            {
                if let Some(t) = text {
                    for ch in t.chars() {
                        win_send_unicode_char(ch);
                    }
                }
                if let Some(k) = key {
                    win_send_named_key(k);
                }
                if press_enter {
                    win_tap_key(0x0D, 1, false);
                }
            }
            let _ = (text, key, press_enter);
        }
        json!({"ok": true})
    }

    // --- Clipboard ---

    pub fn get_clipboard(&self) -> Value {
        if self.dry_run {
            return json!({"text": ""});
        }
        let text = arboard::Clipboard::new()
            .and_then(|mut c| c.get_text())
            .unwrap_or_default();
        json!({"text": text})
    }

    pub fn set_clipboard(&self, text: &str) -> Value {
        if !self.dry_run {
            if let Ok(mut cb) = arboard::Clipboard::new() {
                let _ = cb.set_text(text.to_string());
            }
        }
        json!({"ok": true, "length": text.len()})
    }

    // --- File Uploads (Phone -> PC) ---

    fn resolve_upload_dir(target_dir: Option<&str>) -> Result<PathBuf, String> {
        if let Some(raw) = target_dir.map(|s| s.trim()).filter(|s| !s.is_empty()) {
            let p = PathBuf::from(raw);
            if !p.exists() || !p.is_dir() {
                return Err("Target folder does not exist".to_string());
            }
            return Ok(p);
        }
        let downloads = dirs::download_dir().unwrap_or_else(|| {
            dirs::home_dir().unwrap_or_else(|| PathBuf::from(".")).join("Downloads")
        });
        fs::create_dir_all(&downloads).map_err(|e| e.to_string())?;
        Ok(downloads)
    }

    pub fn save_uploaded_file(
        &self,
        filename: &str,
        data_base64: &str,
        open_after: bool,
        target_dir: Option<&str>,
    ) -> Result<Value, String> {
        let raw = B64.decode(data_base64.trim()).map_err(|e| format!("Invalid base64: {}", e))?;
        let safe = sanitize_filename(filename);
        let can_open = open_after && is_safe_open_ext(&safe);
        if self.dry_run {
            let folder_lbl = target_dir.map(|s| s.trim()).filter(|s| !s.is_empty()).unwrap_or("Downloads");
            return Ok(json!({
                "ok": true,
                "filename": safe,
                "size": raw.len(),
                "path": format!("{}/{}", folder_lbl, safe),
                "opened": can_open,
            }));
        }
        let downloads = Self::resolve_upload_dir(target_dir)?;
        let dest = unique_dest_path(&downloads, &safe);
        fs::write(&dest, &raw).map_err(|e| e.to_string())?;
        let opened = if can_open { open::that(&dest).is_ok() } else { false };
        Ok(json!({
            "ok": true,
            "filename": dest.file_name().and_then(|s| s.to_str()).unwrap_or(&safe),
            "size": raw.len(),
            "path": dest.to_string_lossy(),
            "opened": opened,
        }))
    }

    pub fn cleanup_stale_upload_parts(downloads: &Path, max_age_sec: f64) -> usize {
        let mut removed = 0;
        let now = SystemTime::now();
        let Ok(entries) = fs::read_dir(downloads) else {
            return 0;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let fname = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
            if fname.starts_with(".remoteit_upload_") && fname.ends_with(".part") {
                if let Ok(meta) = p.metadata() {
                    if let Ok(mtime) = meta.modified() {
                        let age = now.duration_since(mtime).map(|d| d.as_secs_f64()).unwrap_or(0.0);
                        if age > max_age_sec && fs::remove_file(&p).is_ok() {
                            removed += 1;
                        }
                    }
                }
            }
        }
        removed
    }

    #[allow(clippy::too_many_arguments)]
    pub fn save_upload_chunk(
        &self,
        upload_id: &str,
        filename: &str,
        chunk_index: i64,
        total_chunks: i64,
        data_base64: &str,
        open_after: bool,
        target_dir: Option<&str>,
    ) -> Result<Value, String> {
        let safe_id: String = upload_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .take(48)
            .collect();
        if safe_id.is_empty() {
            return Err("Invalid upload_id".to_string());
        }
        if total_chunks < 1 || chunk_index < 0 || chunk_index >= total_chunks {
            return Err("Invalid chunk index".to_string());
        }
        let max_mb: usize = std::env::var("REMOTEIT_MAX_UPLOAD_MB")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(2048)
            .max(10);
        let max_bytes = max_mb.saturating_mul(1024 * 1024);

        let raw = B64.decode(data_base64.trim()).map_err(|e| format!("Invalid base64: {}", e))?;
        let safe = sanitize_filename(filename);
        let is_last = chunk_index == total_chunks - 1;
        let can_open = open_after && is_safe_open_ext(&safe);

        {
            let mut g = self.inner.lock().unwrap();
            if chunk_index == 0 && !g.upload_chunks.contains_key(&safe_id) {
                g.upload_chunks.insert(
                    safe_id.clone(),
                    UploadTracker { next: 0, bytes: 0, total: total_chunks },
                );
            }
            let Some(st) = g.upload_chunks.get_mut(&safe_id) else {
                return Err(format!("Out-of-order or duplicate chunk {}", chunk_index));
            };
            if st.next != chunk_index || st.total != total_chunks {
                return Err(format!("Out-of-order or duplicate chunk {}", chunk_index));
            }
            if st.bytes.saturating_add(raw.len()) > max_bytes {
                g.upload_chunks.remove(&safe_id);
                return Err("Upload exceeds maximum allowed size".to_string());
            }
            st.next = chunk_index + 1;
            st.bytes = st.bytes.saturating_add(raw.len());
            if is_last {
                g.upload_chunks.remove(&safe_id);
            }
        }

        if self.dry_run {
            let folder_lbl = target_dir.map(|s| s.trim()).filter(|s| !s.is_empty()).unwrap_or("Downloads");
            return Ok(json!({
                "ok": true,
                "done": is_last,
                "chunk_index": chunk_index,
                "filename": safe,
                "size": raw.len(),
                "path": format!("{}/{}", folder_lbl, safe),
                "opened": is_last && can_open,
            }));
        }

        let downloads = Self::resolve_upload_dir(target_dir)?;
        if chunk_index == 0 {
            Self::cleanup_stale_upload_parts(&downloads, 1800.0);
        }
        let part = downloads.join(format!(".remoteit_upload_{}.part", safe_id));
        let mut fh = if chunk_index == 0 {
            OpenOptions::new().create(true).write(true).truncate(true).open(&part)
        } else {
            OpenOptions::new().create(true).append(true).open(&part)
        }
        .map_err(|e| e.to_string())?;
        if let Err(e) = fh.write_all(&raw) {
            let _ = fs::remove_file(&part);
            return Err(e.to_string());
        }
        drop(fh);

        if !is_last {
            return Ok(json!({"ok": true, "done": false, "chunk_index": chunk_index}));
        }

        let dest = unique_dest_path(&downloads, &safe);
        if let Err(e) = fs::rename(&part, &dest) {
            let _ = fs::remove_file(&part);
            return Err(e.to_string());
        }
        let total_size = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
        let opened = if can_open { open::that(&dest).is_ok() } else { false };
        Ok(json!({
            "ok": true,
            "done": true,
            "filename": dest.file_name().and_then(|s| s.to_str()).unwrap_or(&safe),
            "size": total_size,
            "path": dest.to_string_lossy(),
            "opened": opened,
        }))
    }

    // --- Brightness ---

    pub fn set_brightness(&self, level: i32) -> Value {
        let lvl = level.clamp(5, 100);
        self.inner.lock().unwrap().brightness = Some(lvl);
        if self.dry_run {
            return json!({"brightness": lvl, "supported": true});
        }
        let mut supported = false;
        #[cfg(target_os = "linux")]
        {
            if run_sync("brightnessctl", &["set", &format!("{}%", lvl)]).is_some() {
                supported = true;
            }
        }
        #[cfg(target_os = "macos")]
        {
            let val = format!("{:.2}", lvl as f64 / 100.0);
            if run_sync("brightness", &[&val]).is_some() {
                supported = true;
            }
        }
        #[cfg(target_os = "windows")]
        {
            let ps = format!(
                "(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1, {})",
                lvl
            );
            supported = run_sync("powershell", &["-NoProfile", "-Command", &ps]).is_some();
        }
        json!({"brightness": lvl, "supported": supported})
    }

    // --- Windows ---

    pub fn list_windows(&self) -> Vec<Value> {
        if self.dry_run {
            return Vec::new();
        }
        #[cfg(target_os = "windows")]
        {
            return win_list_windows();
        }
        #[cfg(not(target_os = "windows"))]
        {
            Vec::new()
        }
    }

    pub fn window_action(&self, hwnd: i64, action: &str) -> Result<Value, String> {
        if !matches!(action, "focus" | "close") {
            return Err(format!("Unsupported window action: {}", action));
        }
        if !self.dry_run {
            #[cfg(target_os = "windows")]
            {
                win_window_action(hwnd as isize, action);
            }
            let _ = hwnd;
        }
        Ok(json!({"ok": true, "hwnd": hwnd, "action": action}))
    }

    // --- Scenes, Now Playing, Presentation, Overlays ---

    pub fn run_scene(&self, scene: &str) -> Value {
        match scene {
            "cinema" => {
                let _ = self.set_brightness(25);
                let _ = self.set_volume("set", Some(70), 10);
            }
            "sleep" => {
                let _ = self.set_brightness(10);
                let _ = self.set_volume("set", Some(15), 10);
            }
            "panic" => {
                let _ = self.set_volume("set", Some(0), 10);
                let _ = self.execute_power("lock");
            }
            _ => {}
        }
        json!({"ok": true, "scene": scene})
    }

    pub fn get_now_playing(&self) -> Value {
        if !self.dry_run {
            #[cfg(target_os = "linux")]
            if let Some(meta) = run_sync("playerctl", &["metadata", "--format", "{{status}}|{{title}}|{{artist}}"]) {
                let parts: Vec<&str> = meta.splitn(3, '|').collect();
                if parts.len() == 3 {
                    return json!({
                        "playing": parts[0].eq_ignore_ascii_case("playing"),
                        "title": parts[1],
                        "artist": parts[2],
                    });
                }
            }
        }
        json!({"playing": false, "title": "", "artist": ""})
    }

    pub fn present_control(&self, action: &str) -> Value {
        let key = match action {
            "next" => "Right",
            "prev" => "Left",
            "start" => "F5",
            "exit" => "Escape",
            "black" => "b",
            "white" => "w",
            _ => "Right",
        };
        let _ = self.keyboard_control(None, Some(key), false);
        json!({"ok": true, "action": action})
    }

    pub fn beam_toast(&self, message: &str, duration: f64) -> Result<Value, String> {
        let clean = message.trim();
        if clean.is_empty() {
            return Err("Message cannot be empty".to_string());
        }
        let dur = duration.clamp(1.5, 15.0);
        self.emit_overlay(json!({"kind": "toast", "message": clean, "duration": dur}));
        Ok(json!({"ok": true, "message": clean, "duration": dur}))
    }

    pub fn set_laser(&self, active: bool, x: Option<f64>, y: Option<f64>, color: &str) -> Value {
        self.emit_overlay(json!({"kind": "laser", "active": active, "x": x, "y": y, "color": color}));
        json!({"ok": true, "active": active})
    }

    pub fn set_blackout(&self, active: bool) -> Value {
        self.inner.lock().unwrap().blackout = active;
        self.emit_overlay(json!({"kind": "blackout", "active": active}));
        json!({"ok": true, "blackout": active})
    }

    pub fn draw_control(&self, cmd: DrawCommand<'_>) -> Result<Value, String> {
        if !matches!(cmd.action, "stroke" | "clear") {
            return Err(format!("Unsupported draw action: {}", cmd.action));
        }
        let w = cmd.width.clamp(2, 14);
        self.emit_overlay(json!({
            "kind": "draw",
            "action": cmd.action,
            "x0": cmd.x0.clamp(0.0, 1.0),
            "y0": cmd.y0.clamp(0.0, 1.0),
            "x1": cmd.x1.clamp(0.0, 1.0),
            "y1": cmd.y1.clamp(0.0, 1.0),
            "color": cmd.color,
            "width": w,
        }));
        Ok(json!({"ok": true, "action": cmd.action}))
    }

    pub fn pomodoro_control(&self, action: &str, minutes: i32, label: &str) -> Result<Value, String> {
        if !matches!(action, "start" | "stop") {
            return Err(format!("Unsupported pomodoro action: {}", action));
        }
        let mins = minutes.clamp(1, 180);
        let clean_label: String = label
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '_' | '-'))
            .collect::<String>()
            .trim()
            .to_uppercase()
            .chars()
            .take(16)
            .collect();
        let final_label = if clean_label.is_empty() { "FOCUS".to_string() } else { clean_label };
        {
            let mut g = self.inner.lock().unwrap();
            if action == "start" {
                g.pomodoro = Some(PomodoroState {
                    active: true,
                    label: final_label.clone(),
                    ends_at: unix_now_f64() + (mins as f64) * 60.0,
                });
            } else {
                g.pomodoro = None;
            }
        }
        self.emit_overlay(json!({"kind": "pomodoro", "action": action, "minutes": mins, "label": final_label}));
        Ok(json!({"ok": true, "action": action, "minutes": mins, "label": final_label}))
    }

    // --- Mixer & Audio Devices & Monitors ---

    pub fn parse_pactl_mixer(raw: &str) -> Vec<Value> {
        let mut apps = Vec::new();
        let mut cur_id: Option<i64> = None;
        let mut cur_muted = false;
        let mut cur_vol: i32 = 100;
        let mut cur_name = String::new();

        static PCT_RE: OnceLock<Regex> = OnceLock::new();
        let pct_re = PCT_RE.get_or_init(|| Regex::new(r"(\d+)%").unwrap());

        let flush = |apps: &mut Vec<Value>, id: Option<i64>, name: &str, vol: i32, muted: bool| {
            if let Some(pid) = id {
                if !name.is_empty() {
                    apps.push(json!({"pid": pid, "name": name, "volume": vol.clamp(0, 100), "muted": muted}));
                }
            }
        };

        for line in raw.lines() {
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix("Sink Input #") {
                flush(&mut apps, cur_id, &cur_name, cur_vol, cur_muted);
                cur_id = rest.trim().parse::<i64>().ok();
                cur_muted = false;
                cur_vol = 100;
                cur_name.clear();
            } else if let Some(rest) = trimmed.strip_prefix("Mute:") {
                cur_muted = rest.trim().eq_ignore_ascii_case("yes");
            } else if trimmed.starts_with("Volume:") {
                if let Some(cap) = pct_re.captures(trimmed) {
                    if let Ok(v) = cap[1].parse::<i32>() {
                        cur_vol = v;
                    }
                }
            } else if let Some(rest) = trimmed.strip_prefix("application.name =") {
                cur_name = rest.trim().trim_matches('"').to_string();
            }
        }
        flush(&mut apps, cur_id, &cur_name, cur_vol, cur_muted);
        apps
    }

    pub fn get_mixer(&self) -> Vec<Value> {
        if self.dry_run {
            return Vec::new();
        }
        #[cfg(target_os = "linux")]
        if let Some(raw) = run_sync("pactl", &["list", "sink-inputs"]) {
            return Self::parse_pactl_mixer(&raw);
        }
        Vec::new()
    }

    pub fn set_app_volume(&self, pid: i64, volume: Option<i32>, muted: Option<bool>) -> Value {
        if !self.dry_run {
            #[cfg(target_os = "linux")]
            {
                let pid_s = pid.to_string();
                if let Some(v) = volume {
                    let _ = run_sync("pactl", &["set-sink-input-volume", &pid_s, &format!("{}%", v.clamp(0, 100))]);
                }
                if let Some(m) = muted {
                    let _ = run_sync("pactl", &["set-sink-input-mute", &pid_s, if m { "1" } else { "0" }]);
                }
            }
        }
        json!({"ok": true, "pid": pid, "volume": volume, "muted": muted})
    }

    pub fn list_audio_devices(&self) -> Vec<Value> {
        if self.dry_run {
            return Vec::new();
        }
        #[cfg(target_os = "linux")]
        if let Some(raw) = run_sync("pactl", &["list", "short", "sinks"]) {
            let def = run_sync("pactl", &["get-default-sink"]).unwrap_or_default();
            return raw
                .lines()
                .filter_map(|line| {
                    let cols: Vec<&str> = line.split('\t').collect();
                    let name = cols.get(1)?.trim();
                    Some(json!({"id": name, "name": name, "default": name == def.trim()}))
                })
                .collect();
        }
        Vec::new()
    }

    pub fn set_audio_device(&self, device_id: &str) -> Result<Value, String> {
        if device_id.trim().is_empty() {
            return Err("Device id is required".to_string());
        }
        if !self.dry_run {
            #[cfg(target_os = "linux")]
            {
                let _ = run_sync("pactl", &["set-default-sink", device_id]);
            }
        }
        Ok(json!({"ok": true, "id": device_id}))
    }

    pub fn list_monitors(&self) -> Vec<Value> {
        vec![json!({"index": 1, "name": "Primary Monitor", "width": 1920, "height": 1080})]
    }

    pub fn get_monitor_index(&self) -> usize {
        self.inner.lock().unwrap().monitor_index
    }

    pub fn set_monitor(&self, index: usize) -> Value {
        let idx = index.clamp(1, 16);
        self.inner.lock().unwrap().monitor_index = idx;
        json!({"ok": true, "active": idx})
    }

    // --- Shared File (PC -> Phone) ---

    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    pub fn set_shared_file(&self, filename: &str, data_bytes: Option<Vec<u8>>, file_path: Option<PathBuf>) -> Value {
        let safe = sanitize_filename(filename);
        let mut id_bytes = [0u8; 6];
        rand::thread_rng().fill_bytes(&mut id_bytes);
        let file_id: String = id_bytes.iter().map(|b| format!("{:02x}", b)).collect();

        let (size, data, path) = if let Some(p) = file_path.filter(|p| p.is_file()) {
            let sz = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            (sz, None, Some(p))
        } else {
            let raw = data_bytes.unwrap_or_default();
            let sz = raw.len() as u64;
            (sz, Some(raw), None)
        };

        self.inner.lock().unwrap().shared_file = Some(SharedFile {
            id: file_id.clone(),
            filename: safe.clone(),
            size,
            data,
            path,
        });
        json!({"available": true, "id": file_id, "filename": safe, "size": size})
    }

    pub fn get_shared_file_meta(&self) -> Value {
        let g = self.inner.lock().unwrap();
        match &g.shared_file {
            Some(sf) => json!({"available": true, "id": sf.id, "filename": sf.filename, "size": sf.size}),
            None => json!({"available": false, "id": Value::Null, "filename": Value::Null, "size": 0}),
        }
    }

    pub fn get_shared_file_data(&self) -> Option<Value> {
        let sf = self.inner.lock().unwrap().shared_file.clone()?;
        let raw = if let Some(ref p) = sf.path {
            fs::read(p).ok()?
        } else {
            sf.data.unwrap_or_default()
        };
        Some(json!({
            "id": sf.id,
            "filename": sf.filename,
            "size": raw.len(),
            "data_base64": B64.encode(&raw),
        }))
    }

    pub fn get_shared_file_chunk(&self, offset: u64, length: usize) -> Option<Value> {
        let sf = self.inner.lock().unwrap().shared_file.clone()?;
        let off = offset.min(sf.size);
        let req_len = length.clamp(1, 8 * 1024 * 1024);
        let chunk = if let Some(ref p) = sf.path {
            let mut fh = fs::File::open(p).ok()?;
            fh.seek(SeekFrom::Start(off)).ok()?;
            let mut buf = vec![0u8; req_len];
            let n = fh.read(&mut buf).ok()?;
            buf.truncate(n);
            buf
        } else {
            let raw = sf.data.unwrap_or_default();
            let start = (off as usize).min(raw.len());
            let end = (start + req_len).min(raw.len());
            raw[start..end].to_vec()
        };
        let next_off = off + chunk.len() as u64;
        Some(json!({
            "id": sf.id,
            "filename": sf.filename,
            "size": sf.size,
            "offset": off,
            "length": chunk.len(),
            "eof": next_off >= sf.size,
            "data_base64": B64.encode(&chunk),
        }))
    }

    pub fn clear_shared_file(&self) -> Value {
        self.inner.lock().unwrap().shared_file = None;
        json!({"ok": true, "available": false})
    }

    // --- Full PC File Explorer ---

    fn validate_single_name(name: &str, kind: &str) -> Result<String, String> {
        let cleaned = name.trim();
        if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
            return Err(format!("{} cannot be empty", kind));
        }
        if cleaned.len() > 180 {
            return Err(format!("{} is too long", kind));
        }
        if cleaned.contains('/') || cleaned.contains('\\') || cleaned.chars().any(|c| (c as u32) < 32) {
            return Err(format!("{} contains invalid characters", kind));
        }
        Ok(cleaned.to_string())
    }

    fn is_protected_path(target: &Path) -> bool {
        let resolved = fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
        if resolved.parent().is_none() || resolved.parent() == Some(resolved.as_path()) {
            return true;
        }
        if let Some(home) = dirs::home_dir() {
            let home_res = fs::canonicalize(&home).unwrap_or(home);
            if resolved == home_res {
                return true;
            }
        }
        let norm = resolved
            .to_string_lossy()
            .trim_start_matches("\\\\?\\")
            .trim_end_matches(['/', '\\'])
            .to_lowercase();
        matches!(
            norm.as_str(),
            "c:\\windows"
                | "c:\\program files"
                | "c:\\program files (x86)"
                | "c:\\users"
                | "/bin"
                | "/boot"
                | "/dev"
                | "/etc"
                | "/home"
                | "/lib"
                | "/proc"
                | "/root"
                | "/sbin"
                | "/sys"
                | "/system"
                | "/usr"
                | "/users"
                | "/var"
        )
    }

    fn guess_mime(filename: &str) -> &'static str {
        let ext = Path::new(filename)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();
        match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            "bmp" => "image/bmp",
            "pdf" => "application/pdf",
            "txt" | "log" | "ini" | "cfg" | "env" => "text/plain",
            "md" => "text/markdown",
            "json" => "application/json",
            "html" | "htm" => "text/html",
            "css" => "text/css",
            "js" | "mjs" | "ts" => "text/javascript",
            "csv" => "text/csv",
            "xml" => "application/xml",
            "mp4" => "video/mp4",
            "webm" => "video/webm",
            "mov" => "video/quicktime",
            "mp3" => "audio/mpeg",
            "wav" => "audio/wav",
            "ogg" => "audio/ogg",
            "zip" => "application/zip",
            _ => "application/octet-stream",
        }
    }

    pub fn get_file_roots(&self) -> Value {
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
        let candidates: Vec<(&str, Option<PathBuf>)> = vec![
            ("Home", Some(home.clone())),
            ("Desktop", dirs::desktop_dir().or_else(|| Some(home.join("Desktop")))),
            ("Downloads", dirs::download_dir().or_else(|| Some(home.join("Downloads")))),
            ("Documents", dirs::document_dir().or_else(|| Some(home.join("Documents")))),
            ("Pictures", dirs::picture_dir().or_else(|| Some(home.join("Pictures")))),
            ("Videos", dirs::video_dir().or_else(|| Some(home.join("Videos")))),
            ("Music", dirs::audio_dir().or_else(|| Some(home.join("Music")))),
        ];
        let mut shortcuts = Vec::new();
        for (label, opt) in candidates {
            if let Some(p) = opt {
                if p.exists() && p.is_dir() {
                    shortcuts.push(json!({"name": label, "path": p.to_string_lossy()}));
                }
            }
        }

        let mut drives = Vec::new();
        #[cfg(target_os = "windows")]
        {
            for letter in b'A'..=b'Z' {
                let root = format!("{}:\\", letter as char);
                if Path::new(&root).exists() {
                    drives.push(json!({
                        "name": format!("{}:", letter as char),
                        "path": root,
                        "free": 0,
                        "total": 0,
                    }));
                }
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            drives.push(json!({"name": "/", "path": "/", "free": 0, "total": 0}));
            let mount_bases: &[&str] = if cfg!(target_os = "macos") {
                &["/Volumes"]
            } else {
                &["/mnt", "/media"]
            };
            for base in mount_bases {
                if let Ok(rd) = fs::read_dir(base) {
                    let mut children: Vec<PathBuf> = rd
                        .flatten()
                        .map(|e| e.path())
                        .filter(|p| p.is_dir())
                        .collect();
                    children.sort();
                    for child in children {
                        if let Some(name) = child.file_name().and_then(|s| s.to_str()) {
                            if !name.starts_with('.') {
                                drives.push(json!({
                                    "name": name,
                                    "path": child.to_string_lossy(),
                                    "free": 0,
                                    "total": 0,
                                }));
                            }
                        }
                    }
                }
            }
        }

        let sep = std::path::MAIN_SEPARATOR.to_string();
        json!({
            "os": os_name(),
            "sep": sep,
            "home": home.to_string_lossy(),
            "shortcuts": shortcuts,
            "drives": drives,
        })
    }

    pub fn list_directory(&self, path: &str, query: &str, show_hidden: bool, limit: usize) -> Result<Value, (u16, String)> {
        let sep = std::path::MAIN_SEPARATOR.to_string();
        let raw_path = path.trim();
        if raw_path == "__roots__" {
            let roots = self.get_file_roots();
            let items: Vec<Value> = roots
                .get("drives")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .map(|d| {
                    json!({
                        "name": d.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                        "path": d.get("path").and_then(|v| v.as_str()).unwrap_or(""),
                        "is_dir": true,
                        "is_drive": true,
                        "size": d.get("total").and_then(|v| v.as_u64()).unwrap_or(0),
                        "free": d.get("free").and_then(|v| v.as_u64()).unwrap_or(0),
                        "mtime": 0,
                        "ext": "",
                    })
                })
                .collect();
            let total = items.len();
            return Ok(json!({
                "path": "__roots__",
                "parent": "",
                "is_root": true,
                "sep": sep,
                "total": total,
                "truncated": false,
                "items": items,
            }));
        }

        let target = if raw_path.is_empty() {
            dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
        } else {
            PathBuf::from(raw_path)
        };
        if !target.exists() {
            return Err((404, format!("Path not found: {}", target.to_string_lossy())));
        }
        if !target.is_dir() {
            return Err((400, format!("Not a directory: {}", target.to_string_lossy())));
        }

        let q_low = query.trim().to_lowercase();
        let max_items = limit.clamp(20, 1000);
        let rd = fs::read_dir(&target).map_err(|e| (400, format!("Permission denied: {}", e)))?;
        let mut entries: Vec<(bool, String, Value)> = Vec::new();
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !show_hidden && name.starts_with('.') {
                continue;
            }
            if !q_low.is_empty() && !name.to_lowercase().contains(&q_low) {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let is_dir = meta.is_dir();
            let size = if is_dir { 0 } else { meta.len() };
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let ext = if is_dir {
                String::new()
            } else {
                Path::new(&name)
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(|s| format!(".{}", s.to_lowercase()))
                    .unwrap_or_default()
            };
            let p_str = entry.path().to_string_lossy().to_string();
            entries.push((
                is_dir,
                name.to_lowercase(),
                json!({
                    "name": name,
                    "path": p_str,
                    "is_dir": is_dir,
                    "size": size,
                    "mtime": mtime,
                    "ext": ext,
                }),
            ));
        }

        entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        let total = entries.len();
        let truncated = total > max_items;
        let items: Vec<Value> = entries.into_iter().take(max_items).map(|(_, _, v)| v).collect();

        let resolved = fs::canonicalize(&target).unwrap_or(target);
        let disp_path = resolved
            .to_string_lossy()
            .trim_start_matches("\\\\?\\")
            .to_string();
        let clean_path = PathBuf::from(&disp_path);
        let at_fs_root = clean_path.parent().is_none() || clean_path.parent() == Some(clean_path.as_path());
        let parent_str = if at_fs_root {
            if cfg!(target_os = "windows") {
                "__roots__".to_string()
            } else {
                String::new()
            }
        } else {
            clean_path
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default()
        };

        Ok(json!({
            "path": disp_path,
            "parent": parent_str,
            "is_root": at_fs_root && !cfg!(target_os = "windows"),
            "sep": sep,
            "total": total,
            "truncated": truncated,
            "items": items,
        }))
    }

    pub fn read_file_chunk(&self, path: &str, offset: u64, length: usize) -> Result<Value, (u16, String)> {
        let raw_path = path.trim();
        if raw_path.is_empty() {
            return Err((400, "Missing file path".to_string()));
        }
        let target = PathBuf::from(raw_path);
        if !target.exists() {
            return Err((404, format!("File not found: {}", raw_path)));
        }
        if !target.is_file() {
            return Err((400, format!("Not a regular file: {}", raw_path)));
        }
        let total_size = fs::metadata(&target)
            .map(|m| m.len())
            .map_err(|e| (400, format!("Cannot read file: {}", e)))?;
        let off = offset.min(total_size);
        let req_len = length.clamp(1, 8 * 1024 * 1024);
        let mut fh = fs::File::open(&target).map_err(|e| (400, format!("Permission denied: {}", e)))?;
        fh.seek(SeekFrom::Start(off)).map_err(|e| (400, e.to_string()))?;
        let mut buf = vec![0u8; req_len];
        let n = fh.read(&mut buf).map_err(|e| (400, e.to_string()))?;
        buf.truncate(n);
        let next_off = off + n as u64;
        let filename = target
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("file.bin")
            .to_string();
        let mime = Self::guess_mime(&filename);
        Ok(json!({
            "filename": filename,
            "path": target.to_string_lossy(),
            "size": total_size,
            "offset": off,
            "length": n,
            "eof": next_off >= total_size,
            "mime": mime,
            "data_base64": B64.encode(&buf),
        }))
    }

    pub fn open_file_path(&self, path: &str) -> Result<Value, (u16, String)> {
        let raw_path = path.trim();
        if raw_path.is_empty() {
            return Err((400, "Missing path".to_string()));
        }
        let target = PathBuf::from(raw_path);
        if !target.exists() {
            return Err((404, format!("Path not found: {}", raw_path)));
        }
        if !self.dry_run {
            open::that(&target).map_err(|e| (400, format!("Could not open: {}", e)))?;
        }
        let name = target
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(raw_path)
            .to_string();
        Ok(json!({"ok": true, "opened": true, "path": target.to_string_lossy(), "name": name}))
    }

    pub fn create_directory(&self, parent_path: &str, name: &str) -> Result<Value, (u16, String)> {
        let raw_parent = parent_path.trim();
        if raw_parent.is_empty() || raw_parent == "__roots__" {
            return Err((400, "Cannot create folder at drives root".to_string()));
        }
        let parent = PathBuf::from(raw_parent);
        if !parent.exists() || !parent.is_dir() {
            return Err((404, format!("Parent folder not found: {}", raw_parent)));
        }
        let safe_name = Self::validate_single_name(name, "Folder name").map_err(|e| (400, e))?;
        let dest = parent.join(&safe_name);
        if dest.exists() {
            return Err((400, format!("Already exists: {}", safe_name)));
        }
        if !self.dry_run {
            fs::create_dir(&dest).map_err(|e| (400, e.to_string()))?;
        }
        Ok(json!({"ok": true, "path": dest.to_string_lossy(), "name": safe_name}))
    }

    pub fn rename_file_path(&self, path: &str, new_name: &str) -> Result<Value, (u16, String)> {
        let raw_path = path.trim();
        if raw_path.is_empty() {
            return Err((400, "Missing path".to_string()));
        }
        let target = PathBuf::from(raw_path);
        if !target.exists() {
            return Err((404, format!("Path not found: {}", raw_path)));
        }
        if Self::is_protected_path(&target) {
            return Err((400, "Cannot rename a protected system or root folder".to_string()));
        }
        let safe_name = Self::validate_single_name(new_name, "New name").map_err(|e| (400, e))?;
        let Some(parent) = target.parent() else {
            return Err((400, "Invalid path".to_string()));
        };
        let dest = parent.join(&safe_name);
        if dest.exists() {
            return Err((400, format!("Already exists: {}", safe_name)));
        }
        if !self.dry_run {
            fs::rename(&target, &dest).map_err(|e| (400, e.to_string()))?;
        }
        Ok(json!({"ok": true, "old_path": target.to_string_lossy(), "path": dest.to_string_lossy(), "name": safe_name}))
    }

    pub fn delete_file_path(&self, path: &str) -> Result<Value, (u16, String)> {
        let raw_path = path.trim();
        if raw_path.is_empty() {
            return Err((400, "Missing path".to_string()));
        }
        let target = PathBuf::from(raw_path);
        if !target.exists() {
            return Err((404, format!("Path not found: {}", raw_path)));
        }
        if Self::is_protected_path(&target) {
            return Err((400, "Cannot delete a protected system or root folder".to_string()));
        }
        let name = target
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(raw_path)
            .to_string();
        if !self.dry_run {
            if target.is_dir() {
                fs::remove_dir_all(&target).map_err(|e| (400, e.to_string()))?;
            } else {
                fs::remove_file(&target).map_err(|e| (400, e.to_string()))?;
            }
        }
        Ok(json!({"ok": true, "deleted": true, "trashed": false, "path": target.to_string_lossy(), "name": name}))
    }

    // --- Wake-on-LAN ---

    pub fn send_wol(&self, mac: &str) -> Result<Value, String> {
        let cleaned: String = mac.chars().filter(|c| c.is_ascii_hexdigit()).collect();
        if cleaned.len() != 12 {
            return Err("Invalid MAC address (expected 12 hex digits, e.g. AA:BB:CC:DD:EE:FF)".to_string());
        }
        let mut mac_bytes = [0u8; 6];
        for i in 0..6 {
            mac_bytes[i] = u8::from_str_radix(&cleaned[i * 2..i * 2 + 2], 16)
                .map_err(|_| "Invalid MAC hex".to_string())?;
        }
        let formatted = mac_bytes.iter().map(|b| format!("{:02X}", b)).collect::<Vec<_>>().join(":");
        let mut packet = Vec::with_capacity(102);
        packet.extend_from_slice(&[0xffu8; 6]);
        for _ in 0..16 {
            packet.extend_from_slice(&mac_bytes);
        }
        if !self.dry_run {
            let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
            sock.set_broadcast(true).map_err(|e| e.to_string())?;
            sock.send_to(&packet, "255.255.255.255:9").map_err(|e| e.to_string())?;
        }
        Ok(json!({"ok": true, "mac": formatted, "bytes": packet.len()}))
    }

    // --- System Actions ---

    pub fn system_action(&self, action: &str, state: &str) -> Result<Value, String> {
        let act = action.trim().to_lowercase();
        let st = match state.trim().to_lowercase().as_str() {
            "on" => "on",
            "off" => "off",
            "open" => "open",
            _ => "toggle",
        };
        let valid = [
            "battery_saver", "power_saver", "balanced", "high_performance", "dark_mode",
            "wifi", "bluetooth", "night_light", "do_not_disturb", "airplane_mode",
            "settings", "settings_wifi", "settings_bluetooth", "settings_battery",
            "settings_display", "settings_sound", "settings_apps", "settings_update",
            "empty_recycle_bin", "open_recycle_bin", "open_downloads", "open_documents",
            "open_desktop", "open_control_panel", "open_task_manager", "hibernate",
            "switch_audio_next",
        ];
        if !valid.contains(&act.as_str()) {
            return Err(format!("Unsupported system action: {}", act));
        }
        if self.dry_run {
            return Ok(json!({"ok": true, "action": act, "state": st, "dry_run": true}));
        }
        if act == "hibernate" {
            #[cfg(target_os = "windows")]
            run_quiet("shutdown", &["/h"]);
            #[cfg(target_os = "linux")]
            run_quiet("systemctl", &["hibernate"]);
            #[cfg(target_os = "macos")]
            run_quiet("pmset", &["sleepnow"]);
            return Ok(json!({"ok": true, "action": act}));
        }
        if act == "open_downloads" {
            if let Some(d) = dirs::download_dir() {
                let _ = open::that(d);
            }
            return Ok(json!({"ok": true, "action": act}));
        }
        if act == "open_documents" {
            if let Some(d) = dirs::document_dir() {
                let _ = open::that(d);
            }
            return Ok(json!({"ok": true, "action": act}));
        }
        if act == "open_desktop" {
            if let Some(d) = dirs::desktop_dir() {
                let _ = open::that(d);
            }
            return Ok(json!({"ok": true, "action": act}));
        }
        #[cfg(target_os = "windows")]
        {
            match act.as_str() {
                "settings" => { let _ = open::that("ms-settings:"); }
                "settings_wifi" => { let _ = open::that("ms-settings:network-wifi"); }
                "settings_bluetooth" => { let _ = open::that("ms-settings:bluetooth"); }
                "settings_battery" => { let _ = open::that("ms-settings:batterysaver"); }
                "settings_display" => { let _ = open::that("ms-settings:display"); }
                "settings_sound" => { let _ = open::that("ms-settings:sound"); }
                "settings_apps" => { let _ = open::that("ms-settings:appsfeatures"); }
                "settings_update" => { let _ = open::that("ms-settings:windowsupdate"); }
                "open_task_manager" => { run_quiet("taskmgr", &[]); }
                "open_control_panel" => { run_quiet("control", &[]); }
                "balanced" => { let _ = run_sync("powercfg", &["/setactive", "381b4222-f694-41f0-9685-ff5bb260df2e"]); }
                "high_performance" => { let _ = run_sync("powercfg", &["/setactive", "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"]); }
                "battery_saver" | "power_saver" => {
                    let _ = run_sync("powercfg", &["/setactive", "a1841308-3541-4fab-bc81-f71556f20b4a"]);
                }
                _ => {}
            }
        }
        Ok(json!({"ok": true, "action": act, "state": st}))
    }
}

fn unique_dest_path(dir: &Path, filename: &str) -> PathBuf {
    let mut dest = dir.join(filename);
    if !dest.exists() {
        return dest;
    }
    let stem = dest.file_stem().and_then(|s| s.to_str()).unwrap_or("file").to_string();
    let ext = dest.extension().and_then(|s| s.to_str()).map(|e| format!(".{}", e)).unwrap_or_default();
    let mut idx = 1usize;
    while dest.exists() {
        dest = dir.join(format!("{} ({}){}", stem, idx, ext));
        idx += 1;
    }
    dest
}

fn encode_image_file_to_jpeg(path: &Path, max_width: u32, quality: u8) -> Option<Vec<u8>> {
    let img = image::open(path).ok()?;
    let rgb = if img.width() > max_width {
        let ratio = max_width as f32 / img.width() as f32;
        let new_h = ((img.height() as f32) * ratio).round().max(1.0) as u32;
        img.resize(max_width, new_h, image::imageops::FilterType::Triangle).to_rgb8()
    } else {
        img.to_rgb8()
    };
    let mut buf = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, quality);
    enc.encode_image(&rgb).ok()?;
    Some(buf)
}

// --- Native Windows Win32 Helpers ---

#[cfg(target_os = "windows")]
fn win_tap_key(vk: u16, times: usize, extended: bool) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        keybd_event, MapVirtualKeyW, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC,
    };
    unsafe {
        let scan = (MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) & 0xFF) as u8;
        let down = if extended { KEYEVENTF_EXTENDEDKEY } else { KEYBD_EVENT_FLAGS(0) };
        let up = down | KEYEVENTF_KEYUP;
        for _ in 0..times {
            keybd_event(vk as u8, scan, down, 0);
            std::thread::sleep(Duration::from_millis(15));
            keybd_event(vk as u8, scan, up, 0);
        }
    }
}

#[cfg(target_os = "windows")]
fn win_set_master_volume(level: i32, muted: bool) -> bool {
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    };
    unsafe {
        let com_init = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let res = (|| {
            let Ok(enumerator): Result<IMMDeviceEnumerator, _> =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
            else {
                return false;
            };
            let Ok(device) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) else {
                return false;
            };
            let Ok(endpoint): Result<IAudioEndpointVolume, _> = device.Activate(CLSCTX_ALL, None) else {
                return false;
            };
            let scalar = (level.clamp(0, 100) as f32) / 100.0;
            let _ = endpoint.SetMasterVolumeLevelScalar(scalar, std::ptr::null());
            let _ = endpoint.SetMute(muted, std::ptr::null());
            true
        })();
        if com_init {
            CoUninitialize();
        }
        res
    }
}

#[cfg(target_os = "windows")]
fn win_send_unicode_char(ch: char) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, VIRTUAL_KEY,
    };
    let mut buf = [0u16; 2];
    for unit in ch.encode_utf16(&mut buf).iter().copied() {
        let inputs = [
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VIRTUAL_KEY(0),
                        wScan: unit,
                        dwFlags: KEYEVENTF_UNICODE,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            },
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VIRTUAL_KEY(0),
                        wScan: unit,
                        dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            },
        ];
        unsafe {
            SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        }
    }
}

#[cfg(target_os = "windows")]
fn win_send_named_key(key: &str) {
    let vk: u16 = match key.to_lowercase().as_str() {
        "enter" | "return" => 0x0D,
        "escape" | "esc" => 0x1B,
        "backspace" => 0x08,
        "tab" => 0x09,
        "space" => 0x20,
        "left" => 0x25,
        "up" => 0x26,
        "right" => 0x27,
        "down" => 0x28,
        "f5" => 0x74,
        "b" => 0x42,
        "w" => 0x57,
        _ => return,
    };
    win_tap_key(vk, 1, false);
}

#[cfg(target_os = "windows")]
fn win_mouse_control(cmd: MouseCommand<'_>) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        mouse_event, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
        MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN,
        MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL,
    };
    unsafe {
        match cmd.action {
            "move" => mouse_event(MOUSEEVENTF_MOVE, cmd.dx, cmd.dy, 0, 0),
            "click" => {
                let (d, u) = match cmd.button {
                    "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
                    "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
                    _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
                };
                mouse_event(d, 0, 0, 0, 0);
                mouse_event(u, 0, 0, 0, 0);
            }
            "double_click" => {
                for _ in 0..2 {
                    mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
                    mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                }
            }
            "click_abs" => {
                if let (Some(nx), Some(ny)) = (cmd.x, cmd.y) {
                    let ax = (nx.clamp(0.0, 1.0) * 65535.0) as i32;
                    let ay = (ny.clamp(0.0, 1.0) * 65535.0) as i32;
                    mouse_event(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE, ax, ay, 0, 0);
                    mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
                    mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                }
            }
            "scroll" => mouse_event(MOUSEEVENTF_WHEEL, 0, 0, cmd.delta.saturating_mul(120), 0),
            _ => {}
        }
    }
}

#[cfg(target_os = "windows")]
fn win_list_windows() -> Vec<Value> {
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextLengthW, GetWindowTextW, IsWindowVisible};

    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if IsWindowVisible(hwnd).as_bool() {
            let len = GetWindowTextLengthW(hwnd);
            if len > 0 {
                let mut buf = vec![0u16; (len + 1) as usize];
                let n = GetWindowTextW(hwnd, &mut buf);
                if n > 0 {
                    let title = String::from_utf16_lossy(&buf[..n as usize]);
                    let list = &mut *(lparam.0 as *mut Vec<Value>);
                    list.push(json!({"hwnd": hwnd.0 as isize, "title": title}));
                }
            }
        }
        BOOL(1)
    }

    let mut list: Vec<Value> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(enum_cb), LPARAM(&mut list as *mut Vec<Value> as isize));
    }
    list
}

#[cfg(target_os = "windows")]
fn win_window_action(hwnd_val: isize, action: &str) {
    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, SetForegroundWindow, ShowWindow, SW_RESTORE, WM_CLOSE};
    let hwnd = HWND(hwnd_val as *mut std::ffi::c_void);
    unsafe {
        match action {
            "focus" => {
                let _ = ShowWindow(hwnd, SW_RESTORE);
                let _ = SetForegroundWindow(hwnd);
            }
            "close" => {
                let _ = PostMessageW(hwnd, WM_CLOSE, WPARAM(0), LPARAM(0));
            }
            _ => {}
        }
    }
}
