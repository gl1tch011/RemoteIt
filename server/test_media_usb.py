# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
import os
import struct
import unittest

os.environ["REMOTEIT_DRY_RUN"] = "1"

from media_devices import PhoneMediaHub  # noqa: E402
from relay_client import dispatch_command  # noqa: E402
from system_control import SystemController  # noqa: E402
from usb_detector import USBPhoneWatcher  # noqa: E402


class TestMediaHubAndUSB(unittest.TestCase):
    def setUp(self) -> None:
        self.controller = SystemController()
        self.hub = PhoneMediaHub(dry_run=True)
        self.usb = USBPhoneWatcher(port=8765, get_pin=lambda: "123456")

    def tearDown(self) -> None:
        self.hub.shutdown()
        self.usb.stop()

    def test_media_hub_start_push_stop(self) -> None:
        st0 = self.hub.get_status()
        self.assertFalse(st0["cam_active"])
        self.assertFalse(st0["mic_active"])

        st1 = self.hub.start(cam=True, mic=True, width=1920, height=1080, fps=60, sample_rate=48000, transport="usb")
        self.assertTrue(st1["cam_active"])
        self.assertTrue(st1["mic_active"])
        self.assertEqual(st1["cam_width"], 1920)
        self.assertEqual(st1["cam_height"], 1080)
        self.assertEqual(st1["cam_fps_target"], 60)
        self.assertEqual(st1["transport"], "usb")

        # Push dummy video & audio frames
        self.assertTrue(self.hub.push_video_jpeg(b"\xff\xd8\xff\xd9", transport="usb"))
        pcm = struct.pack("<8h", 1000, -1000, 2000, -2000, 1500, -1500, 500, -500)
        self.assertTrue(self.hub.push_audio_pcm(pcm, sample_rate=48000, channels=1, transport="usb"))
        st_live = self.hub.get_status()
        self.assertGreater(st_live["mic_level"], 0.0)

        st2 = self.hub.stop(cam=True, mic=True)
        self.assertFalse(st2["cam_active"])
        self.assertFalse(st2["mic_active"])

    def test_relay_dispatch_media_and_usb(self) -> None:
        code, data = dispatch_command(
            self.controller, "GET", "/api/media-hub/status", None,
            media_hub=self.hub, usb_watcher=self.usb,
        )
        self.assertEqual(code, 200)
        self.assertIn("cam_drivers", data)
        self.assertIn("usb", data)

        code, data = dispatch_command(
            self.controller, "POST", "/api/media-hub/start",
            {"cam": True, "mic": True, "width": 1280, "height": 720, "fps": 30, "transport": "wan"},
            media_hub=self.hub, usb_watcher=self.usb,
        )
        self.assertEqual(code, 200)
        self.assertTrue(data["cam_active"])
        self.assertTrue(data["mic_active"])

        code, data = dispatch_command(
            self.controller, "POST", "/api/media-hub/stop",
            {"cam": True, "mic": True},
            media_hub=self.hub, usb_watcher=self.usb,
        )
        self.assertEqual(code, 200)
        self.assertFalse(data["cam_active"])
        self.assertFalse(data["mic_active"])

        code, usb_data = dispatch_command(
            self.controller, "GET", "/api/usb/status", None,
            media_hub=self.hub, usb_watcher=self.usb,
        )
        self.assertEqual(code, 200)
        self.assertIn("mode", usb_data)
        self.assertIn("usb_url", usb_data)


if __name__ == "__main__":
    unittest.main()
