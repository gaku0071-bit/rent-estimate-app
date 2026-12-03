import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import vm from "node:vm";
import { readSelectedCapture } from "./capture_source_selection.mjs";

const root=await fs.mkdtemp(path.join(os.tmpdir(),"capture-selection-"));
const dataDir=path.join(root,"data");await fs.mkdir(dataDir);
const masterPath=path.join(dataDir,"chrome_capture.json"),extPath=path.join(dataDir,"extension_capture.json");
const write=(file,value)=>fs.writeFile(file,JSON.stringify(value));
const session="adopted-11111111-1111-4111-8111-111111111111";
const master={capturedAt:"2026-12-01T12:00:00Z",meta:{realproSearchSessionId:session,
  stagedAdoption:{captureSource:"chrome_capture.json",searchSessionId:session}},realpro:{rooms:[{id:"new"}],chunkMeta:{searchSessionId:session}}};
const legacy={capturedAt:"2026-12-01T12:00:00Z",realpro:{rooms:[{id:"old-master"}]}};
const extension={capturedAt:"2099-01-01T00:00:00Z",realpro:{rooms:[{id:"old-extension"}]}};
try {
  await write(masterPath,legacy);await write(extPath,extension);
  const oldExt=await fs.readFile(extPath);
  assert.equal((await readSelectedCapture(dataDir)).filename,"data/extension_capture.json");
  assert.equal((await readSelectedCapture(dataDir,"merge")).filename,"data/extension_capture.json");
  await write(masterPath,master);
  for(const purpose of ["display","merge"]){const selected=await readSelectedCapture(dataDir,purpose);assert.equal(selected.filename,"data/chrome_capture.json");assert.equal(selected.selectionReason,"approved-adoption");}
  const server=await fs.readFile(new URL("./server.mjs",import.meta.url),"utf8");
  const start=server.indexOf("async function mergeLatestCaptureWithESeikatsuCache()"),end=server.indexOf("async function executeStagedCapture(",start);
  const writes=[];
  const context=vm.createContext({fs,path,ROOT:root,DATA_DIR:dataDir,readSelectedCapture,
    writeJsonAtomically:async(file,data)=>{writes.push(file);await write(file,data);}});
  await write(path.join(dataDir,"eseikatsu_full_cache.json"),{capturedAt:new Date().toISOString(),meta:{isFull:true,totalCount:1,requiredPages:1},eSeikatsu:{rooms:[{id:"updated-life"}]}});
  const cacheStart=server.indexOf("async function mergeESeikatsuCache("),cacheEnd=server.indexOf("function isSameLocalDate(",cacheStart);
  vm.runInContext(server.slice(cacheStart,cacheEnd),context);
  vm.runInContext(server.slice(start,end),context);
  const merged=await vm.runInContext("mergeLatestCaptureWithESeikatsuCache",context)();
  assert.deepEqual(writes,[masterPath]);assert.equal(merged.filename,"data/chrome_capture.json");
  assert.equal(merged.data.eSeikatsu.rooms[0].id,"updated-life");
  assert.deepEqual(await fs.readFile(extPath),oldExt);
  assert.equal((await readSelectedCapture(dataDir)).data.realpro.rooms[0].id,"new");
  const app=await fs.readFile(new URL("../src/app.js",import.meta.url),"utf8");
  const a=app.indexOf("async function fetchLatestCapture()"),b=app.indexOf("function captureESeikatsuRoomCount(",a);
  let urls=[];let ok=true;
  const ui=vm.createContext({Date,Error,readErrorResponse:async()=>"selection refused",fetch:async url=>{urls.push(url);return{ok,json:()=>readSelectedCapture(dataDir)};}});
  vm.runInContext(app.slice(a,b),ui);
  const fetchLatest=vm.runInContext("fetchLatestCapture",ui);
  assert.equal((await fetchLatest()).filename,"data/chrome_capture.json");
  ok=false;await assert.rejects(fetchLatest(),/selection refused/);
  assert(urls.every(url=>url.startsWith("/api/latest-capture?")));
  await write(masterPath,{...master,meta:{...master.meta,realproSearchSessionId:"different"}});
  await assert.rejects(readSelectedCapture(dataDir),error=>error.code==="CAPTURE_SOURCE_INVALID");
  await write(masterPath,{...master,meta:{stagedAdoption:{attempt:"old-preview"}}});
  await assert.rejects(readSelectedCapture(dataDir));
  await write(masterPath,master);await fs.writeFile(extPath,"invalid-extension-preserved");
  assert.equal((await readSelectedCapture(dataDir)).selectionReason,"approved-adoption");
  assert.equal(await fs.readFile(extPath,"utf8"),"invalid-extension-preserved");
  await write(extPath,extension);await fs.writeFile(masterPath,"broken-master");
  await write(path.join(dataDir,"realpro-adoption-transaction.json"),{state:"committed"});
  await assert.rejects(readSelectedCapture(dataDir),error=>error.code==="CAPTURE_SOURCE_INVALID");
  await fs.writeFile(masterPath,"null");await assert.rejects(readSelectedCapture(dataDir));
  await fs.writeFile(masterPath,"{}");await assert.rejects(readSelectedCapture(dataDir));
  await fs.rm(masterPath);await assert.rejects(readSelectedCapture(dataDir));
  await fs.rm(path.join(dataDir,"realpro-adoption-transaction.json"));
  assert.equal((await readSelectedCapture(dataDir)).filename,"data/extension_capture.json");
  await write(masterPath,legacy);await write(extPath,{...extension,capturedAt:"2000-01-01T00:00:00Z"});
  assert.equal((await readSelectedCapture(dataDir)).filename,"data/chrome_capture.json");
  assert.equal((await readSelectedCapture(dataDir,"merge")).filename,"data/chrome_capture.json");
  console.log("PASS: canonical display/merge, future extension, byte preservation, invalid-marker refusal, recovery-history refusal, shared timestamp selection, frontend no fallback");
} finally {await fs.rm(root,{recursive:true,force:true});}
