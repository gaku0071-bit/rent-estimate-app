import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { stageRealproCapture } from "./realpro_staged_capture.mjs";

const source = await fs.readFile(new URL("./server.mjs", import.meta.url), "utf8");
const context = vm.createContext({ URL, REALPRO_LIST_SORT: "addr:asc", REALPRO_ROOM_COUNT_TOLERANCE: 1 });
const extract = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
vm.runInContext(extract("async function runRealproChunkCapture(", "async function mergeESeikatsuCache("), context);
vm.runInContext(extract("function normalizeCriteriaJson(", "\nfunction "), context);
const summarize = vm.runInContext("summarizeRepairData", context);
const criteriaJson = JSON.stringify({ lines: ["fixture"] });
const writeJson = async (file, data) => {
  const temp = `${file}.tmp`;
  await fs.writeFile(temp, JSON.stringify(data));
  await fs.rename(temp, file);
};
let scenarios = 0;
async function scenario(mode) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "realpro-stage-test-"));
  const calls = [];
  const raw = '{"private":"original-fixture"}\n';
  for (const name of ["chrome_capture.json", "realpro_chunk_cache.json"]) await fs.writeFile(path.join(dir, name), raw);
  try {
    const execute = () => stageRealproCapture({ dataDir: dir, expectedPages: 6, criteriaJson,
      writeJson: async (file, data) => {
        if (mode === "save-failed" && file.endsWith("candidate.json")) throw new Error("disk full");
        return writeJson(file, data);
      },
      validate: (data, expected) => summarize(data, expected, data, () => null),
      capture: async ({ requested, outputPath }) => {
        calls.push(requested);
        assert.equal(path.dirname(outputPath).startsWith(path.join(dir, "realpro-recapture-")), true);
        if (mode === "timeout" || mode === "login") throw new Error(mode);
        const pages = requested.map(n => ({ pageNumber: n,
          url: `https://www.realnetpro.com/main.php?key=addr&odr=asc&page=${n-1}`,
          roomIds: [String(n)], roomCount: 1, roomRowCount: 1, roomAnchorCount: 1,
          summaryRooms: mode === "moving-total" && n === 1 ? 7 : 6,
          listSort: "addr:asc", ...(n === 6 ? { stopReason: "last-page-reached" } : {}),
        }));
        if (mode === "wrong-page") pages[0].pageNumber = 99;
        if (mode === "wrong-url") pages[0].url = "https://www.realnetpro.com/main.php?page=99";
        if (mode === "wrong-sort") pages[0].listSort = "rent:asc";
        if (mode === "wrong-query") pages[0].url += "&different=1";
        if (mode === "invalid-rows") pages[0].roomRowCount = 2;
        if (mode === "missing-last") delete pages.at(-1).stopReason;
        if (mode === "duplicate" && requested[0] === 6) pages[0].roomIds = ["5"];
        if (mode === "count-mismatch") for (const p of pages) p.summaryRooms = 12;
        if (mode === "original-changed") await fs.writeFile(path.join(dir, "chrome_capture.json"), "external-change");
        const now = new Date().toISOString();
        const chunk = { capturedAt: now, meta: { criteriaJson, realproCapturedAt: now },
          realpro: { criteriaJson, listSort: "addr:asc", rooms: pages.map(p => ({ realproRoomId: p.roomIds[0] })), pageCaptures: pages } };
        await writeJson(outputPath, chunk);
        return chunk;
      },
    });
    if (["timeout", "login", "wrong-page", "save-failed"].includes(mode)) await assert.rejects(execute);
    else await execute();
    const attempts = (await fs.readdir(dir)).filter(n => n.startsWith("realpro-recapture-"));
    const report = JSON.parse(await fs.readFile(path.join(dir, attempts[0], "report.json")));
    assert.equal(report.adoptionDecision, "not-adopted");
    assert.equal(report.sameSnapshotProven, false);
    assert.equal(report.status, mode === "success" ? "ready-for-review"
      : ["timeout", "login", "wrong-page", "save-failed", "original-changed"].includes(mode) ? "stopped" : "rejected");
    assert.equal(report.originalFilesUnchanged, mode !== "original-changed");
    for (const name of ["chrome_capture.json", "realpro_chunk_cache.json"]) {
      if (mode === "original-changed" && name === "chrome_capture.json") continue;
      assert.equal(await fs.readFile(path.join(dir, name), "utf8"), raw);
    }
    if (mode === "success") {
      await execute();
      assert.equal((await fs.readdir(dir)).filter(n => n.startsWith("realpro-recapture-")).length, 2);
      assert.deepEqual(calls, [[1,2,3,4,5],[6],[1,2,3,4,5],[6]]);
    }
    scenarios++;
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
for (const mode of ["success", "timeout", "login", "wrong-page", "wrong-url", "wrong-sort", "wrong-query",
  "invalid-rows", "missing-last", "duplicate", "count-mismatch", "moving-total", "original-changed", "save-failed"]) await scenario(mode);
for (const expectedPages of [0, -1, 1.5, 10001, "6"]) {
  await assert.rejects(stageRealproCapture({ expectedPages, criteriaJson }));
  scenarios++;
}
console.log(`PASS: ${scenarios} staged recapture scenarios (no live browser or business data)`);
