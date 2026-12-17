#!/usr/bin/env bash
# Deterministic synthetic audio only; never collects or uploads user voice.
set -euo pipefail
out="${1:?fixture directory}"
mkdir -p "$out"
generate() {
  local id="$1" voice="$2" speed="$3" phrase="$4"
  espeak-ng -v "$voice" -s "$speed" -w "$out/$id.wav" "$phrase"
  ffmpeg -nostdin -hide_banner -loglevel error -y -i "$out/$id.wav" \
    -af apad=pad_dur=0.6 -ac 1 -ar 48000 -c:a libopus -f ogg "$out/$id.ogg"
  rm "$out/$id.wav"
}
generate pricing en-in 140 'pricing'
generate pricing-slow en-in 115 'pricing'
generate help en-in 140 'help'
generate order en-in 140 'order'
generate madad hi 140 'मदद'
generate madad-slow hi 115 'मदद'
generate namaste hi 140 'नमस्ते'
generate kimat hi 140 'कीमत'
ffmpeg -nostdin -hide_banner -loglevel error -y -f lavfi -i anullsrc=r=48000:cl=mono \
  -t 1 -c:a libopus -f ogg "$out/silence.ogg"
