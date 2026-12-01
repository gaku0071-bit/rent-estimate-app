import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";

const code = await fs.readFile(new URL("./server.mjs", import.meta.url), "utf8");
const extract = (start, end) => {
  const a = code.indexOf(start), b = code.indexOf(end, a);
  assert(a >= 0 && b > a);
  return code.slice(a, b);
};
const criteria = '{"lines":["fixture"]}';
function fixture() {
  const now = new Date().toISOString();
  const pages = Array.from({length:10}, (_,i) => {
    const n = i + 1;
    return { pageNumber:n, url:`https://www.realnetpro.com/main.php?key=addr&odr=asc&page=${i}`,
      roomIds:[String(n*2-1),String(n*2)], roomCount:2, roomRowCount:2, roomAnchorCount:2,
      summaryRooms:20, listSort:"addr:asc", searchSessionId:"fixture",
      ...(n===10 ? {stopReason:"last-page-reached"} : {}) };
  });
  pages[4].roomIds = ["8","9"];
  const ids = [...new Set(pages.flatMap(p=>p.roomIds))];
  return { capturedAt:now, meta:{criteriaJson:criteria,realproCapturedAt:now},
    eSeikatsu:{rooms:[{id:"life-fixture"}]},
    realpro:{criteriaJson:criteria,listSort:"addr:asc",rawText:"20戸",
      rooms:ids.map(id=>({ realproRoomId:id,rent:55000,lastSeenSearchSession:"fixture",
        managementCompany:"private-company-fixture", ...(id==="1" ? {detailCaptureStatus:"取得OK",adFee:1}: {}) })),
      pageCaptures:pages,
      chunkMeta:{expectedPages:10,accumulatedPages:10,complete:true,searchSessionId:"fixture",
        countReconciliation:{matches:false}} } };
}
let assertions = 0;
async function scenario(mode = "success", transform = ()=>{}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "realpro-boundary-test-"));
  const calls = [];
  let injectedWriteFailure = false;
  try {
    const data = fixture();
    transform(data);
    const raw = JSON.stringify(data);
    const cacheRaw = JSON.stringify({data,chunks:[{pageNumbers:data.realpro.pageCaptures.map(p=>p.pageNumber),searchSessionId:"fixture",capturedAt:data.capturedAt}]});
    await fs.writeFile(path.join(dir,"chrome_capture.json"),raw);
    await fs.writeFile(path.join(dir,"realpro_chunk_cache.json"),cacheRaw);
    const context = vm.createContext({
      fs: {...fs, async rename(from,to) {
        if(mode==="write-failure" && !injectedWriteFailure && to===path.join(dir,"chrome_capture.json")) {
          injectedWriteFailure=true;
          throw new Error("simulated disk write failure");
        }
        return fs.rename(from,to);
      }},
      path,process,URL,createHash,DATA_DIR:dir,REALPRO_LIST_SORT:"addr:asc",REALPRO_ROOM_COUNT_TOLERANCE:1,
      completeCaptureProgress(){},captureProgress:{},
      async runChromeCapture(url) {
        const requested = url.searchParams.get("realproPageNumbers").split(",").map(Number);
        calls.push(requested);
        if(mode==="timeout") throw new Error("Chrome CDP request timed out: Runtime.evaluate (response)");
        if(mode==="login") throw new Error("ログインが必要です");
        const total = mode==="reported-199" ? 4340 : mode==="count-mismatch" || mode==="total-increase" ? 22 : mode==="total-decrease" ? 18 : mode==="unstable" && calls.length>1 ? 21 : 20;
        const pages = requested.map(n=>({
          ...data.realpro.pageCaptures[n-1], roomIds:[String(n*2-1),String(n*2)], summaryRooms:total,
          roomCount:2,roomRowCount:2,roomAnchorCount:2,
        }));
        if (mode==="reported-199") for (let i=0; i<pages.length; i++) {
          const corrected=data.testCorrectedPages[requested[i]-1];
          pages[i]={...corrected};
        }
        if(mode==="same-duplicates") for(const p of pages) p.roomIds=data.realpro.pageCaptures[p.pageNumber-1].roomIds;
        if(mode==="wrong-page") pages[0].url="https://www.realnetpro.com/main.php?page=999";
        if(mode==="changed-query") pages[0].url+="&changed=1";
        if(mode==="invalid-rows") pages[0].roomRowCount=3;
        if(mode==="same-total-change") pages[0].roomIds[0]="replacement-room";
        if(mode==="original-changed") await fs.writeFile(path.join(dir,"chrome_capture.json"),raw+"\n");
        if(mode==="different-generation") for(const p of pages) p.testGeneration="different";
        const now = new Date().toISOString();
        return {data:{capturedAt:now,meta:{criteriaJson:criteria,realproCapturedAt:now},
          realpro:{listSort:"addr:asc",rawText:`${total}戸`,pageCaptures:pages,
            rooms:[...new Set(pages.flatMap(p=>p.roomIds))].map(id=>({realproRoomId:id,rent:55000,
              managementCompany:"private-company-fixture"}))}}};
      },
    });
    vm.runInContext(extract("let activeCaptureMutation =", "function createCaptureProgress("),context);
    vm.runInContext(extract("async function runRealproChunkCapture(", "async function mergeESeikatsuCache("),context);
    vm.runInContext(extract("async function readCurrentCaptureData(", "\nfunction safeJoin("),context);
    const repair = vm.runInContext("repairRealproBoundaries",context);
    const plan = vm.runInContext("realproRepairPlan",context);
    if(mode==="different-generation") for(const p of data.realpro.pageCaptures) p.testGeneration="original";
    const invoke = (d, u) => ["unknown-generation","same-total-change","untrusted-session"].includes(mode) ? repair(d,u)
      : repair(d,u, p => p.testGeneration || "fixture-verified-generation");
    const url = new URL("http://test/api/realpro-boundary-repair");
    url.searchParams.set("criteriaJson",mode==="wrong-criteria" ? "{}" : criteria);
    if(["success","two-rounds","shrinking-page","reported-199"].includes(mode)) {
      const total=mode==="reported-199"?4340:20;
      const expected = Array.from(plan(data).pageNumbers);
      const result = await invoke(data,url);
      assert.equal(result.repaired,true);
      assert.equal(result.data.realpro.chunkMeta.countReconciliation.matches,true);
      assert.equal(result.data.realpro.rooms.length,total);
      assert.deepEqual(result.data.eSeikatsu,data.eSeikatsu);
      assert.equal(result.data.realpro.rooms.find(r=>r.realproRoomId==="1").detailCaptureStatus,"取得OK");
      assert.deepEqual(calls[0],expected.slice(0,5));
      assert.equal(calls.length,mode==="two-rounds"?4:2*Math.ceil(expected.length/5));
      const saved=JSON.parse(await fs.readFile(path.join(dir,"chrome_capture.json")));
      assert.equal(saved.realpro.rooms.length,total);
      const report=JSON.parse(await fs.readFile(path.join(dir,"realpro_boundary_repair_report.json")));
      assert.equal(report.status,"complete");
      assert.equal(report.rounds.at(-1).localReadStability,"match");
      assert.equal(report.rounds.at(-1).temporalCompatibility,"verified");
      assert.equal(report.rounds.at(-1).adoptionDecision,"adopted");
      assert(!JSON.stringify(report).includes("private-company-fixture"));
      assert(!JSON.stringify(report).includes("https://"));
      assert.equal(await fs.readFile(path.join(dir,report.backupDirectory,"chrome_capture.json"),"utf8"),raw);
      assertions+=12;
    } else {
      await assert.rejects(invoke(data,url), undefined, mode);
      const savedRaw=await fs.readFile(path.join(dir,"chrome_capture.json"),"utf8");
      const savedCache=await fs.readFile(path.join(dir,"realpro_chunk_cache.json"),"utf8");
      assert.equal(savedRaw,mode==="original-changed" ? raw+"\n" : raw);
      assert.equal(savedCache,cacheRaw);
      if(!["wrong-criteria","previous-day"].includes(mode)) {
        const reportText=await fs.readFile(path.join(dir,"realpro_boundary_repair_report.json"),"utf8");
        const report=JSON.parse(reportText);
        assert.equal(report.source.missingRoomCount,null);
        assert.equal(report.source.missingRoomsIdentified,false);
        assert(!/private-company-fixture|https:\/\/|replacement-room|"roomIds"/.test(reportText));
        assert.equal(await fs.readFile(path.join(dir,report.backupDirectory,"chrome_capture.json"),"utf8"),raw);
        const round=report.rounds[0];
        if (["unknown-generation","same-total-change"].includes(mode)) {
          assert.equal(round.localReadStability,"match");
          assert.equal(round.globalReconciliation,"match");
          assert.equal(round.temporalCompatibility,"unknown");
          assert.equal(round.adoptionDecision,"not-adopted");
        }
        if(mode==="same-duplicates") assert(round.provisional.reasonCodes.includes("DUPLICATE_ROOM_IDS"));
        if(mode==="count-mismatch") assert.deepEqual(round.provisional.reasonCodes,["DISPLAY_COUNT_MISMATCH"]);
        if(["total-decrease","total-increase","different-generation","source-total-unstable"].includes(mode)) assert.equal(round.temporalCompatibility,"mismatch");
        if(mode==="missing-page") assert.deepEqual(report.source.missingPageNumbers,[10]);
      }
      const n=calls.length;
      await assert.rejects(invoke(data,url));
      assert.equal(calls.length,n,"same source must never auto-repeat");
      assertions+=4;
    }
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
}
await scenario();
for(const mode of ["timeout","login","count-mismatch","unstable","same-duplicates","wrong-page","changed-query","invalid-rows","wrong-criteria","write-failure","original-changed","unknown-generation","different-generation","same-total-change","total-increase","total-decrease"]) await scenario(mode);
await scenario("source-total-unstable", data=>{data.realpro.pageCaptures[0].summaryRooms=19});
await scenario("previous-day", data=>{data.meta.realproCapturedAt="2020-01-01T00:00:00Z"});
await scenario("missing-page", data=>{data.realpro.pageCaptures.pop()});
await scenario("no-boundary", data=>{data.realpro.pageCaptures[4].roomIds=["9","10"]});
await scenario("wrong-session", data=>{data.realpro.pageCaptures[4].searchSessionId="other"});
await scenario("too-many-pages", data=>{
  const p=data.realpro.pageCaptures[0];
  data.realpro.pageCaptures=Array.from({length:50},(_,i)=>({...p,pageNumber:i+1,url:`https://www.realnetpro.com/main.php?page=${i}`}));
  data.realpro.chunkMeta.expectedPages=50;
});
await scenario("two-rounds", data=>{
  data.realpro.pageCaptures[5].roomIds=["11","100"];
  data.realpro.pageCaptures[6].roomIds=["12","13"];
  data.realpro.rooms=data.realpro.rooms.filter(r=>r.realproRoomId!=="14");
  data.realpro.rooms.push({realproRoomId:"100",rent:55000,lastSeenSearchSession:"fixture"});
});
await scenario("shrinking-page", data=>{
  const p=data.realpro.pageCaptures[4];
  p.roomIds.push("stale");p.roomCount=3;p.roomRowCount=3;p.roomAnchorCount=3;p.textLength=9999;
  data.realpro.rooms.push({realproRoomId:"stale",lastSeenSearchSession:"fixture"});
});
await scenario("reported-199", data=>{
  const pages=Array.from({length:199},(_,i)=>{
    const n=i+1, count=n===199?7:22;
    return {pageNumber:n,url:`https://www.realnetpro.com/main.php?key=addr&odr=asc&page=${i}`,
      roomIds:Array.from({length:count},(_,j)=>String(i*22+j+1)),roomCount:count,
      roomRowCount:count,roomAnchorCount:count,summaryRooms:4340,listSort:"addr:asc",searchSessionId:"fixture",
      ...(n===199?{stopReason:"last-page-reached"}:{})};
  });
  data.testCorrectedPages=pages.map(p=>({...p,roomIds:[...p.roomIds]}));
  for(const [n,remove] of [[160,12],[170,11]]) {
    const p=data.testCorrectedPages[n-1];
    p.roomIds=p.roomIds.slice(remove);p.roomCount=p.roomIds.length;p.roomRowCount=p.roomCount;p.roomAnchorCount=p.roomCount;
  }
  for(const [n,count] of [[160,20],[170,20],[180,18]]) {
    pages[n-1].roomIds.splice(0,count,...pages[n-2].roomIds.slice(-count));
  }
  const ids=[...new Set(pages.flatMap(p=>p.roomIds))];
  assert.equal(pages.reduce((sum,p)=>sum+p.roomCount,0),4363);
  assert.equal(ids.length,4305);
  data.realpro.pageCaptures=pages;
  data.realpro.rooms=ids.map(id=>({realproRoomId:id,rent:55000,lastSeenSearchSession:"fixture",
    ...(id==="1"?{detailCaptureStatus:"取得OK",adFee:1}:{})}));
  data.realpro.rawText="4340戸";
  data.realpro.chunkMeta.expectedPages=199;
});
console.log(`PASS: boundary repair; ${assertions} assertions, success, two rounds, replacement of smaller pages, backup, unchanged files on failures, no infinite retry, date/query/session/row validation.`);
