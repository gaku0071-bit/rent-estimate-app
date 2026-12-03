import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { diagnoseStagedCapture } from "./diagnose_realpro_staged_capture.mjs";

async function fixture(big=false) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"realpro-recapture-"));
  const count=big?244:2, pages=[],rooms=[];
  for(let n=1;n<=count;n++) {
    const ids=[];
    for(let i=0;i<(big?(n<=149?21:20):2);i++) {
      const id=`private-room-${rooms.length+1}`;ids.push(id);
      rooms.push({realproRoomId:id,building:"private-building",address:"private-address",sourcePage:n});
    }
    pages.push({pageNumber:n,url:`https://private.invalid/main.php?page=${n-1}`,roomIds:ids,roomCount:ids.length,
      roomRowCount:ids.length,roomAnchorCount:ids.length,summaryRooms:big?(n<=100?5030:n<=200?5031:5032):4,listSort:"addr:asc"});
  }
  const candidate={capturedAt:"2026-12-03T06:51:50Z",realpro:{rooms,pageCaptures:pages}};
  const write=(name,data)=>fs.writeFile(path.join(dir,name),JSON.stringify(data));
  await write("candidate.json",candidate);
  await write("report.json",{expectedPages:count,status:"rejected",validation:{matches:true}});
  await write("original-chrome_capture.json",{private:"original-untouched"});
  await write("original-realpro_chunk_cache.json",{private:"cache-untouched"});
  for(let start=1;start<=count;start+=5) {
    const bp=pages.slice(start-1,start+4);
    await write(`batch-${start}.json`,{capturedAt:"2026-12-03T06:51:50Z",realpro:{pageCaptures:bp,
      rawText:bp.map(p=>`1,000 棟 ${p.summaryRooms.toLocaleString("en-US")} 戸`).join("\n")}});
  }
  return{dir,candidate,write};
}
let scenarios=0;
for(const mode of ["reported-244","stable","candidate-changed","duplicate","missing-page","invalid-json","private-extra-file","invalid-private-page-number"]) {
  const {dir,candidate,write}=await fixture(mode==="reported-244");
  try {
    if(mode==="candidate-changed") {candidate.realpro.pageCaptures[0].summaryRooms=5;await write("candidate.json",candidate);}
    if(mode==="duplicate") {candidate.realpro.pageCaptures[1].roomIds[0]=candidate.realpro.pageCaptures[0].roomIds[0];await write("candidate.json",candidate);}
    if(mode==="missing-page") {candidate.realpro.pageCaptures.pop();await write("candidate.json",candidate);}
    if(mode==="invalid-private-page-number") {candidate.realpro.pageCaptures[0].pageNumber="private-address-page";await write("candidate.json",candidate);}
    if(mode==="invalid-json") await fs.writeFile(path.join(dir,"report.json"),"private-invalid-content");
    if(mode==="private-extra-file") await fs.writeFile(path.join(dir,"note.txt"),"private-extra-note");
    const before=new Map();for(const name of await fs.readdir(dir))before.set(name,await fs.readFile(path.join(dir,name)));
    if(mode==="invalid-json") await assert.rejects(diagnoseStagedCapture(dir),error=>error.code==="DIAG_INPUT_INVALID");
    else {
      const result=await diagnoseStagedCapture(dir);
      assert.equal(result.filesUnchanged,true);assert.equal(result.adoptionAllowed,false);
      assert.equal(result.missingRoomCount,null);assert.equal(result.chronologicalPageOrderVerified,false);
      const json=JSON.stringify(result);
      for(const secret of ["private-room","private-building","private-address","private.invalid","private-extra-note",dir]) assert.equal(json.includes(secret),false);
      if(mode==="reported-244") {
        assert.equal(result.filesInspected,53);assert.equal(result.capturedPages,244);
        assert.equal(result.pageRows,5029);assert.equal(result.candidateUniqueRooms,5029);
        assert.equal(result.finalDisplayedTotal,5032);assert.equal(result.differenceToSavedUniqueCount,3);
        assert.deepEqual(result.displayedTotals,[5030,5031,5032]);assert.deepEqual(result.displayedBuildingTotals,[1000]);
        assert.equal(result.duplicateRoomIdCount,0);assert.deepEqual(result.missingPages,[]);
        assert.deepEqual(result.candidateBatchMismatchPages,[]);assert.equal(result.batchObservations.length,49);
        assert.deepEqual(result.reasonCodes,["DISPLAY_TOTAL_CHANGED","DISPLAY_COUNT_MISMATCH"]);
        const cli=spawnSync(process.execPath,[fileURLToPath(new URL("./diagnose_realpro_staged_capture.mjs",import.meta.url)),"--stage",dir],{encoding:"utf8",windowsHide:true});
        assert.equal(cli.status,0,cli.stderr);assert.equal(JSON.parse(cli.stdout).differenceToSavedUniqueCount,3);
      }
      if(mode==="stable") assert.deepEqual(result.reasonCodes,[]);
      if(mode==="candidate-changed") assert.deepEqual(result.candidateBatchMismatchPages,[1]);
      if(mode==="duplicate") assert.equal(result.duplicateRoomIdCount,1);
      if(mode==="missing-page") assert.deepEqual(result.missingPages,[2]);
      if(mode==="invalid-private-page-number") assert.deepEqual(result.candidateBatchMismatchPages,[null]);
    }
    assert.deepEqual((await fs.readdir(dir)).sort(),[...before.keys()].sort());
    for(const [name,bytes]of before)assert.deepEqual(await fs.readFile(path.join(dir,name)),bytes);
    scenarios++;
  }finally{await fs.rm(dir,{recursive:true,force:true});}
}
console.log(`PASS: ${scenarios} offline audit scenarios; aggregate privacy, CLI, input byte preservation, 244-page drift fixture`);
