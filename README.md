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
- **Siri-Style Voice Assistant (TR / EN)** — Bilingual Turkish & English voice control with an interactive WebGL2 `<CrystalizedBall />` orb, fast speech commit, optional spoken replies, and Windows system commands.
- **Landscape Stream Deck** — Full-screen horizontal app & macro deck that automatically scans installed PC applications, highlights running apps, and supports pinned favorites.
- **Deep Windows System Controls** — Battery saver & power plans, dark/light mode, Wi-Fi & Bluetooth, Windows settings, Recycle Bin, quick folders, window snapping, and audio output switching.
- **Volume, Brightness & Per-App Mixer** — Master volume & screen brightness sliders, mute, equalizer feedback, per-app volume/mute controls (Windows), and audio output switcher.
- **Touchpad, Keyboard & Shortcuts** — 1-finger move/tap, 2-finger scroll/right-click, Unicode text input, and common OS shortcuts.
- **Live Screen & Multi-Monitor** — On-demand or auto-refresh screen capture, tap-to-click, snapshot saving, and monitor switching.
- **Air Laser, Air Draw & Presenter** — On-screen click-through laser pointer, live freehand annotation overlay, and PowerPoint controls with stopwatch.
- **Media & Now Playing** — Play/pause, next/previous, and live track display for Spotify, YouTube, YouTube Music, SoundCloud, and VLC.
- **Quick Drop, Reverse Drop & Clipboard Sync** — Send files up to 5 MB from phone to PC (`Downloads`), share files from PC back to your phone, and sync clipboards both ways.
- **Power, Timers & Focus Overlay** — Lock, sleep, hibernate, restart, shutdown, countdown timer, Wake-on-LAN, and on-screen Pomodoro pill.
- **Privacy, Safety & Reliability** — Screen curtain (blackout), idempotent Boss Key (mute + pause + minimize all), single-instance desktop lock, background system tray persistence, and seamless WAN auto-reconnect.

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

## Code Signing Policy

Free code signing is provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

- **Maintainer / Approver:** [@gl1tch011](https://github.com/gl1tch011)
- **Privacy Policy:** [remoteit.app/privacy](https://remoteit.app/privacy) (zero accounts, no telemetry, no stored user data)
- **Build & Provenance:** Official Windows binaries (`RemoteIt.exe`) are built directly from this repository via GitHub Actions ([`.github/workflows/build-exe.yml`](.github/workflows/build-exe.yml)) and published alongside their SHA-256 checksum.

## Security

See [SECURITY.md](SECURITY.md) for the security architecture and vulnerability reporting process.

## License

MIT © 2026 [gl1tch011](https://github.com/gl1tch011). See [LICENSE](LICENSE).
