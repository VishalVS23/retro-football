import { describe, expect, it } from 'vitest';
import { generateLeague } from './league';
import { classProspects, generateDraftClass } from './draftClass';
import { SCOUT, attrRange, boardOrder, projectedRound, ratingEstimate } from './prospects';
import { ATTRIBUTE_KEYS } from '../players/attributes';
import { currentAbility } from '../players/player';

const prospects = (seed: number) => {
  const l = generateLeague(seed);
  generateDraftClass(l, seed, 2);
  return classProspects(l);
};

/** Spearman-style rank correlation between the board and the true ratings. */
function rankCorrelation(order: { id: number }[], truth: Map<number, number>): number {
  const byTruth = [...order].sort((a, b) => truth.get(b.id)! - truth.get(a.id)!);
  const tr = new Map(byTruth.map((p, i) => [p.id, i]));
  const n = order.length;
  const d2 = order.reduce((s, p, i) => s + (i - tr.get(p.id)!) ** 2, 0);
  return 1 - (6 * d2) / (n * (n * n - 1));
}

describe('scouting ranges', () => {
  it('always contain the true value, narrow with knowledge, and are exact when fully scouted', () => {
    for (const p of prospects(4).slice(0, 60)) {
      let lastWidth = Infinity;
      for (const k of [0, SCOUT.basicKnowledge, 40, 70, 100]) {
        let width = 0;
        for (const key of ATTRIBUTE_KEYS) {
          const [lo, hi] = attrRange(p, key, k);
          expect(lo).toBeLessThanOrEqual(p.attributes[key]);
          expect(hi).toBeGreaterThanOrEqual(p.attributes[key]);
          expect(lo).toBeGreaterThanOrEqual(1);
          expect(hi).toBeLessThanOrEqual(20);
          width += hi - lo;
        }
        expect(width).toBeLessThanOrEqual(lastWidth);
        lastWidth = width;
      }
      expect(lastWidth).toBe(0);
      const e = ratingEstimate(p, SCOUT.basicKnowledge);
      expect(e.lo).toBeLessThanOrEqual(currentAbility(p) + 0.1);
      expect(e.hi).toBeGreaterThanOrEqual(currentAbility(p) - 0.1);
    }
  });

  it('shows the same range every time', () => {
    const p = prospects(6)[10];
    expect(attrRange(p, 'speed', 30)).toEqual(attrRange(p, 'speed', 30));
  });

  it('ranks the board roughly but not exactly right, better with more knowledge', () => {
    const list = prospects(8);
    const truth = new Map(list.map((p) => [p.id, currentAbility(p)]));
    const basic = rankCorrelation(boardOrder(list, () => SCOUT.basicKnowledge), truth);
    const good = rankCorrelation(boardOrder(list, () => 70), truth);
    expect(basic).toBeGreaterThan(0.6);
    expect(basic).toBeLessThan(0.97);
    expect(good).toBeGreaterThan(basic);
    // Some real misses at basic knowledge: a prospect 25+ places away from where he belongs.
    const order = boardOrder(list, () => SCOUT.basicKnowledge);
    const trueRank = new Map([...list].sort((a, b) => truth.get(b.id)! - truth.get(a.id)!).map((p, i) => [p.id, i]));
    expect(order.some((p, i) => Math.abs(i - trueRank.get(p.id)!) >= 25)).toBe(true);
  });

  it('keeps kickers and punters out of the first round', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const top = boardOrder(prospects(seed), () => SCOUT.basicKnowledge).slice(0, 32);
      expect(top.filter((p) => p.position === 'K' || p.position === 'P').length).toBeLessThanOrEqual(1);
    }
  });

  it('projects rounds from the board rank', () => {
    expect(projectedRound(0)).toBe(1);
    expect(projectedRound(31)).toBe(1);
    expect(projectedRound(32)).toBe(2);
    expect(projectedRound(127)).toBe(4);
    expect(projectedRound(128)).toBe(0);
  });
});
