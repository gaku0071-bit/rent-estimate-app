import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { reviewRealproAdoption, adoptRealproCapture, adoptionRecoveryRequired, recoverRealproAdoption } from "./realpro_adoption.mjs";

const code = await fs.readFile(new URL("./server.mjs", import.meta.url), "utf8");
const context = vm.createContext({ URL, REALPRO_LIST_SORT: "addr:asc", REALPRO_ROOM_COUNT_TOLERANCE: 1 });
const extract = (start, end) => code.slice(code.indexOf(start), code.indexOf(end, code.indexOf(start)));
vm.runInContext(extract("async function runRealproChunkCapture(", "async function mergeESeikatsuCache("), context);
vm.runInContext(extract("function normalizeCriteriaJson(", "\nfunction "), context);
const summarize = vm.runInContext("summarizeRepairData", context);
const validate = (data, expected) => summarize(data, expected, data, () => null);
const writeJson = async (file, data) => { const temp = `${file}.tmp`; await fs.writeFile(temp, JSON.stringify(data)); await fs.rename(temp, file); };
const names = ["chrome_capture.json", "realpro_chunk_cache.json"];
let scenarios = 0;
for (const mode of ["success", "missing-ack", "wrong-token", "candidate-change", "original-change", "duplicate", "stale", "second-write-failed", "crash", "external-write", "missing-page", "changing-total", "bad-backup", "bad-path", "extension-preserved", "extension-changed", "commit-journal-failed", "workset-success", "workset-missing-ack", "workset-token-mode", "workset-missing-page", "workset-stale"]) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "realpro-adoption-test-"));
  try {
    const attempt = "realpro-recapture-fixture";
    const stage = path.join(dir, attempt); await fs.mkdir(stage);
    const now = new Date().toISOString(), criteriaJson = '{"lines":["fixture"]}';
    const old = { capturedAt: now, meta: { criteriaJson }, realpro: { rooms: [{ realproRoomId: "old" }] },
      eSeikatsu: { rooms: [{ id: "life-fixture" }] }, realproDetails: [{ id: "old-detail" }] };
    const original = [Buffer.from(JSON.stringify(old)+"\n"), Buffer.from('{"old-cache":true}\n')];
    for (let i=0;i<names.length;i++) { await fs.writeFile(path.join(dir,names[i]),original[i]); await fs.writeFile(path.join(stage,`original-${names[i]}`),original[i]); }
    await fs.writeFile(path.join(dir,"fixture.csv"),"unchanged-csv");
    const pages = [1,2].map(n=>({pageNumber:n,url:`https://www.realnetpro.com/main.php?key=addr&odr=asc&page=${n-1}`,
      roomIds:[String(n)],roomCount:1,roomRowCount:1,roomAnchorCount:1,summaryRooms:2,listSort:"addr:asc",...(n===2?{stopReason:"last-page-reached"}:{})}));
    const candidate = {capturedAt:now,meta:{criteriaJson,realproCapturedAt:now},realpro:{listSort:"addr:asc",criteriaJson,pageCaptures:pages,rooms:[{realproRoomId:"1"},{realproRoomId:"2"}]}};
    const report = {status:"ready-for-review",adoptionDecision:"not-adopted",originalFilesUnchanged:true,reasonCodes:[],expectedPages:2,completedAt:now};
    if(mode==="duplicate") pages[1].roomIds=["1"];
    if(mode==="missing-page") pages.pop();
    if(mode==="changing-total") pages[0].summaryRooms=3;
    const workset = mode.startsWith("workset-");
    if(workset) { pages[0].summaryRooms=3; report.status="rejected"; report.reasonCodes=["DISPLAY_TOTAL_CHANGED","DISPLAY_COUNT_MISMATCH"]; }
    if(mode==="workset-missing-page") pages.pop();
    if(mode==="workset-stale") report.completedAt="2000-01-01T00:00:00Z";
    if(mode==="stale") report.completedAt="2000-01-01T00:00:00Z";
    if(mode==="bad-backup") await fs.writeFile(path.join(stage,`original-${names[0]}`),"changed");
    if(["extension-preserved","extension-changed"].includes(mode)) await fs.writeFile(path.join(dir,"extension_capture.json"),"{\"old-extension\":true}\n");
    await writeJson(path.join(stage,"report.json"),report);await writeJson(path.join(stage,"candidate.json"),candidate);
    const options = {dataDir:dir,attempt,validate,...(workset?{mode:"candidate-workset"}:{}),writeJson:async(file,data)=>{
      if(mode==="commit-journal-failed" && data.state==="committed") throw new Error("Commit journal failure");
      return writeJson(file,data);
    }};
    if(["duplicate","missing-page","changing-total","stale","bad-backup","workset-missing-page","workset-stale"].includes(mode)) await assert.rejects(reviewRealproAdoption(options));
    else if(mode==="bad-path") await assert.rejects(reviewRealproAdoption({...options,attempt:"../outside"}));
    else {
      const review = await reviewRealproAdoption(options);
      assert.equal(review.public.sameSnapshotProven,false);
      if(mode==="candidate-change") await fs.appendFile(path.join(stage,"candidate.json"),"\n");
      if(mode==="original-change") await fs.appendFile(path.join(dir,names[0]),"\n");
      if(mode==="extension-changed") await fs.appendFile(path.join(dir,"extension_capture.json"),"\n");
      const adopt = () => adoptRealproCapture({...options,approvalToken:mode==="wrong-token"?"wrong":review.public.approvalToken,
        acknowledgement:["missing-ack","workset-missing-ack"].includes(mode)?"":workset?"accept-candidate-workset":"accept-unproven-snapshot",
        ...(mode==="workset-token-mode"?{mode:"full-list"}:{}),
        replace:async(from,to)=>{
          if(to===path.join(dir,names[1]) && ["second-write-failed","crash","external-write"].includes(mode)) {
            if(mode==="external-write") await fs.writeFile(to,"external-change");
            const error=new Error("injected failure");error.simulatedCrash=mode==="crash";throw error;
          }
          await fs.rename(from,to);
        }});
      if(["success","extension-preserved","workset-success"].includes(mode)) {
        const result=await adopt();assert.equal(result.state,"committed");
        const master=JSON.parse(await fs.readFile(path.join(dir,names[0])));
        const cache=JSON.parse(await fs.readFile(path.join(dir,names[1])));
        assert.deepEqual(master,cache.data);assert.deepEqual(master.eSeikatsu,old.eSeikatsu);
        assert.deepEqual(master.realproDetails,[]);assert.equal(master.realpro.rooms.length,2);
        assert.equal(master.realpro.chunkMeta.countReconciliation.matches,!workset);
        if(workset) { assert.equal(master.meta.candidateScope.mode,"candidate-workset"); assert.equal(master.realpro.candidateReadiness.canBuildCandidates,true); assert.equal(master.realpro.candidateReadiness.fullCountReconciled,false); }
        assert.equal(master.meta.stagedAdoption.sameSnapshotProven,false);
        for(let i=0;i<2;i++) assert.deepEqual(await fs.readFile(path.join(dir,result.backup,`original-${names[i]}`)),original[i]);
        await assert.rejects(adopt());assert.equal(await adoptionRecoveryRequired(dir),false);
        if(mode==="extension-preserved") assert.equal(await fs.readFile(path.join(dir,"extension_capture.json"),"utf8"),"{\"old-extension\":true}\n");
      } else {
        await assert.rejects(adopt());
        if(["crash","external-write"].includes(mode)) {
          assert.equal(await adoptionRecoveryRequired(dir),true);
          if(mode==="external-write") {
            await assert.rejects(recoverRealproAdoption({dataDir:dir,writeJson}));
            assert.equal(await fs.readFile(path.join(dir,names[1]),"utf8"),"external-change");
            await fs.writeFile(path.join(dir,names[1]),original[1]);
          }
          await recoverRealproAdoption({dataDir:dir,writeJson});
        }
      }
    }
    if(!["success","extension-preserved","workset-success"].includes(mode)) for(let i=0;i<2;i++) {
      if(mode==="original-change" && i===0) continue;
      assert.deepEqual(await fs.readFile(path.join(dir,names[i])),original[i],`${mode}: original bytes`);
    }
    assert.equal(await fs.readFile(path.join(dir,"fixture.csv"),"utf8"),"unchanged-csv");
    scenarios++;
  } finally {await fs.rm(dir,{recursive:true,force:true});}
}
console.log(`PASS: ${scenarios} adoption/recovery scenarios; no live data`);
