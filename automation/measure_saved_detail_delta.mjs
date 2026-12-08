// Isolated measurement using the real candidate renderer and production delta functions.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { detailSnapshotDelta, detailSnapshotRevision } from "./detail_snapshot.mjs";

const root = path.resolve(import.meta.dirname,"..");
const installed = process.argv[2];
assert(installed);
const after = JSON.parse(await fs.readFile(path.join(installed,"data/chrome_capture.json"),"utf8"));
const list = JSON.parse(await fs.readFile(path.join(installed,"data/realpro_chunk_cache.json"),"utf8"));
const listRooms = new Map(list.data.realpro.rooms.map(room=>[room.realproRoomId,room]));
const tested = new Set(after.realpro.rooms.filter(room=>room.detailCheckedAt && listRooms.has(room.realproRoomId)).slice(0,20).map(room=>room.realproRoomId));
assert.equal(tested.size,20);
const before = {...after,realpro:{...after.realpro,rooms:after.realpro.rooms.map(room=>tested.has(room.realproRoomId)?listRooms.get(room.realproRoomId):room)}};
const previousBytes=Buffer.from(JSON.stringify(before,null,2));
const currentBytes=Buffer.from(JSON.stringify(after,null,2));
const base = detailSnapshotRevision(previousBytes);
const bytes = {}, buildTimes = {full:[],delta:[]};
const server = http.createServer(async (request,response)=>{
  const name = new URL(request.url,"http://localhost").pathname.slice(1);
  if (["fixture","full","delta"].includes(name)) {
    const started=performance.now();
    const data=name==="fixture"?{data:before,base}:name==="full"?{data:after}:{detailDelta:
      detailSnapshotRevision(previousBytes)===base ? detailSnapshotDelta(JSON.parse(previousBytes),after,base,detailSnapshotRevision(currentBytes),tested) : null};
    const body=JSON.stringify(data);
    if (buildTimes[name]) buildTimes[name].push(performance.now()-started);
    bytes[name]=Buffer.byteLength(body);
    return response.writeHead(200,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}).end(body);
  }
  if (name.startsWith("api/")) return response.writeHead(200,{"Content-Type":"application/json"}).end("{}");
  if (!/^(?:index\.html|styles\.css|app\.js|realpro_candidate_policy\.cjs)$/.test(name)) return response.writeHead(404).end();
  try {
    const body=await fs.readFile(path.join(root,"src",name));
    response.writeHead(200,{"Content-Type":name.endsWith(".html")?"text/html":name.endsWith(".css")?"text/css":"text/javascript"}).end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
let browser;
try {
  browser = await chromium.launch({headless:true,channel:"chrome"});
  const origin=`http://127.0.0.1:${server.address().port}`;
  const page=await browser.newPage();
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(`${origin}/index.html?mode=maintenance`);
  const measured=await page.evaluate(async()=>{
    const get=async name=>(await fetch(`/${name}`,{cache:"no-store"})).json();
    const {data:before,base}=await get("fixture");
    applySearchConditionData(JSON.parse(before.meta.criteriaJson));
    captureIsRunning=true;
    const times={full:[],delta:[]};
    let canonical=null, candidateCount=0;
    for(let i=0;i<=12;i++) for(const mode of (i%2?["delta","full"]:["full","delta"])) {
      const start=performance.now();
      const result=await get(mode);
      const data=mode==="full"?result.data:RealproCandidatePolicy.applyDetailDelta(before,base,result.detailDelta);
      if(!data) throw new Error("Delta was not applicable");
      const received=performance.now();
      importCaptureData(data,"data/chrome_capture.json",{deferCandidatePreview:true});
      const end=performance.now();
      const decisions=JSON.stringify(latestRows.map(row=>[row.realproRoomId,row.type,row.action]));
      canonical ??= decisions;
      if(decisions!==canonical) throw new Error("Decisions differ");
      candidateCount=latestRows.length;
      if(i) times[mode].push({receiveMs:received-start,totalMs:end-start});
    }
    return {times,candidateCount};
  });
  const median=values=>+values.sort((a,b)=>a-b)[Math.floor(values.length/2)].toFixed(1);
  console.log(JSON.stringify({realproRooms:after.realpro.rooms.length,lifeRooms:after.eSeikatsu.rooms.length,candidates:measured.candidateCount,
    unchangedDecisions:true,fullBytes:bytes.full,deltaBytes:bytes.delta,benchmarks:Object.fromEntries(["full","delta"].map(mode=>[mode,{
      receiveMs:median(measured.times[mode].map(x=>x.receiveMs)),totalMs:median(measured.times[mode].map(x=>x.totalMs)),
      serverBuildMs:median(buildTimes[mode].slice(1))}]))},null,2));
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
