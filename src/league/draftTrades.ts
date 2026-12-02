/**
 * Trades on draft day (Stage 7d-3). Pure logic; dice come from fixed hashes of (seed, draft, pick),
 * so a reload never re-rolls anything.
 *
 * Trade-ups: a team picking later wants the pick on the clock (its top-rated player is still
 * there). It offers its own picks (this draft or next), most valuable first, until the team on the
 * clock gets a fair-to-good deal by ITS values. A team in love with a player may overpay by its own
 * values up to DRAFT_TRADES.loveShare.
 *  - When the USER is on the clock (rounds 1-2): about 1 time in 3 an offer comes (shown on the draft
 *    screen with ACCEPT / DECLINE), aimed FAIR to slightly GOOD for the user.
 *  - AI teams on the clock (rounds 1-2) now and then trade down with another AI team (0-2 a draft).
 */
import { checkTrade, executeTrade, pickId, pickValue, tradeValues, type Trade, type TradeCtx } from '../finance/trades';
import { aiChoice, makePick, onClock, simPicks, type DraftSelection, type OnClock } from './draft';
import { classProspects } from './draftClass';
import type { League } from './league';

export const DRAFT_TRADES = {
  /** Chance of a trade-up offer each time the user is on the clock (rounds up to offerRounds). */
  offerChance: 1 / 3,
  offerRounds: 2,
  /** The user's net gain / what he gives, by the user's values: offers aim inside this. */
  userAim: [0, 0.15] as [number, number],
  /** AI teams on the clock trade down when they gain at least this (their GM's margin is 5%). */
  aiAim: [0.06, 0.2] as [number, number],
  /** Chance an AI pick in rounds 1-2 is traded (64 picks: ~1 a draft). */
  aiChance: 0.015,
  /** A team in love with a player may give up to this much more than it gets (its own values). */
  loveShare: 0.25,
  /** The team moving up picks at least this many picks later, and within `reach`. */
  minJump: 3,
  reach: 40,
  maxPieces: 3,
  salt: 0xd7a0e,
};

/** A trade-up offer to the user, waiting on the draft screen. */
export interface DraftOffer {
  /** The overall pick it's for. */
  pick: number;
  /** The team moving up, the picks it gives (ids), and the player it wants. */
  team: number;
  picks: string[];
  target: number;
  declined?: boolean;
}

/** A trade made during the draft (for the ticker and the inbox). */
export interface DraftTradeRecord {
  /** The overall pick traded. */
  pick: number;
  /** Moved up (got the pick) / moved down (got `gave`). */
  up: number;
  down: number;
  gave: string[];
}

/** A fixed dice roll in [0, 1) for (seed, draft, pick, salt): each value is mixed in turn (murmur3's finaliser). */
function roll(seed: number, year: number, pick: number, salt: number): number {
  const mix = (h: number) => {
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  };
  let h = mix((seed ^ DRAFT_TRADES.salt) >>> 0);
  for (const v of [year, pick, salt]) h = mix((h ^ Math.imul(v + 0x9e37, 0x27d4eb2d)) >>> 0);
  return h / 4294967296;
}
/** The overall number of a pick in the draft under way (null = not this draft). */
export function slotOf(league: League, id: string): number | null {
  const d = league.draft;
  const k = (league.picks ?? []).find((x) => pickId(x) === id);
  if (!d || !k || k.year !== d.year) return null;
  return (k.round - 1) * d.order.length + d.order.indexOf(k.from) + 1;
}

/**
 * `buyer`'s offer to move up to the pick on the clock: its picks (this draft and the next), most
 * valuable to the seller first, without overshooting `aim` (seller's net gain / what he gives), at
 * most maxPieces. Null = it can't land inside the aim, or it's illegal.
 */
export function tradeUpOffer(league: League, ctx: TradeCtx, c: OnClock, buyer: number, aim: [number, number]): Trade | null {
  const d = league.draft!;
  const seller = c.owner;
  const cur = pickId({ year: d.year, round: c.round, from: c.from });
  const mine = (league.picks ?? []).filter((k) => k.owner === buyer && (k.year === d.year || k.year === d.year + 1) && pickId(k) !== cur);
  const first = mine.filter((k) => k.year === d.year).map((k) => ({ k, n: slotOf(league, pickId(k))! })).sort((a, b) => a.n - b.n)[0];
  if (!first || first.n - c.pick < DRAFT_TRADES.minJump || first.n - c.pick > DRAFT_TRADES.reach) return null;
  const t: Trade = { a: { team: buyer, players: [], picks: [pickId(first.k)] }, b: { team: seller, players: [], picks: [cur] } };
  const ratio = () => {
    const v = tradeValues(league, ctx, t, seller);
    return (v.get - v.give) / Math.max(Math.abs(v.give), 1);
  };
  const rest = mine
    .filter((k) => k !== first.k)
    .map((k) => ({ id: pickId(k), v: pickValue(ctx, k, seller) }))
    .sort((a, b) => b.v - a.v);
  for (const r of rest) {
    if (ratio() >= aim[0] || t.a.picks.length >= DRAFT_TRADES.maxPieces) break;
    t.a.picks.push(r.id);
    if (ratio() > aim[1]) t.a.picks.pop();
  }
  const r = ratio();
  if (r < aim[0] || r > aim[1]) return null;
  const own = tradeValues(league, ctx, t, buyer);
  if (own.get < own.give * (1 - DRAFT_TRADES.loveShare)) return null;
  return checkTrade(league, ctx, t).ok ? t : null;
}

/** Teams that might move up to this pick, in the order they're asked (fixed by the dice). */
function suitors(league: League, c: OnClock, seed: number, skip: number[]): number[] {
  const d = league.draft!;
  return league.teams
    .map((t) => t.id)
    .filter((id) => id !== c.owner && !skip.includes(id))
    .sort((a, b) => roll(seed, d.year, c.pick, a + 101) - roll(seed, d.year, c.pick, b + 101));
}

/**
 * The trade-up offer for the user's pick on the clock, if one comes (rolled once per pick and kept
 * on the draft). Returns the open offer or null.
 */
export function userDraftOffer(league: League, ctx: TradeCtx, seed: number): DraftOffer | null {
  const d = league.draft;
  const c = onClock(league);
  const user = league.userTeamId;
  if (!d || !c || user === null || c.owner !== user) return null;
  if (d.offer?.pick === c.pick) return d.offer.declined ? null : d.offer;
  if ((d.rolled ?? []).includes(c.pick)) return null;
  d.rolled = [...(d.rolled ?? []), c.pick];
  delete d.offer;
  if (c.round > DRAFT_TRADES.offerRounds || roll(seed, d.year, c.pick, 1) >= DRAFT_TRADES.offerChance) return null;
  for (const buyer of suitors(league, c, seed, [user])) {
    const t = tradeUpOffer(league, ctx, c, buyer, DRAFT_TRADES.userAim);
    if (!t) continue;
    const target = aiChoice(league, buyer);
    if (!target) return null;
    d.offer = { pick: c.pick, team: buyer, picks: t.a.picks, target: target.id };
    return d.offer;
  }
  return null;
}

/** The offer as a trade (a = the team moving up, b = the user giving the pick). */
export function offerTrade(league: League, o: DraftOffer): Trade {
  const c = onClock(league)!;
  return { a: { team: o.team, players: [], picks: o.picks }, b: { team: c.owner, players: [], picks: [pickId({ year: league.draft!.year, round: c.round, from: c.from })] } };
}

/** The user takes the offer: picks change hands, the team moving up takes its player now. Null = no longer possible. */
export function acceptDraftOffer(league: League, ctx: TradeCtx): DraftSelection | null {
  const d = league.draft;
  const o = d?.offer;
  const c = onClock(league);
  if (!d || !o || o.declined || !c || o.pick !== c.pick) return null;
  const t = offerTrade(league, o);
  if (!checkTrade(league, ctx, t).ok) return null;
  executeTrade(league, ctx, t);
  d.trades = [...(d.trades ?? []), { pick: c.pick, up: o.team, down: c.owner, gave: o.picks }];
  delete d.offer;
  const still = classProspects(league).some((p) => p.id === o.target);
  const who = still ? o.target : aiChoice(league, o.team)?.id;
  return who === undefined ? null : makePick(league, who);
}

export function declineDraftOffer(league: League) {
  const o = league.draft?.offer;
  if (o) o.declined = true;
}

/**
 * simPicks (draft.ts) with AI teams now and then trading the pick on the clock to another AI team
 * moving up (rounds 1-2). Returns the picks made.
 */
export function simDraft(league: League, ctx: TradeCtx, seed: number, stopForUser: boolean, max = Infinity): DraftSelection[] {
  const out: DraftSelection[] = [];
  const user = league.userTeamId;
  for (let c = onClock(league); c && out.length < max; c = onClock(league)) {
    const d = league.draft!;
    if (c.owner === user && stopForUser) break;
    if (c.owner !== user && c.round <= DRAFT_TRADES.offerRounds && !(d.rolled ?? []).includes(c.pick)) {
      d.rolled = [...(d.rolled ?? []), c.pick];
      if (roll(seed, d.year, c.pick, 2) < DRAFT_TRADES.aiChance)
        for (const buyer of suitors(league, c, seed, user === null ? [] : [user])) {
          const t = tradeUpOffer(league, ctx, c, buyer, DRAFT_TRADES.aiAim);
          if (!t) continue;
          executeTrade(league, ctx, t);
          d.trades = [...(d.trades ?? []), { pick: c.pick, up: buyer, down: c.owner, gave: t.a.picks }];
          break;
        }
    }
    const made = simPicks(league, stopForUser, 1);
    if (!made.length) break;
    out.push(...made);
  }
  return out;
}
