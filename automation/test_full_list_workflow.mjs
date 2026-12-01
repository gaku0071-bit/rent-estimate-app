import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const app = fs.readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../src/index.html", import.meta.url), "utf8");
const progressStart = app.indexOf("function isCurrentCaptureProgress(");
const progressEnd = app.indexOf("async function pollCaptureProgress(", progressStart);
const progressContext = vm.createContext({});
vm.runInContext(app.slice(progressStart, progressEnd), progressContext);
const now = Date.now();
assert.equal(progressContext.isCurrentCaptureProgress({ status: "complete", updatedAt: new Date(now).toISOString() }, now), false);
assert.equal(progressContext.isCurrentCaptureProgress({ status: "error", updatedAt: new Date(now - 1000).toISOString() }, now), false);
assert.equal(progressContext.isCurrentCaptureProgress({ status: "running", updatedAt: new Date(now).toISOString() }, now), true);
assert.equal(progressContext.isCurrentCaptureProgress({ status: "error", updatedAt: new Date(now).toISOString() }, now), true);
const start = app.indexOf("async function handleRealproFullCaptureRun(");
const end = app.indexOf("async function handleRealproChunkCaptureRun(", start);
const runner = app.slice(app.indexOf("function showFullCapturePreparationProblem("), end);
assert.match(app, /await handleRealproFullCaptureRun\(\{ resumeOnly: true \}\)/);
assert.match(app.slice(app.indexOf("function handleOpsRunCaptureClick()"), app.indexOf("function renderOpsCandidatePreview")), /handleRealproFullCaptureRun\(\)/);
assert.match(html, /ops-page-selector-body" style="display: none"/);

async function scenario(options = {}) {
  const events = [];
  let pagesSaved = options.full || options.countMismatch ? 41 : options.resume ? 20 : 0;
  let inFlight = 0;
  const context = {
    URLSearchParams, Date, Math,
    captureIsRunning: false,
    captureReadinessMessage: () => options.notReady ? "ログインを確認してください" : "",
    importStatus: {},
    showWorkflowProblem: (message) => events.push(["problem", message]),
    showOperationPopup: (value) => events.push(["popup", value]),
    hideOpsRecoveryPanel: () => events.push(["hide-recovery"]),
    hideOperationPopup: () => events.push(["hide-popup"]),
    renderOpsDashboard() {},
    setOpsViewStage: (stage) => events.push(["view", stage]),
    captureLastError: "old error", lastCaptureStop: {},
    captureFreshnessSummary: () => ({ value: options.stale ? "前日" : "当日" }),
    currentImportMeta: { realproListSort: "addr:asc", realproCoverage: { isFull: Boolean(options.full), capturedPages: pagesSaved } },
    hasLoadedCaptureData: Boolean(options.resume || options.full || options.countMismatch),
    loadedCaptureMatchesCurrentCriteria: () => true,
    opsFirstMissingRealproPage: () => pagesSaved + 1,
    realproRequiredPagesForOps: () => options.liveGrowth ? 42 : 41,
    realproResumeRequiredPages: () => 41,
    setCaptureRunning: (value) => { context.captureIsRunning = value; events.push(["running", value]); },
    eSeikatsuReviewRunning: Boolean(options.wait),
    eSeikatsuReviewPromise: Promise.resolve().then(() => { if (options.wait) events.push(["eseikatsu-done"]); }),
    updateWorkflowMonitor: (value) => events.push(["monitor", value.title]),
    fetchChromeTabStatus: async () => { events.push(["tabs"]); return { ok: !options.tabFailure }; },
    renderChromeTabStatus() {}, syncListingOpenCheckFromTabStatus() {}, saveChromeTabHistory() {},
    chromeTabHistoryEntry: () => ({}),
    captureCriteriaQueryParams: () => "",
    selectedConditionJson: () => "{}",
    fetch: async (url, request = {}) => {
      inFlight++;
      assert.equal(inFlight, 1);
      if (url === "/api/realpro-boundary-repair") {
        events.push(["repair"]);
        assert.equal(request.method, "POST");
        inFlight--;
        return { ok: !options.failRepair, json: async () => ({ data: { pagesSaved: 41 } }) };
      }
      const params = new URL(url, "http://test").searchParams;
      const first = Number(params.get("startPage"));
      const count = Number(params.get("pages"));
      events.push(["list", first, count, params.get("reset")]);
      if (options.failList) { inFlight--; return { ok: false }; }
      pagesSaved = first + count - 1;
      inFlight--;
      return { ok: true, json: async () => ({ data: { pagesSaved } }) };
    },
    readErrorResponse: async () => "list failed",
    importCaptureData: (data) => {
      context.currentImportMeta.realproCoverage = { isFull: data.pagesSaved >= 41, capturedPages: data.pagesSaved };
    },
    realproStartPage: {}, saveSearchConditions() {}, renderCapturePlan() {},
    fastDetailTargetRoomIds: () => {
      assert.equal(context.currentImportMeta.realproCoverage.isFull, true);
      events.push(["targets"]); return ["test-room"];
    },
    runFastDetailPhase: async () => events.push(["details"]),
  };
  vm.createContext(context);
  vm.runInContext(runner, context);
  await Promise.all([
    context.handleRealproFullCaptureRun({ resumeOnly: Boolean(options.resumeOnly) }),
    ...(options.double ? [context.handleRealproFullCaptureRun()] : []),
  ]);
  if (options.openConditions) {
    events.find(([type]) => type === "popup")[1].onPrimary();
    assert.equal(context.captureLastError, "");
    assert.equal(context.lastCaptureStop, null);
    assert.ok(events.some(([type, stage]) => type === "view" && stage === "conditions"));
  }
  return events;
}

const fresh = await scenario({ wait: true, double: true });
assert.deepEqual(fresh.filter(([type]) => type === "list").map((x) => x.slice(1)), [[1, 20, "1"], [21, 20, "0"], [41, 1, "0"]]);
assert.equal(fresh.filter(([type]) => type === "details").length, 1);
assert.ok(fresh.findIndex(([type]) => type === "eseikatsu-done") < fresh.findIndex(([type]) => type === "tabs"));
const resumed = await scenario({ resume: true, resumeOnly: true });
assert.deepEqual(resumed.filter(([type]) => type === "list").map((x) => x.slice(1)), [[21, 20, "0"], [41, 1, "0"]]);
for (const opts of [{ notReady: true }, { tabFailure: true }, { failList: true }, { resume: true, resumeOnly: true, stale: true }]) {
  const result = await scenario(opts);
  assert.ok(result.some(([type]) => type === "problem"));
  assert.ok(!result.some(([type]) => type === "details"));
}
const complete = await scenario({ full: true });
// A complete same-day snapshot proceeds directly to detail confirmation.
assert.equal(complete.filter(([type]) => type === "list").length, 0);
const grownAfterCapture = await scenario({ full: true, liveGrowth: true });
assert.equal(grownAfterCapture.filter(([type]) => type === "list").length, 0);
assert.equal(grownAfterCapture.filter(([type]) => type === "details").length, 1);
const reconciled = await scenario({ countMismatch: true });
assert.equal(reconciled.filter(([type]) => type === "list").length, 0);
assert.equal(reconciled.filter(([type]) => type === "repair").length, 1);
assert.equal(reconciled.filter(([type]) => type === "details").length, 1);
const failedRepair = await scenario({ countMismatch: true, failRepair: true });
assert.equal(failedRepair.filter(([type]) => type === "list").length, 0);
assert.equal(failedRepair.filter(([type]) => type === "details").length, 0);
assert.equal(failedRepair.filter(([type]) => type === "repair").length, 1);
const blocked = await scenario({ resume: true, resumeOnly: true, stale: true, openConditions: true });
const blockedPopup = blocked.find(([type]) => type === "popup")[1];
assert.equal(blockedPopup.primaryLabel, "検索条件を確認");
assert.equal(blockedPopup.position, "取得済みデータは保持しています");
console.log("PASS: full-list order, chunking, resume, update wait, duplicate guard, failures, UI routing");
