import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("repair_n8n_key", Path(__file__).with_name("repair-n8n-key.py"))
repair = importlib.util.module_from_spec(spec)
spec.loader.exec_module(repair)


class RepairTests(unittest.TestCase):
    def test_preserves_other_env_settings(self):
        source = "# example\nJWT_SECRET=fixture\nN8N_ENCRYPTION_KEY=old\nOTHER=keep\n"
        self.assertEqual(repair.replace_key(source, "original"), "# example\nJWT_SECRET=fixture\nN8N_ENCRYPTION_KEY='original'\nOTHER=keep\n")

    def test_missing_key_appends(self):
        self.assertEqual(repair.replace_key("OTHER=keep", "original"), "OTHER=keep\nN8N_ENCRYPTION_KEY='original'\n")

    def test_duplicate_multiline_invalid_key_rejected(self):
        for source in ("N8N_ENCRYPTION_KEY=one\nN8N_ENCRYPTION_KEY=two\n",
                       "N8N_ENCRYPTION_KEY='one\ntwo'\n"):
            with self.assertRaises(ValueError):
                repair.replace_key(source, "original")
        for key in ("", " ", "one\ntwo"):
            with self.assertRaises(ValueError):
                repair.replace_key("", key)


if __name__ == "__main__":
    unittest.main()
