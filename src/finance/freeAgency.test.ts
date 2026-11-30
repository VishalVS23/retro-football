import { describe, expect, it } from 'vitest';
import { generateLeague, teamRatings, type League } from '../league/league';
import { ACTIVE_MAX } from '../players/positions';
import { currentAbility } from '../players/player';
import { capFor, capHit, capSheet, ensureContracts, fillRosters, lastYear, marketValue, minSalary, releasePlayer, startContractYear } from './contracts';
import { bidRatio, FA, finishFreeAgency, IN_SEASON, inSeasonCheck, inSeasonPrice, isOver, nextDay, openFreeAgency, placeBid, signInSeason, teamPlans, type Bid, type FaContext } from './freeAgency';
import { askingPrice, priorities } from './agents';

/** Win shares by roster strength (a stand-in for a played season). */
function winShares(l: League): number[] {
  const ov = l.teams.map((t) => teamRatings(l, t.id).overall);
  const sorted = [...ov].sort((a, b) => a - b);
  return ov.map((v) => 0.15 + (0.7 * sorted.indexOf(v)) / 31);
}

function league(seed: number) {
  const l = generateLeague(seed);
  ensureContracts(l, seed, 1);
  return l;
}

const ctxFor = (l: League, userTeamId: number | null = null): FaContext => ({ form: new Map(), winPct: winShares(l), userTeamId });

describe('team plans', () => {
  it('10 contend, 12 retool, 10 rebuild; the strongest contend', () => {
    const l = league(3);
    const win = winShares(l);
    const plans = teamPlans(l, win);
    expect(plans.filter((p) => p === 'contend').length).toBe(FA.contendTeams);
    expect(plans.filter((p) => p === 'rebuild').length).toBe(FA.rebuildTeams);
    const best = win.indexOf(Math.max(...win));
    const worst = win.indexOf(Math.min(...win));
    expect(plans[best]).toBe('contend');
    expect(plans[worst]).toBe('rebuild');
  });
});

describe('opening free agency', () => {
  it("your players without a new deal and some of the AI's go to the pool; the rest re-sign from next season", () => {
    const l = league(4);
    l.userTeamId = 0;
    const mine = l.teams[0].roster.filter((id) => lastYear(l.players[id].contract!) <= 1);
    const open = openFreeAgency(l, 4, 1, ctxFor(l, 0));
    expect(open.teams[0].left.sort()).toEqual([...mine].sort());
    expect(open.teams[0].resigned).toEqual([]);
    const resigned = open.teams.reduce((a, t) => a + t.resigned.length, 0);
    const left = open.teams.reduce((a, t) => a + t.left.length, 0);
    expect(resigned).toBeGreaterThan(0);
    expect(left).toBeGreaterThan(mine.length);
    for (const id of l.freeAgents!) {
      expect(l.teams.some((t) => t.roster.includes(id) || t.practice.includes(id))).toBe(false);
      expect(l.players[id].contract).toBeUndefined();
    }
    for (const t of open.teams) for (const id of t.resigned) expect(l.players[id].extension!.signed).toBe(2);
    expect(l.fa!.day).toBe(1);
    // The first day's bids are already out.
    expect(Object.keys(l.fa!.bids).length).toBeGreaterThan(10);
  });

  it('a player who sat out a whole season unsigned retires', () => {
    const l = league(5);
    const id = l.teams[1].roster[3];
    releasePlayer(l, 1, id, 1); // released in season 1: sits out season 2
    openFreeAgency(l, 5, 1, ctxFor(l));
    expect(l.players[id].retired).toBeUndefined();
    // Make sure nobody signs him, then open the next free agency.
    l.fa!.bids = {};
    delete l.fa;
    l.freeAgents = [...(l.freeAgents ?? []).filter((x) => x !== id), id];
    l.players[id].faSince = 2;
    openFreeAgency(l, 5, 2, ctxFor(l));
    expect(l.players[id].retired).toBe(2);
    expect(l.freeAgents).not.toContain(id);
  });
});

describe('signing in the season (6c-3c)', () => {
  it('his price starts at 70% of his value, drops each week, never below the minimum', () => {
    const l = league(16);
    const p = l.players.find((q) => marketValue(q, 1) > 5000)!;
    const prices = [1, 5, 10, 18].map((w) => inSeasonPrice(p, 1, w));
    expect(Math.abs(prices[0] - marketValue(p, 1) * IN_SEASON.startShare)).toBeLessThanOrEqual(100);
    for (let i = 1; i < prices.length; i++) expect(prices[i]).toBeLessThan(prices[i - 1]);
    const cheap = l.players.find((q) => marketValue(q, 1) < minSalary(1) * 1.2)!;
    expect(inSeasonPrice(cheap, 1, 18)).toBe(minSalary(1));
  });

  it('a full roster, no cap room, the playoffs or an older player for the practice squad block a signing', () => {
    const l = league(17);
    const t = l.teams[0];
    releasePlayer(l, 1, l.teams[1].roster[0], 1);
    const p = l.players[l.freeAgents![0]];
    const offer = { perYear: inSeasonPrice(p, 1, 5), years: 1, guarantee: 0, role: 'rotation' as const, incentive: 0 };
    expect(inSeasonCheck(l, 0, p, 1, 5, offer.perYear, false).ok).toBe(false); // 31 already
    releasePlayer(l, 0, t.roster[t.roster.length - 1], 1);
    expect(inSeasonCheck(l, 0, p, 1, 5, offer.perYear, false).ok).toBe(true);
    expect(inSeasonCheck(l, 0, p, 1, 19, offer.perYear, false).ok).toBe(false); // playoffs
    expect(inSeasonCheck(l, 0, p, 1, 5, capFor(1) * 2, false).ok).toBe(false); // no room
    signInSeason(l, 0, p, 1, offer, false);
    expect(t.roster).toContain(p.id);
    expect(l.freeAgents).not.toContain(p.id);
    expect(p.contract!.years).toBe(1);
    expect(p.contract!.signed).toBe(1);
    // Practice squad: only 25 or younger, and only with a free spot.
    const young = l.players.find((q) => q.age <= 25 && l.teams[2].roster.includes(q.id))!;
    const old = l.players.find((q) => q.age > 25 && l.teams[2].roster.includes(q.id) && q.id !== young.id)!;
    releasePlayer(l, 2, young.id, 1);
    releasePlayer(l, 2, old.id, 1);
    expect(inSeasonCheck(l, 0, old, 1, 5, 0, true).ok).toBe(false);
    expect(inSeasonCheck(l, 0, young, 1, 5, 0, true).ok).toBe(false); // practice squad full
    releasePlayer(l, 0, t.practice[0], 1);
    expect(inSeasonCheck(l, 0, young, 1, 5, 0, true).ok).toBe(true);
    signInSeason(l, 0, young, 1, offer, true);
    expect(t.practice).toContain(young.id);
    expect(capHit(young.contract!, 1)).toBe(minSalary(1, true));
  });
});

describe('the market', () => {
  it('players compare offers: with the same money, a player who cares about winning picks the winning team', () => {
    const l = league(6);
    const ctx = ctxFor(l);
    openFreeAgency(l, 6, 1, ctx);
    const fa = l.fa!;
    const p = l.freeAgents!.map((id) => l.players[id]).sort((a, b) => priorities(b).winning - priorities(a).winning)[0];
    const win = ctx.winPct;
    const good = win.indexOf(Math.max(...win));
    const bad = win.indexOf(Math.min(...win));
    const offer = { perYear: 5000, years: 2, guarantee: 0.3, role: 'rotation' as const, incentive: 0, day: 1 };
    const ratio = (team: number) => bidRatio(l, fa, ctx, p, { ...offer, team } as Bid);
    expect(ratio(good)).toBeGreaterThan(ratio(bad));
  });

  it('a strong offer from you signs him; a lowball gets "wants more"', () => {
    const l = league(7);
    l.userTeamId = 0;
    const ctx = ctxFor(l, 0);
    openFreeAgency(l, 7, 1, ctx);
    const fa = l.fa!;
    // Two ordinary players (not stars: stars may wait).
    const pool = l.freeAgents!.map((id) => l.players[id]).filter((p) => currentAbility(p) < FA.starRating && currentAbility(p) > 9);
    const [a, b] = pool;
    const ask = (p: typeof a) => askingPrice(p, { year: 2, teamId: 0, own: fa.lastTeam[p.id] === 0, winPct: ctx.winPct[0], starter: false, form: null });
    const big = ask(a);
    placeBid(fa, a.id, 0, { perYear: Math.round(big.perYear * 1.6), years: big.years, guarantee: big.guarantee + 0.2, role: 'starter', incentive: 0 });
    const low = ask(b);
    placeBid(fa, b.id, 0, { perYear: Math.round(low.perYear * 0.4), years: low.years, guarantee: 0, role: 'rotation', incentive: 0 });
    const events = [];
    while (!isOver(fa) && l.teams[0].roster.indexOf(a.id) < 0) events.push(...nextDay(l, 7, ctx));
    expect(l.teams[0].roster).toContain(a.id);
    expect(l.players[a.id].contract!.signed).toBe(2);
    expect(l.players[a.id].promise?.role).toBe('starter');
    expect(events.some((e) => e.kind === 'wantsMore' && e.playerId === b.id) || !l.freeAgents!.includes(b.id)).toBe(true);
  });

  it('an offer you can no longer afford is dropped, with a message', () => {
    const l = league(8);
    l.userTeamId = 0;
    const ctx = ctxFor(l, 0);
    openFreeAgency(l, 8, 1, ctx);
    const fa = l.fa!;
    const p = l.players[l.freeAgents![0]];
    placeBid(fa, p.id, 0, { perYear: capFor(2) * 2, years: 1, guarantee: 0, role: 'starter', incentive: 0 });
    const events = nextDay(l, 8, ctx);
    expect(events).toContainEqual({ kind: 'noRoom', playerId: p.id });
    expect((fa.bids[p.id] ?? []).some((b) => b.team === 0)).toBe(false);
  });

  it('eight offseasons: rosters full enough, under the cap, the pool never piles up, no talent hoarding', () => {
    const seed = 9;
    const l = league(seed);
    const gap = () => {
      const r = l.teams.map((t) => teamRatings(l, t.id).overall);
      return Math.max(...r) - Math.min(...r);
    };
    const start = gap();
    for (let y = 1; y <= 8; y++) {
      const ctx = ctxFor(l);
      openFreeAgency(l, seed, y, ctx);
      const pool = l.freeAgents!.length;
      finishFreeAgency(l, seed, ctx);
      expect(isOver(l.fa!)).toBe(true);
      // Free agency, not the stand-ins, fills most of the spots.
      expect(l.fa!.signed.length).toBeGreaterThan(pool * 0.5);
      startContractYear(l, seed, y + 1);
      fillRosters(l, seed, y + 1);
      const seen = new Set<number>();
      for (const t of l.teams) {
        expect(t.roster.length).toBeGreaterThanOrEqual(26);
        expect(t.roster.length).toBeLessThanOrEqual(ACTIVE_MAX);
        for (const id of [...t.roster, ...t.practice]) {
          expect(seen.has(id)).toBe(false);
          seen.add(id);
        }
        expect(capSheet(l, t.id, y + 1).payroll).toBeLessThanOrEqual(capFor(y + 1) * 1.02);
      }
      expect(l.freeAgents!.length).toBeLessThan(40);
    }
    expect(gap()).toBeLessThanOrEqual(start);
  }, 60_000);
});
