import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";

const dir=await fs.mkdtemp(path.join(os.tmpdir(),"realpro-adopt-http-"));
let child;
try {
  await fs.cp(new URL("./",import.meta.url),path.join(dir,"automation"),{recursive:true});
  const dataDir=path.join(dir,"data"),attempt="realpro-recapture-fixture";
  await fs.mkdir(path.join(dataDir,attempt),{recursive:true});
  const now=new Date().toISOString(),criteriaJson='{"fixture":true}';
  const old={meta:{criteriaJson},realpro:{rooms:[{realproRoomId:"old"}]},eSeikatsu:{rooms:[{id:"life"}]},realproDetails:[{id:"old-detail"}]};
  const files={"chrome_capture.json":old,"realpro_chunk_cache.json":{data:old}};
  for(const [name,value] of Object.entries(files)) for(const file of [path.join(dataDir,name),path.join(dataDir,attempt,`original-${name}`)]) await fs.writeFile(file,JSON.stringify(value));
  await fs.writeFile(path.join(dataDir,"fixture.csv"),"private-fixture-not-live");
  const pages=[1,2].map(n=>({pageNumber:n,url:`https://www.realnetpro.com/main.php?key=addr&odr=asc&page=${n-1}`,roomIds:[String(n)],roomCount:1,roomRowCount:1,roomAnchorCount:1,summaryRooms:2,listSort:"addr:asc",...(n===2?{stopReason:"last-page-reached"}:{})}));
  await fs.writeFile(path.join(dataDir,attempt,"candidate.json"),JSON.stringify({capturedAt:now,meta:{criteriaJson,realproCapturedAt:now},realpro:{criteriaJson,listSort:"addr:asc",rooms:[{realproRoomId:"1"},{realproRoomId:"2"}],pageCaptures:pages}}));
  await fs.writeFile(path.join(dataDir,attempt,"report.json"),JSON.stringify({status:"ready-for-review",adoptionDecision:"not-adopted",originalFilesUnchanged:true,reasonCodes:[],expectedPages:2,completedAt:now}));
  const listener=net.createServer();listener.listen(0,"127.0.0.1");await once(listener,"listening");const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  child=spawn(process.execPath,[path.join(dir,"automation","server.mjs")],{cwd:dir,env:{...process.env,PORT:String(port),OPEN_BROWSER:"0",PROPERTY_LIST_REALPRO_VALIDATION:"1"},stdio:"pipe",windowsHide:true});
  let logs="";child.stdout.on("data",b=>{logs+=b;});child.stderr.on("data",b=>{logs+=b;});
  const base=`http://127.0.0.1:${port}`;
  let ready=false;for(let i=0;i<60;i++){try{ready=(await fetch(base+"/api/capture-progress")).ok;if(ready)break;}catch{}await new Promise(resolve=>setTimeout(resolve,100));}assert(ready,logs);
  const review=await fetch(base+`/api/realpro-adoption-review?attempt=${attempt}`);assert.equal(review.status,200);const receipt=await review.json();
  const post=body=>fetch(base+"/api/realpro-adopt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  assert.equal((await post({attempt,approvalToken:receipt.approvalToken})).status,409);
  const adopted=await post({attempt,approvalToken:receipt.approvalToken,acknowledgement:"accept-unproven-snapshot"});assert.equal(adopted.status,200);assert.equal((await adopted.json()).state,"committed");
  assert.equal((await(await fetch(base+"/api/realpro-adoption-status")).json()).state,"committed");
  const master=JSON.parse(await fs.readFile(path.join(dataDir,"chrome_capture.json")));
  const cache=JSON.parse(await fs.readFile(path.join(dataDir,"realpro_chunk_cache.json")));
  assert.deepEqual(master,cache.data);assert.deepEqual(master.eSeikatsu,old.eSeikatsu);assert.deepEqual(master.realproDetails,[]);
  assert.equal(await fs.readFile(path.join(dataDir,"fixture.csv"),"utf8"),"private-fixture-not-live");
  assert.equal((await post({attempt,approvalToken:receipt.approvalToken,acknowledgement:"accept-unproven-snapshot"})).status,409);
  console.log("PASS: real HTTP review, explicit acknowledgement, adoption, status, repeat refusal; synthetic data only");
} finally {if(child&&child.exitCode===null){const exit=once(child,"exit");child.kill();await exit;}await fs.rm(dir,{recursive:true,force:true});}
