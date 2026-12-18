// Verify a current, bounded Realpro list without writing to the installed app.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright";

const [packageDir, installedRoot, mode] = process.argv.slice(2);
assert(packageDir && installedRoot && ["--plan", "--live"].includes(mode));
const live = mode === "--live";
const work = await fs.mkdtemp(path.join(os.tmpdir(), "pla-realpro-live-qa-"));
const installed = (name) => path.join(installedRoot, "data", name);
const master = path.join(work, "data", "chrome_capture.json");
const readJson = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
const initial = (await readJson(installed("realpro_chunk_cache.json"))).data;
const { rooms, pageCaptures: pages, chunkMeta: chunk } = initial.realpro;
const japanDate = (value) => new Date(value).toLocaleDateString("en-CA", { timeZone: "Asia/Tokyo" });
assert.equal(japanDate(initial.meta.realproCapturedAt), japanDate(Date.now()), "Realpro list is not from today");
assert(rooms.length >= 800 && rooms.length <= 1300, "Search is outside the 800-1300 room bounds");
assert.equal(chunk.complete, true);
assert.equal(chunk.expectedPages, pages.length);
assert.deepEqual(pages.map(page => page.pageNumber).sort((a,b)=>a-b), pages.map((_,i)=>i+1));
assert.equal(pages.at(-1).summaryRooms, rooms.length);
assert.equal(new Set(rooms.map(room => room.realproRoomId)).size, rooms.length);
assert(rooms.every(room => room.detailCaptureStatus === "未取得" && room.realproRoomId));
const life = await readJson(installed("eseikatsu_full_cache.json"));
assert.equal(japanDate(life.capturedAt), japanDate(Date.now()), "ESeikatsu cache is not from today");
assert.equal(life.meta.isFull, true);
assert.equal(life.meta.fetchedCount, life.eSeikatsu.rooms.length);
assert.equal(life.meta.requiredPages, life.eSeikatsu.apiPageCaptures.length);
assert(initial.eSeikatsu.url === life.eSeikatsu.url
  && isDeepStrictEqual(initial.eSeikatsu.rooms, life.eSeikatsu.rooms)
  && isDeepStrictEqual(initial.eSeikatsu.apiPageCaptures, life.eSeikatsu.apiPageCaptures),
"List must use the current full ESeikatsu cache");

async function assertInstalledIdle() {
  const response = await fetch("http://127.0.0.1:8765/api/capture-progress", { signal: AbortSignal.timeout(5000) });
  assert(response.ok, "Installed progress unavailable");
  const state = await response.json();
  assert(["idle", "complete"].includes(state.status), "Installed app is actively using the dedicated Chrome");
  assert(!state.updatedAt || Date.now() - Date.parse(state.updatedAt) > 30000, "Installed app finished a batch recently");
  const current = (await readJson(installed("realpro_chunk_cache.json"))).data;
  assert.equal(current.meta.realproCapturedAt, initial.meta.realproCapturedAt, "Installed list changed");
}
async function protectedHashes() {
  const files = ["app-version.json", "data/chrome_capture.json", "data/realpro_chunk_cache.json",
    "data/eseikatsu_full_cache.json", "data/extension_capture.json"];
  const exports = await fs.readdir(path.join(installedRoot, "exports"), { withFileTypes: true });
  files.push(...exports.filter(entry => entry.isFile() && /\.csv$/i.test(entry.name)).map(entry => `exports/${entry.name}`).sort());
  return Object.fromEntries(await Promise.all(files.map(async name => {
    const bytes = await fs.readFile(path.join(installedRoot, name)).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    return [name, bytes === null ? null : createHash("sha256").update(bytes).digest("hex")];
  })));
}
await fs.mkdir(path.dirname(master));
for (const name of ["automation", "src", "app-version.json"]) {
  await fs.cp(path.join(packageDir, name), path.join(work, name), { recursive: true });
}
await fs.writeFile(master, JSON.stringify(initial), { flag: "wx" });
const probe = createServer();
await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["automation/server.mjs"], { cwd: work, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, PORT: String(port), OPEN_BROWSER: "0", PROPERTY_LIST_REALPRO_VALIDATION: "0",
    CHROME_TRANSPORT: "bridge", CHROME_BRIDGE_URL: "http://127.0.0.1:9223" } });
let browser, stage = "setup", stopped = false;
const responses = [], errors = [], pageErrors = [], previewObservations = [];
const batchIds = new Set(), duplicate = new Set();
let reused = new Set();
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("QA app startup timed out")), 12000);
    server.once("error", reject);
    server.once("exit", code => reject(new Error(`QA server exited ${code}`)));
    server.stdout.on("data", output => {
      if (String(output).includes(origin)) { clearTimeout(timer); resolve(); }
    });
    server.stderr.on("data", () => {});
  });
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage();
  page.on("pageerror", error => pageErrors.push(error.name));
  await page.route("**/*", async route => {
    const { pathname, origin: requestedOrigin } = new URL(route.request().url());
    if (origin !== requestedOrigin) return route.abort();
    if (pathname === "/api/realpro-detail-targets" && route.request().method() === "POST" && live && stage !== "setup") {
      const preview = await page.evaluate(() => ({
        eligible: verifiedDetailPreviewRows(latestRows).length,
        revealed: detailCandidatePreview?.revealed ?? false,
        previewNotice: !detailPreviewNotice.hidden,
        exportBlocked: Boolean(unfinishedDetailCsvMessage()),
      }));
      previewObservations.push({ stage, afterBatch: responses.at(-1)?.stage === stage, ...preview });
      if (stage === "initial" && responses.length === 2) {
        stopped = true;
        return route.fulfill({ status: 503, json: { error: "QA stop after two stored batches" } });
      }
      try {
        await assertInstalledIdle();
        const ids = route.request().postDataJSON().roomIds;
        assert(!ids.some(id => reused.has(id)), "A verified room was requested again after resume");
        for (const id of ids) { if (batchIds.has(id)) duplicate.add(id); batchIds.add(id); }
        const response = await route.fetch({ timeout: 240000, maxRetries: 0 });
        const body = await response.body();
        const parsed = JSON.parse(body);
        const delta = parsed.detailDelta;
        const fullBytes = delta ? Buffer.byteLength(JSON.stringify({ ...parsed, detailDelta: undefined,
          data: await readJson(master), detailRevision: delta.revision })) : body.length;
        responses.push({ stage, requests: ids.length, status: response.status(), bytes: body.length,
          fullBytes, delta: Boolean(delta), serverMs: parsed.timing?.elapsedMs ?? 0 });
        if (responses.length % 5 === 0 || responses.length <= 2 || !response.ok()) {
          console.log(JSON.stringify({ stage, batches: responses.length, uniqueRoomsRequested: batchIds.size, lastStatus: response.status() }));
        }
        await route.fulfill({ response });
      } catch (error) {
        errors.push(error.message);
        await route.fulfill({ status: 503, json: { error: "QA preflight or transport failed" } });
      }
      return;
    }
    if (route.request().method() === "GET"
      && /^\/(index\.html|app\.js|styles\.css|realpro_candidate_policy\.cjs|api\/capture-progress|data\/chrome_capture\.json)$/.test(pathname)) return route.continue();
    return route.fulfill({ status: 200, json: {} });
  });
  await page.goto(`${origin}/index.html?mode=maintenance`);
  const plan = await page.evaluate(async () => {
    const input = await (await fetch("/data/chrome_capture.json")).json();
    applySearchConditionData(JSON.parse(input.meta.criteriaJson));
    importCaptureData(input, "data/chrome_capture.json");
    return { ids: fastDetailTargetRoomIds(), coverage: realproCandidateCoverageReady(currentImportMeta.realproCoverage),
      life: currentImportMeta.eSeikatsuCoverage.isFull, criteria: loadedCaptureMatchesCurrentCriteria() };
  });
  assert(plan.coverage && plan.life && plan.criteria, "Application refused list, current criteria, or cache coverage");
  console.log(JSON.stringify({ mode, listed: rooms.length, pages: pages.length, targetDetails: plan.ids.length,
    matchingCoverage: plan.coverage, currentESeikatsuRooms: life.eSeikatsu.rooms.length, work }));
  if (live) {
    assert(plan.ids.length > 40, "Need over 40 eligible details for a stop/resume");
    await assertInstalledIdle();
    const before = await protectedHashes();
    const comparisonInput = await readJson(installed("chrome_capture.json"));
    const run = (ids) => page.evaluate(async ids => {
      captureIsRunning = true;
      try { await runFastDetailPhase({ targetIds: ids, totalStartedAt: Date.now(), quiet: true }); return { error: "" }; }
      catch (error) { return { error: error.message, exportBlocked: Boolean(unfinishedDetailCsvMessage()) }; }
      finally { captureIsRunning = false; setCsvControls(); }
    }, ids);
    stage = "initial";
    const first = await run(plan.ids);
    assert(stopped && first.exportBlocked && /40\//.test(first.error), "The planned stop did not leave a protected checkpoint");
    stage = "resume";
    const resumed = await page.evaluate(async originalIds => {
      await reloadDetailResumeSnapshot();
      const context = RealproCandidatePolicy.resumeContext(currentCaptureSnapshot);
      const eligible = new Set(originalIds);
      return {
        remaining: fastDetailTargetRoomIds({ reuseSavedDetails: true }),
        reusable: currentCaptureSnapshot.realpro.rooms.filter(room => eligible.has(realproRoomId(room))
          && RealproCandidatePolicy.canReuseDetail(room, context, DETAIL_RULE_VERSION)).map(realproRoomId),
      };
    }, plan.ids);
    const { remaining } = resumed;
    reused = new Set(resumed.reusable);
    assert(reused.size > 0 && reused.size <= 40 && remaining.length > 0);
    const remainingSet = new Set(remaining);
    assert([...reused].every(id => !remainingSet.has(id)), "A saved verified room was not skipped");
    assert(plan.ids.every(id => batchIds.has(id) || remainingSet.has(id)), "Resume would skip a room yet to be requested");
    console.log(JSON.stringify({ stage, checkpointRooms: 40, confirmedReuse: reused.size, remaining: remaining.length }));
    const final = await run(remaining);
    assert.equal(final.error, "");
    assert.deepEqual(errors, []);
    assert.deepEqual(pageErrors, []);
    assert.equal(batchIds.size, plan.ids.length);
    assert(responses.every(response => response.status === 200));
    assert(previewObservations.every(preview => preview.previewNotice && preview.exportBlocked));
    assert(previewObservations.every(preview => !preview.afterBatch || preview.eligible < 10 || preview.revealed));
    const firstPreview = previewObservations.find(preview => preview.revealed);
    const screen = await page.evaluate(() => ({ snapshot: currentCaptureSnapshot,
      candidateIds: latestRows.filter(row => row.type === "新規登録候補").map(row => row.realproRoomId).sort(),
      exportBlocked: Boolean(unfinishedDetailCsvMessage()) }));
    assert(isDeepStrictEqual(screen.snapshot, await readJson(master)), "Screen snapshot differs from disk");
    const unchanged = isDeepStrictEqual(before, await protectedHashes());
    const comparison = await page.evaluate(input => {
      if (JSON.stringify(RealproCandidatePolicy.resumeContext(input))
        !== JSON.stringify(RealproCandidatePolicy.resumeContext(currentCaptureSnapshot))) return null;
      importCaptureData(input, "baseline.json");
      return latestRows.filter(row => row.type === "新規登録候補").map(row => row.realproRoomId).sort();
    }, comparisonInput);
    const report = { listed: rooms.length, pages: pages.length, plannedDetails: plan.ids.length, checkpointRooms: 40,
      confirmedReuse: reused.size, distinctRequests: batchIds.size, repeatedUnverifiedIds: duplicate.size,
      candidates: screen.candidateIds.length, baselineCandidates: comparison?.length ?? null,
      sameCandidateIds: comparison ? isDeepStrictEqual(comparison, screen.candidateIds) : null,
      transferBytes: responses.reduce((sum, item) => sum + item.bytes, 0),
      fullEquivalentBytes: responses.reduce((sum, item) => sum + item.fullBytes, 0),
      earlyPreview: firstPreview ?? null, exportBlocked: screen.exportBlocked, screenMatchesDisk: true,
      protectedInstalledFiles: Object.values(before).filter(Boolean).length, installedFilesUnchanged: unchanged, responses };
    await fs.writeFile(path.join(work, "report.json"), JSON.stringify(report, null, 2), { flag: "wx" });
    console.log(JSON.stringify({ ...report, responses: responses.length, work }));
  }
} finally {
  await browser?.close();
  if (server.exitCode === null) { server.kill(); await once(server, "exit"); }
}
