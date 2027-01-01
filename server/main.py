# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
"""RemoteIt Desktop Agent — FastAPI server for remote PC control."""

from __future__ import annotations

import os
import secrets
import sys
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from relay_client import start_relay_thread
from system_control import SystemController, get_lan_ip

APP_VERSION = "1.4.0"
DEFAULT_RELAY_URL = "https://remoteit-relay.cloud.run"
active_pin = os.getenv("REMOTEIT_PIN") or f"{secrets.randbelow(1_000_000):06d}"

controller = SystemController()
request_logs: deque[dict[str, Any]] = deque(maxlen=150)
_logs_lock = threading.Lock()
_lan_fails: dict[str, tuple[int, float]] = {}
_lan_fails_lock = threading.Lock()
_LAN_MAX_FAILS = 10
_LAN_WINDOW_SEC = 60.0
_LAN_MAX_FAIL_IPS = 1000

app = FastAPI(
    title="RemoteIt Desktop Agent",
    version=APP_VERSION,
    description="Control your computer remotely from your phone.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$|^https://(www\.)?remoteit\.app$|^https://remoteit-relay\.cloud\.run$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-RemoteIt-Pin"],
)


def _format_code(code: str) -> str:
    return f"{code[:3]} {code[3:]}" if len(code) == 6 else code


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _check_lan_rate(ip: str) -> None:
    with _lan_fails_lock:
        entry = _lan_fails.get(ip)
        if not entry:
            return
        count, reset_at = entry
        if time.time() > reset_at:
            _lan_fails.pop(ip, None)
            return
    if count >= _LAN_MAX_FAILS:
        raise HTTPException(status_code=429, detail="Too many failed attempts. Wait a minute.")


def _record_lan_fail(ip: str) -> None:
    now = time.time()
    with _lan_fails_lock:
        if ip not in _lan_fails and len(_lan_fails) >= _LAN_MAX_FAIL_IPS:
            for k in [k for k, v in _lan_fails.items() if now > v[1]]:
                _lan_fails.pop(k, None)
            if len(_lan_fails) >= _LAN_MAX_FAIL_IPS:
                _lan_fails.pop(next(iter(_lan_fails)))
        entry = _lan_fails.get(ip)
        if not entry or now > entry[1]:
            _lan_fails[ip] = (1, now + _LAN_WINDOW_SEC)
        else:
            _lan_fails[ip] = (entry[0] + 1, entry[1])


@app.middleware("http")
async def log_requests(request: Request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    elapsed_ms = round((time.perf_counter() - start) * 1000, 1)
    if not request.url.path.startswith("/api/logs"):
        with _logs_lock:
            request_logs.appendleft(
                {
                    "id": f"{int(time.time() * 1000)}-{secrets.token_hex(2)}",
                    "timestamp": time.strftime("%H:%M:%S"),
                    "method": request.method,
                    "path": request.url.path,
                    "status": response.status_code,
                    "duration_ms": elapsed_ms,
                    "client": _client_ip(request),
                }
            )
    return response


def require_pin(request: Request, x_remoteit_pin: str | None = Header(default=None)) -> None:
    if not active_pin:
        raise HTTPException(status_code=503, detail="Pairing code not initialized")
    ip = _client_ip(request)
    _check_lan_rate(ip)
    submitted = (x_remoteit_pin or "").replace(" ", "").strip()
    if not secrets.compare_digest(submitted, active_pin):
        _record_lan_fail(ip)
        raise HTTPException(status_code=401, detail="Invalid or missing pairing code")
    _lan_fails.pop(ip, None)


# --- Schemas ---


class PairRequest(BaseModel):
    code: str = Field(min_length=4, max_length=12)
    device: str | None = Field(default=None, max_length=48)


on_lan_pair: Any = None


class VolumeRequest(BaseModel):
    action: Literal["up", "down", "mute", "set"]
    value: int | None = Field(default=None, ge=0, le=100)
    step: int = Field(default=10, ge=1, le=50)


class MediaRequest(BaseModel):
    action: Literal["play_pause", "next", "prev"]


class OpenUrlRequest(BaseModel):
    url: str = Field(default="https://www.google.com", max_length=2048)


class OpenAppRequest(BaseModel):
    app_id: str = Field(min_length=1, max_length=64)


class PowerRequest(BaseModel):
    action: Literal["lock", "sleep", "restart", "shutdown"]


class PowerTimerRequest(BaseModel):
    action: Literal["shutdown", "restart", "sleep"] = "shutdown"
    seconds: int = Field(ge=5, le=86400)


# --- Public Info ---


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True, "service": "RemoteIt", "version": APP_VERSION}


@app.post("/api/pair")
def pair_device(request: Request, body: PairRequest) -> dict[str, Any]:
    ip = _client_ip(request)
    _check_lan_rate(ip)
    submitted = body.code.replace(" ", "").strip()
    if not secrets.compare_digest(submitted, active_pin):
        _record_lan_fail(ip)
        raise HTTPException(status_code=401, detail="Incorrect pairing code")
    with _lan_fails_lock:
        _lan_fails.pop(ip, None)
    if callable(on_lan_pair):
        try:
            dev_name = (body.device or "").strip()[:48] or f"LAN ({ip})"
            on_lan_pair(dev_name)
        except Exception:
            pass
    info = controller.get_status()
    return {
        "paired": True,
        "hostname": info["hostname"],
        "os": info["os"],
        "version": APP_VERSION,
    }


on_pin_regenerate: Any = None


@app.post("/api/pair/regenerate", dependencies=[Depends(require_pin)])
def regenerate_pair_code() -> dict[str, Any]:
    global active_pin
    if callable(on_pin_regenerate):
        try:
            on_pin_regenerate()
            return {"code": active_pin, "formatted": _format_code(active_pin), "rotating": True}
        except Exception:
            pass
    active_pin = f"{secrets.randbelow(1_000_000):06d}"
    return {"code": active_pin, "formatted": _format_code(active_pin)}


# --- Protected Endpoints ---


@app.get("/api/status", dependencies=[Depends(require_pin)])
def status() -> dict[str, Any]:
    return controller.get_status()


@app.get("/api/apps", dependencies=[Depends(require_pin)])
def list_apps() -> dict[str, Any]:
    return {"apps": controller.list_apps()}


@app.get("/api/apps/installed", dependencies=[Depends(require_pin)])
def list_installed_apps(refresh: bool = False) -> dict[str, Any]:
    return {"apps": controller.list_installed_apps(refresh=refresh)}


@app.post("/api/volume", dependencies=[Depends(require_pin)])
def volume(body: VolumeRequest) -> dict[str, Any]:
    try:
        return controller.set_volume(body.action, value=body.value, step=body.step)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/media", dependencies=[Depends(require_pin)])
def media(body: MediaRequest) -> dict[str, Any]:
    try:
        return controller.media_control(body.action)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/open-url", dependencies=[Depends(require_pin)])
def open_url(body: OpenUrlRequest) -> dict[str, Any]:
    try:
        return controller.open_url(body.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/open-google", dependencies=[Depends(require_pin)])
def open_google(query: str | None = None) -> dict[str, Any]:
    try:
        return controller.open_url(query if query else "https://www.google.com")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/open-app", dependencies=[Depends(require_pin)])
def open_app(body: OpenAppRequest) -> dict[str, Any]:
    try:
        return controller.open_app(body.app_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/power", dependencies=[Depends(require_pin)])
def power(body: PowerRequest) -> dict[str, Any]:
    return controller.execute_power(body.action)


@app.get("/api/power/timer", dependencies=[Depends(require_pin)])
def get_timer() -> dict[str, Any]:
    return controller.get_power_timer()


@app.post("/api/power/timer", dependencies=[Depends(require_pin)])
def set_timer(body: PowerTimerRequest) -> dict[str, Any]:
    try:
        return controller.schedule_power_timer(body.action, body.seconds)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/power/timer", dependencies=[Depends(require_pin)])
def cancel_timer() -> dict[str, Any]:
    return controller.cancel_power_timer()


@app.get("/api/screen", dependencies=[Depends(require_pin)])
def screen_snapshot(q: str = "balanced") -> Response:
    mode = (q or "balanced").lower()
    if mode == "fast":
        mw, qual = 640, 38
    elif mode == "hd":
        mw, qual = 1440, 76
    else:
        mw, qual = 960, 52
    frame = controller.capture_screen_jpeg(max_width=mw, quality=qual)
    if frame is None:
        raise HTTPException(status_code=503, detail="Screen capture unavailable in this environment")
    return Response(content=frame, media_type="image/jpeg")


@app.get("/api/webcam", dependencies=[Depends(require_pin)])
def webcam_snapshot(index: int = 0) -> Response:
    frame = controller.capture_webcam_jpeg(camera_index=index)
    if frame is None:
        raise HTTPException(status_code=503, detail="Webcam unavailable on this machine")
    return Response(content=frame, media_type="image/jpeg")


@app.get("/api/logs", dependencies=[Depends(require_pin)])
def get_logs(limit: int = 50) -> dict[str, Any]:
    bounded = max(1, min(150, limit))
    with _logs_lock:
        return {"logs": list(request_logs)[:bounded]}


@app.delete("/api/logs", dependencies=[Depends(require_pin)])
def clear_logs() -> dict[str, Any]:
    with _logs_lock:
        request_logs.clear()
    return {"cleared": True}


class MouseRequest(BaseModel):
    action: Literal["move", "click", "double_click", "click_abs", "scroll"]
    dx: int = 0
    dy: int = 0
    x: float | None = Field(default=None, ge=0.0, le=1.0)
    y: float | None = Field(default=None, ge=0.0, le=1.0)
    button: Literal["left", "right", "middle"] = "left"
    delta: int = 0


class KeyboardRequest(BaseModel):
    text: str | None = Field(default=None, max_length=4000)
    key: str | None = Field(default=None, max_length=64)
    press_enter: bool = False


class ClipboardRequest(BaseModel):
    text: str = Field(default="", max_length=100000)


class UploadRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    data_base64: str = Field(min_length=1)
    open_after: bool = False
    target_dir: str | None = None


class BrightnessRequest(BaseModel):
    level: int = Field(ge=5, le=100)


class WindowActionRequest(BaseModel):
    hwnd: int = Field(gt=0)
    action: Literal["focus", "close"]


class SceneRequest(BaseModel):
    scene: Literal["cinema", "sleep", "panic"]


@app.post("/api/mouse", dependencies=[Depends(require_pin)])
def mouse(body: MouseRequest) -> dict[str, Any]:
    return controller.mouse_control(
        body.action, dx=body.dx, dy=body.dy, x=body.x, y=body.y, button=body.button, delta=body.delta
    )


@app.post("/api/keyboard", dependencies=[Depends(require_pin)])
def keyboard(body: KeyboardRequest) -> dict[str, Any]:
    return controller.keyboard_control(text=body.text, key=body.key, press_enter=body.press_enter)


@app.get("/api/clipboard", dependencies=[Depends(require_pin)])
def clipboard_get() -> dict[str, Any]:
    return controller.get_clipboard()


@app.post("/api/clipboard", dependencies=[Depends(require_pin)])
def clipboard_set(body: ClipboardRequest) -> dict[str, Any]:
    return controller.set_clipboard(body.text)


@app.post("/api/upload", dependencies=[Depends(require_pin)])
def upload_file(body: UploadRequest) -> dict[str, Any]:
    try:
        return controller.save_uploaded_file(
            body.filename,
            body.data_base64,
            open_after=body.open_after,
            target_dir=body.target_dir,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class UploadChunkRequest(BaseModel):
    upload_id: str
    filename: str
    chunk_index: int
    total_chunks: int
    data_base64: str
    open_after: bool = False
    target_dir: str | None = None


@app.post("/api/upload/chunk", dependencies=[Depends(require_pin)])
def upload_file_chunk(body: UploadChunkRequest) -> dict[str, Any]:
    try:
        return controller.save_upload_chunk(
            body.upload_id,
            body.filename,
            body.chunk_index,
            body.total_chunks,
            body.data_base64,
            open_after=body.open_after,
            target_dir=body.target_dir,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/brightness", dependencies=[Depends(require_pin)])
def brightness(body: BrightnessRequest) -> dict[str, Any]:
    return controller.set_brightness(body.level)


@app.get("/api/windows", dependencies=[Depends(require_pin)])
def windows_list() -> dict[str, Any]:
    return {"windows": controller.list_windows()}


@app.post("/api/windows/action", dependencies=[Depends(require_pin)])
def windows_action(body: WindowActionRequest) -> dict[str, Any]:
    try:
        return controller.window_action(body.hwnd, body.action)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/scene", dependencies=[Depends(require_pin)])
def scene(body: SceneRequest) -> dict[str, Any]:
    return controller.run_scene(body.scene)


class PresentRequest(BaseModel):
    action: Literal["next", "prev", "start", "current", "exit", "black", "white"]


class ToastRequest(BaseModel):
    message: str = Field(min_length=1, max_length=180)
    duration: float = Field(default=5.0, ge=1.5, le=15.0)


class LaserRequest(BaseModel):
    active: bool = True
    x: float | None = Field(default=None, ge=0.0, le=1.0)
    y: float | None = Field(default=None, ge=0.0, le=1.0)
    color: str = Field(default="#FF3B5C", max_length=16)


class BlackoutRequest(BaseModel):
    active: bool


@app.get("/api/now-playing", dependencies=[Depends(require_pin)])
def now_playing() -> dict[str, Any]:
    return controller.get_now_playing()


@app.post("/api/present", dependencies=[Depends(require_pin)])
def present(body: PresentRequest) -> dict[str, Any]:
    return controller.present_control(body.action)


@app.post("/api/toast", dependencies=[Depends(require_pin)])
def beam_toast(body: ToastRequest) -> dict[str, Any]:
    try:
        return controller.beam_toast(body.message, duration=body.duration)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/laser", dependencies=[Depends(require_pin)])
def laser(body: LaserRequest) -> dict[str, Any]:
    return controller.set_laser(body.active, x=body.x, y=body.y, color=body.color)


@app.post("/api/blackout", dependencies=[Depends(require_pin)])
def blackout(body: BlackoutRequest) -> dict[str, Any]:
    return controller.set_blackout(body.active)


class MixerRequest(BaseModel):
    pid: int
    volume: int | None = Field(default=None, ge=0, le=100)
    muted: bool | None = None


class AudioDeviceRequest(BaseModel):
    id: str = Field(min_length=1, max_length=256)


class MonitorRequest(BaseModel):
    index: int = Field(ge=1, le=16)


class DrawRequest(BaseModel):
    action: Literal["stroke", "clear"]
    x0: float = Field(default=0.0, ge=0.0, le=1.0)
    y0: float = Field(default=0.0, ge=0.0, le=1.0)
    x1: float = Field(default=0.0, ge=0.0, le=1.0)
    y1: float = Field(default=0.0, ge=0.0, le=1.0)
    color: str = Field(default="#76DCB4", max_length=16)
    width: int = Field(default=4, ge=2, le=14)


class PomodoroRequest(BaseModel):
    action: Literal["start", "stop"]
    minutes: int = Field(default=25, ge=1, le=180)
    label: str = Field(default="FOCUS", max_length=24)


class WolRequest(BaseModel):
    mac: str = Field(min_length=12, max_length=24)


@app.get("/api/mixer", dependencies=[Depends(require_pin)])
def mixer_list() -> dict[str, Any]:
    return {"apps": controller.get_mixer()}


@app.post("/api/mixer", dependencies=[Depends(require_pin)])
def mixer_set(body: MixerRequest) -> dict[str, Any]:
    return controller.set_app_volume(body.pid, volume=body.volume, muted=body.muted)


@app.get("/api/audio-devices", dependencies=[Depends(require_pin)])
def audio_devices_list() -> dict[str, Any]:
    return {"devices": controller.list_audio_devices()}


@app.post("/api/audio-devices", dependencies=[Depends(require_pin)])
def audio_devices_set(body: AudioDeviceRequest) -> dict[str, Any]:
    try:
        return controller.set_audio_device(body.id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/monitors", dependencies=[Depends(require_pin)])
def monitors_list() -> dict[str, Any]:
    return {"monitors": controller.list_monitors(), "active": controller._monitor_index}


@app.post("/api/monitors", dependencies=[Depends(require_pin)])
def monitors_set(body: MonitorRequest) -> dict[str, Any]:
    return controller.set_monitor(body.index)


@app.post("/api/draw", dependencies=[Depends(require_pin)])
def draw(body: DrawRequest) -> dict[str, Any]:
    try:
        return controller.draw_control(
            body.action, x0=body.x0, y0=body.y0, x1=body.x1, y1=body.y1, color=body.color, width=body.width
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/pomodoro", dependencies=[Depends(require_pin)])
def pomodoro(body: PomodoroRequest) -> dict[str, Any]:
    try:
        return controller.pomodoro_control(body.action, minutes=body.minutes, label=body.label)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/shared-file", dependencies=[Depends(require_pin)])
def shared_file_meta() -> dict[str, Any]:
    return controller.get_shared_file_meta()


@app.get("/api/shared-file/download", dependencies=[Depends(require_pin)])
def shared_file_download() -> dict[str, Any]:
    data = controller.get_shared_file_data()
    if data is None:
        raise HTTPException(status_code=404, detail="No file currently shared")
    return data


@app.get("/api/shared-file/chunk", dependencies=[Depends(require_pin)])
def shared_file_chunk(offset: int = 0, length: int = 4 * 1024 * 1024) -> dict[str, Any]:
    data = controller.get_shared_file_chunk(offset=offset, length=length)
    if data is None:
        raise HTTPException(status_code=404, detail="No file currently shared")
    return data


@app.delete("/api/shared-file", dependencies=[Depends(require_pin)])
def shared_file_clear() -> dict[str, Any]:
    return controller.clear_shared_file()


class FilePathRequest(BaseModel):
    path: str = Field(min_length=1, max_length=2048)


class FileMkdirRequest(BaseModel):
    path: str = Field(min_length=1, max_length=2048)
    name: str = Field(min_length=1, max_length=180)


class FileRenameRequest(BaseModel):
    path: str = Field(min_length=1, max_length=2048)
    new_name: str = Field(min_length=1, max_length=180)


@app.get("/api/files/roots", dependencies=[Depends(require_pin)])
def files_roots() -> dict[str, Any]:
    return controller.get_file_roots()


@app.get("/api/files/list", dependencies=[Depends(require_pin)])
def files_list(path: str = "", q: str = "", show_hidden: bool = False, limit: int = 500) -> dict[str, Any]:
    try:
        return controller.list_directory(path=path, query=q, show_hidden=show_hidden, limit=limit)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/files/chunk", dependencies=[Depends(require_pin)])
def files_chunk(path: str, offset: int = 0, length: int = 2 * 1024 * 1024) -> dict[str, Any]:
    try:
        return controller.read_file_chunk(path=path, offset=offset, length=length)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/files/open", dependencies=[Depends(require_pin)])
def files_open(body: FilePathRequest) -> dict[str, Any]:
    try:
        return controller.open_file_path(body.path)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/files/mkdir", dependencies=[Depends(require_pin)])
def files_mkdir(body: FileMkdirRequest) -> dict[str, Any]:
    try:
        return controller.create_directory(body.path, body.name)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/files/rename", dependencies=[Depends(require_pin)])
def files_rename(body: FileRenameRequest) -> dict[str, Any]:
    try:
        return controller.rename_file_path(body.path, body.new_name)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/files/delete", dependencies=[Depends(require_pin)])
def files_delete(body: FilePathRequest) -> dict[str, Any]:
    try:
        return controller.delete_file_path(body.path)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/wol", dependencies=[Depends(require_pin)])
def wake_on_lan(body: WolRequest) -> dict[str, Any]:
    try:
        return controller.send_wol(body.mac)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class SystemActionRequest(BaseModel):
    action: str = Field(min_length=1, max_length=48)
    state: Literal["on", "off", "toggle", "open"] = "toggle"


@app.post("/api/system", dependencies=[Depends(require_pin)])
def system_action(body: SystemActionRequest) -> dict[str, Any]:
    try:
        return controller.system_action(body.action, state=body.state)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _resolve_web_dir() -> Path:
    candidates: list[Path] = []
    if hasattr(sys, "_MEIPASS"):
        candidates.append(Path(getattr(sys, "_MEIPASS")) / "web")
    here = Path(__file__).resolve().parent
    candidates.append(here / "web")
    candidates.append(here.parent / "web")
    for cand in candidates:
        if cand.is_dir():
            return cand
    return candidates[-1]


WEB_DIR = _resolve_web_dir()
if WEB_DIR.is_dir():
    from fastapi.responses import FileResponse

    @app.get("/privacy", include_in_schema=False)
    def _page_privacy() -> FileResponse:
        return FileResponse(str(WEB_DIR / "privacy.html"))

    @app.get("/terms", include_in_schema=False)
    def _page_terms() -> FileResponse:
        return FileResponse(str(WEB_DIR / "terms.html"))

    @app.get("/remote", include_in_schema=False)
    def _page_remote() -> FileResponse:
        return FileResponse(str(WEB_DIR / "mobile.html"))

    app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("REMOTEIT_PORT", "8765"))
    lan_ip = get_lan_ip()
    relay_env = os.getenv("REMOTEIT_RELAY_URL", DEFAULT_RELAY_URL).strip()
    relay_url = "" if relay_env.lower() in {"off", "none", "false", "0"} else relay_env

    def _set_pin(new_pin: str) -> None:
        global active_pin
        active_pin = new_pin

    def _on_relay_log(method: str, path: str, status: int, ms: float) -> None:
        with _logs_lock:
            request_logs.appendleft(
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

    def _get_logs_safe() -> list[dict[str, Any]]:
        with _logs_lock:
            return list(request_logs)

    def _clear_logs_safe() -> None:
        with _logs_lock:
            request_logs.clear()

    print("=" * 56)
    print(f"  RemoteIt Desktop Agent v{APP_VERSION}")
    if relay_url:
        print("  WAN Control : https://remoteit.app")
    print(f"  LAN Control : http://{lan_ip}:{port}")
    print(f"  Pairing Code: {_format_code(active_pin)}")
    print("  Keep this window open while controlling your PC.")
    print("=" * 56, flush=True)

    if relay_url:
        cli_regen_event = threading.Event()
        on_pin_regenerate = cli_regen_event.set
        start_relay_thread(
            relay_url=relay_url,
            controller=controller,
            get_pin=lambda: active_pin,
            set_pin=_set_pin,
            version=APP_VERSION,
            on_log=_on_relay_log,
            get_logs=_get_logs_safe,
            clear_logs=_clear_logs_safe,
            regen_event=cli_regen_event,
        )

    try:
        uvicorn.run(app, host="0.0.0.0", port=port, log_level="warning")
    except Exception as exc:
        print(f"\n[Error] Failed to start RemoteIt: {exc}", flush=True)
        if getattr(sys, "frozen", False):
            input("Press Enter to exit...")
        raise
