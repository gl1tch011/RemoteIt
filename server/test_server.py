"""Tests for the RemoteIt Desktop Agent API (runs safely in dry-run mode)."""

import os
import unittest

os.environ["REMOTEIT_DRY_RUN"] = "1"
os.environ["REMOTEIT_PIN"] = "123456"

from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402
from system_control import SystemController  # noqa: E402

HEADERS = {"X-RemoteIt-Pin": "123456"}


class RemoteItServerTests(unittest.TestCase):
    def setUp(self) -> None:
        main.active_pin = "123456"
        main.controller = SystemController(dry_run=True)
        main.request_logs.clear()
        self.client = TestClient(main.app)

    def tearDown(self) -> None:
        main.controller.cancel_power_timer()

    def test_health_is_public(self) -> None:
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()["ok"])

    def test_rejects_missing_or_wrong_pin(self) -> None:
        self.assertEqual(self.client.get("/api/status").status_code, 401)
        self.assertEqual(
            self.client.get("/api/status", headers={"X-RemoteIt-Pin": "000000"}).status_code,
            401,
        )

    def test_volume_controls(self) -> None:
        r1 = self.client.post("/api/volume", json={"action": "set", "value": 40}, headers=HEADERS)
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.json(), {"volume": 40, "muted": False})

        r2 = self.client.post("/api/volume", json={"action": "up", "step": 15}, headers=HEADERS)
        self.assertEqual(r2.json(), {"volume": 55, "muted": False})

        r3 = self.client.post("/api/volume", json={"action": "down", "step": 10}, headers=HEADERS)
        self.assertEqual(r3.json(), {"volume": 45, "muted": False})

        r4 = self.client.post("/api/volume", json={"action": "mute"}, headers=HEADERS)
        self.assertEqual(r4.json()["muted"], True)

    def test_open_google_and_search(self) -> None:
        r1 = self.client.post("/api/open-google", headers=HEADERS)
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.json()["url"], "https://www.google.com")

        r2 = self.client.post(
            "/api/open-url", json={"url": "weather baku"}, headers=HEADERS
        )
        self.assertEqual(r2.status_code, 200)
        self.assertIn("google.com/search?q=weather+baku", r2.json()["url"])

    def test_apps_list_and_launch(self) -> None:
        apps_res = self.client.get("/api/apps", headers=HEADERS)
        self.assertEqual(apps_res.status_code, 200)
        ids = {a["id"] for a in apps_res.json()["apps"]}
        self.assertIn("google", ids)
        self.assertIn("vscode", ids)

        launch = self.client.post("/api/open-app", json={"app_id": "google"}, headers=HEADERS)
        self.assertEqual(launch.status_code, 200)
        self.assertTrue(launch.json()["opened"])

        missing = self.client.post("/api/open-app", json={"app_id": "nope"}, headers=HEADERS)
        self.assertEqual(missing.status_code, 404)

    def test_shutdown_timer_lifecycle(self) -> None:
        set_res = self.client.post(
            "/api/power/timer",
            json={"action": "shutdown", "seconds": 120},
            headers=HEADERS,
        )
        self.assertEqual(set_res.status_code, 200)
        data = set_res.json()
        self.assertTrue(data["active"])
        self.assertEqual(data["action"], "shutdown")
        self.assertGreater(data["remaining_seconds"], 100)

        cancel_res = self.client.delete("/api/power/timer", headers=HEADERS)
        self.assertEqual(cancel_res.status_code, 200)
        self.assertFalse(cancel_res.json()["active"])

    def test_request_logs_recorded(self) -> None:
        self.client.get("/api/status", headers=HEADERS)
        logs = self.client.get("/api/logs", headers=HEADERS).json()["logs"]
        self.assertTrue(any(entry["path"] == "/api/status" for entry in logs))

    def test_serves_web_ui(self) -> None:
        res = self.client.get("/")
        self.assertEqual(res.status_code, 200)
        self.assertIn("RemoteIt", res.text)

    def test_pair_and_regenerate(self) -> None:
        bad = self.client.post("/api/pair", json={"code": "000000"})
        self.assertEqual(bad.status_code, 401)

        ok = self.client.post("/api/pair", json={"code": "123 456"})
        self.assertEqual(ok.status_code, 200)
        self.assertTrue(ok.json()["paired"])

        regen = self.client.post("/api/pair/regenerate", headers=HEADERS)
        self.assertEqual(regen.status_code, 200)
        new_code = regen.json()["code"]
        self.assertEqual(len(new_code), 6)
        self.assertTrue(new_code.isdigit())

        # New code works
        ok2 = self.client.post("/api/pair", json={"code": new_code})
        self.assertEqual(ok2.status_code, 200)

    def test_installed_apps_list_and_launch(self) -> None:
        self.assertEqual(self.client.get("/api/apps/installed").status_code, 401)
        res = self.client.get("/api/apps/installed?refresh=1", headers=HEADERS)
        self.assertEqual(res.status_code, 200)
        apps = res.json()["apps"]
        self.assertTrue(len(apps) >= 1)
        first = apps[0]
        self.assertTrue(first["id"].startswith("inst:"))
        self.assertEqual(first["source"], "installed")

        launch = self.client.post("/api/open-app", json={"app_id": first["id"]}, headers=HEADERS)
        self.assertEqual(launch.status_code, 200)
        self.assertTrue(launch.json()["opened"])

        bad = self.client.post("/api/open-app", json={"app_id": "inst:deadbeef0000"}, headers=HEADERS)
        self.assertEqual(bad.status_code, 404)

        from relay_client import dispatch_command

        status, data = dispatch_command(main.controller, "GET", "/api/apps/installed?refresh=1", None)
        self.assertEqual(status, 200)
        self.assertTrue(any(a["id"] == first["id"] for a in data["apps"]))

    def test_lan_wan_mode_and_qr_selection(self) -> None:
        from system_control import build_qr_target, has_lan_network, resolve_connection_mode

        self.assertTrue(has_lan_network("192.168.43.15"))
        self.assertTrue(has_lan_network("172.20.10.3"))
        self.assertTrue(has_lan_network("10.0.0.12"))
        self.assertFalse(has_lan_network("127.0.0.1"))
        self.assertFalse(has_lan_network("169.254.12.34"))
        self.assertFalse(has_lan_network("0.0.0.0"))

        # Hotspot / Wi-Fi connected, NO internet -> LAN mode & LAN QR
        mode = resolve_connection_mode(has_lan=True, has_internet=False, relay_enabled=True, relay_state="offline")
        self.assertEqual(mode, "lan")
        qr = build_qr_target(mode, "https://remoteit.app", "http://192.168.43.15:8765", "123456", has_lan=True, has_internet=False)
        self.assertEqual(qr, ("http://192.168.43.15:8765/?code=123456", "LAN", "192.168.43.15:8765"))

        # Even while relay is trying to connect, if there is no internet -> LAN mode immediately
        mode_conn_no_net = resolve_connection_mode(has_lan=True, has_internet=False, relay_enabled=True, relay_state="connecting")
        self.assertEqual(mode_conn_no_net, "lan")

        # Both network & internet (relay online) -> WAN mode & WAN QR
        mode_wan = resolve_connection_mode(has_lan=True, has_internet=True, relay_enabled=True, relay_state="online")
        self.assertEqual(mode_wan, "wan")
        qr_wan = build_qr_target(mode_wan, "https://remoteit.app", "http://192.168.43.15:8765", "123456", has_lan=True, has_internet=True)
        self.assertEqual(qr_wan, ("https://remoteit.app/?code=123456", "WAN", "remoteit.app"))

        # Neither network nor internet -> offline & no QR
        mode_off = resolve_connection_mode(has_lan=False, has_internet=False, relay_enabled=True, relay_state="offline")
        self.assertEqual(mode_off, "offline")
        self.assertIsNone(build_qr_target(mode_off, "https://remoteit.app", "http://127.0.0.1:8765", "123456", has_lan=False, has_internet=False))

    def test_get_lan_ip_prefers_physical_hotspot_over_virtual(self) -> None:
        import socket as _socket
        from types import SimpleNamespace
        from unittest.mock import patch
        import system_control

        fake_addrs = {
            "vEthernet (WSL)": [SimpleNamespace(family=_socket.AF_INET, address="172.24.16.1")],
            "Wi-Fi": [SimpleNamespace(family=_socket.AF_INET, address="192.168.43.15")],
            "Loopback": [SimpleNamespace(family=_socket.AF_INET, address="127.0.0.1")],
        }
        fake_stats = {
            "vEthernet (WSL)": SimpleNamespace(isup=True),
            "Wi-Fi": SimpleNamespace(isup=True),
            "Loopback": SimpleNamespace(isup=True),
        }
        fake_psutil = SimpleNamespace(
            net_if_addrs=lambda: fake_addrs,
            net_if_stats=lambda: fake_stats,
        )
        with patch.object(system_control, "_probe_route_ips", return_value=[]):
            with patch.dict("sys.modules", {"psutil": fake_psutil}):
                self.assertEqual(system_control.get_lan_ip(), "192.168.43.15")

    def test_security_fail_closed_pin_and_cors(self) -> None:
        # Empty PIN must fail closed (503), never bypass auth
        main.active_pin = ""
        self.assertEqual(self.client.get("/api/status").status_code, 503)
        main.active_pin = "123456"

        # CORS allows official RemoteIt origin and rejects arbitrary public sites
        ok_cors = self.client.get("/api/health", headers={"Origin": "https://remoteit.app"})
        self.assertEqual(ok_cors.headers.get("access-control-allow-origin"), "https://remoteit.app")

        bad_cors = self.client.get("/api/health", headers={"Origin": "https://evil.example"})
        self.assertIsNone(bad_cors.headers.get("access-control-allow-origin"))

    def test_brightness_100_and_gamma_fallback(self) -> None:
        from unittest.mock import patch
        import system_control

        # 1. API sets brightness to 100% cleanly
        res = self.client.post("/api/brightness", json={"level": 100}, headers=HEADERS)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {"brightness": 100, "supported": True})
        st = self.client.get("/api/status", headers=HEADERS).json()
        self.assertEqual(st["brightness"], 100)

        # 2. On Windows, if hardware methods fail and gamma fallback runs,
        # _read_win_brightness must keep 100 instead of snapping back to stale WMI 50
        ctrl = SystemController(dry_run=False)
        with patch.object(system_control, "SYSTEM", "Windows"), \
             patch.object(ctrl, "_set_brightness_wmi_lcd", return_value=False), \
             patch.object(ctrl, "_set_brightness_dxva2", return_value=False), \
             patch.object(ctrl, "_set_brightness_gamma", return_value=True):
            out = ctrl.set_brightness(100)
            self.assertEqual(out, {"brightness": 100, "supported": True})
            ctrl._brightness_cache_at = 0.0  # expire cache to simulate 4s later status poll
            self.assertEqual(ctrl._read_win_brightness(), 100)

    def test_e2ee_v2_pin_binding_and_roundtrip(self) -> None:
        import base64
        import hashlib
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from e2ee import E2EESession

        client_priv = ec.generate_private_key(ec.SECP256R1())
        client_pub_b64 = base64.b64encode(
            client_priv.public_key().public_bytes(
                serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
            )
        ).decode("ascii")

        sess = E2EESession()
        reply = sess.handshake(client_pub_b64, pin="482910", version=2)
        self.assertTrue(reply["ok"])
        self.assertEqual(reply["v"], 2)

        peer_pub = ec.EllipticCurvePublicKey.from_encoded_point(
            ec.SECP256R1(), base64.b64decode(reply["public_key"])
        )
        shared = client_priv.exchange(ec.ECDH(), peer_pub)
        good_key = hashlib.sha256(shared + b"|remoteit|482910").digest()
        wrong_key = hashlib.sha256(shared + b"|remoteit|000000").digest()

        env = sess.encrypt_json({"status": 200, "data": {"ok": True}})
        iv = base64.b64decode(env["iv"])
        ct = base64.b64decode(env["ct"])
        self.assertIn(b'"ok":true', AESGCM(good_key).decrypt(iv, ct, None))
        with self.assertRaises(Exception):
            AESGCM(wrong_key).decrypt(iv, ct, None)

    def test_chunked_upload_ordering_and_stale_part_cleanup(self) -> None:
        import base64
        import tempfile
        from pathlib import Path

        b1 = base64.b64encode(b"hello ").decode("ascii")
        b2 = base64.b64encode(b"world").decode("ascii")
        r0 = self.client.post(
            "/api/upload/chunk",
            json={"upload_id": "up1", "filename": "note.txt", "chunk_index": 0, "total_chunks": 2, "data_base64": b1},
            headers=HEADERS,
        )
        self.assertEqual(r0.status_code, 200)
        # Duplicate chunk 0 must be rejected instead of corrupting file
        dup = self.client.post(
            "/api/upload/chunk",
            json={"upload_id": "up1", "filename": "note.txt", "chunk_index": 0, "total_chunks": 2, "data_base64": b1},
            headers=HEADERS,
        )
        self.assertEqual(dup.status_code, 400)
        # Next sequential chunk succeeds
        r1 = self.client.post(
            "/api/upload/chunk",
            json={"upload_id": "up1", "filename": "note.txt", "chunk_index": 1, "total_chunks": 2, "data_base64": b2},
            headers=HEADERS,
        )
        self.assertEqual(r1.status_code, 200)
        self.assertTrue(r1.json()["done"])

        # Stale .part cleanup removes abandoned files older than threshold
        with tempfile.TemporaryDirectory() as td:
            stale = Path(td) / ".remoteit_upload_old123.part"
            stale.write_bytes(b"partial")
            os.utime(stale, (0, 0))
            removed = SystemController._cleanup_stale_upload_parts(Path(td), max_age_sec=60.0)
            self.assertEqual(removed, 1)
            self.assertFalse(stale.exists())

    def test_linux_pactl_mixer_parser(self) -> None:
        sample = (
            'Sink Input #42\n'
            '\tMute: no\n'
            '\tVolume: front-left: 52428 /  80% / -5.81 dB\n'
            '\tProperties:\n'
            '\t\tapplication.name = "Firefox"\n'
            'Sink Input #99\n'
            '\tMute: yes\n'
            '\tVolume: front-left: 32768 /  50% / -18.06 dB\n'
            '\tProperties:\n'
            '\t\tapplication.name = "Spotify"\n'
        )
        parsed = SystemController._parse_pactl_mixer(sample)
        self.assertEqual(
            parsed,
            [
                {"pid": 42, "name": "Firefox", "volume": 80, "muted": False},
                {"pid": 99, "name": "Spotify", "volume": 50, "muted": True},
            ],
        )


if __name__ == "__main__":
    unittest.main()
