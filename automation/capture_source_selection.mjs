import fs from "node:fs/promises";
import path from "node:path";

function invalidSelection() {
  return Object.assign(new Error("Adopted capture source cannot be verified; no legacy fallback"), { code: "CAPTURE_SOURCE_INVALID" });
}

async function hasAdoptionHistory(dataDir) {
  return fs.stat(path.join(dataDir, "realpro-adoption-transaction.json")).then(() => true).catch(error => {
    if (error.code === "ENOENT") return false;
    throw error;
  });
}

// Selection lives inside the existing master transaction, not a third mutable file.
export async function readSelectedCapture(dataDir, purpose = "display") {
  let master = null;
  try { master = JSON.parse(await fs.readFile(path.join(dataDir, "chrome_capture.json"), "utf8")); }
  catch (error) {
    const hasHistory = await hasAdoptionHistory(dataDir);
    if (hasHistory) throw invalidSelection();
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  if ((!master || !Array.isArray(master.realpro?.rooms)) && await hasAdoptionHistory(dataDir)) throw invalidSelection();
  const adoption = master?.meta?.stagedAdoption;
  if (adoption) {
    const session = adoption.searchSessionId;
    if (adoption.captureSource !== "chrome_capture.json" || !/^adopted-[a-f0-9-]+$/.test(session || "")
      || session !== master.meta.realproSearchSessionId || session !== master.realpro?.chunkMeta?.searchSessionId
      || !master.realpro.rooms.length) throw invalidSelection();
    return { filename: "data/chrome_capture.json", data: master, selectionReason: "approved-adoption" };
  }

  // Without an adoption marker, use the same timestamp rule for display and merge.
  const captures = [];
  for (const filename of ["extension_capture.json", "chrome_capture.json", ...(purpose === "display" ? ["capture.json"] : [])]) {
    try {
      const data = filename === "chrome_capture.json" && master ? master
        : JSON.parse(await fs.readFile(path.join(dataDir, filename), "utf8"));
      const value = Date.parse(data?.capturedAt ?? data?.meta?.capturedAt ?? "");
      captures.push({ filename: `data/${filename}`, data, capturedAtMs: Number.isFinite(value) ? value : 0 });
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  captures.sort((a, b) => b.capturedAtMs - a.capturedAtMs);
  if (captures.length) {
    const { filename, data } = captures[0];
    return { filename, data, selectionReason: "legacy-selection" };
  }
  if (purpose === "merge") return { filename: "data/chrome_capture.json", data: {}, selectionReason: "empty" };
  throw Object.assign(new Error("No saved capture available"), { code: "ENOENT" });
}
