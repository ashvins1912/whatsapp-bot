"""Real model acceptance over deterministic synthetic speech, not a human accuracy estimate."""
import json
import sys
from pathlib import Path

from recognizer import decode_ogg, load_models, recognize_pcm

FIXTURES = {
    "en": {"pricing": "pricing", "pricing-slow": "pricing", "help": "help", "order": "order"},
    "hi": {"madad": "मदद", "madad-slow": "मदद", "namaste": "नमस्ते", "kimat": "कीमत"},
}


def main(folder):
    models, factory = load_models("/models")
    total = {}
    for lang, fixtures in FIXTURES.items():
        grammar = list(dict.fromkeys(fixtures.values()))
        positives = 0
        for name, expected in fixtures.items():
            pcm = decode_ogg((folder / (name + ".ogg")).read_bytes())
            got = recognize_pcm(pcm, lang, grammar, models[lang], factory)
            print(json.dumps({"fixture": name, "expected": expected, **got}, ensure_ascii=False), flush=True)
            accepted = not got["unknown"] and got["confidence"] >= 0.85
            if name in {"pricing", "kimat"}:
                assert accepted, f"Required speech command abstained: {name}"
            if accepted:
                assert got["text"] == expected, f"Wrong high-confidence reply: {name}"
                positives += 1
        silence = recognize_pcm(decode_ogg((folder / "silence.ogg").read_bytes()), lang, grammar,
                                models[lang], factory)
        assert silence["unknown"] or silence["confidence"] < 0.85, "Silence recognized"
        assert positives > 0, f"No positive synthetic speech recognized for {lang}"
        total[lang] = positives
    print("Positive synthetic speech counts (not human accuracy):", total)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
