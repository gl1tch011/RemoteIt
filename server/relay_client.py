# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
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

from e2ee import E2EESession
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
        if m == "GET" and path == "/api/apps/installed":
            refresh = (qs.get("refresh", ["0"])[0] or "").lower() in {"1", "true", "yes"}
            return 200, {"apps": controller.list_installed_apps(refresh=refresh)}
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
            q_mode = (qs.get("q", ["balanced"])[0] or "balanced").lower()
            if q_mode == "fast":
                mw, qual = 640, 38
            elif q_mode == "hd":
                mw, qual = 1440, 76
            else:
                mw, qual = 960, 52
            frame = controller.capture_screen_jpeg(max_width=mw, quality=qual)
            if frame is None:
                return 503, {"detail": "Screen capture unavailable on this machine"}
            return 200, {
                "content_type": "image/jpeg",
                "image_base64": base64.b64encode(frame).decode("ascii"),
            }
        if m == "GET" and path == "/api/webcam":
            try:
                cam_idx = int((qs.get("index", ["0"])[0] or "0"))
            except Exception:
                cam_idx = 0
            frame = controller.capture_webcam_jpeg(camera_index=cam_idx, max_width=640, quality=52)
            if frame is None:
                return 503, {"detail": "Webcam unavailable on this machine"}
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
                target_dir=payload.get("target_dir"),
            )
        if m == "POST" and path == "/api/upload/chunk":
            return 200, controller.save_upload_chunk(
                str(payload.get("upload_id", "")),
                str(payload.get("filename", "file.bin")),
                int(payload.get("chunk_index", 0)),
                int(payload.get("total_chunks", 1)),
                str(payload.get("data_base64", "")),
                open_after=bool(payload.get("open_after", False)),
                target_dir=payload.get("target_dir"),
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
        if m == "GET" and path == "/api/mixer":
            return 200, {"apps": controller.get_mixer()}
        if m == "POST" and path == "/api/mixer":
            return 200, controller.set_app_volume(
                int(payload.get("pid", 0)),
                volume=payload.get("volume"),
                muted=payload.get("muted"),
            )
        if m == "GET" and path == "/api/audio-devices":
            return 200, {"devices": controller.list_audio_devices()}
        if m == "POST" and path == "/api/audio-devices":
            return 200, controller.set_audio_device(str(payload.get("id", "")))
        if m == "GET" and path == "/api/monitors":
            return 200, {"monitors": controller.list_monitors(), "active": controller._monitor_index}
        if m == "POST" and path == "/api/monitors":
            return 200, controller.set_monitor(int(payload.get("index", 1)))
        if m == "POST" and path == "/api/draw":
            return 200, controller.draw_control(
                str(payload.get("action", "clear")),
                x0=float(payload.get("x0", 0.0)),
                y0=float(payload.get("y0", 0.0)),
                x1=float(payload.get("x1", 0.0)),
                y1=float(payload.get("y1", 0.0)),
                color=str(payload.get("color", "#76DCB4")),
                width=int(payload.get("width", 4)),
            )
        if m == "POST" and path == "/api/pomodoro":
            return 200, controller.pomodoro_control(
                str(payload.get("action", "stop")),
                minutes=int(payload.get("minutes", 25)),
                label=str(payload.get("label", "FOCUS")),
            )
        if m == "GET" and path == "/api/shared-file":
            return 200, controller.get_shared_file_meta()
        if m == "GET" and path == "/api/shared-file/download":
            sf = controller.get_shared_file_data()
            if sf is None:
                return 404, {"detail": "No file currently shared"}
            return 200, sf
        if m == "GET" and path == "/api/shared-file/chunk":
            try:
                off = int((qs.get("offset", ["0"])[0] or "0"))
                length = int((qs.get("length", [str(4 * 1024 * 1024)])[0] or str(4 * 1024 * 1024)))
            except Exception:
                off, length = 0, 4 * 1024 * 1024
            sf = controller.get_shared_file_chunk(offset=off, length=length)
            if sf is None:
                return 404, {"detail": "No file currently shared"}
            return 200, sf
        if m == "DELETE" and path == "/api/shared-file":
            return 200, controller.clear_shared_file()
        if m == "GET" and path == "/api/files/roots":
            return 200, controller.get_file_roots()
        if m == "GET" and path == "/api/files/list":
            dir_path = qs.get("path", [""])[0] or ""
            q = qs.get("q", [""])[0] or ""
            show_hidden = (qs.get("show_hidden", ["0"])[0] or "").lower() in {"1", "true", "yes"}
            try:
                limit = int(qs.get("limit", ["500"])[0] or "500")
            except Exception:
                limit = 500
            return 200, controller.list_directory(path=dir_path, query=q, show_hidden=show_hidden, limit=limit)
        if m == "GET" and path == "/api/files/chunk":
            file_path = qs.get("path", [""])[0] or ""
            try:
                off = int(qs.get("offset", ["0"])[0] or "0")
                length = int(qs.get("length", [str(2 * 1024 * 1024)])[0] or str(2 * 1024 * 1024))
            except Exception:
                off, length = 0, 2 * 1024 * 1024
            return 200, controller.read_file_chunk(path=file_path, offset=off, length=length)
        if m == "POST" and path == "/api/files/open":
            return 200, controller.open_file_path(str(payload.get("path", "")))
        if m == "POST" and path == "/api/files/mkdir":
            return 200, controller.create_directory(
                str(payload.get("path", "")),
                str(payload.get("name", "")),
            )
        if m == "POST" and path == "/api/files/rename":
            return 200, controller.rename_file_path(
                str(payload.get("path", "")),
                str(payload.get("new_name", "")),
            )
        if m == "POST" and path == "/api/files/delete":
            return 200, controller.delete_file_path(str(payload.get("path", "")))
        if m == "POST" and path == "/api/wol":
            return 200, controller.send_wol(str(payload.get("mac", "")))
        if m == "POST" and path == "/api/system":
            return 200, controller.system_action(
                str(payload.get("action", "")),
                state=str(payload.get("state", "toggle")),
            )
        return 404, {"detail": f"Unknown endpoint {m} {path}"}
    except KeyError as exc:
        return 404, {"detail": str(exc)}
    except (ValueError, TypeError) as exc:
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
    on_clients: Callable[[list[str]], None] | None = None,
) -> None:
    import websockets  # type: ignore

    ws_url = to_ws_url(relay_url)
    backoff = 0.25
    reclaim_token = ""

    while True:
        try:
            if on_status:
                try:
                    on_status("connecting", None)
                except Exception:
                    pass
            async with websockets.connect(
                ws_url,
                ping_interval=20,
                ping_timeout=30,
                compression=None,
                max_size=16 * 1024 * 1024,
                max_queue=256,
            ) as ws:
                try:
                    sock = ws.transport.get_extra_info("socket") if ws.transport else None
                    if sock is not None:
                        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                except Exception:
                    pass

                backoff = 0.25
                reg_payload: dict[str, Any] = {
                    "type": "register",
                    "code": get_pin(),
                    "hostname": socket.gethostname(),
                    "os": platform.system(),
                    "version": version,
                }
                if reclaim_token:
                    reg_payload["reclaimToken"] = reclaim_token
                await ws.send(json.dumps(reg_payload))

                e2ee_sessions: dict[str, E2EESession] = {}

                ws_send_lock = asyncio.Lock()
                cmd_sem = asyncio.Semaphore(32)
                in_flight_tasks: set[asyncio.Task[Any]] = set()

                async def _ws_send_json(payload_obj: dict[str, Any]) -> None:
                    raw_text = json.dumps(payload_obj)
                    async with ws_send_lock:
                        await ws.send(raw_text)

                async def _watch_regen() -> None:
                    try:
                        while True:
                            await asyncio.sleep(0.25)
                            if regen_event is not None and regen_event.is_set():
                                regen_event.clear()
                                e2ee_sessions.clear()
                                await _ws_send_json({"type": "regenerate"})
                                if on_clients:
                                    try:
                                        on_clients([])
                                    except Exception:
                                        pass
                    except asyncio.CancelledError:
                        raise
                    except Exception:
                        return

                async def _keepalive_ping() -> None:
                    try:
                        while True:
                            await asyncio.sleep(18)
                            await _ws_send_json({"type": "ping"})
                    except asyncio.CancelledError:
                        raise
                    except Exception:
                        return

                async def _handle_cmd(msg: dict[str, Any]) -> None:
                    req_id = msg.get("reqId")
                    method = str(msg.get("method", "GET"))
                    path = str(msg.get("path", "/api/status"))
                    body = msg.get("body")
                    start = time.perf_counter()
                    e2ee_sess: E2EESession | None = None
                    try:
                        async with cmd_sem:
                            if method.upper() == "POST" and path == "/api/e2ee/hello" and isinstance(body, dict):
                                sid = str(body.get("sid", ""))[:64]
                                pub = str(body.get("public_key", ""))
                                try:
                                    req_v = int(body.get("v", 1))
                                except Exception:
                                    req_v = 1
                                if not sid or not pub or len(pub) > 256:
                                    await _ws_send_json({"type": "res", "reqId": req_id, "status": 400, "data": {"detail": "Invalid sid or public_key"}})
                                    return
                                if len(e2ee_sessions) >= 16 and sid not in e2ee_sessions:
                                    e2ee_sessions.pop(next(iter(e2ee_sessions)))
                                sess = E2EESession()
                                try:
                                    reply = await asyncio.to_thread(sess.handshake, pub, get_pin(), req_v)
                                except Exception:
                                    reply = {"ok": False, "supported": False}
                                if reply.get("ok"):
                                    e2ee_sessions[sid] = sess
                                await _ws_send_json({"type": "res", "reqId": req_id, "status": 200, "data": reply})
                                return

                            if method.upper() == "POST" and path == "/api/e2ee/rpc" and isinstance(body, dict):
                                sid = str(body.get("sid", ""))[:64]
                                e2ee_sess = e2ee_sessions.get(sid)
                                if e2ee_sess is None or not e2ee_sess.active:
                                    await _ws_send_json({"type": "res", "reqId": req_id, "status": 401, "data": {"detail": "E2EE session expired"}})
                                    return
                                try:
                                    inner = e2ee_sess.decrypt_json(body)
                                    if not isinstance(inner, dict):
                                        raise ValueError("Invalid RPC payload")
                                    method = str(inner.get("method", "GET"))
                                    path = str(inner.get("path", "/api/status"))
                                    body = inner.get("body")
                                except Exception:
                                    await _ws_send_json({"type": "res", "reqId": req_id, "status": 400, "data": {"detail": "E2EE decryption failed"}})
                                    return
                            elif e2ee_sessions:
                                # Prevent downgrade to plaintext once an E2EE session is active
                                await _ws_send_json({"type": "res", "reqId": req_id, "status": 426, "data": {"detail": "E2EE required for this session"}})
                                return

                            if method.upper() == "POST" and path == "/api/pair/regenerate":
                                e2ee_sessions.clear()
                                await _ws_send_json({"type": "regenerate"})
                                if on_clients:
                                    try:
                                        on_clients([])
                                    except Exception:
                                        pass
                                out_data: dict[str, Any] = {"rotating": True}
                                if e2ee_sess is not None:
                                    out_data = {"e2ee": True, **e2ee_sess.encrypt_json({"status": 200, "data": out_data})}
                                await _ws_send_json({"type": "res", "reqId": req_id, "status": 200, "data": out_data})
                                return

                            status, data = await asyncio.to_thread(
                                dispatch_command, controller, method, path, body, get_logs, clear_logs
                            )
                            elapsed_ms = round((time.perf_counter() - start) * 1000, 1)
                            if e2ee_sess is not None:
                                enc = {"e2ee": True, **e2ee_sess.encrypt_json({"status": status, "data": data})}
                                await _ws_send_json({"type": "res", "reqId": req_id, "status": 200, "data": enc})
                            else:
                                await _ws_send_json({"type": "res", "reqId": req_id, "status": status, "data": data})
                            is_noisy = path in {"/api/laser", "/api/draw"} or (
                                path == "/api/mouse" and isinstance(body, dict) and body.get("action") == "move"
                            )
                            if on_log is not None and not is_noisy:
                                try:
                                    tag = f"{method} [E2EE]" if e2ee_sess is not None else method
                                    on_log(tag, path, status, elapsed_ms)
                                except Exception:
                                    pass
                    except Exception as cmd_exc:
                        try:
                            err_data: dict[str, Any] = {"detail": str(cmd_exc) or "Command failed"}
                            if e2ee_sess is not None:
                                err_data = {"e2ee": True, **e2ee_sess.encrypt_json({"status": 500, "data": err_data})}
                                await _ws_send_json({"type": "res", "reqId": req_id, "status": 200, "data": err_data})
                            else:
                                await _ws_send_json({"type": "res", "reqId": req_id, "status": 500, "data": err_data})
                        except Exception:
                            pass

                watcher = asyncio.create_task(_watch_regen()) if regen_event is not None else None
                keeper = asyncio.create_task(_keepalive_ping())
                try:
                    async for raw in ws:
                        try:
                            msg = json.loads(raw)
                        except Exception:
                            continue
                        if not isinstance(msg, dict):
                            continue
                        mtype = msg.get("type")
                        if mtype == "registered":
                            code = str(msg.get("code", ""))
                            tok = str(msg.get("reclaimToken", "") or "").strip()
                            if tok:
                                reclaim_token = tok
                            if len(code) == 6:
                                set_pin(code)
                            formatted = msg.get("formatted") or f"{code[:3]} {code[3:]}"
                            if on_status:
                                on_status("online", code)
                            print(f"[WAN Relay] Connected! Pairing Code: {formatted}", flush=True)
                        elif mtype == "clients":
                            if on_clients:
                                try:
                                    devs = [str(d).strip()[:48] for d in (msg.get("devices") or []) if str(d).strip()]
                                    on_clients(devs)
                                except Exception:
                                    pass
                        elif mtype == "cmd":
                            task = asyncio.create_task(_handle_cmd(msg))
                            in_flight_tasks.add(task)
                            task.add_done_callback(in_flight_tasks.discard)
                finally:
                    tasks_to_stop = [keeper, *list(in_flight_tasks)]
                    if watcher is not None:
                        tasks_to_stop.append(watcher)
                    for t in tasks_to_stop:
                        t.cancel()
                    await asyncio.gather(*tasks_to_stop, return_exceptions=True)
        except Exception as exc:
            if on_status:
                try:
                    on_status("offline", None)
                except Exception:
                    pass
            if on_clients:
                try:
                    on_clients([])
                except Exception:
                    pass
            print(f"[WAN Relay] Disconnected ({exc}). Reconnecting in {backoff}s...", flush=True)
            await asyncio.sleep(backoff)
            backoff = min(10, backoff * 2)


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
    on_clients: Callable[[list[str]], None] | None = None,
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
                on_log, get_logs, clear_logs, on_status, regen_event, on_clients,
            )
        )

    t = threading.Thread(target=_runner, name="remoteit-wan-relay", daemon=True)
    t.start()
    return t
