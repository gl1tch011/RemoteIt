"""Outbound WebSocket WAN relay client for the RemoteIt Desktop Agent.

Allows controlling the PC from anywhere over the internet without router
port forwarding by holding an encrypted outbound WSS connection to the
hosted RemoteIt relay server.
"""

from __future__ import annotations

import asyncio
import base64
import json
import platform
import socket
import threading
import time
import urllib.parse
from typing import Any, Callable

from system_control import SystemController


def to_ws_url(http_or_ws_url: str) -> str:
    url = http_or_ws_url.strip().rstrip("/")
    if url.startswith("https://"):
        url = "wss://" + url[len("https://") :]
    elif url.startswith("http://"):
        url = "ws://" + url[len("http://") :]
    if not url.endswith("/ws/agent"):
        url = f"{url}/ws/agent"
    return url


def dispatch_command(
    controller: SystemController,
    method: str,
    raw_path: str,
    body: dict[str, Any] | None,
    logs_fn: Callable[[], list[dict[str, Any]]] | None = None,
    clear_logs_fn: Callable[[], None] | None = None,
) -> tuple[int, dict[str, Any]]:
    parsed = urllib.parse.urlsplit(raw_path)
    path = parsed.path
    qs = urllib.parse.parse_qs(parsed.query)
    payload = body if isinstance(body, dict) else {}
    m = method.upper()

    try:
        if m == "GET" and path == "/api/status":
            return 200, controller.get_status()
        if m == "GET" and path == "/api/apps":
            return 200, {"apps": controller.list_apps()}
        if m == "POST" and path == "/api/volume":
            return 200, controller.set_volume(
                str(payload.get("action", "up")),
                value=payload.get("value"),
                step=int(payload.get("step", 10)),
            )
        if m == "POST" and path == "/api/media":
            return 200, controller.media_control(str(payload.get("action", "play_pause")))
        if m == "POST" and path == "/api/open-url":
            return 200, controller.open_url(str(payload.get("url", "https://www.google.com")))
        if m == "POST" and path == "/api/open-google":
            query = qs.get("query", [None])[0] or payload.get("query")
            return 200, controller.open_url(str(query) if query else "https://www.google.com")
        if m == "POST" and path == "/api/open-app":
            return 200, controller.open_app(str(payload.get("app_id", "")))
        if m == "POST" and path == "/api/power":
            return 200, controller.execute_power(str(payload.get("action", "lock")))
        if m == "GET" and path == "/api/power/timer":
            return 200, controller.get_power_timer()
        if m == "POST" and path == "/api/power/timer":
            return 200, controller.schedule_power_timer(
                str(payload.get("action", "shutdown")),
                int(payload.get("seconds", 900)),
            )
        if m == "DELETE" and path == "/api/power/timer":
            return 200, controller.cancel_power_timer()
        if m == "GET" and path == "/api/screen":
            frame = controller.capture_screen_jpeg(max_width=960, quality=50)
            if frame is None:
                return 503, {"detail": "Screen capture unavailable on this machine"}
            return 200, {
                "content_type": "image/jpeg",
                "image_base64": base64.b64encode(frame).decode("ascii"),
            }
        if m == "GET" and path == "/api/logs" and logs_fn is not None:
            return 200, {"logs": logs_fn()[:50]}
        if m == "DELETE" and path == "/api/logs" and clear_logs_fn is not None:
            clear_logs_fn()
            return 200, {"cleared": True}
        if m == "POST" and path == "/api/mouse":
            return 200, controller.mouse_control(
                str(payload.get("action", "click")),
                dx=int(payload.get("dx", 0)),
                dy=int(payload.get("dy", 0)),
                x=payload.get("x"),
                y=payload.get("y"),
                button=str(payload.get("button", "left")),
                delta=int(payload.get("delta", 0)),
            )
        if m == "POST" and path == "/api/keyboard":
            return 200, controller.keyboard_control(
                text=payload.get("text"),
                key=payload.get("key"),
                press_enter=bool(payload.get("press_enter", False)),
            )
        if m == "GET" and path == "/api/clipboard":
            return 200, controller.get_clipboard()
        if m == "POST" and path == "/api/clipboard":
            return 200, controller.set_clipboard(str(payload.get("text", "")))
        if m == "POST" and path == "/api/upload":
            return 200, controller.save_uploaded_file(
                str(payload.get("filename", "file.bin")),
                str(payload.get("data_base64", "")),
                open_after=bool(payload.get("open_after", False)),
            )
        if m == "POST" and path == "/api/brightness":
            return 200, controller.set_brightness(int(payload.get("level", 70)))
        if m == "GET" and path == "/api/windows":
            return 200, {"windows": controller.list_windows()}
        if m == "POST" and path == "/api/windows/action":
            return 200, controller.window_action(
                int(payload.get("hwnd", 0)),
                str(payload.get("action", "focus")),
            )
        if m == "POST" and path == "/api/scene":
            return 200, controller.run_scene(str(payload.get("scene", "")))
        if m == "GET" and path == "/api/now-playing":
            return 200, controller.get_now_playing()
        if m == "POST" and path == "/api/present":
            return 200, controller.present_control(str(payload.get("action", "next")))
        if m == "POST" and path == "/api/toast":
            return 200, controller.beam_toast(
                str(payload.get("message", "")),
                duration=float(payload.get("duration", 5.0)),
            )
        if m == "POST" and path == "/api/laser":
            return 200, controller.set_laser(
                bool(payload.get("active", False)),
                x=payload.get("x"),
                y=payload.get("y"),
                color=str(payload.get("color", "#FF3B5C")),
            )
        if m == "POST" and path == "/api/blackout":
            return 200, controller.set_blackout(bool(payload.get("active", False)))
        return 404, {"detail": f"Unknown endpoint {m} {path}"}
    except KeyError as exc:
        return 404, {"detail": str(exc)}
    except ValueError as exc:
        return 400, {"detail": str(exc)}
    except Exception as exc:
        return 500, {"detail": str(exc)}


async def _relay_loop(
    relay_url: str,
    controller: SystemController,
    get_pin: Callable[[], str],
    set_pin: Callable[[str], None],
    version: str,
    on_log: Callable[[str, str, int, float], None] | None = None,
    get_logs: Callable[[], list[dict[str, Any]]] | None = None,
    clear_logs: Callable[[], None] | None = None,
    on_status: Callable[[str, str | None], None] | None = None,
    regen_event: threading.Event | None = None,
) -> None:
    import websockets  # type: ignore

    ws_url = to_ws_url(relay_url)
    backoff = 2

    while True:
        try:
            if on_status:
                on_status("connecting", None)
            async with websockets.connect(
                ws_url,
                ping_interval=20,
                ping_timeout=15,
                compression=None,
                max_size=8 * 1024 * 1024,
            ) as ws:
                try:
                    sock = ws.transport.get_extra_info("socket") if ws.transport else None
                    if sock is not None:
                        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                except Exception:
                    pass

                backoff = 2
                await ws.send(
                    json.dumps(
                        {
                            "type": "register",
                            "code": get_pin(),
                            "hostname": socket.gethostname(),
                            "os": platform.system(),
                            "version": version,
                        }
                    )
                )

                async def _watch_regen() -> None:
                    while True:
                        await asyncio.sleep(0.25)
                        if regen_event is not None and regen_event.is_set():
                            regen_event.clear()
                            await ws.send(json.dumps({"type": "regenerate"}))

                watcher = asyncio.create_task(_watch_regen()) if regen_event is not None else None
                try:
                    async for raw in ws:
                        msg = json.loads(raw)
                        mtype = msg.get("type")
                        if mtype == "registered":
                            code = str(msg.get("code", ""))
                            if len(code) == 6:
                                set_pin(code)
                            formatted = msg.get("formatted") or f"{code[:3]} {code[3:]}"
                            if on_status:
                                on_status("online", code)
                            print(f"[WAN Relay] Connected! Pairing Code: {formatted}  ({relay_url})", flush=True)
                        elif mtype == "cmd":
                            req_id = msg.get("reqId")
                            method = str(msg.get("method", "GET"))
                            path = str(msg.get("path", "/api/status"))
                            body = msg.get("body")
                            start = time.perf_counter()

                            if method.upper() == "POST" and path == "/api/pair/regenerate":
                                await ws.send(json.dumps({"type": "regenerate"}))
                                await ws.send(
                                    json.dumps({"type": "res", "reqId": req_id, "status": 200, "data": {"rotating": True}})
                                )
                                continue

                            status, data = await asyncio.to_thread(
                                dispatch_command, controller, method, path, body, get_logs, clear_logs
                            )
                            elapsed_ms = round((time.perf_counter() - start) * 1000, 1)
                            is_noisy = path == "/api/laser" or (path == "/api/mouse" and isinstance(body, dict) and body.get("action") == "move")
                            if on_log is not None and not is_noisy:
                                on_log(method, path, status, elapsed_ms)
                            await ws.send(
                                json.dumps({"type": "res", "reqId": req_id, "status": status, "data": data})
                            )
                finally:
                    if watcher is not None:
                        watcher.cancel()
        except Exception as exc:
            if on_status:
                on_status("offline", None)
            print(f"[WAN Relay] Disconnected ({exc}). Reconnecting in {backoff}s...", flush=True)
            await asyncio.sleep(backoff)
            backoff = min(20, backoff * 2)


def start_relay_thread(
    relay_url: str,
    controller: SystemController,
    get_pin: Callable[[], str],
    set_pin: Callable[[str], None],
    version: str,
    on_log: Callable[[str, str, int, float], None] | None = None,
    get_logs: Callable[[], list[dict[str, Any]]] | None = None,
    clear_logs: Callable[[], None] | None = None,
    on_status: Callable[[str, str | None], None] | None = None,
    regen_event: threading.Event | None = None,
) -> threading.Thread | None:
    if not relay_url.strip():
        return None
    try:
        import websockets  # noqa: F401
    except ImportError:
        if on_status:
            on_status("offline", None)
        print("[WAN Relay] 'websockets' not installed. Run: pip install websockets", flush=True)
        return None

    def _runner() -> None:
        asyncio.run(
            _relay_loop(
                relay_url, controller, get_pin, set_pin, version,
                on_log, get_logs, clear_logs, on_status, regen_event,
            )
        )

    t = threading.Thread(target=_runner, name="remoteit-wan-relay", daemon=True)
    t.start()
    return t
