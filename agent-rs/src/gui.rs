// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
//! Native Obsidian + Mint Desktop GUI built with egui/eframe.

#![cfg(feature = "gui")]

use crate::network::{build_qr_target, check_internet, get_lan_ip, has_lan_network, resolve_connection_mode};
use crate::state::{AppState, APP_VERSION};
use crate::system_control::os_name;
use eframe::egui::{
    self, Color32, CornerRadius, FontId, Frame, Margin, RichText, Stroke, Vec2,
};
use qrcode::QrCode;
use std::sync::Arc;
use std::time::{Duration, Instant};

// Exact RemoteIt obsidian hardware-utility palette
const BG: Color32 = Color32::from_rgb(0x08, 0x09, 0x0D);
const CARD: Color32 = Color32::from_rgb(0x11, 0x14, 0x1C);
const CARD_ALT: Color32 = Color32::from_rgb(0x17, 0x1B, 0x26);
const TILE: Color32 = Color32::from_rgb(0x0A, 0x0C, 0x12);
const BORDER: Color32 = Color32::from_rgb(0x22, 0x27, 0x36);
const BORDER_STRONG: Color32 = Color32::from_rgb(0x2F, 0x36, 0x4A);
const TEXT: Color32 = Color32::from_rgb(0xF4, 0xF6, 0xF9);
const MUTED: Color32 = Color32::from_rgb(0x9A, 0xA3, 0xB5);
const PRIMARY: Color32 = Color32::from_rgb(0xF4, 0xF6, 0xF9);
const PRIMARY_INK: Color32 = Color32::from_rgb(0x09, 0x0B, 0x10);
const MINT: Color32 = Color32::from_rgb(0x76, 0xDC, 0xB4);
const MINT_BG: Color32 = Color32::from_rgb(0x10, 0x23, 0x1D);
const MINT_BORDER: Color32 = Color32::from_rgb(0x21, 0x4A, 0x3D);
const WARN: Color32 = Color32::from_rgb(0xFB, 0xBF, 0x24);
const WARN_BG: Color32 = Color32::from_rgb(0x26, 0x1E, 0x0D);
const WARN_BORDER: Color32 = Color32::from_rgb(0x4D, 0x3B, 0x17);
const ERR: Color32 = Color32::from_rgb(0xFF, 0x85, 0x85);
const ERR_BG: Color32 = Color32::from_rgb(0x26, 0x14, 0x17);
const ERR_BORDER: Color32 = Color32::from_rgb(0x4D, 0x26, 0x2B);
const STAR_GOLD: Color32 = Color32::from_rgb(0xFF, 0xB6, 0x27);
const GITHUB_REPO_URL: &str = "https://github.com/gl1tch011/RemoteIt";

fn prefs_path() -> Option<std::path::PathBuf> {
    dirs::home_dir().map(|h| h.join(".remoteit").join("prefs.json"))
}

fn load_star_pref() -> bool {
    let Some(path) = prefs_path() else {
        return false;
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return false;
    };
    serde_json::from_str::<serde_json::Value>(&raw)
        .ok()
        .and_then(|v| v.get("github_star_done").and_then(|b| b.as_bool()))
        .unwrap_or(false)
}

fn save_star_pref(done: bool) {
    let Some(path) = prefs_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut obj = std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    obj.insert("github_star_done".to_string(), serde_json::Value::Bool(done));
    if let Ok(text) = serde_json::to_string_pretty(&serde_json::Value::Object(obj)) {
        let _ = std::fs::write(path, text);
    }
}

pub fn run_gui(state: Arc<AppState>) -> eframe::Result<()> {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("RemoteIt")
            .with_inner_size([460.0, 724.0])
            .with_min_inner_size([440.0, 660.0])
            .with_resizable(false),
        ..Default::default()
    };

    eframe::run_native(
        "RemoteIt",
        options,
        Box::new(move |cc| {
            let mut visuals = egui::Visuals::dark();
            visuals.panel_fill = BG;
            visuals.window_fill = CARD;
            visuals.extreme_bg_color = TILE;
            cc.egui_ctx.set_visuals(visuals);
            Ok(Box::new(RemoteItGui::new(state)))
        }),
    )
}

struct NetworkSnapshot {
    lan_ip: String,
    has_lan: bool,
    has_internet: bool,
}

struct RemoteItGui {
    state: Arc<AppState>,
    hostname: String,
    net: Arc<std::sync::RwLock<NetworkSnapshot>>,
    copied_until: Option<Instant>,
    show_qr_modal: bool,
    show_deck_modal: bool,
    had_connected_devices: bool,
    pending_star_prompt_at: Option<Instant>,
    show_star_modal: bool,
    star_prompt_shown_this_run: bool,
    star_prompt_done: bool,
}

impl RemoteItGui {
    fn new(state: Arc<AppState>) -> Self {
        let lan_ip = get_lan_ip();
        let has_lan = has_lan_network(Some(&lan_ip));
        let host = hostname::get()
            .ok()
            .and_then(|h| h.into_string().ok())
            .unwrap_or_else(|| "PC".into());
        let net = Arc::new(std::sync::RwLock::new(NetworkSnapshot {
            lan_ip,
            has_lan,
            has_internet: false,
        }));
        let net_bg = Arc::clone(&net);
        std::thread::spawn(move || loop {
            let ip = get_lan_ip();
            let lan = has_lan_network(Some(&ip));
            let internet = check_internet(800);
            if let Ok(mut snap) = net_bg.write() {
                snap.lan_ip = ip;
                snap.has_lan = lan;
                snap.has_internet = internet;
            }
            std::thread::sleep(Duration::from_secs(8));
        });
        Self {
            state,
            hostname: host,
            net,
            copied_until: None,
            show_qr_modal: false,
            show_deck_modal: false,
            had_connected_devices: false,
            pending_star_prompt_at: None,
            show_star_modal: false,
            star_prompt_shown_this_run: false,
            star_prompt_done: load_star_pref(),
        }
    }
}

impl eframe::App for RemoteItGui {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        ctx.request_repaint_after(Duration::from_millis(250));

        let (lan_ip, has_lan, has_internet) = {
            let snap = self.net.read().unwrap();
            (snap.lan_ip.clone(), snap.has_lan, snap.has_internet)
        };
        let pin = self.state.get_pin();
        let relay_st = self.state.relay_state.read().unwrap().clone();
        let mode = resolve_connection_mode(has_lan, has_internet, self.state.relay_enabled, &relay_st);
        let lan_url = format!("http://{}:{}", lan_ip, self.state.port);
        let devices = self.state.all_connected_devices();

        // Detect session end (connected -> disconnected) and schedule GitHub star prompt
        if !devices.is_empty() {
            self.had_connected_devices = true;
            self.pending_star_prompt_at = None;
        } else if self.had_connected_devices {
            self.had_connected_devices = false;
            if !self.star_prompt_done && !self.star_prompt_shown_this_run {
                self.pending_star_prompt_at = Some(Instant::now() + Duration::from_millis(900));
            }
        }
        if let Some(show_at) = self.pending_star_prompt_at {
            if Instant::now() >= show_at {
                self.pending_star_prompt_at = None;
                if devices.is_empty() && !self.star_prompt_done && !self.star_prompt_shown_this_run {
                    self.star_prompt_shown_this_run = true;
                    self.show_star_modal = true;
                }
            }
        }

        egui::CentralPanel::default()
            .frame(Frame::new().fill(BG).inner_margin(Margin::symmetric(24, 20)))
            .show(ctx, |ui| {
                // Minimalist Header
                ui.horizontal(|ui| {
                    Frame::new()
                        .fill(CARD_ALT)
                        .stroke(Stroke::new(1.0_f32, BORDER_STRONG))
                        .corner_radius(CornerRadius::same(11))
                        .inner_margin(Margin::symmetric(11, 7))
                        .show(ui, |ui| {
                            ui.label(RichText::new("R").color(MINT).size(16.0).strong());
                        });
                    ui.add_space(8.0);
                    ui.vertical(|ui| {
                        ui.label(RichText::new("RemoteIt").color(TEXT).size(18.0).strong());
                        ui.label(RichText::new(format!("Desktop · Rust v{}", APP_VERSION)).color(MUTED).size(11.0));
                    });
                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        let (pill_txt, pill_fg, pill_bg, pill_bd) = match mode {
                            "wan" => ("● WAN ONLINE", MINT, MINT_BG, MINT_BORDER),
                            "lan" => ("● LAN ONLY", MINT, MINT_BG, MINT_BORDER),
                            "connecting" => ("● CONNECTING", WARN, WARN_BG, WARN_BORDER),
                            _ => ("● OFFLINE", ERR, ERR_BG, ERR_BORDER),
                        };
                        Frame::new()
                            .fill(pill_bg)
                            .stroke(Stroke::new(1.0_f32, pill_bd))
                            .corner_radius(CornerRadius::same(99))
                            .inner_margin(Margin::symmetric(12, 5))
                            .show(ui, |ui| {
                                ui.label(RichText::new(pill_txt).color(pill_fg).size(11.0).strong());
                            });
                    });
                });

                ui.add_space(16.0);

                // Hero Pairing Code Card (22px radius, hairline border, pill CTAs)
                Frame::new()
                    .fill(CARD)
                    .stroke(Stroke::new(1.0_f32, BORDER_STRONG))
                    .corner_radius(CornerRadius::same(22))
                    .inner_margin(Margin::same(20))
                    .show(ui, |ui| {
                        ui.vertical_centered(|ui| {
                            ui.label(RichText::new("PAIRING CODE").color(MUTED).size(11.0).strong());
                            ui.add_space(12.0);

                            // 6 inset digit tiles
                            let digits: Vec<char> = pin.chars().filter(|c| c.is_ascii_digit()).take(6).collect();
                            ui.horizontal(|ui| {
                                ui.add_space(16.0);
                                for i in 0..6 {
                                    if i == 3 {
                                        ui.add_space(10.0);
                                    }
                                    let ch = digits.get(i).copied().unwrap_or('•');
                                    Frame::new()
                                        .fill(TILE)
                                        .stroke(Stroke::new(1.0_f32, BORDER_STRONG))
                                        .corner_radius(CornerRadius::same(14))
                                        .inner_margin(Margin::symmetric(14, 11))
                                        .show(ui, |ui| {
                                            ui.label(
                                                RichText::new(ch.to_string())
                                                    .color(Color32::WHITE)
                                                    .font(FontId::monospace(26.0))
                                                    .strong(),
                                            );
                                        });
                                    ui.add_space(4.0);
                                }
                            });

                            ui.add_space(12.0);
                            ui.label(RichText::new("Enter this code on your phone to connect").color(MUTED).size(12.0));
                            ui.add_space(10.0);

                            // Connected device pill
                            let (dev_txt, dev_color) = if devices.is_empty() {
                                ("○ Waiting for phone…".to_string(), MUTED)
                            } else if devices.len() == 1 {
                                (format!("● Connected: {}", devices[0]), MINT)
                            } else {
                                (format!("● Connected ({}): {}", devices.len(), devices.join(", ")), MINT)
                            };
                            Frame::new()
                                .fill(TILE)
                                .stroke(Stroke::new(1.0_f32, BORDER))
                                .corner_radius(CornerRadius::same(99))
                                .inner_margin(Margin::symmetric(14, 5))
                                .show(ui, |ui| {
                                    ui.label(RichText::new(dev_txt).color(dev_color).size(11.0).strong());
                                });

                            ui.add_space(14.0);
                            ui.columns(2, |cols| {
                                let copy_lbl = if self.copied_until.map(|t| Instant::now() < t).unwrap_or(false) {
                                    "✓ Copied"
                                } else {
                                    "Copy Code"
                                };
                                let copy_btn = egui::Button::new(RichText::new(copy_lbl).color(PRIMARY_INK).strong())
                                    .fill(PRIMARY)
                                    .corner_radius(CornerRadius::same(99))
                                    .min_size(Vec2::new(cols[0].available_width(), 42.0));
                                if cols[0].add(copy_btn).clicked() {
                                    ctx.copy_text(pin.clone());
                                    self.copied_until = Some(Instant::now() + Duration::from_secs(2));
                                }

                                let regen_btn = egui::Button::new(RichText::new("New Code").color(TEXT).strong())
                                    .fill(CARD_ALT)
                                    .stroke(Stroke::new(1.0_f32, BORDER_STRONG))
                                    .corner_radius(CornerRadius::same(99))
                                    .min_size(Vec2::new(cols[1].available_width(), 42.0));
                                if cols[1].add(regen_btn).clicked() {
                                    self.state.trigger_regenerate();
                                }
                            });
                        });
                    });

                ui.add_space(14.0);

                // Connection Info Card
                Frame::new()
                    .fill(CARD)
                    .stroke(Stroke::new(1.0_f32, BORDER))
                    .corner_radius(CornerRadius::same(20))
                    .inner_margin(Margin::same(18))
                    .show(ui, |ui| {
                        info_row(ui, "Device", &format!("{} · {}", self.hostname, os_name()));
                        ui.add_space(3.0);
                        let site_disp = if self.state.relay_enabled {
                            self.state.site_url.trim_start_matches("https://").to_string()
                        } else {
                            "LAN mode".to_string()
                        };
                        info_row(ui, "Site", &site_disp);
                        ui.add_space(3.0);
                        let lan_disp = if has_lan {
                            lan_url.trim_start_matches("http://").to_string()
                        } else {
                            "Not connected".to_string()
                        };
                        info_row(ui, "LAN", &lan_disp);

                        ui.add_space(12.0);
                        ui.columns(2, |cols| {
                            let site_btn = egui::Button::new(RichText::new("Open Website").color(TEXT).size(12.0).strong())
                                .fill(CARD_ALT)
                                .stroke(Stroke::new(1.0_f32, BORDER))
                                .corner_radius(CornerRadius::same(99))
                                .min_size(Vec2::new(cols[0].available_width(), 36.0));
                            if cols[0].add(site_btn).clicked() {
                                let target = if mode == "wan" {
                                    format!("{}/?code={}", self.state.site_url, pin)
                                } else {
                                    format!("{}/?code={}", lan_url, pin)
                                };
                                let _ = open::that(target);
                            }

                            let qr_btn = egui::Button::new(RichText::new("Show QR Code").color(MINT).size(12.0).strong())
                                .fill(MINT_BG)
                                .stroke(Stroke::new(1.0_f32, MINT_BORDER))
                                .corner_radius(CornerRadius::same(99))
                                .min_size(Vec2::new(cols[1].available_width(), 36.0));
                            if cols[1].add(qr_btn).clicked() {
                                self.show_qr_modal = !self.show_qr_modal;
                            }
                        });

                        ui.add_space(8.0);
                        ui.horizontal(|ui| {
                            let sf = self.state.controller.get_shared_file_meta();
                            let share_lbl = if sf.get("available").and_then(|v| v.as_bool()) == Some(true) {
                                format!("Shared: {}", sf.get("filename").and_then(|v| v.as_str()).unwrap_or("file"))
                            } else {
                                "Share File → Phone".to_string()
                            };
                            let share_btn = egui::Button::new(RichText::new(share_lbl).color(TEXT).size(11.0).strong())
                                .fill(CARD_ALT)
                                .stroke(Stroke::new(1.0_f32, BORDER))
                                .corner_radius(CornerRadius::same(99))
                                .min_size(Vec2::new(248.0, 34.0));
                            if ui.add(share_btn).clicked() {
                                if let Some(path) = rfd::FileDialog::new().pick_file() {
                                    let fname = path.file_name().and_then(|s| s.to_str()).unwrap_or("file.bin").to_string();
                                    self.state.controller.set_shared_file(&fname, None, Some(path));
                                }
                            }
                            let deck_btn = egui::Button::new(RichText::new("+ Deck Apps").color(MINT).size(11.0).strong())
                                .fill(MINT_BG)
                                .stroke(Stroke::new(1.0_f32, MINT_BORDER))
                                .corner_radius(CornerRadius::same(99))
                                .min_size(Vec2::new(ui.available_width(), 34.0));
                            if ui.add(deck_btn).clicked() {
                                self.show_deck_modal = !self.show_deck_modal;
                            }
                        });
                    });

                ui.add_space(14.0);

                // Live Activity Card
                Frame::new()
                    .fill(CARD)
                    .stroke(Stroke::new(1.0_f32, BORDER))
                    .corner_radius(CornerRadius::same(20))
                    .inner_margin(Margin::same(16))
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(RichText::new("LIVE ACTIVITY").color(MUTED).size(11.0).strong());
                            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                                ui.label(RichText::new("● Visible log").color(MINT).size(11.0).strong());
                            });
                        });
                        ui.add_space(8.0);
                        Frame::new()
                            .fill(TILE)
                            .stroke(Stroke::new(1.0_f32, BORDER))
                            .corner_radius(CornerRadius::same(14))
                            .inner_margin(Margin::same(10))
                            .show(ui, |ui| {
                                egui::ScrollArea::vertical().max_height(126.0).show(ui, |ui| {
                                    let logs = self.state.get_logs(25);
                                    if logs.is_empty() {
                                        ui.label(RichText::new("Waiting for remote connection...").color(MUTED).font(FontId::monospace(11.0)));
                                    } else {
                                        for entry in logs {
                                            ui.label(
                                                RichText::new(format!(
                                                    "[{}] {} {} -> {} ({:.1}ms)",
                                                    entry.timestamp, entry.method, entry.path, entry.status, entry.duration_ms
                                                ))
                                                .color(MUTED)
                                                .font(FontId::monospace(10.5)),
                                            );
                                        }
                                    }
                                });
                            });
                    });

                ui.add_space(12.0);

                // Footer
                ui.horizontal(|ui| {
                    ui.label(RichText::new("Native Rust Engine · Low RAM & CPU").color(MUTED).size(11.0));
                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        let quit_btn = egui::Button::new(RichText::new("Quit").color(ERR).size(12.0).strong())
                            .fill(ERR_BG)
                            .stroke(Stroke::new(1.0_f32, ERR_BORDER))
                            .corner_radius(CornerRadius::same(99))
                            .min_size(Vec2::new(72.0, 30.0));
                        if ui.add(quit_btn).clicked() {
                            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
                        }
                    });
                });
            });

        // QR Code Modal
        if self.show_qr_modal {
            egui::Window::new("Scan QR Code")
                .collapsible(false)
                .resizable(false)
                .open(&mut self.show_qr_modal)
                .show(ctx, |ui| {
                    ui.vertical_centered(|ui| {
                        if let Some((url, tag, host)) = build_qr_target(
                            mode,
                            &self.state.site_url,
                            &lan_url,
                            &pin,
                            has_lan,
                            has_internet,
                        ) {
                            ui.label(RichText::new(format!("{} · {}", tag, host)).color(MINT).strong());
                            ui.add_space(8.0);
                            if let Ok(code) = QrCode::new(url.as_bytes()) {
                                let w = code.width();
                                let module_px = 5.0;
                                let pad = 12.0;
                                let total = (w as f32) * module_px + pad * 2.0;
                                let (rect, _) = ui.allocate_exact_size(Vec2::splat(total), egui::Sense::hover());
                                let painter = ui.painter();
                                painter.rect_filled(rect, CornerRadius::same(8), Color32::WHITE);
                                for y in 0..w {
                                    for x in 0..w {
                                        if code[(x, y)] == qrcode::Color::Dark {
                                            let r = egui::Rect::from_min_size(
                                                rect.min + Vec2::new(pad + (x as f32) * module_px, pad + (y as f32) * module_px),
                                                Vec2::splat(module_px),
                                            );
                                            painter.rect_filled(r, CornerRadius::ZERO, Color32::BLACK);
                                        }
                                    }
                                }
                            }
                            ui.add_space(6.0);
                            ui.label(RichText::new(AppState::format_code(&pin)).color(TEXT).font(FontId::monospace(18.0)).strong());
                        } else {
                            ui.label(RichText::new("Connect to Wi-Fi or Hotspot first").color(ERR));
                        }
                    });
                });
        }

        // Deck Apps Modal
        if self.show_deck_modal {
            egui::Window::new("Custom Stream Deck Apps")
                .collapsible(false)
                .resizable(false)
                .open(&mut self.show_deck_modal)
                .show(ctx, |ui| {
                    if ui.button("+ Add Application / File").clicked() {
                        if let Some(path) = rfd::FileDialog::new().pick_file() {
                            let _ = self.state.controller.add_custom_app(&path.to_string_lossy(), None);
                        }
                    }
                    ui.separator();
                    let apps = self.state.controller.list_custom_apps();
                    if apps.is_empty() {
                        ui.label(RichText::new("No custom apps added yet.").color(MUTED));
                    } else {
                        for app in apps {
                            ui.horizontal(|ui| {
                                ui.label(RichText::new(&app.name).color(TEXT));
                                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                                    if ui.button("Remove").clicked() {
                                        self.state.controller.remove_custom_app(&app.id);
                                    }
                                });
                            });
                        }
                    }
                });
        }

        // Post-Session GitHub Star Modal
        if self.show_star_modal {
            let mut open = self.show_star_modal;
            let mut close_clicked = false;
            egui::Window::new("Support RemoteIt on GitHub")
                .collapsible(false)
                .resizable(false)
                .anchor(egui::Align2::CENTER_CENTER, Vec2::ZERO)
                .fixed_size(Vec2::new(348.0, 210.0))
                .open(&mut open)
                .show(ctx, |ui| {
                    ui.add_space(4.0);
                    Frame::new()
                        .fill(MINT_BG)
                        .stroke(Stroke::new(1.0_f32, MINT_BORDER))
                        .corner_radius(CornerRadius::same(99))
                        .inner_margin(Margin::symmetric(10, 4))
                        .show(ui, |ui| {
                            ui.label(
                                RichText::new("★ OPEN SOURCE · FREE FOREVER")
                                    .color(MINT)
                                    .size(10.0)
                                    .strong(),
                            );
                        });
                    ui.add_space(10.0);
                    ui.label(RichText::new("Enjoyed RemoteIt?").color(TEXT).size(18.0).strong());
                    ui.add_space(4.0);
                    ui.label(
                        RichText::new(
                            "Your session just ended. If you liked RemoteIt, drop a star on GitHub — it's free and helps more people discover it.",
                        )
                        .color(MUTED)
                        .size(12.0),
                    );
                    ui.add_space(14.0);

                    let star_btn = egui::Button::new(
                        RichText::new("★  Star on GitHub  →")
                            .color(PRIMARY_INK)
                            .size(13.0)
                            .strong(),
                    )
                    .fill(STAR_GOLD)
                    .corner_radius(CornerRadius::same(99))
                    .min_size(Vec2::new(ui.available_width(), 38.0));
                    if ui.add(star_btn).clicked() {
                        save_star_pref(true);
                        self.star_prompt_done = true;
                        let _ = open::that(GITHUB_REPO_URL);
                        close_clicked = true;
                    }

                    ui.add_space(8.0);
                    ui.columns(2, |cols| {
                        let later_btn = egui::Button::new(
                            RichText::new("Maybe Later").color(TEXT).size(11.5).strong(),
                        )
                        .fill(CARD_ALT)
                        .stroke(Stroke::new(1.0_f32, BORDER_STRONG))
                        .corner_radius(CornerRadius::same(99))
                        .min_size(Vec2::new(cols[0].available_width(), 32.0));
                        if cols[0].add(later_btn).clicked() {
                            close_clicked = true;
                        }

                        let never_btn = egui::Button::new(
                            RichText::new("Don't ask again").color(MUTED).size(11.5).strong(),
                        )
                        .fill(TILE)
                        .stroke(Stroke::new(1.0_f32, BORDER))
                        .corner_radius(CornerRadius::same(99))
                        .min_size(Vec2::new(cols[1].available_width(), 32.0));
                        if cols[1].add(never_btn).clicked() {
                            save_star_pref(true);
                            self.star_prompt_done = true;
                            close_clicked = true;
                        }
                    });
                });
            self.show_star_modal = open && !close_clicked;
        }
    }
}

fn info_row(ui: &mut egui::Ui, label: &str, value: &str) {
    ui.horizontal(|ui| {
        ui.label(RichText::new(label).color(MUTED).size(12.0));
        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            ui.label(RichText::new(value).color(TEXT).font(FontId::monospace(11.0)));
        });
    });
}
