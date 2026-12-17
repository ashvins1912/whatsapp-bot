#!/usr/bin/env bash
# Non-mutating check of the real, running Compose voice sidecar from the API container.
# No WhatsApp sends, media files, credentials or transcripts printed.
set -euo pipefail
docker compose --profile voice config --quiet
# Produce a synthetic one-second Ogg/Opus silence clip in the sidecar's FFmpeg.
# Keep the media in the pipe; no host or application audio file is written.
docker compose --profile voice exec -T voice ffmpeg -nostdin -hide_banner -loglevel error \
  -f lavfi -i anullsrc=r=48000:cl=mono -t 1 -c:a libopus -f ogg pipe:1 |
docker compose exec -T relaywa node --input-type=module -e '
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
assert.equal(process.env.VOICE_ENABLED,"true","Set VOICE_ENABLED=true and start voice profile");
const url=new URL(process.env.VOICE_URL);
const secret=process.env.VOICE_INTERNAL_SECRET;
assert.ok(secret?.length>=32,"Voice service secret must be configured");
assert.equal(url.pathname,"/recognize");
const health=await fetch(new URL("/health",url),{redirect:"error",signal:AbortSignal.timeout(5000)});
assert.ok(health.ok && (await health.json()).ready===true,"Voice service is not ready");
const post=(token,body)=>fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),
  headers:{"content-type":"application/json",...(token?{"x-voice-secret":token}:{})},body:JSON.stringify(body)});
const input={audio:readFileSync(0).toString("base64"),grammars:{en:["help"],hi:["मदद"]}};
const unauthorized=await post(null,input);
assert.equal(unauthorized.status,401,"Voice auth failure");
const invalid=await post(secret,{...input,audio:"invalid"});
assert.equal(invalid.status,422,"Invalid audio was not rejected");
const response=await post(secret,input);
assert.ok(response.ok,"Authenticated voice request failed");
const result=await response.json();
assert.ok(Array.isArray(result.candidates) && result.candidates.length===2,"Both language models must respond");
assert.deepEqual(result.candidates.map(c=>c.language).sort(),["en","hi"]);
assert.ok(result.candidates.every(c=>c.unknown===true||c.confidence<.85),"Silence was incorrectly accepted");
console.log("Voice readiness, API-to-sidecar authentication, real dual-model inference, invalid audio and silence rejection: PASS");
'
