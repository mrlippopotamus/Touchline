export const progressionRefreshMs = 12 * 60 * 60 * 1000;

// UTC refreshes at 08:20 and 20:20, independent of the device time zone.
const refreshOffsetMs = (8 * 60 + 20) * 60 * 1000;
const storagePrefix = "touchline-progression-v1:";
const snapshots = new Map();

export function progressionRefreshStart(now = Date.now()) {
  return Math.floor((now - refreshOffsetMs) / progressionRefreshMs) * progressionRefreshMs + refreshOffsetMs;
}

export function progressionSnapshot(key) {
  if (!snapshots.has(key)) {
    let snapshot;
    try {
      const stored = JSON.parse(localStorage.getItem(storagePrefix + key));
      if (Number.isFinite(stored?.checkedAt) && Object.hasOwn(stored, "value")) snapshot = stored;
    } catch {}
    snapshots.set(key, snapshot);
  }
  return snapshots.get(key);
}

export function storeProgressionSnapshot(key, value, checkedAt) {
  const snapshot = { value, checkedAt };
  snapshots.set(key, snapshot);
  try { localStorage.setItem(storagePrefix + key, JSON.stringify(snapshot)); } catch {}
  return snapshot;
}
