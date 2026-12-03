const args = process.argv.slice(2);
const get = name => args[args.indexOf(name) + 1];
const base = "http://127.0.0.1:8765";
async function request(route, body) {
  const response = await fetch(base + route, { signal: AbortSignal.timeout(20000),
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(result));
  return result;
}
try {
  const status = await request("/api/status");
  if (status.appVersion?.version !== "2026.12.03.1" || status.realproValidationMode !== true) throw new Error("Expected preview 2026.12.03.1 in validation mode");
  let result;
  if (args.includes("--review")) result = await request(`/api/realpro-adoption-review?attempt=${encodeURIComponent(get("--review"))}`);
  else if (args.includes("--status")) result = await request("/api/realpro-adoption-status");
  else if (args.includes("--adopt") && args.includes("--token") && args.includes("--ack-unproven-snapshot")) {
    result = await request("/api/realpro-adopt", { attempt: get("--adopt"), approvalToken: get("--token"), acknowledgement: "accept-unproven-snapshot" });
  } else if (args.includes("--recover") && args.includes("--confirm-restore")) {
    result = await request("/api/realpro-adoption-recover", { confirmation: "restore-adoption-backup" });
  } else throw new Error("Use --review ATTEMPT or --status. Adoption/recovery require separate explicit approval flags.");
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  console.error("Do not repeat adoption. Use --status to inspect the existing transaction.");
  process.exitCode = 1;
}
