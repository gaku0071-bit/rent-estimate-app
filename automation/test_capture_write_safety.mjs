import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";

const source = await fs.readFile(new URL("./server.mjs", import.meta.url), "utf8");
const start = source.indexOf("let activeCaptureMutation =");
const end = source.indexOf("\nfunction createCaptureProgress(", start);
assert(start >= 0 && end > start);
const context = vm.createContext({ fs, path, process, Math, URL });
vm.runInContext(source.slice(start, end), context);
const withCaptureMutation = vm.runInContext("withCaptureMutation", context);
const writeJsonAtomically = vm.runInContext("writeJsonAtomically", context);
const pageValidationStart = source.indexOf("function validRealproPageCapture(");
const pageValidationEnd = source.indexOf("\nasync function mergeRealproChunk(", pageValidationStart);
assert(pageValidationStart >= 0 && pageValidationEnd > pageValidationStart);
vm.runInContext(source.slice(pageValidationStart, pageValidationEnd), context);
const validRealproPageCapture = vm.runInContext("validRealproPageCapture", context);
const validPage = {
  pageNumber: 3,
  url: "https://www.realnetpro.com/main.php?page=2",
  roomCount: 1,
  summaryRooms: 100,
  roomIds: ["room-1"],
};
assert.equal(validRealproPageCapture(validPage), true);
assert.equal(validRealproPageCapture({ ...validPage, pageNumber: 4 }), false);
assert.equal(validRealproPageCapture({ ...validPage, roomCount: 0 }), false);
assert.equal(validRealproPageCapture({ ...validPage, stopReason: "structured-capture-failed" }), false);
const mergeStart = source.indexOf("async function mergeRealproChunk(");
const mergeEnd = source.indexOf("\nfunction realproChunkSessionMatches(", mergeStart);
assert(mergeStart >= 0 && mergeEnd > mergeStart);
context.DATA_DIR = ".";
vm.runInContext(source.slice(mergeStart, mergeEnd), context);
const mergeRealproChunk = vm.runInContext("mergeRealproChunk", context);
await assert.rejects(
  mergeRealproChunk({ realpro: { rooms: [], pageCaptures: [validPage] } }, {
    realproStartPage: 2,
    realproPages: 1,
    capturedPageNumbers: [2],
  }),
  (error) => error.statusCode === 409 && error.message.includes("保存済みデータは変更していません"),
);

let release;
const first = withCaptureMutation("詳細確認", () => new Promise((resolve) => { release = resolve; }));
await assert.rejects(
  withCaptureMutation("別の取得", async () => {}),
  (error) => error.statusCode === 409 && error.message.includes("詳細確認"),
);
release("done");
assert.equal(await first, "done");
assert.equal(await withCaptureMutation("再開", async () => "ok"), "ok");

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "property-capture-test-"));
try {
  const filePath = path.join(tempDir, "chrome_capture.json");
  await fs.writeFile(filePath, '{"previous":true}\n', "utf8");
  await writeJsonAtomically(filePath, { rooms: [{ id: "123", status: "取得OK" }] });
  assert.deepEqual(JSON.parse(await fs.readFile(filePath, "utf8")), {
    rooms: [{ id: "123", status: "取得OK" }],
  });
  assert.deepEqual(await fs.readdir(tempDir), ["chrome_capture.json"]);

  const python = process.env.PYTHON || "python";
  const script = `
import json
import pathlib
import sys
sys.path.insert(0, sys.argv[1])
from automation import capture_chrome_mac as capture
capture.OUTPUT_DIR = pathlib.Path(sys.argv[2])
capture.OUTPUT_FILE = capture.OUTPUT_DIR / "python_capture.json"
capture.save_capture_json({"rooms": [{"id": "456"}]})
assert json.loads(capture.OUTPUT_FILE.read_text(encoding="utf-8"))["rooms"][0]["id"] == "456"
assert list(capture.OUTPUT_DIR.glob("*.tmp")) == []
`;
  const root = path.resolve(import.meta.dirname, "..");
  const result = spawnSync(python, ["-c", script, root, tempDir], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || "Python atomic save failed");
} finally {
  await fs.rm(tempDir, { recursive: true, force: true });
}

console.log("Capture mutation lock and atomic JSON writes: OK");
