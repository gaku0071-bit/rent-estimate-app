import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const live = path.join(process.env.LOCALAPPDATA, "PropertyListAutomation");
const { chromium } = createRequire(path.join(live, "package.json"))("playwright");
const python = path.join(live, "runtime/python/python.exe");
const extraction = spawnSync(python, ["-c", `
import ast,json
from pathlib import Path
t=ast.parse(Path('automation/capture_chrome_mac.py').read_text(encoding='utf-8-sig'))
fn=next(n for n in t.body if isinstance(n,ast.FunctionDef) and n.name=='apply_realpro_conditions')
js=next(n for n in ast.walk(fn) if isinstance(n,ast.JoinedStr) and any(isinstance(v,ast.Constant) and 'const conditions =' in str(v.value) for v in n.values))
conditions={'buildingAge':10,'rentMin':45000,'rentMax':65000}
print(json.dumps(eval(compile(ast.Expression(js),'<js>','eval')),ensure_ascii=True))
`], { cwd: root, encoding: "utf8" });
assert.equal(extraction.status, 0, extraction.stderr);
const script = JSON.parse(extraction.stdout);
const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, "http://localhost").pathname;
  if (name.startsWith("/api/")) { res.writeHead(404); res.end("{}"); return; }
  const file = name === "/" ? "index.html" : name.slice(1);
  if (!["index.html", "app.js", "styles.css"].includes(file)) { res.writeHead(404); res.end(); return; }
  res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html");
  res.end(await fs.readFile(path.join(root, "src", file)));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => typeof collectSearchConditionData === "function");
  const check = await page.evaluate(() => {
    applySearchConditionData({ buildingAge: 10, rentMin: 45000, rentMax: 65000 });
    updateSelectedConditions();
    saveSearchConditions();
    const saved = collectSearchConditionData();
    searchForm.reset();
    restoreSearchConditions();
    const restored = collectSearchConditionData();
    const values = name => [...searchForm.elements[name].options].map(o => Number(o.value)).filter(Boolean);
    return { saved, restored, min: values("rentMin"), max: values("rentMax"), age: values("buildingAge"), criteria: collectCriteria(), text: selectedConditionText() };
  });
  assert.equal(check.restored.buildingAge, "10");
  assert.equal(check.criteria.buildingAge, 10);
  assert.equal(check.restored.rentMin, "45000");
  assert.equal(check.restored.rentMax, "65000");
  assert.match(check.text, /築年数: 10年以内/);
  assert.deepEqual(check.age, [1,3,5,7,10,15,20,25,30,35,40,45,50]);
  for (const values of [check.min, check.max]) for (let i=1; i<values.length; i++) assert.equal(values[i]-values[i-1], 5000);
  const fixedTerm = await page.evaluate(() => {
    searchForm.reset();
    importCaptureData({
      capturedAt: new Date().toISOString(),
      realpro: { rooms: [{
        realproRoomId: "fixed-term-test", building: "テスト", room: "101",
        address: "札幌市", rent: 55000, fee: 0, layout: "1LDK",
        status: "定期借家", detailCaptureStatus: "募集対象外",
        detailCaptureReason: "定期借家", detailRuleVersion: DETAIL_RULE_VERSION,
      }] },
      eSeikatsu: { rooms: [] },
    }, "regression-fixture");
    return {
      candidates: buildCandidateRows({ includeExcluded: false }).length,
      excluded: buildCandidateRows({ includeExcluded: true }).map(row=>row.type),
    };
  });
  assert.equal(fixedTerm.candidates, 0);
  assert.ok(fixedTerm.excluded.includes("定期借家・除外"));
  for (const viewport of [{width:1280,height:900},{width:390,height:844}]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => openConditionEditor());
    await page.screenshot({ path: path.join(root, `test-conditions-${viewport.width}.png`), fullPage: true });
  }
  const fixture = await browser.newPage();
  await fixture.setContent('<select name="structured_date"><option value="-1">年数を問わない</option><option value="10">10年以内</option></select><select name="rental_cost1"><option value="45000">45000</option></select><select name="rental_cost2"><option value="65000">65000</option></select>');
  await fixture.evaluate(script);
  assert.deepEqual(await fixture.evaluate(() => [...document.querySelectorAll("select")].map(s=>s.value)), ["10","45000","65000"]);
  await fixture.locator('[name="structured_date"]').evaluate(s=>s.remove());
  await assert.rejects(fixture.evaluate(script), /築年数を反映できない/);
  console.log("PASS: building age options, save/restore, condition summary, 5000-yen steps, Realpro field application and missing-field guard; desktop/mobile screenshots.");
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
