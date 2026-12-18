# RemoteIt

Control your computer remotely from your phone — over **WAN** (anywhere, no port forwarding) or **local Wi-Fi (LAN)** — using a temporary **6-digit pairing code** or **QR code**.

- **Website:** https://remoteit.app
- **Windows Download:** [RemoteIt.exe (latest)](https://github.com/gl1tch011/RemoteIt/releases/latest/download/RemoteIt.exe)
- **Author:** [@gl1tch011](https://github.com/gl1tch011)

## How It Works

1. Download and run **RemoteIt.exe** on your Windows PC (no installation or Python required).
2. Open **https://remoteit.app** on your phone.
3. Enter the **6-digit pairing code** (or scan the QR code) shown in the desktop window.

## Features

- **End-to-End Encryption (E2EE)** — Ephemeral ECDH P-256 + AES-256-GCM encryption between your phone and PC over the WAN relay.
- **Volume & Per-App Mixer** — Master volume slider, mute, equalizer feedback, per-app volume/mute controls (Windows), and audio output switcher.
- **Touchpad, Keyboard & Shortcuts** — 1-finger move/tap, 2-finger scroll/right-click, Unicode text input, and common OS shortcuts.
- **Live Screen & Multi-Monitor** — On-demand or auto-refresh screen capture, tap-to-click, snapshot saving, and monitor switching.
- **Air Laser, Air Draw & Presenter** — On-screen click-through laser pointer, live freehand annotation overlay, and PowerPoint controls with stopwatch.
- **Apps, Stream Deck & Task Switcher** — Quick app launcher, custom macro tiles (shortcuts or URLs), and open window focus/close.
- **Media & Now Playing** — Play/pause, next/previous, and live track display for Spotify, YouTube, YouTube Music, SoundCloud, and VLC.
- **Quick Drop & Reverse Drop** — Send files up to 5 MB from phone to PC (`Downloads`) or share a file from PC back to your phone.
- **Clipboard Sync & Voice Control** — Two-way clipboard sync and voice commands (EN / AZ / TR).
- **Power, Timers & Focus Overlay** — Lock, sleep, restart, shutdown, countdown timer, Wake-on-LAN, and on-screen Pomodoro pill.
- **Privacy & Safety** — Screen curtain (blackout), Boss Key (with optional shake-to-trigger), quick scenes, and live activity log.
- **Desktop Convenience** — Minimize to system tray, optional start with Windows, and automatic update notifications.

## Repository Structure

```text
RemoteIt/
├── server/          # Python desktop GUI (CustomTkinter) & FastAPI agent
│   ├── desktop_app.py
│   ├── main.py
│   ├── relay_client.py
│   ├── system_control.py
│   ├── e2ee.py
│   └── requirements.txt
├── relay/           # Self-hostable Node.js WebSocket WAN relay
│   ├── server.js
│   ├── package.json
│   └── test_relay.js
└── web/             # Desktop landing page & mobile web controller
```

## Running from Source (macOS & Linux)

```bash
git clone https://github.com/gl1tch011/RemoteIt.git
cd RemoteIt
bash server/run.sh
```

The launcher creates `server/.venv`, installs dependencies, and opens the GUI (`desktop_app.py`) — or falls back to terminal mode (`main.py`) if Tkinter is not installed.

> **Note:** macOS and Linux support is experimental and has not been tested on real hardware yet because the developer does not own a Mac or Linux machine. Issues and PRs are welcome!

Environment options:
- `REMOTEIT_RELAY_URL=off` — Run in LAN-only mode (no external traffic).
- `REMOTEIT_RELAY_URL=https://your-relay.example.com` — Point to your own self-hosted relay.
- `REMOTEIT_PIN=123456` — Use a fixed pairing code.
- `REMOTEIT_DRY_RUN=1` — Test without triggering OS actions.

## Self-Hosting the Relay

```bash
cd relay
npm install
npm start
```

## Security

See [SECURITY.md](SECURITY.md) for the security architecture and vulnerability reporting process.

## License

MIT © 2026 [gl1tch011](https://github.com/gl1tch011). See [LICENSE](LICENSE).
