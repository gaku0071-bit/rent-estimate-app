// Exercise the actual UI/server/Python packages against a local simulated provider.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";

const packageRoot = path.resolve(process.argv[2]);
const scratch = await fs.mkdtemp(path.join(os.tmpdir(),"pla-large-detail-qa-"));
const loginTest=process.argv.includes("--login-redirect");
const fixtureCount=loginTest?60:1000;
const pageCount=fixtureCount/20;
const ids=Array.from({length:fixtureCount},(_,i)=>String(i+1));
const tabs=[{index:1,id:"fixture-r",title:"リアプロ",url:"https://www.realnetpro.com/main.php?method=estate&display=building&page=0"},
  {index:2,id:"fixture-e",title:"いい生活",url:"https://rent.e-bukken.app/fixture/bukken"}];
const readIds=[];
const redirects=[];
const bridgeFailures=[];
let portal, restored=false, loginPages=0;
let providerResult=null;
const bridge=http.createServer(async (request,response)=>{
  const reply=(data,code=200)=>response.writeHead(code,{"Content-Type":"application/json"}).end(JSON.stringify(data));
  const html=(body)=>response.writeHead(200,{"Content-Type":"text/html; charset=utf-8"}).end(`<!doctype html><html><body>${body}</body></html>`);
  if(loginTest) {
    const url=new URL(request.url,"http://127.0.0.1");
    if(url.pathname==="/main.php") return html("<h1>RealPro QA list</h1>");
    if(url.pathname==="/index.php") { loginPages++; return html("<h1>Login required</h1>"); }
    if(url.pathname==="/room_detail.php") {
      const id=url.searchParams.get("id");
      if(!ids.includes(id)) return reply({error:"Unknown fixture room"},404);
      readIds.push(id);
      if(!restored && Number(id)>20) {
        redirects.push(id);
        return response.writeHead(302,{Location:"/index.php"}).end();
      }
      return html(`<div>募集状況：空室</div><div>WEB広告掲載 可</div><table><tr><th>AD</th><td>1ヶ月</td></tr></table><input id="room_id" value="${id}">`);
    }
    if(url.pathname==="/ajax/starfruit_auth_tyukai.php") {
      const body=[];
      for await (const part of request) body.push(part);
      const id=new URLSearchParams(Buffer.concat(body).toString()).get("rnp_hy_id");
      return reply({error_code:0,count:Number(id)%10===0?1:0});
    }
  }
  if(request.url==="/tabs") return reply({tabs,activeIndex:1});
  if(["/status","/identity","/activate"].includes(request.url)) return reply({ok:true});
  if(request.url!=="/eval") return reply({error:"Unexpected bridge call"},404);
  let raw="";for await(const chunk of request) raw+=chunk;
  const {script}=JSON.parse(raw);
  if(loginTest) {
    try { return reply({result:String(await portal.evaluate(source=>(0,eval)(source),script)??"")}); }
    catch(error) { bridgeFailures.push({detail:error.message}); return reply({error:"Fixture evaluation failed"},500); }
  }
  if(script==="document.readyState") return reply({result:"complete"});
  const batch=script.match(/const ids = (\[[0-9", ]+\]);/);
  if(batch) {
    const next=JSON.parse(batch[1]);
    readIds.push(...next);
    providerResult={status:"done",details:next.map(id=>({realproRoomId:id,status:200,detailCaptureStatus:"取得OK",
      detailAvailabilityStatus:"空室",applicationCount:Number(id)%10===0?1:0,applicationCountStatus:"API確認",
      webAd:"可",adFee:"1ヶ月",adFeeStatus:"確認済み",equipment:[],detailTextLength:1000}))};
    return reply({result:"true"});
  }
  if(script.startsWith("JSON.stringify(window.__codexRealproDetailCapture")) return reply({result:JSON.stringify(providerResult)});
  return reply({error:"Unexpected evaluation"},404);
});
await new Promise(resolve=>bridge.listen(0,"127.0.0.1",resolve));
let browser,server;
try {
  await fs.mkdir(path.join(scratch,"data"));
  for (const name of ["automation","src","app-version.json"]) {
    await fs.cp(path.join(packageRoot,name),path.join(scratch,name),{recursive:true});
  }
  const master=path.join(scratch,"data/chrome_capture.json");
  const now=new Date().toISOString();
  const fixture={capturedAt:now,meta:{realproCapturedAt:now},
    realpro:{rooms:ids.map(id=>({realproRoomId:id,building:`QA建物${id}`,room:"101",layout:"1LDK",rent:60000,status:"空室",detailCaptureStatus:"未取得"})),
      listSort:"addr:asc",rawText:`${fixtureCount}棟 ${fixtureCount}戸`,chunkMeta:{expectedPages:pageCount},
      pageCaptures:Array.from({length:pageCount},(_,i)=>({pageNumber:i+1,roomCount:20,roomRowCount:20,roomAnchorCount:20,roomIds:ids.slice(i*20,(i+1)*20),
        listSort:"addr:asc",summaryRooms:fixtureCount,stopReason:i===pageCount-1?"last-page-reached":"",
        url:`https://www.realnetpro.com/main.php?method=estate&page=${i}&key=addr&odr=asc`}))},
    eSeikatsu:{rooms:Array.from({length:3100},(_,i)=>({building:`QA登録済み${i+1}`,room:"101",status:"募集中",listing:"掲載中"}))},
    eSeikatsuCache:{used:true,meta:{isFull:true,totalCount:3100,fetchedCount:3100,requiredPages:31}}};
  const portProbe=http.createServer();
  await new Promise(resolve=>portProbe.listen(0,"127.0.0.1",resolve));
  const port=portProbe.address().port;
  await new Promise(resolve=>portProbe.close(resolve));
  const origin=`http://127.0.0.1:${port}`;
  server=spawn(process.execPath,["automation/server.mjs"],{cwd:scratch,stdio:["ignore","pipe","pipe"],windowsHide:true,
    env:{...process.env,PORT:String(port),OPEN_BROWSER:"0",PROPERTY_LIST_REALPRO_VALIDATION:"0",
      CHROME_TRANSPORT:"bridge",CHROME_BRIDGE_URL:`http://127.0.0.1:${bridge.address().port}`}});
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error("App startup timed out")),10000);
    server.once("error",reject);
    server.once("exit",code=>{clearTimeout(timer);reject(new Error(`App exited ${code}`));});
    server.stdout.on("data",data=>{if(data.toString().includes(origin)){clearTimeout(timer);resolve();}});
    server.stderr.on("data",()=>{});
  });
  browser=await chromium.launch({headless:true,channel:"chrome"});
  if(loginTest) {
    portal=await browser.newPage();
    const providerOrigin=`http://127.0.0.1:${bridge.address().port}`;
    await portal.route("**/*",route=>new URL(route.request().url()).origin===providerOrigin?route.continue():route.abort());
    await portal.goto(`${providerOrigin}/main.php`);
  }
  const page=await browser.newPage();
  const withErrors=[];
  page.on("pageerror",error=>withErrors.push(error.message));
  let stage="setup", posted=0, savedReads=0, corrupt=0, simulatedStop=0;
  let deltaCount=0, fullCount=0, listRequests=0;
  const expectedLoginResponses=[];
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) return route.abort();
    if(loginTest && url.pathname==="/api/chrome-tabs") {
      return route.fulfill({status:200,json:{ok:true,tabs,realproList:tabs[0],eSeikatsuList:tabs[1]}});
    }
    if(loginTest && url.pathname==="/api/realpro-chunk") {
      listRequests++;
      return route.fulfill({status:409,json:{error:"Resume must not fetch a saved list again"}});
    }
    if(url.pathname==="/api/realpro-detail-targets" && stage!=="setup") {
      if(!loginTest && stage==="first" && posted===30) {
        simulatedStop++;
        return route.fulfill({status:503,json:{error:"QA stop after 600 saved rooms"}});
      }
      try {
        posted++;
        const response=await route.fetch({timeout:60000,maxRetries:0});
        const payload=await response.json();
        if(!response.ok()) (loginTest && stage==="first"?expectedLoginResponses:bridgeFailures)
          .push({status:response.status(),detail:payload.detail||payload.error});
        if(payload.detailDelta) deltaCount++; else if(payload.data) fullCount++;
        if(!loginTest && posted===20 && payload.detailDelta) {
          corrupt++;
          payload.detailDelta.base="0".repeat(64);
          return route.fulfill({response,json:payload});
        }
        if(posted%10===0 && response.ok()) console.log(`Saved ${posted*20}/${fixtureCount} detail rooms`);
        return route.fulfill({response});
      } catch(error) {bridgeFailures.push({detail:error.message});await route.abort();return;}
    }
    if(url.pathname==="/data/chrome_capture.json" && stage!=="setup") {savedReads++;return route.continue();}
    if(/^\/(index\.html|styles\.css|app\.js|realpro_candidate_policy\.cjs|api\/capture-progress)$/.test(url.pathname)) return route.continue();
    return route.fulfill({status:200,json:{}});
  });
  await page.goto(`${origin}/index.html?mode=maintenance`);
  const criteria=await page.evaluate(()=>{
    for(const el of searchForm.elements) {
      if(el.type==="checkbox") el.checked=false;
      else if(["rentMin","rentMax","walkMinutes"].includes(el.name)) el.value="0";
      else if(el.tagName==="SELECT") el.value="";
    }
    return selectedConditionJson();
  });
  fixture.meta.criteriaJson=criteria;
  await fs.writeFile(master,JSON.stringify(fixture),{flag:"wx"});
  await page.evaluate(input=>importCaptureData(input,"data/chrome_capture.json"),fixture);
  const run=async list=>page.evaluate(async list=>{
    captureIsRunning=true;
    let error="";
    try {await runFastDetailPhase({targetIds:list,totalStartedAt:Date.now(),markOtherUnknownAsSkipped:false,quiet:true});}
    catch(failure){error=failure.message;}
    finally{captureIsRunning=false;setCsvControls();}
    return {error,detailCount:importedRealproRooms.filter(room=>room.detailCaptureStatus==="取得OK").length,
      finalRows:latestRows.filter(row=>row.type==="新規登録候補").map(row=>row.realproRoomId).sort(),csvBlocked:Boolean(unfinishedDetailCsvMessage())};
  },list);
  stage="first";
  const stopped=await run(ids);
  const checkpoint=loginTest?20:600;
  assert(stopped.error.includes(`${checkpoint}/${fixtureCount}`),stopped.error);
  assert.equal(stopped.detailCount,checkpoint);
  assert(stopped.csvBlocked);
  const providerSequenceAtStop=[...readIds];
  let notice="",failedPhase="",preserved=[];
  if(loginTest) {
    const failed=await (await fetch(`${origin}/api/capture-progress`)).json();
    assert.equal(failed.status,"error");
    assert.equal(failed.failedPhase,"details");
    failedPhase=failed.failedPhase;
    assert.equal(expectedLoginResponses.length,1);
    assert.match(expectedLoginResponses[0].detail,/20戸中0戸/);
    assert.equal(loginPages,redirects.length);
    assert(redirects.length>0 && redirects.length<=2);
    assert.deepEqual(providerSequenceAtStop,[...ids.slice(0,20),...redirects]);
    const raw=JSON.parse(await fs.readFile(master,"utf8"));
    preserved=raw.realpro.rooms.slice(0,20);
    assert(preserved.every(room=>room.detailCaptureStatus==="取得OK" && room.detailResumeProof));
    const bounced=raw.realpro.rooms.filter(room=>room.detailCaptureStatus==="LOGIN_REQUIRED");
    assert.equal(bounced.length,redirects.length);
    assert(bounced.every(room=>room.detailHttpStatus===200 && room.applicationCount===null && !room.detailResumeProof));
    assert.equal(new URL(portal.url()).pathname,"/main.php");
    notice=await page.evaluate(message=>{
      showCaptureStoppedPopup(message,"details");
      return document.querySelector("#operationPopup")?.textContent?.trim()||"";
    },stopped.error);
    assert.match(notice,/リアプロ詳細確認が停止/);
    assert.match(notice,/リアプロの詳細取得がログイン画面へ転送されました/);
    assert.match(notice,/専用Chromeでリアプロに再ログイン/);
    assert.match(notice,/「原因を確認して続きから再開」を押してください/);
    assert.doesNotMatch(notice,/Sign in again|RealPro login expired/);
    restored=true;
  }
  stage="resume";
  let remaining=ids.slice(checkpoint), final;
  if(loginTest) {
    await page.locator("#operationPopupPrimary").click();
    try {
      await page.waitForFunction(count=>!captureRecoveryInProgress && !captureIsRunning
        && importedRealproRooms.filter(room=>room.detailCaptureStatus==="取得OK").length===count,fixtureCount,{timeout:30000});
    } catch(error) {
      throw new Error(`Resume button did not finish: ${await page.locator("#operationPopupMessage").textContent()}, list requests: ${listRequests}`,{cause:error});
    }
    final=await page.evaluate(()=>({error:"",detailCount:importedRealproRooms.filter(room=>room.detailCaptureStatus==="取得OK").length,
      finalRows:latestRows.filter(row=>row.type==="新規登録候補").map(row=>row.realproRoomId).sort(),csvBlocked:Boolean(unfinishedDetailCsvMessage())}));
    assert.equal(listRequests,0);
  } else {
    remaining=await page.evaluate(async()=>{
      await reloadDetailResumeSnapshot();
      return fastDetailTargetRoomIds({reuseSavedDetails:true});
    });
    assert.deepEqual(remaining,ids.slice(checkpoint));
    final=await run(remaining);
  }
  assert.equal(final.error,"");
  assert.equal(final.detailCount,fixtureCount);
  assert(!final.csvBlocked);
  assert.deepEqual(final.finalRows,ids.filter(id=>Number(id)%10!==0).sort());
  assert.deepEqual(readIds,loginTest?[...providerSequenceAtStop,...ids.slice(checkpoint)]:ids);
  assert.deepEqual(withErrors,[]);
  assert.deepEqual(bridgeFailures,[]);
  assert.equal(posted,loginTest?4:50);
  assert.equal(simulatedStop,loginTest?0:1);
  assert.equal(corrupt,loginTest?0:1);
  assert.equal(savedReads,loginTest?2:3);
  assert.equal((await fs.readdir(path.join(scratch,"data"))).includes("chrome_capture.json"),true);
  const finalSaved=JSON.parse(await fs.readFile(master,"utf8"));
  assert.deepEqual(await page.evaluate(()=>currentCaptureSnapshot),finalSaved);
  if(loginTest) assert.deepEqual(finalSaved.realpro.rooms.slice(0,20),preserved);
  console.log(JSON.stringify({provider:loginTest?"local Chrome HTTP redirect":"local simulation",checked:fixtureCount,
    requests:posted,stoppedAt:checkpoint,resumed:remaining.length,redirectedToLogin:redirects.length,
    retriedUnconfirmed:loginTest?redirects.length:0,confirmedRereads:0,failedPhase,resumeViaButton:loginTest,listRequests,
    japaneseLoginGuidance:loginTest?/専用Chromeでリアプロに再ログイン/.test(notice):null,
    deltaCount,fullCount,savedReads,candidates:final.finalRows.length,finalBrowserMatchesDisk:true,liveProviderRequests:0,qa:scratch},null,2));
} finally {
  await browser?.close();
  if(server && server.exitCode===null){server.kill();await once(server,"exit");}
  await new Promise(resolve=>bridge.close(resolve));
}
