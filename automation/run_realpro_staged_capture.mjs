import fs from "node:fs/promises";
import path from "node:path";

const args = process.argv.slice(2);
const get = name => args[args.indexOf(name) + 1];
if (!args.includes("--confirm-separate-capture") || !args.includes("--pages")) {
  console.error("Usage: node automation/run_realpro_staged_capture.mjs --pages N --confirm-separate-capture");
  console.error("Confirm the dedicated Chrome search conditions and total pages before running. No adoption or CSV export.");
  process.exit(2);
}
const expectedPages = Number(get("--pages"));
if (!Number.isInteger(expectedPages) || expectedPages < 1 || expectedPages > 10000) throw new Error("Invalid page count");
const capturePath = path.resolve(import.meta.dirname, "../data/chrome_capture.json");
const saved = JSON.parse(await fs.readFile(capturePath, "utf8"));
const criteriaJson = saved?.meta?.criteriaJson || saved?.realpro?.criteriaJson;
if (!criteriaJson) throw new Error("Saved search criteria not found; no capture started");
const base = "http://127.0.0.1:8765";
const status = await (await fetch(`${base}/api/status`)).json();
if (status.appVersion?.version !== "2026.12.01.9" || status.realproValidationMode !== true) {
  throw new Error("Expected preview 2026.12.01.9 in Realpro validation mode; no capture started");
}
const response = await fetch(`${base}/api/realpro-staged-recapture`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ confirmation: "capture-to-separate-folder", expectedPages, criteriaJson }),
  signal: AbortSignal.timeout(2 * 60 * 60 * 1000),
});
const result = await response.json();
console.log(JSON.stringify(result, null, 2));
if (!response.ok || result.status !== "ready-for-review") process.exitCode = 1;
