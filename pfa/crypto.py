"""Password-based encryption of the data archives.

Format (v1), everything after the magic is authenticated:

    "PFAENC1\\n"  |  log2(N), r, p (3 bytes)  |  salt (16)  |  nonce (12)  |  AES-256-GCM(ciphertext || tag)

* key  = scrypt(NFKC(password), salt, N=2**17, r=8, p=1) -> 32 bytes (hashlib: standard library)
* AES-256-GCM comes from the `cryptography` package (a vetted implementation: nothing here is home-made),
  and the whole header is bound to the ciphertext as associated data, so tampering with the KDF
  parameters, the salt or the nonce makes decryption fail instead of silently weakening it.
* The KDF parameters are read from the header on decryption, so they can be raised later without breaking
  old archives — but they are CAPPED: an archive is untrusted input and must not be able to ask for
  gigabytes of memory.

There is no recovery: without the password the archive is unreadable. That is the point.
"""
from __future__ import annotations

import hashlib
import os
import unicodedata
from pathlib import Path

MAGIC = b"PFAENC1\n"
SALT_LEN, NONCE_LEN = 16, 12
LOG2_N, R, P = 17, 8, 1
MAX_LOG2_N, MAX_R, MAX_P = 18, 16, 4
MIN_PASSWORD_LEN = 10
MAX_PASSWORD_LEN = 256
_HEADER_LEN = len(MAGIC) + 3 + SALT_LEN + NONCE_LEN


class CryptoError(RuntimeError):
    """Wrong password, corrupted or unsupported encrypted archive."""


def check_password(password: str) -> str:
    """Return the password if acceptable, else raise ValueError with a message for the user."""
    if len(password) < MIN_PASSWORD_LEN:
        raise ValueError(f"mot de passe trop court : {MIN_PASSWORD_LEN} caractères minimum")
    if len(password) > MAX_PASSWORD_LEN:
        raise ValueError(f"mot de passe trop long : {MAX_PASSWORD_LEN} caractères maximum")
    return password


def _aesgcm():
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except ImportError as e:                                    # pragma: no cover - environment
        raise CryptoError("le paquet Python `cryptography` est requis pour le chiffrement : "
                          "`python3 -m pip install cryptography`") from e
    return AESGCM


def _derive(password: str, salt: bytes, log2n: int, r: int, p: int) -> bytes:
    n = 1 << log2n
    return hashlib.scrypt(unicodedata.normalize("NFKC", password).encode("utf-8"), salt=salt,
                          n=n, r=r, p=p, dklen=32, maxmem=2 * 128 * n * r + (1 << 20))


def is_encrypted(path: Path) -> bool:
    try:
        with open(path, "rb") as fh:
            return fh.read(len(MAGIC)) == MAGIC
    except OSError:
        return False


def encrypt_bytes(data: bytes, password: str) -> bytes:
    check_password(password)
    aes = _aesgcm()
    salt, nonce = os.urandom(SALT_LEN), os.urandom(NONCE_LEN)
    header = MAGIC + bytes([LOG2_N, R, P]) + salt + nonce
    key = _derive(password, salt, LOG2_N, R, P)
    return header + aes(key).encrypt(nonce, data, header)


def decrypt_bytes(blob: bytes, password: str) -> bytes:
    if len(blob) < _HEADER_LEN + 16 or not blob.startswith(MAGIC):
        raise CryptoError("ce n'est pas une archive chiffrée de cette application")
    header = blob[:_HEADER_LEN]
    log2n, r, p = header[len(MAGIC)], header[len(MAGIC) + 1], header[len(MAGIC) + 2]
    if not (1 <= log2n <= MAX_LOG2_N and 1 <= r <= MAX_R and 1 <= p <= MAX_P):
        raise CryptoError("paramètres de dérivation de clé refusés (archive hostile ou d'une version plus récente)")
    salt = header[len(MAGIC) + 3:len(MAGIC) + 3 + SALT_LEN]
    nonce = header[-NONCE_LEN:]
    aes = _aesgcm()
    try:
        from cryptography.exceptions import InvalidTag
    except ImportError as e:                                    # pragma: no cover
        raise CryptoError("le paquet Python `cryptography` est requis") from e
    try:
        return aes(_derive(password, salt, log2n, r, p)).decrypt(nonce, blob[_HEADER_LEN:], header)
    except InvalidTag as e:
        raise CryptoError("mot de passe incorrect, ou archive altérée") from e
