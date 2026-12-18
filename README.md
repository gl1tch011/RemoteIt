# RemoteIt

Control your computer remotely from **anywhere in the world (WAN)** or over **local Wi-Fi (LAN)** — from **Android, iOS, or any browser**.

- **Live WAN Control & Relay:** https://remoteit-732466503105.us-east1.run.app
- **GitHub Pages Mirror:** https://gl1tch011.github.io/RemoteIt/

## How WAN Control Works (Zero Port-Forwarding)

1. Your PC runs `server/main.py` and opens an encrypted outbound WebSocket (`WSS`) to the hosted Cloud Run relay (`relay/`).
2. The relay assigns a **6-digit pairing code** printed in your terminal.
3. Open the live URL on your phone or browser from anywhere, enter the **6-digit pairing code**, and control your PC.

## Features

- **Volume & Media Control** — Volume up/down, quick presets (0–100%), mute/unmute, play/pause, next & previous track.
- **Open Google & Web** — One-tap **Open Google**, plus quick Google search or direct URL launch.
- **App Launcher** — Launch Chrome, VS Code, Terminal, Spotify, Discord, Calculator, Notes, Files, YouTube, and more (Windows, macOS, Linux).
- **Shutdown Timer & Power** — Schedule shutdown, restart, or sleep with presets (5m, 15m, 30m, 1h, 2h) or custom minutes, live countdown, and cancel; plus instant Lock, Sleep, Restart, and Shutdown.
- **Live PC Screen** — Capture live JPEG snapshots of your primary desktop monitor over WAN or LAN.
- **Development Screen** — Built-in **Dev** tab with pairing config, latency, CPU/RAM/uptime telemetry, and live request logs.
- **6-Digit Pairing Code Security** — Every remote session pairs with a 6-digit code with per-IP rate limiting on the relay.

## Repository Structure

```text
RemoteIt/
├── relay/           # Hosted Node.js WebSocket WAN relay (Google Cloud Run)
│   ├── server.js
│   ├── package.json
│   └── test_relay.js
├── server/          # Cross-platform Python (FastAPI) desktop agent
│   ├── main.py
│   ├── relay_client.py
│   ├── system_control.py
│   ├── requirements.txt
│   └── test_server.py
├── web/             # Website-style UI & live studio (served by relay & agent)
│   ├── index.html
│   ├── styles.css
│   └── app.js
└── mobile/          # React Native (Expo) app for Android & iOS
    ├── App.tsx
    ├── app.json
    ├── package.json
    └── src/
```

## Quick Start

### 1. Run the Desktop Agent (on your computer)

```bash
cd server
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python main.py
```

The agent automatically connects to the live WAN relay (`https://remoteit-732466503105.us-east1.run.app`) and prints your **6-digit pairing code**.

> Tip: Set `REMOTEIT_RELAY_URL=off` for LAN-only mode, `REMOTEIT_PIN=123456` for a fixed PIN, or `REMOTEIT_DRY_RUN=1` to test without changing volume or shutting down your PC.

### 2. Run the Mobile App (Android & iOS)

```bash
cd mobile
npm install
npx expo start
```

- Scan the QR code with **Expo Go** on **Android** or **iOS** (or press `a` for Android emulator / `i` for iOS simulator).
- Open the **Dev** tab in the app, enter your computer's Local URL (e.g. `http://192.168.1.10:8765`) and 6-digit PIN, and tap **Connect & Test**.

## API Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Public health check |
| `GET` | `/api/status` | System telemetry, volume, and active power timer |
| `GET` | `/api/apps` | List available apps |
| `POST` | `/api/volume` | `{ "action": "up" \| "down" \| "mute" \| "set", "value"?: 0-100 }` |
| `POST` | `/api/media` | `{ "action": "play_pause" \| "next" \| "prev" }` |
| `POST` | `/api/open-google` | Open Google (optional `?query=...`) |
| `POST` | `/api/open-url` | `{ "url": "..." }` (URL or Google search term) |
| `POST` | `/api/open-app` | `{ "app_id": "vscode" }` |
| `POST` | `/api/power` | `{ "action": "lock" \| "sleep" \| "restart" \| "shutdown" }` |
| `GET/POST/DELETE` | `/api/power/timer` | Read, schedule, or cancel shutdown/restart/sleep timer |
| `GET` | `/api/screen` | JPEG snapshot of primary desktop monitor |
| `GET/DELETE` | `/api/logs` | View or clear recent HTTP command logs |
