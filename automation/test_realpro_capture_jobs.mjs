import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createCaptureJobs } from "./realpro_capture_jobs.mjs";

const dir = await fs.mkdtemp(path.join(os.tmpdir(),"realpro-job-test-"));
const writeJson = (file,data)=>fs.writeFile(file,JSON.stringify(data));
let release, calls=0;
const gate = new Promise(resolve=>{release=resolve;});
try {
  const jobs=createCaptureJobs({dataDir:dir,writeJson,execute:async({directoryName})=>{
    calls++;await fs.mkdir(path.join(dir,directoryName));
    await writeJson(path.join(dir,directoryName,"report.json"),{status:"running",capturedPages:5});
    await gate;
    await writeJson(path.join(dir,directoryName,"report.json"),{status:"ready-for-review",capturedPages:10});
  }});
  const jobId=randomUUID(), options={jobId,expectedPages:10,criteriaJson:'{"fixture":true}'};
  const first=await jobs.start(options);assert.equal(first.status,"running");
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal((await jobs.read(jobId)).report.capturedPages,5);
  await jobs.start(options);assert.equal(calls,1);
  await assert.rejects(jobs.start({...options,expectedPages:11}));
  const restarted=createCaptureJobs({dataDir:dir,writeJson,execute:()=>{throw new Error("must not restart");}});
  assert.equal((await restarted.read(jobId)).status,"interrupted");
  release();
  for(let i=0;i<50 && (await jobs.read(jobId)).status!=="ready-for-review";i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal((await jobs.read(jobId)).status,"ready-for-review");
  assert.equal((await restarted.read(jobId)).status,"ready-for-review");
  await jobs.start(options);assert.equal(calls,1);
  await assert.rejects(jobs.read("../outside"));
  const failed=createCaptureJobs({dataDir:dir,writeJson,execute:async()=>{throw new Error("fixture failure");}});
  const failedId=randomUUID();await failed.start({...options,jobId:failedId});
  for(let i=0;i<50 && (await failed.read(failedId)).status==="running";i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal((await failed.read(failedId)).status,"stopped");
  console.log("PASS: async acceptance, polling after disconnect/restart, idempotence, failure persistence, invalid IDs");
} finally {release();await new Promise(resolve=>setTimeout(resolve,30));await fs.rm(dir,{recursive:true,force:true});}
