import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from evaluate_corpus import evaluate

class EvaluationTest(unittest.TestCase):
    def test_group_outcomes_and_no_sample_paths(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            cases=[]
            for index,(expected,group) in enumerate([("pricing","quiet"),("pricing","noisy"),(None,"silence"),(None,"out_of_grammar")]):
                name=f"private-{index}.ogg";(root/name).write_bytes(b"OggS")
                cases.append({"file":name,"expected":{"language":"en","text":expected} if expected else None,
                              "group":group,"grammar":{"en":["pricing","help"],"hi":[]}})
            hits=[{"language":"en","text":"pricing","unknown":False,"confidence":.99},
                  {"language":"en","text":"","unknown":True,"confidence":0},
                  {"language":"en","text":"","unknown":True,"confidence":0},
                  {"language":"en","text":"help","unknown":False,"confidence":.99}]
            with patch("evaluate_corpus.decode_ogg",return_value=b"pcm"),patch("evaluate_corpus.recognize_pcm",side_effect=hits):
                report=evaluate(root,{"cases":cases},{"en":object()},None)
            self.assertEqual(report["all"]["correct"],1)
            self.assertEqual(report["all"]["abstained_positive"],1)
            self.assertEqual(report["all"]["correct_reject"],1)
            self.assertEqual(report["all"]["wrong_accept"],1)
            self.assertEqual(report["all"]["positive_recall"],.5)
            self.assertEqual(report["all"]["false_accept_negative_rate"],.5)
            self.assertNotIn("private-",str(report))
            with self.assertRaises(ValueError):
                evaluate(root,{"cases":[{**cases[0],"file":"../outside.ogg"}]},{"en":object()},None)

if __name__=="__main__":
    unittest.main()
