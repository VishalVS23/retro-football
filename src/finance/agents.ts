/**
 * Agents, priorities and asking prices (Stage 6b-1). Pure logic, no Phaser.
 *
 * Nothing here is stored: a player's agency comes from his id, his priorities from his hidden
 * personality, so older saves need no migration. The asking price starts at his market value and
 * moves with his agent's style, what he cares about, last season's form, how his team did and
 * whether he'd start there. `respond` judges an offer against that ask (6b-2's negotiation screen).
 */
import { currentAbility, type Player } from '../players/player';
import { PEAK_AGE, STARTERS } from '../players/positions';
import type { BoxScore } from '../league/boxScore';
import { marketValue, minSalary } from './contracts';

export type AgentStyle = 'tough' | 'fair' | 'friendly';

export interface Agency {
  name: string;
  style: AgentStyle;
}

/** Made-up agencies (no real ones). Friendly agencies have two favourite teams (`favoriteTeams`). */
export const AGENCIES: readonly Agency[] = [
  { name: 'Ironclad Sports Group', style: 'tough' },
  { name: 'Summit Athlete Partners', style: 'fair' },
  { name: 'Northgate Management', style: 'fair' },
  { name: 'Blue Harbor Agency', style: 'friendly' },
  { name: 'Redline Sports', style: 'tough' },
  { name: 'Copperfield & Vance', style: 'tough' },
  { name: 'Halcyon Athletes', style: 'friendly' },
  { name: 'Granite Peak Sports', style: 'fair' },
  { name: 'Lantern Representation', style: 'friendly' },
  { name: 'Meridian Sports Agency', style: 'fair' },
  { name: 'Oakridge Talent', style: 'fair' },
  { name: 'Silverline Group', style: 'tough' },
  { name: 'Tidewater Sports', style: 'friendly' },
  { name: 'Westbrook Partners', style: 'fair' },
  { name: 'Crown Point Agency', style: 'tough' },
  { name: 'Fairway Athlete Services', style: 'friendly' },
  { name: 'Juniper Sports', style: 'fair' },
  { name: 'Anchor Point Management', style: 'fair' },
  { name: 'Stonebridge & Hale', style: 'tough' },
  { name: 'Brightwater Talent', style: 'friendly' },
];

export const STYLE_WORDS: Record<AgentStyle, string> = { tough: 'TOUGH NEGOTIATORS', fair: 'FAIR DEALERS', friendly: 'EASY TO DEAL WITH' };

/** Negotiation tuning. Not on-field feel, so here rather than in feel.ts (like CAP / MARKET). */
export const NEGOTIATION = {
  /** Asking price x this by agent style. */
  styleAsk: { tough: 1.12, fair: 1.0, friendly: 0.95 } as Record<AgentStyle, number>,
  /** Share of the deal he wants guaranteed, by style (x 0.8-1.2 by how much money matters to him). */
  styleGuarantee: { tough: 0.45, fair: 0.35, friendly: 0.25 } as Record<AgentStyle, number>,
  /** An offer worth at least this share of the ask gets a counter; less is a lowball (a strike). */
  styleCounterFloor: { tough: 0.9, fair: 0.85, friendly: 0.8 } as Record<AgentStyle, number>,
  /** How far each counter comes down toward the offer. */
  styleGive: { tough: 0.25, fair: 0.4, friendly: 0.5 } as Record<AgentStyle, number>,
  /** Friendly agencies: this much off for their favourite teams. */
  favoriteDiscount: 0.05,
  /** Up to this much off for his own team, x loyalty. */
  loyaltyDiscount: 0.12,
  /** Up to +/- this from winning (x the winning priority; a losing team pays more). */
  winningSwing: 0.12,
  /** Up to +/- this from playing time (a starting job is worth taking less for). */
  playingTimeSwing: 0.08,
  /** Last season's average game rating: +/- this per point away from `formPivot`, capped at `formCap`. */
  formPivot: 6.6,
  formPerPoint: 0.15,
  formCap: 0.2,
  /** Rated games needed for form to count. */
  formGames: 6,
  /** Each season away from what he wants costs this share of the offer's worth to him. */
  yearCost: 0.06,
  /** Each 10% of guarantee more / less than he wants is worth this share. */
  guaranteeWeight: 0.5,
  /** Lowballs before he stops talking. */
  strikes: 3,
  /** A lowball raises his ask this much. */
  strikeBump: 0.03,
};

/** A small fixed hash, so the same player always has the same agency. */
function hash(n: number): number {
  let h = Math.imul(n ^ 0x5bd1e995, 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

export function agencyOf(p: Pick<Player, 'id'>): number {
  return hash(p.id + 1) % AGENCIES.length;
}

/** A friendly agency's two favourite teams (team ids 0..31). */
export function favoriteTeams(agency: number): number[] {
  if (AGENCIES[agency].style !== 'friendly') return [];
  return [(agency * 7 + 3) % 32, (agency * 13 + 11) % 32];
}

export interface Priorities {
  money: number;
  winning: number;
  playingTime: number;
  loyalty: number;
}
export type PriorityKey = keyof Priorities;
export const PRIORITY_WORDS: Record<PriorityKey, string> = { money: 'MONEY', winning: 'WINNING', playingTime: 'PLAYING TIME', loyalty: 'LOYALTY' };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** What he cares about (0..1 each), from his hidden personality and age. */
export function priorities(p: Player): Priorities {
  const amb = p.hidden.ambition - 10;
  const loy = p.hidden.loyalty;
  return {
    money: clamp01(0.4 + amb / 20 - (loy - 10) / 40),
    winning: clamp01(0.3 + amb / 16 + (p.age - 27) / 20),
    playingTime: clamp01(0.5 + amb / 25 - (p.age - 26) / 15),
    loyalty: clamp01((loy - 1) / 19),
  };
}

export function mainPriority(p: Player): PriorityKey {
  const pr = priorities(p);
  return (Object.keys(pr) as PriorityKey[]).reduce((a, b) => (pr[b] > pr[a] ? b : a));
}

/** Who's asking and where. */
export interface AskContext {
  year: number;
  /** The team he'd sign with. */
  teamId: number;
  /** His own team (the one he plays for now). */
  own: boolean;
  /** That team's win share last season (0..1; 0.5 if unknown). */
  winPct: number;
  /** Would he start there? */
  starter: boolean;
  /** His average game rating last season, null = not enough games. */
  form: number | null;
}

export interface Ask {
  /** Per season ($K, bonus included). */
  perYear: number;
  /** Seasons he wants. */
  years: number;
  /** Share of the deal he wants guaranteed (0..1). */
  guarantee: number;
}

/** How many seasons he wants: a young player still growing wants to reach the market again soon, a veteran wants security. */
export function wantedYears(p: Player): number {
  const past = p.age - PEAK_AGE[p.position];
  if (past <= -3) return p.potential - currentAbility(p) > 1.5 ? 3 : 4;
  if (past <= 1) return 4;
  if (past <= 4) return 2;
  return 1;
}

export function formBump(form: number | null): number {
  if (form === null) return 0;
  const n = NEGOTIATION;
  return Math.max(-n.formCap, Math.min(n.formCap, (form - n.formPivot) * n.formPerPoint));
}

/** His opening ask. */
export function askingPrice(p: Player, ctx: AskContext): Ask {
  const n = NEGOTIATION;
  const agency = agencyOf(p);
  const style = AGENCIES[agency].style;
  const pr = priorities(p);
  let k = n.styleAsk[style] * (1 + formBump(ctx.form));
  if (ctx.own) k *= 1 - n.loyaltyDiscount * pr.loyalty;
  if (favoriteTeams(agency).includes(ctx.teamId)) k *= 1 - n.favoriteDiscount;
  k *= 1 + n.winningSwing * pr.winning * (1 - 2 * Math.min(1, Math.max(0, ctx.winPct)));
  k *= 1 + n.playingTimeSwing * pr.playingTime * (ctx.starter ? -1 : 1);
  const perYear = Math.max(minSalary(ctx.year), Math.round(marketValue(p, ctx.year) * k));
  const guarantee = Math.round(n.styleGuarantee[style] * (0.8 + 0.4 * pr.money) * 100) / 100;
  return { perYear, years: wantedYears(p), guarantee };
}

export interface Offer {
  years: number;
  perYear: number;
  /** Share guaranteed (0..1). */
  guarantee: number;
}

/** What an offer is worth to him, in $K a season, against what he asked for. */
export function offerWorth(offer: Offer, ask: Ask): number {
  const n = NEGOTIATION;
  const yearsOff = Math.abs(offer.years - ask.years);
  const g = 1 + n.guaranteeWeight * (offer.guarantee - ask.guarantee);
  return offer.perYear * Math.max(0.5, 1 - n.yearCost * yearsOff) * Math.max(0.6, g);
}

/** Where a negotiation stands (6b-2 keeps one per player while you talk). */
export interface Talks {
  ask: Ask;
  strikes: number;
}

export type Response =
  | { kind: 'accept' }
  | { kind: 'counter'; ask: Ask }
  | { kind: 'reject'; strikes: number; ask: Ask }
  | { kind: 'walk' };

/** His answer: accept (worth at least the ask), counter (close), or reject (a lowball; too many and he walks). */
export function respond(p: Player, offer: Offer, talks: Talks, year: number, terms: { ratio: number; extra: number } = { ratio: 1, extra: 0 }): Response {
  const n = NEGOTIATION;
  const style = AGENCIES[agencyOf(p)].style;
  // 6b-2: the role promised and any incentive change what the offer is worth to him.
  const worth = offerWorth(offer, talks.ask) * terms.ratio + terms.extra;
  if (offer.perYear >= minSalary(year) && worth >= talks.ask.perYear) return { kind: 'accept' };
  if (worth >= talks.ask.perYear * n.styleCounterFloor[style]) {
    const perYear = Math.max(minSalary(year), Math.round(talks.ask.perYear - n.styleGive[style] * (talks.ask.perYear - worth)));
    return { kind: 'counter', ask: { ...talks.ask, perYear } };
  }
  const strikes = talks.strikes + 1;
  if (strikes >= n.strikes) return { kind: 'walk' };
  return { kind: 'reject', strikes, ask: { ...talks.ask, perYear: Math.round(talks.ask.perYear * (1 + n.strikeBump)) } };
}

/** Each player's average game rating over a season's box scores (only players with enough rated games). */
export function seasonForm(boxes: Readonly<Record<number, BoxScore>>): Map<number, number> {
  const sum = new Map<number, [number, number]>();
  for (const b of Object.values(boxes)) {
    for (const t of b.teams) {
      for (const [id, r] of Object.entries(t.ratings ?? {})) {
        const s = sum.get(Number(id)) ?? [0, 0];
        s[0] += r / 10;
        s[1]++;
        sum.set(Number(id), s);
      }
    }
  }
  const out = new Map<number, number>();
  for (const [id, [total, games]] of sum) if (games >= NEGOTIATION.formGames) out.set(id, total / games);
  return out;
}

/** 6b-2: games each player was rated in over a season's box scores. */
export function ratedGames(boxes: Readonly<Record<number, BoxScore>>): Map<number, number> {
  const out = new Map<number, number>();
  for (const b of Object.values(boxes)) for (const t of b.teams) for (const id of Object.keys(t.ratings ?? {})) out.set(Number(id), (out.get(Number(id)) ?? 0) + 1);
  return out;
}

/** Would he start for a team with these players? (Rank at his position by rating.) */
export function wouldStart(p: Player, teammates: readonly Player[]): boolean {
  const better = teammates.filter((q) => q.id !== p.id && q.position === p.position && currentAbility(q) > currentAbility(p)).length;
  return better < STARTERS[p.position];
}
