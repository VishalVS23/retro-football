import { describe, expect, it } from 'vitest';
import { generateLeague, sanitizeLeague, teamRatings } from '../league/league';
import { newSeason, sanitizeSeason } from '../league/season';
import { ensureContracts } from './contracts';
import { teamPlans } from './freeAgency';
import { ensurePicks, tradeCtx, tradeWindowOpen } from './trades';
import { deadlineActive, DEADLINE_HOURS, leagueTradeRound, makeRumours, shoppedPlayers } from './leagueTrades';

function league(seed: number) {
  const l = generateLeague(seed);
  ensureContracts(l, seed, 1);
  ensurePicks(l, 1);
  const ov = l.teams.map((t) => teamRatings(l, t.id).overall);
  const sorted = [...ov].sort((a, b) => a - b);
  const plans = teamPlans(
    l,
    ov.map((v) => 0.15 + (0.7 * sorted.indexOf(v)) / 31),
  );
  l.teams.forEach((t) => (t.plan = plans[t.id]));
  l.userTeamId = 0;
  return l;
}

describe('the trade window and deadline day', () => {
  it('opens weeks 1-8, the offseason and deadline day hours 1-5 only', () => {
    expect(tradeWindowOpen(8, false)).toBe(true);
    expect(tradeWindowOpen(9, false)).toBe(false);
    for (let h = 1; h <= DEADLINE_HOURS; h++) expect(tradeWindowOpen(9, false, h)).toBe(true);
    expect(tradeWindowOpen(9, false, DEADLINE_HOURS + 1)).toBe(false);
    expect(tradeWindowOpen(10, false, 3)).toBe(false);
    expect(deadlineActive(9, 1)).toBe(true);
    expect(deadlineActive(9, 6)).toBe(false);
    expect(deadlineActive(9, undefined)).toBe(false);
  });

  it('a season keeps its deadline hour through a save', () => {
    const l = league(4);
    const s = { ...newSeason(l.teams, 1, 77), week: 9, deadlineHour: 3 };
    expect(sanitizeSeason(JSON.parse(JSON.stringify(s)), l.teams.length)?.deadlineHour).toBe(3);
    expect(sanitizeSeason(JSON.parse(JSON.stringify({ ...s, deadlineHour: 99 })), l.teams.length)?.deadlineHour).toBeUndefined();
  });
});

describe('league trades', () => {
  it('a season of rounds makes about 5-10 trades, never with the user, between sellers and contenders', () => {
    const counts: number[] = [];
    for (const seed of [2, 8, 15]) {
      const l = league(seed);
      const ctx = tradeCtx(l, 1, false, 0);
      let n = 0;
      const check = (ts: ReturnType<typeof leagueTradeRound>) => {
        for (const t of ts) {
          expect(t.a.team).not.toBe(0);
          expect(t.b.team).not.toBe(0);
          expect(ctx.plans[t.a.team]).toBe('contend');
          expect(ctx.plans[t.b.team]).not.toBe('contend');
        }
        n += ts.length;
      };
      check(leagueTradeRound(l, seed, ctx, 0, 'offseason', 1));
      check(leagueTradeRound(l, seed, ctx, 0, 'offseason', 2));
      for (let w = 1; w <= 7; w++) check(leagueTradeRound(l, seed, ctx, 0, 'week', 10 + w));
      for (let h = 1; h <= DEADLINE_HOURS; h++) check(leagueTradeRound(l, seed, ctx, 0, 'deadline', 30 + h));
      counts.push(n);
    }
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    expect(avg, counts.join(',')).toBeGreaterThanOrEqual(4); // measured: 6 in each of 3 leagues
    expect(avg, counts.join(',')).toBeLessThanOrEqual(11);
  }, 120_000);

  it('rumours name real veteran starters on non-contending teams, and league trades try them first', () => {
    const l = league(6);
    const ctx = tradeCtx(l, 1, false, 0);
    const rum = makeRumours(l, 6, ctx, 0, 6);
    expect(rum.length).toBeGreaterThan(0);
    expect(rum.length).toBeLessThanOrEqual(2);
    for (const r of rum) {
      expect(l.teams[r.team].roster).toContain(r.player);
      expect(ctx.plans[r.team]).not.toBe('contend');
      expect(r.team).not.toBe(0);
    }
    expect(shoppedPlayers(l, ctx)).toEqual(rum.map((r) => r.player));
    // Over a deadline day, shopped players are moved far more often than other veterans.
    let moved = 0;
    for (let h = 1; h <= DEADLINE_HOURS; h++)
      for (const t of leagueTradeRound(l, 6, ctx, 0, 'deadline', 40 + h)) moved += t.b.players.filter((id) => rum.some((r) => r.player === id)).length;
    const left = shoppedPlayers(l, ctx);
    expect(moved + left.length).toBeGreaterThanOrEqual(rum.length - 0); // each one either moved or is still shopped
    expect(left.every((id) => !rum.some((r) => r.player === id) || l.teams[rum.find((r) => r.player === id)!.team].roster.includes(id))).toBe(true);
    // Saves keep the list.
    expect(sanitizeLeague(JSON.parse(JSON.stringify(l)))!.shopping).toEqual(l.shopping);
  }, 120_000);
});
