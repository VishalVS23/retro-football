/**
 * Free agency (Stage 6c). Pure logic, no Phaser.
 *
 * The offseason between the re-sign window and the next season. When it opens (season `year` is
 * over, every deal signed now starts in `year + 1`):
 *  - each team gets a plan for the coming season (contend / retool / rebuild);
 *  - AI teams re-sign some of their expiring players (a new deal starting next season, like the
 *    user's extensions); the rest, and the user's players without a new deal, join the pool
 *    (`League.freeAgents`) with whoever was already there;
 *  - players who sat a whole season unsigned retire (nobody else retires until Stage 12).
 * Then `FA.days` days. Each day AI teams bid on the players they need (by need, plan and cap space),
 * the user may bid too (6c-2), and at the end of the day players compare offers: money, years and
 * guarantees against what they'd ask THAT team (winning, a starting job and loyalty to their old team
 * are in the ask), plus the role promised. Stars take longer to decide; everyone's bar drops a little
 * each day. Players left unsigned stay in the pool.
 */
import { createRng, type Rng } from '../sim/rng';
import { currentAbility, type Player } from '../players/player';
import { ACTIVE_MAX, PEAK_AGE, PRACTICE_MAX, ROSTER_TARGET, STARTERS } from '../players/positions';
import { PRACTICE } from './practice';
const PRACTICE_AGE = PRACTICE.maxAge;
import { teamRatings, FILLER_QUALITY, type League } from '../league/league';
import { askingPrice, offerWorth, wouldStart, type Ask } from './agents';
import { capFor, floorFor, hitIn, lastYear, makeContract, marketValue, minSalary, MARKET, MAX_OVERPAY } from './contracts';
import { contractFromOffer, expectedRole, MILESTONES, termsWorth, type RoleId, type SheetOffer } from './negotiation';

export type TeamPlan = 'contend' | 'retool' | 'rebuild';
export const PLAN_WORDS: Record<TeamPlan, string> = { contend: 'CONTENDING', retool: 'RETOOLING', rebuild: 'REBUILDING' };

/** Free agency tuning. Not on-field feel, so here rather than in feel.ts (like CAP / NEGOTIATION). */
export const FA = {
  days: 5,
  /** How many teams contend / rebuild (the rest retool). */
  contendTeams: 10,
  rebuildTeams: 10,
  /** Team strength for the plan: rating (in standard deviations) x this + (win share - 0.5) x winWeight. */
  ratingWeight: 0.6,
  winWeight: 1.6,
  /** AI teams keep an expiring starter / backup with this chance (if they can pay his ask). */
  keepStarter: 0.75,
  keepBackup: 0.3,
  /** Rebuilding teams keep veterans (past peak + 2) this much less often. */
  rebuildKeepVet: 0.3,
  /** Bids: his ask for that team x this by plan, +/- bidNoise. */
  bidMult: { contend: 1.05, retool: 1.0, rebuild: 0.95 } as Record<TeamPlan, number>,
  bidNoise: 0.06,
  /** A team never has more than this many bids out at once. */
  maxBids: 6,
  /** Each day his bar (share of his ask an offer must be worth) drops this much. */
  dailyDrop: 0.05,
  /** Players this good or better take their time: chance to decide on day d = starBase + starPerDay x (d - 1). */
  starRating: 14,
  starBase: 0.3,
  starPerDay: 0.2,
  /** Everyone else decides this often once an offer clears his bar. */
  decideChance: 0.8,
  /** Score for a team's need: a starter upgrade (rating points x position value) + a depth spot. */
  depthNeed: 1.2,
  /** Plan adjustments to a player's appeal: rebuilding teams want youth, contenders proven starters. */
  rebuildVet: 0.35,
  rebuildYoung: 1.3,
  contendStarter: 1.2,
  /** A team whose payroll next season is under the cap floor bids this much more, and on anyone who'd play for it. */
  floorBoost: 1.25,
};

const FA_SALT = 0xf4ee;

/** One offer on the table: a SheetOffer from `team`, made on `day`. */
export interface Bid extends SheetOffer {
  team: number;
  day: number;
}

export interface Signing {
  playerId: number;
  teamId: number;
  perYear: number;
  years: number;
  day: number;
}

/** The free agency in progress (kept in `League.fa`). */
export interface FreeAgency {
  /** The season just finished (deals start in year + 1). */
  year: number;
  /** The day being played (1..FA.days); FA.days + 1 = over. */
  day: number;
  /** Offers on the table, by player id. */
  bids: Record<number, Bid[]>;
  /** The team each pool player last played for (loyalty), by player id. */
  lastTeam: Record<number, number>;
  /** Everyone signed in this free agency, in order. */
  signed: Signing[];
}

/** What the players' asks are judged on (last season). */
export interface FaContext {
  /** Average game rating last season, by player id. */
  form: ReadonlyMap<number, number>;
  /** Win share last season, by team id. */
  winPct: readonly number[];
  userTeamId: number | null;
  /** His chance of earning an incentive (6b-2; missing = no incentives counted). */
  chance?: (p: Player) => number;
}

export type FaEvent =
  | { kind: 'signed'; playerId: number; teamId: number; perYear: number; years: number; mine: boolean; userBid: boolean }
  | { kind: 'wantsMore'; playerId: number; perYear: number }
  | { kind: 'waiting'; playerId: number; offers: number }
  /** Your bid was dropped: your roster is full or it no longer fits under next season's cap. */
  | { kind: 'noRoom'; playerId: number };

export const isOver = (fa: FreeAgency) => fa.day > FA.days;

const rngFor = (seed: number, year: number, day: number) => createRng((seed ^ FA_SALT ^ Math.imul(year, 0x9e3779b1) ^ Math.imul(day + 1, 0x85ebca6b)) >>> 0);

/** Each team's plan for the coming season, from its roster strength and last season's record. */
export function teamPlans(league: League, winPct: readonly number[]): TeamPlan[] {
  const overall = league.teams.map((t) => teamRatings(league, t.id).overall);
  const mean = overall.reduce((a, b) => a + b, 0) / overall.length;
  const sd = Math.sqrt(overall.reduce((a, b) => a + (b - mean) ** 2, 0) / overall.length) || 1;
  const strength = league.teams.map((t, i) => ((overall[i] - mean) / sd) * FA.ratingWeight + ((winPct[t.id] ?? 0.5) - 0.5) * FA.winWeight);
  const order = league.teams.map((t) => t.id).sort((a, b) => strength[b] - strength[a] || a - b);
  const plans: TeamPlan[] = league.teams.map(() => 'retool');
  order.forEach((id, i) => {
    if (i < FA.contendTeams) plans[id] = 'contend';
    else if (i >= order.length - FA.rebuildTeams) plans[id] = 'rebuild';
  });
  return plans;
}

/** Cap space in `season` ($K): its cap less every rostered player's hit then (contracts + new deals) and charges for that season. */
export function spaceIn(league: League, teamId: number, season: number): number {
  const t = league.teams[teamId];
  let used = 0;
  for (const id of [...t.roster, ...t.practice]) used += hitIn(league.players[id], season);
  for (const d of t.dead ?? []) if (d.year === season) used += d.amount;
  return capFor(season) - used;
}

/** Roster players with a deal for `season`. */
const signedFor = (league: League, teamId: number, season: number) => league.teams[teamId].roster.filter((id) => hitIn(league.players[id], season) > 0).length;

const pastPeak = (p: Player) => p.age - PEAK_AGE[p.position];

/** How much a team wants him (0 = not at all): a starter upgrade x position value, plus a depth spot it needs. */
export function needScore(league: League, teamId: number, p: Player, plan: TeamPlan): number {
  const same = league.teams[teamId].roster
    .map((id) => league.players[id])
    .filter((q) => q.position === p.position)
    .map(currentAbility)
    .sort((a, b) => b - a);
  const r = currentAbility(p);
  const slots = STARTERS[p.position];
  const worstStarter = same.length >= slots ? same[slots - 1] : FILLER_QUALITY;
  const upgrade = Math.max(0, r - worstStarter) * Math.max(0.3, MARKET.position[p.position]);
  const depth = same.length < ROSTER_TARGET[p.position] ? FA.depthNeed : 0;
  let score = upgrade + depth;
  if (plan === 'rebuild') score *= pastPeak(p) > 1 ? FA.rebuildVet : p.age <= 25 ? FA.rebuildYoung : 1;
  if (plan === 'contend' && upgrade > 0) score *= FA.contendStarter;
  return score;
}

/** What he asks a given team for (his old team gets his loyalty). */
export function askFor(league: League, fa: FreeAgency, ctx: FaContext, p: Player, teamId: number): Ask {
  const mates = league.teams[teamId].roster.map((id) => league.players[id]);
  return askingPrice(p, {
    year: fa.year + 1,
    teamId,
    own: fa.lastTeam[p.id] === teamId,
    winPct: ctx.winPct[teamId] ?? 0.5,
    starter: wouldStart(p, mates),
    form: ctx.form.get(p.id) ?? null,
  });
}

/** The role he expects on a team (for the role promise). */
export function roleOn(league: League, teamId: number, p: Player): RoleId {
  const mates = league.teams[teamId].roster.map((id) => league.players[id]).filter((q) => q.id !== p.id);
  const starter = wouldStart(p, mates);
  const best = !mates.some((q) => q.position === p.position && currentAbility(q) > currentAbility(p));
  return expectedRole(p, starter, best);
}

/** How a bid looks to him: worth / what he asks that team (1 = exactly his ask). */
export function bidRatio(league: League, fa: FreeAgency, ctx: FaContext, p: Player, bid: Bid): number {
  const ask = askFor(league, fa, ctx, p, bid.team);
  // The incentive chance is only worked out when there's an incentive (it reads a season of box scores).
  const terms = termsWorth(p, bid, { expected: roleOn(league, bid.team, p), chance: bid.incentive > 0 ? (ctx.chance?.(p) ?? 0) : 0 });
  return (offerWorth(bid, ask) * terms.ratio + terms.extra) / Math.max(1, ask.perYear);
}

/** His bar on a day: the share of his ask an offer must be worth. */
export const barOn = (day: number) => 1 - FA.dailyDrop * (day - 1);

/** Players out of contract after `year` with no new deal. */
const expiring = (league: League, teamId: number, year: number) =>
  league.teams[teamId].roster.filter((id) => {
    const p = league.players[id];
    return !p.extension && (!p.contract || lastYear(p.contract) <= year);
  });

function toPool(league: League, fa: FreeAgency, teamId: number, id: number, year: number) {
  const t = league.teams[teamId];
  const p = league.players[id];
  t.roster = t.roster.filter((x) => x !== id);
  delete p.contract;
  delete p.promise;
  delete p.demand;
  p.faSince = year + 1;
  fa.lastTeam[id] = teamId;
  if (league.talks) delete league.talks[id];
  league.freeAgents = [...(league.freeAgents ?? []).filter((x) => x !== id), id];
}

export interface FaOpening {
  plans: TeamPlan[];
  /** Per team: who re-signed (a new deal from next season) and who went to the pool. */
  teams: { resigned: number[]; left: number[] }[];
  retired: number[];
}

/**
 * Opens free agency after season `year`: plans, AI re-signings, the pool, retirements, and the first
 * day's AI bids. Changes the league in place (`League.fa`, `Team.plan`).
 */
export function openFreeAgency(league: League, seed: number, year: number, ctx: FaContext): FaOpening {
  const rng = rngFor(seed, year, 0);
  const fa: FreeAgency = { year, day: 1, bids: {}, lastTeam: {}, signed: [] };
  league.fa = fa;
  const plans = teamPlans(league, ctx.winPct);
  league.teams.forEach((t) => (t.plan = plans[t.id]));
  // Players who sat out a whole season retire (old saves: no date yet = they get one more chance).
  const retired: number[] = [];
  for (const id of league.freeAgents ?? []) {
    const p = league.players[id];
    if (p.faSince === undefined) p.faSince = year + 1;
    else if (p.faSince <= year) {
      p.retired = year;
      delete p.faSince;
      retired.push(id);
    }
  }
  league.freeAgents = (league.freeAgents ?? []).filter((id) => !retired.includes(id));
  const next = year + 1;
  const min = minSalary(next);
  const teams = league.teams.map((t) => {
    const due = expiring(league, t.id, year)
      .map((id) => league.players[id])
      .sort((a, b) => currentAbility(b) - currentAbility(a));
    const resigned: number[] = [];
    const left: number[] = [];
    if (t.id === ctx.userTeamId) {
      for (const p of due) {
        toPool(league, fa, t.id, p.id, year);
        left.push(p.id);
      }
      return { resigned, left };
    }
    const mates = t.roster.map((id) => league.players[id]);
    for (const p of due) {
      const starter = wouldStart(p, mates);
      let keep = starter ? FA.keepStarter : FA.keepBackup;
      if (plans[t.id] === 'rebuild' && pastPeak(p) > 2) keep *= FA.rebuildKeepVet;
      const ask = askingPrice(p, { year: next, teamId: t.id, own: true, winPct: ctx.winPct[t.id] ?? 0.5, starter, form: ctx.form.get(p.id) ?? null });
      const open = ACTIVE_MAX - signedFor(league, t.id, next) - 1;
      const room = spaceIn(league, t.id, next) - min * Math.max(0, open);
      if (rng.next() < keep && ask.perYear <= Math.max(min, marketValue(p, next) * MAX_OVERPAY) && ask.perYear <= room) {
        p.extension = makeContract(rng, p, next, ask.perYear, ask.years);
        resigned.push(p.id);
      } else {
        toPool(league, fa, t.id, p.id, year);
        left.push(p.id);
      }
    }
    return { resigned, left };
  });
  aiBids(league, fa, rng, ctx);
  return { plans, teams, retired };
}

/** Money a team has promised in bids still on the table ($K a season). */
function pendingFor(fa: FreeAgency, teamId: number): { money: number; count: number; players: Set<number> } {
  let money = 0;
  let count = 0;
  const players = new Set<number>();
  for (const [id, bids] of Object.entries(fa.bids))
    for (const b of bids)
      if (b.team === teamId) {
        money += b.perYear;
        count++;
        players.add(Number(id));
      }
  return { money, count, players };
}

/** The user's room for a new bid next season: cap space less bids already out and the minimum for every other open spot. */
export function bidRoom(league: League, fa: FreeAgency, teamId: number): number {
  const next = fa.year + 1;
  const pend = pendingFor(fa, teamId);
  return spaceIn(league, teamId, next) - pend.money;
}

/** AI teams place the day's bids. */
function aiBids(league: League, fa: FreeAgency, rng: Rng, ctx: FaContext) {
  const next = fa.year + 1;
  const min = minSalary(next);
  const pool = (league.freeAgents ?? []).map((id) => league.players[id]);
  const daysLeft = FA.days - fa.day + 1;
  for (const t of league.teams) {
    if (t.id === ctx.userTeamId) continue;
    const plan = t.plan ?? 'retool';
    const pend = pendingFor(fa, t.id);
    const open = ACTIVE_MAX - t.roster.length - pend.count;
    if (open <= 0) continue;
    const want = Math.min(FA.maxBids - pend.count, Math.ceil(open / daysLeft) + 1);
    if (want <= 0) continue;
    const targets = pool
      .filter((p) => !pend.players.has(p.id))
      .map((p) => ({ p, score: needScore(league, t.id, p, plan) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || currentAbility(b.p) - currentAbility(a.p));
    let space = spaceIn(league, t.id, next) - pend.money;
    // Under the floor: pay up (the cap floor is a minimum spend).
    const short = floorFor(next) - (capFor(next) - space) > 0;
    const mult = FA.bidMult[plan] * (short ? FA.floorBoost : 1);
    let made = 0;
    let openLeft = open;
    for (const { p } of targets) {
      if (made >= want) break;
      const ask = askFor(league, fa, ctx, p, t.id);
      const market = marketValue(p, next);
      const perYear = Math.max(min, Math.round(Math.min(ask.perYear * mult * rng.range(1 - FA.bidNoise, 1 + FA.bidNoise), Math.max(min, market * MAX_OVERPAY))));
      if (perYear > space - min * Math.max(0, openLeft - 1)) continue;
      const years = plan === 'rebuild' && pastPeak(p) > 0 ? Math.min(ask.years, 2) : ask.years;
      const bid: Bid = { team: t.id, day: fa.day, perYear, years, guarantee: ask.guarantee, role: roleOn(league, t.id, p), incentive: 0 };
      fa.bids[p.id] = [...(fa.bids[p.id] ?? []), bid];
      space -= perYear;
      openLeft--;
      made++;
    }
  }
}

/** Places (or replaces) the user's bid on a player. */
export function placeBid(fa: FreeAgency, playerId: number, teamId: number, offer: SheetOffer) {
  fa.bids[playerId] = [...(fa.bids[playerId] ?? []).filter((b) => b.team !== teamId), { ...offer, team: teamId, day: fa.day }];
}

export function withdrawBid(fa: FreeAgency, playerId: number, teamId: number) {
  const left = (fa.bids[playerId] ?? []).filter((b) => b.team !== teamId);
  if (left.length) fa.bids[playerId] = left;
  else delete fa.bids[playerId];
}

/** Signs him to a team from a bid: a deal from next season, off the pool, bids on him gone. */
function sign(league: League, fa: FreeAgency, p: Player, bid: Bid, userTeamId: number | null): Signing {
  const next = fa.year + 1;
  const t = league.teams[bid.team];
  p.contract = contractFromOffer(bid, next, MILESTONES[p.position]);
  delete p.faSince;
  delete p.extension;
  if (bid.team === userTeamId) p.promise = { role: bid.role, year: next };
  t.roster = [...t.roster, p.id];
  league.freeAgents = (league.freeAgents ?? []).filter((id) => id !== p.id);
  delete fa.bids[p.id];
  const s: Signing = { playerId: p.id, teamId: bid.team, perYear: bid.perYear, years: bid.years, day: fa.day };
  fa.signed.push(s);
  return s;
}

/**
 * Ends the day: every player with offers weighs them; then (unless it was the last day) AI teams bid
 * for the next one. Returns what happened (signings, and answers to the user's bids).
 */
export function nextDay(league: League, seed: number, ctx: FaContext): FaEvent[] {
  const fa = league.fa;
  if (!fa || isOver(fa)) return [];
  const rng = rngFor(seed, fa.year, fa.day);
  const events: FaEvent[] = [];
  const last = fa.day === FA.days;
  const bar = barOn(fa.day);
  const next = fa.year + 1;
  // Best players first: they set the market.
  const ids = Object.keys(fa.bids)
    .map(Number)
    .sort((a, b) => currentAbility(league.players[b]) - currentAbility(league.players[a]) || a - b);
  for (const id of ids) {
    const p = league.players[id];
    const bids = fa.bids[id];
    if (!bids?.length) continue;
    const userBid = bids.some((b) => b.team === ctx.userTeamId);
    const ranked = bids
      .map((b) => ({ b, ratio: bidRatio(league, fa, ctx, p, b) }))
      .sort((a, b) => b.ratio - a.ratio || a.b.team - b.b.team);
    const star = currentAbility(p) >= FA.starRating;
    const decide = last || rng.next() < (star ? FA.starBase + FA.starPerDay * (fa.day - 1) : FA.decideChance);
    // Teams that filled up or ran out of room since bidding drop out.
    const able = ranked.filter(({ b }) => league.teams[b.team].roster.length < ACTIVE_MAX && spaceIn(league, b.team, next) >= b.perYear);
    const best = able[0];
    const userDropped = userBid && !able.some(({ b }) => b.team === ctx.userTeamId);
    if (userDropped) events.push({ kind: 'noRoom', playerId: id });
    if (best && best.ratio >= bar && decide) {
      const s = sign(league, fa, p, best.b, ctx.userTeamId);
      events.push({ kind: 'signed', playerId: id, teamId: s.teamId, perYear: s.perYear, years: s.years, mine: s.teamId === ctx.userTeamId, userBid: userBid && !userDropped });
      continue;
    }
    fa.bids[id] = able.map((x) => x.b);
    if (!fa.bids[id].length) delete fa.bids[id];
    if (userBid && !userDropped && ctx.userTeamId !== null) {
      const mine = ranked.find((x) => x.b.team === ctx.userTeamId)!;
      if (mine.ratio < barOn(fa.day + 1)) {
        const ask = askFor(league, fa, ctx, p, ctx.userTeamId);
        events.push({ kind: 'wantsMore', playerId: id, perYear: Math.max(minSalary(next), Math.round((ask.perYear * barOn(fa.day + 1)) / 100) * 100) });
      } else events.push({ kind: 'waiting', playerId: id, offers: bids.length });
    }
  }
  fa.day++;
  if (isOver(fa)) fa.bids = {};
  else aiBids(league, fa, rng, ctx);
  return events;
}

/** Plays out whatever days are left (START NEXT SEASON before the last day). */
export function finishFreeAgency(league: League, seed: number, ctx: FaContext): FaEvent[] {
  const out: FaEvent[] = [];
  while (league.fa && !isOver(league.fa)) out.push(...nextDay(league, seed, ctx));
  return out;
}

/** How many teams have an offer out for him (shown, not the amounts). */
export function interest(fa: FreeAgency, playerId: number, exceptTeam: number | null = null): number {
  return (fa.bids[playerId] ?? []).filter((b) => b.team !== exceptTeam).length;
}

/** A light check of a saved free agency (null = drop it). */
export function sanitizeFa(raw: unknown, players: number, teams: number): FreeAgency | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as FreeAgency;
  if (!Number.isInteger(f.year) || !Number.isInteger(f.day) || f.day < 1 || f.day > FA.days + 1) return null;
  if (!f.bids || typeof f.bids !== 'object' || !f.lastTeam || typeof f.lastTeam !== 'object' || !Array.isArray(f.signed)) return null;
  const okTeam = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < teams;
  for (const [k, bids] of Object.entries(f.bids)) {
    const id = Number(k);
    if (!(id >= 0 && id < players) || !Array.isArray(bids) || !bids.every((b) => b && okTeam(b.team) && typeof b.perYear === 'number' && Number.isInteger(b.years) && typeof b.guarantee === 'number'))
      delete f.bids[id];
  }
  return f;
}


/** 6c-3c: signing free agents in the regular season (one-season deals, answered at once). */
export const IN_SEASON = {
  /** The last week you can sign anyone (no signings in the playoffs). */
  lastWeek: 18,
  /** His price in week 1: this share of his market value, dropping weeklyDrop a week, never below the minimum. */
  startShare: 0.7,
  weeklyDrop: 0.05,
};

/** Is the in-season market open in this week? */
export const inSeasonOpen = (week: number) => week >= 1 && week <= IN_SEASON.lastWeek;

/** His price for the rest of this season ($K), rounded to $100K. */
export function inSeasonPrice(p: Player, year: number, week: number): number {
  const share = Math.max(0, IN_SEASON.startShare - IN_SEASON.weeklyDrop * (week - 1));
  return Math.max(minSalary(year), Math.round((marketValue(p, year) * share) / 100) * 100);
}

export type SignCheck = { ok: true } | { ok: false; reason: string };

/** Can this team sign him now, to the active roster at `perYear`, or (practice) to the practice squad? */
export function inSeasonCheck(league: League, teamId: number, p: Player, year: number, week: number, perYear: number, practice: boolean): SignCheck {
  const t = league.teams[teamId];
  if (!inSeasonOpen(week)) return { ok: false, reason: 'THE MARKET IS CLOSED UNTIL FREE AGENCY' };
  if (!(league.freeAgents ?? []).includes(p.id)) return { ok: false, reason: 'HE IS NOT A FREE AGENT' };
  const space = spaceIn(league, teamId, year);
  if (practice) {
    if (p.age > PRACTICE_AGE) return { ok: false, reason: `ONLY PLAYERS ${PRACTICE_AGE} OR YOUNGER GO ON THE PRACTICE SQUAD` };
    if (t.practice.length >= PRACTICE_MAX) return { ok: false, reason: `THE PRACTICE SQUAD IS FULL (${PRACTICE_MAX})` };
    if (space < minSalary(year, true)) return { ok: false, reason: 'NOT ENOUGH CAP ROOM THIS SEASON' };
    return { ok: true };
  }
  if (t.roster.length >= ACTIVE_MAX) return { ok: false, reason: `YOUR ROSTER IS FULL (${ACTIVE_MAX}): RELEASE SOMEONE FIRST` };
  if (space < perYear) return { ok: false, reason: `NOT ENOUGH CAP ROOM THIS SEASON (${Math.round(space / 100) / 10}M LEFT)` };
  return { ok: true };
}

/** Signs him for the rest of this season: a one-season deal (or a practice deal). Changes the league in place. */
export function signInSeason(league: League, teamId: number, p: Player, year: number, offer: SheetOffer, practice: boolean): void {
  const t = league.teams[teamId];
  if (practice) {
    p.contract = { signed: year, years: 1, salary: minSalary(year, true), bonus: 0, guaranteed: 0 };
    t.practice = [...t.practice, p.id];
  } else {
    p.contract = contractFromOffer({ ...offer, years: 1 }, year, MILESTONES[p.position]);
    p.promise = { role: offer.role, year };
    t.roster = [...t.roster, p.id];
  }
  delete p.faSince;
  delete p.extension;
  league.freeAgents = (league.freeAgents ?? []).filter((id) => id !== p.id);
}
