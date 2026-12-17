"""Bounded, offline command recognition. No network, audio storage, or external APIs."""
import base64
import binascii
import hmac
import json
import math
import os
import re
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_AUDIO = 2 * 1024 * 1024
MAX_REQUEST = 3 * 1024 * 1024
MAX_PCM = 20 * 16000 * 2
MODEL_NAMES = {"en": "vosk-model-small-en-in-0.4", "hi": "vosk-model-small-hi-0.22"}


class InvalidAudio(ValueError):
    pass


def decode_ogg(audio):
    if not isinstance(audio, bytes) or not audio.startswith(b"OggS") or len(audio) > MAX_AUDIO:
        raise InvalidAudio("Invalid OGG input")
    result = subprocess.run([
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
        "-protocol_whitelist", "pipe", "-f", "ogg", "-i", "pipe:0",
        "-map", "0:a:0", "-vn", "-threads", "1", "-ac", "1", "-ar", "16000",
        "-c:a", "pcm_s16le", "-t", "20.1", "-f", "s16le", "pipe:1",
    ], input=audio, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=5, check=False)
    if result.returncode or not result.stdout or len(result.stdout) > MAX_PCM or len(result.stdout) % 2:
        raise InvalidAudio("Invalid or overlong audio")
    return result.stdout


def validate_grammars(value):
    if not isinstance(value, dict) or set(value) != {"en", "hi"}:
        raise ValueError("Invalid grammar")
    distinct = 0
    for lang, phrases in value.items():
        if not isinstance(phrases, list):
            raise ValueError("Invalid grammar")
        for phrase in phrases:
            if (not isinstance(phrase, str) or not 1 <= len(phrase) <= 80
                    or len(phrase.split()) > 8 or not re.fullmatch(
                        r"[a-z ]+" if lang == "en" else r"[\u0900-\u097f ]+", phrase)):
                raise ValueError("Invalid grammar phrase")
        distinct += len(phrases)
    if not 0 < distinct <= 100:
        raise ValueError("Invalid grammar size")
    return value


def recognize_pcm(pcm, language, phrases, model, recognizer_factory):
    # Vosk Python expects raw 16-bit PCM (not a WAV container/header).
    # Exclude out-of-vocabulary phrases rather than letting a partial grammar
    # silently change a multi-word command into a different one.
    phrases = [phrase for phrase in phrases if all(model.vosk_model_find_word(w) >= 0 for w in phrase.split())]
    if not phrases:
        return {"language": language, "text": "", "confidence": 0, "unknown": True}
    recognizer = recognizer_factory(model, 16000, json.dumps(phrases + ["[unk]"], ensure_ascii=False))
    recognizer.SetWords(True)
    segments = []
    for offset in range(0, len(pcm), 8000):
        if recognizer.AcceptWaveform(pcm[offset:offset + 8000]):
            segments.append(json.loads(recognizer.Result()))
    segments.append(json.loads(recognizer.FinalResult()))
    text = " ".join(part.get("text", "") for part in segments).strip()
    words = [word for part in segments for word in part.get("result", [])]
    confidence = [word.get("conf") for word in words]
    valid = (bool(words) and len(words) == len(text.split()) and all(
        isinstance(c, (float, int)) and not isinstance(c, bool) and math.isfinite(c) and 0 <= c <= 1
        for c in confidence))
    return {"language": language, "text": text, "confidence": min(confidence) if valid else 0,
            "unknown": not valid or "[unk]" in text or text not in phrases}


def load_models(root):
    import vosk
    vosk.SetLogLevel(-1)
    return {lang: vosk.Model(os.path.join(root, name)) for lang, name in MODEL_NAMES.items()}, vosk.KaldiRecognizer


def serve():
    secret = os.environ.get("VOICE_INTERNAL_SECRET", "")
    if len(secret) < 32:
        raise RuntimeError("VOICE_INTERNAL_SECRET must have at least 32 characters")
    models, factory = load_models(os.environ.get("VOICE_MODEL_ROOT", "/models"))
    slot = threading.BoundedSemaphore(1)

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(8)
        def log_message(self, *_):
            pass  # Never record audio, transcript, request paths, or credentials.
        def respond(self, status, value):
            encoded = json.dumps(value, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(encoded)
        def do_GET(self):
            self.respond(200 if self.path == "/health" else 404, {"ready": self.path == "/health"})
        def do_POST(self):
            if self.path != "/recognize":
                return self.respond(404, {"error": "NOT_FOUND"})
            if not hmac.compare_digest(self.headers.get("X-Voice-Secret", "").encode(), secret.encode()):
                return self.respond(401, {"error": "UNAUTHORIZED"})
            if not slot.acquire(blocking=False):
                return self.respond(503, {"error": "VOICE_BUSY"})
            try:
                if self.headers.get("Transfer-Encoding"):
                    raise ValueError("Chunked input unsupported")
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= MAX_REQUEST:
                    return self.respond(413, {"error": "VOICE_SIZE"})
                request = json.loads(self.rfile.read(length))
                if not isinstance(request, dict) or not isinstance(request.get("audio"), str):
                    raise ValueError("Invalid request")
                grammar = validate_grammars(request.get("grammars"))
                audio = base64.b64decode(request["audio"], validate=True)
                pcm = decode_ogg(audio)
                result = [recognize_pcm(pcm, lang, phrases, models[lang], factory)
                          for lang, phrases in grammar.items() if phrases]
                self.respond(200, {"candidates": result})
            except (ValueError, binascii.Error, UnicodeError):
                self.respond(422, {"error": "VOICE_INVALID_INPUT"})
            except (OSError, subprocess.SubprocessError):
                self.respond(503, {"error": "VOICE_UNAVAILABLE"})
            except Exception:
                self.respond(500, {"error": "VOICE_PROCESSING_FAILED"})
            finally:
                slot.release()

    ThreadingHTTPServer(("0.0.0.0", 8090), Handler).serve_forever()


if __name__ == "__main__":
    serve()
