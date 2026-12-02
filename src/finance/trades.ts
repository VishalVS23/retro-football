/**
 * Trades (Stage 6d-1). Pure logic, no Phaser.
 *
 * Everything is valued in $K ("trade value"), from the receiving GM's point of view:
 *  - a player: for each season left on his deal (up to TRADE.seasonsCounted), what he's worth on the
 *    market (more if he's young and still growing, by the GM's own rough read of his potential) less
 *    TRADE.hitWeight x the salary the new team pays, x his role there (starter / buried) and the
 *    team's plan (contenders want starters now, rebuilders want youth). An overpaid player is worth
 *    less than nothing: teams want something to take him.
 *  - a draft pick: a share of the cap by round, more for a pick from a weak team (an early pick), less
 *    the further away, x the plan (rebuilders love picks). Stage 7 uses the picks in the draft.
 * A GM accepts when what he gets beats what he gives by a margin; close = a counter asking for one
 * more of your assets; else a reason. Both teams must stay within 26-31 players and under the cap (or
 * not get worse). The team trading a player away keeps his unpaid signing bonus as dead money; the new
 * team pays his salary (and any guarantees left).
 */
import { createRng, type Rng } from '../sim/rng';
import { currentAbility, type Player } from '../players/player';
import { ACTIVE_MAX, PEAK_AGE, STARTERS } from '../players/positions';
import { teamRatings, type League } from '../league/league';
import { ACTIVE_MIN, capFor, deadIfCut, guaranteeLeft, hitIn, marketValue, proration, releasePlayer, yearsLeft, type Contract } from './contracts';
import { spaceIn, type TeamPlan } from './freeAgency';

export const TRADE = {
  /** Draft rounds (Stage 7) and how many drafts ahead picks can be traded. */
  rounds: 4,
  pickYears: 3,
  /** 7d-3: roster limit for trades in the offseason (rookies join before the cuts back to 31). */
  offseasonRoster: 36,
  /** Seasons of a contract a GM counts. */
  seasonsCounted: 3,
  /** Each season's worth less this x the salary his new team pays. */
  hitWeight: 0.6,
  /** Young players (this age or younger): growth (the GM's read of potential - rating) adds value. */
  youngAge: 25,
  /** Each point of growth is worth this share of the rating curve's doubling (3 points). */
  growthWeight: 0.5,
  /** The GM's read of potential: +/- this (fixed per player). */
  readNoise: 1.5,
  /** Role on the team getting him: he'd start = x starterBonus; buried (2+ behind the starters) = x buriedRatio. */
  starterBonus: 1.2,
  buriedRatio: 0.5,
  /** Plans: contenders pay more for starters, rebuilders less for veterans (past peak + 1) and more for youth. */
  contendStarter: 1.15,
  rebuildVet: 0.6,
  rebuildYoung: 1.2,
  /** A mid-round pick is worth this share of the cap, by round. */
  pickRound: [0.12, 0.04, 0.018, 0.008],
  /** The first pick of a round is worth (1 + spread / 2) x the middle one, the last (1 - spread / 2). */
  pickSpread: 0.8,
  /** Each draft further away: x this. */
  pickYearDiscount: 0.85,
  pickPlan: { contend: 0.8, retool: 1, rebuild: 1.3 } as Record<TeamPlan, number>,
  /** A GM wants to win a trade by this share of what he gives, and at least minGain ($K). */
  margin: 0.05,
  minGain: 300,
  /** Short by no more than this share of what he gives (or counterFloor $K): a counter, not a no. */
  counterShare: 0.6,
  counterFloor: 4000,
};

const TRADE_SALT = 0x7ade;

export interface DraftPick {
  /** The draft it's in (held after season year - 1). */
  year: number;
  round: number;
  /** The team it originally belonged to (where it falls depends on how they do). */
  from: number;
  owner: number;
}

export const pickId = (p: Pick<DraftPick, 'year' | 'round' | 'from'>) => `${p.year}-${p.round}-${p.from}`;

/** Every team owns its own picks for the next TRADE.pickYears drafts; drafts that have passed drop off. */
export function ensurePicks(league: League, year: number): boolean {
  // 7d: picks already used in a draft that's under way (or over) are gone for good.
  const d = league.draft;
  const used = new Set(d ? d.made.map((m) => pickId({ year: d.year, round: m.round, from: m.from })) : []);
  const have = new Map((league.picks ?? []).filter((p) => p.year > year && !used.has(pickId(p))).map((p) => [pickId(p), p]));
  let changed = (league.picks ?? []).length !== have.size;
  for (let y = year + 1; y <= year + TRADE.pickYears; y++)
    for (let round = 1; round <= TRADE.rounds; round++)
      for (const t of league.teams) {
        const id = pickId({ year: y, round, from: t.id });
        if (!have.has(id) && !used.has(id)) {
          have.set(id, { year: y, round, from: t.id, owner: t.id });
          changed = true;
        }
      }
  league.picks = [...have.values()].sort((a, b) => a.year - b.year || a.round - b.round || a.from - b.from);
  return changed;
}

/** What a trade judges on: the season, which season contracts count from, plans and team strength. */
export interface TradeCtx {
  /** The season now. */
  year: number;
  /** The season the money counts in: this one, or (the season is over) the next. */
  season: number;
  plans: TeamPlan[];
  /** Strength rank, 0 = best (for where a pick falls). */
  rank: number[];
  /** The user's team: it must make roster room itself; AI teams release their least valuable man to make room. */
  user: number | null;
  /** 7d-3: the most players a team may have after a trade (TRADE.offseasonRoster in the offseason: rookies join before the cuts). */
  rosterMax?: number;
  /** 7d-3: the draft under way: its year and order, so its picks are valued by their real slot. */
  draft?: { year: number; order: number[] };
}

export function tradeCtx(league: League, year: number, seasonOver: boolean, user: number | null = league.userTeamId): TradeCtx {
  const overall = league.teams.map((t) => teamRatings(league, t.id).overall);
  const order = league.teams.map((t) => t.id).sort((a, b) => overall[b] - overall[a] || a - b);
  const rank: number[] = [];
  order.forEach((id, i) => (rank[id] = i));
  const d = league.draft && league.draftClass?.year === league.draft.year ? { year: league.draft.year, order: league.draft.order } : undefined;
  return { year, season: seasonOver ? year + 1 : year, plans: league.teams.map((t) => t.plan ?? 'retool'), rank, user, rosterMax: seasonOver ? TRADE.offseasonRoster : ACTIVE_MAX, ...(d && { draft: d }) };
}

/** A small fixed hash (the GM's read of a player is fixed, not re-rolled). */
function hash(n: number): number {
  let h = Math.imul(n ^ 0x2c1b3c6d, 0x297a2d39);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

/** The GM's read of his growth still to come (rating points, >= 0). */
export function growthRead(p: Player): number {
  const noise = ((hash(p.id) % 1000) / 1000 - 0.5) * 2 * TRADE.readNoise;
  return Math.max(0, p.potential + noise - currentAbility(p));
}

/** His contract on the team getting him: the salary and guarantees left, no bonus (that stays as dead money). */
export function tradedContract(c: Contract, season: number): Contract {
  const years = Math.max(1, yearsLeft(c, season));
  return { signed: season, years, salary: c.salary, bonus: 0, guaranteed: guaranteeLeft(c, season), ...(c.incentive && { incentive: c.incentive }) };
}

/** Dead money the team trading him away keeps (the bonus not yet counted). */
export const tradeDead = (c: Contract, season: number) => proration(c) * Math.max(0, yearsLeft(c, season));

/** How much `teamId` values having him (from `fromTeam`'s roster or its own). */
export function playerValue(league: League, ctx: TradeCtx, p: Player, teamId: number): number {
  const c = p.contract;
  if (!c) return 0;
  const plan = ctx.plans[teamId];
  const left = Math.min(TRADE.seasonsCounted, yearsLeft(c, ctx.season));
  if (left <= 0) return 0;
  const mates = league.teams[teamId].roster.map((id) => league.players[id]).filter((q) => q.id !== p.id && q.position === p.position);
  const ahead = mates.filter((q) => currentAbility(q) > currentAbility(p)).length;
  let role = 1;
  if (ahead < STARTERS[p.position]) role = TRADE.starterBonus * (plan === 'contend' ? TRADE.contendStarter : 1);
  else if (ahead >= STARTERS[p.position] + 2) role = TRADE.buriedRatio;
  const past = p.age - PEAK_AGE[p.position];
  if (plan === 'rebuild') role *= past > 1 ? TRADE.rebuildVet : p.age <= TRADE.youngAge ? TRADE.rebuildYoung : 1;
  const growth = p.age <= TRADE.youngAge ? growthRead(p) : 0;
  let total = 0;
  for (let i = 0; i < left; i++) {
    const worth = marketValue({ ...p, age: p.age + i }, ctx.season) * Math.pow(2, (Math.min(growth, 4) * TRADE.growthWeight * Math.min(1, (i + 1) / 2)) / 3);
    total += worth * role - TRADE.hitWeight * c.salary;
  }
  return Math.round(total);
}

/** How much `teamId` values a pick. */
export function pickValue(ctx: TradeCtx, pick: DraftPick, teamId: number): number {
  // The best team picks last; 7d-3: once the draft order is set, the pick's real slot.
  const slot = ctx.draft && ctx.draft.year === pick.year ? ctx.draft.order.indexOf(pick.from) + 1 : 0;
  const n = slot > 0 ? slot : 32 - ctx.rank[pick.from];
  const within = 1 + TRADE.pickSpread * (0.5 - (n - 1) / 31);
  const away = Math.max(0, pick.year - (ctx.year + 1));
  return Math.round(capFor(ctx.season) * TRADE.pickRound[pick.round - 1] * within * Math.pow(TRADE.pickYearDiscount, away) * TRADE.pickPlan[ctx.plans[teamId]]);
}

/** One side of a trade: what this team gives. */
export interface TradeSide {
  team: number;
  players: number[];
  /** Pick ids (`pickId`). */
  picks: string[];
}
export interface Trade {
  a: TradeSide;
  b: TradeSide;
}

const pickById = (league: League, id: string) => (league.picks ?? []).find((p) => pickId(p) === id);
const sideOf = (t: Trade, team: number) => (t.a.team === team ? { give: t.a, get: t.b } : { give: t.b, get: t.a });

/** What `team` gives and gets, in its own values. */
export function tradeValues(league: League, ctx: TradeCtx, t: Trade, team: number): { give: number; get: number } {
  const { give, get } = sideOf(t, team);
  const val = (s: TradeSide) =>
    s.players.reduce((a, id) => a + playerValue(league, ctx, league.players[id], team), 0) + s.picks.reduce((a, id) => a + (pickById(league, id) ? pickValue(ctx, pickById(league, id)!, team) : 0), 0);
  return { give: val(give), get: val(get) };
}

/** How much more `team` needs to say yes (<= 0 = enough). */
export function tradeGap(league: League, ctx: TradeCtx, t: Trade, team: number): number {
  const v = tradeValues(league, ctx, t, team);
  return Math.max(TRADE.minGain, TRADE.margin * Math.abs(v.give)) - (v.get - v.give);
}

export type Check = { ok: true } | { ok: false; reason: string };

/** Cap space in the money season after the trade. */
function spaceAfter(league: League, ctx: TradeCtx, t: Trade, team: number): { before: number; after: number } {
  const { give, get } = sideOf(t, team);
  const before = spaceIn(league, team, ctx.season);
  let after = before;
  for (const id of give.players) {
    const c = league.players[id].contract!;
    after += hitIn(league.players[id], ctx.season) - tradeDead(c, ctx.season);
  }
  for (const id of get.players) after -= league.players[id].contract!.salary;
  return { before, after };
}

/** Is the trade allowed (players and picks owned, rosters 26-31, nobody pushed over the cap)? */
export function checkTrade(league: League, ctx: TradeCtx, t: Trade): Check {
  if (t.a.team === t.b.team) return { ok: false, reason: 'PICK ANOTHER TEAM' };
  if (!t.a.players.length && !t.a.picks.length && !t.b.players.length && !t.b.picks.length) return { ok: false, reason: 'ADD SOMETHING TO THE TRADE' };
  for (const s of [t.a, t.b]) {
    const team = league.teams[s.team];
    for (const id of s.players) {
      const p = league.players[id];
      if (!team.roster.includes(id) || !p?.contract) return { ok: false, reason: 'ONLY ACTIVE ROSTER PLAYERS CAN BE TRADED' };
      if (p.extension) return { ok: false, reason: `${p.lastName.toUpperCase()} JUST AGREED A NEW DEAL: HE CAN'T BE TRADED NOW` };
      if (yearsLeft(p.contract, ctx.season) <= 0) return { ok: false, reason: `${p.lastName.toUpperCase()}'S CONTRACT HAS RUN OUT` };
    }
    for (const id of s.picks) if (pickById(league, id)?.owner !== s.team) return { ok: false, reason: 'A PICK IN THE TRADE ISN\'T THEIRS TO TRADE' };
  }
  for (const [s, o] of [
    [t.a, t.b],
    [t.b, t.a],
  ] as const) {
    const size = league.teams[s.team].roster.length - s.players.length + o.players.length;
    const abbr = league.teams[s.team].abbr;
    const max = ctx.rosterMax ?? ACTIVE_MAX;
    // A trade that doesn't add players never fails on size (rookies can put a team over before the cuts).
    const grows = o.players.length > s.players.length;
    if (grows && size > max && (s.team === ctx.user || size > max + 2))
      return { ok: false, reason: s.team === ctx.user ? `YOU WOULD HAVE ${size} PLAYERS (MAX ${max}): RELEASE SOMEONE FIRST` : `${abbr} WOULD HAVE ${size} PLAYERS (MAX ${max})` };
    if (size < ACTIVE_MIN && s.players.length > o.players.length) return { ok: false, reason: `${abbr} WOULD HAVE ${size} PLAYERS (MIN ${ACTIVE_MIN})` };
    const cap = spaceAfter(league, ctx, t, s.team);
    if (cap.after < 0 && cap.after < cap.before) return { ok: false, reason: `${abbr} CAN'T FIT IT UNDER THE SEASON ${ctx.season} CAP` };
  }
  return { ok: true };
}

/** A GM's answer to a trade proposed to his team (`team`). */
export type TradeAnswer = { kind: 'accept' } | { kind: 'reject'; reason: string } | { kind: 'counter'; add: { players: number[]; picks: string[] }; reason: string };

/** Everything the other side could add (players on its active roster not already in, its picks not already in). */
function assetsOf(league: League, t: Trade, team: number): { players: number[]; picks: string[] } {
  const inTrade = new Set([...t.a.players, ...t.b.players]);
  const picksIn = new Set([...t.a.picks, ...t.b.picks]);
  return {
    players: league.teams[team].roster.filter((id) => !inTrade.has(id) && league.players[id].contract && !league.players[id].extension),
    picks: (league.picks ?? []).filter((p) => p.owner === team && !picksIn.has(pickId(p))).map(pickId),
  };
}

function withAdded(t: Trade, team: number, add: { players: number[]; picks: string[] }): Trade {
  const grow = (s: TradeSide): TradeSide => (s.team === team ? { ...s, players: [...s.players, ...add.players], picks: [...s.picks, ...add.picks] } : s);
  return { a: grow(t.a), b: grow(t.b) };
}

/** The cheapest single extra asset from `fromTeam` that makes `team` say yes (null = none does). */
export function cheapestAddition(league: League, ctx: TradeCtx, t: Trade, team: number, fromTeam: number): { players: number[]; picks: string[] } | null {
  const assets = assetsOf(league, t, fromTeam);
  const options = [
    ...assets.picks.map((id) => ({ add: { players: [], picks: [id] }, v: pickValue(ctx, pickById(league, id)!, team) })),
    ...assets.players.map((id) => ({ add: { players: [id], picks: [] }, v: playerValue(league, ctx, league.players[id], team) })),
  ]
    .filter((o) => o.v > 0)
    .sort((a, b) => a.v - b.v);
  for (const o of options) {
    const next = withAdded(t, fromTeam, o.add);
    if (tradeGap(league, ctx, next, team) <= 0 && checkTrade(league, ctx, next).ok) return o.add;
  }
  return null;
}

/** Why a GM says no (a short line). */
function noReason(league: League, ctx: TradeCtx, t: Trade, team: number): string {
  const { get } = sideOf(t, team);
  const plan = ctx.plans[team];
  const vets = get.players.map((id) => league.players[id]).filter((p) => p.age - PEAK_AGE[p.position] > 1);
  if (plan === 'rebuild' && vets.length) return "WE'RE REBUILDING: WE WANT YOUNG PLAYERS AND PICKS, NOT VETERANS";
  const overpaid = get.players.find((id) => playerValue(league, ctx, league.players[id], team) < 0);
  if (overpaid !== undefined) return `${league.players[overpaid].lastName.toUpperCase()}'S CONTRACT IS MORE THAN HE'S WORTH TO US`;
  if (plan === 'contend') return "WE'RE TRYING TO WIN NOW: THAT DOESN'T MAKE US BETTER";
  return "THAT'S NOT NEARLY ENOUGH FOR US";
}

/** `team`'s GM answers a trade the other side proposed. */
export function answerTrade(league: League, ctx: TradeCtx, t: Trade, team: number): TradeAnswer {
  const legal = checkTrade(league, ctx, t);
  if (!legal.ok) return { kind: 'reject', reason: legal.reason };
  const gap = tradeGap(league, ctx, t, team);
  if (gap <= 0) return { kind: 'accept' };
  const v = tradeValues(league, ctx, t, team);
  const other = sideOf(t, team).get.team;
  if (gap <= Math.max(TRADE.counterFloor, TRADE.counterShare * Math.abs(v.give))) {
    const add = cheapestAddition(league, ctx, t, team, other);
    if (add) return { kind: 'counter', add, reason: 'CLOSE. ADD THIS AND WE HAVE A DEAL' };
  }
  return { kind: 'reject', reason: noReason(league, ctx, t, team) };
}

/**
 * What `team` would want from `fromTeam` for these players / picks of its own (ENQUIRE): its own
 * assets, most valuable to `team` first, until the trade clears its bar. Null = nothing works.
 */
export function askingPackage(league: League, ctx: TradeCtx, team: number, wanted: { players: number[]; picks: string[] }, fromTeam: number): { players: number[]; picks: string[] } | null {
  let t: Trade = { a: { team: fromTeam, players: [], picks: [] }, b: { team, players: wanted.players, picks: wanted.picks } };
  for (let i = 0; i < 6; i++) {
    if (tradeGap(league, ctx, t, team) <= 0) return checkTrade(league, ctx, t).ok ? { players: t.a.players, picks: t.a.picks } : null;
    const single = cheapestAddition(league, ctx, t, team, fromTeam);
    if (single) {
      t = withAdded(t, fromTeam, single);
      continue;
    }
    // No single asset closes it: add the one worth most to them (that keeps the trade legal) and go again.
    const assets = assetsOf(league, t, fromTeam);
    const best = [
      ...assets.picks.map((id) => ({ add: { players: [], picks: [id] }, v: pickValue(ctx, pickById(league, id)!, team) })),
      ...assets.players.map((id) => ({ add: { players: [id], picks: [] }, v: playerValue(league, ctx, league.players[id], team) })),
    ]
      .filter((o) => o.v > 0 && checkTrade(league, ctx, withAdded(t, fromTeam, o.add)).ok)
      .sort((a, b) => b.v - a.v)[0];
    if (!best) return null;
    t = withAdded(t, fromTeam, best.add);
  }
  return null;
}

/** Makes the trade: players move (new contracts: salary + guarantees left, no bonus), bonus left = dead money, picks change hands. */
export function executeTrade(league: League, ctx: TradeCtx, t: Trade): void {
  for (const [s, o] of [
    [t.a, t.b],
    [t.b, t.a],
  ] as const) {
    const from = league.teams[s.team];
    const to = league.teams[o.team];
    for (const id of s.players) {
      const p = league.players[id];
      const c = p.contract!;
      const dead = tradeDead(c, ctx.season);
      if (dead > 0) from.dead = [...(from.dead ?? []), { year: ctx.season, amount: dead, playerId: id }];
      p.contract = tradedContract(c, ctx.season);
      delete p.promise;
      delete p.demand;
      if (league.talks) delete league.talks[id];
      from.roster = from.roster.filter((x) => x !== id);
      to.roster = [...to.roster, id];
    }
    for (const id of s.picks) {
      const pick = pickById(league, id);
      if (pick) pick.owner = o.team;
    }
  }
  // AI teams over the roster limit release their least valuable player (not one they just got).
  for (const s of [t.a, t.b]) {
    const team = league.teams[s.team];
    if (s.team === ctx.user) continue;
    const got = new Set(s.team === t.a.team ? t.b.players : t.a.players);
    while (team.roster.length > (ctx.rosterMax ?? ACTIVE_MAX)) {
      const cut = team.roster
        .filter((id) => !got.has(id))
        .map((id) => league.players[id])
        .sort((a, b) => playerValue(league, ctx, a, s.team) - playerValue(league, ctx, b, s.team) || deadIfCut(a.contract!, ctx.season) - deadIfCut(b.contract!, ctx.season))[0];
      if (!cut) break;
      releasePlayer(league, s.team, cut.id, ctx.season);
    }
  }
}

export interface TradeRecord {
  year: number;
  week: number;
  trade: Trade;
}

/**
 * AI teams trade with each other: a rebuilding / retooling team sells a veteran starter to a
 * contender he'd start for, for what the seller asks (picks and young players first). Both GMs must
 * come out ahead by their own values. Up to `count` trades; returns them.
 */
export function aiTrades(league: League, seed: number, ctx: TradeCtx, count: number, skipTeam: number | null, salt = 0, prefer: number[] = []): Trade[] {
  const rng: Rng = createRng((seed ^ TRADE_SALT ^ Math.imul(ctx.year, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0);
  const done: Trade[] = [];
  const sellers = league.teams.filter((t) => t.id !== skipTeam && ctx.plans[t.id] !== 'contend');
  const buyers = league.teams.filter((t) => t.id !== skipTeam && ctx.plans[t.id] === 'contend');
  for (let attempt = 0; attempt < count * 12 + prefer.length && done.length < count && sellers.length && buyers.length; attempt++) {
    // 6d-3b: players being shopped (the rumours) are tried first.
    const wanted = attempt < prefer.length ? league.players[prefer[attempt]] : null;
    const seller = wanted ? sellers.find((t) => t.roster.includes(wanted.id)) : sellers[rng.int(0, sellers.length - 1)];
    if (!seller) continue;
    const vets = seller.roster
      .map((id) => league.players[id])
      .filter((p) => p.contract && !p.extension && p.age - PEAK_AGE[p.position] >= 0 && currentAbility(p) >= 12);
    if (!vets.length) continue;
    const p = wanted && vets.includes(wanted) ? wanted : wanted ? null : vets[rng.int(0, vets.length - 1)];
    if (!p) continue;
    const buyer = [...buyers].sort((a, b) => playerValue(league, ctx, p, b.id) - playerValue(league, ctx, p, a.id))[rng.int(0, Math.min(2, buyers.length - 1))];
    const pay = askingPackage(league, ctx, seller.id, { players: [p.id], picks: [] }, buyer.id);
    if (!pay) continue;
    const t: Trade = { a: { team: buyer.id, players: pay.players, picks: pay.picks }, b: { team: seller.id, players: [p.id], picks: [] } };
    if (!checkTrade(league, ctx, t).ok || tradeGap(league, ctx, t, buyer.id) > 0 || tradeGap(league, ctx, t, seller.id) > 0) continue;
    executeTrade(league, ctx, t);
    done.push(t);
  }
  return done;
}

/**
 * 6d-2: trading is open in weeks 1..deadlineWeek and once the season is over (offseason); closed weeks 9-18
 * and the playoffs. 6d-3b: also on deadline day (after week 8's games: week 9 with `deadlineHour` 1..DEADLINE_HOURS).
 */
export const TRADE_DEADLINE_WEEK = 8;
export const DEADLINE_HOURS = 5;
export const tradeWindowOpen = (week: number, seasonOver: boolean, deadlineHour?: number) =>
  seasonOver || (week >= 1 && week <= TRADE_DEADLINE_WEEK) || (week === TRADE_DEADLINE_WEEK + 1 && deadlineHour !== undefined && deadlineHour >= 1 && deadlineHour <= DEADLINE_HOURS);

export type FairKey = 'way' | 'short' | 'close' | 'deal' | 'over';
export const FAIR_WORDS: Record<FairKey, string> = { way: 'WAY SHORT', short: 'SHORT', close: 'CLOSE', deal: 'A DEAL', over: "YOU'RE OVERPAYING" };

/** 6d-2: how `team`'s GM sees a proposal, in words (and a bar fill 0..1). */
export function fairness(league: League, ctx: TradeCtx, t: Trade, team: number): { key: FairKey; fill: number } {
  const v = tradeValues(league, ctx, t, team);
  const gap = tradeGap(league, ctx, t, team);
  const scale = Math.max(Math.abs(v.give), 5000);
  if (gap <= 0) return -gap > 0.3 * scale ? { key: 'over', fill: 1 } : { key: 'deal', fill: 0.8 };
  const r = gap / scale;
  if (r <= 0.15) return { key: 'close', fill: 0.6 };
  if (r <= 0.6) return { key: 'short', fill: 0.35 };
  return { key: 'way', fill: 0.12 };
}

/** 6d-2: each side's cap room in the money season, before and after, and its roster size after. */
export function tradeSummary(league: League, ctx: TradeCtx, t: Trade): { team: number; before: number; after: number; roster: number }[] {
  return [
    [t.a, t.b],
    [t.b, t.a],
  ].map(([s, o]) => ({ team: s.team, ...spaceAfter(league, ctx, t, s.team), roster: league.teams[s.team].roster.length - s.players.length + o.players.length }));
}
