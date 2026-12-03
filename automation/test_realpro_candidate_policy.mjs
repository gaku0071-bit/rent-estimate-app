import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import Policy from "../src/realpro_candidate_policy.cjs";

function fixture(big=false) {
  const pages=[],rooms=[];const total=big?244:2;
  for(let n=1;n<=total;n++){
    const ids=[];for(let i=0;i<(big?(n<=149?21:20):2);i++){
      const id=String(rooms.length+1);ids.push(id);rooms.push({realproRoomId:id,building:"fixture",room:id,rent:55000,status:"空室"});
    }
    pages.push({pageNumber:n,url:`https://www.realnetpro.com/main.php?key=addr&odr=asc&page=${n-1}`,roomIds:ids,
      roomCount:ids.length,roomRowCount:ids.length,roomAnchorCount:ids.length,listSort:"addr:asc",summaryRooms:big?(n<14?5030:n<208?5031:5032):4,
      ...(n===total?{stopReason:"last-page-reached"}:{})});
  }
  return{realpro:{rooms,pageCaptures:pages}};
}
let cases=0;
for(const mode of ["stable","reported-244","duplicate","conflict","missing-page","bad-rows","missing-id","bad-url","different-query","bad-sort","login","unknown-total","not-final","hold-id"]){
  const data=fixture(mode==="reported-244");const expected=mode==="reported-244"?244:2;
  if(mode==="duplicate"||mode==="conflict"){
    const room={...data.realpro.rooms[0]};if(mode==="conflict")room.rent=90000;
    data.realpro.rooms.push(room);const page=data.realpro.pageCaptures[1];page.roomIds.push("1");page.roomCount++;page.roomRowCount++;page.roomAnchorCount++;
  }
  if(mode==="missing-page")data.realpro.pageCaptures.pop();
  if(mode==="bad-rows")data.realpro.pageCaptures[0].roomRowCount=99;
  if(mode==="missing-id")data.realpro.rooms[0].realproRoomId="";
  if(mode==="bad-url")data.realpro.pageCaptures[0].url="https://www.realnetpro.com/main.php?page=99";
  if(mode==="different-query")data.realpro.pageCaptures[0].url+="&changed=1";
  if(mode==="bad-sort")data.realpro.pageCaptures[0].listSort="rent:asc";
  if(mode==="login")data.realpro.pageCaptures[0].loginDetected=true;
  if(mode==="unknown-total")data.realpro.pageCaptures[0].summaryRooms=0;
  if(mode==="not-final")delete data.realpro.pageCaptures.at(-1).stopReason;
  if(mode==="hold-id")data.realpro.candidateHoldRoomIds=["1"];
  const result=Policy.prepare(data,expected),a=result.assessment;
  assert.equal(a.canBuildCandidates,["stable","reported-244","duplicate","conflict","not-final","hold-id"].includes(mode),mode);
  assert.equal(a.fullInventoryProven,false);
  if(mode==="stable")assert(a.fullCountReconciled);
  if(mode==="reported-244"){
    assert.equal(a.uniqueRooms,5029);assert.equal(a.signedDisplayDifference,3);assert.equal(a.fullCountReconciled,false);
    assert(a.warningCodes.includes("DISPLAY_TOTAL_CHANGED"));assert(a.warningCodes.includes("DISPLAY_COUNT_MISMATCH"));assert.equal(a.scope,"candidate-workset");
  }
  if(mode==="duplicate")assert.equal(result.rooms.length,4);
  if(mode==="conflict"||mode==="hold-id"){assert.equal(result.rooms.length,3);assert(result.rooms.every(r=>r.realproRoomId!=="1"));}
  cases++;
}
const now=Date.now(),listed=new Date(now-60000).toISOString();
const room={detailCaptureStatus:"取得OK",detailRuleVersion:"fixture-rule",detailCheckedAt:new Date(now).toISOString(),detailAvailabilityStatus:"空室"};
assert(Policy.detailReady(room,listed,"fixture-rule",now));
for(const changed of [{detailCheckedAt:""},{detailCheckedAt:new Date(now-120000).toISOString()},{detailCaptureStatus:"ログイン待ち"},{detailAvailabilityStatus:""},{detailAvailabilityStatus:"定期借家 空室"},{detailRuleVersion:"old"},{detailCaptureStatus:"募集対象外",detailAvailabilityStatus:"募集終了"}]){
  assert.equal(Policy.detailReady({...room,...changed},listed,"fixture-rule",now),false);cases++;
}
const app=await fs.readFile(new URL("../src/app.js",import.meta.url),"utf8");
const extract=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
const scope=Policy.prepare(fixture(true),244).assessment;
const coverage={isFull:false,canBuildCandidates:true,candidateScopeLimited:true,candidateAssessment:scope,hasTotal:true,fetched:5029};
const context=vm.createContext({RealproCandidatePolicy:Policy,currentImportMeta:{realproCoverage:coverage,capturedAt:listed,eSeikatsuCoverage:{hasApi:true,isFull:false,statusText:"fixture"}},realproZeroRoomPages:()=>[]});
vm.runInContext(extract("function realproCandidateCoverageReady(","function currentCoverageState("),context);
vm.runInContext(extract("function realproCoverageBlockingText(","function realproZeroRoomPages("),context);
vm.runInContext(extract("function eSeikatsuCoverageBlockingText(","function realproCoverageBlockingText("),context);
assert.equal(vm.runInContext("realproCoverageBlockingText()",context),"");
assert.notEqual(vm.runInContext("eSeikatsuCoverageBlockingText()",context),"");
assert(vm.runInContext("candidateScopeWarning()",context).includes("網羅性は未確認"));
console.log(`PASS: ${cases} candidate policy cases, drift warning not full, duplicate hold, fresh detail requirement, independent ESeikatsu gate`);
