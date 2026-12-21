# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
"""Modern Desktop GUI for RemoteIt (replaces the raw console window).

Built with CustomTkinter using the same obsidian + crisp white + mint palette
as the RemoteIt website. Starts the FastAPI LAN server and the outbound WAN
WebSocket relay client in background daemon threads and displays the 6-digit
pairing code, live connection status, and incoming command feed.
"""

from __future__ import annotations

import ctypes
import io
import json
import os
from pathlib import Path
import platform
import queue
import re
import secrets
import socket
import sys
import threading
import time
import urllib.request
import webbrowser

# PyInstaller --windowed sets stdout/stderr to None on Windows; guard against it.
if sys.stdout is None:
    sys.stdout = io.StringIO()
if sys.stderr is None:
    sys.stderr = io.StringIO()

import tkinter as tk
from tkinter import filedialog
import customtkinter as ctk  # type: ignore

import main as agent_main
from relay_client import start_relay_thread
from system_control import get_lan_ip

PUBLIC_SITE_URL = os.getenv("REMOTEIT_SITE_URL", "https://remoteit.app").strip().rstrip("/")

# Exact craft obsidian hardware-utility palette matching web/styles.css
BG = "#08090D"
CARD = "#11141C"
CARD_ALT = "#171B26"
TILE = "#0A0C12"
BORDER = "#222736"
BORDER_STRONG = "#2F364A"
TEXT = "#F4F6F9"
MUTED = "#9AA3B5"
PRIMARY = "#F4F6F9"
PRIMARY_HOVER = "#FFFFFF"
PRIMARY_INK = "#090B10"
MINT = "#76DCB4"
MINT_BG = "#10231D"
MINT_BORDER = "#214A3D"
WARN = "#FBBF24"
WARN_BG = "#261E0D"
WARN_BORDER = "#4D3B17"
ERR = "#FF8585"
ERR_BG = "#261417"
ERR_BORDER = "#4D262B"


_PREFS_FILE = Path.home() / ".remoteit" / "prefs.json"

_UI_STRINGS: dict[str, dict[str, str]] = {
    "en": {
        "pairing_code": "PAIRING CODE",
        "pairing_hint": "Enter this code on your phone to connect",
        "waiting_phone": "○ Waiting for phone…",
        "connected_one": "● Connected: {dev}",
        "connected_many": "● Connected ({n}): {devs}",
        "copy_code": "Copy Code",
        "new_code": "New Code",
        "open_site": "Open Website",
        "show_qr": "Show QR Code",
        "share_file": "Share File → Phone",
        "deck_apps": "+ Deck Apps",
        "cam_mic_btn": "Cam & Mic / USB",
        "live_activity": "LIVE ACTIVITY",
        "visible_log": "● Visible log",
        "autostart": "Start with Windows",
        "start_min": "Start in tray",
        "quit": "Quit",
        "close_title": "Close RemoteIt?",
        "close_body": "Keep running in the system tray so your phone stays connected, or quit completely?",
        "min_tray": "Minimize to Tray",
        "quit_all": "Quit Completely",
        "cancel": "Cancel",
    },
    "tr": {
        "pairing_code": "EŞLEŞTİRME KODU",
        "pairing_hint": "Bağlanmak için bu kodu telefonunda gir",
        "waiting_phone": "○ Telefon bekleniyor…",
        "connected_one": "● Bağlı: {dev}",
        "connected_many": "● Bağlı ({n}): {devs}",
        "copy_code": "Kodu Kopyala",
        "new_code": "Yeni Kod",
        "open_site": "Siteyi Aç",
        "show_qr": "QR Kod Göster",
        "share_file": "Dosya Paylaş → Telefon",
        "deck_apps": "+ Deck Uyg.",
        "cam_mic_btn": "Kamera & Mik / USB",
        "live_activity": "CANLI AKIŞ",
        "visible_log": "● Canlı kayıt",
        "autostart": "Windows ile Başlat",
        "start_min": "Tepside başlat",
        "quit": "Çıkış",
        "close_title": "RemoteIt Kapatılsın mı?",
        "close_body": "Telefon bağlantısının kopmaması için sistem tepsisine küçültülsün mü, yoksa tamamen çıkılsın mı?",
        "min_tray": "Tepsiye Küçült",
        "quit_all": "Tamamen Çık",
        "cancel": "İptal",
    },
}


def _load_pref(key: str, default: object = None) -> object:
    try:
        if _PREFS_FILE.is_file():
            data = json.loads(_PREFS_FILE.read_text(encoding="utf-8"))
            if key in data:
                return data[key]
    except Exception:
        pass
    return default


def _save_pref(key: str, val: object) -> None:
    try:
        _PREFS_FILE.parent.mkdir(parents=True, exist_ok=True)
        data: dict = {}
        if _PREFS_FILE.is_file():
            try:
                data = json.loads(_PREFS_FILE.read_text(encoding="utf-8"))
            except Exception:
                data = {}
        data[key] = val
        _PREFS_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")
    except Exception:
        pass


def _load_ui_lang() -> str:
    val = str(_load_pref("lang", "") or "").lower()
    if val in _UI_STRINGS:
        return val
    if platform.system() == "Windows":
        try:
            lang_id = int(ctypes.windll.kernel32.GetUserDefaultUILanguage())
            if (lang_id & 0x3FF) == 0x1F:  # Primary language Turkish (0x041F)
                return "tr"
            return "en"
        except Exception:
            return "en"
    try:
        import locale

        loc = (locale.getlocale()[0] or "").lower()
        if loc.startswith("tr"):
            return "tr"
    except Exception:
        pass
    return "en"


def _save_ui_lang(lang: str) -> None:
    _save_pref("lang", lang)


def _asset_path(name: str) -> Path:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
    return base / "assets" / name


def _digits(code: str) -> list[str]:
    d = "".join(ch for ch in str(code) if ch.isdigit())[:6]
    return list(d.ljust(6, "•"))


def _fmt_code(code: str) -> str:
    d = "".join(ch for ch in str(code) if ch.isdigit())[:6]
    return f"{d[:3]} {d[3:]}" if len(d) == 6 else d


def _apply_windows_dark_titlebar(window: tk.Misc) -> None:
    if platform.system() != "Windows":
        return
    try:
        window.update_idletasks()
        hwnd = ctypes.windll.user32.GetParent(window.winfo_id())
        val = ctypes.c_int(1)
        for attr in (20, 19):
            ctypes.windll.dwmapi.DwmSetWindowAttribute(
                hwnd, attr, ctypes.byref(val), ctypes.sizeof(val)
            )
    except Exception:
        pass


def _apply_window_icon(window: tk.Misc, ico: Path) -> None:
    """Apply custom .ico repeatedly to override CustomTkinter's internal after(200) blue icon."""
    if not ico.exists() or platform.system() != "Windows":
        return

    def _set() -> None:
        try:
            if window.winfo_exists():
                window.iconbitmap(str(ico))  # type: ignore[attr-defined]
        except Exception:
            pass

    _set()
    for delay in (50, 220, 450):
        window.after(delay, _set)


def _apply_toast_style(window: tk.Toplevel) -> None:
    """Keep toast borderless, topmost, non-activating, and rounded on Windows 11 without black-box WS_EX_LAYERED glitches."""
    if platform.system() != "Windows":
        return
    try:
        window.update_idletasks()
        hwnd = window.winfo_id()
        GWL_EXSTYLE = -20
        WS_EX_TOPMOST = 0x00000008
        WS_EX_TOOLWINDOW = 0x00000080
        WS_EX_NOACTIVATE = 0x08000000
        style = ctypes.windll.user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        ctypes.windll.user32.SetWindowLongW(
            hwnd, GWL_EXSTYLE, style | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE
        )
        # DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2 (Windows 11 native rounded corners)
        pref = ctypes.c_int(2)
        ctypes.windll.dwmapi.DwmSetWindowAttribute(hwnd, 33, ctypes.byref(pref), ctypes.sizeof(pref))
    except Exception:
        pass


def _make_clickthrough(window: tk.Toplevel, colorkey_rgb: tuple[int, int, int] | None = None) -> None:
    """Make an overrideredirect window click-through without wiping its layered colorkey/alpha."""
    if platform.system() != "Windows":
        return
    try:
        window.update_idletasks()
        hwnd = window.winfo_id()
        GWL_EXSTYLE = -20
        WS_EX_LAYERED = 0x00080000
        WS_EX_TRANSPARENT = 0x00000020
        WS_EX_TOOLWINDOW = 0x00000080
        WS_EX_NOACTIVATE = 0x08000000
        style = ctypes.windll.user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        ctypes.windll.user32.SetWindowLongW(
            hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE
        )
        if colorkey_rgb is not None:
            r, g, b = colorkey_rgb
            colorref = r | (g << 8) | (b << 16)
            ctypes.windll.user32.SetLayeredWindowAttributes(hwnd, colorref, 255, 0x00000001)  # LWA_COLORKEY
    except Exception:
        pass


def _parse_version(text: str) -> tuple[int, ...]:
    m = re.search(r"(\d+)\.(\d+)(?:\.(\d+))?", str(text or ""))
    if not m:
        return (0, 0, 0)
    return tuple(int(x or 0) for x in m.groups())


_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"


def _get_autostart() -> bool:
    if platform.system() != "Windows":
        return False
    try:
        import winreg  # type: ignore

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY, 0, winreg.KEY_READ) as key:
            val, _ = winreg.QueryValueEx(key, "RemoteIt")
            return bool(val)
    except Exception:
        return False


def _is_packaged() -> bool:
    return bool(getattr(sys, "frozen", False) or "__compiled__" in globals())


def _packaged_exe_path() -> str:
    return os.environ.get("NUITKA_ONEFILE_BINARY") or (
        sys.executable if getattr(sys, "frozen", False) else os.path.abspath(sys.argv[0])
    )


def _set_autostart(enabled: bool) -> bool:
    if platform.system() != "Windows" or not _is_packaged():
        return False
    try:
        import winreg  # type: ignore

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
            if enabled:
                winreg.SetValueEx(key, "RemoteIt", 0, winreg.REG_SZ, f'"{_packaged_exe_path()}" --tray')
            else:
                try:
                    winreg.DeleteValue(key, "RemoteIt")
                except FileNotFoundError:
                    pass
        return True
    except Exception:
        return False


def _disable_windows_background_throttling() -> None:
    """Prevent Windows 11 EcoQoS / Efficiency Mode from throttling RemoteIt when Alt-Tabbed or in tray."""
    if platform.system() != "Windows":
        return
    try:
        kernel32 = ctypes.windll.kernel32
        proc = kernel32.GetCurrentProcess()
        # Keep normal scheduling priority even when window is backgrounded/withdrawn
        kernel32.SetPriorityClass(proc, 0x00000020)  # NORMAL_PRIORITY_CLASS

        class PROCESS_POWER_THROTTLING_STATE(ctypes.Structure):
            _fields_ = [
                ("Version", ctypes.c_uint32),
                ("ControlMask", ctypes.c_uint32),
                ("StateMask", ctypes.c_uint32),
            ]

        # ProcessPowerThrottling = 4, Version = 1, PROCESS_POWER_THROTTLING_EXECUTION_SPEED = 0x1
        state = PROCESS_POWER_THROTTLING_STATE(1, 0x1, 0x0)
        kernel32.SetProcessInformation(proc, 4, ctypes.byref(state), ctypes.sizeof(state))
    except Exception:
        pass


class RemoteItApp(ctk.CTk):
    def __init__(self) -> None:
        super().__init__()
        ctk.set_appearance_mode("dark")

        self.title("RemoteIt")
        self.geometry("440x688")
        self.minsize(420, 620)
        self.configure(fg_color=BG)
        self.resizable(False, False)

        # Load custom obsidian + mint icon for taskbar & titlebar
        self._brand_image = None
        self._ico = _asset_path("remoteit.ico")
        if self._ico.exists() and platform.system() == "Windows":
            try:
                self.iconbitmap(default=str(self._ico))
            except Exception:
                pass
            _apply_window_icon(self, self._ico)
        _apply_windows_dark_titlebar(self)

        self._toast_win: tk.Toplevel | None = None
        self._toast_after: str | None = None
        self._laser_win: tk.Toplevel | None = None
        self._laser_canvas: tk.Canvas | None = None
        self._laser_after: str | None = None
        self._blackout_win: tk.Toplevel | None = None
        self._laser_color = "#FF3B5C"
        self._draw_win: tk.Toplevel | None = None
        self._draw_canvas: tk.Canvas | None = None
        self._pomo_win: tk.Toplevel | None = None
        self._pomo_lbl: tk.Label | None = None
        self._pomo_after: str | None = None
        self._pomo_ends_at: float = 0.0
        self._pomo_label: str = "FOCUS"
        self._tray_icon: object | None = None
        self._tray_started = False
        self._update_url = "https://github.com/gl1tch011/RemoteIt/releases/latest"
        self._ui_queue: queue.SimpleQueue[object] = queue.SimpleQueue()
        self._shutting_down = False
        _disable_windows_background_throttling()

        self.port = int(os.getenv("REMOTEIT_PORT", "8765"))
        self.lan_url = f"http://{get_lan_ip()}:{self.port}"
        relay_env = os.getenv("REMOTEIT_RELAY_URL", agent_main.DEFAULT_RELAY_URL).strip()
        self.relay_url = "" if relay_env.lower() in {"off", "none", "false", "0"} else relay_env
        self.regen_event = threading.Event()
        self.activity_lines: list[str] = []
        self.digit_labels: list[ctk.CTkLabel] = []
        self.digit_frames: list[ctk.CTkFrame] = []

        self._build_ui()
        self._drain_ui_queue()
        self._start_tray()
        agent_main.controller.set_overlay_handler(lambda ev: self._post_ui(lambda e=ev: self._handle_overlay(e)))
        self._start_services()
        self._start_update_check()
        self.protocol("WM_DELETE_WINDOW", self._on_close)

    def _post_ui(self, fn: object) -> None:
        if not self._shutting_down:
            self._ui_queue.put(fn)

    def _drain_ui_queue(self) -> None:
        if self._shutting_down:
            return
        for _ in range(32):
            try:
                fn = self._ui_queue.get_nowait()
            except queue.Empty:
                break
            if callable(fn):
                try:
                    fn()
                except Exception:
                    pass
        try:
            self.after(35, self._drain_ui_queue)
        except Exception:
            pass

    def _build_brand_badge(self, parent: ctk.CTkFrame) -> None:
        png = _asset_path("remoteit.png")
        if png.exists():
            try:
                from PIL import Image

                img = Image.open(png)
                self._brand_image = ctk.CTkImage(light_image=img, dark_image=img, size=(34, 34))
                ctk.CTkLabel(parent, image=self._brand_image, text="", width=34, height=34).pack(
                    side="left", padx=(0, 10)
                )
                return
            except Exception:
                pass

        badge = ctk.CTkFrame(
            parent, width=34, height=34, corner_radius=9, fg_color=CARD_ALT, border_width=1, border_color=BORDER_STRONG
        )
        badge.pack(side="left", padx=(0, 10))
        badge.pack_propagate(False)
        ctk.CTkLabel(badge, text="R", text_color=MINT, font=ctk.CTkFont(size=15, weight="bold")).pack(expand=True)

    def _build_ui(self) -> None:
        wrap = ctk.CTkFrame(self, fg_color="transparent")
        wrap.pack(fill="both", expand=True, padx=22, pady=18)
        self._wrap = wrap

        self.update_banner = ctk.CTkButton(
            wrap,
            text="Update available → Download",
            height=30,
            corner_radius=9,
            fg_color=MINT_BG,
            hover_color=MINT_BORDER,
            border_width=1,
            border_color=MINT_BORDER,
            text_color=MINT,
            font=ctk.CTkFont(size=11, weight="bold"),
            command=self._trigger_update,
        )

        # Header
        header = ctk.CTkFrame(wrap, fg_color="transparent")
        header.pack(fill="x", pady=(0, 14))
        self._header = header

        left = ctk.CTkFrame(header, fg_color="transparent")
        left.pack(side="left")
        self._build_brand_badge(left)

        title_col = ctk.CTkFrame(left, fg_color="transparent")
        title_col.pack(side="left")
        ctk.CTkLabel(
            title_col,
            text="RemoteIt",
            text_color=TEXT,
            font=ctk.CTkFont(size=17, weight="bold"),
        ).pack(anchor="w")
        ctk.CTkLabel(
            title_col,
            text=f"Desktop · v{agent_main.APP_VERSION}",
            text_color=MUTED,
            font=ctk.CTkFont(size=11),
        ).pack(anchor="w")

        self._lang = _load_ui_lang()

        self.status_wrap = ctk.CTkFrame(
            header,
            fg_color=WARN_BG if self.relay_url else MINT_BG,
            border_width=1,
            border_color=WARN_BORDER if self.relay_url else MINT_BORDER,
            corner_radius=999,
        )
        self.status_wrap.pack(side="right", pady=4)
        self.status_pill = ctk.CTkLabel(
            self.status_wrap,
            text="● CONNECTING" if self.relay_url else "● LAN ONLY",
            text_color=WARN if self.relay_url else MINT,
            padx=11,
            pady=4,
            font=ctk.CTkFont(size=11, weight="bold"),
        )
        self.status_pill.pack()

        self.lang_btn = ctk.CTkButton(
            header,
            text=self._lang.upper(),
            width=36,
            height=26,
            corner_radius=999,
            fg_color=CARD_ALT,
            hover_color=BORDER,
            border_width=1,
            border_color=BORDER_STRONG,
            text_color=TEXT,
            font=ctk.CTkFont(size=10, weight="bold"),
            command=self._toggle_ui_lang,
        )
        self.lang_btn.pack(side="right", padx=(0, 6), pady=4)

        # Hero Pairing Code Card (6 inset digit tiles matching web/desktop.html)
        code_card = ctk.CTkFrame(wrap, fg_color=CARD, corner_radius=18, border_width=1, border_color=BORDER_STRONG)
        code_card.pack(fill="x", pady=(0, 12))

        self.pairing_kicker_lbl = ctk.CTkLabel(
            code_card,
            text=self._tr("pairing_code"),
            text_color=MUTED,
            font=ctk.CTkFont(size=11, weight="bold"),
        )
        self.pairing_kicker_lbl.pack(pady=(20, 12))

        digits_row = ctk.CTkFrame(code_card, fg_color="transparent")
        digits_row.pack(padx=18, pady=(0, 14))
        for i, ch in enumerate(_digits(agent_main.active_pin)):
            if i == 3:
                ctk.CTkFrame(digits_row, width=10, height=1, fg_color="transparent").pack(side="left")
            box = ctk.CTkFrame(
                digits_row,
                width=48,
                height=58,
                corner_radius=12,
                fg_color=TILE,
                border_width=1,
                border_color=BORDER_STRONG,
            )
            box.pack(side="left", padx=3)
            box.pack_propagate(False)
            lbl = ctk.CTkLabel(
                box,
                text=ch,
                text_color="#FFFFFF",
                font=ctk.CTkFont(family="Consolas", size=26, weight="bold"),
            )
            lbl.pack(expand=True)
            self.digit_frames.append(box)
            self.digit_labels.append(lbl)

        self.pairing_hint_lbl = ctk.CTkLabel(
            code_card,
            text=self._tr("pairing_hint"),
            text_color=MUTED,
            font=ctk.CTkFont(size=12),
        )
        self.pairing_hint_lbl.pack(pady=(0, 10))

        self._connected_devices: list[str] = []
        self.device_bar = ctk.CTkFrame(
            code_card,
            fg_color=TILE,
            border_width=1,
            border_color=BORDER,
            corner_radius=999,
        )
        self.device_bar.pack(pady=(0, 14))
        self.device_lbl = ctk.CTkLabel(
            self.device_bar,
            text=self._tr("waiting_phone"),
            text_color=MUTED,
            padx=12,
            pady=4,
            font=ctk.CTkFont(size=11, weight="bold"),
        )
        self.device_lbl.pack(side="left")
        self.device_disc_btn = ctk.CTkButton(
            self.device_bar,
            text="×",
            width=22,
            height=22,
            corner_radius=999,
            fg_color="transparent",
            hover_color=ERR_BG,
            text_color=ERR,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self._regen_code,
        )

        btn_row = ctk.CTkFrame(code_card, fg_color="transparent")
        btn_row.pack(fill="x", padx=18, pady=(0, 18))
        btn_row.grid_columnconfigure((0, 1), weight=1)

        self.copy_btn = ctk.CTkButton(
            btn_row,
            text=self._tr("copy_code"),
            height=40,
            corner_radius=10,
            fg_color=PRIMARY,
            hover_color=PRIMARY_HOVER,
            text_color=PRIMARY_INK,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=self._copy_code,
        )
        self.copy_btn.grid(row=0, column=0, sticky="ew", padx=(0, 6))

        self.regen_btn = ctk.CTkButton(
            btn_row,
            text=self._tr("new_code"),
            height=40,
            corner_radius=10,
            fg_color=CARD_ALT,
            hover_color=BORDER,
            border_width=1,
            border_color=BORDER_STRONG,
            text_color=TEXT,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=self._regen_code,
        )
        self.regen_btn.grid(row=0, column=1, sticky="ew", padx=(6, 0))

        # Connection Info Card
        info_card = ctk.CTkFrame(wrap, fg_color=CARD, corner_radius=16, border_width=1, border_color=BORDER)
        info_card.pack(fill="x", pady=(0, 12))

        self._info_row(info_card, "Device", f"{socket.gethostname()} · {platform.system()}", top=True)
        self._info_row(info_card, "Site", PUBLIC_SITE_URL.replace("https://", "") if self.relay_url else "LAN only")
        self._info_row(info_card, "LAN", self.lan_url.replace("http://", ""), bottom=True)

        link_row = ctk.CTkFrame(info_card, fg_color="transparent")
        link_row.pack(fill="x", padx=14, pady=(0, 14))
        link_row.grid_columnconfigure((0, 1), weight=1)

        self.open_site_btn = ctk.CTkButton(
            link_row,
            text=self._tr("open_site"),
            height=34,
            corner_radius=9,
            fg_color=CARD_ALT,
            hover_color=BORDER,
            border_width=1,
            border_color=BORDER,
            text_color=TEXT,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=lambda: webbrowser.open(PUBLIC_SITE_URL if self.relay_url else self.lan_url),
        )
        self.open_site_btn.grid(row=0, column=0, sticky="ew", padx=(0, 5))

        self.show_qr_btn = ctk.CTkButton(
            link_row,
            text=self._tr("show_qr"),
            height=34,
            corner_radius=9,
            fg_color=MINT_BG,
            hover_color=MINT_BORDER,
            border_width=1,
            border_color=MINT_BORDER,
            text_color=MINT,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self._show_qr,
        )
        self.show_qr_btn.grid(row=0, column=1, sticky="ew", padx=(5, 0))

        share_row = ctk.CTkFrame(info_card, fg_color="transparent")
        share_row.pack(fill="x", padx=14, pady=(0, 12))
        self.share_btn = ctk.CTkButton(
            share_row,
            text=self._tr("share_file"),
            height=32,
            corner_radius=9,
            fg_color=CARD_ALT,
            hover_color=BORDER,
            border_width=1,
            border_color=BORDER,
            text_color=TEXT,
            font=ctk.CTkFont(size=11, weight="bold"),
            command=self._pick_share_file,
        )
        self.share_btn.pack(side="left", fill="x", expand=True)
        self.share_clear_btn = ctk.CTkButton(
            share_row,
            text="×",
            width=32,
            height=32,
            corner_radius=9,
            fg_color=ERR_BG,
            hover_color=ERR_BORDER,
            border_width=1,
            border_color=ERR_BORDER,
            text_color=ERR,
            font=ctk.CTkFont(size=14, weight="bold"),
            command=self._clear_share_file,
        )
        self.deck_apps_btn = ctk.CTkButton(
            share_row,
            text=self._tr("deck_apps"),
            width=102,
            height=32,
            corner_radius=9,
            fg_color=MINT_BG,
            hover_color=MINT_BORDER,
            border_width=1,
            border_color=MINT_BORDER,
            text_color=MINT,
            font=ctk.CTkFont(size=11, weight="bold"),
            command=self._open_deck_apps_dialog,
        )
        self.deck_apps_btn.pack(side="right", padx=(6, 0))

        # Virtual Cam, Virtual Mic & USB Auto-Detect row
        cam_row = ctk.CTkFrame(info_card, fg_color="transparent")
        cam_row.pack(fill="x", padx=14, pady=(0, 12))
        self.cam_usb_pill = ctk.CTkLabel(
            cam_row,
            text="○ USB: Waiting · Cam/Mic Ready",
            text_color=MUTED,
            font=ctk.CTkFont(size=11, weight="bold"),
            anchor="w",
        )
        self.cam_usb_pill.pack(side="left", fill="x", expand=True)
        self.cam_mic_btn = ctk.CTkButton(
            cam_row,
            text=self._tr("cam_mic_btn"),
            width=126,
            height=30,
            corner_radius=9,
            fg_color=CARD_ALT,
            hover_color=BORDER,
            border_width=1,
            border_color=BORDER_STRONG,
            text_color=MINT,
            font=ctk.CTkFont(size=11, weight="bold"),
            command=self._open_cam_mic_dialog,
        )
        self.cam_mic_btn.pack(side="right", padx=(6, 0))

        # Live Activity Card
        act_card = ctk.CTkFrame(wrap, fg_color=CARD, corner_radius=16, border_width=1, border_color=BORDER)
        act_card.pack(fill="both", expand=True, pady=(0, 12))

        act_head = ctk.CTkFrame(act_card, fg_color="transparent")
        act_head.pack(fill="x", padx=14, pady=(12, 4))
        self.act_head_lbl = ctk.CTkLabel(
            act_head,
            text=self._tr("live_activity"),
            text_color=MUTED,
            font=ctk.CTkFont(size=11, weight="bold"),
        )
        self.act_head_lbl.pack(side="left")
        self.act_vis_lbl = ctk.CTkLabel(
            act_head,
            text=self._tr("visible_log"),
            text_color=MINT,
            font=ctk.CTkFont(size=11, weight="bold"),
        )
        self.act_vis_lbl.pack(side="right")

        self.log_box = ctk.CTkTextbox(
            act_card,
            fg_color=TILE,
            text_color=MUTED,
            border_width=1,
            border_color=BORDER,
            corner_radius=10,
            font=ctk.CTkFont(family="Consolas", size=11),
            activate_scrollbars=True,
        )
        self.log_box.pack(fill="both", expand=True, padx=14, pady=(4, 14))
        self.log_box.insert("1.0", "Waiting for remote connection...\n")
        self.log_box.configure(state="disabled")

        # Footer
        footer = ctk.CTkFrame(wrap, fg_color="transparent")
        footer.pack(fill="x")
        self.autostart_chk = None
        self.start_min_chk = None
        if platform.system() == "Windows":
            if _is_packaged() and not _load_pref("autostart_v2", False):
                if _load_pref("autostart_user_off", False):
                    _save_pref("autostart_v2", True)
                elif _set_autostart(True):
                    _save_pref("autostart_v2", True)
            self._autostart_var = tk.BooleanVar(value=_get_autostart())
            self.autostart_chk = ctk.CTkCheckBox(
                footer,
                text=self._tr("autostart"),
                variable=self._autostart_var,
                command=self._toggle_autostart,
                checkbox_width=16,
                checkbox_height=16,
                corner_radius=4,
                border_width=1,
                border_color=BORDER_STRONG,
                fg_color=MINT,
                hover_color=MINT,
                checkmark_color=PRIMARY_INK,
                text_color=MUTED,
                font=ctk.CTkFont(size=11),
            )
            self.autostart_chk.pack(side="left")
            self._start_min_var = tk.BooleanVar(value=bool(_load_pref("start_min", False)))
            self.start_min_chk = ctk.CTkCheckBox(
                footer,
                text=self._tr("start_min"),
                variable=self._start_min_var,
                command=lambda: _save_pref("start_min", bool(self._start_min_var.get())),
                checkbox_width=16,
                checkbox_height=16,
                corner_radius=4,
                border_width=1,
                border_color=BORDER_STRONG,
                fg_color=MINT,
                hover_color=MINT,
                checkmark_color=PRIMARY_INK,
                text_color=MUTED,
                font=ctk.CTkFont(size=11),
            )
            self.start_min_chk.pack(side="left", padx=(10, 0))
            if self._start_min_var.get() or "--tray" in sys.argv:
                self.after(250, self._hide_to_tray)
        else:
            ctk.CTkLabel(
                footer,
                text="Keep open while controlling your PC",
                text_color=MUTED,
                font=ctk.CTkFont(size=11),
            ).pack(side="left")
        self.quit_btn = ctk.CTkButton(
            footer,
            text=self._tr("quit"),
            width=68,
            height=28,
            corner_radius=8,
            fg_color=ERR_BG,
            hover_color=ERR_BORDER,
            border_width=1,
            border_color=ERR_BORDER,
            text_color=ERR,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self._quit_app,
        )
        self.quit_btn.pack(side="right")

    def _info_row(self, parent: ctk.CTkFrame, label: str, value: str, top: bool = False, bottom: bool = False) -> None:
        row = ctk.CTkFrame(parent, fg_color="transparent")
        row.pack(fill="x", padx=14, pady=(12 if top else 3, 10 if bottom else 3))
        ctk.CTkLabel(row, text=label, text_color=MUTED, font=ctk.CTkFont(size=12), width=54, anchor="w").pack(side="left")
        ctk.CTkLabel(row, text=value, text_color=TEXT, font=ctk.CTkFont(family="Consolas", size=11), anchor="e").pack(side="right")

    def _render_code(self, code: str, flash: bool = False) -> None:
        for lbl, ch in zip(self.digit_labels, _digits(code)):
            lbl.configure(text=ch)
        if flash:
            for box in self.digit_frames:
                box.configure(border_color=MINT)
            self.after(700, lambda: [b.configure(border_color=BORDER_STRONG) for b in self.digit_frames])

    def _append_log(self, text: str) -> None:
        ts = time.strftime("%H:%M:%S")
        self.activity_lines.insert(0, f"[{ts}] {text}")
        self.activity_lines = self.activity_lines[:60]

        def _update() -> None:
            self.log_box.configure(state="normal")
            self.log_box.delete("1.0", "end")
            self.log_box.insert("1.0", "\n".join(self.activity_lines))
            self.log_box.configure(state="disabled")

        self._post_ui(_update)

    def _set_status(self, state: str, code: str | None) -> None:
        def _update() -> None:
            if state == "online":
                self.status_pill.configure(text="● ONLINE · WAN", text_color=MINT)
                self.status_wrap.configure(fg_color=MINT_BG, border_color=MINT_BORDER)
            elif state == "connecting":
                self.status_pill.configure(text="● CONNECTING…", text_color=WARN)
                self.status_wrap.configure(fg_color=WARN_BG, border_color=WARN_BORDER)
            else:
                self.status_pill.configure(text="● OFFLINE", text_color=ERR)
                self.status_wrap.configure(fg_color=ERR_BG, border_color=ERR_BORDER)
            if code:
                self._render_code(code)

        self._post_ui(_update)
        if state == "online" and code:
            self._append_log(f"Connected to WAN relay (code {_fmt_code(code)})")

    def _show_qr(self) -> None:
        base = PUBLIC_SITE_URL if self.relay_url else self.lan_url.rstrip("/")
        url = f"{base}/?code={agent_main.active_pin}"
        try:
            import qrcode  # type: ignore

            qr = qrcode.QRCode(border=2, box_size=8)
            qr.add_data(url)
            qr.make(fit=True)
            pil_img = qr.make_image(fill_color="#08090D", back_color="#FFFFFF").convert("RGB")
        except Exception as exc:
            self._append_log(f"QR unavailable: {exc}")
            return

        if hasattr(self, "_qr_win") and self._qr_win is not None and self._qr_win.winfo_exists():
            self._qr_win.destroy()

        win = ctk.CTkToplevel(self)
        win.title("Scan to Pair — RemoteIt")
        self.update_idletasks()
        px = self.winfo_rootx() + (self.winfo_width() - 300) // 2
        py = self.winfo_rooty() + (self.winfo_height() - 360) // 2
        win.geometry(f"300x360+{max(40, px)}+{max(40, py)}")
        win.resizable(False, False)
        win.configure(fg_color=BG)
        win.transient(self)
        _apply_windows_dark_titlebar(win)
        _apply_window_icon(win, self._ico)
        self._qr_win = win

        card = ctk.CTkFrame(win, fg_color="#FFFFFF", corner_radius=16)
        card.pack(padx=28, pady=(24, 14))
        self._qr_image = ctk.CTkImage(light_image=pil_img, dark_image=pil_img, size=(210, 210))
        ctk.CTkLabel(card, image=self._qr_image, text="").pack(padx=10, pady=10)

        ctk.CTkLabel(
            win,
            text=f"Code: {_fmt_code(agent_main.active_pin)}",
            text_color=TEXT,
            font=ctk.CTkFont(family="Consolas", size=18, weight="bold"),
        ).pack()
        ctk.CTkLabel(
            win,
            text="Point your phone camera to connect instantly",
            text_color=MUTED,
            font=ctk.CTkFont(size=12),
        ).pack(pady=(4, 12))

    # --- Live On-Screen Overlays ---

    def _handle_overlay(self, ev: dict) -> None:
        kind = ev.get("kind")
        if kind == "toast":
            self._show_beam_toast(str(ev.get("message", "")), float(ev.get("duration", 5.0)))
        elif kind == "laser":
            self._update_laser(
                bool(ev.get("active", False)),
                ev.get("x"),
                ev.get("y"),
                str(ev.get("color", "#FF3B5C")),
            )
        elif kind == "blackout":
            self._set_blackout_overlay(bool(ev.get("active", False)))
        elif kind == "draw":
            self._handle_draw(ev)
        elif kind == "pomodoro":
            self._handle_pomodoro(ev)

    def _show_beam_toast(self, message: str, duration: float) -> None:
        if self._toast_after is not None:
            try:
                self.after_cancel(self._toast_after)
            except Exception:
                pass
            self._toast_after = None
        if self._toast_win is not None and self._toast_win.winfo_exists():
            self._toast_win.destroy()

        w = tk.Toplevel(self)
        w.overrideredirect(True)
        w.attributes("-topmost", True)
        w.configure(bg=MINT, cursor="hand2")

        inner = tk.Frame(w, bg="#0D1018", padx=24, pady=15)
        inner.pack(padx=1, pady=1)

        head = tk.Frame(inner, bg="#0D1018")
        head.pack(fill="x", pady=(0, 5))
        tk.Label(head, text="●", fg=MINT, bg="#0D1018", font=("Segoe UI", 9, "bold")).pack(side="left", padx=(0, 6))
        tk.Label(head, text="REMOTEIT  ·  MESSAGE", fg=MUTED, bg="#0D1018", font=("Segoe UI", 9, "bold")).pack(side="left")

        tk.Label(
            inner,
            text=message,
            fg=TEXT,
            bg="#0D1018",
            font=("Segoe UI", 15, "bold"),
            wraplength=520,
            justify="left",
        ).pack(anchor="w")

        w.update_idletasks()
        sw = w.winfo_screenwidth()
        ww = max(240, w.winfo_reqwidth())
        wh = w.winfo_reqheight()
        x = max(16, (sw - ww) // 2)
        w.geometry(f"{ww}x{wh}+{x}+34")
        _apply_toast_style(w)
        w.update()
        self._toast_win = w

        def _hide(_ev: object = None) -> None:
            if self._toast_after is not None:
                try:
                    self.after_cancel(self._toast_after)
                except Exception:
                    pass
                self._toast_after = None
            if self._toast_win is not None and self._toast_win.winfo_exists():
                self._toast_win.destroy()
            self._toast_win = None

        for widget in (w, inner, head):
            widget.bind("<Button-1>", _hide)
        for child in inner.winfo_children():
            child.bind("<Button-1>", _hide)

        self._toast_after = self.after(int(duration * 1000), _hide)

    def _update_laser(self, active: bool, x: float | None, y: float | None, color: str) -> None:
        if self._laser_after is not None:
            try:
                self.after_cancel(self._laser_after)
            except Exception:
                pass
            self._laser_after = None

        if not active:
            if self._laser_win is not None and self._laser_win.winfo_exists():
                self._laser_win.withdraw()
            return

        size = 44
        key = "#010203"
        if self._laser_win is None or not self._laser_win.winfo_exists():
            lw = tk.Toplevel(self)
            lw.overrideredirect(True)
            lw.attributes("-topmost", True)
            lw.configure(bg=key)
            try:
                lw.attributes("-transparentcolor", key)
            except Exception:
                pass
            cv = tk.Canvas(lw, width=size, height=size, bg=key, highlightthickness=0)
            cv.pack()
            self._laser_win = lw
            self._laser_canvas = cv
            self._laser_color = ""
            lw.update_idletasks()
            _make_clickthrough(lw, colorkey_rgb=(1, 2, 3))

        if self._laser_canvas is not None and color != self._laser_color:
            self._laser_color = color
            cv = self._laser_canvas
            cv.delete("all")
            cv.create_oval(3, 3, size - 3, size - 3, outline=color, width=2)
            cv.create_oval(10, 10, size - 10, size - 10, fill=color, outline="")
            cv.create_oval(16, 16, size - 16, size - 16, fill="#FFFFFF", outline="")

        lw = self._laser_win
        if x is not None and y is not None:
            sw = lw.winfo_screenwidth()
            sh = lw.winfo_screenheight()
            px = max(0, min(sw - size, int(float(x) * sw) - size // 2))
            py = max(0, min(sh - size, int(float(y) * sh) - size // 2))
            lw.geometry(f"{size}x{size}+{px}+{py}")
        lw.deiconify()

        self._laser_after = self.after(
            3500, lambda: self._laser_win.withdraw() if self._laser_win and self._laser_win.winfo_exists() else None
        )

    def _set_blackout_overlay(self, active: bool) -> None:
        if not active:
            if self._blackout_win is not None and self._blackout_win.winfo_exists():
                self._blackout_win.destroy()
            self._blackout_win = None
            return

        if self._blackout_win is not None and self._blackout_win.winfo_exists():
            return

        bw = tk.Toplevel(self)
        bw.overrideredirect(True)
        bw.attributes("-topmost", True)
        bw.configure(bg="#000000", cursor="none")
        sw = bw.winfo_screenwidth()
        sh = bw.winfo_screenheight()
        bw.geometry(f"{sw}x{sh}+0+0")

        hint = tk.Label(
            bw,
            text="RemoteIt · Screen Curtain  (press Esc to wake)",
            fg="#3A4152",
            bg="#000000",
            font=("Segoe UI", 11),
        )
        hint.place(relx=0.5, rely=0.94, anchor="center")
        bw.after(2800, lambda: hint.destroy() if hint.winfo_exists() else None)

        def _dismiss(_ev: object = None) -> None:
            agent_main.controller.set_blackout(False)

        bw.bind("<Escape>", _dismiss)
        bw.bind("<Button-1>", _dismiss)
        bw.focus_force()
        self._blackout_win = bw

    def _handle_draw(self, ev: dict) -> None:
        action = str(ev.get("action", "clear"))
        if action == "clear":
            if self._draw_win is not None and self._draw_win.winfo_exists():
                self._draw_win.destroy()
            self._draw_win = None
            self._draw_canvas = None
            return

        key = "#010203"
        if self._draw_win is None or not self._draw_win.winfo_exists():
            dw = tk.Toplevel(self)
            dw.overrideredirect(True)
            dw.attributes("-topmost", True)
            dw.configure(bg=key)
            try:
                dw.attributes("-transparentcolor", key)
            except Exception:
                pass
            sw = dw.winfo_screenwidth()
            sh = dw.winfo_screenheight()
            dw.geometry(f"{sw}x{sh}+0+0")
            cv = tk.Canvas(dw, width=sw, height=sh, bg=key, highlightthickness=0)
            cv.pack(fill="both", expand=True)
            self._draw_win = dw
            self._draw_canvas = cv
            dw.update_idletasks()
            _make_clickthrough(dw, colorkey_rgb=(1, 2, 3))
            dw.update()

        cv = self._draw_canvas
        dw = self._draw_win
        if cv is None or dw is None:
            return
        sw = dw.winfo_screenwidth()
        sh = dw.winfo_screenheight()
        x0 = float(ev.get("x0", 0.0)) * sw
        y0 = float(ev.get("y0", 0.0)) * sh
        x1 = float(ev.get("x1", 0.0)) * sw
        y1 = float(ev.get("y1", 0.0)) * sh
        color = str(ev.get("color", MINT))
        width = max(2, min(14, int(ev.get("width", 4))))
        cv.create_line(x0, y0, x1, y1, fill=color, width=width, capstyle="round", joinstyle="round")

    def _stop_pomodoro_ui(self) -> None:
        if self._pomo_after is not None:
            try:
                self.after_cancel(self._pomo_after)
            except Exception:
                pass
            self._pomo_after = None
        if self._pomo_win is not None and self._pomo_win.winfo_exists():
            self._pomo_win.destroy()
        self._pomo_win = None
        self._pomo_lbl = None

    def _handle_pomodoro(self, ev: dict) -> None:
        action = str(ev.get("action", "stop"))
        if action == "stop":
            self._stop_pomodoro_ui()
            return
        minutes = max(1, min(180, int(ev.get("minutes", 25))))
        self._pomo_label = str(ev.get("label", "FOCUS"))[:16]
        self._pomo_ends_at = time.time() + minutes * 60
        self._stop_pomodoro_ui()

        pw = tk.Toplevel(self)
        pw.overrideredirect(True)
        pw.attributes("-topmost", True)
        pw.configure(bg=MINT_BORDER, cursor="hand2")

        inner = tk.Frame(pw, bg="#0D1018", padx=14, pady=8)
        inner.pack(padx=1, pady=1)

        dot = tk.Label(inner, text="●", fg=MINT, bg="#0D1018", font=("Segoe UI", 9, "bold"))
        dot.pack(side="left", padx=(0, 6))
        lbl = tk.Label(
            inner,
            text=f"{self._pomo_label}  {minutes:02d}:00",
            fg=TEXT,
            bg="#0D1018",
            font=("Consolas", 12, "bold"),
        )
        lbl.pack(side="left")

        pw.update_idletasks()
        sw = pw.winfo_screenwidth()
        ww = pw.winfo_reqwidth()
        wh = pw.winfo_reqheight()
        pw.geometry(f"{ww}x{wh}+{max(16, sw - ww - 22)}+22")
        _apply_toast_style(pw)
        pw.update()
        self._pomo_win = pw
        self._pomo_lbl = lbl

        def _dismiss(_ev: object = None) -> None:
            agent_main.controller.pomodoro_control("stop")
            self._stop_pomodoro_ui()

        for widget in (pw, inner, dot, lbl):
            widget.bind("<Button-1>", _dismiss)

        self._tick_pomodoro()

    def _tick_pomodoro(self) -> None:
        if self._pomo_win is None or not self._pomo_win.winfo_exists() or self._pomo_lbl is None:
            self._pomo_after = None
            return
        rem = int(round(self._pomo_ends_at - time.time()))
        if rem <= 0:
            self._pomo_lbl.configure(text=f"{self._pomo_label}  DONE!", fg=MINT)
            self._pomo_after = self.after(5000, self._stop_pomodoro_ui)
            return
        h, r = divmod(rem, 3600)
        m, s = divmod(r, 60)
        clock = f"{h:02d}:{m:02d}:{s:02d}" if h > 0 else f"{m:02d}:{s:02d}"
        self._pomo_lbl.configure(text=f"{self._pomo_label}  {clock}")
        self._pomo_after = self.after(1000, self._tick_pomodoro)

    def _copy_code(self) -> None:
        self.clipboard_clear()
        self.clipboard_append(agent_main.active_pin)
        self.copy_btn.configure(text="Copied!", fg_color=MINT, hover_color=MINT, text_color=PRIMARY_INK)
        self._render_code(agent_main.active_pin, flash=True)
        self.after(
            1400,
            lambda: self.copy_btn.configure(
                text="Copy Code", fg_color=PRIMARY, hover_color=PRIMARY_HOVER, text_color=PRIMARY_INK
            ),
        )

    def _regen_code(self) -> None:
        if self.relay_url:
            self.regen_event.set()
            self._append_log("Requested new pairing code…")
        else:
            agent_main.active_pin = f"{secrets.randbelow(1_000_000):06d}"
            self._render_code(agent_main.active_pin, flash=True)
            self._append_log(f"New LAN code: {_fmt_code(agent_main.active_pin)}")

    def _start_services(self) -> None:
        def _set_pin(new_pin: str) -> None:
            agent_main.active_pin = new_pin
            self._post_ui(lambda: self._render_code(new_pin, flash=True))

        def _on_relay_log(method: str, path: str, status: int, ms: float) -> None:
            agent_main.request_logs.appendleft(
                {
                    "id": f"{int(time.time() * 1000)}-{secrets.token_hex(2)}",
                    "timestamp": time.strftime("%H:%M:%S"),
                    "method": method,
                    "path": path,
                    "status": status,
                    "duration_ms": ms,
                    "client": "wan-relay",
                }
            )
            self._append_log(f"{method} {path} → {status} ({ms}ms)")

        agent_main.on_lan_pair = lambda dev: self._set_connected_devices([dev])

        def _on_usb_change(snap: dict) -> None:
            if snap.get("connected"):
                self._append_log(f"USB Phone ({snap.get('mode')}): {snap.get('device_name')}")
            self.after(0, self._refresh_cam_usb_pill)

        agent_main.usb_watcher.port = self.port
        agent_main.usb_watcher._on_change = _on_usb_change
        agent_main.usb_watcher.start()
        agent_main.media_hub.add_listener(lambda _st: self.after(0, self._refresh_cam_usb_pill))
        self.after(400, self._refresh_cam_usb_pill)

        if self.relay_url:
            start_relay_thread(
                relay_url=self.relay_url,
                controller=agent_main.controller,
                get_pin=lambda: agent_main.active_pin,
                set_pin=_set_pin,
                version=agent_main.APP_VERSION,
                on_log=_on_relay_log,
                get_logs=lambda: list(agent_main.request_logs),
                clear_logs=agent_main.request_logs.clear,
                on_status=self._set_status,
                regen_event=self.regen_event,
                on_clients=self._set_connected_devices,
                media_hub=agent_main.media_hub,
                usb_watcher=agent_main.usb_watcher,
            )

        def _run_lan() -> None:
            try:
                import uvicorn

                uvicorn.run(agent_main.app, host="0.0.0.0", port=self.port, log_config=None)
            except Exception as exc:
                self._append_log(f"LAN server error: {exc}")

        threading.Thread(target=_run_lan, name="remoteit-lan", daemon=True).start()
        self._append_log(f"LAN agent ready on {self.lan_url}")

    def _tr(self, key: str, **kwargs: object) -> str:
        table = _UI_STRINGS.get(getattr(self, "_lang", "en"), _UI_STRINGS["en"])
        text = table.get(key) or _UI_STRINGS["en"].get(key, key)
        return text.format(**kwargs) if kwargs else text

    def _toggle_ui_lang(self) -> None:
        self._lang = "en" if getattr(self, "_lang", "en") == "tr" else "tr"
        _save_ui_lang(self._lang)
        self._apply_ui_lang()

    def _apply_ui_lang(self) -> None:
        try:
            self.lang_btn.configure(text=self._lang.upper())
            self.pairing_kicker_lbl.configure(text=self._tr("pairing_code"))
            self.pairing_hint_lbl.configure(text=self._tr("pairing_hint"))
            self.copy_btn.configure(text=self._tr("copy_code"))
            self.regen_btn.configure(text=self._tr("new_code"))
            self.open_site_btn.configure(text=self._tr("open_site"))
            self.show_qr_btn.configure(text=self._tr("show_qr"))
            if not getattr(self, "_has_shared_file", False):
                self.share_btn.configure(text=self._tr("share_file"))
            self.deck_apps_btn.configure(text=self._tr("deck_apps"))
            if hasattr(self, "cam_mic_btn"):
                self.cam_mic_btn.configure(text=self._tr("cam_mic_btn"))
            self._refresh_cam_usb_pill()
            self.act_head_lbl.configure(text=self._tr("live_activity"))
            self.act_vis_lbl.configure(text=self._tr("visible_log"))
            if self.autostart_chk is not None:
                self.autostart_chk.configure(text=self._tr("autostart"))
            if self.start_min_chk is not None:
                self.start_min_chk.configure(text=self._tr("start_min"))
            if hasattr(self, "quit_btn") and self.quit_btn is not None:
                self.quit_btn.configure(text=self._tr("quit"))
            devs = list(getattr(self, "_connected_devices", []))
            if devs:
                lbl = self._tr("connected_one", dev=devs[0]) if len(devs) == 1 else self._tr("connected_many", n=len(devs), devs=", ".join(devs[:2]))
                self.device_lbl.configure(text=lbl)
            else:
                self.device_lbl.configure(text=self._tr("waiting_phone"))
        except Exception:
            pass

    def _set_connected_devices(self, devices: list[str]) -> None:
        cleaned = [str(d).strip()[:48] for d in (devices or []) if str(d).strip()]

        def _apply() -> None:
            prev = list(getattr(self, "_connected_devices", []))
            self._connected_devices = cleaned
            if cleaned:
                label = self._tr("connected_one", dev=cleaned[0]) if len(cleaned) == 1 else self._tr("connected_many", n=len(cleaned), devs=", ".join(cleaned[:2]))
                self.device_bar.configure(fg_color=MINT_BG, border_color=MINT_BORDER)
                self.device_lbl.configure(text=label, text_color=MINT)
                if not self.device_disc_btn.winfo_ismapped():
                    self.device_disc_btn.pack(side="left", padx=(0, 6))
                if self._tray_icon is not None:
                    try:
                        self._tray_icon.title = f"RemoteIt · {cleaned[0]}"
                    except Exception:
                        pass
                for dev in cleaned:
                    if dev not in prev:
                        self._append_log(f"Device connected: {dev}")
            else:
                self.device_bar.configure(fg_color=TILE, border_color=BORDER)
                self.device_lbl.configure(text=self._tr("waiting_phone"), text_color=MUTED)
                if self.device_disc_btn.winfo_ismapped():
                    self.device_disc_btn.pack_forget()
                if self._tray_icon is not None:
                    try:
                        self._tray_icon.title = "RemoteIt · Running in background"
                    except Exception:
                        pass
                if prev:
                    self._append_log("Phone disconnected")

        self._post_ui(_apply)

    def _refresh_cam_usb_pill(self) -> None:
        if not hasattr(self, "cam_usb_pill"):
            return
        try:
            usb = agent_main.usb_watcher.get_status()
            mh = agent_main.media_hub.get_status()
            parts: list[str] = []
            color = MUTED
            if mh.get("cam_active") or mh.get("mic_active"):
                live = []
                if mh.get("cam_active"):
                    live.append(f"Cam {mh.get('cam_height', 720)}p")
                if mh.get("mic_active"):
                    live.append("Mic 48kHz")
                tr = str(mh.get("transport", "wan")).upper()
                parts.append(f"● LIVE ({tr}): {' + '.join(live)}")
                color = MINT
            elif usb.get("ready"):
                parts.append(f"⚡ USB Ready: {usb.get('device_name', 'Phone')}")
                color = MINT
            elif usb.get("connected"):
                parts.append(f"⚡ USB Plugged: {usb.get('device_name', 'Phone')}")
                color = WARN
            else:
                tr_lang = getattr(self, "_lang", "en") == "tr"
                parts.append("○ USB: Telefon takıldığında algılanır" if tr_lang else "○ USB: Auto-detect ready")
            self.cam_usb_pill.configure(text=" · ".join(parts), text_color=color)
        except Exception:
            pass

    def _open_cam_mic_dialog(self) -> None:
        from media_devices import VB_CABLE_DOWNLOAD_URL, install_unity_capture_driver

        is_tr = getattr(self, "_lang", "en") == "tr"
        dlg = ctk.CTkToplevel(self)
        dlg.title("Kamera, Mikrofon & USB Kurulumu" if is_tr else "Virtual Cam, Mic & USB Setup")
        dlg.geometry("460x470")
        dlg.configure(fg_color=BG)
        dlg.transient(self)
        dlg.grab_set()

        wrap = ctk.CTkFrame(dlg, fg_color="transparent")
        wrap.pack(fill="both", expand=True, padx=18, pady=16)

        mh = agent_main.media_hub.get_status()
        usb = agent_main.usb_watcher.get_status()
        cam_drv = mh.get("cam_drivers") or {}
        cam_ready = bool(cam_drv.get("ready"))
        mic_ready = bool(mh.get("mic_driver_installed"))

        # 1) Virtual Camera Card
        cam_card = ctk.CTkFrame(wrap, fg_color=CARD, corner_radius=12, border_width=1, border_color=BORDER)
        cam_card.pack(fill="x", pady=(0, 10))
        ctk.CTkLabel(
            cam_card,
            text="1. Sanal Webcam (Discord / OBS / Zoom)" if is_tr else "1. Virtual Webcam (Discord / OBS / Zoom)",
            font=ctk.CTkFont(size=12, weight="bold"),
            text_color=TEXT,
            anchor="w",
        ).pack(fill="x", padx=12, pady=(10, 4))
        cam_status_lbl = ctk.CTkLabel(
            cam_card,
            text=(
                f"● Hazır ({', '.join(cam_drv.get('backends', []))})" if is_tr else f"● Ready ({', '.join(cam_drv.get('backends', []))})"
            ) if cam_ready else (
                "○ Sürücü kurulu değil — tek tıkla UnityCapture kurun" if is_tr else "○ Driver not installed — 1-click install UnityCapture"
            ),
            font=ctk.CTkFont(size=11),
            text_color=MINT if cam_ready else WARN,
            anchor="w",
        )
        cam_status_lbl.pack(fill="x", padx=12, pady=(0, 8))

        def _do_install_cam() -> None:
            cam_install_btn.configure(state="disabled", text="Kuruluyor…" if is_tr else "Installing…")

            def _worker() -> None:
                res = install_unity_capture_driver()
                ok = bool(res.get("ok"))
                detail = str(res.get("detail", ""))
                self._append_log(f"Cam driver: {detail}")

                def _done() -> None:
                    try:
                        cam_status_lbl.configure(
                            text=("● " if ok else "○ ") + detail[:64],
                            text_color=MINT if ok else WARN,
                        )
                        cam_install_btn.configure(
                            state="normal",
                            text="Yeniden Kur" if is_tr else "Reinstall Driver",
                        )
                    except Exception:
                        pass
                self._post_ui(_done)

            threading.Thread(target=_worker, daemon=True).start()

        cam_install_btn = ctk.CTkButton(
            cam_card,
            text=("Sanal Kamera Sürücüsünü Kur" if is_tr else "Install Virtual Camera Driver"),
            height=32,
            corner_radius=8,
            fg_color=MINT_BG if not cam_ready else CARD_ALT,
            hover_color=MINT_BORDER if not cam_ready else BORDER,
            border_width=1,
            border_color=MINT_BORDER if not cam_ready else BORDER,
            text_color=MINT if not cam_ready else TEXT,
            font=ctk.CTkFont(size=11, weight="bold"),
            command=_do_install_cam,
        )
        cam_install_btn.pack(fill="x", padx=12, pady=(0, 10))

        # 2) Virtual Microphone Card
        mic_card = ctk.CTkFrame(wrap, fg_color=CARD, corner_radius=12, border_width=1, border_color=BORDER)
        mic_card.pack(fill="x", pady=(0, 10))
        ctk.CTkLabel(
            mic_card,
            text="2. Sanal Mikrofon (48kHz · VB-Cable)" if is_tr else "2. Virtual Microphone (48kHz · VB-Cable)",
            font=ctk.CTkFont(size=12, weight="bold"),
            text_color=TEXT,
            anchor="w",
        ).pack(fill="x", padx=12, pady=(10, 4))
        ctk.CTkLabel(
            mic_card,
            text=(
                f"● Hazır: {mh.get('mic_device', 'CABLE Input')}" if is_tr else f"● Ready: {mh.get('mic_device', 'CABLE Input')}"
            ) if mic_ready else (
                "○ VB-Cable bulunamadı — ücretsiz indirip kurun, Discord'da 'CABLE Output' seçin"
                if is_tr
                else "○ VB-Cable not found — install free VB-Cable, then pick 'CABLE Output' in Discord/OBS"
            ),
            font=ctk.CTkFont(size=11),
            text_color=MINT if mic_ready else WARN,
            anchor="w",
            wraplength=400,
            justify="left",
        ).pack(fill="x", padx=12, pady=(0, 8))
        ctk.CTkButton(
            mic_card,
            text="VB-Cable İndir (Ücretsiz)" if is_tr else "Download VB-Cable (Free)",
            height=32,
            corner_radius=8,
            fg_color=MINT_BG if not mic_ready else CARD_ALT,
            hover_color=MINT_BORDER if not mic_ready else BORDER,
            border_width=1,
            border_color=MINT_BORDER if not mic_ready else BORDER,
            text_color=MINT if not mic_ready else TEXT,
            font=ctk.CTkFont(size=11, weight="bold"),
            command=lambda: webbrowser.open(VB_CABLE_DOWNLOAD_URL),
        ).pack(fill="x", padx=12, pady=(0, 10))

        # 3) USB Auto-Detect Card
        usb_card = ctk.CTkFrame(wrap, fg_color=CARD, corner_radius=12, border_width=1, border_color=BORDER)
        usb_card.pack(fill="x", pady=(0, 10))
        ctk.CTkLabel(
            usb_card,
            text="3. USB Bağlantı (Sıfır Gecikme Full HD)" if is_tr else "3. USB Mode (Zero-Latency Full HD)",
            font=ctk.CTkFont(size=12, weight="bold"),
            text_color=TEXT,
            anchor="w",
        ).pack(fill="x", padx=12, pady=(10, 4))
        usb_url = str(usb.get("usb_url") or "")
        usb_txt = (
            f"⚡ USB Hazır ({usb.get('mode')}) — {usb.get('device_name')}"
            if usb.get("ready")
            else (
                f"⚡ Telefon algılandı ({usb.get('device_name')}) — USB Tethering veya USB Hata Ayıklama açın"
                if usb.get("connected") and is_tr
                else (
                    f"⚡ Phone plugged ({usb.get('device_name')}) — enable USB Tethering or USB Debugging"
                    if usb.get("connected")
                    else (
                        "○ Telefonu USB ile bağlayın (USB Tethering veya Android ADB otomatik algılanır)"
                        if is_tr
                        else "○ Plug phone via USB (USB Tethering or Android ADB auto-detected)"
                    )
                )
            )
        )
        ctk.CTkLabel(
            usb_card,
            text=usb_txt,
            font=ctk.CTkFont(size=11),
            text_color=MINT if usb.get("ready") else (WARN if usb.get("connected") else MUTED),
            anchor="w",
            wraplength=400,
            justify="left",
        ).pack(fill="x", padx=12, pady=(0, 8))
        if usb_url:
            def _copy_usb() -> None:
                self.clipboard_clear()
                self.clipboard_append(usb_url)
                self._append_log("Copied direct USB URL")

            ctk.CTkButton(
                usb_card,
                text="USB Bağlantı Linkini Kopyala" if is_tr else "Copy Direct USB Link",
                height=30,
                corner_radius=8,
                fg_color=MINT_BG,
                hover_color=MINT_BORDER,
                border_width=1,
                border_color=MINT_BORDER,
                text_color=MINT,
                font=ctk.CTkFont(size=11, weight="bold"),
                command=_copy_usb,
            ).pack(fill="x", padx=12, pady=(0, 10))

        ctk.CTkButton(
            wrap,
            text="Kapat" if is_tr else "Close",
            height=34,
            corner_radius=9,
            fg_color=CARD_ALT,
            hover_color=BORDER,
            text_color=TEXT,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=dlg.destroy,
        ).pack(fill="x", pady=(4, 0))

    def _pick_share_file(self) -> None:
        path = filedialog.askopenfilename(title="Share a file with your phone (max 50 MB)")
        if not path:
            return
        try:
            p = Path(path)
            size = p.stat().st_size
            if size > 50 * 1024 * 1024:
                self._append_log("Share failed: file exceeds 50 MB limit")
                return
            meta = agent_main.controller.set_shared_file(p.name, p.read_bytes())
            short = meta["filename"] if len(meta["filename"]) <= 24 else meta["filename"][:21] + "…"
            kb = max(1, round(size / 1024))
            self.share_btn.configure(
                text=f"Sharing: {short} ({kb} KB)",
                fg_color=MINT_BG,
                hover_color=MINT_BORDER,
                border_color=MINT_BORDER,
                text_color=MINT,
            )
            self.share_clear_btn.pack(side="right", padx=(6, 0))
            self._append_log(f"Sharing {meta['filename']} with phone")
        except Exception as exc:
            self._append_log(f"Share failed: {exc}")

    def _clear_share_file(self) -> None:
        agent_main.controller.clear_shared_file()
        self.share_clear_btn.pack_forget()
        self.share_btn.configure(
            text="Share File → Phone",
            fg_color=CARD_ALT,
            hover_color=BORDER,
            border_color=BORDER,
            text_color=TEXT,
        )
        self._append_log("Stopped sharing file")

    def _open_deck_apps_dialog(self) -> None:
        if hasattr(self, "_deck_win") and self._deck_win is not None and self._deck_win.winfo_exists():
            self._deck_win.lift()
            self._deck_win.focus_force()
            return

        win = ctk.CTkToplevel(self)
        win.title("Stream Deck Apps — RemoteIt")
        self.update_idletasks()
        px = self.winfo_rootx() + (self.winfo_width() - 380) // 2
        py = self.winfo_rooty() + (self.winfo_height() - 440) // 2
        win.geometry(f"380x440+{max(40, px)}+{max(40, py)}")
        win.resizable(False, False)
        win.configure(fg_color=BG)
        win.transient(self)
        _apply_windows_dark_titlebar(win)
        _apply_window_icon(win, self._ico)
        self._deck_win = win

        wrap = ctk.CTkFrame(win, fg_color="transparent")
        wrap.pack(fill="both", expand=True, padx=18, pady=16)

        ctk.CTkLabel(
            wrap,
            text="Custom Stream Deck Apps",
            text_color=TEXT,
            font=ctk.CTkFont(size=16, weight="bold"),
        ).pack(anchor="w")
        ctk.CTkLabel(
            wrap,
            text="Daily apps are auto-detected. Add any extra app or game (.exe / .lnk) to show on your phone's Stream Deck.",
            text_color=MUTED,
            font=ctk.CTkFont(size=11),
            wraplength=340,
            justify="left",
        ).pack(anchor="w", pady=(3, 12))

        list_frame = ctk.CTkScrollableFrame(
            wrap,
            fg_color=CARD,
            border_width=1,
            border_color=BORDER,
            corner_radius=12,
        )
        list_frame.pack(fill="both", expand=True, pady=(0, 12))

        def _render_list() -> None:
            for child in list_frame.winfo_children():
                child.destroy()
            items = agent_main.controller.list_custom_apps()
            if not items:
                ctk.CTkLabel(
                    list_frame,
                    text="No custom apps added yet.\nClick + Add App below to pick any .exe or shortcut.",
                    text_color=MUTED,
                    font=ctk.CTkFont(size=12),
                    justify="center",
                ).pack(pady=36)
                return
            for item in items:
                row = ctk.CTkFrame(list_frame, fg_color=TILE, corner_radius=9, border_width=1, border_color=BORDER)
                row.pack(fill="x", padx=4, pady=4)
                ctk.CTkLabel(
                    row,
                    text=item["name"],
                    text_color=TEXT,
                    font=ctk.CTkFont(size=12, weight="bold"),
                    anchor="w",
                ).pack(side="left", padx=10, pady=8, fill="x", expand=True)
                ctk.CTkButton(
                    row,
                    text="×",
                    width=28,
                    height=26,
                    corner_radius=7,
                    fg_color=ERR_BG,
                    hover_color=ERR_BORDER,
                    text_color=ERR,
                    font=ctk.CTkFont(size=13, weight="bold"),
                    command=lambda aid=item["id"], aname=item["name"]: _remove_app(aid, aname),
                ).pack(side="right", padx=6, pady=5)

        def _add_app() -> None:
            filetypes = (
                [("Apps & Shortcuts", "*.exe;*.lnk;*.url;*.bat"), ("All files", "*.*")]
                if platform.system() == "Windows"
                else [("All files", "*.*")]
            )
            path = filedialog.askopenfilename(parent=win, title="Select an app to add to Stream Deck", filetypes=filetypes)
            if not path:
                return
            try:
                added = agent_main.controller.add_custom_app(path)
                self._append_log(f"Added Deck app: {added['name']}")
                _render_list()
            except Exception as exc:
                self._append_log(f"Add Deck app failed: {exc}")

        def _remove_app(app_id: str, name: str) -> None:
            agent_main.controller.remove_custom_app(app_id)
            self._append_log(f"Removed Deck app: {name}")
            _render_list()

        ctk.CTkButton(
            wrap,
            text="+ Add App (.exe / .lnk)",
            height=38,
            corner_radius=10,
            fg_color=MINT,
            hover_color="#90E6C3",
            text_color=PRIMARY_INK,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=_add_app,
        ).pack(fill="x")

        _render_list()

    def _toggle_autostart(self) -> None:
        if not _is_packaged():
            self._autostart_var.set(False)
            self._append_log("Auto-start is available in the standalone RemoteIt.exe")
            return
        want = bool(self._autostart_var.get())
        ok = _set_autostart(want)
        if not ok:
            self._autostart_var.set(not want)
            self._append_log("Could not update Windows startup entry")
        else:
            _save_pref("autostart_v2", True)
            _save_pref("autostart_user_off", not want)
            self._append_log("Auto-start enabled" if want else "Auto-start disabled")

    def _start_update_check(self) -> None:
        self._update_exe_url: str = ""
        self._update_sha_url: str = ""
        self._updating: bool = False
        self._banner_shown: bool = False

        def _local_exe_sha256() -> str:
            if platform.system() != "Windows" or not _is_packaged():
                return ""
            try:
                import hashlib

                p = Path(_packaged_exe_path())
                if not p.is_file():
                    return ""
                h = hashlib.sha256()
                with p.open("rb") as f:
                    for chunk in iter(lambda: f.read(131072), b""):
                        h.update(chunk)
                return h.hexdigest().lower()
            except Exception:
                return ""

        def _check_once(local_sha: str) -> bool:
            req = urllib.request.Request(
                "https://api.github.com/repos/gl1tch011/RemoteIt/releases/latest",
                headers={"User-Agent": f"RemoteIt/{agent_main.APP_VERSION}", "Accept": "application/vnd.github+json"},
            )
            with urllib.request.urlopen(req, timeout=6) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            remote_ver = _parse_version(data.get("name") or data.get("tag_name") or "")
            local_ver = _parse_version(agent_main.APP_VERSION)
            url = str(data.get("html_url") or self._update_url)
            exe_url = ""
            sha_url = ""
            for asset in data.get("assets") or []:
                aname = str(asset.get("name") or "")
                dl = str(asset.get("browser_download_url") or "")
                if aname.lower() == "remoteit.exe":
                    exe_url = dl
                elif aname.lower() == "remoteit.exe.sha256":
                    sha_url = dl

            has_newer_build = remote_ver > local_ver
            if not has_newer_build and local_sha and sha_url:
                try:
                    req_sha = urllib.request.Request(
                        sha_url,
                        headers={"User-Agent": f"RemoteIt/{agent_main.APP_VERSION}"},
                    )
                    with urllib.request.urlopen(req_sha, timeout=6) as r:
                        remote_sha = r.read().decode("utf-8", errors="ignore").strip().split()[0].lower()
                    if len(remote_sha) == 64 and remote_sha != local_sha:
                        has_newer_build = True
                except Exception:
                    pass

            if not has_newer_build:
                return False

            ver_str = ".".join(str(x) for x in remote_ver) if any(remote_ver) else agent_main.APP_VERSION

            def _show() -> None:
                self._update_url = url
                self._update_exe_url = exe_url
                self._update_sha_url = sha_url
                if not getattr(self, "_updating", False):
                    action_lbl = "Update Now" if (platform.system() == "Windows" and _is_packaged() and exe_url) else "Download"
                    self.update_banner.configure(text=f"Auto Update Available (v{ver_str}) → {action_lbl}")
                    if not self._banner_shown:
                        self._banner_shown = True
                        self.update_banner.pack(fill="x", pady=(0, 10), before=self._header)

            self._post_ui(_show)
            return True

        def _worker() -> None:
            time.sleep(3)
            local_sha = _local_exe_sha256()
            while True:
                try:
                    _check_once(local_sha)
                except Exception:
                    pass
                time.sleep(600)

        threading.Thread(target=_worker, name="remoteit-updater", daemon=True).start()

    def _trigger_update(self) -> None:
        if platform.system() != "Windows" or not _is_packaged() or not getattr(self, "_update_exe_url", ""):
            webbrowser.open(self._update_url)
            return
        if getattr(self, "_updating", False):
            return
        self._updating = True
        self.update_banner.configure(text="Downloading verified update…", state="disabled")

        def _download_and_swap() -> None:
            import hashlib
            import subprocess
            import tempfile

            tmp_dir = Path(tempfile.gettempdir())
            tmp_exe = tmp_dir / "RemoteIt_update.exe"
            try:
                expected_sha = ""
                if self._update_sha_url:
                    req_sha = urllib.request.Request(
                        self._update_sha_url,
                        headers={"User-Agent": f"RemoteIt/{agent_main.APP_VERSION}"},
                    )
                    with urllib.request.urlopen(req_sha, timeout=10) as r:
                        expected_sha = r.read().decode("utf-8", errors="ignore").strip().split()[0].lower()

                req_exe = urllib.request.Request(
                    self._update_exe_url,
                    headers={"User-Agent": f"RemoteIt/{agent_main.APP_VERSION}"},
                )
                h = hashlib.sha256()
                with urllib.request.urlopen(req_exe, timeout=60) as r, tmp_exe.open("wb") as out:
                    while True:
                        chunk = r.read(65536)
                        if not chunk:
                            break
                        out.write(chunk)
                        h.update(chunk)

                if expected_sha and h.hexdigest().lower() != expected_sha:
                    raise RuntimeError("SHA-256 verification failed")

                cur_exe = _packaged_exe_path()
                bat = tmp_dir / "remoteit_swap.cmd"
                bat.write_text(
                    "@echo off\r\n"
                    "set _MEIPASS2=\r\n"
                    "set _PYI_APPLICATION_HOME_DIR=\r\n"
                    "set _PYI_PARENT_PROCESS_LEVEL=\r\n"
                    "set _PYI_ARCHIVE_FILE=\r\n"
                    "set PYINSTALLER_RESET_ENVIRONMENT=1\r\n"
                    "set /a tries=0\r\n"
                    ":waitloop\r\n"
                    "timeout /t 1 /nobreak >nul\r\n"
                    f'move /y "{tmp_exe}" "{cur_exe}" >nul 2>&1\r\n'
                    "if errorlevel 1 (\r\n"
                    "  set /a tries+=1\r\n"
                    "  if %tries% lss 15 goto waitloop\r\n"
                    ")\r\n"
                    f'start "" "{cur_exe}"\r\n'
                    'del "%~f0"\r\n',
                    encoding="utf-8",
                )
                clean_env = {
                    k: v
                    for k, v in os.environ.items()
                    if not k.startswith("_MEI")
                    and not k.startswith("_PYI_")
                    and k not in {"TCL_LIBRARY", "TK_LIBRARY"}
                }
                clean_env["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
                if "PATH" in clean_env:
                    clean_env["PATH"] = os.pathsep.join(
                        p for p in clean_env["PATH"].split(os.pathsep) if "_MEI" not in p
                    )
                flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
                subprocess.Popen(["cmd", "/c", str(bat)], creationflags=flags, env=clean_env)
                self._post_ui(self._quit_app)
            except Exception as exc:
                try:
                    tmp_exe.unlink(missing_ok=True)
                except Exception:
                    pass

                def _fail() -> None:
                    self._updating = False
                    self.update_banner.configure(text="Update failed — Click to download manually", state="normal")
                    self._append_log(f"Auto-update failed ({exc}); opening Releases page")
                    webbrowser.open(self._update_url)

                self._post_ui(_fail)

        threading.Thread(target=_download_and_swap, name="remoteit-selfupdate", daemon=True).start()

    def _start_tray(self) -> bool:
        if self._tray_started:
            return True
        try:
            import pystray  # type: ignore
            from PIL import Image

            png = _asset_path("remoteit.png")
            img = Image.open(png) if png.exists() else Image.new("RGB", (64, 64), (118, 220, 180))
            menu = pystray.Menu(
                pystray.MenuItem("Show RemoteIt", lambda: self._post_ui(self._show_from_tray), default=True),
                pystray.MenuItem("Copy Code", lambda: self._post_ui(self._copy_code)),
                pystray.MenuItem("Quit", lambda: self._post_ui(self._quit_app)),
            )
            icon = pystray.Icon("RemoteIt", img, "RemoteIt · Running in background", menu)
            self._tray_icon = icon
            self._tray_started = True
            threading.Thread(target=icon.run, name="remoteit-tray", daemon=True).start()
            return True
        except Exception:
            return False

    def _show_from_tray(self) -> None:
        try:
            self.deiconify()
            self.state("normal")
            self.lift()
            self.focus_force()
            _apply_windows_dark_titlebar(self)
            if self._ico.exists():
                _apply_window_icon(self, self._ico)
        except Exception:
            pass

    def _hide_to_tray(self) -> None:
        if self._start_tray():
            self.withdraw()
            self._append_log("Running in system tray")
        else:
            self.iconify()
            self._append_log("Minimized to taskbar (use Quit button to exit)")

    def _on_close(self) -> None:
        if hasattr(self, "_close_dlg") and self._close_dlg is not None and self._close_dlg.winfo_exists():
            self._close_dlg.lift()
            self._close_dlg.focus_force()
            return

        dlg = ctk.CTkToplevel(self)
        dlg.title(self._tr("close_title"))
        self.update_idletasks()
        w, h = 348, 204
        px = self.winfo_rootx() + (self.winfo_width() - w) // 2
        py = self.winfo_rooty() + (self.winfo_height() - h) // 2
        dlg.geometry(f"{w}x{h}+{max(40, px)}+{max(40, py)}")
        dlg.resizable(False, False)
        dlg.configure(fg_color=BG)
        dlg.transient(self)
        dlg.grab_set()
        _apply_windows_dark_titlebar(dlg)
        _apply_window_icon(dlg, self._ico)
        self._close_dlg = dlg

        wrap = ctk.CTkFrame(dlg, fg_color="transparent")
        wrap.pack(fill="both", expand=True, padx=20, pady=18)

        ctk.CTkLabel(
            wrap,
            text=self._tr("close_title"),
            text_color=TEXT,
            font=ctk.CTkFont(size=16, weight="bold"),
        ).pack(anchor="w")
        ctk.CTkLabel(
            wrap,
            text=self._tr("close_body"),
            text_color=MUTED,
            font=ctk.CTkFont(size=12),
            wraplength=308,
            justify="left",
        ).pack(anchor="w", pady=(6, 18))

        def _do_tray() -> None:
            try:
                dlg.destroy()
            except Exception:
                pass
            self._close_dlg = None
            self._hide_to_tray()

        def _do_quit() -> None:
            try:
                dlg.destroy()
            except Exception:
                pass
            self._close_dlg = None
            self._quit_app()

        def _do_cancel(_ev: object = None) -> None:
            try:
                dlg.destroy()
            except Exception:
                pass
            self._close_dlg = None

        row = ctk.CTkFrame(wrap, fg_color="transparent")
        row.pack(fill="x", pady=(0, 8))
        row.grid_columnconfigure((0, 1), weight=1)

        ctk.CTkButton(
            row,
            text=self._tr("min_tray"),
            height=38,
            corner_radius=10,
            fg_color=MINT,
            hover_color="#90E6C3",
            text_color=PRIMARY_INK,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=_do_tray,
        ).grid(row=0, column=0, sticky="ew", padx=(0, 6))

        ctk.CTkButton(
            row,
            text=self._tr("quit_all"),
            height=38,
            corner_radius=10,
            fg_color=ERR_BG,
            hover_color=ERR_BORDER,
            border_width=1,
            border_color=ERR_BORDER,
            text_color=ERR,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=_do_quit,
        ).grid(row=0, column=1, sticky="ew", padx=(6, 0))

        ctk.CTkButton(
            wrap,
            text=self._tr("cancel"),
            height=30,
            corner_radius=9,
            fg_color=CARD_ALT,
            hover_color=BORDER,
            border_width=1,
            border_color=BORDER,
            text_color=MUTED,
            font=ctk.CTkFont(size=11, weight="bold"),
            command=_do_cancel,
        ).pack(fill="x")

        dlg.bind("<Escape>", _do_cancel)
        dlg.protocol("WM_DELETE_WINDOW", _do_cancel)

    def _quit_app(self) -> None:
        self._shutting_down = True
        try:
            if self._tray_icon is not None:
                self._tray_icon.stop()  # type: ignore[attr-defined]
        except Exception:
            pass
        try:
            self.destroy()
        except Exception:
            pass
        os._exit(0)


_SINGLE_INSTANCE_HANDLE: int | None = None


def _ensure_single_instance() -> bool:
    """Ensure only one RemoteIt desktop instance runs on Windows; focus existing window if already open."""
    global _SINGLE_INSTANCE_HANDLE
    if platform.system() != "Windows":
        return True
    try:
        kernel32 = ctypes.windll.kernel32
        user32 = ctypes.windll.user32
        handle = kernel32.CreateMutexW(None, False, "Local\\RemoteItDesktopAgentMutex")
        if not handle:
            return True
        if kernel32.GetLastError() == 183:  # ERROR_ALREADY_EXISTS
            kernel32.CloseHandle(handle)
            hwnd = user32.FindWindowW(None, "RemoteIt")
            if hwnd:
                user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                user32.SetForegroundWindow(hwnd)
            return False
        _SINGLE_INSTANCE_HANDLE = int(handle)
    except Exception:
        pass
    return True


if __name__ == "__main__":
    if not _ensure_single_instance():
        sys.exit(0)
    app = RemoteItApp()
    app.mainloop()
