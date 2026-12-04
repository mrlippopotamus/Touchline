import { experienceHistory, firstMflReleaseDate, initialPlayerAge, mflRolloverDay, seasonsInMfl } from "./mfl.js";
import { readStartingAges, saveStartingAge } from "./scouting-index.js";

const startingAges = new Map();
const firstReleases = new Map();
const rolloverRefreshMs = 5 * 60 * 1000;
let historyQueue = Promise.resolve();
let nextHistoryAt = 0;
let rollover;

export function currentMflRollover() {
  if (!rollover || Date.now() >= rollover.expires) {
    const entry = { expires: Infinity };
    rollover = entry;
    entry.request = mflRolloverDay().then(day => {
      entry.expires = Date.now() + rolloverRefreshMs;
      return day;
    }).catch(error => {
      rollover = undefined;
      throw error;
    });
  }
  return rollover.request;
}

function readHistory(cache, id, signal, load) {
  const task = historyQueue.then(async () => {
    signal?.throwIfAborted();
    if (cache.has(id)) return cache.get(id);
    // MFL exposes one player's history at a time. Pace uncached reads across searches.
    const wait = nextHistoryAt - Date.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    signal?.throwIfAborted();
    nextHistoryAt = Date.now() + 1000;
    return load();
  });
  historyQueue = task.catch(() => {});
  return task;
}

function startingAge(id, signal) {
  return readHistory(startingAges, id, signal, async () => {
    let age = null;
    try {
      age = initialPlayerAge(await experienceHistory(id, signal));
    } catch (error) {
      if (error.status !== 404) throw error;
    }
    startingAges.set(id, age);
    if (age !== null) await saveStartingAge(id, age).catch(() => {});
    return age;
  });
}

export function canVerifyRelease(person) {
  return person.retirement !== 0 && Number.isFinite(person.ownedSince) && !person.inMflReserve;
}

export async function packedThisSeason(person, signal, rolloverAt) {
  if (!canVerifyRelease(person)) return false;
  rolloverAt ??= await currentMflRollover();
  if (person.ownedSince < rolloverAt) return false;
  const release = await readHistory(firstReleases, person.id, signal, async () => {
    const date = await firstMflReleaseDate(person.id, signal);
    if (date !== null) firstReleases.set(person.id, date);
    return date;
  });
  return release !== null && release >= rolloverAt && release <= Math.min(person.ownedSince, Date.now());
}

export async function loadScoutingSeasons(rows, signal, onUpdate, { rolloverAt, zeroOnly = false } = {}) {
  const pending = rows.filter(row => row.seasons === undefined);
  const ids = zeroOnly ? [] : [...new Set(pending.filter(({ person }) => Number.isInteger(person.age) && !startingAges.has(person.id))
    .map(({ person }) => person.id))];
  if (ids.length) {
    const stored = await readStartingAges(ids).catch(() => new Map());
    for (const [id, age] of stored) startingAges.set(id, age);
  }
  for (const row of pending) {
    signal?.throwIfAborted();
    const { id, age } = row.person;
    const newlyPacked = await packedThisSeason(row.person, signal, rolloverAt);
    const initialAge = !newlyPacked && !zeroOnly && Number.isInteger(age) ? await startingAge(id, signal) : null;
    row.seasons = seasonsInMfl(row.person, initialAge, newlyPacked);
    onUpdate?.(row);
  }
}
