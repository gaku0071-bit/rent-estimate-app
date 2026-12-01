import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readDetailCoverageStatus, verifyDetailCoverage } from "./detail_coverage.mjs";
import { buildLoopTestReport } from "./loop_test.mjs";

const capturedAt = "2026-10-17T01:00:00.000Z";
const criteria = '{"area":"札幌"}';
const row = (id, kind = "全件CSV", target = "対象") => ({
  "リアプロ号室ID": id,
  "CSV種別": kind,
  "出力時検索条件JSON": criteria,
  "CSV出力日時ISO": "2026-10-17T02:00:00.000Z",
  "データ取得日時ISO": capturedAt,
  "詳細判定対象": target,
});
const rooms = [
  { realproRoomId: "1", detailCaptureStatus: "取得OK" },
  { realproRoomId: "2", detailCaptureStatus: "募集対象外" },
  { realproRoomId: "3", detailCaptureStatus: "" },
];
const all = [row("1"), row("2"), row("3", "全件CSV", "対象外")];
const candidates = [row("1", "候補CSV")];

assert.deepEqual(verifyDetailCoverage(rooms, all, candidates, capturedAt), {
  ok: true, reason: "", checked: 2, targets: 2,
});
assert.equal(verifyDetailCoverage(rooms, [all[0], all[1], row("3")], candidates, capturedAt).ok, false);
assert.equal(verifyDetailCoverage(rooms, all, [row("2", "候補CSV")], capturedAt).ok, false);
assert.equal(verifyDetailCoverage(rooms, all, [row("9", "候補CSV")], capturedAt).ok, false);
assert.equal(verifyDetailCoverage(rooms, [all[0], { ...all[1], "データ取得日時ISO": "2026-10-16" }], candidates, capturedAt).ok, false);
assert.equal(verifyDetailCoverage(rooms, all.map((item) => ({ ...item, "詳細判定対象": "" })), candidates, capturedAt).ok, false);

const report = buildLoopTestReport({
  scope: "capture",
  now: "2026-10-17T03:00:00.000Z",
  captureStatus: {
    exists: true, isFull: true, realproRooms: 3, capturedAt,
    detailChecked: 2, detailTargets: 2, detailCoverageOk: true,
  },
});
assert.equal(report.checks.find((check) => check.key === "details").state, "pass");
const failed = buildLoopTestReport({
  scope: "capture",
  now: "2026-10-17T03:00:00.000Z",
  captureStatus: {
    exists: true, isFull: true, realproRooms: 3, capturedAt,
    detailChecked: 2, detailTargets: 3, detailCoverageOk: false,
  },
});
assert.equal(failed.checks.find((check) => check.key === "details").state, "fail");

const temp = await fs.mkdtemp(path.join(os.tmpdir(), "detail-coverage-"));
try {
  const csv = (rows) => ["CSV種別", "リアプロ号室ID", "出力時検索条件JSON", "CSV出力日時ISO", "データ取得日時ISO", "詳細判定対象"].join(",")
    + "\n" + rows.map((item) => [item["CSV種別"], item["リアプロ号室ID"], item["出力時検索条件JSON"], item["CSV出力日時ISO"], item["データ取得日時ISO"], item["詳細判定対象"]]
      .map((value) => `"${String(value).replaceAll('"', '""')}"`).join(",")).join("\n") + "\n";
  await fs.writeFile(path.join(temp, "latest-all.csv"), csv(all));
  await fs.writeFile(path.join(temp, "latest-candidates.csv"), csv(candidates));
  const result = await readDetailCoverageStatus(temp, rooms, capturedAt, 0);
  assert.equal(result.ok, true);
  await assert.rejects(readDetailCoverageStatus(temp, rooms, capturedAt, Date.now() + 100000));
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}
console.log("detail coverage: OK");
