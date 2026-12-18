"""Modern Desktop GUI for RemoteIt (replaces the raw console window).

Built with CustomTkinter. Starts the FastAPI LAN server and the outbound
WAN WebSocket relay client in background daemon threads and displays the
6-digit pairing code, live connection status, and incoming command feed.
"""

from __future__ import annotations

import io
import os
import platform
import secrets
import socket
import sys
import threading
import time
import webbrowser

# PyInstaller --windowed sets stdout/stderr to None on Windows; guard against it.
if sys.stdout is None:
    sys.stdout = io.StringIO()
if sys.stderr is None:
    sys.stderr = io.StringIO()

import customtkinter as ctk  # type: ignore

import main as agent_main
from relay_client import start_relay_thread
from system_control import get_lan_ip

BG = "#0B0F17"
CARD = "#131A26"
CARD_ALT = "#192233"
BORDER = "#243047"
TEXT = "#F1F5F9"
MUTED = "#94A3B8"
ACCENT = "#5227FF"
ACCENT_HOVER = "#431EDB"
OK = "#22C55E"
WARN = "#F59E0B"
ERR = "#EF4444"


def _fmt_code(code: str) -> str:
    d = "".join(ch for ch in str(code) if ch.isdigit())[:6]
    return f"{d[:3]} {d[3:]}" if len(d) == 6 else d


class RemoteItApp(ctk.CTk):
    def __init__(self) -> None:
        super().__init__()
        ctk.set_appearance_mode("dark")

        self.title("RemoteIt")
        self.geometry("430x610")
        self.minsize(400, 560)
        self.configure(fg_color=BG)
        self.resizable(False, False)

        self.port = int(os.getenv("REMOTEIT_PORT", "8765"))
        self.lan_url = f"http://{get_lan_ip()}:{self.port}"
        relay_env = os.getenv("REMOTEIT_RELAY_URL", agent_main.DEFAULT_RELAY_URL).strip()
        self.relay_url = "" if relay_env.lower() in {"off", "none", "false", "0"} else relay_env
        self.regen_event = threading.Event()
        self.activity_lines: list[str] = []

        self._build_ui()
        self._start_services()
        self.protocol("WM_DELETE_WINDOW", self._on_close)

    def _build_ui(self) -> None:
        wrap = ctk.CTkFrame(self, fg_color="transparent")
        wrap.pack(fill="both", expand=True, padx=20, pady=18)

        # Header
        header = ctk.CTkFrame(wrap, fg_color="transparent")
        header.pack(fill="x", pady=(0, 14))

        left = ctk.CTkFrame(header, fg_color="transparent")
        left.pack(side="left")

        badge = ctk.CTkLabel(
            left,
            text="R",
            width=36,
            height=36,
            corner_radius=10,
            fg_color=ACCENT,
            text_color="#FFFFFF",
            font=ctk.CTkFont(size=17, weight="bold"),
        )
        badge.pack(side="left", padx=(0, 10))

        title_col = ctk.CTkFrame(left, fg_color="transparent")
        title_col.pack(side="left")
        ctk.CTkLabel(
            title_col,
            text="RemoteIt",
            text_color=TEXT,
            font=ctk.CTkFont(size=18, weight="bold"),
        ).pack(anchor="w")
        ctk.CTkLabel(
            title_col,
            text=f"Desktop Agent v{agent_main.APP_VERSION}",
            text_color=MUTED,
            font=ctk.CTkFont(size=11),
        ).pack(anchor="w")

        self.status_pill = ctk.CTkLabel(
            header,
            text="● CONNECTING" if self.relay_url else "● LAN ONLY",
            fg_color=CARD,
            text_color=WARN if self.relay_url else OK,
            corner_radius=999,
            padx=12,
            pady=5,
            font=ctk.CTkFont(size=11, weight="bold"),
        )
        self.status_pill.pack(side="right", pady=4)

        # Hero Pairing Code Card
        code_card = ctk.CTkFrame(wrap, fg_color=CARD, corner_radius=16, border_width=1, border_color=BORDER)
        code_card.pack(fill="x", pady=(0, 12))

        ctk.CTkLabel(
            code_card,
            text="PAIRING CODE",
            text_color=MUTED,
            font=ctk.CTkFont(size=11, weight="bold"),
        ).pack(pady=(18, 4))

        self.code_label = ctk.CTkLabel(
            code_card,
            text=_fmt_code(agent_main.active_pin),
            text_color=TEXT,
            font=ctk.CTkFont(family="Consolas", size=42, weight="bold"),
        )
        self.code_label.pack(pady=(0, 6))

        ctk.CTkLabel(
            code_card,
            text="Enter this code on your phone or browser to connect",
            text_color=MUTED,
            font=ctk.CTkFont(size=12),
        ).pack(pady=(0, 16))

        btn_row = ctk.CTkFrame(code_card, fg_color="transparent")
        btn_row.pack(fill="x", padx=16, pady=(0, 16))
        btn_row.grid_columnconfigure((0, 1), weight=1)

        self.copy_btn = ctk.CTkButton(
            btn_row,
            text="Copy Code",
            height=40,
            corner_radius=10,
            fg_color=ACCENT,
            hover_color=ACCENT_HOVER,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=self._copy_code,
        )
        self.copy_btn.grid(row=0, column=0, sticky="ew", padx=(0, 6))

        self.regen_btn = ctk.CTkButton(
            btn_row,
            text="New Code",
            height=40,
            corner_radius=10,
            fg_color=CARD_ALT,
            hover_color=BORDER,
            border_width=1,
            border_color=BORDER,
            text_color=TEXT,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=self._regen_code,
        )
        self.regen_btn.grid(row=0, column=1, sticky="ew", padx=(6, 0))

        # Connection Info Card
        info_card = ctk.CTkFrame(wrap, fg_color=CARD, corner_radius=14, border_width=1, border_color=BORDER)
        info_card.pack(fill="x", pady=(0, 12))

        self._info_row(info_card, "Device", f"{socket.gethostname()} · {platform.system()}", top=True)
        self._info_row(info_card, "WAN", self.relay_url.replace("https://", "") if self.relay_url else "Disabled")
        self._info_row(info_card, "LAN", self.lan_url.replace("http://", ""), bottom=True)

        open_btn = ctk.CTkButton(
            info_card,
            text="Open RemoteIt Website",
            height=34,
            corner_radius=9,
            fg_color=CARD_ALT,
            hover_color=BORDER,
            text_color=TEXT,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=lambda: webbrowser.open(self.relay_url or self.lan_url),
        )
        open_btn.pack(fill="x", padx=14, pady=(0, 14))

        # Live Activity Card
        act_card = ctk.CTkFrame(wrap, fg_color=CARD, corner_radius=14, border_width=1, border_color=BORDER)
        act_card.pack(fill="both", expand=True, pady=(0, 12))

        act_head = ctk.CTkFrame(act_card, fg_color="transparent")
        act_head.pack(fill="x", padx=14, pady=(12, 4))
        ctk.CTkLabel(
            act_head,
            text="Live Activity",
            text_color=TEXT,
            font=ctk.CTkFont(size=13, weight="bold"),
        ).pack(side="left")
        ctk.CTkLabel(
            act_head,
            text="100% transparent",
            text_color=MUTED,
            font=ctk.CTkFont(size=11),
        ).pack(side="right")

        self.log_box = ctk.CTkTextbox(
            act_card,
            fg_color=BG,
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
        ctk.CTkLabel(
            footer,
            text="Keep open while controlling your PC",
            text_color=MUTED,
            font=ctk.CTkFont(size=11),
        ).pack(side="left")
        ctk.CTkButton(
            footer,
            text="Quit",
            width=72,
            height=28,
            corner_radius=8,
            fg_color="transparent",
            hover_color=CARD_ALT,
            border_width=1,
            border_color=BORDER,
            text_color=ERR,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self._on_close,
        ).pack(side="right")

    def _info_row(self, parent: ctk.CTkFrame, label: str, value: str, top: bool = False, bottom: bool = False) -> None:
        row = ctk.CTkFrame(parent, fg_color="transparent")
        row.pack(fill="x", padx=14, pady=(12 if top else 3, 10 if bottom else 3))
        ctk.CTkLabel(row, text=label, text_color=MUTED, font=ctk.CTkFont(size=12), width=56, anchor="w").pack(side="left")
        ctk.CTkLabel(row, text=value, text_color=TEXT, font=ctk.CTkFont(family="Consolas", size=11), anchor="e").pack(side="right")

    def _append_log(self, text: str) -> None:
        ts = time.strftime("%H:%M:%S")
        self.activity_lines.insert(0, f"[{ts}] {text}")
        self.activity_lines = self.activity_lines[:60]

        def _update() -> None:
            self.log_box.configure(state="normal")
            self.log_box.delete("1.0", "end")
            self.log_box.insert("1.0", "\n".join(self.activity_lines))
            self.log_box.configure(state="disabled")

        self.after(0, _update)

    def _set_status(self, state: str, code: str | None) -> None:
        def _update() -> None:
            if state == "online":
                self.status_pill.configure(text="● ONLINE (WAN)", text_color=OK)
            elif state == "connecting":
                self.status_pill.configure(text="● CONNECTING…", text_color=WARN)
            else:
                self.status_pill.configure(text="● OFFLINE", text_color=ERR)
            if code:
                self.code_label.configure(text=_fmt_code(code))

        self.after(0, _update)
        if state == "online" and code:
            self._append_log(f"Connected to WAN relay (code {_fmt_code(code)})")

    def _copy_code(self) -> None:
        self.clipboard_clear()
        self.clipboard_append(agent_main.active_pin)
        self.copy_btn.configure(text="Copied!")
        self.after(1400, lambda: self.copy_btn.configure(text="Copy Code"))

    def _regen_code(self) -> None:
        if self.relay_url:
            self.regen_event.set()
            self._append_log("Requested new pairing code…")
        else:
            agent_main.active_pin = f"{secrets.randbelow(1_000_000):06d}"
            self.code_label.configure(text=_fmt_code(agent_main.active_pin))
            self._append_log(f"New LAN code: {_fmt_code(agent_main.active_pin)}")

    def _start_services(self) -> None:
        def _set_pin(new_pin: str) -> None:
            agent_main.active_pin = new_pin
            self.after(0, lambda: self.code_label.configure(text=_fmt_code(new_pin)))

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
            )

        def _run_lan() -> None:
            try:
                import uvicorn

                uvicorn.run(agent_main.app, host="0.0.0.0", port=self.port, log_config=None)
            except Exception as exc:
                self._append_log(f"LAN server error: {exc}")

        threading.Thread(target=_run_lan, name="remoteit-lan", daemon=True).start()
        self._append_log(f"LAN agent ready on {self.lan_url}")

    def _on_close(self) -> None:
        self.destroy()
        os._exit(0)


if __name__ == "__main__":
    app = RemoteItApp()
    app.mainloop()
