#!/usr/bin/env bash
set -euo pipefail
# Run from repository root with authenticated registry access.
# Resolve all images before modifying any Dockerfile.
python3 - <<'PY'
import pathlib, re, subprocess
paths = [pathlib.Path(p) for p in ['Dockerfile','apps/api/Dockerfile','services/gowa/Dockerfile','services/n8n/Dockerfile','services/gowa-tls/Dockerfile']]
resolved = {}
updates = {}
for path in paths:
    def pin(match):
        image = match.group(2)
        if '@sha256:' in image:
            return match.group(0)
        if image not in resolved:
            output = subprocess.check_output(['docker','buildx','imagetools','inspect',image],text=True)
            digest = re.search(r'^Digest:\s+(sha256:[0-9a-f]{64})\s*$',output,re.M)
            if not digest:
                raise RuntimeError('No registry digest for '+image)
            resolved[image] = digest.group(1)
        return match.group(1)+image+'@'+resolved[image]
    updates[path] = re.sub(r'^(FROM\s+)([^\s]+)',pin,path.read_text(),flags=re.M)
for path, content in updates.items():
    path.write_text(content)
PY
