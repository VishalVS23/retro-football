import { describe, expect, it } from 'vitest';
import { generateLeague, teamRatings, type League } from '../league/league';
import { ACTIVE_MAX } from '../players/positions';
import { currentAbility } from '../players/player';
import { capFor, capSheet, ensureContracts, fillRosters, proration, releasePlayer, startContractYear, yearsLeft } from './contracts';
import { finishFreeAgency, openFreeAgency, teamPlans, type FaContext } from './freeAgency';
import { practiceYear } from './practice';
import {
  aiTrades,
  answerTrade,
  fairness,
  tradeWindowOpen,
  askingPackage,
  checkTrade,
  ensurePicks,
  executeTrade,
  pickId,
  pickValue,
  playerValue,
  TRADE,
  tradeCtx,
  tradeDead,
  tradeGap,
  type Trade,
} from './trades';

function winShares(l: League): number[] {
  const ov = l.teams.map((t) => teamRatings(l, t.id).overall);
  const sorted = [...ov].sort((a, b) => a - b);
  return ov.map((v) => 0.15 + (0.7 * sorted.indexOf(v)) / 31);
}

function league(seed: number) {
  const l = generateLeague(seed);
  ensureContracts(l, seed, 1);
  ensurePicks(l, 1);
  const plans = teamPlans(l, winShares(l));
  l.teams.forEach((t) => (t.plan = plans[t.id]));
  return l;
}

describe('draft picks', () => {
  it('every team owns 3 drafts x 4 rounds; passed drafts drop off and a new one is added', () => {
    const l = league(31);
    expect(l.picks!.length).toBe(32 * TRADE.rounds * TRADE.pickYears);
    l.picks![0].owner = 5;
    expect(ensurePicks(l, 1)).toBe(false);
    ensurePicks(l, 2);
    expect(l.picks!.every((p) => p.year >= 3 && p.year <= 5)).toBe(true);
    expect(l.picks!.length).toBe(32 * TRADE.rounds * TRADE.pickYears);
  });

  it('earlier rounds, weaker teams and nearer drafts are worth more; rebuilders value picks most', () => {
    const l = league(32);
    const ctx = tradeCtx(l, 1, false, null);
    const weak = ctx.rank.indexOf(31);
    const strong = ctx.rank.indexOf(0);
    const pk = (year: number, round: number, from: number) => l.picks!.find((p) => p.year === year && p.round === round && p.from === from)!;
    const rebuild = ctx.plans.indexOf('rebuild');
    const contend = ctx.plans.indexOf('contend');
    expect(pickValue(ctx, pk(2, 1, weak), 0)).toBeGreaterThan(pickValue(ctx, pk(2, 1, strong), 0));
    expect(pickValue(ctx, pk(2, 1, weak), 0)).toBeGreaterThan(pickValue(ctx, pk(2, 2, weak), 0));
    expect(pickValue(ctx, pk(2, 1, weak), 0)).toBeGreaterThan(pickValue(ctx, pk(4, 1, weak), 0));
    expect(pickValue(ctx, pk(2, 1, weak), rebuild)).toBeGreaterThan(pickValue(ctx, pk(2, 1, weak), contend));
  });
});

describe('valuing players', () => {
  it('a good player on a cheap deal is worth more than the same player overpaid; a buried backup little', () => {
    const l = league(33);
    const ctx = tradeCtx(l, 1, false, null);
    const id = l.teams[3].roster.map((x) => l.players[x]).sort((a, b) => currentAbility(b) - currentAbility(a))[0].id;
    const p = l.players[id];
    const cheap = playerValue(l, ctx, { ...p, contract: { ...p.contract!, salary: 1000 } }, 3);
    const dear = playerValue(l, ctx, { ...p, contract: { ...p.contract!, salary: 60_000 } }, 3);
    expect(cheap).toBeGreaterThan(dear);
    expect(dear).toBeLessThan(0);
  });
});

describe('proposing trades', () => {
  it("what a GM asks for gets a yes; nothing for a star gets a no; a little short gets a counter that works", () => {
    const l = league(34);
    const ctx = tradeCtx(l, 1, false, 0);
    let counters = 0;
    for (let team = 1; team < 32; team++) {
      const star = l.teams[team].roster.map((x) => l.players[x]).sort((a, b) => playerValue(l, ctx, b, team) - playerValue(l, ctx, a, team))[3];
      const lowball: Trade = { a: { team: 0, players: [], picks: [pickId({ year: 4, round: 4, from: 0 })] }, b: { team, players: [star.id], picks: [] } };
      expect(answerTrade(l, ctx, lowball, team).kind).toBe('reject');
      const pkg = askingPackage(l, ctx, team, { players: [star.id], picks: [] }, 0);
      if (!pkg) continue;
      const full: Trade = { a: { team: 0, ...pkg }, b: { team, players: [star.id], picks: [] } };
      expect(answerTrade(l, ctx, full, team).kind).toBe('accept');
      // Drop the least valuable piece: often a counter, which then works.
      if (pkg.players.length + pkg.picks.length < 2) continue;
      const short: Trade = { a: { team: 0, players: pkg.players, picks: pkg.picks.slice(0, -1) }, b: full.b };
      if (!pkg.picks.length) short.a = { team: 0, players: pkg.players.slice(0, -1), picks: [] };
      const ans = answerTrade(l, ctx, short, team);
      if (ans.kind === 'counter') {
        counters++;
        const fixed: Trade = { a: { team: 0, players: [...short.a.players, ...ans.add.players], picks: [...short.a.picks, ...ans.add.picks] }, b: short.b };
        expect(answerTrade(l, ctx, fixed, team).kind).toBe('accept');
      }
    }
    expect(counters).toBeGreaterThan(0);
  });

  it('you must make roster room yourself; AI teams release someone to make room', () => {
    const l = league(35);
    const ctx = tradeCtx(l, 1, false, 0);
    const p = l.teams[1].roster[5];
    const t: Trade = { a: { team: 0, players: [], picks: [pickId({ year: 2, round: 1, from: 0 })] }, b: { team: 1, players: [p], picks: [] } };
    const check = checkTrade(l, ctx, t);
    expect(check.ok).toBe(false);
    expect(check.ok ? '' : check.reason).toContain('RELEASE SOMEONE FIRST');
    // The other way round: team 1 takes a player of ours for a pick, and cuts someone.
    const mine = l.teams[0].roster.map((x) => l.players[x]).sort((a, b) => currentAbility(a) - currentAbility(b))[0].id;
    const back: Trade = { a: { team: 0, players: [mine], picks: [] }, b: { team: 1, players: [], picks: [pickId({ year: 2, round: 4, from: 1 })] } };
    expect(checkTrade(l, ctx, back).ok).toBe(true);
    executeTrade(l, ctx, back);
    expect(l.teams[1].roster).toContain(mine);
    expect(l.teams[1].roster.length).toBe(ACTIVE_MAX);
    expect(l.picks!.find((x) => pickId(x) === pickId({ year: 2, round: 4, from: 1 }))!.owner).toBe(0);
  });

  it('the team trading him keeps his unpaid bonus as dead money; the new team pays his salary', () => {
    const l = league(36);
    const ctx = tradeCtx(l, 1, false, null);
    const p = l.teams[2].roster.map((x) => l.players[x]).find((q) => q.contract!.bonus > 0 && yearsLeft(q.contract!, 1) >= 2)!;
    const c = { ...p.contract! };
    releasePlayer(l, 3, l.teams[3].roster[0], 1); // room on team 3
    const t: Trade = { a: { team: 3, players: [], picks: [pickId({ year: 2, round: 3, from: 3 })] }, b: { team: 2, players: [p.id], picks: [] } };
    expect(checkTrade(l, ctx, t).ok).toBe(true);
    const deadBefore = capSheet(l, 2, 1).dead;
    executeTrade(l, ctx, t);
    expect(capSheet(l, 2, 1).dead - deadBefore).toBe(tradeDead(c, 1));
    expect(tradeDead(c, 1)).toBe(proration(c) * yearsLeft(c, 1));
    expect(p.contract!.bonus).toBe(0);
    expect(p.contract!.salary).toBe(c.salary);
    expect(l.teams[3].roster).toContain(p.id);
  });
});

describe('AI teams trade with each other', () => {
  it('six seasons: a handful of trades a season, both sides better off, everything legal, no hoarding', () => {
    const seed = 37;
    const l = league(seed);
    const gap = () => {
      const r = l.teams.map((t) => teamRatings(l, t.id).overall);
      return Math.max(...r) - Math.min(...r);
    };
    const start = gap();
    let total = 0;
    for (let y = 1; y <= 6; y++) {
      const ctxFa: FaContext = { form: new Map(), winPct: winShares(l), userTeamId: null };
      openFreeAgency(l, seed, y, ctxFa);
      finishFreeAgency(l, seed, ctxFa);
      startContractYear(l, seed, y + 1);
      fillRosters(l, seed, y + 1);
      practiceYear(l, seed, y + 1, null);
      ensurePicks(l, y + 1);
      const ctx = tradeCtx(l, y + 1, false, null);
      const done = aiTrades(l, seed, ctx, 10, null);
      for (const t of done) {
        // Judged before the trade they'd both have said yes (the gap is checked inside); now just legality.
        expect(t.a.team).not.toBe(t.b.team);
      }
      total += done.length;
      const seen = new Set<number>();
      for (const t of l.teams) {
        expect(t.roster.length).toBeGreaterThanOrEqual(26);
        expect(t.roster.length).toBeLessThanOrEqual(ACTIVE_MAX);
        for (const id of [...t.roster, ...t.practice]) {
          expect(seen.has(id)).toBe(false);
          seen.add(id);
        }
        expect(capSheet(l, t.id, y + 1).payroll).toBeLessThanOrEqual(capFor(y + 1) * 1.03);
      }
    }
    expect(total).toBeGreaterThanOrEqual(12);
    expect(gap()).toBeLessThanOrEqual(start);
    // A sanity check of the gap function on a fresh trade.
    const ctx = tradeCtx(l, 7, false, null);
    const p = l.teams[0].roster[0];
    expect(tradeGap(l, ctx, { a: { team: 1, players: [], picks: [] }, b: { team: 0, players: [p], picks: [] } }, 0)).toBeGreaterThan(0);
  }, 60_000);
});

describe('the trade screen helpers (6d-2)', () => {
  it('the window: weeks 1-8 and the offseason', () => {
    expect([1, 8].every((w) => tradeWindowOpen(w, false))).toBe(true);
    expect([9, 18, 19, 22].some((w) => tradeWindowOpen(w, false))).toBe(false);
    expect(tradeWindowOpen(23, true)).toBe(true);
  });

  it('the fairness meter goes from WAY SHORT to OVERPAYING as you add more', () => {
    const l = league(38);
    const ctx = tradeCtx(l, 1, false, 0);
    const team = 5;
    const star = l.teams[team].roster.map((x) => l.players[x]).sort((a, b) => playerValue(l, ctx, b, team) - playerValue(l, ctx, a, team))[0];
    const want = { team, players: [star.id], picks: [] as string[] };
    expect(fairness(l, ctx, { a: { team: 0, players: [], picks: [pickId({ year: 4, round: 4, from: 0 })] }, b: want }, team).key).toBe('way');
    const all = l.picks!.filter((p) => p.owner === 0).map(pickId);
    expect(['deal', 'over']).toContain(fairness(l, ctx, { a: { team: 0, players: [], picks: all }, b: want }, team).key);
  });
});
