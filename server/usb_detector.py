# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
"""Automatic USB Phone Detector & Tunnel Manager for RemoteIt.

Detects phones plugged into the PC via USB through three zero-bloat layers:
1. USB Tethering / RNDIS / Apple Mobile Device Ethernet (Android + iPhone, zero developer settings).
2. Android ADB auto-tunnel (`adb reverse tcp:<port> tcp:<port>`) when `adb` is present.
3. Windows USB Portable Device (WPD/MTP/Apple) detection so the desktop app immediately
   notifies the user when a phone is plugged in via USB even before tethering/ADB is enabled.
"""

from __future__ import annotations

import ipaddress
import os
from pathlib import Path
import platform
import shutil
import socket
import subprocess
import threading
import time
from typing import Any, Callable

try:
    import psutil  # type: ignore
except ImportError:
    psutil = None  # type: ignore

IS_WINDOWS = platform.system() == "Windows"

_USB_IFACE_KEYWORDS = (
    "rndis",
    "remote ndis",
    "usb ethernet",
    "apple mobile device",
    "iphone",
    "android",
    "usb0",
    "enx",
    "tether",
)

_USB_SUBNETS = (
    ipaddress.ip_network("192.168.42.0/24"),  # Classic Android USB Tethering
    ipaddress.ip_network("172.20.10.0/28"),   # Apple iPhone USB / Personal Hotspot
)


def _find_adb_binary() -> str | None:
    found = shutil.which("adb")
    if found:
        return found
    candidates: list[Path] = []
    if IS_WINDOWS:
        local = Path(os.getenv("LOCALAPPDATA", str(Path.home())))
        candidates.extend([
            local / "RemoteIt" / "adb" / "adb.exe",
            local / "Android" / "Sdk" / "platform-tools" / "adb.exe",
            Path("C:/platform-tools/adb.exe"),
        ])
    else:
        candidates.extend([
            Path.home() / "Android" / "Sdk" / "platform-tools" / "adb",
            Path("/usr/bin/adb"),
            Path("/usr/local/bin/adb"),
        ])
    for c in candidates:
        if c.is_file():
            return str(c)
    return None


def _run_quiet(cmd: list[str], timeout: float = 3.0) -> tuple[int, str]:
    kwargs: dict[str, Any] = {
        "capture_output": True,
        "text": True,
        "timeout": timeout,
    }
    if IS_WINDOWS:
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    try:
        proc = subprocess.run(cmd, **kwargs)
        return proc.returncode, (proc.stdout or "").strip()
    except Exception:
        return -1, ""


def detect_usb_tethering_interfaces() -> list[dict[str, str]]:
    """Find active USB tethering network interfaces (Android RNDIS / iPhone Apple Ethernet)."""
    found: list[dict[str, str]] = []
    if psutil is None:
        return found
    try:
        addrs = psutil.net_if_addrs()
        stats = psutil.net_if_stats()
    except Exception:
        return found

    for iface, addr_list in addrs.items():
        st = stats.get(iface)
        if st is not None and not st.isup:
            continue
        low = iface.lower()
        name_match = any(k in low for k in _USB_IFACE_KEYWORDS)
        for a in addr_list:
            if a.family != socket.AF_INET:
                continue
            ip_str = str(a.address or "")
            if not ip_str or ip_str.startswith("127.") or ip_str.startswith("169.254."):
                continue
            subnet_match = False
            try:
                ip_obj = ipaddress.ip_address(ip_str)
                subnet_match = any(ip_obj in net for net in _USB_SUBNETS)
            except Exception:
                pass
            if name_match or subnet_match:
                kind = "iphone_usb" if ("apple" in low or "iphone" in low or ip_str.startswith("172.20.10.")) else "android_rndis"
                found.append({
                    "interface": iface,
                    "ip": ip_str,
                    "kind": kind,
                })
                break
    return found


def detect_adb_devices(port: int, reversed_serials: set[str]) -> list[dict[str, Any]]:
    """Detect Android USB devices via ADB and automatically set up `adb reverse`."""
    adb = _find_adb_binary()
    if not adb:
        return []
    rc, out = _run_quiet([adb, "devices", "-l"], timeout=2.5)
    if rc != 0 or not out:
        return []

    devices: list[dict[str, Any]] = []
    active_serials: set[str] = set()
    for line in out.splitlines()[1:]:
        line = line.strip()
        if not line:
            continue
        parts = line.split()
        if len(parts) < 2:
            continue
        serial, state = parts[0], parts[1]
        if ":" in serial:
            # Skip wireless ADB devices; only USB devices
            continue
        model = serial
        for token in parts[2:]:
            if token.startswith("model:"):
                model = token.split(":", 1)[1].replace("_", " ")
                break
        active_serials.add(serial)
        tunneled = False
        if state == "device":
            if serial not in reversed_serials:
                rc_rev, _ = _run_quiet([adb, "-s", serial, "reverse", f"tcp:{port}", f"tcp:{port}"], timeout=2.5)
                if rc_rev == 0:
                    reversed_serials.add(serial)
                    tunneled = True
            else:
                tunneled = True
        devices.append({
            "serial": serial,
            "model": model,
            "state": state,
            "tunneled": tunneled,
        })

    # Prune disconnected serials
    for s in list(reversed_serials):
        if s not in active_serials:
            reversed_serials.discard(s)

    return devices


def detect_windows_usb_phones() -> list[str]:
    """Lightweight Windows registry check for currently plugged-in MTP/WPD/Apple USB phones."""
    if not IS_WINDOWS:
        return []
    phones: list[str] = []
    try:
        # Check active Portable Devices (WPD) via fast PowerShell Get-PnpDevice only when needed
        rc, out = _run_quiet(
            [
                "powershell.exe",
                "-NoProfile",
                "-Command",
                (
                    "Get-PnpDevice -Class WPD,Net -Status OK -ErrorAction SilentlyContinue | "
                    "Where-Object { $_.FriendlyName -match 'iPhone|iPad|Android|Galaxy|Pixel|Xiaomi|Redmi|POCO|OnePlus|Huawei|Samsung|Apple Mobile|RNDIS' } | "
                    "Select-Object -ExpandProperty FriendlyName"
                ),
            ],
            timeout=3.5,
        )
        if rc == 0 and out:
            for line in out.splitlines():
                name = line.strip()
                if name and name not in phones:
                    phones.append(name[:64])
    except Exception:
        pass
    return phones


class USBPhoneWatcher:
    """Background watcher that detects USB phones and prepares direct zero-latency URLs."""

    def __init__(
        self,
        *,
        port: int = 8765,
        get_pin: Callable[[], str] | None = None,
        on_change: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        self.port = int(port)
        self._get_pin = get_pin
        self._on_change = on_change
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._reversed_serials: set[str] = set()
        self._last_pnp_check = 0.0
        self._cached_pnp: list[str] = []
        self._state: dict[str, Any] = {
            "connected": False,
            "mode": "none",  # "adb" | "tethering" | "plugged" | "none"
            "device_name": "",
            "usb_ip": "",
            "usb_url": "",
            "adb_available": _find_adb_binary() is not None,
            "adb_devices": [],
            "tethering_interfaces": [],
            "usb_phones": [],
        }

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._loop,
            name="remoteit-usb-watcher",
            daemon=True,
        )
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            snap = dict(self._state)
        # Always inject current PIN into usb_url dynamically
        pin = self._get_pin() if self._get_pin else ""
        if snap["mode"] == "adb":
            snap["usb_url"] = f"http://127.0.0.1:{self.port}/remote?pin={pin}&usb=1&tab=cam"
        elif snap["mode"] == "tethering" and snap["usb_ip"]:
            snap["usb_url"] = f"http://{snap['usb_ip']}:{self.port}/remote?pin={pin}&usb=1&tab=cam"
        else:
            snap["usb_url"] = ""
        return snap

    def scan_once(self) -> dict[str, Any]:
        tether = detect_usb_tethering_interfaces()
        adb_devs = detect_adb_devices(self.port, self._reversed_serials)
        now = time.monotonic()
        if IS_WINDOWS and (now - self._last_pnp_check) >= 6.0:
            self._last_pnp_check = now
            self._cached_pnp = detect_windows_usb_phones()

        mode = "none"
        device_name = ""
        usb_ip = ""

        ready_adb = [d for d in adb_devs if d.get("tunneled")]
        if ready_adb:
            mode = "adb"
            device_name = str(ready_adb[0].get("model") or "Android USB")
            usb_ip = "127.0.0.1"
        elif tether:
            mode = "tethering"
            usb_ip = tether[0]["ip"]
            device_name = (
                "iPhone (USB)" if tether[0]["kind"] == "iphone_usb" else f"USB Phone ({tether[0]['interface']})"
            )
        elif adb_devs:
            mode = "plugged"
            device_name = str(adb_devs[0].get("model") or "Android USB (Authorize Debugging)")
        elif self._cached_pnp:
            mode = "plugged"
            device_name = self._cached_pnp[0]

        new_state = {
            "connected": mode in {"adb", "tethering", "plugged"},
            "ready": mode in {"adb", "tethering"},
            "mode": mode,
            "device_name": device_name,
            "usb_ip": usb_ip,
            "usb_url": "",
            "adb_available": _find_adb_binary() is not None,
            "adb_devices": adb_devs,
            "tethering_interfaces": tether,
            "usb_phones": list(self._cached_pnp),
        }

        changed = False
        with self._lock:
            prev_key = (
                self._state.get("mode"),
                self._state.get("device_name"),
                self._state.get("usb_ip"),
            )
            next_key = (new_state["mode"], new_state["device_name"], new_state["usb_ip"])
            self._state = new_state
            changed = prev_key != next_key

        snap = self.get_status()
        if changed and self._on_change is not None:
            try:
                self._on_change(snap)
            except Exception:
                pass
        return snap

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                self.scan_once()
            except Exception:
                pass
            self._stop.wait(2.5)
