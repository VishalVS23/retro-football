/**
 * Draft classes (Stage 7a). Pure logic.
 *
 * At the start of every season the class for the draft held after it is made: about 7 college
 * players per team, aged 21-23, each from a made-up school. They live in `league.players` like
 * everyone else but sit on no team and in no free-agent pool; `Player.prospect` says which draft
 * they're in. Their true ratings stay hidden: screens show what scouting knows (prospects.ts).
 *
 * Some classes are deeper than others, and each position is strong or thin in a given year.
 * Pick years follow trades.ts: the draft "year Y" is held after season Y - 1.
 */
import { createRng, type Rng } from '../sim/rng';
import { generatePlayer } from '../players/generate';
import { randomName } from '../players/names';
import { POSITIONS, ROSTER_TARGET, type Position } from '../players/positions';
import { COLLEGES } from './colleges';
import type { League } from './league';
import { sanitizeCombine, type CombineResult } from './combine';

/** Draft class tuning (not on-field feel, so it lives here rather than in feel.ts). */
export const DRAFT = {
  salt: 0xd4af7,
  /** Prospects in a class: 4 rounds x 32 picks, plus plenty left over to sign undrafted. */
  size: 224,
  ages: [21, 23] as [number, number],
  /**
   * The quality of the n-th best prospect (before the year's / position's strength and noise):
   * low + span x (1 - n / size) ^ curve. About 12.5 at the top, 11 at pick 32, 9.7 at 64,
   * 7.3 at 128 (the end of round 4), 5 at the bottom (8a: lower than before, rookies now grow toward
   * their potential): a typical starter is 12-13, a backup ~9.
   */
  qualityLow: 5,
  qualitySpan: 7.5,
  qualityCurve: 1.4,
  /** Random +/- on each prospect's quality. */
  noise: 0.8,
  /** How much a whole class can be better or worse than usual (+/-). */
  yearSpread: 0.6,
  /** How much one position can be deeper or thinner than usual in a class (+/-). */
  positionSpread: 0.9,
  /** A position this much above / below usual is called deep / thin. */
  outlookAt: 0.45,
};

export interface DraftClass {
  /** The draft it's for (held after season year - 1). */
  year: number;
  ids: number[];
  /** How good this class is overall (-yearSpread .. +yearSpread). */
  strength: number;
  /** Deeper (+) or thinner (-) than usual at each position. */
  positions: Record<Position, number>;
  /** 7c: combine / pro day numbers by prospect id, once the combine is held (combine.ts). */
  combine?: Record<number, CombineResult>;
}

const tri = (rng: Rng) => rng.next() + rng.next() - 1;

/** The draft a season leads up to: season Y's class is drafted after season Y. */
export const draftYearFor = (seasonYear: number) => seasonYear + 1;

/** Makes a class and adds its players to the league (`league.draftClass`). Same seed + year = same class. */
export function generateDraftClass(league: League, seed: number, year: number): DraftClass {
  const rng = createRng((seed ^ DRAFT.salt ^ Math.imul(year, 0x9e3779b1)) >>> 0);
  const strength = tri(rng) * DRAFT.yearSpread;
  const positions = Object.fromEntries(POSITIONS.map((p) => [p, tri(rng) * DRAFT.positionSpread])) as Record<Position, number>;
  // Positions come up as often as they're needed on a roster (QBs 2 in 31, linemen 6...).
  const weights = POSITIONS.map((p) => ROSTER_TARGET[p]);
  const total = weights.reduce((a, b) => a + b, 0);
  const pickPosition = () => {
    let r = rng.next() * total;
    for (let i = 0; i < POSITIONS.length; i++) if ((r -= weights[i]) < 0) return POSITIONS[i];
    return POSITIONS[POSITIONS.length - 1];
  };
  const names = new Set<string>();
  const ids: number[] = [];
  for (let n = 0; n < DRAFT.size; n++) {
    const pos = pickPosition();
    const base = DRAFT.qualityLow + DRAFT.qualitySpan * Math.pow(1 - n / DRAFT.size, DRAFT.qualityCurve);
    const quality = Math.min(19, Math.max(3, base + strength + positions[pos] + tri(rng) * DRAFT.noise));
    const p = generatePlayer(rng, { id: league.players.length, position: pos, quality, age: rng.int(...DRAFT.ages) });
    for (let tries = 0; names.has(`${p.firstName} ${p.lastName}`) && tries < 20; tries++) Object.assign(p, randomName(rng));
    names.add(`${p.firstName} ${p.lastName}`);
    p.prospect = year;
    p.college = rng.int(0, COLLEGES.length - 1);
    league.players.push(p);
    ids.push(p.id);
  }
  const cls: DraftClass = { year, ids, strength, positions };
  league.draftClass = cls;
  return cls;
}

/**
 * Makes sure the league has the class for the draft after `seasonYear` (a new league, an older save,
 * or a new season). A class whose draft has passed is closed: anyone in it still undrafted leaves
 * the game (7e signs undrafted players before that happens). Returns true if anything changed.
 */
export function ensureDraftClass(league: League, seed: number, seasonYear: number): boolean {
  const year = draftYearFor(seasonYear);
  if (league.draftClass?.year === year) return false;
  const old = league.draftClass;
  if (old)
    for (const id of old.ids) {
      const p = league.players[id];
      if (p?.prospect === old.year) {
        delete p.prospect;
        p.retired = seasonYear;
      }
    }
  generateDraftClass(league, seed, year);
  return true;
}

/** The prospects still waiting for this class's draft. */
export function classProspects(league: League, cls: DraftClass | undefined = league.draftClass) {
  return cls ? cls.ids.map((id) => league.players[id]).filter((p) => p && p.prospect === cls.year) : [];
}

export type ClassWord = 'STRONG' | 'AVERAGE' | 'WEAK';

/** How the class looks: overall, and the positions that are deep / thin this year. */
export function classOutlook(cls: DraftClass): { overall: ClassWord; deep: Position[]; thin: Position[] } {
  const overall: ClassWord = cls.strength >= DRAFT.yearSpread / 3 ? 'STRONG' : cls.strength <= -DRAFT.yearSpread / 3 ? 'WEAK' : 'AVERAGE';
  const byPos = POSITIONS.map((p) => ({ p, v: cls.positions[p] })).sort((a, b) => b.v - a.v);
  return {
    overall,
    deep: byPos.filter((x) => x.v >= DRAFT.outlookAt).map((x) => x.p),
    thin: byPos.filter((x) => x.v <= -DRAFT.outlookAt).reverse().map((x) => x.p),
  };
}

/** Light check of a saved class (players must exist). Returns null if it's damaged (a new one is made). */
export function sanitizeDraftClass(raw: unknown, playerCount: number): DraftClass | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<DraftClass>;
  if (!Number.isInteger(c.year) || !Array.isArray(c.ids) || typeof c.strength !== 'number' || !c.positions || typeof c.positions !== 'object') return null;
  if (!c.ids.every((id) => Number.isInteger(id) && id >= 0 && id < playerCount)) return null;
  for (const p of POSITIONS) if (typeof c.positions[p] !== 'number') return null;
  if (c.combine !== undefined) {
    const r = sanitizeCombine(c.combine);
    if (r) c.combine = r;
    else delete c.combine;
  }
  return c as DraftClass;
}
