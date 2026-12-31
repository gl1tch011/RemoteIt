<div align="center">
  <a href="https://remoteit.app">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.svg" />
      <img alt="RemoteIt — Control your PC from your phone" src="docs/assets/banner-dark.svg" width="100%" />
    </picture>
  </a>

  <p>
    <a href="https://github.com/gl1tch011/RemoteIt/releases/latest">
      <img src="https://img.shields.io/github/v/release/gl1tch011/RemoteIt?style=flat-square&color=76DCB4&label=release" alt="Latest Release" />
    </a>
    <a href="https://github.com/gl1tch011/RemoteIt/releases">
      <img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fremoteit-relay.cloud.run%2Fapi%2Fbadge%2Fdownloads&style=flat-square" alt="Total Downloads" />
    </a>
    <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-1E293B?style=flat-square" alt="Platforms" />
    <a href="SECURITY.md">
      <img src="https://img.shields.io/badge/E2EE%20v2-ECDH%20P--256%20%2B%20AES--256--GCM-10B981?style=flat-square" alt="E2EE v2" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/github/license/gl1tch011/RemoteIt?style=flat-square&color=94A3B8" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="https://remoteit.app"><strong>Website</strong></a> ·
    <a href="https://github.com/gl1tch011/RemoteIt/releases/latest/download/RemoteIt.exe"><strong>Download RemoteIt.exe</strong></a> ·
    <a href="#preview"><strong>Preview</strong></a> ·
    <a href="#why-remoteit"><strong>Comparison</strong></a> ·
    <a href="#features"><strong>Features</strong></a> ·
    <a href="#running-on-macos--linux-no-git-required"><strong>macOS &amp; Linux</strong></a> ·
    <a href="SECURITY.md"><strong>Security</strong></a>
  </p>
</div>

---

## Preview

### Website (`remoteit.app`)

<p align="center">
  <img src="docs/assets/landing.gif" alt="RemoteIt Website Landing Page" width="800" />
</p>

### PC Desktop App & Mobile Controller

<table>
  <tr>
    <th align="center">PC Desktop App (<code>RemoteIt.exe</code>)</th>
    <th align="center">Mobile Web Controller (PWA)</th>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img src="docs/assets/desktop.gif" alt="RemoteIt PC Desktop App" width="340" />
      <br />
      <sub>6-digit pairing code, QR modal, live activity log, Reverse Drop &amp; Stream Deck</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/assets/mobile.gif" alt="RemoteIt Mobile Web Controller" width="260" />
      <br />
      <sub>PIN pairing, volume/brightness, touchpad, apps, voice assistant, timers &amp; telemetry</sub>
    </td>
  </tr>
</table>

### Voice Assistant (WebGL2 Orb) & Landscape Stream Deck

<table>
  <tr>
    <th align="center">Siri-Style Multilingual Voice Assistant</th>
    <th align="center">Landscape Stream Deck &amp; Macros</th>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img src="docs/assets/voice-orb.gif" alt="RemoteIt WebGL2 Voice Assistant Orb" width="240" />
      <br />
      <sub>Interactive WebGL2 <code>&lt;CrystalizedBall /&gt;</code> orb, live transcript &amp; spoken replies</sub>
    </td>
    <td align="center" valign="middle">
      <img src="docs/assets/stream-deck.gif" alt="RemoteIt Landscape Stream Deck" width="540" />
      <br />
      <sub>Real app icons, live running indicators, custom macros, search &amp; pinned favorites</sub>
    </td>
  </tr>
</table>

## Why RemoteIt?

| Feature | **RemoteIt** | TeamViewer / AnyDesk | Unified Remote |
| :--- | :---: | :---: | :---: |
| **Zero accounts & zero sign-up** | ✅ | ❌ | ⚠️ Paid features |
| **No phone app store install (PWA)** | ✅ | ❌ | ❌ |
| **Works over WAN (anywhere) & LAN** | ✅ | ✅ | ❌ LAN / BT only |
| **PIN-bound E2EE v2 (zero-knowledge relay)** | ✅ | ⚠️ Closed source | ❌ |
| **Siri-style Voice Assistant + Stream Deck** | ✅ | ❌ | ❌ |
| **Unlimited chunked file transfer (2-way)** | ✅ | ⚠️ Limits | ❌ |
| **100% Free, Open Source & Self-Hostable** | ✅ MIT | ❌ | ❌ |

## How It Works

1. Download and run **[RemoteIt.exe](https://github.com/gl1tch011/RemoteIt/releases/latest/download/RemoteIt.exe)** on your Windows PC (no installation or Python required — or use the 1-line installer on macOS/Linux below).
2. Open **[https://remoteit.app](https://remoteit.app)** on your phone.
3. Enter the **6-digit pairing code** (or scan the **QR code**) shown in the desktop window.

```mermaid
flowchart LR
    Phone["📱 Phone Browser / PWA<br/>(remoteit.app)"]
    Relay["☁️ Stateless WAN Relay<br/>(Zero-knowledge ciphertext)"]
    PC["🖥️ PC Desktop Agent<br/>(Windows · macOS · Linux)"]

    Phone <-->|"E2EE v2 (PIN-bound ECDH P-256 + AES-256-GCM)"| Relay
    Relay <-->|"WebSocket Tunnel"| PC
    Phone <-. "Optional Direct LAN Mode (Wi-Fi)" .-> PC
```

## Features

<details open>
<summary><strong>🔐 Security, Voice Assistant &amp; Stream Deck</strong></summary>

- **End-to-End Encryption (E2EE v2)** — Ephemeral PIN-bound ECDH P-256 + AES-256-GCM encryption with plaintext downgrade protection between your phone and PC over the WAN relay.
- **Siri-Style Multilingual Voice Assistant** — Universal voice control with an interactive WebGL2 `<CrystalizedBall />` orb, optional spoken replies, and system commands.
- **Landscape Stream Deck** — Curated daily apps with real Windows PNG icons, custom PC app shortcuts (`+ Deck Apps`), custom keyboard/URL macros, running highlights, and pinned favorites.

</details>

<details open>
<summary><strong>🎛️ System Controls, Audio, Brightness &amp; Media</strong></summary>

- **Deep System Controls** — Battery saver & power plans, dark/light mode, Wi-Fi & Bluetooth, Windows settings, Recycle Bin, quick folders, window snapping, and audio output switching.
- **Exact Volume, 3-Layer Brightness & Per-App Mixer** — Real-time Windows master volume (`pycaw`), Linux `pactl` per-app mixer, 3-layer screen brightness (`Dxva2` DDC/CI + WMI + GDI gamma fallback), and audio output switcher.
- **Media & Now Playing** — Global media keys (works on Desktop & background), dynamic play/pause state, and live track display for Spotify, YouTube, YouTube Music, SoundCloud, and VLC.

</details>

<details>
<summary><strong>🖱️ Touchpad, Live Screen, Air Laser &amp; Presenter</strong></summary>

- **Touchpad, Keyboard & Shortcuts** — 1-finger move/tap, 2-finger scroll/right-click, Unicode text input, and quick shortcuts (`Alt+Tab`, `Win+Shift+S`, `Ctrl+Shift+Esc`, `F11`).
- **Live Screen & Multi-Monitor** — Flicker-free live screen preview with `Fast` / `Balanced` / `HD` modes, tap-to-click, snapshot saving, monitor switching, and Linux Wayland capture fallback.
- **Air Laser, Air Draw & Presenter** — On-screen click-through laser pointer, live freehand annotation overlay, and PowerPoint controls with stopwatch.

</details>

<details>
<summary><strong>📦 Unlimited File Drop, Power Timers &amp; Desktop QoL</strong></summary>

- **Quick Drop, Reverse Drop & Clipboard Sync** — Send files of any size via 4 MB chunked streaming between phone and PC (`Downloads`), and sync clipboards both ways.
- **Power, Timers & Focus Overlay** — Lock, sleep, hibernate, restart, shutdown, countdown timer, Wake-on-LAN, and on-screen Pomodoro pill.
- **Desktop Quality-of-Life & Reliability** — Live connected phone name + 1-click disconnect, SHA-256 verified 1-click Auto-Updater, Start-in-tray option, close-to-tray dialog, idempotent Boss Key, full PWA installability, and 60-minute Cloud Run WebSocket stability with 250ms auto-reconnect.

</details>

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

## Contributing

Bug reports, macOS/Linux hardware feedback, and pull requests are welcome! Use the [Issue Templates](https://github.com/gl1tch011/RemoteIt/issues/new/choose) to report a bug or suggest a feature.

## Star History

<a href="https://www.star-history.com/#gl1tch011/RemoteIt&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=gl1tch011/RemoteIt&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=gl1tch011/RemoteIt&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=gl1tch011/RemoteIt&type=Date" width="680" />
  </picture>
</a>

## License

MIT © 2026 [gl1tch011](https://github.com/gl1tch011). See [LICENSE](LICENSE).
