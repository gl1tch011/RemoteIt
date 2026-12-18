"""Cross-platform OS control helpers for RemoteIt (Windows, macOS, Linux)."""

from __future__ import annotations

import io
import os
import platform
import shutil
import socket
import subprocess
import threading
import time
import urllib.parse
import webbrowser
from dataclasses import dataclass, field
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


def get_lan_ip() -> str:
    """Best-effort detection of the machine's primary LAN IPv4 address."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"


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
        self.apps = {app.id: app for app in DEFAULT_APPS}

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

    def _win_tap_key(self, vk_code: int, times: int = 1) -> None:
        """Send a virtual key press directly via Win32 user32.dll (~1ms vs ~600ms PowerShell)."""
        try:
            import ctypes  # type: ignore

            user32 = ctypes.windll.user32
            for _ in range(times):
                user32.keybd_event(vk_code, 0, 0, 0)
                user32.keybd_event(vk_code, 0, 2, 0)  # KEYEVENTF_KEYUP
        except Exception:
            pass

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
            # VK_VOLUME_MUTE=0xAD (173), VK_VOLUME_DOWN=0xAE (174), VK_VOLUME_UP=0xAF (175)
            # Each Windows key press changes volume by 2%.
            if action == "mute":
                self._win_tap_key(0xAD, 1)
            elif action == "up":
                delta = max(1, round(((level - (prev_level or 0)) or 10) / 2))
                self._win_tap_key(0xAF, delta)
            elif action == "down":
                delta = max(1, round((((prev_level or 0) - level) or 10) / 2))
                self._win_tap_key(0xAE, delta)
            else:
                self._win_tap_key(0xAE, 50)
                steps = round(level / 2)
                if steps > 0:
                    self._win_tap_key(0xAF, steps)
                if muted:
                    self._win_tap_key(0xAD, 1)

    def set_volume(self, action: str, value: int | None = None, step: int = 10) -> dict[str, Any]:
        with self._lock:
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
                codes = {"play_pause": 0xB3, "next": 0xB0, "prev": 0xB1}
                self._win_tap_key(codes[action], 1)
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
        cleaned = url.strip()
        if not cleaned:
            cleaned = "https://www.google.com"
        elif not cleaned.startswith(("http://", "https://")):
            if " " in cleaned or "." not in cleaned:
                cleaned = "https://www.google.com/search?q=" + urllib.parse.quote_plus(cleaned)
            else:
                cleaned = "https://" + cleaned
        if not self.dry_run:
            webbrowser.open(cleaned, new=2)
        return {"url": cleaned, "opened": True}

    def open_app(self, app_id: str) -> dict[str, Any]:
        app = self.apps.get(app_id)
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
                    self._run_quiet(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"])
                elif SYSTEM == "Darwin":
                    self._run_quiet(["pmset", "sleepnow"])
                else:
                    self._run_quiet(["systemctl", "suspend"])
            elif action == "lock":
                if SYSTEM == "Windows":
                    self._run_quiet(["rundll32.exe", "user32.dll,LockWorkStation"])
                elif SYSTEM == "Darwin":
                    self._run_quiet(["pmset", "displaysleepnow"])
                else:
                    self._run_quiet(["loginctl", "lock-session"])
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

        with self._lock:
            vol = self._volume
            muted = self._muted
            timer_info = self._timer_state.to_dict()

        return {
            "hostname": socket.gethostname(),
            "os": SYSTEM,
            "os_release": platform.release(),
            "ip": get_lan_ip(),
            "dry_run": self.dry_run,
            "uptime_seconds": int(time.time() - self._started_at),
            "cpu_percent": round(cpu_percent, 1),
            "memory_percent": round(memory_percent, 1),
            "battery_percent": battery_percent,
            "volume": vol,
            "muted": muted,
            "power_timer": timer_info,
        }

    def capture_screen_jpeg(self, max_width: int = 1280, quality: int = 65) -> bytes | None:
        """Capture primary monitor as JPEG bytes, or None if unavailable/headless."""
        if self.dry_run:
            return None
        try:
            import mss  # type: ignore
            from PIL import Image  # type: ignore

            with mss.mss() as sct:
                monitor = sct.monitors[1]
                shot = sct.grab(monitor)
                img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
                if img.width > max_width:
                    ratio = max_width / img.width
                    img = img.resize((max_width, int(img.height * ratio)))
                buf = io.BytesIO()
                img.save(buf, format="JPEG", quality=quality, optimize=True)
                return buf.getvalue()
        except Exception:
            return None
