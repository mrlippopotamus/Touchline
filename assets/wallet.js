import { normaliseAddress } from "./mfl.js";

const FCL_URL = "https://cdn.jsdelivr.net/npm/@onflow/fcl@1.20.1/+esm";
let library;

function lookupLog() {
  if (window.location.origin !== "https://mrlippopotamus.github.io" ||
      !["/Touchline/", "/Touchline/index.html"].includes(window.location.pathname)) return "";
  return document.getElementById("wallet-dialog")?.dataset.walletLookupLog || "";
}

const lookupPrefix = "touchline-wallet-lookup-v2:";
const pendingLookups = new Map();
let sending = false;
let retryTimer;
let serviceRetryAt = 0;

function storeLookup(event) {
  pendingLookups.set(event.id, event);
  try { localStorage.setItem(lookupPrefix + event.id, JSON.stringify(event)); } catch { /* Retry in this tab if storage is full. */ }
}

function restoreLookups() {
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(lookupPrefix)) continue;
      let event;
      try { event = JSON.parse(localStorage.getItem(key)); } catch { continue; }
      if (event && key === lookupPrefix + event.id && /^[a-f0-9]{64}$/.test(event.id) && normaliseAddress(event.address)
          && Number.isSafeInteger(event.lookedUpAt) && Number.isSafeInteger(event.nextAt) && Number.isSafeInteger(event.attempts)) {
        if (!pendingLookups.has(event.id)) pendingLookups.set(event.id, event);
        serviceRetryAt = Math.max(serviceRetryAt, event.nextAt);
      }
    }
  } catch { /* In-memory delivery remains available. */ }
}

function retryDelay(response, attempts) {
  const value = response?.headers.get("Retry-After");
  const seconds = value && /^\d+$/.test(value) ? Number(value) : 0;
  const deadline = value && !seconds ? Date.parse(value) : 0;
  return Math.max(seconds * 1000, (deadline || 0) - Date.now(), Math.min(3600000, 2000 * 2 ** Math.min(attempts, 11)));
}

async function sendLookup(endpoint, event) {
  const issued = await fetch(endpoint + "/api/challenge?lookupId=" + event.id, {
    credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(5000),
  });
  if (!issued.ok) return issued;
  const challenge = await issued.json();
  if (challenge.purpose !== "lookup") throw new Error("Waiting for lookup support.");
  return fetch(endpoint + "/api/lookups", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address: event.address, lookedUpAt: event.lookedUpAt, challenge }),
    credentials: "omit", keepalive: true, signal: AbortSignal.timeout(8000),
  });
}

async function flushLookups() {
  const endpoint = lookupLog();
  if (!endpoint || sending || navigator.onLine === false) return;
  clearTimeout(retryTimer);
  if (Date.now() < serviceRetryAt) {
    retryTimer = setTimeout(flushLookups, Math.min(2147483647, serviceRetryAt - Date.now()));
    return;
  }
  sending = true;
  try {
    for (const event of pendingLookups.values()) {
      if (event.nextAt > Date.now()) continue;
      let response;
      try { response = await sendLookup(endpoint, event); } catch { /* Retry connectivity failures with the same event ID. */ }
      if (response?.status === 204) {
        pendingLookups.delete(event.id);
        try { localStorage.removeItem(lookupPrefix + event.id); } catch {}
      } else {
        event.nextAt = Date.now() + retryDelay(response, event.attempts);
        event.attempts++;
        storeLookup(event);
        // Respect the service's backoff for other queued lookups as well.
        serviceRetryAt = event.nextAt;
        retryTimer = setTimeout(flushLookups, Math.min(2147483647, Math.max(1000, serviceRetryAt - Date.now())));
        return;
      }
    }
  } finally {
    sending = false;
  }
  if (pendingLookups.size) {
    let next = Infinity;
    for (const event of pendingLookups.values()) next = Math.min(next, event.nextAt);
    retryTimer = setTimeout(flushLookups, Math.min(2147483647, Math.max(1000, next - Date.now())));
  }
}

export function recordWalletLookup(address) {
  if (!lookupLog()) return;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
  storeLookup({ id, address, lookedUpAt: Date.now(), nextAt: 0, attempts: 0 });
  void flushLookups();
}

if (typeof window !== "undefined" && lookupLog()) {
  restoreLookups();
  void flushLookups();
  window.addEventListener("online", flushLookups);
  window.addEventListener("pageshow", flushLookups);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void flushLookups(); });
}

function flow() {
  if (!library) {
    library = import(FCL_URL).then(fcl => {
      fcl.config({
        "flow.network": "mainnet",
        "accessNode.api": "https://rest-mainnet.onflow.org",
        "discovery.wallet": "https://fcl-discovery.onflow.org/authn",
        "discovery.wallet.method": "IFRAME/RPC",
        "discovery.authn.endpoint": "https://fcl-discovery.onflow.org/api/authn",
        "app.detail.title": "Touchline",
        "app.detail.icon": new URL("./touchline.png", import.meta.url).href,
        "app.detail.url": window.location.origin,
      });
      return fcl;
    }).catch(error => {
      library = undefined;
      throw error;
    });
  }
  return library;
}

export async function watchWallet(onChange) {
  const fcl = await flow();
  return fcl.currentUser.subscribe(user => {
    if (typeof user?.loggedIn === "boolean") onChange(user.loggedIn ? normaliseAddress(user.addr) : "");
  });
}

export async function connectWallet() {
  const fcl = await flow();
  const user = await fcl.authenticate();
  const address = user.loggedIn ? normaliseAddress(user.addr) : "";
  if (!address) throw new Error("The wallet connection was not completed.");
  return address;
}

export async function disconnectWallet() {
  const fcl = await flow();
  await fcl.unauthenticate();
}
