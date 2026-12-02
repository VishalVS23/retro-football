import { describe, expect, it } from 'vitest';
import { feel } from '../config/feel';
import { generateLeague, sanitizeLeague, type League } from './league';
import { ensureDraftClass } from './draftClass';
import { holdCombine } from './combine';
import { newSeason, type Season } from './season';
import { applyResults, weekJobs } from './seasonRun';
import { simGames } from './weekSim';
import { afterWeek, seasonDone } from './playoffs';
import { checkTrade, ensurePicks, pickId, pickValue, tradeCtx } from '../finance/trades';
import { offerView } from '../finance/tradeOffers';
import { draftOver, onClock, startDraft } from './draft';
import { DRAFT_TRADES, acceptDraftOffer, declineDraftOffer, offerTrade, simDraft, slotOf, userDraftOffer } from './draftTrades';

function played(seed: number): { l: League; s: Season } {
  const l = generateLeague(seed);
  l.userTeamId = 0;
  ensureDraftClass(l, seed, 1);
  ensurePicks(l, 1);
  const rules = { rules: feel.oppDrive, clock: feel.clock };
  let s: Season = newSeason(l.teams, 1, seed ^ 99);
  while (!seasonDone(s)) s = afterWeek(applyResults(s, simGames(weekJobs(l, s, s.week, feel), rules)), l.teams);
  holdCombine(l, seed);
  return { l, s };
}

const base = played(5151);
const fresh = () => {
  const l = sanitizeLeague(JSON.parse(JSON.stringify(base.l)))!;
  startDraft(l, base.s);
  return l;
};

describe('draft-day trades (7d-3)', () => {
  it('this draft\'s picks are valued by their real slot', () => {
    const l = fresh();
    const ctx = tradeCtx(l, 1, true);
    const r1 = l.picks!.filter((k) => k.year === 2 && k.round === 1).sort((a, b) => slotOf(l, pickId(a))! - slotOf(l, pickId(b))!);
    const v = r1.map((k) => pickValue(ctx, k, 5));
    for (let i = 1; i < v.length; i++) expect(v[i]).toBeLessThanOrEqual(v[i - 1]);
    expect(v[0]).toBeGreaterThan(v[31] * 2);
    expect(slotOf(l, pickId(r1[0]))).toBe(1);
  });

  it('trade-up offers come about 1 time in 3, aim fair-to-good for the user, and accepting hands over the pick', () => {
    let offers = 0;
    let tries = 0;
    const views: Record<string, number> = { good: 0, fair: 0, bad: 0 };
    let accepted = false;
    for (let seed = 1; seed <= 40; seed++) {
      const l = fresh();
      const ctx = tradeCtx(l, 1, true);
      simDraft(l, ctx, seed, true);
      const c = onClock(l)!;
      expect(c.owner).toBe(0);
      if (c.round > DRAFT_TRADES.offerRounds) continue;
      tries++;
      const o = userDraftOffer(l, ctx, seed);
      // Rolled once: asking again gives the same answer.
      expect(userDraftOffer(l, ctx, seed)).toEqual(o);
      if (!o) continue;
      offers++;
      views[offerView(l, ctx, offerTrade(l, o), 0)]++;
      if (!accepted) {
        const before = l.draft!.made.length;
        const sel = acceptDraftOffer(l, ctx)!;
        expect(sel.team).toBe(o.team);
        expect(sel.pick).toBe(c.pick);
        expect(l.draft!.made.length).toBe(before + 1);
        for (const id of o.picks) expect(l.picks!.find((k) => pickId(k) === id)?.owner).toBe(0);
        expect(l.draft!.trades!.length).toBeGreaterThanOrEqual(1);
        accepted = true;
      } else {
        declineDraftOffer(l);
        expect(userDraftOffer(l, ctx, seed)).toBeNull();
      }
    }
    expect(tries).toBeGreaterThan(20);
    expect(offers / tries).toBeGreaterThan(0.15);
    expect(offers / tries).toBeLessThan(0.5);
    expect(accepted).toBe(true);
    expect(views.bad).toBe(0);
  }, 60000);

  it('AI teams trade picks among themselves now and then; the draft still finishes', () => {
    const counts: number[] = [];
    for (let seed = 1; seed <= 8; seed++) {
      const l = fresh();
      const ctx = tradeCtx(l, 1, true);
      simDraft(l, ctx, seed, false);
      expect(draftOver(l)).toBe(true);
      expect(new Set(l.draft!.made.map((m) => m.player)).size).toBe(128);
      counts.push((l.draft!.trades ?? []).length);
      for (const tr of l.draft!.trades ?? []) expect(l.draft!.made.find((m) => m.pick === tr.pick)!.team).toBe(tr.up);
    }
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    expect(avg).toBeGreaterThan(0.1);
    expect(Math.max(...counts)).toBeLessThanOrEqual(4);
  }, 60000);

  it('in the offseason rosters may go to 36 in a trade (rookies join before the cuts)', () => {
    const l = fresh();
    expect(tradeCtx(l, 1, true).rosterMax).toBe(36);
    expect(tradeCtx(l, 1, false).rosterMax).toBe(31);
  });

  it('a short roster (offseason, before the fill-up) can still trade picks', () => {
    const l = fresh();
    l.teams[0].roster = l.teams[0].roster.slice(0, 20);
    const ctx = tradeCtx(l, 1, true);
    const mine = l.picks!.find((k) => k.owner === 0 && k.year === 2)!;
    const theirs = l.picks!.find((k) => k.owner === 7 && k.year === 3)!;
    const t = { a: { team: 0, players: [], picks: [pickId(mine)] }, b: { team: 7, players: [], picks: [pickId(theirs)] } };
    expect(checkTrade(l, ctx, t)).toEqual({ ok: true });
    const give = { a: { team: 0, players: [l.teams[0].roster[0]], picks: [] }, b: { team: 7, players: [], picks: [pickId(theirs)] } };
    expect(checkTrade(l, ctx, give).ok).toBe(false);
  });
});
