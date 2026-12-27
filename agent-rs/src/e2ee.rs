// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
//! Ephemeral ECDH P-256 + AES-256-GCM E2EE helper for RemoteIt.
//! Wire-compatible with `web/mobile.js` (WebCrypto API) and `server/e2ee.py`.

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use p256::{ecdh::EphemeralSecret, elliptic_curve::sec1::ToEncodedPoint, PublicKey};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncryptedEnvelope {
    pub iv: String,
    pub ct: String,
}

pub struct E2eeSession {
    key: Option<[u8; 32]>,
}

impl Default for E2eeSession {
    fn default() -> Self {
        Self::new()
    }
}

impl E2eeSession {
    pub fn new() -> Self {
        Self { key: None }
    }

    pub fn is_active(&self) -> bool {
        self.key.is_some()
    }

    #[allow(dead_code)]
    pub fn reset(&mut self) {
        self.key = None;
    }

    /// Receive client's uncompressed P-256 public key (65 bytes, base64) and return ours.
    pub fn handshake(&mut self, client_pub_b64: &str, pin: &str, version: i64) -> Value {
        let Ok(client_raw) = B64.decode(client_pub_b64.trim()) else {
            return json!({"ok": false, "supported": false});
        };
        let Ok(client_pub) = PublicKey::from_sec1_bytes(&client_raw) else {
            return json!({"ok": false, "supported": false});
        };

        let secret = EphemeralSecret::random(&mut OsRng);
        let pub_key = secret.public_key();
        let shared = secret.diffie_hellman(&client_pub);
        let shared_bytes = shared.raw_secret_bytes();

        let clean_pin: String = pin.chars().filter(|c| c.is_ascii_digit()).take(6).collect();
        let (derived, negotiated_v) = if version >= 2 && clean_pin.len() == 6 {
            let mut hasher = Sha256::new();
            hasher.update(shared_bytes.as_slice());
            hasher.update(format!("|remoteit|{}", clean_pin).as_bytes());
            let out: [u8; 32] = hasher.finalize().into();
            (out, 2)
        } else {
            let mut hasher = Sha256::new();
            hasher.update(shared_bytes.as_slice());
            let out: [u8; 32] = hasher.finalize().into();
            (out, 1)
        };

        self.key = Some(derived);

        let uncompressed = pub_key.to_encoded_point(false);
        let pub_b64 = B64.encode(uncompressed.as_bytes());

        json!({
            "ok": true,
            "supported": true,
            "v": negotiated_v,
            "public_key": pub_b64,
        })
    }

    pub fn encrypt_json(&self, obj: &Value) -> Result<EncryptedEnvelope, String> {
        let key = self.key.ok_or_else(|| "E2EE session not initialized".to_string())?;
        let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;

        let mut iv_bytes = [0u8; 12];
        OsRng.fill_bytes(&mut iv_bytes);
        let nonce = Nonce::from_slice(&iv_bytes);

        let pt = serde_json::to_vec(obj).map_err(|e| e.to_string())?;
        let ct = cipher
            .encrypt(nonce, pt.as_ref())
            .map_err(|_| "AES-GCM encryption failed".to_string())?;

        Ok(EncryptedEnvelope {
            iv: B64.encode(iv_bytes),
            ct: B64.encode(ct),
        })
    }

    pub fn decrypt_json(&self, iv_b64: &str, ct_b64: &str) -> Result<Value, String> {
        let key = self.key.ok_or_else(|| "E2EE session not initialized".to_string())?;
        let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;

        let iv_bytes = B64.decode(iv_b64.trim()).map_err(|e| e.to_string())?;
        if iv_bytes.len() != 12 {
            return Err("Invalid IV length".to_string());
        }
        let ct_bytes = B64.decode(ct_b64.trim()).map_err(|e| e.to_string())?;
        let nonce = Nonce::from_slice(&iv_bytes);

        let pt = cipher
            .decrypt(nonce, ct_bytes.as_ref())
            .map_err(|_| "E2EE decryption failed".to_string())?;
        serde_json::from_slice(&pt).map_err(|e| e.to_string())
    }
}
