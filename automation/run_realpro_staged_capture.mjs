import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const args = process.argv.slice(2);
const get = name => args[args.indexOf(name) + 1];
const base = "http://127.0.0.1:8765";
const lastFile = path.resolve(import.meta.dirname, "../data/realpro-last-job.json");
let jobId = args.includes("--job") ? get("--job") : "";
if (args.includes("--resume-last")) jobId = JSON.parse(await fs.readFile(lastFile, "utf8")).jobId;
async function request(route, options = {}) {
  const response = await fetch(base + route, { ...options, signal: AbortSignal.timeout(20000) });
  const result = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(result));
  return result;
}
try {
  const status = await request("/api/status");
  if (status.appVersion?.version !== "2026.12.03.2" || status.realproValidationMode !== true) throw new Error("Expected preview 2026.12.03.2 in validation mode");
  if (!jobId) {
    if (!args.includes("--confirm-separate-capture") || !args.includes("--pages")) throw new Error("Use --pages N --confirm-separate-capture to START, or --job ID / --resume-last to CHECK only");
    const expectedPages = Number(get("--pages"));
    if (!Number.isInteger(expectedPages) || expectedPages < 1 || expectedPages > 10000) throw new Error("Invalid page count");
    const saved = JSON.parse(await fs.readFile(path.resolve(import.meta.dirname, "../data/chrome_capture.json"), "utf8"));
    const criteriaJson = saved?.meta?.criteriaJson || saved?.realpro?.criteriaJson;
    if (!criteriaJson) throw new Error("Saved criteria required");
    jobId = randomUUID();
    // Persist the ID BEFORE sending. If acceptance is uncertain, only GET this ID.
    await fs.writeFile(lastFile, JSON.stringify({ jobId }));
    console.log(`Job ID: ${jobId}`);
    await request("/api/realpro-staged-recapture", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId, confirmation: "capture-to-separate-folder", expectedPages, criteriaJson }) });
  }
  console.log(`Checking job: ${jobId} (no capture resend)`);
  const deadline = Date.now() + 2 * 60 * 60 * 1000;
  let previous = "";
  while (Date.now() < deadline) {
    const result = await request(`/api/realpro-staged-status?jobId=${encodeURIComponent(jobId)}`);
    const progress = `${result.status}: ${result.report?.capturedPages || 0}/${result.report?.expectedPages || "?"}`;
    if (progress !== previous) { console.log(progress); previous = progress; }
    if (result.status !== "running") {
      console.log(JSON.stringify(result, null, 2));
      if (!["ready-for-review","ready-for-candidates"].includes(result.status)) process.exitCode = 1;
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  if (Date.now() >= deadline) throw new Error("Polling limit reached; server job may still be running");
} catch (error) {
  console.error(error.message);
  if (jobId) console.error(`Do NOT start again. Check only: --job ${jobId}`);
  process.exitCode = 1;
}
