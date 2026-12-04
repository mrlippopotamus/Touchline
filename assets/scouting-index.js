// Touchline pages through the MFL feed. Progression has no server-side sort, so a browser
// index ranks the full filtered set and lets the UI read only the requested 50 rows.
import { SCOUTING_PAGE_SIZE } from "./mfl.js";

const hour = 3600000;
let database;

function open() {
  if (!globalThis.indexedDB) throw new Error("Allow browser storage to sort the complete player database.");
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("touchline-rank-v1:" + new URL("../", import.meta.url).pathname, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("scans", { keyPath: "key" });
      const rows = request.result.createObjectStore("rows", { keyPath: ["run", "id"] });
      for (const field of ["position", "overall", "attribute"]) rows.createIndex(field, ["run", field, "id"]);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { database = undefined; throw error; });
  return database;
}

function scanRange(run) {
  return IDBKeyRange.bound([run], [run, []]);
}

async function editScan(update) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["scans", "rows"], "readwrite");
    let value;
    update(tx.objectStore("scans"), tx.objectStore("rows"), result => { value = result; });
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(tx.error || new Error("Player ranking storage is unavailable."));
  });
}

export function startRanking(criteria) {
  const key = JSON.stringify(Object.entries(criteria).filter(([, value]) => value !== "").sort());
  return editScan((scans, rows, finish) => {
    const request = scans.getAll();
    request.onsuccess = () => {
      const now = Date.now();
      let active;
      for (const scan of request.result) {
        const expired = now - scan.updatedAt > (scan.done ? hour : 24 * hour);
        if (expired) {
          rows.delete(scanRange(scan.run));
          scans.delete(scan.key);
        } else if (scan.key === key) active = scan;
      }
      if (!active) {
        active = { key, run: crypto.randomUUID(), cursor: "", checked: 0, count: 0, total: null, updatedAt: now, done: false };
        scans.put(active);
      }
      finish(active);
    };
  });
}

export function indexBatch(expected, batch, criteria) {
  return editScan((scans, rows, finish) => {
    const request = scans.get(expected.key);
    request.onsuccess = () => {
      const scan = request.result;
      if (scan?.run !== expected.run) { finish(null); return; }
      // Other tabs can advance this search. Store a batch and its cursor together exactly once.
      if (scan.done || scan.cursor !== expected.cursor) { finish(scan); return; }
      for (const { person, changes } of batch.rows) {
        const overall = Number(changes?.overall) || 0;
        const attribute = Number(changes?.[criteria.field]) || 0;
        if (criteria.minimum !== "" && attribute < Number(criteria.minimum)) continue;
        const { id, name, positions, age, attributes, photo, retirement } = person;
        rows.put({ run: scan.run, id: Number(id), overall, attribute, position: positions[0] || "",
          person: { id, name, positions, age, attributes, photo, retirement, overall: person.overall },
          changes: { overall, [criteria.field]: attribute } });
        scan.count++;
      }
      scan.cursor = batch.cursor;
      scan.checked += batch.rows.length;
      scan.total ??= batch.total;
      scan.done = !scan.cursor;
      scan.updatedAt = Date.now();
      scans.put(scan);
      finish(scan);
    };
  });
}

export async function rankingPage(scan, order, page) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("rows");
    const name = order.key === "position" ? "position" : order.change === "overall" ? "overall" : "attribute";
    const index = tx.objectStore("rows").index(name);
    const direction = order.direction === "descending" ? "prev" : "next";
    const cursor = index.openCursor(scanRange(scan.run), direction);
    const result = [];
    let skip = page * SCOUTING_PAGE_SIZE;
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) return;
      if (skip) { item.advance(skip); skip = 0; return; }
      const { person, changes } = item.value;
      result.push({ person, changes });
      if (result.length < SCOUTING_PAGE_SIZE) item.continue();
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error("Could not read the ranked players."));
  });
}
