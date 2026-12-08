import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export function detailSnapshotRevision(data) {
  return createHash("sha256").update(Buffer.isBuffer(data) ? data : JSON.stringify(data)).digest("hex");
}

export function detailSnapshotDelta(before, after, base, revision, allowedIds) {
  const { rooms: oldRooms, ...oldRealpro } = before?.realpro ?? {};
  const { rooms: newRooms, ...newRealpro } = after?.realpro ?? {};
  if (!Array.isArray(oldRooms) || !Array.isArray(newRooms) || newRooms.length !== oldRooms.length) return null;
  if (!isDeepStrictEqual({...before, realpro:oldRealpro}, {...after, realpro:newRealpro})) return null;
  const id = room => String(room?.realproRoomId ?? room?.roomId ?? "");
  const seen = new Set(), rooms = [];
  for (let index = 0; index < newRooms.length; index++) {
    const key = id(newRooms[index]);
    if (!key || seen.has(key) || key !== id(oldRooms[index])) return null;
    seen.add(key);
    if (isDeepStrictEqual(newRooms[index], oldRooms[index])) continue;
    if (!allowedIds.has(key)) return null;
    rooms.push(newRooms[index]);
  }
  return { base, revision, rooms };
}
