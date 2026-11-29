import { describe, expect, it } from 'vitest';
import { generatePlayer } from '../players/generate';
import { createRng } from '../sim/rng';
import type { Player } from '../players/player';
import { generateLeague } from '../league/league';
import { ensureContracts, fillRosters, marketValue, minSalary, startContractYear } from './contracts';
import {
  AGENCIES,
  agencyOf,
  askingPrice,
  favoriteTeams,
  formBump,
  offerWorth,
  priorities,
  respond,
  wantedYears,
  wouldStart,
  type AskContext,
} from './agents';

const ctx: AskContext = { year: 1, teamId: 0, own: false, winPct: 0.5, starter: true, form: null };
const make = (over: Partial<Player['hidden']> = {}, age = 27, id = 1) => {
  const p = generatePlayer(createRng(7), { id, position: 'WR', quality: 14, age });
  p.hidden = { ...p.hidden, ...over };
  return p;
};
/** Same player, but with an agency of the wanted style. */
const withStyle = (style: string, p = make()) => {
  for (let id = 0; id < 500; id++) if (AGENCIES[agencyOf({ id })].style === style) return { ...p, id };
  throw new Error('no agency');
};

describe('agents and priorities', () => {
  it('every player has an agency, the same one every time; all three styles exist', () => {
    const seen = new Set(Array.from({ length: 200 }, (_, id) => AGENCIES[agencyOf({ id })].style));
    expect(seen.size).toBe(3);
    expect(agencyOf({ id: 42 })).toBe(agencyOf({ id: 42 }));
    expect(AGENCIES.every((a, i) => favoriteTeams(i).length === (a.style === 'friendly' ? 2 : 0))).toBe(true);
  });
  it('ambition means money and winning, loyalty means loyalty, youth means playing time', () => {
    expect(priorities(make({ ambition: 18 })).money).toBeGreaterThan(priorities(make({ ambition: 4 })).money);
    expect(priorities(make({ loyalty: 18 })).loyalty).toBeGreaterThan(priorities(make({ loyalty: 3 })).loyalty);
    expect(priorities(make({}, 23)).playingTime).toBeGreaterThan(priorities(make({}, 31)).playingTime);
    expect(wantedYears(make({}, 34))).toBeLessThan(wantedYears(make({}, 26)));
  });
});

describe('asking price', () => {
  it('starts near market value and moves the right way', () => {
    const p = withStyle('fair');
    const base = askingPrice(p, ctx).perYear;
    expect(base / marketValue(p, 1)).toBeGreaterThan(0.85);
    expect(base / marketValue(p, 1)).toBeLessThan(1.15);
    expect(askingPrice(withStyle('tough'), ctx).perYear).toBeGreaterThan(askingPrice(withStyle('friendly'), ctx).perYear);
    expect(askingPrice(p, { ...ctx, form: 8.5 }).perYear).toBeGreaterThan(base);
    expect(askingPrice(p, { ...ctx, form: 5 }).perYear).toBeLessThan(base);
    expect(askingPrice(p, { ...ctx, own: true }).perYear).toBeLessThanOrEqual(base);
    expect(askingPrice(p, { ...ctx, winPct: 0.1 }).perYear).toBeGreaterThan(askingPrice(p, { ...ctx, winPct: 0.9 }).perYear);
    expect(askingPrice(p, { ...ctx, starter: false }).perYear).toBeGreaterThan(base);
    expect(formBump(20)).toBeLessThanOrEqual(0.2);
  });
});

describe('responding to offers', () => {
  const p = withStyle('fair');
  const ask = askingPrice(p, ctx);
  const talks = { ask, strikes: 0 };
  it('accepts the ask, counters close offers (coming down), rejects lowballs, walks after three', () => {
    expect(respond(p, { years: ask.years, perYear: ask.perYear, guarantee: ask.guarantee }, talks, 1).kind).toBe('accept');
    const close = respond(p, { years: ask.years, perYear: Math.round(ask.perYear * 0.92), guarantee: ask.guarantee }, talks, 1);
    expect(close.kind).toBe('counter');
    if (close.kind === 'counter') expect(close.ask.perYear).toBeLessThan(ask.perYear);
    const low = respond(p, { years: ask.years, perYear: Math.round(ask.perYear * 0.5), guarantee: ask.guarantee }, talks, 1);
    expect(low.kind).toBe('reject');
    if (low.kind === 'reject') expect(low.ask.perYear).toBeGreaterThan(ask.perYear);
    expect(respond(p, { years: ask.years, perYear: 1, guarantee: 0 }, { ask, strikes: 2 }, 1).kind).toBe('walk');
  });
  it('the wrong length or less guarantee is worth less to him; more guarantee can buy a lower salary', () => {
    const right = offerWorth({ years: ask.years, perYear: 10_000, guarantee: ask.guarantee }, ask);
    expect(offerWorth({ years: ask.years + 2, perYear: 10_000, guarantee: ask.guarantee }, ask)).toBeLessThan(right);
    expect(offerWorth({ years: ask.years, perYear: 10_000, guarantee: 0 }, ask)).toBeLessThan(right);
    expect(respond(p, { years: ask.years, perYear: Math.round(ask.perYear * 0.97), guarantee: Math.min(1, ask.guarantee + 0.15) }, talks, 1).kind).toBe('accept');
  });
  it('never accepts less than the minimum', () => {
    const cheap = { ask: { perYear: 1, years: 1, guarantee: 0 }, strikes: 0 };
    expect(respond(p, { years: 1, perYear: minSalary(1) - 1, guarantee: 0 }, cheap, 1).kind).not.toBe('accept');
  });
  it('knows who would start', () => {
    const a = make({}, 27, 1);
    const weaker = generatePlayer(createRng(9), { id: 2, position: 'WR', quality: 8, age: 27 });
    expect(wouldStart(a, [weaker, weaker, weaker])).toBe(true);
  });
});

describe('re-signing with asking prices', () => {
  it('ten seasons with asks: still legal, rosters full enough', () => {
    const seed = 11;
    const l = generateLeague(seed);
    ensureContracts(l, seed, 1);
    for (let y = 2; y <= 10; y++) {
      const ask = (p: Player, teamId: number) =>
        askingPrice(p, { year: y, teamId, own: true, winPct: 0.5, starter: wouldStart(p, l.teams[teamId].roster.map((id) => l.players[id])), form: null }).perYear;
      startContractYear(l, seed, y, { askFor: ask });
      fillRosters(l, seed, y);
      for (const t of l.teams) expect(t.roster.length).toBeGreaterThanOrEqual(26);
    }
  }, 30_000);
});
