import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";

const root = path.resolve(import.meta.dirname, "..");
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "pla-preflight-test-"));
const exe = path.join(temp, "runtime", "node", "node.exe");
const script = path.join(temp, "automation", "server.mjs");
const preflight = path.join(root, "installer", "windows", "prepare_update.ps1");
let child;
let unrelated;
try {
  await fs.mkdir(path.dirname(exe), { recursive: true });
  await fs.mkdir(path.dirname(script), { recursive: true });
  await fs.copyFile(process.execPath, exe);
  await fs.writeFile(script, `import http from 'node:http';
http.createServer((q,r)=>{r.setHeader('Content-Type','application/json');r.end(JSON.stringify({status:process.argv[2]}));}).listen(0,'127.0.0.1',()=>console.log('ready'));
`);
  unrelated = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { windowsHide: true });
  const check = (checkOnly = false) => spawnSync("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", preflight,
    "-InstallRoot", temp, ...(checkOnly ? ["-CheckOnly"] : []),
  ], { encoding: "utf8", timeout: 30000, windowsHide: true });
  for (const status of ["running", "complete"]) {
    child = spawn(exe, [script, status], { windowsHide: true });
    await once(child.stdout, "data");
    const preview = check(true);
    assert.equal(preview.status, status === "running" ? 20 : 0, preview.stdout + preview.stderr);
    assert.equal(child.exitCode, null);
    const result = check();
    assert.equal(result.status, status === "running" ? 20 : 0, result.stdout + result.stderr);
    if (status === "running") {
      assert.equal(child.exitCode, null);
      child.kill();
    }
    if (child.exitCode === null) await once(child, "exit");
    child = null;
    assert.equal(unrelated.exitCode, null, "Unrelated Node process must survive");
  }
  assert.equal(check().status, 0, "No app process is safe for first install");
  await fs.mkdir(path.join(temp,"data"));
  const journal=path.join(temp,"data","realpro-adoption-transaction.json");
  for(const state of ["prepared","invalid","committed","rolled-back"]) {
    await fs.writeFile(journal,JSON.stringify({state}));
    assert.equal(check(true).status,["committed","rolled-back"].includes(state)?0:20,`adoption journal ${state}`);
  }
  await fs.writeFile(journal,"broken-json");
  assert.equal(check().status,20,"Invalid adoption journal must block update");
  console.log("PASS: first install, idle release, busy protection, check-only, unrelated process preserved");
} finally {
  for (const process of [child, unrelated]) {
    if (process && process.exitCode === null) { process.kill(); await once(process, "exit"); }
  }
  await fs.rm(temp, { recursive: true, force: true });
}
