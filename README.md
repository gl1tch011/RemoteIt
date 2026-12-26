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
- **Siri-Style Multilingual Voice Assistant** — Universal voice control with an interactive WebGL2 `<CrystalizedBall />` orb, optional spoken replies, and Windows system commands.
- **Landscape Stream Deck** — Curated daily apps with real Windows PNG icons, custom PC app shortcuts (`+ Deck Apps`), running highlights, and pinned favorites.
- **Deep Windows System Controls** — Battery saver & power plans, dark/light mode, Wi-Fi & Bluetooth, Windows settings, Recycle Bin, quick folders, window snapping, and audio output switching.
- **Exact Volume, 3-Layer Brightness & Per-App Mixer** — Real-time Windows master volume (`pycaw`), 3-layer screen brightness (`Dxva2` DDC/CI + WMI + GDI gamma fallback), per-app mixer, and audio output switcher.
- **Touchpad, Keyboard & Shortcuts** — 1-finger move/tap, 2-finger scroll/right-click, Unicode text input, and quick Windows shortcuts (`Alt+Tab`, `Win+Shift+S`, `Ctrl+Shift+Esc`, `F11`).
- **Live Screen & Multi-Monitor** — Flicker-free live screen preview, tap-to-click, snapshot saving, and monitor switching.
- **Air Laser, Air Draw & Presenter** — On-screen click-through laser pointer, live freehand annotation overlay, and PowerPoint controls with stopwatch.
- **Media & Now Playing** — Global media keys (works on Desktop & background), dynamic play/pause state, and live track display for Spotify, YouTube, YouTube Music, SoundCloud, and VLC.
- **Quick Drop, Reverse Drop & Clipboard Sync** — Send files up to 5 MB from phone to PC (`Downloads`), share files from PC back to your phone, and sync clipboards both ways.
- **Power, Timers & Focus Overlay** — Lock, sleep, hibernate, restart, shutdown, countdown timer, Wake-on-LAN, and on-screen Pomodoro pill.
- **Desktop Quality-of-Life & Reliability** — Live connected phone name + 1-click disconnect, SHA-256 verified 1-click Auto-Updater, Start-in-tray option, close-to-tray dialog, idempotent Boss Key, full PWA installability, and 60-minute Cloud Run WebSocket stability with 250ms auto-reconnect.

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

## Running on macOS & Linux (No `git` Required)

**Linux (Ubuntu / Debian / etc.):**
```bash
wget -qO- https://remoteit.app/install.sh | bash
```

**macOS (or Linux with `curl`):**
```bash
curl -fsSL https://remoteit.app/install.sh | bash
```

The installer downloads RemoteIt into `~/RemoteIt`, creates `server/.venv` (automatically installing `python3-venv` on Ubuntu/Debian if missing), installs dependencies, and opens the GUI (`desktop_app.py`) — or falls back to terminal mode (`main.py`) if Tkinter is not available.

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

## Code Signing Policy

Free code signing is provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

- **Maintainer / Approver:** [@gl1tch011](https://github.com/gl1tch011)
- **Privacy Policy:** [remoteit.app/privacy](https://remoteit.app/privacy) (zero accounts, no telemetry, no stored user data)
- **Build & Provenance:** Official Windows binaries (`RemoteIt.exe`) are built directly from this repository via GitHub Actions ([`.github/workflows/build-exe.yml`](.github/workflows/build-exe.yml)) and published alongside their SHA-256 checksum.

## Security

See [SECURITY.md](SECURITY.md) for the security architecture and vulnerability reporting process.

## License

MIT © 2026 [gl1tch011](https://github.com/gl1tch011). See [LICENSE](LICENSE).
