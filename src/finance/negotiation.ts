/**
 * Negotiation (Stage 6b-2): role promises, milestone incentives, turning an offer on the contract
 * sheet into a contract, and the talks kept per player. Pure logic, no Phaser.
 *
 * A deal agreed with one of your players starts NEXT season (`Player.extension`): his current
 * contract plays out first. Offers in the season are answered after the next week; in the re-sign
 * window (the season is over) at once.
 */
import { currentAbility, type Player } from '../players/player';
import { PEAK_AGE, type Position } from '../players/positions';
import type { PlayerLine, StatKey } from '../league/playerStats';
import { capFor, capHit, capSheet, isActive, lastYear, marketValue, minSalary, yearsLeft, type Contract } from './contracts';
import type { League } from '../league/league';
import { priorities, type Ask, type Offer } from './agents';

export type RoleId = 'star' | 'starter' | 'rotation' | 'prospect';
export const ROLE_IDS: readonly RoleId[] = ['star', 'starter', 'rotation', 'prospect'];
export const ROLE_NAMES: Record<RoleId, string> = { star: 'FRANCHISE STAR', starter: 'STARTER', rotation: 'ROTATIONAL', prospect: 'PROSPECT' };
/** Higher = a bigger role (prospect sits with rotation: a promise to develop him, not to play him). */
const ROLE_LEVEL: Record<RoleId, number> = { star: 3, starter: 2, rotation: 1, prospect: 1 };

/** Tuning for roles and incentives. */
export const TERMS = {
  /** A star: the best at his position on the team and at least this good. */
  starRating: 15,
  /** A prospect: young (<= this age) with this much growth left. */
  prospectAge: 24,
  prospectGrowth: 1.5,
  /** Each level ABOVE what he expects is worth this x (0.5 + playing time) of the offer to him. */
  roleUp: 0.05,
  /** Each level BELOW costs this x (0.5 + playing time). */
  roleDown: 0.14,
  /** An incentive is worth amount x his chance of earning it x this. */
  incentiveTrust: 0.8,
  /** Chance he thinks he'll hit it with no stats to go on. */
  incentiveGuess: 0.3,
  /** Incentive amounts on offer ($K). */
  incentiveAmounts: [0, 500, 1000, 2000, 3000],
};

/** The role he expects on the team he'd sign with. */
export function expectedRole(p: Player, starter: boolean, bestAtPosition: boolean): RoleId {
  const r = currentAbility(p);
  if (starter && bestAtPosition && r >= TERMS.starRating) return 'star';
  if (starter) return 'starter';
  if (p.age <= TERMS.prospectAge && p.potential - r >= TERMS.prospectGrowth) return 'prospect';
  return 'rotation';
}

/** The milestone an incentive pays for, by position. 'games' = games he was rated in (linemen). */
export interface Milestone {
  key: StatKey | 'games';
  target: number;
  label: string;
}
export const MILESTONES: Record<Position, Milestone> = {
  QB: { key: 'py', target: 4000, label: '4,000 PASSING YARDS' },
  RB: { key: 'ry', target: 1000, label: '1,000 RUSHING YARDS' },
  WR: { key: 'rcy', target: 1000, label: '1,000 RECEIVING YARDS' },
  TE: { key: 'rcy', target: 700, label: '700 RECEIVING YARDS' },
  OL: { key: 'games', target: 15, label: '15 GAMES PLAYED' },
  DL: { key: 'sck', target: 8, label: '8 SACKS' },
  LB: { key: 'tk', target: 100, label: '100 TACKLES' },
  CB: { key: 'dint', target: 4, label: '4 INTERCEPTIONS' },
  S: { key: 'dint', target: 4, label: '4 INTERCEPTIONS' },
  K: { key: 'fgm', target: 25, label: '25 FIELD GOALS' },
  P: { key: 'pu', target: 60, label: '60 PUNTS' },
};

/** What a season of his counts toward a milestone. */
export function milestoneValue(m: Milestone, line: PlayerLine | null | undefined, games: number): number {
  if (m.key === 'games') return games;
  return line?.[m.key] ?? 0;
}

/** His own guess at hitting it, from last season's numbers (none = TERMS.incentiveGuess). */
export function incentiveChance(m: Milestone, lastSeason: number | null): number {
  if (lastSeason === null) return TERMS.incentiveGuess;
  const ratio = lastSeason / m.target;
  return Math.min(0.9, Math.max(0.05, (ratio - 0.5) * 1.2));
}

export interface SheetOffer extends Offer {
  role: RoleId;
  /** Incentive amount ($K), 0 = none. */
  incentive: number;
}

/** What he weighs besides the money. */
export interface OfferContext {
  expected: RoleId;
  /** His chance of earning the incentive (0..1). */
  chance: number;
}

/** Turns role and incentive into a share of extra (or lost) worth on top of agents.offerWorth. */
export function termsWorth(p: Player, offer: SheetOffer, ctx: OfferContext): { ratio: number; extra: number } {
  const pt = priorities(p).playingTime;
  const diff = ROLE_LEVEL[offer.role] - ROLE_LEVEL[ctx.expected];
  const promiseless = offer.role === 'prospect' && ctx.expected !== 'prospect' && ctx.expected !== 'rotation';
  let ratio = 1 + (diff > 0 ? TERMS.roleUp * diff : TERMS.roleDown * diff) * (0.5 + pt);
  if (promiseless) ratio -= TERMS.roleDown;
  // A starter told he's a "prospect" or a star told he's rotational: insulting.
  return { ratio: Math.max(0.5, ratio), extra: offer.incentive * ctx.chance * TERMS.incentiveTrust };
}

/**
 * The contract an agreed offer becomes (starting in `start`): the guaranteed money is paid first as
 * a signing bonus (up to half the deal), the rest as guaranteed base salary.
 */
export function contractFromOffer(o: SheetOffer, start: number, m: Milestone): Contract {
  const total = o.perYear * o.years;
  const g = Math.round(total * Math.min(1, Math.max(0, o.guarantee)));
  const bonus = Math.round(Math.min(g, total / 2) / o.years) * o.years;
  const salary = Math.max(minSalary(start) - Math.round(bonus / o.years), o.perYear - Math.round(bonus / o.years));
  const c: Contract = { signed: start, years: o.years, salary, bonus, guaranteed: Math.min(g - bonus, salary * o.years) };
  if (o.incentive > 0) c.incentive = { amount: o.incentive, key: m.key, target: m.target };
  return c;
}

/** One player's talks this season (kept in `League.talks`, by player id). */
export interface Talk {
  /** The season the talks are in. */
  year: number;
  ask: Ask;
  strikes: number;
  /** He broke off talks (3 lowballs): no more offers until free agency. */
  walked?: boolean;
  /** An in-season offer waiting for his answer after the next week. */
  pending?: SheetOffer;
  /** His last answer, for the sheet. */
  last?: string;
}

/** The expected range shown on the sheet: around his ask. */
export function expectedRange(ask: Ask): [number, number] {
  const r = (v: number) => Math.round(v / 100) * 100;
  return [r(ask.perYear * 0.94), r(ask.perYear * 1.04)];
}

export function isTalk(v: unknown): v is Talk {
  if (!v || typeof v !== 'object') return false;
  const t = v as Talk;
  return Number.isInteger(t.year) && Number.isInteger(t.strikes) && !!t.ask && typeof t.ask.perYear === 'number' && typeof t.ask.years === 'number';
}

/** Money steps on the sheet: finer for cheap deals. */
export function moneyStep(v: number): number {
  return v < 2000 ? 100 : v < 10_000 ? 250 : 500;
}

/** 6b-3 tuning: the franchise tag and demands after big seasons. */
export const TAG = {
  /** The tag pays the average of the top this-many cap hits at his position... */
  topN: 5,
  /** ...or this much of his own cap hit, whichever is more. */
  ownRatio: 1.2,
  /** A demand: average game rating at least this, and his market value at least this many times his cap hit. */
  demandForm: 7.5,
  demandUnderpaid: 1.4,
};

/** The franchise tag for a deal starting in `year + 1`: one season, all guaranteed ($K). */
export function tagPrice(league: League, p: Player, year: number): number {
  const hits = league.players
    .filter((q) => q.position === p.position && q.contract && isActive(q.contract, year))
    .map((q) => capHit(q.contract!, year))
    .sort((a, b) => b - a)
    .slice(0, TAG.topN);
  const top = hits.length ? hits.reduce((a, b) => a + b, 0) / hits.length : 0;
  const growth = capFor(year + 1) / capFor(year);
  const own = p.contract ? capHit(p.contract, year) * TAG.ownRatio : 0;
  return Math.max(minSalary(year + 1), Math.round((Math.max(top * growth, own)) / 100) * 100);
}

export type TagCheck = { ok: true; price: number } | { ok: false; price: number; reason: string };

/** Can this team tag him now (the re-sign window, his last season, one tag a season, room next season)? */
export function canTag(league: League, teamId: number, p: Player, year: number): TagCheck {
  const price = tagPrice(league, p, year);
  const t = league.teams[teamId];
  if (!p.contract || yearsLeft(p.contract, year) !== 1 || p.extension) return { ok: false, price, reason: 'ONLY FOR A PLAYER IN HIS LAST SEASON' };
  if (t.tagYear === year) return { ok: false, price, reason: 'YOU HAVE ALREADY USED THIS SEASON\'S TAG' };
  const sheet = capSheet(league, teamId, year);
  if (sheet.nextCap - sheet.nextCommitted < price) return { ok: false, price, reason: `NOT ENOUGH CAP ROOM IN SEASON ${year + 1}` };
  return { ok: true, price };
}

/** Tags him: a one-season deal starting next season, all of it guaranteed. Changes the league in place. */
export function applyTag(league: League, teamId: number, p: Player, year: number): void {
  const price = tagPrice(league, p, year);
  p.extension = { signed: year + 1, years: 1, salary: price, bonus: 0, guaranteed: price };
  p.tagged = year + 1;
  league.teams[teamId].tagYear = year;
  if (league.talks) delete league.talks[p.id];
}

/**
 * Players who want a new deal after a big season: under contract beyond this season, an average game
 * rating of TAG.demandForm or better, and paid well under their value now.
 */
export function bigSeasonDemands(league: League, teamId: number, year: number, form: ReadonlyMap<number, number>): number[] {
  return league.teams[teamId].roster.filter((id) => {
    const p = league.players[id];
    const c = p.contract;
    if (!c || yearsLeft(c, year) < 2 || p.extension) return false;
    return (form.get(id) ?? 0) >= TAG.demandForm && marketValue(p, year + 1) >= capHit(c, year + 1) * TAG.demandUnderpaid;
  });
}

/**
 * A new deal replaces the rest of his current one (after a demand): the old contract now ends this
 * season, and its signing bonus not yet counted lands on next season's cap as dead money.
 * Returns that dead money ($K).
 */
export function cutShort(league: League, teamId: number, p: Player, year: number): number {
  const c = p.contract;
  if (!c || lastYear(c) <= year) return 0;
  const left = lastYear(c) - year;
  const bonusLeft = Math.round(c.bonus / c.years) * left;
  c.bonus -= bonusLeft;
  c.years = year - c.signed + 1;
  c.guaranteed = Math.min(c.guaranteed, c.salary * c.years);
  // Keep this season's cap hit as it was: the bonus share already counted per season stays.
  c.bonus = Math.round(c.bonus);
  const t = league.teams[teamId];
  if (bonusLeft > 0) t.dead = [...(t.dead ?? []), { year: year + 1, amount: bonusLeft, playerId: p.id }];
  return bonusLeft;
}

/** Deal grades (the assistant GM's view of a contract). */
export type Grade = 'great' | 'good' | 'fair' | 'over' | 'bad';
export const GRADE_WORDS: Record<Grade, string> = { great: 'GREAT VALUE', good: 'GOOD VALUE', fair: 'FAIR DEAL', over: 'OVERPAY', bad: 'BIG OVERPAY' };
export const GRADE_SHORT: Record<Grade, string> = { great: 'GREAT', good: 'GOOD', fair: 'FAIR', over: 'OVER', bad: 'BAD' };
/** Worth / cost at or above each bar = that grade. */
const GRADE_BARS: [number, Grade][] = [
  [1.2, 'great'],
  [1.06, 'good'],
  [0.94, 'fair'],
  [0.8, 'over'],
];

export interface DealGrade {
  grade: Grade;
  /** What he'd be worth on the open market, per season, averaged over the deal (age and the rising cap counted). */
  worth: number;
  /** worth / what he's paid. */
  ratio: number;
}

/**
 * How good a deal is for the team: what he's worth season by season over the deal (he ages) against
 * what he's paid, all at the starting season's cap. Seasons from `start`.
 */
export function dealGrade(p: Player, perYear: number, years: number, start: number): DealGrade {
  let worth = 0;
  // Every season valued at the starting season's cap: a rising cap shouldn't make any flat deal look good.
  for (let i = 0; i < years; i++) worth += marketValue({ ...p, age: p.age + i }, start);
  worth /= Math.max(1, years);
  const ratio = worth / Math.max(1, perYear);
  const grade = GRADE_BARS.find(([bar]) => ratio >= bar)?.[1] ?? 'bad';
  return { grade, worth: Math.round(worth), ratio };
}

/** The assistant GM's warnings about an offer (besides the grade). */
export function dealWarnings(p: Player, offer: { years: number; guarantee: number }): string[] {
  const out: string[] = [];
  const past = p.age + offer.years - 1 - (PEAK_AGE[p.position] + 2);
  if (offer.years >= 2 && past > 0) out.push("HE'LL BE PAST HIS BEST BEFORE IT ENDS");
  if (offer.guarantee >= 0.6) out.push('LOTS OF GUARANTEED MONEY: HARD TO CUT LATER');
  if (offer.years >= 4 && p.age <= 25 && past <= 0) out.push('PLUS: LOCKS UP A YOUNG PLAYER FOR YEARS');
  return out;
}
