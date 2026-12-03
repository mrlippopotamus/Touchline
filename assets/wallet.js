import { normaliseAddress } from "./mfl.js";

const FCL_URL = "https://cdn.jsdelivr.net/npm/@onflow/fcl@1.20.1/+esm";
let library;

function lookupLog() {
  if (window.location.origin !== "https://mrlippopotamus.github.io" ||
      !["/Touchline/", "/Touchline/index.html"].includes(window.location.pathname)) return "";
  return document.getElementById("wallet-dialog")?.dataset.walletLookupLog || "";
}

export async function recordWalletLookup(address) {
  const endpoint = lookupLog();
  if (!endpoint) return;

  let challenge;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (!challenge) {
        const issued = await fetch(endpoint + "/api/challenge", { credentials: "omit", signal: AbortSignal.timeout(5000) });
        if (!issued.ok) continue;
        challenge = await issued.json();
      }
      const response = await fetch(endpoint + "/api/lookups", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, challenge }), credentials: "omit", keepalive: true,
        signal: AbortSignal.timeout(8000),
      });
      if (response.status < 500) return;
    } catch {
      // Reuse the challenge so a retry cannot add a second entry for the same lookup.
    }
  }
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
  return fcl.currentUser.subscribe(user => onChange(user.loggedIn ? normaliseAddress(user.addr) : ""));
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
