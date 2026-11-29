/**
 * Negotiation (Stage 6b-2): role promises, milestone incentives, turning an offer on the contract
 * sheet into a contract, and the talks kept per player. Pure logic, no Phaser.
 *
 * A deal agreed with one of your players starts NEXT season (`Player.extension`): his current
 * contract plays out first. Offers in the season are answered after the next week; in the re-sign
 * window (the season is over) at once.
 */
import { currentAbility, type Player } from '../players/player';
import type { Position } from '../players/positions';
import type { PlayerLine, StatKey } from '../league/playerStats';
import { minSalary, type Contract } from './contracts';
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
