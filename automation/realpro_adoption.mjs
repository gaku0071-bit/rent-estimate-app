import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import CandidatePolicy from "../src/realpro_candidate_policy.cjs";

const names = ["chrome_capture.json", "realpro_chunk_cache.json"];
const hash = value => createHash("sha256").update(value).digest("hex");
const bytes = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const day = value => { const date = new Date(value); return Number.isNaN(+date) ? "" : `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`; };
const journalName = "realpro-adoption-transaction.json";
const checkError = (code, message) => Object.assign(new Error(message), { code });

async function writeExclusive(file, value) {
  const handle = await fs.open(file, "wx");
  try { await handle.writeFile(value); await handle.sync(); } finally { await handle.close(); }
}

export async function readAdoptionStatus(dataDir) {
  try {
    const journal = JSON.parse(await safeFile(dataDir, journalName));
    return { state: journal.state, attempt: journal.attempt, backup: journal.backup };
  } catch (error) { if (error.code === "ENOENT") return { state: "none" }; return { state: "invalid-recovery-required" }; }
}

async function safeFile(directory, name) {
  const file = path.join(directory, name);
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Unsafe adoption file");
  return fs.readFile(file);
}

export async function adoptionRecoveryRequired(dataDir) {
  try {
    const journal = JSON.parse(await fs.readFile(path.join(dataDir, journalName), "utf8"));
    return !["committed", "rolled-back"].includes(journal.state);
  } catch (error) { if (error.code === "ENOENT") return false; return true; }
}

export async function reviewRealproAdoption({ dataDir, attempt, validate, now = new Date(), mode = "full-list" }) {
  if (!["full-list","candidate-workset"].includes(mode)) throw new Error("Invalid review mode");
  if (!/^realpro-recapture-[a-zA-Z0-9-]+$/.test(attempt)) throw new Error("Invalid attempt");
  if (await adoptionRecoveryRequired(dataDir)) throw checkError("ADOPTION_RECOVERY_REQUIRED", "Pending transaction requires recovery");
  const extensionHash = await safeFile(dataDir, "extension_capture.json").then(hash).catch(error => {
    if (error.code === "ENOENT") return null;
    throw checkError("ADOPTION_EXTENSION_UNSAFE", "Extension file cannot be safely preserved");
  });
  const directory = path.join(dataDir, attempt);
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()
    || path.dirname(await fs.realpath(directory)) !== await fs.realpath(dataDir)) throw new Error("Unsafe attempt directory");
  const rawReport = await safeFile(directory, "report.json");
  const rawCandidate = await safeFile(directory, "candidate.json");
  const report = JSON.parse(rawReport);
  const candidate = JSON.parse(rawCandidate);
  if (!(mode === "candidate-workset" ? ["ready-for-review","rejected"].includes(report.status) : report.status === "ready-for-review") || report.adoptionDecision !== "not-adopted"
    || !report.originalFilesUnchanged || (mode === "full-list" && report.reasonCodes?.length)
    || !Number.isInteger(report.expectedPages) || report.expectedPages < 1 || report.expectedPages > 10000) throw checkError("ADOPTION_NOT_REVIEWABLE", "Attempt is not reviewable");
  if (day(report.completedAt) !== day(now) || day(candidate.meta?.realproCapturedAt || candidate.capturedAt) !== day(now)) throw checkError("ADOPTION_STALE_LIST", "List is not from today");
  const validation = validate(candidate, report.expectedPages);
  const candidatePolicy = CandidatePolicy.prepare(candidate, report.expectedPages);
  if (mode === "candidate-workset" ? !candidatePolicy.assessment.canBuildCandidates
    : (!validation.matches || validation.reasonCodes.length || validation.displayedTotals.length !== 1
      || validation.signedDisplayDifference !== 0 || validation.pageRows !== validation.uniqueRooms)) throw checkError("ADOPTION_RECONCILIATION_FAILED", "Candidate reconciliation failed");
  const originalHashes = {};
  let original;
  for (const name of names) {
    const backup = await safeFile(directory, `original-${name}`);
    const current = await safeFile(dataDir, name);
    if (hash(backup) !== hash(current)) throw checkError("ADOPTION_ORIGINAL_CHANGED", "Original changed after capture");
    originalHashes[name] = hash(current);
    if (name === names[0]) original = JSON.parse(current);
  }
  const criteria = candidate.meta?.criteriaJson ?? candidate.realpro?.criteriaJson;
  const oldCriteria = original.meta?.criteriaJson ?? original.realpro?.criteriaJson;
  if (!criteria || JSON.stringify(JSON.parse(criteria)) !== JSON.stringify(JSON.parse(oldCriteria))) throw checkError("ADOPTION_CRITERIA_MISMATCH", "Criteria mismatch");
  const previousTransaction = await fs.readFile(path.join(dataDir, journalName)).then(hash).catch(error => {
    if (error.code === "ENOENT") return "none";
    throw error;
  });
  const approvalToken = hash(JSON.stringify([attempt, hash(rawReport), hash(rawCandidate), originalHashes, previousTransaction, extensionHash, mode]));
  return { public: { attempt, approvalToken, expectedPages: report.expectedPages, rooms: validation.uniqueRooms,
    completedAt: report.completedAt, originalFilesUnchanged: true, sameSnapshotProven: false,
    requiresAcknowledgement: mode === "candidate-workset" ? "accept-candidate-workset" : "accept-unproven-snapshot", adoptionDecision: "not-adopted",
    mode, candidateReadiness: candidatePolicy.assessment,
    extensionCapturePresent: extensionHash !== null, selectedCaptureAfterAdoption: "data/chrome_capture.json" },
    original, candidate, validation, originalHashes, candidatePolicy, sourceReport: report };
}

export async function recoverRealproAdoption({ dataDir, writeJson }) {
  const journalPath = path.join(dataDir, journalName);
  const journal = JSON.parse(await safeFile(dataDir, journalName));
  if (["committed", "rolled-back"].includes(journal.state)) return { state: journal.state };
  if (!/^realpro-adoption-[a-zA-Z0-9-]+$/.test(journal.backup)) throw new Error("Invalid recovery backup");
  const backup = path.join(dataDir, journal.backup);
  if ((await fs.lstat(backup)).isSymbolicLink()
    || path.dirname(await fs.realpath(backup)) !== await fs.realpath(dataDir)) throw new Error("Unsafe recovery backup");
  // Check both files before restoring either; never overwrite an external edit.
  const originals = new Map();
  const checkedHashes = new Map();
  for (const name of names) {
    const original = await safeFile(backup, `original-${name}`);
    if (hash(original) !== journal.originalHashes[name]) throw new Error("Backup hash mismatch");
    const current = await safeFile(dataDir, name);
    if (![journal.originalHashes[name], journal.newHashes[name]].includes(hash(current))) throw new Error("External change prevents recovery");
    originals.set(name, original);
    checkedHashes.set(name, hash(current));
  }
  for (const [name, original] of originals) {
    if (hash(await safeFile(dataDir, name)) !== checkedHashes.get(name)) throw new Error("External change during recovery");
    const temporary = path.join(dataDir, `.${name}.${randomUUID()}.restore`);
    try { await writeExclusive(temporary, original); await fs.rename(temporary, path.join(dataDir, name)); }
    finally { await fs.rm(temporary, { force: true }); }
    if (hash(await safeFile(dataDir, name)) !== journal.originalHashes[name]) throw new Error("Restore verification failed");
  }
  journal.state = "rolled-back";
  await writeJson(journalPath, journal);
  return { state: journal.state, backup: journal.backup };
}

export async function adoptRealproCapture({ dataDir, attempt, approvalToken, acknowledgement, validate, writeJson, mode = "full-list", replace = (from, to) => fs.rename(from, to) }) {
  if (acknowledgement !== (mode === "candidate-workset" ? "accept-candidate-workset" : "accept-unproven-snapshot")) throw new Error("Scope limitation must be acknowledged");
  const review = await reviewRealproAdoption({ dataDir, attempt, validate, mode });
  if (approvalToken !== review.public.approvalToken) throw new Error("Approval token mismatch; review again");
  const { candidate, validation, original } = review;
  const session = `adopted-${randomUUID()}`;
  const capturedAt = candidate.meta?.realproCapturedAt || candidate.capturedAt;
  const rooms = candidate.realpro.rooms.map(room => ({ ...room, lastSeenSearchSession: session }));
  const pages = candidate.realpro.pageCaptures.map(page => ({ ...page, searchSessionId: session }));
  const duplicatePages = new Map();
  for (const page of pages) for (const id of page.roomIds || []) duplicatePages.set(id,[...(duplicatePages.get(id)||[]),page.pageNumber]);
  const reconciliation = { listedRooms: validation.finalDisplayedTotal, pageRows: validation.pageRows,
    uniqueRooms: validation.uniqueRooms, summaryRoomTotals: validation.displayedTotals,
    finalSummaryRooms: validation.finalDisplayedTotal, duplicateRoomIds: [...duplicatePages].filter(([,p])=>p.length>1).map(([roomId,pages])=>({roomId,pages})), rowMismatchPages: validation.rowMismatchPages || [],
    sortConsistent: true, toleranceRooms: 1, matches: mode === "full-list" || review.candidatePolicy.assessment.fullCountReconciled };
  const data = { ...original, capturedAt, realproDetails: [],
    meta: { ...original.meta, realproCapturedAt: capturedAt, criteriaJson: candidate.meta.criteriaJson,
      candidateScope: { mode, ...review.candidatePolicy.assessment, captureStartedAt: review.sourceReport.startedAt || capturedAt, captureCompletedAt: review.sourceReport.completedAt },
      realproSearchSessionId: session, stagedAdoption: { attempt, sameSnapshotProven: false, acceptedAt: new Date().toISOString(),
        captureSource: "chrome_capture.json", searchSessionId: session } },
    realpro: { ...candidate.realpro, rooms, pageCaptures: pages, chunked: true, candidateReadiness:review.candidatePolicy.assessment,
      chunkMeta: { expectedPages: pages.length, accumulatedPages: pages.length, accumulatedRooms: rooms.length,
        complete: true, endReached: true, detectedLastPage: pages.length, historicalPages: pages.length,
        searchSessionId: session, currentSessionCapturedPageNumbers: pages.map(p => p.pageNumber), countReconciliation: reconciliation } } };
  const cache = { startedAt: capturedAt, updatedAt: capturedAt,
    chunks: [{ startPage: 1, pages: pages.length, pageNumbers: pages.map(p => p.pageNumber), fetchedRooms: rooms.length, capturedAt, searchSessionId: session }], data };
  const newFiles = new Map([[names[0], bytes(data)], [names[1], bytes(cache)]]);
  const backup = await fs.mkdtemp(path.join(dataDir, "realpro-adoption-"));
  const journal = { state: "prepared", attempt, backup: path.basename(backup),
    originalHashes: review.originalHashes, newHashes: {} };
  for (const [name, value] of newFiles) {
    const originalBytes = await safeFile(dataDir, name);
    if (hash(originalBytes) !== review.originalHashes[name]) throw new Error("Original changed before backup");
    await writeExclusive(path.join(backup, `original-${name}`), originalBytes);
    await writeExclusive(path.join(backup, `new-${name}`), value);
    journal.newHashes[name] = hash(value);
  }
  const journalPath = path.join(dataDir, journalName);
  await writeJson(journalPath, journal);
  try {
    for (const [name, value] of newFiles) {
      if (hash(await safeFile(dataDir, name)) !== review.originalHashes[name]) throw new Error("Original changed before replacement");
      const temporary = path.join(dataDir, `.${name}.${randomUUID()}.adopt`);
      try { await writeExclusive(temporary, value); await replace(temporary, path.join(dataDir, name)); }
      finally { await fs.rm(temporary, { force: true }); }
    }
    for (const name of names) if (hash(await safeFile(dataDir, name)) !== journal.newHashes[name]) throw new Error("Adoption verification failed");
    journal.state = "committed";
    await writeJson(journalPath, journal);
  } catch (error) {
    if (!error.simulatedCrash) {
      try { await recoverRealproAdoption({ dataDir, writeJson }); }
      catch { /* The prepared journal keeps APIs blocked until explicit recovery. */ }
    }
    throw error;
  }
  return { state: "committed", attempt, mode, backup: path.basename(backup), rooms: review.candidatePolicy.rooms.length, pages: pages.length,
    sameSnapshotProven: false, detailsFetched: false, csvGenerated: false };
}
