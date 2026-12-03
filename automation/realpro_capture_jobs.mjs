import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

export function createCaptureJobs({ dataDir, writeJson, execute }) {
  const active = new Set();
  function jobPath(id) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)) throw new Error("Invalid job ID");
    return path.join(dataDir, `realpro-job-${id}.json`);
  }
  async function read(id) {
    const job = JSON.parse(await fs.readFile(jobPath(id), "utf8"));
    if (job.attempt !== `realpro-recapture-${id}`) throw new Error("Invalid stored job attempt");
    const report = await fs.readFile(path.join(dataDir, job.attempt, "report.json"), "utf8").then(JSON.parse).catch(() => null);
    return { jobId: id, attempt: job.attempt,
      status: report && report.status !== "running" ? (report.candidateStatus === "ready-for-candidates" ? report.candidateStatus : report.status)
        : active.has(id) ? "running" : job.status === "running" ? "interrupted" : job.status,
      report,
    };
  }
  async function start({ jobId, expectedPages, criteriaJson }) {
    const file = jobPath(jobId);
    if (!Number.isInteger(expectedPages) || expectedPages < 1 || expectedPages > 10000) throw new Error("Invalid page count");
    const criteria = JSON.parse(criteriaJson);
    if (!criteria || typeof criteria !== "object" || Array.isArray(criteria) || !Object.keys(criteria).length) throw new Error("Criteria required");
    const fingerprint = createHash("sha256").update(JSON.stringify([expectedPages, criteriaJson])).digest("hex");
    const job = { jobId, attempt: `realpro-recapture-${jobId}`, fingerprint, status: "running" };
    try { await fs.writeFile(file, JSON.stringify(job), { flag: "wx" }); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      const prior = JSON.parse(await fs.readFile(file, "utf8"));
      if (prior.fingerprint !== fingerprint) throw new Error("Job ID already belongs to another request");
      return read(jobId);
    }
    active.add(jobId);
    // The request returns immediately; disconnecting never restarts or cancels capture.
    void Promise.resolve().then(() => execute({ expectedPages, criteriaJson, directoryName: job.attempt }))
      .then(() => { job.status = "finished"; }, () => { job.status = "stopped"; })
      .then(() => writeJson(file, job))
      .catch(() => {})
      .finally(() => active.delete(jobId));
    return { jobId, attempt: job.attempt, status: "running" };
  }
  return { start, read };
}
