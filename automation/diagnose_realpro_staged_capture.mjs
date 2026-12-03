import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const invalid = () => Object.assign(new Error("Invalid diagnostic input"), { code: "DIAG_INPUT_INVALID" });
const integer = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const timestamp = value => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const signature = page => JSON.stringify([page.pageNumber, page.url, page.roomIds, page.roomCount,
  page.roomRowCount, page.roomAnchorCount, page.summaryRooms, page.listSort]);

// Local files only: no capture process, network calls, data writes or adoption.
export async function diagnoseStagedCapture(stageDirectory) {
  const directory = path.resolve(stageDirectory);
  if (!/^realpro-recapture-[A-Za-z0-9-]+$/.test(path.basename(directory))) throw invalid();
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw invalid();
  const files = (await fs.readdir(directory)).sort();
  if (files.length > 10000) throw invalid();
  const hashes = new Map(), batches = [];
  let savedReport, candidate;
  for (const name of files) {
    const file = path.join(directory, name);
    const entry = await fs.lstat(file);
    if (!entry.isFile() || entry.isSymbolicLink()) throw invalid();
    const bytes = await fs.readFile(file);
    hashes.set(name, digest(bytes));
    if (name === "report.json" || name === "candidate.json" || /^batch-[1-9][0-9]*\.json$/.test(name)) {
      let data;
      try { data = JSON.parse(bytes.toString("utf8")); } catch { throw invalid(); }
      if (name === "report.json") savedReport = data;
      else if (name === "candidate.json") candidate = data;
      else batches.push({ start: Number(name.match(/[0-9]+/)[0]), data });
    }
  }
  const expected = integer(savedReport?.expectedPages);
  const pages = candidate?.realpro?.pageCaptures;
  const rooms = candidate?.realpro?.rooms;
  if (!expected || expected > 10000 || !Array.isArray(pages) || !Array.isArray(rooms)) throw invalid();
  const pageNumbers = new Set(), duplicatePages = new Set(), invalidPages = new Set();
  const idOccurrences = new Map(), candidateIds = new Set();
  let pageRows = 0, rowMismatchPages = 0, roomsWithoutId = 0;
  for (const room of rooms) {
    const id = String(room?.realproRoomId || room?.roomId || "").trim();
    if (id) candidateIds.add(id); else roomsWithoutId++;
  }
  const totals = new Set();
  for (const page of pages) {
    const n = integer(page?.pageNumber), count = integer(page?.roomCount);
    if (!n || n > expected) invalidPages.add(n);
    else {
      if (pageNumbers.has(n)) duplicatePages.add(n);
      pageNumbers.add(n);
    }
    const ids = Array.isArray(page?.roomIds) ? page.roomIds.map(id => String(id).trim()) : [];
    pageRows += count || 0;
    if (count !== ids.length || integer(page?.roomRowCount) !== count || integer(page?.roomAnchorCount) !== count
      || ids.some(id => !id || !candidateIds.has(id))) rowMismatchPages++;
    for (const id of ids.filter(Boolean)) idOccurrences.set(id, (idOccurrences.get(id) || 0) + 1);
    totals.add(integer(page?.summaryRooms));
  }
  const ordered = [...pages].sort((a,b) => Number(a.pageNumber) - Number(b.pageNumber));
  const totalRanges = [];
  for (const page of ordered) {
    const n = integer(page.pageNumber), total = integer(page.summaryRooms);
    const prior = totalRanges.at(-1);
    if (prior && prior.total === total && prior.toPage + 1 === n) prior.toPage = n;
    else totalRanges.push({ fromPage: n, toPage: n, total });
  }
  const batchPages = new Map(), batchSummaries = [], buildings = new Set();
  let batchOverlapPages = 0;
  for (const batch of batches.sort((a,b) => a.start - b.start)) {
    const bp = batch.data?.realpro?.pageCaptures;
    if (!Array.isArray(bp)) throw invalid();
    for (const page of bp) {
      if (batchPages.has(page.pageNumber)) batchOverlapPages++;
      batchPages.set(page.pageNumber, signature(page));
    }
    const rawText = String(batch.data?.realpro?.rawText || "").normalize("NFKC");
    for (const match of rawText.matchAll(/([0-9,]+)\s*棟\s*([0-9,]+)\s*戸/g)) {
      buildings.add(Number(match[1].replaceAll(",", "")));
    }
    batchSummaries.push({ startPage: batch.start,
      pages: bp.length,
      totals: [...new Set(bp.map(p => integer(p.summaryRooms)))].sort((a,b) => a-b),
      batchCapturedAt: timestamp(batch.data?.meta?.realproCapturedAt || batch.data?.capturedAt),
    });
  }
  const missingPages = Array.from({length:expected},(_,i)=>i+1).filter(n=>!pageNumbers.has(n));
  const candidateBatchMismatchPages = pages.filter(p=>batchPages.get(p.pageNumber) !== signature(p)).map(p=>integer(p.pageNumber));
  const batchPagesNotInCandidate = [...batchPages.keys()].filter(n=>!pageNumbers.has(n)).map(integer);
  const lastTotal = integer(pages.find(p => p.pageNumber === expected)?.summaryRooms);
  const difference = lastTotal === null ? null : lastTotal - candidateIds.size;
  const displayedTotals = [...totals].sort((a,b)=>a-b);
  const duplicateRoomIds = [...idOccurrences.values()].filter(n=>n>1).length;
  const reasons = [];
  if (missingPages.length) reasons.push("MISSING_PAGES");
  if (invalidPages.size || duplicatePages.size) reasons.push("INVALID_PAGES");
  if (rowMismatchPages || roomsWithoutId || candidateIds.size !== rooms.length || [...candidateIds].some(id=>!idOccurrences.has(id))) reasons.push("ROW_ID_MISMATCH");
  if (duplicateRoomIds) reasons.push("DUPLICATE_ROOM_IDS");
  if (displayedTotals.length > 1) reasons.push("DISPLAY_TOTAL_CHANGED");
  if (displayedTotals.some(total=>!total)) reasons.push("UNKNOWN_DISPLAY_TOTAL");
  if (lastTotal === null || difference !== 0) reasons.push("DISPLAY_COUNT_MISMATCH");
  if (candidateBatchMismatchPages.length || batchPagesNotInCandidate.length || batchOverlapPages) reasons.push("BATCH_CANDIDATE_MISMATCH");
  let unchanged = JSON.stringify(files) === JSON.stringify((await fs.readdir(directory)).sort());
  for (const [name, hash] of hashes) {
    const current = await fs.readFile(path.join(directory,name)).catch(()=>null);
    if (!current || digest(current)!==hash) unchanged=false;
  }
  if (!unchanged) reasons.push("INPUT_CHANGED_DURING_DIAGNOSIS");
  return {
    schemaVersion: 1, diagnosticType: "local-staged-capture-audit", aggregateOnly: true,
    filesInspected: files.length, filesUnchanged: unchanged,
    expectedPages: expected, capturedPages: pageNumbers.size, missingPages,
    invalidPageCount: invalidPages.size, duplicatePageCount: duplicatePages.size,
    pageRows, candidateRooms: rooms.length, candidateUniqueRooms: candidateIds.size,
    pageUniqueRoomIds: idOccurrences.size, duplicateRoomIdCount: duplicateRoomIds, rowMismatchPages,
    displayedTotals, finalDisplayedTotal: lastTotal, differenceToSavedUniqueCount: difference,
    missingRoomCount: null, missingRoomsIdentified: false,
    displayedBuildingTotals: [...buildings].sort((a,b)=>a-b),
    totalRangesByPageNumber: totalRanges,
    batchObservations: batchSummaries,
    candidateBatchMismatchPages, batchPagesNotInCandidate, batchOverlapPages,
    chronologicalPageOrderVerified: false, timeMeaning: "batch-capture-time-not-per-page-response-time",
    providerSnapshotProof: "not-recorded", adoptionAllowed: false, reasonCodes: reasons,
  };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const index = process.argv.indexOf("--stage");
  try {
    if (index < 0 || !process.argv[index+1]) throw invalid();
    const result = await diagnoseStagedCapture(process.argv[index+1]);
    console.log(JSON.stringify(result,null,2));
    if (!result.filesUnchanged) process.exitCode=1;
  } catch {
    console.error("DIAG_INPUT_INVALID: no capture or adoption was started; input files were not written.");
    process.exitCode=1;
  }
}
