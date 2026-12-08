import { chromium } from "playwright";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const chromePath = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const staticFiles = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/realpro_candidate_policy.cjs", ["realpro_candidate_policy.cjs", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
]);
const staticServer = http.createServer(async (request, response) => {
  const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
  const target = staticFiles.get(pathname);
  if (!target) {
    response.writeHead(404, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ error: "test endpoint not available" }));
    return;
  }
  const [filename, contentType] = target;
  response.writeHead(200, { "content-type": contentType });
  response.end(await fs.readFile(path.join(root, "src", filename)));
});
await new Promise((resolve) => staticServer.listen(0, "127.0.0.1", resolve));
const testPort = staticServer.address().port;
const browser = await chromium.launch({ headless: true, executablePath: chromePath });

try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${testPort}/index.html`);
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(() => typeof selectedConditionJson === "function");
  // Let the page's normal startup rendering finish before injecting the stopped state.
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const searchSessionId = "stop-recovery-test";
    const pages = Array.from({ length: 151 }, (_item, index) => ({
      pageNumber: index + 1,
      searchSessionId,
    }));
    currentImportMeta = {
      criteriaJson: selectedConditionJson(),
      realproPages: pages,
      realproCoverage: {
        hasTotal: true,
        isFull: false,
        capturedPages: 151,
        requiredPages: 258,
      },
      eSeikatsuCoverage: { isFull: true, total: 2882 },
    };
    lastRealproSearchResult = {
      totalPages: 258,
      criteriaJson: selectedConditionJson(),
    };
    importedRealproRooms = Array.from({ length: 5302 }, (_item, index) => ({
      detailCaptureStatus: index < 5100 ? "取得OK" : "",
      applicationCount: index < 5100 ? 0 : null,
      applicationCountStatus: index < 5100 ? "本文確認" : "",
    }));
    importedESeikatsuRooms = Array.from({ length: 2882 }, () => ({}));
    hasLoadedCaptureData = true;
    latestStats = { total: 5302, shown: 688, excluded: 0, duplicated: 0 };
    lastLiveCaptureProgress = {
      phase: "details",
      status: "error",
      currentDetails: 40,
      totalDetails: 227,
      candidates: 3,
    };
    showWorkflowProblem(
      "指定ページ優先取得を停止しました: リアプロのリスト検索結果画面を確認できませんでした。",
      "list",
    );
  });

  const resumePosition = await page.evaluate(() => ({
    nextPage: captureResumeSnapshot().nextPage,
    priorityPages: priorityRealproPagesForRun({ pageNumbers: [252, 253, 254] }, 258, true),
    normalPriorityPages: priorityRealproPagesForRun({ pageNumbers: [252, 253, 259] }, 258, false),
  }));
  if (resumePosition.nextPage !== 152 || resumePosition.priorityPages.length ||
      JSON.stringify(resumePosition.normalPriorityPages) !== JSON.stringify([252, 253])) {
    throw new Error(`Unexpected resume selection: ${JSON.stringify(resumePosition)}`);
  }

  const actual = await page.locator("#operationPopup").evaluate((node) => ({
    hidden: node.hidden,
    state: node.dataset.state,
    label: node.querySelector("#operationPopupState")?.textContent,
    title: node.querySelector("#operationPopupTitle")?.textContent,
    message: node.querySelector("#operationPopupMessage")?.textContent,
    position: node.querySelector("#operationPopupCurrentPosition")?.textContent,
    counts: node.querySelector("#operationPopupCurrentCounts")?.textContent,
    primary: node.querySelector("#operationPopupPrimary")?.textContent,
    primaryHidden: node.querySelector("#operationPopupPrimary")?.hidden,
    headerBackground: getComputedStyle(node.querySelector(".operation-popup-header")).backgroundColor,
  }));

  const expected = {
    hidden: false,
    state: "error",
    label: "停止・確認が必要",
    title: "リアプロ取得が停止しました",
    position: "151/258ページ完了・次は152ページ目",
    counts: "リアプロ 5,302戸 / いい生活 2,882件",
    primary: "原因を確認して続きから再開",
    primaryHidden: false,
  };

  for (const [key, value] of Object.entries(expected)) {
    if (actual[key] !== value) {
      throw new Error(`${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(actual[key])}`);
    }
  }
  if (!actual.message?.startsWith("原因:")) throw new Error(`message: ${actual.message}`);
  if (actual.headerBackground !== "rgb(255, 240, 237)") {
    throw new Error(`error header color: ${actual.headerBackground}`);
  }

  const panel = await page.locator(".ops-progress-panel").evaluate((node) => ({
    stopped: node.classList.contains("is-stopped"),
    state: node.querySelector("#opsProgressState")?.textContent,
    title: node.querySelector("#opsProgressTitle")?.textContent,
    pages: node.querySelector("#opsMetricPages")?.textContent,
    rooms: node.querySelector("#opsMetricRealpro")?.textContent,
    judged: node.querySelector("#opsMetricJudged")?.textContent,
    candidates: node.querySelector("#opsMetricCandidates")?.textContent,
    eSeikatsu: node.querySelector("#opsMetricESeikatsu")?.textContent,
    position: node.querySelector("#opsCurrentPosition")?.textContent,
    recoveryHidden: node.querySelector("#opsRecoveryPanel")?.hidden,
    recoveryButton: node.querySelector("#opsRecoveryButton")?.textContent,
  }));
  const expectedPanel = {
    stopped: true,
    state: "停止中",
    title: "リアプロ取得を停止しました",
    pages: "151/258ページ",
    rooms: "5,302戸",
    judged: "5,100 / 5,302（今回 40/227を処理中）",
    candidates: "688件",
    eSeikatsu: "確認済み 2,882件",
    position: "151/258ページ完了・次は152ページ目",
    recoveryHidden: false,
    recoveryButton: "原因を確認して続きから再開",
  };
  for (const [key, value] of Object.entries(expectedPanel)) {
    if (panel[key] !== value) {
      throw new Error(`panel.${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(panel[key])}`);
    }
  }

  const completedListStop = await page.evaluate(() => {
    const searchSessionId = "finished-list-detail-failed";
    currentImportMeta.realproPages = Array.from({ length: 265 }, (_item, index) => ({
      pageNumber: index + 1,
      searchSessionId,
    }));
    currentImportMeta.realproCoverage = { hasTotal: true, isFull: true, capturedPages: 265, requiredPages: 265 };
    lastRealproSearchResult.totalPages = 265;
    showWorkflowProblem("Traceback (most recent call last):\nValueError: 詳細取得がタイムアウトしました", "details");
    return {
      nextPage: captureResumeSnapshot().nextPage,
      title: document.querySelector("#operationPopupTitle")?.textContent,
      position: document.querySelector("#operationPopupCurrentPosition")?.textContent,
      message: document.querySelector("#operationPopupMessage")?.textContent,
      needsRefresh: realproDetailNeedsRefresh({
        detailCaptureStatus: "取得OK",
        webAd: "判定不可",
        applicationCount: 0,
        applicationCountStatus: "API確認",
        adFeeStatus: "確認済み",
        detailRuleVersion: DETAIL_RULE_VERSION,
      }),
      terminalNeedsRefresh: realproDetailNeedsRefresh({ detailCaptureStatus: "募集対象外" }),
      failedNeedsRefresh: realproDetailNeedsRefresh({
        detailCaptureStatus: "詳細確認失敗",
        applicationCount: 0,
        applicationCountStatus: "API確認",
        adFeeStatus: "確認済み",
        detailRuleVersion: DETAIL_RULE_VERSION,
      }),
    };
  });
  if (completedListStop.nextPage !== 266
      || completedListStop.title !== "リアプロ詳細確認が停止しました"
      || completedListStop.position !== "265/265ページ保存済み・一覧の未取得ページなし"
      || !completedListStop.message.includes("詳細取得がタイムアウトしました")
      || completedListStop.needsRefresh !== false
      || completedListStop.terminalNeedsRefresh !== false
      || completedListStop.failedNeedsRefresh !== true) {
    throw new Error(`Completed-list recovery is misleading: ${JSON.stringify(completedListStop)}`);
  }

  const coverageBlocked = await page.evaluate(() => {
    currentImportMeta.realproCoverage = {
      hasTotal: true,
      isFull: false,
      capturedPages: 265,
      requiredPages: 265,
      statusText: "表示件数と保存件数の差を確認してください。",
    };
    showCaptureStoppedPopup("件数の照合に失敗しました", "list");
    return {
      position: document.querySelector("#operationPopupCurrentPosition")?.textContent,
      primaryHidden: document.querySelector("#operationPopupPrimary")?.hidden,
      check: document.querySelector("#operationPopupCurrentCheck")?.textContent,
    };
  });
  if (coverageBlocked.position !== "265/265ページ保存済み・一覧の未取得ページなし"
      || coverageBlocked.primaryHidden !== false
      || !coverageBlocked.check.includes("重複した境界")) {
    throw new Error(`Coverage mismatch must offer only bounded boundary repair: ${JSON.stringify(coverageBlocked)}`);
  }

  const polledDetailFailure = await page.evaluate(() => {
    currentImportMeta.realproCoverage.isFull = true;
    updateOperationPopupFromProgress({
      status: "error",
      phase: "error",
      failedPhase: "details",
      message: "AbortError: 詳細通信が中断しました",
    });
    return document.querySelector("#operationPopupTitle")?.textContent;
  });
  if (polledDetailFailure !== "リアプロ詳細確認が停止しました") {
    throw new Error(`Detail failure was relabeled as list failure: ${polledDetailFailure}`);
  }

  const detailBatching = await page.evaluate(async () => {
    const originalFetch = window.fetch;
    const originalImport = importCaptureData;
    const originalRooms = importedRealproRooms;
    const requested = [];
    let restoredCapture = false;
    try {
      importedRealproRooms = [];
      importCaptureData = () => { restoredCapture = true; };
      window.fetch = async (url, options) => {
        if (String(url).startsWith("/data/chrome_capture.json")) {
          return { ok: true, json: async () => ({}) };
        }
        const ids = JSON.parse(options.body).roomIds;
        requested.push(ids.length);
        if (requested.length === 2) {
          return { ok: false, headers: { get: () => "application/json" }, json: async () => ({ error: "詳細接続タイムアウト" }) };
        }
        return { ok: true, json: async () => ({ data: {}, filename: "test" }) };
      };
      try {
        await runFastDetailPhase({
          targetIds: Array.from({ length: 45 }, (_item, index) => String(index + 1)),
          totalStartedAt: Date.now(),
          quiet: true,
        });
      } catch (error) {
        return { requested, restoredCapture, message: error.message };
      }
      return { requested, restoredCapture, message: "no error" };
    } finally {
      window.fetch = originalFetch;
      importCaptureData = originalImport;
      importedRealproRooms = originalRooms;
    }
  });
  if (JSON.stringify(detailBatching.requested) !== JSON.stringify([20, 20])
      || !detailBatching.restoredCapture
      || !detailBatching.message.includes("詳細20/45件を保存済み")) {
    throw new Error(`Detail batches did not preserve progress: ${JSON.stringify(detailBatching)}`);
  }

  const disconnectedDetail = await page.evaluate(async () => {
    const originalFetch = window.fetch;
    const originalImport = importCaptureData;
    const originalRooms = importedRealproRooms;
    const originalTimeout = window.setTimeout;
    let restored = false;
    try {
      importedRealproRooms = [];
      importCaptureData = () => { restored = true; };
      window.setTimeout = (callback) => { callback(); return 0; };
      window.fetch = async (url) => {
        if (url === "/api/realpro-detail-targets") throw new TypeError("Failed to fetch");
        if (url === "/api/capture-progress") {
          return { ok: true, json: async () => ({ status: "complete", startedAt: new Date().toISOString() }) };
        }
        if (String(url).startsWith("/data/chrome_capture.json")) {
          return { ok: true, json: async () => ({}) };
        }
        throw new Error(`Unexpected URL ${url}`);
      };
      await runFastDetailPhase({ targetIds: ["1"], totalStartedAt: Date.now(), quiet: true });
      return restored;
    } finally {
      window.fetch = originalFetch;
      importCaptureData = originalImport;
      importedRealproRooms = originalRooms;
      window.setTimeout = originalTimeout;
    }
  });
  if (!disconnectedDetail) throw new Error("A completed server batch was reported as stopped after browser disconnect");

  for (const viewport of [{width:1440,height:900},{width:390,height:844}]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => showWorkflowProblem("一覧の再取得が必要：局所読取は一致しましたが、取得時点の互換性を確認できません。", "list"));
    const popup = page.locator("#operationPopup");
    if (!(await popup.isVisible()) || (await popup.locator("#operationPopupTitle").textContent()) !== "一覧の再取得が必要"
      || !(await popup.locator("#operationPopupMessage").textContent()).includes("局所読取は一致")) throw new Error("Repair stop not visible");
    if ((await popup.getByRole("button", {name:/再開|再確認|再実行/}).count()) !== 0) throw new Error("Retry is offered at terminal stop");
    await fs.mkdir(path.join(root, "qa"), { recursive: true });
    await page.screenshot({ path: path.join(root, "qa", `boundary-stop-${viewport.width}.png`), fullPage: true });
  }
  await page.setViewportSize({width:1440,height:900});

  const previewRefresh = await page.evaluate(async () => {
    const originalFetch = window.fetch;
    const originalPreview = renderPreview;
    const originalTimeout = window.setTimeout;
    const originalRunning = captureIsRunning;
    const now = new Date().toISOString();
    for (const el of searchForm.elements) {
      if (el.type === "checkbox") el.checked = false;
      else if (["rentMin", "rentMax", "walkMinutes"].includes(el.name)) el.value = "0";
      else if (el.tagName === "SELECT") el.value = "";
    }
    const ids = Array.from({length:120}, (_,index) => String(index+1));
    const snapshot = (checked, lifeComplete = true, earlyThreshold = false) => ({
      capturedAt:now,
      realpro:{rawText:"120棟 120戸",listSort:"addr:asc",chunkMeta:{expectedPages:1},
        pageCaptures:[{pageNumber:1,url:"https://www.realnetpro.com/main.php?page=0&key=addr&odr=asc",
          roomCount:120,roomRowCount:120,roomAnchorCount:120,roomIds:ids,summaryRooms:120,listSort:"addr:asc",stopReason:"last-page-reached"}],
        rooms:ids.map((id,index) => ({realproRoomId:id,building:`fixture-${id}`,room:"101",layout:"1LDK",rent:60000,status:"空室",
          ...(index < checked ? {applicationCount:0,applicationCountStatus:"API確認",detailCaptureStatus:"取得OK",
            detailRuleVersion:DETAIL_RULE_VERSION,detailCheckedAt:now,detailAvailabilityStatus:"空室",
            adFee:"1ヶ月",adFeeStatus:"確認済み",
            webAd:earlyThreshold && index >= 9 && index < 40 && index !== 20 ? "管理会社に確認" : "可"}
            : {applicationCount:null,detailCaptureStatus:"未取得"})})),
      },
      eSeikatsu:{rooms:[{building:"unrelated-fixture",room:"101",status:"募集中",listing:"掲載中"}]},
      eSeikatsuCache:{used:lifeComplete,meta:{isFull:lifeComplete,totalCount:1}},
    });
    captureIsRunning = true;
    try {
      const results = {};
      for (const mode of ["complete","exact100","stop","cannotReload","disconnect","lifeIncomplete","earlyThreshold","badDelta"]) {
        detailCandidatePreview = null;
        importCaptureData(snapshot(0));
        let saved = 0, stops = 0, error = "";
        const requests = [], rendered = [], checkpoints = [];
        const baseRevisions = [];
        const final20 = mode === "lifeIncomplete";
        renderPreview = (rows) => {
          rendered.push({checked:importedRealproRooms.filter(r=>r.detailCaptureStatus==="取得OK").length,
            lifeComplete:currentImportMeta.eSeikatsuCoverage.isFull});
          originalPreview(rows);
        };
        window.setTimeout = (callback, ms, ...args) => originalTimeout(callback, Math.min(ms,5), ...args);
        window.fetch = async (url, options) => {
          if (url === "/api/capture-progress") {
            return {ok:true,json:async()=>({status:"complete",startedAt:new Date().toISOString()})};
          }
          if (String(url).startsWith("/data/chrome_capture.json")) {
            stops++;
            return {ok:mode!=="cannotReload",json:async()=>snapshot(saved)};
          }
          if (url !== "/api/realpro-detail-targets") throw new Error(`Unexpected URL: ${url}`);
          const {roomIds:batch,detailBaseRevision} = JSON.parse(options.body);
          baseRevisions.push(detailBaseRevision);
          if (mode === "earlyThreshold" && [20,40].includes(saved)) checkpoints.push({saved,
            notice:detailPreviewNotice.textContent, rows:previewRows.querySelectorAll("tr").length,
            csvDisabled:downloadPracticalRows.disabled && saveCsvFiles.disabled,
            csvBlocked:!requireESeikatsuFullCoverage("候補CSV出力")});
          requests.push(batch.length);
          if (["stop","cannotReload"].includes(mode) && saved === 40) {
            if (mode === "stop") saved += 5;
            return {ok:false,headers:{get:()=>"application/json"},json:async()=>({error:"fixture stop"})};
          }
          saved += batch.length;
          if (mode === "disconnect" && saved === 100) throw new TypeError("fixture disconnect");
          if (mode === "badDelta" && saved === 40) {
            return {ok:true,json:async()=>({detailDelta:{base:"c".repeat(64),revision:"b".repeat(64),rooms:[]}})};
          }
          return {ok:true,json:async()=>({data:snapshot(saved,!final20,mode==="earlyThreshold"),detailRevision:"a".repeat(64)})};
        };
        const targetCount = final20 ? 20 : mode === "exact100" ? 100 : 120;
        try { await runFastDetailPhase({targetIds:ids.slice(0,targetCount),totalStartedAt:Date.now(),quiet:true}); }
        catch (failure) { error = failure.message; }
        captureIsRunning = false;
        setCsvControls();
        results[mode] = {requests,rendered,stops,error,checkpoints,baseRevisions,noticeHidden:detailPreviewNotice.hidden,
          csvDisabledAfterFinish:downloadPracticalRows.disabled && saveCsvFiles.disabled,
          tableEmpty:previewRows.textContent.trim()==="",rowCount:latestRows.length};
        captureIsRunning = true;
        renderPreview = originalPreview;
      }
      return results;
    } finally {
      window.fetch = originalFetch;
      window.setTimeout = originalTimeout;
      renderPreview = originalPreview;
      detailCandidatePreview = null;
      captureIsRunning = originalRunning;
    }
  });
  for (const name of ["complete","disconnect"]) {
    const result = previewRefresh[name];
    if (result.error || result.rowCount !== 120 || result.requests.join() !== "20,20,20,20,20,20"
        || result.rendered.map(r=>r.checked).join() !== "20,120" || result.stops !== (name === "disconnect" ? 1 : 0)) {
      throw new Error(`${name} did not retain checkpoints and render early and on completion: ${JSON.stringify(result)}`);
    }
  }
  const exact100 = previewRefresh.exact100;
  if (exact100.error || exact100.rowCount !== 100 || exact100.requests.join() !== "20,20,20,20,20"
      || exact100.rendered.map(r=>r.checked).join() !== "20,100") {
    throw new Error(`The final 100-room boundary painted twice: ${JSON.stringify(exact100)}`);
  }
  for (const [name, expected] of [["stop",45],["cannotReload",40]]) {
    const result = previewRefresh[name];
    if (!result.error.includes("fixture stop") || result.requests.join() !== "20,20,20"
        || result.rendered.map(r=>r.checked).join() !== `20,${expected}` || result.rowCount !== expected
        || result.noticeHidden || !result.csvDisabledAfterFinish) {
      throw new Error(`${name} did not render latest available data at stop: ${JSON.stringify(result)}`);
    }
  }
  const incomplete = previewRefresh.lifeIncomplete;
  if (!incomplete.rendered.length || incomplete.rendered.some(r=>r.lifeComplete) || !incomplete.tableEmpty) {
    throw new Error(`Incomplete ESeikatsu data did not immediately clear the preview: ${JSON.stringify(incomplete)}`);
  }
  const early = previewRefresh.earlyThreshold;
  if (early.error || !early.noticeHidden || early.csvDisabledAfterFinish || early.rowCount !== 120
      || early.rendered.map(r=>r.checked).join() !== "40,120"
      || early.checkpoints[0]?.rows !== 0 || !early.checkpoints[0].notice.includes("9/10件")
      || early.checkpoints[1]?.rows !== 10 || !early.checkpoints[1].notice.includes("暫定候補 10件")
      || early.checkpoints.some(point=>!point.csvDisabled || !point.csvBlocked)) {
    throw new Error(`Early preview did not wait for ten verified candidates: ${JSON.stringify(early)}`);
  }
  const fallback = previewRefresh.badDelta;
  if (fallback.error || fallback.stops !== 1 || fallback.requests.join() !== "20,20,20,20,20,20"
      || fallback.baseRevisions[0] !== "" || fallback.baseRevisions[1] !== "a".repeat(64)
      || fallback.baseRevisions[2] !== "" || fallback.rowCount !== 120) {
    throw new Error(`Invalid delta did not reload the saved snapshot correctly: ${JSON.stringify(fallback)}`);
  }

  console.log(JSON.stringify({ ok: true, repairStopDesktopAndMobile:true, popup: actual, panel, completedListStop, coverageBlocked, polledDetailFailure, detailBatching, disconnectedDetail, previewRefresh }, null, 2));
} finally {
  await browser.close();
  await new Promise((resolve) => staticServer.close(resolve));
}
