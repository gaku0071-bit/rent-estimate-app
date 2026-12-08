// Runs the real application server and its Chrome bridge only on a QA worktree.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { chromium } from "playwright";
import { detailSnapshotRevision } from "./detail_snapshot.mjs";

const root = path.resolve(import.meta.dirname, "..");
const origin = "http://127.0.0.1:18883";
const sample = process.argv[2], priorTrial = process.argv[3];
const reloadOnly = process.argv.includes("--verify-reload-only");
assert.equal(root, path.resolve("C:/Users/gaku0/pla-build/detail-resume-delta"), "Wrong QA worktree");
assert(sample && priorTrial && process.env.PYTHON, "Sample, prior trial, and bundled Python path are required");
const file = path.join(root,"data/chrome_capture.json");
const input = JSON.parse(await fs.readFile(sample,"utf8"));
const observed = JSON.parse(await fs.readFile(priorTrial,"utf8"));
const goodIds = new Set(observed.baseline.filter(r=>r.detailCaptureStatus==="取得OK" && r.detailAvailabilityStatus).map(r=>r.realproRoomId));
const installed = "http://127.0.0.1:8765/api/capture-progress";
async function assertInstalledIdle() {
  assert(["complete","idle"].includes((await (await fetch(installed,{signal:AbortSignal.timeout(3000)})).json()).status));
}
await assertInstalledIdle();
const server = spawn(process.execPath,["automation/server.mjs"],{cwd:root,windowsHide:true,stdio:["ignore","pipe","pipe"],
  env:{...process.env, PORT:"18883", OPEN_BROWSER:"0", PROPERTY_LIST_REALPRO_VALIDATION:"0", CHROME_TRANSPORT:"bridge", CHROME_BRIDGE_URL:"http://127.0.0.1:9223"}});
let browser, checkpoint;
let phase = "setup";
const responses = [];
const errors = [];
try {
  await new Promise((resolve,reject) => {
    const timer = setTimeout(()=>reject(new Error("QA server did not start")),10000);
    server.once("exit",code=>{clearTimeout(timer);reject(new Error(`QA server exit ${code}`));});
    server.once("error",reject);
    server.stdout.on("data",text=>{if(text.toString().includes(origin)){clearTimeout(timer);resolve();}});
    server.stderr.on("data",()=>{});
  });
  browser = await chromium.launch({headless:true,channel:"chrome"});
  const page = await browser.newPage();
  await page.route("**/*",async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.origin !== origin) return route.abort();
    if (method === "POST" && url.pathname === "/api/realpro-detail-targets" && phase !== "setup") {
      try {
        await assertInstalledIdle();
        const ids = route.request().postDataJSON().roomIds;
        const response = await route.fetch({timeout:180000,maxRetries:0});
        const body = await response.json();
        const size = (await response.body()).byteLength;
        const saved = await fs.readFile(file);
        const current = JSON.parse(saved);
        if (!checkpoint && response.ok()) checkpoint = saved;
        responses.push({phase,ids,ok:response.ok(),bytes:size,delta:Boolean(body.detailDelta),
          serverMs:body.timing?.elapsedMs ?? null,revisionMatches:(body.detailDelta?.revision ?? body.detailRevision)===detailSnapshotRevision(saved),
          fullEquivalentBytes:body.detailDelta ? Buffer.byteLength(JSON.stringify({...body,detailDelta:undefined,data:current,detailRevision:body.detailDelta.revision})) : size});
        await route.fulfill({response});
      } catch (error) { errors.push(error.message); await route.abort(); }
      return;
    }
    if (method === "GET" && (/^\/(index\.html|styles\.css|app\.js|realpro_candidate_policy\.cjs)$/.test(url.pathname)
      || url.pathname === "/api/capture-progress" || url.pathname === "/data/chrome_capture.json")) return route.continue();
    return route.fulfill({status:200,contentType:"application/json",body:"{}"});
  });
  await page.goto(`${origin}/index.html?mode=maintenance`);
  if (reloadOnly) {
    const verified = await page.evaluate(async ()=>{
      const saved = await (await fetch("/data/chrome_capture.json")).json();
      applySearchConditionData(JSON.parse(saved.meta.criteriaJson));
      importCaptureData(saved,"data/chrome_capture.json");
      await reloadDetailResumeSnapshot();
      const context = RealproCandidatePolicy.resumeContext(currentCaptureSnapshot);
      const reused = currentCaptureSnapshot.realpro.rooms.filter(room=>RealproCandidatePolicy.canReuseDetail(room,context,DETAIL_RULE_VERSION)).length;
      importCaptureData({...saved,meta:{...saved.meta,realproCapturedAt:new Date(Date.now()-60000).toISOString()}},"fixture-mismatch.json");
      let mismatchRefused=false;
      try { await reloadDetailResumeSnapshot(); }
      catch(error) { mismatchRefused=error.message.includes("異なります"); }
      return {reused,mismatchRefused};
    });
    assert.equal(verified.reused,23);
    assert(verified.mismatchRefused);
    assert.equal(responses.length,0);
    console.log(JSON.stringify({...verified,realproDetailRequests:responses.length}));
  } else {
  const plan = await page.evaluate(({input,goodIds})=>{
    for (const el of searchForm.elements) {
      if (el.type === "checkbox") el.checked = false;
      else if (["rentMin","rentMax","walkMinutes"].includes(el.name)) el.value = "0";
      else if (el.tagName === "SELECT") el.value = "";
    }
    input.meta.criteriaJson = selectedConditionJson();
    importCaptureData(input,"data/chrome_capture.json");
    return {criteriaJson:input.meta.criteriaJson,ids:fastDetailTargetRoomIds({roomIds:goodIds,includeAlreadyChecked:true}).slice(0,24),
      coverage:realproCandidateCoverageReady(currentImportMeta.realproCoverage),life:currentImportMeta.eSeikatsuCoverage.isFull};
  },{input,goodIds:[...goodIds]});
  assert(plan.coverage && plan.life);
  assert(plan.ids.length > 20, `Need at least 21 valid sampled rooms, got ${plan.ids.length}`);
  input.meta.criteriaJson = plan.criteriaJson;
  await fs.writeFile(file,JSON.stringify(input),{flag:"wx"});
  const run = async ids => page.evaluate(async ids => {
    captureIsRunning = true;
    try {
      await runFastDetailPhase({targetIds:ids,totalStartedAt:Date.now(),markOtherUnknownAsSkipped:false,quiet:true});
      return {rows:latestRows.map(row=>[row.realproRoomId,row.type,row.action]),screenData:currentCaptureSnapshot};
    } finally { captureIsRunning = false; }
  },ids);
  console.log(`Starting actual detail capture of ${plan.ids.length} rooms in QA`);
  phase="initial";
  const normal = await run(plan.ids);
  const savedFull = JSON.parse(await fs.readFile(file,"utf8"));
  assert.deepEqual(normal.screenData,savedFull);
  assert.deepEqual(responses.map(r=>[r.ids.length,r.delta,r.revisionMatches]),[[20,false,true],[plan.ids.length-20,true,true]]);
  console.log("Actual full and delta responses saved; browser snapshot equals disk.");

  // Restore the actual first save in QA only, as if the second batch never ran.
  await fs.writeFile(file,checkpoint);
  const resume = await page.evaluate(async ({data,ids})=>{
    importCaptureData(data,"data/chrome_capture.json");
    await reloadDetailResumeSnapshot();
    return {conventional:fastDetailTargetRoomIds({roomIds:ids}),reuse:fastDetailTargetRoomIds({roomIds:ids,reuseSavedDetails:true})};
  },{data:JSON.parse(checkpoint),ids:plan.ids});
  assert.equal(resume.conventional.length, plan.ids.length);
  assert.deepEqual(resume.reuse,plan.ids.slice(20));
  phase="resume";
  const afterResume = await run(resume.reuse);
  assert.deepEqual(afterResume.screenData,JSON.parse(await fs.readFile(file,"utf8")));
  assert.deepEqual(normal.rows,afterResume.rows);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({targetRooms:plan.ids.length,conventionalResumeRooms:resume.conventional.length,
    actualResumeRooms:resume.reuse.length,finalCandidateRows:normal.rows.length,finalCandidatesUnchanged:true,
    responses:responses.map(({ids,...result})=>({...result,rooms:ids.length}))},null,2));
  }
} finally {
  await browser?.close();
  if (server.exitCode === null) { server.kill(); await once(server,"exit"); }
}
