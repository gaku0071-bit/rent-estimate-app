import assert from "node:assert/strict";
import { detailSnapshotDelta, detailSnapshotRevision } from "./detail_snapshot.mjs";
import Policy from "../src/realpro_candidate_policy.cjs";

const now = Date.parse("2026-12-08T06:00:00Z");
const data = {capturedAt:"2026-12-08T04:00:00Z",meta:{criteriaJson:'{"rentMin":0}'},
  realpro:{chunkMeta:{searchSessionId:"test-session"},rooms:[{realproRoomId:"1",status:"空室"}]},
  eSeikatsu:{rooms:[{building:"fixture"}]}};
const room = {realproRoomId:"1",building:"fixture",status:"空室",detailCaptureStatus:"取得OK",detailRuleVersion:"rule",
  detailCheckedAt:"2026-12-08T05:49:00Z",detailAvailabilityStatus:"空室",applicationCount:0,applicationCountStatus:"API確認",
  adFee:"1ヶ月",adFeeStatus:"確認済み",webAd:"可"};
const context = Policy.resumeContext(data);
room.detailResumeProof = {context,room:["1","fixture",null,null,null,null,null,null,"空室",null,null,
  room.detailCheckedAt,"空室","取得OK","rule",0,"API確認","1ヶ月","確認済み","可"]};
assert(Policy.canReuseDetail(room,context,"rule",now));
for (const changed of [{status:"退去予定"},{applicationCount:1},{detailResumeProof:null},{detailRuleVersion:"old"},{detailAvailabilityStatus:""}]) {
  assert(!Policy.canReuseDetail({...room,...changed},context,"rule",now));
}
assert(!Policy.canReuseDetail(room,context,"rule",now+60*60000));
assert(!Policy.canReuseDetail(room,[context[0],'{"rentMin":1}',context[2]],"rule",now));
assert(!Policy.canReuseDetail(room,[context[0],context[1],"new-search"],"rule",now));
assert(!Policy.canReuseDetail(room,["2026-12-08T05:58:00Z",context[1],context[2]],"rule",now));
assert(!Policy.canReuseDetail(room,context,"rule",now-30*60000));

const result = {...data,realpro:{...data.realpro,rooms:[room]}};
const base=detailSnapshotRevision(data), revision=detailSnapshotRevision(result);
const delta=detailSnapshotDelta(data,result,base,revision,new Set(["1"]));
assert.deepEqual(Policy.applyDetailDelta(data,base,delta),result);
assert.equal(data.realpro.rooms[0].applicationCount,undefined);
assert.equal(Policy.applyDetailDelta(data,revision,delta),null);
assert.equal(Policy.applyDetailDelta(data,base,{...delta,rooms:[{realproRoomId:"missing"}]}),null);
assert.equal(Policy.applyDetailDelta(data,base,{...delta,rooms:[room,room]}),null);
assert.equal(detailSnapshotDelta(data,result,base,revision,new Set()),null);
assert.equal(detailSnapshotDelta(data,{...result,eSeikatsu:{rooms:[]}},base,revision,new Set(["1"])),null);
assert.equal(detailSnapshotDelta(data,{...result,realpro:{...result.realpro,rooms:[room,room]}},base,revision,new Set(["1"])),null);
console.log("PASS: same-run resume proof, date/freshness/rule/state/criteria gates, exact delta reconstruction and fallback cases");
