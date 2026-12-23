import {
  ATTRIBUTES, MARKETPLACE_LISTING_LIMIT, MATCH_PAGE_SIZE, POSITIONS, PROGRESSION_WINDOW_DAYS, PROGRESSION_WINDOW_INTERVAL,
  SCOUTING_AGENCY_SIZE, SCOUTING_PAGE_SIZE, SCOUTING_PRICE, SCOUTING_RANGES, SCOUTING_SEASONS, arenaManager, arenaTierNames, club, clubPlayers,
  clubHistoryPage, clubMatches, clubMatchStats, clubPlayerGains, clubProgressionHistories, clubRecentCompetitiveMatches, clubTrainingCoaches,
  createScoutingLoader, experienceHistory, formationPositions, hasScoutMatchStats, hasSeasonBounds, headToHeadMatches, initialPlayerAge,
  matchPage, matchStartingOveralls, matchXpLoss, matchesScoutingGain, matchesSeasonBounds, normaliseAddress, number,
  comparableAskingPrices, lastAttributeGainAt, latestPlayerListings, lowestPreviousListing, opponentMatchReports, opponentRecentMatches,
  opponentStandings, player, playerListing, playerProgressions, playerSalesPage, playerStatsAtSale, previousListingPage, readable,
  recentProgressionSources, seasonsInMfl, squadTrainingBenchmark, trainingXpLoss, walletClubs, walletPlayers, walletProgression,
} from "./mfl.js";
import { startRanking, indexBatch, rankingPage } from "./scouting-index.js";
import { canVerifyRelease, currentMflRollover, loadScoutingSeasons, packedThisSeason } from "./scouting-seasons.js";
import { progressionRefreshMs, progressionRefreshStart, progressionSnapshot, storeProgressionSnapshot } from "./progression-cache.js";
import { readFormationMatrix } from "./matrix-data.js";
import { buildMatchPlan } from "./scout-plan.js";
import { recordWalletLookup } from "./wallet.js";

const main = document.querySelector("#main");
const walletDialog = document.querySelector("#wallet-dialog");
const walletInput = document.querySelector("#wallet-address");
const walletError = document.querySelector("#wallet-error");
const announcement = document.querySelector("#announcement");
const storageKey = "touchline-active-wallet-v1";
const pageSize = 18;
const clubSquadPageSize = 25;
const clubMatchPageSize = 5;
const clubMatchRefreshMs = 5 * 60 * 1000;
const scoutMatchCount = 5;
const scoutTabs = [["plan", "Match plan"], ["recent", "Recent matches"], ["meetings", "Head-to-head"], ["lineup", "Starting XI"]];
const matchXpTargetGap = 4;
const recentProgressionRefreshMs = 5 * 60 * 1000;
const agencyRefreshMs = 5 * 60 * 1000;
const clubTrainingRefreshMs = 5 * 60 * 1000;
const listingRefreshMs = 60 * 1000;
const clubSections = { results: "Results", schedule: "Upcoming matches", squad: "Squad", training: "Training" };
const leagueNames = ["Diamond", "Platinum", "Gold", "Silver", "Bronze", "Iron", "Stone", "Ice", "Spark", "Flint"];
const numberFormat = new Intl.NumberFormat();
const xgFormat = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percentFormat = new Intl.NumberFormat(undefined, { style: "percent" });
const averageOvrFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const xpLossFormat = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const priceFormat = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol" });
const listingTime = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const gainTime = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "UTC" });
const kickoffDate = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const kickoffTime = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
const chartDate = new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit", timeZone: "UTC" });
const escapeChars = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const resources = new Map();
const filters = new Map();
const gainFields = [{ key: "overall", title: "Overall", short: "OVR" }, ...ATTRIBUTES];
const playerListAttributes = ATTRIBUTES.filter(({ key }) => key !== "goalkeeping");
const playerListColumns = [
  { key: "name", short: "Player", title: "Player name", sorts: [["ascending", "Name A–Z"], ["descending", "Name Z–A"]] },
  { key: "position", short: "Position", title: "Primary position", sorts: [["ascending", "Position A–Z"], ["descending", "Position Z–A"]] },
  { key: "age", short: "Age", title: "Age", numeric: true, sorts: [["ascending", "Youngest"], ["descending", "Oldest"]] },
  { key: "overall", short: "OVR", title: "OVR", numeric: true, sorts: [["descending", "Highest OVR"], ["ascending", "Lowest OVR"]] },
  ...playerListAttributes.map(field => ({ ...field, numeric: true,
    sorts: [["descending", `Highest ${field.short}`], ["ascending", `Lowest ${field.short}`]],
  })),
];
const trainingXpColumn = { key: "trainingXp", short: "Training XP", title: "Estimated training XP loss", numeric: true,
  sorts: [["descending", "Highest training XP loss"], ["ascending", "Lowest training XP loss"]] };
const squadListColumns = playerListColumns.flatMap(column => column.key === "overall" ? [column, trainingXpColumn] : [column]);
const squadSortOptions = squadListColumns.flatMap(({ key, sorts }) => sorts.map(([direction, label]) => [`${key}:${direction}`, label]));
const playerSortOptions = ["overall:descending", "name:ascending", "age:ascending"]
  .map(value => squadSortOptions.find(([sort]) => sort === value));
const playerRarityTiers = [
  { minimum: 95, name: "Ultimate" },
  { minimum: 85, name: "Legendary" },
  { minimum: 75, name: "Rare" },
  { minimum: 65, name: "Uncommon" },
  { minimum: 55, name: "Limited" },
  { minimum: 0, name: "Common" },
];
const progressionWindowLabel = `Last ${PROGRESSION_WINDOW_DAYS} days`;
const progressionTablePeriods = [["ALL", "All time"], ...[7, 14, 30, PROGRESSION_WINDOW_DAYS, 90]
  .map(days => [String(days), `Last ${days} days`])];
const scoutingPeriods = [["24H", "Last 24 hours"], ["WEEK", "Last 7 days"], [PROGRESSION_WINDOW_INTERVAL, progressionWindowLabel], ["ALL", "All time"]];
const scoutingDefaults = { position: "", interval: PROGRESSION_WINDOW_INTERVAL, field: "overall", minimum: "", seasonsMin: "", seasonsMax: "" };
const agencySearchDefaults = { ...scoutingDefaults, ageMax: "20", seasonsMin: "0", seasonsMax: "1", agencySizeMin: "", agencySizeMax: "49" };
const listingSearchDefaults = { ...scoutingDefaults, priceMin: "", priceMax: "" };
const seasonCountHelp = "Players first released this season show 0. Other counts use the player's starting age and include the current season for active players.";
const databaseSearch = { title: "Database", market: false, defaults: scoutingDefaults, draft: { ...scoutingDefaults }, search: null, order: null, filterError: "" };
const agencySearch = { title: "Agency Search", market: false, agency: true, defaults: agencySearchDefaults, draft: { ...agencySearchDefaults }, search: null, order: null, filterError: "" };
const listingSearch = { title: "Player listings", market: true, defaults: listingSearchDefaults, draft: { ...listingSearchDefaults }, search: null, order: null, filterError: "" };
const priceLookup = { draft: null, error: "" };
const listingStatusLabels = { CANCELED: "Withdrawn", EXPIRED: "Expired", MISSING_PLAYER: "Removed" };
const marketplaceFeedKey = "marketplace-listings";
const marketplaceProgressKey = "marketplace-progressions";
const marketplaceHistory = new Map();
let marketplaceHistoryRequest = null;
const databaseCandidatesPerPass = 1000;
const agencyCandidatesPerBatch = 10;
const listingBatchesPerPass = 5;
const scoutingRatingColumns = SCOUTING_RANGES.map(field => ({ ...field, remoteField: field.key }));
const scoutingPlayerColumns = [
  { key: "name", short: "Player", title: "Player surname", remoteField: "lastName" },
  { key: "position", short: "Position", title: "Primary position" },
  ...scoutingRatingColumns.slice(0, 2), SCOUTING_PRICE,
  { key: "club", short: "Club", title: "Current club or contract status", sortable: false },
  SCOUTING_SEASONS, ...scoutingRatingColumns.slice(2),
];
let walletAddress = restoreWalletAddress();
let chartObserver;

function restoreWalletAddress() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (["connected", "manual"].includes(stored?.mode)) return normaliseAddress(stored.address);
  } catch {}
  return "";
}

function chooseWallet(address) {
  walletAddress = address;
  try { localStorage.setItem(storageKey, JSON.stringify({ address, mode: "manual" })); } catch {}
  filters.clear();
  if (walletDialog.open) walletDialog.close();
  const route = getRoute();
  if (route.id && route.section !== "marketplace") window.location.hash = "#/players";
  else render();
  announcement.textContent = "Viewing wallet " + address;
}

function getRoute() {
  const [section, id, view, ...extra] = window.location.hash.replace(/^#\/?/, "").split("/");
  if (!section || section === "home") return { section: "home" };
  if (section === "database" && id === "agency-search" && !view && !extra.length) return { section: "agency-search" };
  if (section === "database" || section === "scouting") return { section: "database" };
  if (section === "marketplace" || section === "prices") {
    if (!view && !extra.length && (id === "latest" || id === "listings")) return { section: "marketplace", view: id };
    return { section: "marketplace", id: !view && !extra.length ? listingPlayerId(id) : "" };
  }
  if (id && /^\d+$/.test(id) && !extra.length) {
    if (section === "players" && !view) return { section, id };
    const clubView = !view || view === "roster" ? "squad" : view;
    if (section === "clubs" && Object.hasOwn(clubSections, clubView)) return { section, id, view: clubView };
  }
  if (["agency", "arena", "clubs", "former-players", "progression"].includes(section)) return { section };
  return { section: "players" };
}

function activeScoutingView(route = getRoute()) {
  if (route.section === "database") return databaseSearch;
  if (route.section === "agency-search") return agencySearch;
  if (route.section === "marketplace" && route.view === "listings") return listingSearch;
  return null;
}

function isActiveSearch(search) {
  return activeScoutingView()?.search === search;
}

function listingPlayerId(value = "") {
  const text = value.trim().replace(/^#/, "");
  const id = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(id) && id >= 0 ? String(id) : "";
}

function resource(key, load, maxAge = Infinity, cache = resources) {
  const cached = cache.get(key);
  if (cached?.status === "ready" && Date.now() - cached.loadedAt >= maxAge) cache.delete(key);
  if (!cache.has(key)) {
    const entry = { key, status: "loading" };
    cache.set(key, entry);
    entry.request = Promise.resolve().then(load).then(value => {
      entry.status = "ready";
      entry.value = value;
      entry.loadedAt = Date.now();
    }).catch(error => {
      entry.status = "error";
      entry.error = error.message || "We couldn't load this data.";
      entry.loadedAt = Date.now();
      entry.retryAt = error.retryAt;
    }).finally(() => {
      if (cache.get(key) === entry) render(true);
    });
  }
  return cache.get(key);
}

function filterFor(scope) {
  if (!filters.has(scope)) filters.set(scope, { query: "", position: "", sort: "overall:descending", field: "overall", page: 0 });
  return filters.get(scope);
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => escapeChars[char]);
}

function icon(name) {
  return `<span class="icon" aria-hidden="true">${name}</span>`;
}

function shortAddress(address) {
  return address.slice(0, 6) + "…" + address.slice(-4);
}

function showNumber(value) {
  return value === null || value === undefined ? "—" : numberFormat.format(value);
}

function formatDate(value) {
  return value ? dateFormat.format(value) : "—";
}

function showGain(value) {
  if (value === null) return "—";
  return `<span class="${value > 0 ? "delta" : value < 0 ? "negative" : ""}">${value > 0 ? "+" : ""}${showNumber(value)}</span>`;
}

function pageHero(title, description, showWallet = true) {
  const needsWallet = showWallet && !walletAddress;
  const action = needsWallet
    ? `<button class="button primary" type="button" data-action="wallet">${icon("account_balance_wallet")}View wallet</button>`
    : "";
  return `<section class="hero${needsWallet ? " welcome-hero" : ""}">
    <div class="hero-content"><h1>${title}</h1><p>${description}</p>${action}</div>
  </section>`;
}

function homeToolLink(title, description, href, mark) {
  return `<a class="home-tool-link" href="${href}">
    <span class="home-tool-mark" aria-hidden="true">${mark}</span>
    <span class="home-tool-copy"><strong>${title}</strong><span>${description}</span></span>
  </a>`;
}

function agencyTiles() {
  return [
    ["players", "Players", "Player ratings, attributes and career stats."],
    ["clubs", "Clubs", "Squads, fixtures and opponent scouting."],
    ["progression", "Progression", "Rating gains from training and matches."],
  ].map(([route, title, description]) => `<a class="agency-tool tool-${route}" href="#/${route}">
    <span class="home-tool-copy"><strong>${title}</strong><span>${description}</span></span>
    <span class="tool-art" aria-hidden="true"></span>
  </a>`).join("");
}

function renderAgency() {
  return pageHero("Agency", "Explore the players and clubs in your wallet.") +
    `<section class="home-wallet-grid section-gap" aria-label="Agency tools">${agencyTiles()}</section>
    <div class="home-explore-links section-gap">
      ${homeToolLink("Former Players", "View completed player sales and prices.", "#/former-players", icon("calendar_month"))}
    </div>`;
}

function renderHome() {
  const actions = walletAddress
    ? `<a class="button primary" href="#/agency">${icon("groups")}Open Agency</a>
       <a class="button" href="#/clubs">View clubs</a>`
    : `<button id="home-wallet-button" class="button primary" type="button" data-action="wallet">${icon("account_balance_wallet")}View wallet</button>
       <a class="button" href="#/database">${icon("search")}Browse database</a>`;
  return `<section class="hero home-hero" aria-labelledby="home-title">
    <div class="hero-content">
      <h1 id="home-title">Your <span>PlayMFL</span> dashboard</h1>
      <p>Track your players, scout opponents and analyse match results across your clubs.</p>
      <div class="home-actions">${actions}</div>
    </div>
  </section>
  <section class="home-section" aria-labelledby="home-wallet-title">
    <div class="home-section-heading">
      <h2 id="home-wallet-title">Agency</h2>
      <a class="text-button" href="#/agency">View agency</a>
    </div>
    <div class="home-wallet-grid">${agencyTiles()}</div>
  </section>
  <section class="home-section" aria-labelledby="home-explore-title">
    <div class="home-section-heading"><h2 id="home-explore-title">Explore</h2></div>
    <div class="home-explore-grid">
      <div class="home-explore-links">
        ${homeToolLink("Database", "Find players by position, rating and progression.", "#/database", icon("search"))}
        ${homeToolLink("Arena", "See your squad, ladder rank and match record.", "#/arena", icon("emoji_events"))}
        ${homeToolLink("Results", "Review matches and compare formations.", "./results/#matches", icon("sports_soccer"))}
      </div>
      <section class="home-prices" aria-label="Listing price lookup">
        ${homeToolLink("Marketplace", "Check current and previous asking prices.", "#/marketplace", "$")}
        ${priceLookupForm("", "Check prices")}
        <div class="market-shortcuts">
          <a href="#/marketplace/latest" class="text-button">Latest listings</a>
          <a href="#/marketplace/listings" class="text-button">Player listings</a>
        </div>
      </section>
    </div>
  </section>`;
}

function metric(label, value, symbol, detail = "") {
  return `<div class="metric">
    <span class="metric-icon">${icon(symbol)}</span><span class="metric-label">${esc(label)}</span>
    <strong class="metric-value number">${value}</strong>
    ${detail ? `<p class="metric-detail">${esc(detail)}</p>` : ""}
  </div>`;
}

function notice(title, message, options = {}) {
  const retry = options.retry
    ? `<button class="button" type="button" data-action="retry" data-key="${esc(options.retry)}">Try again</button>`
    : "";
  return `<div class="notice">${icon(options.symbol || "info")}<h3>${esc(title)}</h3><p>${esc(message)}</p>${retry}</div>`;
}

function loadError(entry, title) {
  return notice(title, entry.error, { retry: entry.key, symbol: "cloud_off" });
}

function loading(label, rows = 4) {
  return `<div role="status" aria-label="${esc(label)}">${"<div class='loading-row' aria-hidden='true'><span></span></div>".repeat(rows)}</div>`;
}

function initials(name) {
  return name.split(/\s+/).slice(0, 2).map(word => word[0] || "").join("");
}

function portrait(person) {
  return `<span class="portrait"><span aria-hidden="true">${esc(initials(person.name))}</span>
    <img src="${esc(person.photo)}" alt="" loading="lazy" decoding="async"></span>`;
}

function positions(person) {
  if (!person.positions.length) return "—";
  return `<span class="position-tags">${person.positions.map((position, index) =>
    `<span class="position-tag ${index ? "secondary-position" : "primary-position"}">${esc(position)}</span>`
  ).join("")}</span>`;
}

function rating(value) {
  if (value === null) return "—";
  const tier = value >= 85 ? "elite" : value >= 75 ? "high" : "";
  return `<span class="rating ${tier}">${showNumber(value)}</span>`;
}

function playerOvr(value, showLabel = false) {
  if (!Number.isFinite(value) || value < 0 || value > 100) return "—";
  const tier = playerRarityTiers.find(({ minimum }) => value >= minimum);
  return `<span class="rating player-ovr ovr-${tier.name.toLowerCase()}" title="${tier.name} rarity">${showNumber(value)}${showLabel ? " OVR" : ""}</span>`;
}

function playerName(person, { showDetails = false } = {}) {
  const id = `#${person.id}${person.retirement === 0 ? " · Retired" : ""}`;
  const meta = showDetails ? `<span class="name-meta recent-player-details">
    <span>${id}</span>${person.age === null ? "" : `<span class="number">Age ${showNumber(person.age)}</span>`}
    ${person.positions.length ? positions(person) : ""}
    ${Number.isFinite(person.overall) ? playerOvr(person.overall, true) : ""}
  </span>` : `<span class="name-meta">${id}</span>`;
  return `<a class="player-name" href="#/players/${person.id}">
    ${portrait(person)}<span><span class="name-text">${esc(person.name)}</span>${meta}</span>
  </a>`;
}

function selectBox(id, label, options, value, scope, setting) {
  const filter = scope ? ` data-scope="${scope}" data-filter="${setting}"` : "";
  return `<label class="select-box"><span class="visually-hidden">${esc(label)}</span>
    <select id="${id}"${filter}>
      ${options.map(([key, text]) => `<option value="${esc(key)}"${key === value ? " selected" : ""}>${esc(text)}</option>`).join("")}
    </select>${icon("expand_more")}</label>`;
}

function searchBox(id, scope, label, value) {
  return `<label class="search-box">${icon("search")}<span class="visually-hidden">${esc(label)}</span>
    <input id="${id}" type="search" data-scope="${scope}" data-filter="query" placeholder="${esc(label)}" value="${esc(value)}" autocomplete="off">
  </label>`;
}

function pagination(total, page, scope, size = pageSize) {
  if (total <= size) return "";
  const start = page * size + 1;
  const end = Math.min(total, (page + 1) * size);
  return `<div class="table-footer">
    <span>${showNumber(start)}–${showNumber(end)} of ${showNumber(total)}</span>
    <div class="page-actions">
      <button class="button" type="button" data-action="page" data-scope="${scope}" data-step="-1"${page === 0 ? " disabled" : ""}>Previous</button>
      <button class="button" type="button" data-action="page" data-scope="${scope}" data-step="1"${end === total ? " disabled" : ""}>Next</button>
    </div>
  </div>`;
}

function sortByRating(a, b) {
  return (b.overall ?? -1) - (a.overall ?? -1) || a.name.localeCompare(b.name);
}

function matchesSearch(person, query) {
  const term = query.trim().toLowerCase().replace(/^#/, "");
  return person.name.toLowerCase().includes(term) || person.id.includes(term);
}

function playerSortValue(person, field, trainingAverage) {
  if (field === "position") return person.positions[0] || null;
  if (field === "trainingXp") return trainingXpLoss(person.overall, trainingAverage);
  if (field === "overall" && (person.overall < 0 || person.overall > 100)) return null;
  return person[field] ?? person.attributes[field] ?? null;
}

function trainingXpCell(person, benchmark) {
  const loss = trainingXpLoss(person.overall, benchmark?.average);
  if (loss === null) return '<td class="stat-col">—</td>';
  if (loss === 0) return '<td class="stat-col muted">0%</td>';
  return `<td class="stat-col negative">${loss < .001 ? "&lt;0.1% loss" : xpLossFormat.format(-loss)}</td>`;
}

function playerList(players, scope, title, emptyMessage, { sortableColumns = false, estimateTrainingXp = false, size = pageSize } = {}) {
  const state = filterFor(scope);
  const [sortField, direction] = state.sort.split(":");
  const training = estimateTrainingXp ? squadTrainingBenchmark(players) : null;
  const columns = sortableColumns ? squadListColumns : playerListColumns;
  const sorted = players.filter(person => matchesSearch(person, state.query) && (!state.position || person.positions.includes(state.position)));
  sorted.sort((a, b) => {
    const first = playerSortValue(a, sortField, training?.average);
    const second = playerSortValue(b, sortField, training?.average);
    const missing = Number(first === null) - Number(second === null);
    if (first === null || second === null) return missing || sortByRating(a, b);
    const difference = typeof first === "string" ? first.localeCompare(second) : first - second;
    return (direction === "ascending" ? difference : -difference) || (sortField === "name" ? 0 : sortByRating(a, b));
  });
  state.page = Math.min(state.page, Math.max(0, Math.ceil(sorted.length / size) - 1));
  const visible = sorted.slice(state.page * size, (state.page + 1) * size);
  return `<section class="panel" aria-label="${esc(title)}">
    <div class="panel-heading">
      <div><h2>${esc(title)}</h2><p class="heading-meta" role="status">${showNumber(sorted.length)} ${sorted.length === 1 ? "player" : "players"}</p>
        ${training ? `<p class="heading-meta">Top ${training.count} squad average ${averageOvrFormat.format(training.average)} OVR · Estimated training XP loss</p>` : ""}</div>
      ${players.length ? `<div class="filters">
        ${searchBox("players-search", scope, "Search player or ID", state.query)}
        ${selectBox("players-position", "Filter by position", [["", "All positions"], ...POSITIONS.map(pos => [pos, pos])], state.position, scope, "position")}
        ${selectBox("players-sort", "Sort players", sortableColumns ? squadSortOptions : playerSortOptions, state.sort, scope, "sort")}
      </div>` : ""}
    </div>
    ${visible.length ? `<div class="table-scroll player-scroll${sortableColumns ? " club-squad-scroll" : ""}" tabindex="0" aria-label="Player list">
      <table class="data-table${sortableColumns ? " club-squad-table" : ""}">
        <caption class="visually-hidden">${esc(title)}</caption>
        <thead><tr>${columns.map(({ key, short, title, numeric }) => {
          const cssClass = numeric ? ' class="stat-col"' : "";
          const sort = sortableColumns && key === sortField ? ` aria-sort="${direction}"` : "";
          const heading = sortableColumns ? `<button id="squad-sort-${key}" class="column-sort-button" type="button" data-action="sort-squad"
            data-scope="${scope}" data-field="${key}" aria-label="Sort by ${title}">${short}</button>
            <span class="column-sort-indicator" aria-hidden="true"></span>` : short;
          return `<th scope="col"${cssClass}${sort} title="${title}">${heading}</th>`;
        }).join("")}</tr></thead>
        <tbody>${visible.map(person => `<tr>
          <td>${playerName(person)}</td><td>${positions(person)}</td><td class="stat-col">${showNumber(person.age)}</td><td class="stat-col">${playerOvr(person.overall)}</td>
          ${sortableColumns ? trainingXpCell(person, training) : ""}
          ${playerListAttributes.map(({ key }) => `<td class="stat-col attribute-number">${showNumber(person.attributes[key])}</td>`).join("")}
        </tr>`).join("")}</tbody>
      </table></div>
      ${pagination(sorted.length, state.page, scope, size)}`
    : notice(players.length ? "No matching players" : "No players found", players.length ? "Try another name, ID or position." : emptyMessage, { symbol: "groups" })}
  </section>`;
}

function renderPlayers() {
  const hero = pageHero("Players", "Explore the players owned by a Flow wallet.");
  const address = walletAddress;
  if (!address) return hero;
  const entry = resource("wallet-players:" + address, () => walletPlayers(address), agencyRefreshMs);
  if (entry.status !== "ready") return hero + `<section class="panel section-gap">${entry.status === "loading" ? loading("Loading MFL players") : loadError(entry, "Players couldn't be loaded")}</section>`;
  const roster = entry.value.filter(person => person.retirement !== 0);
  const rated = roster.filter(person => person.overall !== null).sort(sortByRating);
  const best = rated[0];
  const average = rated.length ? (rated.reduce((sum, person) => sum + person.overall, 0) / rated.length).toFixed(1) : "—";
  return hero + `<div class="metric-grid" aria-label="Player pool summary">
    ${metric("Active players", showNumber(roster.length), "groups")}
    ${metric("Average OVR", average, "bar_chart")}
    ${metric("Highest OVR", playerOvr(best?.overall), "military_tech", best?.name)}
  </div>` + playerList(roster, "players", "Player pool", "This wallet has no active players listed by MFL.");
}

const formerColumns = [
  { key: "name", title: "Player" },
  { key: "price", title: "Sale price", numeric: true },
  { key: "soldAt", title: "Sold on", numeric: true },
  { key: "buyer", title: "Buyer" },
  { key: "position", title: "Position" },
  { key: "ageAtSale", title: "Age when sold", numeric: true },
  { key: "age", title: "Age now", numeric: true },
  { key: "overallAtSale", title: "OVR when sold", numeric: true },
  { key: "overall", title: "OVR now", numeric: true },
];
const formerHistoryFields = ["ageAtSale", "overallAtSale"];
const formerSaleSnapshots = new Map();
const formerSaleRefreshes = new Map();
let formerHistoryRequest;
let formerHistoryResumeAt = 0;

function formerSaleSnapshot(key) {
  if (!formerSaleSnapshots.has(key)) {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
    const valid = formerHistoryFields.every(field => saved?.[field] === null || Number.isInteger(saved?.[field]));
    formerSaleSnapshots.set(key, valid ? saved : undefined);
  }
  return formerSaleSnapshots.get(key);
}

function loadFormerHistory({ historyKey: key, person, soldAt, saleStats }, refresh) {
  resources.delete(key);
  const entry = resource(key, async () => {
    let value;
    try {
      const cached = refresh ? undefined : resources.get("history:" + person.id);
      const history = cached?.status === "ready" && cached.loadedAt >= soldAt
        ? cached.value : await experienceHistory(person.id, undefined, true);
      value = playerStatsAtSale(history, soldAt);
    } catch (error) {
      if (error.status === 429) {
        formerHistoryResumeAt = error.retryAt;
        window.setTimeout(() => {
          if (resources.get(key) === entry) resources.delete(key);
          if (getRoute().section === "former-players") render(true);
        }, Math.max(0, formerHistoryResumeAt - Date.now()));
      }
      if (error.status !== 404) throw error;
      value = saleStats ?? playerStatsAtSale([], soldAt);
    }
    formerSaleSnapshots.set(key, value);
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
    return value;
  });
  entry.refresh = refresh;
  formerHistoryRequest = entry;
}

function formerHistoryStatus(rows, refresh, sorting) {
  const dated = rows.filter(row => row.soldAt !== null);
  const pending = dated.filter(({ saleHistory, saleStats }) => saleHistory
    ? saleHistory.status === "loading" || Boolean(saleHistory.retryAt)
    : refresh || !saleStats);
  if (pending.length) {
    if (Date.now() < formerHistoryResumeAt) {
      return { checking: true, message: "Waiting to retry sale history after an MFL rate limit." };
    }
    // Queue a single check, including when Refresh covers the full list.
    const next = pending.find(row => !row.saleHistory);
    if (next && formerHistoryRequest?.status !== "loading") loadFormerHistory(next, refresh);
    const label = refresh ? "Refreshing sale values" : sorting ? "Checking sale values for sorting" : "Checking sale values";
    return { checking: true, message: `${label} · ${showNumber(dated.length - pending.length)} of ${showNumber(dated.length)}` };
  }
  const failed = dated.some(row => row.saleHistory?.status === "error");
  return { checking: false, message: failed ? "Some sale values couldn't be loaded. Refresh to retry." : "" };
}

function formerHistoryCell({ saleHistory, saleStats, soldAt }, field) {
  if (soldAt === null) return '<span class="muted" title="Sale date unavailable">—</span>';
  if (!saleStats) {
    if (saleHistory?.status === "error") return `<span class="muted" title="${esc(saleHistory.error)}">—</span>`;
    return '<span class="muted" aria-label="Checking sale history">…</span>';
  }
  const value = saleStats[field];
  if (value === null) return '<span class="muted" title="No value recorded by the sale date">—</span>';
  return field === "ageAtSale" ? showNumber(value) : playerOvr(value);
}

function formerPlayerTable(rows, order) {
  const headings = formerColumns.map(({ key, title, numeric }) => {
    const sort = order.key === key ? ` aria-sort="${order.direction}"` : "";
    return `<th scope="col"${numeric ? ' class="stat-col"' : ""}${sort}>
      <button type="button" class="column-sort-button" data-action="sort-former" data-field="${key}"
        id="former-sort-${key}" aria-label="Sort by ${title}">${title}</button><span class="column-sort-indicator" aria-hidden="true"></span>
    </th>`;
  });
  return `<div class="table-scroll player-scroll" tabindex="0" aria-label="Former players">
    <table class="data-table scouting-table">
      <caption class="visually-hidden">Latest completed sale of each former player</caption>
      <thead><tr>${headings.join("")}</tr></thead>
      <tbody>${rows.map(row => {
        const { person, soldAt, price, buyer, buyerName } = row;
        return `<tr>
          <td>${playerName(person)}</td>
          <td class="stat-col"><strong>${price === null ? "—" : esc(priceFormat.format(price))}</strong></td>
          <td class="stat-col">${listingDate(soldAt)}</td>
          <td title="${esc(buyer)}">${esc(buyerName || (buyer && shortAddress(buyer)) || "—")}</td>
          <td>${positions(person)}</td>
          <td class="stat-col">${formerHistoryCell(row, "ageAtSale")}</td>
          <td class="stat-col">${showNumber(person.age)}</td>
          <td class="stat-col">${formerHistoryCell(row, "overallAtSale")}</td>
          <td class="stat-col">${playerOvr(person.overall)}</td>
        </tr>`;
      }).join("")}</tbody>
    </table></div>`;
}

function formerSaleValue(row, field) {
  if (field === "buyer") return row.buyerName || row.buyer || null;
  if (field === "price" || field === "soldAt") return row[field];
  if (formerHistoryFields.includes(field)) return row.saleStats?.[field] ?? null;
  return playerSortValue(row.person, field);
}

function renderFormerPlayers() {
  const hero = pageHero("Former Players", "Players you sold and no longer own. Each player appears once, with their latest sale.");
  const address = walletAddress;
  if (!address) return hero;
  const roster = resource("wallet-players:" + address, () => walletPlayers(address), agencyRefreshMs);
  if (roster.status !== "ready") {
    const body = roster.status === "loading" ? loading("Checking current players") : loadError(roster, "Couldn't check current ownership");
    return hero + `<section class="panel section-gap">${body}</section>`;
  }

  // Read cached pages newest first. Only start the next request while this wallet's page is open.
  const owned = new Set(roster.value.map(person => person.id));
  const former = new Map();
  let cursor = "", page;
  do {
    const before = cursor;
    page = resource(`player-sales:${address}:${before}`, () => playerSalesPage(address, before), agencyRefreshMs);
    if (page.status !== "ready") break;
    for (const sale of page.value.sales) {
      const id = sale.person.id;
      if (!owned.has(id) && !former.has(id)) former.set(id, sale);
    }
    cursor = page.value.cursor;
  } while (cursor);

  const scope = "former-players";
  const state = filterFor(scope);
  const order = state.salesOrder ?? { key: "soldAt", direction: "descending" };
  const refresh = formerSaleRefreshes.get(address);
  const matchesFilter = ({ person }) => matchesSearch(person, state.query) && (!state.position || person.positions.includes(state.position));
  const sales = [...former.values()];
  const saleRows = (refresh ? sales : sales.filter(matchesFilter)).map(row => {
    const historyKey = `touchline-sale-stats-v1:${address}:${row.person.id}:${row.soldAt}`;
    const attempt = resources.get(historyKey);
    return {
      ...row, historyKey,
      saleHistory: refresh && attempt?.refresh !== refresh ? undefined : attempt,
      saleStats: row.soldAt === null ? undefined : formerSaleSnapshot(historyKey),
    };
  });
  const rows = refresh ? saleRows.filter(matchesFilter) : saleRows;
  rows.sort((a, b) => {
    const left = formerSaleValue(a, order.key);
    const right = formerSaleValue(b, order.key);
    if (left === null || right === null) return Number(left === null) - Number(right === null);
    const diff = typeof left === "string" ? left.localeCompare(right) : left - right;
    return order.direction === "ascending" ? diff : -diff;
  });
  const size = 25;
  state.page = Math.min(state.page, Math.max(0, Math.ceil(rows.length / size) - 1));
  const visible = rows.slice(state.page * size, (state.page + 1) * size);
  const sortingHistory = formerHistoryFields.includes(order.key);
  const history = formerHistoryStatus(refresh ? saleRows : sortingHistory ? rows : visible, refresh, sortingHistory);
  if (refresh && page.status === "ready" && !history.checking) formerSaleRefreshes.delete(address);
  const busy = page.status === "loading";
  let content = "";
  if (rows.length) {
    content = formerPlayerTable(visible, order) +
      pagination(rows.length, state.page, scope, size);
  } else if (busy) content = loading("Checking MFL sales");
  else if (page.status === "ready") {
    content = former.size ? notice("No matching players", "Try another name, ID or position.", { symbol: "search" }) :
      notice("No former players found", "No completed sales were found for players outside your current squad.", { symbol: "groups" });
  }
  if (page.status === "error") content += loadError(page, former.size ? "Couldn't load earlier sales" : "Couldn't load player sales");
  const count = `${showNumber(rows.length)} ${rows.length === 1 ? "player" : "players"}`;
  const status = busy ? (former.size ? count + " · Checking earlier sales…" : "Checking MFL sales…") :
    page.status === "error" ? "Sales history incomplete" : count;
  return hero + `<section class="panel section-gap" aria-label="Player sales">
    <div class="panel-heading">
      <div><h2>Player sales</h2><p class="heading-meta" role="status">${status}</p>
        ${history.message ? `<p class="heading-meta" id="former-history-status">${history.message}</p>` : ""}
      </div>
      <div class="filters">
        ${searchBox("former-search", scope, "Search player or ID", state.query)}
        ${selectBox("former-position", "Filter by position", [["", "All positions"], ...POSITIONS.map(pos => [pos, pos])], state.position, scope, "position")}
        <button class="button" type="button" id="former-refresh" data-action="refresh-former"${busy ? " disabled" : ""}>Refresh</button>
      </div>
    </div>${content}
  </section>`;
}


function clubMark(team) {
  return `<span class="club-mark" style="--club-accent:${team.accent}">
    ${icon("shield")}${team.logo ? `<img src="${esc(team.logo)}" alt="" loading="lazy" decoding="async">` : ""}
  </span>`;
}

function locationName(team) {
  return [team.city, team.country].filter(Boolean).join(", ");
}

function leagueName(division) {
  return leagueNames[division - 1] ?? "Division " + division;
}

function clubCompetition(team) {
  if (team.type === "Arena") return "Arena";
  return team.division > 0 ? leagueName(team.division) : "Pro";
}

function clubCard(team) {
  const roles = team.staffRoles.map(role => readable(role.replace(/^MFL_/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2")));
  return `<article class="club-card" style="--club-accent:${team.accent}">
    <div class="club-identity">${clubMark(team)}<div><h3>${esc(team.name)}</h3>
      <p class="club-location">${esc(locationName(team) || clubCompetition(team))}</p>
      ${roles.length ? `<p class="club-staff-role">${esc(roles.join(" · "))}</p>` : ""}</div></div>
    <div class="club-stats">
      <div><span>Competition</span><strong>${esc(clubCompetition(team))}</strong></div>
      <div><span>Players</span><strong class="number">${showNumber(team.count)}</strong></div>
    </div>
    <div class="club-card-actions">
      <a class="button club-matches-link" href="#/clubs/${team.id}/results" aria-label="View matches for ${esc(team.name)}">View matches</a>
      <a class="button roster-link" href="#/clubs/${team.id}" aria-label="View squad for ${esc(team.name)}">View squad</a>
    </div>
  </article>`;
}

function clubGroup(title, id, clubs, query, controls = "") {
  const teams = clubs.filter(team => (team.name + " " + locationName(team)).toLowerCase().includes(query));
  teams.sort((a, b) => (a.division ?? 99) - (b.division ?? 99) || a.name.localeCompare(b.name));
  const empty = clubs.length
    ? notice("No matching clubs", "Try another club or city name.", { symbol: "search" })
    : `<p class="notice">No ${title.toLowerCase()} for this wallet.</p>`;
  return `<section aria-labelledby="${id}">
    <div class="section-heading"><h2 id="${id}">${title}</h2>${controls}</div>
    ${teams.length ? `<div class="club-grid">${teams.map(clubCard).join("")}</div>` : `<div class="panel">${empty}</div>`}
  </section>`;
}

function walletClubResource() {
  const address = walletAddress;
  return resource("wallet-clubs:" + address, () => walletClubs(address), agencyRefreshMs);
}

function renderClubs() {
  const hero = pageHero("Clubs", "View the clubs you own and those where you’re on staff.");
  if (!walletAddress) return hero;
  const entry = walletClubResource();
  if (entry.status !== "ready") return hero + `<section class="panel section-gap">${entry.status === "loading" ? loading("Loading MFL clubs") : loadError(entry, "Clubs couldn't be loaded")}</section>`;
  const all = entry.value;
  if (!all.length) return hero + `<section class="panel section-gap">${notice("No clubs found", "PlayMFL lists no owned clubs or staff memberships for this wallet.", { symbol: "shield" })}</section>`;
  const state = filterFor("clubs");
  const query = state.query.trim().toLowerCase();
  const owned = all.filter(team => team.owned);
  const staff = all.filter(team => !team.owned);
  const topDivision = Math.min(...owned.filter(team => team.type === "Pro" && team.division > 0).map(team => team.division));
  const metrics = owned.length ? `<div class="metric-grid club-summary" aria-label="Owned club summary">
    ${metric("Clubs owned", showNumber(owned.length), "shield")}
    ${metric("Owned Pro clubs", showNumber(owned.filter(team => team.type === "Pro").length), "sports_soccer")}
    ${metric("Highest owned division", Number.isFinite(topDivision) ? esc(leagueName(topDivision)) : "—", "emoji_events")}
  </div>` : "";
  return hero + metrics +
    clubGroup("Owned clubs", "owned-clubs-title", owned, query, searchBox("clubs-search", "clubs", "Search all clubs", state.query)) +
    clubGroup("Staff clubs", "staff-clubs-title", staff, query);
}

function arenaRank(rank) {
  if (rank === 0) return "Unranked";
  return rank > 0 ? "#" + showNumber(rank) : "—";
}

function arenaRecord({ ladder, career, form }, tierNames) {
  const outcomes = { W: "Win", D: "Draw", L: "Loss" };
  const winRate = career.matches > 0 && career.wins !== null ? percentFormat.format(career.wins / career.matches) : "—";
  const careerStats = [
    ["Matches played", showNumber(career.matches)], ["Wins", showNumber(career.wins)],
    ["Draws", showNumber(career.draws)], ["Losses", showNumber(career.losses)], ["Win rate", winRate],
    ["Clean sheets", showNumber(career.cleanSheets)], ["Best streak", showNumber(career.bestStreak)],
    ["Peak tier", tierNames[career.peakTier] || readable(career.peakTier) || "—"],
  ];
  return `<section class="panel arena-record" aria-labelledby="arena-record-title">
    <div class="panel-heading"><h2 id="arena-record-title">Arena stats</h2></div>
    <ul class="profile-facts">
      <li><span>Division rank</span><strong class="number">${arenaRank(ladder.divisionRank)}</strong></li>
      <li><span>Recent form</span><div class="scout-form">${form.map(result => scoutResult(outcomes[result])).join("") || "—"}</div></li>
    </ul>
    <h3 id="arena-career-title">Career record</h3>
    <ul class="profile-facts" aria-labelledby="arena-career-title">
      ${careerStats.map(([label, value]) => `<li><span>${label}</span><strong class="number">${esc(value)}</strong></li>`).join("")}
    </ul>
  </section>`;
}

function arenaSquadPanel(profile, roster, roles) {
  const players = new Map([...(roster?.value ?? []), ...(profile?.players ?? [])].map(person => [person.id, person]));
  const total = players.size;
  const lineup = (profile?.slots ?? []).flatMap(slot => {
    const person = players.get(slot.id);
    if (!person) return [];
    players.delete(slot.id);
    return [{ ...slot, person }];
  });
  const reserves = [...players.values()].sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0) || a.name.localeCompare(b.name));
  const groups = [
    ["Starting XI", lineup.filter(slot => slot.index < 11)],
    ["Substitutes", lineup.filter(slot => slot.index >= 11)],
    [lineup.length ? "Other squad players" : "Squad players", reserves.map(person => ({ person }))],
  ];
  const details = [profile?.formation && formationLabel(profile.formation), total && `${showNumber(total)} players`].filter(Boolean);
  const table = total ? `<div class="table-scroll arena-squad-scroll"><table class="data-table" aria-labelledby="arena-squad-title">
    <thead><tr><th scope="col">Player</th><th scope="col">Position</th><th scope="col" class="stat-col">Age</th>
      <th scope="col" class="stat-col">OVR</th></tr></thead>
    ${groups.filter(([, rows]) => rows.length).map(([label, rows]) => `<tbody>
      <tr><th scope="rowgroup" colspan="4">${label}</th></tr>
      ${rows.map(({ person, index, captain }) => {
        const role = roles?.find(slot => slot.index === index)?.position;
        return `<tr><td>${playerName(person)}</td><td><div class="arena-position">
          ${role ? `<span class="position-tag primary-position">${esc(role)}</span>` : positions(person)}
          ${captain ? '<span class="arena-captain" aria-label="Captain" title="Captain">C</span>' : ""}</div></td>
          <td class="stat-col">${showNumber(person.age)}</td><td class="stat-col">${playerOvr(person.overall)}</td></tr>`;
      }).join("")}
    </tbody>`).join("")}
  </table></div>` : "";
  let status = "";
  if (roster?.status === "loading") status = loading("Loading Arena club players", total ? 1 : 4);
  else if (roster?.status === "error") status = loadError(roster, "Arena club players couldn't be loaded");
  else if (!total) status = notice("No Arena squad found", "PlayMFL has no Arena squad players for this wallet.", { symbol: "groups" });
  return `<section class="panel arena-squad" aria-labelledby="arena-squad-title">
    <div class="panel-heading"><div><h2 id="arena-squad-title">Arena squad</h2>
      ${details.length ? `<p class="heading-meta">${details.map(esc).join(" · ")}</p>` : ""}</div></div>${table}${status}
  </section>`;
}

function renderArena() {
  const description = "View your Arena squad, ladder rank and match record.";
  const address = walletAddress;
  if (!address) return pageHero("Arena", description);
  const clubs = walletClubResource();
  const manager = resource("arena-manager:" + address, () => arenaManager(address), agencyRefreshMs);
  const team = clubs.value?.find(club => club.owned && club.type === "Arena");
  const profile = manager.value;
  const tierNames = profile ? resource("arena-tier-names", arenaTierNames, 60 * 60 * 1000).value ?? {} : {};
  const tier = tierNames[profile?.ladder.tier] || readable(profile?.ladder.tier);
  const hero = team ? `<section class="hero profile-hero profile-club has-portrait">
    <div class="hero-content"><h1>${esc(team.name)}</h1><p>${["Arena", tier].filter(Boolean).map(esc).join(" · ")}</p></div>
    <div class="profile-picture">${clubMark(team)}</div>
  </section>` : pageHero("Arena", tier ? esc(tier) : description);
  const errors = [[manager, "Arena stats couldn't be loaded"], [clubs, "Arena club couldn't be loaded"]]
    .filter(([entry]) => entry.status === "error")
    .map(([entry, title]) => `<section class="panel section-gap">${loadError(entry, title)}</section>`).join("");
  if (!team && !profile) {
    if (errors) return hero + errors;
    const pending = [clubs, manager].some(entry => entry.status === "loading");
    const body = pending ? loading("Loading Arena profile") :
      notice("No Arena club found", "PlayMFL does not list an Arena club for this wallet.", { symbol: "emoji_events" });
    return hero + `<section class="panel section-gap">${body}</section>`;
  }
  const roster = team ? resource("club-roster:" + team.id, () => clubPlayers(team.id), agencyRefreshMs) : null;
  const roles = profile?.formation ? resource("formation-positions", formationPositions).value?.[profile.formation] : null;
  const squad = arenaSquadPanel(profile, roster, Array.isArray(roles) ? roles : []);
  if (!profile) return hero + errors + `<div class="section-gap">${squad}</div>`;
  return hero + errors + `<div class="metric-grid arena-summary" aria-label="Arena summary">
    ${metric("Arena points (AP)", showNumber(profile.ladder.ap), "emoji_events")}
    ${metric("Ladder rank", arenaRank(profile.ladder.rank), "show_chart")}
    ${metric("Starting XI OVR", showNumber(profile.xiOvr), "groups")}
  </div><div class="profile-columns arena-overview">${arenaRecord(profile, tierNames)}${squad}</div>`;
}

function getGain(changes, field) {
  return changes && typeof changes === "object" ? number(changes[field]) ?? 0 : null;
}

function startScoutingSearch(view, criteria = view.draft) {
  stopScoutingSearch(view.search);
  if (view.order?.change && view.order.change !== "overall" && view.order.change !== criteria.field) view.order = null;
  const { order, market, agency } = view;
  // MFL's listings feed supports sorting by ratings and price. Surname uses the local index.
  const ranked = Boolean(order?.change || order?.key === "seasons" || (order?.key === "position" && criteria.position)
    || (order?.key === "name" && market));
  const withSeasons = order?.key === "seasons" || hasSeasonBounds(criteria);
  const batchSize = agency ? agencyCandidatesPerBatch : ranked && !withSeasons ? 100 : SCOUTING_PAGE_SIZE;
  const applied = { ...criteria };
  const search = {
    criteria: applied, order, market, agency, ranked, withSeasons, seen: new Set(), pages: [{ rows: [], error: "" }], page: 0,
    cursor: "", more: true, carry: [], checked: 0, request: null,
    loadBatch: createScoutingLoader(applied, ranked ? null : order, { market, agency, batchSize }),
    rankId: ranked && (market || agency) ? crypto.randomUUID() : null,
  };
  view.search = search;
  if (ranked) void loadRankedPlayers(search);
  else void fillScoutingPage(search);
}

async function loadRankedPlayers(search) {
  if (search.request) return;
  const request = new AbortController();
  search.request = request;
  search.error = "";
  search.paused = false;
  const { withSeasons } = search;
  try {
    if (withSeasons) search.rolloverAt ??= await currentMflRollover();
    request.signal.throwIfAborted();
    search.scan = await startRanking(search.criteria, withSeasons ? search.rolloverAt : null, search.rankId);
    while (!search.scan.done) {
      if (request.signal.aborted || !isActiveSearch(search) || document.hidden) break;
      const batch = await search.loadBatch(search.scan.cursor, request.signal, !search.scan.cursor);
      if (withSeasons) {
        const candidates = batch.rows.filter(row => matchesScoutingGain(row.changes, search.criteria));
        await checkScoutingSeasons(search, candidates, "rank-season-progress");
      }
      if (request.signal.aborted) break;
      const next = await indexBatch(search.scan, batch, search.criteria);
      if (!next) throw new Error("This ranking expired. Apply the filters again.");
      search.scan = next;
      const status = document.getElementById("rank-progress");
      if (status && isActiveSearch(search)) status.textContent = rankingProgress(search);
    }
    if (request.signal.aborted || !search.scan.done) search.paused = true;
    else {
      search.page = Math.min(search.page, Math.max(0, Math.ceil(search.scan.count / SCOUTING_PAGE_SIZE) - 1));
      search.rows = await rankingPage(search.scan, search.order, search.page);
    }
  } catch (error) {
    if (request.signal.aborted) search.paused = true;
    else {
      search.error = error.message || "The ranking could not be loaded.";
      if (error.status === 429) {
        search.retryTimer = setTimeout(() => {
          if (isActiveSearch(search) && !search.paused && !document.hidden) {
            void loadRankedPlayers(search);
            render(true);
          }
        }, Math.max(1000, error.retryAt - Date.now()));
      }
    }
  } finally {
    search.request = null;
    if (isActiveSearch(search)) render(true);
  }
}

function rankingProgress(search) {
  const scan = search.scan;
  const count = showNumber(scan?.checked ?? 0);
  return count + (scan?.total != null ? " of " + showNumber(scan.total) : "") + " players checked";
}

function scoutingPageProgress(search, checked = search.checked) {
  let checking = search.withSeasons ? "Checking season histories…" : "Checking players and their progression…";
  if (search.agency) checking = search.withSeasons ? "Checking agency sizes and season histories…" : "Checking agency sizes…";
  return checked ? `${showNumber(checked)} ${checked === 1 ? "player" : "players"} checked so far. ${checking}` : checking;
}

async function checkScoutingSeasons(search, rows, statusId, checkedBefore = null) {
  const { signal } = search.request;
  let complete = rows.filter(row => row.seasons !== undefined).length;
  const update = () => {
    const status = document.getElementById(statusId);
    if (status && isActiveSearch(search) && !signal.aborted) {
      status.textContent = checkedBefore === null ? "Season histories checked · " + showNumber(complete) + " of " + showNumber(rows.length)
        : scoutingPageProgress(search, checkedBefore + complete);
    }
  };
  update();
  await readScoutingSeasons(search, rows, signal, () => {
    complete++;
    update();
  });
}

async function readScoutingSeasons(search, rows, signal, onUpdate) {
  if (!rows.length) return;
  search.rolloverAt ??= await currentMflRollover();
  signal.throwIfAborted();
  await loadScoutingSeasons(rows, signal, onUpdate, {
    rolloverAt: search.rolloverAt, zeroOnly: number(search.criteria.seasonsMax) === 0,
  });
}

async function fillScoutingPage(search) {
  if (search.request || !search.more) return;
  const request = new AbortController();
  search.request = request;
  const page = search.pages[search.page];
  page.error = "";
  const { withSeasons } = search;
  const listingLimit = withSeasons ? 1 : listingBatchesPerPass;
  const candidateBatchSize = search.agency ? agencyCandidatesPerBatch : SCOUTING_PAGE_SIZE;
  const batchLimit = search.market ? listingLimit : databaseCandidatesPerPass / candidateBatchSize;

  try {
    // Keep the cursor on the current batch until its filters have been applied.
    for (let batch = 0; batch < batchLimit && page.rows.length < SCOUTING_PAGE_SIZE && search.more; batch++) {
      const result = await search.loadBatch(search.cursor, request.signal);
      if (request.signal.aborted) return;
      const players = result.rows.filter(({ person }) => !search.seen.has(person.id));
      const checked = result.checked ?? players.length;
      let matches = players.filter(row => matchesScoutingGain(row.changes, search.criteria));
      if (withSeasons) {
        const checkedBefore = search.checked + checked - matches.length;
        await checkScoutingSeasons(search, matches, "scouting-page-status", checkedBefore);
        matches = matches.filter(row => matchesSeasonBounds(row.seasons, search.criteria));
      }
      if (request.signal.aborted) return;
      search.cursor = result.cursor;
      search.more = Boolean(result.cursor);
      for (const { person } of players) search.seen.add(person.id);
      search.checked += checked;
      const slots = SCOUTING_PAGE_SIZE - page.rows.length;
      page.rows.push(...matches.slice(0, slots));
      search.carry.push(...matches.slice(slots));
      if (!isActiveSearch(search)) break;
      if ((withSeasons || search.agency) && matches.length && search.more && page.rows.length < SCOUTING_PAGE_SIZE) render(true);
      else {
        const status = document.getElementById("scouting-page-status");
        if (status) status.textContent = scoutingPageProgress(search);
      }
    }
    if (!search.more && !page.rows.length && search.page > 0) {
      search.pages.pop();
      search.page--;
    }
  } catch (error) {
    if (!request.signal.aborted) page.error = error.message || "The PlayMFL players couldn’t be loaded.";
  } finally {
    search.request = null;
    if (isActiveSearch(search)) render(true);
  }
}

function scoutingNumber(draft, name, label, placeholder, min = 0, step = 1) {
  return `<input id="scouting-${name}" name="${name}" type="number" min="${min}" step="${step}" inputmode="${step === 1 ? "numeric" : "decimal"}" aria-label="${label}"
    placeholder="${placeholder}" value="${esc(draft[name])}">`;
}

function scoutingRange(draft, { key, title, min = 0, step = 1 }) {
  const label = key === "overall" ? title : title.toLowerCase();
  return `<fieldset class="scouting-range"${key === "seasons" ? ' title="' + esc(seasonCountHelp) + '"' : ""}><legend>${title}</legend><div>
    ${scoutingNumber(draft, key + "Min", "Minimum " + label, "Min", min, step)}${scoutingNumber(draft, key + "Max", "Maximum " + label, "Max", min, step)}
  </div></fieldset>`;
}

function scoutingSelect(draft, name, label, options) {
  return `<label class="scouting-field"><span>${label}</span><span class="select-box">
    <select id="scouting-${name}" name="${name}">${options.map(([key, title]) =>
      `<option value="${esc(key)}"${key === draft[name] ? " selected" : ""}>${esc(title)}</option>`).join("")}</select>
    ${icon("expand_more")}</span></label>`;
}

function scoutingFilters({ draft, title, market, agency, filterError, showAttributes }) {
  const range = column => scoutingRange(draft, column);
  return `<form class="panel scouting-filters section-gap" id="scouting-filters" aria-label="${title} filters">
    <div class="scouting-filter-grid">
      ${SCOUTING_RANGES.slice(0, 2).map(range).join("")}
      ${market ? range(SCOUTING_PRICE) : ""}
      ${range(SCOUTING_SEASONS)}
      ${agency ? range(SCOUTING_AGENCY_SIZE) : ""}
      ${scoutingSelect(draft, "position", "Position", [["", "All positions"], ...POSITIONS.map(pos => [pos, pos])])}
      ${scoutingSelect(draft, "interval", "Progression period", scoutingPeriods)}
      ${scoutingSelect(draft, "field", "Progression attribute", gainFields.map(({ key, short, title }) => [key, key === "overall" ? short : title]))}
      <label class="scouting-field"><span>Minimum gain</span>${scoutingNumber(draft, "minimum", "Minimum rating points gained", "Any")}</label>
    </div>
    ${agency ? "" : `<details class="attribute-filters"${showAttributes ? " open" : ""}>
      <summary id="attribute-filter-toggle">Attribute filters${icon("expand_more")}</summary>
      <div class="scouting-filter-grid scouting-attribute-grid">${ATTRIBUTES.map(range).join("")}</div>
    </details>`}
    ${filterError ? `<p class="form-error" role="alert">${esc(filterError)}</p>` : ""}
    <div class="scouting-actions">
      <button id="scouting-apply" class="button primary" type="submit">Apply filters</button>
      <button class="button" type="button" data-action="scouting-reset">Reset</button>
    </div>
  </form>`;
}

function scoutingColumns(field, market, agency) {
  const changes = gainFields.filter(({ key }) => key === "overall" || key === field).map(({ key, short, title }) => ({
    key: "change-" + key, short: "Δ " + short, title: title + " change", change: key,
  }));
  const players = scoutingPlayerColumns.filter(column => market || !["price", "club"].includes(column.key));
  const columns = agency ? players.flatMap(column => column.key === "seasons"
    ? [column, { key: "agency", short: "Agency", title: "Agency and total players", sortable: false }] : [column]) : players;
  return [...columns, ...changes];
}

function stopScoutingSeasonRead(search) {
  search?.seasonRead?.controller.abort();
  if (search) search.seasonRead = null;
}

function stopScoutingSearch(search) {
  search?.request?.abort();
  stopScoutingSeasonRead(search);
  clearTimeout(search?.retryTimer);
}

function scoutingSeasonStatus(search, rows) {
  if (rows.every(row => row.seasons !== undefined)) return "";
  if (search.seasonRead?.rows !== rows) {
    stopScoutingSeasonRead(search);
    const read = { rows, controller: new AbortController(), error: "" };
    search.seasonRead = read;
    const { signal } = read.controller;
    readScoutingSeasons(search, rows, signal, ({ person, seasons }) => {
      if (signal.aborted) return;
      const cell = document.getElementById("scouting-season-" + person.id);
      if (cell) cell.textContent = showNumber(seasons);
    }).catch(error => {
      if (!signal.aborted) read.error = error.message || "Season histories could not be loaded.";
    }).finally(() => {
      if (!isActiveSearch(search) || search.seasonRead !== read) return;
      if (!read.error) search.seasonRead = null;
      render(true);
    });
  }
  const { error } = search.seasonRead;
  return `<div class="scouting-status"><p role="status">${esc(error || "Loading seasons for these players…")}</p>
    ${error ? '<button class="button" type="button" data-action="retry-scouting-seasons">Retry seasons</button>' : ""}</div>`;
}

function listingClub(person) {
  if (person.club) return `<a class="inline-link" href="#/clubs/${person.club.id}">${esc(person.club.name)}</a>`;
  if (person.retirement === 0) return "Retired";
  if (person.hasActiveContract) return "Contracted";
  return person.hasActiveContract === false ? "Free agent" : "—";
}

function scoutingTable(rows, search) {
  const { order, market, agency } = search;
  const columns = scoutingColumns(search.criteria.field, market, agency);
  const changesColumns = columns.filter(column => column.change);
  return `<div class="table-scroll scouting-table-scroll" tabindex="0" aria-label="${agency ? "Agency search results" : market ? "Player listing results" : "Player database results"}">
    <table class="data-table scouting-table">
      <caption class="visually-hidden">Players and rating changes in the selected period</caption>
      <thead><tr>${columns.map((column, index) => column.sortable === false ? `<th scope="col" title="${column.title}">${column.short}</th>` :
        `<th scope="col"${index > 1 ? ' class="stat-col"' : ""}${column.key === order?.key ? ` aria-sort="${order.direction}"` : ""}>
          <button id="scouting-sort-${column.key}" class="column-sort-button" type="button" data-action="scouting-sort" data-field="${column.key}"
            aria-label="Sort by ${column.title} across all results">${column.short}</button><span class="column-sort-indicator" aria-hidden="true"></span></th>`).join("")}</tr></thead>
      <tbody>${rows.map(({ person, changes, seasons, askingPrice, agencySize }) => `<tr><td>${playerName(person)}</td><td>${positions(person)}</td>
        <td class="stat-col">${showNumber(person.age)}</td><td class="stat-col">${playerOvr(person.overall)}</td>
        ${market ? `<td class="stat-col number" id="scouting-price-${person.id}">${esc(priceFormat.format(askingPrice))}</td>
          <td class="listing-club">${listingClub(person)}</td>` : ""}
        <td class="stat-col number" id="scouting-season-${person.id}">${seasons === undefined ? "…" : showNumber(seasons)}</td>
        ${agency ? `<td title="${esc(person.ownerWalletAddress)}">${esc(person.agentName || shortAddress(person.ownerWalletAddress))}
          <small class="name-meta">${showNumber(agencySize)} ${agencySize === 1 ? "player" : "players"}</small></td>` : ""}
        ${ATTRIBUTES.map(({ key }) => `<td class="stat-col attribute-number">${showNumber(person.attributes[key])}</td>`).join("")}
        ${changesColumns.map(({ change }) => `<td class="stat-col">${showGain(getGain(changes, change))}</td>`).join("")}
      </tr>`).join("")}</tbody>
    </table></div>${scoutingSeasonStatus(search, rows)}`;
}

function rankedResults(search, title) {
  const rows = search.rows ?? [];
  const size = search.scan?.count ?? 0;
  const done = search.scan?.done && !search.request && !search.error;
  const status = search.error || (done ? showNumber(size) + " matching players · Ranked " + listingTime.format(search.scan.updatedAt)
    : (search.paused ? "Paused · " : "") + rankingProgress(search));
  const pager = done && size > SCOUTING_PAGE_SIZE ? `<div class="table-footer"><span>Page ${search.page + 1} of ${Math.ceil(size / SCOUTING_PAGE_SIZE)}</span>
    <div class="page-actions"><button class="button" data-action="scouting-page" data-step="-1" ${search.page ? "" : "disabled"}>Previous</button>
    <button class="button" data-action="scouting-page" data-step="1" ${(search.page + 1) * SCOUTING_PAGE_SIZE < size ? "" : "disabled"}>Next 50</button></div></div>` : "";
  const period = scoutingPeriods.find(([id]) => id === search.criteria.interval)[1];
  return `<section class="panel" id="scouting-results" tabindex="-1" aria-labelledby="scouting-results-title">
    <div class="panel-heading"><div><h2 id="scouting-results-title">${title}</h2>
    <p class="heading-meta">${period} · ${esc(search.order.title)} · All results</p></div></div>
    ${scoutingTable(done ? rows : [], search)}
    <div class="scouting-status"><p id="rank-progress" role="status">${esc(status)}</p>
    ${search.request && search.withSeasons ? '<p id="rank-season-progress">Checking season histories…</p>' : ""}
    ${done ? "" : search.request ? '<button class="button" data-action="scouting-pause">Pause search</button>' :
      '<button class="button" data-action="scouting-continue">Resume search</button>'}</div>${pager}</section>`;
}

function renderScouting(view) {
  if (!view.search) startScoutingSearch(view);
  const { search, market, agency } = view;
  const title = agency ? "Agency Search results" : market ? "Listing results" : "Database results";
  const description = agency ? "Find players by age, seasons in MFL and agency size." :
    market ? "Find players for sale by asking price, ratings and progression." : "Search PlayMFL players and compare rating changes.";
  const parent = agency ? breadcrumb("Database", "#/database", view.title) : market ? breadcrumb("Marketplace", "#/marketplace", view.title) : "";
  const intro = parent + pageHero(view.title, description, false) + scoutingFilters(view);
  if (search.ranked) return intro + rankedResults(search, title);
  const { rows, error } = search.pages[search.page];
  const period = scoutingPeriods.find(([key]) => key === search.criteria.interval)[1];
  const busy = Boolean(search.request);
  const onLastPage = search.page === search.pages.length - 1;
  const canContinue = onLastPage && search.more && rows.length < SCOUTING_PAGE_SIZE;
  const hasNext = !onLastPage || (rows.length === SCOUTING_PAGE_SIZE && (search.more || search.carry.length > 0));
  const status = busy ? scoutingPageProgress(search)
    : error || (canContinue ? `${showNumber(search.checked)} players checked so far.` : "");
  const { order } = search;
  const table = rows.length || busy ? scoutingTable(rows, search) : "";
  const body = table + (busy && !rows.length ? loading("Loading " + title.toLowerCase()) :
    !table && !status ? notice("No matching players", "Try changing the filters.", { symbol: "search" }) : "");

  return intro +
    `<section class="panel" id="scouting-results" tabindex="-1" aria-labelledby="scouting-results-title" aria-busy="${busy}">
      <div class="panel-heading"><div><h2 id="scouting-results-title">${title}</h2>
        <p class="heading-meta" role="status">${rows.length ? `${showNumber(rows.length)} ${rows.length === 1 ? "player" : "players"} · ` : ""}${period}</p></div>
        ${order ? `<p class="heading-meta" role="status">${order.title} · All results</p>` : ""}</div>
      ${body}
      ${status ? `<div class="scouting-status"><p id="scouting-page-status" role="status">${esc(status)}</p>
        ${busy && (search.withSeasons || search.agency) ? '<button class="button" type="button" data-action="scouting-pause">Pause search</button>' : ""}
        ${!busy && (error || canContinue) ? `<button class="button" type="button" data-action="scouting-continue">${error ? "Try again" : "Continue search"}</button>` : ""}</div>` : ""}
      ${rows.length || search.page > 0 ? `<div class="table-footer">
        <span>Page ${showNumber(search.page + 1)}</span>
        <div class="page-actions">
          <button class="button" type="button" data-action="scouting-page" data-step="-1"${busy || !search.page ? " disabled" : ""}>Previous</button>
          <button class="button" type="button" data-action="scouting-page" data-step="1"${busy || !hasNext ? " disabled" : ""}>Next 50</button>
        </div></div>` : ""}
    </section>`;
}

function changeScoutingPage(view, step) {
  const { search } = view;
  if (search.request) return;
  stopScoutingSeasonRead(search);
  search.page += step;
  if (search.ranked) {
    void loadRankedPlayers(search);
  } else if (search.page === search.pages.length) {
    search.pages.push({ rows: search.carry.splice(0), error: "" });
    void fillScoutingPage(search);
  }
  render(true);
  const results = document.getElementById("scouting-results");
  results.focus({ preventScroll: true });
  results.scrollIntoView({ block: "start" });
}

function changeScoutingOrder(view, key) {
  const { criteria } = view.search;
  const column = scoutingColumns(criteria.field, view.market, view.agency).find(candidate => candidate.key === key && candidate.sortable !== false);
  if (!column) return;
  const current = view.order;
  const firstDirection = ["name", "position", "age", "price"].includes(key) ? "ascending" : "descending";
  const direction = current?.key === key ? (current.direction === "ascending" ? "descending" : "ascending") : firstDirection;
  view.order = { ...column, direction };
  startScoutingSearch(view, criteria);
  render(true);
}

function gainBars(rows, field) {
  const ranked = rows.filter(row => getGain(row.changes, field) > 0);
  ranked.sort((a, b) => getGain(b.changes, field) - getGain(a.changes, field));
  const top = ranked.slice(0, 5);
  if (!top.length) return notice("No gains recorded", "Select another attribute to explore the progression MFL has recorded.", { symbol: "show_chart" });
  const maximum = getGain(top[0].changes, field);
  return `<div class="bars">${top.map(({ person, changes }) => {
    const value = getGain(changes, field);
    return `<div class="bar-row"><a class="inline-link" href="#/players/${person.id}">${esc(person.name)}</a>
      <div class="bar-track" aria-hidden="true"><span class="bar-fill" style="--bar-width:${value / maximum * 100}%"></span></div>
      <strong class="bar-value delta">+${showNumber(value)}</strong></div>`;
  }).join("")}</div>`;
}

function historyIsStale(entry) {
  return entry?.retryAt <= Date.now() || (entry?.status === "ready" && Date.now() - entry.loadedAt >= agencyRefreshMs);
}

function playerHistory(id, { paced = false, minLoadedAt = 0 } = {}) {
  const key = "history:" + id;
  const cached = resources.get(key);
  if (historyIsStale(cached) || cached?.loadedAt < minLoadedAt) resources.delete(key);
  return resource(key, () => experienceHistory(id, undefined, paced));
}

async function loadProgressionSources(rows, checkedAt) {
  const sources = new Map();
  const concurrency = 4;
  for (let index = 0; index < rows.length; index += concurrency) {
    const batch = rows.slice(index, index + concurrency);
    const histories = batch.map(({ person }) => playerHistory(person.id, { minLoadedAt: checkedAt }));
    await Promise.all(histories.map(history => history.request));
    for (const [offset, history] of histories.entries()) {
      const { person, changes } = batch[offset];
      sources.set(person.id, recentProgressionSources(history.value ?? [], changes, checkedAt));
    }
  }
  return sources;
}

function recentGainTable(rows, label, showSource = false) {
  return `<div class="table-scroll" role="region" tabindex="0" aria-label="${esc(label)}">
    <table class="data-table progression-recent-table">
      <thead><tr><th scope="col">Player</th><th scope="col">Gains</th>${showSource ? '<th scope="col">Source</th>' : ""}</tr></thead>
      <tbody>${rows.map(({ person, gains, reason }) => `<tr><td>${playerName(person, { showDetails: true })}</td>
        <td><div class="progression-gains">${gainFields.filter(({ key }) => getGain(gains, key) > 0)
          .map(({ key, short }) => `<span class="delta number">+${showNumber(getGain(gains, key))} ${short}</span>`).join("")}</div></td>
        ${showSource ? `<td>${esc(readable(reason) || "Source unavailable")}</td>` : ""}
      </tr>`).join("")}</tbody>
    </table></div>`;
}

function recentProgressionColumns(rows, paged) {
  const column = (reason, activity, title) => {
    const gains = rows.filter(row => row.reason === reason)
      .sort((a, b) => getGain(b.gains, "overall") - getGain(a.gains, "overall") || sortByRating(a.person, b.person));
    const id = `recent-${activity}-title`;
    return `<section class="progression-recent-column" aria-labelledby="${id}">
      <h3 id="${id}">${title}</h3>
      ${gains.length ? recentGainTable(gains, title) : `<p class="progression-recent-empty">No recorded ${activity} gains${paged ? " on this page" : ""}.</p>`}
    </section>`;
  };
  const other = rows.filter(row => row.reason !== "TRAINING" && row.reason !== "MATCH");
  return `<div class="progression-recent-grid">
    ${column("TRAINING", "training", "Last 24 Hrs Training")}
    ${column("MATCH", "match", "Last 24 Hrs Matches")}
  </div>${other.length ? `<details class="progression-recent-other"><summary>Other gains</summary>
    ${recentGainTable(other, "Other gains in the last 24 hours", true)}</details>` : ""}`;
}

function recentProgressionPanel(address, players) {
  const scope = "recent-progression";
  const summary = resource(scope + ":" + address, async () => ({
    changes: await walletProgression(address, "24H"), sourcePages: new Map(),
  }), recentProgressionRefreshMs);
  const error = [players, summary].find(entry => entry.status === "error");
  let rows = [];
  let sources;
  let body;
  if (error) body = loadError(error, "Recent progression couldn't be loaded");
  else if (players.status !== "ready" || summary.status !== "ready") body = loading("Loading progression for the last 24 hours");
  else {
    rows = players.value.map(person => ({ person, changes: summary.value.changes[person.id] }))
      .filter(({ changes }) => gainFields.some(field => getGain(changes, field.key) > 0));
    rows.sort((a, b) => getGain(b.changes, "overall") - getGain(a.changes, "overall") || sortByRating(a.person, b.person));

    if (!rows.length) body = recentProgressionColumns([], false);
    else {
      const page = Math.min(filterFor(scope).page, Math.ceil(rows.length / pageSize) - 1);
      filterFor(scope).page = page;
      const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
      const key = visible.map(row => row.person.id).join(",");
      sources = resource(key, () => loadProgressionSources(visible, summary.loadedAt), Infinity, summary.value.sourcePages);
      if (sources.status === "loading") body = loading("Checking training and match gains", 2);
      else {
        const gains = visible.flatMap(({ person, changes }) => {
          const recorded = sources.value?.get(person.id) ?? recentProgressionSources([], changes, summary.loadedAt);
          return recorded.map(source => ({ person, ...source }));
        });
        body = recentProgressionColumns(gains, rows.length > pageSize);
      }
      body += pagination(rows.length, page, scope);
    }
  }
  const checking = summary.status === "loading" || sources?.status === "loading";
  return `<section class="panel section-gap" aria-labelledby="recent-progression-title">
    <div class="panel-heading"><div><h2 id="recent-progression-title">Last 24 hours</h2>
      ${rows.length ? `<p class="heading-meta" role="status">${showNumber(rows.length)} ${rows.length === 1 ? "player" : "players"} with gains</p>` : ""}
    </div><button id="recent-progression-refresh" class="button" type="button" data-action="retry" data-key="${esc(summary.key)}" aria-label="Refresh recent progression"${checking ? " disabled" : ""}>Refresh</button></div>
    ${body}
  </section>`;
}

let lastGainHistory;
let lastGainRetryAt = 0;
let progressionRefreshAt = 0;

function lastGainSnapshot(id, refreshStart) {
  const key = "last-attribute-gain:" + id;
  const saved = progressionSnapshot(key);
  if (saved?.checkedAt >= refreshStart) return saved;
  const history = resources.get("history:" + id);
  if (history?.status === "ready" && history.loadedAt >= refreshStart) {
    return storeProgressionSnapshot(key, lastAttributeGainAt(history.value, history.loadedAt), history.loadedAt);
  }
  return saved;
}

function checkGainDates(rows, refreshStart) {
  const pending = rows.filter(({ person, lastGain }) => {
    if (lastGain?.checkedAt >= refreshStart) return false;
    const history = resources.get("history:" + person.id);
    return history?.status !== "error" || history.loadedAt < refreshStart || Boolean(history.retryAt);
  });
  if (!pending.length || document.hidden || lastGainHistory?.status === "loading" || Date.now() < lastGainRetryAt) return pending.length;
  const histories = pending.map(({ person }) => resources.get("history:" + person.id));
  const retryAt = Math.max(lastGainHistory?.retryAt ?? 0, ...histories.map(entry => entry?.retryAt ?? 0));
  if (retryAt > Date.now()) {
    lastGainRetryAt = retryAt;
    window.setTimeout(() => {
      if (getRoute().section === "progression") render(true);
    }, retryAt - Date.now());
    return pending.length;
  }
  // Keep one paced history request in flight, including when sorting across pages.
  const next = pending.find(({ person }) => resources.get("history:" + person.id)?.status !== "loading");
  if (next) lastGainHistory = playerHistory(next.person.id, { paced: true, minLoadedAt: refreshStart });
  return pending.length;
}

function gainTimestamp(snapshot) {
  const timestamp = snapshot?.value;
  return Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= snapshot.checkedAt ? timestamp : null;
}

function lastAttributeGainCell({ person, lastGain }) {
  if (!lastGain) {
    const entry = resources.get("history:" + person.id);
    if (entry?.status === "error" && !historyIsStale(entry)) {
      return `<span class="muted" aria-label="Attribute gain history unavailable" title="${esc(entry.error)}">—</span>`;
    }
    return '<span class="muted" aria-label="Checking latest attribute gain">…</span>';
  }
  const timestamp = gainTimestamp(lastGain);
  if (timestamp === null) return '<span class="muted" title="No recorded attribute gain">—</span>';
  return `<time datetime="${new Date(timestamp).toISOString()}">${esc(formatDate(timestamp))}
    <span class="name-meta">${esc(gainTime.format(timestamp))} UTC</span></time>`;
}

function progressionOrder(state) {
  return state.progressionOrder ?? { key: "gain-" + state.field, direction: "descending" };
}

function progressionSortValue(row, key) {
  if (key === "name") return row.person.name;
  if (key === "overall") return row.person.overall;
  if (key === "lastGain") return gainTimestamp(row.lastGain);
  return getGain(row.changes, key.slice("gain-".length));
}

function progressionSortHeading(key, label, title, order) {
  const sort = key === order.key ? ` aria-sort="${order.direction}"` : "";
  return `<th scope="col"${key !== "name" ? ' class="stat-col"' : ""}${sort} title="${esc(title)}">
    <button id="progression-sort-${key}" class="column-sort-button" type="button" data-action="sort-progression"
      data-field="${key}" aria-label="Sort by ${esc(label)}">${esc(label)}</button><span class="column-sort-indicator" aria-hidden="true"></span>
  </th>`;
}

function playerProgressionPanel(players, entry, state, period, refreshStart) {
  const scope = "progression";
  const periodLabel = progressionTablePeriods.find(([value]) => value === period)[1];
  const filtered = players.filter(person => matchesSearch(person, state.query));
  const order = progressionOrder(state);
  let body;
  let pendingSort = 0;
  if (entry.status === "error") body = loadError(entry, "Player progression couldn't be loaded");
  else if (entry.status === "loading") body = loading("Loading player gains");
  else if (!filtered.length) body = notice("No matching players", "Try another player name or ID.", { symbol: "search" });
  else {
    const rows = filtered.map(person => ({ person, changes: entry.value[person.id] }));
    const sortingDates = order.key === "lastGain";
    if (sortingDates) {
      for (const row of rows) row.lastGain = lastGainSnapshot(row.person.id, refreshStart);
      pendingSort = checkGainDates(rows, refreshStart);
    }
    rows.sort((a, b) => {
      const left = progressionSortValue(a, order.key);
      const right = progressionSortValue(b, order.key);
      if (left === null || right === null) return Number(left === null) - Number(right === null) || sortByRating(a.person, b.person);
      const difference = typeof left === "string" ? left.localeCompare(right) : left - right;
      return (order.direction === "ascending" ? difference : -difference) || sortByRating(a.person, b.person);
    });
    state.page = Math.min(state.page, Math.ceil(rows.length / pageSize) - 1);
    const visible = rows.slice(state.page * pageSize, (state.page + 1) * pageSize);
    if (!sortingDates) {
      for (const row of visible) row.lastGain = lastGainSnapshot(row.person.id, refreshStart);
      checkGainDates(visible, refreshStart);
    }
    const activeField = gainFields.find(field => field.key === state.field);
    const columns = [activeField, ...gainFields.filter(field => field.key !== state.field)];
    body = `<div class="table-scroll player-scroll" tabindex="0" aria-label="Player attribute gains">
      <table class="data-table wallet-progression-table">
        <caption class="visually-hidden">Player attribute gains · ${periodLabel}</caption>
        <thead><tr>
          ${progressionSortHeading("name", "Player", "Player name", order)}
          ${progressionSortHeading("overall", "OVR", "Current OVR", order)}
          ${columns.map(field => progressionSortHeading("gain-" + field.key, "Δ " + field.short, field.title + " change", order)).join("")}
          ${progressionSortHeading("lastGain", "Last attribute gain", "Most recent recorded attribute gain across the player's full history", order)}
        </tr></thead>
        <tbody>${visible.map(row => {
          const { person, changes } = row;
          return `<tr><td>${playerName(person)}</td><td class="stat-col">${playerOvr(person.overall)}</td>
            ${columns.map(({ key }) => `<td class="stat-col">${showGain(getGain(changes, key))}</td>`).join("")}
            <td class="stat-col">${lastAttributeGainCell(row)}</td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>${pagination(rows.length, state.page, scope)}`;
  }
  const summaryUpdate = entry.refreshStatus === "error" ? `<div class="table-footer">
    <span>Couldn’t refresh progression. Showing saved gains.</span>
    <button class="button" type="button" data-action="retry" data-key="${esc(entry.key)}">Try again</button>
  </div>` : "";
  return `<section class="panel" aria-label="Player progression">
    <div class="panel-heading"><div><h2>Player progression</h2>
      <p role="status" class="heading-meta">${showNumber(filtered.length)} ${filtered.length === 1 ? "player" : "players"}</p>
      ${pendingSort ? `<p class="heading-meta">Checking ${showNumber(pendingSort)} gain dates for this sort…</p>` : ""}
      ${entry.refreshStatus === "loading" ? '<p class="heading-meta">Refreshing saved gains…</p>' : ""}
    </div>
      <div class="filters">
        ${selectBox("progression-period", "Player progression period", progressionTablePeriods, period, scope, "period")}
        ${searchBox("progression-search", scope, "Search player or ID", state.query)}
      </div>
    </div>${body}${summaryUpdate}
  </section>`;
}

function scheduledWalletProgression(address, period, refreshStart) {
  const key = "wallet-progression:" + address + (period === "ALL" ? "" : ":" + period);
  const saved = progressionSnapshot(key);
  if (saved?.checkedAt >= refreshStart) return { key, status: "ready", value: saved.value };

  const attempt = resources.get(key);
  if (attempt && attempt.status !== "loading" && attempt.refreshStart !== refreshStart) resources.delete(key);
  const entry = resource(key, async () => {
    const checkedAt = Date.now();
    const value = await walletProgression(address, period === "ALL" ? period : Number(period));
    storeProgressionSnapshot(key, value, checkedAt);
    return value;
  });
  entry.refreshStart ??= refreshStart;
  return saved ? { key, status: "ready", value: saved.value, refreshStatus: entry.status } : entry;
}

function scheduleProgressionRefresh(refreshStart) {
  const next = refreshStart + progressionRefreshMs;
  if (progressionRefreshAt === next) return;
  progressionRefreshAt = next;
  window.setTimeout(() => {
    if (progressionRefreshAt !== next) return;
    progressionRefreshAt = 0;
    if (!document.hidden && getRoute().section === "progression") render(true);
  }, Math.max(1, next - Date.now()));
}

function renderProgression() {
  const hero = pageHero("Progression", "Track recent and all-time attribute gains across the wallet’s players.");
  const address = walletAddress;
  if (!address) return hero;
  const roster = resource("wallet-players:" + address, () => walletPlayers(address), agencyRefreshMs);
  const players = { ...roster, value: roster.value?.filter(person => person.retirement !== 0) };
  const refreshStart = progressionRefreshStart();
  scheduleProgressionRefresh(refreshStart);
  const progression = scheduledWalletProgression(address, "ALL", refreshStart);
  const overview = hero + recentProgressionPanel(address, players);
  if (players.status === "error") return overview + `<section class="panel section-gap">${loadError(players, "Player progression couldn't be loaded")}</section>`;
  if (players.status === "loading") return overview + `<section class="panel section-gap">${loading("Loading players")}</section>`;
  if (!players.value.length) return overview + `<section class="panel section-gap">${notice("No active players found", "Choose a wallet with active players to view progression.", { symbol: "groups" })}</section>`;
  const state = filterFor("progression");
  const period = state.period ?? "ALL";
  const selected = period === "ALL" ? progression : scheduledWalletProgression(address, period, refreshStart);
  const table = playerProgressionPanel(players.value, selected, state, period, refreshStart);
  if (progression.status !== "ready") {
    if (selected === progression) return overview + table;
    const status = progression.status === "error" ? loadError(progression, "All-time progression couldn't be loaded") : loading("Loading all-time MFL progression");
    return overview + `<section class="panel section-gap">${status}</section>` + table;
  }
  const rows = players.value.map(person => ({ person, changes: progression.value[person.id] }));
  const allGains = rows.map(row => getGain(row.changes, "overall")).filter(value => value !== null);
  const average = allGains.length ? Number((allGains.reduce((sum, value) => sum + value, 0) / allGains.length).toFixed(1)) : null;
  const best = allGains.length ? Math.max(...allGains) : null;
  const activeField = gainFields.find(field => field.key === state.field);
  return overview + `<div class="metric-grid" aria-label="Progression summary">
    ${metric("Players with OVR gains", showNumber(allGains.filter(value => value > 0).length), "trending_up")}
    ${metric("Average OVR gain", showGain(average), "bar_chart")}
    ${metric("Biggest OVR gain", showGain(best), "military_tech")}
  </div>
  <section class="panel" aria-label="Top attribute gains">
    <div class="panel-heading"><div><h2>Top gains</h2><p class="heading-meta">All-time ${activeField.title.toLowerCase()} gains</p></div>
      ${selectBox("gain-field", "Attribute to compare", gainFields.map(field => [field.key, field.title]), state.field, "progression", "field")}
    </div>${gainBars(rows, state.field)}
  </section>${table}`;
}

function breadcrumb(label, destination, current, switcher = "") {
  return `<nav class="breadcrumbs" aria-label="Breadcrumb">
    <a class="inline-link" href="${destination}">${label}</a>${icon("chevron_right")}
    ${switcher || `<span aria-current="page">${esc(current)}</span>`}
  </nav>`;
}

function clubPath(id, view) {
  return "#/clubs/" + id + (view === "squad" ? "" : "/" + view);
}

function clubNavigation(id, active) {
  return `<nav class="club-navigation section-nav" aria-label="Club sections">
    ${Object.entries(clubSections).map(([view, label]) =>
      `<a href="${clubPath(id, view)}"${view === active ? ' aria-current="page"' : ""}>${label}</a>`).join("")}
  </nav>`;
}

function matchSide(side, venue) {
  const mark = side.club ? clubMark(side.club) : `<span class="club-mark">${icon("shield")}</span>`;
  return `<div class="club-match-side">
    ${mark}<div><span class="match-venue">${venue}</span><strong>${esc(side.name)}</strong></div>
  </div>`;
}

function matchScore(match) {
  if (match.home.score === null || match.away.score === null) return "—";
  return `${match.home.score}<span>–</span>${match.away.score}`;
}

function matchOutcome(match, clubId) {
  if (match.status !== "ENDED") return readable(match.status);
  const venue = match.home.club?.id === clubId ? "home" : match.away.club?.id === clubId ? "away" : "";
  if (!venue || match.home.score === null || match.away.score === null) return "Final";
  const difference = (match.home.score - match.away.score) * (venue === "home" ? 1 : -1);
  return difference > 0 ? "Win" : difference < 0 ? "Loss" : "Draw";
}

function matchStatTable(match) {
  const entry = resource("match-stats:" + match.id, () => clubMatchStats(match.id));
  const stats = entry.value;
  const fields = [
    ["formation", "Starting formation", value => esc(formationLabel(value))],
    ["overall", "XI OVR", showNumber],
    ["xG", "Expected goals (xG)", value => value == null ? "—" : xgFormat.format(value)],
    ["possession", "Possession (est.)", value => value == null ? "—" : percentFormat.format(value / 100)],
    ["shots", "Shots", showNumber],
    ["shotsOnTarget", "Shots on target", showNumber],
  ];
  return `<div class="club-match-stats" aria-busy="${entry.status === "loading"}">
    <table aria-label="Match stats for ${esc(match.home.name)} and ${esc(match.away.name)}">
      <thead class="visually-hidden"><tr><th scope="col">Home</th><th scope="col">Stat</th><th scope="col">Away</th></tr></thead>
      <tbody>${fields.map(([key, label, format]) => `<tr data-stat="${key}">
        <td>${format(stats?.home[key])}</td><th scope="row">${label}</th><td>${format(stats?.away[key])}</td>
      </tr>`).join("")}</tbody>
    </table>
    ${typeof stats?.engineVersion === "string" && stats.engineVersion ? `<p class="club-match-note">Engine ${esc(stats.engineVersion)}</p>` : ""}
    ${entry.status === "loading" ? '<p class="club-match-note" role="status">Loading match stats…</p>' : ""}
    ${stats?.retryable || entry.status === "error" ? `<p class="club-match-note">Some stats could not be loaded.
      <button class="text-button" type="button" data-action="retry" data-key="${entry.key}">Retry stats</button></p>` : ""}
  </div>`;
}

function fixtureClubSide(match, clubId, squadIds) {
  const own = side => side.club?.id === clubId || squadIds.includes(side.squadId);
  const home = own(match.home);
  const away = own(match.away);
  if (home === away) return "";
  return home ? "home" : "away";
}

function formationLabel(code) {
  if (!code) return "—";
  const [shape, variant] = code.split("_");
  return variant ? shape + " (" + readable(variant) + ")" : shape;
}

function scoutRows(matches, reports) {
  return matches.map(match => {
    const other = match.side === "home" ? "away" : "home";
    const goalsFor = match[match.side].score;
    const goalsAgainst = match[other].score;
    const outcome = goalsFor > goalsAgainst ? "Win" : goalsFor < goalsAgainst ? "Loss" : "Draw";
    const report = reports?.get(match.id);
    return {
      id: match.id, date: match.date, opponent: match[other].name, home: match.side === "home", goalsFor, goalsAgainst, outcome,
      competition: match.competition, status: match.status,
      team: report?.[match.side], rival: report?.[other], engineVersion: report?.engineVersion,
    };
  });
}

function scoutResult(outcome) {
  return `<span class="match-outcome" data-outcome="${outcome.toLowerCase()}" aria-label="${outcome}">${outcome[0]}</span>`;
}

function scoutXg(value) {
  return value == null ? "—" : xgFormat.format(value);
}

function scoutReports(matches) {
  const played = matches.filter(match => match.status === "ENDED");
  if (!played.length) return null;
  const key = "scout-reports:" + played.map(match => match.id).join(",");
  return resource(key, () => opponentMatchReports(played), clubMatchRefreshMs);
}

function scoutReportStatus(rows, reports, { includeOpponentOvr = false } = {}) {
  if (!reports) return "";
  if (reports.status === "loading") return '<p class="scout-status" role="status">Loading match stats…</p>';
  const incomplete = rows.some(row => row.status === "ENDED"
    && (!hasScoutMatchStats(row.team, row.rival) || (includeOpponentOvr && !Number.isFinite(row.rival?.overall))));
  if (reports.status === "error" || incomplete) {
    return `<p class="scout-status">Some match stats are unavailable.
      <button class="text-button" type="button" data-action="retry" data-key="${reports.key}">Retry match stats</button></p>`;
  }
  return "";
}

function headToHeadPanel(fixture, ownSide, entry) {
  let body;
  if (!entry) {
    body = '<p class="scout-status">PlayMFL hasn’t confirmed both squads for this fixture.</p>';
  } else {
    const key = entry.key;
    if (entry.status === "loading") body = loading("Loading head-to-head matches", 1);
    else if (entry.status === "error") body = loadError(entry, "Previous meetings couldn't be loaded");
    else if (!entry.value.length) body = '<p class="scout-status">PlayMFL shows no previous meetings between these squads.</p>';
    else {
      const state = filterFor(key);
      const page = Math.min(state.page, Math.ceil(entry.value.length / scoutMatchCount) - 1);
      state.page = page;
      const start = page * scoutMatchCount;
      const reports = scoutReports(entry.value.slice(start, start + scoutMatchCount));
      const rows = scoutRows(entry.value, reports?.value);
      const visible = rows.slice(start, start + scoutMatchCount);
      const wins = rows.filter(row => row.outcome === "Win").length;
      const draws = rows.filter(row => row.outcome === "Draw").length;
      const losses = rows.length - wins - draws;
      const options = { includeOpponentOvr: true };
      body = `<p class="heading-meta">${esc(fixture[ownSide].name)} · ${wins} W · ${draws} D · ${losses} L</p>
        ${scoutMatchTable(visible, "head-to-head-matches", "Previous meetings", options)}
        ${scoutReportStatus(visible, reports, options)}
        ${pagination(rows.length, page, key, scoutMatchCount)}`;
    }
  }
  return `<section class="scout-section scout-meetings" aria-label="Head-to-head results">${body}</section>`;
}

function scoutMatchTable(rows, id, label, { includeOpponentOvr = false } = {}) {
  return `<div class="table-scroll" id="${id}" role="region" tabindex="0" aria-label="${label}">
      <table class="data-table scout-match-table"><thead><tr>
        <th scope="col">Opponent</th><th scope="col">Result</th><th scope="col">Formation</th>
        <th scope="col" class="stat-col">${includeOpponentOvr ? "Our XI OVR" : "XI OVR"}</th>
        ${includeOpponentOvr ? '<th scope="col" class="stat-col" title="Combined starting player OVRs at kickoff">Opponent XI OVR</th>' : ""}
        <th scope="col" class="stat-col">xG for / against</th>
        <th scope="col" class="stat-col" title="Share of total passes">Poss. (est.)</th>
      </tr></thead><tbody>${rows.map(row => `<tr>
        <th scope="row">${esc(row.opponent)}<small>${formatDate(row.date)} · ${row.home ? "Home" : "Away"}
          ${row.competition ? " · " + esc(row.competition) : ""}</small></th>
        <td>${scoutResult(row.outcome)} <strong class="number">${row.goalsFor}–${row.goalsAgainst}</strong>${row.status === "FORFEITED" ? "<small>Forfeit</small>" : ""}</td>
        <td>${esc(formationLabel(row.team?.formation))}${row.rival?.formation ? `<small>vs ${esc(formationLabel(row.rival.formation))}</small>` : ""}</td>
        <td class="stat-col">${showNumber(row.team?.overall)}</td>
        ${includeOpponentOvr ? `<td class="stat-col">${showNumber(row.rival?.overall)}</td>` : ""}
        <td class="stat-col">${scoutXg(row.team?.xG)} / ${scoutXg(row.rival?.xG)}</td>
        <td class="stat-col">${row.team?.possession == null ? "—" : percentFormat.format(row.team.possession / 100)}</td>
      </tr>`).join("")}</tbody></table>
    </div>`;
}

function scoutFormationUsage(rows) {
  const groups = new Map();
  for (const row of rows) {
    const formation = row.team?.formation;
    if (!formation) continue;
    if (!groups.has(formation)) groups.set(formation, { Win: 0, Draw: 0, Loss: 0, count: 0 });
    const group = groups.get(formation);
    group[row.outcome]++;
    group.count++;
  }
  if (!groups.size) return "";
  const ranked = [...groups].sort(([, a], [, b]) => b.count - a.count);
  const observed = ranked.reduce((total, [, group]) => total + group.count, 0);
  return `<section class="scout-section"><h4>Formation usage</h4>
    <p class="heading-meta">${observed} of ${rows.length} matches with a recorded formation</p>
    <ul class="scout-formation-list">${ranked.map(([formation, group]) => `<li>
      <strong>${esc(formationLabel(formation))}</strong><span>${group.count} ${group.count === 1 ? "match" : "matches"}</span>
      <span class="number" aria-label="${group.Win} wins, ${group.Draw} draws, ${group.Loss} losses">${group.Win}–${group.Draw}–${group.Loss} W–D–L</span>
    </li>`).join("")}</ul></section>`;
}

function scoutStartingXI(rows) {
  const played = rows.filter(row => row.team?.lineup?.length);
  const latest = played[0];
  if (!latest) return "";
  const { lineup, formation, overall } = latest.team;
  const starts = new Map();
  for (const row of played) {
    for (const id of new Set(row.team.lineup.map(person => person.id))) starts.set(id, (starts.get(id) ?? 0) + 1);
  }
  const positions = formation ? resource("formation-positions", formationPositions).value?.[formation] : null;
  const slots = new Map(Array.isArray(positions) ? positions.filter(position => position && Number.isInteger(position.index))
    .map(position => [position.index, position]) : []);
  const dots = lineup.map(person => {
    const slot = slots.get(person.index);
    if (!slot || ![slot.x, slot.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) return "";
    return `<span title="${esc(person.name)}" style="--pitch-x:${10 + slot.x * 80}%;--pitch-y:${7 + slot.y * 86}%">${person.index + 1}</span>`;
  }).join("");
  return `<section class="scout-section">${lineup.length === 11 ? "" : "<h4>Last recorded starters</h4>"}
    <div class="scout-lineup-heading heading-meta">
      <span>${esc(formationLabel(formation))} · vs ${esc(latest.opponent)} · ${formatDate(latest.date)}</span>
      <span>Total XI OVR <strong class="number">${showNumber(overall)}</strong></span>
    </div>
    <div class="scout-lineup">
      ${dots ? `<figure class="scout-pitch"><div aria-hidden="true">${dots}</div><figcaption>Kickoff positions</figcaption></figure>` : ""}
      <div class="table-scroll" id="opponent-starting-lineup" role="region" tabindex="0" aria-label="Opponent starting lineup">
        <table class="data-table scout-xi-table"><thead><tr><th scope="col">Player</th><th scope="col">Role</th>
          <th scope="col" class="stat-col">Kickoff OVR</th><th scope="col" class="stat-col" title="Recorded starts in the matches shown">Starts</th></tr></thead>
        <tbody>${lineup.map(person => `<tr><th scope="row"><span class="scout-slot">${person.index + 1}</span>
          <a class="inline-link" href="#/players/${person.id}">${esc(person.name)}</a></th>
          <td>${esc(slots.get(person.index)?.position || person.position || "—")}</td>
          <td class="stat-col">${playerOvr(person.overall)}</td><td class="stat-col">${starts.get(person.id)}</td></tr>`).join("")}</tbody></table>
      </div>
    </div></section>`;
}

function scoutSummary(rows, standing) {
  const rated = rows.filter(row => Number.isFinite(row.team?.xG) && Number.isFinite(row.rival?.xG));
  const average = side => rated.length ? rated.reduce((total, row) => total + row[side].xG, 0) / rated.length : null;
  return `<div class="scout-summary">
    <div><span>Recent form</span><div class="scout-form">${rows.map(row => scoutResult(row.outcome)).join("") || "—"}</div></div>
    <div><span>Average xG for / against</span><strong class="number">${scoutXg(average("team"))} / ${scoutXg(average("rival"))}</strong>
      ${rated.length && rated.length < rows.length ? `<span>${rated.length} of ${rows.length} matches</span>` : ""}</div>
    ${standing ? `<div><span>${esc(standing.name)}</span><strong class="number">${standing.rank} of ${standing.teams}${standing.points === null ? "" : " · " + standing.points + " pts"}</strong></div>` : ""}
  </div>`;
}

function scoutDisclosure(id, label, content) {
  return `<details class="scout-detail" id="${id}">
    <summary id="${id}-summary">${esc(label)}</summary><div class="scout-detail-content">${content}</div>
  </details>`;
}

function scoutPlanPlayers(plan, matchId) {
  if (!plan.opponent) return { highlights: '<p class="scout-status">An opponent starting XI is unavailable for these matches.</p>', comparison: "" };
  const best = plan.matchups.reduce((edge, item) => item.gap > 0 && (!edge || item.gap > edge.gap) ? item : edge, null);
  const highlights = `<div class="scout-plan-matchups">
    ${plan.weaknesses.length ? `<p class="scout-plan-weakness"><span>Lowest-rated outfield starters</span>
      <strong>${plan.weaknesses.map(person => `${esc(person.name)} · ${esc(person.position)} · ${playerOvr(person.overall, true)}`).join(" / ")}</strong></p>` : ""}
    ${best ? `<p class="scout-plan-edge"><strong>${esc(best.channel)}</strong> is your clearest ${best.metric.toLowerCase()} edge.
      ${esc(best.starter.player.name)} is ${showNumber(best.gap)} points ahead of ${esc(best.rival.name)}.</p>` : ""}</div>`;
  const table = plan.matchups.length ? `<div class="table-scroll" tabindex="0" role="region" aria-label="Squad matchup comparison">
      <table class="data-table scout-match-table"><thead><tr><th scope="col">Area</th><th scope="col">Your player</th>
        <th scope="col">Opponent</th><th scope="col" class="stat-col">Rating gap</th></tr></thead>
      <tbody>${plan.matchups.map(item => `<tr>
        <th scope="row">${esc(item.channel)}</th>
        <td><a class="inline-link" href="#/players/${esc(item.starter.player.id)}">${esc(item.starter.player.name)}</a>
          <small>${esc(item.starter.position)} · ${item.metric === "OVR" ? playerOvr(item.ours, true) : `${esc(item.metric)} ${showNumber(item.ours)}`}</small></td>
        <td><a class="inline-link" href="#/players/${esc(item.rival.id)}">${esc(item.rival.name)}</a>
          <small>${esc(item.rival.position)} · ${item.metric === "OVR" ? playerOvr(item.theirs, true) : `${esc(item.metric)} ${showNumber(item.theirs)}`}${Number.isFinite(item.rival.attributes?.defense) ? " · DEF " + showNumber(item.rival.attributes.defense) : ""}</small></td>
        <td class="stat-col">${showGain(item.gap)}</td></tr>`).join("")}</tbody></table></div>` :
      '<p class="scout-status">There aren’t enough recorded positions and ratings for a direct player matchup.</p>';
  const comparison = scoutDisclosure("scout-matchups-" + matchId, "Squad matchups", `
    <p class="heading-meta">Your current ratings against their XI at kickoff on ${formatDate(plan.opponent.date)}${plan.opponent.fromMeeting ? " · Head-to-head" : ""}.</p>${table}`);
  return { highlights: best || plan.weaknesses.length ? highlights : "", comparison };
}

function scoutMatchPlan(match, clubId, recentRows, meetingEntry, dependencies) {
  const squad = resource("club-roster:" + clubId, () => clubPlayers(clubId), clubMatchRefreshMs);
  const formations = resource("formation-positions", formationPositions);
  const saved = resource("scout-matrix-history", readFormationMatrix, clubMatchRefreshMs);
  const meetings = (meetingEntry?.value ?? []).slice(0, scoutMatchCount);
  const reports = scoutReports(meetings);
  const panel = content => `<section class="scout-section scout-plan">${content}</section>`;
  if ([squad, formations, saved, meetingEntry, reports, ...dependencies].some(entry => entry?.status === "loading")) {
    return panel('<p class="scout-status" role="status">Checking formation history and squad fit…</p>');
  }
  if (squad.status === "error") return panel(loadError(squad, "Squad couldn't be loaded"));
  if (formations.status === "error") return panel(loadError(formations, "Formation positions couldn't be loaded"));
  const plan = buildMatchPlan({
    definitions: formations.value, squad: squad.value, matrixRows: saved.value ?? [],
    recent: recentRows, meetings: scoutRows(meetings, reports?.value), kickoff: match.date,
  });
  const current = plan.lineup;
  const outlook = plan.outlook;
  const evidence = saved.status === "error"
    ? `<p class="scout-status">Formation Matrix couldn’t be loaded. <button class="text-button" type="button" data-action="retry" data-key="${saved.key}">Retry matrix history</button></p>`
    : plan.matrixCount
      ? `<p class="heading-meta">All Clubs matrix · ${showNumber(plan.matrixCount)} ${plan.matrixCount === 1 ? "match" : "matches"}${plan.engine ? " · Engine " + esc(plan.engine) : ""}</p>`
      : `<p class="heading-meta">No eligible matches in the All Clubs matrix. <a class="inline-link" href="./results/#matrix">Open Counter matrix</a></p>`;
  const comparison = plan.pick ? scoutDisclosure("scout-formations-" + match.id, "Formation comparison", `<div class="table-scroll" tabindex="0" role="region" aria-label="Formation recommendation evidence">
    <table class="data-table scout-match-table"><thead><tr><th scope="col">Formation</th><th scope="col" class="stat-col">Matrix matches</th>
      <th scope="col" class="stat-col">Head-to-head</th><th scope="col" class="stat-col">Opponent recent</th><th scope="col" class="stat-col">XI OVR</th>
      <th scope="col" class="stat-col">xG score</th></tr></thead><tbody>${plan.candidates.map(candidate => `<tr>
        <th scope="row">${esc(formationLabel(candidate.code))}
          <small>${candidate.matching} ${candidate.matching === 1 ? "match" : "matches"} against their observed shapes</small></th>
        <td class="stat-col">${candidate.counts.matrix}</td><td class="stat-col">${candidate.counts.meetings}</td>
        <td class="stat-col">${candidate.counts.recent}</td><td class="stat-col">${showNumber(candidate.total)}</td>
        <td class="stat-col">${scoutXg(candidate.score)}</td></tr>`).join("")}</tbody></table></div>`) : "";
  const players = scoutPlanPlayers(plan, match.id);
  const details = comparison + players.comparison;
  return panel(`<div class="scout-plan-overview">
    <div><span>${plan.pick ? "Suggested formation" : "Squad fit"}</span>
      <strong>${current?.count ? esc(formationLabel(current.code)) : "—"}</strong>
      <small>${current?.count === 11 ? showNumber(current.total) + " XI OVR" : (current?.count ?? 0) + " of 11 listed positions filled"}</small></div>
    <div><span>Opponent’s most-used formation</span>
      <strong>${outlook.best ? esc(formationLabel(outlook.best.code)) : "—"}</strong>
      <small>${outlook.best ? outlook.best.count + " of " + outlook.count + " recorded · " + outlook.source : "Formation evidence unavailable"}</small></div>
  </div>
  ${evidence}
  ${plan.pick ? "" : `<p class="scout-status">${plan.evidenceCount ? "The formations with match evidence need players in positions your squad can’t currently cover." :
    "There isn’t enough match evidence for a formation recommendation yet."}</p>`}
  ${players.highlights}
  ${details ? `<div class="scout-plan-details">${details}</div>` : ""}`);
}

function scoutHistory(squadId, paced = false) {
  return resource("scout-history:" + squadId, () => opponentRecentMatches(squadId, paced), clubMatchRefreshMs);
}

function recentCompetitiveFixtures(history, match) {
  return (history.value ?? []).filter(previous => previous.id !== match.id && (!match.date || previous.date < match.date));
}

function fixtureXpHistory(side) {
  const clubId = side?.club?.id;
  if (clubId) return resource("club-xp-history:" + clubId, () => clubRecentCompetitiveMatches(clubId), clubMatchRefreshMs);
  return side?.squadId ? scoutHistory(side.squadId, true) : null;
}

function fixtureMatchXp(match, ownSide, opponent) {
  const note = (content, warning = false) => `<section class="fixture-xp${warning ? " is-warning" : ""}" aria-label="Match XP estimate">
    <h3>Match XP</h3>${content}</section>`;
  const unavailable = (message, entry) => note(`<p>${message}${entry ? `
    <button class="text-button" type="button" data-action="retry" data-key="${esc(entry.key)}">Try again</button>` : ""}</p>`);
  const own = match[ownSide];
  if (!(own?.club || own?.squadId) || !(opponent?.club || opponent?.squadId)) return unavailable("Waiting for both squads to be confirmed.");
  const histories = [fixtureXpHistory(own), fixtureXpHistory(opponent)];
  const historyError = histories.find(entry => entry.status === "error");
  if (historyError) return unavailable("The latest competitive matches couldn't be loaded.", historyError);
  const pending = note('<p role="status">Checking both squads’ last starting XIs…</p>');
  if (histories.some(entry => entry.status === "loading")) return pending;
  const lastMatches = histories.map(history => recentCompetitiveFixtures(history, match)[0]);
  if (lastMatches.some(previous => !previous)) return unavailable("One or both squads have no recent competitive match before kickoff.");

  const totals = lastMatches.map(previous => resource("match-xi-overalls:" + previous.id,
    () => matchStartingOveralls(previous.id), clubMatchRefreshMs));
  const totalsError = totals.find(entry => entry.status === "error");
  if (totalsError) return unavailable("A starting XI couldn't be loaded.", totalsError);
  if (totals.some(entry => entry.status === "loading")) return pending;
  const lineupTotals = totals.map((entry, index) => entry.value[lastMatches[index].side]);
  const incomplete = lineupTotals.findIndex(total => !Number.isFinite(total));
  if (incomplete !== -1) return unavailable("PlayMFL has an incomplete starting XI for one of the squads’ last matches.", totals[incomplete]);

  const [ourAverage, opponentAverage] = lineupTotals.map(total => total / 11);
  const { gap, loss, maximumLoss } = matchXpLoss(ourAverage, opponentAverage);
  const lossLabel = loss === maximumLoss ? percentFormat.format(loss) : `${percentFormat.format(loss)}–${percentFormat.format(maximumLoss)}`;
  const suggestLower = gap > matchXpTargetGap;
  const lowerRating = Math.floor(opponentAverage + matchXpTargetGap);
  const averages = [ourAverage, opponentAverage].map(average => averageOvrFormat.format(average));
  return note(`<p class="fixture-xp-ratings">
    <span title="Played ${formatDate(lastMatches[0].date)}">Our last XI average <strong class="number">${averages[0]} OVR</strong></span>
    <span title="Played ${formatDate(lastMatches[1].date)}">Opponent’s last XI average <strong class="number">${averages[1]} OVR</strong></span>
  </p><p>Estimated matchup loss for a ${averages[0]} OVR starter is ${lossLabel} of match XP.${suggestLower
    ? ` Consider lower-rated starters around ${lowerRating} OVR or below.` : ""}</p>`, suggestLower);
}

function scoutMeetingHistory(match, ownSide) {
  if (!match.home.squadId || !match.away.squadId) return null;
  return resource("scout-meetings:" + match.id + ":" + ownSide + ":" + (match.date ?? ""),
    () => headToHeadMatches(match, ownSide), clubMatchRefreshMs);
}

function scoutTabContent(tab, match, opponent, ownSide, clubId) {
  if (tab === "meetings") return headToHeadPanel(match, ownSide, scoutMeetingHistory(match, ownSide));
  const history = scoutHistory(opponent.squadId);
  const recent = recentCompetitiveFixtures(history, match).slice(0, scoutMatchCount);
  const reports = scoutReports(recent);
  const rows = scoutRows(recent, reports?.value);
  const historyError = history.status === "error" ? loadError(history, "Opponent history couldn't be loaded") : "";
  if (tab === "plan") {
    const opponentId = opponent.club?.id;
    const standings = opponentId ? resource("scout-standings:" + opponentId, () => opponentStandings(opponentId), clubMatchRefreshMs) : null;
    const standing = standings?.value?.find(table => table.id === match.competitionId) ?? standings?.value?.find(table => table.type === "LEAGUE");
    const standingsError = standings?.status === "error" ? `<p class="scout-status">Standings are unavailable.
      <button class="text-button" type="button" data-action="retry" data-key="${standings.key}">Retry standings</button></p>` : "";
    const plan = scoutMatchPlan(match, clubId, rows, scoutMeetingHistory(match, ownSide), [history, reports]);
    return plan + scoutSummary(rows, standing) + standingsError + historyError;
  }
  if (historyError) return historyError;
  if (history.status === "loading") return loading("Loading opponent history", 2);
  if (!rows.length) return '<p class="scout-status">MFL has no completed competitive matches for this squad before kickoff.</p>';
  const status = scoutReportStatus(rows, reports);
  if (tab === "lineup") {
    const lineup = scoutStartingXI(rows);
    return (lineup || (reports?.status === "loading" ? "" : '<p class="scout-status">MFL has no recorded starting XI for these matches.</p>')) + status;
  }
  return `<section class="scout-section">${scoutMatchTable(rows, "opponent-recent-matches", "Opponent recent competitive matches")}${status}</section>`
    + scoutFormationUsage(rows);
}

function fixtureScouting(match, opponent, ownSide, clubId) {
  if (!opponent?.squadId) return notice("Opponent scouting unavailable", "MFL has yet to confirm the opponent squad.");
  const scope = "scout-tabs:" + clubId + ":" + match.id;
  const active = filterFor(scope).scoutingTab ?? "plan";
  const tabId = key => `scout-tab-${match.id}-${key}`;
  return `<div class="scout-tabs" role="tablist" aria-label="Scouting sections for ${esc(opponent.name)}">
    ${scoutTabs.map(([key, label]) => `<button type="button" role="tab" id="${tabId(key)}" aria-selected="${active === key}"
      tabindex="${active === key ? "0" : "-1"}" aria-controls="${tabId(key)}-panel" data-action="scout-tab" data-scope="${scope}" data-tab="${key}">${label}</button>`).join("")}
  </div>
  ${scoutTabs.map(([key]) => `<section class="scout-tab-panel" role="tabpanel" id="${tabId(key)}-panel"
    aria-labelledby="${tabId(key)}"${active === key ? ' tabindex="0"' : " hidden"}>
    ${active === key ? scoutTabContent(key, match, opponent, ownSide, clubId) : ""}</section>`).join("")}`;
}

function clubMatchCard(match, clubId, upcoming, squadIds, expanded) {
  const live = match.status === "LIVE";
  const label = upcoming ? (live ? "Live" : "Scheduled") : matchOutcome(match, clubId);
  const date = match.date ? `<time datetime="${new Date(match.date).toISOString()}">${kickoffDate.format(match.date)}</time>` : "Date to be confirmed";
  const middle = upcoming && !live
    ? `<span class="club-kickoff">${match.date ? kickoffTime.format(match.date) : "TBC"}</span>`
    : `<strong class="club-match-score">${matchScore(match)}</strong>`;
  const ownSide = upcoming ? fixtureClubSide(match, clubId, squadIds) : "";
  const opponent = ownSide ? match[ownSide === "home" ? "away" : "home"] : null;
  const xp = upcoming && !live && match.earnsMatchXp ? fixtureMatchXp(match, ownSide, opponent) : "";
  const scout = upcoming ? `<div class="fixture-scout">
    <button class="scout-toggle" type="button" id="scout-toggle-${match.id}" data-action="scout-fixture" data-id="${match.id}" data-club="${clubId}"
      aria-expanded="${expanded}" aria-controls="scout-panel-${match.id}">
      <span>Opponent scouting${opponent?.club ? ` <span class="scout-opponent-name">· ${esc(opponent.name)}</span>` : ""}</span>${icon("expand_more")}
    </button>
    <div class="scout-content" id="scout-panel-${match.id}"${expanded ? "" : " hidden"}>${expanded ? fixtureScouting(match, opponent, ownSide, clubId) : ""}</div>
  </div>` : "";
  return `<li class="club-match-card${upcoming ? " is-fixture" : ""}">
    <div class="club-match-meta">
      <div>${date}${match.competition ? `<span>${esc(match.competition)}</span>` : ""}</div>
      ${label ? `<span class="match-outcome" data-outcome="${esc(label.toLowerCase())}">${esc(label)}</span>` : ""}
    </div>
    <div class="club-match-scoreline">${matchSide(match.home, "Home")}${middle}${matchSide(match.away, "Away")}</div>
    ${upcoming ? xp + scout : matchStatTable(match)}
  </li>`;
}

function clubMatchPanel(id, view, detail) {
  const upcoming = view === "schedule";
  const title = clubSections[view];
  const description = upcoming
    ? "Kickoff times are shown in your local time."
    : "XI OVR is the starting lineup’s total rating at kickoff. Possession is estimated from each team’s share of total passes.";
  const heading = `<div class="panel-heading"><div><h2>${title}</h2><p class="heading-meta">${description}</p></div></div>`;
  let body;
  if (detail.status === "error") {
    body = loadError(detail, "Club details couldn't be loaded");
  } else if (detail.status === "loading") {
    body = loading("Loading club details");
  } else {
    const scope = "club-" + view + ":" + id;
    const entry = resource(scope, () => upcoming ? clubMatches(detail.value.squadIds, true) : clubHistoryPage(detail.value.squadIds),
      !upcoming && filterFor(scope).page > 0 ? Infinity : clubMatchRefreshMs);
    const matches = upcoming ? entry.value : entry.value?.matches;
    if (entry.status === "error") body = loadError(entry, upcoming ? "Schedule couldn't be loaded" : "Results couldn't be loaded");
    else if (entry.status === "loading") body = loading(upcoming ? "Loading upcoming matches" : "Loading results");
    else if (!matches.length && !entry.value.more) {
      body = upcoming
        ? notice("No upcoming matches", "MFL has no fixtures scheduled for this club.", { symbol: "calendar_month" })
        : notice("No match results", "MFL has no finished matches for this club.", { symbol: "sports_soccer" });
    } else {
      const state = filterFor(scope);
      const page = Math.min(state.page, Math.max(0, Math.ceil(matches.length / clubMatchPageSize) - 1));
      state.page = page;
      const visible = matches.slice(page * clubMatchPageSize, (page + 1) * clubMatchPageSize);
      body = `<ol class="club-match-list" tabindex="-1">${visible.map(match =>
        clubMatchCard(match, id, upcoming, detail.value.squadIds, state.scoutingMatch === match.id)).join("")}</ol>
        ${pagination(matches.length, page, scope, clubMatchPageSize)}
        ${!upcoming && entry.value.more && (page + 1) * clubMatchPageSize >= matches.length ? `<div class="table-footer">
          <span role="status">${esc(entry.pageError || "")}</span>
          <button id="earlier-club-results" class="button" type="button" data-action="earlier-club-results" data-id="${id}"${entry.loadingMore ? " disabled" : ""}>
          ${entry.loadingMore ? "Loading…" : "Load earlier matches"}</button></div>` : ""}`;
    }
  }
  return `<section class="panel club-match-panel" aria-label="${title}">${heading}${body}</section>`;
}

function coachBonuses(coach) {
  if (coach.globalBonus > 0) {
    const label = coach.specialties.includes("goalkeeping") ? "Goalkeeping XP" : "Training XP";
    return `<strong class="delta">+${percentFormat.format(coach.globalBonus / 100)}</strong> ${label}`;
  }
  const modes = [["Primary focus", coach.primaryBonus], ["Dual focus", coach.dualBonus]];
  const bonuses = modes.map(([label, bonus]) => {
    const effects = ATTRIBUTES.filter(field => bonus[field.key] > 0).map(field =>
      `<strong class="delta">+${percentFormat.format(bonus[field.key] / 100)}</strong> ${field.title}`);
    return effects.length ? `<li><span class="muted">${label}</span> ${effects.join(", ")}</li>` : "";
  }).filter(Boolean);
  return bonuses.length ? `<ul class="coach-bonuses">${bonuses.join("")}</ul>` : "Base development";
}

function clubCoachesPanel(id) {
  const entry = resource("club-coaches:" + id, () => clubTrainingCoaches(id), clubTrainingRefreshMs);
  let body;
  if (entry.status === "loading") body = loading("Loading MFL training coaches", 3);
  else if (entry.status === "error") body = loadError(entry, "Training coaches couldn't be loaded");
  else if (entry.value.status === "NOT_APPLICABLE") body = notice("Custom training unavailable", "MFL does not offer custom training for this club.");
  else if (entry.value.status === "NOT_SET_UP") body = notice("Custom training is off", "MFL uses balanced training at normal intensity.");
  else if (!entry.value.coaches.length) body = notice("No active coaches listed", "MFL has no active coach contracts for this club.");
  else {
    const tiers = ["ELITE", "STANDARD", "BASIC"];
    const coaches = [...entry.value.coaches].sort((a, b) => tiers.indexOf(a.tier) - tiers.indexOf(b.tier) || a.name.localeCompare(b.name));
    body = `<div class="table-scroll" tabindex="0" aria-label="MFL training coaches">
      <table class="data-table club-coaches-table">
        <caption class="visually-hidden">Active MFL coach contracts and their available XP bonuses</caption>
        <thead><tr><th scope="col">Coach</th><th scope="col">Tier</th><th scope="col">Specialties</th><th scope="col">Available XP boost</th></tr></thead>
        <tbody>${coaches.map(coach => {
          const specialties = coach.specialties.map(key => ATTRIBUTES.find(field => field.key === key)?.title || readable(key));
          const tierStyle = coach.tier === "ELITE" ? "elite" : coach.tier === "STANDARD" ? "high" : "";
          return `<tr><th scope="row">${esc(coach.name)}</th><td><span class="rating ${tierStyle}">${readable(coach.tier)}</span></td>
            <td>${esc(specialties.join(" · ") || "Balanced")}</td><td>${coachBonuses(coach)}</td></tr>`;
        }).join("")}</tbody>
      </table></div>`;
  }
  return `<section class="panel" aria-labelledby="club-coaches-title">
    <div class="panel-heading"><div><h2 id="club-coaches-title">Training coaches</h2>
      <p class="heading-meta">Active coach contracts. MFL keeps group assignments and selected focus private.</p></div>
      <a class="button" href="https://app.playmfl.com/clubs/${id}" target="_blank" rel="noopener noreferrer">View club on MFL</a>
    </div>${body}</section>`;
}

function clubProgressionPanel(id) {
  const scope = "club-training-progression:" + id;
  const entry = resource(scope, () => clubProgressionHistories(id), clubTrainingRefreshMs);
  const state = filterFor(scope);
  const days = state.days ?? String(PROGRESSION_WINDOW_DAYS);
  const source = state.source ?? "TRAINING";
  const direction = state.direction ?? "descending";
  const heading = `<div class="panel-heading"><div><h2 id="club-progression-title">Squad progression</h2>
    ${entry.value?.length ? `<p class="heading-meta">${showNumber(entry.value.length)} players · Rating points gained</p>` : ""}</div>
    ${entry.value?.length ? `<div class="filters">
      ${selectBox("training-period", "Progression period", [["7", "Last 7 days"], [String(PROGRESSION_WINDOW_DAYS), progressionWindowLabel]], days, scope, "days")}
      ${selectBox("training-source", "Progression source", [["TRAINING", "Training"], ["MATCH", "Match"], ["", "All sources"]], source, scope, "source")}
      ${selectBox("training-sort", "Sort by rating gain", gainFields.map(field => [field.key, "Sort by " + field.short]), state.field, scope, "field")}
    </div>` : ""}</div>`;
  let body;
  if (entry.status === "loading") body = loading("Loading the squad's progression history");
  else if (entry.status === "error") body = loadError(entry, "Squad progression couldn't be loaded");
  else if (!entry.value.length) body = notice("No players found", "MFL lists no players in this club’s squad.", { symbol: "groups" });
  else {
    const rows = entry.value.map(({ person, events }) => ({
      person, gains: clubPlayerGains(events, person.contractCreatedAt, Number(days), entry.loadedAt, source),
    }));
    rows.sort((a, b) => {
      const first = a.gains?.[state.field];
      const second = b.gains?.[state.field];
      const missing = Number(first == null) - Number(second == null);
      const difference = (first ?? 0) - (second ?? 0);
      return missing || (direction === "ascending" ? difference : -difference) || sortByRating(a.person, b.person);
    });
    body = `<div class="table-scroll" tabindex="0" aria-label="Squad rating gains">
      <table class="data-table club-progression-table">
        <caption class="visually-hidden">Rating points gained by the current squad in the selected period and source</caption>
        <thead><tr><th scope="col" class="training-player-col">Player</th>
          ${gainFields.map(field => `<th scope="col" class="stat-col"${field.key === state.field ? ` aria-sort="${direction}"` : ""}>
            <button id="training-sort-${field.key}" class="column-sort-button" type="button" data-action="sort-training"
              data-scope="${scope}" data-field="${field.key}" aria-label="Sort by ${field.title} gains">Δ ${field.short}</button>
            <span class="column-sort-indicator" aria-hidden="true"></span></th>`).join("")}
        </tr></thead>
        <tbody>${rows.map(({ person, gains }) => `<tr><td class="training-player-col">${playerName(person)}</td>
          ${gains ? gainFields.map(field => `<td class="stat-col">${showGain(gains[field.key] ?? null)}</td>`).join("") :
            `<td colspan="${gainFields.length}" class="muted">History unavailable</td>`}</tr>`).join("")}</tbody>
      </table></div>
      <div class="training-note"><p>For recent signings, gains start at the current contract’s recorded date when available.</p>
        ${rows.some(row => !row.gains) ? `<button class="button" type="button" data-action="retry" data-key="${scope}">Retry histories</button>` : ""}
      </div>`;
  }
  return `<section class="panel" aria-labelledby="club-progression-title">${heading}${body}</section>`;
}

function renderClub(id, view) {
  const savedTeams = walletAddress ? walletClubResource().value ?? [] : [];
  const known = savedTeams.find(team => team.id === id);
  const detail = known && (view === "squad" || view === "training" || known.squadIds.length)
    ? { status: "ready", value: known } : resource("club:" + id, () => club(id), agencyRefreshMs);
  const team = detail.value || known;
  const title = team?.name || "Club " + id;
  const options = savedTeams.map(team => [team.id, team.name]).sort((a, b) => a[1].localeCompare(b[1]));
  if (options.length && !known) options.unshift([id, title]);
  const switcher = options.length ? selectBox("club-switcher", "Switch club", options, id) : "";
  const hero = breadcrumb("Clubs", "#/clubs", title, switcher) + `<section class="hero profile-hero profile-club ${team ? "has-portrait" : ""}">
    <div class="hero-content"><h1>${esc(title)}</h1>
      ${team ? `<p>${[locationName(team), clubCompetition(team)].filter(Boolean).map(esc).join(" · ")}</p>` : ""}
    </div>
    ${team ? `<div class="profile-picture">${clubMark(team)}</div>` : ""}
  </section>`;
  const header = hero + clubNavigation(id, view);
  if (view === "training") {
    if (detail.status === "ready") return header + clubCoachesPanel(id) + clubProgressionPanel(id);
    const body = detail.status === "error" ? loadError(detail, "Club details couldn't be loaded") : loading("Loading club details");
    return header + `<section class="panel">${body}</section>`;
  }
  if (view !== "squad") return header + clubMatchPanel(id, view, detail);
  const roster = resource("club-roster:" + id, () => clubPlayers(id), agencyRefreshMs);
  return header + (detail.status === "error" ? `<div class="panel section-gap">${loadError(detail, "Club details couldn't be loaded")}</div>` : "") +
    `<div class="club-roster">${roster.status === "ready" ? playerList(roster.value, "club-" + id, "Club squad", "MFL lists no players in this club’s squad.",
      { sortableColumns: true, estimateTrainingXp: team?.type !== "Arena", size: clubSquadPageSize }) :
      `<section class="panel">${roster.status === "loading" ? loading("Loading club squad") : loadError(roster, "Squad couldn't be loaded")}</section>`}
    </div>`;
}

function playerHint(id) {
  const currentRoster = resources.get("wallet-players:" + walletAddress)?.value;
  if (currentRoster) {
    const match = currentRoster.find(person => person.id === id);
    if (match) return match;
  }
  for (const [key, entry] of resources) {
    if (!key.startsWith("club-roster:")) continue;
    const match = entry.value?.find(person => person.id === id);
    if (match) return match;
  }
  return null;
}

function profileHero(person) {
  const label = person.retirement === 0 ? "Retired" : person.nationality;
  return `<section class="hero profile-hero has-portrait">
    <div class="hero-content">
      <h1>${esc(person.name)}</h1>
      <div class="profile-meta">${playerOvr(person.overall, true)}${positions(person)}
        ${label ? `<span>${esc(label)}</span>` : ""}<span class="wallet-id">#${person.id}</span>
        <a class="text-button hero-link" href="https://app.playmfl.com/players/${person.id}" target="_blank" rel="noopener noreferrer">View on PlayMFL</a>
        <a class="text-button hero-link" href="#/marketplace/${person.id}">Listing prices</a>
      </div>
    </div><div class="profile-picture">${portrait(person)}</div>
  </section>`;
}

function attributesPanel(person) {
  const stats = ATTRIBUTES.filter(field => person.attributes[field.key] !== null);
  const heightInches = Math.round((person.height ?? 0) / 2.54);
  const facts = [
    ["Age", person.age === null ? "" : person.age + " years"],
    ["Height", heightInches > 0 ? `${Math.floor(heightInches / 12)} ft ${heightInches % 12} in` : ""],
    ["Preferred foot", person.foot],
    ["Nationality", person.nationality],
    ["Agent", person.agentName],
    ["Retirement", person.retirement === 0 ? "Retired" : person.retirement ? "In " + person.retirement + (person.retirement === 1 ? " season" : " seasons") : ""],
  ].filter(([, value]) => value);
  return `<section class="panel" aria-label="Player attributes">
    <div class="panel-heading"><h2>Attributes</h2></div>
    <div class="attr-list">${stats.map(field => {
      const value = person.attributes[field.key];
      return `<div class="attr-row"><strong title="${field.title}">${field.short}</strong>
        <div aria-hidden="true" class="bar-track"><span class="bar-fill" style="--bar-width:${Math.max(0, Math.min(100, value))}%"></span></div>
        <strong class="number">${showNumber(value)}</strong></div>`;
    }).join("")}</div>
    ${facts.length || person.club ? `<ul class="profile-facts">
      ${facts.map(([label, value]) => `<li><span>${label}</span><strong>${esc(value)}</strong></li>`).join("")}
      ${person.club ? `<li><span>Current club</span><a class="inline-link" href="#/clubs/${person.club.id}">${esc(person.club.name)}</a></li>` : ""}
    </ul>` : ""}
  </section>`;
}

function ovrPoints(events) {
  return events.flatMap(event => {
    const value = number(event.values.overall);
    return value === null ? [] : [{ date: event.date, value }];
  });
}

function describeEvent(event) {
  const stats = gainFields.flatMap(field => {
    const value = number(event.values[field.key]);
    if (value === null) return [];
    return [field.key === "overall" ? playerOvr(value, true) : `${esc(field.short)} ${showNumber(value)}`];
  });
  const age = number(event.values.age);
  if (age !== null && event.reason !== "INITIAL") stats.push("Age " + age);
  return stats.join(" · ");
}

function historyPanel(entry) {
  let contents;
  if (entry.status === "loading") contents = loading("Loading progression history", 4);
  else if (entry.status === "error") contents = loadError(entry, "Progression history couldn't be loaded");
  else if (!entry.value.length) contents = notice("No history recorded", "MFL hasn’t recorded any progression updates for this player.", { symbol: "show_chart" });
  else {
    const history = entry.value;
    const points = ovrPoints(history);
    const improvement = points.length > 1 ? points.at(-1).value - points[0].value : null;
    contents = (points.length ? `<div class="chart-shell">
      <canvas role="img" aria-label="Overall rating over ${points.length} recorded dates" data-points="${esc(JSON.stringify(points))}"></canvas>
    </div><p class="chart-note">${points.length === 1 ? "One overall rating recorded." : `<strong>${showGain(improvement)} OVR</strong> across ${showNumber(points.length)} recorded overall ratings.`}</p>` : "") +
    `<details class="timeline"><summary>View ${showNumber(history.length)} history events</summary>
      <ol>${[...history].reverse().map(event => `<li>
        <time datetime="${new Date(event.date).toISOString()}">${formatDate(event.date)}</time>
        <span>${esc(event.reason === "INITIAL" ? "Entered MFL" : readable(event.reason) || "Update")}</span>
        <strong>${describeEvent(event)}</strong>
      </li>`).join("")}</ol>
    </details>`;
  }
  return `<section class="panel" aria-label="Career progression">
    <div class="panel-heading"><div><h2>Career progression</h2><p class="heading-meta">Overall rating and recorded attribute changes</p></div></div>
    ${contents}
  </section>`;
}

function matchesPanel(entry, id) {
  const rows = entry.value?.rows || [];
  const heading = `<div class="panel-heading"><div><h2>Career match stats</h2>
    <p class="heading-meta">${rows.length ? (entry.value.cursor ? showNumber(rows.length) + " matches loaded" : showNumber(rows.length) + " recorded matches") : "Match history and results"}</p>
  </div></div>`;
  if (entry.status !== "ready") return `<section class="panel section-gap">${heading}${entry.status === "loading" ? loading("Loading match stats") : loadError(entry, "Match stats couldn't be loaded")}</section>`;
  if (!rows.length) return `<section class="panel section-gap">${heading}${notice("No match stats", "MFL has no match statistics for this player.", { symbol: "sports_soccer" })}</section>`;
  const ratings = rows.map(match => match.rating).filter(value => value !== null && value > 0);
  const average = ratings.length ? (ratings.reduce((sum, value) => sum + value, 0) / ratings.length).toFixed(2) : "—";
  return `<section class="panel section-gap" aria-label="Career match stats">${heading}
    <div class="match-summary" aria-label="Totals across loaded matches">
      <div><span>Matches</span><strong>${showNumber(rows.length)}</strong></div>
      <div><span>Goals</span><strong>${showNumber(rows.reduce((sum, match) => sum + (match.goals ?? 0), 0))}</strong></div>
      <div><span>Assists</span><strong>${showNumber(rows.reduce((sum, match) => sum + (match.assists ?? 0), 0))}</strong></div>
      <div><span>Avg rating</span><strong>${average}</strong></div>
    </div>
    <div class="table-scroll" tabindex="0" aria-label="Player match history"><table class="data-table">
      <caption class="visually-hidden">Player match history</caption>
      <thead><tr><th scope="col">Date</th><th scope="col">Opponent</th><th scope="col" class="desktop-col">Competition</th><th scope="col" class="desktop-col">Position</th><th scope="col" class="stat-col desktop-col">Min</th><th scope="col" class="stat-col desktop-col">G</th><th scope="col" class="stat-col desktop-col">A</th><th scope="col" class="stat-col">Rating</th></tr></thead>
      <tbody>${rows.map(match => `<tr>
        <td>${formatDate(match.date)}</td><td>${esc(match.opponent || "—")}
          ${match.goalsFor !== null && match.goalsAgainst !== null ? `<span class="match-score">${match.goalsFor}–${match.goalsAgainst}</span>` : ""}
        </td>
        <td class="desktop-col">${esc(match.competition || "—")}</td><td class="desktop-col">${esc(match.position || "—")}</td>
        <td class="stat-col desktop-col">${showNumber(match.minutes)}</td><td class="stat-col desktop-col">${showNumber(match.goals)}</td><td class="stat-col desktop-col">${showNumber(match.assists)}</td>
        <td class="stat-col">${rating(match.rating)}</td>
      </tr>`).join("")}</tbody>
    </table></div>
    ${entry.value.cursor ? `<div class="table-footer"><span>${showNumber(MATCH_PAGE_SIZE)} matches per request</span>
      <button class="button" type="button" data-action="earlier-matches" data-id="${id}" ${entry.loadingMore ? "disabled" : ""}>${entry.loadingMore ? "Loading…" : "Load earlier matches"}</button></div>` : ""}
    ${entry.pageError ? `<p class="match-state" role="alert">${esc(entry.pageError)}</p>` : ""}
  </section>`;
}

function renderPlayer(id) {
  const detail = resource("player:" + id, () => player(id), agencyRefreshMs);
  const history = playerHistory(id);
  const matches = resource("matches:" + id, () => matchPage(id), agencyRefreshMs);
  const person = detail.value || playerHint(id);
  const top = breadcrumb("Players", "#/players", person?.name || "Player " + id);
  if (!person) return top + `<section class="panel section-gap">${detail.status === "loading" ? loading("Loading player profile") : loadError(detail, "Player couldn't be loaded")}</section>`;
  const release = canVerifyRelease(person) ? resource("first-release:" + id + ":" + person.ownedSince,
    () => packedThisSeason(person), agencyRefreshMs) : null;
  const seasons = !release || release.status === "ready"
    ? seasonsInMfl(person, initialPlayerAge(history.value), release?.value) : null;
  const points = ovrPoints(history.value || []);
  const improvement = points.length > 1 ? points.at(-1).value - points[0].value : null;
  return top + profileHero(person) +
    (detail.status === "error" ? `<div class="panel section-gap">${loadError(detail, "Updated profile couldn't be loaded")}</div>` : "") +
    `<div class="metric-grid" aria-label="Player career summary">
      ${metric("Current OVR", playerOvr(person.overall), "stars")}
      ${metric("Recorded OVR change", showGain(improvement), "trending_up")}
      ${metric("Seasons in MFL", showNumber(seasons), "calendar_month", release?.status === "error" ? "Season check unavailable. Reload to retry." : "")}
    </div>
    <div class="profile-columns">${historyPanel(history)}${attributesPanel(person)}</div>
    ${matchesPanel(matches, id)}`;
}

function listingDate(timestamp) {
  if (!timestamp) return "—";
  return `<time datetime="${new Date(timestamp).toISOString()}">${esc(listingTime.format(timestamp))}</time>`;
}

function comparablePricesPanel(entry) {
  let body;
  if (entry.status === "loading") body = '<p class="heading-meta" role="status">Checking active PlayMFL listings…</p>';
  else if (entry.status === "error") {
    body = `<p class="heading-meta" role="status">${esc(entry.error)}</p>
      <button class="button" type="button" data-action="retry" data-key="${esc(entry.key)}" aria-label="Retry comparable asking prices">Try again</button>`;
  } else if (!entry.value) {
    body = '<p class="heading-meta">Age, primary position and OVR are needed for a comparison.</p>';
  } else {
    const { position, ageMin, ageMax, overallMin, overallMax, count, median, low, high } = entry.value;
    const scope = `${position} as primary position · Ages ${ageMin}–${ageMax} · ${overallMin}–${overallMax} OVR`;
    const sample = count ? `${showNumber(count)} comparable ${count === 1 ? "player" : "players"} listed` : "No comparable active listings found";
    const range = count && (low === high ? priceFormat.format(low) : priceFormat.format(low) + " – " + priceFormat.format(high));
    body = `<p class="heading-meta">${esc(scope)}</p><p class="heading-meta" role="status">${sample}</p>
      ${count ? `<dl class="comparable-values">
        <div><dt>Median asking price</dt><dd class="listing-amount number" id="comparable-median">${esc(priceFormat.format(median))}</dd></div>
        <div><dt>Asking price range</dt><dd class="listing-amount number" id="comparable-range">${esc(range)}</dd></div>
      </dl>` : ""}`;
  }
  return `<section class="panel-heading listing-comparison" aria-labelledby="comparable-prices-heading">
    <h2 id="comparable-prices-heading">Comparable asking prices</h2>${body}
  </section>`;
}

function previousPricesPanel(profile, entry, currentId) {
  const heading = `<div class="panel-heading"><div><h2 id="previous-prices-heading" tabindex="-1">Previous listing prices</h2>
    <p class="heading-meta">Asking prices on withdrawn, expired and removed PlayMFL listings.</p></div></div>`;
  let body;
  if (entry.status === "loading") body = loading("Loading previous listing prices", 3);
  else if (entry.status === "error") body = loadError(entry, "Previous prices couldn't be loaded");
  else {
    const rows = entry.value.rows.filter(row => row.id !== currentId)
      .sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0));
    body = rows.length ? `<div class="table-scroll" role="region" aria-label="Previous listing prices" tabindex="0">
      <table class="data-table price-table"><thead><tr>
        <th scope="col">Listed on</th><th scope="col">Asking price</th><th scope="col">Status</th>
      </tr></thead><tbody>${rows.map(row => `<tr><td>${listingDate(row.createdAt)}</td>
        <td class="number"><strong>${esc(priceFormat.format(row.price))}</strong></td>
        <td>${listingStatusLabels[row.status]}</td></tr>`).join("")}</tbody></table></div>`
      : notice("No previous prices found", entry.value.cursor ? "Check earlier listings for more prices for this player." : "PlayMFL returned no previous listings for this player.");
    if (entry.value.cursor) body += `<div class="table-footer">
      <span>${showNumber(rows.length)} ${rows.length === 1 ? "price" : "prices"} loaded</span>
      <button class="button" id="earlier-prices" type="button" data-action="earlier-prices" data-id="${profile.id}" ${entry.loadingMore ? "disabled" : ""}>${entry.loadingMore ? "Loading…" : "Load earlier listings"}</button>
    </div>`;
    if (entry.pageError) body += `<p class="match-state" role="alert">${esc(entry.pageError)}</p>`;
  }
  return `<section class="panel section-gap" aria-labelledby="previous-prices-heading">${heading}${body}</section>`;
}

function priceLookupForm(id, label = "Search") {
  return `<form class="price-lookup" id="price-lookup" novalidate>
    <label for="price-player-id">Player ID</label>
    <div class="wallet-form-row">
      <input id="price-player-id" name="playerId" type="text" inputmode="numeric" autocomplete="off" spellcheck="false"
        placeholder="Enter player ID" value="${esc(priceLookup.draft ?? id)}" aria-describedby="price-lookup-error"${priceLookup.error ? ' aria-invalid="true"' : ""}>
      <button class="button primary" type="submit">${label}</button>
    </div>
    <p class="form-error" id="price-lookup-error" role="alert"${priceLookup.error ? "" : " hidden"}>${esc(priceLookup.error)}</p>
  </form>`;
}

function marketplaceHistoryId({ profile, current }) {
  return "market-history-" + profile.id + "-" + current.id;
}

function marketplacePreviousPrice(listing) {
  const result = marketplaceHistory.get(marketplaceHistoryId(listing));
  if (!result) return '<span class="muted">Checking…</span>';
  if (result.error) return `<span class="muted" title="${esc(result.error)}">Unavailable</span>`;
  if (result.price === null) return '<span class="muted">None found</span>';
  return `<a class="inline-link number" href="#/marketplace/${listing.profile.id}" title="View listing price history">${esc(priceFormat.format(result.price))}</a>`;
}

function marketplaceHistoryNotice(listings) {
  const failed = listings.filter(listing => marketplaceHistory.get(marketplaceHistoryId(listing))?.error);
  if (!failed.length) return "";
  return `<span>Previous prices couldn’t be checked for ${failed.length} ${failed.length === 1 ? "player" : "players"}.</span>
    <button class="button" type="button" data-action="retry-marketplace-history">Retry previous prices</button>`;
}

function stopMarketplaceHistory() {
  marketplaceHistoryRequest?.controller.abort();
  marketplaceHistoryRequest = null;
}

function clearMarketplaceFeed() {
  stopMarketplaceHistory();
  marketplaceHistory.clear();
  resources.delete(marketplaceFeedKey);
  resources.delete(marketplaceProgressKey);
}

function checkMarketplaceHistory(listings) {
  const key = listings.map(marketplaceHistoryId).join(",");
  if (marketplaceHistoryRequest?.key === key) return;
  stopMarketplaceHistory();
  const pending = listings.filter(listing => !marketplaceHistory.has(marketplaceHistoryId(listing)));
  if (!pending.length) return;

  const request = { key, controller: new AbortController() };
  const { signal } = request.controller;
  marketplaceHistoryRequest = request;
  async function checkNext() {
    while (pending.length && !signal.aborted) {
      const listing = pending.shift();
      const id = marketplaceHistoryId(listing);
      let result;
      try {
        result = { price: await lowestPreviousListing(listing.profile, listing.current.id, signal) };
      } catch (error) {
        result = { error: error.message || "PlayMFL’s listing history could not be loaded." };
      }
      if (signal.aborted) return;
      marketplaceHistory.set(id, result);
      const cell = document.getElementById(id);
      if (cell) cell.innerHTML = marketplacePreviousPrice(listing);
      const notice = document.getElementById("marketplace-history-notice");
      if (notice) {
        const message = marketplaceHistoryNotice(listings);
        if (notice.innerHTML !== message) notice.innerHTML = message;
        notice.hidden = !message;
      }
    }
  }
  void Promise.all([checkNext(), checkNext()]).finally(() => {
    if (marketplaceHistoryRequest === request) marketplaceHistoryRequest = null;
  });
}

function marketplaceGrowth(changes) {
  if (changes !== null && (!changes || typeof changes !== "object" || Array.isArray(changes))) return "—";
  const growth = changes ?? {};
  const attributes = ATTRIBUTES.flatMap(field => {
    const gain = getGain(growth, field.key);
    return gain ? [field.short + " " + showGain(gain)] : [];
  });
  return `<strong>${showGain(getGain(growth, "overall"))} OVR</strong>${attributes.length
    ? `<small class="marketplace-attributes">${attributes.join(" · ")}</small>` : ""}`;
}

function renderLatestListings() {
  const feed = resource(marketplaceFeedKey, latestPlayerListings);
  const listings = feed.value ?? [];
  const progressionLabel = `${PROGRESSION_WINDOW_DAYS}-day progression`;
  let body;
  if (feed.status === "loading") body = loading("Loading the latest PlayMFL listings", 5);
  else if (feed.status === "error") body = loadError(feed, "Latest listings couldn’t be loaded");
  else if (!listings.length) body = notice("No active player listings", "PlayMFL returned no available player listings.", { symbol: "search" });
  else {
    const progression = resource(marketplaceProgressKey, () => playerProgressions(listings.map(listing => listing.profile.id), PROGRESSION_WINDOW_INTERVAL));
    checkMarketplaceHistory(listings);
    const historyNotice = marketplaceHistoryNotice(listings);
    body = `<div class="table-scroll marketplace-scroll" role="region" tabindex="0" aria-label="Latest player listings">
      <table class="data-table marketplace-table"><thead><tr><th scope="col">Player</th><th scope="col">Position</th>
        <th scope="col" class="stat-col">Age</th><th scope="col" class="stat-col">OVR</th><th scope="col">${progressionLabel}</th>
        <th scope="col">Asking price</th><th scope="col" title="Lowest asking price on withdrawn, expired and removed listings">Lowest previous ask</th>
        <th scope="col">Listed</th></tr></thead><tbody>
      ${listings.map(listing => {
        const { profile, current } = listing;
        const amount = priceFormat.format(current.price);
        return `<tr>
          <th scope="row">${playerName(profile)}</th><td>${positions(profile)}</td>
          <td class="stat-col">${showNumber(profile.age)}</td><td class="stat-col">${playerOvr(profile.overall)}</td>
          <td>${progression.status === "loading" ? '<span class="muted">Checking…</span>' : marketplaceGrowth(progression.value?.[profile.id])}</td>
          <td><a class="inline-link marketplace-ask" href="#/marketplace/${profile.id}" aria-label="${esc(amount)} · Compare asks for ${esc(profile.name)}">
            <strong class="number">${esc(amount)}</strong><small>Compare asks</small></a></td>
          <td id="${marketplaceHistoryId(listing)}">${marketplacePreviousPrice(listing)}</td>
          <td>${listingDate(current.createdAt)}</td>
        </tr>`;
      }).join("")}</tbody></table></div>
      ${progression.status === "error" ? `<div class="table-footer"><span>${progressionLabel} couldn’t be loaded.</span>
        <button class="button" type="button" data-action="retry" data-key="${marketplaceProgressKey}">Retry progression</button></div>` : ""}
      <div class="table-footer" id="marketplace-history-notice"${historyNotice ? "" : " hidden"}>${historyNotice}</div>`;
  }
  return `<section class="panel section-gap" aria-label="Latest listings">
    <div class="panel-heading">
      <p class="heading-meta">${listings.length ? showNumber(listings.length) + " active listings · Newest first" : "Up to " + MARKETPLACE_LISTING_LIMIT + " active listings"}</p>
      ${feed.status === "ready" ? '<button class="button" type="button" data-action="refresh-marketplace">Refresh listings</button>' : ""}</div>
    ${body}
  </section>`;
}

function renderMarketplaceHome() {
  return pageHero("Marketplace", "Find players for sale and compare asking prices.", false) +
    `<section class="home-wallet-grid marketplace-tools section-gap" aria-label="Marketplace tools">
      <section class="home-prices" aria-labelledby="marketplace-search-title">
        <div class="marketplace-search-heading">
          <span class="home-tool-mark" aria-hidden="true">${icon("search")}</span>
          <div class="home-tool-copy"><h2 id="marketplace-search-title">Player ID search</h2><span>Check current and previous asking prices.</span></div>
        </div>
        ${priceLookupForm("")}
      </section>
      ${homeToolLink("Latest player listings", "See newly listed players, recent progression and previous asks.", "#/marketplace/latest", icon("calendar_month"))}
      ${homeToolLink("Player listings", "Filter players for sale by price, position, ratings and progression.", "#/marketplace/listings", "$")}
    </section>`;
}

function renderMarketplace(page) {
  if (page.view === "listings") return renderScouting(listingSearch);
  if (page.view === "latest") {
    return breadcrumb("Marketplace", "#/marketplace", "Latest player listings") +
      pageHero("Latest player listings", "See recent additions to the PlayMFL marketplace.", false) + renderLatestListings();
  }
  if (!page.id) return renderMarketplaceHome();
  const { id } = page;
  const search = breadcrumb("Marketplace", "#/marketplace", "Player ID search") +
    pageHero("Player ID search", "Compare current and previous asking prices for a player.", false) +
    `<section class="panel section-gap" aria-label="Player ID lookup">${priceLookupForm(id)}</section>`;
  const detail = resource("listing-player:" + id, () => {
    resources.delete("listing-comparables:" + id);
    return playerListing(id);
  }, listingRefreshMs);
  if (detail.status !== "ready") {
    const body = detail.status === "loading"
      ? loading("Loading listing for player " + id, 2) : loadError(detail, "Player couldn't be loaded");
    return search + `<section class="panel section-gap" aria-label="Player listing">${body}</section>`;
  }
  const { profile, current, available } = detail.value;
  const comparable = resource("listing-comparables:" + id, () => comparableAskingPrices(profile), listingRefreshMs);
  const previous = resource("listing-history:" + id, () => previousListingPage(profile), listingRefreshMs);
  const amount = current ? priceFormat.format(current.price) : available ? "Price unavailable" : "No active listing";
  return search + `<div class="panel section-gap listing-overview">
    <section class="panel-heading listing-subject" aria-labelledby="current-price-heading">
      <div>
        ${playerName(profile)}
        <p class="listing-facts">${positions(profile)}${profile.age != null ? `<span>Age ${showNumber(profile.age)}</span>` : ""}${playerOvr(profile.overall, true)}</p>
      </div>
      <div class="current-listing-price">
        <h2 id="current-price-heading">Current asking price</h2>
        <p class="listing-amount number">${esc(amount)}</p>
        ${current?.createdAt ? `<p class="heading-meta">Listed ${listingDate(current.createdAt)}</p>` : ""}
      </div>
    </section>
    ${comparablePricesPanel(comparable)}
  </div>` + previousPricesPanel(profile, previous, current?.id);
}

function drawChart(canvas, points) {
  const bounds = canvas.getBoundingClientRect();
  if (!bounds.width) return;
  const width = bounds.width;
  const height = bounds.height;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const style = getComputedStyle(canvas);
  const accent = style.getPropertyValue("--lime").trim();
  ctx.scale(scale, scale);
  const frame = { left: 33, right: width - 15, top: 20, bottom: height - 32 };
  const timeStart = points[0].date;
  const timeEnd = points.at(-1).date;
  const values = points.map(point => point.value);
  const min = Math.max(0, Math.min(...values) - 2);
  const max = Math.max(min + 4, Math.max(...values) + 1);
  const x = date => timeEnd === timeStart ? (frame.left + frame.right) / 2 : frame.left + (date - timeStart) / (timeEnd - timeStart) * (frame.right - frame.left);
  const y = value => frame.bottom - (value - min) / (max - min) * (frame.bottom - frame.top);

  ctx.font = "12px Inter, sans-serif";
  ctx.fillStyle = style.getPropertyValue("--muted").trim();
  ctx.strokeStyle = style.getPropertyValue("--line-bright").trim();
  ctx.lineWidth = 1;
  ctx.textBaseline = "middle";
  const axisStep = Math.max(1, Math.ceil((max - min) / 4));
  for (let value = Math.ceil(min / axisStep) * axisStep; value <= max; value += axisStep) {
    ctx.beginPath();
    ctx.moveTo(frame.left, y(value));
    ctx.lineTo(frame.right, y(value));
    ctx.stroke();
    ctx.fillText(String(value), 8, y(value));
  }
  ctx.textBaseline = "top";
  if (timeStart === timeEnd) {
    ctx.textAlign = "center";
    ctx.fillText(chartDate.format(timeStart), x(timeStart), frame.bottom + 10);
  } else {
    const count = width < 380 ? 3 : 5;
    for (let index = 0; index < count; index++) {
      const date = timeStart + (timeEnd - timeStart) * index / (count - 1);
      ctx.textAlign = index === 0 ? "left" : index === count - 1 ? "right" : "center";
      ctx.fillText(chartDate.format(date), x(date), frame.bottom + 10);
    }
  }

  if (points.length > 1) {
    const gradient = ctx.createLinearGradient(0, frame.top, 0, frame.bottom);
    gradient.addColorStop(0, style.getPropertyValue("--chart-fill").trim());
    gradient.addColorStop(1, "transparent");
    ctx.beginPath();
    ctx.moveTo(x(timeStart), frame.bottom);
    for (const point of points) ctx.lineTo(x(point.date), y(point.value));
    ctx.lineTo(x(timeEnd), frame.bottom);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.beginPath();
    points.forEach((point, index) => {
      if (index) ctx.lineTo(x(point.date), y(point.value));
      else ctx.moveTo(x(point.date), y(point.value));
    });
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  ctx.fillStyle = accent;
  for (const point of points) {
    ctx.beginPath();
    ctx.arc(x(point.date), y(point.value), points.length > 17 ? 2 : 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function render(preserveFocus = false) {
  const active = document.activeElement;
  const hadFocus = preserveFocus && main.contains(active);
  const focusId = hadFocus ? active.id : "";
  let focusAttributes;
  if (hadFocus && !focusId) {
    const attributes = ["href", "data-action", "data-scope", "data-step", "data-id", "aria-label", "name"];
    const names = attributes.filter(name => active.hasAttribute(name));
    if (names.length) focusAttributes = names.map(name => [name, active.getAttribute(name)]);
  }
  const selection = focusId && active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] : null;
  const openTimeline = main.querySelector(".timeline")?.open;
  const openScoutDetails = preserveFocus ? [...main.querySelectorAll(".scout-detail[open]")].map(detail => detail.id) : [];
  const scrollSelector = ".scouting-table-scroll, .marketplace-scroll, .arena-squad-scroll, .player-scroll, " +
    "#opponent-recent-matches, #head-to-head-matches, #opponent-starting-lineup";
  const previousScroller = preserveFocus ? main.querySelector(scrollSelector) : null;
  const tableScroll = previousScroller?.scrollLeft;
  const page = getRoute();
  const walletButton = document.getElementById("wallet-button");
  walletButton.lastElementChild.textContent = walletAddress ? shortAddress(walletAddress) : "View wallet";
  walletButton.title = walletAddress ? "Change wallet · " + walletAddress : "View wallet";
  walletButton.setAttribute("aria-label", walletButton.title);
  if (page.section !== "marketplace" || page.view !== "latest") stopMarketplaceHistory();
  for (const link of document.querySelectorAll("[data-nav]")) {
    if (link.dataset.nav === page.section) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  let view;
  if (page.section === "home") view = renderHome();
  else if (page.section === "agency") view = renderAgency();
  else if (page.section === "former-players") view = renderFormerPlayers();
  else if (page.section === "arena") view = renderArena();
  else if (page.section === "clubs") view = page.id ? renderClub(page.id, page.view) : renderClubs();
  else if (page.section === "progression") view = renderProgression();
  else if (page.section === "database" || page.section === "agency-search") view = renderScouting(activeScoutingView(page));
  else if (page.section === "marketplace") view = renderMarketplace(page);
  else view = page.id ? renderPlayer(page.id) : renderPlayers();
  chartObserver?.disconnect();
  main.innerHTML = view;
  if (tableScroll) {
    const scroller = previousScroller.id ? document.getElementById(previousScroller.id) : main.querySelector(scrollSelector);
    if (scroller) scroller.scrollLeft = tableScroll;
  }
  if (openTimeline && preserveFocus) {
    const timeline = main.querySelector(".timeline");
    if (timeline) timeline.open = true;
  }
  for (const id of openScoutDetails) {
    const detail = document.getElementById(id);
    if (detail) detail.open = true;
  }
  const title = main.querySelector("h1")?.textContent;
  document.title = title ? title + " · Touchline" : "Touchline — MFL Tools";
  const canvas = main.querySelector("canvas[data-points]");
  if (canvas) {
    const points = JSON.parse(canvas.dataset.points);
    drawChart(canvas, points);
    chartObserver = new ResizeObserver(() => drawChart(canvas, points));
    chartObserver.observe(canvas);
  }
  if (focusId || focusAttributes) {
    const control = focusId ? document.getElementById(focusId) : Array.from(main.getElementsByTagName(active.localName))
      .find(element => focusAttributes.every(([name, value]) => element.getAttribute(name) === value));
    control?.focus({ preventScroll: true });
    if (control instanceof HTMLInputElement && selection?.[0] !== null && selection) {
      control.setSelectionRange(...selection);
    }
  }
}

main.addEventListener("invalid", event => {
  const attributes = event.target.closest(".attribute-filters");
  if (attributes) attributes.open = true;
}, true);

main.addEventListener("toggle", event => {
  if (!event.target.matches(".attribute-filters") || !main.contains(event.target)) return;
  const view = activeScoutingView();
  if (view) view.showAttributes = event.target.open;
}, true);

function changeFilter(event) {
  if (event.target.id === "club-switcher") {
    if (/^\d+$/u.test(event.target.value)) window.location.hash = clubPath(event.target.value, getRoute().view);
    return;
  }
  if (event.target.id === "price-player-id") {
    priceLookup.draft = event.target.value;
    if (priceLookup.error) {
      priceLookup.error = "";
      render(true);
    }
    return;
  }
  if (event.target.form?.id === "scouting-filters") {
    const view = activeScoutingView();
    if (view) view.draft[event.target.name] = event.target.value;
    return;
  }
  if (!event.target.matches("[data-filter]")) return;
  const state = filterFor(event.target.dataset.scope);
  state[event.target.dataset.filter] = event.target.value;
  if (event.target.id === "training-sort") state.direction = "descending";
  state.page = 0;
  render(true);
}

function showWalletError(message) {
  walletError.textContent = message;
  walletError.hidden = !message;
  if (message) walletInput.setAttribute("aria-invalid", "true");
  else walletInput.removeAttribute("aria-invalid");
}

function openWallet() {
  walletInput.value = walletAddress;
  showWalletError("");
  if (!walletDialog.open) walletDialog.showModal();
}

async function loadEarlierClubResults(id) {
  const scope = "club-results:" + id;
  const entry = resources.get(scope);
  if (!entry?.value?.more || entry.loadingMore) return;
  entry.loadingMore = true;
  entry.pageError = "";
  const previousCount = entry.value.matches.length;
  render(true);
  try {
    const next = await clubHistoryPage([], entry.value);
    if (resources.get(scope) !== entry) return;
    entry.value = next;
    entry.loadedAt = Date.now();
    if (next.matches.length > previousCount) {
      filterFor(scope).page = Math.floor(previousCount / clubMatchPageSize);
    }
  } catch (error) {
    entry.pageError = error.message;
  } finally {
    entry.loadingMore = false;
    const page = getRoute();
    if (resources.get(scope) === entry && page.section === "clubs" && page.id === id && page.view === "results") {
      render(true);
      (document.getElementById("earlier-club-results") ?? main.querySelector(".club-match-list"))?.focus({ preventScroll: true });
    }
  }
}

async function loadEarlierMatches(id) {
  const entry = resources.get("matches:" + id);
  if (!entry?.value?.cursor || entry.loadingMore) return;
  entry.loadingMore = true;
  entry.pageError = "";
  render(true);
  try {
    const next = await matchPage(id, entry.value.cursor);
    const unique = new Map(entry.value.rows.map(match => [match.id, match]));
    next.rows.forEach(match => unique.set(match.id, match));
    entry.value = { rows: [...unique.values()], cursor: next.cursor };
    announcement.textContent = showNumber(entry.value.rows.length) + " matches loaded";
  } catch (error) {
    entry.pageError = error.message;
  } finally {
    entry.loadingMore = false;
    render(true);
  }
}

async function loadEarlierPrices(id) {
  const key = "listing-history:" + id;
  const entry = resources.get(key);
  const profile = resources.get("listing-player:" + id)?.value?.profile;
  if (!profile || !entry?.value?.cursor || entry.loadingMore) return;
  entry.loadingMore = true;
  entry.pageError = "";
  render(true);
  try {
    const next = await previousListingPage(profile, entry.value.cursor);
    const unique = new Map([...entry.value.rows, ...next.rows].map(row => [row.id, row]));
    entry.value = { rows: [...unique.values()], cursor: next.cursor };
    entry.loadedAt = Date.now();
    announcement.textContent = showNumber(unique.size) + " previous listing prices loaded";
  } catch (error) {
    entry.pageError = error.message;
  } finally {
    entry.loadingMore = false;
    const route = getRoute();
    if (route.section === "marketplace" && route.id === id && resources.get(key) === entry) {
      render(true);
      const control = document.getElementById("earlier-prices") || document.getElementById("previous-prices-heading");
      control?.focus({ preventScroll: true });
    }
  }
}

document.addEventListener("click", event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const scouting = activeScoutingView();
  switch (button.dataset.action) {
    case "wallet":
      openWallet();
      break;
    case "close-wallet":
      walletDialog.close();
      break;
    case "retry":
      if (button.dataset.key === "recent-progression:" + walletAddress) {
        const rosterKey = "wallet-players:" + walletAddress;
        for (const person of resources.get(rosterKey)?.value ?? []) {
          const key = "history:" + person.id;
          if (resources.get(key)?.status !== "loading") resources.delete(key);
        }
        resources.delete(rosterKey);
      }
      resources.delete(button.dataset.key);
      render();
      break;
    case "sort-progression": {
      const state = filterFor("progression");
      const key = button.dataset.field;
      const current = progressionOrder(state);
      const direction = current.key === key
        ? (current.direction === "ascending" ? "descending" : "ascending")
        : (key === "name" ? "ascending" : "descending");
      state.progressionOrder = { key, direction };
      state.page = 0;
      render(true);
      break;
    }
    case "refresh-former": {
      resources.delete("wallet-players:" + walletAddress);
      for (const key of resources.keys()) {
        if (key.startsWith("player-sales:" + walletAddress + ":")) resources.delete(key);
      }
      formerSaleRefreshes.set(walletAddress, Symbol());
      filterFor("former-players").page = 0;
      render();
      break;
    }
    case "sort-former": {
      const state = filterFor("former-players");
      const current = state.salesOrder ?? { key: "soldAt", direction: "descending" };
      const column = formerColumns.find(item => item.key === button.dataset.field);
      const first = column.numeric ? "descending" : "ascending";
      state.salesOrder = { key: column.key, direction: current.key === column.key && current.direction === first
        ? (first === "descending" ? "ascending" : "descending") : first };
      state.page = 0;
      render(true);
      break;
    }
    case "sort-squad": {
      const state = filterFor(button.dataset.scope);
      const column = squadListColumns.find(({ key }) => key === button.dataset.field);
      const [[first], [second]] = column.sorts;
      const defaultSort = `${column.key}:${first}`;
      state.sort = state.sort === defaultSort ? `${column.key}:${second}` : defaultSort;
      state.page = 0;
      render(true);
      break;
    }
    case "sort-training": {
      const state = filterFor(button.dataset.scope);
      const field = button.dataset.field;
      const scrollLeft = button.closest(".table-scroll").scrollLeft;
      state.direction = field === state.field && state.direction !== "ascending" ? "ascending" : "descending";
      state.field = field;
      render(true);
      const scroller = document.getElementById(button.id)?.closest(".table-scroll");
      if (scroller) scroller.scrollLeft = scrollLeft;
      break;
    }
    case "scout-fixture": {
      const state = filterFor("club-schedule:" + button.dataset.club);
      state.scoutingMatch = state.scoutingMatch === button.dataset.id ? "" : button.dataset.id;
      render(true);
      break;
    }
    case "scout-tab": {
      filterFor(button.dataset.scope).scoutingTab = button.dataset.tab;
      render(true);
      document.getElementById(button.id)?.focus({ preventScroll: true });
      break;
    }
    case "page": {
      const scope = button.dataset.scope;
      const state = filterFor(scope);
      state.page = Math.max(0, state.page + Number(button.dataset.step));
      render();
      if (scope.startsWith("scout-meetings:")) {
        document.getElementById("head-to-head-matches")?.focus({ preventScroll: true });
        break;
      }
      const matches = main.querySelector(".club-match-list");
      if (matches) {
        matches.focus({ preventScroll: true });
        matches.scrollIntoView({ block: "start" });
      } else {
        const control = [...main.querySelectorAll('button[data-action="page"]')].find(item => item.dataset.scope === scope);
        (control?.closest(".panel") ?? main).querySelector(".table-scroll")?.focus({ preventScroll: true });
      }
      break;
    }
    case "earlier-club-results":
      void loadEarlierClubResults(button.dataset.id);
      break;
    case "earlier-matches":
      loadEarlierMatches(button.dataset.id);
      break;
    case "earlier-prices":
      void loadEarlierPrices(button.dataset.id);
      break;
    case "refresh-marketplace":
      clearMarketplaceFeed();
      render(true);
      break;
    case "retry-marketplace-history":
      for (const [id, result] of marketplaceHistory) {
        if (result.error) marketplaceHistory.delete(id);
      }
      stopMarketplaceHistory();
      render(true);
      break;
    case "scouting-reset":
      if (!scouting) break;
      scouting.draft = { ...scouting.defaults };
      scouting.order = null;
      scouting.filterError = "";
      startScoutingSearch(scouting);
      render(true);
      break;
    case "scouting-pause":
      scouting?.search?.request?.abort();
      break;
    case "scouting-continue":
      if (!scouting?.search) break;
      clearTimeout(scouting.search.retryTimer);
      if (scouting.search.ranked) void loadRankedPlayers(scouting.search);
      else void fillScoutingPage(scouting.search);
      render(true);
      break;
    case "retry-scouting-seasons":
      stopScoutingSeasonRead(scouting?.search);
      render(true);
      break;
    case "scouting-page":
      if (scouting?.search) changeScoutingPage(scouting, Number(button.dataset.step));
      break;
    case "scouting-sort":
      if (scouting?.search) changeScoutingOrder(scouting, button.dataset.field);
      break;
  }
});
main.addEventListener("keydown", event => {
  const tab = event.target.closest('button[data-action="scout-tab"]');
  if (!tab || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const tabs = [...tab.parentElement.querySelectorAll('[role="tab"]')];
  const step = event.key === "ArrowLeft" ? -1 : 1;
  let index = (tabs.indexOf(tab) + step + tabs.length) % tabs.length;
  if (event.key === "Home") index = 0;
  if (event.key === "End") index = tabs.length - 1;
  event.preventDefault();
  tabs[index].click();
});

main.addEventListener("input", event => { if (event.target.tagName === "INPUT") changeFilter(event); });
main.addEventListener("change", event => { if (event.target.tagName === "SELECT") changeFilter(event); });
main.addEventListener("submit", event => {
  if (event.target.id === "price-lookup") {
    event.preventDefault();
    const input = document.getElementById("price-player-id");
    const id = listingPlayerId(input.value);
    if (!id) {
      priceLookup.draft = input.value;
      priceLookup.error = "Enter a numeric PlayMFL player ID.";
      render(true);
      document.getElementById("price-player-id").focus();
      return;
    }
    priceLookup.draft = null;
    priceLookup.error = "";
    resources.delete("listing-player:" + id);
    resources.delete("listing-history:" + id);
    const hash = "#/marketplace/" + id;
    if (location.hash === hash) render(true);
    else location.hash = hash;
    return;
  }
  if (event.target.id !== "scouting-filters") return;
  event.preventDefault();
  const scouting = activeScoutingView();
  if (!scouting) return;
  const values = Object.fromEntries(new FormData(event.target));
  scouting.draft = values;
  const ranges = [...SCOUTING_RANGES, SCOUTING_SEASONS];
  if (scouting.market) ranges.push(SCOUTING_PRICE);
  if (scouting.agency) ranges.push(SCOUTING_AGENCY_SIZE);
  const invalid = ranges.find(({ key }) => {
    const min = number(values[key + "Min"]);
    const max = number(values[key + "Max"]);
    return min !== null && max !== null && min > max;
  });
  if (invalid) {
    if (ATTRIBUTES.some(field => field.key === invalid.key)) scouting.showAttributes = true;
    const label = invalid.key === "overall" ? invalid.title : invalid.title.toLowerCase();
    scouting.filterError = `Minimum ${label} must be at or below maximum ${label}.`;
  } else {
    scouting.filterError = "";
    startScoutingSearch(scouting);
  }
  render(true);
});
main.addEventListener("error", event => { if (event.target.tagName === "IMG") event.target.hidden = true; }, true);
document.getElementById("wallet-form").addEventListener("submit", event => {
  event.preventDefault();
  const address = normaliseAddress(walletInput.value);
  if (!address) {
    showWalletError("Enter a Flow wallet address with 16 hexadecimal characters.");
    walletInput.focus();
    return;
  }
  void recordWalletLookup(address);
  chooseWallet(address);
});
walletInput.addEventListener("input", () => showWalletError(""));
document.querySelector(".skip-link").addEventListener("click", event => {
  event.preventDefault();
  main.focus();
});
window.addEventListener("hashchange", () => {
  priceLookup.draft = null;
  priceLookup.error = "";
  const route = getRoute();
  const scouting = activeScoutingView(route);
  for (const view of [databaseSearch, agencySearch, listingSearch]) if (view !== scouting) stopScoutingSearch(view.search);
  if (scouting) refreshScoutingRollover(scouting);
  const feed = resources.get(marketplaceFeedKey);
  if (route.section === "marketplace" && route.view === "latest" && feed?.status === "ready" && Date.now() - feed.loadedAt >= listingRefreshMs) {
    clearMarketplaceFeed();
  }
  render();
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
});
function refreshScoutingRollover(view) {
  const { search } = view;
  if (!search?.rolloverAt) return;
  currentMflRollover().then(day => {
    if (isActiveSearch(search) && day !== search.rolloverAt) {
      startScoutingSearch(view, search.criteria);
      render(true);
    }
  }).catch(() => {});
}

function refreshVisibleData() {
  if (document.hidden) return;
  const route = getRoute();
  const scouting = activeScoutingView(route);
  if (scouting) refreshScoutingRollover(scouting);
  else if (["players", "clubs", "former-players", "progression", "arena"].includes(route.section)) render(true);
}
document.addEventListener("visibilitychange", refreshVisibleData);
window.setInterval(refreshVisibleData, agencyRefreshMs);
document.addEventListener("touchline-themechange", () => {
  const canvas = main.querySelector("canvas[data-points]");
  if (canvas) drawChart(canvas, JSON.parse(canvas.dataset.points));
});

render();
const pageUrl = new URL(location.href);
if (pageUrl.searchParams.get("wallet") === "settings") {
  pageUrl.searchParams.delete("wallet");
  history.replaceState(null, "", pageUrl);
  openWallet();
}
