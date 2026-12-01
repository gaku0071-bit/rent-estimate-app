import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "realpro-checkpoints-"));
try {
  const source = await fs.readFile(new URL("./server.mjs", import.meta.url), "utf8");
  const extract = (start, end) => {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    assert(from >= 0 && to > from);
    return source.slice(from, to);
  };
  const calls = [];
  let failure = "timeout";
  const context = vm.createContext({
    fs, path, process, URL, DATA_DIR: dir,
    REALPRO_LIST_SORT: "addr:asc", REALPRO_ROOM_COUNT_TOLERANCE: 1,
    clampPageCount: (value, min, max, fallback) => Number(value) >= min
      ? Math.min(Number(value), max) : fallback,
    captureProgress: {}, completeCaptureProgress() {},
    failCaptureProgress() {},
    async runChromeCapture(url) {
      const pages = url.searchParams.get("realproPageNumbers").split(",").map(Number);
      calls.push(pages);
      if (failure === "timeout" && pages.includes(18)) {
        throw new Error("Traceback\nValueError: Chrome CDP request timed out: Runtime.evaluate (response)");
      }
      const capturedAt = new Date().toISOString();
      return { data: {
        capturedAt, meta: { criteriaJson: '{"test":true}' },
        realpro: {
          listSort: "addr:asc", rawText: "20戸",
          rooms: pages.map((page) => ({ realproRoomId: String(page), sourcePage: page })),
          pageCaptures: pages.map((page) => ({
            pageNumber: page, roomCount: 1, roomRowCount: 1, roomAnchorCount: 1,
            roomIds: [String(page)], summaryRooms: 20,
            listSort: "addr:asc",
            url: `https://example.test/main.php?page=${failure === "invalid" && page === 18 ? 0 : page - 1}`,
          })),
        },
      } };
    },
  });
  vm.runInContext(extract("let activeCaptureMutation =", "function createCaptureProgress("), context);
  vm.runInContext(extract("async function runRealproChunkCapture(", "async function mergeESeikatsuCache("), context);
  vm.runInContext(extract("function parsePageNumbers(", "\nasync function readCurrentCaptureData("), context);
  vm.runInContext(extract("async function readCurrentCaptureData(", "\nfunction safeJoin("), context);
  const makeUrl = (reset) => {
    const url = new URL("http://localhost/api/realpro-chunk?pages=20&realproTotalPages=20&searchSessionId=test");
    url.searchParams.set("criteriaJson", '{"test":true}');
    url.searchParams.set("reset", String(reset));
    return url;
  };
  const run = vm.runInContext("runRealproChunkCapture", context);
  const capturePath = path.join(dir, "chrome_capture.json");
  await assert.rejects(run(makeUrl(1)), (error) => error.savedCheckpoint &&
    error.message.includes("応答がありません") && error.message.includes("15ページまで保存済み"));
  assert.deepEqual(calls.map((pages) => pages[0]), [1, 6, 11, 16]);
  const saved = JSON.parse(await fs.readFile(capturePath));
  assert.equal(saved.realpro.pageCaptures.length, 15);
  assert.equal(saved.realpro.chunkMeta.complete, false);
  assert.equal(saved.realpro.chunkMeta.countReconciliation.matches, false);

  failure = "invalid";
  await assert.rejects(run(makeUrl(0)), (error) => error.statusCode === 409 && !error.savedCheckpoint);
  assert.deepEqual(JSON.parse(await fs.readFile(capturePath)), saved);
  failure = "";
  const result = await run(makeUrl(0));
  assert.deepEqual(calls.slice(4), [[16, 17, 18, 19, 20], [16, 17, 18, 19, 20]]);
  assert.equal(result.skippedPageNumbers.length, 15);
  assert.equal(result.realproChunkCache.capturedRoomIds.length, 5);
  assert.equal(result.data.realpro.pageCaptures.length, 20);
  assert.equal(result.data.realpro.chunkMeta.countReconciliation.matches, true);

  calls.length = 0;
  const fresh = await run(makeUrl(1));
  assert.equal(fresh.realproChunkCache.latestPages, 20);
  assert.equal(fresh.realproChunkCache.capturedRoomIds.length, 20);
  assert.equal(fresh.data.realpro.pageCaptures.length, 20);
  assert.equal(fresh.data.realpro.chunkMeta.countReconciliation.matches, true);
  console.log("Realpro checkpoint tests passed.");
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
