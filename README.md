# RemoteIt

Control your computer remotely from **Android & iOS** over your local Wi-Fi network.

## Features

- **Volume & Media Control** — Volume up/down, quick presets (0–100%), mute/unmute, play/pause, next & previous track.
- **Open Google & Web** — One-tap **Open Google**, plus quick Google search or direct URL launch.
- **App Launcher** — Launch Chrome, VS Code, Terminal, Spotify, Discord, Calculator, Notes, Files, YouTube, and more (Windows, macOS, Linux).
- **Shutdown Timer & Power** — Schedule shutdown, restart, or sleep with presets (5m, 15m, 30m, 1h, 2h) or custom minutes, live countdown, and cancel; plus instant Lock, Sleep, Restart, and Shutdown.
- **Live PC Screen** — View a live snapshot stream of your computer screen directly from your phone.
- **Development Screen** — Built-in **Dev** tab with pairing PIN config, latency check, CPU/RAM/uptime telemetry, and live HTTP request logs.
- **6-Digit PIN Security** — Every protected endpoint requires the `X-RemoteIt-Pin` header printed when the desktop agent starts.

## Repository Structure

```text
RemoteIt/
├── server/          # Cross-platform Python (FastAPI) desktop agent
│   ├── main.py
│   ├── system_control.py
│   ├── requirements.txt
│   └── test_server.py
├── web/             # Website-style UI & live studio (served at / by the agent)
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

The terminal prints your local URL and 6-digit pairing PIN, for example:

```text
Local URL  : http://192.168.1.10:8765
Pairing PIN: 482910
```

> Tip: Set `REMOTEIT_PIN=123456` to use a fixed PIN, or `REMOTEIT_DRY_RUN=1` to test without changing volume or shutting down your PC.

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
