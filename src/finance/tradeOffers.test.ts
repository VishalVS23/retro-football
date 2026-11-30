import { describe, expect, it } from 'vitest';
import { generateLeague, sanitizeLeague, teamRatings, type League } from '../league/league';
import { currentAbility } from '../players/player';
import { ensureContracts } from './contracts';
import { teamPlans } from './freeAgency';
import { ensurePicks, tradeCtx, tradeValues } from './trades';
import { acceptOffer, sameTrade, blockOf, declineOffer, expireOffers, makeOffers, offerView, OFFERS, pruneOffers, sanitizeOffers, toggleBlock } from './tradeOffers';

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

/** The user's best few players (most likely to be wanted). */
const best = (l: League, n: number) =>
  [...l.teams[0].roster].sort((a, b) => currentAbility(l.players[b]) - currentAbility(l.players[a])).slice(0, n);

describe('trade block', () => {
  it('toggles on and off, only for players on the roster', () => {
    const l = league(11);
    const id = l.teams[0].roster[0];
    expect(toggleBlock(l, 0, id)).toBe(true);
    expect(blockOf(l, 0)).toEqual([id]);
    expect(toggleBlock(l, 0, id)).toBe(false);
    expect(blockOf(l, 0)).toEqual([]);
    expect(toggleBlock(l, 0, l.teams[1].roster[0])).toBe(false);
  });
});

describe('offers to the user', () => {
  it('block players get offers the buyer is happy with; never more than blockMax a round; legal', () => {
    let offers = 0;
    const views: Record<string, number> = { good: 0, fair: 0, bad: 0 };
    for (const seed of [3, 7, 21]) {
      const l = league(seed);
      for (const id of best(l, 5)) toggleBlock(l, 0, id);
      const ctx = tradeCtx(l, 1, false, 0);
      for (let week = 1; week <= 4; week++) {
        expireOffers(l);
        const made = makeOffers(l, seed, ctx, 0, week, week);
        const fromBlock = made.filter((o) => !o.unsolicited);
        expect(fromBlock.length).toBeLessThanOrEqual(OFFERS.blockMax);
        expect(made.length).toBeLessThanOrEqual(OFFERS.blockMax + 1);
        for (const o of made) {
          expect(o.trade.b.team).toBe(0);
          expect(o.trade.b.players).toEqual([o.target]);
          expect(o.from).not.toBe(0);
          const bv = tradeValues(l, ctx, o.trade, o.from);
          expect(bv.get).toBeGreaterThanOrEqual(bv.give); // the buyer at least breaks even
          if (!o.unsolicited) expect(blockOf(l, 0)).toContain(o.target);
          views[offerView(l, ctx, o.trade, 0)]++;
        }
        // Two pending offers never share a target or a buyer.
        const pending = (l.offers ?? []).filter((o) => o.status === 'pending');
        expect(new Set(pending.map((o) => o.target)).size).toBe(pending.length);
        expect(new Set(pending.map((o) => o.from)).size).toBe(pending.length);
        offers += made.length;
      }
    }
    expect(offers).toBeGreaterThan(15); // 3 leagues x 4 rounds, 5 on the block: most rounds bring 2
    // A mix: mostly fair or good for you, some lowballs.
    expect(views.good + views.fair, JSON.stringify(views)).toBeGreaterThan(2 * views.bad);
    expect(views.good).toBeGreaterThan(0);
  }, 60_000);

  it('the same seed makes the same offers', () => {
    const run = () => {
      const l = league(5);
      for (const id of best(l, 4)) toggleBlock(l, 0, id);
      return makeOffers(l, 5, tradeCtx(l, 1, false, 0), 0, 1, 1).map((o) => JSON.stringify(o.trade));
    };
    expect(run()).toEqual(run());
  }, 30_000);

  it('accepting makes the trade; a second offer for a player who left expires; decline / expire / prune', () => {
    const l = league(9);
    for (const id of best(l, 6)) toggleBlock(l, 0, id);
    const ctx = tradeCtx(l, 1, false, 0);
    let made = makeOffers(l, 9, ctx, 0, 1, 1);
    for (let i = 2; !made.length && i < 8; i++) made = makeOffers(l, 9, ctx, 0, 1, i);
    expect(made.length).toBeGreaterThan(0);
    const o = made[0];
    expect(['good', 'fair', 'bad']).toContain(offerView(l, ctx, o.trade, 0));
    // The same trade written from the user's side (as the trade screen does) matches; a changed one doesn't.
    const flipped = { a: { ...o.trade.b, players: [...o.trade.b.players] }, b: { ...o.trade.a, players: [...o.trade.a.players].reverse(), picks: [...o.trade.a.picks].reverse() } };
    expect(sameTrade(o, flipped)).toBe(true);
    expect(sameTrade(o, { ...flipped, a: { ...flipped.a, picks: [...flipped.a.picks, 'x'] } })).toBe(false);
    // A copy of the same offer, to check it expires once he's gone.
    const copy = { ...o, id: 999, from: (o.from + 1) % 32 || 1 };
    l.offers!.push(copy);
    expect(acceptOffer(l, ctx, o.id).ok).toBe(true);
    expect(l.teams[o.from].roster).toContain(o.target);
    expect(l.teams[0].roster).not.toContain(o.target);
    expect(blockOf(l, 0)).not.toContain(o.target);
    expect(copy.status).toBe('expired');
    expect(acceptOffer(l, ctx, o.id).ok).toBe(false);
    const next = makeOffers(l, 9, ctx, 0, 2, 2);
    if (next.length) {
      expect(declineOffer(l, next[0].id)).toBe(true);
      expect(declineOffer(l, next[0].id)).toBe(false);
    }
    expireOffers(l);
    expect((l.offers ?? []).every((x) => x.status !== 'pending')).toBe(true);
    pruneOffers(l);
    expect(l.offers!.length).toBeLessThanOrEqual(OFFERS.keep);
  }, 60_000);

  it('saves round-trip; damaged offers and block ids are dropped', () => {
    const l = league(13);
    toggleBlock(l, 0, l.teams[0].roster[2]);
    makeOffers(l, 13, tradeCtx(l, 1, false, 0), 0, 1, 1);
    const back = sanitizeLeague(JSON.parse(JSON.stringify(l)))!;
    expect(back.offers).toEqual(l.offers);
    expect(back.teams[0].block).toEqual(l.teams[0].block);
    expect(sanitizeOffers([{ id: 1 }, null, 'x'], 10, 32)).toEqual([]);
    const bad = JSON.parse(JSON.stringify(l));
    bad.teams[0].block = [-5, l.teams[0].roster[2], 'q'];
    expect(sanitizeLeague(bad)!.teams[0].block).toEqual([l.teams[0].roster[2]]);
  }, 30_000);
});
