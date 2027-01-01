# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
"""Cross-platform OS control helpers for RemoteIt (Windows, macOS, Linux)."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import mimetypes
import os
import platform
import re
import shutil
import socket
import subprocess
import threading
import time
import urllib.parse
import webbrowser
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

SYSTEM = platform.system()  # "Windows", "Darwin", "Linux"


@dataclass(frozen=True)
class AppEntry:
    id: str
    name: str
    category: str
    icon: str
    commands: dict[str, list[str]]
    url: str | None = None


DEFAULT_APPS: list[AppEntry] = [
    AppEntry(
        id="google",
        name="Google",
        category="Web",
        icon="globe",
        commands={},
        url="https://www.google.com",
    ),
    AppEntry(
        id="youtube",
        name="YouTube",
        category="Media",
        icon="play-circle",
        commands={},
        url="https://www.youtube.com",
    ),
    AppEntry(
        id="chrome",
        name="Chrome",
        category="Web",
        icon="compass",
        commands={
            "Windows": ["cmd", "/c", "start", "", "chrome"],
            "Darwin": ["open", "-a", "Google Chrome"],
            "Linux": ["google-chrome"],
        },
    ),
    AppEntry(
        id="vscode",
        name="VS Code",
        category="Dev",
        icon="code",
        commands={
            "Windows": ["cmd", "/c", "start", "", "code"],
            "Darwin": ["open", "-a", "Visual Studio Code"],
            "Linux": ["code"],
        },
    ),
    AppEntry(
        id="terminal",
        name="Terminal",
        category="Dev",
        icon="terminal",
        commands={
            "Windows": ["cmd", "/c", "start", "", "wt"],
            "Darwin": ["open", "-a", "Terminal"],
            "Linux": ["x-terminal-emulator"],
        },
    ),
    AppEntry(
        id="spotify",
        name="Spotify",
        category="Media",
        icon="music",
        commands={
            "Windows": ["cmd", "/c", "start", "", "spotify"],
            "Darwin": ["open", "-a", "Spotify"],
            "Linux": ["spotify"],
        },
    ),
    AppEntry(
        id="discord",
        name="Discord",
        category="Social",
        icon="message-square",
        commands={
            "Windows": ["cmd", "/c", "start", "", "discord"],
            "Darwin": ["open", "-a", "Discord"],
            "Linux": ["discord"],
        },
    ),
    AppEntry(
        id="calculator",
        name="Calculator",
        category="Tools",
        icon="hash",
        commands={
            "Windows": ["calc"],
            "Darwin": ["open", "-a", "Calculator"],
            "Linux": ["gnome-calculator"],
        },
    ),
    AppEntry(
        id="notes",
        name="Notepad / Notes",
        category="Tools",
        icon="file-text",
        commands={
            "Windows": ["notepad"],
            "Darwin": ["open", "-a", "Notes"],
            "Linux": ["gedit"],
        },
    ),
    AppEntry(
        id="files",
        name="Files",
        category="Tools",
        icon="folder",
        commands={
            "Windows": ["explorer"],
            "Darwin": ["open", "."],
            "Linux": ["xdg-open", "."],
        },
    ),
]


_VIRTUAL_IFACE_RE = re.compile(
    r"(vethernet|wsl|hyper-v|virtualbox|vbox|vmware|vmnet|docker|^br-|^veth|"
    r"tailscale|zerotier|hamachi|wireguard|^wg\d|nordlynx|^tun\d|^tap\d|^utun|"
    r"loopback|bluetooth|npcap|radmin|virtual)",
    re.IGNORECASE,
)
_PHYSICAL_IFACE_RE = re.compile(
    r"(wi-?fi|wlan|wireless|ethernet|^eth\d|^en\d|^wlp|^enp|local area connection)",
    re.IGNORECASE,
)


def _is_usable_lan_ip(ip: str) -> bool:
    """Return True if ip is a routable non-loopback, non-link-local IPv4 address."""
    try:
        import ipaddress

        addr = ipaddress.IPv4Address(str(ip).strip())
        return not (addr.is_loopback or addr.is_link_local or addr.is_unspecified or addr.is_multicast)
    except Exception:
        return False


def _probe_route_ips() -> list[str]:
    """Query OS routing table via non-sending UDP connect across public and common LAN gateways."""
    found: list[str] = []
    for target in ("8.8.8.8", "1.1.1.1", "192.168.1.1", "192.168.43.1", "172.20.10.1", "10.0.0.1"):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
                sock.connect((target, 80))
                ip = sock.getsockname()[0]
                if _is_usable_lan_ip(ip) and ip not in found:
                    found.append(ip)
        except OSError:
            continue
    return found


def get_lan_ip() -> str:
    """Best-effort detection of the machine's primary LAN IPv4 address (works even without internet)."""
    route_ips = _probe_route_ips()

    # Prefer inspecting active UP interfaces via psutil so offline hotspots / local routers work
    # reliably and virtual adapters (WSL, Hyper-V, VPNs, Docker) don't shadow Wi-Fi/Ethernet.
    try:
        import ipaddress
        import psutil  # type: ignore

        addrs = psutil.net_if_addrs()
        stats = psutil.net_if_stats()
        candidates: list[tuple[int, str]] = []
        for iface, addr_list in addrs.items():
            st = stats.get(iface)
            if st is not None and not st.isup:
                continue
            for item in addr_list:
                if item.family != socket.AF_INET:
                    continue
                ip = str(item.address or "").strip()
                if not _is_usable_lan_ip(ip):
                    continue
                addr = ipaddress.IPv4Address(ip)
                score = 0
                if addr.is_private:
                    score += 30
                if ip.startswith(("192.168.", "172.20.10.")):
                    score += 10
                if _PHYSICAL_IFACE_RE.search(iface):
                    score += 25
                if _VIRTUAL_IFACE_RE.search(iface):
                    score -= 60
                if ip in route_ips:
                    score += 20
                    if route_ips and ip == route_ips[0]:
                        score += 10
                candidates.append((score, ip))
        if candidates:
            candidates.sort(key=lambda pair: pair[0], reverse=True)
            return candidates[0][1]
    except Exception:
        pass

    if route_ips:
        return route_ips[0]

    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = str(info[4][0])
            if _is_usable_lan_ip(ip):
                return ip
    except OSError:
        pass

    return "127.0.0.1"


def has_lan_network(ip: str | None = None) -> bool:
    """Return True if the machine currently has a usable local network (Wi-Fi/Hotspot/Ethernet) IPv4."""
    target = ip if ip is not None else get_lan_ip()
    return _is_usable_lan_ip(target)


def check_internet(timeout: float = 2.0) -> bool:
    """Fast TCP connectivity check to public endpoints without DNS stall on offline hotspots."""
    for host, port in (("1.1.1.1", 443), ("8.8.8.8", 443)):
        try:
            with socket.create_connection((host, port), timeout=timeout):
                return True
        except OSError:
            continue
    return False


def resolve_connection_mode(
    has_lan: bool,
    has_internet: bool,
    relay_enabled: bool,
    relay_state: str,
) -> str:
    """Decide PC app connection mode:
    - Both network & internet (relay online) -> 'wan'
    - Network present, no internet (or relay offline/disabled) -> 'lan'
    - Internet present while relay handshake in flight -> 'connecting'
    - Neither network nor internet -> 'offline'
    """
    if relay_enabled and relay_state == "online":
        return "wan"
    if relay_enabled and has_internet and relay_state == "connecting":
        return "connecting"
    if has_lan:
        return "lan"
    if relay_enabled and has_internet:
        return "connecting"
    return "offline"


def build_qr_target(
    mode: str,
    public_site_url: str,
    lan_url: str,
    pin: str,
    has_lan: bool,
    has_internet: bool = False,
) -> tuple[str, str, str] | None:
    """Return (qr_url, mode_tag, display_host) for the QR code, or None when offline with no network."""
    pub = public_site_url.strip().rstrip("/")
    lan = lan_url.strip().rstrip("/")
    if mode == "wan" or (mode == "connecting" and has_internet):
        host = pub.replace("https://", "").replace("http://", "")
        return f"{pub}/?code={pin}", "WAN", host
    if mode == "lan" or has_lan:
        host = lan.replace("http://", "").replace("https://", "")
        return f"{lan}/?code={pin}", "LAN", host
    return None



@dataclass
class PowerTimerState:
    action: str | None = None
    total_seconds: int = 0
    ends_at: float | None = None
    _timer: threading.Timer | None = field(default=None, repr=False)

    def remaining_seconds(self) -> int:
        if self.ends_at is None:
            return 0
        return max(0, int(round(self.ends_at - time.time())))

    def to_dict(self) -> dict[str, Any]:
        rem = self.remaining_seconds()
        active = self.action is not None and rem > 0
        return {
            "active": active,
            "action": self.action if active else None,
            "total_seconds": self.total_seconds if active else 0,
            "remaining_seconds": rem if active else 0,
            "ends_at": self.ends_at if active else None,
        }


@dataclass(frozen=True)
class InstalledApp:
    id: str
    name: str
    category: str
    target: str
    kind: str  # "win_startfile" | "mac_app" | "linux_desktop" | "dry_run" | "custom"


_APP_NOISE_RE = re.compile(
    r"\b(uninstall|uninst|readme|release notes|license|licence|manual|manuals|"
    r"module docs|documentation|on the web|website|visit |help|faq|changelog|"
    r"updater|update check|repair|modify setup|safe mode|redistributable|"
    r"eula|diagnostics|crash reporter|report a bug|installer|setup|server|daemon|"
    r"service|helper|telemetry|benchmark|config|configuration|command prompt|"
    r"developer|native tools|x64|x86|odbc|event viewer|registry|powershell ise|"
    r"component services|performance monitor|resource monitor|disk cleanup)\b",
    re.IGNORECASE,
)

# Curated daily apps allowlist so Stream Deck only shows real everyday apps (not OS/Start Menu clutter)
_DAILY_APP_RULES: list[tuple[re.Pattern[str], str, str]] = [
    (re.compile(r"^google chrome$|^chrome$", re.I), "Google Chrome", "Web"),
    (re.compile(r"^microsoft edge$|^edge$", re.I), "Microsoft Edge", "Web"),
    (re.compile(r"^firefox$|^mozilla firefox$", re.I), "Firefox", "Web"),
    (re.compile(r"^brave$|^brave browser$", re.I), "Brave", "Web"),
    (re.compile(r"^opera gx", re.I), "Opera GX", "Web"),
    (re.compile(r"^opera$", re.I), "Opera", "Web"),
    (re.compile(r"^arc$", re.I), "Arc", "Web"),
    (re.compile(r"^spotify$", re.I), "Spotify", "Media"),
    (re.compile(r"^vlc", re.I), "VLC", "Media"),
    (re.compile(r"^apple music$", re.I), "Apple Music", "Media"),
    (re.compile(r"^audacity$", re.I), "Audacity", "Media"),
    (re.compile(r"^obs studio$|^obs$", re.I), "OBS Studio", "Media"),
    (re.compile(r"^discord$", re.I), "Discord", "Social"),
    (re.compile(r"^telegram", re.I), "Telegram", "Social"),
    (re.compile(r"^whatsapp", re.I), "WhatsApp", "Social"),
    (re.compile(r"^slack$", re.I), "Slack", "Social"),
    (re.compile(r"^zoom", re.I), "Zoom", "Social"),
    (re.compile(r"^microsoft teams$|^teams$", re.I), "Teams", "Social"),
    (re.compile(r"^visual studio code$|^vs ?code$", re.I), "VS Code", "Dev"),
    (re.compile(r"^cursor$", re.I), "Cursor", "Dev"),
    (re.compile(r"^windows terminal$|^terminal$", re.I), "Terminal", "Dev"),
    (re.compile(r"^pycharm", re.I), "PyCharm", "Dev"),
    (re.compile(r"^intellij", re.I), "IntelliJ IDEA", "Dev"),
    (re.compile(r"^webstorm", re.I), "WebStorm", "Dev"),
    (re.compile(r"^android studio", re.I), "Android Studio", "Dev"),
    (re.compile(r"^github desktop$", re.I), "GitHub Desktop", "Dev"),
    (re.compile(r"^postman$", re.I), "Postman", "Dev"),
    (re.compile(r"^docker desktop$", re.I), "Docker Desktop", "Dev"),
    (re.compile(r"^notion$", re.I), "Notion", "Tools"),
    (re.compile(r"^obsidian$", re.I), "Obsidian", "Tools"),
    (re.compile(r"^figma$", re.I), "Figma", "Design"),
    (re.compile(r"^adobe photoshop|^photoshop$", re.I), "Photoshop", "Design"),
    (re.compile(r"^adobe premiere|^premiere pro$", re.I), "Premiere Pro", "Media"),
    (re.compile(r"^adobe after effects|^after effects$", re.I), "After Effects", "Media"),
    (re.compile(r"^adobe illustrator|^illustrator$", re.I), "Illustrator", "Design"),
    (re.compile(r"^blender$", re.I), "Blender", "Design"),
    (re.compile(r"^capcut$", re.I), "CapCut", "Media"),
    (re.compile(r"^davinci resolve$", re.I), "DaVinci Resolve", "Media"),
    (re.compile(r"^steam$", re.I), "Steam", "Games"),
    (re.compile(r"^epic games launcher$|^epic games$", re.I), "Epic Games", "Games"),
    (re.compile(r"^valorant$", re.I), "VALORANT", "Games"),
    (re.compile(r"^riot client$", re.I), "Riot Client", "Games"),
    (re.compile(r"^league of legends$", re.I), "League of Legends", "Games"),
    (re.compile(r"^minecraft", re.I), "Minecraft", "Games"),
    (re.compile(r"^roblox", re.I), "Roblox", "Games"),
    (re.compile(r"^battle\.net$", re.I), "Battle.net", "Games"),
    (re.compile(r"^ea$|^ea app$", re.I), "EA App", "Games"),
    (re.compile(r"^xbox$", re.I), "Xbox", "Games"),
    (re.compile(r"^word$|^microsoft word$", re.I), "Word", "Office"),
    (re.compile(r"^excel$|^microsoft excel$", re.I), "Excel", "Office"),
    (re.compile(r"^powerpoint$|^microsoft powerpoint$", re.I), "PowerPoint", "Office"),
    (re.compile(r"^outlook$|^microsoft outlook$", re.I), "Outlook", "Office"),
    (re.compile(r"^onenote$|^microsoft onenote$", re.I), "OneNote", "Office"),
    (re.compile(r"^notepad\+\+$", re.I), "Notepad++", "Tools"),
    (re.compile(r"^calculator$", re.I), "Calculator", "Tools"),
    (re.compile(r"^notepad$", re.I), "Notepad", "Tools"),
    (re.compile(r"^file explorer$", re.I), "Files", "Tools"),
]


def _match_daily_app(raw_name: str) -> tuple[str, str] | None:
    clean = re.sub(r"\s+", " ", raw_name).strip()
    if not clean or _APP_NOISE_RE.search(clean):
        return None
    for pat, label, cat in _DAILY_APP_RULES:
        if pat.search(clean):
            return label, cat
    return None


def _extract_win_icon_b64(target_path: str) -> str | None:
    """Extract a 48x48 PNG data-URI icon from a Windows .exe or .lnk file using Win32 APIs + Pillow."""
    if SYSTEM != "Windows" or not target_path or not os.path.exists(target_path):
        return None
    try:
        import ctypes
        from ctypes import wintypes
        from PIL import Image  # type: ignore

        class SHFILEINFOW(ctypes.Structure):
            _fields_ = [
                ("hIcon", wintypes.HICON),
                ("iIcon", ctypes.c_int),
                ("dwAttributes", wintypes.DWORD),
                ("szDisplayName", wintypes.WCHAR * 260),
                ("szTypeName", wintypes.WCHAR * 80),
            ]

        class ICONINFO(ctypes.Structure):
            _fields_ = [
                ("fIcon", wintypes.BOOL),
                ("xHotspot", wintypes.DWORD),
                ("yHotspot", wintypes.DWORD),
                ("hbmMask", wintypes.HBITMAP),
                ("hbmColor", wintypes.HBITMAP),
            ]

        class BITMAP(ctypes.Structure):
            _fields_ = [
                ("bmType", ctypes.c_long),
                ("bmWidth", ctypes.c_long),
                ("bmHeight", ctypes.c_long),
                ("bmWidthBytes", ctypes.c_long),
                ("bmPlanes", ctypes.c_ushort),
                ("bmBitsPixel", ctypes.c_ushort),
                ("bmBits", ctypes.c_void_p),
            ]

        class BITMAPINFOHEADER(ctypes.Structure):
            _fields_ = [
                ("biSize", wintypes.DWORD),
                ("biWidth", ctypes.c_long),
                ("biHeight", ctypes.c_long),
                ("biPlanes", ctypes.c_ushort),
                ("biBitCount", ctypes.c_ushort),
                ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD),
                ("biXPelsPerMeter", ctypes.c_long),
                ("biYPelsPerMeter", ctypes.c_long),
                ("biClrUsed", wintypes.DWORD),
                ("biClrImportant", wintypes.DWORD),
            ]

        shell32 = ctypes.windll.shell32
        user32 = ctypes.windll.user32
        gdi32 = ctypes.windll.gdi32

        shfi = SHFILEINFOW()
        # SHGFI_ICON (0x100) | SHGFI_LARGEICON (0x0)
        res = shell32.SHGetFileInfoW(target_path, 0, ctypes.byref(shfi), ctypes.sizeof(shfi), 0x000000100)
        if not res or not shfi.hIcon:
            return None

        hicon = shfi.hIcon
        info = ICONINFO()
        try:
            if not user32.GetIconInfo(hicon, ctypes.byref(info)):
                return None
            hbm = info.hbmColor or info.hbmMask
            if not hbm:
                return None
            bm = BITMAP()
            if not gdi32.GetObjectW(hbm, ctypes.sizeof(bm), ctypes.byref(bm)):
                return None
            w = max(1, int(bm.bmWidth))
            h = max(1, int(bm.bmHeight))
            if not info.hbmColor:
                h = max(1, h // 2)

            bmi = BITMAPINFOHEADER()
            bmi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
            bmi.biWidth = w
            bmi.biHeight = -h  # top-down DIB
            bmi.biPlanes = 1
            bmi.biBitCount = 32
            bmi.biCompression = 0  # BI_RGB

            buf = ctypes.create_string_buffer(w * h * 4)
            hdc = user32.GetDC(0)
            try:
                lines = gdi32.GetDIBits(hdc, hbm, 0, h, buf, ctypes.byref(bmi), 0)
            finally:
                user32.ReleaseDC(0, hdc)
            if not lines:
                return None

            img = Image.frombuffer("RGBA", (w, h), buf.raw, "raw", "BGRA", 0, 1).copy()
            # If alpha channel is completely zero (legacy 24-bit icon), make opaque
            if img.getchannel("A").getbbox() is None:
                img.putalpha(255)
            if img.size != (48, 48):
                img = img.resize((48, 48), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            img.save(out, format="PNG", optimize=True)
            return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode("ascii")
        finally:
            if info.hbmColor:
                gdi32.DeleteObject(info.hbmColor)
            if info.hbmMask:
                gdi32.DeleteObject(info.hbmMask)
            user32.DestroyIcon(hicon)
    except Exception:
        return None


def _custom_apps_path() -> Path:
    return Path.home() / ".remoteit" / "deck_apps.json"


def _norm_app_key(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", name.lower())


def _installed_id(target: str) -> str:
    digest = hashlib.sha256(target.encode("utf-8", errors="ignore")).hexdigest()[:12]
    return f"inst:{digest}"


def _custom_id(target: str) -> str:
    digest = hashlib.sha256(target.encode("utf-8", errors="ignore")).hexdigest()[:12]
    return f"custom:{digest}"


def _running_process_keys() -> set[str]:
    keys: set[str] = set()
    try:
        import psutil

        for proc in psutil.process_iter(attrs=["name"]):
            pname = (proc.info.get("name") or "").strip()
            if not pname:
                continue
            stem = pname[:-4] if pname.lower().endswith(".exe") else pname
            norm = _norm_app_key(stem)
            if len(norm) >= 3:
                keys.add(norm)
    except Exception:
        pass
    return keys


class SystemController:
    """Executes OS-level actions; supports dry_run mode for tests."""

    def __init__(self, dry_run: bool | None = None) -> None:
        if dry_run is None:
            dry_run = os.getenv("REMOTEIT_DRY_RUN", "0") == "1"
        self.dry_run = dry_run
        self._lock = threading.Lock()
        self._volume = 60
        self._muted = False
        self._timer_state = PowerTimerState()
        self._started_at = time.time()
        self._monitor_index = 1
        self._shared_file: dict[str, Any] | None = None
        self._pomodoro: dict[str, Any] | None = None
        self.apps = {app.id: app for app in DEFAULT_APPS}
        self._installed_apps: dict[str, InstalledApp] = {}
        self._installed_cache_ts: float = 0.0
        self._custom_apps: dict[str, InstalledApp] = {}
        self._icon_cache: dict[str, str | None] = {}
        self._load_custom_apps()

    def _load_custom_apps(self) -> None:
        p = _custom_apps_path()
        if not p.is_file():
            return
        try:
            import json

            raw = json.loads(p.read_text(encoding="utf-8"))
            if not isinstance(raw, list):
                return
            loaded: dict[str, InstalledApp] = {}
            for item in raw[:60]:
                if not isinstance(item, dict):
                    continue
                target = str(item.get("target") or "").strip()
                name = str(item.get("name") or "").strip()[:48]
                if not target or not name:
                    continue
                cid = str(item.get("id") or _custom_id(target))
                loaded[cid] = InstalledApp(cid, name, str(item.get("category") or "Custom")[:24], target, "custom")
            self._custom_apps = loaded
        except Exception:
            pass

    def _save_custom_apps(self) -> None:
        p = _custom_apps_path()
        try:
            import json

            p.parent.mkdir(parents=True, exist_ok=True)
            data = [
                {"id": a.id, "name": a.name, "category": a.category, "target": a.target}
                for a in self._custom_apps.values()
            ]
            p.write_text(json.dumps(data, indent=2), encoding="utf-8")
        except Exception:
            pass

    def list_custom_apps(self) -> list[dict[str, Any]]:
        with self._lock:
            return [
                {"id": a.id, "name": a.name, "category": a.category, "target": a.target}
                for a in self._custom_apps.values()
            ]

    def add_custom_app(self, target_path: str, name: str | None = None) -> dict[str, Any]:
        target = str(target_path or "").strip()
        if not target:
            raise ValueError("App path is required")
        clean_name = re.sub(r"\s+", " ", (name or Path(target).stem)).strip()[:48] or "App"
        cid = _custom_id(target)
        entry = InstalledApp(cid, clean_name, "Custom", target, "custom")
        with self._lock:
            self._custom_apps[cid] = entry
            self._icon_cache.pop(target, None)
            self._installed_cache_ts = 0.0
            self._save_custom_apps()
        return {"id": entry.id, "name": entry.name, "category": entry.category, "target": entry.target}

    def remove_custom_app(self, app_id: str) -> dict[str, Any]:
        with self._lock:
            removed = self._custom_apps.pop(str(app_id), None)
            self._installed_cache_ts = 0.0
            self._save_custom_apps()
        return {"removed": removed is not None, "id": app_id}

    def _get_icon(self, target: str) -> str | None:
        if self.dry_run or not target:
            return None
        if target in self._icon_cache:
            return self._icon_cache[target]
        ico = _extract_win_icon_b64(target)
        self._icon_cache[target] = ico
        return ico

    def list_apps(self) -> list[dict[str, Any]]:
        return [
            {
                "id": app.id,
                "name": app.name,
                "category": app.category,
                "icon": app.icon,
                "url": app.url,
            }
            for app in DEFAULT_APPS
        ]

    def _scan_installed_apps(self) -> list[InstalledApp]:
        if self.dry_run:
            return [
                InstalledApp(_installed_id("dry:steam"), "Steam", "Games", "dry:steam", "dry_run"),
                InstalledApp(_installed_id("dry:obs"), "OBS Studio", "Media", "dry:obs", "dry_run"),
                InstalledApp(_installed_id("dry:telegram"), "Telegram", "Social", "dry:telegram", "dry_run"),
                InstalledApp(_installed_id("dry:figma"), "Figma", "Design", "dry:figma", "dry_run"),
            ]

        found: dict[str, InstalledApp] = {}
        max_apps = 80

        def _add(name: str, target: str, kind: str, category: str = "Installed") -> None:
            if len(found) >= max_apps:
                return
            matched = _match_daily_app(name)
            if not matched:
                return
            clean, cat = matched
            key = _norm_app_key(clean)
            if not key or key in found:
                return
            found[key] = InstalledApp(
                id=_installed_id(target),
                name=clean,
                category=cat or category,
                target=target,
                kind=kind,
            )

        if SYSTEM == "Windows":
            roots: list[Path] = []
            appdata = os.environ.get("APPDATA", "").strip()
            progdata = os.environ.get("PROGRAMDATA", "").strip() or r"C:\ProgramData"
            userprof = os.environ.get("USERPROFILE", "").strip()
            if appdata:
                roots.append(Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs")
            if progdata:
                roots.append(Path(progdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs")
            if userprof:
                roots.append(Path(userprof) / "Desktop")
            for root in roots:
                if not root.is_dir():
                    continue
                is_desktop = root.name.lower() == "desktop"
                try:
                    entries = (
                        [(str(root), [], [p.name for p in root.iterdir() if p.is_file()])]
                        if is_desktop
                        else list(os.walk(root))
                    )
                except OSError:
                    continue
                for dirpath, _dirnames, filenames in entries:
                    rel_parts = Path(dirpath).relative_to(root).parts
                    folder_cat = rel_parts[0] if rel_parts else "Installed"
                    for fname in filenames:
                        low = fname.lower()
                        if not (low.endswith(".lnk") or low.endswith(".url")):
                            continue
                        if low.startswith("~$") or low == "desktop.ini":
                            continue
                        full = str(Path(dirpath) / fname)
                        stem = Path(fname).stem
                        _add(stem, full, "win_startfile", folder_cat[:24] or "Installed")
        elif SYSTEM == "Darwin":
            roots = [Path("/Applications"), Path.home() / "Applications"]
            for root in roots:
                if not root.is_dir():
                    continue
                try:
                    for item in root.iterdir():
                        if item.suffix == ".app":
                            _add(item.stem, str(item), "mac_app", "Installed")
                        elif item.is_dir():
                            try:
                                for sub in item.iterdir():
                                    if sub.suffix == ".app":
                                        _add(sub.stem, str(sub), "mac_app", item.name[:24])
                            except OSError:
                                pass
                except OSError:
                    continue
        else:
            roots = [
                Path.home() / ".local" / "share" / "applications",
                Path("/usr/local/share/applications"),
                Path("/usr/share/applications"),
            ]
            for root in roots:
                if not root.is_dir():
                    continue
                try:
                    files = list(root.glob("*.desktop"))
                except OSError:
                    continue
                for df in files:
                    try:
                        text = df.read_text(encoding="utf-8", errors="ignore")
                    except OSError:
                        continue
                    in_main = False
                    app_name = ""
                    app_type = ""
                    hidden = False
                    cat = "Installed"
                    for line in text.splitlines():
                        s = line.strip()
                        if not s or s.startswith("#"):
                            continue
                        if s.startswith("["):
                            in_main = s == "[Desktop Entry]"
                            continue
                        if not in_main or "=" not in s:
                            continue
                        k, v = s.split("=", 1)
                        if k == "Name" and not app_name:
                            app_name = v.strip()
                        elif k == "Type":
                            app_type = v.strip()
                        elif k in {"NoDisplay", "Hidden"} and v.strip().lower() == "true":
                            hidden = True
                        elif k == "Categories":
                            first_cat = next((c for c in v.split(";") if c.strip()), "")
                            if first_cat:
                                cat = first_cat.strip()[:24]
                    if hidden or (app_type and app_type != "Application") or not app_name:
                        continue
                    _add(app_name, df.stem, "linux_desktop", cat)

        return sorted(found.values(), key=lambda a: a.name.lower())

    def list_installed_apps(self, refresh: bool = False) -> list[dict[str, Any]]:
        now = time.time()
        with self._lock:
            need_scan = refresh or not self._installed_apps or (now - self._installed_cache_ts > 60.0)
            if need_scan:
                scanned = self._scan_installed_apps()
                self._installed_apps = {a.id: a for a in scanned}
                self._installed_cache_ts = now
            custom = list(self._custom_apps.values())
            installed = list(self._installed_apps.values())

        running_keys = set() if self.dry_run else _running_process_keys()
        out: list[dict[str, Any]] = []
        seen_names: set[str] = set()
        for app in custom + installed:
            nk = _norm_app_key(app.name)
            if nk in seen_names:
                continue
            seen_names.add(nk)
            is_running = bool(
                running_keys
                and nk
                and (nk in running_keys or any(rk in nk or nk in rk for rk in running_keys if len(rk) >= 4 and len(nk) >= 4))
            )
            icon_b64 = self._get_icon(app.target)
            entry: dict[str, Any] = {
                "id": app.id,
                "name": app.name,
                "category": app.category,
                "source": "custom" if app.kind == "custom" else "installed",
                "running": is_running,
            }
            if icon_b64:
                entry["icon"] = icon_b64
            out.append(entry)
        return out

    def _run_quiet(self, cmd: list[str]) -> bool:
        if self.dry_run:
            return True
        try:
            subprocess.Popen(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return True
        except OSError:
            return False

    def _run_sync(self, cmd: list[str], timeout: float = 3.0) -> str | None:
        if self.dry_run:
            return ""
        try:
            res = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
            return res.stdout.strip()
        except (OSError, subprocess.SubprocessError):
            return None

    # --- Volume ---

    def _win_tap_key(self, vk_code: int, times: int = 1, extended: bool = False) -> None:
        """Send a virtual key press directly via Win32 user32.dll with proper scan code & extended flag."""
        try:
            import ctypes  # type: ignore

            user32 = ctypes.windll.user32
            scan = int(user32.MapVirtualKeyW(vk_code, 0)) & 0xFF
            down_flags = 0x0001 if extended else 0  # KEYEVENTF_EXTENDEDKEY
            up_flags = down_flags | 0x0002          # KEYEVENTF_KEYUP
            for _ in range(times):
                user32.keybd_event(vk_code, scan, down_flags, 0)
                time.sleep(0.015)
                user32.keybd_event(vk_code, scan, up_flags, 0)
        except Exception:
            pass

    @staticmethod
    def _com_enter() -> bool:
        import comtypes  # type: ignore

        try:
            comtypes.CoInitialize()
            return True
        except OSError as exc:
            # RPC_E_CHANGED_MODE (-2147417850): COM already initialized on this thread (MTA)
            if getattr(exc, "winerror", None) == -2147417850:
                return False
            raise

    @staticmethod
    def _com_exit(did_init: bool) -> None:
        if did_init:
            try:
                import comtypes  # type: ignore

                comtypes.CoUninitialize()
            except Exception:
                pass

    @staticmethod
    def _get_win_endpoint_volume():
        """Return Windows IAudioEndpointVolume across pycaw 2024 and 2025+ APIs."""
        import comtypes  # type: ignore
        from ctypes import POINTER, cast
        from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume  # type: ignore

        speakers = AudioUtilities.GetSpeakers()
        if speakers is None:
            return None
        endpoint = getattr(speakers, "EndpointVolume", None)
        if endpoint is not None:
            return endpoint
        dev = getattr(speakers, "_dev", speakers)
        interface = dev.Activate(IAudioEndpointVolume._iid_, comtypes.CLSCTX_ALL, None)
        return cast(interface, POINTER(IAudioEndpointVolume))

    def _read_win_volume(self) -> tuple[int, bool] | None:
        """Read exact Windows master volume (0..100) and mute state via pycaw."""
        if self.dry_run or SYSTEM != "Windows":
            return None
        did_init = False
        try:
            did_init = self._com_enter()
            endpoint = self._get_win_endpoint_volume()
            if endpoint is None:
                return None
            level = int(round(float(endpoint.GetMasterVolumeLevelScalar()) * 100.0))
            muted = bool(endpoint.GetMute())
            return max(0, min(100, level)), muted
        except Exception:
            return None
        finally:
            self._com_exit(did_init)

    def _set_win_volume(self, level: int, muted: bool) -> bool:
        """Set exact Windows master volume (0..100) and mute state via pycaw."""
        if self.dry_run or SYSTEM != "Windows":
            return False
        did_init = False
        try:
            did_init = self._com_enter()
            endpoint = self._get_win_endpoint_volume()
            if endpoint is None:
                return False
            endpoint.SetMasterVolumeLevelScalar(max(0.0, min(1.0, level / 100.0)), None)
            endpoint.SetMute(1 if muted else 0, None)
            return True
        except Exception:
            return False
        finally:
            self._com_exit(did_init)

    def _apply_os_volume(
        self,
        level: int,
        muted: bool,
        action: str = "set",
        prev_level: int | None = None,
    ) -> None:
        if self.dry_run:
            return
        if SYSTEM == "Darwin":
            script = f"set volume output volume {level} output muted {'true' if muted else 'false'}"
            self._run_sync(["osascript", "-e", script])
        elif SYSTEM == "Linux":
            if shutil.which("pactl"):
                self._run_sync(["pactl", "set-sink-volume", "@DEFAULT_SINK@", f"{level}%"])
                self._run_sync(
                    ["pactl", "set-sink-mute", "@DEFAULT_SINK@", "1" if muted else "0"]
                )
            elif shutil.which("amixer"):
                self._run_sync(["amixer", "-q", "sset", "Master", f"{level}%"])
                self._run_sync(
                    ["amixer", "-q", "sset", "Master", "mute" if muted else "unmute"]
                )
        elif SYSTEM == "Windows":
            if self._set_win_volume(level, muted):
                return
            # Fallback to virtual keys only if pycaw is unavailable
            if action == "mute":
                self._win_tap_key(0xAD, 1, extended=True)
            elif action == "up":
                delta = max(1, round(((level - (prev_level or 0)) or 10) / 2))
                self._win_tap_key(0xAF, delta, extended=True)
            elif action == "down":
                delta = max(1, round((((prev_level or 0) - level) or 10) / 2))
                self._win_tap_key(0xAE, delta, extended=True)
            else:
                self._win_tap_key(0xAE, 50, extended=True)
                steps = round(level / 2)
                if steps > 0:
                    self._win_tap_key(0xAF, steps, extended=True)
                if muted:
                    self._win_tap_key(0xAD, 1, extended=True)

    def set_volume(self, action: str, value: int | None = None, step: int = 10) -> dict[str, Any]:
        # Sync real Windows volume first for relative actions so up/down/mute act on the true OS level
        live = None if action == "set" else self._read_win_volume()
        with self._lock:
            if live is not None:
                self._volume, self._muted = live
            prev = self._volume
            if action == "up":
                self._volume = min(100, self._volume + step)
                self._muted = False
            elif action == "down":
                self._volume = max(0, self._volume - step)
            elif action == "mute":
                self._muted = not self._muted
            elif action == "set":
                if value is None:
                    raise ValueError("value is required when action='set'")
                self._volume = max(0, min(100, int(value)))
                if self._volume > 0:
                    self._muted = False
            else:
                raise ValueError(f"Unsupported volume action: {action}")
            vol, muted = self._volume, self._muted
            seq = getattr(self, "_volume_seq", 0) + 1
            self._volume_seq = seq
            vol_lock = getattr(self, "_volume_apply_lock", None)
            if vol_lock is None:
                vol_lock = threading.Lock()
                self._volume_apply_lock = vol_lock

        with vol_lock:
            if getattr(self, "_volume_seq", 0) == seq:
                self._apply_os_volume(vol, muted, action=action, prev_level=prev)
        return {"volume": vol, "muted": muted}

    # --- Media ---

    def media_control(self, action: str) -> dict[str, Any]:
        valid = {"play_pause", "next", "prev"}
        if action not in valid:
            raise ValueError(f"Unsupported media action: {action}")
        if not self.dry_run:
            if SYSTEM == "Linux" and shutil.which("playerctl"):
                mapping = {"play_pause": "play-pause", "next": "next", "prev": "previous"}
                self._run_quiet(["playerctl", mapping[action]])
            elif SYSTEM == "Windows":
                # VK_MEDIA_NEXT_TRACK=0xB0, VK_MEDIA_PREV_TRACK=0xB1, VK_MEDIA_PLAY_PAUSE=0xB3
                # KEYEVENTF_EXTENDEDKEY=True ensures global SMTC media control works even on Desktop!
                codes = {"play_pause": 0xB3, "next": 0xB0, "prev": 0xB1}
                self._win_tap_key(codes[action], 1, extended=True)
            elif SYSTEM == "Darwin":
                if action == "play_pause":
                    self._run_quiet(["osascript", "-e", 'tell application "Music" to playpause'])
                elif action == "next":
                    self._run_quiet(["osascript", "-e", 'tell application "Music" to next track'])
                elif action == "prev":
                    self._run_quiet(["osascript", "-e", 'tell application "Music" to previous track'])
        return {"action": action, "executed": True}

    # --- Browser & Apps ---

    def open_url(self, url: str) -> dict[str, Any]:
        cleaned = str(url or "").strip()[:2048]
        if not cleaned:
            cleaned = "https://www.google.com"
        elif re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", cleaned):
            scheme = cleaned.split(":", 1)[0].lower()
            if scheme not in {"http", "https"}:
                raise ValueError(f"Unsupported URL scheme: {scheme}")
        else:
            if " " in cleaned or "." not in cleaned:
                cleaned = "https://www.google.com/search?q=" + urllib.parse.quote_plus(cleaned)
            else:
                cleaned = "https://" + cleaned
        if not self.dry_run:
            webbrowser.open(cleaned, new=2)
        return {"url": cleaned, "opened": True}

    def open_app(self, app_id: str) -> dict[str, Any]:
        app = self.apps.get(app_id)
        if app is None and app_id.startswith("custom:"):
            with self._lock:
                cust = self._custom_apps.get(app_id)
            if cust is None:
                raise KeyError(f"Unknown custom app id: {app_id}")
            if self.dry_run:
                return {"app_id": cust.id, "name": cust.name, "opened": True}
            if SYSTEM == "Windows" and hasattr(os, "startfile"):
                try:
                    os.startfile(cust.target)  # type: ignore[attr-defined]
                except OSError as exc:
                    raise RuntimeError(f"Failed to launch {cust.name}: {exc}") from exc
                return {"app_id": cust.id, "name": cust.name, "opened": True}
            if SYSTEM == "Darwin":
                if not self._run_quiet(["open", cust.target]):
                    raise RuntimeError(f"Failed to launch {cust.name}")
                return {"app_id": cust.id, "name": cust.name, "opened": True}
            if not self._run_quiet(["xdg-open", cust.target]):
                raise RuntimeError(f"Failed to launch {cust.name}")
            return {"app_id": cust.id, "name": cust.name, "opened": True}
        if app is None and app_id.startswith("inst:"):
            with self._lock:
                inst = self._installed_apps.get(app_id)
            if inst is None:
                self.list_installed_apps(refresh=False)
                with self._lock:
                    inst = self._installed_apps.get(app_id)
            if inst is None:
                raise KeyError(f"Unknown app id: {app_id}")
            if self.dry_run or inst.kind == "dry_run":
                return {"app_id": inst.id, "name": inst.name, "opened": True}
            if inst.kind == "win_startfile" and hasattr(os, "startfile"):
                try:
                    os.startfile(inst.target)  # type: ignore[attr-defined]
                except OSError as exc:
                    raise RuntimeError(f"Failed to launch {inst.name}: {exc}") from exc
                return {"app_id": inst.id, "name": inst.name, "opened": True}
            if inst.kind == "mac_app":
                if not self._run_quiet(["open", "-a", inst.target]):
                    raise RuntimeError(f"Failed to launch {inst.name}")
                return {"app_id": inst.id, "name": inst.name, "opened": True}
            if inst.kind == "linux_desktop":
                if not self._run_quiet(["gtk-launch", inst.target]):
                    raise RuntimeError(f"Failed to launch {inst.name} (gtk-launch not found)")
                return {"app_id": inst.id, "name": inst.name, "opened": True}
            raise RuntimeError(f"Unsupported launch kind for {inst.name}")

        if app is None:
            raise KeyError(f"Unknown app id: {app_id}")
        if app.url:
            self.open_url(app.url)
            return {"app_id": app.id, "name": app.name, "opened": True}

        cmd = app.commands.get(SYSTEM)
        if not cmd:
            raise RuntimeError(f"No launch command configured for {app.name} on {SYSTEM}")
        ok = self._run_quiet(cmd)
        if not ok and not self.dry_run:
            raise RuntimeError(f"Failed to launch {app.name} ({cmd[0]} not found)")
        return {"app_id": app.id, "name": app.name, "opened": True}

    # --- Power & Shutdown Timer ---

    def execute_power(self, action: str) -> dict[str, Any]:
        valid = {"lock", "sleep", "restart", "shutdown"}
        if action not in valid:
            raise ValueError(f"Unsupported power action: {action}")
        if not self.dry_run:
            if action == "shutdown":
                if SYSTEM == "Windows":
                    self._run_quiet(["shutdown", "/s", "/t", "0"])
                elif SYSTEM == "Darwin":
                    self._run_quiet(["osascript", "-e", 'tell app "System Events" to shut down'])
                else:
                    self._run_quiet(["systemctl", "poweroff"])
            elif action == "restart":
                if SYSTEM == "Windows":
                    self._run_quiet(["shutdown", "/r", "/t", "0"])
                elif SYSTEM == "Darwin":
                    self._run_quiet(["osascript", "-e", 'tell app "System Events" to restart'])
                else:
                    self._run_quiet(["systemctl", "reboot"])
            elif action == "sleep":
                if SYSTEM == "Windows":
                    try:
                        import ctypes
                        from ctypes import wintypes

                        powr = ctypes.windll.powrprof
                        powr.SetSuspendState.argtypes = [wintypes.BOOLEAN, wintypes.BOOLEAN, wintypes.BOOLEAN]
                        powr.SetSuspendState.restype = wintypes.BOOLEAN
                        powr.SetSuspendState(False, False, False)
                    except Exception:
                        self._run_quiet(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"])
                elif SYSTEM == "Darwin":
                    self._run_quiet(["pmset", "sleepnow"])
                else:
                    self._run_quiet(["systemctl", "suspend"])
            elif action == "lock":
                if SYSTEM == "Windows":
                    try:
                        import ctypes

                        ctypes.windll.user32.LockWorkStation()
                    except Exception:
                        self._run_quiet(["rundll32.exe", "user32.dll,LockWorkStation"])
                elif SYSTEM == "Darwin":
                    self._run_quiet(["pmset", "displaysleepnow"])
                else:
                    if not self._run_quiet(["loginctl", "lock-session"]):
                        if shutil.which("xdg-screensaver"):
                            self._run_quiet(["xdg-screensaver", "lock"])
                        elif shutil.which("gnome-screensaver-command"):
                            self._run_quiet(["gnome-screensaver-command", "-l"])
        return {"action": action, "executed": True, "dry_run": self.dry_run}

    def schedule_power_timer(self, action: str, seconds: int) -> dict[str, Any]:
        if action not in {"shutdown", "restart", "sleep"}:
            raise ValueError(f"Unsupported timer action: {action}")
        if seconds < 5 or seconds > 86400:
            raise ValueError("Timer must be between 5 and 86400 seconds")

        with self._lock:
            if self._timer_state._timer is not None:
                self._timer_state._timer.cancel()

            def _fire() -> None:
                with self._lock:
                    if self._timer_state._timer is not timer:
                        return
                    self._timer_state = PowerTimerState()
                self.execute_power(action)

            timer = threading.Timer(seconds, _fire)
            timer.daemon = True
            timer.start()
            self._timer_state = PowerTimerState(
                action=action,
                total_seconds=seconds,
                ends_at=time.time() + seconds,
                _timer=timer,
            )
            return self._timer_state.to_dict()

    def cancel_power_timer(self) -> dict[str, Any]:
        with self._lock:
            if self._timer_state._timer is not None:
                self._timer_state._timer.cancel()
            self._timer_state = PowerTimerState()
            return self._timer_state.to_dict()

    def get_power_timer(self) -> dict[str, Any]:
        with self._lock:
            return self._timer_state.to_dict()

    # --- Status & Screen ---

    def _read_hardware_temps(self) -> dict[str, Any]:
        """Read GPU usage/temp and CPU temp with a 4-second cache so status polling stays fast."""
        now = time.time()
        cached_at = getattr(self, "_hw_cache_ts", 0.0)
        cached = getattr(self, "_hw_cache", None)
        if cached is not None and (now - cached_at) < 6.0:
            return cached

        info: dict[str, Any] = {
            "cpu_temp": None,
            "gpu_name": None,
            "gpu_percent": None,
            "gpu_temp": None,
        }
        if self.dry_run:
            self._hw_cache = info
            self._hw_cache_ts = now
            return info

        win_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if SYSTEM == "Windows" else 0

        # 1) NVIDIA GPU (Windows & Linux) via nvidia-smi
        smi = shutil.which("nvidia-smi")
        if smi:
            try:
                out = subprocess.check_output(
                    [smi, "--query-gpu=name,utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits"],
                    stderr=subprocess.DEVNULL,
                    timeout=1.8,
                    creationflags=win_flags,
                    text=True,
                ).strip()
                if out:
                    first = out.splitlines()[0]
                    parts = [p.strip() for p in first.split(",")]
                    if len(parts) >= 3:
                        info["gpu_name"] = parts[0] or None
                        try:
                            info["gpu_percent"] = int(round(float(parts[1])))
                        except Exception:
                            pass
                        try:
                            info["gpu_temp"] = int(round(float(parts[2])))
                        except Exception:
                            pass
            except Exception:
                pass

        # 2) CPU temperature via psutil (Linux / macOS)
        try:
            import psutil  # type: ignore

            temps_fn = getattr(psutil, "sensors_temperatures", None)
            if callable(temps_fn):
                temps = temps_fn() or {}
                for key in ("coretemp", "k10temp", "zenpower", "cpu_thermal", "acpitz", "soc_thermal"):
                    entries = temps.get(key)
                    if entries:
                        vals = [e.current for e in entries if getattr(e, "current", None) and 5 < e.current < 130]
                        if vals:
                            info["cpu_temp"] = int(round(max(vals)))
                            break
                if info["cpu_temp"] is None:
                    for entries in temps.values():
                        vals = [e.current for e in entries if getattr(e, "current", None) and 5 < e.current < 130]
                        if vals:
                            info["cpu_temp"] = int(round(max(vals)))
                            break
        except Exception:
            pass

        # 3) Linux AMD/Intel GPU fallback via sysfs
        if SYSTEM == "Linux" and (info["gpu_temp"] is None or info["gpu_percent"] is None):
            try:
                from pathlib import Path

                for card in sorted(Path("/sys/class/drm").glob("card[0-9]/device")):
                    if info["gpu_percent"] is None:
                        busy = card / "gpu_busy_percent"
                        if busy.exists():
                            info["gpu_percent"] = int(busy.read_text().strip())
                    if info["gpu_temp"] is None:
                        for tfile in card.glob("hwmon/hwmon*/temp1_input"):
                            raw = int(tfile.read_text().strip())
                            if raw > 1000:
                                info["gpu_temp"] = int(round(raw / 1000.0))
                                break
            except Exception:
                pass

        # 4) Windows fallback for CPU temp & non-NVIDIA GPU name/temp
        if SYSTEM == "Windows" and (info["cpu_temp"] is None or info["gpu_name"] is None or info["gpu_temp"] is None):
            try:
                ps_script = (
                    "$out = @{ cpu_temp = $null; gpu_name = $null; gpu_temp = $null }; "
                    "try { "
                    "  $ns = 'root\\LibreHardwareMonitor'; "
                    "  $s = Get-CimInstance -Namespace $ns -ClassName Sensor -ErrorAction Stop; "
                    "  $ct = ($s | Where-Object { $_.SensorType -eq 'Temperature' -and $_.Name -match 'CPU Package|Core Max|Core Average|Tctl' } | Select-Object -First 1).Value; "
                    "  if ($ct) { $out.cpu_temp = [int][math]::Round($ct) }; "
                    "  $gt = ($s | Where-Object { $_.SensorType -eq 'Temperature' -and $_.Name -match 'GPU Core|GPU Hot Spot' } | Select-Object -First 1).Value; "
                    "  if ($gt) { $out.gpu_temp = [int][math]::Round($gt) }; "
                    "} catch {}; "
                    "if ($null -eq $out.cpu_temp) { "
                    "  try { "
                    "    $tz = Get-CimInstance -Namespace root\\wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | Select-Object -First 1; "
                    "    if ($tz -and $tz.CurrentTemperature -gt 2732) { $out.cpu_temp = [int][math]::Round(($tz.CurrentTemperature - 2732) / 10.0) } "
                    "  } catch {} "
                    "}; "
                    "try { "
                    "  $vc = Get-CimInstance Win32_VideoController -ErrorAction Stop | Where-Object { $_.Name -notmatch 'Basic|Remote|Virtual' } | Select-Object -First 1; "
                    "  if ($vc) { $out.gpu_name = $vc.Name } "
                    "} catch {}; "
                    "$out | ConvertTo-Json -Compress"
                )
                raw = subprocess.check_output(
                    ["powershell", "-NoProfile", "-Command", ps_script],
                    stderr=subprocess.DEVNULL,
                    timeout=2.5,
                    creationflags=win_flags,
                    text=True,
                ).strip()
                if raw:
                    parsed = json.loads(raw)
                    if info["cpu_temp"] is None and parsed.get("cpu_temp") is not None:
                        v = int(parsed["cpu_temp"])
                        if 5 < v < 130:
                            info["cpu_temp"] = v
                    if info["gpu_temp"] is None and parsed.get("gpu_temp") is not None:
                        v = int(parsed["gpu_temp"])
                        if 5 < v < 130:
                            info["gpu_temp"] = v
                    if info["gpu_name"] is None and parsed.get("gpu_name"):
                        info["gpu_name"] = str(parsed["gpu_name"]).strip()
            except Exception:
                pass

        self._hw_cache = info
        self._hw_cache_ts = now
        return info

    def get_status(self) -> dict[str, Any]:
        cpu_percent = 0.0
        memory_percent = 0.0
        battery_percent: int | None = None
        try:
            import psutil  # type: ignore

            cpu_percent = psutil.cpu_percent(interval=None)
            memory_percent = psutil.virtual_memory().percent
            batt = psutil.sensors_battery()
            if batt is not None:
                battery_percent = int(round(batt.percent))
        except Exception:
            pass

        live_vol = self._read_win_volume()
        live_bright = self._read_win_brightness()
        hw = self._read_hardware_temps()
        pomo_info: dict[str, Any] = {"active": False, "label": "", "remaining_seconds": 0}
        with self._lock:
            if live_vol is not None:
                self._volume, self._muted = live_vol
            vol = self._volume
            muted = self._muted
            timer_info = self._timer_state.to_dict()
            if self._pomodoro and self._pomodoro.get("active"):
                rem = int(round(float(self._pomodoro.get("ends_at", 0)) - time.time()))
                if rem > 0:
                    pomo_info = {
                        "active": True,
                        "label": str(self._pomodoro.get("label", "FOCUS")),
                        "remaining_seconds": rem,
                    }
                else:
                    self._pomodoro = None

        return {
            "hostname": socket.gethostname(),
            "os": SYSTEM,
            "os_release": platform.release(),
            "ip": get_lan_ip(),
            "dry_run": self.dry_run,
            "uptime_seconds": int(time.time() - self._started_at),
            "cpu_percent": round(cpu_percent, 1),
            "cpu_temp": hw["cpu_temp"],
            "gpu_name": hw["gpu_name"],
            "gpu_percent": hw["gpu_percent"],
            "gpu_temp": hw["gpu_temp"],
            "memory_percent": round(memory_percent, 1),
            "battery_percent": battery_percent,
            "volume": vol,
            "muted": muted,
            "brightness": live_bright,
            "blackout": bool(getattr(self, "_blackout", False)),
            "now_playing": self.get_now_playing(),
            "power_timer": timer_info,
            "pomodoro": pomo_info,
            "monitor_index": self._monitor_index,
            "monitor_count": self._get_monitor_count(),
            "shared_file": self.get_shared_file_meta(),
        }

    def capture_screen_jpeg(self, max_width: int = 1280, quality: int = 65) -> bytes | None:
        """Capture primary monitor as JPEG bytes, or None if unavailable/headless."""
        if self.dry_run:
            return None
        try:
            import mss  # type: ignore
            from PIL import Image  # type: ignore

            with mss.mss() as sct:
                mons = sct.monitors[1:]
                if mons:
                    idx = max(1, min(self._monitor_index, len(mons)))
                    monitor = mons[idx - 1]
                    shot = sct.grab(monitor)
                    img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
                    if img.width > max_width:
                        ratio = max_width / img.width
                        img = img.resize((max_width, int(img.height * ratio)))
                    buf = io.BytesIO()
                    img.save(buf, format="JPEG", quality=quality, optimize=True)
                    return buf.getvalue()
        except Exception:
            pass

        # Linux Wayland fallback (grim or gnome-screenshot)
        if SYSTEM == "Linux":
            try:
                import tempfile
                from PIL import Image  # type: ignore

                with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
                    tmp_path = tf.name
                try:
                    captured = False
                    if shutil.which("grim"):
                        captured = self._run_sync(["grim", tmp_path], timeout=3.5)
                    elif shutil.which("gnome-screenshot"):
                        captured = self._run_sync(["gnome-screenshot", "-f", tmp_path], timeout=4.0)
                    if captured and os.path.exists(tmp_path) and os.path.getsize(tmp_path) > 0:
                        with Image.open(tmp_path) as img:
                            rgb = img.convert("RGB")
                            if rgb.width > max_width:
                                ratio = max_width / rgb.width
                                rgb = rgb.resize((max_width, int(rgb.height * ratio)))
                            buf = io.BytesIO()
                            rgb.save(buf, format="JPEG", quality=quality, optimize=True)
                            return buf.getvalue()
                finally:
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
            except Exception:
                pass
        return None

    def capture_webcam_jpeg(self, camera_index: int = 0, max_width: int = 960, quality: int = 65) -> bytes | None:
        """Capture a single frame from the PC webcam as JPEG bytes, or None if unavailable."""
        if self.dry_run:
            return None
        idx = max(0, min(int(camera_index), 4))
        cam_lock = getattr(self, "_webcam_lock", None)
        if cam_lock is None:
            cam_lock = threading.Lock()
            self._webcam_lock = cam_lock

        with cam_lock:
            # Strategy 1: OpenCV (if installed)
            try:
                import cv2  # type: ignore
                from PIL import Image  # type: ignore

                backend = getattr(cv2, "CAP_DSHOW", 0) if SYSTEM == "Windows" else 0
                cap = cv2.VideoCapture(idx, backend) if backend else cv2.VideoCapture(idx)
                try:
                    if cap.isOpened():
                        frame = None
                        for _ in range(4):
                            ok, f = cap.read()
                            if ok and f is not None:
                                frame = f
                        if frame is not None:
                            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                            img = Image.fromarray(rgb)
                            if img.width > max_width:
                                ratio = max_width / img.width
                                img = img.resize((max_width, int(img.height * ratio)))
                            buf = io.BytesIO()
                            img.save(buf, format="JPEG", quality=quality, optimize=True)
                            return buf.getvalue()
                finally:
                    cap.release()
            except Exception:
                pass

            # Strategy 2: ffmpeg CLI (Linux / macOS / Windows)
            ff = shutil.which("ffmpeg")
            if ff:
                try:
                    win_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if SYSTEM == "Windows" else 0
                    cmd: list[str] | None = None
                    if SYSTEM == "Linux":
                        dev = f"/dev/video{idx}"
                        if os.path.exists(dev):
                            cmd = [ff, "-y", "-f", "video4linux2", "-i", dev, "-frames:v", "1", "-vf", f"scale='min({max_width},iw)':-1", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"]
                    elif SYSTEM == "Darwin":
                        cmd = [ff, "-y", "-f", "avfoundation", "-framerate", "30", "-i", f"{idx}", "-frames:v", "1", "-vf", f"scale='min({max_width},iw)':-1", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"]
                    if cmd:
                        data = subprocess.check_output(cmd, stderr=subprocess.DEVNULL, timeout=3.5, creationflags=win_flags)
                        if data and data[:2] == b"\xff\xd8":
                            return data
                except Exception:
                    pass

            # Strategy 3: Isolated Windows WinRT/VFW subprocess with hard 3.5s kill timeout
            # (Never call avicap32 in-process on a worker thread, as Win10/11 drivers can deadlock.)
            if SYSTEM == "Windows":
                import tempfile
                from PIL import Image  # type: ignore

                tmp_path = os.path.join(tempfile.gettempdir(), f"remoteit_cam_{os.getpid()}.bmp")
                try:
                    if os.path.exists(tmp_path):
                        os.remove(tmp_path)
                    win_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
                    ps_cam = (
                        f"$p = '{tmp_path.replace(chr(39), chr(39)*2)}'; "
                        "Add-Type -TypeDefinition @'\n"
                        "using System; using System.Runtime.InteropServices;\n"
                        "public class CamCap {\n"
                        "  [DllImport(\"avicap32.dll\", CharSet=CharSet.Unicode)]\n"
                        "  public static extern IntPtr capCreateCaptureWindowW(string n, int s, int x, int y, int w, int h, IntPtr p, int id);\n"
                        "  [DllImport(\"user32.dll\", CharSet=CharSet.Unicode)]\n"
                        "  public static extern IntPtr SendMessageW(IntPtr h, int m, IntPtr w, IntPtr l);\n"
                        "  [DllImport(\"user32.dll\")] public static extern bool DestroyWindow(IntPtr h);\n"
                        "}\n'@; "
                        f"$h = [CamCap]::capCreateCaptureWindowW('RCam', 0, 0, 0, 640, 480, [IntPtr]::Zero, 0); "
                        "if ($h -ne [IntPtr]::Zero) { "
                        f"  if ([CamCap]::SendMessageW($h, 0x040A, [IntPtr]{idx}, [IntPtr]::Zero) -ne [IntPtr]::Zero) {{ "
                        "    Start-Sleep -Milliseconds 120; "
                        "    [CamCap]::SendMessageW($h, 0x043C, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null; "
                        "    $ptr = [System.Runtime.InteropServices.Marshal]::StringToHGlobalUni($p); "
                        "    try { [CamCap]::SendMessageW($h, 0x0419, [IntPtr]::Zero, $ptr) | Out-Null } finally { [System.Runtime.InteropServices.Marshal]::FreeHGlobal($ptr) }; "
                        "    [CamCap]::SendMessageW($h, 0x040B, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null; "
                        "  }; "
                        "  [CamCap]::DestroyWindow($h) | Out-Null; "
                        "}"
                    )
                    subprocess.run(
                        ["powershell", "-NoProfile", "-STA", "-Command", ps_cam],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        timeout=3.5,
                        creationflags=win_flags,
                    )
                    if os.path.exists(tmp_path) and os.path.getsize(tmp_path) > 100:
                        with Image.open(tmp_path) as raw_img:
                            img = raw_img.convert("RGB")
                            if img.width > max_width:
                                ratio = max_width / img.width
                                img = img.resize((max_width, int(img.height * ratio)))
                            buf = io.BytesIO()
                            img.save(buf, format="JPEG", quality=quality, optimize=True)
                            return buf.getvalue()
                except Exception:
                    pass
                finally:
                    try:
                        if os.path.exists(tmp_path):
                            os.remove(tmp_path)
                    except Exception:
                        pass

        return None

    # --- Mouse & Touchpad ---

    def mouse_control(
        self,
        action: str,
        dx: int = 0,
        dy: int = 0,
        x: float | None = None,
        y: float | None = None,
        button: str = "left",
        delta: int = 0,
    ) -> dict[str, Any]:
        valid = {"move", "click", "double_click", "click_abs", "scroll"}
        if action not in valid:
            raise ValueError(f"Unsupported mouse action: {action}")
        if button not in {"left", "right", "middle"}:
            raise ValueError(f"Unsupported mouse button: {button}")
        if not self.dry_run:
            if SYSTEM == "Windows":
                import ctypes

                u32 = ctypes.windll.user32
                if action == "move":
                    # MOUSEEVENTF_MOVE = 0x0001
                    u32.mouse_event(0x0001, int(dx), int(dy), 0, 0)
                elif action == "click_abs" and x is not None and y is not None:
                    left, top, sw, sh = self._get_monitor_rect(self._monitor_index)
                    if sw <= 0 or sh <= 0:
                        left, top = 0, 0
                        sw = u32.GetSystemMetrics(0)
                        sh = u32.GetSystemMetrics(1)
                    px = left + max(0, min(sw - 1, int(float(x) * sw)))
                    py = top + max(0, min(sh - 1, int(float(y) * sh)))
                    u32.SetCursorPos(px, py)
                    u32.mouse_event(0x0002, 0, 0, 0, 0)
                    u32.mouse_event(0x0004, 0, 0, 0, 0)
                elif action in {"click", "double_click"}:
                    flags = {
                        "left": (0x0002, 0x0004),
                        "right": (0x0008, 0x0010),
                        "middle": (0x0020, 0x0040),
                    }[button]
                    count = 2 if action == "double_click" else 1
                    for _ in range(count):
                        u32.mouse_event(flags[0], 0, 0, 0, 0)
                        u32.mouse_event(flags[1], 0, 0, 0, 0)
                elif action == "scroll":
                    # MOUSEEVENTF_WHEEL = 0x0800; +120 = up, -120 = down
                    u32.mouse_event(0x0800, 0, 0, int(delta) * 120, 0)
            elif SYSTEM == "Linux":
                if shutil.which("xdotool") and os.environ.get("DISPLAY"):
                    if action == "move":
                        self._run_quiet(["xdotool", "mousemove_relative", "--", str(int(dx)), str(int(dy))])
                    elif action == "click_abs" and x is not None and y is not None:
                        left, top, sw, sh = self._get_monitor_rect(self._monitor_index)
                        if sw > 0 and sh > 0:
                            px = left + max(0, min(sw - 1, int(float(x) * sw)))
                            py = top + max(0, min(sh - 1, int(float(y) * sh)))
                            self._run_quiet(["xdotool", "mousemove", str(px), str(py), "click", "1"])
                    elif action == "click":
                        btn = {"left": "1", "middle": "2", "right": "3"}[button]
                        self._run_quiet(["xdotool", "click", btn])
                    elif action == "double_click":
                        self._run_quiet(["xdotool", "click", "--repeat", "2", "1"])
                    elif action == "scroll":
                        btn = "4" if int(delta) > 0 else "5"
                        self._run_quiet(["xdotool", "click", "--repeat", str(max(1, abs(int(delta)))), btn])
                elif shutil.which("ydotool"):
                    if action == "move":
                        self._run_quiet(["ydotool", "mousemove", "--", str(int(dx)), str(int(dy))])
                    elif action == "click_abs" and x is not None and y is not None:
                        left, top, sw, sh = self._get_monitor_rect(self._monitor_index)
                        if sw > 0 and sh > 0:
                            px = left + max(0, min(sw - 1, int(float(x) * sw)))
                            py = top + max(0, min(sh - 1, int(float(y) * sh)))
                            self._run_quiet(["ydotool", "mousemove", "-a", "-x", str(px), "-y", str(py)])
                            self._run_quiet(["ydotool", "click", "0xC0"])
                    elif action == "click":
                        btn = {"left": "0xC0", "right": "0xC1", "middle": "0xC2"}[button]
                        self._run_quiet(["ydotool", "click", btn])
                    elif action == "double_click":
                        self._run_quiet(["ydotool", "click", "--repeat", "2", "0xC0"])
                    elif action == "scroll":
                        self._run_quiet(["ydotool", "mousemove", "-w", "--", "0", str(int(delta))])
            elif SYSTEM == "Darwin":
                self._mac_mouse_control(action, dx=dx, dy=dy, x=x, y=y, button=button, delta=delta)
        return {"action": action, "executed": True}

    def _mac_mouse_control(
        self,
        action: str,
        dx: int = 0,
        dy: int = 0,
        x: float | None = None,
        y: float | None = None,
        button: str = "left",
        delta: int = 0,
    ) -> None:
        """Native macOS mouse control via CoreGraphics ctypes (requires Accessibility permission)."""
        try:
            import ctypes

            cg = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")

            class CGPoint(ctypes.Structure):
                _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double)]

            cg.CGEventCreate.argtypes = [ctypes.c_void_p]
            cg.CGEventCreate.restype = ctypes.c_void_p
            cg.CGEventGetLocation.argtypes = [ctypes.c_void_p]
            cg.CGEventGetLocation.restype = CGPoint
            cg.CGEventCreateMouseEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, CGPoint, ctypes.c_uint32]
            cg.CGEventCreateMouseEvent.restype = ctypes.c_void_p
            cg.CGEventCreateScrollWheelEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_int32]
            cg.CGEventCreateScrollWheelEvent.restype = ctypes.c_void_p
            cg.CGEventPost.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
            cg.CFRelease.argtypes = [ctypes.c_void_p]

            def _cur_pos() -> CGPoint:
                ev = cg.CGEventCreate(None)
                if not ev:
                    return CGPoint(0.0, 0.0)
                try:
                    return cg.CGEventGetLocation(ev)
                finally:
                    cg.CFRelease(ev)

            def _post(ev: int | None) -> None:
                if ev:
                    cg.CGEventPost(0, ev)  # kCGHIDEventTap = 0
                    cg.CFRelease(ev)

            if action == "move":
                pos = _cur_pos()
                nx = max(0.0, pos.x + float(dx))
                ny = max(0.0, pos.y + float(dy))
                _post(cg.CGEventCreateMouseEvent(None, 5, CGPoint(nx, ny), 0))  # kCGEventMouseMoved = 5
            elif action == "click_abs" and x is not None and y is not None:
                left, top, sw, sh = self._get_monitor_rect(self._monitor_index)
                if sw > 0 and sh > 0:
                    pt = CGPoint(left + max(0.0, min(sw - 1.0, float(x) * sw)), top + max(0.0, min(sh - 1.0, float(y) * sh)))
                    _post(cg.CGEventCreateMouseEvent(None, 5, pt, 0))
                    _post(cg.CGEventCreateMouseEvent(None, 1, pt, 0))  # kCGEventLeftMouseDown = 1
                    _post(cg.CGEventCreateMouseEvent(None, 2, pt, 0))  # kCGEventLeftMouseUp = 2
            elif action in {"click", "double_click"}:
                pos = _cur_pos()
                # (downType, upType, buttonNumber)
                bmap = {"left": (1, 2, 0), "right": (3, 4, 1), "middle": (25, 26, 2)}[button]
                count = 2 if action == "double_click" else 1
                for _ in range(count):
                    _post(cg.CGEventCreateMouseEvent(None, bmap[0], pos, bmap[2]))
                    _post(cg.CGEventCreateMouseEvent(None, bmap[1], pos, bmap[2]))
            elif action == "scroll":
                _post(cg.CGEventCreateScrollWheelEvent(None, 1, 1, int(delta) * 3))  # kCGScrollEventUnitLine = 1
        except Exception:
            pass

    # --- Keyboard (Unicode text & shortcuts) ---

    _WIN_VK: dict[str, int] = {
        "backspace": 0x08, "tab": 0x09, "enter": 0x0D, "shift": 0x10, "ctrl": 0x11,
        "alt": 0x12, "esc": 0x1B, "space": 0x20, "pageup": 0x21, "pagedown": 0x22,
        "end": 0x23, "home": 0x24, "left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28,
        "delete": 0x2E, "win": 0x5B, "f1": 0x70, "f2": 0x71, "f3": 0x72, "f4": 0x73,
        "f5": 0x74, "f11": 0x7A, "f12": 0x7B,
        "a": 0x41, "b": 0x42, "c": 0x43, "d": 0x44, "f": 0x46, "j": 0x4A, "k": 0x4B,
        "l": 0x4C, "m": 0x4D, "p": 0x50, "r": 0x52,
        "s": 0x53, "t": 0x54, "v": 0x56, "w": 0x57, "x": 0x58, "y": 0x59, "z": 0x5A,
    }

    @staticmethod
    def _win_send_unicode(text: str) -> None:
        import ctypes
        from ctypes import wintypes

        class KEYBDINPUT(ctypes.Structure):
            _fields_ = [
                ("wVk", wintypes.WORD),
                ("wScan", wintypes.WORD),
                ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD),
                ("dwExtraInfo", ctypes.c_size_t),
            ]

        class _INPUTunion(ctypes.Union):
            _fields_ = [("ki", KEYBDINPUT), ("_pad", ctypes.c_ubyte * 32)]

        class INPUT(ctypes.Structure):
            _fields_ = [("type", wintypes.DWORD), ("union", _INPUTunion)]

        KEYEVENTF_KEYUP = 0x0002
        KEYEVENTF_UNICODE = 0x0004
        INPUT_KEYBOARD = 1
        u32 = ctypes.windll.user32
        events: list[INPUT] = []
        for ch in text:
            if ch == "\n":
                for fl in (0, KEYEVENTF_KEYUP):
                    ev = INPUT(type=INPUT_KEYBOARD)
                    ev.union.ki = KEYBDINPUT(wVk=0x0D, wScan=0, dwFlags=fl, time=0, dwExtraInfo=0)
                    events.append(ev)
                continue
            raw_u16 = ch.encode("utf-16-le")
            for i in range(0, len(raw_u16), 2):
                code = int.from_bytes(raw_u16[i : i + 2], "little")
                for fl in (KEYEVENTF_UNICODE, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP):
                    ev = INPUT(type=INPUT_KEYBOARD)
                    ev.union.ki = KEYBDINPUT(wVk=0, wScan=code, dwFlags=fl, time=0, dwExtraInfo=0)
                    events.append(ev)
        if events:
            arr = (INPUT * len(events))(*events)
            u32.SendInput(len(events), arr, ctypes.sizeof(INPUT))

    def keyboard_control(self, text: str | None = None, key: str | None = None, press_enter: bool = False) -> dict[str, Any]:
        if text is not None:
            text = str(text)[:4000]
        if key is not None:
            key = str(key)[:64]
        if not self.dry_run:
            if SYSTEM == "Windows":
                import ctypes

                u32 = ctypes.windll.user32
                if text:
                    self._win_send_unicode(text)
                    if press_enter:
                        u32.keybd_event(0x0D, 0, 0, 0)
                        u32.keybd_event(0x0D, 0, 0x0002, 0)
                if key:
                    parts = [p.strip().lower() for p in key.split("+") if p.strip()][:4]
                    vks = [self._WIN_VK[p] for p in parts if p in self._WIN_VK]
                    for vk in vks:
                        u32.keybd_event(vk, 0, 0, 0)
                    for vk in reversed(vks):
                        u32.keybd_event(vk, 0, 0x0002, 0)
            elif SYSTEM == "Linux":
                if shutil.which("xdotool") and os.environ.get("DISPLAY"):
                    if text:
                        self._run_quiet(["xdotool", "type", "--clearmodifiers", "--", text])
                        if press_enter:
                            self._run_quiet(["xdotool", "key", "Return"])
                    if key:
                        xmap = {
                            "enter": "Return", "esc": "Escape", "backspace": "BackSpace",
                            "tab": "Tab", "space": "space", "delete": "Delete",
                            "up": "Up", "down": "Down", "left": "Left", "right": "Right",
                            "home": "Home", "end": "End", "pageup": "Prior", "pagedown": "Next",
                            "win": "Super_L", "f1": "F1", "f2": "F2", "f3": "F3", "f4": "F4",
                            "f5": "F5", "f11": "F11", "f12": "F12",
                        }
                        mapped = "+".join(xmap.get(p.strip().lower(), p.strip()) for p in key.split("+") if p.strip())
                        if mapped:
                            self._run_quiet(["xdotool", "key", mapped])
                elif shutil.which("wtype"):
                    if text:
                        self._run_quiet(["wtype", "--", text])
                        if press_enter:
                            self._run_quiet(["wtype", "-k", "Return"])
            elif SYSTEM == "Darwin":
                if text:
                    script = 'on run argv\ntell application "System Events" to keystroke (item 1 of argv)\nend run'
                    self._run_quiet(["osascript", "-e", script, "--", text])
                    if press_enter:
                        self._run_quiet(["osascript", "-e", 'tell application "System Events" to key code 36'])
                if key:
                    mac_codes = {
                        "enter": 36, "esc": 53, "backspace": 51, "tab": 48, "space": 49,
                        "delete": 117, "left": 123, "right": 124, "down": 125, "up": 126,
                        "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
                        "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96,
                        "f11": 103, "f12": 111,
                    }
                    mod_map = {
                        "ctrl": "command down",
                        "cmd": "command down",
                        "win": "command down",
                        "shift": "shift down",
                        "alt": "option down",
                    }
                    parts = [p.strip().lower() for p in key.split("+") if p.strip()][:4]
                    mods = [mod_map[p] for p in parts[:-1] if p in mod_map]
                    main_key = parts[-1] if parts else ""
                    using_clause = f" using {{{', '.join(mods)}}}" if mods else ""
                    if main_key in mac_codes:
                        self._run_quiet([
                            "osascript", "-e",
                            f'tell application "System Events" to key code {mac_codes[main_key]}{using_clause}',
                        ])
                    elif len(main_key) == 1 and main_key.isalnum():
                        self._run_quiet([
                            "osascript", "-e",
                            f'tell application "System Events" to keystroke "{main_key}"{using_clause}',
                        ])
        return {"text_len": len(text or ""), "key": key, "executed": True}

    # --- Clipboard Sync ---

    def get_clipboard(self) -> dict[str, Any]:
        if self.dry_run:
            return {"text": getattr(self, "_dry_clipboard", "")}
        if SYSTEM == "Windows":
            import ctypes
            from ctypes import wintypes

            u32 = ctypes.windll.user32
            k32 = ctypes.windll.kernel32
            u32.OpenClipboard.argtypes = [wintypes.HWND]
            u32.OpenClipboard.restype = wintypes.BOOL
            u32.GetClipboardData.argtypes = [wintypes.UINT]
            u32.GetClipboardData.restype = ctypes.c_void_p
            u32.CloseClipboard.restype = wintypes.BOOL
            k32.GlobalLock.restype = ctypes.c_void_p
            k32.GlobalLock.argtypes = [ctypes.c_void_p]
            k32.GlobalUnlock.argtypes = [ctypes.c_void_p]
            text = ""
            opened = False
            for _ in range(5):
                if u32.OpenClipboard(None):
                    opened = True
                    break
                time.sleep(0.02)
            if opened:
                try:
                    handle = u32.GetClipboardData(13)  # CF_UNICODETEXT
                    if handle:
                        ptr = k32.GlobalLock(handle)
                        if ptr:
                            try:
                                text = ctypes.wstring_at(ptr)
                            finally:
                                k32.GlobalUnlock(handle)
                finally:
                    u32.CloseClipboard()
            return {"text": text}
        try:
            if SYSTEM == "Darwin":
                res = subprocess.run(["pbpaste"], capture_output=True, text=True, timeout=3)
                return {"text": res.stdout if res.returncode == 0 else ""}
            if shutil.which("wl-paste") and os.environ.get("WAYLAND_DISPLAY"):
                res = subprocess.run(["wl-paste", "-n"], capture_output=True, text=True, timeout=3)
                return {"text": res.stdout if res.returncode == 0 else ""}
            if shutil.which("xclip"):
                res = subprocess.run(["xclip", "-o", "-selection", "clipboard"], capture_output=True, text=True, timeout=3)
                return {"text": res.stdout if res.returncode == 0 else ""}
            if shutil.which("xsel"):
                res = subprocess.run(["xsel", "--clipboard", "--output"], capture_output=True, text=True, timeout=3)
                return {"text": res.stdout if res.returncode == 0 else ""}
        except (OSError, subprocess.SubprocessError):
            return {"text": ""}
        return {"text": ""}

    def set_clipboard(self, text: str) -> dict[str, Any]:
        text = str(text or "")[:100_000]
        if self.dry_run:
            self._dry_clipboard = text
            return {"ok": True, "length": len(text)}
        if SYSTEM == "Windows":
            import ctypes
            from ctypes import wintypes

            u32 = ctypes.windll.user32
            k32 = ctypes.windll.kernel32
            u32.OpenClipboard.argtypes = [wintypes.HWND]
            u32.OpenClipboard.restype = wintypes.BOOL
            u32.EmptyClipboard.restype = wintypes.BOOL
            u32.SetClipboardData.argtypes = [wintypes.UINT, ctypes.c_void_p]
            u32.SetClipboardData.restype = ctypes.c_void_p
            u32.CloseClipboard.restype = wintypes.BOOL
            k32.GlobalAlloc.restype = ctypes.c_void_p
            k32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
            k32.GlobalLock.restype = ctypes.c_void_p
            k32.GlobalLock.argtypes = [ctypes.c_void_p]
            k32.GlobalUnlock.argtypes = [ctypes.c_void_p]
            k32.GlobalFree.argtypes = [ctypes.c_void_p]
            data = (text + "\0").encode("utf-16-le")
            opened = False
            for _ in range(5):
                if u32.OpenClipboard(None):
                    opened = True
                    break
                time.sleep(0.02)
            if not opened:
                return {"ok": False, "length": len(text), "detail": "Clipboard is busy"}
            try:
                u32.EmptyClipboard()
                hmem = k32.GlobalAlloc(0x0002, len(data))  # GMEM_MOVEABLE
                if not hmem:
                    return {"ok": False, "length": len(text), "detail": "Clipboard memory allocation failed"}
                ptr = k32.GlobalLock(hmem)
                if not ptr:
                    k32.GlobalFree(hmem)
                    return {"ok": False, "length": len(text), "detail": "Clipboard memory lock failed"}
                ctypes.memmove(ptr, data, len(data))
                k32.GlobalUnlock(hmem)
                if not u32.SetClipboardData(13, hmem):  # CF_UNICODETEXT
                    k32.GlobalFree(hmem)
                    return {"ok": False, "length": len(text), "detail": "SetClipboardData failed"}
            finally:
                u32.CloseClipboard()
        else:
            try:
                if SYSTEM == "Darwin":
                    res = subprocess.run(["pbcopy"], input=text, text=True, timeout=3)
                    if res.returncode != 0:
                        return {"ok": False, "length": len(text), "detail": "Clipboard command failed"}
                elif shutil.which("wl-copy") and os.environ.get("WAYLAND_DISPLAY"):
                    res = subprocess.run(["wl-copy"], input=text, text=True, timeout=3)
                    if res.returncode != 0:
                        return {"ok": False, "length": len(text), "detail": "Clipboard command failed"}
                elif shutil.which("xclip"):
                    res = subprocess.run(["xclip", "-i", "-selection", "clipboard"], input=text, text=True, timeout=3)
                    if res.returncode != 0:
                        return {"ok": False, "length": len(text), "detail": "Clipboard command failed"}
                elif shutil.which("xsel"):
                    res = subprocess.run(["xsel", "--clipboard", "--input"], input=text, text=True, timeout=3)
                    if res.returncode != 0:
                        return {"ok": False, "length": len(text), "detail": "Clipboard command failed"}
                else:
                    return {"ok": False, "length": len(text), "detail": "No clipboard tool found (install xclip, xsel, or wl-clipboard)"}
            except (OSError, subprocess.SubprocessError) as exc:
                return {"ok": False, "length": len(text), "detail": str(exc)}
        return {"ok": True, "length": len(text)}

    # --- Quick Drop (File Upload Phone -> PC) ---

    _SAFE_OPEN_EXTS = {
        ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp",
        ".pdf", ".txt", ".md", ".csv", ".json",
        ".mp3", ".wav", ".ogg", ".flac", ".m4a",
        ".mp4", ".webm", ".mkv", ".mov",
    }

    @staticmethod
    def _resolve_upload_dir(target_dir: str | None) -> Path:
        if target_dir and str(target_dir).strip():
            dest_dir = Path(str(target_dir).strip()).expanduser()
            if not dest_dir.exists() or not dest_dir.is_dir():
                raise ValueError("Target folder does not exist")
            return dest_dir
        downloads = Path.home() / "Downloads"
        downloads.mkdir(parents=True, exist_ok=True)
        return downloads

    def save_uploaded_file(
        self,
        filename: str,
        data_base64: str,
        open_after: bool = False,
        target_dir: str | None = None,
    ) -> dict[str, Any]:
        raw = base64.b64decode(data_base64 or "", validate=False)
        base = Path(filename or "file.bin").name
        safe = re.sub(r"[^A-Za-z0-9._ -]", "_", base).strip(" .") or "remoteit_file.bin"
        can_open = bool(open_after) and Path(safe).suffix.lower() in self._SAFE_OPEN_EXTS
        if self.dry_run:
            folder_lbl = str(target_dir).strip() if target_dir else "Downloads"
            return {"ok": True, "filename": safe, "size": len(raw), "path": f"{folder_lbl}/{safe}", "opened": can_open}
        downloads = self._resolve_upload_dir(target_dir)
        dest = downloads / safe
        stem, suffix = dest.stem, dest.suffix
        idx = 1
        while dest.exists():
            dest = downloads / f"{stem} ({idx}){suffix}"
            idx += 1
        dest.write_bytes(raw)
        opened = False
        if can_open:
            try:
                if SYSTEM == "Windows":
                    os.startfile(str(dest))  # type: ignore[attr-defined]
                elif SYSTEM == "Darwin":
                    self._run_quiet(["open", str(dest)])
                else:
                    self._run_quiet(["xdg-open", str(dest)])
                opened = True
            except Exception:
                pass
        return {"ok": True, "filename": dest.name, "size": len(raw), "path": str(dest), "opened": opened}

    @staticmethod
    def _cleanup_stale_upload_parts(downloads: Path, max_age_sec: float = 1800.0) -> int:
        """Remove abandoned .remoteit_upload_*.part files older than max_age_sec."""
        removed = 0
        now = time.time()
        try:
            for p in downloads.glob(".remoteit_upload_*.part"):
                try:
                    if now - p.stat().st_mtime > max_age_sec:
                        p.unlink(missing_ok=True)
                        removed += 1
                except OSError:
                    pass
        except OSError:
            pass
        return removed

    def save_upload_chunk(
        self,
        upload_id: str,
        filename: str,
        chunk_index: int,
        total_chunks: int,
        data_base64: str,
        open_after: bool = False,
        target_dir: str | None = None,
    ) -> dict[str, Any]:
        safe_id = re.sub(r"[^A-Za-z0-9_-]", "", str(upload_id or ""))[:48]
        if not safe_id:
            raise ValueError("Invalid upload_id")
        if total_chunks < 1 or chunk_index < 0 or chunk_index >= total_chunks:
            raise ValueError("Invalid chunk index")
        max_bytes = max(10, int(os.getenv("REMOTEIT_MAX_UPLOAD_MB", "2048"))) * 1024 * 1024
        raw = base64.b64decode(data_base64 or "", validate=False)
        base = Path(filename or "file.bin").name
        safe = re.sub(r"[^A-Za-z0-9._ -]", "_", base).strip(" .") or "remoteit_file.bin"
        is_last = chunk_index == total_chunks - 1
        can_open = bool(open_after) and Path(safe).suffix.lower() in self._SAFE_OPEN_EXTS

        with self._lock:
            tracker = getattr(self, "_upload_chunks", None)
            if tracker is None:
                tracker = {}
                self._upload_chunks = tracker
            if chunk_index == 0 and safe_id not in tracker:
                tracker[safe_id] = {"next": 0, "bytes": 0, "total": total_chunks}
            state = tracker.get(safe_id)
            if state is None or state["next"] != chunk_index or state["total"] != total_chunks:
                raise ValueError(f"Out-of-order or duplicate chunk {chunk_index}")
            if state["bytes"] + len(raw) > max_bytes:
                tracker.pop(safe_id, None)
                raise ValueError("Upload exceeds maximum allowed size")
            state["next"] = chunk_index + 1
            state["bytes"] += len(raw)
            if is_last:
                tracker.pop(safe_id, None)

        if self.dry_run:
            folder_lbl = str(target_dir).strip() if target_dir else "Downloads"
            return {
                "ok": True,
                "done": is_last,
                "chunk_index": chunk_index,
                "filename": safe,
                "size": len(raw),
                "path": f"{folder_lbl}/{safe}",
                "opened": is_last and can_open,
            }
        downloads = self._resolve_upload_dir(target_dir)
        if chunk_index == 0:
            self._cleanup_stale_upload_parts(downloads)
        part = downloads / f".remoteit_upload_{safe_id}.part"
        mode = "wb" if chunk_index == 0 else "ab"
        try:
            with part.open(mode) as fh:
                fh.write(raw)
        except Exception:
            part.unlink(missing_ok=True)
            raise
        if not is_last:
            return {"ok": True, "done": False, "chunk_index": chunk_index}
        dest = downloads / safe
        stem, suffix = dest.stem, dest.suffix
        idx = 1
        while dest.exists():
            dest = downloads / f"{stem} ({idx}){suffix}"
            idx += 1
        part.replace(dest)
        total_size = dest.stat().st_size
        opened = False
        if can_open:
            try:
                if SYSTEM == "Windows":
                    os.startfile(str(dest))  # type: ignore[attr-defined]
                elif SYSTEM == "Darwin":
                    self._run_quiet(["open", str(dest)])
                else:
                    self._run_quiet(["xdg-open", str(dest)])
                opened = True
            except Exception:
                pass
        return {"ok": True, "done": True, "filename": dest.name, "size": total_size, "path": str(dest), "opened": opened}

    # --- Screen Brightness ---

    @staticmethod
    def _win_dxva2_handles():
        """Return (user32, dxva2, PHYSICAL_MONITOR, hmonitors[]) with proper 64-bit ctypes types."""
        import ctypes
        from ctypes import wintypes

        class PHYSICAL_MONITOR(ctypes.Structure):
            _fields_ = [("hPhysicalMonitor", wintypes.HANDLE), ("szPhysicalMonitorDescription", wintypes.WCHAR * 128)]

        user32 = ctypes.windll.user32
        dxva2 = ctypes.windll.dxva2

        user32.GetDesktopWindow.restype = wintypes.HWND
        user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
        user32.MonitorFromWindow.restype = wintypes.HMONITOR

        dxva2.GetNumberOfPhysicalMonitorsFromHMONITOR.argtypes = [wintypes.HMONITOR, ctypes.POINTER(wintypes.DWORD)]
        dxva2.GetNumberOfPhysicalMonitorsFromHMONITOR.restype = wintypes.BOOL
        dxva2.GetPhysicalMonitorsFromHMONITOR.argtypes = [wintypes.HMONITOR, wintypes.DWORD, ctypes.POINTER(PHYSICAL_MONITOR)]
        dxva2.GetPhysicalMonitorsFromHMONITOR.restype = wintypes.BOOL
        dxva2.GetMonitorBrightness.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(wintypes.DWORD),
            ctypes.POINTER(wintypes.DWORD),
            ctypes.POINTER(wintypes.DWORD),
        ]
        dxva2.GetMonitorBrightness.restype = wintypes.BOOL
        dxva2.SetMonitorBrightness.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        dxva2.SetMonitorBrightness.restype = wintypes.BOOL
        dxva2.DestroyPhysicalMonitors.argtypes = [wintypes.DWORD, ctypes.POINTER(PHYSICAL_MONITOR)]
        dxva2.DestroyPhysicalMonitors.restype = wintypes.BOOL

        hmonitors: list[int] = []
        MONITORENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)

        def _cb(hmon, _hdc, _rect, _lparam):
            if hmon:
                hmonitors.append(int(hmon))
            return True

        user32.EnumDisplayMonitors.argtypes = [wintypes.HDC, ctypes.c_void_p, MONITORENUMPROC, wintypes.LPARAM]
        user32.EnumDisplayMonitors.restype = wintypes.BOOL
        user32.EnumDisplayMonitors(None, None, MONITORENUMPROC(_cb), 0)
        if not hmonitors:
            hmon = user32.MonitorFromWindow(user32.GetDesktopWindow(), 1)
            if hmon:
                hmonitors.append(int(hmon))
        return dxva2, PHYSICAL_MONITOR, hmonitors

    def _set_brightness_dxva2(self, lvl: int) -> bool:
        try:
            import ctypes
            from ctypes import wintypes

            dxva2, PHYSICAL_MONITOR, hmonitors = self._win_dxva2_handles()
            ok = False
            for hmon in hmonitors:
                count = wintypes.DWORD(0)
                if not dxva2.GetNumberOfPhysicalMonitorsFromHMONITOR(wintypes.HMONITOR(hmon), ctypes.byref(count)) or count.value == 0:
                    continue
                arr = (PHYSICAL_MONITOR * count.value)()
                if not dxva2.GetPhysicalMonitorsFromHMONITOR(wintypes.HMONITOR(hmon), count.value, arr):
                    continue
                try:
                    for i in range(count.value):
                        lo, cur, hi = wintypes.DWORD(0), wintypes.DWORD(0), wintypes.DWORD(100)
                        if dxva2.GetMonitorBrightness(arr[i].hPhysicalMonitor, ctypes.byref(lo), ctypes.byref(cur), ctypes.byref(hi)):
                            target = int(round(int(lo.value) + (int(hi.value) - int(lo.value)) * (lvl / 100.0)))
                        else:
                            target = lvl
                        if dxva2.SetMonitorBrightness(arr[i].hPhysicalMonitor, wintypes.DWORD(target)):
                            ok = True
                finally:
                    dxva2.DestroyPhysicalMonitors(count.value, arr)
            return ok
        except Exception:
            return False

    @staticmethod
    def _set_brightness_gamma(lvl: int) -> bool:
        """Software GDI gamma-ramp fallback when neither DDC/CI nor WMI is supported."""
        try:
            import ctypes
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            gdi32 = ctypes.windll.gdi32
            user32.GetDC.argtypes = [wintypes.HWND]
            user32.GetDC.restype = wintypes.HDC
            user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
            gdi32.SetDeviceGammaRamp.argtypes = [wintypes.HDC, ctypes.c_void_p]
            gdi32.SetDeviceGammaRamp.restype = wintypes.BOOL

            # Keep minimum visible floor (30%) so screen never goes completely unreadable
            scale = 0.30 + 0.70 * (max(5, min(100, lvl)) / 100.0)
            ramp = (ctypes.c_uint16 * (3 * 256))()
            for i in range(256):
                val = min(65535, int(round(i * 257 * scale)))
                ramp[i] = val
                ramp[256 + i] = val
                ramp[512 + i] = val
            hdc = user32.GetDC(None)
            if not hdc:
                return False
            try:
                return bool(gdi32.SetDeviceGammaRamp(hdc, ctypes.byref(ramp)))
            finally:
                user32.ReleaseDC(None, hdc)
        except Exception:
            return False

    @staticmethod
    def _win_lcd_ioctl_get() -> int | None:
        """Fast (~2ms) native Win32 IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS on \\\\.\\LCD."""
        try:
            import ctypes
            from ctypes import wintypes

            class DISPLAY_BRIGHTNESS(ctypes.Structure):
                _fields_ = [
                    ("ucDisplayPolicy", ctypes.c_ubyte),
                    ("ucACBrightness", ctypes.c_ubyte),
                    ("ucDCBrightness", ctypes.c_ubyte),
                ]

            kernel32 = ctypes.windll.kernel32
            kernel32.CreateFileW.argtypes = [
                wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p,
                wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE,
            ]
            kernel32.CreateFileW.restype = wintypes.HANDLE
            kernel32.DeviceIoControl.argtypes = [
                wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD,
                ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p,
            ]
            kernel32.DeviceIoControl.restype = wintypes.BOOL
            kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

            GENERIC_READ = 0x80000000
            FILE_SHARE_READ_WRITE = 0x00000003
            OPEN_EXISTING = 3
            INVALID_HANDLE_VALUE = wintypes.HANDLE(-1).value
            IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS = 0x00230498

            h = kernel32.CreateFileW(r"\\.\LCD", GENERIC_READ, FILE_SHARE_READ_WRITE, None, OPEN_EXISTING, 0, None)
            if not h or h == INVALID_HANDLE_VALUE:
                return None
            try:
                out = DISPLAY_BRIGHTNESS()
                returned = wintypes.DWORD(0)
                ok = kernel32.DeviceIoControl(
                    h, IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS,
                    None, 0,
                    ctypes.byref(out), ctypes.sizeof(out),
                    ctypes.byref(returned), None,
                )
                if not ok:
                    return None
                # ucDisplayPolicy: 1 = AC, 2 = DC, 3 = Both
                val = int(out.ucDCBrightness) if out.ucDisplayPolicy == 2 else int(out.ucACBrightness)
                return max(0, min(100, val))
            finally:
                kernel32.CloseHandle(h)
        except Exception:
            return None

    @staticmethod
    def _set_brightness_wmi_lcd(lvl: int) -> bool:
        """Set internal laptop panel brightness via native Win32 LCD IOCTL, falling back to typed PowerShell WMI."""
        # 1. Fast native Win32 IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS (~2ms, no PowerShell)
        try:
            import ctypes
            from ctypes import wintypes

            class DISPLAY_BRIGHTNESS(ctypes.Structure):
                _fields_ = [
                    ("ucDisplayPolicy", ctypes.c_ubyte),
                    ("ucACBrightness", ctypes.c_ubyte),
                    ("ucDCBrightness", ctypes.c_ubyte),
                ]

            kernel32 = ctypes.windll.kernel32
            kernel32.CreateFileW.argtypes = [
                wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p,
                wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE,
            ]
            kernel32.CreateFileW.restype = wintypes.HANDLE
            kernel32.DeviceIoControl.argtypes = [
                wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD,
                ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p,
            ]
            kernel32.DeviceIoControl.restype = wintypes.BOOL
            kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

            GENERIC_READ_WRITE = 0xC0000000
            FILE_SHARE_READ_WRITE = 0x00000003
            OPEN_EXISTING = 3
            INVALID_HANDLE_VALUE = wintypes.HANDLE(-1).value
            IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS = 0x0023049C

            h = kernel32.CreateFileW(r"\\.\LCD", GENERIC_READ_WRITE, FILE_SHARE_READ_WRITE, None, OPEN_EXISTING, 0, None)
            if h and h != INVALID_HANDLE_VALUE:
                try:
                    # 3 = DISPLAYPOLICY_BOTH (applies on both AC and battery)
                    db = DISPLAY_BRIGHTNESS(3, lvl, lvl)
                    returned = wintypes.DWORD(0)
                    if kernel32.DeviceIoControl(
                        h, IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS,
                        ctypes.byref(db), ctypes.sizeof(db),
                        None, 0, ctypes.byref(returned), None,
                    ):
                        return True
                finally:
                    kernel32.CloseHandle(h)
        except Exception:
            pass

        # 2. Typed PowerShell WMI fallback ([uint32] Timeout and [byte] Brightness)
        win_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        ps_script = (
            "try { "
            "$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop; "
            "if (-not $m) { exit 1 }; "
            f"$m | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{{Timeout=[uint32]1;Brightness=[byte]{lvl}}} -ErrorAction Stop | Out-Null; "
            "exit 0 "
            "} catch { "
            "try { "
            "$w = Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods -ErrorAction Stop; "
            "if (-not $w) { exit 1 }; "
            f"$w | ForEach-Object {{ $_.WmiSetBrightness(1, {lvl}) }}; "
            "exit 0 "
            "} catch { exit 1 } }"
        )
        cmd = ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_script]
        try:
            res = subprocess.run(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=8,
                creationflags=win_flags,
            )
            return res.returncode == 0
        except (OSError, subprocess.SubprocessError):
            return False

    def _read_win_brightness(self) -> int | None:
        """Read exact Windows screen brightness (0..100) via LCD IOCTL, Dxva2, or WMI (cached 4s)."""
        if self.dry_run:
            return getattr(self, "_brightness", 70)
        if SYSTEM != "Windows":
            return getattr(self, "_brightness", None)
        if getattr(self, "_brightness_mode", None) == "gamma":
            return getattr(self, "_brightness", None)
        now = time.monotonic()
        cached_val = getattr(self, "_brightness_cache_val", None)
        cached_at = getattr(self, "_brightness_cache_at", 0.0)
        if cached_val is not None and (now - cached_at) < 4.0:
            return cached_val
        val: int | None = self._win_lcd_ioctl_get()
        # 2. Fast native 64-bit Win32 Dxva2 DDC/CI (~2ms on external monitors)
        if val is None:
            try:
                import ctypes
                from ctypes import wintypes

                dxva2, PHYSICAL_MONITOR, hmonitors = self._win_dxva2_handles()
                for hmon in hmonitors:
                    count = wintypes.DWORD(0)
                    if not dxva2.GetNumberOfPhysicalMonitorsFromHMONITOR(wintypes.HMONITOR(hmon), ctypes.byref(count)) or count.value == 0:
                        continue
                    arr = (PHYSICAL_MONITOR * count.value)()
                    if not dxva2.GetPhysicalMonitorsFromHMONITOR(wintypes.HMONITOR(hmon), count.value, arr):
                        continue
                    try:
                        lo, cur, hi = wintypes.DWORD(0), wintypes.DWORD(0), wintypes.DWORD(0)
                        if dxva2.GetMonitorBrightness(arr[0].hPhysicalMonitor, ctypes.byref(lo), ctypes.byref(cur), ctypes.byref(hi)):
                            span = max(1, int(hi.value) - int(lo.value))
                            val = max(0, min(100, int(round((int(cur.value) - int(lo.value)) * 100.0 / span))))
                            break
                    finally:
                        dxva2.DestroyPhysicalMonitors(count.value, arr)
            except Exception:
                pass
        # 3. Fallback: WMI WmiMonitorBrightness for laptop internal displays
        if val is None:
            try:
                kw: dict[str, Any] = {"capture_output": True, "text": True, "timeout": 4.0}
                if hasattr(subprocess, "CREATE_NO_WINDOW"):
                    kw["creationflags"] = subprocess.CREATE_NO_WINDOW
                res = subprocess.run(
                    [
                        "powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command",
                        "(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness",
                    ],
                    **kw,
                )
                out = (res.stdout or "").strip()
                if out.isdigit():
                    val = max(0, min(100, int(out)))
            except Exception:
                pass
        if val is not None:
            self._brightness = val
            self._brightness_cache_val = val
            self._brightness_cache_at = now
        return val if val is not None else getattr(self, "_brightness", None)

    def set_brightness(self, level: int) -> dict[str, Any]:
        lvl = max(5, min(100, int(level)))
        with self._lock:
            self._brightness = lvl
            self._brightness_cache_val = lvl
            self._brightness_cache_at = time.monotonic()
            seq = getattr(self, "_brightness_seq", 0) + 1
            self._brightness_seq = seq
            bright_lock = getattr(self, "_brightness_apply_lock", None)
            if bright_lock is None:
                bright_lock = threading.Lock()
                self._brightness_apply_lock = bright_lock
        if self.dry_run:
            return {"brightness": lvl, "supported": True}
        supported = False
        with bright_lock:
            if getattr(self, "_brightness_seq", 0) != seq:
                return {"brightness": getattr(self, "_brightness", lvl), "supported": True}
            if SYSTEM == "Windows":
                # Apply both internal laptop LCD (IOCTL/WMI) and external DDC/CI monitors
                lcd_ok = self._set_brightness_wmi_lcd(lvl)
                dxva_ok = self._set_brightness_dxva2(lvl)
                supported = lcd_ok or dxva_ok
                if supported:
                    self._brightness_mode = "hardware"
                else:
                    supported = self._set_brightness_gamma(lvl)
                    if supported:
                        self._brightness_mode = "gamma"
            elif SYSTEM == "Linux":
                if shutil.which("brightnessctl"):
                    supported = self._run_quiet(["brightnessctl", "set", f"{lvl}%"])
                elif shutil.which("light"):
                    supported = self._run_quiet(["light", "-S", str(lvl)])
                elif shutil.which("xrandr") and os.environ.get("DISPLAY"):
                    try:
                        out = subprocess.check_output(["xrandr", "--current"], text=True, stderr=subprocess.DEVNULL, timeout=3)
                        for line in out.splitlines():
                            if " connected" in line:
                                output_name = line.split()[0]
                                if self._run_quiet(["xrandr", "--output", output_name, "--brightness", f"{lvl / 100.0:.2f}"]):
                                    supported = True
                    except Exception:
                        pass
            elif SYSTEM == "Darwin":
                if shutil.which("brightness"):
                    supported = self._run_quiet(["brightness", f"{lvl / 100.0:.2f}"])
                else:
                    try:
                        import ctypes

                        ds = ctypes.cdll.LoadLibrary("/System/Library/PrivateFrameworks/DisplayServices.framework/DisplayServices")
                        cg = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
                        cg.CGMainDisplayID.restype = ctypes.c_uint32
                        ds.DisplayServicesSetBrightness.argtypes = [ctypes.c_uint32, ctypes.c_float]
                        ds.DisplayServicesSetBrightness.restype = ctypes.c_int
                        supported = ds.DisplayServicesSetBrightness(cg.CGMainDisplayID(), ctypes.c_float(lvl / 100.0)) == 0
                    except Exception:
                        supported = False
            self._brightness_cache_val = lvl
            self._brightness_cache_at = time.monotonic()
        return {"brightness": lvl, "supported": supported}

    # --- Open Windows / Task Switcher ---

    def list_windows(self) -> list[dict[str, Any]]:
        if self.dry_run:
            return [
                {"hwnd": 1001, "title": "Google Chrome"},
                {"hwnd": 1002, "title": "Visual Studio Code"},
                {"hwnd": 1003, "title": "Spotify"},
            ]
        if SYSTEM == "Linux":
            if shutil.which("wmctrl") and os.environ.get("DISPLAY"):
                try:
                    raw = subprocess.check_output(["wmctrl", "-l"], text=True, stderr=subprocess.DEVNULL, timeout=3)
                    out: list[dict[str, Any]] = []
                    for line in raw.splitlines():
                        parts = line.split(None, 3)
                        if len(parts) < 4:
                            continue
                        try:
                            wid = int(parts[0], 16)
                        except ValueError:
                            continue
                        title = parts[3].strip()
                        if title and title != "RemoteIt":
                            out.append({"hwnd": wid, "title": title})
                        if len(out) >= 20:
                            break
                    return out
                except Exception:
                    return []
            return []
        if SYSTEM != "Windows":
            return []
        import ctypes
        from ctypes import wintypes

        u32 = ctypes.windll.user32
        u32.IsWindowVisible.argtypes = [wintypes.HWND]
        u32.IsWindowVisible.restype = wintypes.BOOL
        u32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
        u32.GetWindowTextLengthW.restype = ctypes.c_int
        u32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        u32.GetWindowTextW.restype = ctypes.c_int

        results: list[dict[str, Any]] = []
        skip = {"", "Program Manager", "Settings", "Windows Input Experience", "RemoteIt"}

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def _cb(hwnd: int, _lparam: int) -> bool:
            if not u32.IsWindowVisible(hwnd):
                return True
            length = u32.GetWindowTextLengthW(hwnd)
            if length <= 0 or length > 200:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            u32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value.strip()
            if title and title not in skip:
                results.append({"hwnd": int(hwnd), "title": title})
            return len(results) < 20

        u32.EnumWindows(_cb, 0)
        return results

    def window_action(self, hwnd: int, action: str) -> dict[str, Any]:
        if action not in {"focus", "close"}:
            raise ValueError(f"Unsupported window action: {action}")
        if int(hwnd) <= 0:
            raise ValueError("Invalid window handle")
        if not self.dry_run:
            if SYSTEM == "Windows":
                import ctypes
                from ctypes import wintypes

                u32 = ctypes.windll.user32
                k32 = ctypes.windll.kernel32
                u32.IsIconic.argtypes = [wintypes.HWND]
                u32.IsIconic.restype = wintypes.BOOL
                u32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
                u32.ShowWindow.restype = wintypes.BOOL
                u32.SetForegroundWindow.argtypes = [wintypes.HWND]
                u32.SetForegroundWindow.restype = wintypes.BOOL
                u32.BringWindowToTop.argtypes = [wintypes.HWND]
                u32.BringWindowToTop.restype = wintypes.BOOL
                u32.GetForegroundWindow.restype = wintypes.HWND
                u32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
                u32.GetWindowThreadProcessId.restype = wintypes.DWORD
                u32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
                u32.AttachThreadInput.restype = wintypes.BOOL
                u32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
                u32.PostMessageW.restype = wintypes.BOOL
                k32.GetCurrentThreadId.restype = wintypes.DWORD

                target = wintypes.HWND(int(hwnd))
                if action == "focus":
                    if u32.IsIconic(target):
                        u32.ShowWindow(target, 9)  # SW_RESTORE only if minimized
                    fg = u32.GetForegroundWindow()
                    cur_tid = k32.GetCurrentThreadId()
                    fg_tid = u32.GetWindowThreadProcessId(fg, None) if fg else 0
                    attached = False
                    if fg_tid and fg_tid != cur_tid:
                        attached = bool(u32.AttachThreadInput(cur_tid, fg_tid, True))
                    try:
                        u32.BringWindowToTop(target)
                        u32.SetForegroundWindow(target)
                    finally:
                        if attached:
                            u32.AttachThreadInput(cur_tid, fg_tid, False)
                elif action == "close":
                    u32.PostMessageW(target, 0x0010, 0, 0)  # WM_CLOSE
            elif SYSTEM == "Linux" and shutil.which("wmctrl") and os.environ.get("DISPLAY"):
                wid = hex(int(hwnd))
                if action == "focus":
                    self._run_quiet(["wmctrl", "-i", "-a", wid])
                elif action == "close":
                    self._run_quiet(["wmctrl", "-i", "-c", wid])
        return {"hwnd": hwnd, "action": action, "executed": True}

    # --- 1-Click Scenes ---

    def _force_mute(self) -> None:
        """Idempotently mute system audio without toggling back to unmuted if already muted."""
        with self._lock:
            was_muted = self._muted
            self._muted = True
            vol = self._volume
        if self.dry_run:
            return
        if SYSTEM == "Windows":
            # Prefer pycaw IAudioEndpointVolume.SetMute(1) — strictly idempotent, never unmutes!
            did_init = False
            try:
                did_init = self._com_enter()
                endpoint = self._get_win_endpoint_volume()
                if endpoint is not None:
                    endpoint.SetMute(1, None)
                    return
            except Exception:
                pass
            finally:
                self._com_exit(did_init)
            if not was_muted:
                self._win_tap_key(0xAD, 1)
            return
        self._apply_os_volume(vol, True, action="set", prev_level=vol)

    def run_scene(self, scene: str) -> dict[str, Any]:
        if scene == "cinema":
            self.set_volume("set", value=75)
            self.set_brightness(35)
            self.open_url("https://www.youtube.com")
            return {"scene": "cinema", "label": "Cinema mode active"}
        if scene == "sleep":
            self.set_volume("set", value=20)
            self.set_brightness(15)
            self.schedule_power_timer("shutdown", 1800)
            return {"scene": "sleep", "label": "Sleep mode: 30m timer"}
        if scene == "panic":
            self._force_mute()
            try:
                if self.get_now_playing().get("playing"):
                    self.media_control("play_pause")
            except Exception:
                pass
            # Win+M minimizes all windows idempotently (unlike Win+D which toggles them back open!)
            self.keyboard_control(key="win+m")
            return {"scene": "panic", "label": "Muted, paused & hidden"}
        raise ValueError(f"Unknown scene: {scene}")

    # --- Now Playing (Spotify, YouTube, YouTube Music, VLC) ---

    def get_now_playing(self) -> dict[str, Any]:
        if self.dry_run:
            return {"playing": True, "source": "Spotify", "title": "Blinding Lights", "artist": "The Weeknd"}
        if SYSTEM != "Windows":
            return {"playing": False, "source": None, "title": "", "artist": ""}
        try:
            import ctypes
            from ctypes import wintypes
            import psutil  # type: ignore

            u32 = ctypes.windll.user32
            browsers = {"chrome.exe", "msedge.exe", "brave.exe", "opera.exe", "opera_gx.exe", "firefox.exe", "vivaldi.exe", "arc.exe"}
            candidates: list[tuple[int, dict[str, Any]]] = []

            @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
            def _cb(hwnd: int, _lp: int) -> bool:
                if not u32.IsWindowVisible(hwnd):
                    return True
                length = u32.GetWindowTextLengthW(hwnd)
                if length <= 0 or length > 300:
                    return True
                buf = ctypes.create_unicode_buffer(length + 1)
                u32.GetWindowTextW(hwnd, buf, length + 1)
                title = buf.value.strip()
                pid = wintypes.DWORD(0)
                u32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                try:
                    proc = psutil.Process(pid.value).name().lower()
                except Exception:
                    return True

                if proc == "spotify.exe":
                    if title not in {"Spotify", "Spotify Free", "Spotify Premium", "AngleHiddenWindow"} and " - " in title:
                        artist, track = title.split(" - ", 1)
                        candidates.append((1, {"playing": True, "source": "Spotify", "title": track.strip(), "artist": artist.strip()}))
                elif proc in browsers:
                    for marker, src, prio in ((" - YouTube Music", "YouTube Music", 2), (" - YouTube", "YouTube", 3), (" | Free Listening on SoundCloud", "SoundCloud", 4)):
                        idx = title.find(marker)
                        if idx > 0:
                            clean = title[:idx].strip()
                            # Strip leading notification count like "(2) "
                            clean = re.sub(r"^\(\d+\)\s*", "", clean)
                            if clean and clean.lower() not in {"youtube", "youtube music"}:
                                artist, track = ("", clean)
                                if " - " in clean:
                                    artist, track = [p.strip() for p in clean.split(" - ", 1)]
                                candidates.append((prio, {"playing": True, "source": src, "title": track, "artist": artist}))
                elif proc == "vlc.exe" and " - VLC media player" in title:
                    clean = title.replace(" - VLC media player", "").strip()
                    if clean:
                        candidates.append((5, {"playing": True, "source": "VLC", "title": clean, "artist": ""}))
                return True

            u32.EnumWindows(_cb, 0)
            if candidates:
                candidates.sort(key=lambda x: x[0])
                return candidates[0][1]
        except Exception:
            pass
        return {"playing": False, "source": None, "title": "", "artist": ""}

    # --- PowerPoint / Presenter ---

    def present_control(self, action: str) -> dict[str, Any]:
        mapping = {
            "next": "right",
            "prev": "left",
            "start": "f5",
            "current": "shift+f5",
            "exit": "esc",
            "black": "b",
            "white": "w",
        }
        if action not in mapping:
            raise ValueError(f"Unsupported presenter action: {action}")
        self.keyboard_control(key=mapping[action])
        return {"action": action, "key": mapping[action], "executed": True}

    # --- Live On-Screen Overlays (Laser, Beam Message, Screen Curtain) ---

    def set_overlay_handler(self, handler: Any) -> None:
        self._overlay_handler = handler

    def _emit_overlay(self, event: dict[str, Any]) -> None:
        fn = getattr(self, "_overlay_handler", None)
        if fn is not None:
            try:
                fn(event)
            except Exception:
                pass

    def beam_toast(self, message: str, duration: float = 5.0) -> dict[str, Any]:
        clean = str(message or "").strip()[:180]
        if not clean:
            raise ValueError("Message cannot be empty")
        dur = max(1.5, min(15.0, float(duration)))
        if not self.dry_run:
            self._emit_overlay({"kind": "toast", "message": clean, "duration": dur})
        return {"ok": True, "message": clean, "duration": dur}

    def set_laser(self, active: bool, x: float | None = None, y: float | None = None, color: str = "#FF3B5C") -> dict[str, Any]:
        if not re.match(r"^#[0-9a-fA-F]{6}$", str(color or "")):
            color = "#FF3B5C"
        if not self.dry_run:
            self._emit_overlay({"kind": "laser", "active": bool(active), "x": x, "y": y, "color": color})
        return {"ok": True, "active": bool(active)}

    def set_blackout(self, active: bool) -> dict[str, Any]:
        self._blackout = bool(active)
        if not self.dry_run:
            self._emit_overlay({"kind": "blackout", "active": self._blackout})
        return {"ok": True, "blackout": self._blackout}

    # --- Multi-Monitor Selection ---

    def _get_monitor_count(self) -> int:
        if self.dry_run:
            return 2
        if SYSTEM == "Windows":
            try:
                import ctypes

                return max(1, int(ctypes.windll.user32.GetSystemMetrics(80)))  # SM_CMONITORS
            except Exception:
                return 1
        try:
            import mss  # type: ignore

            with mss.mss() as sct:
                return max(1, len(sct.monitors) - 1)
        except Exception:
            return 1

    def _get_monitor_rect(self, index: int) -> tuple[int, int, int, int]:
        try:
            import mss  # type: ignore

            with mss.mss() as sct:
                mons = sct.monitors[1:]
                if mons:
                    m = mons[max(1, min(index, len(mons))) - 1]
                    return int(m["left"]), int(m["top"]), int(m["width"]), int(m["height"])
        except Exception:
            pass
        return 0, 0, 0, 0

    def list_monitors(self) -> list[dict[str, Any]]:
        if self.dry_run:
            return [
                {"index": 1, "name": "Monitor 1", "width": 1920, "height": 1080, "primary": True},
                {"index": 2, "name": "Monitor 2", "width": 1920, "height": 1080, "primary": False},
            ]
        try:
            import mss  # type: ignore

            with mss.mss() as sct:
                mons = sct.monitors[1:]
                return [
                    {
                        "index": i + 1,
                        "name": f"Monitor {i + 1}",
                        "width": int(m["width"]),
                        "height": int(m["height"]),
                        "primary": i == 0,
                    }
                    for i, m in enumerate(mons)
                ]
        except Exception:
            return [{"index": 1, "name": "Monitor 1", "width": 0, "height": 0, "primary": True}]

    def set_monitor(self, index: int) -> dict[str, Any]:
        mons = self.list_monitors()
        count = max(1, len(mons))
        idx = max(1, min(int(index), count))
        self._monitor_index = idx
        return {"ok": True, "index": idx, "count": count}

    # --- Per-App Volume Mixer (Windows pycaw & Linux PulseAudio/PipeWire) ---

    @staticmethod
    def _parse_pactl_mixer(raw: str) -> list[dict[str, Any]]:
        """Parse `pactl list sink-inputs` output into mixer entries."""
        items: list[dict[str, Any]] = []
        blocks = re.split(r"(?=Sink Input #\d+)", raw or "")
        for blk in blocks:
            m_id = re.search(r"Sink Input #(\d+)", blk)
            if not m_id:
                continue
            sid = int(m_id.group(1))
            m_name = re.search(r'application\.name\s*=\s*"([^"]+)"', blk)
            name = (m_name.group(1).strip() if m_name else f"App #{sid}")[:36]
            m_vol = re.search(r"Volume:.*?(\d+)%", blk)
            vol = max(0, min(100, int(m_vol.group(1)))) if m_vol else 100
            m_mute = re.search(r"Mute:\s*(yes|no)", blk, re.IGNORECASE)
            muted = bool(m_mute and m_mute.group(1).lower() == "yes")
            items.append({"pid": sid, "name": name, "volume": vol, "muted": muted})
        return sorted(items, key=lambda x: x["name"].lower())[:16]

    def get_mixer(self) -> list[dict[str, Any]]:
        if self.dry_run:
            return list(
                getattr(
                    self,
                    "_dry_mixer",
                    [
                        {"pid": 101, "name": "Spotify", "volume": 80, "muted": False},
                        {"pid": 102, "name": "Chrome", "volume": 65, "muted": False},
                        {"pid": 103, "name": "Discord", "volume": 100, "muted": True},
                    ],
                )
            )
        if SYSTEM == "Linux" and shutil.which("pactl"):
            try:
                raw = subprocess.check_output(["pactl", "list", "sink-inputs"], text=True, stderr=subprocess.DEVNULL, timeout=3)
                return self._parse_pactl_mixer(raw)
            except Exception:
                return []
        if SYSTEM != "Windows":
            return []
        try:
            from pycaw.pycaw import AudioUtilities  # type: ignore

            did_init = self._com_enter()
            try:
                sessions = AudioUtilities.GetAllSessions()
                seen: dict[int, dict[str, Any]] = {}
                for s in sessions:
                    if s.Process is None:
                        continue
                    pid = int(s.Process.pid)
                    raw_name = s.Process.name() or ""
                    if not raw_name or pid in seen:
                        continue
                    label = raw_name[:-4] if raw_name.lower().endswith(".exe") else raw_name
                    label = label[:1].upper() + label[1:]
                    vol_iface = s.SimpleAudioVolume
                    vol = int(round(float(vol_iface.GetMasterVolume()) * 100))
                    muted = bool(vol_iface.GetMute())
                    seen[pid] = {"pid": pid, "name": label, "volume": max(0, min(100, vol)), "muted": muted}
                return sorted(seen.values(), key=lambda x: x["name"].lower())[:16]
            finally:
                self._com_exit(did_init)
        except Exception:
            return []

    def set_app_volume(self, pid: int, volume: int | None = None, muted: bool | None = None) -> dict[str, Any]:
        target_pid = int(pid)
        if self.dry_run:
            items = self.get_mixer()
            for item in items:
                if item["pid"] == target_pid:
                    if volume is not None:
                        item["volume"] = max(0, min(100, int(volume)))
                    if muted is not None:
                        item["muted"] = bool(muted)
                    self._dry_mixer = items
                    return {"ok": True, **item}
            return {"ok": False, "detail": "App session not found"}
        if SYSTEM == "Linux" and shutil.which("pactl"):
            ok = True
            out_vol = max(0, min(100, int(volume))) if volume is not None else 100
            out_muted = bool(muted) if muted is not None else False
            if volume is not None:
                ok = self._run_sync(["pactl", "set-sink-input-volume", str(target_pid), f"{out_vol}%"]) and ok
            if muted is not None:
                ok = self._run_sync(["pactl", "set-sink-input-mute", str(target_pid), "1" if out_muted else "0"]) and ok
            return {"ok": ok, "pid": target_pid, "volume": out_vol, "muted": out_muted}
        if SYSTEM != "Windows":
            return {"ok": False, "detail": "Per-app mixer is supported on Windows and Linux (PulseAudio/PipeWire)"}
        try:
            from pycaw.pycaw import AudioUtilities  # type: ignore

            did_init = self._com_enter()
            try:
                found = False
                out_vol = 0
                out_muted = False
                for s in AudioUtilities.GetAllSessions():
                    if s.Process is not None and int(s.Process.pid) == target_pid:
                        vol_iface = s.SimpleAudioVolume
                        if volume is not None:
                            v = max(0, min(100, int(volume)))
                            vol_iface.SetMasterVolume(v / 100.0, None)
                        if muted is not None:
                            vol_iface.SetMute(1 if muted else 0, None)
                        out_vol = int(round(float(vol_iface.GetMasterVolume()) * 100))
                        out_muted = bool(vol_iface.GetMute())
                        found = True
                if not found:
                    return {"ok": False, "detail": "App session not found"}
                return {"ok": True, "pid": target_pid, "volume": out_vol, "muted": out_muted}
            finally:
                self._com_exit(did_init)
        except Exception as exc:
            return {"ok": False, "detail": str(exc)}

    # --- Audio Output Switcher (Windows pycaw / IPolicyConfig) ---

    def list_audio_devices(self) -> list[dict[str, Any]]:
        if self.dry_run:
            active_id = getattr(self, "_dry_audio_id", "dev-1")
            return [
                {"id": "dev-1", "name": "Speakers (Realtek)", "default": active_id == "dev-1"},
                {"id": "dev-2", "name": "Headphones (USB)", "default": active_id == "dev-2"},
            ]
        if SYSTEM != "Windows":
            return []
        try:
            from pycaw.constants import DEVICE_STATE, EDataFlow  # type: ignore
            from pycaw.pycaw import AudioUtilities  # type: ignore

            did_init = self._com_enter()
            try:
                default_id = ""
                try:
                    default_dev = AudioUtilities.GetSpeakers()
                    if default_dev is not None:
                        if callable(getattr(default_dev, "GetId", None)):
                            default_id = str(default_dev.GetId() or "")
                        else:
                            default_id = str(getattr(default_dev, "id", "") or "")
                except Exception:
                    pass
                devices: list[dict[str, Any]] = []
                for dev in AudioUtilities.GetAllDevices():
                    if getattr(dev, "state", None) != DEVICE_STATE.ACTIVE:
                        continue
                    data_flow = getattr(dev, "data_flow", None)
                    if data_flow is not None and data_flow != EDataFlow.eRender:
                        continue
                    dev_id = str(getattr(dev, "id", "") or "")
                    name = str(getattr(dev, "FriendlyName", "") or "").strip()
                    if dev_id and name:
                        devices.append({"id": dev_id, "name": name, "default": dev_id == default_id})
                return devices[:12]
            finally:
                self._com_exit(did_init)
        except Exception:
            return []

    def set_audio_device(self, device_id: str) -> dict[str, Any]:
        dev_id = str(device_id or "").strip()
        if not dev_id:
            raise ValueError("device_id is required")
        if self.dry_run:
            self._dry_audio_id = dev_id
            return {"ok": True, "id": dev_id}
        if SYSTEM != "Windows":
            return {"ok": False, "detail": "Audio switching is supported on Windows"}
        try:
            from ctypes import HRESULT, c_uint, c_void_p, c_wchar_p
            import comtypes  # type: ignore

            did_init = self._com_enter()
            try:
                CLSID_PolicyConfigClient = comtypes.GUID("{870af99c-171d-4f9e-af0d-e63df40c2bc9}")

                class IPolicyConfig(comtypes.IUnknown):
                    _iid_ = comtypes.GUID("{f8679f50-850a-41cf-9c72-430f290290c8}")
                    _methods_ = [
                        comtypes.COMMETHOD([], HRESULT, "GetMixFormat", (["in"], c_wchar_p, "pszDeviceName"), (["out"], c_void_p, "ppFormat")),
                        comtypes.COMMETHOD([], HRESULT, "GetDeviceFormat", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_uint, "bDefault"), (["out"], c_void_p, "ppFormat")),
                        comtypes.COMMETHOD([], HRESULT, "ResetDeviceFormat", (["in"], c_wchar_p, "pszDeviceName")),
                        comtypes.COMMETHOD([], HRESULT, "SetDeviceFormat", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_void_p, "pEndpointFormat"), (["in"], c_void_p, "mixFormat")),
                        comtypes.COMMETHOD([], HRESULT, "GetProcessingPeriod", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_uint, "bDefault"), (["out"], c_void_p, "pmftDefaultPeriod"), (["out"], c_void_p, "pmftMinimumPeriod")),
                        comtypes.COMMETHOD([], HRESULT, "SetProcessingPeriod", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_void_p, "pmftPeriod")),
                        comtypes.COMMETHOD([], HRESULT, "GetShareMode", (["in"], c_wchar_p, "pszDeviceName"), (["out"], c_void_p, "pMode")),
                        comtypes.COMMETHOD([], HRESULT, "SetShareMode", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_void_p, "mode")),
                        comtypes.COMMETHOD([], HRESULT, "GetPropertyValue", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_uint, "bFxStore"), (["in"], c_void_p, "key"), (["out"], c_void_p, "pv")),
                        comtypes.COMMETHOD([], HRESULT, "SetPropertyValue", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_uint, "bFxStore"), (["in"], c_void_p, "key"), (["in"], c_void_p, "pv")),
                        comtypes.COMMETHOD([], HRESULT, "SetDefaultEndpoint", (["in"], c_wchar_p, "pszDeviceName"), (["in"], c_uint, "role")),
                    ]

                pc = comtypes.CoCreateInstance(CLSID_PolicyConfigClient, interface=IPolicyConfig)
                for role in (0, 1, 2):  # eConsole, eMultimedia, eCommunications
                    pc.SetDefaultEndpoint(dev_id, role)
                return {"ok": True, "id": dev_id}
            finally:
                self._com_exit(did_init)
        except Exception as exc:
            return {"ok": False, "detail": f"Could not switch output: {exc}"}

    # --- Air Draw (Live On-Screen Annotation) ---

    def draw_control(
        self,
        action: str,
        x0: float = 0.0,
        y0: float = 0.0,
        x1: float = 0.0,
        y1: float = 0.0,
        color: str = "#76DCB4",
        width: int = 4,
    ) -> dict[str, Any]:
        if action not in {"stroke", "clear"}:
            raise ValueError(f"Unsupported draw action: {action}")
        if not re.match(r"^#[0-9a-fA-F]{6}$", str(color or "")):
            color = "#76DCB4"
        w = max(2, min(14, int(width)))
        if not self.dry_run:
            self._emit_overlay(
                {
                    "kind": "draw",
                    "action": action,
                    "x0": max(0.0, min(1.0, float(x0))),
                    "y0": max(0.0, min(1.0, float(y0))),
                    "x1": max(0.0, min(1.0, float(x1))),
                    "y1": max(0.0, min(1.0, float(y1))),
                    "color": color,
                    "width": w,
                }
            )
        return {"ok": True, "action": action}

    # --- On-Screen Pomodoro / Focus Timer ---

    def pomodoro_control(self, action: str, minutes: int = 25, label: str = "FOCUS") -> dict[str, Any]:
        if action not in {"start", "stop"}:
            raise ValueError(f"Unsupported pomodoro action: {action}")
        mins = max(1, min(180, int(minutes)))
        clean_label = re.sub(r"[^A-Za-z0-9 _-]", "", str(label or "FOCUS")).strip().upper()[:16] or "FOCUS"
        if action == "start":
            self._pomodoro = {"active": True, "minutes": mins, "label": clean_label, "ends_at": time.time() + mins * 60}
        else:
            self._pomodoro = None
        if not self.dry_run:
            self._emit_overlay({"kind": "pomodoro", "action": action, "minutes": mins, "label": clean_label})
        return {"ok": True, "action": action, "minutes": mins, "label": clean_label}

    # --- Reverse Drop (PC -> Phone File Sharing) ---

    def set_shared_file(self, filename: str, data_bytes: bytes | None = None, file_path: str | Path | None = None) -> dict[str, Any]:
        base = Path(filename or "file.bin").name
        safe = re.sub(r"[^A-Za-z0-9._ -]", "_", base).strip(" .") or "remoteit_file.bin"
        file_id = os.urandom(6).hex()
        p = Path(file_path) if file_path is not None else None
        if p is not None and p.is_file():
            size = p.stat().st_size
            raw_data = None
        else:
            raw_data = data_bytes or b""
            size = len(raw_data)
            p = None
        with self._lock:
            self._shared_file = {
                "id": file_id,
                "filename": safe,
                "size": size,
                "data": raw_data,
                "path": p,
            }
        return {"available": True, "id": file_id, "filename": safe, "size": size}

    def get_shared_file_meta(self) -> dict[str, Any]:
        with self._lock:
            sf = self._shared_file
            if not sf:
                return {"available": False, "id": None, "filename": None, "size": 0}
            return {"available": True, "id": sf["id"], "filename": sf["filename"], "size": sf["size"]}

    def get_shared_file_data(self) -> dict[str, Any] | None:
        with self._lock:
            sf = self._shared_file
            if not sf:
                return None
            p = sf.get("path")
            raw = p.read_bytes() if (p is not None and p.is_file()) else (sf.get("data") or b"")
            return {
                "id": sf["id"],
                "filename": sf["filename"],
                "size": len(raw),
                "data_base64": base64.b64encode(raw).decode("ascii"),
            }

    def get_shared_file_chunk(self, offset: int = 0, length: int = 4 * 1024 * 1024) -> dict[str, Any] | None:
        with self._lock:
            sf = self._shared_file
            if not sf:
                return None
            total_size = int(sf["size"])
            off = max(0, min(int(offset), total_size))
            req_len = max(1, min(int(length), 8 * 1024 * 1024))
            p = sf.get("path")
            if p is not None and p.is_file():
                with p.open("rb") as fh:
                    fh.seek(off)
                    chunk = fh.read(req_len)
            else:
                raw = sf.get("data") or b""
                chunk = raw[off : off + req_len]
            next_off = off + len(chunk)
            return {
                "id": sf["id"],
                "filename": sf["filename"],
                "size": total_size,
                "offset": off,
                "length": len(chunk),
                "eof": next_off >= total_size,
                "data_base64": base64.b64encode(chunk).decode("ascii"),
            }

    def clear_shared_file(self) -> dict[str, Any]:
        with self._lock:
            self._shared_file = None
        return {"ok": True, "available": False}

    # --- Full PC File Explorer ---

    @staticmethod
    def _validate_single_name(name: str, kind: str = "Name") -> str:
        cleaned = str(name or "").strip()
        if not cleaned or cleaned in {".", ".."}:
            raise ValueError(f"{kind} cannot be empty")
        if len(cleaned) > 180:
            raise ValueError(f"{kind} is too long")
        if "/" in cleaned or "\\" in cleaned or "\x00" in cleaned or any(ord(c) < 32 for c in cleaned):
            raise ValueError(f"{kind} contains invalid characters")
        return cleaned

    @staticmethod
    def _is_protected_path(target: Path) -> bool:
        try:
            resolved = target.resolve()
        except Exception:
            resolved = target
        if resolved == resolved.parent:
            return True  # Drive root (C:\) or POSIX /
        try:
            if resolved == Path.home().resolve():
                return True
        except Exception:
            pass
        norm = str(resolved).rstrip("\\/").lower()
        protected = {
            "c:\\windows", "c:\\program files", "c:\\program files (x86)", "c:\\users",
            "/bin", "/boot", "/dev", "/etc", "/home", "/lib", "/proc", "/root",
            "/sbin", "/sys", "/system", "/usr", "/users", "/var",
        }
        return norm in protected

    @staticmethod
    def _is_hidden_entry(entry: os.DirEntry[str]) -> bool:
        if entry.name.startswith("."):
            return True
        if SYSTEM == "Windows":
            try:
                st = entry.stat(follow_symlinks=False)
                attrs = getattr(st, "st_file_attributes", 0)
                if attrs & 0x2:  # FILE_ATTRIBUTE_HIDDEN
                    return True
            except OSError:
                pass
        return False

    def get_file_roots(self) -> dict[str, Any]:
        home = Path.home()
        shortcuts: list[dict[str, Any]] = []
        candidates = [
            ("Home", home),
            ("Desktop", home / "Desktop"),
            ("Downloads", home / "Downloads"),
            ("Documents", home / "Documents"),
            ("Pictures", home / "Pictures"),
            ("Videos", home / "Videos"),
            ("Music", home / "Music"),
        ]
        for label, p in candidates:
            try:
                if p.exists() and p.is_dir():
                    shortcuts.append({"name": label, "path": str(p)})
            except OSError:
                pass

        drives: list[dict[str, Any]] = []
        if SYSTEM == "Windows":
            try:
                import ctypes

                mask = ctypes.windll.kernel32.GetLogicalDrives()
                for idx in range(26):
                    if mask & (1 << idx):
                        letter = chr(65 + idx)
                        root_str = f"{letter}:\\"
                        free_b = 0
                        total_b = 0
                        try:
                            usage = shutil.disk_usage(root_str)
                            free_b = int(usage.free)
                            total_b = int(usage.total)
                        except OSError:
                            pass
                        drives.append({
                            "name": f"{letter}:",
                            "path": root_str,
                            "free": free_b,
                            "total": total_b,
                        })
            except Exception:
                drives.append({"name": "C:", "path": "C:\\", "free": 0, "total": 0})
        else:
            free_b, total_b = 0, 0
            try:
                usage = shutil.disk_usage("/")
                free_b, total_b = int(usage.free), int(usage.total)
            except OSError:
                pass
            drives.append({"name": "/", "path": "/", "free": free_b, "total": total_b})
            mount_bases = [Path("/Volumes")] if SYSTEM == "Darwin" else [Path("/mnt"), Path("/media")]
            for base in mount_bases:
                try:
                    if base.exists() and base.is_dir():
                        for child in sorted(base.iterdir(), key=lambda x: x.name.lower()):
                            if child.is_dir() and not child.name.startswith("."):
                                fb, tb = 0, 0
                                try:
                                    u = shutil.disk_usage(str(child))
                                    fb, tb = int(u.free), int(u.total)
                                except OSError:
                                    pass
                                drives.append({"name": child.name, "path": str(child), "free": fb, "total": tb})
                except OSError:
                    pass

        return {
            "os": SYSTEM,
            "sep": os.sep,
            "home": str(home),
            "shortcuts": shortcuts,
            "drives": drives,
        }

    def list_directory(
        self,
        path: str = "",
        query: str = "",
        show_hidden: bool = False,
        limit: int = 500,
    ) -> dict[str, Any]:
        raw_path = str(path or "").strip()
        if raw_path == "__roots__":
            roots = self.get_file_roots()
            items = [
                {
                    "name": d["name"],
                    "path": d["path"],
                    "is_dir": True,
                    "is_drive": True,
                    "size": d.get("total", 0),
                    "free": d.get("free", 0),
                    "mtime": 0,
                    "ext": "",
                }
                for d in roots["drives"]
            ]
            return {
                "path": "__roots__",
                "parent": "",
                "is_root": True,
                "sep": os.sep,
                "total": len(items),
                "truncated": False,
                "items": items,
            }

        target = Path(raw_path).expanduser() if raw_path else Path.home()
        if not target.exists():
            raise KeyError(f"Path not found: {target}")
        if not target.is_dir():
            raise ValueError(f"Not a directory: {target}")

        q_low = str(query or "").strip().lower()
        max_items = max(20, min(int(limit or 500), 1000))
        entries: list[dict[str, Any]] = []
        try:
            with os.scandir(target) as it:
                for entry in it:
                    name = entry.name
                    if not show_hidden and self._is_hidden_entry(entry):
                        continue
                    if q_low and q_low not in name.lower():
                        continue
                    try:
                        is_dir = entry.is_dir(follow_symlinks=False)
                        st = entry.stat(follow_symlinks=False)
                        size = 0 if is_dir else int(st.st_size)
                        mtime = int(st.st_mtime)
                    except OSError:
                        continue
                    ext = "" if is_dir else Path(name).suffix.lower()
                    entries.append({
                        "name": name,
                        "path": entry.path,
                        "is_dir": is_dir,
                        "size": size,
                        "mtime": mtime,
                        "ext": ext,
                    })
        except PermissionError as exc:
            raise ValueError(f"Permission denied: {target}") from exc

        entries.sort(key=lambda e: (not e["is_dir"], e["name"].lower()))
        total = len(entries)
        truncated = total > max_items
        if truncated:
            entries = entries[:max_items]

        try:
            resolved = target.resolve()
        except Exception:
            resolved = target
        at_fs_root = resolved == resolved.parent
        if at_fs_root:
            parent_str = "__roots__" if SYSTEM == "Windows" else ""
        else:
            parent_str = str(resolved.parent)

        return {
            "path": str(resolved),
            "parent": parent_str,
            "is_root": at_fs_root and SYSTEM != "Windows",
            "sep": os.sep,
            "total": total,
            "truncated": truncated,
            "items": entries,
        }

    def read_file_chunk(
        self,
        path: str,
        offset: int = 0,
        length: int = 2 * 1024 * 1024,
    ) -> dict[str, Any]:
        raw_path = str(path or "").strip()
        if not raw_path:
            raise ValueError("Missing file path")
        target = Path(raw_path).expanduser()
        if not target.exists():
            raise KeyError(f"File not found: {target}")
        if not target.is_file():
            raise ValueError(f"Not a regular file: {target}")
        try:
            total_size = int(target.stat().st_size)
        except OSError as exc:
            raise ValueError(f"Cannot read file: {exc}") from exc

        off = max(0, min(int(offset), total_size))
        req_len = max(1, min(int(length), 8 * 1024 * 1024))
        try:
            with target.open("rb") as fh:
                fh.seek(off)
                chunk = fh.read(req_len)
        except PermissionError as exc:
            raise ValueError(f"Permission denied: {target.name}") from exc
        except OSError as exc:
            raise ValueError(f"Read failed: {exc}") from exc

        next_off = off + len(chunk)
        mime, _ = mimetypes.guess_type(target.name)
        return {
            "filename": target.name,
            "path": str(target),
            "size": total_size,
            "offset": off,
            "length": len(chunk),
            "eof": next_off >= total_size,
            "mime": mime or "application/octet-stream",
            "data_base64": base64.b64encode(chunk).decode("ascii"),
        }

    def open_file_path(self, path: str) -> dict[str, Any]:
        raw_path = str(path or "").strip()
        if not raw_path:
            raise ValueError("Missing path")
        target = Path(raw_path).expanduser()
        if not target.exists():
            raise KeyError(f"Path not found: {target}")
        if not self.dry_run:
            if SYSTEM == "Windows":
                os.startfile(str(target))  # type: ignore[attr-defined]
            elif SYSTEM == "Darwin":
                self._run_quiet(["open", str(target)])
            else:
                self._run_quiet(["xdg-open", str(target)])
        return {"ok": True, "opened": True, "path": str(target), "name": target.name}

    def create_directory(self, parent_path: str, name: str) -> dict[str, Any]:
        raw_parent = str(parent_path or "").strip()
        if not raw_parent or raw_parent == "__roots__":
            raise ValueError("Cannot create folder at drives root")
        parent = Path(raw_parent).expanduser()
        if not parent.exists() or not parent.is_dir():
            raise KeyError(f"Parent folder not found: {parent}")
        safe_name = self._validate_single_name(name, "Folder name")
        dest = parent / safe_name
        if dest.exists():
            raise ValueError(f"Already exists: {safe_name}")
        if not self.dry_run:
            try:
                dest.mkdir(parents=False, exist_ok=False)
            except PermissionError as exc:
                raise ValueError(f"Permission denied: {parent}") from exc
        return {"ok": True, "path": str(dest), "name": safe_name}

    def rename_file_path(self, path: str, new_name: str) -> dict[str, Any]:
        raw_path = str(path or "").strip()
        if not raw_path:
            raise ValueError("Missing path")
        target = Path(raw_path).expanduser()
        if not target.exists():
            raise KeyError(f"Path not found: {target}")
        if self._is_protected_path(target):
            raise ValueError("Cannot rename a protected system or root folder")
        safe_name = self._validate_single_name(new_name, "New name")
        dest = target.parent / safe_name
        if dest.exists():
            raise ValueError(f"Already exists: {safe_name}")
        if not self.dry_run:
            try:
                target.rename(dest)
            except PermissionError as exc:
                raise ValueError(f"Permission denied: {target.name}") from exc
        return {"ok": True, "old_path": str(target), "path": str(dest), "name": safe_name}

    @staticmethod
    def _send_to_recycle_bin_win(path_str: str) -> bool:
        try:
            import ctypes
            from ctypes import wintypes

            class SHFILEOPSTRUCTW(ctypes.Structure):
                _fields_ = [
                    ("hwnd", wintypes.HWND),
                    ("wFunc", ctypes.c_uint),
                    ("pFrom", wintypes.LPCWSTR),
                    ("pTo", wintypes.LPCWSTR),
                    ("fFlags", ctypes.c_ushort),
                    ("fAnyOperationsAborted", wintypes.BOOL),
                    ("hNameMappings", ctypes.c_void_p),
                    ("lpszProgressTitle", wintypes.LPCWSTR),
                ]

            FO_DELETE = 3
            FOF_SILENT = 0x0004
            FOF_NOCONFIRMATION = 0x0010
            FOF_ALLOWUNDO = 0x0040
            FOF_NOERRORUI = 0x0400
            op = SHFILEOPSTRUCTW()
            op.wFunc = FO_DELETE
            op.pFrom = path_str + "\0\0"
            op.fFlags = FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI
            rc = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
            return rc == 0 and not op.fAnyOperationsAborted
        except Exception:
            return False

    def delete_file_path(self, path: str) -> dict[str, Any]:
        raw_path = str(path or "").strip()
        if not raw_path:
            raise ValueError("Missing path")
        target = Path(raw_path).expanduser()
        if not target.exists():
            raise KeyError(f"Path not found: {target}")
        if self._is_protected_path(target):
            raise ValueError("Cannot delete a protected system or root folder")
        trashed = False
        if not self.dry_run:
            if SYSTEM == "Windows":
                trashed = self._send_to_recycle_bin_win(str(target))
            elif SYSTEM == "Linux" and shutil.which("gio"):
                try:
                    r = subprocess.run(["gio", "trash", str(target)], capture_output=True, timeout=10)
                    trashed = r.returncode == 0
                except Exception:
                    trashed = False
            if not trashed and target.exists():
                try:
                    if target.is_dir():
                        shutil.rmtree(target)
                    else:
                        target.unlink()
                except PermissionError as exc:
                    raise ValueError(f"Permission denied: {target.name}") from exc
        return {"ok": True, "deleted": True, "trashed": trashed, "path": str(target), "name": target.name}

    # --- Wake-on-LAN ---

    def send_wol(self, mac: str) -> dict[str, Any]:
        cleaned = re.sub(r"[^0-9a-fA-F]", "", str(mac or ""))
        if len(cleaned) != 12:
            raise ValueError("Invalid MAC address (expected 12 hex digits, e.g. AA:BB:CC:DD:EE:FF)")
        formatted = ":".join(cleaned[i : i + 2] for i in range(0, 12, 2)).upper()
        packet = b"\xff" * 6 + bytes.fromhex(cleaned) * 16
        if not self.dry_run:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                sock.sendto(packet, ("255.255.255.255", 9))
        return {"ok": True, "mac": formatted, "bytes": len(packet)}

    # --- Deep Windows / OS System Controls ---

    def _open_uri(self, uri: str) -> bool:
        if self.dry_run:
            return True
        if SYSTEM == "Windows":
            if hasattr(os, "startfile"):
                try:
                    os.startfile(uri)  # type: ignore[attr-defined]
                    return True
                except OSError:
                    pass
            return self._run_quiet(["cmd", "/c", "start", "", uri])
        return False

    def system_action(self, action: str, state: str = "toggle") -> dict[str, Any]:
        act = str(action or "").strip().lower()
        st = str(state or "toggle").strip().lower()
        if st not in {"on", "off", "toggle", "open"}:
            st = "toggle"

        valid = {
            "battery_saver",
            "power_saver",
            "balanced",
            "high_performance",
            "dark_mode",
            "wifi",
            "bluetooth",
            "night_light",
            "do_not_disturb",
            "airplane_mode",
            "settings",
            "settings_wifi",
            "settings_bluetooth",
            "settings_battery",
            "settings_display",
            "settings_sound",
            "settings_apps",
            "settings_update",
            "empty_recycle_bin",
            "open_recycle_bin",
            "open_downloads",
            "open_documents",
            "open_desktop",
            "open_control_panel",
            "open_task_manager",
            "hibernate",
            "switch_audio_next",
        }
        if act not in valid:
            raise ValueError(f"Unsupported system action: {act}")

        if self.dry_run:
            return {"ok": True, "action": act, "state": st, "dry_run": True}

        if act == "switch_audio_next":
            devs = self.list_audio_devices()
            if len(devs) < 2:
                return {"ok": False, "action": act, "detail": "Only one audio output found"}
            cur_idx = next((i for i, d in enumerate(devs) if d.get("default")), 0)
            nxt = devs[(cur_idx + 1) % len(devs)]
            res = self.set_audio_device(nxt["id"])
            res["device_name"] = nxt["name"]
            return res

        if act == "hibernate":
            if SYSTEM == "Windows":
                self._run_quiet(["shutdown", "/h"])
            elif SYSTEM == "Linux":
                self._run_quiet(["systemctl", "hibernate"])
            else:
                self._run_quiet(["pmset", "sleepnow"])
            return {"ok": True, "action": act}

        if SYSTEM != "Windows":
            return self._system_action_unix(act, st)

        # --- Windows-native implementations ---
        if act in {"battery_saver", "power_saver"}:
            turn_on = st != "off"
            if turn_on:
                # Set Windows Energy Saver threshold to 100% on battery + switch to Power Saver plan
                self._run_sync(["powercfg", "/setdcvalueindex", "SCHEME_CURRENT", "SUB_ENERGYSAVER", "ESBATTTHRESHOLD", "100"])
                self._run_sync(["powercfg", "/setactive", "SCHEME_CURRENT"])
                self._run_sync(["powercfg", "/setactive", "a1841308-3541-4fab-bc81-f71556f20b4a"])
            else:
                self._run_sync(["powercfg", "/setdcvalueindex", "SCHEME_CURRENT", "SUB_ENERGYSAVER", "ESBATTTHRESHOLD", "20"])
                self._run_sync(["powercfg", "/setactive", "381b4222-f694-41f0-9685-ff5bb260df2e"])
            return {"ok": True, "action": act, "state": "on" if turn_on else "off"}

        if act == "balanced":
            self._run_sync(["powercfg", "/setactive", "381b4222-f694-41f0-9685-ff5bb260df2e"])
            return {"ok": True, "action": act, "state": "on"}

        if act == "high_performance":
            self._run_sync(["powercfg", "/setactive", "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"])
            return {"ok": True, "action": act, "state": "on"}

        if act == "dark_mode":
            try:
                import winreg  # type: ignore

                key_path = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"
                with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_READ | winreg.KEY_WRITE) as key:
                    if st == "toggle":
                        try:
                            cur, _ = winreg.QueryValueEx(key, "AppsUseLightTheme")
                            light_val = 0 if int(cur) != 0 else 1
                        except OSError:
                            light_val = 0
                    else:
                        light_val = 0 if st == "on" else 1
                    winreg.SetValueEx(key, "AppsUseLightTheme", 0, winreg.REG_DWORD, light_val)
                    winreg.SetValueEx(key, "SystemUsesLightTheme", 0, winreg.REG_DWORD, light_val)
                # Broadcast WM_SETTINGCHANGE so Explorer/Taskbar updates immediately
                try:
                    import ctypes

                    ctypes.windll.user32.SendMessageTimeoutW(0xFFFF, 0x001A, 0, "ImmersiveColorSet", 0x0002, 1000, None)
                except Exception:
                    pass
                return {"ok": True, "action": act, "state": "on" if light_val == 0 else "off"}
            except Exception as exc:
                return {"ok": False, "action": act, "detail": str(exc)}

        if act == "empty_recycle_bin":
            try:
                import ctypes

                # SHERB_NOCONFIRMATION (1) | SHERB_NOPROGRESSUI (2) | SHERB_NOSOUND (4) = 7
                ctypes.windll.shell32.SHEmptyRecycleBinW(None, None, 0x0007)
                return {"ok": True, "action": act}
            except Exception as exc:
                return {"ok": False, "action": act, "detail": str(exc)}

        if act == "wifi":
            if st in {"on", "off"}:
                arg = "enabled" if st == "on" else "disabled"
                iface = "Wi-Fi"
                try:
                    kw: dict[str, Any] = {"capture_output": True, "text": True, "timeout": 3}
                    if hasattr(subprocess, "CREATE_NO_WINDOW"):
                        kw["creationflags"] = subprocess.CREATE_NO_WINDOW
                    out = subprocess.run(["netsh", "wlan", "show", "interfaces"], **kw)
                    for line in (out.stdout or "").splitlines():
                        m = re.match(r"^\s*Name\s*:\s*(.+)$", line, re.IGNORECASE)
                        if m:
                            iface = m.group(1).strip()
                            break
                except Exception:
                    pass
                if not self._run_sync(["netsh", "interface", "set", "interface", iface, arg]):
                    self._open_uri("ms-settings:network-wifi")
            else:
                self._open_uri("ms-settings:network-wifi")
            return {"ok": True, "action": act, "state": st}

        if act == "bluetooth":
            if st in {"on", "off"}:
                target = "On" if st == "on" else "Off"
                ps = (
                    "Add-Type -AssemblyName System.Runtime.WindowsRuntime; "
                    "$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]; "
                    "Function Await($WinRtTask, $ResultType) { $m = $asTask.MakeGenericMethod($ResultType); $t = $m.Invoke($null, @($WinRtTask)); $t.Wait(-1) | Out-Null; $t.Result }; "
                    "[Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null; "
                    "[Windows.Devices.Radios.RadioAccessStatus,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null; "
                    "[Windows.Devices.Radios.RadioState,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null; "
                    "Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null; "
                    "$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]); "
                    "$bt = $radios | ? { $_.Kind -eq 'Bluetooth' }; "
                    f"if ($bt) {{ Await ($bt.SetStateAsync('{target}')) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null }}"
                )
                self._run_quiet(["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps])
            else:
                self._open_uri("ms-settings:bluetooth")
            return {"ok": True, "action": act, "state": st}

        uri_map = {
            "night_light": "ms-settings:nightlight",
            "do_not_disturb": "ms-settings:quiethours",
            "airplane_mode": "ms-settings:network-airplanemode",
            "settings": "ms-settings:",
            "settings_wifi": "ms-settings:network-wifi",
            "settings_bluetooth": "ms-settings:bluetooth",
            "settings_battery": "ms-settings:powersleep",
            "settings_display": "ms-settings:display",
            "settings_sound": "ms-settings:sound",
            "settings_apps": "ms-settings:appsfeatures",
            "settings_update": "ms-settings:windowsupdate",
        }
        if act in uri_map:
            self._open_uri(uri_map[act])
            return {"ok": True, "action": act}

        cmd_map = {
            "open_recycle_bin": ["explorer", "shell:RecycleBinFolder"],
            "open_downloads": ["explorer", "shell:Downloads"],
            "open_documents": ["explorer", "shell:Personal"],
            "open_desktop": ["explorer", "shell:Desktop"],
            "open_control_panel": ["control"],
            "open_task_manager": ["taskmgr"],
        }
        if act in cmd_map:
            self._run_quiet(cmd_map[act])
            return {"ok": True, "action": act}

        return {"ok": False, "action": act}

    def _system_action_unix(self, act: str, st: str) -> dict[str, Any]:
        """Linux & macOS implementations for system_action commands."""
        opener = "open" if SYSTEM == "Darwin" else "xdg-open"
        folder_map = {
            "open_downloads": Path.home() / "Downloads",
            "open_documents": Path.home() / "Documents",
            "open_desktop": Path.home() / "Desktop",
        }
        if act in folder_map:
            target = folder_map[act]
            target.mkdir(parents=True, exist_ok=True)
            self._run_quiet([opener, str(target)])
            return {"ok": True, "action": act}

        if act == "dark_mode":
            if SYSTEM == "Darwin":
                if st == "toggle":
                    script = 'tell app "System Events" to tell appearance preferences to set dark mode to not dark mode'
                else:
                    val = "true" if st == "on" else "false"
                    script = f'tell app "System Events" to tell appearance preferences to set dark mode to {val}'
                ok = self._run_sync(["osascript", "-e", script])
                return {"ok": ok, "action": act, "state": st}
            if shutil.which("gsettings"):
                if st == "toggle":
                    try:
                        cur = subprocess.check_output(
                            ["gsettings", "get", "org.gnome.desktop.interface", "color-scheme"],
                            text=True, stderr=subprocess.DEVNULL, timeout=3,
                        ).strip()
                        scheme = "default" if "dark" in cur else "prefer-dark"
                    except Exception:
                        scheme = "prefer-dark"
                else:
                    scheme = "prefer-dark" if st == "on" else "default"
                ok = self._run_sync(["gsettings", "set", "org.gnome.desktop.interface", "color-scheme", scheme])
                return {"ok": ok, "action": act, "state": "on" if scheme == "prefer-dark" else "off"}
            return {"ok": False, "action": act, "detail": "gsettings not available on this Linux desktop"}

        if act == "wifi":
            if SYSTEM == "Linux" and shutil.which("nmcli"):
                if st in {"on", "off"}:
                    ok = self._run_sync(["nmcli", "radio", "wifi", st])
                    return {"ok": ok, "action": act, "state": st}
            elif SYSTEM == "Darwin" and shutil.which("networksetup"):
                if st in {"on", "off"}:
                    ok = self._run_sync(["networksetup", "-setairportpower", "Wi-Fi", st])
                    return {"ok": ok, "action": act, "state": st}
            return {"ok": False, "action": act, "detail": f"Wi-Fi toggle not available on {SYSTEM}"}

        if act == "bluetooth":
            if SYSTEM == "Linux" and shutil.which("bluetoothctl"):
                if st in {"on", "off"}:
                    ok = self._run_sync(["bluetoothctl", "power", st])
                    return {"ok": ok, "action": act, "state": st}
            elif SYSTEM == "Darwin" and shutil.which("blueutil"):
                if st in {"on", "off"}:
                    ok = self._run_sync(["blueutil", "--power", "1" if st == "on" else "0"])
                    return {"ok": ok, "action": act, "state": st}
            return {"ok": False, "action": act, "detail": f"Bluetooth toggle not available on {SYSTEM}"}

        if act == "empty_recycle_bin":
            if SYSTEM == "Darwin":
                ok = self._run_sync(["osascript", "-e", 'tell application "Finder" to empty trash'])
                return {"ok": ok, "action": act}
            if shutil.which("gio"):
                ok = self._run_sync(["gio", "trash", "--empty"])
                return {"ok": ok, "action": act}
            return {"ok": False, "action": act, "detail": "Trash utility not available"}

        if act.startswith("settings") or act == "open_control_panel":
            if SYSTEM == "Darwin":
                self._run_quiet(["open", "x-apple.systempreferences:"])
                return {"ok": True, "action": act}
            if shutil.which("gnome-control-center"):
                self._run_quiet(["gnome-control-center"])
                return {"ok": True, "action": act}
            return {"ok": False, "action": act, "detail": "Settings app not found"}

        if act == "open_task_manager":
            if SYSTEM == "Darwin":
                self._run_quiet(["open", "-a", "Activity Monitor"])
                return {"ok": True, "action": act}
            for mon in ("gnome-system-monitor", "plasma-systemmonitor", "xfce4-taskmanager"):
                if shutil.which(mon):
                    self._run_quiet([mon])
                    return {"ok": True, "action": act}
            return {"ok": False, "action": act, "detail": "System monitor not found"}

        return {"ok": False, "action": act, "detail": f"{act} is not supported on {SYSTEM}"}


