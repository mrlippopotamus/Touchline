import { analyse, summarize } from "./analysis.js";
import { CLUBS, engineLabel, isAllowedMflCompetition, key, orderedEngines } from "./matches.js";
import { displayDate, escape, format, resultBadge, select } from "./views.js";

export const reviewDefaults = {
  club: CLUBS[0].name, size: "5", formation: "", venue: "", gap: "", engine: "", compare: "", minutes: "180",
};

const ovrBands = {
  close: difference => Math.abs(difference) <= 40,
  ahead: difference => difference > 40,
  behind: difference => difference < -40,
};
const percent = new Intl.NumberFormat("en-GB", {
  style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1,
});
const teamAverageFields = [
  "passes", "passesAccurate", "crosses", "clearances", "defensiveDuelsWon",
  "dribbledPast", "foulsCommitted", "yellowCards",
];

export function selectMatchReview(model, filters) {
  const competitive = model.rows.filter(row => (!row.status || row.status === "ENDED") && isAllowedMflCompetition(row.competition));
  const clubHistory = competitive.filter(row => row.club === filters.club);
  const engines = orderedEngines(clubHistory).filter(Boolean);
  const formations = [...new Map(clubHistory.map(row => [key(row.ourFormation), row.ourFormation])).values()]
    .sort((first, second) => first.localeCompare(second, "en-GB", { numeric: true }));
  const engine = engines.includes(filters.engine) ? filters.engine : "";
  const compare = engine && filters.compare !== engine && engines.includes(filters.compare) ? filters.compare : "";
  const selected = compare ? [engine, compare] : [engine];
  const gap = ovrBands[filters.gap];
  const baseline = analyse(engine ? competitive.filter(row => selected.includes(row.engineVersion)) : competitive);
  const matching = baseline.rows.filter(row => row.club === filters.club
    && (!filters.formation || key(row.ourFormation) === key(filters.formation))
    && (!filters.venue || row.venue === filters.venue)
    && (!gap || gap(row.ovrDiff)))
    .sort((first, second) => second.date.localeCompare(first.date) || second.id - first.id);
  const groups = selected.map(version => ({
    version,
    rows: (version ? matching.filter(row => row.engineVersion === version) : matching).slice(0, Number(filters.size)),
  }));
  const reportIds = [...new Set(groups.flatMap(group => group.rows.map(row => row.mflId).filter(Boolean)))];
  return { engines, engine, compare, formations, groups, reportIds };
}

function teamsInReview(row, reports) {
  const report = reports.get(row.mflId)?.report;
  return row.venue === "Home" ? [report?.home, report?.away] : [report?.away, report?.home];
}

function pairedReports(pairs, fields) {
  return pairs.filter(pair => pair.every(team =>
    fields.every(field => Number.isFinite(team?.[field]) && team[field] >= 0)));
}

function teamTotal(pairs, side, field) {
  return pairs.reduce((sum, pair) => sum + pair[side][field], 0);
}

function averagePerMatch(pairs, field) {
  const included = pairedReports(pairs, [field]);
  const count = included.length;
  return { count, values: [0, 1].map(side => count ? teamTotal(included, side, field) / count : null) };
}

function completionRate(pairs, attempts, completed) {
  const included = pairedReports(pairs, [attempts, completed])
    .filter(pair => pair.every(team => team[completed] <= team[attempts]));
  const values = [0, 1].map(side => {
    const totalAttempts = teamTotal(included, side, attempts);
    return totalAttempts ? teamTotal(included, side, completed) / totalAttempts : null;
  });
  return { count: included.length, values };
}

function matchContext(pairs) {
  const averages = Object.fromEntries(teamAverageFields.map(field => [field, averagePerMatch(pairs, field)]));
  const possession = pairedReports(pairs, ["passes"]).flatMap(([own, opponent]) => {
    const total = own.passes + opponent.passes;
    return total ? [own.passes / total] : [];
  });
  const ownPossession = possession.length ? possession.reduce((sum, share) => sum + share, 0) / possession.length : null;
  const cardReports = pairedReports(pairs, ["redCards"]);
  return {
    ...averages,
    possession: { count: possession.length, values: ownPossession === null ? [] : [ownPossession, 1 - ownPossession] },
    passCompletion: completionRate(pairs, "passes", "passesAccurate"),
    crossCompletion: completionRate(pairs, "crosses", "crossesAccurate"),
    redCards: { count: cardReports.length, values: [0, 1].map(side => cardReports.filter(pair => pair[side].redCards > 0).length) },
  };
}

function compareGoalMinutes(first, second) {
  return first.minute - second.minute || first.added - second.added;
}

function matchTiming(rows, pairs) {
  const timing = { count: 0, lateGoals: [0, 0], scoredFirst: { W: 0, D: 0, L: 0 }, concededFirst: { W: 0, D: 0, L: 0 } };
  for (const [index, row] of rows.entries()) {
    const [own, opponent] = pairs[index].map(team => team?.goalMinutes);
    if (!Array.isArray(own) || !Array.isArray(opponent) || own.length !== row.gf || opponent.length !== row.ga) continue;
    timing.count++;
    timing.lateGoals[0] += own.filter(goal => goal.minute >= 75).length;
    timing.lateGoals[1] += opponent.filter(goal => goal.minute >= 75).length;
    const [firstFor] = [...own].sort(compareGoalMinutes);
    const [firstAgainst] = [...opponent].sort(compareGoalMinutes);
    if (firstFor && (!firstAgainst || compareGoalMinutes(firstFor, firstAgainst) < 0)) timing.scoredFirst[row.result]++;
    else if (firstAgainst && (!firstFor || compareGoalMinutes(firstFor, firstAgainst) > 0)) timing.concededFirst[row.result]++;
  }
  return timing;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarizeReview(rows, reports) {
  const summary = summarize(rows);
  const teams = rows.map(row => teamsInReview(row, reports));
  const shotReports = pairedReports(teams, ["shots", "xG"]);
  const shotsFor = teamTotal(shotReports, 0, "shots");
  const shotsAgainst = teamTotal(shotReports, 1, "shots");
  const finishing = rows.reduce((sum, row) => sum + (row.gf - row.xgFor), 0);
  const players = new Map();
  for (const [own] of teams) {
    for (const stats of own?.players ?? []) {
      if (!players.has(stats.id)) players.set(stats.id, { id: stats.id, name: "", seconds: 0, chances: 0 });
      const player = players.get(stats.id);
      if (!player.name) player.name = stats.name;
      player.seconds += stats.seconds;
      player.chances += stats.chances;
    }
  }
  return {
    ...summary,
    shotMatches: shotReports.length, shotsFor, shotsAgainst,
    qualityFor: shotsFor ? teamTotal(shotReports, 0, "xG") / shotsFor : null,
    qualityAgainst: shotsAgainst ? teamTotal(shotReports, 1, "xG") / shotsAgainst : null,
    finishing: rows.length ? finishing / rows.length : null,
    medianAdjusted: median(rows.map(row => row.adjusted)),
    players: [...players.values()].map(player => ({ ...player, per90: 5400 * player.chances / player.seconds })),
    context: matchContext(teams),
    timing: matchTiming(rows, teams),
  };
}

function reviewFilters(selection, filters) {
  const alternativeEngines = selection.engines.filter(version => version !== selection.engine);
  const compareChoices = selection.engine ? [["", "No comparison"], ...alternativeEngines] : [["", "Select an engine first"]];
  return `<section class="panel" aria-labelledby="review-title">
    <div class="panel-heading"><div><h2 id="review-title">Match Review</h2>
      <p class="heading-meta">Recent competitive matches with saved stats. The same filters apply to each engine.</p></div></div>
    <div class="review-filters">
      ${select("review-club", "Club", CLUBS.map(club => club.name), filters.club)}
      ${select("review-size", "Recent matches", [["5", "Last 5 matches"], ["10", "Last 10 matches"]], filters.size)}
      ${select("review-formation", "Our formation", [["", "All formations"], ...selection.formations], filters.formation)}
      ${select("review-venue", "Venue", [["", "Either"], "Home", "Away"], filters.venue)}
      ${select("review-gap", "XI OVR gap", [["", "All gaps"], ["close", "Within 40 OVR"], ["ahead", "Over 40 OVR stronger"], ["behind", "Over 40 OVR weaker"]], filters.gap)}
      ${select("review-engine", "Engine version", [["", "All versions"], ...selection.engines], selection.engine)}
      ${select("review-compare", "Compare with", compareChoices, selection.compare)}
      ${select("review-minutes", "Minimum player minutes", [["0", "Any minutes"], "90", "180", "270", "450"], filters.minutes)}
    </div>
  </section>`;
}

function reviewHeading(version) {
  return version ? engineLabel(version) : "All engine versions";
}

function numberPair(first, second) {
  return format(first) + " / " + format(second);
}

function record(wins, draws, losses) {
  return wins + draws + losses ? `${wins} W · ${draws} D · ${losses} L` : "—";
}

function withCoverage(value, count, total) {
  return count > 0 && count < total ? value + `<small>${count} of ${total} matches</small>` : value;
}

function contextMetric(stats, field, formatter = format) {
  const { count, values } = stats.context[field];
  if (!count) return "—";
  const value = values.map(number => number === null ? "—" : formatter(number)).join(" / ");
  return withCoverage(value, count, stats.count);
}

function timingRecord(stats, field) {
  const { W, D, L } = stats.timing[field];
  return withCoverage(record(W, D, L), stats.timing.count, stats.count);
}

function comparisonTable(groups, sections, label, shotSummary = false) {
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${label}">
    <table class="data-table ${shotSummary ? "review-summary-table" : "review-context-table"}">
      <thead><tr><th scope="col">Metric</th>${groups.map(({ version, stats }) => `<th scope="col">
        ${escape(reviewHeading(version))}<small>${stats.count} ${stats.count === 1 ? "match" : "matches"}${shotSummary ? ` · ${stats.shotMatches} with shot data` : ""}</small></th>`).join("")}</tr></thead>
      ${sections.map(([heading, metrics]) => `<tbody>
        ${heading ? `<tr class="review-metric-group"><th scope="rowgroup" colspan="${groups.length + 1}">${heading}</th></tr>` : ""}
        ${metrics.map(([title, value]) => `<tr><th scope="row">${title}</th>
          ${groups.map(({ stats }) => `<td>${value(stats)}</td>`).join("")}</tr>`).join("")}
      </tbody>`).join("")}
    </table>
  </div>`;
}

function reviewSummary(groups, status) {
  const metrics = [
    ["Record", stats => record(stats.wins, stats.draws, stats.losses)],
    ["xG per match, for / against", stats => stats.count ? numberPair(stats.xgFor, stats.xgAgainst) : "—"],
    ["Shots per match, for / against", stats => !stats.shotMatches ? "—" :
      numberPair(stats.shotsFor / stats.shotMatches, stats.shotsAgainst / stats.shotMatches)
        + `<small>${stats.shotsFor} / ${stats.shotsAgainst} total shots</small>`],
    ["xG per shot, for / against", stats => numberPair(stats.qualityFor, stats.qualityAgainst)],
    ["Goals minus xG per match", stats => format(stats.finishing, true)],
    ["Median OVR-adjusted xG", stats => format(stats.medianAdjusted, true)],
    ["Average OVR-adjusted xG", stats => format(stats.count ? stats.adjusted : null, true)],
    ["Pass completion, us / opponent", stats => contextMetric(stats, "passCompletion", value => percent.format(value))],
    ["Clearances per match, us / opponent", stats => contextMetric(stats, "clearances")],
    ["Matches with red cards, us / opponent", stats => contextMetric(stats, "redCards", String)],
  ];
  return `<section class="panel section-gap" aria-labelledby="review-summary-title">
    <div class="panel-heading"><div><h2 id="review-summary-title">Match comparison</h2>
      <p class="heading-meta" role="status">${status.text}</p></div>
      ${status.retry ? '<button type="button" class="button" data-action="review-retry">Retry reports</button>' : ""}</div>
    ${comparisonTable(groups, [["", metrics]], "Match review summary", true)}
  </section>`;
}

function reviewContext(groups) {
  const sections = [
    ["Passing and wide play", [
      ["Estimated possession", stats => contextMetric(stats, "possession", value => percent.format(value))],
      ["Passes attempted per match", stats => contextMetric(stats, "passes")],
      ["Passes completed per match", stats => contextMetric(stats, "passesAccurate")],
      ["Crosses attempted per match", stats => contextMetric(stats, "crosses")],
      ["Cross completion", stats => contextMetric(stats, "crossCompletion", value => percent.format(value))],
    ]],
    ["Defending and discipline", [
      ["Defensive duels won per match", stats => contextMetric(stats, "defensiveDuelsWon")],
      ["Times dribbled past per match", stats => contextMetric(stats, "dribbledPast")],
      ["Fouls committed per match", stats => contextMetric(stats, "foulsCommitted")],
      ["Yellow cards per match", stats => contextMetric(stats, "yellowCards")],
    ]],
    ["Match timing", [
      ["Record after scoring first", stats => timingRecord(stats, "scoredFirst")],
      ["Record after conceding first", stats => timingRecord(stats, "concededFirst")],
      ["Goals from 75′", stats => stats.timing.count
        ? withCoverage(stats.timing.lateGoals.join(" / "), stats.timing.count, stats.count) : "—"],
    ]],
  ];
  return `<section class="panel section-gap" aria-labelledby="review-context-title">
    <div class="panel-heading"><div><h2 id="review-context-title">Match context</h2>
      <p class="heading-meta">Each pair shows your club’s figure followed by its opponents’.</p></div></div>
    ${comparisonTable(groups, sections, "Match context by engine")}
  </section>`;
}

function redCardFlag(own, opponent) {
  const ours = own?.redCards > 0;
  const theirs = opponent?.redCards > 0;
  if (!ours && !theirs) return "";
  const label = ours && theirs ? "Red cards · both teams" : ours ? "Red card · your club" : "Red card · opponent";
  return `<small class="review-red-card">${label}</small>`;
}

function recentReview(group, reports) {
  if (!group.rows.length) return '<p class="notice empty">No matches fit these filters for this engine.</p>';
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="Recent matches">
    <table class="data-table review-match-table">
      <thead><tr><th scope="col">Date / Competition</th><th scope="col">Opponent</th><th scope="col">Score</th><th scope="col">Formations</th>
        <th scope="col">XI OVR gap</th><th scope="col">xG for / against</th><th scope="col">Shots for / against</th></tr></thead>
      <tbody>${group.rows.map(row => {
        const [own, opponent] = teamsInReview(row, reports);
        return `<tr><td>${displayDate(row.date)}<small>${escape(row.competition)}</small></td>
          <th scope="row"><button class="text-button" data-action="match" data-id="${row.id}">${escape(row.opponent)}</button>
            <small>${row.venue}${group.version ? "" : " · " + escape(engineLabel(row.engineVersion))}</small></th>
          <td>${resultBadge(row.result)} <b>${row.gf}–${row.ga}</b>${redCardFlag(own, opponent)}</td>
          <td>${escape(row.ourFormation)}<small>vs ${escape(row.oppFormation)}</small></td>
          <td>${format(row.ovrDiff, true)}</td><td>${numberPair(row.xgFor, row.xgAgainst)}</td>
          <td>${own?.shots ?? "—"} / ${opponent?.shots ?? "—"}</td></tr>`;
      }).join("")}</tbody>
    </table>
  </div>`;
}

function chanceCreators(players, minimum) {
  const eligible = players.filter(player => player.seconds >= 60 * Number(minimum))
    .sort((first, second) => second.per90 - first.per90 || second.seconds - first.seconds || first.id.localeCompare(second.id));
  if (!eligible.length) {
    return `<p class="notice empty">${players.length ? "No players meet the minimum minutes." : "Player chance data is unavailable for these reports."}</p>`;
  }
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="Players ranked by chances created per 90">
    <table class="data-table review-player-table">
      <thead><tr><th scope="col">Player</th><th scope="col">Minutes</th><th scope="col">Chances created</th><th scope="col" aria-sort="descending">Chances per 90</th></tr></thead>
      <tbody>${eligible.map(player => `<tr><th scope="row"><a class="text-button" href="../#/players/${player.id}">${escape(player.name || "Player #" + player.id)}</a></th>
        <td>${Math.round(player.seconds / 60)}</td><td>${player.chances}</td><td><strong>${format(player.per90)}</strong></td></tr>`).join("")}</tbody>
    </table>
  </div>`;
}

export function matchReviewView(selection, filters, reports) {
  const controls = reviewFilters(selection, filters);
  if (!selection.groups.some(group => group.rows.length)) return controls + `<section class="panel section-gap">
    <p class="notice">No completed competitive matches with stats fit these filters.</p></section>`;

  const pending = selection.reportIds.some(id => !reports.has(id));
  const failures = selection.reportIds.filter(id => reports.get(id)?.error).length;
  const groups = selection.groups.map(group => ({ ...group, stats: summarizeReview(group.rows, reports) }));
  const status = {
    text: pending ? "Loading PlayMFL reports for this review…" :
      failures ? `${failures} PlayMFL ${failures === 1 ? "report could" : "reports could"} not be loaded.` : escape(filters.club),
    retry: !pending && failures > 0,
  };
  return controls + reviewSummary(groups, status) + reviewContext(groups) + groups.map((group, index) => `<section class="panel section-gap" aria-labelledby="review-games-${index}">
    <div class="panel-heading"><div><h2 id="review-games-${index}">${escape(reviewHeading(group.version))}</h2>
      <p class="heading-meta">Recent matches</p></div></div>
    ${recentReview(group, reports)}
    ${group.rows.length ? `<div class="review-player-heading"><h3>Chances created per 90</h3></div>
      ${pending && !group.stats.players.length ? '<p class="notice empty">Waiting for PlayMFL player stats…</p>' : chanceCreators(group.stats.players, filters.minutes)}` : ""}
  </section>`).join("") + `<details class="method">
    <summary>How Match Review is calculated</summary>
    <p><b>xG per shot</b> divides total xG by total shots. The shot figures use matches with both sides’ xG and shot counts.</p>
    <p><b>Goals minus xG</b> uses the saved matches in the review. The average and median adjusted xG use the same OVR model for both engines when comparing them.</p>
    <p><b>Completion rates</b> divide total completions by total attempts. Estimated possession averages the share of passes in each match. Team comparisons use matches with figures for both sides.</p>
    <p><b>Goal timing</b> uses matches where the goal times account for the saved score. First-goal records use matches with a clear scoring order. The 75′ totals include stoppage time.</p>
    <p><b>Chances per 90</b> uses reported chances and playing time for each player in the selected matches.</p>
  </details>`;
}
