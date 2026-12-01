import fs from "node:fs/promises";
import path from "node:path";

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("CSVの引用符が閉じていません");
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [headers, ...records] = rows;
  if (!headers) throw new Error("CSVが空です");
  return records.map((values) => {
    if (values.length !== headers.length) throw new Error("CSVの列数が一致しません");
    return Object.fromEntries(headers.map((header, index) => [header.replace(/^\uFEFF/, ""), values[index]]));
  });
}

export function verifyDetailCoverage(rooms, allRows, candidateRows, capturedAt) {
  const sourceById = new Map();
  for (const room of rooms) {
    const id = String(room.realproRoomId || "").trim();
    if (!id || sourceById.has(id)) return { ok: false, reason: "元JSONの号室IDが空または重複しています" };
    sourceById.set(id, room);
  }
  if (!allRows.length) return { ok: false, reason: "判定対象CSVが空です" };
  const capturedTime = Date.parse(capturedAt);
  if (!Number.isFinite(capturedTime)) return { ok: false, reason: "元JSONの取得日時が不明です" };
  const ids = new Set();
  const targets = new Set();
  const candidateIds = new Set();
  const criteria = allRows[0]["出力時検索条件JSON"];
  const exportedAt = allRows[0]["CSV出力日時ISO"];
  if (!criteria || !exportedAt || Date.parse(exportedAt) < capturedTime) {
    return { ok: false, reason: "CSVの検索条件または取得後の出力日時を確認できません" };
  }
  for (const row of allRows) {
    const id = String(row["リアプロ号室ID"] || "").trim();
    const source = sourceById.get(id);
    if (!source || ids.has(id)) return { ok: false, reason: "判定対象CSVの号室IDが元JSONと一致しません" };
    if (row["CSV種別"] !== "全件CSV" || row["出力時検索条件JSON"] !== criteria
      || row["CSV出力日時ISO"] !== exportedAt || row["データ取得日時ISO"] !== capturedAt) {
      return { ok: false, reason: "判定対象CSVの種類・検索条件・取得日時が一致しません" };
    }
    if (!["対象", "対象外"].includes(row["詳細判定対象"])) {
      return { ok: false, reason: "詳細判定対象の印がありません。修正版でCSVを再出力してください" };
    }
    if (row["詳細判定対象"] === "対象") targets.add(id);
    ids.add(id);
  }
  for (const row of candidateRows) {
    const id = String(row["リアプロ号室ID"] || "").trim();
    if (!ids.has(id) || !targets.has(id) || candidateIds.has(id) || row["CSV種別"] !== "候補CSV"
      || row["データ取得日時ISO"] !== capturedAt || row["出力時検索条件JSON"] !== criteria) {
      return { ok: false, reason: "候補CSVが判定対象CSV・元JSONと一致しません" };
    }
    candidateIds.add(id);
  }
  if (!targets.size) return { ok: false, reason: "詳細判定対象が0件です", checked: 0, targets: 0 };
  let checked = 0;
  for (const id of targets) {
    const source = sourceById.get(id);
    const status = String(source.detailCaptureStatus || "").trim();
    if (status === "取得OK" || status === "募集対象外") checked += 1;
    if (candidateIds.has(id) && status !== "取得OK") {
      return { ok: false, reason: "候補に詳細取得OK以外の号室が含まれています", checked, targets: targets.size };
    }
  }
  return {
    ok: checked === targets.size,
    reason: checked === targets.size ? "" : `判定対象の詳細未確認 ${targets.size - checked}戸`,
    checked,
    targets: targets.size,
  };
}

export async function readDetailCoverageStatus(exportsDir, rooms, capturedAt, captureModifiedAt) {
  const filenames = ["latest-all.csv", "latest-candidates.csv"];
  const files = await Promise.all(filenames.map(async (filename) => {
    const filenamePath = path.join(exportsDir, filename);
    const [stats, content] = await Promise.all([fs.stat(filenamePath), fs.readFile(filenamePath, "utf8")]);
    if (stats.mtimeMs < captureModifiedAt) throw new Error(`${filename} が元JSONより古いです`);
    return parseCsv(content);
  }));
  return verifyDetailCoverage(rooms, files[0], files[1], capturedAt);
}
