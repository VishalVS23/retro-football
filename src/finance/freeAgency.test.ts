import { describe, expect, it } from 'vitest';
import { generateLeague, teamRatings, type League } from '../league/league';
import { ACTIVE_MAX } from '../players/positions';
import { currentAbility } from '../players/player';
import { capFor, capSheet, ensureContracts, fillRosters, lastYear, releasePlayer, startContractYear } from './contracts';
import { bidRatio, FA, finishFreeAgency, isOver, nextDay, openFreeAgency, placeBid, teamPlans, type Bid, type FaContext } from './freeAgency';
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
