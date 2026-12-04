import { DEFAULT_OPPOSITION, DEFAULT_PRIOR, analyse, analyseMatch, engineModel, pairKey, summarize } from "./analysis.js";
import { matchReviewReport } from "../assets/mfl.js";
import { FIELDS, TEMPLATE, fromFile, fromPaste, review } from "./import.js";
import { latestMflFinals, reportedMflEngine, reportedMflStats } from "./live.js";
import { CLUBS, IMPORT_SIZE, LIVE_REFRESH_MS, SYNC_LEASE_MS, engineKey, engineLabel, hasMatchAnalysis, orderedEngines, selectedEngines } from "./matches.js";
import { matchReviewView, reviewDefaults, selectMatchReview } from "./review.js";
import { beginMflRefresh, renewMflRefresh, clearSavedMatches, importMatches, readMatches, readSyncStatus, removeSavedMatch, saveEngineVersions, saveMflRefresh, saveMflStats } from "./browser-store.js";
import { MATCH_HEADERS, clubOptions, confidence, displayDate, escape, format, filterMatches, matchCells, matchesView, matchupsView, matrixView, pickerView, resultBadge, select } from "./views.js";

const app = document.querySelector("#app");
const dialog = document.querySelector("#dialog");
const toast = document.querySelector("#toast");
const syncStatus = document.querySelector("#sync-status");
const syncButton = document.querySelector("#sync-button");
const engineStatus = document.createElement("span");
engineStatus.className = "wallet-pill visually-hidden";
engineStatus.setAttribute("role", "status");
syncButton.after(engineStatus);
const checkTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const engineRequestDelay = 1100;
const engineRetryDelay = 60_000;
const views = { matrix: matrixView, picker: pickerView, matchups: matchupsView, matches: matchesView, review: renderMatchReview };
const state = {
  club: CLUBS[0].name, metric: "performance", matrixOpponent: "",
  matrixEngines: "latest", matrixEngineOrder: "newest",
  matchupsMetric: "results", matchupsFormation: "",
  matchesClub: "", competition: "", matchesVenue: "", matchesEngines: null, query: "", matchPair: null, page: 0,
  picker: { club: CLUBS[0].name, opponent: DEFAULT_OPPOSITION, ownOvr: 750, opponentOvr: 750, venue: "Either", prior: DEFAULT_PRIOR },
  review: { ...reviewDefaults },
};

let matches = [];
let model = analyse(matches);
const reviewReports = new Map();
let reviewLoad;
let ready = false;
let busy = false;
let syncing = false;
let engineSyncing = false;
const unavailableEngines = new Set();
let resultsGeneration = 0;
let mflCheckTimer;
let engineRetryTimer;
let imports = [];
let importName = "";
let reviewed = { rows: [], problems: [], duplicates: 0 };
let activePair;
let toastTimer;

function currentView() {
  const hash = location.hash.slice(1);
  return Object.hasOwn(views, hash) ? hash : "matrix";
}

function cancelReviewReports() {
  reviewLoad?.controller.abort();
  reviewLoad = null;
}

async function loadReviewReports(ids, request) {
  const { signal } = request.controller;
  for (const [index, id] of ids.entries()) {
    try {
      const report = await matchReviewReport(id, signal);
      if (signal.aborted) return;
      reviewReports.set(id, { report });
    } catch (error) {
      if (signal.aborted) return;
      reviewReports.set(id, { error: true });
      if (error.status === 429) {
        for (const delayedId of ids.slice(index + 1)) reviewReports.set(delayedId, { error: true });
        break;
      }
    }
  }
  if (reviewLoad !== request) return;
  reviewLoad = null;
  const active = document.activeElement;
  render(app.contains(active) ? active.name : "");
}

function renderMatchReview() {
  const selection = selectMatchReview(model, state.review);
  const key = selection.reportIds.join(",");
  if (reviewLoad?.key !== key) {
    cancelReviewReports();
    const missing = selection.reportIds.filter(id => !reviewReports.has(id));
    if (missing.length) {
      reviewLoad = { key, controller: new AbortController() };
      void loadReviewReports(missing, reviewLoad);
    }
  }
  return matchReviewView(selection, state.review, reviewReports);
}

function render(focusName, focusValue) {
  const view = currentView();
  if (view !== "review") cancelReviewReports();
  for (const link of document.querySelectorAll("#nav a")) {
    if (link.dataset.view === view) {
      link.setAttribute("aria-current", "page");
      document.title = link.textContent + " · Touchline";
    } else link.removeAttribute("aria-current");
  }
  if (!ready) return;
  app.innerHTML = (view === "matches" ? pendingScores() : "") + views[view](model, state, matches) + (view === "matches" ? `
    <section class="panel section-gap" aria-labelledby="match-data-title"><div class="panel-heading">
      <div><h2 id="match-data-title">Match data</h2><p class="heading-meta">Clear the history and collect matches from the reset time.</p></div>
      <button class="button danger" type="button" data-action="clear-matches">Clear all matches</button>
    </div></section>` : "");
  if (focusName) {
    const fields = app.querySelectorAll('[name="' + CSS.escape(focusName) + '"]');
    const field = focusValue === undefined ? fields[0] : [...fields].find(field => field.value === focusValue);
    field?.focus({ preventScroll: true });
  }
}

function navigate(view) {
  if (location.hash === "#" + view) render();
  else location.hash = view;
  document.querySelector("main").focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function rebuild() {
  model = analyse(matches.filter(hasMatchAnalysis));
  if (!model.oppFormations.includes(state.picker.opponent)) state.picker.opponent = DEFAULT_OPPOSITION;
  if (!model.oppFormations.includes(state.matrixOpponent)) state.matrixOpponent = "";
  if (!model.ourFormations.includes(state.matchupsFormation)) state.matchupsFormation = "";
  if (!matches.some(row => row.competition === state.competition)) state.competition = "";
}

async function loadMatches() {
  const generation = resultsGeneration;
  const stored = await readMatches();
  if (generation !== resultsGeneration) return;
  if (ready && JSON.stringify(matches) === JSON.stringify(stored)) return;
  matches = stored;
  rebuild();
  ready = true;
  const active = document.activeElement;
  const focusName = app.contains(active) ? active.name : "";
  const draft = focusName === "search" ? active.value : null;
  render(focusName, active.type === "checkbox" ? active.value : undefined);
  const search = app.querySelector('[name="search"]');
  if (draft !== null && search) search.value = draft;
}

function pendingScores() {
  if (state.matchPair) return "";
  const candidates = matches.filter(match => !hasMatchAnalysis(match)
    && (!state.matchesEngines || state.matchesEngines.has(engineKey(match.engineVersion))));
  const pending = filterMatches(candidates.map(analyseMatch), state);
  if (!pending.length) return "";
  return `<section class="panel mfl-pending" aria-labelledby="pending-title">
    <div class="panel-heading"><div><h2 id="pending-title">Latest final scores</h2>
      <p class="heading-meta">MFL scores appear here while match stats are being prepared.</p></div></div>
    <ul>${pending.map(match => `<li><div><strong>${escape(match.home)} <span>${match.homeScore}–${match.awayScore}</span> ${escape(match.away)}</strong>
      <small>${displayDate(match.date)} · ${escape(match.competition || "MFL")} · ${escape(engineLabel(match.engineVersion))}</small></div>
      <small>${match.status === "FORFEITED" ? "Forfeited" : "Match stats pending"}</small></li>`).join("")}</ul>
  </section>`;
}

function scheduleMflCheck(delay) {
  window.clearTimeout(mflCheckTimer);
  mflCheckTimer = window.setTimeout(() => void refreshFromMfl(), Math.max(1000, delay));
}

async function saveOfficialScores({ lease, historyStart, resetAt }) {
  let renewal;
  async function keepLease() {
    if (lease - Date.now() >= SYNC_LEASE_MS / 2) return;
    renewal ??= renewMflRefresh(lease, resetAt).then(next => {
      if (!next.lease) throw new Error("Another check or reset took over.");
      lease = next.lease;
    }).finally(() => { renewal = null; });
    await renewal;
  }
  const batch = await latestMflFinals(historyStart, keepLease);
  return saveMflRefresh(lease, batch, resetAt);
}

async function saveOfficialReports(pending, resetAt) {
  const generation = resultsGeneration;
  const checked = new Set();
  let saved = false;
  while (pending.length) {
    for (const id of pending) checked.add(id);
    const reports = await Promise.all(pending.map(reportedMflStats));
    const result = await saveMflStats(reports, resetAt);
    if (generation !== resultsGeneration) return;
    for (const report of reports) {
      if (!report.engineVersion && !report.retryable) unavailableEngines.add(report.id);
    }
    saved ||= reports.some(report => report.stats || report.engineVersion);
    pending = (result.pending ?? []).filter(id => !checked.has(id));
  }
  if (saved) await loadMatches();
}

function showEngineStatus(message = "") {
  engineStatus.classList.toggle("visually-hidden", !message);
  engineStatus.textContent = message;
}

function scheduleEngineRetry(resetAt, generation, delay) {
  window.clearTimeout(engineRetryTimer);
  engineRetryTimer = window.setTimeout(() => {
    if (generation !== resultsGeneration || document.hidden) return;
    if (busy || syncing) scheduleEngineRetry(resetAt, generation, engineRetryDelay);
    else void backfillEngines(resetAt);
  }, delay);
}

async function backfillEngines(resetAt) {
  if (engineSyncing || document.hidden) return;
  window.clearTimeout(engineRetryTimer);
  const missing = [...new Set(matches.filter(match => match.mflId && !match.engineVersion && !unavailableEngines.has(match.mflId))
    .sort((first, second) => second.date.localeCompare(first.date) || second.id - first.id)
    .map(match => match.mflId))];
  if (!missing.length) {
    showEngineStatus();
    return;
  }
  const generation = resultsGeneration;
  const batch = [];
  let retryDelay = 0;
  engineSyncing = true;
  showEngineStatus("Checking missing engine versions");
  try {
    for (const [index, id] of missing.entries()) {
      if (generation !== resultsGeneration || document.hidden) break;
      if (syncing) {
        retryDelay = Math.max(retryDelay, engineRetryDelay);
        break;
      }
      try {
        const match = await reportedMflEngine(id);
        if (generation !== resultsGeneration) return;
        if (match.engineVersion) batch.push(match);
        else unavailableEngines.add(id);
      } catch (error) {
        if (generation !== resultsGeneration) return;
        if (error.status === 429) {
          retryDelay = Math.max(retryDelay, engineRequestDelay, error.retryAt - Date.now());
          break;
        }
        if (error.status === 404) unavailableEngines.add(id);
        else retryDelay = Math.max(retryDelay, engineRetryDelay);
      }
      if (batch.length === 10) {
        await saveEngineVersions(batch, resetAt);
        batch.length = 0;
        await loadMatches();
      }
      if (index < missing.length - 1) await new Promise(resolve => window.setTimeout(resolve, engineRequestDelay));
    }
    if (batch.length && generation === resultsGeneration) {
      await saveEngineVersions(batch, resetAt);
      await loadMatches();
    }
  } catch {
    retryDelay = Math.max(retryDelay, engineRetryDelay);
  } finally {
    engineSyncing = false;
    if (generation === resultsGeneration) {
      showEngineStatus(retryDelay ? "Engine version check will retry automatically" : "");
      if (retryDelay) scheduleEngineRetry(resetAt, generation, retryDelay);
    }
  }
}

function mflCheckStatus({ checkedAt, resetAt }) {
  if (checkedAt) return "Last MFL check · " + checkTime.format(checkedAt);
  if (resetAt) return "Collecting matches from " + checkTime.format(resetAt);
  return "A check is already in progress";
}

async function refreshFromMfl(manual = false) {
  if (!ready || syncing || document.hidden) return;
  if (busy) {
    scheduleMflCheck(60_000);
    return;
  }
  window.clearTimeout(mflCheckTimer);
  syncing = true;
  syncButton.disabled = true;
  const generation = resultsGeneration;
  let nextCheckAt = Date.now() + LIVE_REFRESH_MS;
  let resetAt;
  try {
    let result = await beginMflRefresh(manual);
    if (generation !== resultsGeneration) return;
    resetAt = result.resetAt ?? null;
    if (manual || result.lease) unavailableEngines.clear();
    if (result.lease) {
      syncStatus.textContent = "Checking MFL for finished matches";
      result = await saveOfficialScores(result);
    }
    resetAt = result.resetAt ?? null;
    nextCheckAt = Date.now() + (result.nextCheckIn ?? LIVE_REFRESH_MS);
    await loadMatches();
    if (generation !== resultsGeneration) return;
    syncStatus.textContent = result.problem || mflCheckStatus(result);
    if (result.pending?.length) await saveOfficialReports(result.pending, result.resetAt);
  } catch {
    if (generation === resultsGeneration) syncStatus.textContent = "The MFL check could not complete. Touchline will retry automatically.";
  } finally {
    syncing = false;
    syncButton.disabled = busy;
    if (generation === resultsGeneration) {
      scheduleMflCheck(nextCheckAt - Date.now());
      if (resetAt !== undefined) void backfillEngines(resetAt);
    }
  }
}

async function start() {
  render();
  try {
    await loadMatches();
    void refreshFromMfl();
  } catch (error) {
    syncStatus.textContent = "Waiting for match storage";
    app.innerHTML = `<div class="panel"><div class="dialog-body"><h2>Match storage unavailable</h2>
      <p class="error">${escape(error.message)}</p><p><button class="button secondary" data-action="retry">Try again</button></p></div></div>`;
  }
}

function notify(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 5600);
}

function showDialog(title, subhead, content, actions = "", wide = false) {
  dialog.classList.toggle("wide", wide);
  dialog.innerHTML = `<div class="dialog-head"><div><h2 id="dialog-title">${escape(title)}</h2>
    ${subhead ? "<p>" + escape(subhead) + "</p>" : ""}</div>
    <button class="icon-button" type="button" data-action="close" aria-label="Close dialog"><span class="icon" aria-hidden="true">close</span></button></div>
    <div class="dialog-body">${content}</div>
    ${actions ? '<div class="dialog-actions">' + actions + "</div>" : ""}`;
  if (!dialog.open) dialog.showModal();
}

function detailMetrics(items) {
  return '<dl class="detail-metrics">' + items.map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join("") + "</dl>";
}

function pairDetails(dataset) {
  const { our, opp, club } = dataset;
  const engines = currentView() === "matrix" ? selectedEngines(model.rows, state.matrixEngines) : null;
  activePair = { our, opp, club, engines };
  const pair = pairKey(our, opp);
  const rows = engineModel(model, engines).rows.filter(row => (!club || club === row.club) && pairKey(row.ourFormation, row.oppFormation) === pair);
  const summary = summarize(rows);
  const versions = orderedEngines(rows);
  const versionText = versions.length === 1 ? engineLabel(versions[0]) : versions.length + " engine versions";
  const line = rows.length + (rows.length === 1 ? " match" : " matches") + " · " + (club || "All clubs") + " · " + versionText;
  const metrics = detailMetrics([
    ["W–D–L", summary.wins + "–" + summary.draws + "–" + summary.losses],
    ["Performance index", format(summary.performance, true)],
    ["OVR-adjusted xG", format(summary.adjusted, true)],
    ["xG for / against", format(summary.xgFor) + " / " + format(summary.xgAgainst)],
    ["Average OVR diff.", format(summary.ovrDiff, true)],
    ["Evidence", summary.evidence],
  ]);
  const list = rows.slice().sort((left, right) => right.date.localeCompare(left.date)).slice(0, 5).map(row => `
    <li><button class="text-button" data-action="match" data-id="${row.id}">${escape(row.opponent)}</button>
      <span>${displayDate(row.date)} · ${resultBadge(row.result)} ${row.gf}–${row.ga}${versions.length > 1 ? " · " + escape(engineLabel(row.engineVersion)) : ""}</span></li>`).join("");
  showDialog(our + " vs " + opp, line, metrics + '<ul class="mini-list">' + list + "</ul>",
    '<button class="button primary" data-action="view-pair">View matches</button>');
}

function matchDetails(row) {
  const info = detailMetrics([
    ["Our formation", row.ourFormation], ["Opponent formation", row.oppFormation],
    ["Score", row.result + " · " + row.gf + "–" + row.ga], ["Engine version", row.engineVersion || "Unknown"],
    ["xG for / against", format(row.xgFor) + " / " + format(row.xgAgainst)],
    ["OVR for / against", row.ourOvr + " / " + row.oppOvr], ["OVR difference", format(row.ovrDiff, true)],
    ["Actual points", row.points], ["Expected points", format(row.expectedPoints)], ["Performance index", format(row.performance, true)],
    ["xG difference", format(row.xgDiff, true)], ["Expected xG diff.", format(row.expectedXg, true)], ["OVR-adjusted xG", format(row.adjusted, true)],
  ]);
  showDialog(row.club + " vs " + row.opponent, [displayDate(row.date), row.competition, row.venue].filter(Boolean).join(" · "),
    info + (row.reference ? '<p>Match ID ' + escape(row.reference) + "</p>" : ""),
    `<button class="button secondary" data-action="close">Close</button><button class="button danger" data-action="remove" data-id="${row.id}">Remove match</button>`);
}

function confirmRemove(row) {
  showDialog("Remove match?", null, `<p><b>${escape(row.club)} vs ${escape(row.opponent)}</b></p>
    <p>${displayDate(row.date)} · ${row.venue} · ${row.gf}–${row.ga}</p>
    <p>The dashboard and analysis will update. A future check will restore the match if MFL lists it as completed.</p>
    <p class="error" id="dialog-error" role="alert" hidden></p>`,
    `<button class="button secondary" data-action="close">Cancel</button>
    <button class="button danger" data-action="confirm-remove" data-id="${row.id}">Remove match</button>`);
  dialog.querySelector(".dialog-actions .secondary").focus();
}

async function confirmClearMatches() {
  setBusy(true);
  try {
    const { resetAt } = await readSyncStatus();
    showDialog("Clear all matches?", null, `<p>This permanently deletes saved scores and match stats for all four tracked clubs.</p>
      <p>Future MFL checks will import finished matches that kick off from the reset time.</p>
      <p class="error" id="dialog-error" role="alert" hidden></p>`,
      `<button class="button secondary" data-action="close">Cancel</button>
      <button class="button danger" data-action="confirm-clear-matches" data-reset-at="${resetAt ?? ""}">Clear all matches</button>`);
    dialog.querySelector(".dialog-actions .secondary").focus();
  } catch (error) {
    notify(error.message);
  } finally {
    setBusy(false);
  }
}

async function clearMatches(resetAt) {
  setBusy(true);
  dialogError("");
  try {
    const result = await clearSavedMatches(resetAt);
    resultsGeneration++;
    window.clearTimeout(engineRetryTimer);
    showEngineStatus();
    unavailableEngines.clear();
    cancelReviewReports();
    reviewReports.clear();
    matches = [];
    state.page = 0;
    state.matchPair = null;
    state.matrixEngines = "latest";
    state.matchesEngines = null;
    rebuild();
    dialog.close();
    render();
    syncStatus.textContent = mflCheckStatus(result);
    scheduleMflCheck(result.nextCheckIn);
    notify("Saved matches cleared.");
  } catch (error) {
    dialogError(error.message);
  } finally {
    setBusy(false);
  }
}

function dialogError(message) {
  const error = dialog.querySelector("#dialog-error");
  error.hidden = !message;
  error.textContent = message;
}

function setBusy(value) {
  busy = value;
  syncButton.disabled = busy || syncing;
  if (!dialog.open) return;
  for (const button of dialog.querySelectorAll("button")) button.disabled = value;
}

async function removeMatch(id) {
  setBusy(true);
  dialogError("");
  try {
    await removeSavedMatch(id);
    matches = matches.filter(match => match.id !== id);
    rebuild();
    dialog.close();
    render();
    notify("Match removed. The analysis has been updated.");
  } catch (error) {
    dialogError(error.message);
  } finally {
    setBusy(false);
  }
}

function importStart() {
  imports = [];
  importName = "";
  showDialog("Import matches", "",
    `<div class="import-start">
      <div class="paste-group">
        <label class="field">Paste MFL match HTML
          <textarea id="pasted" aria-describedby="paste-hint" placeholder="Paste &lt;tr&gt;…&lt;/tr&gt; here" spellcheck="false" autofocus></textarea>
        </label>
        <small id="paste-hint">Copy the match row’s HTML from MFL. Paste one or more rows, or paste spreadsheet rows with column headers.</small>
        <button class="button primary" data-action="preview-paste">Preview pasted rows</button>
      </div>
      <div class="dropzone" id="dropzone">
        <b>Upload match data</b>
        <p>Drop an XLSX, CSV or TSV file here. The four MFL club tabs are recognised automatically.</p>
        <button class="button secondary" data-action="choose-file">Choose file</button>
        <input type="file" id="import-file" accept=".xlsx,.csv,.tsv,.txt" aria-label="Choose a match data file" hidden>
      </div>
    </div>
    <p class="import-info" id="import-status" role="status" hidden></p>
    <p class="error" id="dialog-error" role="alert" hidden></p>`,
    '<button class="button secondary" data-action="template">Download CSV template</button>', true);
}

async function openFile(file) {
  if (!file || busy) return;
  const status = dialog.querySelector("#import-status");
  status.textContent = "Reading spreadsheet…";
  status.hidden = false;
  setBusy(true);
  dialogError("");
  try {
    imports = await fromFile(file);
    importName = file.name;
    renderImport();
  } catch (error) {
    status.hidden = true;
    dialogError(error.message);
  } finally {
    setBusy(false);
    if (imports.length) updateImportReview();
  }
}

function previewPasted() {
  try {
    imports = fromPaste(dialog.querySelector("#pasted").value);
    importName = imports[0].name;
    renderImport();
  } catch (error) {
    dialogError(error.message);
  }
}

function renderImport() {
  const html = imports[0].kind === "html";
  const listing = imports.map((sheet, index) => {
    let mapping = "";
    if (!html) {
      const options = [[-1, "Unmapped"], ...sheet.headers.map((label, column) => [column, label || "Column " + (column + 1)])];
      const fields = FIELDS.map(([name, label]) => select("map-" + index + "-" + name, label, options, sheet.map[name])).join("");
      mapping = `<details${sheet.score < 11 ? " open" : ""}><summary>Map columns</summary><div class="mapping">${fields}</div></details>`;
    }
    return `<div class="sheet-card"><div class="sheet-line">
      <label class="sheet-toggle"><input type="checkbox" name="sheet-${index}" ${sheet.selected ? "checked" : ""}>
        ${escape(sheet.name)} <span class="sheet-checkbox"><small>${sheet.rows.length}${sheet.rows.length === 1 ? " row" : " rows"}</small></span></label>
      ${select("import-club-" + index, html ? "Club for these rows" : "Club for this sheet", clubOptions("Identify by row"), sheet.club)}
    </div>${mapping}</div>`;
  }).join("");
  showDialog("Review import", importName, `<div class="import-source">
    <p>${html ? "For a draw between two tracked clubs, select the club whose results you copied." : "Choose the sheets to import. Each row needs both formations, xG and ratings for the analysis."}</p>
    ${listing}
  </div><div id="review" aria-live="polite"></div><p class="error" id="dialog-error" role="alert" hidden></p>`,
  '<button class="button secondary" data-action="import">Choose another source</button><button class="button primary" id="confirm-import" data-action="confirm-import">Import matches</button>', true);
  updateImportReview();
}

function updateImportReview() {
  reviewed = review(imports, matches);
  const { rows, problems, duplicates, preview: examples } = reviewed;
  const preview = examples.map(({ match, duplicate, update }) => `<tr>${matchCells(analyseMatch(match))}
    <td>${duplicate ? "Duplicate" : update.length ? "Fill " + update.join(" and ") : "Ready"}</td></tr>`).join("");
  const errors = problems.length ? `<div class="import-errors"><b>${problems.length} ${problems.length === 1 ? "issue" : "issues"} to review</b>
    <ul>${problems.slice(0, 20).map(item => `<li>${escape(item.sheet)}${item.line ? " · row " + item.line : ""}. ${escape(item.error)}</li>`).join("")}</ul>
    ${problems.length > 20 ? "<p>The first 20 issues are shown.</p>" : ""}</div>` : "";
  const stats = rows.length + " ready · " + duplicates + (duplicates === 1 ? " duplicate" : " duplicates")
    + (problems.length ? " · " + problems.length + (problems.length === 1 ? " issue" : " issues") : "");
  dialog.querySelector("#review").innerHTML = `<p class="import-info">${stats}</p>${errors}${preview ? `
    <div class="table-scroll preview-rows" tabindex="0" role="region" aria-label="Match import preview">
      <table class="data-table"><thead><tr>${MATCH_HEADERS}<th>Status</th></tr></thead><tbody>${preview}</tbody></table>
    </div>` : ""}`;
  const button = dialog.querySelector("#confirm-import");
  button.textContent = rows.length ? "Import " + rows.length + (rows.length === 1 ? " valid match" : " valid matches") : "Import matches";
  button.disabled = !rows.length || busy;
}

async function saveImport() {
  if (!reviewed.rows.length) return;
  const { rows, duplicates } = reviewed;
  let inserted = 0;
  let skipped = duplicates;
  setBusy(true);
  dialogError("");
  try {
    const { resetAt } = await readSyncStatus();
    for (let start = 0; start < rows.length; start += IMPORT_SIZE) {
      dialog.querySelector(".import-info").textContent = "Saving " + Math.min(start + IMPORT_SIZE, rows.length) + " of " + rows.length + " matches…";
      const result = await importMatches(rows.slice(start, start + IMPORT_SIZE), imports[0].kind, resetAt);
      inserted += result.inserted;
      skipped += result.skipped;
    }
    await loadMatches();
    dialog.close();
    notify(inserted + (inserted === 1 ? " match saved" : " matches saved")
      + (skipped ? ". " + skipped + (skipped === 1 ? " duplicate skipped." : " duplicates skipped.") : "."));
  } catch (error) {
    try { await loadMatches(); } catch { /* A retry remains safe because imports are deduplicated. */ }
    dialogError((inserted ? inserted + " matches saved. " : "") + error.message);
  } finally {
    setBusy(false);
    if (dialog.open) updateImportReview();
  }
}

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "MFL-match-import.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.addEventListener("click", event => {
  const button = event.target.closest("button[data-action]");
  if (!button || busy) return;
  const { action, id } = button.dataset;
  const row = id ? model.rows.find(match => match.id === Number(id)) : null;
  switch (action) {
    case "import": importStart(); break;
    case "sync": void refreshFromMfl(true); break;
    case "close": dialog.close(); break;
    case "retry": start(); break;
    case "review-retry":
      for (const [id, entry] of reviewReports) {
        if (entry.error) reviewReports.delete(id);
      }
      render();
      break;
    case "cell": pairDetails(button.dataset); break;
    case "match": {
      if (currentView() === "review") {
        const detail = selectMatchReview(model, state.review).groups.flatMap(group => group.rows)
          .find(match => match.id === Number(id));
        if (detail) matchDetails(detail);
        break;
      }
      const engines = currentView() === "matches" ? state.matchesEngines : activePair?.engines;
      const detail = engines && row ? engineModel(model, engines).rows.find(match => match.id === row.id) : row;
      if (detail) matchDetails(detail);
      break;
    }
    case "remove": if (row) confirmRemove(row); break;
    case "confirm-remove": if (row) void removeMatch(row.id); break;
    case "clear-matches": void confirmClearMatches(); break;
    case "confirm-clear-matches": void clearMatches(button.dataset.resetAt ? Number(button.dataset.resetAt) : null); break;
    case "choose-file": dialog.querySelector("#import-file").click(); break;
    case "preview-paste": previewPasted(); break;
    case "confirm-import": void saveImport(); break;
    case "template": downloadTemplate(); break;
    case "all-engines":
    case "latest-engine":
      state[button.dataset.engineFilter] = action === "all-engines" ? null : "latest";
      state.page = 0;
      render(button.name);
      break;
    case "view-pair":
      Object.assign(state, { matchesClub: activePair.club, matchPair: activePair, matchesVenue: "", matchesEngines: activePair.engines, competition: "", query: "", page: 0 });
      dialog.close();
      navigate("matches");
      break;
    case "clear-pair":
      state.matchPair = null;
      state.page = 0;
      render();
      break;
    case "page":
      state.page = Number(button.dataset.page);
      render();
      document.querySelector(".pager .button:not(:disabled)")?.focus({ preventScroll: true });
      break;
  }
});

const regularFields = new Set(["club", "metric", "matrixOpponent", "matrixEngineOrder",
  "matchupsFormation", "matchupsMetric", "matchesClub", "competition", "matchesVenue"]);
const pickerFields = new Set(["pickerClub", "opponent", "ownOvr", "opponentOvr", "venue", "prior"]);
document.addEventListener("change", event => {
  const field = event.target;
  if (field.id === "import-file") {
    void openFile(field.files[0]);
    return;
  }
  const { name, value } = field;
  if (dialog.contains(field) && imports.length) {
    const sheet = name.match(/^sheet-(\d+)$/);
    const club = name.match(/^import-club-(\d+)$/);
    const map = name.match(/^map-(\d+)-(.+)$/);
    if (sheet) imports[Number(sheet[1])].selected = field.checked;
    if (club) imports[Number(club[1])].club = value;
    if (map) imports[Number(map[1])].map[map[2]] = Number(value);
    if (sheet || club || map) updateImportReview();
    return;
  }
  if (name === "matrixEngines" || name === "matchesEngines") {
    state[name] = new Set([...app.querySelectorAll(`input[name="${name}"]:checked`)].map(input => input.value));
    state.page = 0;
    render(name, value);
  } else if (regularFields.has(name)) {
    state[name] = value;
    state.page = 0;
    render(name);
  } else if (name?.startsWith("review-") && Object.hasOwn(state.review, name.slice(7))) {
    const setting = name.slice(7);
    state.review[setting] = value;
    if (setting === "club") state.review.formation = "";
    if (setting === "engine") state.review.compare = "";
    render(name);
  } else if (pickerFields.has(name)) {
    const key = name === "pickerClub" ? "club" : name;
    if (field.type === "number") {
      if (!value || !field.validity.valid) {
        field.value = state.picker[key];
        notify("Enter a whole number from " + field.min + " to " + field.max + ".");
        return;
      }
      state.picker[key] = field.valueAsNumber;
    } else state.picker[key] = value;
    render(name);
  }
});

document.addEventListener("submit", event => {
  if (event.target.id !== "match-search") return;
  event.preventDefault();
  state.query = new FormData(event.target).get("search").trim();
  state.page = 0;
  render("search");
});

dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
dialog.addEventListener("dragover", event => {
  const drop = event.target.closest("#dropzone");
  if (!drop) return;
  event.preventDefault();
  drop.classList.add("over");
});
dialog.addEventListener("dragleave", event => event.target.closest("#dropzone")?.classList.remove("over"));
dialog.addEventListener("drop", event => {
  const drop = event.target.closest("#dropzone");
  if (!drop) return;
  event.preventDefault();
  drop.classList.remove("over");
  void openFile(event.dataTransfer.files[0]);
});

document.querySelector(".skip-link").addEventListener("click", event => {
  event.preventDefault();
  document.querySelector("main").focus();
});
window.addEventListener("hashchange", () => render());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refreshFromMfl();
});
void start();
