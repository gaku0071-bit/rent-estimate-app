import json
import io
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capture_chrome_mac as capture


class DetailRetryTests(unittest.TestCase):
    def test_detail_retry_limits_concurrent_requests(self):
        batch = [{"realproRoomId": "1"}]
        with patch.object(capture, "capture_realpro_detail_summaries", return_value=[]) as fetch:
            self.assertEqual(capture.capture_detail_chunk_with_tab_recovery(batch, 20000), [])
            fetch.assert_called_once_with(batch, concurrency=2, timeout_ms=20000)

    def test_unresponsive_tab_stops_without_changing_capture(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "chrome_capture.json"
            original = json.dumps({"realpro": {"rooms": [
                {"realproRoomId": "1", "detailCaptureStatus": "未取得"},
            ]}})
            output.write_text(original, encoding="utf-8")
            failure = subprocess.CalledProcessError(1, ["chrome-bridge", "/eval"], stderr="Runtime.evaluate timed out")
            with patch.object(capture, "OUTPUT_FILE", output), \
                 patch.object(capture, "suggest_realpro_index", return_value=1), \
                 patch.object(capture, "chrome_active_tab_index", return_value=1), \
                 patch.object(capture, "set_active_tab"), \
                 patch.object(capture, "bridge_tabs", return_value={"tabs": [
                     {"index": 1, "url": "https://www.realnetpro.com/main.php?method=estate"},
                 ]}), \
                 patch.object(capture, "refresh_execution_tab") as refresh, \
                 patch.object(capture, "run_chrome_javascript", side_effect=[failure, failure]):
                with self.assertRaisesRegex(SystemExit, "Runtime.evaluate timed out"):
                    capture.retry_realpro_details_from_capture([], [], ["1"])
                refresh.assert_called_once()
            self.assertEqual(output.read_text(encoding="utf-8"), original)

    def test_bridge_http_error_preserves_cdp_reason(self):
        error = urllib.error.HTTPError(
            "http://127.0.0.1:9223/eval", 500, "error", {},
            io.BytesIO(b'{"detail":"Chrome CDP request timed out: Runtime.evaluate"}'),
        )
        try:
            with patch.object(capture.urllib.request, "urlopen", side_effect=error):
                with self.assertRaises(subprocess.CalledProcessError) as caught:
                    capture.bridge_request("/eval", {"script": "true"})
        finally:
            error.close()
        self.assertIn("Runtime.evaluate", caught.exception.stderr)

    def test_partial_results_are_saved_before_stopping(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "chrome_capture.json"
            output.write_text(json.dumps({"realpro": {"rooms": [
                {"realproRoomId": "1", "detailCaptureStatus": "未取得"},
                {"realproRoomId": "2", "detailCaptureStatus": "未取得"},
            ]}}), encoding="utf-8")
            details = [
                {"realproRoomId": "1", "detailCaptureStatus": "取得OK", "webAd": "可",
                 "applicationCount": 0, "applicationCountStatus": "API確認"},
                {"realproRoomId": "2", "detailCaptureStatus": "取得エラー", "webAd": "判定不可"},
            ]
            with patch.object(capture, "OUTPUT_FILE", output), \
                 patch.object(capture, "OUTPUT_DIR", output.parent), \
                 patch.object(capture, "ROOT", output.parent), \
                 patch.object(capture, "suggest_realpro_index", return_value=1), \
                 patch.object(capture, "chrome_active_tab_index", return_value=1), \
                 patch.object(capture, "set_active_tab"), \
                 patch.object(capture, "run_chrome_javascript", return_value="complete"), \
                 patch.object(capture, "capture_realpro_detail_summaries", return_value=details):
                result = capture.retry_realpro_details_from_capture([], [], ["1", "2"])
            saved = json.loads(output.read_text(encoding="utf-8"))["realpro"]["rooms"]
            self.assertEqual(result["savedCount"], 2)
            self.assertEqual(result["updatedCount"], 1)
            self.assertEqual(saved[0]["detailCaptureStatus"], "取得OK")
            self.assertEqual(saved[1]["detailCaptureStatus"], "取得エラー")


if __name__ == "__main__":
    unittest.main()
