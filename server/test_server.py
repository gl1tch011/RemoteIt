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


if __name__ == "__main__":
    unittest.main()
