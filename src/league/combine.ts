/**
 * The combine and pro days (Stage 7c). Pure logic.
 *
 * Right after the championship, the top COMBINE.invited prospects on the media board (what everyone
 * knows: college tape) are invited to the combine and run four drills; a few of the best sit them
 * out. Everyone else (and anyone who sat out) has a pro day instead. The drill numbers come from
 * his true ratings (plus a little noise) and are public: every team learns them, not only you.
 *   40-yard dash -> speed, acceleration · bench press -> strength · vertical jump -> jumping · 3-cone -> agility
 * At the combine those ratings become almost exact (COMBINE.combineKnowledge); a pro day narrows
 * them about half as much (proDayKnowledge).
 */
import { createRng, type Rng } from '../sim/rng';
import type { AttributeKey } from '../players/attributes';
import type { Player } from '../players/player';
import { classProspects, type DraftClass } from './draftClass';
import { SCOUT, boardOrder, type Know } from './prospects';
import type { League } from './league';

export const COMBINE = {
  salt: 0xc0b1e,
  /** How many of the media board are invited. */
  invited: 150,
  /** Chance a top-32 prospect sits out the drills (others: skipOther). */
  skipTop: 0.15,
  skipOther: 0.03,
  combineKnowledge: 95,
  proDayKnowledge: 55,
  /** 40-yard dash: base - speed x a - acceleration x b seconds (+/- noise). Speed / accel 18 ~4.34 s, 16 ~4.48, 12 ~4.77; a lineman (6 / 8) ~5.1. */
  forty: { base: 5.55, speed: 0.055, acceleration: 0.012, noise: 0.03 },
  /** Bench press reps: base + strength x per (+/- noise). Strength 17 ~33, 13 ~26, 8 ~18. */
  bench: { base: 4, per: 1.7, noise: 2 },
  /** Vertical jump, inches: base + jumping x per. Jumping 20 ~40, 10 ~31. */
  vertical: { base: 22, per: 0.9, noise: 1.5 },
  /** 3-cone drill seconds: base - agility x per. Agility 20 ~7.0, 10 ~7.45. */
  cone: { base: 7.9, per: 0.045, noise: 0.05 },
};

export interface CombineResult {
  /** Where his numbers come from. */
  at: 'combine' | 'proDay';
  /** Invited to the combine but sat out the drills (his numbers are from his pro day). */
  skipped?: boolean;
  forty: number;
  bench: number;
  vertical: number;
  cone: number;
}

export type Drill = 'forty' | 'bench' | 'vertical' | 'cone';
export const DRILLS: readonly Drill[] = ['forty', 'bench', 'vertical', 'cone'];
export const DRILL_NAMES: Record<Drill, string> = { forty: '40-YARD DASH', bench: 'BENCH PRESS', vertical: 'VERTICAL JUMP', cone: '3-CONE DRILL' };
/** The ratings each drill measures. */
export const DRILL_ATTRS: Record<Drill, AttributeKey[]> = { forty: ['speed', 'acceleration'], bench: ['strength'], vertical: ['jumping'], cone: ['agility'] };
/** Lower is better for these. */
const LOW_BEST: readonly Drill[] = ['forty', 'cone'];

export const drillText = (d: Drill, r: CombineResult) =>
  d === 'forty' || d === 'cone' ? `${r[d].toFixed(2)} S` : d === 'bench' ? `${r.bench} REPS` : `${r.vertical.toFixed(1)} IN`;

const tri = (rng: Rng) => rng.next() + rng.next() - 1;

function measure(p: Player, rng: Rng, at: CombineResult['at']): CombineResult {
  const a = p.attributes;
  const C = COMBINE;
  return {
    at,
    forty: Math.round((C.forty.base - a.speed * C.forty.speed - a.acceleration * C.forty.acceleration + tri(rng) * C.forty.noise) * 100) / 100,
    bench: Math.max(0, Math.round(C.bench.base + a.strength * C.bench.per + tri(rng) * C.bench.noise)),
    vertical: Math.round((C.vertical.base + a.jumping * C.vertical.per + tri(rng) * C.vertical.noise) * 2) / 2,
    cone: Math.round((C.cone.base - a.agility * C.cone.per + tri(rng) * C.cone.noise) * 100) / 100,
  };
}

/** The attributes his combine / pro day measured, and how well (for prospects.ts `Know`). */
export function combineKnow(r: CombineResult | undefined): Partial<Record<AttributeKey, number>> {
  if (!r) return {};
  const k = r.at === 'combine' ? COMBINE.combineKnowledge : COMBINE.proDayKnowledge;
  const out: Partial<Record<AttributeKey, number>> = {};
  for (const d of DRILLS) for (const key of DRILL_ATTRS[d]) out[key] = k;
  return out;
}

/** What everyone knows (the media, every team): college tape, plus the combine once it's held. */
export function mediaKnow(cls: DraftClass | undefined, p: Player): Know {
  const r = cls?.combine?.[p.id];
  return r ? { base: SCOUT.basicKnowledge, attrs: combineKnow(r) } : SCOUT.basicKnowledge;
}

export interface CombineSummary {
  invited: number;
  skipped: number[];
  /** The best three in each drill (combine only). */
  best: Record<Drill, number[]>;
  /** Biggest moves on the media board (rank before -> after; 1 = first). */
  risers: { id: number; from: number; to: number }[];
  fallers: { id: number; from: number; to: number }[];
}

/** Holds the combine (and everyone else's pro day) for the league's class. Does nothing if it's already been held. */
export function holdCombine(league: League, seed: number): CombineSummary | null {
  const cls = league.draftClass;
  if (!cls || cls.combine) return null;
  const rng = createRng((seed ^ COMBINE.salt ^ Math.imul(cls.year, 0x2c1b3c6d)) >>> 0);
  const list = classProspects(league, cls);
  const before = boardOrder(list, () => SCOUT.basicKnowledge);
  const rankBefore = new Map(before.map((p, i) => [p.id, i]));
  const results: Record<number, CombineResult> = {};
  const skipped: number[] = [];
  before.forEach((p, i) => {
    const invited = i < COMBINE.invited;
    // Always roll, so the dice stay in step whoever is invited.
    const skip = rng.chance(i < SCOUT.picksPerRound ? COMBINE.skipTop : COMBINE.skipOther);
    const r = measure(p, rng, invited && !skip ? 'combine' : 'proDay');
    if (invited && skip) {
      r.skipped = true;
      skipped.push(p.id);
    }
    results[p.id] = r;
  });
  cls.combine = results;
  const after = boardOrder(list, (p) => mediaKnow(cls, p));
  const moves = after.map((p, i) => ({ id: p.id, from: rankBefore.get(p.id)! + 1, to: i + 1 })).filter((m) => m.from <= COMBINE.invited || m.to <= COMBINE.invited);
  const at = list.filter((p) => results[p.id].at === 'combine');
  const best = Object.fromEntries(
    DRILLS.map((d) => [d, [...at].sort((a, b) => (LOW_BEST.includes(d) ? results[a.id][d] - results[b.id][d] : results[b.id][d] - results[a.id][d]) || a.id - b.id).slice(0, 3).map((p) => p.id)]),
  ) as Record<Drill, number[]>;
  return {
    invited: Math.min(COMBINE.invited, list.length),
    skipped,
    best,
    risers: [...moves].sort((a, b) => b.from - b.to - (a.from - a.to)).filter((m) => m.from > m.to).slice(0, 3),
    fallers: [...moves].sort((a, b) => a.from - a.to - (b.from - b.to)).filter((m) => m.from < m.to).slice(0, 3),
  };
}

/** Light check of saved combine results. Returns null if damaged (it's then simply not held). */
export function sanitizeCombine(raw: unknown): Record<number, CombineResult> | null {
  if (!raw || typeof raw !== 'object') return null;
  for (const v of Object.values(raw as Record<string, CombineResult>)) {
    if (!v || (v.at !== 'combine' && v.at !== 'proDay')) return null;
    if (!DRILLS.every((d) => typeof v[d] === 'number' && Number.isFinite(v[d]))) return null;
  }
  return raw as Record<number, CombineResult>;
}
