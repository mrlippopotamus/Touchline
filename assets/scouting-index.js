// Use the browser index for sorts that MFL cannot apply and read back one page at a time.
import { SCOUTING_PAGE_SIZE, matchesScoutingGain, matchesSeasonBounds } from "./mfl.js";

const hour = 3600000;
let database;

function open() {
  if (!globalThis.indexedDB) throw new Error("Allow browser storage to sort the complete player database.");
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("touchline-rank-v1:" + new URL("../", import.meta.url).pathname, 3);
    request.onupgradeneeded = event => {
      if (event.oldVersion === 0) {
        request.result.createObjectStore("scans", { keyPath: "key" });
        const rows = request.result.createObjectStore("rows", { keyPath: ["run", "id"] });
        for (const field of ["position", "overall", "attribute"]) rows.createIndex(field, ["run", field, "id"]);
      }
      const rows = request.transaction.objectStore("rows");
      if (event.oldVersion < 2) {
        for (const field of ["seasonsAsc", "seasonsDesc"]) rows.createIndex(field, ["run", field, "id"]);
        request.result.createObjectStore("startingAges");
      }
      rows.createIndex("surname", ["run", "surname", "id"]);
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

export function startRanking(criteria, rolloverAt = null, rankId = null) {
  const prefix = rankId ? rankId + ":" : "database-excluding-mfl-reserve:";
  const key = prefix + JSON.stringify([rolloverAt, Object.entries(criteria).filter(([, value]) => value !== "").sort()]);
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
      const matches = batch.rows.filter(({ changes, seasons }) => matchesScoutingGain(changes, criteria) && matchesSeasonBounds(seasons, criteria));
      let pending = matches.length;
      const commit = () => {
        scan.cursor = batch.cursor;
        scan.checked += batch.checked ?? batch.rows.length;
        scan.total ??= batch.total;
        scan.done = !scan.cursor;
        scan.updatedAt = Date.now();
        scans.put(scan);
        finish(scan);
      };
      const settled = () => { if (--pending === 0) commit(); };
      for (const { person, changes, seasons, askingPrice, agencySize } of matches) {
        const overall = Number(changes?.overall) || 0;
        const attribute = Number(changes?.[criteria.field]) || 0;
        const { id, name, positions, age, attributes, photo, retirement, ownedSince, inMflReserve, agentName, ownerWalletAddress } = person;
        const indexed = { run: scan.run, id: Number(id), overall, attribute, position: positions[0] || "",
          person: { id, name, positions, age, attributes, photo, retirement, ownedSince, inMflReserve, overall: person.overall },
          changes: { overall, [criteria.field]: attribute }, seasons, askingPrice };
        if (agencySize !== undefined) {
          indexed.agencySize = agencySize;
          Object.assign(indexed.person, { agentName, ownerWalletAddress });
        }
        if (Number.isFinite(askingPrice)) {
          indexed.surname = (person.surname || name).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
          indexed.person.club = person.club;
          indexed.person.hasActiveContract = person.hasActiveContract;
        }
        if (seasons !== undefined) {
          indexed.seasonsAsc = seasons ?? Infinity;
          indexed.seasonsDesc = seasons === null ? Infinity : -seasons;
        }
        const insert = rows.add(indexed);
        insert.onsuccess = () => { scan.count++; settled(); };
        insert.onerror = event => {
          if (insert.error.name !== "ConstraintError") return;
          // A player may appear on multiple marketplace pages.
          event.preventDefault();
          settled();
        };
      }
      if (!pending) commit();
    };
  });
}

export async function rankingPage(scan, order, page) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("rows");
    const bySeasons = order.key === "seasons";
    const descending = order.direction === "descending";
    const name = bySeasons ? (descending ? "seasonsDesc" : "seasonsAsc")
      : order.key === "name" ? "surname" : order.key === "position" ? "position" : order.change === "overall" ? "overall" : "attribute";
    const index = tx.objectStore("rows").index(name);
    const direction = descending && !bySeasons ? "prev" : "next";
    const cursor = index.openCursor(scanRange(scan.run), direction);
    const result = [];
    let skip = page * SCOUTING_PAGE_SIZE;
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) return;
      if (skip) { item.advance(skip); skip = 0; return; }
      const { person, changes, seasons, askingPrice, agencySize } = item.value;
      result.push({ person, changes, seasons, askingPrice, ...(agencySize === undefined ? {} : { agencySize }) });
      if (result.length < SCOUTING_PAGE_SIZE) item.continue();
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error("Could not read the ranked players."));
  });
}

export async function readStartingAges(ids) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("startingAges");
    const store = tx.objectStore("startingAges");
    const ages = new Map();
    for (const id of ids) {
      const request = store.get(id);
      request.onsuccess = () => {
        if (Number.isInteger(request.result)) ages.set(id, request.result);
      };
    }
    tx.oncomplete = () => resolve(ages);
    tx.onabort = () => reject(tx.error);
  });
}

export async function saveStartingAge(id, age) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("startingAges", "readwrite");
    tx.objectStore("startingAges").put(age, id);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
