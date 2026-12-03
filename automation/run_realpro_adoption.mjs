const args = process.argv.slice(2);
const get = name => args[args.indexOf(name) + 1];
const base = "http://127.0.0.1:8765";
const mode = args.includes("--candidate-workset") ? "candidate-workset" : "full-list";
async function request(route, body) {
  const response = await fetch(base + route, { signal: AbortSignal.timeout(20000),
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(result));
  return result;
}
try {
  const status = await request("/api/status");
  if (status.appVersion?.version !== "2026.12.03.2" || status.realproValidationMode !== true) throw new Error("Expected preview 2026.12.03.2 in validation mode");
  let result;
  if (args.includes("--review")) result = await request(`/api/realpro-adoption-review?attempt=${encodeURIComponent(get("--review"))}&mode=${mode}`);
  else if (args.includes("--status")) result = await request("/api/realpro-adoption-status");
  else if (args.includes("--adopt") && args.includes("--token") && (mode === "candidate-workset" ? args.includes("--ack-incomplete-coverage") : args.includes("--ack-unproven-snapshot"))) {
    result = await request("/api/realpro-adopt", { attempt: get("--adopt"), mode, approvalToken: get("--token"), acknowledgement: mode === "candidate-workset" ? "accept-candidate-workset" : "accept-unproven-snapshot" });
  } else if (args.includes("--recover") && args.includes("--confirm-restore")) {
    result = await request("/api/realpro-adoption-recover", { confirmation: "restore-adoption-backup" });
  } else throw new Error("Use --review ATTEMPT or --status. Adoption/recovery require separate explicit approval flags.");
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  console.error("Do not repeat adoption. Use --status to inspect the existing transaction.");
  process.exitCode = 1;
}
