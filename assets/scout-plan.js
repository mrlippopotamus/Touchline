import { analyse, DEFAULT_PRIOR } from "../results/analysis.js";
import { CLUBS, hasMatchAnalysis, key, orderedEngines } from "../results/matches.js";

const formationVariants = {
  att: "attack", attacking: "attack", def: "defend", defense: "defend",
  defence: "defend", defensive: "defend",
};
const ratings = value => Number.isFinite(value) && value > 0 && value <= 100;

export function scoutMatrixClub(clubId, squadId) {
  return CLUBS.find(club => club.mflClubId === clubId && (!squadId || club.mflSquadId === squadId)) ?? null;
}

function formationKey(value) {
  const text = key(value).replace(/[–—−]/gu, "-").replace(/\s*-\s*/gu, "-");
  const match = text.match(/^([\d-]+)(?:[ _]+|\()(.*)$/u);
  if (!match) return text;
  const variant = match[2].replace(/[()]/gu, "").trim();
  return match[1] + "_" + (formationVariants[variant] ?? variant);
}

function formationLayouts(definitions) {
  const layouts = new Map();
  for (const [code, positions] of Object.entries(definitions ?? {})) {
    if (!Array.isArray(positions)) continue;
    const slots = new Map(positions.filter(slot => Number.isInteger(slot?.index) && slot.index >= 0 && slot.index < 11
      && typeof slot.position === "string").map(slot => [slot.index, slot]));
    if (slots.size === 11) layouts.set(formationKey(code), { code, slots: [...slots.values()].sort((a, b) => a.index - b.index) });
  }
  return layouts;
}

function fillLineup(squad, slots) {
  const assigned = Array(slots.length).fill(null);

  // Reassign versatile players when it frees a slot for another eligible starter.
  function place(player, visited) {
    for (const [index, slot] of slots.entries()) {
      if (visited.has(index) || !player.positions.includes(slot.position)) continue;
      visited.add(index);
      if (!assigned[index] || place(assigned[index], visited)) {
        assigned[index] = player;
        return true;
      }
    }
    return false;
  }

  // Adding players in OVR order maximises the total across the occupied slots.
  let count = 0;
  for (const player of squad) {
    if (place(player, new Set()) && ++count === slots.length) break;
  }
  return {
    count,
    total: count === slots.length ? assigned.reduce((sum, player) => sum + player.overall, 0) : null,
    starters: slots.map((slot, index) => ({ ...slot, player: assigned[index] })),
  };
}

function recentFormations(recent, meetings) {
  const observed = recent.flatMap(row => row.team?.formation ? [row.team.formation] : []);
  const prior = meetings.flatMap(row => row.rival?.formation ? [row.rival.formation] : []);
  const formations = new Map();
  for (const code of observed.length ? observed : prior) {
    const id = formationKey(code);
    const previous = formations.get(id);
    formations.set(id, { code, count: (previous?.count ?? 0) + 1 });
  }
  const best = [...formations.values()].sort((a, b) => b.count - a.count)[0] ?? null;
  return { best, formations, count: observed.length || prior.length, source: observed.length ? "Recent matches" : "Head-to-head" };
}

function reportedEvidence(rows, source) {
  return rows.flatMap(row => {
    if (row.status !== "ENDED") return [];
    const [ours, theirs] = source === "recent" ? [row.rival, row.team] : [row.team, row.rival];
    if (!ours?.formation || !theirs?.formation || !Number.isFinite(ours.xG) || !Number.isFinite(theirs.xG)) return [];
    return [{
      id: row.id, source, ourFormation: ours.formation, oppFormation: theirs.formation,
      xgDiff: ours.xG - theirs.xG, ovrDiff: Number.isFinite(ours.overall) && Number.isFinite(theirs.overall)
        ? ours.overall - theirs.overall : null, engineVersion: row.engineVersion,
    }];
  });
}

function uniqueEvidence(samples) {
  const seen = new Set();
  return samples.filter(sample => {
    if (!sample.id) return true;
    const id = String(sample.id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function gradeFormation(samples, lineup, outlook, opponent, model, engine) {
  const counts = { matrix: 0, meetings: 0, recent: 0 };
  const sourceWeights = { matrix: 1, meetings: 2, recent: 0.75 };
  let score = 0;
  let weightSum = 0;
  let matching = 0;
  for (const sample of samples) {
    const frequency = outlook.formations.get(formationKey(sample.oppFormation))?.count ?? 0;
    const formationWeight = frequency && outlook.best ? frequency / outlook.best.count : 0.35;
    if (frequency) matching++;
    const engineWeight = engine && sample.engineVersion && sample.engineVersion !== engine ? 0.5 : 1;
    const weight = sourceWeights[sample.source] * formationWeight * engineWeight;
    const expected = Number.isFinite(sample.ovrDiff) ? model.intercept + model.slope * sample.ovrDiff : 0;
    score += weight * (sample.xgDiff - expected);
    weightSum += weight;
    counts[sample.source]++;
  }
  const lineupAdjustment = Number.isFinite(lineup.total) && Number.isFinite(opponent?.team.overall)
    ? model.slope * (lineup.total - opponent.team.overall) : 0;
  return { score: score / (weightSum + DEFAULT_PRIOR) + lineupAdjustment, counts, matches: samples.length, matching };
}

const channels = [
  { label: "Left flank", attack: ["LW", "LM", "LWB"], defence: ["RB", "RWB"], x: 0.85 },
  { label: "Centre", attack: ["ST", "CF", "CAM"], defence: ["CB"], x: 0.5 },
  { label: "Right flank", attack: ["RW", "RM", "RWB"], defence: ["LB", "LWB"], x: 0.15 },
];

function attackRating(player, field) {
  return ratings(player.attributes?.[field]) ? player.attributes[field] : player.overall;
}

function compareChannels(lineup, opponents) {
  if (!lineup) return [];
  return channels.flatMap(channel => {
    const attackers = lineup.starters.filter(slot => slot.player && channel.attack.includes(slot.position))
      .sort((first, second) => attackRating(second.player, "pace") - attackRating(first.player, "pace"));
    const defenders = opponents.filter(player => channel.defence.includes(player.position));
    const cover = defenders.length ? defenders : opponents.filter(player => player.position === "CB" && Number.isFinite(player.x));
    const ordered = [...cover].sort((a, b) => Math.abs((a.x ?? 0.5) - channel.x) - Math.abs((b.x ?? 0.5) - channel.x));
    const starter = attackers[0];
    const rival = ordered[0];
    if (!starter || !rival) return [];
    const ourPace = starter.player.attributes?.pace;
    const theirPace = rival.attributes?.pace;
    const pace = ratings(ourPace) && ratings(theirPace);
    const ours = pace ? ourPace : starter.player.overall;
    const theirs = pace ? theirPace : rival.overall;
    if (!ratings(ours) || !ratings(theirs)) return [];
    return [{ channel: channel.label, starter, rival, metric: pace ? "Pace" : "OVR", ours, theirs, gap: ours - theirs }];
  });
}

export function buildMatchPlan({ definitions, squad, matrixClub, matrixRows, recent, meetings, kickoff }) {
  const layouts = formationLayouts(definitions);
  const active = [...new Map(squad.filter(player => player.id && ratings(player.overall) && player.retirement !== 0)
    .map(player => [player.id, player])).values()]
    .sort((a, b) => b.overall - a.overall || a.id.localeCompare(b.id));
  const eligible = matrixRows.filter(match => hasMatchAnalysis(match) && (!match.status || match.status === "ENDED")
    && (!kickoff || Date.parse(match.date) < kickoff));
  const clubRows = matrixClub ? eligible.filter(row => row.club === matrixClub.name) : [];
  const engine = orderedEngines(clubRows).find(Boolean) ?? null;
  const matrix = analyse(clubRows.length ? eligible.filter(row => !engine || row.engineVersion === engine) : []);
  const clubEvidence = matrix.rows.filter(row => row.club === matrixClub?.name)
    .map(row => ({ ...row, id: row.mflId || (/^\d+$/u.test(row.reference) ? row.reference : null), source: "matrix" }));
  const outlook = recentFormations(recent, meetings);
  const opponent = recent.find(row => row.team?.lineup?.length)
    ?? meetings.filter(row => row.rival?.lineup?.length).map(row => ({ ...row, team: row.rival, fromMeeting: true }))[0]
    ?? null;
  const oppositionLayout = layouts.get(formationKey(opponent?.team.formation));
  const slots = new Map(oppositionLayout?.slots.map(slot => [slot.index, slot]));
  const opponents = (opponent?.team.lineup ?? []).map(player => ({
    ...player, position: slots.get(player.index)?.position ?? player.position, x: slots.get(player.index)?.x,
  }));
  const samples = uniqueEvidence([
    ...reportedEvidence(meetings, "meetings"), ...clubEvidence, ...reportedEvidence(recent, "recent"),
  ]);
  const lineups = [...layouts].map(([id, layout]) => ({ id, code: layout.code, ...fillLineup(active, layout.slots) }));
  const candidates = lineups.flatMap(lineup => {
    const relevant = samples.filter(sample => formationKey(sample.ourFormation) === lineup.id);
    return lineup.count === 11 && relevant.length ? [{ ...lineup, ...gradeFormation(relevant, lineup, outlook, opponent, matrix, engine) }] : [];
  }).sort((a, b) => b.score - a.score || b.matches - a.matches || b.total - a.total);
  const pick = candidates[0] ?? null;
  const lineup = pick ?? lineups.sort((a, b) => b.count - a.count || (b.total ?? 0) - (a.total ?? 0))[0] ?? null;
  const weaknesses = opponents.filter(player => player.position && player.position !== "GK" && ratings(player.overall))
    .sort((a, b) => a.overall - b.overall).slice(0, 2);
  return {
    candidates: candidates.slice(0, 3), pick, lineup, weaknesses, matchups: compareChannels(lineup, opponents),
    opponent, outlook, engine, matrixCount: clubEvidence.length, evidenceCount: samples.length,
  };
}
