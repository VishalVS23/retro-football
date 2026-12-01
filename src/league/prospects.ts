/**
 * What your scouts know about a draft prospect (Stage 7a). Pure logic.
 *
 * Every attribute is shown as a RANGE that always contains the true value. How wide it is depends
 * on how well he's been scouted (knowledge 0-100; 100 = the exact number). The range isn't centred
 * on the truth: each prospect has his own fixed scouting error per attribute (the same every time
 * he's shown), which shrinks as knowledge grows. So the board can rank a player too high or too low:
 * that's where busts and steals come from. 7a: everyone is at BASIC knowledge (college tape);
 * 7b adds scouting to raise it.
 */
import { ATTRIBUTE_KEYS, ATTR_MAX, ATTR_MIN, POSITION_WEIGHTS, type AttributeKey } from '../players/attributes';
import { stars } from '../players/display';
import type { Player } from '../players/player';
import type { Position } from '../players/positions';

export const SCOUT = {
  /** What everyone knows about every prospect without scouting him. */
  basicKnowledge: 15,
  /** Half the range's width at knowledge 0 (attribute points). */
  maxHalfWidth: 5,
  /** How far off the range's middle can be, as a share of the half-width (always < 1: the truth stays inside). */
  errorShare: 0.7,
  /** Picks a round (the board's order decides the projected round). */
  picksPerRound: 32,
  rounds: 4,
  /** Boards rank kickers and punters this many rating points lower (teams rarely spend early picks on them). */
  boardPenalty: { K: 4, P: 4 } as Partial<Record<Position, number>>,
};

/** A fixed number in [-1, 1) for a prospect and one of his attributes (key 99 = his potential). */
export function errorOf(id: number, key: number): number {
  let h = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(key + 7, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return ((h >>> 0) / 4294967296) * 2 - 1;
}

const clamp = (v: number) => Math.min(ATTR_MAX, Math.max(ATTR_MIN, v));

/**
 * What's known about a prospect: one number for everything, or (7c) a base plus some attributes
 * known better (the combine's drills measure speed, strength...).
 */
export type Know = number | { base: number; attrs: Partial<Record<AttributeKey, number>> };

/** Knowledge of one attribute. */
export const knowAt = (k: Know, key: AttributeKey) => (typeof k === 'number' ? k : Math.max(k.base, k.attrs[key] ?? 0));

/** What scouting shows for one attribute: [low, high], whole numbers, always containing the truth. */
export function attrRange(p: Player, key: AttributeKey, know: Know): [number, number] {
  const v = p.attributes[key];
  const half = SCOUT.maxHalfWidth * (1 - Math.min(100, Math.max(0, knowAt(know, key))) / 100);
  if (half < 0.5) return [v, v];
  const mid = v + errorOf(p.id, ATTRIBUTE_KEYS.indexOf(key)) * SCOUT.errorShare * half;
  const lo = Math.min(v, Math.round(clamp(mid - half)));
  const hi = Math.max(v, Math.round(clamp(mid + half)));
  return [lo, hi];
}

/** The rating range at his position (from the attribute ranges) and the middle the board uses. */
export function ratingEstimate(p: Player, knowledge: Know): { lo: number; hi: number; mid: number } {
  let lo = 0;
  let hi = 0;
  let total = 0;
  for (const [key, w] of Object.entries(POSITION_WEIGHTS[p.position]) as [AttributeKey, number][]) {
    const [a, b] = attrRange(p, key, knowledge);
    lo += a * w;
    hi += b * w;
    total += w;
  }
  const r = (x: number) => Math.round((x / total) * 10) / 10;
  return { lo: r(lo), hi: r(hi), mid: r((lo + hi) / 2) };
}

/** Stars for the board's estimate, and the star range scouting can't yet rule out. */
export function starEstimate(p: Player, knowledge: Know): { stars: number; lo: number; hi: number } {
  const e = ratingEstimate(p, knowledge);
  return { stars: stars(e.mid), lo: stars(e.lo), hi: stars(e.hi) };
}

/** Prospects best first by what's known about them, kickers / punters lower (ties: lower id first). */
export function boardOrder(prospects: readonly Player[], knowledgeOf: (p: Player) => Know): Player[] {
  const est = new Map(prospects.map((p) => [p.id, ratingEstimate(p, knowledgeOf(p)).mid - (SCOUT.boardPenalty[p.position] ?? 0)]));
  return [...prospects].sort((a, b) => est.get(b.id)! - est.get(a.id)! || a.id - b.id);
}

/** The round a board rank (0 = first) projects to; 0 = expected to go undrafted. */
export function projectedRound(rank: number): number {
  const r = Math.floor(rank / SCOUT.picksPerRound) + 1;
  return r <= SCOUT.rounds ? r : 0;
}

export const roundText = (r: number) => (r ? `ROUND ${r}` : 'UNDRAFTED');

/** Words for how well he's been scouted. */
export function knowledgeWords(k: number): string {
  if (k >= 100) return 'FULLY SCOUTED';
  if (k >= 70) return 'WELL SCOUTED';
  if (k >= 40) return 'SCOUTED';
  if (k > SCOUT.basicKnowledge) return 'LIGHTLY SCOUTED';
  return 'BASIC: COLLEGE TAPE ONLY';
}
