import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { validationRequestAllowed } from "./realpro_validation_mode.mjs";

assert(validationRequestAllowed("/api/status", "GET"));
assert(validationRequestAllowed("/api/capture-progress", "GET"));
assert(validationRequestAllowed("/api/realpro-staged-recapture", "POST"));
const blocked = ["/api/eseikatsu-cache", "/api/eseikatsu-total", "/api/realpro-chunk", "/api/realpro-boundary-repair", "/api/realpro-detail-retry", "/api/update-apply", "/api/export", "/api/status"];
for (const route of blocked) assert.equal(validationRequestAllowed(route, "POST"), false);
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "realpro-validation-mode-"));
let child;
try {
  await fs.cp(new URL("./", import.meta.url), path.join(temp, "automation"), { recursive: true });
  await fs.mkdir(path.join(temp,"src"));await fs.copyFile(new URL("../src/realpro_candidate_policy.cjs",import.meta.url),path.join(temp,"src","realpro_candidate_policy.cjs"));
  await fs.mkdir(path.join(temp, "data"));
  await fs.writeFile(path.join(temp, "data", "chrome_capture.json"), '{"fixture":true}');
  const listener = net.createServer();
  listener.listen(0, "127.0.0.1"); await once(listener, "listening");
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  child = spawn(process.execPath, [path.join(temp, "automation", "server.mjs")], {
    cwd: temp, env: { ...process.env, PORT: String(port), OPEN_BROWSER: "0", PROPERTY_LIST_REALPRO_VALIDATION: "1" },
    stdio: "pipe", windowsHide: true,
  });
  let output = "";
  child.stdout.on("data", b => { output += b; }); child.stderr.on("data", b => { output += b; });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try { ready = (await fetch(`${base}/api/capture-progress`)).ok; if (ready) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert(ready, output);
  for (const route of blocked) {
    const response = await fetch(base + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(response.status, 423, route);
    assert.equal((await response.json()).code, "REALPRO_VALIDATION_ONLY");
  }
  assert.equal((await fetch(`${base}/api/eseikatsu-cache`)).status, 423);
  assert.equal((await fetch(`${base}/api/realpro-staged-recapture`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 400);
  assert.equal((await fetch(`${base}/api/realpro-adoption-review?attempt=fixture`, { headers: { Origin: "https://untrusted.invalid" } })).status, 403);
  assert.equal((await fetch(`${base}/api/latest-capture`, { headers: { Origin: "https://untrusted.invalid" } })).status, 403);
  await fs.writeFile(path.join(temp,"data","realpro-adoption-transaction.json"),JSON.stringify({state:"prepared",attempt:"fixture",backup:"fixture"}));
  assert.equal((await fetch(`${base}/data/chrome_capture.json`)).status,423);
  assert.equal((await fetch(`${base}/api/latest-capture`)).status,423);
  assert.equal((await fetch(`${base}/api/realpro-staged-recapture`,{method:"POST"})).status,423);
  assert.equal((await fetch(`${base}/api/realpro-adoption-status`)).status,200);
  assert.equal((await fetch(`${base}/api/realpro-adoption-recover`,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})).status,409);
  assert.equal(await fs.readFile(path.join(temp, "data", "chrome_capture.json"), "utf8"), '{"fixture":true}');
  const launcher = await fs.readFile(new URL("./run_windows.ps1", import.meta.url), "utf8");
  assert(launcher.indexOf("if ($RealproValidation) {") < launcher.indexOf("function Resolve-NodeRuntime"));
  const block = launcher.slice(launcher.indexOf("# Do not prepare ESeikatsu"), launcher.indexOf("$serviceTabsBody"));
  assert(block.includes("$env:OPEN_BROWSER = '0'"));
  assert(block.includes("exit $LASTEXITCODE"));
  console.log("PASS: validation-mode HTTP guards, explicit confirmation, original preservation, launcher ordering");
} finally {
  if (child && child.exitCode === null) { const exited = once(child, "exit"); child.kill(); await exited; }
  await fs.rm(temp, { recursive: true, force: true });
}
