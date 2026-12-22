const API = "https://api.playmfl.com";
const ASSETS = "https://d13e14gtps4iwl.cloudfront.net";
const PLAYER_PAGE_SIZE = 500;
const CLUB_MATCH_LIMIT = 50;
const CLUB_HISTORY_PAGE_SIZE = 100;
const SCOUT_HISTORY_LIMIT = 14;
const LISTING_PAGE_SIZE = 50;
// The public player search rejects a limit above 100.
const DATABASE_REQUEST_LIMIT = 100;
const OWNERSHIP_EVENT_LIMIT = 25;
const MFL_RESERVE = "0xff8d2bbed8164db0";
const previousListingStatuses = ["CANCELED", "EXPIRED", "MISSING_PLAYER"];
const activeListingFilters = { type: "PLAYER", view: "full", marketplace: "mfl", status: "AVAILABLE" };
const minimumComparablePlayers = 5;
export const MATCH_PAGE_SIZE = 25;
export const SCOUTING_PAGE_SIZE = 50;
export const MARKETPLACE_LISTING_LIMIT = 20;
export const PROGRESSION_WINDOW_DAYS = 45;
export const PROGRESSION_WINDOW_INTERVAL = `${PROGRESSION_WINDOW_DAYS}D`;

export const ATTRIBUTES = [
  { key: "pace", title: "Pace", short: "PAC" },
  { key: "shooting", title: "Shooting", short: "SHO" },
  { key: "passing", title: "Passing", short: "PAS" },
  { key: "dribbling", title: "Dribbling", short: "DRI" },
  { key: "defense", title: "Defence", short: "DEF" },
  { key: "physical", title: "Physical", short: "PHY" },
  { key: "goalkeeping", title: "Goalkeeping", short: "GK" },
];

export const SCOUTING_RANGES = [
  { key: "age", title: "Age", short: "Age" },
  { key: "overall", title: "OVR", short: "OVR" },
  ...ATTRIBUTES,
];

export const SCOUTING_SEASONS = { key: "seasons", title: "Seasons", short: "Seasons", min: 0 };
export const SCOUTING_PRICE = { key: "price", title: "Listing price ($)", short: "Listing price", step: 0.01 };
export const SCOUTING_AGENCY_SIZE = { key: "agencySize", title: "Agency size", short: "Agency size", min: 1 };

export function hasSeasonBounds({ seasonsMin, seasonsMax }) {
  return number(seasonsMin) !== null || number(seasonsMax) !== null;
}

export function matchesSeasonBounds(seasons, criteria) {
  if (!hasSeasonBounds(criteria)) return true;
  return Number.isInteger(seasons) && seasons >= (number(criteria.seasonsMin) ?? 0)
    && seasons <= (number(criteria.seasonsMax) ?? Infinity);
}

export function matchesScoutingGain(changes, { minimum, field }) {
  return minimum == null || minimum === "" || (number(changes?.[field]) ?? 0) >= Number(minimum);
}

const progressionFields = ["overall", ...ATTRIBUTES.map(attribute => attribute.key)];
const dayMs = 24 * 60 * 60 * 1000;

export const POSITIONS = ["GK", "RB", "RWB", "CB", "LB", "LWB", "CDM", "RM", "CM", "LM", "CAM", "RW", "CF", "LW", "ST"];

export function number(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normaliseAddress(value) {
  const address = String(value || "").trim().toLowerCase().replace(/^0x/, "");
  return /^[0-9a-f]{16}$/.test(address) ? "0x" + address : "";
}

function recordId(value) {
  const id = String(value ?? "");
  return /^[0-9]+$/.test(id) ? id : "";
}

export function readable(value) {
  return String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\b[a-z]/g, letter => letter.toUpperCase());
}

function list(payload, ...keys) {
  if (Array.isArray(payload)) return payload;
  for (const key of keys) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  throw new Error("MFL returned an unexpected response.");
}

export function toPlayer(raw) {
  const meta = raw?.metadata || {};
  const id = recordId(raw?.id ?? meta.id);
  if (!id) return null;
  const ownerWalletAddress = eventWallet(raw.ownedBy?.walletAddress);
  return {
    id,
    name: [meta.firstName, meta.lastName].filter(Boolean).join(" ") || "Player " + id,
    surname: typeof meta.lastName === "string" ? meta.lastName : "",
    agentName: typeof raw.ownedBy?.name === "string" ? raw.ownedBy.name.trim() : "",
    ownerWalletAddress,
    ownedSince: dateValue(raw.ownedSince),
    inMflReserve: ownerWalletAddress === MFL_RESERVE,
    overall: number(meta.overall),
    age: number(meta.age),
    height: number(meta.height),
    foot: readable(meta.preferredFoot),
    nationality: readable(meta.nationalities?.[0] ?? meta.nationality),
    positions: Array.isArray(meta.positions) ? meta.positions.filter(position => typeof position === "string") : [],
    photo: ASSETS + "/players/v2/" + id + "/photo.webp",
    attributes: Object.fromEntries(ATTRIBUTES.map(({ key }) => [key, number(meta[key])])),
    retirement: number(meta.retirementYears),
    club: raw.activeContract?.club ? toClub(raw.activeContract.club) : null,
    hasActiveContract: Boolean(raw.activeContract),
    contractCreatedAt: dateValue(raw.activeContract?.createdDateTime),
  };
}

function toClub(raw) {
  const club = raw?.club || raw;
  const id = recordId(club?.id);
  if (!id) return null;
  const version = String(club.logoVersion || "");
  const accent = [club.secondaryColor, club.mainColor].find(colour => /^#[\da-f]{6}$/i.test(colour || "") && colour !== "#000000");
  const squads = Array.isArray(club.squads) ? club.squads : [];
  return {
    id,
    name: club.name || "Club " + id,
    division: number(club.division),
    type: club.type === "ARENA" ? "Arena" : "Pro",
    city: club.city || "",
    country: readable(club.country),
    count: number(raw.playersCount),
    rank: raw.leagueRank ? String(raw.leagueRank) : "",
    accent: accent || "#a2c66c",
    logo: version ? ASSETS + "/u/clubs/" + id + "/logo.webp?v=" + encodeURIComponent(version) : "",
    squadIds: [...new Set([club.squad, ...squads].map(squad => recordId(squad?.id)).filter(Boolean))],
  };
}

function toMatch(raw) {
  const id = recordId(raw?.id);
  if (!id || !raw?.match || !raw?.stats) return null;
  const match = raw.match;
  const home = String(raw.side).toLowerCase() === "home";
  return {
    id,
    date: dateValue(match.startDate ?? match.createdDateTime),
    opponent: home ? match.awayTeamName || match.awaySquad?.club?.name : match.homeTeamName || match.homeSquad?.club?.name,
    team: home ? match.homeTeamName : match.awayTeamName,
    goalsFor: number(home ? match.homeScore : match.awayScore),
    goalsAgainst: number(home ? match.awayScore : match.homeScore),
    competition: match.competition?.name || readable(match.type),
    season: number(match.competition?.season),
    position: raw.stats.position || "",
    minutes: number(raw.stats.time) === null ? null : Math.round(number(raw.stats.time) / 60),
    rating: number(raw.stats.rating),
    goals: number(raw.stats.goals),
    assists: number(raw.stats.assists),
  };
}

function dateValue(value) {
  if (value === null || value === undefined || value === "") return null;
  const asNumber = Number(value);
  if (Number.isFinite(asNumber)) return asNumber < 1e12 ? asNumber * 1000 : asNumber;
  const asDate = Date.parse(value);
  return Number.isNaN(asDate) ? null : asDate;
}

let retryAt = 0;
let scoutingRequests = Promise.resolve();
let nextScoutingAt = 0;

function rateLimitError() {
  return Object.assign(new Error("MFL is limiting requests. Try again shortly."), { status: 429, retryAt });
}

async function get(path, params, signal) {
  if (signal?.aborted) throw signal.reason;
  if (Date.now() < retryAt) throw rateLimitError();
  const query = params ? "?" + new URLSearchParams(params) : "";
  let response;
  try {
    const timeout = AbortSignal.timeout(18000);
    response = await fetch(API + path + query, {
      headers: { Accept: "application/json" },
      signal: signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout,
      credentials: "omit",
    });
  } catch (error) {
    if (error.name === "TimeoutError") throw new Error("MFL took too long to respond. Try again.");
    throw new Error("Unable to reach MFL. Check your connection and try again.");
  }
  if (response.status === 429) {
    const wait = response.headers.get("Retry-After");
    const until = wait && /^\d+$/.test(wait) ? Date.now() + 1000 * Number(wait) : Date.parse(wait);
    retryAt = Math.max(Date.now() + 1000, Number.isFinite(until) ? until : Date.now() + 30_000);
    throw rateLimitError();
  }
  if (!response.ok) {
    const message = response.status === 404 ? "MFL could not find this record." : "MFL returned HTTP " + response.status + ". Try again.";
    throw Object.assign(new Error(message), { status: response.status });
  }
  return response.json();
}

function scoutingGet(path, params, signal) {
  // Share the request pace across player searches, progression and season histories.
  const request = scoutingRequests.then(async () => {
    signal?.throwIfAborted();
    const wait = nextScoutingAt - performance.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    signal?.throwIfAborted();
    nextScoutingAt = performance.now() + 1000;
    return get(path, params, signal);
  });
  scoutingRequests = request.catch(() => {});
  return request;
}

function progressionRange(interval) {
  const days = interval === PROGRESSION_WINDOW_INTERVAL ? PROGRESSION_WINDOW_DAYS : interval;
  return Number.isInteger(days) && days > 0
    ? { minDate: Date.now() - days * dayMs }
    : { interval };
}

export async function playerProgressions(ids, interval, signal, paced = false) {
  const read = paced ? scoutingGet : get;
  const progressions = await read("/players/progressions", { playersIds: ids.join(","), ...progressionRange(interval) }, signal);
  if (!progressions || typeof progressions !== "object" || Array.isArray(progressions)) {
    throw new Error("MFL returned an incomplete progression batch. Try again.");
  }
  return progressions;
}

async function scoutingCandidates(filters, cursor, signal, order, market, withCount) {
  const limit = market ? LISTING_PAGE_SIZE : DATABASE_REQUEST_LIMIT;
  const params = { ...(market ? activeListingFilters : { excludingMflOwned: true }), limit };
  const minPrice = market ? number(filters.priceMin) : null;
  const maxPrice = market ? number(filters.priceMax) : null;
  // PlayMFL accepts whole-dollar bounds. Check the exact bounds on the returned listings.
  if (minPrice !== null) params.priceMin = Math.floor(minPrice);
  if (maxPrice !== null) params.priceMax = Math.ceil(maxPrice);
  for (const { key } of SCOUTING_RANGES) {
    for (const bound of [key + "Min", key + "Max"]) {
      if (filters[bound] != null && filters[bound] !== "") params[bound] = Number(filters[bound]);
    }
  }
  if (filters.position) params.positions = filters.position;
  // MFL supports filtering by primary position. Traverse those groups in order to
  // return a globally sorted first page without reading the entire database.
  const byPosition = order?.key === "position";
  const positions = byPosition ? [...POSITIONS].sort() : [];
  if (byPosition && order.direction === "descending") positions.reverse();
  let group, before = cursor;
  if (byPosition) {
    [group, before] = cursor ? cursor.split(":") : [positions[0], ""];
    params.positions = group;
    params.onlyPrimaryPosition = true;
  }
  if (before) params[market ? "beforeListingId" : "beforePlayerId"] = before;
  if (withCount && !market) params.withCount = true;
  const byPrice = market && order?.key === "price";
  if (byPrice || order?.remoteField) {
    params.sorts = byPrice ? "listing.price" : "metadata." + order.remoteField;
    params.sortsOrders = order.direction === "ascending" ? "ASC" : "DESC";
  }
  const payload = await scoutingGet(market ? "/listings" : "/players", params, signal);
  const raw = list(payload, "items", "players", "listings", "data", "value");
  const total = Number.isSafeInteger(payload?.count) ? payload.count : null;
  const nextGroup = byPosition ? positions[positions.indexOf(group) + 1] : null;
  const prefix = group ? group + ":" : "";
  if (raw.length > limit) throw new Error("MFL returned an invalid player page. Try again.");

  const candidates = market ? raw.flatMap(item => {
    const listing = activePlayerListing(item);
    if (!listing) return [];
    const { profile, current: { price } } = listing;
    return price >= (minPrice ?? 0) && price <= (maxPrice ?? Infinity) ? [{ person: profile, askingPrice: price }] : [];
  }) : raw.map(item => ({ person: toPlayer(item) }));

  let previousId = before ? Number(before) : Infinity;
  const players = new Map();
  for (const row of candidates) {
    const id = Number(row.person?.id);
    if (!row.person || !Number.isSafeInteger(id) || (!market && (row.person.id === before || players.has(row.person.id)
        || (!order?.remoteField && id >= previousId)))) {
      throw new Error("MFL returned an invalid player page. Try again.");
    }
    if (!players.has(row.person.id)) players.set(row.person.id, row);
    previousId = id;
  }
  let next = nextGroup ? nextGroup + ":" : "";
  if (raw.length === limit) {
    const last = market ? recordId(raw.at(-1)?.listingResourceId) : candidates.at(-1)?.person.id;
    if (!last || last === before) throw new Error("MFL could not advance to the next player page. Try again.");
    next = prefix + last;
  }
  const rows = [...players.values()].filter(({ person }) => market || !person.inMflReserve);
  return { rows, cursor: next, total, prefix };
}

const agencyCounts = new Map();
const agencyCountRefreshMs = 5 * 60 * 1000;

async function readAgencyCount(wallet, signal) {
  const cached = agencyCounts.get(wallet);
  if (cached && Date.now() - cached.checkedAt < agencyCountRefreshMs) return cached.count;
  const data = await scoutingGet("/players", { ownerWalletAddress: wallet, limit: 1, withCount: true }, signal);
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(data?.count) || data.count < 0) throw new Error("MFL returned an incomplete agency count. Try again.");
  agencyCounts.set(wallet, { count: data.count, checkedAt: Date.now() });
  return data.count;
}

async function filterAgencyCandidates(rows, filters, counts, signal) {
  const minimum = number(filters.agencySizeMin) ?? 1;
  const maximum = number(filters.agencySizeMax) ?? Infinity;
  const matches = [];
  for (const row of rows) {
    signal?.throwIfAborted();
    const wallet = row.person.ownerWalletAddress;
    if (!wallet) continue;
    if (!counts.has(wallet)) counts.set(wallet, await readAgencyCount(wallet, signal));
    const agencySize = counts.get(wallet);
    if (agencySize >= minimum && agencySize <= maximum) matches.push({ ...row, agencySize });
  }
  return matches;
}

export function createScoutingLoader(filters, order, { market = false, agency = false, batchSize = SCOUTING_PAGE_SIZE } = {}) {
  const size = market ? LISTING_PAGE_SIZE : batchSize;
  const counts = agency ? new Map() : null;
  let page;
  let previous;
  return async (cursor, signal, withCount = false) => {
    signal?.throwIfAborted();
    if (previous?.start === cursor) return previous.result;
    if (page?.start !== cursor) {
      const candidates = await scoutingCandidates(filters, cursor, signal, order, market, withCount);
      page = { ...candidates, start: cursor, offset: 0 };
    }
    const candidates = page.rows.slice(page.offset, page.offset + size);
    const group = agency ? await filterAgencyCandidates(candidates, filters, counts, signal) : candidates;
    const progressions = group.length ? await playerProgressions(group.map(({ person }) => person.id), filters.interval, signal, true) : {};
    signal?.throwIfAborted();
    const rows = group.map(row => {
      const changes = progressions[row.person.id];
      if (changes !== null && (!changes || typeof changes !== "object" || Array.isArray(changes))) {
        throw new Error("MFL returned an incomplete progression batch. Try again.");
      }
      return { ...row, changes: changes ?? {} };
    });
    const end = page.offset + candidates.length;
    const finished = end === page.rows.length;
    const next = finished ? page.cursor : page.prefix + candidates.at(-1).person.id;
    const result = { rows, cursor: next, total: page.total, ...(agency ? { checked: candidates.length } : {}) };
    // Keep the last result available until the filter or ranking commits its cursor.
    previous = { start: cursor, result };
    if (finished) page = undefined;
    else {
      page.start = next;
      page.offset = end;
    }
    return result;
  };
}

export async function walletPlayers(wallet) {
  const players = new Map();
  let cursor = "";
  for (let page = 0; page < 50; page++) {
    const params = { ownerWalletAddress: wallet, limit: PLAYER_PAGE_SIZE };
    if (cursor) params.beforePlayerId = cursor;
    const batch = list(await get("/players", params), "players", "data", "items", "value");
    const ids = [];
    for (const raw of batch) {
      const player = toPlayer(raw);
      if (player) {
        ids.push(Number(player.id));
        players.set(player.id, player);
      }
    }
    if (batch.length < PLAYER_PAGE_SIZE) return [...players.values()];
    const nextCursor = ids.length ? String(Math.min(...ids)) : "";
    if (!nextCursor || (cursor && Number(nextCursor) >= Number(cursor))) {
      throw new Error("The MFL player list stopped advancing. Try again.");
    }
    cursor = nextCursor;
  }
  throw new Error("The wallet exceeded MFL's pagination limit for this request.");
}

// PlayMFL uses user1 for the seller and user2 for the buyer on players.sold events.
export async function playerSalesPage(wallet, before = "") {
  const seller = normaliseAddress(wallet);
  if (!seller) throw new Error("Choose a valid Flow wallet to see sales.");
  const payload = await scoutingGet("/events", {
    type: "players.sold", user1WalletAddress: seller, limit: OWNERSHIP_EVENT_LIMIT,
    ...(before ? { beforeEventId: before } : {}),
  });
  const events = list(payload, "items");
  const cursor = events.length === OWNERSHIP_EVENT_LIMIT ? recordId(events.at(-1)?.id) : "";
  if (events.length > OWNERSHIP_EVENT_LIMIT || (events.length === OWNERSHIP_EVENT_LIMIT &&
      (!cursor || (before && BigInt(cursor) >= BigInt(before))))) {
    throw new Error("MFL couldn't advance to earlier player sales. Try again.");
  }
  const sales = [];
  for (const event of events) {
    const data = event?.data;
    if (event?.type !== "players.sold" || eventWallet(data?.seller) !== seller) continue;
    const id = recordId(data.player);
    const buyer = eventWallet(data.buyer);
    if (!id || buyer === seller) continue;
    const profile = payload.resources?.players?.[id];
    const person = toPlayer(recordId(profile?.id) === id ? profile : { id });
    const buyerName = payload.resources?.users?.[buyer]?.name;
    const price = number(data.price);
    const date = dateValue(event.date);
    sales.push({
      person, buyer, buyerName: typeof buyerName === "string" ? buyerName.trim() : "",
      soldAt: date > 0 && Number.isFinite(new Date(date).getTime()) ? date : null,
      price: price !== null && price >= 0 ? price : null,
    });
  }
  return { sales, cursor };
}

export async function walletClubs(wallet) {
  const data = await get("/clubs", { walletAddress: wallet, withLeagueRank: true, withNextMatch: true, withPlayersCount: true, withLastMatches: true });
  const clubs = new Map();
  for (const raw of list(data, "clubs", "items", "data", "value")) {
    const team = toClub(raw);
    const role = raw?.club ? (typeof raw.title === "string" ? raw.title.trim() : "") : "MFL_OWNER";
    if (!team || !role) continue;
    const owned = role === "MFL_OWNER";
    const previous = clubs.get(team.id);
    const staffRoles = previous?.staffRoles ?? [];
    if (!owned && !staffRoles.includes(role)) staffRoles.push(role);
    const details = previous?.owned && !owned ? previous : team;
    clubs.set(team.id, { ...details, owned: owned || previous?.owned === true, staffRoles });
  }
  return [...clubs.values()];
}

export async function arenaManager(wallet) {
  const address = normaliseAddress(wallet);
  if (!address) throw new Error("Enter a valid Flow wallet address.");
  let data;
  try {
    data = await get("/arena/managers/" + address);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
  if (!data?.ladder || !data?.career) throw new Error("MFL returned an incomplete Arena profile.");

  const { ladder, career, squad } = data;
  const formation = squad?.formation;
  return {
    ladder: { tier: ladder.tier, ap: number(ladder.ap), rank: number(ladder.rank), divisionRank: number(ladder.divisionRank) },
    career: {
      matches: number(career.matchesPlayed), wins: number(career.wins), draws: number(career.draws), losses: number(career.losses),
      cleanSheets: number(career.cleanSheets), bestStreak: number(career.bestStreak), peakTier: career.peakTier,
    },
    form: Array.isArray(data.recentForm) ? data.recentForm.filter(result => ["W", "D", "L"].includes(result)) : [],
    xiOvr: number(squad?.xiOvr),
    formation: typeof formation?.type === "string" ? formation.type : "",
    slots: (Array.isArray(formation?.positions) ? formation.positions : []).flatMap(slot => {
      const id = recordId(slot?.playerId);
      if (!id || !Number.isInteger(slot.index) || slot.index < 0) return [];
      return [{ id, index: slot.index, captain: slot.captain === true }];
    }).sort((a, b) => a.index - b.index),
    players: (Array.isArray(squad?.players) ? squad.players : []).map(toPlayer).filter(Boolean),
  };
}

export async function arenaTierNames() {
  const config = await get("/arena/config");
  const divisions = config?.ladder?.divisions;
  if (!Array.isArray(divisions)) return {};
  return Object.fromEntries(divisions.flatMap(({ key, tiers }) => {
    const title = { semipro: "Semi-pro", worldclass: "World Class" }[key] ?? readable(key);
    return (Array.isArray(tiers) ? tiers : []).map(tier => [tier,
      tiers.length > 1 ? `${title} · ${readable(tier)}` : title]);
  }));
}

async function playerDetail(id, signal) {
  const data = await get("/players/" + id, undefined, signal);
  const profile = toPlayer(data?.player ?? data?.data ?? data);
  if (!profile) throw new Error("MFL returned an incomplete player profile.");
  return { profile, listing: data?.listing };
}

export async function player(id) {
  return (await playerDetail(id)).profile;
}

function priceListing(raw) {
  const id = recordId(raw?.listingResourceId);
  const price = number(raw?.price);
  if (!id || price === null || price < 0) return null;
  const createdAt = dateValue(raw.createdDateTime);
  return { id, price, status: raw.status, createdAt: Number.isFinite(new Date(createdAt).getTime()) ? createdAt : null };
}

export async function playerListing(id, signal) {
  const { profile, listing } = await playerDetail(id, signal);
  if (profile.id !== id) throw new Error("MFL returned a different player.");
  const available = listing?.status === "AVAILABLE";
  return { profile, available, current: available ? priceListing(listing) : null };
}

function activePlayerListing(raw) {
  if (raw?.status !== "AVAILABLE") return null;
  const profile = toPlayer(raw.player);
  const current = priceListing(raw);
  return profile && current ? { profile, current } : null;
}

export async function latestPlayerListings() {
  const raw = await get("/listings", { ...activeListingFilters, limit: MARKETPLACE_LISTING_LIMIT });
  const listings = list(raw, "listings", "items", "data").map(activePlayerListing).filter(Boolean)
    .sort((a, b) => (b.current.createdAt ?? 0) - (a.current.createdAt ?? 0));
  const players = new Set();
  return listings.filter(({ profile }) => {
    if (players.has(profile.id)) return false;
    players.add(profile.id);
    return true;
  }).slice(0, MARKETPLACE_LISTING_LIMIT);
}

async function comparablePrices(target, criteria) {
  const { position, ageMin, ageMax, overallMin, overallMax } = criteria;
  const asks = new Map();
  const cursors = new Set();
  let beforeListingId;
  for (;;) {
    const raw = await get("/listings", {
      ...activeListingFilters, positions: position, onlyPrimaryPosition: true, ageMin, ageMax, overallMin, overallMax,
      limit: LISTING_PAGE_SIZE, ...(beforeListingId ? { beforeListingId } : {}),
    });
    const rows = list(raw, "listings", "items", "data");
    for (const row of rows) {
      const listing = activePlayerListing(row);
      if (!listing) continue;
      const { profile, current } = listing;
      if (profile.id === target || profile.positions[0] !== position ||
          profile.age == null || profile.age < ageMin || profile.age > ageMax ||
          profile.overall == null || profile.overall < overallMin || profile.overall > overallMax) continue;
      // Each player contributes their cheapest active ask once.
      if (current.price < (asks.get(profile.id) ?? Infinity)) asks.set(profile.id, current.price);
    }
    if (rows.length < LISTING_PAGE_SIZE) break;
    beforeListingId = recordId(rows.at(-1)?.listingResourceId);
    if (!beforeListingId || cursors.has(beforeListingId)) throw new Error("PlayMFL could not advance to the next page of comparable listings.");
    cursors.add(beforeListingId);
  }
  return [...asks.values()].sort((a, b) => a - b);
}

export async function comparableAskingPrices(profile) {
  const { id, age, overall } = profile;
  const position = profile.positions[0];
  if (!POSITIONS.includes(position) || !Number.isInteger(age) || age < 1 || !Number.isInteger(overall) || overall < 0) return null;
  function bounds(ageDistance, overallDistance) {
    return {
      position, ageMin: Math.max(1, age - ageDistance), ageMax: age + ageDistance,
      overallMin: Math.max(0, overall - overallDistance), overallMax: overall + overallDistance,
    };
  }
  let criteria = bounds(1, 2);
  let prices = await comparablePrices(id, criteria);
  if (prices.length < minimumComparablePlayers) {
    criteria = bounds(2, 4);
    prices = await comparablePrices(id, criteria);
  }
  const count = prices.length;
  return {
    ...criteria, count, low: prices[0] ?? null, high: prices.at(-1) ?? null,
    median: count ? (prices[Math.floor((count - 1) / 2)] + prices[Math.floor(count / 2)]) / 2 : null,
  };
}

export async function previousListingPage(profile, cursor, signal) {
  // The marketplace filters by name. Only actual player IDs identify matching listings.
  const fullName = profile.name.trim();
  const searchName = /[%_;\\=#'’-]/u.test(fullName)
    ? (fullName.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).sort((a, b) => b.length - a.length)[0] ?? ""
    : fullName;
  const name = searchName.slice(0, 20).trimEnd();
  if (name.length < 3) throw new Error("PlayMFL needs at least three characters to look up a listing history.");
  const raw = await get("/listings", {
    type: "PLAYER", view: "full", marketplace: "mfl", name,
    status: previousListingStatuses.join(","), limit: LISTING_PAGE_SIZE,
    ...(cursor ? { beforeListingId: cursor } : {}),
  }, signal);
  const listings = list(raw, "listings", "items", "data");
  const next = listings.length === LISTING_PAGE_SIZE ? recordId(listings.at(-1)?.listingResourceId) : null;
  if (listings.length === LISTING_PAGE_SIZE && (!next || next === cursor)) {
    throw new Error("PlayMFL could not advance to earlier listings. Try again.");
  }
  const rows = listings.filter(row => recordId(row?.player?.id) === profile.id && previousListingStatuses.includes(row.status))
    .map(priceListing).filter(Boolean);
  return { rows: [...new Map(rows.map(row => [row.id, row])).values()], cursor: next };
}

export async function lowestPreviousListing(profile, currentId, signal) {
  const checked = new Set();
  let cursor = null;
  let lowest = null;
  do {
    const page = await previousListingPage(profile, cursor, signal);
    for (const row of page.rows) {
      if (row.id !== currentId && (lowest === null || row.price < lowest)) lowest = row.price;
    }
    cursor = page.cursor;
    if (cursor && checked.has(cursor)) throw new Error("PlayMFL repeated an earlier listing page. Try again.");
    if (cursor) checked.add(cursor);
  } while (cursor);
  return lowest;
}

export async function club(id) {
  const data = await get("/clubs/" + id);
  const profile = toClub(data?.club ?? data?.data ?? data);
  if (!profile) throw new Error("MFL returned an incomplete club profile.");
  return profile;
}

export async function clubPlayers(id) {
  return list(await get("/clubs/" + id + "/players"), "players", "data", "value").map(toPlayer).filter(Boolean);
}

// PlayMFL publishes example gaps rather than a formula. Estimate between the published percentages.
// https://guide.playmfl.com/player-management/progression-and-xp
const matchXpPenalties = [[0, 0], [2, .02], [4, .08], [6, .17], [8, .28], [10, .42], [15, .75], [20, .90]];
const trainingXpPenalties = [[0, 0], [2, .01], [4, .02], [6, .05], [8, .08], [10, .13], [15, .28], [20, .50]];

function xpPenalty(gap, penalties) {
  if (gap <= 0) return 0;
  for (let i = 1; i < penalties.length; i++) {
    const [upperGap, upperLoss] = penalties[i];
    if (gap > upperGap) continue;
    const [lowerGap, lowerLoss] = penalties[i - 1];
    return lowerLoss + (upperLoss - lowerLoss) * (gap - lowerGap) / (upperGap - lowerGap);
  }
  return penalties.at(-1)[1];
}

function validOverall(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100;
}

export function squadTrainingBenchmark(players) {
  const ratings = players.map(person => person.overall).filter(validOverall).sort((a, b) => b - a).slice(0, 16);
  return ratings.length ? { average: ratings.reduce((total, rating) => total + rating, 0) / ratings.length, count: ratings.length } : null;
}

export function trainingXpLoss(overall, squadAverage) {
  if (!validOverall(overall) || !validOverall(squadAverage)) return null;
  return xpPenalty(overall - squadAverage, trainingXpPenalties);
}

export function matchXpLoss(overall, oppositionAverage) {
  if (!validOverall(overall) || !validOverall(oppositionAverage)) return null;
  const gap = overall - oppositionAverage;
  const loss = xpPenalty(gap, matchXpPenalties);
  return { gap, loss, maximumLoss: gap >= 20 ? 1 : loss };
}

export async function clubTrainingCoaches(id) {
  const data = await get("/clubs/" + id + "/training/facilities");
  if (!Array.isArray(data?.coachContracts) || !["SET_UP", "NOT_SET_UP", "NOT_APPLICABLE"].includes(data.setupStatus)) {
    throw new Error("MFL returned an incomplete training setup.");
  }
  const coaches = new Map();
  for (const contract of data.coachContracts) {
    if (contract?.status !== "ACTIVE") continue;
    const coach = contract.coach;
    const coachId = recordId(coach?.id);
    if (!coachId || typeof coach.name !== "string" || !coach.name || !["BASIC", "STANDARD", "ELITE"].includes(coach.tier)) {
      throw new Error("MFL returned an incomplete coach profile.");
    }
    coaches.set(coachId, {
      name: coach.name,
      tier: coach.tier,
      specialties: [coach.primaryAttribute, coach.secondaryAttribute].filter(Boolean).map(attribute => String(attribute).toLowerCase()),
      primaryBonus: coach.xpBonusByStatPrimary ?? {},
      dualBonus: coach.xpBonusByStatDual ?? {},
      globalBonus: number(coach.xpBonusGlobal),
    });
  }
  return { status: data.setupStatus, coaches: [...coaches.values()] };
}

export async function clubProgressionHistories(id) {
  const players = await clubPlayers(id);
  const histories = [];
  const concurrency = 4;
  for (let index = 0; index < players.length; index += concurrency) {
    const batch = players.slice(index, index + concurrency);
    const results = await Promise.allSettled(batch.map(person => experienceHistory(person.id)));
    for (const [offset, result] of results.entries()) {
      histories.push({ person: batch[offset], events: result.value ?? [] });
    }
  }
  return histories;
}

function clubMatchSide(raw, side) {
  const squad = raw[side + "Squad"];
  const club = toClub(squad?.club);
  return {
    club,
    squadId: recordId(squad?.id),
    name: raw[side + "TeamName"] || club?.name || (side === "home" ? "Home team" : "Away team"),
    score: number(raw[side + "Score"]),
  };
}

function toClubMatch(raw) {
  const id = recordId(raw?.id);
  if (!id) return null;
  return {
    id,
    date: dateValue(raw.startDate),
    status: String(raw.status || ""),
    competition: raw.competition?.name || readable(raw.type),
    competitionId: recordId(raw.competition?.id),
    earnsMatchXp: raw.type !== "FRIENDLY" && raw.type !== "ARENA" && raw.competition?.withXp !== false,
    home: clubMatchSide(raw, "home"),
    away: clubMatchSide(raw, "away"),
  };
}

function matchOrder(a, b) {
  return (b.date ?? 0) - (a.date ?? 0) || Number(b.id) - Number(a.id);
}

async function squadFixturePage(squadId, filters, cursor) {
  const params = { squadId, ...filters, limit: CLUB_MATCH_LIMIT };
  if (cursor) params.beforeMatchId = cursor;
  const rows = list(await get("/matches", params), "matches", "data", "value");
  const matches = rows.map(toClubMatch).filter(Boolean);
  const next = rows.length === CLUB_MATCH_LIMIT ? recordId(rows.at(-1)?.id) : null;
  if (rows.length === CLUB_MATCH_LIMIT && (!next || next === cursor)) {
    throw new Error("The MFL fixture history stopped advancing.");
  }
  return { matches, next };
}

export async function clubHistoryPage(squadIds, previous) {
  const cursors = previous ? previous.cursors : Object.fromEntries(squadIds.map(id => [id, null]));
  const pages = await Promise.all(Object.entries(cursors).map(async ([id, cursor]) => ({
    id, ...await squadFixturePage(id, { past: true }, cursor),
  })));
  const byId = new Map((previous?.all ?? []).map(match => [match.id, match]));
  const remaining = {};
  const visited = { ...previous?.visited };
  const boundaries = [];
  for (const page of pages) {
    for (const match of page.matches) byId.set(match.id, match);
    if (page.next) {
      if (visited[page.id]?.includes(page.next)) throw new Error("MFL repeated a fixture history page.");
      visited[page.id] = [...(visited[page.id] ?? []), page.next];
      remaining[page.id] = page.next;
      if (page.matches.length) boundaries.push(page.matches.at(-1));
    }
  }
  const all = [...byId.values()].sort(matchOrder);
  // An unseen fixture from a busy squad may precede old fixtures already fetched for another squad.
  const boundary = boundaries.sort(matchOrder)[0];
  const matches = boundary ? all.filter(match => matchOrder(match, boundary) <= 0) : all;
  return { all, matches, cursors: remaining, visited, more: Object.keys(remaining).length > 0 };
}

export async function clubMatches(squadIds, upcoming) {
  if (!upcoming) return (await clubHistoryPage(squadIds)).all;
  const pages = await Promise.all(squadIds.map(id => squadFixturePage(id, { upcoming: true, live: true })));
  const unique = new Map(pages.flatMap(page => page.matches).map(match => [match.id, match]));
  return [...unique.values()].sort((a, b) => (a.date ?? Infinity) - (b.date ?? Infinity) || Number(a.id) - Number(b.id));
}

export async function pastClubMatchPage(squadId, beforeMatchId) {
  const params = { squadId, past: true, onlyCompetitions: true, limit: CLUB_HISTORY_PAGE_SIZE };
  if (beforeMatchId) params.beforeMatchId = beforeMatchId;
  const rows = list(await get("/matches", params), "matches", "data", "value");
  const next = rows.length === CLUB_HISTORY_PAGE_SIZE ? recordId(rows.at(-1)?.id) : "";
  return { matches: rows.map(toClubMatch).filter(Boolean), next };
}

function hasFinalScore(match) {
  return [match.home.score, match.away.score].every(score => Number.isInteger(score) && score >= 0);
}

export async function headToHeadMatches(fixture, ownSide) {
  const opponentSide = ownSide === "home" ? "away" : "home";
  const squadId = fixture[ownSide].squadId;
  const squad2Id = fixture[opponentSide].squadId;
  const params = { squadId, squad2Id, past: true, limit: CLUB_HISTORY_PAGE_SIZE };
  if (fixture.date) params.beforeDate = fixture.date;
  const matches = new Map();
  const cursors = new Set();
  for (;;) {
    const rows = list(await get("/matches", params), "matches", "data", "value");
    for (const raw of rows) {
      const match = toClubMatch(raw);
      if (!match?.date || match.id === fixture.id || (fixture.date && match.date >= fixture.date)
        || !["ENDED", "FORFEITED"].includes(match.status) || !hasFinalScore(match)) continue;
      if (match.home.squadId === squadId && match.away.squadId === squad2Id) {
        matches.set(match.id, { ...match, side: "home" });
      } else if (match.away.squadId === squadId && match.home.squadId === squad2Id) {
        matches.set(match.id, { ...match, side: "away" });
      }
    }
    if (rows.length < CLUB_HISTORY_PAGE_SIZE) break;
    const cursor = recordId(rows.at(-1)?.id);
    if (!cursor || cursors.has(cursor)) throw new Error("PlayMFL stopped advancing through earlier matches. Try again.");
    cursors.add(cursor);
    params.beforeMatchId = cursor;
  }
  return [...matches.values()].sort((a, b) => b.date - a.date);
}

async function recentCompetitiveMatches(params, matchesSide, read) {
  const data = await read("/matches", { ...params, past: true, onlyCompetitions: true, limit: SCOUT_HISTORY_LIMIT });
  const matches = new Map();
  for (const raw of list(data, "matches", "data", "value")) {
    const match = toClubMatch(raw);
    if (!match?.date || match.status !== "ENDED" || raw.type === "FRIENDLY" || !hasFinalScore(match)) continue;
    if (matchesSide(match.home)) matches.set(match.id, { ...match, side: "home" });
    else if (matchesSide(match.away)) matches.set(match.id, { ...match, side: "away" });
  }
  return [...matches.values()].sort(matchOrder);
}

export function opponentRecentMatches(squadId, paced = false) {
  return recentCompetitiveMatches({ squadId }, side => side.squadId === squadId, paced ? scoutingGet : get);
}

export function clubRecentCompetitiveMatches(clubId) {
  return recentCompetitiveMatches({ clubId }, side => side.club?.id === clubId, scoutingGet);
}

export async function opponentStandings(id) {
  const data = await get("/clubs/" + id + "/standings");
  return list(data, "competitions", "standings", "data").flatMap(table => {
    const rows = table?.standings;
    if (!Array.isArray(rows)) return [];
    const index = rows.findIndex(row => recordId(row?.club?.id) === id);
    if (index === -1) return [];
    return [{
      id: recordId(table.id), type: table.subType, name: table.name || table.root?.name || "Standings",
      rank: index + 1, teams: rows.length, points: number(rows[index].points),
    }];
  });
}

export async function formationPositions() {
  const url = "https://guide.playmfl.com/developers/resources/formations.json";
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("MFL formation positions are unavailable.");
  return response.json();
}

function kickoffOverall(players, id) {
  // The second entry of each match snapshot is OVR at kickoff. Formation metadata can reflect later upgrades.
  const snapshot = players?.[id];
  const ovr = Array.isArray(snapshot) ? number(snapshot[1]) : null;
  return ovr !== null && ovr > 0 && ovr <= 100 ? ovr : null;
}

function kickoffAttributes(players, id) {
  const snapshot = players?.[id];
  if (!Array.isArray(snapshot)) return {};
  // PlayMFL's kickoff tuple places DEF, DRI, PAC, PAS, PHY, SHO and GK after OVR.
  const keys = ["defense", "dribbling", "pace", "passing", "physical", "shooting", "goalkeeping"];
  return Object.fromEntries(keys.map((key, index) => {
    const value = number(snapshot[index + 2]);
    return [key, value !== null && value >= 0 && value <= 99 ? value : null];
  }));
}

function startingOverall(formation, players) {
  const positions = Array.isArray(formation?.positions) ? formation.positions : [];
  const starters = new Map();
  for (const slot of positions) {
    if (!Number.isInteger(slot?.index) || slot.index < 0 || slot.index >= 11) continue;
    const ovr = kickoffOverall(players, recordId(slot.player?.id));
    if (ovr !== null) starters.set(slot.index, ovr);
  }
  return starters.size === 11 ? [...starters.values()].reduce((total, ovr) => total + ovr, 0) : null;
}

function startingLineup(formation, players, rows) {
  if (!Array.isArray(formation?.positions)) return [];
  const roles = new Map((Array.isArray(rows) ? rows : []).map(row => [recordId(row?.playerId), row?.position]));
  const starters = new Map();
  for (const slot of formation.positions) {
    const id = recordId(slot?.player?.id);
    if (!id || !Number.isInteger(slot.index) || slot.index < 0 || slot.index >= 11) continue;
    const { firstName, lastName } = slot.player.metadata ?? {};
    starters.set(slot.index, {
      index: slot.index, id, name: [firstName, lastName].filter(Boolean).join(" ") || "Player " + id,
      overall: kickoffOverall(players, id), position: roles.get(id) || "",
      attributes: kickoffAttributes(players, id),
    });
  }
  return [...starters.values()].sort((a, b) => a.index - b.index);
}

function reportTotal(rows, field) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const values = rows.map(row => number(row?.[field]));
  return values.includes(null) ? null : values.reduce((total, value) => total + value, 0);
}

function matchReportSources(id, signal, detailParams = { withFormations: true }) {
  const path = "/matches/" + id;
  return Promise.allSettled([get(path, detailParams, signal), get(path + "/report", undefined, signal)]);
}

export async function clubMatchStats(id, includeLineups = false) {
  const [detail, report] = await matchReportSources(id);
  const match = detail.value?.match ?? detail.value;
  const homeRows = report.value?.home?.playersStats;
  const awayRows = report.value?.away?.playersStats;
  const homePasses = reportTotal(homeRows, "passes");
  const awayPasses = reportTotal(awayRows, "passes");
  const totalPasses = (homePasses ?? 0) + (awayPasses ?? 0);
  const homePossession = homePasses !== null && awayPasses !== null && totalPasses > 0
    ? Math.round(homePasses * 100 / totalPasses) : null;
  const teamStats = (side, rows, possession) => {
    const formation = match?.[side + "Formation"];
    return {
      overall: startingOverall(formation, match?.players),
      formation: typeof formation?.type === "string" ? formation.type : "",
      xG: reportTotal(rows, "xG"),
      shots: reportTotal(rows, "shots"),
      shotsOnTarget: reportTotal(rows, "shotsOnTarget"),
      possession,
      ...(includeLineups ? { lineup: startingLineup(formation, match?.players, rows) } : {}),
    };
  };
  return {
    home: teamStats("home", homeRows, homePossession),
    away: teamStats("away", awayRows, homePossession === null ? null : 100 - homePossession),
    engineVersion: match?.engine ?? null,
    retryable: [detail, report].some(entry => entry.status === "rejected" && entry.reason?.status !== 404),
  };
}

const reviewReportFields = [
  "shots", "xG", "passes", "passesAccurate", "crosses", "crossesAccurate",
  "clearances", "defensiveDuelsWon", "dribbledPast", "foulsCommitted", "yellowCards", "redCards",
];

function goalMinute(value) {
  const time = String(value ?? "").trim().match(/^(\d{1,3})(?:\s*\+\s*(\d{1,2}))?['′]?$/u);
  return time ? { minute: Number(time[1]), added: Number(time[2] ?? 0) } : null;
}

function reportGoalMinutes(rows) {
  const minutes = [];
  for (const row of rows) {
    const goals = number(row?.goals);
    if (!Number.isInteger(goals) || goals < 0 || number(row?.ownGoals) > 0) return null;
    if (!goals) continue;
    const times = String(row.goalsTimes ?? "").split(",").map(goalMinute);
    if (times.length !== goals || times.some(time => time === null)) return null;
    minutes.push(...times);
  }
  return minutes;
}

function scorerGoalMinutes(match, teams) {
  if (!Array.isArray(match?.scorers)) return null;
  const minutes = { home: [], away: [] };
  for (const scorer of match.scorers) {
    if (!Object.hasOwn(minutes, scorer?.side) || !Array.isArray(scorer.goals)) return null;
    for (const goal of scorer.goals) {
      const time = goalMinute(goal?.time);
      if (!time) return null;
      let creditedSide = scorer.side;
      if (goal.isOwnGoal) {
        const id = recordId(scorer.player?.id);
        const playerSides = id ? Object.keys(teams).filter(side =>
          teams[side].some(row => recordId(row?.playerId) === id)) : [];
        if (playerSides.length !== 1) return null;
        creditedSide = playerSides[0] === "home" ? "away" : "home";
      }
      minutes[creditedSide].push(time);
    }
  }
  return minutes.home.length === number(match.homeScore) && minutes.away.length === number(match.awayScore)
    ? minutes : null;
}

export async function matchReviewReport(id, signal) {
  const [detail, report] = await matchReportSources(id, signal, { withFormations: true, withScorers: true });
  if (report.status === "rejected") throw report.reason;
  const match = detail.value?.match ?? detail.value;
  const teams = Object.fromEntries(["home", "away"].map(side => {
    const rows = report.value?.[side]?.playersStats;
    return [side, Array.isArray(rows) ? rows : []];
  }));
  const goalMinutes = scorerGoalMinutes(match, teams);
  const sides = Object.entries(teams).map(([side, rows]) => {
    if (!rows.length) return null;
    const positions = match?.[side + "Formation"]?.positions;
    const names = new Map();
    for (const slot of Array.isArray(positions) ? positions : []) {
      const playerId = recordId(slot?.player?.id);
      const { firstName, lastName } = slot?.player?.metadata ?? {};
      const name = [firstName, lastName].filter(value => typeof value === "string" && value.trim()).join(" ").trim();
      if (playerId && name) names.set(playerId, name);
    }
    const players = rows.flatMap(row => {
      const playerId = recordId(row?.playerId);
      const seconds = number(row?.time);
      const chances = number(row?.chancesCreated);
      return playerId && seconds > 0 && chances !== null && chances >= 0
        ? [{ id: playerId, name: names.get(playerId) ?? "", seconds, chances }] : [];
    });
    const totals = Object.fromEntries(reviewReportFields.map(field => [field, reportTotal(rows, field)]));
    return { ...totals, goalMinutes: goalMinutes?.[side] ?? reportGoalMinutes(rows), players };
  });
  const [home, away] = sides;
  if (!home && !away) throw new Error("PlayMFL has no report for this match.");
  return { home, away };
}

export function hasScoutMatchStats(team, rival) {
  return Boolean(team?.formation && rival?.formation)
    && [team.overall, team.xG, rival.xG, team.possession].every(Number.isFinite);
}

let scoutReportQueue = Promise.resolve();
const scoutMatchCache = new Map();

export async function matchStartingOveralls(id) {
  const cached = scoutMatchCache.get(id);
  if (cached) return { home: cached.home.overall, away: cached.away.overall };
  const data = await scoutingGet("/matches/" + id, { withFormations: true });
  const match = data?.match ?? data;
  return {
    home: startingOverall(match?.homeFormation, match?.players),
    away: startingOverall(match?.awayFormation, match?.players),
  };
}

async function scoutMatchReport(id) {
  const saved = scoutMatchCache.get(id);
  if (saved) return saved;
  const report = await clubMatchStats(id, true);
  if (hasScoutMatchStats(report.home, report.away) && hasScoutMatchStats(report.away, report.home)) {
    scoutMatchCache.set(id, report);
  }
  return report;
}

export function opponentMatchReports(matches) {
  const task = scoutReportQueue.then(async () => {
    const reports = new Map();
    for (let index = 0; index < matches.length; index += 2) {
      const batch = matches.slice(index, index + 2);
      const results = await Promise.all(batch.map(match => scoutMatchReport(match.id)));
      batch.forEach((match, offset) => reports.set(match.id, results[offset]));
    }
    return reports;
  });
  scoutReportQueue = task.catch(() => {});
  return task;
}

export async function matchEngineVersion(id) {
  const data = await get("/matches/" + id, { withFormations: true });
  return (data?.match ?? data)?.engine ?? null;
}

export async function walletProgression(address, interval = "ALL") {
  const period = progressionRange(interval);
  const data = await get("/players/progressions", { ownerWalletAddress: address, ...period });
  if (data === null && (interval === "24H" || period.minDate !== undefined)) return {};
  if (!data || Array.isArray(data) || typeof data !== "object") throw new Error("MFL returned an incomplete progression summary.");
  return data;
}

export async function experienceHistory(id, signal, paced = false) {
  const read = paced ? scoutingGet : get;
  const data = await read("/players/" + id + "/experiences/history", undefined, signal);
  return list(data, "history", "experiences", "data", "value")
    .map(event => ({
      date: dateValue(event?.date ?? event?.createdDateTime),
      reason: String(event?.reasonType || "").toUpperCase(),
      values: event?.values && typeof event.values === "object" ? event.values : {},
    }))
    .filter(event => event.date !== null)
    .sort((a, b) => a.date - b.date);
}

export function playerStatsAtSale(history, soldAt) {
  let ageAtSale = null;
  let overallAtSale = null;
  if (!Number.isFinite(soldAt)) return { ageAtSale, overallAtSale };

  // History is ordered by date. Age and OVR can change in separate records.
  for (let index = history.length - 1; index >= 0; index--) {
    const { date, values } = history[index];
    if (date > soldAt) continue;
    const age = number(values.age);
    const overall = number(values.overall);
    if (Number.isInteger(age) && age > 0) ageAtSale ??= age;
    if (Number.isInteger(overall) && overall >= 0 && overall <= 100) overallAtSale ??= overall;
    if (ageAtSale !== null && overallAtSale !== null) break;
  }
  return { ageAtSale, overallAtSale };
}

export function initialPlayerAge(history) {
  const age = number(history?.find(event => event.reason === "INITIAL")?.values?.age);
  return Number.isInteger(age) && age > 0 ? age : null;
}

export async function mflRolloverDay() {
  // PlayMFL ages established players on rollover day, before the new league fixtures start.
  const players = list(await scoutingGet("/players", {
    limit: 3, ageMin: 30, isRetired: false, excludingMflOwned: true,
    sorts: "metadata.overall", sortsOrders: "DESC",
  }), "items", "players");
  const ids = [...new Set(players.map(person => recordId(person?.id)).filter(Boolean))];
  const histories = await Promise.allSettled(ids.map(id => experienceHistory(id, undefined, true)));
  const days = new Map();
  for (const history of histories) {
    if (history.status !== "fulfilled") continue;
    const lastAging = history.value.findLast(event => event.reason === "NEW_AGE" && event.date <= Date.now());
    if (!lastAging) continue;
    const day = Math.floor(lastAging.date / dayMs) * dayMs;
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  for (const [day, confirmations] of days) if (confirmations >= 2) return day;
  const throttled = histories.find(history => history.status === "rejected" && history.reason?.status === 429);
  throw throttled?.reason ?? new Error("PlayMFL's latest season rollover couldn't be verified. Try again.");
}

function eventWallet(value) {
  return typeof value === "string" && /^(0x|e_)[0-9a-f]{16}$/i.test(value) ? value.toLowerCase() : "";
}

export async function firstMflReleaseDate(id, signal) {
  let before = "";
  let firstOwner, firstPublicOwner;
  for (;;) {
    const events = list(await scoutingGet("/events", {
      playerId: id, type: "players.agentChanged", limit: OWNERSHIP_EVENT_LIMIT,
      ...(before ? { beforeEventId: before } : {}),
    }, signal), "items");
    for (const event of events) {
      const cursor = recordId(event?.id);
      if (!cursor || (before && Number(cursor) >= Number(before))) {
        throw new Error("PlayMFL's ownership history stopped advancing. Try again.");
      }
      before = cursor;
      const owner = eventWallet(event.data?.newOwner);
      const date = dateValue(event.date);
      if (event.type !== "players.agentChanged" || recordId(event.data?.player) !== String(id) || !owner || date === null) return null;
      firstOwner = event;
      if (owner !== MFL_RESERVE) firstPublicOwner = { event, date };
    }
    if (events.length < OWNERSHIP_EVENT_LIMIT) break;
  }
  // A first assignment establishes the start of ownership history. The first public owner
  // then comes either from that assignment or from the original release out of MFL stock.
  if (!firstPublicOwner || firstOwner.data.previousOwner != null) return null;
  if (firstPublicOwner.event !== firstOwner && eventWallet(firstPublicOwner.event.data.previousOwner) !== MFL_RESERVE) return null;
  return firstPublicOwner.date;
}

export function seasonsInMfl(person, startingAge, packedThisSeason = false) {
  if (packedThisSeason) return 0;
  if (!Number.isInteger(startingAge) || !Number.isInteger(person.age) || person.age < startingAge) return null;
  // A retired player's latest age marks the end of their final playing season.
  return Math.max(1, person.age - startingAge + (person.retirement === 0 ? 0 : 1));
}

function* positiveRatingChanges(events, start, end) {
  const ratings = {};
  for (const event of events) {
    if (event.date > end) break;
    const inWindow = event.date >= start && event.reason !== "INITIAL";
    for (const field of progressionFields) {
      const value = number(event.values[field]);
      if (value === null) continue;
      const previous = ratings[field];
      ratings[field] = value;
      if (inWindow && previous !== undefined && value > previous) {
        yield { date: event.date, reason: event.reason, field, gain: value - previous };
      }
    }
  }
}

export function lastAttributeGainAt(events, checkedAt = Date.now()) {
  let latest = null;
  for (const { date, field } of positiveRatingChanges(events, -Infinity, checkedAt)) {
    if (field !== "overall") latest = date;
  }
  return latest;
}

export function recentProgressionSources(events, changes, checkedAt) {
  const sources = new Map();
  const unassigned = new Map(progressionFields.map(field => [field, number(changes?.[field])]).filter(([, gain]) => gain > 0));
  for (const { reason, field, gain } of positiveRatingChanges(events, checkedAt - dayMs, checkedAt)) {
    if (!unassigned.has(field)) continue;
    if (!sources.has(reason)) sources.set(reason, {});
    const gains = sources.get(reason);
    gains[field] = (gains[field] ?? 0) + gain;
    unassigned.set(field, unassigned.get(field) - gain);
  }
  const unavailable = sources.get("") ?? {};
  for (const [field, gain] of unassigned) {
    if (gain > 0) unavailable[field] = (unavailable[field] ?? 0) + gain;
  }
  if (Object.keys(unavailable).length) sources.set("", unavailable);
  return [...sources].map(([reason, gains]) => ({ reason, gains }));
}

export function clubPlayerGains(events, contractCreatedAt, days, checkedAt, source) {
  const initial = events.find(event => event.reason === "INITIAL" && event.date <= checkedAt);
  if (!initial) return null;
  const start = Math.max(checkedAt - days * dayMs, contractCreatedAt ?? 0);
  const gains = Object.fromEntries(progressionFields.filter(key => number(initial.values[key]) !== null).map(key => [key, 0]));
  for (const { reason, field, gain } of positiveRatingChanges(events, start, checkedAt)) {
    if (!source || reason === source) gains[field] = (gains[field] ?? 0) + gain;
  }
  return gains;
}

export async function matchPage(id, cursor) {
  const data = await get("/players/" + id + "/matches/stats", { limit: MATCH_PAGE_SIZE, ...(cursor ? { beforeId: cursor } : {}) });
  const raw = list(data, "matches", "stats", "data", "value");
  const nextCursor = raw.length === MATCH_PAGE_SIZE ? recordId(raw.at(-1)?.id) : "";
  return { rows: raw.map(toMatch).filter(Boolean), cursor: nextCursor === cursor ? "" : nextCursor };
}
