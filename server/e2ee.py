# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
"""Lightweight ephemeral ECDH P-256 + AES-256-GCM E2EE helper for RemoteIt.

Encrypts WAN relay command/response payloads end-to-end between the phone
browser (WebCrypto API) and the Windows desktop agent so the hosted relay
server only ever sees opaque ciphertext.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
from typing import Any


class E2EESession:
    def __init__(self) -> None:
        self._key: bytes | None = None
        self._available = self._check()

    @staticmethod
    def _check() -> bool:
        try:
            import cryptography.hazmat.primitives.asymmetric.ec  # noqa: F401
            import cryptography.hazmat.primitives.ciphers.aead  # noqa: F401
            return True
        except Exception:
            return False

    @property
    def active(self) -> bool:
        return self._key is not None

    def handshake(self, client_pub_b64: str, pin: str = "", version: int = 1) -> dict[str, Any]:
        """Receive client's uncompressed P-256 public key (65 bytes, base64) and return ours."""
        if not self._available:
            return {"ok": False, "supported": False}
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec

        client_raw = base64.b64decode(client_pub_b64)
        client_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), client_raw)
        priv = ec.generate_private_key(ec.SECP256R1())
        shared = priv.exchange(ec.ECDH(), client_pub)
        clean_pin = "".join(ch for ch in str(pin or "") if ch.isdigit())[:6]
        if int(version) >= 2 and len(clean_pin) == 6:
            # Bind derived AES-256 key to the active pairing code to defend against relay MITM
            key_material = shared + f"|remoteit|{clean_pin}".encode("utf-8")
            self._key = hashlib.sha256(key_material).digest()
            negotiated_v = 2
        else:
            self._key = hashlib.sha256(shared).digest()
            negotiated_v = 1
        pub_raw = priv.public_key().public_bytes(
            encoding=serialization.Encoding.X962,
            format=serialization.PublicFormat.UncompressedPoint,
        )
        return {
            "ok": True,
            "supported": True,
            "v": negotiated_v,
            "public_key": base64.b64encode(pub_raw).decode("ascii"),
        }

    def encrypt_json(self, obj: Any) -> dict[str, str]:
        assert self._key is not None
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        iv = os.urandom(12)
        pt = json.dumps(obj, separators=(",", ":")).encode("utf-8")
        ct = AESGCM(self._key).encrypt(iv, pt, None)
        return {
            "iv": base64.b64encode(iv).decode("ascii"),
            "ct": base64.b64encode(ct).decode("ascii"),
        }

    def decrypt_json(self, envelope: dict[str, Any]) -> Any:
        assert self._key is not None
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        iv = base64.b64decode(str(envelope["iv"]))
        ct = base64.b64decode(str(envelope["ct"]))
        pt = AESGCM(self._key).decrypt(iv, ct, None)
        return json.loads(pt.decode("utf-8"))

    def reset(self) -> None:
        self._key = None
