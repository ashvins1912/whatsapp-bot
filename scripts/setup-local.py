#!/usr/bin/env python3
"""Generate a fresh, private local Compose environment. Existing files are untouched."""
import os
import secrets
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def initialize(path: Path) -> bool:
    values = {key: secrets.token_hex(32) for key in (
        "POSTGRES_PASSWORD", "JWT_SECRET", "DATA_ENCRYPTION_KEY", "INTERNAL_N8N_SECRET",
        "WHATSAPP_WEBHOOK_SECRET", "N8N_ENCRYPTION_KEY", "ADMIN_BOOTSTRAP_PASSCODE",
        "VOICE_INTERNAL_SECRET", "METRICS_TOKEN",
    )}
    values["GOWA_BASIC_AUTH"] = "relaywa:" + secrets.token_hex(24)
    template = (ROOT / ".env.example").read_text(encoding="utf-8")
    lines = [f"{line.split('=', 1)[0]}={values[line.split('=', 1)[0]]}"
             if line.split('=', 1)[0] in values else line for line in template.splitlines()]
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        return False
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        out.write("\n".join(lines) + "\n")
    return True

if __name__ == "__main__":
    if initialize(ROOT / ".env"):
        print("Created .env with independent local secrets. Run docker compose up -d --build.")
    else:
        print("Existing .env preserved. Keep the original database, gateway and n8n credentials.")
