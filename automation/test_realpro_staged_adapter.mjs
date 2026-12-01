import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import path from "node:path";
import { EventEmitter } from "node:events";

const source = await fs.readFile(new URL("./server.mjs", import.meta.url), "utf8");
const start = source.indexOf("function runChromeCapture(");
const end = source.indexOf("\nfunction retryRealproDetails(", start);
let invoked = 0;
const outputPath = path.resolve("isolated-fixture", "batch-1.json");
const context = vm.createContext({
  URL, path, ROOT: ".", DATA_DIR: "live-data-must-not-be-used",
  parsePageNumbers: s => (s || "").split(",").filter(Boolean).map(Number),
  clampPageCount: (value, min, max, fallback) => value == null ? fallback : Math.min(max, Math.max(min, Number(value))),
  beginCaptureProgress() {}, updateCaptureProgressFromOutput() {},
  failCaptureProgress() {}, completeCaptureProgress() { throw new Error("Must not report live list completion"); },
  mergeESeikatsuCache() { throw new Error("Must not merge ESeikatsu"); },
  buildESeikatsuCache() { throw new Error("Must not refresh ESeikatsu"); },
  fs: { async readFile(file) {
    assert.equal(file, outputPath);
    return JSON.stringify({ capturedAt: new Date().toISOString(), realpro: { rooms: [], pageCaptures: [] } });
  } },
  spawnCapturePython(args, env) {
    invoked++;
    assert.equal(args.includes("--skip-realpro-details"), true);
    assert.equal(args.includes("--skip-eseikatsu-capture"), true);
    assert.equal(env.PROPERTY_LIST_CAPTURE_OUTPUT, outputPath);
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    setTimeout(() => child.emit("close", 0), 0);
    return child;
  },
});
vm.runInContext(source.slice(start, end), context);
const run = vm.runInContext("runChromeCapture", context);
const url = new URL("http://test/capture?realproPageNumbers=1,2&skipRealproDetails=1");
await run(url, { outputPath, completeOnReturn: false, isolatedListOnly: true });
assert.equal(invoked, 1);
console.log("PASS: isolated adapter uses separate output, skips details/ESeikatsu, and never completes live list");
