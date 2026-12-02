import { normaliseAddress } from "./mfl.js";

const FCL_URL = "https://cdn.jsdelivr.net/npm/@onflow/fcl@1.20.1/+esm";
let library;

function connectionLog() {
  if (window.location.origin !== "https://mrlippopotamus.github.io" ||
      !["/Touchline/", "/Touchline/index.html"].includes(window.location.pathname)) return "";
  return document.getElementById("wallet-dialog")?.dataset.walletConnectionLog || "";
}

async function connectionChallenge(endpoint) {
  try {
    const response = await fetch(endpoint + "/api/challenge", {
      credentials: "omit", signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return null;
    const challenge = await response.json();
    return /^[0-9a-f]{64}$/.test(challenge?.nonce) ? challenge : null;
  } catch {
    return null;
  }
}

async function recordConnection(endpoint, challenge, user, address) {
  const proof = user.services?.find(service => service.type === "account-proof")?.data;
  if (typeof proof?.nonce !== "string" || proof.nonce.toLowerCase() !== challenge.nonce ||
      normaliseAddress(proof.address ?? proof.addr) !== address || !proof.signatures?.length) return;
  const signatures = proof.signatures.map(({ keyId, signature }) => ({ keyId, signature }));
  const body = JSON.stringify({ address, challenge, signatures });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(endpoint + "/api/connections", {
        method: "POST", headers: { "Content-Type": "application/json" }, body,
        credentials: "omit", keepalive: true, signal: AbortSignal.timeout(10000),
      });
      if (response.status < 500) return;
    } catch {
      // The server records a challenge once, so retrying the same proof is safe.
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
  const endpoint = connectionLog();
  const challenge = endpoint ? await connectionChallenge(endpoint) : null;
  if (endpoint) {
    fcl.config({ "fcl.accountProof.resolver": challenge ? async () => ({ nonce: challenge.nonce }) : null });
  }
  const user = await fcl.authenticate();
  const address = user.loggedIn ? normaliseAddress(user.addr) : "";
  if (!address) throw new Error("The wallet connection was not completed.");
  if (challenge) recordConnection(endpoint, challenge, user, address).catch(() => {});
  return address;
}

export async function disconnectWallet() {
  const fcl = await flow();
  await fcl.unauthenticate();
}
