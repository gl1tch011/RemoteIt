# Security Policy

## Supported Versions

Only the latest release of **RemoteIt** is actively maintained with security fixes.

## Security Architecture

- **End-to-end encryption (WAN, E2EE v2)**: Paired WAN sessions negotiate ephemeral per-client **ECDH P-256** keys bound to the active 6-digit pairing PIN (defending against relay MITM) and encrypt command/response payloads with **AES-256-GCM** (WebCrypto on the phone, `cryptography` on the desktop agent). Once an E2EE session is established, plaintext command downgrades are rejected (`HTTP 426`). The relay server only forwards opaque ciphertext and never sees session keys.
- **No accounts or persistent storage**: Commands, encrypted envelopes, and on-demand screen snapshots are relayed in memory only.
- **Ephemeral 6-digit pairing codes**: Generated with cryptographic randomness (`secrets` / `crypto.randomInt`). Clicking **New Code** or closing `RemoteIt.exe` immediately invalidates the code and disconnects all previously paired devices.
- **Brute-force & abuse protection**:
  - WAN relay: max 8 failed pairing attempts/minute per IP, max 5 failed attempts per WebSocket connection, max 150 messages/second per socket, max 5 paired clients and 64 in-flight commands per PC, max 10 agents per IP.
  - LAN server: constant-time PIN comparison (`secrets.compare_digest`) and max 10 failed attempts/minute per IP.
- **Safe file handling (Quick Drop)**: Uploaded files are streamed in 4 MB chunks with automatic cleanup of incomplete/stale uploads, sanitized against path traversal, and saved to `Downloads`. Auto-open (`open_after`) is strictly restricted to non-executable media and document formats (`.png`, `.jpg`, `.pdf`, `.txt`, `.mp3`, `.mp4`, etc.) — executables and scripts are never auto-launched.
- **Safe URL handling**: Only `http://` and `https://` URLs are allowed; dangerous URI schemes (`file:`, `javascript:`, `data:`, etc.) are rejected.
- **LAN-only mode**: Set `REMOTEIT_RELAY_URL=off` to keep all traffic strictly inside your local Wi-Fi network.
- **Windows builds & integrity**: Every `RemoteIt.exe` is built publicly from source via `.github/workflows/build-exe.yml` with `--noupx`, embedded version metadata, and a published `RemoteIt.exe.sha256` checksum.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.
Instead, report them privately via GitHub Security Advisories (`Security → Advisories → New draft security advisory`) in this repository, or contact the maintainer directly. We will acknowledge reports within 48 hours.
