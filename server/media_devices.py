# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
"""Lightweight Virtual Webcam & Virtual Microphone engine for RemoteIt.

Design goals:
- Appear as REAL system devices in Windows (Discord, OBS, Zoom, Meet, Teams).
- Keep RemoteIt.exe small:
  - Virtual Camera: `pyvirtualcam` (UnityCapture DirectShow filter or OBS Virtual Camera)
    + `Pillow` (already bundled, uses libjpeg-turbo) for fast 1080p JPEG decoding.
  - Virtual Microphone: ZERO external audio packages on Windows — uses built-in
    `winmm.dll` waveOut API via `ctypes` to stream low-latency 48kHz 16-bit PCM
    directly into VB-Audio Virtual Cable (`CABLE Input`) or VoiceMeeter.
"""

from __future__ import annotations

import ctypes
import io
import os
from pathlib import Path
import platform
import queue
import struct
import subprocess
import threading
import time
import urllib.request
from typing import Any

IS_WINDOWS = platform.system() == "Windows"

# Virtual audio cable name patterns (ordered by preference)
_VIRTUAL_CABLE_PATTERNS = (
    "cable input",           # VB-Audio Virtual Cable (most common)
    "vb-audio virtual",
    "voicemeeter input",
    "voicemeeter aux input",
    "virtual audio cable",
    "line 1 (virtual",
    "blackhole",             # macOS
)

# Official UnityCapture release DLLs (lightweight ~100 KB DirectShow filter)
UNITY_CAPTURE_DLL_64_URL = (
    "https://github.com/schellingb/UnityCapture/raw/master/Install/UnityCaptureFilter64.dll"
)
UNITY_CAPTURE_DLL_32_URL = (
    "https://github.com/schellingb/UnityCapture/raw/master/Install/UnityCaptureFilter32.dll"
)
VB_CABLE_DOWNLOAD_URL = "https://vb-audio.com/Cable/"


# ---------------------------------------------------------------------------
# Zero-dependency Windows winmm.dll waveOut Virtual Mic streamer
# ---------------------------------------------------------------------------

if IS_WINDOWS:
    _winmm = ctypes.windll.winmm

    WAVE_FORMAT_PCM = 1
    WAVE_MAPPER = 0xFFFFFFFF
    WHDR_DONE = 0x00000001
    WHDR_PREPARED = 0x00000002

    class _WAVEOUTCAPSW(ctypes.Structure):
        _fields_ = [
            ("wMid", ctypes.c_ushort),
            ("wPid", ctypes.c_ushort),
            ("vDriverVersion", ctypes.c_uint),
            ("szPname", ctypes.c_wchar * 32),
            ("dwFormats", ctypes.c_uint),
            ("wChannels", ctypes.c_ushort),
            ("wReserved1", ctypes.c_ushort),
            ("dwSupport", ctypes.c_uint),
        ]

    class _WAVEFORMATEX(ctypes.Structure):
        _fields_ = [
            ("wFormatTag", ctypes.c_ushort),
            ("nChannels", ctypes.c_ushort),
            ("nSamplesPerSec", ctypes.c_uint),
            ("nAvgBytesPerSec", ctypes.c_uint),
            ("nBlockAlign", ctypes.c_ushort),
            ("wBitsPerSample", ctypes.c_ushort),
            ("cbSize", ctypes.c_ushort),
        ]

    class _WAVEHDR(ctypes.Structure):
        _fields_ = [
            ("lpData", ctypes.c_char_p),
            ("dwBufferLength", ctypes.c_uint),
            ("dwBytesRecorded", ctypes.c_uint),
            ("dwUser", ctypes.c_void_p),
            ("dwFlags", ctypes.c_uint),
            ("dwLoops", ctypes.c_uint),
            ("lpNext", ctypes.c_void_p),
            ("reserved", ctypes.c_void_p),
        ]


def list_audio_output_devices() -> list[dict[str, Any]]:
    """Enumerate Windows waveOut devices (0 external deps)."""
    if not IS_WINDOWS:
        return []
    devices: list[dict[str, Any]] = []
    try:
        count = int(_winmm.waveOutGetNumDevs())
        for idx in range(count):
            caps = _WAVEOUTCAPSW()
            res = _winmm.waveOutGetDevCapsW(idx, ctypes.byref(caps), ctypes.sizeof(caps))
            if res == 0:
                name = str(caps.szPname or "").strip()
                lower = name.lower()
                is_virtual = any(pat in lower for pat in _VIRTUAL_CABLE_PATTERNS)
                devices.append({
                    "id": idx,
                    "name": name,
                    "channels": int(caps.wChannels),
                    "is_virtual": is_virtual,
                })
    except Exception:
        pass
    return devices


def find_best_virtual_mic_device(preferred_id: int | None = None) -> dict[str, Any] | None:
    """Find the best virtual audio cable output device (VB-Cable / VoiceMeeter)."""
    devices = list_audio_output_devices()
    if preferred_id is not None:
        for d in devices:
            if d["id"] == preferred_id:
                return d
    for pat in _VIRTUAL_CABLE_PATTERNS:
        for d in devices:
            if pat in d["name"].lower():
                return d
    return None


class _WinMMWaveOutPlayer:
    """Low-latency pooled waveOut PCM player using built-in winmm.dll."""

    def __init__(self, device_id: int, sample_rate: int = 48000, channels: int = 1) -> None:
        self.device_id = int(device_id)
        self.sample_rate = max(8000, min(96000, int(sample_rate)))
        self.channels = 2 if int(channels) >= 2 else 1
        self._hwave = ctypes.c_void_p()
        self._lock = threading.Lock()
        self._active_bufs: list[tuple[ctypes.Array[ctypes.c_char], _WAVEHDR]] = []
        self._closed = False

        if not IS_WINDOWS:
            raise RuntimeError("winmm waveOut is only supported on Windows")

        wfx = _WAVEFORMATEX()
        wfx.wFormatTag = WAVE_FORMAT_PCM
        wfx.nChannels = self.channels
        wfx.nSamplesPerSec = self.sample_rate
        wfx.wBitsPerSample = 16
        wfx.nBlockAlign = self.channels * 2
        wfx.nAvgBytesPerSec = self.sample_rate * wfx.nBlockAlign
        wfx.cbSize = 0

        res = _winmm.waveOutOpen(
            ctypes.byref(self._hwave),
            ctypes.c_uint(self.device_id),
            ctypes.byref(wfx),
            ctypes.c_void_p(0),
            ctypes.c_void_p(0),
            ctypes.c_uint(0),
        )
        if res != 0:
            raise RuntimeError(f"waveOutOpen failed with code {res}")

    def _reap_done(self) -> None:
        remaining: list[tuple[ctypes.Array[ctypes.c_char], _WAVEHDR]] = []
        for buf, hdr in self._active_bufs:
            if hdr.dwFlags & WHDR_DONE:
                try:
                    _winmm.waveOutUnprepareHeader(
                        self._hwave, ctypes.byref(hdr), ctypes.sizeof(hdr)
                    )
                except Exception:
                    pass
            else:
                remaining.append((buf, hdr))
        self._active_bufs = remaining

    def write(self, pcm_bytes: bytes) -> None:
        if not pcm_bytes or self._closed:
            return
        with self._lock:
            if self._closed:
                return
            self._reap_done()
            # Drop oldest if queue backs up (>12 chunks ~240-480ms) to keep low latency
            if len(self._active_bufs) >= 12:
                try:
                    _winmm.waveOutReset(self._hwave)
                except Exception:
                    pass
                self._reap_done()

            buf = ctypes.create_string_buffer(pcm_bytes, len(pcm_bytes))
            hdr = _WAVEHDR()
            hdr.lpData = ctypes.cast(buf, ctypes.c_char_p)
            hdr.dwBufferLength = len(pcm_bytes)
            hdr.dwFlags = 0

            res = _winmm.waveOutPrepareHeader(
                self._hwave, ctypes.byref(hdr), ctypes.sizeof(hdr)
            )
            if res != 0:
                return
            res = _winmm.waveOutWrite(
                self._hwave, ctypes.byref(hdr), ctypes.sizeof(hdr)
            )
            if res != 0:
                try:
                    _winmm.waveOutUnprepareHeader(
                        self._hwave, ctypes.byref(hdr), ctypes.sizeof(hdr)
                    )
                except Exception:
                    pass
                return
            self._active_bufs.append((buf, hdr))

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return
            self._closed = True
            try:
                _winmm.waveOutReset(self._hwave)
            except Exception:
                pass
            for _buf, hdr in self._active_bufs:
                try:
                    _winmm.waveOutUnprepareHeader(
                        self._hwave, ctypes.byref(hdr), ctypes.sizeof(hdr)
                    )
                except Exception:
                    pass
            self._active_bufs.clear()
            try:
                _winmm.waveOutClose(self._hwave)
            except Exception:
                pass


# ---------------------------------------------------------------------------
# Virtual Camera driver detection & 1-click UnityCapture installer
# ---------------------------------------------------------------------------

def detect_virtual_camera_drivers() -> dict[str, Any]:
    """Check whether pyvirtualcam + UnityCapture / OBS Virtual Camera are available."""
    has_pyvirtualcam = False
    has_numpy = False
    try:
        import pyvirtualcam  # type: ignore  # noqa: F401
        has_pyvirtualcam = True
    except Exception:
        pass
    try:
        import numpy  # type: ignore  # noqa: F401
        has_numpy = True
    except Exception:
        pass

    backends: list[str] = []
    if IS_WINDOWS:
        try:
            import winreg

            # Check DirectShow Video Capture Sources CLSID
            dshow_key = r"CLSID\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\Instance"
            for root_view in (0, getattr(winreg, "KEY_WOW64_32KEY", 0)):
                try:
                    with winreg.OpenKey(
                        winreg.HKEY_CLASSES_ROOT,
                        dshow_key,
                        0,
                        winreg.KEY_READ | root_view,
                    ) as key:
                        idx = 0
                        while True:
                            try:
                                sub_name = winreg.EnumKey(key, idx)
                                idx += 1
                            except OSError:
                                break
                            try:
                                with winreg.OpenKey(key, sub_name) as sk:
                                    friendly, _ = winreg.QueryValueEx(sk, "FriendlyName")
                                    fn_low = str(friendly).lower()
                                    if "unity" in fn_low and "unitycapture" not in backends:
                                        backends.append("unitycapture")
                                    elif "obs" in fn_low and "obs" not in backends:
                                        backends.append("obs")
                            except OSError:
                                continue
                except OSError:
                    continue

            # Also check OBS Virtual Camera DLL registration in CLSID directly
            if "obs" not in backends:
                try:
                    with winreg.OpenKey(
                        winreg.HKEY_CLASSES_ROOT,
                        r"CLSID\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}",
                    ):
                        backends.append("obs")
                except OSError:
                    pass
        except Exception:
            pass
    elif platform.system() == "Linux":
        if any(Path("/dev").glob("video*")):
            backends.append("v4l2loopback")
    elif platform.system() == "Darwin":
        backends.append("obs")

    return {
        "pyvirtualcam": has_pyvirtualcam,
        "numpy": has_numpy,
        "backends": backends,
        "driver_installed": len(backends) > 0,
        "ready": has_pyvirtualcam and has_numpy and len(backends) > 0,
    }


def install_unity_capture_driver() -> dict[str, Any]:
    """Download & register the lightweight UnityCapture DirectShow filter on Windows."""
    if not IS_WINDOWS:
        return {"ok": False, "detail": "UnityCapture installer is Windows-only."}

    driver_dir = Path(os.getenv("LOCALAPPDATA", str(Path.home()))) / "RemoteIt" / "drivers"
    driver_dir.mkdir(parents=True, exist_ok=True)
    dll64 = driver_dir / "UnityCaptureFilter64.dll"
    dll32 = driver_dir / "UnityCaptureFilter32.dll"

    try:
        if not dll64.is_file() or dll64.stat().st_size < 10_000:
            req = urllib.request.Request(
                UNITY_CAPTURE_DLL_64_URL,
                headers={"User-Agent": "RemoteIt/2.0"},
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                dll64.write_bytes(resp.read())
        if not dll32.is_file() or dll32.stat().st_size < 10_000:
            try:
                req32 = urllib.request.Request(
                    UNITY_CAPTURE_DLL_32_URL,
                    headers={"User-Agent": "RemoteIt/2.0"},
                )
                with urllib.request.urlopen(req32, timeout=20) as resp32:
                    dll32.write_bytes(resp32.read())
            except Exception:
                pass
    except Exception as exc:
        return {"ok": False, "detail": f"Driver download failed: {exc}"}

    # Register via elevated regsvr32 (prompts Windows UAC once)
    try:
        ps_cmd = (
            f'regsvr32 /s "{dll64}"; '
            + (f'if (Test-Path "{dll32}") {{ regsvr32 /s "{dll32}" }}' if dll32.is_file() else "")
        )
        ret = ctypes.windll.shell32.ShellExecuteW(
            None,
            "runas",
            "powershell.exe",
            f"-NoProfile -WindowStyle Hidden -Command {ps_cmd}",
            None,
            0,
        )
        if int(ret) <= 32:
            return {"ok": False, "detail": "Administrator permission was cancelled or denied."}
        # Give regsvr32 a moment to register
        time.sleep(1.6)
        status = detect_virtual_camera_drivers()
        return {
            "ok": status["driver_installed"],
            "drivers": status,
            "detail": (
                "RemoteIt Virtual Camera driver installed! Restart Discord/OBS if already open."
                if status["driver_installed"]
                else "Registration launched — approve the Windows UAC prompt if shown."
            ),
        }
    except Exception as exc:
        return {"ok": False, "detail": f"Driver registration failed: {exc}"}


# ---------------------------------------------------------------------------
# Unified PhoneMediaHub (Virtual Camera + Virtual Mic + Live Telemetry)
# ---------------------------------------------------------------------------

class PhoneMediaHub:
    """Receives video JPEG frames and audio PCM chunks from the phone and outputs
    them to real Windows Virtual Camera and Virtual Microphone devices."""

    def __init__(self, dry_run: bool = False) -> None:
        self.dry_run = dry_run
        self._lock = threading.RLock()

        # Video state
        self._cam_active = False
        self._cam_width = 1280
        self._cam_height = 720
        self._cam_fps = 30
        self._cam_backend: str | None = None
        self._cam_device_name: str = ""
        self._cam_error: str = ""
        self._cam_obj: Any = None
        self._video_queue: queue.Queue[bytes] = queue.Queue(maxsize=2)
        self._video_thread: threading.Thread | None = None
        self._video_stop = threading.Event()
        self._last_video_ts = 0.0
        self._video_frames_window = 0
        self._video_bytes_window = 0
        self._video_fps_actual = 0.0
        self._video_kbps = 0.0

        # Audio state
        self._mic_active = False
        self._mic_sample_rate = 48000
        self._mic_channels = 1
        self._mic_device_id: int | None = None
        self._mic_device_name: str = ""
        self._mic_error: str = ""
        self._mic_player: _WinMMWaveOutPlayer | None = None
        self._last_audio_ts = 0.0
        self._audio_bytes_window = 0
        self._audio_kbps = 0.0
        self._audio_level = 0.0  # 0.0 .. 1.0 RMS VU meter

        # Shared transport info ("usb" | "lan" | "wan")
        self._transport = "wan"
        self._stats_ts = time.monotonic()
        self._on_change: list[Any] = []

    def add_listener(self, cb: Any) -> None:
        self._on_change.append(cb)

    def _notify(self) -> None:
        for cb in list(self._on_change):
            try:
                cb(self.get_status())
            except Exception:
                pass

    def _tick_stats(self) -> None:
        now = time.monotonic()
        dt = now - self._stats_ts
        if dt >= 1.0:
            self._video_fps_actual = round(self._video_frames_window / dt, 1)
            self._video_kbps = round((self._video_bytes_window * 8) / (dt * 1000), 1)
            self._audio_kbps = round((self._audio_bytes_window * 8) / (dt * 1000), 1)
            self._video_frames_window = 0
            self._video_bytes_window = 0
            self._audio_bytes_window = 0
            self._stats_ts = now
        if self._cam_active and self._last_video_ts and (now - self._last_video_ts) > 5.0:
            self._video_fps_actual = 0.0
            self._video_kbps = 0.0
        if self._mic_active and self._last_audio_ts and (now - self._last_audio_ts) > 3.0:
            self._audio_level = 0.0
            self._audio_kbps = 0.0

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            self._tick_stats()
            cam_drivers = detect_virtual_camera_drivers()
            audio_devs = list_audio_output_devices()
            best_mic = find_best_virtual_mic_device(self._mic_device_id)
            return {
                "cam_active": self._cam_active,
                "cam_width": self._cam_width,
                "cam_height": self._cam_height,
                "cam_fps_target": self._cam_fps,
                "cam_fps": self._video_fps_actual,
                "cam_kbps": self._video_kbps,
                "cam_device": self._cam_device_name,
                "cam_error": self._cam_error,
                "cam_drivers": cam_drivers,
                "mic_active": self._mic_active,
                "mic_sample_rate": self._mic_sample_rate,
                "mic_channels": self._mic_channels,
                "mic_device": self._mic_device_name or (best_mic["name"] if best_mic else ""),
                "mic_device_id": self._mic_device_id if self._mic_device_id is not None else (best_mic["id"] if best_mic else None),
                "mic_driver_installed": best_mic is not None,
                "mic_kbps": self._audio_kbps,
                "mic_level": round(self._audio_level, 3),
                "mic_error": self._mic_error,
                "audio_devices": audio_devs,
                "transport": self._transport,
                "vb_cable_url": VB_CABLE_DOWNLOAD_URL,
            }

    def start(
        self,
        *,
        cam: bool = False,
        mic: bool = False,
        width: int = 1280,
        height: int = 720,
        fps: int = 30,
        backend: str | None = None,
        sample_rate: int = 48000,
        channels: int = 1,
        audio_device_id: int | None = None,
        transport: str = "wan",
    ) -> dict[str, Any]:
        with self._lock:
            self._transport = str(transport or "wan").lower()
            if cam:
                self._start_cam_locked(width=width, height=height, fps=fps, backend=backend)
            if mic:
                self._start_mic_locked(
                    sample_rate=sample_rate,
                    channels=channels,
                    audio_device_id=audio_device_id,
                )
        self._notify()
        return self.get_status()

    def stop(self, *, cam: bool = True, mic: bool = True) -> dict[str, Any]:
        with self._lock:
            if cam:
                self._stop_cam_locked()
            if mic:
                self._stop_mic_locked()
        self._notify()
        return self.get_status()

    def _start_cam_locked(
        self,
        *,
        width: int,
        height: int,
        fps: int,
        backend: str | None,
    ) -> None:
        width = max(320, min(1920, int(width)))
        height = max(240, min(1080, int(height)))
        fps = max(10, min(60, int(fps)))
        # Ensure even dimensions for DirectShow/OBS
        width -= width % 2
        height -= height % 2

        if (
            self._cam_active
            and self._cam_width == width
            and self._cam_height == height
            and self._cam_fps == fps
            and self._cam_backend == backend
        ):
            return

        self._stop_cam_locked()
        self._cam_width = width
        self._cam_height = height
        self._cam_fps = fps
        self._cam_backend = backend
        self._cam_error = ""

        if self.dry_run:
            self._cam_active = True
            self._cam_device_name = "RemoteIt Virtual Camera (Dry Run)"
            return

        try:
            import pyvirtualcam  # type: ignore
            import numpy as np  # type: ignore  # noqa: F401
        except ImportError as exc:
            self._cam_error = f"Virtual camera library missing: {exc}"
            self._cam_active = False
            return

        drivers = detect_virtual_camera_drivers()
        try_backends: list[str | None] = []
        if backend:
            try_backends.append(backend)
        for b in drivers.get("backends", []):
            if b not in try_backends:
                try_backends.append(b)
        if not try_backends:
            try_backends.append(None)

        last_err = ""
        cam_obj = None
        for b in try_backends:
            try:
                kwargs: dict[str, Any] = {
                    "width": width,
                    "height": height,
                    "fps": fps,
                    "fmt": pyvirtualcam.PixelFormat.RGB,
                }
                if b:
                    kwargs["backend"] = b
                cam_obj = pyvirtualcam.Camera(**kwargs)
                break
            except Exception as exc:
                last_err = str(exc)
                cam_obj = None

        if cam_obj is None:
            self._cam_error = (
                "No virtual camera driver found. Click 'Install Camera Driver' in RemoteIt Desktop "
                f"(or install OBS Virtual Camera). ({last_err})"
            )
            self._cam_active = False
            return

        self._cam_obj = cam_obj
        self._cam_device_name = str(getattr(cam_obj, "device", "RemoteIt Camera"))
        self._cam_active = True
        self._video_stop.clear()
        self._video_thread = threading.Thread(
            target=self._video_worker,
            name="remoteit-vcam-worker",
            daemon=True,
        )
        self._video_thread.start()

    def _stop_cam_locked(self) -> None:
        self._cam_active = False
        self._video_stop.set()
        while not self._video_queue.empty():
            try:
                self._video_queue.get_nowait()
            except queue.Empty:
                break
        t = self._video_thread
        self._video_thread = None
        if t is not None and t.is_alive() and t is not threading.current_thread():
            t.join(timeout=1.0)
        if self._cam_obj is not None:
            try:
                self._cam_obj.close()
            except Exception:
                pass
            self._cam_obj = None
        self._video_fps_actual = 0.0
        self._video_kbps = 0.0

    def _video_worker(self) -> None:
        import numpy as np  # type: ignore
        from PIL import Image  # type: ignore

        while not self._video_stop.is_set():
            try:
                jpeg_bytes = self._video_queue.get(timeout=0.25)
            except queue.Empty:
                continue
            cam = self._cam_obj
            if cam is None or self._video_stop.is_set():
                break
            try:
                with Image.open(io.BytesIO(jpeg_bytes)) as img:
                    rgb = img.convert("RGB")
                    if rgb.size != (self._cam_width, self._cam_height):
                        rgb = rgb.resize(
                            (self._cam_width, self._cam_height),
                            Image.Resampling.BILINEAR,
                        )
                    frame = np.asarray(rgb, dtype=np.uint8)
                cam.send(frame)
                self._last_video_ts = time.monotonic()
                self._video_frames_window += 1
                self._video_bytes_window += len(jpeg_bytes)
            except Exception as exc:
                self._cam_error = str(exc)

    def push_video_jpeg(self, jpeg_bytes: bytes, transport: str | None = None) -> bool:
        if not jpeg_bytes:
            return False
        if transport:
            self._transport = transport
        if not self._cam_active:
            return False
        if self.dry_run:
            self._last_video_ts = time.monotonic()
            self._video_frames_window += 1
            self._video_bytes_window += len(jpeg_bytes)
            return True
        # Latest-frame-wins so latency never accumulates
        while self._video_queue.full():
            try:
                self._video_queue.get_nowait()
            except queue.Empty:
                break
        try:
            self._video_queue.put_nowait(jpeg_bytes)
            return True
        except queue.Full:
            return False

    def _start_mic_locked(
        self,
        *,
        sample_rate: int,
        channels: int,
        audio_device_id: int | None,
    ) -> None:
        sr = max(8000, min(96000, int(sample_rate)))
        ch = 2 if int(channels) >= 2 else 1
        if (
            self._mic_active
            and self._mic_sample_rate == sr
            and self._mic_channels == ch
            and (audio_device_id is None or audio_device_id == self._mic_device_id)
        ):
            return

        self._stop_mic_locked()
        self._mic_sample_rate = sr
        self._mic_channels = ch
        self._mic_error = ""

        if self.dry_run:
            self._mic_active = True
            self._mic_device_name = "CABLE Input (Dry Run)"
            return

        if not IS_WINDOWS:
            self._mic_error = "Virtual Microphone auto-routing is currently Windows-only."
            self._mic_active = False
            return

        dev = find_best_virtual_mic_device(audio_device_id)
        if dev is None:
            self._mic_error = (
                "VB-Audio Virtual Cable not found. Install VB-Cable (free) so Windows "
                "exposes RemoteIt as a real microphone in Discord/OBS/Zoom."
            )
            self._mic_active = False
            return

        try:
            self._mic_player = _WinMMWaveOutPlayer(
                device_id=dev["id"],
                sample_rate=sr,
                channels=ch,
            )
            self._mic_device_id = dev["id"]
            self._mic_device_name = dev["name"]
            self._mic_active = True
        except Exception as exc:
            self._mic_error = f"Could not open virtual mic device '{dev['name']}': {exc}"
            self._mic_active = False

    def _stop_mic_locked(self) -> None:
        self._mic_active = False
        if self._mic_player is not None:
            try:
                self._mic_player.close()
            except Exception:
                pass
            self._mic_player = None
        self._audio_level = 0.0
        self._audio_kbps = 0.0

    def push_audio_pcm(
        self,
        pcm_bytes: bytes,
        *,
        sample_rate: int = 48000,
        channels: int = 1,
        transport: str | None = None,
    ) -> bool:
        if not pcm_bytes:
            return False
        if transport:
            self._transport = transport
        if not self._mic_active:
            return False

        # Compute quick RMS level for VU meter (sample every 8th int16)
        try:
            n_samples = len(pcm_bytes) // 2
            if n_samples > 0:
                step = max(1, n_samples // 128)
                acc = 0.0
                cnt = 0
                for off in range(0, n_samples * 2, step * 2):
                    val = struct.unpack_from("<h", pcm_bytes, off)[0] / 32768.0
                    acc += val * val
                    cnt += 1
                rms = (acc / max(1, cnt)) ** 0.5
                self._audio_level = min(1.0, rms * 2.4)
        except Exception:
            pass

        self._last_audio_ts = time.monotonic()
        self._audio_bytes_window += len(pcm_bytes)

        if self.dry_run:
            return True

        player = self._mic_player
        if player is None:
            return False
        if player.sample_rate != sample_rate or player.channels != (2 if channels >= 2 else 1):
            with self._lock:
                self._start_mic_locked(
                    sample_rate=sample_rate,
                    channels=channels,
                    audio_device_id=self._mic_device_id,
                )
                player = self._mic_player
        if player is not None:
            player.write(pcm_bytes)
            return True
        return False

    def shutdown(self) -> None:
        self.stop(cam=True, mic=True)
