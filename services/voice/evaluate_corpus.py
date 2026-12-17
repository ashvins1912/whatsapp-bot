"""Private, offline, labelled OGG evaluation. No audio, text, paths or speaker IDs in output."""
import argparse
import json
import math
import time
from collections import defaultdict
from pathlib import Path
from recognizer import decode_ogg, load_models, recognize_pcm, validate_grammars, MAX_AUDIO

def evaluate(root, manifest, models, factory):
    root = root.resolve()
    cases = manifest["cases"]
    if not isinstance(cases, list) or not cases or len(cases) > 10000:
        raise ValueError("Invalid corpus size")
    groups = defaultdict(lambda: {"total": 0, "correct": 0, "wrong_accept": 0, "abstained_positive": 0, "correct_reject": 0, "positives": 0, "negatives": 0, "wrong_positive": 0, "wrong_negative": 0, "latency_ms": []})
    seen = set()
    for case in cases:
        relative = Path(case["file"])
        path = (root / relative).resolve()
        if relative.is_absolute() or root not in path.parents or path.suffix.lower() != ".ogg" or path in seen or path.stat().st_size > MAX_AUDIO:
            raise ValueError("Invalid or duplicate corpus audio")
        seen.add(path)
        grammar = validate_grammars(case["grammar"])
        expected = case["expected"]
        if expected is not None:
            if not isinstance(expected, dict) or expected.get("language") not in grammar or expected.get("text") not in grammar[expected["language"]]:
                raise ValueError("Reference label outside grammar")
        group = case["group"]
        if group not in {"quiet", "noisy", "accent", "out_of_grammar", "silence", "mixed_language"}:
            raise ValueError("Unsupported group")
        start = time.monotonic()
        pcm = decode_ogg(path.read_bytes())
        candidates = [recognize_pcm(pcm, lang, phrases, models[lang], factory) for lang, phrases in grammar.items() if phrases]
        hits = [(c["language"], c["text"]) for c in candidates if not c["unknown"] and c["confidence"] >= .85]
        selected = hits[0] if len(hits) == 1 else None
        target = (expected["language"], expected["text"]) if expected else None
        category = ("correct" if selected == target else "wrong_accept") if selected else ("correct_reject" if target is None else "abstained_positive")
        for name in ("all", group):
            g = groups[name]; g["total"] += 1; g[category] += 1
            g["positives" if target is not None else "negatives"] += 1
            if category == "wrong_accept":
                g["wrong_positive" if target is not None else "wrong_negative"] += 1
            g["latency_ms"].append(round((time.monotonic()-start)*1000,2))
    for g in groups.values():
        timings = sorted(g.pop("latency_ms"))
        g["p50_ms"] = timings[math.ceil(len(timings)*.5)-1];g["p95_ms"] = timings[math.ceil(len(timings)*.95)-1]
        g["correct_accept_rate"] = round(g["correct"]/g["total"],4)
        g["wrong_accept_rate"] = round(g["wrong_accept"]/g["total"],4)
        g["correct_decision_rate"] = round((g["correct"]+g["correct_reject"])/g["total"],4)
        g["positive_recall"] = round(g["correct"]/g["positives"],4) if g["positives"] else None
        g["false_accept_negative_rate"] = round(g["wrong_negative"]/g["negatives"],4) if g["negatives"] else None
    return dict(groups)

def main():
    p=argparse.ArgumentParser()
    p.add_argument("root",type=Path)
    p.add_argument("manifest",type=Path)
    p.add_argument("--max-wrong-rate",type=float,default=0.0)
    p.add_argument("--min-correct-decision-rate",type=float,default=.5)
    args=p.parse_args()
    if not (0 <= args.max_wrong_rate <= 1 and 0 <= args.min_correct_decision_rate <= 1):
        p.error("Rates must be in [0,1]")
    models,factory=load_models("/models")
    result=evaluate(args.root,json.loads(args.manifest.read_text(encoding="utf8")),models,factory)
    print(json.dumps(result,indent=2))
    return 0 if result["all"]["wrong_accept_rate"] <= args.max_wrong_rate and result["all"]["correct_decision_rate"] >= args.min_correct_decision_rate else 1

if __name__=="__main__":
    raise SystemExit(main())
