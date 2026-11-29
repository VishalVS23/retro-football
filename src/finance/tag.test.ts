import { describe, expect, it } from 'vitest';
import { generateLeague } from '../league/league';
import { capHit, capSheet, ensureContracts, lastYear, marketValue, startContractYear, yearsLeft } from './contracts';
import { applyTag, bigSeasonDemands, canTag, cutShort, tagPrice } from './negotiation';

const setup = (seed: number) => {
  const l = generateLeague(seed);
  ensureContracts(l, seed, 1);
  return l;
};
const expiring = (l: ReturnType<typeof setup>, teamId: number) => l.teams[teamId].roster.map((id) => l.players[id]).filter((p) => yearsLeft(p.contract!, 1) === 1);

describe('franchise tag', () => {
  it('costs at least the top-five average at his position (or 120% of his own hit), one season, all guaranteed', () => {
    const l = setup(31);
    const p = expiring(l, 0)[0];
    const price = tagPrice(l, p, 1);
    expect(price).toBeGreaterThanOrEqual(capHit(p.contract!, 1) * 1.2 - 100);
    const tops = l.players.filter((q) => q.position === p.position && q.contract).map((q) => capHit(q.contract!, 1)).sort((a, b) => b - a).slice(0, 5);
    expect(price).toBeGreaterThanOrEqual((tops.reduce((a, b) => a + b, 0) / 5) * 1.0);
    expect(canTag(l, 0, p, 1).ok).toBe(true);
    applyTag(l, 0, p, 1);
    expect(p.extension).toEqual({ signed: 2, years: 1, salary: price, bonus: 0, guaranteed: price });
    expect(capSheet(l, 0, 1).nextCommitted).toBeGreaterThanOrEqual(price);
  });
  it('one a season, only for a player in his last season', () => {
    const l = setup(32);
    const [a, b] = expiring(l, 0);
    applyTag(l, 0, a, 1);
    const second = canTag(l, 0, b, 1);
    expect(second.ok).toBe(false);
    const longer = l.players[l.teams[1].roster.find((id) => yearsLeft(l.players[id].contract!, 1) > 1)!];
    expect(canTag(l, 1, longer, 1).ok).toBe(false);
  });
  it('the tagged player stays with your team at the new season', () => {
    const l = setup(33);
    const p = expiring(l, 0)[0];
    applyTag(l, 0, p, 1);
    startContractYear(l, 33, 2, { userTeamId: 0 });
    expect(l.teams[0].roster).toContain(p.id);
    expect(lastYear(p.contract!)).toBe(2);
  });
});

describe('demands after big seasons', () => {
  it('only great, underpaid players with seasons left ask', () => {
    const l = setup(34);
    const ids = l.teams[0].roster.filter((id) => yearsLeft(l.players[id].contract!, 1) >= 2);
    const form = new Map(ids.map((id) => [id, 8.2]));
    const asked = bigSeasonDemands(l, 0, 1, form);
    for (const id of asked) expect(marketValue(l.players[id], 2)).toBeGreaterThanOrEqual(capHit(l.players[id].contract!, 2) * 1.4);
    expect(bigSeasonDemands(l, 0, 1, new Map(ids.map((id) => [id, 6.5])))).toEqual([]);
  });
  it('a new deal cuts the old one short: this season unchanged, the rest of the bonus is dead money next season', () => {
    const l = setup(35);
    const p = l.players[l.teams[0].roster.find((id) => yearsLeft(l.players[id].contract!, 1) >= 3 && l.players[id].contract!.bonus > 0)!];
    const before = capHit(p.contract!, 1);
    const per = Math.round(p.contract!.bonus / p.contract!.years);
    const left = lastYear(p.contract!) - 1;
    const dead = cutShort(l, 0, p, 1);
    expect(dead).toBe(per * left);
    expect(lastYear(p.contract!)).toBe(1);
    expect(Math.abs(capHit(p.contract!, 1) - before)).toBeLessThanOrEqual(2);
    expect(l.teams[0].dead!.some((d) => d.year === 2 && d.amount === dead)).toBe(true);
  });
});
