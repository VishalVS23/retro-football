import { describe, expect, it } from 'vitest';
import { generatePlayer } from '../players/generate';
import { createRng } from '../sim/rng';
import { generateLeague } from '../league/league';
import { capHit, capSheet, ensureContracts, releasePlayer, startContractYear } from './contracts';
import { askingPrice, respond } from './agents';
import { contractFromOffer, dealGrade, dealWarnings, expectedRange, expectedRole, incentiveChance, MILESTONES, termsWorth, type SheetOffer } from './negotiation';

const wr = (quality: number, age = 27) => generatePlayer(createRng(4), { id: 3, position: 'WR', quality, age });

describe('roles', () => {
  it('stars, starters, prospects and rotation players expect different roles', () => {
    expect(expectedRole(wr(16), true, true)).toBe('star');
    expect(expectedRole(wr(13), true, false)).toBe('starter');
    expect(expectedRole(wr(10, 30), false, false)).toBe('rotation');
  });
  it('promising more than he expects helps a little; less hurts a lot', () => {
    const p = wr(13);
    const base: SheetOffer = { years: 3, perYear: 8000, guarantee: 0.3, role: 'starter', incentive: 0 };
    const ctx = { expected: 'starter' as const, chance: 0.3 };
    expect(termsWorth(p, base, ctx).ratio).toBe(1);
    const up = termsWorth(p, { ...base, role: 'star' }, ctx).ratio;
    const down = termsWorth(p, { ...base, role: 'rotation' }, ctx).ratio;
    expect(up).toBeGreaterThan(1);
    expect(down).toBeLessThan(1);
    expect(1 - down).toBeGreaterThan(up - 1);
  });
  it('a star offered a rotational role turns down even his asking money', () => {
    const p = wr(16);
    const ask = askingPrice(p, { year: 1, teamId: 0, own: true, winPct: 0.5, starter: true, form: null });
    const offer: SheetOffer = { years: ask.years, perYear: ask.perYear, guarantee: ask.guarantee, role: 'rotation', incentive: 0 };
    const r = respond(p, offer, { ask, strikes: 0 }, 2, termsWorth(p, offer, { expected: 'star', chance: 0.3 }));
    expect(r.kind).not.toBe('accept');
  });
});

describe('incentives', () => {
  it('his chance follows last season', () => {
    const m = MILESTONES.WR;
    expect(incentiveChance(m, 1400)).toBeGreaterThan(incentiveChance(m, 600));
    expect(incentiveChance(m, null)).toBeGreaterThan(0);
  });
  it('an incentive he may earn can stand in for some salary', () => {
    const p = wr(13);
    const ask = askingPrice(p, { year: 1, teamId: 0, own: true, winPct: 0.5, starter: true, form: null });
    const offer: SheetOffer = { years: ask.years, perYear: Math.round(ask.perYear * 0.97), guarantee: ask.guarantee, role: 'starter', incentive: 0 };
    const ctx = { expected: 'starter' as const, chance: 0.8 };
    expect(respond(p, offer, { ask, strikes: 0 }, 2, termsWorth(p, offer, ctx)).kind).not.toBe('accept');
    const withInc = { ...offer, incentive: 3000 };
    expect(respond(p, withInc, { ask, strikes: 0 }, 2, termsWorth(p, withInc, ctx)).kind).toBe('accept');
  });
});

describe('contracts from offers', () => {
  it('the money adds up: guarantee paid first as a bonus (up to half), the rest guaranteed base', () => {
    const o: SheetOffer = { years: 4, perYear: 10_000, guarantee: 0.4, role: 'starter', incentive: 1000 };
    const c = contractFromOffer(o, 2, MILESTONES.WR);
    expect(c.signed).toBe(2);
    expect(Math.abs(capHit(c, 2) - 10_000)).toBeLessThan(5);
    expect(c.bonus + c.guaranteed).toBeCloseTo(16_000, -2);
    expect(c.incentive).toEqual({ amount: 1000, key: 'rcy', target: 1000 });
    const all = contractFromOffer({ ...o, guarantee: 1 }, 2, MILESTONES.WR);
    expect(all.bonus).toBe(20_000);
    expect(all.bonus + all.guaranteed).toBeCloseTo(40_000, -2);
  });
  it('the expected range sits around the ask', () => {
    const [lo, hi] = expectedRange({ perYear: 10_000, years: 3, guarantee: 0.3 });
    expect(lo).toBeLessThan(10_000);
    expect(hi).toBeGreaterThan(10_000);
  });
});

describe('the new season with your team', () => {
  it('your unsigned players leave, new deals start, earned incentives hit the cap, others re-sign', () => {
    const seed = 21;
    const l = generateLeague(seed);
    ensureContracts(l, seed, 1);
    const me = 0;
    const mine = l.teams[me].roster.map((id) => l.players[id]).filter((p) => p.contract!.signed + p.contract!.years - 1 === 1);
    expect(mine.length).toBeGreaterThan(1);
    const [keep, ...rest] = mine;
    keep.extension = contractFromOffer({ years: 2, perYear: 5000, guarantee: 0.2, role: 'starter', incentive: 0 }, 2, MILESTONES[keep.position]);
    // A player still under contract with an incentive he earned.
    const earner = l.players[l.teams[me].roster.find((id) => l.players[id].contract!.signed + l.players[id].contract!.years - 1 >= 2)!];
    earner.contract!.incentive = { amount: 700, key: 'rcy', target: 1000 };
    expect(capSheet(l, me, 1).nextCommitted).toBeGreaterThan(0);
    const done = startContractYear(l, seed, 2, { userTeamId: me, earned: (p) => p.id === earner.id });
    expect(done[me].extended).toContain(keep.id);
    expect(keep.contract!.signed).toBe(2);
    expect(keep.extension).toBeUndefined();
    for (const p of rest) expect(l.teams[me].roster).not.toContain(p.id);
    expect(done[me].left.length).toBe(rest.length);
    expect(l.teams[me].dead!.some((d) => d.kind === 'incentive' && d.amount === 700 && d.year === 2)).toBe(true);
    expect(capSheet(l, me, 2).dead).toBe(0);
    expect(done.slice(1).some((d) => d.resigned.length > 0)).toBe(true);
    expect(l.talks).toEqual({});
  });
  it('releasing a player with a new deal agreed: that deal goes too, its bonus is dead money', () => {
    const l = generateLeague(22);
    ensureContracts(l, 22, 1);
    const p = l.players[l.teams[0].roster[0]];
    p.extension = contractFromOffer({ years: 3, perYear: 9000, guarantee: 0.5, role: 'starter', incentive: 0 }, 2, MILESTONES[p.position]);
    const dead = releasePlayer(l, 0, p.id, 1);
    expect(dead).toBeGreaterThanOrEqual(p.contract === undefined ? 13_500 : 0);
    expect(p.extension).toBeUndefined();
  });
});

describe('deal grades (assistant GM)', () => {
  it('paying less is a better grade; long deals for older players grade worse', () => {
    const p = wr(14, 27);
    const worth = dealGrade(p, 10_000, 1, 2).worth;
    expect(dealGrade(p, Math.round(worth * 0.7), 3, 2).grade).toBe('great');
    expect(dealGrade(p, worth, 1, 2).grade).toBe('fair');
    expect(dealGrade(p, Math.round(worth * 1.5), 3, 2).grade).toBe('bad');
    const old = wr(14, 31);
    expect(dealGrade(old, 8000, 4, 2).ratio).toBeLessThan(dealGrade(old, 8000, 1, 2).ratio);
    expect(dealWarnings(old, { years: 4, guarantee: 0.7 }).length).toBe(2);
  });
});
