import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import CandidatePolicy from "../src/realpro_candidate_policy.cjs";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");

// A new attempt never reads pages from an earlier attempt or the live cache.
export async function stageRealproCapture({ dataDir, expectedPages, criteriaJson, capture, validate, writeJson, directoryName }) {
  if (!Number.isInteger(expectedPages) || expectedPages < 1 || expectedPages > 10000) {
    throw new Error("Invalid expected page count");
  }
  const criteria = JSON.parse(criteriaJson);
  if (!criteria || typeof criteria !== "object" || Array.isArray(criteria) || !Object.keys(criteria).length) {
    throw new Error("Search criteria required");
  }
  if (directoryName && !/^realpro-recapture-[a-zA-Z0-9-]+$/.test(directoryName)) throw new Error("Invalid attempt name");
  const directory = directoryName ? path.join(dataDir, directoryName)
    : await fs.mkdtemp(path.join(dataDir, "realpro-recapture-"));
  if (directoryName) await fs.mkdir(directory);
  const originals = new Map();
  const report = {
    schemaVersion: 1, attempt: path.basename(directory), status: "running",
    startedAt: new Date().toISOString(), expectedPages, capturedPages: 0,
    adoptionDecision: "not-adopted", sameSnapshotProven: false,
    originalFilesUnchanged: false, reasonCodes: [],
  };
  const reportPath = path.join(directory, "report.json");
  try {
    for (const name of ["chrome_capture.json", "realpro_chunk_cache.json"]) {
      const bytes = await fs.readFile(path.join(dataDir, name));
      originals.set(name, digest(bytes));
      await fs.writeFile(path.join(directory, `original-${name}`), bytes, { flag: "wx" });
    }
    await writeJson(reportPath, report);
    let assembled = null;
    for (let start = 1; start <= expectedPages; start += 5) {
      const requested = Array.from({ length: Math.min(5, expectedPages - start + 1) }, (_, i) => start + i);
      const outputPath = path.join(directory, `batch-${start}.json`);
      const chunk = await capture({ requested, outputPath, criteriaJson });
      const pages = chunk?.realpro?.pageCaptures;
      if (!Array.isArray(pages) || pages.length !== requested.length
        || new Set(pages.map(p => p.pageNumber)).size !== requested.length
        || pages.some(p => !requested.includes(p.pageNumber))) {
        report.reasonCodes.push("REQUESTED_PAGES_MISMATCH");
        throw new Error("Captured pages differ from request");
      }
      const previous = assembled?.realpro;
      assembled = {
        ...chunk,
        realpro: {
          ...chunk.realpro,
          // Keep duplicates for validation instead of silently deduplicating them.
          rooms: [...(previous?.rooms || []), ...(chunk.realpro.rooms || [])],
          pageCaptures: [...(previous?.pageCaptures || []), ...pages],
        },
      };
      await writeJson(path.join(directory, "candidate.json"), assembled);
      report.capturedPages += pages.length;
      await writeJson(reportPath, report);
    }
    const validation = validate(assembled, expectedPages);
    report.validation = validation;
    report.candidateReadiness = CandidatePolicy.prepare(assembled, expectedPages).assessment;
    report.candidateStatus = report.candidateReadiness.canBuildCandidates
      ? (report.candidateReadiness.fullCountReconciled ? "ready-for-review" : "ready-for-candidates") : "blocked";
    report.reasonCodes.push(...validation.reasonCodes);
    if (validation.displayedTotals.length !== 1) report.reasonCodes.push("DISPLAY_TOTAL_CHANGED");
    report.status = report.reasonCodes.length ? "rejected" : "ready-for-review";
    // Even a consistent new list does not prove a provider-side atomic snapshot.
    report.sameSnapshotProven = false;
  } catch (error) {
    report.status = "stopped";
    if (!report.reasonCodes.length) report.reasonCodes.push("CAPTURE_OR_SAVE_FAILED");
    throw error;
  } finally {
    report.completedAt = new Date().toISOString();
    report.originalFilesUnchanged = originals.size === 2;
    for (const [name, hash] of originals) {
      const current = await fs.readFile(path.join(dataDir, name)).catch(() => null);
      if (!current || digest(current) !== hash) report.originalFilesUnchanged = false;
    }
    if (!report.originalFilesUnchanged) {
      report.status = "stopped";
      report.reasonCodes.push("ORIGINAL_CHANGED");
    }
    await writeJson(reportPath, report);
  }
  return report;
}
