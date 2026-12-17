import json
import subprocess
import unittest
from recognizer import decode_ogg, recognize_pcm, validate_grammars, InvalidAudio, MAX_PCM, load_models


def audio(duration):
    return subprocess.check_output(["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi",
                                    "-i", "anullsrc=r=48000:cl=mono", "-t", str(duration),
                                    "-c:a", "libopus", "-f", "ogg", "pipe:1"])


class FakeModel:
    def vosk_model_find_word(self, word):
        return -1 if word == "missing" else 1


class FakeRecognizer:
    def __init__(self, *args):
        self.grammar = json.loads(args[2])
        assert "[unk]" in self.grammar
        assert "missing" not in self.grammar
        self.calls = 0
    def SetWords(self, enabled):
        assert enabled
    def AcceptWaveform(self, pcm):
        self.calls += 1
        return self.calls == 1
    def Result(self):
        return json.dumps({"text":"track","result":[{"word":"track","conf":.95}]})
    def FinalResult(self):
        return json.dumps({"text":"order","result":[{"word":"order","conf":.89}]})


class VoiceTests(unittest.TestCase):
    def test_ffmpeg_actual_ogg_to_raw_pcm(self):
        pcm = decode_ogg(audio(1))
        self.assertEqual(len(pcm), 32000)
        self.assertFalse(pcm.startswith(b"RIFF"))
        self.assertEqual(len(pcm) % 2, 0)
    def test_oversize_and_invalid_media(self):
        for media in (b"not audio", b"OggSbroken", b"OggS" + b"x" * (2*1024*1024)):
            with self.assertRaises(InvalidAudio):
                decode_ogg(media)
        with self.assertRaises(InvalidAudio):
            decode_ogg(audio(21))
    def test_grammar_validation_and_oov(self):
        self.assertEqual(validate_grammars({"en":["track order"],"hi":["मदद"]})["hi"],["मदद"])
        for grammar in ({"en":["[unk]"],"hi":[]},{"en":[],"hi":[]},{"en":["help"]*101,"hi":[]},{"en":["help"],"hi":["http://bad"]}):
            with self.assertRaises(ValueError):
                validate_grammars(grammar)
        result = recognize_pcm(bytes(16000),"en",["missing"],FakeModel(),FakeRecognizer)
        self.assertTrue(result["unknown"])
    def test_complete_transcript_minimum_confidence(self):
        result = recognize_pcm(bytes(16000),"en",["track order","missing"],FakeModel(),FakeRecognizer)
        self.assertEqual(result,{"language":"en","text":"track order","confidence":.89,"unknown":False})
        result = recognize_pcm(bytes(16000),"en",["track"],FakeModel(),FakeRecognizer)
        self.assertTrue(result["unknown"])


if __name__ == "__main__":
    unittest.main()
