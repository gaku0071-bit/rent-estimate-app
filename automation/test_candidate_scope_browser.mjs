import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { chromium } from 'playwright';

// Serve only static source and synthetic API responses; never start the application bridge.
const server = http.createServer(async (request, response) => {
  const name = new URL(request.url, 'http://localhost').pathname.slice(1) || 'index.html';
  if (name.startsWith('api/')) { response.setHeader('Content-Type','application/json'); response.end('{}'); return; }
  if (!/^[a-zA-Z0-9_.-]+$/.test(name)) { response.writeHead(404).end(); return; }
  try {
    const content = await fs.readFile(new URL(`../src/${name}`, import.meta.url));
    response.setHeader('Content-Type', /\.(c?js)$/.test(name)?'text/javascript':name.endsWith('.css')?'text/css':'text/html');
    response.end(content);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
  browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});
  const page = await browser.newPage();
  await page.route('**/*', route => new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html?mode=maintenance`);
  const result = await page.evaluate(() => {
    const now=Date.now();
    hasLoadedCaptureData=true;
    currentImportMeta={capturedAt:new Date(now-60000).toISOString(),realproCoverage:{isFull:false,canBuildCandidates:true,candidateScopeLimited:true,candidateAssessment:{finalDisplayedTotal:5032,uniqueRooms:5029,signedDisplayDifference:3}},eSeikatsuCoverage:{isFull:true}};
    const warning=candidateScopeWarning(), state=currentCoverageState();
    renderCandidateCoverageNote([]);
    const visibleWarning=document.body.textContent.includes('網羅性は未確認');
    const scope=csvExportScopeText('候補CSV');
    const blocked=realproCoverageBlockingText();
    const unknownDetail=RealproCandidatePolicy.detailReady({detailCaptureStatus:'取得OK',detailRuleVersion:DETAIL_RULE_VERSION},currentImportMeta.capturedAt,DETAIL_RULE_VERSION);
    const verifiedDetail=RealproCandidatePolicy.detailReady({detailCaptureStatus:'取得OK',detailRuleVersion:DETAIL_RULE_VERSION,detailCheckedAt:new Date(now).toISOString(),detailAvailabilityStatus:'空室'},currentImportMeta.capturedAt,DETAIL_RULE_VERSION);
    currentImportMeta.eSeikatsuCoverage={isFull:false,hasApi:true,statusText:'synthetic incomplete'};
    return {warning,title:state.title,visibleWarning,scope,blocked,unknownDetail,verifiedDetail,eBlocked:eSeikatsuCoverageBlockingText()};
  });
  assert.equal(result.blocked,''); assert.equal(result.unknownDetail,false); assert.equal(result.verifiedDetail,true);
  assert.equal(result.title,'取得済み範囲の候補'); assert(result.visibleWarning); assert(result.scope.includes('網羅性は未確認'));
  assert(result.warning.includes('差3戸')); assert(result.eBlocked);
  assert.deepEqual(errors,[]);
  console.log('PASS: isolated browser loads shared policy; zero-result warning, CSV scope, limited title, fresh detail and independent ESeikatsu guard');
} finally { await browser?.close(); await new Promise(resolve=>server.close(resolve)); }
