import json
import tempfile
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from repair_capture_tail import recover_capture


class RepairCaptureTailTest(unittest.TestCase):
    def test_only_trailing_data_is_removed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "chrome_capture.json"
            destination = root / "recovered.json"
            value = {"realpro": {"rooms": [{"realproRoomId": "1"}], "pageCaptures": [{"pageNumber": 1}]}}
            original = json.dumps(value, ensure_ascii=False) + "\n" + "x" * 77
            source.write_text(original, encoding="utf-8")
            result = recover_capture(source, destination)
            self.assertEqual(result["trailingCharacters"], 78)
            self.assertEqual(json.loads(destination.read_text(encoding="utf-8")), value)
            self.assertEqual(source.read_text(encoding="utf-8"), original)

    def test_incomplete_json_is_not_recovered(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "chrome_capture.json"
            source.write_text('{"realpro": {"rooms": [', encoding="utf-8")
            with self.assertRaises(json.JSONDecodeError):
                recover_capture(source, root / "recovered.json")
            self.assertFalse((root / "recovered.json").exists())


if __name__ == "__main__":
    unittest.main()
