import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { appendLoopTestHistory, buildLoopTestReport, readLoopTestHistory } from "./loop_test.mjs";
import { readDetailCoverageStatus } from "./detail_coverage.mjs";
import { detailSnapshotDelta, detailSnapshotRevision } from "./detail_snapshot.mjs";
import { stageRealproCapture } from "./realpro_staged_capture.mjs";
import { validationRequestAllowed } from "./realpro_validation_mode.mjs";
import { createCaptureJobs } from "./realpro_capture_jobs.mjs";
import RealproCandidatePolicy from "../src/realpro_candidate_policy.cjs";
import { readSelectedCapture } from "./capture_source_selection.mjs";
import { reviewRealproAdoption, adoptRealproCapture, adoptionRecoveryRequired, recoverRealproAdoption, readAdoptionStatus } from "./realpro_adoption.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC_DIR = path.join(ROOT, "src");
const DATA_DIR = path.join(ROOT, "data");
const DOCS_DIR = path.join(ROOT, "docs");
const EXPORTS_DIR = path.join(ROOT, "exports");
const BACKUPS_DIR = path.join(ROOT, "backups");
const VERSION_FILE = path.join(ROOT, "app-version.json");
const UPDATE_MANIFEST_FILE = path.join(ROOT, "updates", "update-manifest.json");
const UPDATE_SETTINGS_FILE = path.join(ROOT, "updates", "update-settings.json");
const UPDATE_DOWNLOADS_DIR = path.join(ROOT, "updates", "downloads");
const UPDATE_STAGING_DIR = path.join(ROOT, "updates", "staged");
const UPDATE_INSTALL_RESULT_FILE = path.join(UPDATE_STAGING_DIR, "last-windows-install.json");
const EXTENSION_CAPTURE_FILE = path.join(DATA_DIR, "extension_capture.json");
const MANUAL_DETAIL_REVIEWS_FILE = path.join(DATA_DIR, "manual_detail_reviews.json");
const REALPRO_LIST_SORT = "addr:asc";
const REALPRO_ROOM_COUNT_TOLERANCE = 1;
const captureJobs = createCaptureJobs({ dataDir: DATA_DIR, writeJson: writeJsonAtomically,
  execute: options => withCaptureMutation("リアプロ別保存先への再取得", () => executeStagedCapture(options)),
});
const UPDATE_MANIFEST_URL = process.env.UPDATE_MANIFEST_URL || "";
const REQUESTED_PORT = Number(process.env.PORT ?? 8765);
const PORT_WAS_EXPLICIT = Boolean(process.env.PORT);
let PORT = REQUESTED_PORT;
const UPDATE_BACKUP_SKIP_DIRS = new Set([
  ".git",
  ".idea",
  ".vscode",
  "__pycache__",
  "backups",
  "data",
  "dist",
  "downloads",
  "exports",
  "node_modules",
  "outputs",
  "staged"
]);
const UPDATE_BACKUP_SKIP_FILES = new Set([
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini"
]);
const UPDATE_APPLY_SKIP_DIRS = new Set([
  ".git",
  "__pycache__",
  "backups",
  "data",
  "dist",
  "downloads",
  "exports",
  "node_modules",
  "outputs",
  "staged"
]);
const UPDATE_APPLY_SKIP_FILES = new Set([
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini"
]);
const REQUIRED_FILES = [
  "src/index.html",
  "src/app.js",
  "src/styles.css",
  "automation/server.mjs",
  "automation/chrome_bridge.mjs",
  "automation/test_chrome_bridge.mjs",
  "automation/env_check.mjs",
  "automation/node_runner.command",
  "automation/verify_sample.mjs",
  "automation/verify_update_flow.mjs",
  "automation/loop_test.mjs",
  "automation/verify_windows.ps1",
  "automation/build_windows_installer_source.mjs",
  "automation/build_release_package.mjs",
  "automation/build_update_server_public.mjs",
  "automation/finalize_release_manifest.mjs",
  "automation/set_update_manifest_url.mjs",
  "app-version.json",
  "data/verification_sample.json",
  "data/verification_rules.json",
  "README.md",
  "docs/setup.md",
  "docs/spec.md",
  "docs/automation.md",
  "docs/hybrid-saas-spec.md",
  "docs/verification.md",
  "docs/windows_installer.md",
  "updates/update-manifest.json",
  "updates/update-settings.json",
  "UPDATE_FLOW_CHECK_WINDOWS.bat",
  "BUILD_RELEASE_PACKAGE.bat",
  "BUILD_UPDATE_SERVER_PUBLIC.bat",
  "FINALIZE_RELEASE_MANIFEST.bat",
  "SET_UPDATE_SERVER_URL.bat",
];

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

let captureProgress = createCaptureProgress();
let activeESeikatsuCacheCapture = null;
let activeCaptureMutation = "";

async function withCaptureMutation(label, action) {
  if (activeCaptureMutation) {
    const error = new Error(`${activeCaptureMutation}を実行中です。終了後に再試行してください。`);
    error.statusCode = 409;
    throw error;
  }
  activeCaptureMutation = label;
  try {
    return await action();
  } finally {
    activeCaptureMutation = "";
  }
}

async function writeJsonAtomically(filePath, data) {
  const temporary = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  try {
    const file = await fs.open(temporary, "wx");
    try {
      await file.writeFile(`${JSON.stringify(data, null, 2)}\n`, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await fs.rename(temporary, filePath);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

function createCaptureProgress(overrides = {}) {
  return {
    status: "idle",
    phase: "idle",
    label: "待機中",
    startedAt: "",
    updatedAt: new Date().toISOString(),
    startPage: 1,
    currentPage: 0,
    totalPages: 0,
    rooms: 0,
    realproRooms: 0,
    eSeikatsuRows: 0,
    eSeikatsuCurrentPage: 0,
    eSeikatsuTotalPages: 0,
    currentDetails: 0,
    totalDetails: 0,
    judged: 0,
    candidates: 0,
    message: "",
    ...overrides,
  };
}

function beginCaptureProgress(overrides = {}) {
  captureProgress = createCaptureProgress({
    status: "running",
    startedAt: new Date().toISOString(),
    ...overrides,
  });
}

function updateCaptureProgressFromOutput(text = "") {
  for (const line of String(text).split(/\r?\n/).map((value) => value.trim()).filter(Boolean)) {
    const list = line.match(/リアプロ一覧取得:\s*(\d+)\/(\d+)ページ(?:\s*\/\s*(\d+)戸)?/);
    if (list) {
      captureProgress.phase = "list";
      captureProgress.label = "リアプロ一覧を取得中";
      captureProgress.currentPage = Number(list[1]);
      captureProgress.totalPages = Number(list[2]);
      captureProgress.rooms = Number(list[3] || captureProgress.rooms || 0);
      captureProgress.realproRooms = Number(list[3] || captureProgress.realproRooms || 0);
      captureProgress.message = `${list[1]} / ${list[2]}ページを取得`;
    }
    if (/処理段階:\s*リアプロ一覧と詳細を取得中/.test(line)) {
      captureProgress.phase = "list";
      captureProgress.label = "リアプロ一覧を取得中";
      captureProgress.message = "リアプロの検索結果を読み込んでいます";
    }
    const details = line.match(/リアプロ詳細(?:再)?確認:\s*(\d+)\/(\d+)件/);
    if (details) {
      captureProgress.phase = "details";
      captureProgress.label = "候補の詳細を確認中";
      captureProgress.currentDetails = Number(details[1]);
      captureProgress.totalDetails = Number(details[2]);
      captureProgress.rooms = Math.max(
        Number(captureProgress.rooms || 0),
        Number(details[2] || 0),
      );
      captureProgress.realproRooms = Math.max(
        Number(captureProgress.realproRooms || 0),
        Number(details[2] || 0),
      );
      captureProgress.judged = Number(details[1]);
      captureProgress.message = `${details[1]} / ${details[2]}戸を判定`;
    }
    const candidates = line.match(/候補判定:\s*(\d+)\/(\d+)件\s*\/\s*候補(\d+)件/);
    if (candidates) {
      captureProgress.phase = "details";
      captureProgress.currentDetails = Number(candidates[1]);
      captureProgress.totalDetails = Number(candidates[2]);
      captureProgress.rooms = Math.max(
        Number(captureProgress.rooms || 0),
        Number(candidates[2] || 0),
      );
      captureProgress.realproRooms = Math.max(
        Number(captureProgress.realproRooms || 0),
        Number(candidates[2] || 0),
      );
      captureProgress.judged = Number(candidates[1]);
      captureProgress.candidates = Number(candidates[3]);
      captureProgress.message = `${candidates[1]} / ${candidates[2]}戸を判定、候補${candidates[3]}件`;
    }
    if (/処理段階:\s*開いているリアプロ詳細タブを確認中/.test(line)) {
      captureProgress.phase = "details";
      captureProgress.label = "リアプロ詳細タブを確認中";
      captureProgress.currentDetails = captureProgress.totalDetails || captureProgress.currentDetails;
      captureProgress.judged = captureProgress.totalDetails || captureProgress.judged;
      captureProgress.message = "開いている詳細タブの情報を確認しています";
    }
    if (/処理段階:\s*いい生活の掲載情報を確認中/.test(line)) {
      captureProgress.phase = "compare";
      captureProgress.label = "いい生活掲載情報を確認中";
      captureProgress.currentPage = 0;
      captureProgress.totalPages = Math.max(1, Number(captureProgress.totalPages || 1));
      captureProgress.message = "いい生活の掲載情報を読み込み、全件キャッシュと照合します";
    }
    const eSeikatsu = line.match(/いい生活全件取得:\s*(\d+)\/(\d+)ページ(?:\s*\/\s*(\d+)件)?/);
    if (eSeikatsu) {
      captureProgress.phase = "compare";
      captureProgress.label = "いい生活全件情報を取得中";
      captureProgress.currentPage = Number(eSeikatsu[1]);
      captureProgress.totalPages = Number(eSeikatsu[2]);
      captureProgress.eSeikatsuCurrentPage = Number(eSeikatsu[1]);
      captureProgress.eSeikatsuTotalPages = Number(eSeikatsu[2]);
      captureProgress.eSeikatsuRows = Number(eSeikatsu[3] || captureProgress.eSeikatsuRows || 0);
      captureProgress.message = `いい生活 ${eSeikatsu[1]} / ${eSeikatsu[2]}ページを取得、${Number(eSeikatsu[3] || 0)}件`;
    }
    if (/処理段階:\s*取得結果を保存中/.test(line)) {
      captureProgress.phase = "saving";
      captureProgress.label = "取得結果を保存中";
      captureProgress.message = "取得結果を保存して候補リストへ反映しています";
    }
    captureProgress.updatedAt = new Date().toISOString();
  }
}

function applicationCountKnown(room = {}) {
  const value = room.applicationCount;
  if (value === null || value === undefined || value === "") return false;
  const status = String(room.applicationCountStatus || "").trim();
  return !status || status === "API確認" || status === "本文確認";
}

function completeCaptureProgress(data = {}) {
  const rooms = Array.isArray(data?.realpro?.rooms) ? data.realpro.rooms : [];
  const eSeikatsuRows = Array.isArray(data?.eSeikatsu?.rooms) ? data.eSeikatsu.rooms.length : 0;
  const candidates = rooms.filter((room) => (
    room.webAd !== "許可されていません" &&
    room.webAd !== "判定不可" &&
    !/(商談中|審査中|申込あり)/.test(String(room.status || "")) &&
    applicationCountKnown(room) &&
    Number(room.applicationCount) === 0
  )).length;
  captureProgress = {
    ...captureProgress,
    status: "complete",
    phase: "complete",
    label: "候補判定が完了",
    rooms: rooms.length || captureProgress.rooms,
    realproRooms: rooms.length || captureProgress.realproRooms || captureProgress.rooms,
    eSeikatsuRows: eSeikatsuRows || captureProgress.eSeikatsuRows,
    eSeikatsuCurrentPage: captureProgress.eSeikatsuTotalPages || captureProgress.eSeikatsuCurrentPage,
    currentPage: captureProgress.totalPages || captureProgress.currentPage,
    currentDetails: captureProgress.totalDetails || captureProgress.currentDetails,
    judged: rooms.length,
    candidates,
    message: `${rooms.length}戸の取得が完了`,
    updatedAt: new Date().toISOString(),
  };
}

function failCaptureProgress(error = "") {
  captureProgress = {
    ...captureProgress,
    status: "error",
    failedPhase: captureProgress.phase,
    phase: "error",
    label: "取得に失敗",
    message: String(error).trim().split(/\r?\n/).at(-1)?.slice(0, 300) || "取得に失敗しました",
    updatedAt: new Date().toISOString(),
  };
}

function parseLastJsonLine(output = "") {
  const jsonLine = String(output).trim().split(/\n+/).reverse().find((line) => line.trim().startsWith("{"));
  return JSON.parse(jsonLine || "{}");
}

function currentCaptureProgress() {
  const startedAt = captureProgress.startedAt ? new Date(captureProgress.startedAt).getTime() : 0;
  const elapsedMs = startedAt ? Math.max(Date.now() - startedAt, 0) : 0;
  const current = captureProgress.phase === "details"
    ? captureProgress.currentDetails
    : captureProgress.currentPage;
  const total = captureProgress.phase === "details"
    ? captureProgress.totalDetails
    : captureProgress.totalPages;
  const remainingMs = current > 0 && total > current
    ? Math.round((elapsedMs / current) * (total - current))
    : 0;
  return { ...captureProgress, elapsedMs, remainingMs };
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
    if ((/^\/api\/realpro-(?:staged-|adopt)/.test(url.pathname) || url.pathname === "/api/latest-capture")
      && ((request.headers.origin && ![`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`].includes(request.headers.origin))
        || request.headers["sec-fetch-site"] === "cross-site")) {
      sendJson(response, 403, { error: "別サイトからの検証・採用操作は許可されません。" });
      return;
    }
    if (await adoptionRecoveryRequired(DATA_DIR)
      && !["/api/status", "/api/capture-progress", "/api/realpro-adoption-status", "/api/realpro-adoption-recover"].includes(url.pathname)) {
      sendJson(response, 423, { code: "ADOPTION_RECOVERY_REQUIRED", error: "採用処理の復元確認が必要です。通常処理は停止しています。" });
      return;
    }
    if (process.env.PROPERTY_LIST_REALPRO_VALIDATION === "1"
      && url.pathname.startsWith("/api/")
      && !validationRequestAllowed(url.pathname, request.method)) {
      sendJson(response, 423, { error: "リアプロ別保存検証モードでは、この処理は実行できません。", code: "REALPRO_VALIDATION_ONLY" });
      return;
    }
    if (request.method === "OPTIONS") {
      sendOptions(response);
      return;
    }
    if (url.pathname === "/api/capture") {
      try {
        const result = await withCaptureMutation("リアプロ取得", () => runChromeCapture(url));
        sendJson(response, 200, result);
      } catch (error) {
        sendJson(response, error.statusCode || 500, {
          error: "Chrome取得に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/realpro-chunk") {
      try {
        const result = await withCaptureMutation("リアプロ一覧取得", () => runRealproChunkCapture(url));
        sendJson(response, 200, result);
      } catch (error) {
        sendJson(response, error.statusCode || 500, {
          error: "リアプロ分割取得に失敗しました。",
          detail: error.message,
          savedCheckpoint: error.savedCheckpoint === true,
        });
      }
      return;
    }

    if (url.pathname === "/api/realpro-staged-recapture" && request.method === "POST") {
      try {
        const body = await readJsonBody(request, 1_000_000);
        if (body.confirmation !== "capture-to-separate-folder") {
          sendJson(response, 400, { error: "別保存先への全ページ取得の明示確認が必要です。" });
          return;
        }
        const result = await captureJobs.start({ jobId: String(body.jobId || ""),
          expectedPages: body.expectedPages, criteriaJson: String(body.criteriaJson || "") });
        sendJson(response, 202, result);
      } catch (error) {
        if (!activeCaptureMutation) failCaptureProgress("別保存先への再取得を停止しました。保存済み原本と診断結果を確認してください。");
        sendJson(response, error.statusCode || 500, { error: "別保存先への再取得を停止しました。原本への自動採用は行いません。" });
      }
      return;
    }

    if (url.pathname === "/api/realpro-staged-status" && request.method === "GET") {
      try { sendJson(response, 200, await captureJobs.read(url.searchParams.get("jobId") || "")); }
      catch { sendJson(response, 404, { error: "作業IDを確認できません。再取得は開始していません。" }); }
      return;
    }

    if (url.pathname === "/api/realpro-adoption-review" && request.method === "GET") {
      try {
        const review = await reviewRealproAdoption({ dataDir: DATA_DIR, attempt: url.searchParams.get("attempt") || "", mode:url.searchParams.get("mode") || "full-list",
          validate: (data, expected) => summarizeRepairData(data, expected, data, () => null) });
        sendJson(response, 200, review.public);
      } catch (error) {
        const reasons = {
          ADOPTION_RECOVERY_REQUIRED: "採用処理の復元確認が必要です。",
          ADOPTION_EXTENSION_UNSAFE: "拡張データを安全に保持できるか確認が必要です。",
          ADOPTION_NOT_REVIEWABLE: "別保存候補の完了状態を確認できません。",
          ADOPTION_STALE_LIST: "別保存候補が当日の一覧ではありません。",
          ADOPTION_RECONCILIATION_FAILED: "候補の件数・ページ・重複の照合を通過しませんでした。",
          ADOPTION_ORIGINAL_CHANGED: "取得時の退避と現在の原本が一致しません。",
          ADOPTION_CRITERIA_MISMATCH: "検索条件が一致しません。",
        };
        const code = Object.hasOwn(reasons, error.code) ? error.code : "ADOPTION_REVIEW_FAILED";
        sendJson(response, 409, { error: "採用前点検を通過しませんでした。原本は変更していません。", code,
          detail: reasons[code] || "必要な保存ファイル・形式を確認してください。" });
      }
      return;
    }

    if (url.pathname === "/api/latest-capture" && request.method === "GET") {
      try { sendJson(response, 200, await readSelectedCapture(DATA_DIR)); }
      catch (error) { sendJson(response, error.code === "ENOENT" ? 404 : 409, { code: error.code === "CAPTURE_SOURCE_INVALID" ? error.code : "CAPTURE_READ_FAILED",
        error: "保存一覧の読み込み先を確認できません。旧データへの自動切替は行いません。" }); }
      return;
    }

    if (url.pathname === "/api/realpro-adoption-status" && request.method === "GET") {
      sendJson(response, 200, await readAdoptionStatus(DATA_DIR));
      return;
    }

    if (url.pathname === "/api/realpro-adopt" && request.method === "POST") {
      try {
        if (process.env.PROPERTY_LIST_REALPRO_VALIDATION !== "1") throw new Error("Validation mode required");
        const body = await readJsonBody(request, 1_000_000);
        const result = await withCaptureMutation("検証済み一覧の承認採用", async () => {
          beginCaptureProgress({ phase: "adoption", label: "検証済み一覧を承認採用中" });
          return adoptRealproCapture({
            dataDir: DATA_DIR, attempt: String(body.attempt || ""), approvalToken: String(body.approvalToken || ""),
            acknowledgement: body.acknowledgement, mode:body.mode || "full-list", writeJson: writeJsonAtomically,
            validate: (data, expected) => summarizeRepairData(data, expected, data, () => null),
          });
        });
        captureProgress = { ...captureProgress, status: "incomplete", message: "一覧のみ採用しました。詳細確認・CSV出力は未実施です。" };
        sendJson(response, 200, result);
      } catch { if (!activeCaptureMutation) failCaptureProgress("一覧の採用を停止しました。復元記録を確認してください。"); sendJson(response, 409, { error: "一覧の採用を停止しました。復元状態と原本を確認してください。" }); }
      return;
    }

    if (url.pathname === "/api/realpro-adoption-recover" && request.method === "POST") {
      try {
        const body = await readJsonBody(request, 1_000_000);
        if (body.confirmation !== "restore-adoption-backup") throw new Error("Confirmation required");
        const result = await withCaptureMutation("採用前原本の復元", () => {
          beginCaptureProgress({ phase: "recovery", label: "採用前原本を復元中" });
          return recoverRealproAdoption({ dataDir: DATA_DIR, writeJson: writeJsonAtomically });
        });
        captureProgress = { ...captureProgress, status: "incomplete", message: "復元状態を確認してください。追加取得・出力は行いません。" };
        sendJson(response, 200, result);
      } catch { if (!activeCaptureMutation) failCaptureProgress("復元を停止しました。外部変更を確認してください。"); sendJson(response, 409, { error: "自動上書きできません。復元記録と外部変更を確認してください。" }); }
      return;
    }

    if (url.pathname === "/api/realpro-boundary-repair" && request.method === "POST") {
      try {
        const body = await readJsonBody(request, 1_000_000);
        const repairUrl = new URL(url);
        repairUrl.searchParams.set("criteriaJson", String(body.criteriaJson || ""));
        const result = await withCaptureMutation("リアプロ境界再確認", async () =>
          repairRealproBoundaries(await readCurrentCaptureData(), repairUrl));
        sendJson(response, 200, result);
      } catch (error) {
        failCaptureProgress(error.message);
        sendJson(response, error.statusCode || 500, { error: "境界再確認を停止しました。", detail: error.message, code: error.code });
      }
      return;
    }

    if (url.pathname === "/api/realpro-detail-retry") {
      try {
        const result = await withCaptureMutation("リアプロ詳細確認", retryRealproDetails);
        sendJson(response, 200, result);
      } catch (error) {
        sendJson(response, error.statusCode || 500, {
          error: "リアプロ詳細未確認の再取得に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/realpro-detail-targets") {
      try {
        const body = await readJsonBody(request, 1_000_000);
        const result = await withCaptureMutation("リアプロ詳細確認", () => retryRealproDetailTargets(body.roomIds, body.skippedRoomIds, body.detailBaseRevision));
        sendJson(response, 200, result);
      } catch (error) {
        sendJson(response, error.statusCode || 500, {
          error: "リアプロ対象詳細の取得に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/eseikatsu-cache") {
      try {
        const result = await withCaptureMutation("いい生活リスト更新", () => runESeikatsuCacheCapture(url));
        sendJson(response, 200, result);
      } catch (error) {
        sendJson(response, error.statusCode || 500, {
          error: "いい生活全件キャッシュ更新に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/merge-eseikatsu-cache") {
      try {
        sendJson(response, 200, await withCaptureMutation("いい生活リスト反映", mergeLatestCaptureWithESeikatsuCache));
      } catch (error) {
        sendJson(response, error.statusCode || 500, {
          error: "いい生活全件キャッシュの反映に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/extension/status") {
      sendJson(response, 200, await buildExtensionStatus());
      return;
    }

    if (url.pathname === "/api/extension/realpro-capture") {
      try {
        const body = await readJsonBody(request, 30_000_000);
        sendJson(response, 200, await withCaptureMutation("リアプロデータ保存", () => saveExtensionRealproCapture(body)));
      } catch (error) {
        if (error.statusCode !== 409) failCaptureProgress(error.message);
        sendJson(response, error.statusCode || 500, {
          error: "Chrome拡張のリアプロ取得保存に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/status") {
      sendJson(response, 200, await buildServerStatus());
      return;
    }
    if (url.pathname === "/api/bridge-recovery-notice") {
      let notice = null;
      try {
        const raw = JSON.parse((await fs.readFile(path.join(DATA_DIR, "bridge-recovery-notice.json"), "utf8")).replace(/^\uFEFF/, ""));
        if (/^[a-f0-9]{32}$/.test(raw.id) && ["recovering", "recovered", "failed"].includes(raw.state)
            && Number.isFinite(Date.parse(raw.at))) {
          notice = { id: raw.id, state: raw.state, at: raw.at };
        }
      } catch {}
      sendJson(response, 200, { notice });
      return;
    }

    if (url.pathname === "/api/diagnostics") {
      sendJson(response, 200, await buildLocalDiagnostics());
      return;
    }

    if (url.pathname === "/api/loop-test") {
      try {
        sendJson(response, 200, await runLoopTest(url));
      } catch (error) {
        sendJson(response, 500, {
          error: "PC接続ループテストに失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/loop-test-history") {
      sendJson(response, 200, {
        ok: true,
        history: await readLoopTestHistory(ROOT),
      });
      return;
    }

    if (url.pathname === "/api/app-version") {
      sendJson(response, 200, await readAppVersion());
      return;
    }

    if (url.pathname === "/api/update-check") {
      sendJson(response, 200, await buildUpdateCheck());
      return;
    }

    if (url.pathname === "/api/update-backups") {
      try {
        sendJson(response, 200, await listUpdateBackups());
      } catch (error) {
        sendJson(response, 500, {
          error: "更新バックアップ一覧の取得に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/update-backup") {
      try {
        const body = await readJsonBody(request, 1_000_000);
        sendJson(response, 200, await createUpdateBackup(body));
      } catch (error) {
        sendJson(response, 500, {
          error: "更新前バックアップに失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/update-restore") {
      try {
        const body = await readJsonBody(request, 1_000_000);
        sendJson(response, 200, await restoreUpdateBackup(body));
      } catch (error) {
        sendJson(response, 500, {
          error: "更新バックアップからの復元に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/update-prepare") {
      try {
        const body = await readJsonBody(request, 1_000_000);
        sendJson(response, 200, await prepareUpdatePackage(body));
      } catch (error) {
        sendJson(response, 500, {
          error: "更新ファイルの準備に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/update-prepared" && request.method === "GET") {
      try {
        sendJson(response, 200, await readPreparedUpdateStatus());
      } catch (error) {
        sendJson(response, 500, {
          error: "保存済み更新ファイルの確認に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/update-install" && request.method === "POST") {
      try {
        const body = await readJsonBody(request, 1_000_000);
        sendJson(response, 200, await launchPreparedWindowsInstaller(body));
      } catch (error) {
        sendJson(response, 500, {
          error: "Windows更新の開始に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/update-install-result" && request.method === "GET") {
      sendJson(response, 200, await readWindowsInstallResult());
      return;
    }

    if (url.pathname === "/api/update-open-downloads" && request.method === "POST") {
      try {
        sendJson(response, 200, await openUpdateDownloadsFolder());
      } catch (error) {
        sendJson(response, 500, {
          error: "更新ファイルの保存先を開けませんでした。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/update-apply") {
      try {
        const body = await readJsonBody(request, 1_000_000);
        sendJson(response, 200, await applyPreparedUpdate(body));
      } catch (error) {
        sendJson(response, 500, {
          error: "更新ファイルの適用に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/capture-progress") {
      sendJson(response, 200, currentCaptureProgress());
      return;
    }

    if (url.pathname === "/api/manual-detail-reviews" && request.method === "GET") {
      sendJson(response, 200, await readManualDetailReviews());
      return;
    }

    if (url.pathname === "/api/manual-detail-reviews" && request.method === "POST") {
      try {
        const body = await readJsonBody(request);
        sendJson(response, 200, await saveManualDetailReview(body));
      } catch (error) {
        sendJson(response, 400, { error: "手動確認の保存に失敗しました。", detail: error.message });
      }
      return;
    }

    if (url.pathname === "/api/save-csv") {
      try {
        // 大規模な全件CSVはJSON化で15MBを超えるため、十分な余裕を持たせる。
        const body = await readJsonBody(request, 50_000_000);
        sendJson(response, 200, await saveCsvExport(body));
      } catch (error) {
        sendJson(response, 500, {
          error: "CSV保存に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/exports") {
      try {
        sendJson(response, 200, await listCsvExports());
      } catch (error) {
        sendJson(response, 500, {
          error: "CSV保存一覧の取得に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/chrome-tabs") {
      try {
        sendJson(response, 200, await buildChromeTabStatus());
      } catch (error) {
        sendJson(response, 500, {
          error: "Chromeタブ確認に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/open-realpro") {
      try {
        sendJson(response, 200, await openRealproInDedicatedChrome());
      } catch (error) {
        sendJson(response, 500, {
          error: "専用Chromeでリアプロを開けませんでした。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/open-service") {
      try {
        sendJson(response, 200, await openServiceInDedicatedChrome(url.searchParams.get("service")));
      } catch (error) {
        sendJson(response, 500, {
          error: "専用Chromeのサービス画面を開けませんでした。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/reload-service") {
      try {
        sendJson(response, 200, await reloadServiceInDedicatedChrome(url.searchParams.get("service")));
      } catch (error) {
        sendJson(response, 500, {
          error: "専用Chromeのサービス画面を再読み込みできませんでした。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/eseikatsu-total") {
      try {
        sendJson(response, 200, await buildESeikatsuTotalStatus(url));
      } catch (error) {
        // The total-tab check runs before cache capture starts, so record its
        // failure here instead of leaving the previous progress timestamp.
        failCaptureProgress(error.message);
        sendJson(response, 500, {
          error: "いい生活全体確認に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    if (url.pathname === "/api/realpro-conditions") {
      try {
        const body = await readJsonBody(request);
        sendJson(response, 200, await applyRealproConditions(body));
      } catch (error) {
        sendJson(response, ["REQUIRED_CHROME_TABS", "REALPRO_LOGIN_REQUIRED"].includes(error?.code) ? 409 : 500, {
          error: "リアプロ検索条件の反映に失敗しました。",
          detail: error.message,
        });
      }
      return;
    }

    const filePath = resolveFilePath(url.pathname);
    const body = await fs.readFile(filePath);
    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(filePath)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
    });
    response.end(body);
  } catch (error) {
    const status = error.code === "ENOENT" ? 404 : 500;
    response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
    response.end(status === 404 ? "Not found" : "Server error");
  }
});
server.requestTimeout = 20 * 60_000;
server.timeout = 20 * 60_000;

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...corsHeaders(),
  });
  response.end(JSON.stringify(body));
}

function sendOptions(response) {
  response.writeHead(204, corsHeaders());
  response.end();
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function readJsonBody(request, maxBytes = 100_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    let rejected = false;
    request.on("data", (chunk) => {
      if (rejected) return;
      bytes += chunk.length;
      if (bytes > maxBytes) {
        rejected = true;
        reject(new Error("リクエストが大きすぎます。"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (rejected) return;
      const body = Buffer.concat(chunks).toString("utf8");
      if (!body.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("JSONを読み取れませんでした。"));
      }
    });
    request.on("error", reject);
  });
}

async function saveCsvExport(payload = {}) {
  const filename = safeExportFilename(payload.filename || "");
  const csv = String(payload.csv || "");
  if (!filename.endsWith(".csv")) throw new Error("CSVファイル名が不正です。");
  if (!csv.trim()) throw new Error("CSV内容が空です。");
  await fs.mkdir(EXPORTS_DIR, { recursive: true });
  const filePath = path.join(EXPORTS_DIR, filename);
  await fs.writeFile(filePath, csv.startsWith("\uFEFF") ? csv : `\uFEFF${csv}`, "utf8");
  const latestFilename = latestExportFilename(filename);
  if (latestFilename) {
    await fs.copyFile(filePath, path.join(EXPORTS_DIR, latestFilename));
  }
  return {
    filename: `exports/${filename}`,
    latestFilename: latestFilename ? `exports/${latestFilename}` : "",
    bytes: Buffer.byteLength(csv, "utf8"),
  };
}

async function readManualDetailReviews() {
  try {
    const payload = JSON.parse(await fs.readFile(MANUAL_DETAIL_REVIEWS_FILE, "utf8"));
    return {
      schemaVersion: 1,
      updatedAt: String(payload.updatedAt || ""),
      reviews: payload.reviews && typeof payload.reviews === "object" ? payload.reviews : {},
    };
  } catch (error) {
    if (error.code === "ENOENT") return { schemaVersion: 1, updatedAt: "", reviews: {} };
    throw error;
  }
}

async function saveManualDetailReview(payload = {}) {
  const roomId = String(payload.roomId ?? "").trim();
  if (!/^\d{1,32}$/.test(roomId)) throw new Error("リアプロ号室IDが不正です。");
  const state = await readManualDetailReviews();
  const reviews = { ...state.reviews };
  if (payload.clear === true) {
    delete reviews[roomId];
  } else {
    const current = reviews[roomId] && typeof reviews[roomId] === "object" ? reviews[roomId] : {};
    const next = { ...current, roomId };
    if (Object.hasOwn(payload, "webAd")) {
      const webAd = String(payload.webAd ?? "").trim();
      if (!["可", "管理会社に確認", "許可されていません"].includes(webAd)) throw new Error("WEB広告掲載可否が不正です。");
      next.webAd = webAd;
    }
    if (Object.hasOwn(payload, "applicationCount")) {
      const applicationCount = Number(payload.applicationCount);
      if (!Number.isInteger(applicationCount) || applicationCount < 0) throw new Error("申込件数は0以上の整数で指定してください。");
      next.applicationCount = applicationCount;
    }
    if (!next.webAd && !Number.isInteger(next.applicationCount)) throw new Error("保存する確認結果がありません。");
    next.confirmedAt = new Date().toISOString();
    reviews[roomId] = next;
  }
  const updatedAt = new Date().toISOString();
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(MANUAL_DETAIL_REVIEWS_FILE, `${JSON.stringify({ schemaVersion: 1, updatedAt, reviews }, null, 2)}\n`, "utf8");
  return { schemaVersion: 1, updatedAt, reviews };
}

async function buildExtensionStatus() {
  const status = {
    ok: true,
    server: `http://127.0.0.1:${PORT}`,
    extensionCapture: null,
    latestCapture: null,
  };
  try {
    const stats = await fs.stat(EXTENSION_CAPTURE_FILE);
    const payload = JSON.parse(await fs.readFile(EXTENSION_CAPTURE_FILE, "utf8"));
    status.extensionCapture = {
      filename: "data/extension_capture.json",
      updatedAt: stats.mtime.toISOString(),
      source: payload.source || payload.meta?.source || "",
      realproRooms: Array.isArray(payload.realpro?.rooms) ? payload.realpro.rooms.length : 0,
      eSeikatsuRooms: Array.isArray(payload.eSeikatsu?.rooms) ? payload.eSeikatsu.rooms.length : 0,
      capturedAt: payload.capturedAt || "",
    };
  } catch {
    status.extensionCapture = null;
  }

  try {
    const latestPath = path.join(DATA_DIR, "chrome_capture.json");
    const stats = await fs.stat(latestPath);
    const payload = JSON.parse(await fs.readFile(latestPath, "utf8"));
    status.latestCapture = {
      filename: "data/chrome_capture.json",
      updatedAt: stats.mtime.toISOString(),
      source: payload.source || payload.meta?.source || "",
      realproRooms: Array.isArray(payload.realpro?.rooms) ? payload.realpro.rooms.length : 0,
      eSeikatsuRooms: Array.isArray(payload.eSeikatsu?.rooms) ? payload.eSeikatsu.rooms.length : 0,
      capturedAt: payload.capturedAt || "",
    };
  } catch {
    status.latestCapture = null;
  }

  return status;
}

async function saveExtensionRealproCapture(payload = {}) {
  const realproPayload = payload.realpro || payload;
  const rooms = dedupeRooms(Array.isArray(realproPayload.rooms) ? realproPayload.rooms : []);
  if (!rooms.length) throw new Error("リアプロの号室データがありません。リアプロのリスト検索結果画面で実行してください。");

  const pageCaptures = mergePageCaptures(Array.isArray(realproPayload.pageCaptures) ? realproPayload.pageCaptures : []);
  const fallbackPageCapture = {
    pageNumber: 1,
    url: realproPayload.url || "",
    lineCount: 1,
    textLength: 1,
    roomCount: rooms.length,
    stopReason: "extension-capture",
    captureMode: "chrome-extension",
  };
  const normalizedPageCaptures = pageCaptures.length ? pageCaptures : [fallbackPageCapture];
  const rawText = realproPayload.rawText || buildExtensionRealproRawText(realproPayload, rooms, normalizedPageCaptures);
  const capturedAt = payload.capturedAt || new Date().toISOString();
  const data = {
    capturedAt,
    source: "chrome-extension",
    realpro: {
      index: 0,
      title: realproPayload.title || "リアプロ Chrome拡張取得",
      url: realproPayload.url || "",
      rawText,
      rooms,
      pageCaptures: normalizedPageCaptures,
      apiError: realproPayload.apiError || "",
      jsError: "",
      startPage: Number(realproPayload.startPage || 1),
    },
    meta: {
      source: "chrome-extension",
      extensionVersion: payload.extensionVersion || "",
      criteriaJson: normalizeCriteriaJson(payload.criteriaJson || realproPayload.criteriaJson || ""),
      criteriaText: payload.criteriaText || realproPayload.criteriaText || "",
      realproCapturedAt: capturedAt,
      receivedAt: new Date().toISOString(),
    },
  };
  data.realpro.criteriaJson = data.meta.criteriaJson;
  data.realpro.criteriaText = data.meta.criteriaText;

  // 拡張取得の保存はリアプロ結果を先に確定する。古い全件キャッシュの
  // 更新は画面側の照合処理で行い、保存リクエストを長時間ブロックしない。
  const merged = await mergeESeikatsuCache(data, { refreshStale: false });
  let mergedData = merged.data;
  let realproChunkCache = null;
  if (payload.mergeChunk) {
    const requestedPageNumbers = parsePageNumbers(
      Array.isArray(payload.pageNumbers) ? payload.pageNumbers.join(",") : payload.pageNumbers
    );
    const skippedPageNumbers = parsePageNumbers(
      Array.isArray(payload.skippedPageNumbers) ? payload.skippedPageNumbers.join(",") : payload.skippedPageNumbers
    );
    const chunkMerge = await mergeRealproChunk(mergedData, {
      realproStartPage: Number(payload.startPage || realproPayload.startPage || 1),
      realproPages: Number(payload.pages || normalizedPageCaptures.length || 1),
      reset: payload.reset === true || String(payload.reset) === "1",
      requestedPageNumbers: [...requestedPageNumbers, ...skippedPageNumbers].sort((a, b) => a - b),
      capturedPageNumbers: requestedPageNumbers,
      skippedPageNumbers,
    });
    mergedData = chunkMerge.data;
    realproChunkCache = chunkMerge.cacheMeta;
  }
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(EXTENSION_CAPTURE_FILE, `${JSON.stringify(mergedData, null, 2)}\n`, "utf8");
  if (!payload.mergeChunk) {
    await writeJsonAtomically(path.join(DATA_DIR, "chrome_capture.json"), mergedData);
  }
  completeCaptureProgress(mergedData);

  return {
    ok: true,
    filename: "data/chrome_capture.json",
    extensionFilename: "data/extension_capture.json",
    realproRooms: rooms.length,
    realproPages: normalizedPageCaptures.length,
    eSeikatsuRooms: Array.isArray(mergedData.eSeikatsu?.rooms) ? mergedData.eSeikatsu.rooms.length : 0,
    eSeikatsuCache: mergedData.eSeikatsuCache || null,
    realproChunkCache,
    capturedAt,
  };
}

function buildExtensionRealproRawText(realproPayload = {}, rooms = [], pageCaptures = []) {
  const summary = String(realproPayload.summary || pageCaptures.find((page) => page.summary)?.summary || "").trim();
  const pageLines = pageCaptures.map((page) => {
    const count = Number(page.roomCount || 0);
    return `DOM取得戸数 ${count || rooms.length}件`;
  });
  return [summary, ...pageLines].filter(Boolean).join("\n");
}

async function listCsvExports() {
  await fs.mkdir(EXPORTS_DIR, { recursive: true });
  const entries = await fs.readdir(EXPORTS_DIR, { withFileTypes: true });
  const files = await Promise.all(entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".csv"))
    .map(async (entry) => {
      const filePath = path.join(EXPORTS_DIR, entry.name);
      const stats = await fs.stat(filePath);
      return {
        filename: `exports/${entry.name}`,
        bytes: stats.size,
        updatedAt: stats.mtime.toISOString(),
      };
    }));
  files.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  return {
    files: files.slice(0, 20),
    count: files.length,
  };
}

function safeExportFilename(value) {
  const base = path.basename(String(value || "").replace(/[\\/:*?"<>|]/g, "-"));
  return base || "export.csv";
}

function latestExportFilename(filename) {
  if (/^property-candidates-practical-/.test(filename)) return "latest-practical.csv";
  if (/^property-candidates-work-/.test(filename)) return "latest-work.csv";
  if (/^property-candidates-review-/.test(filename)) return "latest-review.csv";
  if (/^property-candidates-all-/.test(filename)) return "latest-all.csv";
  if (/^property-candidates-[0-9]/.test(filename)) return "latest-candidates.csv";
  return "";
}

async function buildServerStatus() {
  const appJs = await fs.readFile(path.join(SRC_DIR, "app.js"), "utf8");
  const appVersion = await readAppVersion();
  const csvSchemaVersion = appJs.match(/CSV_SCHEMA_VERSION\s*=\s*"([^"]+)"/)?.[1] || "";
  const missingFiles = await missingRequiredFiles();
  const docs = await Promise.all([
    fs.access(path.join(ROOT, "README.md")).then(() => true, () => false),
    fs.access(path.join(DOCS_DIR, "spec.md")).then(() => true, () => false),
    fs.access(path.join(DOCS_DIR, "automation.md")).then(() => true, () => false),
    fs.access(path.join(DOCS_DIR, "hybrid-saas-spec.md")).then(() => true, () => false),
    fs.access(path.join(DOCS_DIR, "verification.md")).then(() => true, () => false),
  ]);

  return {
    ok: true,
    port: PORT,
    appVersion,
    realproValidationMode: process.env.PROPERTY_LIST_REALPRO_VALIDATION === "1",
    adoptionRecoveryRequired: await adoptionRecoveryRequired(DATA_DIR),
    csvSchemaVersion,
    docsAvailable: docs.every(Boolean),
    nodeVersion: process.versions.node,
    requiredFilesAvailable: missingFiles.length === 0,
    missingFiles,
    chrome: await chromeStatus(),
    python3: python3Status(),
    chromeBridge: await chromeBridgeStatus(),
    checkedAt: new Date().toISOString(),
  };
}

async function buildLocalDiagnostics() {
  const serverStatus = await buildServerStatus();
  let tabStatus = null;
  if (serverStatus.chromeBridge?.available !== true) {
    tabStatus = {
      ok: false,
      tabs: [],
      error: serverStatus.chromeBridge?.detail || "Chromeブリッジ未接続",
      summary: "専用Chromeブリッジ未接続。専用Chromeを起動してください。",
    };
  } else {
    try {
      tabStatus = await buildChromeTabStatus();
      if (process.platform === 'win32') {
        const response = await fetch('http://127.0.0.1:9223/health', { signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error(`Chrome応答検査 HTTP ${response.status}`);
        const health = await response.json();
        if (health.ok !== true) {
          const failed = (health.checks || []).filter((check) => !check.ok).map((check) => check.host).join(', ');
          throw new Error(`専用Chromeの読み取り応答なし${failed ? ': ' + failed : ''}。タブ表示だけでは接続済みと判定しません。`);
        }
      }
    } catch (error) {
      tabStatus = {
        ok: false,
        tabs: [],
        error: error.message,
        summary: `Chromeタブ確認失敗: ${error.message}`,
      };
    }
  }
  if (tabStatus?.ok !== true && serverStatus.chromeBridge?.available === true) {
    serverStatus.chromeBridge = { available: false, detail: tabStatus.error || 'Chrome応答未確認' };
  }
  return {
    ok: serverStatus.ok && Boolean(tabStatus?.ok),
    checkedAt: new Date().toISOString(),
    server: serverStatus,
    chromeTabs: tabStatus,
    eSeikatsuCache: await readESeikatsuCacheStatus(),
  };
}

async function runLoopTest(url) {
  const scope = String(url.searchParams.get("scope") || "all");
  const diagnostics = await buildLocalDiagnostics();
  const report = buildLoopTestReport({
    serverStatus: diagnostics.server,
    tabStatus: diagnostics.chromeTabs,
    cacheStatus: diagnostics.eSeikatsuCache,
    captureStatus: await readLatestCaptureStatus(),
    updateStatus: await readUpdateFlowVerificationStatus(),
    scope,
  });
  await appendLoopTestHistory(ROOT, report);
  return {
    ok: true,
    report,
    diagnostics,
  };
}

async function readUpdateFlowVerificationStatus() {
  const verificationFile = path.join(DATA_DIR, "update_flow_verification.json");
  try {
    const verification = JSON.parse(await fs.readFile(verificationFile, "utf8"));
    const currentVersion = (await readAppVersion()).version;
    const versionMatches = Boolean(
      currentVersion
      && String(verification.testedVersion || "") === currentVersion
    );
    const passed = verification.passed === true && versionMatches;
    return {
      passed,
      checkedAt: String(verification.checkedAt || ""),
      testedVersion: String(verification.testedVersion || ""),
      detail: passed
        ? `更新フロー確認OK / ${currentVersion} / 適用${Number(verification.appliedFiles || 0)}ファイル / 復元${Number(verification.restoreFiles || 0)}ファイル`
        : `更新フローの検証バージョンが一致しません（検証 ${verification.testedVersion || "不明"} / 現在 ${currentVersion || "不明"}）`,
    };
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    return {
      passed: false,
      detail: `更新フロー検証結果を読み込めません: ${error.message}`,
    };
  }
}

async function readLatestCaptureStatus() {
  const captureCandidates = ["chrome_capture.json", "extension_capture.json"];
  for (const filename of captureCandidates) {
    try {
      const filePath = path.join(DATA_DIR, filename);
      const stats = await fs.stat(filePath);
      const data = JSON.parse(await fs.readFile(filePath, "utf8"));
      const rooms = Array.isArray(data?.realpro?.rooms) ? data.realpro.rooms : [];
      const chunkMeta = data?.realpro?.chunkMeta || {};
      const searchSessionId = String(chunkMeta.searchSessionId || data?.meta?.realproSearchSessionId || "");
      const capturedAt = String(data?.meta?.realproCapturedAt || data?.capturedAt || "");
      const pageCaptures = (Array.isArray(data?.realpro?.pageCaptures) ? data.realpro.pageCaptures : [])
        .filter((page) => (!searchSessionId || String(page?.searchSessionId || "") === searchSessionId)
          && validRealproPageCapture(page));
      let verifiedPageNumbers = new Set(pageCaptures.map((page) => Number(page?.pageNumber || 0)).filter((page) => page > 0));
      if (searchSessionId) {
        const chunkCache = await fs.readFile(path.join(DATA_DIR, "realpro_chunk_cache.json"), "utf8")
          .then(JSON.parse).catch(() => null);
        verifiedPageNumbers = new Set((chunkCache?.chunks || [])
          .filter((chunk) => String(chunk.searchSessionId || "") === searchSessionId
            && localDateKey(chunk.capturedAt) === localDateKey(capturedAt))
          .flatMap((chunk) => chunk.pageNumbers || [])
          .map(Number).filter((page) => Number.isInteger(page) && page > 0));
      }
      const detailCoverage = await readDetailCoverageStatus(EXPORTS_DIR, rooms, capturedAt, stats.mtimeMs)
        .catch((error) => ({ ok: false, reason: error.message, checked: 0, targets: 0 }));
      const compared = rooms.length > 0
        && Array.isArray(data?.eSeikatsu?.rooms)
        && data.eSeikatsu.rooms.length > 0;
      const accumulatedPages = verifiedPageNumbers.size;
      const expectedPages = Number(chunkMeta.expectedPages || 0);
      const listedRoomMatch = String(data?.realpro?.rawText || "").match(/([0-9,]+)\s*戸/);
      const listedRooms = Number(String(listedRoomMatch?.[1] || "").replace(/,/g, "")) || 0;
      const fetchedRoomRows = pageCaptures.reduce((sum, page) => sum + Number(page?.roomCount || 0), 0);
      const summaryTotals = new Set(pageCaptures.map((page) => Number(page?.summaryRooms || 0)));
      const finalSummaryRooms = Number(pageCaptures.find((page) => Number(page?.pageNumber || 0) === expectedPages)?.summaryRooms || 0);
      const pageRoomIds = pageCaptures.flatMap((page) => page?.roomIds || []).map(String);
      const pageRowsMatch = pageCaptures.every((page) => Number(page?.roomRowCount || 0) === Number(page?.roomCount || 0)
        && Number(page?.roomAnchorCount || 0) === Number(page?.roomCount || 0));
      const missingPages = expectedPages > 0
        ? Array.from({ length: expectedPages }, (_, index) => index + 1)
          .filter((pageNumber) => !verifiedPageNumbers.has(pageNumber))
        : [];
      const pageNumbersMatch = pageCaptures.length === verifiedPageNumbers.size;
      const countsMatch = listedRooms > 0 && fetchedRoomRows === rooms.length && pageRowsMatch
        && pageRoomIds.length === rooms.length && new Set(pageRoomIds).size === rooms.length
        && Math.abs(listedRooms - rooms.length) <= REALPRO_ROOM_COUNT_TOLERANCE
        && summaryTotals.size > 0 && [...summaryTotals].every((total) => total > 0)
        && finalSummaryRooms > 0
        && Math.abs(finalSummaryRooms - rooms.length) <= REALPRO_ROOM_COUNT_TOLERANCE;
      const sortMatches = pageCaptures.every((page) => page?.listSort === REALPRO_LIST_SORT)
        && data?.realpro?.listSort === REALPRO_LIST_SORT;
      const roomsCurrent = !searchSessionId || rooms.every((room) => String(room.lastSeenSearchSession || "") === searchSessionId);
      const pagesComplete = expectedPages > 0
        && missingPages.length === 0 && pageNumbersMatch && roomsCurrent
        && chunkMeta.complete === true && countsMatch && sortMatches;
      const requiredCsvFiles = [
        "latest-practical.csv",
        "latest-work.csv",
        "latest-review.csv",
        "latest-candidates.csv",
        "latest-all.csv",
      ];
      const csvStats = await Promise.all(requiredCsvFiles.map(async (csvFilename) => {
        try {
          return await fs.stat(path.join(EXPORTS_DIR, csvFilename));
        } catch {
          return null;
        }
      }));
      const csvSaved = csvStats.every((csvStat) => (
        csvStat
        && csvStat.size > 3
        && csvStat.mtimeMs >= stats.mtimeMs
      ));

      return {
        exists: true,
        filename: `data/${filename}`,
        updatedAt: stats.mtime.toISOString(),
        capturedAt,
        realproRooms: rooms.length,
        capturedPages: accumulatedPages,
        expectedPages,
        detailChecked: detailCoverage.checked || 0,
        detailTargets: detailCoverage.targets || 0,
        detailCoverageOk: detailCoverage.ok,
        detailCoverageReason: detailCoverage.reason,
        compareCompleted: compared,
        listedRooms,
        fetchedRoomRows,
        missingPages,
        countDifference: listedRooms - rooms.length,
        verifiedPageCount: verifiedPageNumbers.size,
        isFull: rooms.length > 0 && pagesComplete,
        csvSaved,
      };
    } catch (error) {
      if (error?.code !== "ENOENT") {
        return {
          exists: false,
          filename: `data/${filename}`,
          error: error.message,
        };
      }
    }
  }

  return {
    exists: false,
    filename: "data/chrome_capture.json",
  };
}

async function readESeikatsuCacheStatus() {
  const relativePath = "data/eseikatsu_full_cache.json";
  const cachePath = path.join(ROOT, relativePath);
  try {
    const cache = JSON.parse(await fs.readFile(cachePath, "utf8"));
    const meta = cache?.meta && typeof cache.meta === "object" ? cache.meta : {};
    const rooms = Array.isArray(cache?.eSeikatsu?.rooms) ? cache.eSeikatsu.rooms : [];
    const fetchedCount = Number(meta.fetchedCount || rooms.length || 0);
    const totalCount = Number(meta.totalCount || 0);
    return {
      exists: true,
      filename: relativePath,
      isFull: meta.isFull === true,
      totalCount,
      fetchedCount,
      roomCount: rooms.length,
      capturedAt: String(cache?.capturedAt || meta.capturedAt || ""),
      reloadOk: true,
    };
  } catch (error) {
    return {
      exists: false,
      filename: relativePath,
      isFull: false,
      totalCount: 0,
      fetchedCount: 0,
      roomCount: 0,
      capturedAt: "",
      reloadOk: false,
      error: error.code === "ENOENT" ? "キャッシュ未作成" : error.message,
    };
  }
}

async function readAppVersion() {
  try {
    const version = JSON.parse(await fs.readFile(VERSION_FILE, "utf8"));
    return {
      version: String(version.version || ""),
      channel: String(version.channel || "stable"),
      updatedAt: String(version.updatedAt || ""),
      platforms: Array.isArray(version.platforms) ? version.platforms : [],
    };
  } catch {
    return {
      version: "",
      channel: "unknown",
      updatedAt: "",
      platforms: [],
    };
  }
}

async function buildUpdateCheck() {
  const current = await readAppVersion();
  const manifestResult = await readUpdateManifest();
  const platform = currentPlatformKey();
  const platformInfo = manifestResult.manifest?.[platform] || manifestResult.manifest?.all || null;
  const latestVersion = String(platformInfo?.version || "");
  const updateAvailable = Boolean(
    latestVersion &&
    current.version &&
    compareVersionStrings(latestVersion, current.version) > 0
  );

  return {
    ok: true,
    configured: Boolean(manifestResult.manifest),
    platform,
    currentVersion: current.version,
    latestVersion,
    updateAvailable,
    required: Boolean(platformInfo?.required),
    downloadUrl: String(platformInfo?.url || ""),
    sha256: String(platformInfo?.sha256 || ""),
    packageType: String(platformInfo?.packageType || ""),
    fileName: String(platformInfo?.fileName || ""),
    notes: Array.isArray(platformInfo?.notes) ? platformInfo.notes.map(String) : [],
    publishedAt: String(manifestResult.manifest?.publishedAt || ""),
    source: manifestResult.source,
    error: manifestResult.error,
    checkedAt: new Date().toISOString(),
  };
}

async function readUpdateManifest() {
  const settings = await readUpdateSettings();
  if (settings.error) {
    return { manifest: null, source: "updates/update-settings.json", error: settings.error };
  }
  const manifestUrl = UPDATE_MANIFEST_URL || settings.manifestUrl || "";
  if (manifestUrl) {
    try {
      const githubApiUrl = githubContentsApiUrl(manifestUrl);
      const requestUrl = githubApiUrl || new URL(manifestUrl);
      requestUrl.searchParams.set("_updateCheck", String(Date.now()));
      const response = await fetch(requestUrl, {
        cache: "no-store",
        headers: {
          Accept: githubApiUrl ? "application/vnd.github.raw+json" : "application/json",
          "Cache-Control": "no-cache, no-store, max-age=0",
          Pragma: "no-cache",
          "User-Agent": "PropertyListAutomation-Updater",
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return { manifest: await response.json(), source: manifestUrl, error: "" };
    } catch (error) {
      return { manifest: null, source: manifestUrl, error: error.message };
    }
  }

  try {
    return {
      manifest: JSON.parse(await fs.readFile(UPDATE_MANIFEST_FILE, "utf8")),
      source: "updates/update-manifest.json",
      error: "",
    };
  } catch (error) {
    if (error.code === "ENOENT") return { manifest: null, source: "", error: "" };
    return { manifest: null, source: "updates/update-manifest.json", error: error.message };
  }
}

function githubContentsApiUrl(manifestUrl) {
  try {
    const url = new URL(manifestUrl);
    if (url.hostname !== "raw.githubusercontent.com") return null;
    const [owner, repository, ref, ...fileParts] = url.pathname.split("/").filter(Boolean);
    if (!owner || !repository || !ref || !fileParts.length) return null;
    const apiUrl = new URL(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/contents/${fileParts.map(encodeURIComponent).join("/")}`,
    );
    apiUrl.searchParams.set("ref", ref);
    return apiUrl;
  } catch {
    return null;
  }
}

async function readUpdateSettings() {
  try {
    const settings = JSON.parse(await fs.readFile(UPDATE_SETTINGS_FILE, "utf8"));
    const manifestUrl = String(settings.manifestUrl || "").trim();
    if (manifestUrl && !/^https?:\/\//.test(manifestUrl)) {
      return { manifestUrl: "", error: "manifestUrl は http または https のURLにしてください。" };
    }
    return { manifestUrl, error: "" };
  } catch (error) {
    if (error.code === "ENOENT") return { manifestUrl: "", error: "" };
    return { manifestUrl: "", error: error.message };
  }
}

function currentPlatformKey() {
  if (process.platform === "win32") return "windows";
  if (process.platform === "darwin") return "mac";
  return "all";
}

function compareVersionStrings(a = "", b = "") {
  const left = String(a).split(/[^0-9]+/).filter(Boolean).map(Number);
  const right = String(b).split(/[^0-9]+/).filter(Boolean).map(Number);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (left[index] || 0) - (right[index] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function prepareUpdatePackage(updateInfo = {}) {
  const downloadUrl = String(updateInfo.downloadUrl || updateInfo.url || "").trim();
  if (!downloadUrl) throw new Error("最新版のダウンロードURLが設定されていません。");

  const parsedUrl = new URL(downloadUrl);
  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new Error("ダウンロードURLは http または https にしてください。");
  }

  const timestamp = timestampForFilename();
  const packageType = normalizeUpdatePackageType(updateInfo.packageType, parsedUrl.pathname);
  const urlFileName = path.basename(parsedUrl.pathname);
  const requestedFileName = String(updateInfo.fileName || "").trim();
  const filename = safeDownloadFilename(
    requestedFileName ||
    (path.extname(urlFileName) ? urlFileName : "") ||
    `update-${timestamp}.${packageType}`
  );
  const downloadDir = path.join(UPDATE_DOWNLOADS_DIR, `update-${timestamp}`);
  const downloadPath = path.join(downloadDir, filename);
  let extractDir = "";
  try {
    await fs.mkdir(downloadDir, { recursive: true });

    const downloaded = await downloadUpdateFile(downloadUrl, downloadPath);
    const sha256 = await sha256File(downloadPath);
    const expectedSha256 = normalizeSha256(updateInfo.sha256 || "");
    if (expectedSha256 && sha256 !== expectedSha256) {
      throw new Error(`SHA-256が一致しません。期待値 ${expectedSha256} / 実際 ${sha256}`);
    }

    const result = {
      ok: true,
      packageType,
      downloadedFile: path.relative(ROOT, downloadPath),
      downloadedFileAbsolute: downloadPath,
      downloadedDirectory: downloadDir,
      bytes: downloaded.bytes,
      sha256,
      verifiedSha256: Boolean(expectedSha256),
      readyToApply: false,
      readyToInstall: packageType === "exe",
      stagedPath: "",
      packageRoot: "",
      packageVersion: null,
      message: "",
    };

    if (packageType === "exe") {
      result.message = "Windowsインストーラーを取得しました。自動インストールを開始します。";
      await writePreparedUpdateManifest(result, updateInfo);
      return result;
    }

    if (packageType !== "zip") {
      throw new Error("更新ファイルは .zip または .exe にしてください。");
    }

    extractDir = path.join(UPDATE_STAGING_DIR, `update-${timestamp}`);
    await fs.rm(extractDir, { recursive: true, force: true });
    await fs.mkdir(extractDir, { recursive: true });
    await extractZipArchive(downloadPath, extractDir);
    const packageRoot = await findUpdatePackageRoot(extractDir);
    const packageVersion = await readPackageVersionFromRoot(packageRoot);
    result.readyToApply = true;
    result.stagedPath = path.relative(ROOT, extractDir);
    result.packageRoot = path.relative(ROOT, packageRoot);
    result.packageVersion = packageVersion;
    result.message = "更新ファイルを一時フォルダへ展開し、必須ファイルを確認しました。";
    await writePreparedUpdateManifest(result, updateInfo);
    return result;
  } catch (error) {
    // 途中まで保存した更新ファイルを残すと、次回の空き容量をさらに圧迫する。
    await fs.rm(downloadDir, { recursive: true, force: true }).catch(() => {});
    if (extractDir) await fs.rm(extractDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function openUpdateDownloadsFolder() {
  await fs.mkdir(UPDATE_DOWNLOADS_DIR, { recursive: true });
  const commands = process.platform === "win32"
    ? [["explorer.exe", [UPDATE_DOWNLOADS_DIR]]]
    : process.platform === "darwin"
      ? [["open", [UPDATE_DOWNLOADS_DIR]]]
      : [["xdg-open", [UPDATE_DOWNLOADS_DIR]]];
  const [command, args] = commands[0];
  const child = spawn(command, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: false,
  });
  child.unref();
  return { ok: true, path: UPDATE_DOWNLOADS_DIR };
}

function updatePackageType(pathname = "") {
  const ext = path.extname(pathname).toLowerCase();
  if (ext === ".exe") return "exe";
  if (ext === ".zip") return "zip";
  return ext.replace(/^\./, "") || "zip";
}

function normalizeUpdatePackageType(value = "", pathname = "") {
  const explicit = String(value || "").trim().toLowerCase().replace(/^\./, "");
  if (["exe", "zip"].includes(explicit)) return explicit;
  return updatePackageType(pathname);
}

function safeDownloadFilename(value) {
  const filename = path.basename(String(value || "update.zip")).replace(/[\\/:*?"<>|]/g, "-");
  return filename || "update.zip";
}

async function downloadUpdateFile(url, destinationPath) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`ダウンロードに失敗しました。HTTP ${response.status}`);
  const contentLength = Number(response.headers.get("content-length") || 0);
  const availableBeforeDownload = await availableSpaceBytes(path.dirname(destinationPath));
  const requiredBeforeDownload = contentLength + 128 * 1024 * 1024;
  if (contentLength > 0 && availableBeforeDownload < requiredBeforeDownload) {
    throw new Error(`保存先の空き容量が不足しています。必要な空き容量の目安: ${formatBytes(requiredBeforeDownload)} / 現在: ${formatBytes(availableBeforeDownload)}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const availableBeforeWrite = await availableSpaceBytes(path.dirname(destinationPath));
  const requiredBeforeWrite = buffer.byteLength + 128 * 1024 * 1024;
  if (availableBeforeWrite < requiredBeforeWrite) {
    throw new Error(`保存先の空き容量が不足しています。必要な空き容量の目安: ${formatBytes(requiredBeforeWrite)} / 現在: ${formatBytes(availableBeforeWrite)}`);
  }
  await fs.writeFile(destinationPath, buffer);
  return { bytes: buffer.byteLength };
}

async function availableSpaceBytes(directory) {
  try {
    const stats = await fs.statfs(directory);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes)) return "不明";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)}GB`;
  return `${Math.ceil(bytes / 1024 ** 2)}MB`;
}

async function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(await fs.readFile(filePath));
  return hash.digest("hex");
}

function normalizeSha256(value = "") {
  return String(value).trim().toLowerCase().replace(/[^a-f0-9]/g, "");
}

async function extractZipArchive(zipPath, destinationDir) {
  if (process.platform === "win32") {
    const powershell = await findPowerShellCommand();
    if (!powershell) throw new Error("PowerShell が見つからないためZIPを展開できません。");
    const result = spawnSync(powershell, [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      "Expand-Archive -LiteralPath $env:PROPERTY_UPDATE_ZIP -DestinationPath $env:PROPERTY_UPDATE_DESTINATION -Force",
    ], {
      encoding: "utf8",
      windowsHide: true,
      env: {
        ...process.env,
        PROPERTY_UPDATE_ZIP: zipPath,
        PROPERTY_UPDATE_DESTINATION: destinationDir,
      },
    });
    if (result.status !== 0) {
      throw new Error((result.stderr || result.stdout || "ZIP展開に失敗しました。").trim());
    }
    return;
  }

  const result = spawnSync("unzip", ["-q", zipPath, "-d", destinationDir], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || "ZIP展開に失敗しました。").trim());
  }
}

async function findPowerShellCommand() {
  const windowsPowerShell = process.platform === "win32" && process.env.SystemRoot
    ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    : "";
  for (const command of [windowsPowerShell, "powershell", "pwsh"].filter(Boolean)) {
    const result = spawnSync(command, ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (result.status === 0) return command;
  }
  return "";
}

async function findUpdatePackageRoot(extractDir) {
  const candidates = [extractDir];
  const entries = await fs.readdir(extractDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) candidates.push(path.join(extractDir, entry.name));
  }

  for (const candidate of candidates) {
    if (await validUpdatePackageRoot(candidate)) return candidate;
  }

  throw new Error("展開した更新ファイルに必要なシステム本体が見つかりません。");
}

async function validUpdatePackageRoot(candidateRoot) {
  const required = [
    "app-version.json",
    "package.json",
    "src/index.html",
    "src/app.js",
    "src/styles.css",
    "automation/server.mjs",
    "extension/manifest.json",
  ];
  for (const file of required) {
    if (!await pathExists(path.join(candidateRoot, file))) return false;
  }
  return true;
}

async function readPackageVersionFromRoot(packageRoot) {
  try {
    return JSON.parse(await fs.readFile(path.join(packageRoot, "app-version.json"), "utf8"));
  } catch {
    return null;
  }
}

async function writePreparedUpdateManifest(result, updateInfo = {}) {
  await fs.mkdir(UPDATE_STAGING_DIR, { recursive: true });
  const manifest = {
    schemaVersion: 1,
    preparedAt: new Date().toISOString(),
    updateInfo,
    result,
  };
  await fs.writeFile(path.join(UPDATE_STAGING_DIR, "prepared-update.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

async function readPreparedUpdateStatus() {
  const manifestPath = path.join(UPDATE_STAGING_DIR, "prepared-update.json");
  try {
    const prepared = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    const result = prepared?.result || {};
    const downloadedFile = String(result.downloadedFileAbsolute || "").trim();
    const available = Boolean(downloadedFile) && await pathExists(downloadedFile);
    return {
      ok: true,
      available,
      preparedAt: String(prepared?.preparedAt || ""),
      updateInfo: prepared?.updateInfo || {},
      result: available ? result : {},
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return { ok: true, available: false, preparedAt: "", updateInfo: {}, result: {} };
    }
    throw error;
  }
}

async function launchPreparedWindowsInstaller(options = {}) {
  if (process.platform !== "win32") {
    throw new Error("Windowsインストーラーの自動実行はWindowsでのみ利用できます。");
  }

  const prepared = await readPreparedUpdateStatus();
  const result = prepared.result || {};
  if (!prepared.available || result.packageType !== "exe" || !result.readyToInstall) {
    throw new Error("実行できるWindowsインストーラーが保存されていません。");
  }

  const installerPath = path.resolve(String(result.downloadedFileAbsolute || ""));
  const downloadsRoot = path.resolve(UPDATE_DOWNLOADS_DIR);
  if (!installerPath.startsWith(`${downloadsRoot}${path.sep}`) || path.extname(installerPath).toLowerCase() !== ".exe") {
    throw new Error("更新用ダウンロードフォルダ外のファイルは実行できません。");
  }

  const actualSha256 = await sha256File(installerPath);
  const expectedSha256 = normalizeSha256(prepared.updateInfo?.sha256 || result.sha256 || "");
  if (!expectedSha256 || actualSha256 !== expectedSha256) {
    throw new Error("インストーラーのSHA-256再確認に失敗しました。更新ファイルを取り直してください。");
  }

  const expectedVersion = String(
    prepared.updateInfo?.latestVersion || prepared.updateInfo?.version || ""
  ).trim();
  if (!/^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(expectedVersion)) {
    throw new Error("更新先バージョンを確認できません。");
  }

  const updaterDir = path.join(os.tmpdir(), `property-list-update-${timestampForFilename()}`);
  const scriptPath = path.join(updaterDir, "install-update.ps1");
  const installLogPath = path.join(updaterDir, "installer.log");
  await fs.mkdir(updaterDir, { recursive: true });
  await fs.mkdir(UPDATE_STAGING_DIR, { recursive: true });
  await fs.writeFile(scriptPath, windowsInstallerScriptSafe(), "utf8");
  await fs.rm(UPDATE_INSTALL_RESULT_FILE, { force: true }).catch(() => {});

  const launch = {
    ok: true,
    dryRun: options.dryRun === true || String(options.dryRun || "") === "1",
    expectedVersion,
    installerPath,
    sha256: actualSha256,
    scriptPath,
    installLogPath,
    resultPath: UPDATE_INSTALL_RESULT_FILE,
    serverPid: process.pid,
    message: "Windows更新を開始します。完了後にシステムを自動再起動します。",
  };
  if (launch.dryRun) return launch;

  const powershell = await findPowerShellCommand();
  if (!powershell) throw new Error("PowerShellが見つからないため、自動更新を開始できません。");
  const encodedCommand = encodePowerShellCommand(`& ${quotePowerShellLiteral(scriptPath)} ` +
    `-InstallerPath ${quotePowerShellLiteral(installerPath)} ` +
    `-AppRoot ${quotePowerShellLiteral(ROOT)} ` +
    `-ExpectedVersion ${quotePowerShellLiteral(expectedVersion)} ` +
    `-ResultPath ${quotePowerShellLiteral(UPDATE_INSTALL_RESULT_FILE)} ` +
    `-InstallLogPath ${quotePowerShellLiteral(installLogPath)} ` +
    `-ServerPid ${process.pid}; exit $LASTEXITCODE`);
  const commandLine = `${powershell} -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encodedCommand}`;
  const broker = spawnSync(powershell, [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    "$created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:PROPERTY_UPDATE_COMMAND }; if ($created.ReturnValue -ne 0) { throw \"Win32_Process.Create failed: $($created.ReturnValue)\" }; Write-Output $created.ProcessId",
  ], {
    encoding: "utf8",
    windowsHide: true,
    env: {
      ...process.env,
      PROPERTY_UPDATE_COMMAND: commandLine,
    },
  });
  if (broker.status !== 0) {
    throw new Error((broker.stderr || broker.stdout || "更新補助プロセスを起動できませんでした。").trim());
  }
  const helperPidMatch = String(broker.stdout || "").match(/(\d+)\s*$/);
  launch.helperPid = helperPidMatch ? Number(helperPidMatch[1]) : 0;
  launch.brokerOutput = String(broker.stdout || "").trim();
  return launch;
}

function quotePowerShellLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function encodePowerShellCommand(command) {
  return Buffer.from(command, "utf16le").toString("base64");
}

function windowsInstallerScript() {
  return `param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$AppRoot,
  [Parameter(Mandatory = $true)][string]$ExpectedVersion,
  [Parameter(Mandatory = $true)][string]$ResultPath,
  [Parameter(Mandatory = $true)][string]$InstallLogPath,
  [Parameter(Mandatory = $true)][int]$ServerPid
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Write-InstallResult([string]$Status, [string]$Message, [int]$ExitCode) {
  $result = [ordered]@{
    schemaVersion = 1
    status = $Status
    message = $Message
    expectedVersion = $ExpectedVersion
    exitCode = $ExitCode
    completedAt = (Get-Date).ToUniversalTime().ToString("o")
    installerPath = $InstallerPath
    installLogPath = $InstallLogPath
  }
  New-Item -ItemType Directory -Force -Path (Split-Path $ResultPath -Parent) | Out-Null
  $result | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $ResultPath -Encoding UTF8
}

function Start-PropertyListApp {
  $startFile = Join-Path $AppRoot "START_WINDOWS.bat"
  if (Test-Path -LiteralPath $startFile) {
    Start-Process -FilePath $startFile -WorkingDirectory $AppRoot -WindowStyle Hidden
  }
}

try {
  Start-Sleep -Seconds 2
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
      $executablePath = [string]$_.ExecutablePath
      $commandLine = [string]$_.CommandLine
      $_.Name -match "^node(\\.exe)?$" -and (
        $executablePath.StartsWith($AppRoot, [StringComparison]::OrdinalIgnoreCase) -or
        $commandLine -like "*$AppRoot*"
      )
    } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

  foreach ($attempt in 1..30) {
    if (-not (Get-Process -Id $ServerPid -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 250
  }

  $arguments = @("/S")
  $process = Start-Process -FilePath $InstallerPath -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
  "NSIS installer exit code: $($process.ExitCode)" | Set-Content -LiteralPath $InstallLogPath -Encoding UTF8
  if ($process.ExitCode -ne 0) {
    throw "インストーラーが終了コード $($process.ExitCode) を返しました。"
  }

  $versionPath = Join-Path $AppRoot "app-version.json"
  $installedVersion = (Get-Content -LiteralPath $versionPath -Raw -Encoding UTF8 | ConvertFrom-Json).version
  if ([string]$installedVersion -ne $ExpectedVersion) {
    throw "更新後バージョンが一致しません。期待: $ExpectedVersion / 実際: $installedVersion"
  }

  Write-InstallResult "success" "更新が完了しました。" 0
  Start-PropertyListApp
  exit 0
} catch {
  Write-InstallResult "failed" $_.Exception.Message 1
  Start-PropertyListApp
  exit 1
}
`;
}

function windowsInstallerScriptSafe() {
  return `param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$AppRoot,
  [Parameter(Mandatory = $true)][string]$ExpectedVersion,
  [Parameter(Mandatory = $true)][string]$ResultPath,
  [Parameter(Mandatory = $true)][string]$InstallLogPath,
  [Parameter(Mandatory = $true)][int]$ServerPid
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Write-InstallResult([string]$Status, [string]$Message, [int]$ExitCode) {
  $result = [ordered]@{
    schemaVersion = 1
    status = $Status
    message = $Message
    expectedVersion = $ExpectedVersion
    exitCode = $ExitCode
    completedAt = (Get-Date).ToUniversalTime().ToString("o")
    installerPath = $InstallerPath
    installLogPath = $InstallLogPath
  }
  New-Item -ItemType Directory -Force -Path (Split-Path $ResultPath -Parent) | Out-Null
  $result | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $ResultPath -Encoding UTF8
}

function Start-PropertyListApp {
  $startFile = Join-Path $AppRoot "START_WINDOWS.bat"
  if (Test-Path -LiteralPath $startFile) {
    Start-Process -FilePath "cmd.exe" -ArgumentList @("/c", $startFile) -WorkingDirectory $AppRoot -WindowStyle Hidden
  }
}

try {
  Start-Sleep -Seconds 2
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
      $executablePath = [string]$_.ExecutablePath
      $commandLine = [string]$_.CommandLine
      $_.Name -match "^node(\\.exe)?$" -and (
        $executablePath.StartsWith($AppRoot, [StringComparison]::OrdinalIgnoreCase) -or
        $commandLine -like "*$AppRoot*"
      )
    } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

  foreach ($attempt in 1..30) {
    if (-not (Get-Process -Id $ServerPid -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 250
  }

  $arguments = @("/S")
  $process = Start-Process -FilePath $InstallerPath -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
  "NSIS installer exit code: $($process.ExitCode)" | Set-Content -LiteralPath $InstallLogPath -Encoding UTF8
  if ($process.ExitCode -ne 0) {
    throw "Installer returned exit code $($process.ExitCode)."
  }

  $versionPath = Join-Path $AppRoot "app-version.json"
  $installedVersion = (Get-Content -LiteralPath $versionPath -Raw -Encoding UTF8 | ConvertFrom-Json).version
  if ([string]$installedVersion -ne $ExpectedVersion) {
    throw "Installed version mismatch. Expected: $ExpectedVersion / Actual: $installedVersion"
  }

  Write-InstallResult "success" "Update completed successfully." 0
  Start-PropertyListApp
  exit 0
} catch {
  Write-InstallResult "failed" $_.Exception.Message 1
  Start-PropertyListApp
  exit 1
}
`;
}

async function readWindowsInstallResult() {
  try {
    const result = JSON.parse(await fs.readFile(UPDATE_INSTALL_RESULT_FILE, "utf8"));
    return { ok: true, available: true, result };
  } catch (error) {
    if (error.code === "ENOENT") return { ok: true, available: false, result: {} };
    throw error;
  }
}

async function applyPreparedUpdate(options = {}) {
  const dryRun = options.dryRun === true || String(options.dryRun || "") === "1";
  const preparedManifestPath = path.join(UPDATE_STAGING_DIR, "prepared-update.json");
  const prepared = JSON.parse(await fs.readFile(preparedManifestPath, "utf8"));
  const result = prepared.result || {};
  if (result.packageType === "exe") {
    throw new Error("Windowsインストーラーexeは自動適用せず、インストーラーを手動で実行してください。");
  }
  if (!result.readyToApply || !result.packageRoot) {
    throw new Error("適用できる更新ファイルが準備されていません。先に更新ファイルを確認してください。");
  }

  const packageRoot = safeRootRelativePath(result.packageRoot);
  if (!await validUpdatePackageRoot(packageRoot)) {
    throw new Error("更新ファイルの必須ファイル確認に失敗しました。");
  }

  const current = await readAppVersion();
  const targetVersion = await readPackageVersionFromRoot(packageRoot);
  const copied = await copyPreparedUpdateFiles(packageRoot, ROOT, { dryRun });
  const appliedAt = new Date().toISOString();
  const applyManifest = {
    schemaVersion: 1,
    appliedAt,
    dryRun,
    currentVersion: current.version,
    targetVersion: targetVersion?.version || result.packageVersion?.version || "",
    packageRoot: path.relative(ROOT, packageRoot),
    copiedFiles: copied.files,
    copiedDirectories: copied.directories,
    skipped: copied.skipped,
    preservedData: [
      "data",
      "exports",
      "outputs",
      "backups",
      "updates/downloads",
      "updates/staged"
    ],
    needsRestart: !dryRun,
  };

  await fs.mkdir(UPDATE_STAGING_DIR, { recursive: true });
  await fs.writeFile(path.join(UPDATE_STAGING_DIR, "last-applied-update.json"), `${JSON.stringify(applyManifest, null, 2)}\n`, "utf8");
  return {
    ok: true,
    dryRun,
    copiedFiles: copied.files,
    copiedDirectories: copied.directories,
    skipped: copied.skipped,
    currentVersion: current.version,
    targetVersion: applyManifest.targetVersion,
    needsRestart: !dryRun,
    manifest: path.relative(ROOT, path.join(UPDATE_STAGING_DIR, "last-applied-update.json")),
    message: dryRun
      ? "更新適用の事前確認が完了しました。"
      : "本体ファイルを更新しました。システムを再起動してください。",
  };
}

async function listUpdateBackups() {
  await fs.mkdir(BACKUPS_DIR, { recursive: true });
  const entries = await fs.readdir(BACKUPS_DIR, { withFileTypes: true });
  const backups = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || !/^update-\d{8}-\d{6}$/.test(entry.name)) continue;
    const backupDir = path.join(BACKUPS_DIR, entry.name);
    const manifestPath = path.join(backupDir, "backup-manifest.json");
    let manifest = {};
    try {
      manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    } catch {
      manifest = {};
    }
    const stats = await fs.stat(backupDir);
    backups.push({
      backupName: entry.name,
      backupPath: path.relative(ROOT, backupDir),
      createdAt: manifest.createdAt || stats.mtime.toISOString(),
      currentVersion: manifest.currentVersion || "",
      targetVersion: manifest.targetVersion || "",
      copiedFiles: Number(manifest.copiedFiles || 0),
      manifest: path.relative(ROOT, manifestPath),
    });
  }

  backups.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return {
    ok: true,
    backups,
    count: backups.length,
  };
}

async function restoreUpdateBackup(options = {}) {
  const backupName = safeUpdateBackupName(options.backupName || "");
  const dryRun = options.dryRun === true || String(options.dryRun || "") === "1";
  const backupDir = path.join(BACKUPS_DIR, backupName);
  const backupSystemDir = path.join(backupDir, "system");
  const manifestPath = path.join(backupDir, "backup-manifest.json");

  if (!await pathExists(backupSystemDir)) {
    throw new Error("指定されたバックアップ本体が見つかりません。");
  }
  if (!await validUpdatePackageRoot(backupSystemDir)) {
    throw new Error("バックアップ内の必須ファイル確認に失敗しました。");
  }

  let backupManifest = {};
  try {
    backupManifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  } catch {
    backupManifest = {};
  }

  const copied = await copyPreparedUpdateFiles(backupSystemDir, ROOT, { dryRun });
  const restoredAt = new Date().toISOString();
  const restoreManifest = {
    schemaVersion: 1,
    restoredAt,
    dryRun,
    backupName,
    backupPath: path.relative(ROOT, backupDir),
    restoredVersion: backupManifest.currentVersion || "",
    originallyTargetedVersion: backupManifest.targetVersion || "",
    copiedFiles: copied.files,
    copiedDirectories: copied.directories,
    skipped: copied.skipped,
    preservedData: [
      "data",
      "exports",
      "outputs",
      "backups",
      "updates/downloads",
      "updates/staged"
    ],
    needsRestart: !dryRun,
  };
  await fs.writeFile(path.join(backupDir, "restore-manifest.json"), `${JSON.stringify(restoreManifest, null, 2)}\n`, "utf8");

  return {
    ok: true,
    dryRun,
    backupName,
    restoredVersion: restoreManifest.restoredVersion,
    copiedFiles: copied.files,
    copiedDirectories: copied.directories,
    skipped: copied.skipped,
    needsRestart: !dryRun,
    manifest: path.relative(ROOT, path.join(backupDir, "restore-manifest.json")),
    message: dryRun
      ? "バックアップ復元の事前確認が完了しました。"
      : "バックアップから復元しました。システムを再起動してください。",
  };
}

function safeUpdateBackupName(value) {
  const backupName = String(value || "").trim();
  if (!/^update-\d{8}-\d{6}$/.test(backupName)) {
    throw new Error("バックアップ名が不正です。");
  }
  return backupName;
}

async function copyPreparedUpdateFiles(sourceDir, destinationDir, options = {}, relativeBase = "") {
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  let files = 0;
  let directories = 0;
  let skipped = 0;

  for (const entry of entries) {
    const sourcePath = path.join(sourceDir, entry.name);
    const relativePath = path.join(relativeBase, entry.name);
    const destinationPath = path.join(destinationDir, relativePath);

    if (shouldSkipUpdateApplyEntry(relativePath, entry)) {
      skipped += 1;
      continue;
    }

    if (entry.isDirectory()) {
      directories += 1;
      if (!options.dryRun) await fs.mkdir(destinationPath, { recursive: true });
      const child = await copyPreparedUpdateFiles(sourcePath, destinationDir, options, relativePath);
      files += child.files;
      directories += child.directories;
      skipped += child.skipped;
    } else if (entry.isFile()) {
      files += 1;
      if (!options.dryRun) {
        await fs.mkdir(path.dirname(destinationPath), { recursive: true });
        await fs.copyFile(sourcePath, destinationPath);
        await restoreExecutableMode(destinationPath);
      }
    } else {
      skipped += 1;
    }
  }

  return { files, directories, skipped };
}

function shouldSkipUpdateApplyEntry(relativePath, entry) {
  const parts = relativePath.split(path.sep).filter(Boolean);
  const rootName = parts[0] || entry.name;
  if (entry.isDirectory()) {
    return UPDATE_APPLY_SKIP_DIRS.has(entry.name) || UPDATE_APPLY_SKIP_DIRS.has(rootName);
  }
  if (entry.isFile()) {
    return UPDATE_APPLY_SKIP_FILES.has(entry.name) || UPDATE_APPLY_SKIP_DIRS.has(rootName);
  }
  return true;
}

async function restoreExecutableMode(filePath) {
  if (process.platform === "win32") return;
  if (!filePath.endsWith(".command")) return;
  try {
    await fs.chmod(filePath, 0o755);
  } catch {
    // 実行権限が設定できなくても更新自体は継続する。
  }
}

function safeRootRelativePath(relativePath) {
  const target = path.resolve(ROOT, String(relativePath || ""));
  if (!target.startsWith(ROOT)) {
    throw Object.assign(new Error("Forbidden"), { code: "EACCES" });
  }
  return target;
}

async function createUpdateBackup(updateInfo = {}) {
  const current = await readAppVersion();
  const timestamp = timestampForFilename();
  const backupName = `update-${timestamp}`;
  const backupDir = path.join(BACKUPS_DIR, backupName);
  const bodyDir = path.join(backupDir, "system");

  await fs.mkdir(bodyDir, { recursive: true });
  const copied = await copySystemForUpdateBackup(ROOT, bodyDir);
  const manifest = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    backupName,
    currentVersion: current.version,
    targetVersion: String(updateInfo.latestVersion || updateInfo.version || ""),
    platform: currentPlatformKey(),
    downloadUrl: String(updateInfo.downloadUrl || ""),
    required: Boolean(updateInfo.required),
    notes: Array.isArray(updateInfo.notes) ? updateInfo.notes.map(String) : [],
    source: String(updateInfo.source || ""),
    copiedFiles: copied.files,
    copiedDirectories: copied.directories,
    preservedData: [
      "data",
      "exports",
      "outputs",
      "data/chrome-profile-windows"
    ],
    excluded: Array.from(UPDATE_BACKUP_SKIP_DIRS).sort(),
  };
  await fs.writeFile(path.join(backupDir, "backup-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  return {
    ok: true,
    backupName,
    backupPath: path.relative(ROOT, backupDir),
    manifest: path.relative(ROOT, path.join(backupDir, "backup-manifest.json")),
    copiedFiles: copied.files,
    createdAt: manifest.createdAt,
  };
}

async function copySystemForUpdateBackup(sourceDir, destinationDir, relativeBase = "") {
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  let files = 0;
  let directories = 0;

  for (const entry of entries) {
    const sourcePath = path.join(sourceDir, entry.name);
    const relativePath = path.join(relativeBase, entry.name);
    const destinationPath = path.join(destinationDir, entry.name);

    if (shouldSkipUpdateBackupEntry(relativePath, entry)) {
      continue;
    }

    if (entry.isDirectory()) {
      directories += 1;
      await fs.mkdir(destinationPath, { recursive: true });
      const child = await copySystemForUpdateBackup(sourcePath, destinationPath, relativePath);
      files += child.files;
      directories += child.directories;
    } else if (entry.isFile()) {
      await fs.mkdir(path.dirname(destinationPath), { recursive: true });
      await fs.copyFile(sourcePath, destinationPath);
      files += 1;
    }
  }

  return { files, directories };
}

function shouldSkipUpdateBackupEntry(relativePath, entry) {
  const parts = relativePath.split(path.sep).filter(Boolean);
  const rootName = parts[0] || entry.name;
  if (entry.isDirectory()) {
    return UPDATE_BACKUP_SKIP_DIRS.has(entry.name) || UPDATE_BACKUP_SKIP_DIRS.has(rootName);
  }
  if (entry.isFile()) {
    return UPDATE_BACKUP_SKIP_FILES.has(entry.name) || UPDATE_BACKUP_SKIP_DIRS.has(rootName);
  }
  return true;
}

function timestampForFilename(date = new Date()) {
  const pad = (number) => String(number).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
}

async function missingRequiredFiles() {
  const missing = [];
  for (const file of REQUIRED_FILES) {
    try {
      await fs.access(path.join(ROOT, file));
    } catch {
      missing.push(file);
    }
  }
  return missing;
}

async function chromeStatus() {
  if (process.platform === "darwin") {
    const available = await pathExists("/Applications/Google Chrome.app");
    return { available, detail: available ? "インストール済み" : "見つかりません" };
  }
  if (process.platform === "win32") {
    const candidates = [
      process.env.PROGRAMFILES ? path.join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe") : "",
      process.env["PROGRAMFILES(X86)"] ? path.join(process.env["PROGRAMFILES(X86)"], "Google", "Chrome", "Application", "chrome.exe") : "",
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe") : "",
    ].filter(Boolean);
    const available = await somePathExists(candidates);
    return { available, detail: available ? "インストール済み" : "見つかりません" };
  }
  return { available: false, detail: "このOSでは自動確認していません" };
}

function python3Status() {
  const invocation = resolvePythonInvocation();
  if (!invocation) return { available: false, detail: "Python 3が見つかりません" };
  const result = spawnSync(invocation.command, [...invocation.prefix, "--version"], { encoding: "utf8" });
  const detail = (result.stdout || result.stderr || "").trim();
  return { available: result.status === 0, detail: detail || "Chrome取得ランナーで必要です" };
}

async function chromeBridgeStatus() {
  if (process.platform !== "win32") {
    return { available: null, detail: "Windowsで使用します" };
  }
  try {
    const response = await fetch("http://127.0.0.1:9223/status", { signal: AbortSignal.timeout(1500) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const status = await response.json();
    return {
      available: Boolean(status.ok),
      detail: status.ok ? `接続済み / Chromeタブ${status.tabCount || 0}件` : "未接続",
    };
  } catch (error) {
    return { available: false, detail: `未接続: ${error.message}` };
  }
}

let cachedPythonInvocation;

function resolvePythonInvocation() {
  if (cachedPythonInvocation !== undefined) return cachedPythonInvocation;
  const envPython = process.env.PYTHON ? [{ command: process.env.PYTHON, prefix: [] }] : [];
  const bundledPython = path.join(ROOT, "runtime", "python", process.platform === "win32" ? "python.exe" : "bin/python3");
  const candidates = process.platform === "win32"
    ? [
        ...envPython,
        { command: bundledPython, prefix: [] },
        { command: "py", prefix: ["-3"] },
        { command: "python", prefix: [] },
        { command: "python3", prefix: [] },
      ]
    : [...envPython, { command: bundledPython, prefix: [] }, { command: "python3", prefix: [] }, { command: "python", prefix: [] }];
  cachedPythonInvocation = candidates.find((candidate) => {
    const result = spawnSync(candidate.command, [...candidate.prefix, "--version"], {
      encoding: "utf8",
      windowsHide: true,
    });
    return result.status === 0;
  }) || null;
  return cachedPythonInvocation;
}

function spawnCapturePython(args, extraEnv = {}) {
  const invocation = resolvePythonInvocation();
  if (!invocation) throw new Error("Python 3が見つかりません。Python 3をインストールしてください。");
  return spawn(invocation.command, [...invocation.prefix, ...args], {
    cwd: ROOT,
    windowsHide: true,
    env: {
      ...process.env,
      ...extraEnv,
      PYTHONIOENCODING: "utf-8",
    },
  });
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function somePathExists(filePaths) {
  for (const filePath of filePaths) {
    if (await pathExists(filePath)) return true;
  }
  return false;
}

function runChromeCapture(url, { outputPath = path.join(DATA_DIR, "chrome_capture.json"), completeOnReturn = true, isolatedListOnly = false } = {}) {
  const realproPageNumbers = parsePageNumbers(url.searchParams.get("realproPageNumbers"));
  const realproPages = realproPageNumbers.length || clampPageCount(url.searchParams.get("realproPages"), 1, 200, 2);
  const realproStartPage = realproPageNumbers[0] || clampPageCount(url.searchParams.get("realproStartPage"), 1, 10000, 1);
  const useESeikatsuCache = url.searchParams.get("useESeikatsuCache") !== "0";
  const requestedESeikatsuPages = clampPageCount(url.searchParams.get("eseikatsuPages"), 1, 200, 2);
  const eSeikatsuPages = useESeikatsuCache ? 1 : requestedESeikatsuPages;
  const skipRealproDetails = url.searchParams.get("skipRealproDetails") === "1";
  const criteriaJson = String(url.searchParams.get("criteriaJson") || "");
  const criteriaText = String(url.searchParams.get("criteriaText") || "");
  const startedAt = Date.now();
  beginCaptureProgress({
    phase: "list",
    label: "リアプロ一覧を取得中",
    totalPages: realproPages,
    startPage: realproStartPage,
  });
  const scriptPath = path.join(ROOT, "automation", "capture_chrome_mac.py");
  const args = [
    scriptPath,
    "--auto",
    "--realpro-pages",
    String(realproPages),
    "--realpro-start-page",
    String(realproStartPage),
    "--eseikatsu-pages",
    String(eSeikatsuPages),
  ];
  if (realproPageNumbers.length) args.push("--realpro-page-numbers", realproPageNumbers.join(","));
  if (skipRealproDetails) args.push("--skip-realpro-details");
  if (useESeikatsuCache || isolatedListOnly) args.push("--skip-eseikatsu-capture");

  return new Promise((resolve, reject) => {
    const child = spawnCapturePython(args, { PROPERTY_LIST_CAPTURE_OUTPUT: outputPath });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      updateCaptureProgressFromOutput(text);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", async (code) => {
      if (code !== 0) {
        failCaptureProgress(stderr || stdout);
        reject(new Error((stderr || stdout || `Chrome取得に失敗しました。終了コード: ${code}`).trim()));
        return;
      }

      try {
      let data = JSON.parse(await fs.readFile(outputPath, "utf8"));
      data.meta = {
        ...(data.meta || {}),
        criteriaJson: criteriaJson || data.meta?.criteriaJson || "",
        criteriaText: criteriaText || data.meta?.criteriaText || "",
        realproCapturedAt: data.meta?.realproCapturedAt || data.capturedAt || new Date().toISOString(),
      };
      if (data.realpro) {
        data.realpro.criteriaJson = data.meta.criteriaJson;
        data.realpro.criteriaText = data.meta.criteriaText;
      }
      let eSeikatsuCache = null;
      let eSeikatsuCacheRefreshed = false;
      if (useESeikatsuCache && !isolatedListOnly) {
        let merged = await mergeESeikatsuCache(data, { trustSameDay: true });
        if (!merged.eSeikatsuCache?.used) {
          const totalStatus = await buildESeikatsuTotalStatus();
          if (totalStatus.requiredPages) {
            const refreshUrl = new URL(url);
            refreshUrl.searchParams.set("pages", String(totalStatus.requiredPages));
            await buildESeikatsuCache(refreshUrl);
            merged = await mergeESeikatsuCache(data);
            eSeikatsuCacheRefreshed = Boolean(merged.eSeikatsuCache?.used);
          }
        }
        data = merged.data;
        eSeikatsuCache = merged.eSeikatsuCache;
        data.eSeikatsuCache = eSeikatsuCache;
        if (eSeikatsuCache?.used) {
          await writeJsonAtomically(outputPath, data);
        }
      }
      resolve({
        filename: "data/chrome_capture.json",
        realproPages,
        realproStartPage,
        realproPageNumbers,
        eSeikatsuPages,
        eSeikatsuCache,
        eSeikatsuCacheRefreshed,
        timing: {
          mode: skipRealproDetails ? "list-only" : "full",
          elapsedMs: Date.now() - startedAt,
        },
        output: stdout.trim(),
        data,
      });
      if (completeOnReturn) completeCaptureProgress(data);
      } catch (error) {
        failCaptureProgress(error.message);
        reject(error);
      }
    });
  });
}

function retryRealproDetails() {
  const scriptPath = path.join(ROOT, "automation", "capture_chrome_mac.py");
  return new Promise((resolve, reject) => {
    const child = spawnCapturePython([scriptPath, "--retry-realpro-details-json"]);
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      updateCaptureProgressFromOutput(text);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", async (code) => {
      if (code !== 0) {
        reject(new Error((stderr || stdout || `リアプロ詳細再取得に失敗しました。終了コード: ${code}`).trim()));
        return;
      }
      try {
      const jsonLine = stdout.trim().split(/\n+/).reverse().find((line) => line.trim().startsWith("{"));
      const result = JSON.parse(jsonLine || "{}");
      const data = JSON.parse(await fs.readFile(path.join(DATA_DIR, "chrome_capture.json"), "utf8"));
      resolve({
        ...result,
        output: stdout.trim(),
        data,
      });
      } catch (error) {
        failCaptureProgress(error.message);
        reject(error);
      }
    });
  });
}

async function retryRealproDetailTargets(roomIds = [], skippedRoomIds = [], baseRevision) {
  const ids = [...new Set((Array.isArray(roomIds) ? roomIds : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean))];
  const skippedIds = new Set((Array.isArray(skippedRoomIds) ? skippedRoomIds : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean));
  const supportsDelta = typeof baseRevision === "string";
  const capturePath = path.join(DATA_DIR, "chrome_capture.json");
  let before = null;
  if (supportsDelta && /^[a-f0-9]{64}$/.test(baseRevision)) {
    try {
      const raw = await fs.readFile(capturePath);
      if (detailSnapshotRevision(raw) === baseRevision) before = JSON.parse(raw);
    } catch { /* A full reply is safer when the prior snapshot cannot be verified. */ }
  }
  const snapshotResponse = async ({ data, ...result }, raw = null) => {
    if (!supportsDelta) return { ...result, data };
    const detailRevision = detailSnapshotRevision(raw ?? await fs.readFile(capturePath));
    const detailDelta = before && detailSnapshotDelta(before, data, baseRevision, detailRevision, new Set([...ids, ...skippedIds]));
    return detailDelta ? { ...result, detailDelta } : { ...result, data, detailRevision };
  };
  if (!ids.length && skippedIds.size) return snapshotResponse(await markSkippedRealproDetails(skippedIds));
  if (!ids.length) throw new Error("詳細取得対象の部屋IDがありません。");
  const encoded = Buffer.from(JSON.stringify(ids), "utf8").toString("base64");
  const scriptPath = path.join(ROOT, "automation", "capture_chrome_mac.py");
  const startedAt = Date.now();
  beginCaptureProgress({
    phase: "details",
    label: "候補の詳細を確認中",
    rooms: ids.length + skippedIds.size,
    totalDetails: ids.length,
  });
  return new Promise((resolve, reject) => {
    const child = spawnCapturePython([scriptPath, "--retry-realpro-detail-ids-json", encoded]);
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      updateCaptureProgressFromOutput(text);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", async (code) => {
      if (code !== 0) {
        failCaptureProgress(stderr || stdout);
        reject(new Error((stderr || stdout || `リアプロ対象詳細取得に失敗しました。終了コード: ${code}`).trim()));
        return;
      }
      try {
      const jsonLine = stdout.trim().split(/\n+/).reverse().find((line) => line.trim().startsWith("{"));
      const result = JSON.parse(jsonLine || "{}");
      const raw = await fs.readFile(capturePath);
      const data = JSON.parse(raw);
      if (Number(result.updatedCount || 0) < ids.length) {
        const reason = Array.isArray(result.errors) && result.errors.length ? ` 原因: ${result.errors[0]}` : "";
        const message = `リアプロ詳細は${ids.length}戸中${Number(result.updatedCount || 0)}戸のみ確認できました。確認済みデータは保存済みです。${reason}`;
        failCaptureProgress(message);
        reject(new Error(message));
        return;
      }
      for (const room of data?.realpro?.rooms || []) {
        if (!skippedIds.has(String(room.realproRoomId || ""))) continue;
        room.detailCaptureStatus = "候補外のため省略";
        room.detailCaptureReason = "現在の条件では候補外と確定したため詳細取得を省略";
      }
      if (skippedIds.size) {
        await writeJsonAtomically(capturePath, data);
      }
      resolve(await snapshotResponse({
        ...result,
        timing: {
          mode: "target-details",
          elapsedMs: Date.now() - startedAt,
        },
        output: stdout.trim(),
        data,
      }, skippedIds.size ? null : raw));
      completeCaptureProgress(data);
      } catch (error) {
        failCaptureProgress(error.message);
        reject(error);
      }
    });
  });
}

async function markSkippedRealproDetails(skippedIds) {
  const capturePath = path.join(DATA_DIR, "chrome_capture.json");
  const data = JSON.parse(await fs.readFile(capturePath, "utf8"));
  let skippedCount = 0;
  for (const room of data?.realpro?.rooms || []) {
    if (!skippedIds.has(String(room.realproRoomId || ""))) continue;
    room.detailCaptureStatus = "候補外のため省略";
    room.detailCaptureReason = "現在の条件では候補外と確定したため詳細取得を省略";
    skippedCount += 1;
  }
  await writeJsonAtomically(capturePath, data);
  return {
    filename: "data/chrome_capture.json",
    requestedTargetCount: 0,
    targetCount: 0,
    updatedCount: 0,
    skippedCount,
    remainingUnknownWebAd: 0,
    remainingApplicationCountUnknown: 0,
    data,
  };
}

function runESeikatsuCacheCapture(url) {
  const eSeikatsuPages = clampPageCount(url.searchParams.get("eseikatsuPages") ?? url.searchParams.get("pages"), 1, 200, 1);
  const eSeikatsuPageSize = clampPageCount(url.searchParams.get("pageSize") ?? url.searchParams.get("eseikatsuPageSize"), 20, 200, 100);
  const eSeikatsuConcurrency = clampPageCount(url.searchParams.get("concurrency") ?? url.searchParams.get("eseikatsuConcurrency"), 1, 10, 5);
  if (url.searchParams.get("restart") === "1") stopActiveESeikatsuCacheCapture();
  if (activeESeikatsuCacheCapture?.promise) return activeESeikatsuCacheCapture.promise;
  const operation = {
    child: null,
    promise: null,
    reject: null,
    cancelled: false,
  };
  const scriptPath = path.join(ROOT, "automation", "capture_chrome_mac.py");
  beginCaptureProgress({
    phase: "compare",
    label: "いい生活全件情報を取得中",
    totalPages: eSeikatsuPages,
    eSeikatsuTotalPages: eSeikatsuPages,
    currentPage: 0,
    eSeikatsuCurrentPage: 0,
    message: `いい生活全件を確認中です。0/${eSeikatsuPages}ページ`,
  });
  let operationPromise;
  operationPromise = new Promise((resolve, reject) => {
    operation.reject = reject;
    const startedAt = Date.now();
    const child = spawnCapturePython([
      scriptPath,
      "--eseikatsu-cache-json",
      "--eseikatsu-pages",
      String(eSeikatsuPages),
      "--eseikatsu-page-size",
      String(eSeikatsuPageSize),
      "--eseikatsu-concurrency",
      String(eSeikatsuConcurrency),
    ]);
    operation.child = child;
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      updateCaptureProgressFromOutput(text);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      if (operation.cancelled) return;
      if (activeESeikatsuCacheCapture?.promise === operationPromise) activeESeikatsuCacheCapture = null;
      failCaptureProgress(error.message);
      reject(error);
    });
    child.on("close", async (code) => {
      if (operation.cancelled) return;
      try {
        if (code !== 0) {
          if (activeESeikatsuCacheCapture?.promise === operationPromise) activeESeikatsuCacheCapture = null;
          failCaptureProgress(stderr || stdout);
          reject(new Error((stderr || stdout || `いい生活全件キャッシュ更新に失敗しました。終了コード: ${code}`).trim()));
          return;
        }
        const jsonLine = stdout.trim().split(/\n+/).reverse().find((line) => line.trim().startsWith("{"));
        const cacheResult = JSON.parse(jsonLine || "{}");
        let data = {};
        try {
          data = JSON.parse(await fs.readFile(path.join(DATA_DIR, "chrome_capture.json"), "utf8"));
        } catch (error) {
          if (error.code !== "ENOENT") {
            throw new Error("既存の取得データを読み込めないため上書きしません。", { cause: error });
          }
        }
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          throw new Error("既存の取得データの形式が不正なため上書きしません。");
        }
        const merged = await mergeESeikatsuCache(data);
        if (!merged.eSeikatsuCache?.used) {
          throw new Error(merged.eSeikatsuCache?.reason || "いい生活キャッシュを反映できませんでした。");
        }
        await writeJsonAtomically(path.join(DATA_DIR, "chrome_capture.json"), merged.data);
        completeCaptureProgress(merged.data);
        if (activeESeikatsuCacheCapture?.promise === operationPromise) activeESeikatsuCacheCapture = null;
        resolve({
          filename: "data/eseikatsu_full_cache.json",
          eSeikatsuPages,
          eSeikatsuPageSize,
          eSeikatsuConcurrency,
          cache: cacheResult,
          eSeikatsuCache: merged.eSeikatsuCache,
          data: merged.data,
          timing: {
            elapsedMs: Date.now() - startedAt,
            requestedPages: eSeikatsuPages,
            pageSize: eSeikatsuPageSize,
            concurrency: eSeikatsuConcurrency,
          },
          output: stdout.trim(),
        });
      } catch (error) {
        if (activeESeikatsuCacheCapture?.promise === operationPromise) activeESeikatsuCacheCapture = null;
        failCaptureProgress(error.message);
        reject(error);
      }
    });
  });
  operation.promise = operationPromise;
  activeESeikatsuCacheCapture = operation;
  return operationPromise;
}

function stopActiveESeikatsuCacheCapture() {
  const operation = activeESeikatsuCacheCapture;
  if (!operation) return;
  operation.cancelled = true;
  try {
    operation.child?.kill();
  } catch {
    // The process may already have exited.
  }
  operation.reject?.(new Error("いい生活全件取得を停止し、再検索を開始します。"));
  activeESeikatsuCacheCapture = null;
  failCaptureProgress("いい生活全件取得を停止し、再検索を開始します。");
}

async function mergeLatestCaptureWithESeikatsuCache() {
  const selected = await readSelectedCapture(DATA_DIR, "merge");
  const capturePath = path.join(ROOT, selected.filename);
  const data = selected.data;

  const merged = await mergeESeikatsuCache(data);
  if (merged.eSeikatsuCache?.used) {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await writeJsonAtomically(capturePath, merged.data);
    if (selected.selectionReason !== "approved-adoption") {
      const companionPath = path.join(DATA_DIR, capturePath.endsWith("extension_capture.json") ? "chrome_capture.json" : "extension_capture.json");
      await writeJsonAtomically(companionPath, merged.data);
    }
  }

  return {
    ok: Boolean(merged.eSeikatsuCache?.used),
    filename: capturePath.endsWith("extension_capture.json") ? "data/extension_capture.json" : "data/chrome_capture.json",
    eSeikatsuCache: merged.eSeikatsuCache,
    data: merged.data,
  };
}

async function executeStagedCapture(options) {
  try {
    const result = await stageRealproCapture({ ...options, dataDir: DATA_DIR, writeJson: writeJsonAtomically,
      validate: (data, expected) => summarizeRepairData(data, expected, data, () => null),
      capture: async ({ requested, outputPath, criteriaJson }) => {
        const url = new URL("http://localhost/capture");
        url.searchParams.set("realproPageNumbers", requested.join(","));
        url.searchParams.set("criteriaJson", criteriaJson);
        url.searchParams.set("skipRealproDetails", "1");
        return (await runChromeCapture(url, { outputPath, completeOnReturn: false, isolatedListOnly: true })).data;
      },
    });
    captureProgress = { ...captureProgress, status: "incomplete", phase: "list",
      label: "別保存先の一覧検証が終了", message: "原本は未採用です。作業IDで検証結果を確認してください。" };
    return result;
  } catch (error) { failCaptureProgress("別保存先の取得が停止しました。同じ作業IDの記録を確認してください。"); throw error; }
}

async function runRealproChunkCapture(url) {
  const explicitPageNumbers = parsePageNumbers(url.searchParams.get("realproPageNumbers"));
  const requestedPages = clampPageCount(url.searchParams.get("realproPages") ?? url.searchParams.get("pages"), 1, 200, 10);
  const requestedStartPage = clampPageCount(url.searchParams.get("realproStartPage") ?? url.searchParams.get("startPage"), 1, 10000, 1);
  const requestedPageNumbers = explicitPageNumbers.length
    ? explicitPageNumbers
    : Array.from({ length: requestedPages }, (_item, index) => requestedStartPage + index);
  const rawRealproTotalPages = url.searchParams.get("realproTotalPages");
  const realproTotalPages = rawRealproTotalPages == null || rawRealproTotalPages === ""
    ? 0
    : clampPageCount(rawRealproTotalPages, 1, 10000, 0);
  const reset = url.searchParams.has("reset") ? url.searchParams.get("reset") === "1" : requestedStartPage === 1;
  const searchSessionId = String(url.searchParams.get("searchSessionId") || "").trim().slice(0, 120);
  const preservePrevious = url.searchParams.get("preservePrevious") === "1";
  const existingData = await readCurrentCaptureData();
  const requestedCriteria = normalizeCriteriaJson(url.searchParams.get("criteriaJson") || "");
  const sameSession = existingData && realproChunkSessionMatches(existingData, {
    capturedAt: new Date().toISOString(),
    meta: { criteriaJson: requestedCriteria, realproCapturedAt: new Date().toISOString() },
    realpro: { criteriaJson: requestedCriteria, listSort: REALPRO_LIST_SORT },
  }, { allowDifferentDate: preservePrevious });
  const existingPageNumbers = !reset && sameSession
    ? new Set((existingData?.realpro?.pageCaptures || [])
      .filter((page) => (!searchSessionId || String(page?.searchSessionId || "") === searchSessionId)
        && validRealproPageCapture(page))
      .map((page) => Number(page?.pageNumber || 0))
      .filter((page) => page > 0))
    : new Set();
  const skippedPageNumbers = requestedPageNumbers.filter((page) => existingPageNumbers.has(page));
  const realproPageNumbers = requestedPageNumbers.filter((page) => !existingPageNumbers.has(page));

  if (!realproPageNumbers.length && existingData) {
    return {
      filename: "data/chrome_capture.json",
      data: existingData,
      realproPages: 0,
      realproStartPage: requestedStartPage,
      realproPageNumbers: [],
      skippedPageNumbers,
      skippedAll: true,
      realproChunkCache: {
        filename: "data/realpro_chunk_cache.json",
        reset: false,
        latestStartPage: requestedStartPage,
        latestPages: 0,
        latestFetchedRooms: 0,
        accumulatedRooms: existingData?.realpro?.rooms?.length || 0,
        accumulatedPages: existingPageNumbers.size,
        expectedPages: realproTotalPages,
        skippedPageNumbers,
      },
    };
  }
  const realproStartPage = realproPageNumbers[0];
  const realproPages = realproPageNumbers.length;
  url.searchParams.set("realproPages", String(realproPages));
  url.searchParams.set("realproStartPage", String(realproStartPage));
  url.searchParams.set("realproPageNumbers", realproPageNumbers.join(","));
  url.searchParams.set("eseikatsuPages", url.searchParams.get("eseikatsuPages") || "1");
  url.searchParams.set("useESeikatsuCache", url.searchParams.get("useESeikatsuCache") || "1");
  url.searchParams.set("skipRealproDetails", "1");

  const outputPath = path.join(DATA_DIR, `.realpro-chunk-${process.pid}-${Date.now()}.json`);
  const capturedRoomIds = new Set();
  const changedRoomIds = new Set();
  let result;
  let merged;
  let pendingPages;
  try {
    // Commit each validated batch before requesting another one from Chrome.
    const checkpointPages = 5;
    for (let offset = 0; offset < realproPages; offset += checkpointPages) {
      pendingPages = realproPageNumbers.slice(offset, offset + checkpointPages);
      const batchUrl = new URL(url);
      batchUrl.searchParams.set("realproStartPage", String(pendingPages[0]));
      batchUrl.searchParams.set("realproPages", String(pendingPages.length));
      batchUrl.searchParams.set("realproPageNumbers", pendingPages.join(","));
      result = await runChromeCapture(batchUrl, { outputPath, completeOnReturn: false });
      merged = await mergeRealproChunk(result.data, {
        realproStartPage: pendingPages[0],
        realproPages: pendingPages.length,
        realproTotalPages,
        reset: offset === 0 && reset,
        requestedPageNumbers: pendingPages,
        capturedPageNumbers: pendingPages,
        skippedPageNumbers: offset === 0 ? skippedPageNumbers : [],
        searchSessionId,
        preservePrevious,
        existingData: merged?.data || (sameSession ? existingData : null),
      });
      for (const id of merged.cacheMeta.capturedRoomIds) capturedRoomIds.add(id);
      for (const id of merged.cacheMeta.changedRoomIds) changedRoomIds.add(id);
    }
    if (merged.cacheMeta.countReconciliation.matches || merged.data.realpro.candidateReadiness?.canBuildCandidates) {
      completeCaptureProgress(merged.data);
      if (!merged.cacheMeta.countReconciliation.matches) {
        captureProgress = { ...captureProgress, label: "取得済み範囲の候補確認へ", message: "全件一致は未確認です。取得済みの部屋だけを詳細確認します。" };
      }
    } else {
      captureProgress = {
        ...captureProgress,
        status: "incomplete",
        phase: "list",
        label: "取得途中",
        rooms: merged.data.realpro.rooms.length,
        realproRooms: merged.data.realpro.rooms.length,
        message: `${merged.cacheMeta.accumulatedPages}ページ・${merged.cacheMeta.accumulatedRooms}戸を保存。全件確認は未完了です。`,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      ...result,
      filename: "data/chrome_capture.json",
      data: merged.data,
      realproStartPage,
      realproPages,
      realproPageNumbers,
      realproChunkCache: {
        ...merged.cacheMeta,
        reset,
        latestStartPage: realproStartPage,
        latestPages: realproPages,
        latestFetchedRooms: capturedRoomIds.size,
        requestedPageNumbers,
        capturedPageNumbers: realproPageNumbers,
        skippedPageNumbers,
        capturedRoomIds: [...capturedRoomIds],
        changedRoomIds: [...changedRoomIds],
      },
      skippedPageNumbers,
    };
  } catch (error) {
    const cause = String(error.message || error).trim().split(/\r?\n/).at(-1) || "";
    const timeout = cause.includes("Chrome CDP request timed out: Runtime.evaluate");
    const reason = timeout ? "専用Chromeのリアプロ一覧タブから読み取りの応答がありませんでした。" : cause.slice(0, 150);
    const position = pendingPages?.length ? `（対象ページ: ${pendingPages.join(", ")}）` : "";
    const saved = merged ? ` ${merged.cacheMeta.accumulatedPages}ページまで保存済みです。` : "";
    const failure = new Error(`${reason}${position}${saved}`, { cause: error });
    failure.statusCode = error.statusCode;
    failure.savedCheckpoint = Boolean(merged);
    failCaptureProgress(failure.message);
    throw failure;
  } finally {
    await fs.rm(outputPath, { force: true }).catch(() => {});
  }
}

function realproRepairPlan(data) {
  const realpro = data?.realpro || {};
  const meta = realpro.chunkMeta || {};
  const total = Number(meta.expectedPages || 0);
  const pages = realpro.pageCaptures || [];
  const session = String(meta.searchSessionId || data?.meta?.realproSearchSessionId || "");
  if (!Number.isInteger(total) || total < 1 || total > 10000 || pages.length !== total
    || new Set(pages.map((page) => Number(page.pageNumber))).size !== total
    || pages.some((page) => !validRealproPageCapture(page) || page.pageNumber > total
      || page.listSort !== REALPRO_LIST_SORT || (session && page.searchSessionId !== session))
    || realpro.listSort !== REALPRO_LIST_SORT) {
    throw new Error("当日の全ページ・並び順・検索セッションを確認できません。保存データは保持しています。");
  }
  const idPages = new Map();
  for (const page of pages) {
    for (const id of page.roomIds.map(String)) {
      idPages.set(id, [...(idPages.get(id) || []), Number(page.pageNumber)]);
    }
  }
  const duplicatePages = new Set([...idPages.values()].filter((values) => values.length > 1).flat());
  const targets = new Set();
  for (const page of duplicatePages) {
    for (const number of [page - 1, page, page + 1]) {
      if (number >= 1 && number <= total) targets.add(number);
    }
  }
  if (targets.size) targets.add(total);
  if (targets.size > 40) {
    throw new Error("再確認が必要な境界が40ページを超えました。全件再取得は自動実行せず、保存データを保持して停止します。");
  }
  return {
    pageNumbers: [...targets].sort((a, b) => a - b),
    duplicatePages: [...duplicatePages].sort((a, b) => a - b),
    summaryCounts: pages.map((page) => ({ page: page.pageNumber, total: page.summaryRooms })),
  };
}

function realproPageSearchKey(value) {
  const url = new URL(value);
  for (const key of [...url.searchParams.keys()]) {
    if (key === "page" || key.startsWith("codex_")) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.origin + url.pathname + "?" + url.searchParams.toString();
}

function validateRealproRepairRead(data, baseline, targets) {
  const pages = data?.realpro?.pageCaptures || [];
  const originals = new Map(baseline.realpro.pageCaptures.map((page) => [Number(page.pageNumber), page]));
  if (!realproChunkSessionMatches(baseline, data)
    || pages.length !== targets.length
    || new Set(pages.map((page) => page.pageNumber)).size !== targets.length
    || pages.some((page) => !targets.includes(Number(page.pageNumber))
      || !validRealproPageCapture(page)
      || page.listSort !== REALPRO_LIST_SORT
      || page.roomRowCount !== page.roomCount || page.roomAnchorCount !== page.roomCount
      || realproPageSearchKey(page.url) !== realproPageSearchKey(originals.get(Number(page.pageNumber))?.url))) {
    throw new Error("再取得ページ・検索条件・日付・行数が一致しません。元の保存データは保持しています。");
  }
  const ids = new Set((data.realpro.rooms || []).map((room) => String(room.realproRoomId || room.roomId || "")));
  if (pages.some((page) => page.roomIds.some((id) => !ids.has(String(id))))) {
    throw new Error("再取得ページの部屋IDに対応する情報がありません。保存データは保持しています。");
  }
}

function realproRepairReadKey(data) {
  return JSON.stringify([...data.realpro.pageCaptures].sort((a, b) => a.pageNumber - b.pageNumber)
    .map((page) => [page.pageNumber, page.roomIds.map(String), page.summaryRooms,
      page.roomCount, page.roomRowCount, page.roomAnchorCount, page.stopReason === "last-page-reached"]));
}

function summarizeRepairData(data, expected, baseline, verifyGeneration) {
  const rp = data?.realpro || {};
  const pages = rp.pageCaptures || [];
  const covered = new Set(), invalid = new Set(), ids = new Map(), invalidRows = new Set();
  const roomIds = (rp.rooms || []).map(room => String(room.realproRoomId || room.roomId || ""));
  const uniqueRooms = new Set(roomIds.filter(Boolean));
  const sourcePage = baseline?.realpro?.pageCaptures?.[0];
  const totals = [...new Set(pages.map(p => Number(p.summaryRooms) || 0))].sort((a,b) => a-b);
  let pageRows = 0;
  for (const p of pages) {
    const n = Number(p.pageNumber);
    if (!Number.isInteger(n) || n < 1 || n > expected || covered.has(n) || !validRealproPageCapture(p)) invalid.add(Number.isFinite(n) ? n : null);
    if (Number.isInteger(n) && n >= 1 && n <= expected) covered.add(n);
    const pageIds = Array.isArray(p.roomIds) ? p.roomIds.map(id => String(id ?? "")) : [];
    pageRows += Number(p.roomCount) || 0;
    if ([p.roomCount,p.roomRowCount,p.roomAnchorCount].some(count => count !== pageIds.length)
      || pageIds.some(id => !id || !uniqueRooms.has(id))) invalidRows.add(Number.isFinite(n) ? n : null);
    for (const id of pageIds.filter(Boolean)) {
      if (!ids.has(id)) ids.set(id, []);
      ids.get(id).push(n);
    }
  }
  const missingPageNumbers = Array.from({length:expected},(_,i)=>i+1).filter(n=>!covered.has(n));
  const duplicates = [...ids.values()].filter(values => values.length > 1);
  const last = pages.find(p => p.pageNumber === expected);
  const finalDisplayedTotal = Number(last?.summaryRooms) || null;
  const signedDisplayDifference = finalDisplayedTotal === null ? null : finalDisplayedTotal - uniqueRooms.size;
  const reasonCodes = [];
  if (!expected || missingPageNumbers.length) reasonCodes.push("MISSING_PAGES");
  if (invalid.size) reasonCodes.push("INVALID_PAGES");
  if (invalidRows.size || uniqueRooms.size !== roomIds.length || [...uniqueRooms].some(id => !ids.has(id))) reasonCodes.push("ROW_ID_MISMATCH");
  if (duplicates.length) reasonCodes.push("DUPLICATE_ROOM_IDS");
  if (signedDisplayDifference === null || Math.abs(signedDisplayDifference) > REALPRO_ROOM_COUNT_TOLERANCE) reasonCodes.push("DISPLAY_COUNT_MISMATCH");
  if (last?.stopReason !== "last-page-reached" || pages.some(p => p !== last && p.stopReason === "last-page-reached")) reasonCodes.push("INVALID_FINAL_PAGE");
  if (rp.listSort !== REALPRO_LIST_SORT || pages.some(p=>p.listSort !== REALPRO_LIST_SORT)) reasonCodes.push("SORT_MISMATCH");
  if (sourcePage && pages.some(p=>{try{return realproPageSearchKey(p.url)!==realproPageSearchKey(sourcePage.url);}catch{return true;}})) reasonCodes.push("SEARCH_MISMATCH");
  if (baseline && !realproChunkSessionMatches(baseline,data)) reasonCodes.push("CONDITIONS_OR_DATE_MISMATCH");
  if (totals.some(n=>n<=0)) reasonCodes.push("UNKNOWN_DISPLAY_TOTAL");
  const validTimestamp = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}T/.test(s) && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : null;
  const generations = pages.map(p=>verifyGeneration(p));
  const generationStatus = new Set(generations.filter(Boolean)).size > 1 ? "mismatch" : !pages.length || generations.some(g=>!g) ? "unknown" : "verified";
  if (generationStatus === "mismatch") reasonCodes.push("GENERATION_MISMATCH");
  return { expectedPages:expected, capturedPages:covered.size, missingPageNumbers, invalidPageNumbers:[...invalid],
    rowMismatchPages:[...invalidRows], pageRows, uniqueRooms:uniqueRooms.size,
    duplicateRoomIdCount:duplicates.length, duplicateExtraRows:duplicates.reduce((sum,p)=>sum+p.length-1,0),
    duplicateBoundaryPages:[...new Set(duplicates.flat())].sort((a,b)=>a-b),
    displayedTotals:totals, finalDisplayedTotal, signedDisplayDifference, missingRoomCount:null, missingRoomsIdentified:false,
    generationStatus, capturedAt:validTimestamp(data?.meta?.realproCapturedAt || data?.capturedAt),
    pageCapturedAt:pages.filter(p=>Number.isInteger(p.pageNumber)).map(p=>({page:p.pageNumber, capturedAt:validTimestamp(p.capturedAt)})),
    matches:reasonCodes.length===0, reasonCodes };
}

function repairRequiresNewList(message) {
  const error = new Error(`一覧の再取得が必要：${message} 保存済み一覧は保持し、自動再取得は行いません。`);
  error.code = "REALPRO_NEW_LIST_REQUIRED";
  error.statusCode = 409;
  return error;
}

// No source-provided snapshot proof has been verified for the production adapter.
// A trusted adapter (or an isolated test) can supply a page verifier, never a request value.
async function repairRealproBoundaries(original, url, verifyGeneration = () => null) {
  const criteria = normalizeCriteriaJson(url.searchParams.get("criteriaJson") || "");
  const storedCriteria = normalizeCriteriaJson(original?.meta?.criteriaJson ?? original?.realpro?.criteriaJson ?? "");
  if (!original || !criteria || criteria !== storedCriteria
    || localDateKey(original.meta?.realproCapturedAt || original.capturedAt) !== localDateKey(new Date().toISOString())) {
    throw repairRequiresNewList("当日・同一条件の保存データを確認できませんでした。");
  }
  const expectedRaw = Number(original?.realpro?.chunkMeta?.expectedPages);
  const expected = Number.isInteger(expectedRaw) && expectedRaw >= 1 && expectedRaw <= 10000 ? expectedRaw : 0;
  const source = summarizeRepairData(original, expected, original, verifyGeneration);
  const sourcePages = original?.realpro?.pageCaptures || [];
  const reportPath = path.join(DATA_DIR, "realpro_boundary_repair_report.json");
  const fingerprint = createHash("sha256").update(JSON.stringify([
    original.meta?.realproCapturedAt || original.capturedAt,
    sourcePages.map((page) => [page.pageNumber, page.roomIds, page.summaryRooms]),
  ])).digest("hex");
  const previousReport = await fs.readFile(reportPath, "utf8").then(JSON.parse).catch(() => null);
  if (previousReport?.fingerprint === fingerprint) {
    throw repairRequiresNewList("同じ保存データは境界確認済みです。診断結果を確認してください。");
  }
  const report = { schemaVersion: 2, fingerprint, status: "running", startedAt: new Date().toISOString(), source, rounds: [] };
  const backupDir = await fs.mkdtemp(path.join(DATA_DIR, "boundary-repair-backup-"));
  const originalFiles = new Map();
  for (const name of ["chrome_capture.json", "realpro_chunk_cache.json"]) {
    originalFiles.set(name, await fs.readFile(path.join(DATA_DIR, name), "utf8"));
    await fs.copyFile(path.join(DATA_DIR, name), path.join(backupDir, name));
  }
  report.backupDirectory = path.basename(backupDir);
  await writeJsonAtomically(reportPath, report);
  const outputPath = path.join(DATA_DIR, `.realpro-repair-${process.pid}-${Date.now()}.json`);
  let working = original;
  let candidate;
  try {
    let plan;
    try { plan = realproRepairPlan(original); }
    catch { report.reasonCodes = [...source.reasonCodes,"BOUNDARY_PLAN_REJECTED"]; throw repairRequiresNewList("対象ページの範囲または全ページの記録を確認できません。"); }
    if (!plan.pageNumbers.length) throw repairRequiresNewList("部分的に再確認する対象を特定できません。");
    for (let round = 0; round < 2; round += 1) {
      if (!plan.pageNumbers.length) break;
      const targets = plan.pageNumbers;
      const entry = { round: round + 1, pageNumbers: targets, duplicatePages: plan.duplicatePages,
        readStartedAt:new Date().toISOString(), readCompletedAt:null, sourceDisplayedTotals:source.displayedTotals,
        localReadStability:"unknown", globalReconciliation:"unknown", temporalCompatibility:"unknown",
        adoptionDecision:"not-adopted", reasonCodes:[] };
      report.rounds.push(entry);
      await writeJsonAtomically(reportPath, report);
      const reads = [];
      // Two consecutive reads must agree; never accept a moving page boundary.
      for (let pass = 0; pass < 2; pass += 1) {
        let collected;
        for (let offset = 0; offset < targets.length; offset += 5) {
          const batch = targets.slice(offset, offset + 5);
          const readUrl = new URL(url);
          readUrl.searchParams.set("realproPages", String(batch.length));
          readUrl.searchParams.set("realproStartPage", String(batch[0]));
          readUrl.searchParams.set("realproPageNumbers", batch.join(","));
          readUrl.searchParams.set("skipRealproDetails", "1");
          readUrl.searchParams.set("useESeikatsuCache", "1");
          const result = await runChromeCapture(readUrl, { outputPath, completeOnReturn: false });
          validateRealproRepairRead(result.data, working, batch);
          collected = collected ? {
            ...result.data,
            realpro: { ...result.data.realpro,
              rooms: [...collected.realpro.rooms, ...result.data.realpro.rooms],
              pageCaptures: [...collected.realpro.pageCaptures, ...result.data.realpro.pageCaptures] },
          } : result.data;
        }
        reads.push(collected);
      }
      entry.readCompletedAt = new Date().toISOString();
      entry.rereadDisplayedTotals = reads.map(read => [...new Set(read.realpro.pageCaptures.map(p=>Number(p.summaryRooms)||0))].sort((a,b)=>a-b));
      entry.localReadStability = realproRepairReadKey(reads[0]) === realproRepairReadKey(reads[1]) ? "match" : "mismatch";
      if (entry.localReadStability !== "match" || entry.rereadDisplayedTotals.some(t=>t.length!==1 || t[0]<=0)) {
        entry.reasonCodes.push(entry.localReadStability !== "match" ? "LOCAL_READ_MISMATCH" : "REREAD_DISPLAY_TOTAL_UNSTABLE");
        throw repairRequiresNewList("再読取の内容または表示総数が安定していません。");
      }
      candidate = await mergeRealproChunk(reads[1], {
        realproStartPage: targets[0], realproPages: targets.length,
        realproTotalPages: original.realpro.chunkMeta.expectedPages,
        reset: false, capturedPageNumbers: targets, requestedPageNumbers: targets,
        replacePageNumbers: targets, existingData: working, persist: false,
        searchSessionId: String(original.realpro.chunkMeta.searchSessionId || original.meta?.realproSearchSessionId || ""),
      });
      working = candidate.data;
      entry.provisional = summarizeRepairData(working, expected, original, verifyGeneration);
      entry.globalReconciliation = entry.provisional.matches ? "match" : "mismatch";
      entry.reasonCodes.push(...entry.provisional.reasonCodes);
      const evidence = [...sourcePages, ...reads.flatMap(read=>read.realpro.pageCaptures)].map(p=>verifyGeneration(p));
      const differentTotals = source.displayedTotals.length !== 1 || source.displayedTotals[0] !== entry.rereadDisplayedTotals[1][0];
      entry.temporalCompatibility = differentTotals || new Set(evidence.filter(Boolean)).size > 1 ? "mismatch"
        : evidence.every(Boolean) ? "verified" : "unknown";
      if (entry.temporalCompatibility !== "verified") {
        entry.reasonCodes.push(differentTotals ? "SOURCE_AND_REREAD_TOTALS_DIFFER"
          : entry.temporalCompatibility === "mismatch" ? "GENERATION_MISMATCH" : "SNAPSHOT_GENERATION_UNVERIFIED");
        throw repairRequiresNewList(`局所読取は一致しましたが、取得時点の互換性を確認できません（全体照合：${entry.globalReconciliation === "match" ? "一致" : "不一致"}）。`);
      }
      await writeJsonAtomically(reportPath, report);
      if (entry.globalReconciliation === "match" && candidate.cacheMeta.countReconciliation.matches) {
        if (!candidate.cacheMeta.endReached) throw new Error("最終ページの到達を再確認できません。保存データを保持して停止しました。");
        for (const [name, contents] of originalFiles) {
          if (await fs.readFile(path.join(DATA_DIR, name), "utf8") !== contents) {
            throw new Error("再確認中に保存データが別の処理で変わりました。上書きせず停止しました。");
          }
        }
        try {
          await writeJsonAtomically(path.join(DATA_DIR, "realpro_chunk_cache.json"), candidate.cache);
          await writeJsonAtomically(path.join(DATA_DIR, "chrome_capture.json"), working);
        } catch (error) {
          for (const [name, contents] of originalFiles) {
            const destination = path.join(DATA_DIR, name);
            if (await fs.readFile(destination, "utf8") === contents) continue;
            const staging = path.join(backupDir, `restore-${name}`);
            await fs.copyFile(path.join(backupDir, name), staging);
            await fs.rename(staging, destination);
          }
          throw new Error("境界確認結果の保存に失敗し、元データへ戻しました。バックアップも保持しています。", { cause: error });
        }
        entry.adoptionDecision = "adopted";
        report.status = "complete";
        report.completedAt = new Date().toISOString();
        await writeJsonAtomically(reportPath, report);
        completeCaptureProgress(working);
        return { filename: "data/chrome_capture.json", data: working, repaired: true, realproChunkCache: candidate.cacheMeta };
      }
      const next = realproRepairPlan(working);
      if (JSON.stringify(next.duplicatePages) === JSON.stringify(plan.duplicatePages)) break;
      plan = next;
    }
    throw repairRequiresNewList("局所読取は一致しましたが、仮結合後の全体の件数・重複を解決できませんでした。");
  } catch (error) {
    report.status = "stopped";
    const entry = report.rounds.at(-1);
    if (entry && !entry.reasonCodes.length) {
      entry.reasonCodes.push(/ログイン|login/i.test(error.message) ? "LOGIN_REQUIRED" : /timed out|timeout/i.test(error.message) ? "READ_TIMEOUT" : "REPAIR_FAILED");
    }
    report.completedAt = new Date().toISOString();
    // Keep diagnostics aggregate-only: no IDs, page URLs, script text, or credentials.
    await writeJsonAtomically(reportPath, report);
    throw error;
  } finally {
    await fs.rm(outputPath, { force: true }).catch(() => {});
  }
}

function validRealproPageCapture(page) {
  const pageNumber = Number(page?.pageNumber || 0);
  const roomCount = Number(page?.roomCount || 0);
  let urlPage = -1;
  try {
    const url = new URL(page?.url || "");
    if (!url.searchParams.has("page")) return false;
    urlPage = Number(url.searchParams.get("page"));
  } catch {
    return false;
  }
  return Number.isInteger(pageNumber) && pageNumber > 0
    && urlPage === pageNumber - 1
    && roomCount > 0 && Number(page?.summaryRooms || 0) > 0
    && page?.stopReason !== "structured-capture-failed"
    && Array.isArray(page?.roomIds) && page.roomIds.length === roomCount;
}

async function mergeRealproChunk(chunkData, options) {
  const cachePath = path.join(DATA_DIR, "realpro_chunk_cache.json");
  const searchSessionId = String(options.searchSessionId || "");
  const rawChunkRooms = Array.isArray(chunkData?.realpro?.rooms) ? chunkData.realpro.rooms : [];
  const chunkRooms = rawChunkRooms.map((room) => ({
    ...room,
    ...(searchSessionId ? { lastSeenSearchSession: searchSessionId } : {}),
  }));
  const rawChunkPages = Array.isArray(chunkData?.realpro?.pageCaptures) ? chunkData.realpro.pageCaptures : [];
  const chunkPages = rawChunkPages.map((page) => ({
    ...page,
    ...(searchSessionId ? { searchSessionId } : {}),
  }));
  const requested = options.capturedPageNumbers || [];
  const received = chunkPages.map((page) => Number(page?.pageNumber || 0));
  if (requested.length !== received.length
    || new Set(received).size !== received.length
    || requested.some((pageNumber) => !received.includes(Number(pageNumber)))
    || chunkPages.some((page) => !validRealproPageCapture(page))) {
    const error = new Error(`リアプロ取得ページが一致しません。要求: ${requested.join(",")}; 取得: ${received.join(",")}。保存済みデータは変更していません。`);
    error.statusCode = 409;
    throw error;
  }
  let previous = null;
  if (!options.reset) {
    try {
      previous = JSON.parse(await fs.readFile(cachePath, "utf8"));
    } catch {
      previous = null;
    }
    if (previous && !realproChunkSessionMatches(previous.data, chunkData, { allowDifferentDate: options.preservePrevious })) {
      previous = null;
    }
    // chrome_capture.json は詳細取得のたびに更新されるため、一覧用キャッシュより
    // 新しい。キャッシュに詳細がなくても、現在ファイルの判定結果を優先して残す。
    if (options.existingData && realproChunkSessionMatches(options.existingData, chunkData, { allowDifferentDate: options.preservePrevious })) {
      const existingRooms = Array.isArray(options.existingData?.realpro?.rooms) ? options.existingData.realpro.rooms : [];
      const existingPages = Array.isArray(options.existingData?.realpro?.pageCaptures) ? options.existingData.realpro.pageCaptures : [];
      previous = {
        startedAt: previous?.startedAt || options.existingData.capturedAt || new Date().toISOString(),
        chunks: Array.isArray(previous?.chunks) && previous.chunks.length ? previous.chunks : [{
            startPage: Number(options.existingData?.realpro?.startPage || 1),
            pages: existingPages.length || 1,
            fetchedRooms: existingRooms.length,
            pageNumbers: existingPages.map((page) => page.pageNumber).filter(Boolean),
            capturedAt: options.existingData.capturedAt || new Date().toISOString(),
            source: "capture_before_refresh",
          }],
        data: options.existingData,
      };
    }
    if (!previous) {
      try {
        const currentData = JSON.parse(await fs.readFile(path.join(DATA_DIR, "chrome_capture.json"), "utf8"));
        const currentRooms = Array.isArray(currentData?.realpro?.rooms) ? currentData.realpro.rooms : [];
        const currentPages = Array.isArray(currentData?.realpro?.pageCaptures) ? currentData.realpro.pageCaptures : [];
        if ((currentRooms.length || currentPages.length) && realproChunkSessionMatches(currentData, chunkData, { allowDifferentDate: options.preservePrevious })) {
          previous = {
            startedAt: currentData.capturedAt || new Date().toISOString(),
            chunks: [{
              startPage: Number(currentData?.realpro?.startPage || 1),
              pages: currentPages.length || 1,
              fetchedRooms: currentRooms.length,
              pageNumbers: currentPages.map((page) => page.pageNumber).filter(Boolean),
              capturedAt: currentData.capturedAt || new Date().toISOString(),
              source: "chrome_capture_fallback",
            }],
            data: currentData,
          };
        }
      } catch {
        previous = null;
      }
    }
  }

  const previousData = previous?.data || {};
  const previousRealpro = previousData.realpro || {};
  const previousRooms = Array.isArray(previousRealpro.rooms) ? previousRealpro.rooms : [];
  const previousRoomMap = new Map(previousRooms.map((room) => [roomIdentityKey(room), room]));
  const capturedRoomIds = chunkRooms.map((room) => String(room?.realproRoomId || room?.roomId || "").trim()).filter(Boolean);
  const changedRoomIds = chunkRooms
    .filter((room) => {
      const previousRoom = previousRoomMap.get(roomIdentityKey(room));
      return !previousRoom || roomListFingerprint(previousRoom) !== roomListFingerprint(room);
    })
    .map((room) => String(room?.realproRoomId || room?.roomId || "").trim())
    .filter(Boolean);
  let mergedRoomsBeforePrune = dedupeRooms([
    ...previousRooms,
    ...chunkRooms,
  ]);
  const replacingPages = new Set(options.replacePageNumbers || []);
  if (replacingPages.size && (replacingPages.size !== received.length
    || received.some((page) => !replacingPages.has(page)))) {
    throw new Error("境界再確認の置換ページが一致しません。");
  }
  const mergedPageCaptures = mergePageCaptures([
    ...(Array.isArray(previousRealpro.pageCaptures) ? previousRealpro.pageCaptures : [])
      .filter((page) => !replacingPages.has(Number(page?.pageNumber))
        && (!searchSessionId || String(page?.searchSessionId || "") === searchSessionId)
        && validRealproPageCapture(page)),
    ...chunkPages,
  ]);
  if (replacingPages.size) {
    // A refreshed page replaces its old membership, including removed rooms.
    // The original capture is backed up by the repair caller before committing.
    const referencedIds = new Set(mergedPageCaptures.flatMap((page) => page.roomIds || []).map(String));
    mergedRoomsBeforePrune = mergedRoomsBeforePrune.filter((room) =>
      referencedIds.has(String(room.realproRoomId || room.roomId || "")));
  }
  const chunkESeikatsuRooms = Array.isArray(chunkData?.eSeikatsu?.rooms) ? chunkData.eSeikatsu.rooms : [];
  const previousESeikatsuRooms = Array.isArray(previousData?.eSeikatsu?.rooms) ? previousData.eSeikatsu.rooms : [];
  const preservePreviousESeikatsu = !options.reset && previousESeikatsuRooms.length > chunkESeikatsuRooms.length;
  const previousExpectedPagesRaw = !searchSessionId
    || String(previousRealpro.chunkMeta?.searchSessionId || "") === searchSessionId
    ? Number(previousRealpro.chunkMeta?.expectedPages || 0)
    : 0;
  const previousMaxCapturedPage = Math.max(
    0,
    ...mergedPageCaptures.map((page) => Number(page?.pageNumber || 0)).filter(Number.isFinite),
  );
  const previousExpectedPages = previousExpectedPagesRaw >= previousMaxCapturedPage
    ? previousExpectedPagesRaw
    : 0;
  const latestCapturedPageNumbers = chunkPages
    .map((page) => Number(page?.pageNumber || 0))
    .filter((pageNumber) => Number.isFinite(pageNumber) && pageNumber > 0);
  const latestCapturedPages = new Set(latestCapturedPageNumbers).size;
  const endReached = mergedPageCaptures.some((page) => page?.stopReason === "last-page-reached");
  const detectedLastPage = endReached
    ? Math.max(...mergedPageCaptures.filter((page) => page.stopReason === "last-page-reached").map((page) => Number(page.pageNumber)))
    : 0;
  const expectedPages = Number(
    options.realproTotalPages
    || previousExpectedPages
    || detectedLastPage
    || 0
  );
  const sessionPageCaptures = searchSessionId
    ? mergedPageCaptures.filter((page) => String(page?.searchSessionId || "") === searchSessionId)
    : mergedPageCaptures;
  const capturedPageNumbers = new Set(sessionPageCaptures.map((page) => Number(page?.pageNumber || 0)).filter(Boolean));
  const complete = Boolean(expectedPages && [...Array(expectedPages)].every((_, index) => capturedPageNumbers.has(index + 1)));
  const mergedRooms = complete && searchSessionId
    ? mergedRoomsBeforePrune.filter((room) => String(room?.lastSeenSearchSession || "") === searchSessionId)
    : mergedRoomsBeforePrune;
  const listedRooms = Number(String(chunkData?.realpro?.rawText || "").match(/([0-9,]+)\s*戸/)?.[1]?.replace(/,/g, "")) || 0;
  const pageRows = sessionPageCaptures.reduce((sum, page) => sum + Number(page?.roomCount || 0), 0);
  const idPages = new Map();
  for (const page of sessionPageCaptures) {
    for (const roomId of page?.roomIds || []) {
      const key = String(roomId || "");
      if (!key) continue;
      idPages.set(key, [...(idPages.get(key) || []), Number(page.pageNumber || 0)]);
    }
  }
  const countReconciliation = {
    listedRooms,
    pageRows,
    uniqueRooms: mergedRooms.length,
    summaryRoomTotals: [...new Set(sessionPageCaptures.map((page) => Number(page?.summaryRooms || 0)))],
    finalSummaryRooms: Number(sessionPageCaptures.find((page) => Number(page?.pageNumber || 0) === expectedPages)?.summaryRooms || 0),
    duplicateRoomIds: [...idPages].filter(([, pages]) => pages.length > 1)
      .map(([roomId, pages]) => ({ roomId, pages })),
    rowMismatchPages: sessionPageCaptures.filter((page) => Number(page.roomRowCount || 0) !== Number(page.roomCount || 0)
      || Number(page.roomAnchorCount || 0) !== Number(page.roomCount || 0))
      .map((page) => Number(page.pageNumber || 0)),
    sortConsistent: sessionPageCaptures.every((page) => page?.listSort === REALPRO_LIST_SORT),
    toleranceRooms: REALPRO_ROOM_COUNT_TOLERANCE,
  };
  countReconciliation.matches = Boolean(complete && listedRooms > 0
    && countReconciliation.sortConsistent && pageRows === mergedRooms.length
    && Math.abs(listedRooms - mergedRooms.length) <= REALPRO_ROOM_COUNT_TOLERANCE
    && !countReconciliation.duplicateRoomIds.length && !countReconciliation.rowMismatchPages.length
    && countReconciliation.summaryRoomTotals.length > 0
    && countReconciliation.summaryRoomTotals.every((total) => total > 0)
    && countReconciliation.finalSummaryRooms > 0
    && Math.abs(countReconciliation.finalSummaryRooms - mergedRooms.length) <= REALPRO_ROOM_COUNT_TOLERANCE);

  const data = {
    ...chunkData,
    capturedAt: new Date().toISOString(),
    meta: {
      ...(chunkData.meta || {}),
      realproCapturedAt: chunkData.meta?.realproCapturedAt || chunkData.capturedAt || new Date().toISOString(),
      ...(searchSessionId ? { realproSearchSessionId: searchSessionId } : {}),
    },
    eSeikatsu: preservePreviousESeikatsu ? previousData.eSeikatsu : chunkData.eSeikatsu,
    realpro: {
      ...(chunkData.realpro || {}),
      rooms: mergedRooms,
      pageCaptures: mergedPageCaptures,
      chunked: true,
      chunkMeta: {
        reset: options.reset,
        latestStartPage: options.realproStartPage,
        latestPages: options.realproPages,
        accumulatedRooms: mergedRooms.length,
        accumulatedPages: capturedPageNumbers.size,
        historicalPages: mergedPageCaptures.length,
        expectedPages,
        endReached,
        detectedLastPage,
        complete,
        countReconciliation,
        searchSessionId,
        currentSessionCapturedPageNumbers: [...capturedPageNumbers].sort((a, b) => a - b),
        retainedPreviousRooms: Math.max(mergedRooms.length - chunkRooms.length, 0),
        requestedPageNumbers: options.requestedPageNumbers || [],
        capturedPageNumbers: options.capturedPageNumbers || chunkPages.map((page) => page.pageNumber).filter(Boolean),
        skippedPageNumbers: options.skippedPageNumbers || [],
      },
    },
  };

  if (typeof RealproCandidatePolicy !== "undefined") {
    const retainedIds = new Set(mergedRooms.map(room => String(room.realproRoomId || room.roomId || "")));
    const policy = RealproCandidatePolicy.prepare({ realpro: { ...data.realpro,
      rooms: [...previousRooms, ...chunkRooms].filter(room => retainedIds.has(String(room.realproRoomId || room.roomId || ""))),
      candidateHoldRoomIds: options.reset ? [] : previousRealpro.candidateHoldRoomIds || [],
    } }, expectedPages);
    data.realpro.candidateReadiness = policy.assessment;
    data.realpro.candidateHoldRoomIds = policy.heldRoomIds;
  }
  const cache = {
    startedAt: options.reset ? data.capturedAt : previous?.startedAt || data.capturedAt,
    updatedAt: data.capturedAt,
    chunks: [
      ...(options.reset ? [] : Array.isArray(previous?.chunks) ? previous.chunks : []),
      {
        startPage: options.realproStartPage,
        pages: options.realproPages,
        fetchedRooms: chunkRooms.length,
        pageNumbers: chunkPages.map((page) => page.pageNumber).filter(Boolean),
        requestedPageNumbers: options.requestedPageNumbers || [],
        skippedPageNumbers: options.skippedPageNumbers || [],
        capturedAt: chunkData.capturedAt || data.capturedAt,
        searchSessionId,
      },
    ],
    data,
  };

  if (options.persist !== false) {
    await writeJsonAtomically(cachePath, cache);
    await writeJsonAtomically(path.join(DATA_DIR, "chrome_capture.json"), data);
  }

  return {
    data,
    cache,
    cacheMeta: {
      filename: "data/realpro_chunk_cache.json",
      reset: options.reset,
      latestStartPage: options.realproStartPage,
      latestPages: options.realproPages,
      latestFetchedRooms: chunkRooms.length,
      accumulatedRooms: mergedRooms.length,
      accumulatedPages: capturedPageNumbers.size,
      historicalPages: mergedPageCaptures.length,
      expectedPages,
      endReached,
      detectedLastPage,
      complete,
      countReconciliation,
      requestedPageNumbers: options.requestedPageNumbers || [],
      capturedPageNumbers: options.capturedPageNumbers || chunkPages.map((page) => page.pageNumber).filter(Boolean),
      skippedPageNumbers: options.skippedPageNumbers || [],
      searchSessionId,
      capturedRoomIds,
      changedRoomIds,
      chunks: cache.chunks.length,
    },
  };
}

function realproChunkSessionMatches(previousData = {}, nextData = {}, options = {}) {
  if (String(previousData?.realpro?.listSort || "") !== String(nextData?.realpro?.listSort || "")) return false;
  const previousCriteria = normalizeCriteriaJson(previousData?.meta?.criteriaJson ?? previousData?.realpro?.criteriaJson ?? "");
  const nextCriteria = normalizeCriteriaJson(nextData?.meta?.criteriaJson ?? nextData?.realpro?.criteriaJson ?? "");
  if (previousCriteria && nextCriteria && previousCriteria !== nextCriteria) return false;

  if (options.allowDifferentDate && previousCriteria && nextCriteria) return true;

  const previousDate = localDateKey(previousData?.meta?.realproCapturedAt ?? previousData?.capturedAt);
  const nextDate = localDateKey(nextData?.meta?.realproCapturedAt ?? nextData?.capturedAt);
  return Boolean(previousDate && nextDate && previousDate === nextDate);
}

function localDateKey(value) {
  const date = new Date(value || "");
  if (Number.isNaN(date.getTime())) return "";
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function dedupeRooms(rooms) {
  const deduped = new Map();
  for (const room of rooms) {
    const key = roomIdentityKey(room);
    const current = deduped.get(key);
    deduped.set(key, current ? mergeRoomSnapshots(current, room) : room);
  }
  return [...deduped.values()];
}

const REALPRO_DETAIL_FIELDS = [
  "detailCheckedAt", "detailAvailabilityStatus",
  "adFee", "adFeeStatus", "equipment", "webAd", "imageReuse", "floorPlanReuse", "priorContact",
  "applicationCount", "applicationCountStatus", "applicationCountReason", "detailCaptureStatus",
  "detailCaptureReason", "detailHttpStatus", "detailTextLength", "detailTitle",
];

function roomListFingerprint(room = {}) {
  return JSON.stringify([
    room.building, room.address, room.line, room.station, room.accessMethod, room.walkMinutes,
    room.room, room.layout, room.area, room.rent, room.fee, room.status, room.availableDate, room.url,
  ].map((value) => String(value ?? "").normalize("NFKC").replace(/\s+/g, " ").trim()));
}

function mergeRoomSnapshots(current = {}, incoming = {}) {
  if (roomListFingerprint(current) !== roomListFingerprint(incoming)
    || (incoming.lastSeenSearchSession && current.lastSeenSearchSession !== incoming.lastSeenSearchSession)) return incoming;
  const merged = { ...current, ...incoming };
  for (const field of REALPRO_DETAIL_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(current, field)) merged[field] = current[field];
  }
  return merged;
}

function roomIdentityKey(room) {
  const realproRoomId = String(room?.realproRoomId || room?.roomId || "").trim();
  if (realproRoomId) return `id:${realproRoomId}`;
  return [
    room?.building,
    room?.room,
    room?.layout,
    room?.rent,
    room?.address,
  ].map((value) => String(value || "").replace(/\s+/g, "")).join("|");
}

function mergePageCaptures(pageCaptures) {
  const merged = new Map();
  for (const page of pageCaptures) {
    const normalized = normalizeRealproPageCapture(page);
    if (isInvalidRealproPageCapture(normalized)) continue;
    const pageNumber = Number(normalized?.pageNumber);
    const key = Number.isFinite(pageNumber) && pageNumber > 0 ? String(pageNumber) : String(merged.size + 1);
    const current = merged.get(key);
    merged.set(key, betterPageCapture(current, normalized));
  }
  return [...merged.values()].sort((a, b) => Number(a.pageNumber || 0) - Number(b.pageNumber || 0));
}

function isInvalidRealproPageCapture(page = {}) {
  const urlValue = String(page.url || "");
  if (urlValue.includes("realnetpro.com/index.php") && Number(page.roomCount || 0) <= 0) return true;
  if (!urlValue.includes("realnetpro.com/main.php") && Number(page.roomCount || 0) <= 0) return true;
  return false;
}

function normalizeRealproPageCapture(page = {}) {
  const urlPageNumber = extractPageNumberFromUrl(page.url);
  const pageNumber = urlPageNumber || Number(page.pageNumber) || 0;
  return {
    ...page,
    pageNumber,
    pageNumberSource: urlPageNumber ? "url" : page.pageNumberSource || "capture",
  };
}

function extractPageNumberFromUrl(urlValue = "") {
  try {
    const parsed = new URL(String(urlValue));
    const pageNumber = Number(parsed.searchParams.get("page"));
    return Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber + 1 : 0;
  } catch {
    const match = String(urlValue).match(/[?&]page=(\d+)/);
    const pageNumber = Number(match?.[1]);
    return Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber + 1 : 0;
  }
}

function betterPageCapture(current, incoming) {
  if (!current) return incoming;
  const currentScore = pageCaptureScore(current);
  const incomingScore = pageCaptureScore(incoming);
  return incomingScore >= currentScore ? incoming : current;
}

function pageCaptureScore(page = {}) {
  return [
    Number(page.roomCount) > 0 ? 8 : 0,
    Number(page.textLength) > 0 ? 4 : 0,
    Number(page.lineCount) > 0 ? 2 : 0,
    page.url ? 1 : 0,
  ].reduce((sum, value) => sum + value, 0);
}

async function mergeESeikatsuCache(data, options = {}) {
  const cachePath = path.join(DATA_DIR, "eseikatsu_full_cache.json");
  try {
    const cache = JSON.parse(await fs.readFile(cachePath, "utf8"));
    const meta = cache.meta || {};
    if (!meta.isFull || !cache.eSeikatsu || !Array.isArray(cache.eSeikatsu.rooms)) {
      return {
        data,
        eSeikatsuCache: {
          used: false,
          reason: "いい生活全件キャッシュが未完成です。",
          filename: "data/eseikatsu_full_cache.json",
          meta,
        },
      };
    }

    const cacheAgeMs = Date.now() - new Date(cache.capturedAt).getTime();
    if (Number.isFinite(cacheAgeMs) && cacheAgeMs >= 0 && cacheAgeMs <= 10 * 60 * 1000) {
      const mergedData = {
        ...data,
        eSeikatsu: {
          ...(data.eSeikatsu || {}),
          ...cache.eSeikatsu,
          source: "full-cache",
        },
        eSeikatsuCache: {
          used: true,
          filename: "data/eseikatsu_full_cache.json",
          capturedAt: cache.capturedAt,
          totalMismatchWarning: "いい生活全件キャッシュ作成直後のため、現在総件数の再確認を省略して使用します。",
          meta: {
            ...meta,
            currentTotalCount: meta.totalCount,
            currentRequiredPages: meta.requiredPages,
            totalDiff: 0,
          },
        },
      };
      return {
        data: mergedData,
        eSeikatsuCache: mergedData.eSeikatsuCache,
      };
    }

    if (options.trustSameDay && isSameLocalDate(cache.capturedAt, new Date())) {
      const mergedData = {
        ...data,
        eSeikatsu: {
          ...(data.eSeikatsu || {}),
          ...cache.eSeikatsu,
          source: "full-cache",
        },
        eSeikatsuCache: {
          used: true,
          filename: "data/eseikatsu_full_cache.json",
          capturedAt: cache.capturedAt,
          totalMismatchWarning: "リアプロ取得中は、起動時に完成した当日のいい生活全件キャッシュを使用します。",
          meta: {
            ...meta,
            currentTotalCount: meta.totalCount,
            currentRequiredPages: meta.requiredPages,
            totalDiff: 0,
          },
        },
      };
      return {
        data: mergedData,
        eSeikatsuCache: mergedData.eSeikatsuCache,
      };
    }

    if (options.refreshStale === false) {
      return {
        data,
        eSeikatsuCache: {
          used: false,
          reason: "いい生活全件確認中です。",
          filename: "data/eseikatsu_full_cache.json",
          capturedAt: cache.capturedAt,
          meta: {
            ...meta,
            currentTotalCount: meta.totalCount || 0,
            currentRequiredPages: meta.requiredPages || 0,
          },
        },
      };
    }

    let currentTotalStatus = null;
    try {
      currentTotalStatus = await buildESeikatsuTotalStatus();
    } catch (error) {
      if (isSameLocalDate(cache.capturedAt, new Date())) {
        const mergedData = {
          ...data,
          eSeikatsu: {
            ...(data.eSeikatsu || {}),
            ...cache.eSeikatsu,
            source: "full-cache",
          },
          eSeikatsuCache: {
            used: true,
            filename: "data/eseikatsu_full_cache.json",
            capturedAt: cache.capturedAt,
            totalMismatchWarning: `いい生活の現在総件数を確認できませんでした。同日作成の全件キャッシュ${meta.fetchedCount || cache.eSeikatsu.rooms.length}件を使用します。作業前に必要なら全件キャッシュ作成をやり直してください。${error.message ? ` (${error.message})` : ""}`,
            meta: {
              ...meta,
              currentTotalCount: 0,
              currentRequiredPages: 0,
              totalDiff: 0,
            },
          },
        };
        return {
          data: mergedData,
          eSeikatsuCache: mergedData.eSeikatsuCache,
        };
      }
      return {
        data,
        eSeikatsuCache: {
          used: false,
          reason: `いい生活の現在総件数を確認できませんでした。全件キャッシュを作り直してください。${error.message ? ` (${error.message})` : ""}`,
          filename: "data/eseikatsu_full_cache.json",
          capturedAt: cache.capturedAt,
          meta,
        },
      };
    }

    const currentTotalCount = Number(currentTotalStatus.totalCount || 0);
    const cachedTotalCount = Number(meta.totalCount || 0);
    const cachedFetchedCount = Number(meta.fetchedCount || 0);
    const pageSize = Math.max(Number(meta.pageSize || 0), Number(currentTotalStatus.pageSize || 0), 20);
    const canCompareCurrentTotal = currentTotalCount > 0;
    const totalDiff = canCompareCurrentTotal ? Math.abs(currentTotalCount - cachedTotalCount) : 0;
    const isSameDayCache = isSameLocalDate(cache.capturedAt, new Date());
    const isClearlyStale = !isSameDayCache || (canCompareCurrentTotal && (currentTotalCount > cachedFetchedCount + pageSize || totalDiff > pageSize));
    if (isClearlyStale) {
      return {
        data,
        eSeikatsuCache: {
          used: false,
          reason: `いい生活の現在総件数が大きく変わっています。保存済み${meta.totalCount || "不明"}件 / 取得済み${meta.fetchedCount || "不明"}件 / 現在${currentTotalStatus.totalCount || "不明"}件。全件キャッシュを作り直してください。`,
          filename: "data/eseikatsu_full_cache.json",
          capturedAt: cache.capturedAt,
          meta: {
            ...meta,
            currentTotalCount: currentTotalStatus.totalCount,
            currentRequiredPages: currentTotalStatus.requiredPages,
            totalDiff,
          },
        },
      };
    }

    const mergedData = {
      ...data,
      eSeikatsu: {
        ...(data.eSeikatsu || {}),
        ...cache.eSeikatsu,
        source: "full-cache",
      },
      eSeikatsuCache: {
        used: true,
        filename: "data/eseikatsu_full_cache.json",
        capturedAt: cache.capturedAt,
        totalMismatchWarning: !canCompareCurrentTotal
          ? "いい生活の現在総件数を確認できませんでした。同日作成の全件キャッシュとして使用します。作業前に必要なら全件キャッシュ作成をやり直してください。"
          : totalDiff
          ? `いい生活の現在総件数とキャッシュ作成時の件数に差があります。保存済み${cachedTotalCount}件 / 現在${currentTotalCount}件。同日・1ページ以内の差としてキャッシュを使用します。`
          : "",
        meta: {
          ...meta,
          currentTotalCount,
          currentRequiredPages: currentTotalStatus.requiredPages,
          totalDiff,
        },
      },
    };

    return {
      data: mergedData,
      eSeikatsuCache: mergedData.eSeikatsuCache,
    };
  } catch (error) {
    return {
      data,
      eSeikatsuCache: {
        used: false,
        reason: "いい生活全件キャッシュが見つかりません。",
        filename: "data/eseikatsu_full_cache.json",
      },
    };
  }
}

function isSameLocalDate(value, reference) {
  const date = new Date(value);
  const base = reference instanceof Date ? reference : new Date(reference);
  if (Number.isNaN(date.getTime()) || Number.isNaN(base.getTime())) return false;
  return japaneseDateKey(date) === japaneseDateKey(base);
}

function japaneseDateKey(date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function buildChromeTabStatus() {
  const scriptPath = path.join(ROOT, "automation", "capture_chrome_mac.py");
  return new Promise((resolve, reject) => {
    const child = spawnCapturePython([scriptPath, "--tabs-json"]);
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error("Chromeタブ確認がタイムアウトしました。専用Chromeと通信ブリッジを確認してください。"));
    }, 8000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (code !== 0) {
        reject(new Error((stderr || stdout || `Chromeタブ確認に失敗しました。終了コード: ${code}`).trim()));
        return;
      }
      try {
        resolve(sanitizeChromeTabStatus(parseLastJsonLine(stdout)));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function buildESeikatsuTotalStatus(url = new URL("http://127.0.0.1/")) {
  const pageSize = clampPageCount(url.searchParams.get("pageSize") ?? url.searchParams.get("eseikatsuPageSize"), 20, 200, 100);
  const concurrency = clampPageCount(url.searchParams.get("concurrency") ?? url.searchParams.get("eseikatsuConcurrency"), 1, 10, 5);
  const scriptPath = path.join(ROOT, "automation", "capture_chrome_mac.py");
  return new Promise((resolve, reject) => {
    const child = spawnCapturePython([
      scriptPath,
      "--eseikatsu-total-json",
      "--eseikatsu-page-size",
      String(pageSize),
      "--eseikatsu-concurrency",
      String(concurrency),
    ]);
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error((stderr || stdout || `いい生活全体確認に失敗しました。終了コード: ${code}`).trim()));
        return;
      }
      try {
      const rawStatus = parseLastJsonLine(stdout);
      resolve({
        ok: Boolean(rawStatus.totalCount),
        index: rawStatus.index,
        title: String(rawStatus.title || "").slice(0, 80),
        host: "rent.e-bukken.app",
        totalCount: Number(rawStatus.totalCount || 0),
        itemCount: Number(rawStatus.itemCount || 0),
        pageSize: Number(rawStatus.pageSize || 20),
        requestedPageSize: Number(rawStatus.requestedPageSize || pageSize),
        concurrency: Number(rawStatus.concurrency || concurrency),
        requiredPages: Number(rawStatus.requiredPages || 0),
        apiError: rawStatus.apiError || "",
        summary: rawStatus.totalCount
          ? `いい生活全体: 全${rawStatus.totalCount}件 / 1ページ${rawStatus.pageSize || 20}件 / 必要${rawStatus.requiredPages}ページ`
          : "いい生活全体件数を確認できませんでした。",
      });
      } catch (error) {
        reject(error);
      }
    });
  });
}

function buildESeikatsuCache(url) {
  const pages = clampPageCount(url.searchParams.get("pages"), 1, 200, 1);
  const pageSize = clampPageCount(url.searchParams.get("pageSize") ?? url.searchParams.get("eseikatsuPageSize"), 20, 200, 100);
  const concurrency = clampPageCount(url.searchParams.get("concurrency") ?? url.searchParams.get("eseikatsuConcurrency"), 1, 10, 5);
  const scriptPath = path.join(ROOT, "automation", "capture_chrome_mac.py");
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const child = spawnCapturePython([
      scriptPath,
      "--eseikatsu-cache-json",
      "--eseikatsu-pages",
      String(pages),
      "--eseikatsu-page-size",
      String(pageSize),
      "--eseikatsu-concurrency",
      String(concurrency),
    ]);
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      updateCaptureProgressFromOutput(text);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error((stderr || stdout || `いい生活全体キャッシュ取得に失敗しました。終了コード: ${code}`).trim()));
        return;
      }
      try {
      resolve({
        ...parseLastJsonLine(stdout),
        timing: {
          elapsedMs: Date.now() - startedAt,
          requestedPages: pages,
          pageSize,
          concurrency,
        },
      });
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function ensureRealproTabForConditions() {
  const status = await buildChromeTabStatus();
  const realproTab = status.tabs.find((tab) => (
    tab.host === "www.realnetpro.com" || tab.host === "realnetpro.com"
  ));
  const hasRealproTab = Boolean(realproTab);
  const hasESeikatsuTab = Boolean(status.eSeikatsuList);
  if (!hasRealproTab || !hasESeikatsuTab) {
    const error = new Error("リアプロといい生活を立ち上げてから、もう一度「反映してリアプロ検索」を押してください。");
    error.code = "REQUIRED_CHROME_TABS";
    throw error;
  }
  if (/ログイン/i.test(String(realproTab.title || ""))) {
    const error = new Error("リアプロのログインが切れています。専用Chromeでリアプロへログインしてから、同じボタンをもう一度押してください。");
    error.code = "REALPRO_LOGIN_REQUIRED";
    throw error;
  }
  return status;
}

async function applyRealproConditions(conditions) {
  await ensureRealproTabForConditions();
  const scriptPath = path.join(ROOT, "automation", "capture_chrome_mac.py");
  const encoded = Buffer.from(JSON.stringify(conditions || {}), "utf8").toString("base64");
  return new Promise((resolve, reject) => {
    const child = spawnCapturePython([scriptPath, "--apply-realpro-conditions-json", encoded]);
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error((stderr || stdout || `リアプロ検索条件の反映に失敗しました。終了コード: ${code}`).trim()));
        return;
      }
      try {
        resolve(parseLastJsonLine(stdout));
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function openRealproInDedicatedChrome() {
  // Never navigate the bridge's currently selected tab. It may be the local
  // system screen, so reuse a Realpro tab or create a separate one instead.
  return openServiceInDedicatedChrome("realpro");
}

async function openServiceInDedicatedChrome(service) {
  const definitions = {
    realpro: {
      url: "https://www.realnetpro.com/",
      matches: (url) => /(^|\.)realnetpro\.com$/i.test(safeHost(url)),
    },
    eSeikatsu: {
      url: "https://rent.e-bukken.app/login",
      matches: (url) => safeHost(url) === "rent.e-bukken.app",
    },
  };
  const definition = definitions[String(service || "")];
  if (!definition) throw new Error("開くサービスが指定されていません。");
  const tabsResponse = await fetch("http://127.0.0.1:9223/tabs", { signal: AbortSignal.timeout(5000) });
  if (!tabsResponse.ok) throw new Error(`Chrome bridge HTTP ${tabsResponse.status}`);
  const tabsPayload = await tabsResponse.json();
  const existing = (tabsPayload.tabs || []).find((tab) => definition.matches(String(tab.url || "")));
  if (existing) {
    const response = await fetch("http://127.0.0.1:9223/activate", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ index: existing.index }),
      signal: AbortSignal.timeout(5000),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.detail || payload.error || `Chrome bridge HTTP ${response.status}`);
    return { ok: true, reused: true, service, ...payload };
  }
  const response = await fetch("http://127.0.0.1:9223/new", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ url: definition.url }),
    signal: AbortSignal.timeout(5000),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.detail || payload.error || `Chrome bridge HTTP ${response.status}`);
  return { ok: true, reused: false, service, ...payload };
}

async function reloadServiceInDedicatedChrome(service) {
  const definitions = {
    realpro: {
      matches: (url) => /(^|\.)realnetpro\.com$/i.test(safeHost(url)),
    },
    eSeikatsu: {
      matches: (url) => safeHost(url) === "rent.e-bukken.app",
    },
  };
  const definition = definitions[String(service || "")];
  if (!definition) throw new Error("再読み込みするサービスが指定されていません。");
  const tabsResponse = await fetch("http://127.0.0.1:9223/tabs", { signal: AbortSignal.timeout(5000) });
  if (!tabsResponse.ok) throw new Error(`Chrome bridge HTTP ${tabsResponse.status}`);
  const tabsPayload = await tabsResponse.json();
  const existing = (tabsPayload.tabs || []).find((tab) => definition.matches(String(tab.url || "")));
  if (!existing) throw new Error("専用Chromeに対象タブがありません。サービス画面を開いてログインしてください。");
  const response = await fetch("http://127.0.0.1:9223/navigate", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ index: existing.index, url: existing.url }),
    signal: AbortSignal.timeout(10000),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.detail || payload.error || `Chrome bridge HTTP ${response.status}`);
  return { ok: true, reloaded: true, service, index: existing.index, url: existing.url, ...payload };
}

function sanitizeChromeTabStatus(status) {
  const tabs = Array.isArray(status.tabs) ? status.tabs : [];
  const sanitizedTabs = tabs.map((tab) => {
    const url = String(tab.url || "");
    const host = safeHost(url);
    return {
      index: tab.index,
      title: String(tab.title || "").slice(0, 80),
      host,
      kind: classifyChromeTab(url),
    };
  });
  const realproList = sanitizedTabs.find((tab) => tab.index === status.suggestedRealpro) ?? null;
  const eSeikatsuList = sanitizedTabs.find((tab) => tab.index === status.suggestedESeikatsu) ?? null;
  const systemTab = sanitizedTabs.find((tab) => tab.kind === "システム画面") ?? null;
  const realproDetails = sanitizedTabs.filter((tab) => Array.isArray(status.suggestedDetails) && status.suggestedDetails.includes(tab.index));
  return {
    ok: Boolean(realproList && eSeikatsuList),
    tabs: sanitizedTabs,
    systemTab,
    realproList,
    eSeikatsuList,
    realproDetails,
    summary: chromeTabSummary(realproList, eSeikatsuList, realproDetails, sanitizedTabs),
  };
}

function safeHost(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function classifyChromeTab(url) {
  if (/^https?:\/\/127\.0\.0\.1:\d+\/(?:index\.html)?(?:[?#].*)?$/.test(url)) return "システム画面";
  if (url.includes("realnetpro.com") && url.includes("room_detail.php")) return "リアプロ詳細";
  if (url.includes("realnetpro.com") && url.includes("method=estate")) return "リアプロ一覧";
  if (url.includes("realnetpro.com")) return "リアプロ検索前";
  if (url.includes("rent.e-bukken.app")) return "いい生活 物件一覧/広告";
  if (url.includes("sfa.e-bukken.app")) return "いい生活 営業支援/追客 対象外";
  if (url.includes("e-bukken.app")) return "いい生活 対象外";
  return "その他";
}

function chromeTabSummary(realproList, eSeikatsuList, realproDetails, tabs) {
  const warnings = [];
  if (!realproList) warnings.push("リアプロ一覧タブなし");
  if (!eSeikatsuList) warnings.push("いい生活の物件一覧/広告タブなし");
  const sfaTabs = tabs.filter((tab) => tab.kind === "いい生活 営業支援/追客 対象外");
  const realproStartTabs = tabs.filter((tab) => tab.kind === "リアプロ検索前");
  if (realproStartTabs.length && !realproList) warnings.push("リアプロはリスト検索の検索結果画面を開いてください");
  if (sfaTabs.length && !eSeikatsuList) warnings.push("営業支援/追客画面は取得対象外");
  if (warnings.length) return `注意: ${warnings.join(" / ")}`;
  return `OK: リアプロ一覧 ${realproList.index}番 / いい生活 ${eSeikatsuList.index}番 / リアプロ詳細 ${realproDetails.length}件`;
}

function clampPageCount(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.trunc(number), min), max);
}

function parsePageNumbers(value) {
  return [...new Set(String(value || "")
    .split(",")
    .map((item) => Math.trunc(Number(item.trim())))
    .filter((item) => Number.isFinite(item) && item >= 1 && item <= 10000))]
    .sort((a, b) => a - b)
    .slice(0, 200);
}

async function readCurrentCaptureData() {
  try {
    return JSON.parse(await fs.readFile(path.join(DATA_DIR, "chrome_capture.json"), "utf8"));
  } catch {
    return null;
  }
}

function normalizeCriteriaJson(value) {
  if (value == null) return "";
  if (typeof value !== "string") return JSON.stringify(value);
  const text = value.trim();
  if (!text) return "";
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === "string" ? normalizeCriteriaJson(parsed) : JSON.stringify(parsed);
  } catch {
    return text;
  }
}

function resolveFilePath(urlPath) {
  const decodedPath = decodeURIComponent(urlPath);
  if (decodedPath === "/" || decodedPath === "/index.html") return path.join(SRC_DIR, "index.html");
  if (decodedPath === "/README.md") return path.join(ROOT, "README.md");
  if (decodedPath.startsWith("/data/")) return safeJoin(DATA_DIR, decodedPath.replace(/^\/data\//, ""));
  if (decodedPath.startsWith("/docs/")) return safeJoin(DOCS_DIR, decodedPath.replace(/^\/docs\//, ""));
  if (decodedPath.startsWith("/exports/")) return safeJoin(EXPORTS_DIR, decodedPath.replace(/^\/exports\//, ""));
  return safeJoin(SRC_DIR, decodedPath.replace(/^\//, ""));
}

function safeJoin(baseDir, relativePath) {
  const filePath = path.resolve(baseDir, relativePath);
  if (!filePath.startsWith(baseDir)) {
    throw Object.assign(new Error("Forbidden"), { code: "EACCES" });
  }
  return filePath;
}

startServer(PORT);

function startServer(port) {
  PORT = port;
  server.removeAllListeners("listening");
  server.once("listening", () => {
    const appUrl = `http://127.0.0.1:${PORT}/index.html`;
    console.log(`物件候補リスト作成システム: ${appUrl}`);
    if (process.env.OPEN_BROWSER === "1") {
      openBrowser(appUrl);
    }
  });
  server.listen(PORT, "127.0.0.1");
}

function handleServerError(error) {
  if (error.code === "EADDRINUSE" && !PORT_WAS_EXPLICIT && PORT < REQUESTED_PORT + 10) {
    const nextPort = PORT + 1;
    console.error(`ポート ${PORT} は使用中です。${nextPort} を試します。`);
    startServer(nextPort);
    return;
  }

  if (error.code === "EADDRINUSE") {
    console.error(`ポート ${PORT} は既に使用中です。既に起動している場合は http://127.0.0.1:${PORT}/index.html を開いてください。`);
    process.exit(1);
  }

  throw error;
}

function openBrowser(url) {
  if (process.platform === "win32") {
    openWindowsDedicatedBrowser(url);
    return;
  }
  const command = process.platform === "darwin"
    ? "open"
    : "xdg-open";
  const args = [url];
  spawn(command, args, {
    detached: true,
    stdio: "ignore",
  }).unref();
}

async function openWindowsDedicatedBrowser(url) {
  try {
    const tabsResponse = await fetch("http://127.0.0.1:9223/tabs");
    const tabsPayload = await tabsResponse.json();
    const existingApp = (tabsPayload.tabs || []).find((tab) => /^http:\/\/127\.0\.0\.1:\d+\/(?:index\.html)?/.test(String(tab.url || "")));
    const blankTab = (tabsPayload.tabs || []).find((tab) => String(tab.url || "") === "chrome://newtab/");
    const target = existingApp || blankTab;
    const endpoint = target ? "navigate" : "new";
    const body = target ? { index: target.index, url } : { url };
    const response = await fetch(`http://127.0.0.1:9223/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.detail || payload.error || `Chrome bridge HTTP ${response.status}`);
    }
    console.log(`専用Chromeでシステム画面を開きました: ${url}`);
  } catch (error) {
    console.error(`専用Chromeへシステム画面を開けませんでした: ${error.message}`);
  }
}

server.on("error", handleServerError);
