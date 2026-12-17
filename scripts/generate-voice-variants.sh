#!/usr/bin/env bash
# Offline labelled synthetic augmentation. Separate from consented human evaluation.
set -euo pipefail
out="${1:?fixture directory}"
test -s "$out/pricing.ogg" && test -s "$out/kimat.ogg"
ffmpeg -nostdin -hide_banner -loglevel error -y -i "$out/pricing.ogg" -af volume=0.45 -c:a libopus "$out/pricing-quiet.ogg"
ffmpeg -nostdin -hide_banner -loglevel error -y -i "$out/kimat.ogg" -af volume=0.45 -c:a libopus "$out/kimat-quiet.ogg"
ffmpeg -nostdin -hide_banner -loglevel error -y -i "$out/pricing.ogg" -f lavfi -i "anoisesrc=color=pink:amplitude=0.008:sample_rate=48000:seed=42" -filter_complex "[0:a][1:a]amix=inputs=2:duration=first" -c:a libopus "$out/pricing-noisy.ogg"
espeak-ng -v en-us -s 140 -w "$out/pricing-us.wav" 'pricing'
ffmpeg -nostdin -hide_banner -loglevel error -y -i "$out/pricing-us.wav" -af apad=pad_dur=0.6 -ac 1 -ar 48000 -c:a libopus "$out/pricing-us.ogg"
rm "$out/pricing-us.wav"
python3 - "$out" <<'PY'
import json,sys
from pathlib import Path
root=Path(sys.argv[1])
cases=[]
for name,lang,phrase,group in [
 ('pricing','en','pricing','quiet'),('kimat','hi','कीमत','quiet'),
 ('pricing-quiet','en','pricing','quiet'),('kimat-quiet','hi','कीमत','quiet'),
 ('pricing-noisy','en','pricing','noisy'),('pricing-us','en','pricing','accent'),
 ('silence','en',None,'silence')]:
    grammar={'en': ['pricing','help'] if lang=='en' else [],'hi':['कीमत','मदद'] if lang=='hi' else []}
    cases.append({'file':name+'.ogg','group':group,'grammar':grammar,'expected':{'language':lang,'text':phrase} if phrase else None})
(root/'variants.json').write_text(json.dumps({'cases':cases},ensure_ascii=False),encoding='utf8')
PY
