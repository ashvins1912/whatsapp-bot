#!/usr/bin/env python3
"""Restore only the local Compose .env key from the existing n8n volume.

Run from the repository root. Stops/recreates n8n only; does not remove volumes,
modify n8n settings, export credentials, or print the key.
"""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

KEY = "N8N_ENCRYPTION_KEY"
LINE = re.compile(r"^[ \t]*(?:export[ \t]+)?N8N_ENCRYPTION_KEY[ \t]*=[^\r\n]*$", re.M)
READ_KEY = """
const fs=require('node:fs');
const path='/home/node/.n8n/config';
try {
 const st=fs.lstatSync(path);
 if(!st.isFile()||st.isSymbolicLink()||st.size>1048576) process.exit(2);
 const c=JSON.parse(fs.readFileSync(path,'utf8'));
 if(typeof c.encryptionKey!=='string'||!c.encryptionKey.trim()||/[\\r\\n\\0]/.test(c.encryptionKey)) process.exit(2);
 process.stdout.write(c.encryptionKey);
} catch {process.exit(2)}
"""


def compose(args, *, envfile=Path(".env"), capture=False, quiet=False):
    env = os.environ.copy()
    # An exported stale key can override .env and defeat the repair.
    env.pop(KEY, None)
    result = subprocess.run(["docker", "compose", "--env-file", str(envfile), *args],
                            env=env, text=True, capture_output=capture or quiet, check=False)
    if result.returncode:
        # Compose config output may include secrets. Never echo captured stdout/stderr.
        raise RuntimeError("Docker Compose command failed: " + args[0])
    return result.stdout if capture else None


def replace_key(original, key):
    if not key.strip() or re.search(r"[\r\n\0]", key):
        raise ValueError("Invalid stored key format")
    matches = list(LINE.finditer(original))
    if len(matches) > 1:
        raise ValueError("Duplicate N8N_ENCRYPTION_KEY definitions: remove duplicates locally first")
    line = KEY + "='" + key.replace("'", "\\'") + "'"
    if matches:
        m = matches[0]
        old = m.group(0).split("=", 1)[1].strip()
        # Refuse multiline or unusual previous definitions rather than clobber adjacent data.
        if old[:1] in ("'", '"') and old.count(old[0]) < 2:
            raise ValueError("Multiline key definition is unsupported; restore manually")
        return original[:m.start()] + line + original[m.end():]
    return original + ("" if not original or original.endswith("\n") else "\n") + line + "\n"


def effective_key(path):
    config = json.loads(compose(["config", "--format", "json"], envfile=path, capture=True))
    return config["services"]["n8n"]["environment"].get(KEY)


def write_private(path, content):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())


def main():
    path = Path(".env")
    if not path.is_file() or path.is_symlink() or not Path("docker-compose.yml").is_file():
        raise RuntimeError("Run from the RelayWA repository root with a regular .env file")
    original = path.read_text(encoding="utf-8")
    # Validate duplicate/multiline definitions before stopping the service.
    replace_key(original, "validation-only")
    print("Stopping only n8n; persistent data will be retained.", flush=True)
    compose(["stop", "n8n"])
    key = compose(["run", "--rm", "--no-deps", "-T", "--entrypoint", "node", "n8n", "-e", READ_KEY], capture=True)
    if not key or not key.strip() or re.search(r"[\r\n\0]", key):
        raise RuntimeError("Could not read the original key. Restore the original volume/config from backup. No .env changes made.")
    if effective_key(path) != key:
        updated = replace_key(original, key)
        # Compose itself parses the temporary candidate, including any quote/interpolation rules.
        with tempfile.TemporaryDirectory(prefix=".relaywa-key-", dir=path.parent) as temp:
            candidate = Path(temp) / ".env"
            write_private(candidate, updated)
            if effective_key(candidate) != key:
                raise RuntimeError("Compose key round-trip failed; no .env changes made.")
            if path.read_text(encoding="utf-8") != original:
                raise RuntimeError(".env changed during recovery; no replacement made.")
            # Preserve the previous environment locally, private mode, no overwrite.
            fd, backup_name = tempfile.mkstemp(prefix=".env.n8n-key-backup-", dir=path.parent)
            with os.fdopen(fd, "w", encoding="utf-8") as backup:
                backup.write(original)
                backup.flush()
                os.fsync(backup.fileno())
            os.replace(candidate, path)
            print("Updated only N8N_ENCRYPTION_KEY in .env. Previous .env backup: " + str(Path(backup_name).name))
            print("Keep this private backup out of version control.")
    else:
        print("Existing .env key already matches the persistent config.")
    compose(["up", "-d", "--no-deps", "--force-recreate", "n8n"])
    print("n8n recreated using its original key. Check readiness with docker compose ps and docker compose logs --tail=60 n8n.")
    if KEY in os.environ:
        print("Your shell has N8N_ENCRYPTION_KEY exported; unset it before future Compose commands.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, OSError, KeyError) as exc:
        # The messages above are generic, but OS/JSON errors can embed paths or data.
        msg = str(exc) if isinstance(exc, RuntimeError) and not isinstance(exc, json.JSONDecodeError) else "Recovery could not complete safely; inspect your local configuration without exposing secrets."
        print("n8n recovery stopped: " + msg, file=sys.stderr)
        sys.exit(1)
